import type { LiveStation, LiveTrainResponse } from "./types";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function getIstDateOffset(offsetDays = 0): string {
  const now = new Date();
  // Shift UTC timestamp to IST (UTC+05:30)
  const istMs = now.getTime() + (5 * 60 + 30) * 60 * 1000 + offsetDays * 86400 * 1000;
  const d = new Date(istMs);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function formatShortDate(isoDate: string): string {
  const parts = isoDate.split("-");
  if (parts.length !== 3) return isoDate;
  const monthIdx = Number(parts[1]) - 1;
  const day = Number(parts[2]);
  return `${MONTHS[monthIdx] ?? parts[1]} ${day}`;
}

export function formatFullDate(isoDate: string): string {
  const parts = isoDate.split("-");
  if (parts.length !== 3) return isoDate;
  const monthIdx = Number(parts[1]) - 1;
  const day = Number(parts[2]);
  return `${MONTHS[monthIdx] ?? parts[1]} ${day}, ${parts[0]}`;
}

export function formatDayMonthOnly(isoDate: string): string {
  const parts = isoDate.split("-");
  if (parts.length !== 3) return isoDate;
  return String(Number(parts[2]));
}

/** Extract just "HH:MM" from strings like "12:51 18-Dec" or "12:51". */
export function extractClock(timeStr: string | null | undefined): string {
  if (!timeStr) return "--:--";
  const match = timeStr.match(/(\d{1,2}:\d{2})/);
  return match ? match[1] : timeStr;
}

/** Extract day/month suffix like "18-Dec" if present. */
export function extractDateTag(timeStr: string | null | undefined): string | null {
  if (!timeStr) return null;
  const match = timeStr.match(/\d{1,2}-[A-Za-z]{3}/);
  return match ? match[0] : null;
}

/** Add minutes to an HH:MM clock string (wrapping at 24h). */
export function addMinutesToClock(timeStr: string | null | undefined, mins: number): string {
  const clock = extractClock(timeStr);
  const match = clock.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return clock;
  const total = Number(match[1]) * 60 + Number(match[2]) + mins;
  const wrapped = ((total % 1440) + 1440) % 1440;
  const h = String(Math.floor(wrapped / 60)).padStart(2, "0");
  const m = String(wrapped % 60).padStart(2, "0");
  return `${h}:${m}`;
}

/** Compute halt duration in minutes between arrival and departure strings. */
export function computeHaltMinutes(station: LiveStation): number | null {
  if (station.is_source || station.is_destination) return null;
  const arr = extractClock(station.scheduled_arr);
  const dep = extractClock(station.scheduled_dep);
  const am = arr.match(/^(\d{1,2}):(\d{2})$/);
  const dm = dep.match(/^(\d{1,2}):(\d{2})$/);
  if (!am || !dm) return null;
  const aMin = Number(am[1]) * 60 + Number(am[2]);
  const dMin = Number(dm[1]) * 60 + Number(dm[2]);
  let diff = dMin - aMin;
  if (diff < 0) diff += 1440;
  return diff;
}

/** Convert station name like "THIRUVANANTHAPURAM CENTRAL" to readable title case. */
export function toTitleCase(text: string | null | undefined): string {
  if (!text) return "";
  const small = new Set(["JN", "PF", "OF", "AT", "BY", "TO", "BG", "MG"]);
  return text
    .toLowerCase()
    .split(/\s+/)
    .map((word) => {
      const upper = word.toUpperCase();
      if (upper === "JN" || upper === "JN.") return "Jn";
      if (upper === "CANTT") return "Cantt";
      if (upper === "CNTL" || upper === "CENTRAL") return "Central";
      if (upper === "EXP" || upper === "SF" || upper === "VGLJ") return upper;
      if (small.has(upper) && word.length <= 2) return word.charAt(0).toUpperCase() + word.slice(1);
      return word
        .split("-")
        .map((p) => (p ? p.charAt(0).toUpperCase() + p.slice(1) : p))
        .join("-");
    })
    .join(" ");
}

/** Find the index of the next upcoming/active station in the live route. */
export function getActiveStopIndex(live: LiveTrainResponse | null): number {
  if (!live || live.stations.length === 0) return 0;
  if (live.status === "completed") return live.stations.length - 1;
  if (live.status === "scheduled") return 0;

  if (live.next_stop_code) {
    const byNext = live.stations.findIndex((s) => s.station_code === live.next_stop_code);
    if (byNext >= 0) return byNext;
  }

  const firstUnarrived = live.stations.findIndex((s) => !s.has_arrived && !s.has_departed);
  if (firstUnarrived >= 0) return firstUnarrived;

  const firstUndeparted = live.stations.findIndex((s) => !s.has_departed);
  if (firstUndeparted >= 0) return firstUndeparted;

  return live.stations.length - 1;
}

export function berthTypeLabel(shortType: string): string {
  switch (shortType.toUpperCase()) {
    case "LB":
      return "Lower Berth";
    case "MB":
      return "Middle Berth";
    case "UB":
      return "Upper Berth";
    case "SL":
      return "Side Lower";
    case "SU":
      return "Side Upper";
    case "SM":
      return "Side Middle";
    case "W":
      return "Window Seat";
    case "M":
      return "Middle Seat";
    case "A":
      return "Aisle Seat";
    case "S":
      return "Seat";
    default:
      return shortType || "Berth";
  }
}

export function getCoachLayoutKind(
  classCode: string | null | undefined
): "sleeper8" | "sleeper6" | "sleeper4" | "chair5" | "chair4" {
  const cls = (classCode || "").toUpperCase();
  if (cls === "1A") return "sleeper4";
  if (cls === "2A") return "sleeper6";
  if (cls === "EC" || cls === "EA") return "chair4";
  if (cls === "CC" || cls === "2S" || cls === "VS" || cls === "VC") return "chair5";
  return "sleeper8";
}

export function getClassDisplayName(classCode: string): string {
  const map: Record<string, string> = {
    "1A": "1AC",
    "2A": "2AC",
    "3A": "3AC",
    "3E": "3AC Economy",
    SL: "Sleeper",
    CC: "Chair Car",
    EC: "Exec Chair",
    "2S": "Second Sitting",
    EA: "Anubhuti",
  };
  return map[classCode.toUpperCase()] || classCode.toUpperCase();
}

/** Derive human-friendly train type (Vande Bharat, Superfast, MEMU, Express, etc.). */
export function getTrainTypeLabel(trainName: string, trainNo?: string): string {
  const n = (trainName || "").toUpperCase();
  if (n.includes("VANDE BHARAT") || n.includes("VANDEBHARAT")) return "Vande Bharat";
  if (n.includes("TEJAS RAJ")) return "Tejas Rajdhani";
  if (n.includes("RAJDHANI") || n.includes(" RAJ ")) return "Rajdhani";
  if (n.includes("JAN SHATABDI") || n.includes("JANSHATABDI")) return "Jan Shatabdi";
  if (n.includes("SHATABDI")) return "Shatabdi";
  if (n.includes("DURONTO")) return "Duronto";
  if (n.includes("GARIB RATH")) return "Garib Rath";
  if (n.includes("HUMSAFAR")) return "Humsafar";
  if (n.includes("ANTYODAYA")) return "Antyodaya";
  if (n.includes("TEJAS")) return "Tejas";
  if (n.includes("INTERCITY")) return "Intercity";
  if (n.includes("MEMU")) return "MEMU";
  if (n.includes("DEMU")) return "DEMU";
  if (n.includes("PASSENGER") || n.includes("PASS")) return "Passenger";
  if (n.includes("SPECIAL") || n.includes("SPL")) return "Special";
  if (n.includes("MAIL")) return "Mail";
  if (n.includes(" SF ") || n.endsWith(" SF") || n.includes("SF EXP") || n.includes("SUPERFAST")) {
    return "Superfast";
  }
  const num = (trainNo || "").trim();
  if (num.startsWith("12") || num.startsWith("20") || num.startsWith("22")) return "Superfast";
  return "Express";
}

const MONTH_INDEX: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

/** Parse NTES time string like "15:11 19-Dec" (IST) into epoch milliseconds. */
export function parseNtesTimeToEpochMs(
  timeStr: string | null | undefined,
  fallbackIsoDate: string
): number | null {
  if (!timeStr) return null;
  const clockMatch = timeStr.match(/(\d{1,2}):(\d{2})/);
  if (!clockMatch) return null;
  const hh = Number(clockMatch[1]);
  const mm = Number(clockMatch[2]);

  const [baseY, baseM, baseD] = fallbackIsoDate.split("-").map(Number);
  if (!baseY || !baseM || !baseD) return null;

  let year = baseY;
  let month = baseM - 1;
  let day = baseD;

  const dateTag = timeStr.match(/(\d{1,2})-([A-Za-z]{3})/);
  if (dateTag) {
    day = Number(dateTag[1]);
    const parsedMonth = MONTH_INDEX[dateTag[2].toLowerCase()];
    if (parsedMonth !== undefined) {
      month = parsedMonth;
      // Handle year rollover (e.g., run started Dec 31, arrives Jan 1)
      if (baseM === 12 && month === 0) year += 1;
      else if (baseM === 1 && month === 11) year -= 1;
    }
  }

  // Convert IST wall-clock time to UTC epoch ms (subtract 5h30m)
  const utcMs = Date.UTC(year, month, day, hh, mm, 0) - (5 * 60 + 30) * 60 * 1000;
  return utcMs;
}

/** Format epoch ms as IST HH:MM clock string. */
export function formatEpochMsToIstClock(epochMs: number): string {
  const ist = new Date(epochMs + (5 * 60 + 30) * 60 * 1000);
  const h = String(ist.getUTCHours()).padStart(2, "0");
  const m = String(ist.getUTCMinutes()).padStart(2, "0");
  return `${h}:${m}`;
}

/** Compute human-readable duration between two NTES time strings (e.g. "1h 15m"). */
export function computeJourneyDuration(
  depStr: string | null | undefined,
  arrStr: string | null | undefined,
  fallbackIsoDate: string
): string | null {
  const depMs = parseNtesTimeToEpochMs(depStr, fallbackIsoDate);
  const arrMs = parseNtesTimeToEpochMs(arrStr, fallbackIsoDate);
  if (depMs === null || arrMs === null) return null;
  let diffMin = Math.round((arrMs - depMs) / 60_000);
  if (diffMin < 0) diffMin += 1440;
  if (diffMin <= 0) return null;
  const h = Math.floor(diffMin / 60);
  const m = diffMin % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}
