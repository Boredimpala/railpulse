"use client";

import { Bell, BellRing, ChevronRight } from "lucide-react";
import { useState } from "react";
import type { LiveStation, LiveTrainResponse, WakeAlarm } from "@/lib/types";
import {
  computeHaltMinutes,
  extractClock,
  extractDateTag,
  getActiveStopIndex,
  toTitleCase,
} from "@/lib/utils";
import { CoachPositionStrip } from "./CoachPositionStrip";

interface RouteTimelineProps {
  live: LiveTrainResponse | null;
  loading: boolean;
  alarms: WakeAlarm[];
  onSelectStation: (station: LiveStation) => void;
  onOpenAlarm: (station: LiveStation) => void;
  onSelectCoach?: (coachCode: string) => void;
}

export function RouteTimeline({
  live,
  loading,
  alarms,
  onSelectStation,
  onOpenAlarm,
  onSelectCoach,
}: RouteTimelineProps) {
  const [filter, setFilter] = useState<"all" | "upcoming">("all");

  if (loading && !live) {
    return (
      <div className="card overflow-hidden animate-pulse">
        <div className="h-9" style={{ background: "var(--surface-soft)" }} />
        <div className="divide-y" style={{ borderColor: "var(--border)" }}>
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="px-4 py-4 flex items-center justify-between">
              <div className="space-y-1.5">
                <div className="h-3.5 w-36 rounded bg-black/10 dark:bg-white/10" />
                <div className="h-2.5 w-24 rounded bg-black/10 dark:bg-white/10" />
              </div>
              <div className="h-4 w-16 rounded bg-black/10 dark:bg-white/10" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (!live || live.stations.length === 0) return null;

  const activeIdx = getActiveStopIndex(live);
  const firstDateTag = extractDateTag(live.stations[0]?.scheduled_dep);

  const alarmMap = new Map<string, WakeAlarm>();
  for (const a of alarms) {
    if (a.trainNo === live.train_no && a.runDate === live.run_date) {
      alarmMap.set(a.stationCode.toUpperCase(), a);
    }
  }

  const stopsToRender = live.stations
    .map((station, idx) => ({ station, idx }))
    .filter(({ idx }) => filter === "all" || idx >= activeIdx);

  return (
    <div className="space-y-3">
      {/* Compact Coach Position Strip above Route Timeline */}
      {live.coach_position && live.coach_position.length > 0 && (
        <div className="card px-4 py-3 rounded-[22px]">
          <CoachPositionStrip
            coachOrder={live.coach_position}
            onSelectCoach={onSelectCoach}
            label="Coach Rake Order"
          />
        </div>
      )}

      {/* Timeline Controls */}
      <div className="flex items-center justify-between px-1 pt-1">
        <div>
          <h3 className="text-[15px] font-bold">Route Timeline</h3>
          <p className="text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
            Tap a station for history · bell for wake-up alarm
          </p>
        </div>
        <div
          className="inline-flex p-0.5 rounded-full"
          style={{ background: "var(--surface)", border: "1px solid var(--border)" }}
        >
          <button
            type="button"
            onClick={() => setFilter("all")}
            className="px-3 py-1 rounded-full text-[11.5px] font-medium transition-all"
            style={
              filter === "all"
                ? { background: "var(--ink)", color: "var(--surface-solid)" }
                : { background: "transparent", color: "var(--ink-muted)" }
            }
          >
            All
          </button>
          <button
            type="button"
            onClick={() => setFilter("upcoming")}
            className="px-3 py-1 rounded-full text-[11.5px] font-medium transition-all"
            style={
              filter === "upcoming"
                ? { background: "var(--ink)", color: "var(--surface-solid)" }
                : { background: "transparent", color: "var(--ink-muted)" }
            }
          >
            Upcoming
          </button>
        </div>
      </div>

      {/* Station Timeline Card */}
      <div className="card overflow-hidden">
        <div
          className="grid grid-cols-12 px-4 py-2.5 mono text-[10px] font-medium uppercase tracking-wider border-b"
          style={{
            borderColor: "var(--border)",
            color: "var(--ink-subtle)",
            background: "var(--surface-soft)",
          }}
        >
          <div className="col-span-6">Station</div>
          <div className="col-span-3 text-right">Usual</div>
          <div className="col-span-3 text-right">Expected</div>
        </div>

        <div className="divide-y" style={{ borderColor: "var(--border)" }}>
          {stopsToRender.map(({ station, idx }, renderIdx) => {
            const isPassed =
              live.status === "completed" ||
              station.has_arrived ||
              station.has_departed ||
              (live.status === "live" && idx < activeIdx);
            const isCurrent = live.status === "live" && idx === activeIdx;
            const isLast = renderIdx === stopsToRender.length - 1;
            const canSetAlarm = !isPassed && !station.is_source && !station.eta_unavailable;
            const activeAlarm = alarmMap.get(station.station_code.toUpperCase()) || null;

            const usualRaw = station.is_source ? station.scheduled_dep : station.scheduled_arr;
            const expectedRaw = station.is_source
              ? station.actual_dep || station.expected_dep || station.scheduled_dep
              : station.actual_arr || station.expected_arr || station.scheduled_arr;

            const usualTime = extractClock(usualRaw);
            const expectedTime = station.eta_unavailable ? "N/A" : extractClock(expectedRaw);
            const dateTag = extractDateTag(usualRaw);
            const showDateTag = dateTag && firstDateTag && dateTag !== firstDateTag;

            const haltMins = computeHaltMinutes(station);
            const delayVal = station.is_source ? station.dep_delay_min : station.delay_min;

            let delayBadge: React.ReactNode;
            if (station.eta_unavailable) {
              delayBadge = (
                <span className="text-[10.5px]" style={{ color: "var(--ink-subtle)" }}>
                  Unreported
                </span>
              );
            } else if (live.status === "scheduled" || delayVal === null) {
              delayBadge = (
                <span className="text-[10.5px]" style={{ color: "var(--ink-subtle)" }}>
                  On schedule
                </span>
              );
            } else if (delayVal <= 5) {
              delayBadge = (
                <span className="text-[10.5px] font-semibold" style={{ color: "var(--ok)" }}>
                  {delayVal <= 0 ? "On time" : `+${delayVal}m`}
                </span>
              );
            } else {
              delayBadge = (
                <span className="mono text-[10.5px] font-semibold" style={{ color: "var(--accent)" }}>
                  +{delayVal}m
                </span>
              );
            }

            return (
              <div
                key={`${station.station_code}-${station.sr}`}
                id={isCurrent ? "currentLiveRow" : undefined}
                className="station-row w-full grid grid-cols-12 items-center px-4 py-3.5 relative"
                style={
                  isCurrent
                    ? {
                        background: "var(--accent-soft)",
                        boxShadow: "inset 3px 0 0 var(--accent)",
                      }
                    : undefined
                }
              >
                <button
                  type="button"
                  onClick={() => onSelectStation(station)}
                  className="col-span-6 flex items-center gap-3 pr-2 min-w-0 text-left cursor-pointer"
                >
                  <div className="relative flex flex-col items-center self-stretch justify-center">
                    {renderIdx > 0 && (
                      <span
                        className="absolute top-[-14px] bottom-1/2 w-[1.5px]"
                        style={{
                          background: isPassed || isCurrent ? "var(--ink)" : "var(--border)",
                        }}
                      />
                    )}
                    {isCurrent ? (
                      <span
                        className="w-3 h-3 rounded-full live-pulse shrink-0"
                        style={{ background: "var(--accent)" }}
                      />
                    ) : isPassed ? (
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ background: "var(--ink)" }}
                      />
                    ) : (
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0 border-2"
                        style={{
                          borderColor: "var(--border-strong)",
                          background: "var(--surface-solid)",
                        }}
                      />
                    )}
                    {!isLast && (
                      <span
                        className="absolute top-1/2 bottom-[-14px] w-[1.5px]"
                        style={{ background: isPassed ? "var(--ink)" : "var(--border)" }}
                      />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div
                      className="text-[13.5px] font-semibold truncate"
                      style={{ color: isPassed && !isCurrent ? "var(--ink-muted)" : "var(--ink)" }}
                    >
                      {toTitleCase(station.station_name)}
                    </div>
                    <div
                      className="flex items-center gap-1.5 mt-0.5 text-[11px] flex-wrap"
                      style={{ color: "var(--ink-subtle)" }}
                    >
                      <span className="mono font-medium">{station.station_code}</span>
                      <span>·</span>
                      <span>{station.distance_km} km</span>
                      {station.platform && (
                        <>
                          <span>·</span>
                          <span>PF {station.platform}</span>
                        </>
                      )}
                      {showDateTag && <span>· {dateTag}</span>}
                    </div>
                    {activeAlarm && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenAlarm(station);
                        }}
                        className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full mono text-[9.5px] font-semibold cursor-pointer"
                        style={{
                          background: "var(--accent-soft)",
                          color: "var(--accent)",
                        }}
                      >
                        <BellRing className="w-2.5 h-2.5" />
                        <span>Alarm · {activeAlarm.alarmClock}</span>
                      </button>
                    )}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => onSelectStation(station)}
                  className="col-span-3 text-right pr-2 cursor-pointer"
                >
                  <div className="mono text-[12.5px]" style={{ color: "var(--ink-muted)" }}>
                    {usualTime}
                  </div>
                  <div className="text-[10.5px] mt-0.5" style={{ color: "var(--ink-subtle)" }}>
                    {haltMins !== null && haltMins > 0
                      ? `${haltMins}m halt`
                      : station.is_source
                        ? "Origin"
                        : station.is_destination
                          ? "End"
                          : "—"}
                  </div>
                </button>

                <div className="col-span-3 text-right flex items-center justify-end gap-1">
                  <button
                    type="button"
                    onClick={() => onSelectStation(station)}
                    className="text-right cursor-pointer"
                  >
                    <div
                      className="mono text-[13.5px] font-semibold"
                      style={{ color: isPassed && !isCurrent ? "var(--ink-muted)" : "var(--ink)" }}
                    >
                      {expectedTime}
                    </div>
                    <div className="mt-0.5">{delayBadge}</div>
                  </button>
                  {canSetAlarm ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenAlarm(station);
                      }}
                      className="w-7 h-7 rounded-full flex items-center justify-center shrink-0 transition-transform active:scale-90 cursor-pointer"
                      style={{
                        color: activeAlarm ? "var(--accent)" : "var(--ink-subtle)",
                        background: activeAlarm ? "var(--accent-soft)" : "transparent",
                      }}
                      aria-label={
                        activeAlarm
                          ? `Edit wake-up alarm for ${station.station_code}`
                          : `Set wake-up alarm for ${station.station_code}`
                      }
                      title="Set delay-adjusted wake-up alarm"
                    >
                      {activeAlarm ? (
                        <BellRing className="w-3.5 h-3.5" />
                      ) : (
                        <Bell className="w-3.5 h-3.5" />
                      )}
                    </button>
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--ink-subtle)" }} />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
