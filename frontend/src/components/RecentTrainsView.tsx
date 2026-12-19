"use client";

import { ArrowUpRight, MessageSquare } from "lucide-react";
import type { RecentTrain } from "@/lib/types";
import { toTitleCase } from "@/lib/utils";

const QUICK_PICKS: RecentTrain[] = [
  {
    train_no: "12625",
    train_name: "KERALA SF EXP",
    source: "TVC",
    destination: "NDLS",
    last_viewed: 0,
  },
  {
    train_no: "20634",
    train_name: "TVC KGQ VANDE BHARAT",
    source: "TVC",
    destination: "KGQ",
    last_viewed: 0,
  },
  {
    train_no: "12951",
    train_name: "MMCT TEJAS RAJDHANI",
    source: "MMCT",
    destination: "NDLS",
    last_viewed: 0,
  },
];

interface RecentTrainsViewProps {
  activeTrainNo: string;
  recentTrains: RecentTrain[];
  onPickTrain: (trainNo: string) => void;
  onOpenFeedback: () => void;
}

export function RecentTrainsView({
  activeTrainNo,
  recentTrains,
  onPickTrain,
  onOpenFeedback,
}: RecentTrainsViewProps) {
  const merged = [...recentTrains];
  for (const qp of QUICK_PICKS) {
    if (!merged.some((t) => t.train_no === qp.train_no)) merged.push(qp);
  }

  return (
    <div className="space-y-4">
      <div className="card p-5">
        <div className="mb-3.5">
          <h2 className="text-[17px] font-bold">Recent &amp; Popular Trains</h2>
          <p className="text-[12px]" style={{ color: "var(--ink-muted)" }}>
            Stored locally in your browser · No account required
          </p>
        </div>
        <div className="space-y-2.5">
          {merged.map((t) => {
            const active = t.train_no === activeTrainNo;
            return (
              <button
                key={t.train_no}
                type="button"
                onClick={() => onPickTrain(t.train_no)}
                className="w-full text-left p-4 rounded-2xl border flex items-center justify-between gap-3 transition-all hover:opacity-90 cursor-pointer"
                style={{
                  background: active ? "var(--surface-soft)" : "var(--surface-solid)",
                  borderColor: active ? "var(--ink)" : "var(--border)",
                }}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span
                      className="mono text-[11.5px] font-semibold px-2 py-0.5 rounded-full"
                      style={{ background: "var(--ink)", color: "var(--surface-solid)" }}
                    >
                      {t.train_no}
                    </span>
                    <span className="mono text-[11px]" style={{ color: "var(--ink-muted)" }}>
                      {t.source} → {t.destination}
                    </span>
                  </div>
                  <div className="text-[14.5px] font-bold mt-1.5 truncate">
                    {toTitleCase(t.train_name)}
                  </div>
                </div>
                <ArrowUpRight className="w-4 h-4 shrink-0" style={{ color: "var(--ink-subtle)" }} />
              </button>
            );
          })}
        </div>
      </div>

      <button
        type="button"
        onClick={onOpenFeedback}
        className="card p-5 w-full text-left flex items-center justify-between gap-3 active:scale-[0.99] transition-transform cursor-pointer"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div
            className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0"
            style={{ background: "var(--surface-soft)", border: "1px solid var(--border)" }}
          >
            <MessageSquare className="w-4 h-4" style={{ color: "var(--accent)" }} />
          </div>
          <div className="min-w-0">
            <h3 className="text-[14.5px] font-bold leading-snug">Feedback &amp; Issues</h3>
            <p className="text-[12px] truncate" style={{ color: "var(--ink-muted)" }}>
              Report bugs or share ideas · boredimpala@gmail.com
            </p>
          </div>
        </div>
        <ArrowUpRight className="w-4 h-4 shrink-0" style={{ color: "var(--ink-subtle)" }} />
      </button>

      <div className="card p-5 space-y-2.5">
        <div>
          <h3 className="text-[14px] font-bold mb-1.5">About RailPulse · Beta 2</h3>
          <p className="text-[12.5px] leading-relaxed" style={{ color: "var(--ink-muted)" }}>
            Open-source (GPL-3.0), ad-free Indian Railways live tracker powered directly by NTES
            live status and IRCTC&apos;s public online reservation charts. No account, no tracking,
            no clutter.
          </p>
        </div>
        <p
          className="text-[11px] leading-relaxed pt-2 border-t"
          style={{ borderColor: "var(--border)", color: "var(--ink-subtle)" }}
        >
          RailPulse is an independent open-source project and is not affiliated with Indian
          Railways, IRCTC, or CRIS.
        </p>
      </div>
    </div>
  );
}
