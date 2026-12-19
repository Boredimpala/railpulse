import { Capacitor } from "@capacitor/core";
import {
  directFetchClassAvailability,
  directFetchLiveTrain,
  directFetchPreChartAvailability,
  directFetchSeatChart,
  directFetchStationHistory,
  directFetchTrainsBetween,
  directSearchTrains,
  loadLiveFromStorage,
} from "./directRailClient";
import type {
  ClassAvailabilityResponse,
  LiveTrainResponse,
  PreChartTrainAvailability,
  SearchResponse,
  SeatChartResponse,
  StationHistoryResponse,
  TrainsBetweenItem,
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

export async function fetchClassAvailability(
  trainNo: string,
  date: string,
  signal?: AbortSignal
): Promise<ClassAvailabilityResponse> {
  if (isNativeApp()) {
    return directFetchClassAvailability(trainNo, date);
  }
  // Web fallback: derive class vacancy from /seats endpoint (best-effort)
  const chart = await fetchSeatChart(trainNo, date, null, signal);
  if (!chart.chart_ready) {
    return {
      train_no: trainNo,
      run_date: date,
      chart_ready: false,
      chart_date: null,
      classes: [],
      total_vacant: null,
    };
  }
  const byClass = new Map<string, number>();
  for (const c of chart.coaches || []) {
    if (c.vacant_berths !== null) {
      byClass.set(c.class_code, (byClass.get(c.class_code) || 0) + c.vacant_berths);
    }
  }
  const classes = Array.from(byClass.entries()).map(([class_code, vacant]) => ({
    class_code,
    vacant,
  }));
  const total = classes.length > 0 ? classes.reduce((s, c) => s + c.vacant, 0) : null;
  return {
    train_no: trainNo,
    run_date: date,
    chart_ready: true,
    chart_date: chart.chart_date ?? chart.train_start_date ?? date,
    classes,
    total_vacant: total,
  };
}

export function fetchTrainsBetweenLive(
  fromCode: string,
  toCode: string
): Promise<TrainsBetweenItem[]> {
  if (isNativeApp()) {
    return directFetchTrainsBetween(fromCode, toCode);
  }
  return Promise.reject(new Error("Direct NTES Trains Between Stations is native-only."));
}

export function fetchPreChartAvailability(
  fromCode: string,
  toCode: string,
  isoDate: string
): Promise<Record<string, PreChartTrainAvailability>> {
  if (isNativeApp()) {
    return directFetchPreChartAvailability(fromCode, toCode, isoDate);
  }
  return Promise.reject(new Error("Direct pre-chart availability is native-only."));
}
