"use client";

import { ArrowUpDown, ArrowUpRight, Loader2, MessageSquare, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  fetchClassAvailability,
  fetchLiveTrain,
  fetchPreChartAvailability,
  fetchTrainsBetweenLive,
} from "@/lib/api";
import { doesTrainRunOnDate } from "@/lib/directRailClient";
import {
  findTrainsBetween,
  searchStationsLocal,
  type StationSearchItem,
} from "@/lib/localIndex";
import type {
  ClassAvailabilityResponse,
  LiveTrainResponse,
  PreChartTrainAvailability,
  TrainsBetweenItem,
} from "@/lib/types";
import {
  extractClock,
  formatShortDate,
  getIstDateOffset,
  getTrainTypeLabel,
  toTitleCase,
} from "@/lib/utils";

interface RecentTrainsViewProps {
  activeTrainNo: string;
  onPickTrain: (trainNo: string, date?: string) => void;
  onOpenFeedback: () => void;
}

interface TrainCardEnrichment {
  liveLoading: boolean;
  live: LiveTrainResponse | null;
  chartLoading: boolean;
  chart: ClassAvailabilityResponse | null;
}

function renderTimePair(
  schedTime: string,
  liveExpectedTime: string | null,
  delayMin: number | null,
  hasLive: boolean,
  isToday: boolean,
  align: "left" | "right"
) {
  const alignClass = align === "right" ? "items-end text-right" : "items-start text-left";

  // Future date or no live run yet -> standard scheduled typography
  if (!isToday || !hasLive || !liveExpectedTime) {
    return (
      <div className={`flex flex-col ${alignClass}`}>
        <span className="mono text-[16px] font-semibold tnum" style={{ color: "var(--ink)" }}>
          {schedTime}
        </span>
      </div>
    );
  }

  const d = delayMin ?? 0;
  // Delayed (> 5 mins): scheduled in smaller dark gray + live expected in crimson red
  if (d > 5) {
    return (
      <div className={`flex flex-col ${alignClass}`}>
        <div
          className={`flex items-baseline gap-1.5 ${
            align === "right" ? "flex-row-reverse" : "flex-row"
          }`}
        >
          <span
            className="mono text-[16px] font-semibold tnum"
            style={{ color: "var(--time-late)" }}
          >
            {liveExpectedTime}
          </span>
          <span
            className="mono text-[11px] font-medium tnum"
            style={{ color: "var(--time-sched)" }}
          >
            {schedTime}
          </span>
        </div>
        <span className="mono text-[9.5px] font-semibold" style={{ color: "var(--time-late)" }}>
          +{d}m late
        </span>
      </div>
    );
  }

  // On time or early (<= 5 mins): single crisp muted emerald green time (no duplicate)
  return (
    <div className={`flex flex-col ${alignClass}`}>
      <span
        className="mono text-[16px] font-semibold tnum"
        style={{ color: "var(--time-ontime)" }}
      >
        {liveExpectedTime}
      </span>
      <span className="text-[9.5px] font-medium" style={{ color: "var(--time-ontime)" }}>
        On time
      </span>
    </div>
  );
}

export function RecentTrainsView({
  activeTrainNo,
  onPickTrain,
  onOpenFeedback,
}: RecentTrainsViewProps) {
  const dateOptions = useMemo(() => {
    const yesterday = getIstDateOffset(-1);
    const today = getIstDateOffset(0);
    const tomorrow = getIstDateOffset(1);
    return [
      { key: yesterday, label: `${formatShortDate(yesterday)} · Yest` },
      { key: today, label: `${formatShortDate(today)} · Today` },
      { key: tomorrow, label: `${formatShortDate(tomorrow)} · Tmrw` },
    ];
  }, []);
  const todayIso = dateOptions[1].key;

  const [journeyDate, setJourneyDate] = useState<string>(todayIso);
  const [fromInput, setFromInput] = useState("");
  const [toInput, setToInput] = useState("");
  const [fromStation, setFromStation] = useState<StationSearchItem | null>(null);
  const [toStation, setToStation] = useState<StationSearchItem | null>(null);
  const [activeField, setActiveField] = useState<"from" | "to" | null>(null);
  const [suggestions, setSuggestions] = useState<StationSearchItem[]>([]);

  const [allTrains, setAllTrains] = useState<TrainsBetweenItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [usedFallback, setUsedFallback] = useState(false);
  const [preChartMap, setPreChartMap] = useState<Record<string, PreChartTrainAvailability>>({});
  const [preChartLoading, setPreChartLoading] = useState(false);
  const [preChartFailed, setPreChartFailed] = useState(false);
  const [enriched, setEnriched] = useState<Record<string, TrainCardEnrichment>>({});

  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setActiveField(null);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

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
    searchStationsLocal(q, 10)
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

  // 1) Fetch matching trains & scheduled timings from live NTES TrainBtwStnJson
  //    (completely independent of IRCTC charts; falls back to bundled index if needed)
  useEffect(() => {
    if (!fromStation || !toStation || fromStation.code === toStation.code) {
      setAllTrains([]);
      setUsedFallback(false);
      setEnriched({});
      return;
    }

    let cancelled = false;
    setSearching(true);
    setUsedFallback(false);
    setEnriched({});

    (async () => {
      try {
        const liveList = await fetchTrainsBetweenLive(fromStation.code, toStation.code);
        if (!cancelled && liveList.length > 0) {
          setAllTrains(liveList);
          setSearching(false);
          return;
        }
      } catch {
        // Fall through to bundled index fallback
      }

      try {
        const local = await findTrainsBetween(fromStation.code, toStation.code, 40);
        if (!cancelled) {
          const mapped: TrainsBetweenItem[] = local.map((t) => ({
            train_no: t.train_no,
            train_name: t.train_name,
            source: t.source,
            source_name: t.source_name,
            destination: t.destination,
            destination_name: t.destination_name,
            from_code: fromStation.code,
            from_name: fromStation.name,
            to_code: toStation.code,
            to_name: toStation.name,
            dep_time: "--:--",
            arr_time: "--:--",
            travel_time: "",
            day_of_run: "Daily",
            train_type: "",
            train_type_desc: getTrainTypeLabel(t.train_name, t.train_no),
            classes: [],
            is_unreserved:
              t.train_name.toUpperCase().includes("MEMU") ||
              t.train_name.toUpperCase().includes("DEMU") ||
              t.train_name.toUpperCase().includes("PASSENGER"),
          }));
          setAllTrains(mapped);
          setUsedFallback(true);
        }
      } catch {
        if (!cancelled) setAllTrains([]);
      } finally {
        if (!cancelled) setSearching(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [fromStation, toStation]);

  // Filter trains that run on the selected journeyDate
  const visibleTrains = useMemo(
    () => allTrains.filter((t) => doesTrainRunOnDate(t.day_of_run, journeyDate)),
    [allTrains, journeyDate]
  );

  // 2) Single-shot ConfirmTkt pre-chart availability for From -> To + date
  useEffect(() => {
    if (!fromStation || !toStation || fromStation.code === toStation.code) {
      setPreChartMap({});
      setPreChartLoading(false);
      setPreChartFailed(false);
      return;
    }

    let cancelled = false;
    setPreChartLoading(true);
    setPreChartFailed(false);

    fetchPreChartAvailability(fromStation.code, toStation.code, journeyDate)
      .then((map) => {
        if (!cancelled) {
          setPreChartMap(map);
          setPreChartFailed(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPreChartMap({});
          setPreChartFailed(true);
        }
      })
      .finally(() => {
        if (!cancelled) setPreChartLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [fromStation, toStation, journeyDate]);

  // 3) For TODAY only: fetch single live NTES call (NO 5-day history!)
  //    plus post-chart IRCTC vacant counts grouped strictly by CLASS (reserved trains only)
  useEffect(() => {
    if (visibleTrains.length === 0) return;
    const isToday = journeyDate === todayIso;
    const isFuture = journeyDate > todayIso;
    if (isFuture) {
      setEnriched({});
      return;
    }

    let cancelled = false;
    const targets = visibleTrains.slice(0, 18);
    const initial: Record<string, TrainCardEnrichment> = {};
    for (const t of targets) {
      initial[t.train_no] = {
        liveLoading: isToday,
        live: null,
        chartLoading: !t.is_unreserved,
        chart: null,
      };
    }
    setEnriched(initial);

    const queue = [...targets];
    const runWorker = async () => {
      while (!cancelled && queue.length > 0) {
        const train = queue.shift();
        if (!train) break;

        const tasks: Array<Promise<unknown>> = [];

        if (isToday) {
          tasks.push(
            fetchLiveTrain(train.train_no, journeyDate)
              .then((live) => {
                if (!cancelled) {
                  setEnriched((prev) => ({
                    ...prev,
                    [train.train_no]: {
                      ...(prev[train.train_no] || { chartLoading: false, chart: null }),
                      liveLoading: false,
                      live,
                    },
                  }));
                }
              })
              .catch(() => {
                if (!cancelled) {
                  setEnriched((prev) => ({
                    ...prev,
                    [train.train_no]: {
                      ...(prev[train.train_no] || { chartLoading: false, chart: null }),
                      liveLoading: false,
                      live: null,
                    },
                  }));
                }
              })
          );
        }

        // Only check IRCTC Online Charts for reserved trains (never unreserved MEMU/Passenger)
        if (!train.is_unreserved) {
          tasks.push(
            fetchClassAvailability(train.train_no, journeyDate)
              .then((chart) => {
                if (!cancelled) {
                  setEnriched((prev) => ({
                    ...prev,
                    [train.train_no]: {
                      ...(prev[train.train_no] || { liveLoading: false, live: null }),
                      chartLoading: false,
                      chart,
                    },
                  }));
                }
              })
              .catch(() => {
                if (!cancelled) {
                  setEnriched((prev) => ({
                    ...prev,
                    [train.train_no]: {
                      ...(prev[train.train_no] || { liveLoading: false, live: null }),
                      chartLoading: false,
                      chart: null,
                    },
                  }));
                }
              })
          );
        }

        await Promise.allSettled(tasks);
      }
    };

    const workers = Array.from({ length: Math.min(3, queue.length) }, () => runWorker());
    void Promise.all(workers);

    return () => {
      cancelled = true;
    };
  }, [visibleTrains, journeyDate, todayIso]);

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

  const isToday = journeyDate === todayIso;

  return (
    <div className="space-y-4 pb-[140px]">
      {/* Independent Station-to-Station Search Card */}
      <div ref={wrapperRef} className="card p-5 space-y-4">
        <div>
          <h2 className="text-[19px] font-bold">Trains</h2>
          <p className="text-[12px] mt-0.5" style={{ color: "var(--ink-muted)" }}>
            Search direct trains between two stations
          </p>
        </div>

        {/* Full-width stacked From / To inputs so station names never clip */}
        <div className="relative space-y-2">
          <div className="soft-box px-3.5 py-2.5 flex items-center gap-2 pr-12">
            <span
              className="mono text-[9.5px] uppercase tracking-wider font-medium w-9 shrink-0"
              style={{ color: "var(--ink-subtle)" }}
            >
              From
            </span>
            <input
              type="text"
              value={fromInput}
              autoComplete="off"
              placeholder="Station code or name (KTYM)"
              onFocus={() => setActiveField("from")}
              onChange={(e) => {
                setFromInput(e.target.value);
                setFromStation(null);
                setActiveField("from");
              }}
              className="w-full bg-transparent text-[14px] font-medium outline-none placeholder:text-[#9A9A95]"
              style={{ color: "var(--ink)" }}
              aria-label="From station"
            />
            {fromInput && (
              <button
                type="button"
                onClick={() => {
                  setFromInput("");
                  setFromStation(null);
                  setActiveField("from");
                }}
                className="p-0.5 rounded-full shrink-0"
                style={{ color: "var(--ink-subtle)" }}
                aria-label="Clear from station"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="soft-box px-3.5 py-2.5 flex items-center gap-2 pr-12">
            <span
              className="mono text-[9.5px] uppercase tracking-wider font-medium w-9 shrink-0"
              style={{ color: "var(--ink-subtle)" }}
            >
              To
            </span>
            <input
              type="text"
              value={toInput}
              autoComplete="off"
              placeholder="Station code or name (ERS)"
              onFocus={() => setActiveField("to")}
              onChange={(e) => {
                setToInput(e.target.value);
                setToStation(null);
                setActiveField("to");
              }}
              className="w-full bg-transparent text-[14px] font-medium outline-none placeholder:text-[#9A9A95]"
              style={{ color: "var(--ink)" }}
              aria-label="To station"
            />
            {toInput && (
              <button
                type="button"
                onClick={() => {
                  setToInput("");
                  setToStation(null);
                  setActiveField("to");
                }}
                className="p-0.5 rounded-full shrink-0"
                style={{ color: "var(--ink-subtle)" }}
                aria-label="Clear to station"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={handleSwap}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full flex items-center justify-center shadow-sm transition-transform active:scale-90 cursor-pointer"
            style={{
              background: "var(--surface-solid)",
              border: "1px solid var(--border-strong)",
              color: "var(--ink)",
            }}
            aria-label="Swap From and To stations"
          >
            <ArrowUpDown className="w-3.5 h-3.5" />
          </button>

          {activeField && suggestions.length > 0 && (
            <div
              className="absolute left-0 right-0 z-30 mt-1 rounded-2xl p-1.5 shadow-2xl max-h-64 overflow-y-auto"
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
                    const display = `${st.code} · ${toTitleCase(st.name)}`;
                    if (activeField === "from") {
                      setFromStation({ code: st.code, name: toTitleCase(st.name) });
                      setFromInput(display);
                      if (!toStation) setActiveField("to");
                      else setActiveField(null);
                    } else {
                      setToStation({ code: st.code, name: toTitleCase(st.name) });
                      setToInput(display);
                      setActiveField(null);
                    }
                  }}
                  className="w-full text-left px-3.5 py-2.5 rounded-xl flex items-center justify-between gap-3 station-row"
                >
                  <span className="text-[13px] font-semibold truncate">
                    {toTitleCase(st.name)}
                  </span>
                  <span className="mono text-[11px] shrink-0" style={{ color: "var(--ink-muted)" }}>
                    {st.code}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Independent Journey Date Selector */}
        <div className="grid grid-cols-3 gap-1.5">
          {dateOptions.map((opt) => {
            const active = opt.key === journeyDate;
            return (
              <button
                key={opt.key}
                type="button"
                onClick={() => setJourneyDate(opt.key)}
                className="px-2 py-1.5 rounded-full text-[11.5px] font-medium transition-all whitespace-nowrap text-center cursor-pointer"
                style={
                  active
                    ? {
                        background: "var(--ink)",
                        color: "var(--surface-solid)",
                        border: "1px solid var(--ink)",
                      }
                    : {
                        background: "var(--surface-soft)",
                        color: "var(--ink-muted)",
                        border: "1px solid var(--border)",
                      }
                }
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Results List */}
      {fromStation && toStation && (
        <div className="space-y-3">
          <div className="flex items-center justify-between px-1 gap-2">
            <span
              className="mono text-[10.5px] uppercase tracking-wider"
              style={{ color: "var(--ink-subtle)" }}
            >
              {fromStation.code} → {toStation.code}
              {usedFallback ? " · Schedule fallback" : ""}
            </span>
            <span className="mono text-[10.5px]" style={{ color: "var(--ink-muted)" }}>
              {searching ? "Finding trains..." : `${visibleTrains.length} trains`}
            </span>
          </div>

          {searching ? (
            <div
              className="card p-6 flex items-center justify-center gap-2 text-[13px]"
              style={{ color: "var(--ink-muted)" }}
            >
              <Loader2 className="w-4 h-4 animate-spin" style={{ color: "var(--accent)" }} />
              Finding direct trains...
            </div>
          ) : visibleTrains.length === 0 ? (
            <div className="card p-6 text-center text-[13px]" style={{ color: "var(--ink-muted)" }}>
              No direct trains running from <strong>{fromStation.code}</strong> to{" "}
              <strong>{toStation.code}</strong> on {formatShortDate(journeyDate)}.
            </div>
          ) : (
            <div className="space-y-3">
              {visibleTrains.map((t) => {
                const active = t.train_no === activeTrainNo;
                const info = enriched[t.train_no];
                const live = info?.live ?? null;
                const chart = info?.chart ?? null;
                const preChart = preChartMap[t.train_no] ?? null;

                // Match From & To stations inside live run (supports cluster stations like ERS/ERN)
                const fromStop = live?.stations.find(
                  (s) =>
                    s.station_code.toUpperCase() === t.from_code.toUpperCase() ||
                    s.station_code.toUpperCase() === fromStation.code.toUpperCase()
                );
                const toStop = live?.stations.find(
                  (s) =>
                    s.station_code.toUpperCase() === t.to_code.toUpperCase() ||
                    s.station_code.toUpperCase() === toStation.code.toUpperCase()
                );

                // Always show scheduled timings & duration from NTES TrainBtwStnJson (never gated on charts)
                const schedDep =
                  t.dep_time && t.dep_time !== "--:--"
                    ? t.dep_time
                    : extractClock(fromStop?.scheduled_dep || fromStop?.scheduled_arr);
                const schedArr =
                  t.arr_time && t.arr_time !== "--:--"
                    ? t.arr_time
                    : extractClock(toStop?.scheduled_arr || toStop?.scheduled_dep);

                const hasLive = Boolean(live && live.status !== "scheduled" && (fromStop || toStop));
                const liveDep = fromStop
                  ? extractClock(
                      fromStop.actual_dep ||
                        fromStop.expected_dep ||
                        fromStop.scheduled_dep
                    )
                  : null;
                const liveArr = toStop
                  ? extractClock(
                      toStop.actual_arr ||
                        toStop.expected_arr ||
                        toStop.scheduled_arr
                    )
                  : null;
                const depDelay = fromStop?.dep_delay_min ?? fromStop?.delay_min ?? null;
                const arrDelay = toStop?.arr_delay_min ?? toStop?.delay_min ?? null;

                const trainType =
                  t.train_type_desc && t.train_type_desc !== "Train On Demand"
                    ? t.train_type_desc
                    : getTrainTypeLabel(t.train_name, t.train_no);

                // Determine status dot & availability summary strictly per rules:
                // 1) Unreserved -> Gray dot + "Unreserved"
                // 2) Post-chart IRCTC prepared -> Green (>0 vacant) / Red (0 vacant) + class counts
                // 3) Pre-chart ConfirmTkt -> Green (AVL) / Amber (RAC/WL) / Red (REGRET/NA) + class statuses
                // 4) Otherwise -> Gray dot + subtle fallback note
                let dotColor = "var(--ink-subtle)";
                let statusContent: React.ReactNode = null;
                let sourceTag: string | null = null;

                if (t.is_unreserved) {
                  dotColor = "var(--ink-subtle)";
                  statusContent = (
                    <span className="font-medium" style={{ color: "var(--ink-muted)" }}>
                      Unreserved
                    </span>
                  );
                } else if (chart?.chart_ready && chart.classes.length > 0) {
                  const totalVacant = chart.total_vacant ?? 0;
                  dotColor = totalVacant > 0 ? "var(--ok)" : "var(--status-red)";
                  sourceTag = "Chart";
                  statusContent = (
                    <span
                      className="mono font-medium truncate"
                      style={{
                        color: totalVacant > 0 ? "var(--time-ontime)" : "var(--time-late)",
                      }}
                    >
                      {chart.classes.map((c) => `${c.class_code} ${c.vacant}`).join(" · ")}
                    </span>
                  );
                } else if (preChart && preChart.classes.length > 0) {
                  if (preChart.overall === "green") dotColor = "var(--ok)";
                  else if (preChart.overall === "amber") dotColor = "var(--status-amber)";
                  else if (preChart.overall === "red") dotColor = "var(--status-red)";
                  else dotColor = "var(--ink-subtle)";

                  statusContent = (
                    <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
                      {preChart.classes.map((c) => {
                        const clsColor =
                          c.status_kind === "avl"
                            ? "var(--time-ontime)"
                            : c.status_kind === "rac" || c.status_kind === "wl"
                              ? "var(--status-amber)"
                              : c.status_kind === "regret"
                                ? "var(--time-late)"
                                : "var(--ink-muted)";
                        return (
                          <span
                            key={c.class_code}
                            className="mono font-medium whitespace-nowrap shrink-0"
                            style={{ color: clsColor }}
                          >
                            {c.class_code} {c.display}
                          </span>
                        );
                      })}
                    </div>
                  );
                } else if (preChartLoading || info?.chartLoading) {
                  dotColor = "var(--ink-subtle)";
                  statusContent = (
                    <span style={{ color: "var(--ink-subtle)" }}>Checking availability...</span>
                  );
                } else {
                  dotColor = "var(--ink-subtle)";
                  statusContent = (
                    <span style={{ color: "var(--ink-subtle)" }}>
                      {preChartFailed
                        ? "Live availability unavailable right now"
                        : "Chart not prepared"}
                    </span>
                  );
                }

                return (
                  <button
                    key={t.train_no}
                    type="button"
                    onClick={() => onPickTrain(t.train_no, journeyDate)}
                    className="card w-full text-left p-4 sm:p-5 rounded-[22px] space-y-3 transition-all hover:opacity-95 cursor-pointer"
                    style={{
                      borderColor: active ? "var(--ink)" : "var(--border)",
                    }}
                  >
                    {/* Header Row: status dot + number + type + name */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ background: dotColor }}
                            aria-hidden="true"
                          />
                          <span
                            className="mono text-[12px] font-semibold"
                            style={{ color: "var(--ink-muted)" }}
                          >
                            {t.train_no}
                          </span>
                          <span className="text-[11px]" style={{ color: "var(--ink-subtle)" }}>
                            {trainType}
                          </span>
                          {t.day_of_run && (
                            <span
                              className="mono text-[9.5px] uppercase tracking-wide"
                              style={{ color: "var(--ink-subtle)" }}
                            >
                              · {t.day_of_run}
                            </span>
                          )}
                        </div>
                        <div className="text-[15.5px] font-bold mt-1 truncate">
                          {toTitleCase(t.train_name)}
                        </div>
                      </div>
                      <ArrowUpRight
                        className="w-4 h-4 shrink-0 mt-1"
                        style={{ color: "var(--ink-subtle)" }}
                      />
                    </div>

                    {/* Timings & Duration Row (ALWAYS displayed, independent of charts) */}
                    <div className="flex items-center justify-between gap-3 pt-0.5">
                      <div>
                        {renderTimePair(schedDep, liveDep, depDelay, hasLive, isToday, "left")}
                        <div
                          className="mono text-[10.5px] mt-0.5"
                          style={{ color: "var(--ink-subtle)" }}
                        >
                          {t.from_code}
                        </div>
                      </div>

                      <div className="flex-1 flex flex-col items-center px-1">
                        <span
                          className="mono text-[10.5px] font-medium"
                          style={{ color: "var(--ink-muted)" }}
                        >
                          {t.travel_time || "—"}
                        </span>
                        <div
                          className="w-full h-[1.5px] mt-1 rounded-full"
                          style={{ background: "var(--border-strong)" }}
                        />
                      </div>

                      <div className="text-right">
                        {renderTimePair(schedArr, liveArr, arrDelay, hasLive, isToday, "right")}
                        <div
                          className="mono text-[10.5px] mt-0.5"
                          style={{ color: "var(--ink-subtle)" }}
                        >
                          {t.to_code}
                        </div>
                      </div>
                    </div>

                    {/* Availability Footer */}
                    <div
                      className="pt-2.5 border-t flex items-center justify-between gap-2 text-[11.5px]"
                      style={{ borderColor: "var(--border)" }}
                    >
                      <div className="min-w-0 flex-1">{statusContent}</div>
                      {sourceTag && (
                        <span
                          className="mono text-[9.5px] uppercase tracking-wider shrink-0"
                          style={{ color: "var(--ink-subtle)" }}
                        >
                          {sourceTag}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Compact Feedback & About Section */}
      <button
        type="button"
        onClick={onOpenFeedback}
        className="card p-4 w-full text-left flex items-center justify-between gap-3 active:scale-[0.99] transition-transform cursor-pointer"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div
            className="w-9 h-9 rounded-2xl flex items-center justify-center shrink-0"
            style={{ background: "var(--surface-soft)", border: "1px solid var(--border)" }}
          >
            <MessageSquare className="w-4 h-4" style={{ color: "var(--accent)" }} />
          </div>
          <div className="min-w-0">
            <h3 className="text-[14px] font-bold leading-snug">Feedback &amp; Issues</h3>
            <p className="text-[11.5px] truncate" style={{ color: "var(--ink-muted)" }}>
              boredimpala@gmail.com
            </p>
          </div>
        </div>
        <ArrowUpRight className="w-4 h-4 shrink-0" style={{ color: "var(--ink-subtle)" }} />
      </button>

      <div className="card p-4 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[13.5px] font-bold">About RailPulse</h3>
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
        <p className="text-[11.5px] leading-relaxed" style={{ color: "var(--ink-subtle)" }}>
          RailPulse is an independent open-source (GPL-3.0) project and is not affiliated with
          Indian Railways, IRCTC, or CRIS.
        </p>
      </div>
    </div>
  );
}
