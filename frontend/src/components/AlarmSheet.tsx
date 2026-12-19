"use client";

import { Bell, BellOff, X } from "lucide-react";
import { useEffect } from "react";
import type { LiveStation, WakeAlarm } from "@/lib/types";
import {
  extractClock,
  formatEpochMsToIstClock,
  parseNtesTimeToEpochMs,
  toTitleCase,
} from "@/lib/utils";

const LEAD_OPTIONS = [15, 30, 45, 60];

interface AlarmSheetProps {
  open: boolean;
  station: LiveStation | null;
  runDate: string;
  trainNo: string;
  trainName: string;
  existingAlarm: WakeAlarm | null;
  onSetAlarm: (leadMinutes: number) => void;
  onCancelAlarm: () => void;
  onClose: () => void;
}

export function AlarmSheet({
  open,
  station,
  runDate,
  trainNo,
  trainName,
  existingAlarm,
  onSetAlarm,
  onCancelAlarm,
  onClose,
}: AlarmSheetProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const etaRaw = station
    ? station.actual_arr || station.expected_arr || station.scheduled_arr
    : null;
  const etaMs = etaRaw ? parseNtesTimeToEpochMs(etaRaw, runDate) : null;
  const etaClock = extractClock(etaRaw);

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
        className="sheet-panel w-full max-w-md rounded-t-[30px] sm:rounded-[30px] p-5 sm:p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] shadow-2xl"
        style={{ background: "var(--surface-solid)", border: "1px solid var(--border-strong)" }}
      >
        <div
          className="w-10 h-1 rounded-full mx-auto mb-4 sm:hidden"
          style={{ background: "var(--border-strong)" }}
        />

        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span
                className="mono text-[11px] font-semibold px-2 py-0.5 rounded-full"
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
            <h3 className="text-[19px] font-bold mt-1.5">Wake-Up Alarm</h3>
            <p className="text-[12px] mt-0.5" style={{ color: "var(--ink-muted)" }}>
              Expected at {station ? toTitleCase(station.station_name) : ""} around{" "}
              <span className="mono font-semibold" style={{ color: "var(--ink)" }}>
                {etaClock}
              </span>
              . Automatically adjusts if the delay changes.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="icon-btn w-8 h-8 rounded-full flex items-center justify-center shrink-0"
            aria-label="Close alarm sheet"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          {LEAD_OPTIONS.map((mins) => {
            const wakeMs = etaMs !== null ? etaMs - mins * 60_000 : null;
            const wakeClock = wakeMs !== null ? formatEpochMsToIstClock(wakeMs) : "--:--";
            const isPast = wakeMs !== null && wakeMs <= Date.now() + 15_000;
            const isActive = existingAlarm?.leadMinutes === mins;

            return (
              <button
                key={mins}
                type="button"
                disabled={isPast || etaMs === null}
                onClick={() => onSetAlarm(mins)}
                className="p-3.5 rounded-2xl border text-left transition-all cursor-pointer active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed"
                style={{
                  background: isActive ? "var(--ink)" : "var(--surface-soft)",
                  color: isActive ? "var(--surface-solid)" : "var(--ink)",
                  borderColor: isActive ? "var(--ink)" : "var(--border)",
                }}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[13.5px] font-bold">{mins}m before</span>
                  <Bell className="w-3.5 h-3.5 opacity-80" />
                </div>
                <div className="mono text-[12px] mt-1 opacity-75">
                  {isPast ? "Already passed" : `Alarm · ${wakeClock}`}
                </div>
              </button>
            );
          })}
        </div>

        {existingAlarm && (
          <button
            type="button"
            onClick={onCancelAlarm}
            className="mt-4 w-full py-2.5 px-4 rounded-full text-[13px] font-semibold inline-flex items-center justify-center gap-2 cursor-pointer active:scale-[0.98] transition-transform"
            style={{
              background: "var(--accent-soft)",
              color: "var(--accent)",
            }}
          >
            <BellOff className="w-4 h-4" />
            <span>Cancel Alarm ({existingAlarm.alarmClock})</span>
          </button>
        )}
      </div>
    </div>
  );
}
