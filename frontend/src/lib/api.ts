import { Capacitor } from "@capacitor/core";
import {
  directFetchLiveTrain,
  directFetchSeatChart,
  directFetchStationHistory,
  directSearchTrains,
  loadLiveFromStorage,
} from "./directRailClient";
import type {
  LiveTrainResponse,
  SearchResponse,
  SeatChartResponse,
  StationHistoryResponse,
} from "./types";

export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_URL ||
  process.env.NEXT_PUBLIC_API_BASE_URL ||
  "http://localhost:8000"
).replace(/\/$/, "");

export function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function requestJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, {
      signal,
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    throw new ApiError(
      0,
      "network_error",
      `Could not reach RailPulse API at ${API_BASE_URL}. Make sure the FastAPI backend is running.`
    );
  }

  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    throw new ApiError(res.status, "invalid_json", `Unexpected response (HTTP ${res.status}).`);
  }

  if (!res.ok) {
    const obj = data as { error?: string; message?: string; detail?: string };
    throw new ApiError(
      res.status,
      obj?.error || "http_error",
      obj?.message || obj?.detail || `Request failed with HTTP ${res.status}.`
    );
  }

  return data as T;
}

export function searchTrains(query: string, signal?: AbortSignal): Promise<SearchResponse> {
  if (isNativeApp()) {
    return directSearchTrains(query);
  }
  return requestJson<SearchResponse>(
    `/api/trains/search?q=${encodeURIComponent(query.trim())}&limit=12`,
    signal
  );
}

export async function fetchLiveTrain(
  trainNo: string,
  date: string,
  signal?: AbortSignal
): Promise<LiveTrainResponse> {
  if (isNativeApp()) {
    return directFetchLiveTrain(trainNo, date);
  }
  try {
    const live = await requestJson<LiveTrainResponse>(
      `/api/trains/${encodeURIComponent(trainNo)}/live?date=${encodeURIComponent(date)}`,
      signal
    );
    const enriched = { ...live, offline: false, synced_at: Date.now() };
    try {
      localStorage.setItem(
        `railpulse_live_cache:${enriched.train_no}:${enriched.run_date}`,
        JSON.stringify({ savedAt: enriched.synced_at, data: enriched })
      );
    } catch {
      // ignore quota errors
    }
    return enriched;
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    const cached = loadLiveFromStorage(trainNo, date);
    if (cached) {
      return {
        ...cached.data,
        cached: true,
        offline: true,
        synced_at: cached.savedAt,
        cache_ttl_remaining: 0,
      };
    }
    throw err;
  }
}

export function fetchStationHistory(
  trainNo: string,
  stationCode: string,
  signal?: AbortSignal
): Promise<StationHistoryResponse> {
  if (isNativeApp()) {
    return directFetchStationHistory(trainNo, stationCode);
  }
  return requestJson<StationHistoryResponse>(
    `/api/trains/${encodeURIComponent(trainNo)}/history/${encodeURIComponent(stationCode)}`,
    signal
  );
}

export function fetchSeatChart(
  trainNo: string,
  date: string,
  coach?: string | null,
  signal?: AbortSignal
): Promise<SeatChartResponse> {
  if (isNativeApp()) {
    return directFetchSeatChart(trainNo, date, coach);
  }
  const params = new URLSearchParams({ date });
  if (coach) params.set("coach", coach);
  return requestJson<SeatChartResponse>(
    `/api/trains/${encodeURIComponent(trainNo)}/seats?${params.toString()}`,
    signal
  );
}
