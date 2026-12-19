from __future__ import annotations

import asyncio
import logging
import re
from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Any, Dict, List, Optional, Tuple

import httpx

from .config import IRCTC_RETRIES, IRCTC_TIMEOUT_SECONDS
from .providers import (
    ProviderError,
    _clean_str,
    _get_ntes_client,
    _load_local_trains,
    iso_to_ntes_date,
    today_ist_str,
)

logger = logging.getLogger("railpulse.charts")
if not logger.handlers:
    _handler = logging.StreamHandler()
    _handler.setFormatter(logging.Formatter("[%(levelname)s] %(name)s: %(message)s"))
    logger.addHandler(_handler)
    logger.setLevel(logging.INFO)
    logger.propagate = False

IRCTC_BASE = "https://www.irctc.co.in"
_IRCTC_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36"
    ),
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "en-GB,en-IN;q=0.9,en-US;q=0.8,en;q=0.7",
    "Origin": IRCTC_BASE,
    "Referer": f"{IRCTC_BASE}/online-charts/",
    "Content-Type": "application/json",
}

_CHAIR_CLASSES = {"CC", "EC", "EA", "2S", "VS", "VC"}
_SLEEPER_BERTH_MAP = {
    "L": "LB",
    "LB": "LB",
    "LOWER": "LB",
    "M": "MB",
    "MB": "MB",
    "MIDDLE": "MB",
    "U": "UB",
    "UB": "UB",
    "UPPER": "UB",
    "R": "SL",
    "SL": "SL",
    "SIDE LOWER": "SL",
    "P": "SU",
    "SU": "SU",
    "SIDE UPPER": "SU",
    "SM": "SM",
    "WS": "W",
    "W": "W",
    "AS": "A",
    "A": "A",
}
_CHAIR_SEAT_MAP = {
    "W": "W",
    "WS": "W",
    "WINDOW": "W",
    "M": "M",
    "MS": "M",
    "MIDDLE": "M",
    "A": "A",
    "AS": "A",
    "AISLE": "A",
}


@dataclass
class TrainChartMeta:
    origin_code: Optional[str] = None
    origin_departure_time: Optional[str] = None
    is_multiday: bool = False
    station_map: Dict[str, str] = field(default_factory=dict)


def format_chart_not_ready_message(origin_departure_time: Optional[str]) -> str:
    dep = _clean_str(origin_departure_time)
    if dep:
        # Extract HH:MM cleanly in case a date suffix is present.
        match = re.search(r"(\d{1,2}:\d{2})", dep)
        clock = match.group(1) if match else dep
        return f"Chart not prepared yet · usually ready ~4 hrs before departure ({clock})"
    return "Chart not prepared yet · usually ready ~4 hrs before departure"


def normalize_berth_type(raw_code: Optional[str], class_code: Optional[str]) -> str:
    code = (_clean_str(raw_code) or "").upper()
    if not code:
        return "UNKNOWN"
    cls = (_clean_str(class_code) or "").upper()
    if cls in _CHAIR_CLASSES:
        return _CHAIR_SEAT_MAP.get(code, code)
    return _SLEEPER_BERTH_MAP.get(code, code)


def _coach_sort_key(coach_name: str) -> Tuple[str, int, str]:
    match = re.fullmatch(r"([A-Za-z]+)(\d+)", coach_name.strip())
    if match:
        return (match.group(1).upper(), int(match.group(2)), coach_name.upper())
    return (coach_name.upper(), 0, coach_name.upper())


def _is_chart_not_prepared_error(error_msg: Optional[str]) -> bool:
    if not error_msg:
        return False
    lowered = error_msg.lower()
    return any(
        token in lowered
        for token in (
            "chart not prepared",
            "chart is not prepared",
            "not prepared",
            "no chart",
            "charting not done",
            "data not found",
            "train not found",
        )
    )


def _extract_clock(raw: Optional[str]) -> Optional[str]:
    text = _clean_str(raw)
    if not text:
        return None
    match = re.search(r"(\d{1,2}:\d{2})", text)
    return match.group(1) if match else None


def _is_travel_time_multiday(travel_time: Optional[str]) -> bool:
    text = _clean_str(travel_time)
    if not text:
        return False
    match = re.match(r"^(\d+):\d{2}$", text)
    return bool(match and int(match.group(1)) >= 24)


def fetch_train_meta_from_ntes(train_no: str) -> TrainChartMeta:
    """Fetch origin code (first stop), departure time, multi-day flag, and station map from NTES."""
    meta = TrainChartMeta()
    client = _get_ntes_client()

    try:
        sched = client.schedule(train_no)
        if isinstance(sched, dict):
            src = _clean_str(sched.get("Source"))
            src_name = _clean_str(sched.get("SourceName"))
            dst = _clean_str(sched.get("Destination"))
            dst_name = _clean_str(sched.get("DestinationName"))
            if src and src_name:
                meta.station_map[src.upper()] = src_name
            if dst and dst_name:
                meta.station_map[dst.upper()] = dst_name

            stns = (
                sched.get("stations")
                or sched.get("stationList")
                or sched.get("STNS")
                or sched.get("Stations")
                or []
            )
            if isinstance(stns, list) and stns:
                for st in stns:
                    if not isinstance(st, dict):
                        continue
                    code = _clean_str(
                        st.get("StationCode")
                        or st.get("stationCode")
                        or st.get("SC")
                        or st.get("stnCode")
                    )
                    name = _clean_str(
                        st.get("StationName")
                        or st.get("stationName")
                        or st.get("SN")
                        or st.get("stnName")
                    )
                    if code and name:
                        meta.station_map[code.upper()] = name

                first = stns[0]
                if isinstance(first, dict):
                    first_code = _clean_str(
                        first.get("StationCode")
                        or first.get("stationCode")
                        or first.get("SC")
                        or first.get("stnCode")
                    )
                    if first_code:
                        meta.origin_code = first_code.upper()
                    meta.origin_departure_time = _extract_clock(
                        first.get("STD") or first.get("std")
                    )

                last = stns[-1]
                if isinstance(last, dict):
                    last_day = last.get("Day")
                    if isinstance(last_day, (int, float)) and last_day > 1:
                        meta.is_multiday = True
                    elif isinstance(last_day, str) and last_day.strip().isdigit() and int(last_day.strip()) > 1:
                        meta.is_multiday = True

            if not meta.is_multiday and _is_travel_time_multiday(sched.get("TravelTime")):
                meta.is_multiday = True

            if not meta.origin_code and src:
                meta.origin_code = src.upper()
    except Exception as exc:
        logger.warning("NTES schedule lookup failed for %s: %s", train_no, exc)

    if not meta.origin_code:
        try:
            info = client.train_info(train_no)
            if isinstance(info, dict):
                src = _clean_str(info.get("Src"))
                src_name = _clean_str(info.get("SrcName"))
                dst = _clean_str(info.get("Dstn"))
                dst_name = _clean_str(info.get("DstnName"))
                if src:
                    meta.origin_code = src.upper()
                    if src_name:
                        meta.station_map.setdefault(src.upper(), src_name)
                if dst and dst_name:
                    meta.station_map.setdefault(dst.upper(), dst_name)
        except Exception as exc:
            logger.warning("NTES train_info lookup failed for %s: %s", train_no, exc)

    if not meta.origin_code:
        for item in _load_local_trains():
            if str(item.get("train_no", "")).strip() == train_no:
                src = _clean_str(item.get("source"))
                src_name = _clean_str(item.get("source_name"))
                dst = _clean_str(item.get("destination"))
                dst_name = _clean_str(item.get("destination_name"))
                if src:
                    meta.origin_code = src.upper()
                    if src_name:
                        meta.station_map.setdefault(src.upper(), src_name)
                if dst and dst_name:
                    meta.station_map.setdefault(dst.upper(), dst_name)
                break

    return meta


def is_instance_currently_running(train_no: str, iso_date: str) -> Optional[bool]:
    """Check NTES train_info instances to see if `iso_date`'s run is currently active (trainStatus == 1).

    Returns True/False when known, or None if NTES lookup fails.
    """
    try:
        ntes_date = iso_to_ntes_date(iso_date)
        info = _get_ntes_client().train_info(train_no)
        instances = info.get("vInstanceList") if isinstance(info, dict) else None
        if not isinstance(instances, list):
            return None
        for inst in instances:
            if not isinstance(inst, dict):
                continue
            if str(inst.get("startDate") or "").strip().lower() == ntes_date.lower():
                status = inst.get("trainStatus")
                is_running = status == 1
                logger.info(
                    "train=%s instance=%s trainStatus=%s position=%r",
                    train_no,
                    iso_date,
                    status,
                    inst.get("trainPosition"),
                )
                return is_running
        return False
    except Exception as exc:
        logger.warning("Could not verify running instance for %s on %s: %s", train_no, iso_date, exc)
        return None


async def _irctc_post(
    client: httpx.AsyncClient,
    path: str,
    body: Dict[str, Any],
    retries: int = IRCTC_RETRIES,
) -> Dict[str, Any]:
    url = f"{IRCTC_BASE}{path}"
    last_exc: Optional[Exception] = None

    for attempt in range(retries + 1):
        try:
            resp = await client.post(url, json=body)
        except httpx.TimeoutException as exc:
            last_exc = exc
            logger.warning(
                "IRCTC timeout path=%s attempt=%d/%d body=%s",
                path,
                attempt + 1,
                retries + 1,
                body,
            )
            if attempt < retries:
                await asyncio.sleep(0.4)
                continue
            raise ProviderError(
                504,
                "upstream_timeout",
                f"IRCTC charts request timed out ({path}). Please try again.",
            ) from exc
        except httpx.HTTPError as exc:
            last_exc = exc
            logger.warning(
                "IRCTC HTTP error path=%s attempt=%d/%d error=%s body=%s",
                path,
                attempt + 1,
                retries + 1,
                exc,
                body,
            )
            if attempt < retries:
                await asyncio.sleep(0.4)
                continue
            raise ProviderError(
                502,
                "upstream_error",
                f"IRCTC charts request failed ({path}): {exc}",
            ) from exc

        if resp.status_code != 200:
            logger.warning(
                "IRCTC non-200 path=%s status=%d body=%s response=%r",
                path,
                resp.status_code,
                body,
                resp.text[:300],
            )
            raise ProviderError(
                502,
                "upstream_error",
                f"IRCTC charts returned HTTP {resp.status_code} for {path}.",
            )

        try:
            data = resp.json()
        except ValueError as exc:
            logger.warning(
                "IRCTC invalid JSON path=%s body=%s response=%r",
                path,
                body,
                resp.text[:300],
            )
            raise ProviderError(
                502,
                "invalid_upstream_response",
                f"IRCTC charts returned invalid JSON for {path}.",
            ) from exc

        if not isinstance(data, dict):
            logger.warning("IRCTC unexpected payload path=%s type=%s", path, type(data).__name__)
            raise ProviderError(
                502,
                "invalid_upstream_response",
                f"Unexpected IRCTC response shape for {path}.",
            )
        return data

    raise ProviderError(502, "upstream_error", f"IRCTC charts request failed: {last_exc}")


def _parse_coaches(
    raw_cdd: Any,
    vacant_counts: Dict[str, int],
    queried_class: Optional[str] = None,
) -> List[Dict[str, Any]]:
    if not isinstance(raw_cdd, list):
        return []

    queried_upper = queried_class.upper() if queried_class else None
    coaches: List[Dict[str, Any]] = []
    seen = set()
    for item in raw_cdd:
        if not isinstance(item, dict):
            continue
        coach_name = (_clean_str(item.get("coachName")) or "").upper()
        class_code = (_clean_str(item.get("classCode")) or "").upper()
        if not coach_name or coach_name in seen:
            continue
        seen.add(coach_name)
        raw_vacant = item.get("vacantBerths")
        vacant_from_comp = int(raw_vacant) if isinstance(raw_vacant, (int, float)) else 0
        if coach_name in vacant_counts:
            vacant_val: Optional[int] = vacant_counts[coach_name]
        elif queried_upper and class_code == queried_upper and vacant_counts:
            vacant_val = 0
        elif vacant_from_comp > 0:
            vacant_val = vacant_from_comp
        else:
            vacant_val = None
        pos = item.get("positionFromEngine")
        coaches.append(
            {
                "coach": coach_name,
                "class_code": class_code,
                "position_from_engine": int(pos) if isinstance(pos, (int, float)) else 0,
                "vacant_berths": vacant_val,
            }
        )

    coaches.sort(key=lambda c: _coach_sort_key(c["coach"]))
    return coaches


def _parse_berths(
    raw_bdd: Any,
    class_code: str,
    station_map: Dict[str, str],
) -> List[Dict[str, Any]]:
    if not isinstance(raw_bdd, list):
        return []

    berths: List[Dict[str, Any]] = []
    for item in raw_bdd:
        if not isinstance(item, dict):
            continue
        berth_no_raw = item.get("berthNo", item.get("berthNumber"))
        try:
            berth_no = int(berth_no_raw)
        except (TypeError, ValueError):
            continue

        berth_type = normalize_berth_type(item.get("berthCode"), class_code)
        raw_bsd = item.get("bsd")
        segments: List[Dict[str, Any]] = []

        if isinstance(raw_bsd, list) and raw_bsd:
            sorted_splits = sorted(
                (s for s in raw_bsd if isinstance(s, dict)),
                key=lambda s: int(s.get("splitNo", 0)) if str(s.get("splitNo", "")).isdigit() else 0,
            )
            for seg in sorted_splits:
                from_code = (_clean_str(seg.get("from")) or "").upper()
                to_code = (_clean_str(seg.get("to")) or "").upper()
                occ_raw = seg.get("occupancy")
                occupied = (
                    bool(occ_raw)
                    if isinstance(occ_raw, bool)
                    else str(occ_raw).strip().lower() == "true"
                )
                segments.append(
                    {
                        "from_code": from_code,
                        "from_name": station_map.get(from_code, from_code),
                        "to_code": to_code,
                        "to_name": station_map.get(to_code, to_code),
                        "occupied": occupied,
                        "quota": _clean_str(seg.get("quota")),
                        "split_no": int(seg.get("splitNo")) if isinstance(seg.get("splitNo"), (int, float)) else None,
                    }
                )
        else:
            from_code = (_clean_str(item.get("from")) or "").upper()
            to_code = (_clean_str(item.get("to")) or "").upper()
            if from_code or to_code:
                segments.append(
                    {
                        "from_code": from_code,
                        "from_name": station_map.get(from_code, from_code),
                        "to_code": to_code,
                        "to_name": station_map.get(to_code, to_code),
                        "occupied": False,
                        "quota": _clean_str(item.get("quotaCntStn")),
                        "split_no": 1,
                    }
                )

        has_vacant_segment = any(not seg["occupied"] for seg in segments)
        berths.append(
            {
                "berth_no": berth_no,
                "berth_type": berth_type,
                "berth_code_raw": _clean_str(item.get("berthCode")),
                "cabin": _clean_str(item.get("cabinCoupeNameNo")),
                "enabled": bool(item.get("enable", True)),
                "from_code": (_clean_str(item.get("from")) or "").upper() or None,
                "to_code": (_clean_str(item.get("to")) or "").upper() or None,
                "has_vacant_segment": has_vacant_segment,
                "segments": segments,
            }
        )

    berths.sort(key=lambda b: b["berth_no"])
    return berths


def _parse_vacant_berths(
    raw_vbd: Any,
    station_map: Dict[str, str],
) -> Tuple[Dict[str, int], List[Dict[str, Any]]]:
    """Return (per_coach_vacant_count, normalized_vacant_segments)."""
    if not isinstance(raw_vbd, list):
        return {}, []

    counts: Dict[str, int] = {}
    items: List[Dict[str, Any]] = []
    seen_berths: Dict[str, set] = {}

    for entry in raw_vbd:
        if not isinstance(entry, dict):
            continue
        coach_name = (_clean_str(entry.get("coachName")) or "").upper()
        if not coach_name:
            continue
        berth_no_raw = entry.get("berthNumber", entry.get("berthNo"))
        try:
            berth_no = int(berth_no_raw)
        except (TypeError, ValueError):
            continue

        from_code = (_clean_str(entry.get("from")) or "").upper()
        to_code = (_clean_str(entry.get("to")) or "").upper()

        seen_berths.setdefault(coach_name, set()).add(berth_no)
        items.append(
            {
                "coach": coach_name,
                "berth_no": berth_no,
                "from_code": from_code,
                "from_name": station_map.get(from_code, from_code),
                "to_code": to_code,
                "to_name": station_map.get(to_code, to_code),
                "split_no": int(entry.get("splitNo")) if isinstance(entry.get("splitNo"), (int, float)) else None,
            }
        )

    for coach_name, berth_set in seen_berths.items():
        counts[coach_name] = len(berth_set)

    return counts, items


def _comp_has_chart(comp: Dict[str, Any]) -> bool:
    error_msg = _clean_str(comp.get("error"))
    raw_cdd = comp.get("cdd")
    return not error_msg and isinstance(raw_cdd, list) and len(raw_cdd) > 0


async def fetch_seat_chart(
    train_no: str,
    run_date: str,
    requested_coach: Optional[str],
    boarding_station: str,
    station_map: Dict[str, str],
    origin_departure_time: Optional[str] = None,
    is_multiday: bool = False,
) -> Dict[str, Any]:
    """Fetch IRCTC online-charts occupancy with previous-day retry for active multi-day trains."""
    boarding = boarding_station.upper()
    today_ist = today_ist_str()
    timeout = httpx.Timeout(IRCTC_TIMEOUT_SECONDS)

    async with httpx.AsyncClient(
        headers=_IRCTC_HEADERS,
        timeout=timeout,
        limits=httpx.Limits(max_keepalive_connections=0),
    ) as client:
        matched_date = run_date
        retried_previous_date = False

        comp = await _irctc_post(
            client,
            "/online-charts/api/trainComposition",
            {"trainNo": train_no, "jDate": run_date, "boardingStation": boarding},
        )
        error_msg = _clean_str(comp.get("error"))

        if not _comp_has_chart(comp):
            logger.info(
                "IRCTC trainComposition unavailable train=%s jDate=%s boarding=%s error=%r statusDto=%s",
                train_no,
                run_date,
                boarding,
                error_msg,
                comp.get("chartStatusResponseDto"),
            )

            # Retry once with yesterday's IST origin start date if today's chart isn't ready
            # on a multi-day train whose previous run is currently running.
            if (
                run_date == today_ist
                and is_multiday
                and (not error_msg or _is_chart_not_prepared_error(error_msg))
            ):
                yesterday_ist = (date.fromisoformat(run_date) - timedelta(days=1)).isoformat()
                running_yesterday = await asyncio.to_thread(
                    is_instance_currently_running, train_no, yesterday_ist
                )
                if running_yesterday is not False:
                    logger.info(
                        "Retrying IRCTC trainComposition for active multi-day train=%s with yesterday jDate=%s (running=%s)",
                        train_no,
                        yesterday_ist,
                        running_yesterday,
                    )
                    retry_comp = await _irctc_post(
                        client,
                        "/online-charts/api/trainComposition",
                        {
                            "trainNo": train_no,
                            "jDate": yesterday_ist,
                            "boardingStation": boarding,
                        },
                    )
                    if _comp_has_chart(retry_comp):
                        comp = retry_comp
                        error_msg = None
                        matched_date = yesterday_ist
                        retried_previous_date = True
                        logger.info(
                            "IRCTC retry succeeded train=%s matched chart_date=%s boarding=%s",
                            train_no,
                            matched_date,
                            boarding,
                        )
                    else:
                        retry_err = _clean_str(retry_comp.get("error"))
                        logger.info(
                            "IRCTC retry unavailable train=%s jDate=%s boarding=%s error=%r",
                            train_no,
                            yesterday_ist,
                            boarding,
                            retry_err,
                        )

        if not _comp_has_chart(comp):
            if not error_msg or _is_chart_not_prepared_error(error_msg):
                return {
                    "train_no": train_no,
                    "train_name": _clean_str(comp.get("trainName")),
                    "run_date": run_date,
                    "chart_date": None,
                    "retried_previous_date": retried_previous_date,
                    "boarding_station": boarding,
                    "origin_departure_time": origin_departure_time,
                    "chart_ready": False,
                    "message": format_chart_not_ready_message(origin_departure_time),
                    "upstream_status": error_msg,
                    "chart_one_date": _clean_str(comp.get("chartOneDate")),
                    "chart_two_date": _clean_str(comp.get("chartTwoDate")),
                    "requested_coach": requested_coach.upper() if requested_coach else None,
                    "selected_coach": None,
                    "selected_class": None,
                    "coaches": [],
                    "berths": [],
                    "vacant_berth_summary": None,
                    "provider": "irctc_online_charts",
                }
            raise ProviderError(404, "chart_unavailable", error_msg)

        raw_cdd = comp["cdd"]
        train_source = (_clean_str(comp.get("from")) or boarding).upper()
        remote_station = (_clean_str(comp.get("remote")) or boarding).upper()
        train_start_date = _clean_str(comp.get("trainStartDate")) or matched_date

        temp_coaches = _parse_coaches(raw_cdd, {})
        target_coach: Optional[Dict[str, Any]] = None
        if requested_coach:
            req_upper = requested_coach.strip().upper()
            target_coach = next((c for c in temp_coaches if c["coach"] == req_upper), None)
        elif temp_coaches:
            target_coach = temp_coaches[0]

        if target_coach is None:
            available = ", ".join(c["coach"] for c in temp_coaches)
            return {
                "train_no": _clean_str(comp.get("trainNo")) or train_no,
                "train_name": _clean_str(comp.get("trainName")),
                "run_date": run_date,
                "chart_date": train_start_date,
                "retried_previous_date": retried_previous_date,
                "train_start_date": train_start_date,
                "boarding_station": boarding,
                "origin_departure_time": origin_departure_time,
                "remote_station": remote_station,
                "chart_ready": True,
                "message": (
                    f"Coach '{requested_coach.upper()}' is not in this train's composition. "
                    f"Available coaches: {available}"
                ),
                "chart_one_date": _clean_str(comp.get("chartOneDate")),
                "chart_two_date": _clean_str(comp.get("chartTwoDate")),
                "requested_coach": requested_coach.upper() if requested_coach else None,
                "selected_coach": None,
                "selected_class": None,
                "coaches": temp_coaches,
                "berths": [],
                "vacant_berth_summary": None,
                "provider": "irctc_online_charts",
            }

        coach_name = target_coach["coach"]
        class_code = target_coach["class_code"]
        base_body = {
            "trainNo": train_no,
            "boardingStation": boarding,
            "remoteStation": remote_station,
            "trainSourceStation": train_source,
            "jDate": train_start_date,
        }

        cc_data = await _irctc_post(
            client,
            "/online-charts/api/coachComposition",
            {**base_body, "coach": coach_name, "cls": class_code},
        )
        cc_err = _clean_str(cc_data.get("error"))
        if cc_err:
            logger.warning(
                "IRCTC coachComposition error train=%s jDate=%s coach=%s error=%r",
                train_no,
                train_start_date,
                coach_name,
                cc_err,
            )
        berths = _parse_berths(cc_data.get("bdd"), class_code, station_map)

        vacant_counts: Dict[str, int] = {}
        vacant_for_coach: List[Dict[str, Any]] = []
        vacant_chart_type: Optional[int] = None
        for chart_type in (2, 1):
            try:
                vb_data = await _irctc_post(
                    client,
                    "/online-charts/api/vacantBerth",
                    {**base_body, "cls": class_code, "chartType": chart_type},
                    retries=0,
                )
            except ProviderError:
                continue
            counts, vb_items = _parse_vacant_berths(vb_data.get("vbd"), station_map)
            if vb_items:
                vacant_counts = counts
                vacant_for_coach = [v for v in vb_items if v["coach"] == coach_name]
                vacant_chart_type = chart_type
                break

        coaches = _parse_coaches(
            raw_cdd,
            vacant_counts,
            queried_class=class_code if vacant_chart_type else None,
        )
        if not berths:
            is_not_ready = _is_chart_not_prepared_error(cc_err)
            return {
                "train_no": _clean_str(comp.get("trainNo")) or train_no,
                "train_name": _clean_str(comp.get("trainName")),
                "run_date": run_date,
                "chart_date": None if is_not_ready else train_start_date,
                "retried_previous_date": retried_previous_date,
                "train_start_date": train_start_date,
                "boarding_station": boarding,
                "origin_departure_time": origin_departure_time,
                "remote_station": remote_station,
                "chart_ready": not is_not_ready,
                "message": (
                    format_chart_not_ready_message(origin_departure_time)
                    if is_not_ready
                    else (cc_err or f"No berth layout returned for coach {coach_name}.")
                ),
                "upstream_status": cc_err,
                "chart_one_date": _clean_str(comp.get("chartOneDate")),
                "chart_two_date": _clean_str(comp.get("chartTwoDate")),
                "requested_coach": requested_coach.upper() if requested_coach else None,
                "selected_coach": coach_name,
                "selected_class": class_code,
                "coaches": coaches,
                "berths": [],
                "vacant_berth_summary": {
                    "chart_type": vacant_chart_type,
                    "class_code": class_code,
                    "vacant_segments_in_coach": len(vacant_for_coach),
                    "vacant_berths_in_coach": vacant_for_coach,
                },
                "provider": "irctc_online_charts",
            }

        berths_with_vacancy = sum(1 for b in berths if b["has_vacant_segment"])
        return {
            "train_no": _clean_str(comp.get("trainNo")) or train_no,
            "train_name": _clean_str(comp.get("trainName")),
            "run_date": run_date,
            "chart_date": train_start_date,
            "retried_previous_date": retried_previous_date,
            "train_start_date": train_start_date,
            "source": train_source,
            "source_name": station_map.get(train_source, train_source),
            "destination": (_clean_str(comp.get("destinationStation") or comp.get("to")) or "").upper(),
            "destination_name": station_map.get(
                (_clean_str(comp.get("destinationStation") or comp.get("to")) or "").upper(),
                (_clean_str(comp.get("destinationStation") or comp.get("to")) or "").upper(),
            ),
            "boarding_station": boarding,
            "origin_departure_time": origin_departure_time,
            "remote_station": remote_station,
            "next_remote_station": (_clean_str(comp.get("nextRemote")) or "").upper() or None,
            "chart_ready": True,
            "message": None,
            "chart_one_date": _clean_str(comp.get("chartOneDate")),
            "chart_two_date": _clean_str(comp.get("chartTwoDate")),
            "requested_coach": requested_coach.upper() if requested_coach else None,
            "selected_coach": coach_name,
            "selected_class": class_code,
            "total_berths": len(berths),
            "berths_with_vacancy": berths_with_vacancy,
            "coaches": coaches,
            "berths": berths,
            "vacant_berth_summary": {
                "chart_type": vacant_chart_type,
                "class_code": class_code,
                "coach_vacant_berths": vacant_counts.get(coach_name, berths_with_vacancy),
                "vacant_segments_in_coach": len(vacant_for_coach),
            },
            "provider": "irctc_online_charts",
        }
