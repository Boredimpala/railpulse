"use client";

import { AlertTriangle, Armchair, Navigation, RefreshCw, WifiOff } from "lucide-react";
import type { LiveTrainResponse } from "@/lib/types";
import {
  computeHaltMinutes,
  extractClock,
  getActiveStopIndex,
  toTitleCase,
} from "@/lib/utils";

interface HeroCardProps {
  live: LiveTrainResponse | null;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  onRefresh: () => void;
  onLocateLive: () => void;
  onOpenSeats: () => void;
}

export function HeroCard({
  live,
  loading,
  refreshing,
  error,
  onRefresh,
  onLocateLive,
  onOpenSeats,
}: HeroCardProps) {
  if (loading && !live) {
    return (
      <div className="space-y-4">
        <div className="hero-card p-5 sm:p-6 animate-pulse">
          <div className="flex items-start justify-between gap-3 mb-5">
            <div className="space-y-2.5 flex-1">
              <div className="h-5 w-32 rounded-full bg-white/10" />
              <div className="h-6 w-52 rounded-lg bg-white/10" />
            </div>
            <div className="h-7 w-24 rounded-full bg-white/15" />
          </div>
          <div className="pb-5 border-b border-white/10">
            <div className="h-3 w-28 rounded bg-white/10 mb-2" />
            <div className="h-11 w-48 rounded-lg bg-white/10" />
            <div className="h-3.5 w-64 rounded bg-white/10 mt-2.5" />
          </div>
          <div className="py-5">
            <div className="h-1.5 w-full rounded-full bg-white/10" />
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div className="h-10 rounded-full bg-white/15" />
            <div className="h-10 rounded-full bg-white/10" />
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2.5">
          {[0, 1, 2].map((i) => (
            <div key={i} className="card px-3.5 py-3 rounded-[20px] animate-pulse">
              <div className="h-2.5 w-12 rounded bg-black/10 dark:bg-white/10 mb-2" />
              <div className="h-6 w-14 rounded bg-black/10 dark:bg-white/10" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (error && !live) {
    return (
      <div className="hero-card p-6 text-center">
        <div className="w-11 h-11 rounded-2xl mx-auto mb-3 flex items-center justify-center bg-white/10 border border-white/10">
          <AlertTriangle className="w-5 h-5 text-[#FF6B35]" />
        </div>
        <h2 className="text-[17px] font-bold text-white">Couldn&apos;t load live status</h2>
        <p className="text-[12.5px] mt-1.5 leading-relaxed" style={{ color: "var(--hero-muted)" }}>
          {error}
        </p>
        <button
          type="button"
          onClick={onRefresh}
          className="mt-4 px-4 py-2 rounded-full bg-white text-[#111113] text-[12.5px] font-semibold inline-flex items-center gap-1.5 hover:bg-white/90 active:scale-[0.98] transition-all"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Try again
        </button>
      </div>
    );
  }

  if (!live) return null;

  const activeIdx = getActiveStopIndex(live);
  const nextStop = live.stations[activeIdx] || live.stations[0];
  const firstStop = live.stations[0];
  const lastStop = live.stations[live.stations.length - 1];

  const totalKm = Math.max(1, live.total_distance_km || lastStop?.distance_km || 1);
  const coveredKm = Math.max(
    0,
    Math.min(
      totalKm,
      live.status === "completed" ? totalKm : live.distance_covered_km || 0
    )
  );
  const remainingKm = Math.max(0, totalKm - coveredKm);
  const pct =
    live.status === "scheduled"
      ? 4
      : live.status === "completed"
        ? 100
        : Math.max(4, Math.min(98, Math.round((coveredKm / totalKm) * 100)));

  let statusLabel = "Scheduled";
  let dotColor = "#767672";
  let pulse = false;
  let primaryLabel = "Scheduled Departure";
  let bigTime = extractClock(nextStop?.scheduled_dep || nextStop?.scheduled_arr);

  if (live.status === "live") {
    statusLabel = live.delay_min > 0 ? `+${live.delay_min}m late` : "On time";
    dotColor = live.delay_min > 5 ? "#FF5B22" : "#16A34A";
    pulse = true;
    primaryLabel = nextStop?.is_source ? "Origin Departure" : "Next Stop · Expected";
    bigTime = extractClock(
      nextStop?.expected_arr || nextStop?.scheduled_arr || nextStop?.expected_dep || nextStop?.scheduled_dep
    );
  } else if (live.status === "completed") {
    statusLabel = live.delay_min > 5 ? `Arrived +${live.delay_min}m` : "Arrived";
    dotColor = live.delay_min > 5 ? "#FF5B22" : "#16A34A";
    pulse = false;
    primaryLabel = "Final Arrival";
    bigTime = extractClock(lastStop?.actual_arr || lastStop?.expected_arr || lastStop?.scheduled_arr);
  }

  const nextStationName = nextStop ? toTitleCase(nextStop.station_name) : "";
  const nextStationCode = nextStop?.station_code || "";
  const haltMins = nextStop ? computeHaltMinutes(nextStop) : null;
  const haltLabel =
    haltMins !== null && haltMins > 0
      ? `${haltMins} min`
      : nextStop?.is_source
        ? "Origin"
        : nextStop?.is_destination
          ? "End"
          : "—";

  const updatedLabel = refreshing
    ? "Updating..."
    : live.last_updated
      ? extractClock(live.last_updated)
      : "Refresh";

  return (
    <div className="space-y-4">
      <div className="hero-card p-5 sm:p-6">
        <div className="flex items-start justify-between gap-3 mb-5">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="mono text-[12px] font-semibold tracking-wide px-2.5 py-0.5 rounded-full bg-white/10 text-white border border-white/10">
                {live.train_no}
              </span>
              <span className="mono text-[11.5px]" style={{ color: "var(--hero-muted)" }}>
                {live.source} → {live.destination}
              </span>
            </div>
            <h2 className="text-[21px] font-bold mt-2 leading-snug text-white truncate">
              {toTitleCase(live.train_name)}
            </h2>
          </div>
          <div className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11.5px] font-semibold bg-white text-[#111113] shadow-sm">
            <span
              className={`w-1.5 h-1.5 rounded-full ${pulse ? "live-pulse" : ""}`}
              style={{ background: dotColor }}
            />
            <span>{statusLabel}</span>
          </div>
        </div>

        {/* Big Crisp Metric Row */}
        <div className="flex items-end justify-between gap-3 pb-5 border-b border-white/10">
          <div className="min-w-0">
            <p
              className="mono text-[10px] uppercase tracking-[0.12em] font-medium"
              style={{ color: "var(--hero-muted)" }}
            >
              {primaryLabel}
            </p>
            <div className="flex items-baseline gap-2.5 mt-1.5 flex-wrap">
              <span className="display text-[44px] font-light tracking-[-0.04em] leading-none tnum text-white">
                {bigTime}
              </span>
              <span className="text-[14px] font-medium text-white/90 truncate">
                {nextStationName} ({nextStationCode})
              </span>
            </div>
            <p className="text-[12px] mt-2 leading-snug" style={{ color: "var(--hero-muted)" }}>
              {live.current_position ||
                (live.status === "scheduled"
                  ? `Scheduled to depart ${toTitleCase(live.source_name)} at ${extractClock(firstStop?.scheduled_dep)}`
                  : "Live status active")}
            </p>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            className="shrink-0 px-3 py-1.5 rounded-full text-[11px] font-medium bg-white/10 hover:bg-white/15 border border-white/10 text-white/90 inline-flex items-center gap-1.5 transition-colors disabled:opacity-60"
            title="Refresh live status"
          >
            <RefreshCw className={`w-3 h-3 ${refreshing ? "animate-spin" : ""}`} />
            <span>{updatedLabel}</span>
          </button>
        </div>

        {live.offline && (
          <div className="mt-3.5 px-3 py-2 rounded-xl bg-white/10 border border-white/15 text-[11.5px] text-white/90 inline-flex items-center gap-2">
            <WifiOff className="w-3.5 h-3.5 text-[#FF6B35] shrink-0" />
            <span>
              Offline · last synced{" "}
              {live.synced_at
                ? (() => {
                    const mins = Math.max(0, Math.round((Date.now() - live.synced_at) / 60_000));
                    return mins < 1 ? "just now" : mins < 60 ? `${mins}m ago` : `${Math.round(mins / 60)}h ago`;
                  })()
                : "earlier"}
            </span>
          </div>
        )}

        {live.alert_msg && (
          <div className="mt-3.5 px-3 py-2 rounded-xl bg-[#FF5B22]/15 border border-[#FF5B22]/30 text-[11.5px] text-white/95">
            {live.alert_msg}
          </div>
        )}

        {/* Precision Horizontal Run Progress Track */}
        <div className="pt-5 pb-5">
          <div className="relative flex items-center justify-between">
            <div
              className="absolute left-0 right-0 h-[3px] rounded-full"
              style={{ background: "rgba(255,255,255,0.12)" }}
            />
            <div
              className="absolute left-0 h-[3px] rounded-full transition-all duration-500"
              style={{
                width: `${pct}%`,
                background: "linear-gradient(90deg, #FFFFFF 0%, #FF5B22 100%)",
              }}
            />
            <span className="relative z-10 w-2.5 h-2.5 rounded-full bg-white" />
            <span
              className="absolute z-20 w-3.5 h-3.5 rounded-full bg-[#FF5B22] ring-4 ring-[#FF5B22]/30 -translate-x-1/2 transition-all duration-500"
              style={{ left: `${pct}%` }}
            />
            <span className="relative z-10 w-2.5 h-2.5 rounded-full bg-white/25" />
          </div>
          <div
            className="flex items-center justify-between text-[11px] mt-2.5"
            style={{ color: "var(--hero-muted)" }}
          >
            <span className="mono">
              {live.source} · {extractClock(firstStop?.scheduled_dep)}
            </span>
            <span className="mono text-white/85">
              {coveredKm.toLocaleString()} / {totalKm.toLocaleString()} km
            </span>
            <span className="mono">
              {live.destination} · {extractClock(lastStop?.scheduled_arr)}
            </span>
          </div>
        </div>

        {/* Dual Action Pills inside Hero */}
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={onLocateLive}
            className="py-2.5 px-3.5 rounded-full bg-white text-[#111113] text-[12.5px] font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-white/90 active:scale-[0.98] transition-all"
          >
            <Navigation className="w-3.5 h-3.5" />
            <span>Locate Live</span>
          </button>
          <button
            type="button"
            onClick={onOpenSeats}
            className="py-2.5 px-3.5 rounded-full text-white text-[12.5px] font-medium inline-flex items-center justify-center gap-1.5 border border-white/15 hover:bg-white/15 active:scale-[0.98] transition-all"
            style={{ background: "rgba(255,255,255,0.08)" }}
          >
            <Armchair className="w-3.5 h-3.5" />
            <span>Seat Next to Me</span>
          </button>
        </div>
      </div>

      {/* Micro Bento Glance Strip (3 Crisp Stat Tiles) */}
      <div className="grid grid-cols-3 gap-2.5">
        <div className="card px-3.5 py-3 rounded-[20px]">
          <p className="mono text-[9.5px] uppercase tracking-wider" style={{ color: "var(--ink-subtle)" }}>
            Next PF
          </p>
          <p className="display text-[19px] font-semibold mt-0.5 tnum">
            {nextStop?.platform ? `PF ${nextStop.platform}` : "TBD"}
          </p>
        </div>
        <div className="card px-3.5 py-3 rounded-[20px]">
          <p className="mono text-[9.5px] uppercase tracking-wider" style={{ color: "var(--ink-subtle)" }}>
            Next Halt
          </p>
          <p className="display text-[19px] font-semibold mt-0.5 tnum">{haltLabel}</p>
        </div>
        <div className="card px-3.5 py-3 rounded-[20px]">
          <p className="mono text-[9.5px] uppercase tracking-wider" style={{ color: "var(--ink-subtle)" }}>
            Remaining
          </p>
          <p className="display text-[19px] font-semibold mt-0.5 tnum">
            {remainingKm.toLocaleString()} km
          </p>
        </div>
      </div>
    </div>
  );
}
