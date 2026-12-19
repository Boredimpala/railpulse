"use client";

import { ArrowUpRight } from "lucide-react";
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
}

export function RecentTrainsView({
  activeTrainNo,
  recentTrains,
  onPickTrain,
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

      <div className="card p-5">
        <h3 className="text-[14px] font-bold mb-1.5">About RailPulse</h3>
        <p className="text-[12.5px] leading-relaxed" style={{ color: "var(--ink-muted)" }}>
          Open-source, ad-free Indian Railways live tracker powered by NTES live status, local
          SQLite station arrival logging, and IRCTC&apos;s public online reservation charts. No
          login, no tracking, no clutter.
        </p>
      </div>
    </div>
  );
}
