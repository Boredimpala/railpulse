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
