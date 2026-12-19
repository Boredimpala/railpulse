from __future__ import annotations

import json
import re
import ssl
import threading
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

import httpx
import requests
from requests.adapters import HTTPAdapter

from ntes import client as ntes_client_module
from ntes.exceptions import NTESCryptoError, NTESError

from .config import (
    LOCAL_TRAINS_PATH,
    NTES_RETRIES,
    NTES_TIMEOUT_SECONDS,
    RAILCORE_API_KEY,
    RAILCORE_BASE_URL,
)

IST = timezone(timedelta(hours=5, minutes=30))
_MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
_INVALID_TIME_TOKENS = {"", "source", "destination", "**ua**", "--", "na", "n/a", "nil"}
_STATUS_MAP = {0: "scheduled", 1: "live", 2: "completed"}

_patch_lock = threading.Lock()
_patched = False
_thread_local = threading.local()
_local_trains_cache: Optional[List[Dict[str, Any]]] = None


class ProviderError(Exception):
    """Structured upstream error returned as clean JSON by FastAPI."""

    def __init__(self, status_code: int, error: str, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.error = error
        self.message = message


def _safe_new_session() -> requests.Session:
    """Create a requests.Session compatible with both OpenSSL and macOS LibreSSL."""
    context = ssl.create_default_context()
    try:
        context.set_ciphers("DEFAULT@SECLEVEL=1")
    except ssl.SSLError:
        # LibreSSL does not support OpenSSL's @SECLEVEL syntax.
        context.set_ciphers("DEFAULT")

    adapter = HTTPAdapter()
    adapter.init_poolmanager(10, 10, ssl_context=context)

    session = requests.Session()
    session.mount("https://", adapter)
    return session


def _ensure_ntes_patched() -> None:
    global _patched
    if _patched:
        return
    with _patch_lock:
        if not _patched:
            ntes_client_module._new_session = _safe_new_session
            _patched = True


def _get_ntes_client() -> ntes_client_module.NTESClient:
    """Return a thread-local NTESClient with a reusable HTTP session."""
    _ensure_ntes_patched()
    client = getattr(_thread_local, "ntes_client", None)
    if client is None:
        client = ntes_client_module.NTESClient(
            timeout=NTES_TIMEOUT_SECONDS,
            retries=NTES_RETRIES,
        )
        _thread_local.ntes_client = client
    return client


def today_ist_str() -> str:
    return datetime.now(IST).date().isoformat()


def iso_to_ntes_date(iso_date: str) -> str:
    """Convert YYYY-MM-DD to locale-independent DD-Mon-YYYY expected by NTES."""
    parsed = date.fromisoformat(iso_date)
    return f"{parsed.day:02d}-{_MONTHS[parsed.month - 1]}-{parsed.year}"


def _clean_str(value: Any) -> Optional[str]:
    if value is None:
        return None
    text = str(value).strip()
    return text if text else None


def _is_valid_time(value: Optional[str]) -> bool:
    if not value:
        return False
    return value.strip().lower() not in _INVALID_TIME_TOKENS


def parse_delay_minutes(raw: Any) -> Optional[int]:
    """Parse NTES delay formats ('On Time', '00:24', '01:26', '77', '-5', etc.) into int minutes."""
    if raw is None:
        return None
    if isinstance(raw, (int, float)) and not isinstance(raw, bool):
        return int(raw)

    text = str(raw).strip()
    if not text or text.lower() in _INVALID_TIME_TOKENS:
        return None
    if text.lower() in {"on time", "ontime", "rt", "right time"}:
        return 0

    # Plain signed integer minutes, e.g. "77" or "-5"
    if re.fullmatch(r"[+-]?\d+", text):
        return int(text)

    # HH:MM format, e.g. "00:09" or "01:26"
    match = re.fullmatch(r"([+-]?)(\d{1,3}):(\d{2})", text)
    if match:
        sign = -1 if match.group(1) == "-" else 1
        return sign * (int(match.group(2)) * 60 + int(match.group(3)))

    # Fallback: "2h 15m" or "15 min"
    hours_match = re.search(r"(\d+)\s*h", text, re.IGNORECASE)
    mins_match = re.search(r"(\d+)\s*m", text, re.IGNORECASE)
    if hours_match or mins_match:
        total = (int(hours_match.group(1)) * 60 if hours_match else 0) + (
            int(mins_match.group(1)) if mins_match else 0
        )
        return -total if "early" in text.lower() or text.startswith("-") else total

    return None


def _parse_int(raw: Any, default: int = 0) -> int:
    if raw is None or isinstance(raw, bool):
        return default
    if isinstance(raw, (int, float)):
        return int(raw)
    try:
        return int(str(raw).strip())
    except ValueError:
        return default


def _parse_ntes_live(raw: Any, train_no: str, run_date: str, ntes_date: str) -> Tuple[Dict[str, Any], List[Dict[str, Any]]]:
    if not isinstance(raw, dict):
        raise ProviderError(502, "invalid_upstream_response", "Unexpected response format from NTES.")

    raw_stations = raw.get("STNS")
    if not isinstance(raw_stations, list) or len(raw_stations) == 0 or not raw.get("TN"):
        alert = _clean_str(raw.get("AlertMsg"))
        msg = alert or f"No running status found for train {train_no} on {run_date}."
        raise ProviderError(404, "not_found", msg)

    stations: List[Dict[str, Any]] = []
    passed_arrivals: List[Dict[str, Any]] = []

    for idx, st in enumerate(raw_stations, start=1):
        code = (_clean_str(st.get("SC")) or "").upper()
        name = _clean_str(st.get("SN")) or code
        if not code:
            continue

        sta_raw = _clean_str(st.get("STA"))
        std_raw = _clean_str(st.get("STD"))
        eta_raw = _clean_str(st.get("ETA"))
        etd_raw = _clean_str(st.get("ETD"))

        isa = bool(st.get("ISA"))
        isd = bool(st.get("ISD"))

        scheduled_arr = sta_raw if _is_valid_time(sta_raw) else None
        scheduled_dep = std_raw if _is_valid_time(std_raw) else None
        expected_arr = eta_raw if _is_valid_time(eta_raw) else None
        expected_dep = etd_raw if _is_valid_time(etd_raw) else None

        actual_arr = expected_arr if isa else None
        actual_dep = expected_dep if isd else None

        eta_unavailable = (eta_raw or "").lower() == "**ua**"
        etd_unavailable = (etd_raw or "").lower() == "**ua**"

        arr_delay_min = None if eta_unavailable else parse_delay_minutes(st.get("DARR"))
        dep_delay_min = None if etd_unavailable else parse_delay_minutes(st.get("DDEP"))
        delay_min = arr_delay_min if arr_delay_min is not None else dep_delay_min

        platform = _clean_str(st.get("PF"))
        has_arrived = isa and actual_arr is not None

        station_entry: Dict[str, Any] = {
            "sr": _parse_int(st.get("Sr"), idx),
            "station_code": code,
            "station_name": name,
            "distance_km": _parse_int(st.get("DIST"), 0),
            "scheduled_arr": scheduled_arr,
            "scheduled_dep": scheduled_dep,
            "expected_arr": expected_arr,
            "expected_dep": expected_dep,
            "actual_arr": actual_arr,
            "actual_dep": actual_dep,
            "arr_delay_min": arr_delay_min,
            "dep_delay_min": dep_delay_min,
            "delay_min": delay_min,
            "has_arrived": has_arrived,
            "has_departed": isd,
            "platform": platform,
            "is_source": (sta_raw or "").lower() == "source",
            "is_destination": (std_raw or "").lower() == "destination",
            "eta_unavailable": eta_unavailable,
        }
        stations.append(station_entry)

        if has_arrived:
            passed_arrivals.append(
                {
                    "train_no": str(raw.get("TN")).strip(),
                    "run_date": run_date,
                    "station_code": code,
                    "station_name": name,
                    "scheduled_arr": scheduled_arr,
                    "actual_arr": actual_arr,
                    "delay_min": arr_delay_min,
                    "platform": platform,
                }
            )

    run_status_code = _parse_int(raw.get("TRUNST"), 0)
    is_arrived_dstn = bool(raw.get("isArrDSTN"))
    status = "completed" if is_arrived_dstn else _STATUS_MAP.get(run_status_code, "unknown")

    coach_position: List[str] = []
    if raw.get("coachPositionFlag") and raw_stations:
        raw_coaches = _clean_str(raw_stations[0].get("departureCoachPosition"))
        if raw_coaches:
            coach_position = [c.strip() for c in raw_coaches.split("-") if c.strip()]

    payload: Dict[str, Any] = {
        "train_no": str(raw.get("TN")).strip(),
        "train_name": _clean_str(raw.get("TNM")) or "",
        "run_date": run_date,
        "ntes_date": ntes_date,
        "provider": "ntes",
        "source": (_clean_str(raw.get("SRC")) or "").upper(),
        "source_name": _clean_str(raw.get("SRCN")) or "",
        "destination": (_clean_str(raw.get("DSTN")) or "").upper(),
        "destination_name": _clean_str(raw.get("DSTNN")) or "",
        "status": status,
        "is_arrived_destination": is_arrived_dstn,
        "delay_min": _parse_int(raw.get("LDEL"), 0),
        "total_distance_km": _parse_int(raw.get("TTLDIST"), 0),
        "distance_covered_km": _parse_int(raw.get("LDSRC"), 0),
        "current_position": _clean_str(raw.get("CPOS")) or "",
        "last_station_code": (_clean_str(raw.get("LSTN")) or "").upper() or None,
        "last_station_name": _clean_str(raw.get("LSTNN")),
        "next_station_code": (_clean_str(raw.get("NSTN")) or "").upper() or None,
        "next_station_name": _clean_str(raw.get("NSTNN")),
        "next_stop_code": (_clean_str(raw.get("NPSTN")) or "").upper() or None,
        "next_stop_name": _clean_str(raw.get("NPSTNN")),
        "last_updated": _clean_str(raw.get("LUPDT")),
        "last_updated_full": _clean_str(raw.get("LUPDFULL")),
        "alert_msg": _clean_str(raw.get("AlertMsg")),
        "coach_position": coach_position,
        "stations_passed_logged": len(passed_arrivals),
        "stations": stations,
    }
    return payload, passed_arrivals


def fetch_ntes_live(train_no: str, run_date: str) -> Tuple[Dict[str, Any], List[Dict[str, Any]]]:
    ntes_date = iso_to_ntes_date(run_date)
    client = _get_ntes_client()
    try:
        raw = client.live_status(train_no, ntes_date)
    except NTESCryptoError as exc:
        raise ProviderError(502, "upstream_decrypt_error", f"Failed to decode NTES response: {exc}") from exc
    except NTESError as exc:
        detail = str(exc)
        lowered = detail.lower()
        if "timed out" in lowered or "timeout" in lowered:
            raise ProviderError(504, "upstream_timeout", f"NTES request timed out for train {train_no}.") from exc
        if any(tok in lowered for tok in ("invalid train", "not running", "no data", "not found")):
            raise ProviderError(404, "not_found", detail) from exc
        raise ProviderError(502, "upstream_error", f"NTES request failed: {detail}") from exc
    except Exception as exc:
        raise ProviderError(502, "upstream_error", f"Unexpected error fetching live status: {exc}") from exc

    return _parse_ntes_live(raw, train_no, run_date, ntes_date)


async def fetch_railcore_live(train_no: str, run_date: str) -> Tuple[Dict[str, Any], List[Dict[str, Any]]]:
    """Optional RailCore provider used when RAILCORE_API_KEY is configured."""
    url = f"{RAILCORE_BASE_URL}/trains/{train_no}/live"
    headers = {
        "X-RailCore-Key": RAILCORE_API_KEY,
        "Accept": "application/json",
    }
    try:
        async with httpx.AsyncClient(timeout=NTES_TIMEOUT_SECONDS) as client:
            resp = await client.get(url, params={"date": run_date}, headers=headers)
    except httpx.TimeoutException as exc:
        raise ProviderError(504, "upstream_timeout", f"RailCore request timed out for train {train_no}.") from exc
    except httpx.HTTPError as exc:
        raise ProviderError(502, "upstream_error", f"RailCore request failed: {exc}") from exc

    if resp.status_code == 404:
        raise ProviderError(404, "not_found", f"No running status found for train {train_no} on {run_date}.")
    if resp.status_code >= 400:
        raise ProviderError(
            502,
            "upstream_error",
            f"RailCore returned HTTP {resp.status_code}.",
        )

    try:
        body = resp.json()
    except ValueError as exc:
        raise ProviderError(502, "invalid_upstream_response", "RailCore returned invalid JSON.") from exc

    data = body.get("data", body) if isinstance(body, dict) else {}
    if not isinstance(data, dict):
        raise ProviderError(502, "invalid_upstream_response", "Unexpected RailCore payload shape.")

    raw_stops = data.get("stations") or data.get("route") or data.get("stops") or []
    stations: List[Dict[str, Any]] = []
    passed_arrivals: List[Dict[str, Any]] = []

    for idx, st in enumerate(raw_stops, start=1):
        code = (_clean_str(st.get("station_code") or st.get("code")) or "").upper()
        name = _clean_str(st.get("station_name") or st.get("name")) or code
        if not code:
            continue

        scheduled_arr = _clean_str(st.get("scheduled_arr") or st.get("sta"))
        actual_arr = _clean_str(st.get("actual_arr") or st.get("ata"))
        delay_min = parse_delay_minutes(st.get("delay_min", st.get("delay")))
        platform = _clean_str(st.get("platform") or st.get("pf"))
        has_arrived = bool(st.get("has_arrived", st.get("departed") or actual_arr is not None))

        entry: Dict[str, Any] = {
            "sr": _parse_int(st.get("sr"), idx),
            "station_code": code,
            "station_name": name,
            "distance_km": _parse_int(st.get("distance_km", st.get("km")), 0),
            "scheduled_arr": scheduled_arr if _is_valid_time(scheduled_arr) else None,
            "scheduled_dep": _clean_str(st.get("scheduled_dep") or st.get("std")),
            "expected_arr": _clean_str(st.get("expected_arr") or st.get("eta")),
            "expected_dep": _clean_str(st.get("expected_dep") or st.get("etd")),
            "actual_arr": actual_arr if _is_valid_time(actual_arr) else None,
            "actual_dep": _clean_str(st.get("actual_dep") or st.get("atd")),
            "arr_delay_min": delay_min,
            "dep_delay_min": parse_delay_minutes(st.get("dep_delay_min")),
            "delay_min": delay_min,
            "has_arrived": has_arrived and _is_valid_time(actual_arr),
            "has_departed": bool(st.get("has_departed", False)),
            "platform": platform,
            "is_source": bool(st.get("is_source", idx == 1)),
            "is_destination": bool(st.get("is_destination", idx == len(raw_stops))),
            "eta_unavailable": False,
        }
        stations.append(entry)

        if entry["has_arrived"]:
            passed_arrivals.append(
                {
                    "train_no": train_no,
                    "run_date": run_date,
                    "station_code": code,
                    "station_name": name,
                    "scheduled_arr": entry["scheduled_arr"],
                    "actual_arr": entry["actual_arr"],
                    "delay_min": entry["delay_min"],
                    "platform": platform,
                }
            )

    payload: Dict[str, Any] = {
        "train_no": str(data.get("train_no") or train_no),
        "train_name": _clean_str(data.get("train_name") or data.get("name")) or "",
        "run_date": run_date,
        "provider": "railcore",
        "source": (_clean_str(data.get("source") or data.get("from")) or "").upper(),
        "source_name": _clean_str(data.get("source_name")) or "",
        "destination": (_clean_str(data.get("destination") or data.get("to")) or "").upper(),
        "destination_name": _clean_str(data.get("destination_name")) or "",
        "status": _clean_str(data.get("status")) or "live",
        "is_arrived_destination": bool(data.get("is_arrived_destination", False)),
        "delay_min": _parse_int(data.get("delay_min", data.get("delay")), 0),
        "total_distance_km": _parse_int(data.get("total_distance_km"), 0),
        "distance_covered_km": _parse_int(data.get("distance_covered_km"), 0),
        "current_position": _clean_str(data.get("current_position") or data.get("message")) or "",
        "last_station_code": _clean_str(data.get("last_station_code")),
        "last_station_name": _clean_str(data.get("last_station_name")),
        "next_station_code": _clean_str(data.get("next_station_code")),
        "next_station_name": _clean_str(data.get("next_station_name")),
        "next_stop_code": _clean_str(data.get("next_stop_code")),
        "next_stop_name": _clean_str(data.get("next_stop_name")),
        "last_updated": _clean_str(data.get("last_updated")),
        "last_updated_full": _clean_str(data.get("last_updated_full")),
        "alert_msg": _clean_str(data.get("alert_msg")),
        "coach_position": data.get("coach_position") if isinstance(data.get("coach_position"), list) else [],
        "stations_passed_logged": len(passed_arrivals),
        "stations": stations,
    }
    return payload, passed_arrivals


def _load_local_trains() -> List[Dict[str, Any]]:
    global _local_trains_cache
    if _local_trains_cache is None:
        try:
            with LOCAL_TRAINS_PATH.open("r", encoding="utf-8") as f:
                data = json.load(f)
                _local_trains_cache = data if isinstance(data, list) else []
        except (OSError, ValueError):
            _local_trains_cache = []
    return _local_trains_cache


def search_local_trains(query: str, limit: int = 20) -> List[Dict[str, Any]]:
    q = query.strip().lower()
    if not q:
        return []
    matches: List[Dict[str, Any]] = []
    for item in _load_local_trains():
        train_no = str(item.get("train_no", "")).lower()
        train_name = str(item.get("train_name", "")).lower()
        source = str(item.get("source", "")).lower()
        destination = str(item.get("destination", "")).lower()
        if q in train_no or q in train_name or q == source or q == destination:
            matches.append(item)
            if len(matches) >= limit:
                break
    return matches


def search_ntes_trains(query: str, limit: int = 20) -> List[Dict[str, Any]]:
    client = _get_ntes_client()
    try:
        raw = client.search(query.strip())
    except (NTESError, NTESCryptoError) as exc:
        raise ProviderError(502, "upstream_error", f"NTES search failed: {exc}") from exc
    except Exception as exc:
        raise ProviderError(502, "upstream_error", f"Unexpected error during search: {exc}") from exc

    trains = raw.get("Trains") if isinstance(raw, dict) else None
    if not isinstance(trains, list):
        return []

    results: List[Dict[str, Any]] = []
    for t in trains[:limit]:
        results.append(
            {
                "train_no": str(t.get("TrainNumber") or "").strip(),
                "train_name": _clean_str(t.get("TrainName")) or "",
                "type": _clean_str(t.get("Type")),
                "source": (_clean_str(t.get("Source")) or "").upper(),
                "source_name": _clean_str(t.get("SourceName")) or "",
                "destination": (_clean_str(t.get("Destination")) or "").upper(),
                "destination_name": _clean_str(t.get("DestinationName")) or "",
            }
        )
    return results
