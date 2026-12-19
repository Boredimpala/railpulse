from __future__ import annotations

import os
from pathlib import Path
from typing import List

BACKEND_DIR = Path(__file__).resolve().parent.parent
DB_PATH = Path(os.getenv("RAILPULSE_DB_PATH", str(BACKEND_DIR / "railpulse.db")))
LOCAL_TRAINS_PATH = BACKEND_DIR / "data" / "trains.json"

RAILCORE_API_KEY: str = os.getenv("RAILCORE_API_KEY", "").strip()
RAILCORE_BASE_URL: str = os.getenv("RAILCORE_BASE_URL", "https://ir.railcore.tech/api/v1").rstrip("/")

CACHE_TTL_SECONDS: int = int(os.getenv("RAILPULSE_CACHE_TTL", "60"))
SEARCH_CACHE_TTL_SECONDS: int = int(os.getenv("RAILPULSE_SEARCH_CACHE_TTL", "600"))
CHART_CACHE_TTL_SECONDS: int = int(os.getenv("RAILPULSE_CHART_CACHE_TTL", "300"))
STATION_MAP_CACHE_TTL_SECONDS: int = int(os.getenv("RAILPULSE_STATION_MAP_CACHE_TTL", "86400"))
NTES_TIMEOUT_SECONDS: int = int(os.getenv("RAILPULSE_NTES_TIMEOUT", "12"))
NTES_RETRIES: int = int(os.getenv("RAILPULSE_NTES_RETRIES", "1"))
IRCTC_TIMEOUT_SECONDS: int = int(os.getenv("RAILPULSE_IRCTC_TIMEOUT", "10"))
IRCTC_RETRIES: int = int(os.getenv("RAILPULSE_IRCTC_RETRIES", "1"))

_raw_origins = os.getenv("RAILPULSE_CORS_ORIGINS", "*")
CORS_ORIGINS: List[str] = [o.strip() for o in _raw_origins.split(",") if o.strip()] or ["*"]


def active_provider_name() -> str:
    return "railcore" if RAILCORE_API_KEY else "ntes"
