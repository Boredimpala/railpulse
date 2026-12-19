"use client";

import { Clock, Loader2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { fetchStationHistory, isNativeApp } from "@/lib/api";
import type { LiveStation, StationHistoryResponse } from "@/lib/types";
import {
  addMinutesToClock,
  extractClock,
  formatDayMonthOnly,
  formatFullDate,
  toTitleCase,
} from "@/lib/utils";

interface HistorySheetProps {
  open: boolean;
  trainNo: string;
  trainName: string;
  station: LiveStation | null;
  onClose: () => void;
}

export function HistorySheet({ open, trainNo, trainName, station, onClose }: HistorySheetProps) {
  const [data, setData] = useState<StationHistoryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !station) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setData(null);

    fetchStationHistory(trainNo, station.station_code, controller.signal)
      .then((res) => setData(res))
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : "Failed to load history.");
      })
      .finally(() => setLoading(false));

    return () => controller.abort();
  }, [open, trainNo, station]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const arrivals = data?.arrivals ?? [];
  // Sparkline shows oldest -> newest left-to-right
  const sparkline = [...arrivals].reverse();
  const maxDelay = Math.max(15, ...sparkline.map((a) => Math.max(0, a.delay_min ?? 0)));
  const avgDelay = data?.avg_delay_min ?? null;
  const onTimePct = data?.on_time_pct ?? null;
  const totalRuns = data?.total_runs ?? 0;

  const scheduledClock = station
    ? extractClock(station.is_source ? station.scheduled_dep : station.scheduled_arr)
    : "--:--";

  // Usual Arrival = Scheduled Arrival + Average Delay (rounded to nearest minute)
  const usualArrivalClock =
    avgDelay !== null && scheduledClock !== "--:--"
      ? addMinutesToClock(scheduledClock, Math.round(avgDelay))
      : scheduledClock;

  return (
    <div
      className={`sheet-backdrop fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-[4px] pt-[max(1.25rem,env(safe-area-inset-top))] pb-0 sm:p-4 ${
        open ? "open" : ""
      }`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-hidden={!open}
    >
      <div
        className="sheet-panel w-full max-w-md rounded-t-[30px] sm:rounded-[30px] max-h-[calc(100dvh-max(1.75rem,env(safe-area-inset-top)))] flex flex-col overflow-hidden shadow-2xl"
        style={{ background: "var(--surface-solid)", border: "1px solid var(--border-strong)" }}
      >
        {/* Pinned Non-Scrolling Header (never clipped on notches or small screens) */}
        <div className="shrink-0 px-5 sm:px-6 pt-3.5 pb-3 border-b" style={{ borderColor: "var(--border)" }}>
          <div
            className="w-10 h-1 rounded-full mx-auto mb-3.5 sm:hidden"
            style={{ background: "var(--border-strong)" }}
          />
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span
                  className="mono text-[11px] font-semibold px-2 py-0.5 rounded-full shrink-0"
                  style={{
                    background: "var(--surface-soft)",
                    border: "1px solid var(--border)",
                    color: "var(--ink)",
                  }}
                >
                  {station?.station_code || ""}
                </span>
                <span className="text-[11.5px] truncate" style={{ color: "var(--ink-muted)" }}>
                  {trainNo} · {toTitleCase(trainName)}
                </span>
              </div>
              <h3 className="text-[20px] font-bold mt-1.5 truncate">
                {station ? toTitleCase(station.station_name) : ""}
              </h3>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="icon-btn w-8 h-8 rounded-full flex items-center justify-center shrink-0"
              aria-label="Close history"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="overflow-y-auto px-5 sm:px-6 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
          {/* Summary Stat Pair */}
          <div className="grid grid-cols-2 gap-2.5 mb-4">
            <div className="soft-box p-3.5">
              <p
                className="mono text-[10px] uppercase tracking-wider font-medium"
                style={{ color: "var(--ink-muted)" }}
              >
                Usual Arrival
              </p>
              <p className="display text-[28px] font-light tracking-tight mt-1 tnum">
                {usualArrivalClock}
              </p>
              <p className="text-[10.5px] mt-1 leading-snug" style={{ color: "var(--ink-subtle)" }}>
                {avgDelay !== null && totalRuns > 0
                  ? `Scheduled ${scheduledClock} · Avg of last ${totalRuns} ${
                      totalRuns === 1 ? "run" : "runs"
                    }, may vary`
                  : `Scheduled ${scheduledClock}${
                      station?.platform ? ` · PF ${station.platform}` : ""
                    }`}
              </p>
            </div>
            <div className="soft-box p-3.5">
              <p
                className="mono text-[10px] uppercase tracking-wider font-medium"
                style={{ color: "var(--ink-muted)" }}
              >
                Average Delay
              </p>
              <p
                className="display text-[28px] font-light tracking-tight mt-1 tnum"
                style={{
                  color:
                    avgDelay === null
                      ? "var(--ink-subtle)"
                      : avgDelay <= 5
                        ? "var(--ok)"
                        : "var(--accent)",
                }}
              >
                {avgDelay === null
                  ? "—"
                  : avgDelay <= 0
                    ? "On time"
                    : `+${Math.round(avgDelay)}m`}
              </p>
              <p className="text-[10.5px] mt-1 leading-snug" style={{ color: "var(--ink-subtle)" }}>
                {onTimePct === null
                  ? "No runs logged yet"
                  : `On time ${onTimePct}% (${totalRuns} ${totalRuns === 1 ? "run" : "runs"})`}
              </p>
            </div>
          </div>

          {loading ? (
            <div
              className="soft-box p-8 flex flex-col items-center justify-center gap-2 text-[12.5px]"
              style={{ color: "var(--ink-muted)" }}
            >
              <Loader2 className="w-5 h-5 animate-spin" style={{ color: "var(--accent)" }} />
              Loading arrival history...
            </div>
          ) : error ? (
            <div className="soft-box p-6 text-center text-[12.5px]" style={{ color: "var(--accent)" }}>
              {error}
            </div>
          ) : arrivals.length === 0 ? (
            <div className="soft-box p-6 text-center">
              <div
                className="w-10 h-10 rounded-2xl mx-auto mb-2.5 flex items-center justify-center"
                style={{ background: "var(--surface-solid)", border: "1px solid var(--border)" }}
              >
                <Clock className="w-4 h-4" style={{ color: "var(--ink-subtle)" }} />
              </div>
              <h4 className="text-[14px] font-bold">No logged arrivals yet</h4>
              <p className="text-[12px] mt-1 leading-relaxed" style={{ color: "var(--ink-muted)" }}>
                {isNativeApp()
                  ? "No past arrival logs were returned by NTES for the last 5 days for this station."
                  : "RailPulse automatically logs actual arrivals into SQLite whenever you track a train that has already passed this station. Check back after the train arrives here!"}
              </p>
            </div>
          ) : (
            <>
              {/* Minimal Vertical Bar Sparkline */}
              <div className="soft-box p-4 mb-4">
                <div className="flex items-center justify-between mb-3">
                  <span
                    className="text-[11.5px] font-semibold"
                    style={{ color: "var(--ink-muted)" }}
                  >
                    Last {sparkline.length} {sparkline.length === 1 ? "Run" : "Runs"} · Delay (mins)
                  </span>
                  <span
                    className="mono text-[10px] uppercase tracking-wider"
                    style={{ color: "var(--ink-subtle)" }}
                  >
                    {isNativeApp() ? "NTES 5-Day" : "SQLite Log"}
                  </span>
                </div>
                <div className="flex items-end justify-between gap-1.5 h-24 pt-2 overflow-x-auto no-scrollbar">
                  {sparkline.map((row) => {
                    const d = row.delay_min ?? 0;
                    const hPct = Math.max(12, Math.round((Math.max(0, d) / maxDelay) * 100));
                    const barColor =
                      d <= 5
                        ? "var(--ok)"
                        : avgDelay !== null && d > avgDelay + 5
                          ? "var(--accent)"
                          : "var(--ink)";
                    return (
                      <div
                        key={`${row.train_no}-${row.run_date}-${row.station_code}`}
                        className="flex-1 min-w-[18px] flex flex-col items-center gap-1.5 h-full justify-end"
                      >
                        <span className="mono text-[9.5px]" style={{ color: "var(--ink-muted)" }}>
                          {row.delay_min === null ? "—" : `${d}m`}
                        </span>
                        <div
                          className="w-full max-w-[14px] rounded-full transition-all"
                          style={{ height: `${hPct}%`, background: barColor }}
                        />
                        <span className="mono text-[9.5px]" style={{ color: "var(--ink-subtle)" }}>
                          {formatDayMonthOnly(row.run_date)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Past Arrivals List */}
              <div>
                <p
                  className="mono text-[10px] uppercase tracking-wider font-medium mb-2.5"
                  style={{ color: "var(--ink-subtle)" }}
                >
                  Previous Arrivals
                </p>
                <div
                  className="divide-y rounded-2xl overflow-hidden border"
                  style={{ borderColor: "var(--border)" }}
                >
                  {arrivals.map((row) => {
                    const d = row.delay_min;
                    const isOnTime = d !== null && d <= 5;
                    return (
                      <div
                        key={`${row.train_no}-${row.run_date}-${row.station_code}`}
                        className="flex items-center justify-between px-3.5 py-2.5 text-[12.5px]"
                        style={{ background: "var(--surface-solid)" }}
                      >
                        <div>
                          <div className="font-medium">{formatFullDate(row.run_date)}</div>
                          {row.platform && (
                            <div className="text-[10.5px]" style={{ color: "var(--ink-subtle)" }}>
                              PF {row.platform}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="mono font-semibold">{extractClock(row.actual_arr)}</span>
                          <span
                            className="mono text-[11px] font-semibold px-2 py-0.5 rounded-full"
                            style={{
                              background: isOnTime ? "var(--ok-soft)" : "var(--accent-soft)",
                              color: isOnTime ? "var(--ok)" : "var(--accent)",
                            }}
                          >
                            {d === null ? "N/A" : d <= 0 ? "On time" : `+${d}m`}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
