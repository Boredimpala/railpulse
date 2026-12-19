"use client";

import { Copy, Navigation, Share2, X } from "lucide-react";
import { useEffect } from "react";
import type { LiveTrainResponse } from "@/lib/types";
import { extractClock, getActiveStopIndex, toTitleCase } from "@/lib/utils";

interface ShareSheetProps {
  open: boolean;
  trainNo: string;
  live: LiveTrainResponse | null;
  onClose: () => void;
  onToast: (msg: string) => void;
}

const APP_SHARE_MESSAGE =
  "Track live Indian Railways trains, past station delays, and empty seats next to you with RailPulse Beta 3 — fast, open-source, and completely ad-free. https://github.com/buildupgilbert/railpulse";

export function buildLiveEtaMessage(trainNo: string, live: LiveTrainResponse | null): string {
  if (!live) {
    return `Tracking train #${trainNo} live on RailPulse — https://github.com/buildupgilbert/railpulse`;
  }
  const activeIdx = getActiveStopIndex(live);
  const nextStop = live.stations[activeIdx] || live.stations[live.stations.length - 1];
  const name = toTitleCase(live.train_name);
  const stationName = nextStop ? toTitleCase(nextStop.station_name) : live.destination;
  const stationCode = nextStop?.station_code || live.destination;
  const pf = nextStop?.platform ? ` PF ${nextStop.platform}` : "";

  if (live.status === "completed") {
    const arrTime = extractClock(
      nextStop?.actual_arr || nextStop?.expected_arr || nextStop?.scheduled_arr
    );
    const delayPart = live.delay_min > 5 ? `+${live.delay_min}m late` : "On time";
    return `${live.train_no} ${name} · ${delayPart} · Arrived at ${stationName} (${stationCode})${pf} at ${arrTime} — tracked on RailPulse`;
  }

  if (live.status === "scheduled") {
    const depTime = extractClock(nextStop?.scheduled_dep || nextStop?.scheduled_arr);
    return `${live.train_no} ${name} · Scheduled to depart ${stationName} (${stationCode})${pf} at ${depTime} — tracked on RailPulse`;
  }

  const delayPart = live.delay_min > 0 ? `+${live.delay_min}m late` : "On time";
  const eta = extractClock(
    nextStop?.expected_arr || nextStop?.scheduled_arr || nextStop?.expected_dep
  );
  return `${live.train_no} ${name} · ${delayPart} · Expected at ${stationName} (${stationCode})${pf} at ${eta} — tracked on RailPulse`;
}

export async function shareOrCopyText(
  title: string,
  text: string,
  toastMsg: string,
  onToast: (msg: string) => void
): Promise<void> {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      await navigator.share({ title, text });
      return;
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") return;
  }

  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }
    onToast(toastMsg);
  } catch {
    onToast("Could not copy — try selecting text manually");
  }
}

export function ShareSheet({ open, trainNo, live, onClose, onToast }: ShareSheetProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const liveEtaText = buildLiveEtaMessage(trainNo, live);

  return (
    <div
      className={`sheet-backdrop fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-[4px] p-0 sm:p-4 ${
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
        className="sheet-panel w-full max-w-md rounded-t-[30px] sm:rounded-[30px] p-5 sm:p-6 shadow-2xl"
        style={{ background: "var(--surface-solid)", border: "1px solid var(--border-strong)" }}
      >
        <div
          className="w-10 h-1 rounded-full mx-auto mb-4 sm:hidden"
          style={{ background: "var(--border-strong)" }}
        />

        <div className="flex items-start justify-between gap-3 mb-4">
          <div>
            <h3 className="text-[19px] font-bold">Share</h3>
            <p className="text-[12px] mt-0.5" style={{ color: "var(--ink-muted)" }}>
              Send a quick ETA to family or share RailPulse
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="icon-btn w-8 h-8 rounded-full flex items-center justify-center shrink-0"
            aria-label="Close share sheet"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Live ETA Preview */}
        <div
          className="soft-box p-3.5 mb-4 text-[12.5px] leading-relaxed"
          style={{ color: "var(--ink-muted)" }}
        >
          {liveEtaText}
        </div>

        <div className="flex flex-col gap-2.5">
          <button
            type="button"
            onClick={async () => {
              await shareOrCopyText(
                `Live ETA · Train ${trainNo}`,
                liveEtaText,
                "Copied Live ETA for WhatsApp / SMS",
                onToast
              );
              onClose();
            }}
            className="w-full py-3 px-4 rounded-full text-[13.5px] font-semibold inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-transform cursor-pointer"
            style={{ background: "var(--ink)", color: "var(--surface-solid)" }}
          >
            <Navigation className="w-4 h-4" />
            <span>Share Live ETA</span>
          </button>

          <button
            type="button"
            onClick={async () => {
              await shareOrCopyText(
                "RailPulse — Ad-Free Train Tracker",
                APP_SHARE_MESSAGE,
                "Copied RailPulse invite link",
                onToast
              );
              onClose();
            }}
            className="w-full py-2.5 px-4 rounded-full text-[13px] font-medium inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-transform cursor-pointer"
            style={{
              background: "var(--surface-soft)",
              color: "var(--ink)",
              border: "1px solid var(--border-strong)",
            }}
          >
            <Share2 className="w-3.5 h-3.5" />
            <span>Share RailPulse</span>
          </button>

          <button
            type="button"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(liveEtaText);
                onToast("Live ETA copied to clipboard");
              } catch {
                onToast("Copy failed");
              }
              onClose();
            }}
            className="w-full py-2 px-4 rounded-full text-[12px] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer hover:opacity-80"
            style={{ color: "var(--ink-muted)" }}
          >
            <Copy className="w-3.5 h-3.5" />
            <span>Copy ETA text only</span>
          </button>
        </div>
      </div>
    </div>
  );
}
