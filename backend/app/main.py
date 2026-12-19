from __future__ import annotations

import asyncio
import re
from contextlib import asynccontextmanager
from datetime import date as Date
from typing import Any, Dict, Optional

from fastapi import FastAPI, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .cache import TTLCache
from .charts import TrainChartMeta, fetch_seat_chart, fetch_train_meta_from_ntes
from .config import (
    CACHE_TTL_SECONDS,
    CHART_CACHE_TTL_SECONDS,
    CORS_ORIGINS,
    DB_PATH,
    SEARCH_CACHE_TTL_SECONDS,
    STATION_MAP_CACHE_TTL_SECONDS,
    active_provider_name,
)
from .db import get_station_history, init_db, upsert_station_arrivals
from .providers import (
    ProviderError,
    fetch_ntes_live,
    fetch_railcore_live,
    search_local_trains,
    search_ntes_trains,
    today_ist_str,
)

live_cache = TTLCache()
search_cache = TTLCache()
chart_cache = TTLCache()
station_meta_cache = TTLCache()


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db(DB_PATH)
    yield


app = FastAPI(
    title="RailPulse API",
    description="Open-source, ad-free Indian Railways live train tracker backend.",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials="*" not in CORS_ORIGINS,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _error_response(status_code: int, error: str, message: str, **extra: Any) -> JSONResponse:
    content: Dict[str, Any] = {"error": error, "message": message}
    content.update(extra)
    return JSONResponse(status_code=status_code, content=content)


def _validate_train_no(train_no: str) -> Optional[str]:
    cleaned = train_no.strip()
    if not re.fullmatch(r"\d{4,6}", cleaned):
        return None
    return cleaned


def _validate_iso_date(date_str: Optional[str]) -> Optional[str]:
    if not date_str:
        return today_ist_str()
    cleaned = date_str.strip()
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", cleaned):
        return None
    try:
        Date.fromisoformat(cleaned)
    except ValueError:
        return None
    return cleaned


@app.get("/health")
async def health() -> Dict[str, Any]:
    return {
        "status": "ok",
        "provider": active_provider_name(),
        "cache_ttl_seconds": CACHE_TTL_SECONDS,
    }


@app.get("/api/trains/search")
async def search_trains(
    q: str = Query(..., min_length=1, description="Train number or name"),
    limit: int = Query(20, ge=1, le=50),
) -> Any:
    query = q.strip()
    if not query:
        return _error_response(400, "invalid_query", "Search query 'q' cannot be empty.")

    cache_key = f"search:{query.lower()}:{limit}"
    cached = search_cache.get(cache_key)
    if cached is not None:
        data, remaining = cached
        return {**data, "cached": True, "cache_ttl_remaining": remaining}

    source = "ntes"
    try:
        results = await asyncio.to_thread(search_ntes_trains, query, limit)
    except ProviderError:
        results = search_local_trains(query, limit)
        source = "local_index"

    # If live search returned nothing, check the local index as a backup.
    if not results and source == "ntes":
        local_results = search_local_trains(query, limit)
        if local_results:
            results = local_results
            source = "local_index"

    payload = {
        "query": query,
        "count": len(results),
        "source": source,
        "results": results,
    }
    search_cache.set(cache_key, payload, SEARCH_CACHE_TTL_SECONDS)
    return {**payload, "cached": False, "cache_ttl_remaining": SEARCH_CACHE_TTL_SECONDS}


@app.get("/api/trains/{train_no}/live")
async def get_live_status(
    train_no: str,
    date: Optional[str] = Query(
        None,
        description="Origin departure date in IST (YYYY-MM-DD). Defaults to today in IST.",
    ),
) -> Any:
    clean_train = _validate_train_no(train_no)
    if clean_train is None:
        return _error_response(
            400,
            "invalid_train_no",
            f"Invalid train number '{train_no}'. Expected 4 to 6 digits.",
            train_no=train_no,
        )

    run_date = _validate_iso_date(date)
    if run_date is None:
        return _error_response(
            400,
            "invalid_date",
            f"Invalid date '{date}'. Expected YYYY-MM-DD format.",
            train_no=clean_train,
            run_date=date,
        )

    provider = active_provider_name()
    cache_key = f"live:{provider}:{clean_train}:{run_date}"
    cached = live_cache.get(cache_key)
    if cached is not None:
        data, remaining = cached
        return {**data, "cached": True, "cache_ttl_remaining": remaining}

    try:
        if provider == "railcore":
            payload, passed_arrivals = await fetch_railcore_live(clean_train, run_date)
        else:
            payload, passed_arrivals = await asyncio.to_thread(fetch_ntes_live, clean_train, run_date)
    except ProviderError as exc:
        return _error_response(
            exc.status_code,
            exc.error,
            exc.message,
            train_no=clean_train,
            run_date=run_date,
            provider=provider,
        )
    except Exception as exc:
        return _error_response(
            502,
            "upstream_error",
            f"Failed to fetch live train status: {exc}",
            train_no=clean_train,
            run_date=run_date,
            provider=provider,
        )

    if passed_arrivals:
        await asyncio.to_thread(upsert_station_arrivals, passed_arrivals, DB_PATH)

    live_cache.set(cache_key, payload, CACHE_TTL_SECONDS)
    return {**payload, "cached": False, "cache_ttl_remaining": CACHE_TTL_SECONDS}


@app.get("/api/trains/{train_no}/history/{station_code}")
async def get_history(train_no: str, station_code: str) -> Any:
    clean_train = _validate_train_no(train_no)
    if clean_train is None:
        return _error_response(
            400,
            "invalid_train_no",
            f"Invalid train number '{train_no}'. Expected 4 to 6 digits.",
            train_no=train_no,
        )

    clean_station = station_code.strip().upper()
    if not re.fullmatch(r"[A-Z0-9]{1,8}", clean_station):
        return _error_response(
            400,
            "invalid_station_code",
            f"Invalid station code '{station_code}'.",
            train_no=clean_train,
            station_code=station_code,
        )

    return await asyncio.to_thread(get_station_history, clean_train, clean_station, 14, 5, DB_PATH)


@app.get("/api/trains/{train_no}/seats")
async def get_seat_chart(
    train_no: str,
    date: Optional[str] = Query(
        None,
        description="Origin departure date in IST (YYYY-MM-DD). Defaults to today in IST.",
    ),
    coach: Optional[str] = Query(
        None,
        description="Coach code to inspect (e.g. B3, S4, A1, C4). Defaults to the first coach.",
    ),
    boarding_station: Optional[str] = Query(
        None,
        description="Optional boarding station code (defaults to the train's origin station).",
    ),
) -> Any:
    clean_train = _validate_train_no(train_no)
    if clean_train is None:
        return _error_response(
            400,
            "invalid_train_no",
            f"Invalid train number '{train_no}'. Expected 4 to 6 digits.",
            train_no=train_no,
        )

    run_date = _validate_iso_date(date)
    if run_date is None:
        return _error_response(
            400,
            "invalid_date",
            f"Invalid date '{date}'. Expected YYYY-MM-DD format.",
            train_no=clean_train,
            run_date=date,
        )

    clean_coach: Optional[str] = None
    if coach is not None and coach.strip():
        clean_coach = coach.strip().upper()
        if not re.fullmatch(r"[A-Z0-9]{1,8}", clean_coach):
            return _error_response(
                400,
                "invalid_coach",
                f"Invalid coach code '{coach}'.",
                train_no=clean_train,
                coach=coach,
            )

    clean_boarding: Optional[str] = None
    if boarding_station is not None and boarding_station.strip():
        clean_boarding = boarding_station.strip().upper()
        if not re.fullmatch(r"[A-Z0-9]{1,8}", clean_boarding):
            return _error_response(
                400,
                "invalid_boarding_station",
                f"Invalid boarding station code '{boarding_station}'.",
                train_no=clean_train,
                boarding_station=boarding_station,
            )

    # Resolve actual origin station (first stop), departure time, multi-day flag, & station map.
    meta_key = f"meta:{clean_train}"
    meta = TrainChartMeta()

    cached_meta = station_meta_cache.get(meta_key)
    if cached_meta is not None:
        cached_val = cached_meta[0]
        if isinstance(cached_val, TrainChartMeta):
            meta = TrainChartMeta(
                origin_code=cached_val.origin_code,
                origin_departure_time=cached_val.origin_departure_time,
                is_multiday=cached_val.is_multiday,
                station_map=dict(cached_val.station_map),
            )

    # Enrich from cached live status for this train/date if present.
    live_entry = live_cache.get(f"live:{active_provider_name()}:{clean_train}:{run_date}")
    if live_entry is not None:
        live_data = live_entry[0]
        live_stations = live_data.get("stations", [])
        if live_stations:
            first_stop = live_stations[0]
            if not meta.origin_code and first_stop.get("station_code"):
                meta.origin_code = str(first_stop["station_code"]).upper()
            if not meta.origin_departure_time and first_stop.get("scheduled_dep"):
                dep_match = re.search(r"(\d{1,2}:\d{2})", str(first_stop["scheduled_dep"]))
                if dep_match:
                    meta.origin_departure_time = dep_match.group(1)
            # Detect multi-day from distinct date tags on first and last stops if available
            last_stop = live_stations[-1]
            first_tag = re.search(r"(\d{1,2}-[A-Za-z]{3})", str(first_stop.get("scheduled_dep") or ""))
            last_tag = re.search(r"(\d{1,2}-[A-Za-z]{3})", str(last_stop.get("scheduled_arr") or ""))
            if first_tag and last_tag and first_tag.group(1) != last_tag.group(1):
                meta.is_multiday = True
        if not meta.origin_code and live_data.get("source"):
            meta.origin_code = str(live_data["source"]).upper()
        for st in live_stations:
            sc = st.get("station_code")
            sn = st.get("station_name")
            if sc and sn:
                meta.station_map[str(sc).upper()] = str(sn)

    if not meta.origin_code or not meta.origin_departure_time or not meta.station_map:
        fetched = await asyncio.to_thread(fetch_train_meta_from_ntes, clean_train)
        meta.origin_code = meta.origin_code or fetched.origin_code
        meta.origin_departure_time = meta.origin_departure_time or fetched.origin_departure_time
        meta.is_multiday = meta.is_multiday or fetched.is_multiday
        if fetched.station_map:
            merged_map = dict(fetched.station_map)
            merged_map.update(meta.station_map)
            meta.station_map = merged_map
        if meta.origin_code or meta.station_map:
            station_meta_cache.set(meta_key, meta, STATION_MAP_CACHE_TTL_SECONDS)

    resolved_boarding = clean_boarding or meta.origin_code
    if not resolved_boarding:
        return _error_response(
            404,
            "origin_not_found",
            f"Could not determine origin station for train {clean_train}. Pass ?boarding_station=CODE explicitly.",
            train_no=clean_train,
            run_date=run_date,
        )

    cache_key = f"chart:{clean_train}:{run_date}:{resolved_boarding}:{clean_coach or 'FIRST'}"
    cached_chart = chart_cache.get(cache_key)
    if cached_chart is not None:
        data, remaining = cached_chart
        return {**data, "cached": True, "cache_ttl_remaining": remaining}

    try:
        payload = await fetch_seat_chart(
            train_no=clean_train,
            run_date=run_date,
            requested_coach=clean_coach,
            boarding_station=resolved_boarding,
            station_map=meta.station_map,
            origin_departure_time=meta.origin_departure_time,
            is_multiday=meta.is_multiday,
        )
    except ProviderError as exc:
        return _error_response(
            exc.status_code,
            exc.error,
            exc.message,
            train_no=clean_train,
            run_date=run_date,
            coach=clean_coach,
            boarding_station=resolved_boarding,
        )
    except Exception as exc:
        return _error_response(
            502,
            "upstream_error",
            f"Failed to fetch reservation chart: {exc}",
            train_no=clean_train,
            run_date=run_date,
            coach=clean_coach,
            boarding_station=resolved_boarding,
        )

    chart_cache.set(cache_key, payload, CHART_CACHE_TTL_SECONDS)
    return {**payload, "cached": False, "cache_ttl_remaining": CHART_CACHE_TTL_SECONDS}
