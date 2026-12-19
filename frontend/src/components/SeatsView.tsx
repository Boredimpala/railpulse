"use client";

import { AlertTriangle, Clock, Loader2, RefreshCw, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { fetchSeatChart } from "@/lib/api";
import type {
  BerthInfo,
  BerthSegment,
  LiveStation,
  LiveTrainResponse,
  SeatChartResponse,
} from "@/lib/types";
import {
  addMinutesToClock,
  berthTypeLabel,
  extractClock,
  getActiveStopIndex,
  getClassDisplayName,
  getCoachLayoutKind,
  toTitleCase,
} from "@/lib/utils";
import { CoachPositionStrip } from "./CoachPositionStrip";

interface SeatsViewProps {
  trainNo: string;
  date: string;
  todayIso: string;
  coach: string;
  seatNo: number;
  live: LiveTrainResponse | null;
  onCoachChange: (coach: string) => void;
  onSeatChange: (seatNo: number) => void;
  onSwitchToToday: () => void;
}

interface EnrichedSegment extends BerthSegment {
  fromIdx: number;
  toIdx: number;
  boardEta: string | null;
  alightEta: string | null;
  isCurrent: boolean;
}

function enrichSegments(
  segments: BerthSegment[],
  live: LiveTrainResponse | null
): EnrichedSegment[] {
  const stations = live?.stations ?? [];
  const stationIdxMap = new Map<string, { idx: number; station: LiveStation }>();
  stations.forEach((st, idx) => {
    stationIdxMap.set(st.station_code.toUpperCase(), { idx, station: st });
  });

  const activeIdx = getActiveStopIndex(live);
  const trainDelay = live?.delay_min ?? 0;

  return segments.map((seg) => {
    const fromEntry = stationIdxMap.get(seg.from_code.toUpperCase());
    const toEntry = stationIdxMap.get(seg.to_code.toUpperCase());
    const fromIdx = fromEntry?.idx ?? -1;
    const toIdx = toEntry?.idx ?? -1;

    let boardEta: string | null = null;
    if (fromEntry) {
      const s = fromEntry.station;
      if (s.actual_dep || s.expected_dep) {
        boardEta = extractClock(s.actual_dep || s.expected_dep);
      } else if (s.scheduled_dep) {
        boardEta = addMinutesToClock(s.scheduled_dep, trainDelay);
      } else if (s.scheduled_arr) {
        boardEta = addMinutesToClock(s.scheduled_arr, trainDelay);
      }
    }

    let alightEta: string | null = null;
    if (toEntry) {
      const s = toEntry.station;
      if (s.actual_arr || s.expected_arr) {
        alightEta = extractClock(s.actual_arr || s.expected_arr);
      } else if (s.scheduled_arr) {
        alightEta = addMinutesToClock(s.scheduled_arr, trainDelay);
      } else if (s.scheduled_dep) {
        alightEta = addMinutesToClock(s.scheduled_dep, trainDelay);
      }
    }

    let isCurrent = false;
    if (live && live.status === "live" && fromIdx >= 0 && toIdx >= 0) {
      // Train is inside [fromIdx, toIdx) or sitting at fromIdx/destination
      isCurrent = activeIdx >= fromIdx && activeIdx < toIdx;
      if (activeIdx === toIdx && toIdx === stations.length - 1) isCurrent = true;
    } else if (live && live.status === "scheduled" && fromIdx === 0) {
      isCurrent = true;
    } else if (live && live.status === "completed" && toIdx === stations.length - 1) {
      isCurrent = true;
    }

    return {
      ...seg,
      fromIdx,
      toIdx,
      boardEta,
      alightEta,
      isCurrent,
    };
  });
}

function getSeatOccupiedNow(berth: BerthInfo | undefined, live: LiveTrainResponse | null): boolean {
  if (!berth || berth.segments.length === 0) return true;
  const enriched = enrichSegments(berth.segments, live);
  const current = enriched.find((s) => s.isCurrent);
  if (current) return current.occupied;
  // If live status is unavailable or station codes don't match, show vacant if any segment is vacant
  return !berth.has_vacant_segment;
}

/** Check if a berth is 100% vacant across the entire [fromCode -> toCode) stretch. */
function isBerthFreeForStretch(
  berth: BerthInfo,
  fromCode: string,
  toCode: string,
  stationIndex: Map<string, number>
): boolean {
  const fromIdx = stationIndex.get(fromCode.toUpperCase());
  const toIdx = stationIndex.get(toCode.toUpperCase());
  if (fromIdx === undefined || toIdx === undefined || toIdx <= fromIdx) return false;

  // Map every station-pair step covered by vacant segments
  const vacantRanges: Array<[number, number]> = [];
  for (const seg of berth.segments) {
    if (seg.occupied) continue;
    const sf = stationIndex.get(seg.from_code.toUpperCase());
    const st = stationIndex.get(seg.to_code.toUpperCase());
    if (sf !== undefined && st !== undefined && st > sf) {
      vacantRanges.push([sf, st]);
    }
  }
  if (vacantRanges.length === 0) return false;
  vacantRanges.sort((a, b) => a[0] - b[0]);

  // Sweep from fromIdx to toIdx verifying contiguous coverage with zero occupied gaps
  let cursor = fromIdx;
  for (const [start, end] of vacantRanges) {
    if (end <= cursor) continue;
    if (start > cursor) return false;
    cursor = Math.max(cursor, end);
    if (cursor >= toIdx) return true;
  }
  return cursor >= toIdx;
}

export function SeatsView({
  trainNo,
  date,
  todayIso,
  coach,
  seatNo,
  live,
  onCoachChange,
  onSeatChange,
  onSwitchToToday,
}: SeatsViewProps) {
  const [chart, setChart] = useState<SeatChartResponse | null>(null);
  const [knownCoaches, setKnownCoaches] = useState<SeatChartResponse["coaches"]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [inspectedSeatNo, setInspectedSeatNo] = useState<number>(Math.max(1, seatNo - 1));
  const [stretchFrom, setStretchFrom] = useState<string>("");
  const [stretchTo, setStretchTo] = useState<string>("");

  // Clear cached coach list and stretch filter when switching train or date
  useEffect(() => {
    setKnownCoaches([]);
    setChart(null);
    setStretchFrom("");
    setStretchTo("");
  }, [trainNo, date]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetchSeatChart(trainNo, date, coach || null, controller.signal)
      .then((res) => {
        setChart(res);
        if (res.coaches && res.coaches.length > 0) {
          setKnownCoaches((prev) => {
            // Merge vacant counts if previously fetched for another class
            const prevMap = new Map(prev.map((c) => [c.coach, c]));
            return res.coaches.map((c) => {
              const existing = prevMap.get(c.coach);
              return c.vacant_berths !== null ? c : existing ?? c;
            });
          });
        }
        if (!coach && res.selected_coach) {
          onCoachChange(res.selected_coach);
        }
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : "Failed to load seat chart.");
        setChart(null);
      })
      .finally(() => setLoading(false));

    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trainNo, date, coach, reloadKey]);

  const coaches = chart?.coaches?.length ? chart.coaches : knownCoaches;
  const berths = chart?.berths ?? [];
  const selectedCoachName = coach || chart?.selected_coach || coaches[0]?.coach || "";
  const selectedClass =
    coaches.find((c) => c.coach === selectedCoachName)?.class_code ||
    chart?.selected_class ||
    "3A";
  const layoutKind = getCoachLayoutKind(selectedClass);
  const isSleeper = layoutKind.startsWith("sleeper");

  // Ordered station list for the "Empty Seat for My Stretch" filter
  const routeStops = useMemo<Array<{ code: string; name: string }>>(() => {
    if (live && live.stations.length >= 2) {
      return live.stations.map((s) => ({
        code: s.station_code.toUpperCase(),
        name: toTitleCase(s.station_name),
      }));
    }
    const map = new Map<string, string>();
    for (const b of berths) {
      for (const seg of b.segments) {
        if (seg.from_code && !map.has(seg.from_code.toUpperCase())) {
          map.set(seg.from_code.toUpperCase(), toTitleCase(seg.from_name));
        }
        if (seg.to_code && !map.has(seg.to_code.toUpperCase())) {
          map.set(seg.to_code.toUpperCase(), toTitleCase(seg.to_name));
        }
      }
    }
    return Array.from(map.entries()).map(([code, name]) => ({ code, name }));
  }, [live, berths]);

  const stationIndexMap = useMemo(() => {
    const m = new Map<string, number>();
    routeStops.forEach((s, idx) => m.set(s.code, idx));
    return m;
  }, [routeStops]);

  const stretchActive =
    Boolean(stretchFrom) &&
    Boolean(stretchTo) &&
    (stationIndexMap.get(stretchTo) ?? -1) > (stationIndexMap.get(stretchFrom) ?? 9999);

  const freeStretchBerths = useMemo(() => {
    if (!stretchActive) return [];
    return berths.filter((b) =>
      isBerthFreeForStretch(b, stretchFrom, stretchTo, stationIndexMap)
    );
  }, [stretchActive, berths, stretchFrom, stretchTo, stationIndexMap]);

  const freeStretchSet = useMemo(
    () => new Set(freeStretchBerths.map((b) => b.berth_no)),
    [freeStretchBerths]
  );

  const berthMap = useMemo(() => {
    const map = new Map<number, BerthInfo>();
    berths.forEach((b) => map.set(b.berth_no, b));
    return map;
  }, [berths]);

  const maxSeat = useMemo(() => {
    if (berths.length === 0) return 72;
    return Math.max(...berths.map((b) => b.berth_no));
  }, [berths]);

  const safeSeatNo = Math.max(1, Math.min(maxSeat, seatNo));
  const groupSize =
    layoutKind === "sleeper8"
      ? 8
      : layoutKind === "sleeper6"
        ? 6
        : layoutKind === "chair5"
          ? 5
          : 4;

  const bayIndex = Math.floor((safeSeatNo - 1) / groupSize);
  const startSeat = bayIndex * groupSize + 1;
  const endSeat = Math.min(maxSeat, startSeat + groupSize - 1);

  const baySeatNumbers = useMemo(() => {
    const list: number[] = [];
    for (let s = startSeat; s <= endSeat; s++) list.push(s);
    return list;
  }, [startSeat, endSeat]);

  // Keep inspected seat inside the visible bay when user changes seat/coach
  useEffect(() => {
    if (!baySeatNumbers.includes(inspectedSeatNo)) {
      const neighbor = baySeatNumbers.find((s) => s !== safeSeatNo) ?? safeSeatNo;
      setInspectedSeatNo(neighbor);
    }
  }, [baySeatNumbers, inspectedSeatNo, safeSeatNo]);

  const inspectedBerth = berthMap.get(inspectedSeatNo) || berthMap.get(safeSeatNo);
  const inspectedSegments = useMemo(
    () => (inspectedBerth ? enrichSegments(inspectedBerth.segments, live) : []),
    [inspectedBerth, live]
  );

  const currentSeg = inspectedSegments.find((s) => s.isCurrent) || inspectedSegments[0];
  const isMine = inspectedBerth?.berth_no === safeSeatNo;

  const renderSeatTile = (s: number) => {
    const berth = berthMap.get(s);
    if (!berth) {
      return <div key={`empty-${s}`} className="min-h-[62px]" />;
    }

    const mine = s === safeSeatNo;
    const inspected = s === (inspectedBerth?.berth_no ?? inspectedSeatNo);
    const matchesStretch = stretchActive && freeStretchSet.has(s);
    const occ = getSeatOccupiedNow(berth, live);

    const bg = mine
      ? "var(--ink)"
      : matchesStretch
        ? "var(--ok-soft)"
        : occ
          ? "var(--surface-hover)"
          : "var(--surface-solid)";
    const color = mine ? "var(--surface-solid)" : "var(--ink)";
    const border = mine
      ? "1px solid var(--ink)"
      : matchesStretch
        ? "1.5px solid var(--ok)"
        : occ
          ? "1px solid var(--border)"
          : "1px solid var(--ok)";
    const ring = inspected
      ? "0 0 0 2px var(--accent)"
      : matchesStretch
        ? "0 0 0 1px var(--ok)"
        : undefined;
    const dotColor = mine
      ? "var(--surface-solid)"
      : matchesStretch || !occ
        ? "var(--ok)"
        : "var(--ink-subtle)";

    return (
      <button
        key={s}
        type="button"
        onClick={() => setInspectedSeatNo(s)}
        className="seat-tile rounded-xl sm:rounded-2xl px-1.5 py-2 sm:p-2.5 text-left flex flex-col justify-between min-h-[58px] sm:min-h-[62px] cursor-pointer overflow-hidden"
        style={{ background: bg, color, border, boxShadow: ring }}
      >
        <div className="flex items-center justify-between w-full gap-1">
          <span className="mono text-[12px] sm:text-[13px] font-semibold leading-none">{s}</span>
          <span className="w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full shrink-0" style={{ background: dotColor }} />
        </div>
        <div className="flex items-center justify-between w-full gap-1 mt-1.5">
          <span className="text-[9.5px] sm:text-[10.5px] font-medium opacity-80 leading-none">
            {berth.berth_type}
          </span>
          <span className="text-[8.5px] sm:text-[9.5px] opacity-65 leading-none whitespace-nowrap">
            {mine ? "You" : matchesStretch ? "Free" : occ ? "Busy" : "Free"}
          </span>
        </div>
      </button>
    );
  };

  const renderBayGrid = () => {
    if (layoutKind === "sleeper8") {
      return (
        <div className="grid grid-cols-12 gap-1.5 sm:gap-2 items-stretch">
          <div className="col-span-8 space-y-1.5 sm:space-y-2">
            <div className="grid grid-cols-3 gap-1 sm:gap-2">
              {renderSeatTile(startSeat)}
              {renderSeatTile(startSeat + 1)}
              {renderSeatTile(startSeat + 2)}
            </div>
            <div className="grid grid-cols-3 gap-1 sm:gap-2">
              {renderSeatTile(startSeat + 3)}
              {renderSeatTile(startSeat + 4)}
              {renderSeatTile(startSeat + 5)}
            </div>
          </div>
          <div className="col-span-1 flex items-center justify-center">
            <span
              className="mono text-[8px] sm:text-[9px] uppercase tracking-widest -rotate-90"
              style={{ color: "var(--ink-subtle)" }}
            >
              Aisle
            </span>
          </div>
          <div className="col-span-3 flex flex-col justify-between gap-1.5 sm:gap-2">
            {renderSeatTile(startSeat + 6)}
            {renderSeatTile(startSeat + 7)}
          </div>
        </div>
      );
    }
    if (layoutKind === "sleeper6") {
      return (
        <div className="grid grid-cols-12 gap-2 items-stretch">
          <div className="col-span-8 space-y-2">
            <div className="grid grid-cols-2 gap-2">
              {renderSeatTile(startSeat)}
              {renderSeatTile(startSeat + 1)}
            </div>
            <div className="grid grid-cols-2 gap-2">
              {renderSeatTile(startSeat + 2)}
              {renderSeatTile(startSeat + 3)}
            </div>
          </div>
          <div className="col-span-1 flex items-center justify-center">
            <span
              className="mono text-[9px] uppercase tracking-widest -rotate-90"
              style={{ color: "var(--ink-subtle)" }}
            >
              Aisle
            </span>
          </div>
          <div className="col-span-3 flex flex-col justify-between gap-2">
            {renderSeatTile(startSeat + 4)}
            {renderSeatTile(startSeat + 5)}
          </div>
        </div>
      );
    }
    if (layoutKind === "chair5") {
      return (
        <div className="grid grid-cols-12 gap-2 items-center">
          <div className="col-span-7 grid grid-cols-3 gap-2">
            {renderSeatTile(startSeat)}
            {renderSeatTile(startSeat + 1)}
            {renderSeatTile(startSeat + 2)}
          </div>
          <div className="col-span-1 flex items-center justify-center">
            <span
              className="mono text-[9px] uppercase tracking-widest -rotate-90"
              style={{ color: "var(--ink-subtle)" }}
            >
              Aisle
            </span>
          </div>
          <div className="col-span-4 grid grid-cols-2 gap-2">
            {renderSeatTile(startSeat + 3)}
            {renderSeatTile(startSeat + 4)}
          </div>
        </div>
      );
    }
    return (
      <div className="grid grid-cols-11 gap-2 items-center">
        <div className="col-span-5 grid grid-cols-2 gap-2">
          {renderSeatTile(startSeat)}
          {renderSeatTile(startSeat + 1)}
        </div>
        <div className="col-span-1 flex items-center justify-center">
          <span
            className="mono text-[9px] uppercase tracking-widest -rotate-90"
            style={{ color: "var(--ink-subtle)" }}
          >
            Aisle
          </span>
        </div>
        <div className="col-span-5 grid grid-cols-2 gap-2">
          {renderSeatTile(startSeat + 2)}
          {renderSeatTile(startSeat + 3)}
        </div>
      </div>
    );
  };

  const badgeText = loading
    ? "Loading..."
    : error
      ? "Unavailable"
      : chart?.chart_ready
        ? "Chart Prepared"
        : "Chart Pending";

  const badgeStyle =
    !loading && chart?.chart_ready && !error
      ? { background: "var(--ok-soft)", color: "var(--ok)" }
      : { background: "var(--accent-soft)", color: "var(--accent)" };

  const unitLabel = isSleeper
    ? `Bay ${bayIndex + 1} · Berths ${startSeat}–${endSeat}`
    : `Row ${bayIndex + 1} · Seats ${startSeat}–${endSeat}`;

  return (
    <div className="space-y-4">
      <div className="card p-5">
        <div className="flex items-start justify-between gap-3 mb-4">
          <div>
            <h2 className="text-[18px] font-bold">Seat Next to Me</h2>
            <p className="text-[12px] mt-0.5" style={{ color: "var(--ink-muted)" }}>
              See when adjacent seats are boarded or empty
            </p>
          </div>
          <span
            className="text-[11px] font-semibold px-2.5 py-1 rounded-full whitespace-nowrap"
            style={badgeStyle}
          >
            {badgeText}
          </span>
        </div>

        {/* Coach Position Strip */}
        {(coaches.length > 0 || (live?.coach_position?.length ?? 0) > 0) && (
          <div className="mb-4">
            <CoachPositionStrip
              coachOrder={live?.coach_position}
              bookableCoaches={coaches}
              selectedCoach={selectedCoachName}
              onSelectCoach={onCoachChange}
              label="Coach Position"
            />
          </div>
        )}

        {/* Coach + Seat Number Controls */}
        <div className="grid grid-cols-2 gap-2.5 mb-4">
          <div className="soft-box p-3">
            <label
              htmlFor="coachSelect"
              className="block mono text-[9.5px] uppercase tracking-wider font-medium mb-1"
              style={{ color: "var(--ink-muted)" }}
            >
              Coach
            </label>
            <select
              id="coachSelect"
              value={selectedCoachName}
              onChange={(e) => onCoachChange(e.target.value)}
              disabled={coaches.length === 0}
              className="w-full bg-transparent text-[13px] sm:text-[14px] font-semibold outline-none cursor-pointer disabled:opacity-50 truncate whitespace-nowrap"
              style={{ color: "var(--ink)" }}
            >
              {coaches.length === 0 ? (
                <option value={coach || ""}>{coach || "—"}</option>
              ) : (
                coaches.map((c) => (
                  <option
                    key={c.coach}
                    value={c.coach}
                    style={{ background: "var(--surface-solid)", color: "var(--ink)" }}
                  >
                    {c.coach} · {getClassDisplayName(c.class_code)}
                    {c.vacant_berths !== null ? ` (${c.vacant_berths})` : ""}
                  </option>
                ))
              )}
            </select>
          </div>
          <div className="soft-box p-3">
            <label
              htmlFor="seatInput"
              className="block mono text-[9.5px] uppercase tracking-wider font-medium mb-1"
              style={{ color: "var(--ink-muted)" }}
            >
              Your Seat / Berth
            </label>
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => onSeatChange(Math.max(1, safeSeatNo - 1))}
                className="w-7 h-7 rounded-full flex items-center justify-center text-sm font-medium transition-transform active:scale-90"
                style={{
                  background: "var(--surface-solid)",
                  border: "1px solid var(--border)",
                  color: "var(--ink)",
                }}
                aria-label="Previous seat"
              >
                −
              </button>
              <input
                id="seatInput"
                type="number"
                min={1}
                max={maxSeat}
                value={safeSeatNo}
                onChange={(e) => {
                  const v = parseInt(e.target.value, 10);
                  if (!Number.isNaN(v) && v >= 1) onSeatChange(Math.min(maxSeat, v));
                }}
                className="w-12 text-center bg-transparent mono text-[16px] font-semibold outline-none"
                style={{ color: "var(--ink)" }}
              />
              <button
                type="button"
                onClick={() => onSeatChange(Math.min(maxSeat, safeSeatNo + 1))}
                className="w-7 h-7 rounded-full flex items-center justify-center text-sm font-medium transition-transform active:scale-90"
                style={{
                  background: "var(--surface-solid)",
                  border: "1px solid var(--border)",
                  color: "var(--ink)",
                }}
                aria-label="Next seat"
              >
                +
              </button>
            </div>
          </div>
        </div>

        {/* Loading State */}
        {loading ? (
          <div className="soft-box p-8 text-center">
            <Loader2
              className="w-5 h-5 animate-spin mx-auto mb-2.5"
              style={{ color: "var(--accent)" }}
            />
            <p className="text-[13px] font-semibold">Loading IRCTC reservation chart...</p>
            <p className="text-[11.5px] mt-1" style={{ color: "var(--ink-muted)" }}>
              Fetching coach composition and berth occupancy
            </p>
          </div>
        ) : error ? (
          <div className="soft-box p-6 text-center">
            <div
              className="w-11 h-11 rounded-2xl mx-auto mb-3 flex items-center justify-center"
              style={{ background: "var(--surface-solid)", border: "1px solid var(--border)" }}
            >
              <AlertTriangle className="w-4 h-4" style={{ color: "var(--accent)" }} />
            </div>
            <h3 className="text-[15px] font-bold">Could not fetch seat chart</h3>
            <p className="text-[12px] mt-1.5 leading-relaxed" style={{ color: "var(--ink-muted)" }}>
              {error}
            </p>
            <button
              type="button"
              onClick={() => setReloadKey((k) => k + 1)}
              className="mt-4 px-4 py-2 rounded-full text-[12px] font-semibold inline-flex items-center gap-1.5"
              style={{ background: "var(--ink)", color: "var(--surface-solid)" }}
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Retry
            </button>
          </div>
        ) : !chart?.chart_ready ? (
          <div className="soft-box p-6 text-center">
            <div
              className="w-11 h-11 rounded-2xl mx-auto mb-3 flex items-center justify-center"
              style={{ background: "var(--surface-solid)", border: "1px solid var(--border)" }}
            >
              <Clock className="w-4 h-4" style={{ color: "var(--accent)" }} />
            </div>
            <h3 className="text-[15px] font-bold">Reservation chart not prepared yet</h3>
            <p className="text-[12px] mt-1.5 leading-relaxed" style={{ color: "var(--ink-muted)" }}>
              {chart?.message ||
                "Indian Railways publishes berth-level occupancy roughly 4 hours before origin departure."}
            </p>
            {date !== todayIso && (
              <button
                type="button"
                onClick={onSwitchToToday}
                className="mt-4 px-4 py-2 rounded-full text-[12px] font-semibold"
                style={{ background: "var(--ink)", color: "var(--surface-solid)" }}
              >
                View Today&apos;s Chart
              </button>
            )}
          </div>
        ) : berths.length === 0 ? (
          <div className="soft-box p-6 text-center">
            <h3 className="text-[14.5px] font-bold">Select an available coach</h3>
            <p className="text-[12px] mt-1.5 leading-relaxed" style={{ color: "var(--ink-muted)" }}>
              {chart.message || "Pick a coach from the dropdown above to view berth occupancy."}
            </p>
            {coaches.length > 0 && (
              <button
                type="button"
                onClick={() => onCoachChange(coaches[0].coach)}
                className="mt-4 px-4 py-2 rounded-full text-[12px] font-semibold"
                style={{ background: "var(--ink)", color: "var(--surface-solid)" }}
              >
                Switch to {coaches[0].coach} ({coaches[0].class_code})
              </button>
            )}
          </div>
        ) : (
          <div>
            {/* Empty Seat for My Stretch Filter */}
            {routeStops.length >= 2 && (
              <div className="soft-box p-3 mb-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="mono text-[9.5px] uppercase tracking-wider font-medium"
                    style={{ color: "var(--ink-muted)" }}
                  >
                    Empty Seat for My Stretch
                  </span>
                  {stretchActive ? (
                    <span
                      className="mono text-[10px] font-semibold px-2 py-0.5 rounded-full inline-flex items-center gap-1"
                      style={
                        freeStretchBerths.length > 0
                          ? { background: "var(--ok-soft)", color: "var(--ok)" }
                          : { background: "var(--accent-soft)", color: "var(--accent)" }
                      }
                    >
                      {freeStretchBerths.length}{" "}
                      {isSleeper ? "berth" : "seat"}
                      {freeStretchBerths.length === 1 ? "" : "s"} free · {stretchFrom} →{" "}
                      {stretchTo}
                    </span>
                  ) : (
                    (stretchFrom || stretchTo) && (
                      <button
                        type="button"
                        onClick={() => {
                          setStretchFrom("");
                          setStretchTo("");
                        }}
                        className="text-[10.5px] inline-flex items-center gap-0.5 cursor-pointer"
                        style={{ color: "var(--ink-muted)" }}
                      >
                        <X className="w-3 h-3" /> Clear
                      </button>
                    )
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={stretchFrom}
                    onChange={(e) => {
                      const nextFrom = e.target.value;
                      setStretchFrom(nextFrom);
                      const fi = stationIndexMap.get(nextFrom) ?? -1;
                      const ti = stationIndexMap.get(stretchTo) ?? -1;
                      if (stretchTo && ti <= fi) setStretchTo("");
                    }}
                    className="w-full rounded-xl px-2.5 py-1.5 text-[12px] font-medium outline-none cursor-pointer truncate"
                    style={{
                      background: "var(--surface-solid)",
                      border: "1px solid var(--border)",
                      color: "var(--ink)",
                    }}
                    aria-label="Stretch from station"
                  >
                    <option value="">From station</option>
                    {routeStops.slice(0, -1).map((s) => (
                      <option
                        key={s.code}
                        value={s.code}
                        style={{ background: "var(--surface-solid)", color: "var(--ink)" }}
                      >
                        {s.code} · {s.name}
                      </option>
                    ))}
                  </select>

                  <select
                    value={stretchTo}
                    onChange={(e) => setStretchTo(e.target.value)}
                    disabled={!stretchFrom}
                    className="w-full rounded-xl px-2.5 py-1.5 text-[12px] font-medium outline-none cursor-pointer truncate disabled:opacity-50"
                    style={{
                      background: "var(--surface-solid)",
                      border: "1px solid var(--border)",
                      color: "var(--ink)",
                    }}
                    aria-label="Stretch to station"
                  >
                    <option value="">To station</option>
                    {routeStops
                      .filter((_, idx) => {
                        const fi = stationIndexMap.get(stretchFrom) ?? -1;
                        return fi >= 0 && idx > fi;
                      })
                      .map((s) => (
                        <option
                          key={s.code}
                          value={s.code}
                          style={{ background: "var(--surface-solid)", color: "var(--ink)" }}
                        >
                          {s.code} · {s.name}
                        </option>
                      ))}
                  </select>
                </div>

                {stretchActive && freeStretchBerths.length > 0 && (
                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-0.5">
                    {freeStretchBerths.slice(0, 24).map((b) => (
                      <button
                        key={b.berth_no}
                        type="button"
                        onClick={() => {
                          onSeatChange(b.berth_no);
                          setInspectedSeatNo(b.berth_no);
                        }}
                        className="mono text-[10.5px] font-semibold px-2.5 py-1 rounded-full shrink-0 cursor-pointer active:scale-95"
                        style={{
                          background:
                            inspectedSeatNo === b.berth_no ? "var(--ok)" : "var(--surface-solid)",
                          color:
                            inspectedSeatNo === b.berth_no ? "#FFFFFF" : "var(--ok)",
                          border: "1px solid var(--ok)",
                        }}
                      >
                        #{b.berth_no} {b.berth_type}
                      </button>
                    ))}
                  </div>
                )}

                {stretchActive && (
                  <button
                    type="button"
                    onClick={() => {
                      setStretchFrom("");
                      setStretchTo("");
                    }}
                    className="text-[10.5px] font-medium cursor-pointer"
                    style={{ color: "var(--ink-muted)" }}
                  >
                    Clear stretch filter
                  </button>
                )}
              </div>
            )}

            <div className="flex items-center justify-between mb-2.5 gap-2">
              <span className="text-[12.5px] font-semibold">{unitLabel}</span>
              <span className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
                Tap any seat to inspect
              </span>
            </div>

            <div className="soft-box p-2.5 sm:p-3.5">{renderBayGrid()}</div>

            <div
              className="flex flex-wrap items-center gap-x-4 gap-y-1.5 mt-3.5 text-[11px]"
              style={{ color: "var(--ink-muted)" }}
            >
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full" style={{ background: "var(--ink)" }} />
                Your seat
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full" style={{ background: "var(--ok)" }} />
                Empty now
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="w-2.5 h-2.5 rounded-full"
                  style={{ background: "var(--ink-subtle)" }}
                />
                Occupied now
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full ring-2 ring-[#FF5B22] bg-transparent" />
                Inspecting
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Inspected Seat Occupancy Timeline Card */}
      {!loading && !error && chart?.chart_ready && inspectedBerth && (
        <div className="card p-5">
          <div
            className="flex items-start justify-between gap-3 pb-4 border-b"
            style={{ borderColor: "var(--border)" }}
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[16px] font-bold">
                  {isSleeper ? "Berth" : "Seat"} {inspectedBerth.berth_no} ·{" "}
                  {berthTypeLabel(inspectedBerth.berth_type)}
                  {isMine ? " (Yours)" : ""}
                </span>
                {currentSeg && (
                  <span
                    className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full"
                    style={
                      currentSeg.occupied
                        ? { background: "var(--accent-soft)", color: "var(--accent)" }
                        : { background: "var(--ok-soft)", color: "var(--ok)" }
                    }
                  >
                    {currentSeg.occupied ? "Occupied Now" : "Empty Now"}
                  </span>
                )}
              </div>
              <p className="text-[12.5px] mt-1.5" style={{ color: "var(--ink-muted)" }}>
                {currentSeg
                  ? currentSeg.occupied
                    ? `Passenger gets off at ${toTitleCase(currentSeg.to_name)} (${currentSeg.to_code})${
                        currentSeg.alightEta ? ` · ~${currentSeg.alightEta}` : ""
                      }`
                    : (() => {
                        const nextOcc = inspectedSegments.find(
                          (s) => s.occupied && s.fromIdx >= currentSeg.toIdx && currentSeg.toIdx >= 0
                        );
                        return nextOcc
                          ? `Next passenger boards at ${toTitleCase(nextOcc.from_name)} (${nextOcc.from_code})${
                              nextOcc.boardEta ? ` · ~${nextOcc.boardEta}` : ""
                            }`
                          : `Vacant until ${toTitleCase(currentSeg.to_name)} (${currentSeg.to_code})`;
                      })()
                  : "Segment data unavailable"}
              </p>
            </div>
            <span
              className="mono text-[11.5px] font-semibold px-2.5 py-1 rounded-full shrink-0"
              style={{
                background: "var(--surface-soft)",
                border: "1px solid var(--border)",
                color: "var(--ink)",
              }}
            >
              {selectedCoachName} · {selectedClass}
            </span>
          </div>

          <div className="pt-4">
            <div className="flex items-center justify-between mb-3">
              <p
                className="mono text-[10px] uppercase tracking-wider font-medium"
                style={{ color: "var(--ink-subtle)" }}
              >
                Station-to-Station Occupancy
              </p>
              {live && live.delay_min > 0 && (
                <span className="mono text-[10px]" style={{ color: "var(--accent)" }}>
                  Synced · +{live.delay_min}m delay
                </span>
              )}
            </div>
            <div className="space-y-2.5">
              {inspectedSegments.map((seg, i) => (
                <div
                  key={`${seg.from_code}-${seg.to_code}-${seg.split_no ?? i}`}
                  className="rounded-2xl p-3.5 flex items-center justify-between gap-3 border"
                  style={{
                    background: seg.isCurrent ? "var(--surface-soft)" : "var(--surface-solid)",
                    borderColor: seg.isCurrent ? "var(--ink)" : "var(--border)",
                  }}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ background: seg.occupied ? "var(--accent)" : "var(--ok)" }}
                      />
                      <span className="mono text-[13px] font-semibold">
                        {seg.from_code} → {seg.to_code}
                      </span>
                      {seg.isCurrent && (
                        <span
                          className="mono text-[9.5px] font-semibold px-1.5 py-0.5 rounded-md"
                          style={{ background: "var(--ink)", color: "var(--surface-solid)" }}
                        >
                          NOW
                        </span>
                      )}
                    </div>
                    <p className="text-[11.5px] mt-0.5 truncate" style={{ color: "var(--ink-muted)" }}>
                      {toTitleCase(seg.from_name)} to {toTitleCase(seg.to_name)}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <div
                      className="text-[11.5px] font-semibold"
                      style={{ color: seg.occupied ? "var(--accent)" : "var(--ok)" }}
                    >
                      {seg.occupied ? "Occupied" : "Vacant"}
                    </div>
                    {(seg.boardEta || seg.alightEta) && (
                      <div className="mono text-[11px] mt-0.5" style={{ color: "var(--ink-subtle)" }}>
                        {seg.boardEta || "--:--"}–{seg.alightEta || "--:--"}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
