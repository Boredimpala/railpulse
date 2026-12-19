"use client";

import {
  Armchair,
  MessageSquare,
  Moon,
  Route,
  Share2,
  Sun,
  TrainFront,
  TrainTrack,
} from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  cancelStationWakeAlarm,
  loadAlarms,
  resyncAlarmsForLive,
  setStationWakeAlarm,
} from "@/lib/alarms";
import { fetchLiveTrain } from "@/lib/api";
import type {
  LiveStation,
  LiveTrainResponse,
  NavTab,
  RecentTrain,
  TrainSearchResult,
  WakeAlarm,
} from "@/lib/types";
import { formatShortDate, getIstDateOffset } from "@/lib/utils";
import { AlarmSheet } from "./AlarmSheet";
import { FeedbackSheet } from "./FeedbackSheet";
import { HeroCard } from "./HeroCard";
import { HistorySheet } from "./HistorySheet";
import { RecentTrainsView } from "./RecentTrainsView";
import { RouteTimeline } from "./RouteTimeline";
import { SearchBar } from "./SearchBar";
import { SeatsView } from "./SeatsView";
import { ShareSheet } from "./ShareSheet";
import { SplashScreen } from "./SplashScreen";

const DEFAULT_TRAIN = "12625";
const DEFAULT_COACH = "B3";
const DEFAULT_SEAT = 24;
const AUTO_REFRESH_MS = 60_000;

export function RailPulseApp() {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const dateOptions = useMemo(() => {
    const yesterday = getIstDateOffset(-1);
    const today = getIstDateOffset(0);
    const tomorrow = getIstDateOffset(1);
    return [
      {
        key: yesterday,
        label: `${formatShortDate(yesterday)} · Yesterday`,
        shortLabel: `${formatShortDate(yesterday)} · Yest`,
      },
      {
        key: today,
        label: `${formatShortDate(today)} · Today`,
        shortLabel: `${formatShortDate(today)} · Today`,
      },
      {
        key: tomorrow,
        label: `${formatShortDate(tomorrow)} · Tomorrow`,
        shortLabel: `${formatShortDate(tomorrow)} · Tmrw`,
      },
    ];
  }, []);
  const todayIso = dateOptions[1].key;

  // Read initial state from URL query params so links are shareable
  const urlTrain = searchParams.get("train");
  const urlDate = searchParams.get("date");
  const urlCoach = searchParams.get("coach");
  const urlSeat = Number(searchParams.get("seat"));
  const urlTab = searchParams.get("tab");

  const [trainNo, setTrainNo] = useState<string>(
    urlTrain && /^\d{4,6}$/.test(urlTrain) ? urlTrain : DEFAULT_TRAIN
  );
  const [date, setDate] = useState<string>(
    urlDate && /^\d{4}-\d{2}-\d{2}$/.test(urlDate) ? urlDate : todayIso
  );
  const [coach, setCoach] = useState<string>(
    urlCoach && /^[A-Za-z0-9]{1,8}$/.test(urlCoach) ? urlCoach.toUpperCase() : DEFAULT_COACH
  );
  const [seatNo, setSeatNo] = useState<number>(
    Number.isFinite(urlSeat) && urlSeat >= 1 ? Math.floor(urlSeat) : DEFAULT_SEAT
  );
  const [activeNav, setActiveNav] = useState<NavTab>(
    urlTab === "seats" || urlTab === "recent" ? urlTab : "track"
  );

  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [recentTrains, setRecentTrains] = useState<RecentTrain[]>([]);
  const [live, setLive] = useState<LiveTrainResponse | null>(null);
  const [liveLoading, setLiveLoading] = useState(true);
  const [liveRefreshing, setLiveRefreshing] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [historyStation, setHistoryStation] = useState<LiveStation | null>(null);
  const [alarmStation, setAlarmStation] = useState<LiveStation | null>(null);
  const [alarms, setAlarms] = useState<WakeAlarm[]>([]);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2200);
  }, []);

  // Hydrate theme & recents from localStorage
  useEffect(() => {
    try {
      const savedTheme = localStorage.getItem("railpulse_theme");
      if (savedTheme === "dark" || savedTheme === "light") {
        setTheme(savedTheme);
        document.documentElement.classList.toggle("dark", savedTheme === "dark");
      } else if (document.documentElement.classList.contains("dark")) {
        setTheme("dark");
      }
      const savedRecent = JSON.parse(localStorage.getItem("railpulse_recent") || "null");
      if (Array.isArray(savedRecent)) {
        const cleaned = savedRecent.filter(
          (t): t is RecentTrain => t && typeof t.train_no === "string"
        );
        setRecentTrains(cleaned);
      }
      setAlarms(loadAlarms());
    } catch {
      // Ignore storage errors in restricted environments
    }
  }, []);

  // Reflect train/date/coach/seat/tab in URL query params without triggering RSC fetches
  useEffect(() => {
    const params = new URLSearchParams();
    params.set("train", trainNo);
    params.set("date", date);
    if (coach) params.set("coach", coach);
    params.set("seat", String(seatNo));
    if (activeNav !== "track") params.set("tab", activeNav);
    const nextUrl = `${pathname}?${params.toString()}`;
    if (typeof window !== "undefined") {
      const current = `${window.location.pathname}${window.location.search}`;
      if (current !== nextUrl) {
        window.history.replaceState(null, "", nextUrl);
      }
    }
  }, [trainNo, date, coach, seatNo, activeNav, pathname]);

  const saveRecentTrain = useCallback((entry: Omit<RecentTrain, "last_viewed">) => {
    setRecentTrains((prev) => {
      const updated: RecentTrain[] = [
        { ...entry, last_viewed: Date.now() },
        ...prev.filter((t) => t.train_no !== entry.train_no),
      ].slice(0, 8);
      try {
        localStorage.setItem("railpulse_recent", JSON.stringify(updated));
      } catch {
        // ignore
      }
      return updated;
    });
  }, []);

  const loadLive = useCallback(
    async (opts?: { background?: boolean; signal?: AbortSignal }) => {
      const background = opts?.background ?? false;
      if (background) setLiveRefreshing(true);
      else setLiveLoading(true);
      setLiveError(null);

      try {
        const data = await fetchLiveTrain(trainNo, date, opts?.signal);
        setLive(data);
        saveRecentTrain({
          train_no: data.train_no,
          train_name: data.train_name,
          source: data.source,
          destination: data.destination,
        });
        // Auto-reschedule active wake-up alarms if live ETA changed
        const resynced = await resyncAlarmsForLive(data);
        setAlarms(resynced.alarms);
        if (resynced.updates.length > 0) {
          showToast(resynced.updates[0]);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        const msg = err instanceof Error ? err.message : "Failed to fetch live train status.";
        setLiveError(msg);
        if (!background) setLive(null);
      } finally {
        setLiveLoading(false);
        setLiveRefreshing(false);
      }
    },
    [trainNo, date, saveRecentTrain]
  );

  // Fetch on train/date change
  useEffect(() => {
    const controller = new AbortController();
    loadLive({ signal: controller.signal });
    return () => controller.abort();
  }, [loadLive]);

  // Auto-refresh every 60 seconds
  useEffect(() => {
    const interval = setInterval(() => {
      loadLive({ background: true });
    }, AUTO_REFRESH_MS);
    return () => clearInterval(interval);
  }, [loadLive]);

  const handleToggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.classList.toggle("dark", next === "dark");
    try {
      localStorage.setItem("railpulse_theme", next);
    } catch {
      // ignore
    }
  };

  const handleShare = () => {
    setShareOpen(true);
  };

  const handleSelectTrain = (nextTrainNo: string, meta?: Partial<TrainSearchResult>) => {
    if (nextTrainNo !== trainNo) {
      setTrainNo(nextTrainNo);
      // Clear coach so the Seats tab picks the first valid coach for the new train
      setCoach("");
      setSeatNo(1);
    }
    if (meta?.train_name) {
      saveRecentTrain({
        train_no: nextTrainNo,
        train_name: meta.train_name,
        source: meta.source || "",
        destination: meta.destination || "",
      });
    }
    setActiveNav("track");
  };

  const handleManualRefresh = async () => {
    await loadLive({ background: Boolean(live) });
    showToast("Live status refreshed");
  };

  const handleLocateLive = () => {
    const row = document.getElementById("currentLiveRow");
    if (row) {
      row.scrollIntoView({ behavior: "smooth", block: "center" });
    } else {
      showToast("Showing full schedule for this run");
    }
  };

  return (
    <>
      <SplashScreen onShare={handleShare} />

      <div className="max-w-lg mx-auto px-4 pt-5 sm:pt-7">
        {/* Minimal Top Header */}
        <header className="flex items-center justify-between mb-5">
          <div className="flex items-center gap-3">
            <div
              className="w-10 h-10 rounded-2xl flex items-center justify-center shadow-sm"
              style={{ background: "var(--ink)", color: "var(--surface-solid)" }}
            >
              <TrainFront className="w-4 h-4" />
            </div>
            <div>
              <h1 className="text-[16px] font-bold leading-none">RailPulse</h1>
              <p className="text-[11.5px] mt-1" style={{ color: "var(--ink-muted)" }}>
                Open source
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setFeedbackOpen(true)}
              title="Send feedback or report issue"
              className="icon-btn w-9 h-9 rounded-full flex items-center justify-center"
              aria-label="Send feedback or report issue"
            >
              <MessageSquare className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleShare}
              title="Share RailPulse"
              className="icon-btn w-9 h-9 rounded-full flex items-center justify-center"
              aria-label="Share RailPulse"
            >
              <Share2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleToggleTheme}
              title="Toggle theme"
              className="icon-btn w-9 h-9 rounded-full flex items-center justify-center"
              aria-label="Toggle dark mode"
            >
              {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </header>

        {/* Search Bar & Date Pills (hidden on independent Trains tab) */}
        {activeNav !== "recent" && (
          <>
            <SearchBar recentTrains={recentTrains} onSelectTrain={handleSelectTrain} />

            <div className="mb-5">
              <div className="grid grid-cols-3 sm:flex sm:items-center gap-1.5">
                {dateOptions.map((opt) => {
                  const active = opt.key === date;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setDate(opt.key)}
                      className="px-2 sm:px-3.5 py-1.5 rounded-full text-[11px] sm:text-[12px] font-medium transition-all whitespace-nowrap text-center cursor-pointer"
                      style={
                        active
                          ? {
                              background: "var(--ink)",
                              color: "var(--surface-solid)",
                              border: "1px solid var(--ink)",
                              boxShadow: "0 4px 12px -4px rgba(0,0,0,0.28)",
                            }
                          : {
                              background: "var(--surface)",
                              color: "var(--ink-muted)",
                              border: "1px solid var(--border)",
                              boxShadow: "none",
                            }
                      }
                    >
                      <span className="sm:hidden">{opt.shortLabel}</span>
                      <span className="hidden sm:inline">{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </>
        )}

        {/* Main Content */}
        <main>
          {activeNav === "track" && (
            <section className="space-y-4">
              <HeroCard
                live={live}
                loading={liveLoading}
                refreshing={liveRefreshing}
                error={liveError}
                onRefresh={handleManualRefresh}
                onLocateLive={handleLocateLive}
                onOpenSeats={() => {
                  setActiveNav("seats");
                  window.scrollTo({ top: 0, behavior: "smooth" });
                }}
              />
              <RouteTimeline
                live={live}
                loading={liveLoading}
                alarms={alarms}
                onSelectStation={(st) => setHistoryStation(st)}
                onOpenAlarm={(st) => setAlarmStation(st)}
                onSelectCoach={(c) => {
                  setCoach(c);
                  setActiveNav("seats");
                  window.scrollTo({ top: 0, behavior: "smooth" });
                }}
              />
            </section>
          )}

          {activeNav === "seats" && (
            <section>
              <SeatsView
                trainNo={trainNo}
                date={date}
                todayIso={todayIso}
                coach={coach}
                seatNo={seatNo}
                live={live}
                onCoachChange={setCoach}
                onSeatChange={setSeatNo}
                onSwitchToToday={() => setDate(todayIso)}
              />
            </section>
          )}

          {activeNav === "recent" && (
            <section>
              <RecentTrainsView
                activeTrainNo={trainNo}
                onPickTrain={(n, d) => {
                  if (d) setDate(d);
                  handleSelectTrain(n);
                }}
                onOpenFeedback={() => setFeedbackOpen(true)}
              />
            </section>
          )}
        </main>
      </div>

      {/* Floating Frosted Pill Bottom Navigation */}
      <nav className="fixed bottom-5 left-1/2 -translate-x-1/2 z-30">
        <div className="floating-nav rounded-full p-1.5 flex items-center gap-1">
          {[
            { id: "track" as NavTab, label: "Track", Icon: Route },
            { id: "seats" as NavTab, label: "Seats", Icon: Armchair },
            { id: "recent" as NavTab, label: "Trains", Icon: TrainTrack },
          ].map(({ id, label, Icon }) => {
            const active = activeNav === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setActiveNav(id);
                  window.scrollTo({ top: 0, behavior: "smooth" });
                }}
                className="px-4 py-2 rounded-full text-[12.5px] font-semibold inline-flex items-center gap-1.5 transition-all cursor-pointer"
                style={
                  active
                    ? { background: "var(--ink)", color: "var(--surface-solid)" }
                    : { background: "transparent", color: "var(--ink-muted)" }
                }
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Slide-Over Station Arrival History Sheet */}
      <HistorySheet
        open={historyStation !== null}
        trainNo={trainNo}
        trainName={live?.train_name || ""}
        station={historyStation}
        onClose={() => setHistoryStation(null)}
      />

      {/* Slide-Over Wake-Up Alarm Sheet */}
      <AlarmSheet
        open={alarmStation !== null}
        station={alarmStation}
        runDate={live?.run_date || date}
        trainNo={trainNo}
        trainName={live?.train_name || ""}
        existingAlarm={
          alarmStation
            ? alarms.find(
                (a) =>
                  a.trainNo === trainNo &&
                  a.runDate === (live?.run_date || date) &&
                  a.stationCode.toUpperCase() === alarmStation.station_code.toUpperCase()
              ) || null
            : null
        }
        onSetAlarm={async (leadMinutes) => {
          if (!live || !alarmStation) return;
          const res = await setStationWakeAlarm(live, alarmStation, leadMinutes);
          if (res.ok && res.alarm) {
            setAlarms(loadAlarms());
            showToast(`Alarm set for ${res.alarm.stationCode} at ${res.alarm.alarmClock}`);
            setAlarmStation(null);
          } else {
            showToast(res.error || "Could not set alarm");
          }
        }}
        onCancelAlarm={async () => {
          if (!alarmStation) return;
          const target = alarms.find(
            (a) =>
              a.trainNo === trainNo &&
              a.runDate === (live?.run_date || date) &&
              a.stationCode.toUpperCase() === alarmStation.station_code.toUpperCase()
          );
          if (target) {
            const next = await cancelStationWakeAlarm(target.id);
            setAlarms(next);
            showToast(`Alarm canceled for ${target.stationCode}`);
          }
          setAlarmStation(null);
        }}
        onClose={() => setAlarmStation(null)}
      />

      {/* Slide-Over Feedback & Issue Report Sheet */}
      <FeedbackSheet
        open={feedbackOpen}
        trainNo={trainNo}
        trainName={live?.train_name || ""}
        date={date}
        onClose={() => setFeedbackOpen(false)}
        onToast={showToast}
      />

      {/* Slide-Over Share Action Sheet (Live ETA / App Link) */}
      <ShareSheet
        open={shareOpen}
        trainNo={trainNo}
        live={live}
        onClose={() => setShareOpen(false)}
        onToast={showToast}
      />

      {/* Toast Notification */}
      <div
        className={`fixed top-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full text-[12.5px] font-medium shadow-xl pointer-events-none transition-opacity duration-200 ${
          toast ? "opacity-100" : "opacity-0"
        }`}
        style={{ background: "var(--ink)", color: "var(--surface-solid)" }}
      >
        {toast || ""}
      </div>
    </>
  );
}
