"use client";

import { ArrowLeftRight, ArrowUpRight, MessageSquare } from "lucide-react";
import { useEffect, useState } from "react";
import {
  findTrainsBetween,
  searchStationsLocal,
  type StationSearchItem,
} from "@/lib/localIndex";
import type { RecentTrain, TrainSearchResult } from "@/lib/types";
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
  const [fromInput, setFromInput] = useState("");
  const [toInput, setToInput] = useState("");
  const [fromStation, setFromStation] = useState<StationSearchItem | null>(null);
  const [toStation, setToStation] = useState<StationSearchItem | null>(null);
  const [activeField, setActiveField] = useState<"from" | "to" | null>(null);
  const [suggestions, setSuggestions] = useState<StationSearchItem[]>([]);
  const [betweenTrains, setBetweenTrains] = useState<TrainSearchResult[]>([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    if (!activeField) {
      setSuggestions([]);
      return;
    }
    const q = activeField === "from" ? fromInput : toInput;
    if (!q.trim()) {
      setSuggestions([]);
      return;
    }
    let cancelled = false;
    searchStationsLocal(q, 8)
      .then((res) => {
        if (!cancelled) setSuggestions(res);
      })
      .catch(() => {
        if (!cancelled) setSuggestions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [activeField, fromInput, toInput]);

  useEffect(() => {
    if (!fromStation || !toStation || fromStation.code === toStation.code) {
      setBetweenTrains([]);
      return;
    }
    let cancelled = false;
    setSearching(true);
    findTrainsBetween(fromStation.code, toStation.code, 40)
      .then((res) => {
        if (!cancelled) setBetweenTrains(res);
      })
      .catch(() => {
        if (!cancelled) setBetweenTrains([]);
      })
      .finally(() => {
        if (!cancelled) setSearching(false);
      });
    return () => {
      cancelled = true;
    };
  }, [fromStation, toStation]);

  const handleSwap = () => {
    const f = fromStation;
    const t = toStation;
    const fi = fromInput;
    const ti = toInput;
    setFromStation(t);
    setToStation(f);
    setFromInput(ti);
    setToInput(fi);
    setActiveField(null);
  };

  const merged = [...recentTrains];
  for (const qp of QUICK_PICKS) {
    if (!merged.some((t) => t.train_no === qp.train_no)) merged.push(qp);
  }

  return (
    <div className="space-y-4">
      {/* Between Stations Card */}
      <div className="card p-5 space-y-3.5">
        <div>
          <h2 className="text-[18px] font-bold">Between Stations</h2>
          <p className="text-[12px] mt-0.5" style={{ color: "var(--ink-muted)" }}>
            Find direct trains offline across 5,200+ routes
          </p>
        </div>

        <div className="relative space-y-2">
          <div className="soft-box p-2 flex items-center gap-1.5">
            <input
              type="text"
              value={fromInput}
              autoComplete="off"
              placeholder="From (KTYM)"
              onFocus={() => setActiveField("from")}
              onChange={(e) => {
                setFromInput(e.target.value);
                setFromStation(null);
                setActiveField("from");
              }}
              className="flex-1 min-w-0 bg-transparent px-2.5 py-2 text-[13.5px] font-medium outline-none placeholder:text-[#9A9A95]"
              style={{ color: "var(--ink)" }}
              aria-label="From station"
            />

            <button
              type="button"
              onClick={handleSwap}
              className="w-8 h-8 rounded-full shrink-0 flex items-center justify-center transition-transform active:scale-90 cursor-pointer"
              style={{
                background: "var(--surface-solid)",
                border: "1px solid var(--border)",
                color: "var(--ink)",
              }}
              aria-label="Swap stations"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
            </button>

            <input
              type="text"
              value={toInput}
              autoComplete="off"
              placeholder="To (ERN)"
              onFocus={() => setActiveField("to")}
              onChange={(e) => {
                setToInput(e.target.value);
                setToStation(null);
                setActiveField("to");
              }}
              className="flex-1 min-w-0 bg-transparent px-2.5 py-2 text-[13.5px] font-medium outline-none placeholder:text-[#9A9A95]"
              style={{ color: "var(--ink)" }}
              aria-label="To station"
            />
          </div>

          {activeField && suggestions.length > 0 && (
            <div
              className="absolute left-0 right-0 z-20 rounded-2xl p-1.5 shadow-2xl max-h-60 overflow-y-auto"
              style={{
                background: "var(--surface-solid)",
                border: "1px solid var(--border-strong)",
              }}
            >
              {suggestions.map((st) => (
                <button
                  key={st.code}
                  type="button"
                  onClick={() => {
                    if (activeField === "from") {
                      setFromStation(st);
                      setFromInput(`${st.code} · ${st.name}`);
                      if (!toStation) setActiveField("to");
                      else setActiveField(null);
                    } else {
                      setToStation(st);
                      setToInput(`${st.code} · ${st.name}`);
                      setActiveField(null);
                    }
                  }}
                  className="w-full text-left px-3.5 py-2.5 rounded-xl flex items-center justify-between gap-2 station-row"
                >
                  <span className="text-[13px] font-semibold truncate">{st.name}</span>
                  <span className="mono text-[11px] shrink-0" style={{ color: "var(--ink-muted)" }}>
                    {st.code}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Direct Trains Results — airy, uncluttered cards */}
        {fromStation && toStation && (
          <div className="space-y-2.5 pt-1">
            <div
              className="flex items-center justify-between px-1 mono text-[10px] uppercase tracking-wider"
              style={{ color: "var(--ink-subtle)" }}
            >
              <span>
                {fromStation.code} → {toStation.code}
              </span>
              <span>{searching ? "Searching..." : `${betweenTrains.length} trains`}</span>
            </div>

            {!searching && betweenTrains.length === 0 ? (
              <div
                className="soft-box p-4 text-[12.5px] text-center"
                style={{ color: "var(--ink-muted)" }}
              >
                No direct trains found between {fromStation.code} and {toStation.code}.
              </div>
            ) : (
              <div className="space-y-2.5">
                {betweenTrains.map((t) => {
                  const active = t.train_no === activeTrainNo;
                  return (
                    <button
                      key={t.train_no}
                      type="button"
                      onClick={() => onPickTrain(t.train_no)}
                      className="w-full text-left p-4 rounded-2xl border flex items-center justify-between gap-4 transition-all hover:opacity-90 cursor-pointer"
                      style={{
                        background: active ? "var(--surface-soft)" : "var(--surface-solid)",
                        borderColor: active ? "var(--ink)" : "var(--border)",
                      }}
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ background: "var(--ok)" }}
                            aria-hidden="true"
                          />
                          <span className="mono text-[12px] font-semibold" style={{ color: "var(--ink)" }}>
                            {t.train_no}
                          </span>
                          <span className="text-[14px] font-semibold truncate">
                            {toTitleCase(t.train_name)}
                          </span>
                        </div>
                        <p className="mono text-[11px] pl-4" style={{ color: "var(--ink-muted)" }}>
                          {t.source} → {t.destination}
                        </p>
                      </div>
                      <ArrowUpRight
                        className="w-4 h-4 shrink-0"
                        style={{ color: "var(--ink-subtle)" }}
                      />
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Recent & Popular Trains */}
      <div className="card p-5 space-y-3.5">
        <div>
          <h3 className="text-[16px] font-bold">Recent &amp; Popular</h3>
          <p className="text-[12px] mt-0.5" style={{ color: "var(--ink-muted)" }}>
            Stored locally on your device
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
                className="w-full text-left p-4 rounded-2xl border flex items-center justify-between gap-4 transition-all hover:opacity-90 cursor-pointer"
                style={{
                  background: active ? "var(--surface-soft)" : "var(--surface-solid)",
                  borderColor: active ? "var(--ink)" : "var(--border)",
                }}
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ background: active ? "var(--ok)" : "var(--ink-subtle)" }}
                      aria-hidden="true"
                    />
                    <span className="mono text-[12px] font-semibold">{t.train_no}</span>
                    <span className="text-[14px] font-semibold truncate">
                      {toTitleCase(t.train_name)}
                    </span>
                  </div>
                  <p className="mono text-[11px] pl-4" style={{ color: "var(--ink-muted)" }}>
                    {t.source} → {t.destination}
                  </p>
                </div>
                <ArrowUpRight className="w-4 h-4 shrink-0" style={{ color: "var(--ink-subtle)" }} />
              </button>
            );
          })}
        </div>
      </div>

      {/* Feedback & Issues */}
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

      {/* About & Version */}
      <div className="card p-5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[14px] font-bold">About RailPulse</h3>
          <span
            className="mono text-[10px] font-medium px-2 py-0.5 rounded-full"
            style={{
              background: "var(--surface-soft)",
              border: "1px solid var(--border)",
              color: "var(--ink-muted)",
            }}
          >
            Beta 3 · 0.4.0-beta.3
          </span>
        </div>
        <p className="text-[12.5px] leading-relaxed" style={{ color: "var(--ink-muted)" }}>
          Open-source (GPL-3.0), ad-free Indian Railways live tracker powered directly by NTES live
          status and IRCTC&apos;s public online reservation charts. No account, no tracking, no
          clutter.
        </p>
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
