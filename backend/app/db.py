from __future__ import annotations

import sqlite3
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional

from .config import DB_PATH

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS station_arrivals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    train_no TEXT NOT NULL,
    run_date TEXT NOT NULL,
    station_code TEXT NOT NULL,
    station_name TEXT NOT NULL,
    scheduled_arr TEXT,
    actual_arr TEXT,
    delay_min INTEGER,
    platform TEXT,
    UNIQUE (train_no, run_date, station_code)
);

CREATE INDEX IF NOT EXISTS idx_station_arrivals_lookup
    ON station_arrivals (train_no, station_code, run_date DESC);
"""


def _connect(db_path: Path = DB_PATH) -> sqlite3.Connection:
    conn = sqlite3.connect(str(db_path), timeout=10.0)
    conn.row_factory = sqlite3.Row
    return conn


def init_db(db_path: Path = DB_PATH) -> None:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    with _connect(db_path) as conn:
        conn.executescript(SCHEMA_SQL)
        conn.commit()


def upsert_station_arrivals(
    records: Iterable[Dict[str, Any]],
    db_path: Path = DB_PATH,
) -> int:
    """Insert or update passed station arrivals. Returns number of rows processed."""
    rows = [
        (
            r["train_no"],
            r["run_date"],
            r["station_code"].upper(),
            r["station_name"],
            r.get("scheduled_arr"),
            r.get("actual_arr"),
            r.get("delay_min"),
            r.get("platform"),
        )
        for r in records
    ]
    if not rows:
        return 0

    with _connect(db_path) as conn:
        conn.executemany(
            """
            INSERT INTO station_arrivals (
                train_no,
                run_date,
                station_code,
                station_name,
                scheduled_arr,
                actual_arr,
                delay_min,
                platform
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (train_no, run_date, station_code) DO UPDATE SET
                station_name = excluded.station_name,
                scheduled_arr = excluded.scheduled_arr,
                actual_arr = excluded.actual_arr,
                delay_min = excluded.delay_min,
                platform = excluded.platform
            """,
            rows,
        )
        conn.commit()
    return len(rows)


def get_station_history(
    train_no: str,
    station_code: str,
    limit: int = 14,
    on_time_threshold_min: int = 5,
    db_path: Path = DB_PATH,
) -> Dict[str, Any]:
    """Fetch the last `limit` logged arrivals and summary stats for a train & station."""
    code = station_code.upper().strip()
    with _connect(db_path) as conn:
        rows = conn.execute(
            """
            SELECT
                train_no,
                run_date,
                station_code,
                station_name,
                scheduled_arr,
                actual_arr,
                delay_min,
                platform
            FROM station_arrivals
            WHERE train_no = ? AND station_code = ?
            ORDER BY run_date DESC
            LIMIT ?
            """,
            (train_no, code, limit),
        ).fetchall()

    arrivals: List[Dict[str, Any]] = [dict(row) for row in rows]
    delays = [row["delay_min"] for row in arrivals if row["delay_min"] is not None]

    avg_delay_min: Optional[float] = None
    on_time_pct: Optional[float] = None
    if delays:
        avg_delay_min = round(sum(delays) / len(delays), 1)
        on_time_count = sum(1 for d in delays if d <= on_time_threshold_min)
        on_time_pct = round((on_time_count / len(delays)) * 100.0, 1)

    return {
        "train_no": train_no,
        "station_code": code,
        "station_name": arrivals[0]["station_name"] if arrivals else None,
        "total_runs": len(arrivals),
        "avg_delay_min": avg_delay_min,
        "on_time_pct": on_time_pct,
        "on_time_threshold_min": on_time_threshold_min,
        "arrivals": arrivals,
    }
