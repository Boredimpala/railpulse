import { CapacitorHttp, type HttpResponse } from "@capacitor/core";
import CryptoJS from "crypto-js";
import bundledTrainsRaw from "@/data/trains.json";
import type {
  BerthInfo,
  BerthSegment,
  ClassAvailabilityResponse,
  ClassVacancy,
  CoachInfo,
  LiveStation,
  LiveTrainResponse,
  PreChartClassEntry,
  PreChartStatusKind,
  PreChartTrainAvailability,
  SearchResponse,
  SeatChartResponse,
  StationArrivalRecord,
  StationHistoryResponse,
  TrainSearchResult,
  TrainsBetweenItem,
} from "./types";
import { getIstDateOffset } from "./utils";

// Exact NTES mobile API constants (ported 1:1 from ntes-client)
const NTES_BASE_URL = "https://enquiry.indianrail.gov.in/crisns/AppServAnd";
const NTES_KEY = CryptoJS.enc.Utf8.parse("8EA4DB2CC1EB3DC5");
const NTES_IV = CryptoJS.enc.Utf8.parse("7DC5EB3BB4DB6EA8");
const NTES_SCKEY = "645fbc1e56e23365f2f3c204ae0899f6";

const IRCTC_BASE_URL = "https://www.irctc.co.in";
const IRCTC_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36",
  Accept: "application/json, text/plain, */*",
  "Accept-Language": "en-GB,en-IN;q=0.9,en-US;q=0.8,en;q=0.7",
  Origin: IRCTC_BASE_URL,
  Referer: `${IRCTC_BASE_URL}/online-charts/`,
  "Content-Type": "application/json",
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const INVALID_TIME_TOKENS = new Set(["", "source", "destination", "**ua**", "--", "na", "n/a", "nil"]);
const STATUS_MAP: Record<number, LiveTrainResponse["status"]> = {
  0: "scheduled",
  1: "live",
  2: "completed",
};
const CHAIR_CLASSES = new Set(["CC", "EC", "EA", "2S", "VS", "VC"]);
const SLEEPER_BERTH_MAP: Record<string, string> = {
  L: "LB",
  LB: "LB",
  LOWER: "LB",
  M: "MB",
  MB: "MB",
  MIDDLE: "MB",
  U: "UB",
  UB: "UB",
  UPPER: "UB",
  R: "SL",
  SL: "SL",
  "SIDE LOWER": "SL",
  P: "SU",
  SU: "SU",
  "SIDE UPPER": "SU",
  SM: "SM",
  W: "W",
  WS: "W",
  A: "A",
  AS: "A",
};
const CHAIR_SEAT_MAP: Record<string, string> = {
  W: "W",
  WS: "W",
  WINDOW: "W",
  M: "M",
  MS: "M",
  MIDDLE: "M",
  A: "A",
  AS: "A",
  AISLE: "A",
};

const LIVE_MEM_TTL_MS = 60_000;
const CHART_MEM_TTL_MS = 300_000;
const HISTORY_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const META_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

interface TrainMeta {
  originCode: string | null;
  originDepartureTime: string | null;
  isMultiday: boolean;
  stationMap: Record<string, string>;
  savedAt: number;
}

const liveMemCache = new Map<string, { expiresAt: number; data: LiveTrainResponse }>();
const chartMemCache = new Map<string, { expiresAt: number; data: SeatChartResponse }>();
const classAvailMemCache = new Map<string, { expiresAt: number; data: ClassAvailabilityResponse }>();
const btwMemCache = new Map<string, { expiresAt: number; data: TrainsBetweenItem[] }>();
const preChartMemCache = new Map<
  string,
  { expiresAt: number; data: Record<string, PreChartTrainAvailability> }
>();
const metaMemCache = new Map<string, TrainMeta>();

const CLASS_ORDER = ["1A", "2A", "3A", "3E", "SL", "CC", "EC", "EA", "2S"];
const RESERVED_CLASSES = new Set(["1A", "2A", "3A", "3E", "SL", "CC", "EC", "EA", "2S", "FC"]);
const UNRESERVED_TYPES = new Set(["MEMU", "DEMU", "PAS", "SUB", "EMU", "LOCAL"]);
const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

function formatTravelDuration(raw: string | null): string {
  const s = cleanStr(raw);
  if (!s) return "";
  const m = s.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return s;
  const h = parseInt(m[1], 10);
  const mins = parseInt(m[2], 10);
  if (h === 0) return `${mins}m`;
  if (mins === 0) return `${h}h`;
  return `${h}h ${mins}m`;
}

function isoToDdMmYyyy(isoDate: string): string {
  const [y, m, d] = isoDate.split("-");
  return `${d}-${m}-${y}`;
}

export function doesTrainRunOnDate(dayOfRun: string, isoDate: string): boolean {
  const raw = (dayOfRun || "").trim().toLowerCase();
  if (!raw || raw.includes("daily")) return true;
  const [y, m, d] = isoDate.split("-").map(Number);
  if (!y || !m || !d) return true;
  const dow = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return raw.includes(dow);
}

function detectUnreserved(
  trainType: string,
  trainName: string,
  classesRaw: string
): boolean {
  const parsedClasses = (classesRaw || "")
    .split(",")
    .map((c) => c.trim().toUpperCase())
    .filter(Boolean);
  const hasReserved = parsedClasses.some((c) => RESERVED_CLASSES.has(c));
  if (hasReserved) return false;
  const t = (trainType || "").toUpperCase();
  const n = (trainName || "").toUpperCase();
  if (UNRESERVED_TYPES.has(t)) return true;
  if (
    n.includes("MEMU") ||
    n.includes("DEMU") ||
    n.includes("PASSENGER") ||
    n.includes("LOCAL")
  ) {
    return true;
  }
  return parsedClasses.length > 0 && parsedClasses.every((c) => c === "GEN" || c === "PWD");
}

function parseConfirmTktStatus(
  displayRaw: string | null,
  availRaw: string | null
): { kind: PreChartStatusKind; display: string; vacantCount?: number } {
  const disp = (displayRaw || "").trim();
  const raw = (availRaw || "").trim();
  const combined = `${disp} ${raw}`.toUpperCase();

  if (/\bAVL\b|\bAVAILABLE\b/.test(combined)) {
    const numMatch = (disp || raw).match(/(\d+)/);
    const cnt = numMatch ? parseInt(numMatch[1], 10) : 1;
    return { kind: "avl", display: `AVL ${cnt}`, vacantCount: cnt };
  }
  if (/\bRAC\b/.test(combined)) {
    const numMatch = (disp || raw).match(/(\d+)/);
    return { kind: "rac", display: numMatch ? `RAC ${numMatch[1]}` : "RAC" };
  }
  if (/\bWL\b|WAITLIST/.test(combined)) {
    const numMatch = disp.match(/(\d+)/) || raw.match(/WL\s*(\d+)/i);
    return { kind: "wl", display: numMatch ? `WL ${numMatch[1]}` : "WL" };
  }
  if (
    combined.includes("REGRET") ||
    combined.includes("NOT AVAILABLE") ||
    combined.includes("DEPARTED")
  ) {
    return { kind: "regret", display: combined.includes("REGRET") ? "REGRET" : "N/A" };
  }
  return { kind: "unknown", display: disp || "—" };
}

const bundledTrains: TrainSearchResult[] = (bundledTrainsRaw as TrainSearchResult[]).map((t) => ({
  train_no: String(t.train_no).trim(),
  train_name: t.train_name || "",
  type: t.type ?? null,
  source: (t.source || "").toUpperCase(),
  source_name: t.source_name || "",
  destination: (t.destination || "").toUpperCase(),
  destination_name: t.destination_name || "",
}));

// =========================================================================
// NTES ENCRYPTION / DECRYPTION (Exact port of ntes/crypto.py)
// =========================================================================

function asciiToHexUpper(str: string): string {
  let out = "";
  for (let i = 0; i < str.length; i++) {
    out += str.charCodeAt(i).toString(16).padStart(2, "0");
  }
  return out.toUpperCase();
}

function hexToAscii(hex: string): string {
  const clean = hex.trim();
  let out = "";
  for (let i = 0; i < clean.length; i += 2) {
    out += String.fromCharCode(parseInt(clean.slice(i, i + 2), 16));
  }
  return out;
}

export function ntesEncryptPayload(plaintext: string): string {
  const encrypted = CryptoJS.AES.encrypt(CryptoJS.enc.Utf8.parse(plaintext), NTES_KEY, {
    iv: NTES_IV,
    mode: CryptoJS.mode.CBC,
    padding: CryptoJS.pad.Pkcs7,
  });
  // Python: binascii.hexlify(base64.b64encode(encrypted)).decode().upper()
  const b64 = encrypted.ciphertext.toString(CryptoJS.enc.Base64);
  return asciiToHexUpper(b64);
}

export function ntesBuildWirePayload(plaintext: string): string {
  const sig = CryptoJS.MD5(plaintext + NTES_SCKEY).toString(CryptoJS.enc.Hex).toUpperCase();
  return `${sig}#${ntesEncryptPayload(plaintext)}`;
}

export function ntesDecodeWirePayload(enc: string): unknown {
  if (!enc) throw new Error("Empty NTES payload");
  const cipherHex = enc.includes("#") ? enc.split("#", 2)[1] : enc;
  const b64 = hexToAscii(cipherHex);
  const cipherWords = CryptoJS.enc.Base64.parse(b64);
  const decrypted = CryptoJS.AES.decrypt(
    { ciphertext: cipherWords } as CryptoJS.lib.CipherParams,
    NTES_KEY,
    {
      iv: NTES_IV,
      mode: CryptoJS.mode.CBC,
      padding: CryptoJS.pad.Pkcs7,
    }
  );
  const text = decrypted.toString(CryptoJS.enc.Utf8);
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

// =========================================================================
// HELPERS
// =========================================================================

function cleanStr(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  return s ? s : null;
}

function isValidTime(val: string | null): boolean {
  if (!val) return false;
  return !INVALID_TIME_TOKENS.has(val.trim().toLowerCase());
}

function parseIntSafe(val: unknown, fallback = 0): number {
  if (val === null || val === undefined || typeof val === "boolean") return fallback;
  if (typeof val === "number" && Number.isFinite(val)) return Math.trunc(val);
  const n = parseInt(String(val).trim(), 10);
  return Number.isNaN(n) ? fallback : n;
}

function parseDelayMinutes(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number" && Number.isFinite(raw)) return Math.trunc(raw);
  const text = String(raw).trim();
  if (!text || INVALID_TIME_TOKENS.has(text.toLowerCase())) return null;
  const lower = text.toLowerCase();
  if (lower === "on time" || lower === "ontime" || lower === "rt" || lower === "right time") {
    return 0;
  }
  if (/^[+-]?\d+$/.test(text)) return parseInt(text, 10);
  const hhmm = text.match(/^([+-]?)(\d{1,3}):(\d{2})$/);
  if (hhmm) {
    const sign = hhmm[1] === "-" ? -1 : 1;
    return sign * (parseInt(hhmm[2], 10) * 60 + parseInt(hhmm[3], 10));
  }
  const hm = text.match(/(\d+)\s*h/i);
  const mm = text.match(/(\d+)\s*m/i);
  if (hm || mm) {
    const total = (hm ? parseInt(hm[1], 10) * 60 : 0) + (mm ? parseInt(mm[1], 10) : 0);
    return lower.includes("early") || text.startsWith("-") ? -total : total;
  }
  return null;
}

function isoToNtesDate(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  return `${String(d).padStart(2, "0")}-${MONTHS[(m || 1) - 1]}-${y}`;
}

function extractClock(raw: string | null | undefined): string | null {
  const text = cleanStr(raw);
  if (!text) return null;
  const m = text.match(/(\d{1,2}:\d{2})/);
  return m ? m[1] : null;
}

function normalizeBerthType(rawCode: string | null, classCode: string): string {
  const code = (cleanStr(rawCode) || "").toUpperCase();
  if (!code) return "UNKNOWN";
  const cls = (classCode || "").toUpperCase();
  if (CHAIR_CLASSES.has(cls)) return CHAIR_SEAT_MAP[code] || code;
  return SLEEPER_BERTH_MAP[code] || code;
}

function coachSortKey(coach: string): [string, number, string] {
  const m = coach.trim().match(/^([A-Za-z]+)(\d+)$/);
  if (m) return [m[1].toUpperCase(), parseInt(m[2], 10), coach.toUpperCase()];
  return [coach.toUpperCase(), 0, coach.toUpperCase()];
}

function isChartNotPreparedError(err: string | null): boolean {
  if (!err) return false;
  const lower = err.toLowerCase();
  return [
    "chart not prepared",
    "chart is not prepared",
    "not prepared",
    "no chart",
    "charting not done",
    "data not found",
    "train not found",
  ].some((t) => lower.includes(t));
}

function formatChartNotReadyMessage(originDepTime: string | null): string {
  const clock = extractClock(originDepTime);
  if (clock) return `Chart not prepared yet · usually ready ~4 hrs before departure (${clock})`;
  return "Chart not prepared yet · usually ready ~4 hrs before departure";
}

function parseJsonResponse(res: HttpResponse): unknown {
  if (res.data === null || res.data === undefined) return null;
  if (typeof res.data === "string") {
    const trimmed = res.data.trim();
    if (!trimmed) return null;
    try {
      return JSON.parse(trimmed);
    } catch {
      return trimmed;
    }
  }
  return res.data;
}

function saveLiveToStorage(data: LiveTrainResponse): void {
  try {
    localStorage.setItem(
      `railpulse_live_cache:${data.train_no}:${data.run_date}`,
      JSON.stringify({ savedAt: Date.now(), data })
    );
  } catch {
    // ignore quota errors
  }
}

export function loadLiveFromStorage(
  trainNo: string,
  runDate: string
): { savedAt: number; data: LiveTrainResponse } | null {
  try {
    const raw = localStorage.getItem(`railpulse_live_cache:${trainNo}:${runDate}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt: number; data: LiveTrainResponse };
    if (parsed && parsed.data && typeof parsed.savedAt === "number") return parsed;
  } catch {
    // ignore
  }
  return null;
}

// =========================================================================
// NTES NATIVE HTTP CALLS (via CapacitorHttp)
// =========================================================================

async function ntesRequest(payload: string, retries = 1): Promise<Record<string, unknown>> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await CapacitorHttp.request({
        url: NTES_BASE_URL,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          charset: "utf-8",
          "User-Agent": "Dalvik/2.1.0 (Linux; Android 11)",
        },
        data: { jsonIn: ntesBuildWirePayload(payload) },
        connectTimeout: 12000,
        readTimeout: 12000,
      });

      const body = parseJsonResponse(res) as Record<string, unknown> | null;
      if (!body || typeof body !== "object") {
        throw new Error(`Empty or invalid NTES response (HTTP ${res.status})`);
      }

      const decoded =
        typeof body.jsonIn === "string"
          ? (ntesDecodeWirePayload(body.jsonIn) as Record<string, unknown>)
          : body;

      if (!decoded || typeof decoded !== "object") {
        throw new Error("Unexpected NTES decoded response");
      }

      const alertMsg =
        cleanStr(decoded.AlertMsg) ||
        cleanStr(decoded.alertMsg) ||
        cleanStr(decoded.AlertMsgHindi) ||
        cleanStr(decoded.alertMsgHindi);
      if (alertMsg) {
        throw new Error(alertMsg);
      }

      return decoded;
    } catch (err) {
      lastError = err;
    }
  }
  throw new Error(lastError instanceof Error ? lastError.message : "NTES request failed");
}

function parseNtesLiveResponse(
  raw: Record<string, unknown>,
  trainNo: string,
  runDate: string,
  ntesDate: string
): LiveTrainResponse {
  const rawStations = raw.STNS;
  if (!Array.isArray(rawStations) || rawStations.length === 0 || !raw.TN) {
    const alert = cleanStr(raw.AlertMsg);
    throw new Error(alert || `No running status found for train ${trainNo} on ${runDate}.`);
  }

  const stations: LiveStation[] = [];
  let passedCount = 0;

  rawStations.forEach((entry, idx) => {
    const st = entry as Record<string, unknown>;
    const code = (cleanStr(st.SC) || "").toUpperCase();
    const name = cleanStr(st.SN) || code;
    if (!code) return;

    const staRaw = cleanStr(st.STA);
    const stdRaw = cleanStr(st.STD);
    const etaRaw = cleanStr(st.ETA);
    const etdRaw = cleanStr(st.ETD);
    const isa = Boolean(st.ISA);
    const isd = Boolean(st.ISD);
    const etaUnavailable = (etaRaw || "").toLowerCase() === "**ua**";
    const etdUnavailable = (etdRaw || "").toLowerCase() === "**ua**";

    const scheduledArr = isValidTime(staRaw) ? staRaw : null;
    const scheduledDep = isValidTime(stdRaw) ? stdRaw : null;
    const expectedArr = isValidTime(etaRaw) ? etaRaw : null;
    const expectedDep = isValidTime(etdRaw) ? etdRaw : null;
    const actualArr = isa ? expectedArr : null;
    const actualDep = isd ? expectedDep : null;
    const arrDelay = etaUnavailable ? null : parseDelayMinutes(st.DARR);
    const depDelay = etdUnavailable ? null : parseDelayMinutes(st.DDEP);
    const delayMin = arrDelay !== null ? arrDelay : depDelay;
    const hasArrived = isa && actualArr !== null;
    if (hasArrived) passedCount++;

    stations.push({
      sr: parseIntSafe(st.Sr, idx + 1),
      station_code: code,
      station_name: name,
      distance_km: parseIntSafe(st.DIST, 0),
      scheduled_arr: scheduledArr,
      scheduled_dep: scheduledDep,
      expected_arr: expectedArr,
      expected_dep: expectedDep,
      actual_arr: actualArr,
      actual_dep: actualDep,
      arr_delay_min: arrDelay,
      dep_delay_min: depDelay,
      delay_min: delayMin,
      has_arrived: hasArrived,
      has_departed: isd,
      platform: cleanStr(st.PF),
      is_source: (staRaw || "").toLowerCase() === "source",
      is_destination: (stdRaw || "").toLowerCase() === "destination",
      eta_unavailable: etaUnavailable,
    });
  });

  const isArrDstn = Boolean(raw.isArrDSTN);
  const runStatusCode = parseIntSafe(raw.TRUNST, 0);
  const status: LiveTrainResponse["status"] = isArrDstn
    ? "completed"
    : STATUS_MAP[runStatusCode] || "unknown";

  let coachPosition: string[] = [];
  if (raw.coachPositionFlag && rawStations[0]) {
    const first = rawStations[0] as Record<string, unknown>;
    const rawCoaches = cleanStr(first.departureCoachPosition);
    if (rawCoaches) {
      coachPosition = rawCoaches
        .split("-")
        .map((c) => c.trim())
        .filter(Boolean);
    }
  }

  return {
    train_no: String(raw.TN).trim(),
    train_name: cleanStr(raw.TNM) || "",
    run_date: runDate,
    ntes_date: ntesDate,
    provider: "ntes_direct",
    source: (cleanStr(raw.SRC) || "").toUpperCase(),
    source_name: cleanStr(raw.SRCN) || "",
    destination: (cleanStr(raw.DSTN) || "").toUpperCase(),
    destination_name: cleanStr(raw.DSTNN) || "",
    status,
    is_arrived_destination: isArrDstn,
    delay_min: parseIntSafe(raw.LDEL, 0),
    total_distance_km: parseIntSafe(raw.TTLDIST, 0),
    distance_covered_km: parseIntSafe(raw.LDSRC, 0),
    current_position: cleanStr(raw.CPOS) || "",
    last_station_code: (cleanStr(raw.LSTN) || "").toUpperCase() || null,
    last_station_name: cleanStr(raw.LSTNN),
    next_station_code: (cleanStr(raw.NSTN) || "").toUpperCase() || null,
    next_station_name: cleanStr(raw.NSTNN),
    next_stop_code: (cleanStr(raw.NPSTN) || "").toUpperCase() || null,
    next_stop_name: cleanStr(raw.NPSTNN),
    last_updated: cleanStr(raw.LUPDT),
    last_updated_full: cleanStr(raw.LUPDFULL),
    alert_msg: cleanStr(raw.AlertMsg),
    coach_position: coachPosition,
    stations_passed_logged: passedCount,
    stations,
    cached: false,
    cache_ttl_remaining: 60,
    offline: false,
    synced_at: Date.now(),
  };
}

// =========================================================================
// PUBLIC DIRECT FUNCTIONS
// =========================================================================

export async function directSearchTrains(query: string): Promise<SearchResponse> {
  const q = query.trim();
  const qLower = q.toLowerCase();

  // Instant offline match from bundled JSON
  const localMatches = bundledTrains.filter(
    (t) =>
      t.train_no.toLowerCase().includes(qLower) ||
      t.train_name.toLowerCase().includes(qLower) ||
      t.source.toLowerCase() === qLower ||
      t.destination.toLowerCase() === qLower
  );

  let results: TrainSearchResult[] = localMatches;
  let source = "bundled_index";

  try {
    const raw = await ntesRequest(
      `service=TrainRunningMob&subService=FindTrainJson&trainNo=${encodeURIComponent(q)}`,
      0
    );
    const list = raw.Trains;
    if (Array.isArray(list) && list.length > 0) {
      results = list.slice(0, 12).map((item) => {
        const t = item as Record<string, unknown>;
        return {
          train_no: String(t.TrainNumber || "").trim(),
          train_name: cleanStr(t.TrainName) || "",
          type: cleanStr(t.Type),
          source: (cleanStr(t.Source) || "").toUpperCase(),
          source_name: cleanStr(t.SourceName) || "",
          destination: (cleanStr(t.Destination) || "").toUpperCase(),
          destination_name: cleanStr(t.DestinationName) || "",
        };
      });
      source = "ntes_direct";
    }
  } catch {
    // Gracefully fall back to bundled offline index
  }

  return {
    query: q,
    count: results.length,
    source,
    results: results.slice(0, 12),
    cached: false,
    cache_ttl_remaining: 600,
  };
}

export async function directFetchLiveTrain(
  trainNo: string,
  runDate: string
): Promise<LiveTrainResponse> {
  const key = `${trainNo}:${runDate}`;
  const mem = liveMemCache.get(key);
  if (mem && Date.now() < mem.expiresAt) {
    return {
      ...mem.data,
      cached: true,
      cache_ttl_remaining: Math.max(0, Math.round((mem.expiresAt - Date.now()) / 1000)),
    };
  }

  const ntesDate = isoToNtesDate(runDate);
  try {
    const raw = await ntesRequest(
      `service=TrainRunningMob&subService=ShowFullRunJson&trainNo=${trainNo}&startDate=${ntesDate}`,
      1
    );
    const parsed = parseNtesLiveResponse(raw, trainNo, runDate, ntesDate);
    liveMemCache.set(key, { expiresAt: Date.now() + LIVE_MEM_TTL_MS, data: parsed });
    saveLiveToStorage(parsed);
    return parsed;
  } catch (err) {
    const cached = loadLiveFromStorage(trainNo, runDate);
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

interface CachedHistoryStore {
  savedAt: number;
  byStation: Record<string, StationArrivalRecord[]>;
}

function buildHistoryResponse(
  trainNo: string,
  stationCode: string,
  rows: StationArrivalRecord[]
): StationHistoryResponse {
  const sorted = [...rows].sort((a, b) => (a.run_date < b.run_date ? 1 : -1));
  const delays = sorted.map((r) => r.delay_min).filter((d): d is number => d !== null);
  const avgDelay =
    delays.length > 0
      ? Math.round((delays.reduce((acc, v) => acc + v, 0) / delays.length) * 10) / 10
      : null;
  const onTimePct =
    delays.length > 0
      ? Math.round((delays.filter((d) => d <= 5).length / delays.length) * 1000) / 10
      : null;

  return {
    train_no: trainNo,
    station_code: stationCode,
    station_name: sorted[0]?.station_name ?? null,
    total_runs: sorted.length,
    avg_delay_min: avgDelay,
    on_time_pct: onTimePct,
    on_time_threshold_min: 5,
    arrivals: sorted,
  };
}

export async function directFetchStationHistory(
  trainNo: string,
  stationCode: string
): Promise<StationHistoryResponse> {
  const code = stationCode.trim().toUpperCase();
  const todayIst = getIstDateOffset(0);
  const cacheKey = `railpulse_history_cache:${trainNo}:${todayIst}`;

  try {
    const rawCached = localStorage.getItem(cacheKey);
    if (rawCached) {
      const store = JSON.parse(rawCached) as CachedHistoryStore;
      if (store && Date.now() - store.savedAt < HISTORY_CACHE_TTL_MS && store.byStation) {
        return buildHistoryResponse(trainNo, code, store.byStation[code] || []);
      }
    }
  } catch {
    // ignore corrupt cache
  }

  // Fetch past 5 days (today - 1 through today - 5) directly from NTES in parallel
  const dates = [-1, -2, -3, -4, -5].map((offset) => getIstDateOffset(offset));
  const settled = await Promise.allSettled(
    dates.map(async (isoDate) => {
      const ntesDate = isoToNtesDate(isoDate);
      const raw = await ntesRequest(
        `service=TrainRunningMob&subService=ShowFullRunJson&trainNo=${trainNo}&startDate=${ntesDate}`,
        0
      );
      return parseNtesLiveResponse(raw, trainNo, isoDate, ntesDate);
    })
  );

  const byStation: Record<string, StationArrivalRecord[]> = {};
  for (const result of settled) {
    if (result.status !== "fulfilled") continue;
    const live = result.value;
    for (const st of live.stations) {
      if (!st.has_arrived) continue;
      const sc = st.station_code.toUpperCase();
      if (!byStation[sc]) byStation[sc] = [];
      byStation[sc].push({
        train_no: trainNo,
        run_date: live.run_date,
        station_code: sc,
        station_name: st.station_name,
        scheduled_arr: st.scheduled_arr,
        actual_arr: st.actual_arr,
        delay_min: st.arr_delay_min,
        platform: st.platform,
      });
    }
  }

  try {
    const payload: CachedHistoryStore = { savedAt: Date.now(), byStation };
    localStorage.setItem(cacheKey, JSON.stringify(payload));
  } catch {
    // ignore storage quota
  }

  return buildHistoryResponse(trainNo, code, byStation[code] || []);
}

// =========================================================================
// IRCTC ONLINE CHARTS (via CapacitorHttp)
// =========================================================================

async function fetchTrainMeta(trainNo: string, runDate: string): Promise<TrainMeta> {
  const mem = metaMemCache.get(trainNo);
  if (mem && Date.now() - mem.savedAt < META_CACHE_TTL_MS && mem.originCode) {
    return mem;
  }

  const meta: TrainMeta = {
    originCode: null,
    originDepartureTime: null,
    isMultiday: false,
    stationMap: {},
    savedAt: Date.now(),
  };

  // Enrich from any cached live response first
  const cachedLive = loadLiveFromStorage(trainNo, runDate)?.data;
  if (cachedLive && cachedLive.stations.length > 0) {
    const first = cachedLive.stations[0];
    const last = cachedLive.stations[cachedLive.stations.length - 1];
    meta.originCode = (first.station_code || cachedLive.source || "").toUpperCase() || null;
    meta.originDepartureTime = extractClock(first.scheduled_dep);
    const firstTag = (first.scheduled_dep || "").match(/\d{1,2}-[A-Za-z]{3}/)?.[0];
    const lastTag = (last.scheduled_arr || "").match(/\d{1,2}-[A-Za-z]{3}/)?.[0];
    if (firstTag && lastTag && firstTag !== lastTag) meta.isMultiday = true;
    for (const st of cachedLive.stations) {
      meta.stationMap[st.station_code.toUpperCase()] = st.station_name;
    }
  }

  // Fetch schedule from NTES if origin/departure/station map incomplete
  if (!meta.originCode || !meta.originDepartureTime || Object.keys(meta.stationMap).length === 0) {
    try {
      const sched = await ntesRequest(
        `service=TrainRunningMob&subService=GetTrainSchedule&trainNo=${trainNo}&startDate=`,
        0
      );
      const src = cleanStr(sched.Source);
      const srcName = cleanStr(sched.SourceName);
      const dst = cleanStr(sched.Destination);
      const dstName = cleanStr(sched.DestinationName);
      if (src && srcName) meta.stationMap[src.toUpperCase()] = srcName;
      if (dst && dstName) meta.stationMap[dst.toUpperCase()] = dstName;

      const stns = sched.stations;
      if (Array.isArray(stns) && stns.length > 0) {
        for (const item of stns) {
          const st = item as Record<string, unknown>;
          const sc = cleanStr(st.StationCode || st.stationCode || st.SC);
          const sn = cleanStr(st.StationName || st.stationName || st.SN);
          if (sc && sn) meta.stationMap[sc.toUpperCase()] = sn;
        }
        const first = stns[0] as Record<string, unknown>;
        const firstCode = cleanStr(first.StationCode || first.stationCode || first.SC);
        if (firstCode) meta.originCode = firstCode.toUpperCase();
        meta.originDepartureTime = extractClock(cleanStr(first.STD || first.std));

        const last = stns[stns.length - 1] as Record<string, unknown>;
        const lastDay = parseIntSafe(last.Day, 1);
        if (lastDay > 1) meta.isMultiday = true;
      }

      const tt = cleanStr(sched.TravelTime);
      const ttMatch = tt?.match(/^(\d+):\d{2}$/);
      if (ttMatch && parseInt(ttMatch[1], 10) >= 24) meta.isMultiday = true;
      if (!meta.originCode && src) meta.originCode = src.toUpperCase();
    } catch {
      // fall through to bundled index
    }
  }

  if (!meta.originCode) {
    const local = bundledTrains.find((t) => t.train_no === trainNo);
    if (local) {
      meta.originCode = local.source || null;
      if (local.source && local.source_name) meta.stationMap[local.source] = local.source_name;
      if (local.destination && local.destination_name) {
        meta.stationMap[local.destination] = local.destination_name;
      }
    }
  }

  if (meta.originCode) metaMemCache.set(trainNo, meta);
  return meta;
}

async function isInstanceRunning(trainNo: string, isoDate: string): Promise<boolean | null> {
  try {
    const ntesDate = isoToNtesDate(isoDate);
    const info = await ntesRequest(
      `service=TrainRunningMob&subService=GetTrainInstance&trainNo=${trainNo}`,
      0
    );
    const instances = info.vInstanceList;
    if (!Array.isArray(instances)) return null;
    for (const item of instances) {
      const inst = item as Record<string, unknown>;
      if (String(inst.startDate || "").trim().toLowerCase() === ntesDate.toLowerCase()) {
        return inst.trainStatus === 1;
      }
    }
    return false;
  } catch {
    return null;
  }
}

async function irctcPost(
  path: string,
  body: Record<string, unknown>,
  retries = 1
): Promise<Record<string, unknown>> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await CapacitorHttp.request({
        url: `${IRCTC_BASE_URL}${path}`,
        method: "POST",
        headers: IRCTC_HEADERS,
        data: body,
        connectTimeout: 10000,
        readTimeout: 10000,
      });

      if (res.status < 200 || res.status >= 300) {
        throw new Error(`IRCTC charts returned HTTP ${res.status} for ${path}.`);
      }

      const data = parseJsonResponse(res);
      if (!data || typeof data !== "object") {
        throw new Error(`IRCTC charts returned invalid JSON for ${path}.`);
      }
      return data as Record<string, unknown>;
    } catch (err) {
      lastError = err;
    }
  }
  throw new Error(
    lastError instanceof Error ? lastError.message : `IRCTC request failed (${path}).`
  );
}

function compHasChart(comp: Record<string, unknown>): boolean {
  const err = cleanStr(comp.error);
  return !err && Array.isArray(comp.cdd) && comp.cdd.length > 0;
}

function parseCoaches(
  rawCdd: unknown,
  vacantCounts: Record<string, number>,
  queriedClass: string | null
): CoachInfo[] {
  if (!Array.isArray(rawCdd)) return [];
  const seen = new Set<string>();
  const coaches: CoachInfo[] = [];

  for (const item of rawCdd) {
    const c = item as Record<string, unknown>;
    const name = (cleanStr(c.coachName) || "").toUpperCase();
    const cls = (cleanStr(c.classCode) || "").toUpperCase();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const rawVacant = parseIntSafe(c.vacantBerths, 0);
    let vacant: number | null = null;
    if (name in vacantCounts) vacant = vacantCounts[name];
    else if (queriedClass && cls === queriedClass && Object.keys(vacantCounts).length > 0) {
      vacant = 0;
    } else if (rawVacant > 0) vacant = rawVacant;

    coaches.push({
      coach: name,
      class_code: cls,
      position_from_engine: parseIntSafe(c.positionFromEngine, 0),
      vacant_berths: vacant,
    });
  }

  coaches.sort((a, b) => {
    const [ap, an, as] = coachSortKey(a.coach);
    const [bp, bn, bs] = coachSortKey(b.coach);
    if (ap !== bp) return ap.localeCompare(bp);
    if (an !== bn) return an - bn;
    return as.localeCompare(bs);
  });
  return coaches;
}

function parseBerths(
  rawBdd: unknown,
  classCode: string,
  stationMap: Record<string, string>
): BerthInfo[] {
  if (!Array.isArray(rawBdd)) return [];
  const berths: BerthInfo[] = [];

  for (const item of rawBdd) {
    const b = item as Record<string, unknown>;
    const berthNo = parseIntSafe(b.berthNo ?? b.berthNumber, -1);
    if (berthNo < 1) continue;

    const rawBsd = b.bsd;
    const segments: BerthSegment[] = [];
    if (Array.isArray(rawBsd) && rawBsd.length > 0) {
      const sorted = [...rawBsd].sort(
        (x, y) =>
          parseIntSafe((x as Record<string, unknown>).splitNo, 0) -
          parseIntSafe((y as Record<string, unknown>).splitNo, 0)
      );
      for (const segItem of sorted) {
        const seg = segItem as Record<string, unknown>;
        const fc = (cleanStr(seg.from) || "").toUpperCase();
        const tc = (cleanStr(seg.to) || "").toUpperCase();
        const occRaw = seg.occupancy;
        const occupied =
          typeof occRaw === "boolean" ? occRaw : String(occRaw).trim().toLowerCase() === "true";
        segments.push({
          from_code: fc,
          from_name: stationMap[fc] || fc,
          to_code: tc,
          to_name: stationMap[tc] || tc,
          occupied,
          quota: cleanStr(seg.quota),
          split_no: parseIntSafe(seg.splitNo, 0) || null,
        });
      }
    } else {
      const fc = (cleanStr(b.from) || "").toUpperCase();
      const tc = (cleanStr(b.to) || "").toUpperCase();
      if (fc || tc) {
        segments.push({
          from_code: fc,
          from_name: stationMap[fc] || fc,
          to_code: tc,
          to_name: stationMap[tc] || tc,
          occupied: false,
          quota: cleanStr(b.quotaCntStn),
          split_no: 1,
        });
      }
    }

    berths.push({
      berth_no: berthNo,
      berth_type: normalizeBerthType(cleanStr(b.berthCode), classCode),
      berth_code_raw: cleanStr(b.berthCode),
      cabin: cleanStr(b.cabinCoupeNameNo),
      enabled: b.enable === undefined ? true : Boolean(b.enable),
      from_code: (cleanStr(b.from) || "").toUpperCase() || null,
      to_code: (cleanStr(b.to) || "").toUpperCase() || null,
      has_vacant_segment: segments.some((s) => !s.occupied),
      segments,
    });
  }

  berths.sort((a, b) => a.berth_no - b.berth_no);
  return berths;
}

function parseVacantCounts(rawVbd: unknown): { counts: Record<string, number>; segCount: (c: string) => number } {
  const seen = new Map<string, Set<number>>();
  const segCounts = new Map<string, number>();
  if (Array.isArray(rawVbd)) {
    for (const item of rawVbd) {
      const v = item as Record<string, unknown>;
      const coach = (cleanStr(v.coachName) || "").toUpperCase();
      const bn = parseIntSafe(v.berthNumber ?? v.berthNo, -1);
      if (!coach || bn < 1) continue;
      if (!seen.has(coach)) seen.set(coach, new Set());
      seen.get(coach)!.add(bn);
      segCounts.set(coach, (segCounts.get(coach) || 0) + 1);
    }
  }
  const counts: Record<string, number> = {};
  seen.forEach((set, coach) => {
    counts[coach] = set.size;
  });
  return { counts, segCount: (c: string) => segCounts.get(c) || 0 };
}

export async function directFetchSeatChart(
  trainNo: string,
  runDate: string,
  requestedCoach?: string | null,
  boardingStation?: string | null
): Promise<SeatChartResponse> {
  const meta = await fetchTrainMeta(trainNo, runDate);
  const boarding = (boardingStation || meta.originCode || "").toUpperCase();
  if (!boarding) {
    throw new Error(`Could not determine origin station for train ${trainNo}.`);
  }

  const cacheKey = `${trainNo}:${runDate}:${boarding}:${(requestedCoach || "FIRST").toUpperCase()}`;
  const mem = chartMemCache.get(cacheKey);
  if (mem && Date.now() < mem.expiresAt) {
    return {
      ...mem.data,
      cached: true,
      cache_ttl_remaining: Math.max(0, Math.round((mem.expiresAt - Date.now()) / 1000)),
    };
  }

  const todayIst = getIstDateOffset(0);
  let matchedDate = runDate;
  let retriedPrevious = false;

  let comp = await irctcPost("/online-charts/api/trainComposition", {
    trainNo,
    jDate: runDate,
    boardingStation: boarding,
  });
  let errMsg = cleanStr(comp.error);

  if (
    !compHasChart(comp) &&
    runDate === todayIst &&
    meta.isMultiday &&
    (!errMsg || isChartNotPreparedError(errMsg))
  ) {
    const yesterdayIst = getIstDateOffset(-1);
    const runningYesterday = await isInstanceRunning(trainNo, yesterdayIst);
    if (runningYesterday !== false) {
      const retryComp = await irctcPost("/online-charts/api/trainComposition", {
        trainNo,
        jDate: yesterdayIst,
        boardingStation: boarding,
      });
      if (compHasChart(retryComp)) {
        comp = retryComp;
        errMsg = null;
        matchedDate = yesterdayIst;
        retriedPrevious = true;
      }
    }
  }

  if (!compHasChart(comp)) {
    const notReady: SeatChartResponse = {
      train_no: trainNo,
      train_name: cleanStr(comp.trainName),
      run_date: runDate,
      chart_date: null,
      retried_previous_date: retriedPrevious,
      origin_departure_time: meta.originDepartureTime,
      boarding_station: boarding,
      chart_ready: false,
      message: formatChartNotReadyMessage(meta.originDepartureTime),
      upstream_status: errMsg,
      chart_one_date: cleanStr(comp.chartOneDate),
      chart_two_date: cleanStr(comp.chartTwoDate),
      requested_coach: requestedCoach ? requestedCoach.toUpperCase() : null,
      selected_coach: null,
      selected_class: null,
      coaches: [],
      berths: [],
      vacant_berth_summary: null,
      provider: "irctc_direct",
      cached: false,
      cache_ttl_remaining: 300,
    };
    chartMemCache.set(cacheKey, { expiresAt: Date.now() + CHART_MEM_TTL_MS, data: notReady });
    return notReady;
  }

  const tempCoaches = parseCoaches(comp.cdd, {}, null);
  const target = requestedCoach
    ? tempCoaches.find((c) => c.coach === requestedCoach.trim().toUpperCase())
    : tempCoaches[0];

  const trainSource = (cleanStr(comp.from) || boarding).toUpperCase();
  const remoteStation = (cleanStr(comp.remote) || boarding).toUpperCase();
  const trainStartDate = cleanStr(comp.trainStartDate) || matchedDate;

  if (!target) {
    const available = tempCoaches.map((c) => c.coach).join(", ");
    return {
      train_no: cleanStr(comp.trainNo) || trainNo,
      train_name: cleanStr(comp.trainName),
      run_date: runDate,
      chart_date: trainStartDate,
      retried_previous_date: retriedPrevious,
      origin_departure_time: meta.originDepartureTime,
      train_start_date: trainStartDate,
      boarding_station: boarding,
      remote_station: remoteStation,
      chart_ready: true,
      message: `Coach '${(requestedCoach || "").toUpperCase()}' is not in this train's composition. Available coaches: ${available}`,
      chart_one_date: cleanStr(comp.chartOneDate),
      chart_two_date: cleanStr(comp.chartTwoDate),
      requested_coach: requestedCoach ? requestedCoach.toUpperCase() : null,
      selected_coach: null,
      selected_class: null,
      coaches: tempCoaches,
      berths: [],
      vacant_berth_summary: null,
      provider: "irctc_direct",
      cached: false,
      cache_ttl_remaining: 300,
    };
  }

  const baseBody = {
    trainNo,
    boardingStation: boarding,
    remoteStation,
    trainSourceStation: trainSource,
    jDate: trainStartDate,
  };

  const ccData = await irctcPost("/online-charts/api/coachComposition", {
    ...baseBody,
    coach: target.coach,
    cls: target.class_code,
  });
  const berths = parseBerths(ccData.bdd, target.class_code, meta.stationMap);

  let vacantCounts: Record<string, number> = {};
  let vacantChartType: number | null = null;
  let vacantSegsInCoach = 0;

  for (const chartType of [2, 1]) {
    try {
      const vbData = await irctcPost(
        "/online-charts/api/vacantBerth",
        { ...baseBody, cls: target.class_code, chartType },
        0
      );
      if (Array.isArray(vbData.vbd) && vbData.vbd.length > 0) {
        const parsed = parseVacantCounts(vbData.vbd);
        vacantCounts = parsed.counts;
        vacantSegsInCoach = parsed.segCount(target.coach);
        vacantChartType = chartType;
        break;
      }
    } catch {
      continue;
    }
  }

  const coaches = parseCoaches(
    comp.cdd,
    vacantCounts,
    vacantChartType ? target.class_code : null
  );
  const berthsWithVacancy = berths.filter((b) => b.has_vacant_segment).length;

  const result: SeatChartResponse = {
    train_no: cleanStr(comp.trainNo) || trainNo,
    train_name: cleanStr(comp.trainName),
    run_date: runDate,
    chart_date: trainStartDate,
    retried_previous_date: retriedPrevious,
    origin_departure_time: meta.originDepartureTime,
    train_start_date: trainStartDate,
    source: trainSource,
    source_name: meta.stationMap[trainSource] || trainSource,
    destination: (cleanStr(comp.destinationStation || comp.to) || "").toUpperCase(),
    destination_name:
      meta.stationMap[(cleanStr(comp.destinationStation || comp.to) || "").toUpperCase()] ||
      (cleanStr(comp.destinationStation || comp.to) || "").toUpperCase(),
    boarding_station: boarding,
    remote_station: remoteStation,
    next_remote_station: (cleanStr(comp.nextRemote) || "").toUpperCase() || null,
    chart_ready: true,
    message: null,
    chart_one_date: cleanStr(comp.chartOneDate),
    chart_two_date: cleanStr(comp.chartTwoDate),
    requested_coach: requestedCoach ? requestedCoach.toUpperCase() : null,
    selected_coach: target.coach,
    selected_class: target.class_code,
    total_berths: berths.length,
    berths_with_vacancy: berthsWithVacancy,
    coaches,
    berths,
    vacant_berth_summary: {
      chart_type: vacantChartType,
      class_code: target.class_code,
      coach_vacant_berths: vacantCounts[target.coach] ?? berthsWithVacancy,
      vacant_segments_in_coach: vacantSegsInCoach,
    },
    provider: "irctc_direct",
    cached: false,
    cache_ttl_remaining: 300,
  };

  chartMemCache.set(cacheKey, { expiresAt: Date.now() + CHART_MEM_TTL_MS, data: result });
  return result;
}

/**
 * Fetch verified vacant berth/seat counts grouped strictly by CLASS
 * (SL, 3A, 3E, 2A, 1A, CC, EC, 2S) — never by coach.
 */
export async function directFetchClassAvailability(
  trainNo: string,
  runDate: string,
  boardingStation?: string | null
): Promise<ClassAvailabilityResponse> {
  const key = `${trainNo}:${runDate}`;
  const mem = classAvailMemCache.get(key);
  if (mem && Date.now() < mem.expiresAt) {
    return mem.data;
  }

  const meta = await fetchTrainMeta(trainNo, runDate);
  const boarding = (boardingStation || meta.originCode || "").toUpperCase();
  if (!boarding) {
    return {
      train_no: trainNo,
      run_date: runDate,
      chart_ready: false,
      chart_date: null,
      classes: [],
      total_vacant: null,
    };
  }

  const todayIst = getIstDateOffset(0);
  let matchedDate = runDate;
  let comp = await irctcPost(
    "/online-charts/api/trainComposition",
    { trainNo, jDate: runDate, boardingStation: boarding },
    0
  );
  let errMsg = cleanStr(comp.error);

  if (
    !compHasChart(comp) &&
    runDate === todayIst &&
    meta.isMultiday &&
    (!errMsg || isChartNotPreparedError(errMsg))
  ) {
    const yesterdayIst = getIstDateOffset(-1);
    const runningYesterday = await isInstanceRunning(trainNo, yesterdayIst);
    if (runningYesterday !== false) {
      const retry = await irctcPost(
        "/online-charts/api/trainComposition",
        { trainNo, jDate: yesterdayIst, boardingStation: boarding },
        0
      );
      if (compHasChart(retry)) {
        comp = retry;
        matchedDate = yesterdayIst;
      }
    }
  }

  if (!compHasChart(comp)) {
    const notReady: ClassAvailabilityResponse = {
      train_no: trainNo,
      run_date: runDate,
      chart_ready: false,
      chart_date: null,
      classes: [],
      total_vacant: null,
    };
    classAvailMemCache.set(key, { expiresAt: Date.now() + CHART_MEM_TTL_MS, data: notReady });
    return notReady;
  }

  const rawCdd = comp.cdd as Array<Record<string, unknown>>;
  const uniqueClasses = Array.from(
    new Set(
      rawCdd
        .map((c) => (cleanStr(c.classCode) || "").toUpperCase())
        .filter((cls) => cls.length > 0)
    )
  ).sort((a, b) => {
    const ia = CLASS_ORDER.indexOf(a);
    const ib = CLASS_ORDER.indexOf(b);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });

  const trainSource = (cleanStr(comp.from) || boarding).toUpperCase();
  const remoteStation = (cleanStr(comp.remote) || boarding).toUpperCase();
  const trainStartDate = cleanStr(comp.trainStartDate) || matchedDate;
  const baseBody = {
    trainNo,
    boardingStation: boarding,
    remoteStation,
    trainSourceStation: trainSource,
    jDate: trainStartDate,
  };

  // Query vacantBerth for each unique class in parallel and deduplicate by coach:berthNo
  const classEntries = await Promise.all(
    uniqueClasses.map(async (cls): Promise<ClassVacancy> => {
      for (const chartType of [2, 1]) {
        try {
          const vb = await irctcPost(
            "/online-charts/api/vacantBerth",
            { ...baseBody, cls, chartType },
            0
          );
          if (Array.isArray(vb.vbd)) {
            const uniqueBerths = new Set<string>();
            for (const entry of vb.vbd) {
              const e = entry as Record<string, unknown>;
              const cn = (cleanStr(e.coachName) || "").toUpperCase();
              const bn = parseIntSafe(e.berthNumber ?? e.berthNo, -1);
              if (cn && bn >= 1) uniqueBerths.add(`${cn}:${bn}`);
            }
            if (uniqueBerths.size > 0 || chartType === 1) {
              return { class_code: cls, vacant: uniqueBerths.size };
            }
          }
        } catch {
          continue;
        }
      }
      return { class_code: cls, vacant: 0 };
    })
  );

  const totalVacant = classEntries.reduce((sum, c) => sum + c.vacant, 0);
  const res: ClassAvailabilityResponse = {
    train_no: trainNo,
    run_date: runDate,
    chart_ready: true,
    chart_date: trainStartDate,
    classes: classEntries,
    total_vacant: totalVacant,
  };
  classAvailMemCache.set(key, { expiresAt: Date.now() + CHART_MEM_TTL_MS, data: res });
  return res;
}

/**
 * Fetch scheduled trains between two stations directly from NTES TrainBtwStnJson.
 * Independent of IRCTC Online Charts — always provides timings, duration, type, running days.
 */
export async function directFetchTrainsBetween(
  fromCode: string,
  toCode: string
): Promise<TrainsBetweenItem[]> {
  const from = fromCode.trim().toUpperCase();
  const to = toCode.trim().toUpperCase();
  const key = `${from}:${to}`;
  const mem = btwMemCache.get(key);
  if (mem && Date.now() < mem.expiresAt) {
    return mem.data;
  }

  const raw = await ntesRequest(
    `service=TrainRunningMob&subService=TrainBtwStnJson&stnFrom=${encodeURIComponent(from)}&stnTo=${encodeURIComponent(to)}&trainType=XXX`,
    1
  );
  const list = raw.Trains;
  if (!Array.isArray(list)) return [];

  const items: TrainsBetweenItem[] = [];
  const seen = new Set<string>();

  for (const entry of list) {
    const t = entry as Record<string, unknown>;
    const trainNo = String(t.TrainNumber || "").trim();
    if (!trainNo || seen.has(trainNo)) continue;
    seen.add(trainNo);

    const trainName = cleanStr(t.TrainName) || trainNo;
    const classesRaw = cleanStr(t.ClassOfTravel) || "";
    const parsedClasses = classesRaw
      .split(",")
      .map((c) => c.trim().toUpperCase())
      .filter((c) => RESERVED_CLASSES.has(c));
    const trainType = cleanStr(t.TrainType) || "";
    const trainTypeDesc = cleanStr(t.TrainTypeDesc) || "";

    items.push({
      train_no: trainNo,
      train_name: trainName,
      source: (cleanStr(t.Source) || "").toUpperCase(),
      source_name: cleanStr(t.SourceName) || "",
      destination: (cleanStr(t.Destination) || "").toUpperCase(),
      destination_name: cleanStr(t.DestinationName) || "",
      from_code: (cleanStr(t.FromStation) || from).toUpperCase(),
      from_name: cleanStr(t.FromStationName) || from,
      to_code: (cleanStr(t.toStation ?? t.ToStation) || to).toUpperCase(),
      to_name: cleanStr(t.ToStationName) || to,
      dep_time: extractClock(cleanStr(t.DepTimeFrom)) || "--:--",
      arr_time: extractClock(cleanStr(t.ArrTimeTo)) || "--:--",
      travel_time: formatTravelDuration(cleanStr(t.TravelTime)),
      day_of_run: cleanStr(t.DayOfRun) || "Daily",
      train_type: trainType,
      train_type_desc: trainTypeDesc,
      classes: parsedClasses,
      is_unreserved: detectUnreserved(trainType, trainName, classesRaw),
    });
  }

  // Sort chronologically by departure time at From station
  items.sort((a, b) => a.dep_time.localeCompare(b.dep_time));
  btwMemCache.set(key, { expiresAt: Date.now() + 10 * 60 * 1000, data: items });
  return items;
}

/**
 * Pre-chart class-wise availability via ConfirmTkt public web search endpoint
 * (single request fetches AVL/RAC/WL/REGRET for all trains & classes, no API key required).
 */
export async function directFetchPreChartAvailability(
  fromCode: string,
  toCode: string,
  isoDate: string
): Promise<Record<string, PreChartTrainAvailability>> {
  const from = fromCode.trim().toUpperCase();
  const to = toCode.trim().toUpperCase();
  const key = `${from}:${to}:${isoDate}`;
  const mem = preChartMemCache.get(key);
  if (mem && Date.now() < mem.expiresAt) {
    return mem.data;
  }

  const doj = isoToDdMmYyyy(isoDate);
  const url =
    `https://cttrainsapi.confirmtkt.com/api/v1/trains/search` +
    `?sourceStationCode=${encodeURIComponent(from)}` +
    `&destinationStationCode=${encodeURIComponent(to)}` +
    `&dateOfJourney=${encodeURIComponent(doj)}` +
    `&addAvailabilityCache=true`;

  const res = await CapacitorHttp.request({
    url,
    method: "GET",
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
      Accept: "application/json",
      Origin: "https://www.confirmtkt.com",
      Referer: "https://www.confirmtkt.com/",
    },
    connectTimeout: 10000,
    readTimeout: 10000,
  });

  if (res.status < 200 || res.status >= 300) {
    throw new Error(`ConfirmTkt HTTP ${res.status}`);
  }

  const body = parseJsonResponse(res) as Record<string, unknown> | null;
  const data = body?.data as Record<string, unknown> | undefined;
  const trainList = data?.trainList;
  if (!Array.isArray(trainList)) {
    throw new Error("Invalid ConfirmTkt response");
  }

  const map: Record<string, PreChartTrainAvailability> = {};
  for (const item of trainList) {
    const t = item as Record<string, unknown>;
    const trainNo = String(t.trainNumber || "").trim();
    if (!trainNo) continue;

    const cache = (t.availabilityCache as Record<string, unknown>) || {};
    const entries: PreChartClassEntry[] = [];

    for (const [clsRaw, infoRaw] of Object.entries(cache)) {
      const cls = clsRaw.trim().toUpperCase();
      if (!RESERVED_CLASSES.has(cls)) continue;
      const info = infoRaw as Record<string, unknown>;
      const parsed = parseConfirmTktStatus(
        cleanStr(info?.availabilityDisplayName),
        cleanStr(info?.availability)
      );
      entries.push({
        class_code: cls,
        status_kind: parsed.kind,
        display: parsed.display,
        vacant_count: parsed.vacantCount,
      });
    }

    entries.sort((a, b) => {
      const ia = CLASS_ORDER.indexOf(a.class_code);
      const ib = CLASS_ORDER.indexOf(b.class_code);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });

    let overall: PreChartTrainAvailability["overall"] = "gray";
    if (entries.some((e) => e.status_kind === "avl")) overall = "green";
    else if (entries.some((e) => e.status_kind === "rac" || e.status_kind === "wl")) {
      overall = "amber";
    } else if (entries.length > 0 && entries.every((e) => e.status_kind === "regret")) {
      overall = "red";
    }

    if (entries.length > 0) {
      map[trainNo] = { train_no: trainNo, classes: entries, overall };
    }
  }

  preChartMemCache.set(key, { expiresAt: Date.now() + 5 * 60 * 1000, data: map });
  return map;
}
