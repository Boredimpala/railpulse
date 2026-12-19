"use client";

import { ArrowLeftRight, ArrowRight, Loader2, Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { searchTrains } from "@/lib/api";
import {
  findTrainsBetween,
  searchStationsLocal,
  searchTrainsLocal,
  type StationSearchItem,
} from "@/lib/localIndex";
import type { RecentTrain, TrainSearchResult } from "@/lib/types";
import { toTitleCase } from "@/lib/utils";

interface SearchBarProps {
  recentTrains: RecentTrain[];
  onSelectTrain: (trainNo: string, meta?: Partial<TrainSearchResult>) => void;
}

export function SearchBar({ recentTrains, onSelectTrain }: SearchBarProps) {
  const [mode, setMode] = useState<"train" | "between">("train");

  // "By Train" state
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<TrainSearchResult[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);

  // "Between Stations" state
  const [fromInput, setFromInput] = useState("");
  const [toInput, setToInput] = useState("");
  const [fromStation, setFromStation] = useState<StationSearchItem | null>(null);
  const [toStation, setToStation] = useState<StationSearchItem | null>(null);
  const [activeField, setActiveField] = useState<"from" | "to" | null>(null);
  const [stationSuggestions, setStationSuggestions] = useState<StationSearchItem[]>([]);
  const [betweenResults, setBetweenResults] = useState<TrainSearchResult[]>([]);
  const [betweenLoading, setBetweenLoading] = useState(false);

  const wrapperRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
        setActiveField(null);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  // Instant offline autocomplete across 5,207 trains (falls back to live search if no match & 5 digits)
  useEffect(() => {
    if (mode !== "train") return;
    const trimmed = query.trim();
    if (!open || trimmed.length === 0) {
      setResults([]);
      setSearchError(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setSearchError(null);

    (async () => {
      try {
        const local = await searchTrainsLocal(trimmed, 15);
        if (!cancelled) {
          setResults(local);
          setLoading(false);
        }
        // Only hit live API if local index returned nothing
        if (local.length === 0 && trimmed.length >= 3) {
          setLoading(true);
          const remote = await searchTrains(trimmed);
          if (!cancelled && remote.results?.length) {
            setResults(remote.results);
          }
          if (!cancelled) setLoading(false);
        }
      } catch (err) {
        if (!cancelled) {
          setLoading(false);
          if (results.length === 0) {
            setSearchError(err instanceof Error ? err.message : "Search failed.");
          }
        }
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, open, mode]);

  // Station autocomplete for "Between Stations"
  useEffect(() => {
    if (mode !== "between" || !activeField) {
      setStationSuggestions([]);
      return;
    }
    const text = activeField === "from" ? fromInput : toInput;
    if (!text.trim()) {
      setStationSuggestions([]);
      return;
    }
    let cancelled = false;
    searchStationsLocal(text, 10)
      .then((items) => {
        if (!cancelled) setStationSuggestions(items);
      })
      .catch(() => {
        if (!cancelled) setStationSuggestions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [activeField, fromInput, toInput, mode]);

  // Find trains between selected stations
  useEffect(() => {
    if (mode !== "between" || !fromStation || !toStation || fromStation.code === toStation.code) {
      setBetweenResults([]);
      return;
    }
    let cancelled = false;
    setBetweenLoading(true);
    findTrainsBetween(fromStation.code, toStation.code, 50)
      .then((matches) => {
        if (!cancelled) setBetweenResults(matches);
      })
      .catch(() => {
        if (!cancelled) setBetweenResults([]);
      })
      .finally(() => {
        if (!cancelled) setBetweenLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [fromStation, toStation, mode]);

  const handlePick = (trainNo: string, meta?: Partial<TrainSearchResult>) => {
    setQuery("");
    setOpen(false);
    setResults([]);
    setBetweenResults([]);
    setActiveField(null);
    onSelectTrain(trainNo, meta);
  };

  const handleSubmit = () => {
    const trimmed = query.trim();
    if (/^\d{4,6}$/.test(trimmed)) {
      handlePick(trimmed);
      return;
    }
    if (results.length > 0) {
      handlePick(results[0].train_no, results[0]);
      return;
    }
    setOpen(true);
    inputRef.current?.focus();
  };

  const handleSwap = () => {
    const prevFrom = fromStation;
    const prevTo = toStation;
    const prevFromText = fromInput;
    const prevToText = toInput;
    setFromStation(prevTo);
    setToStation(prevFrom);
    setFromInput(prevToText);
    setToInput(prevFromText);
    setActiveField(null);
  };

  const showRecents = mode === "train" && open && query.trim().length === 0 && recentTrains.length > 0;
  const trimmedQuery = query.trim();
  const isDirectTrainNo = /^\d{5}$/.test(trimmedQuery);

  return (
    <div ref={wrapperRef} className="relative mb-3.5 space-y-2.5">
      {/* Mode Toggle Pills */}
      <div className="flex items-center justify-between gap-2">
        <div
          className="inline-flex p-0.5 rounded-full"
          style={{ background: "var(--surface)", border: "1px solid var(--border)" }}
        >
          <button
            type="button"
            onClick={() => {
              setMode("train");
              setActiveField(null);
            }}
            className="px-3 py-1 rounded-full text-[11.5px] font-medium transition-all cursor-pointer"
            style={
              mode === "train"
                ? { background: "var(--ink)", color: "var(--surface-solid)" }
                : { background: "transparent", color: "var(--ink-muted)" }
            }
          >
            By Train
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("between");
              setOpen(false);
            }}
            className="px-3 py-1 rounded-full text-[11.5px] font-medium transition-all cursor-pointer"
            style={
              mode === "between"
                ? { background: "var(--ink)", color: "var(--surface-solid)" }
                : { background: "transparent", color: "var(--ink-muted)" }
            }
          >
            Between Stations
          </button>
        </div>
        <span className="mono text-[9.5px] uppercase tracking-wider" style={{ color: "var(--ink-subtle)" }}>
          Offline · 5,200+ Trains
        </span>
      </div>

      {/* MODE 1: BY TRAIN */}
      {mode === "train" ? (
        <div className="relative">
          <div className="search-shell flex items-center rounded-full pl-4 pr-1.5 py-1.5">
            <Search className="w-4 h-4 shrink-0 mr-2.5" style={{ color: "var(--ink-subtle)" }} />
            <input
              ref={inputRef}
              type="text"
              value={query}
              autoComplete="off"
              placeholder="Train number or name (12625, Kerala, Vande)"
              onFocus={() => setOpen(true)}
              onChange={(e) => {
                setQuery(e.target.value);
                setOpen(true);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleSubmit();
                } else if (e.key === "Escape") {
                  setOpen(false);
                  inputRef.current?.blur();
                }
              }}
              className="w-full bg-transparent text-[13.5px] outline-none placeholder:text-[#9A9A95]"
              style={{ color: "var(--ink)" }}
              aria-label="Search train by number or name"
            />
            {query.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  setResults([]);
                  inputRef.current?.focus();
                }}
                className="w-7 h-7 rounded-full flex items-center justify-center mr-1 hover:opacity-80"
                style={{ color: "var(--ink-muted)" }}
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={handleSubmit}
              className="w-8 h-8 rounded-full shrink-0 flex items-center justify-center transition-transform active:scale-95"
              style={{ background: "var(--ink)", color: "var(--surface-solid)" }}
              aria-label="Go to train"
            >
              {loading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <ArrowRight className="w-4 h-4" />
              )}
            </button>
          </div>

          {open && (trimmedQuery.length > 0 || showRecents) && (
            <div
              className="absolute left-0 right-0 mt-2 rounded-2xl p-1.5 z-30 shadow-2xl max-h-80 overflow-y-auto"
              style={{
                background: "var(--surface-solid)",
                border: "1px solid var(--border-strong)",
              }}
            >
              {showRecents ? (
                <>
                  <div
                    className="px-3 pt-2 pb-1 mono text-[9.5px] uppercase tracking-wider font-medium"
                    style={{ color: "var(--ink-subtle)" }}
                  >
                    Recent Trains
                  </div>
                  {recentTrains.slice(0, 5).map((t) => (
                    <button
                      key={t.train_no}
                      type="button"
                      onClick={() => handlePick(t.train_no, t)}
                      className="w-full text-left px-3.5 py-2.5 rounded-xl flex items-center justify-between gap-2 transition-colors station-row"
                    >
                      <div className="min-w-0 truncate">
                        <span className="mono text-[12px] font-semibold mr-2">{t.train_no}</span>
                        <span className="text-[13px] font-semibold">
                          {toTitleCase(t.train_name)}
                        </span>
                      </div>
                      <span
                        className="mono text-[11px] shrink-0"
                        style={{ color: "var(--ink-muted)" }}
                      >
                        {t.source} → {t.destination}
                      </span>
                    </button>
                  ))}
                </>
              ) : (
                <>
                  {results.map((t) => (
                    <button
                      key={t.train_no}
                      type="button"
                      onClick={() => handlePick(t.train_no, t)}
                      className="w-full text-left px-3.5 py-2.5 rounded-xl flex items-center justify-between gap-2 transition-colors station-row"
                    >
                      <div className="min-w-0 truncate">
                        <span className="mono text-[12px] font-semibold mr-2">{t.train_no}</span>
                        <span className="text-[13px] font-semibold">
                          {toTitleCase(t.train_name)}
                        </span>
                      </div>
                      <span
                        className="mono text-[11px] shrink-0"
                        style={{ color: "var(--ink-muted)" }}
                      >
                        {t.source} → {t.destination}
                      </span>
                    </button>
                  ))}

                  {isDirectTrainNo && !results.some((r) => r.train_no === trimmedQuery) && (
                    <button
                      type="button"
                      onClick={() => handlePick(trimmedQuery)}
                      className="w-full text-left px-3.5 py-2.5 rounded-xl flex items-center justify-between gap-2 station-row"
                    >
                      <span className="text-[13px] font-semibold">
                        Track <span className="mono">#{trimmedQuery}</span> live on NTES
                      </span>
                      <ArrowRight className="w-4 h-4 shrink-0" style={{ color: "var(--accent)" }} />
                    </button>
                  )}

                  {loading && results.length === 0 && (
                    <div
                      className="px-3.5 py-3 text-[12.5px] flex items-center gap-2"
                      style={{ color: "var(--ink-muted)" }}
                    >
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Checking NTES...
                    </div>
                  )}

                  {!loading && results.length === 0 && !isDirectTrainNo && (
                    <div className="px-3.5 py-3 text-[12px]" style={{ color: "var(--ink-muted)" }}>
                      {searchError || (
                        <>
                          No matching trains for <strong>{trimmedQuery}</strong>. Enter any 5-digit
                          number to query NTES directly.
                        </>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      ) : (
        /* MODE 2: BETWEEN STATIONS */
        <div className="relative space-y-2">
          <div className="search-shell rounded-2xl p-2 flex items-center gap-1.5">
            <div className="flex-1 min-w-0">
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
                className="w-full bg-transparent px-2.5 py-1.5 text-[13px] font-medium outline-none placeholder:text-[#9A9A95]"
                style={{ color: "var(--ink)" }}
                aria-label="From station"
              />
            </div>

            <button
              type="button"
              onClick={handleSwap}
              className="w-8 h-8 rounded-full shrink-0 flex items-center justify-center transition-transform active:scale-90"
              style={{
                background: "var(--surface-soft)",
                border: "1px solid var(--border)",
                color: "var(--ink)",
              }}
              aria-label="Swap stations"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
            </button>

            <div className="flex-1 min-w-0">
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
                className="w-full bg-transparent px-2.5 py-1.5 text-[13px] font-medium outline-none placeholder:text-[#9A9A95]"
                style={{ color: "var(--ink)" }}
                aria-label="To station"
              />
            </div>
          </div>

          {/* Station Autocomplete Dropdown */}
          {activeField && stationSuggestions.length > 0 && (
            <div
              className="absolute left-0 right-0 mt-1 rounded-2xl p-1.5 z-30 shadow-2xl max-h-64 overflow-y-auto"
              style={{
                background: "var(--surface-solid)",
                border: "1px solid var(--border-strong)",
              }}
            >
              {stationSuggestions.map((st) => (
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
                  <span className="mono text-[11.5px] shrink-0" style={{ color: "var(--ink-muted)" }}>
                    {st.code}
                  </span>
                </button>
              ))}
            </div>
          )}

          {/* Direct Trains List */}
          {fromStation && toStation && !activeField && (
            <div
              className="rounded-2xl p-1.5 max-h-72 overflow-y-auto shadow-lg"
              style={{
                background: "var(--surface-solid)",
                border: "1px solid var(--border-strong)",
              }}
            >
              <div
                className="px-3 pt-1.5 pb-1.5 flex items-center justify-between mono text-[9.5px] uppercase tracking-wider"
                style={{ color: "var(--ink-subtle)" }}
              >
                <span>
                  {fromStation.code} → {toStation.code}
                </span>
                <span>
                  {betweenLoading ? "Searching..." : `${betweenResults.length} direct`}
                </span>
              </div>
              {betweenResults.length === 0 && !betweenLoading ? (
                <div className="px-3 py-3 text-[12px]" style={{ color: "var(--ink-muted)" }}>
                  No direct trains found in offline index for{" "}
                  <strong>
                    {fromStation.code} → {toStation.code}
                  </strong>
                  .
                </div>
              ) : (
                betweenResults.map((t) => (
                  <button
                    key={t.train_no}
                    type="button"
                    onClick={() => handlePick(t.train_no, t)}
                    className="w-full text-left px-3.5 py-2.5 rounded-xl flex items-center justify-between gap-2 station-row"
                  >
                    <div className="min-w-0 truncate">
                      <span className="mono text-[12px] font-semibold mr-2">{t.train_no}</span>
                      <span className="text-[13px] font-semibold">{toTitleCase(t.train_name)}</span>
                    </div>
                    <span className="mono text-[11px] shrink-0" style={{ color: "var(--ink-muted)" }}>
                      {t.source} → {t.destination}
                    </span>
                  </button>
                ))
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
