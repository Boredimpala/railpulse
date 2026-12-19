import { Capacitor } from "@capacitor/core";
import { LocalNotifications } from "@capacitor/local-notifications";
import type { LiveStation, LiveTrainResponse, WakeAlarm } from "./types";
import {
  extractClock,
  formatEpochMsToIstClock,
  parseNtesTimeToEpochMs,
  toTitleCase,
} from "./utils";

const STORAGE_KEY = "railpulse_wakeup_alarms";
const CHANNEL_ID = "railpulse-wakeup";
let channelReady = false;

/** Deterministic positive 31-bit integer ID for a (trainNo, runDate, stationCode) alarm. */
export function computeAlarmId(trainNo: string, runDate: string, stationCode: string): number {
  const raw = `${trainNo}:${runDate}:${stationCode.toUpperCase()}`;
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (Math.abs(hash) % 2_000_000_000) + 1;
}

export function loadAlarms(): WakeAlarm[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    // Prune alarms that fired more than 2 hours ago
    return parsed.filter(
      (a): a is WakeAlarm =>
        a && typeof a.id === "number" && typeof a.alarmAtMs === "number" && a.alarmAtMs > now - 2 * 3600 * 1000
    );
  } catch {
    return [];
  }
}

export function saveAlarms(alarms: WakeAlarm[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(alarms));
  } catch {
    // ignore storage quota errors
  }
}

async function ensureChannelAndPermission(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return true;
  try {
    const perms = await LocalNotifications.checkPermissions();
    if (perms.display !== "granted") {
      const req = await LocalNotifications.requestPermissions();
      if (req.display !== "granted") return false;
    }
    if (!channelReady) {
      await LocalNotifications.createChannel({
        id: CHANNEL_ID,
        name: "Wake-Up Alarms",
        description: "Delay-adjusted station arrival wake-up alerts",
        importance: 5,
        visibility: 1,
        vibration: true,
      });
      channelReady = true;
    }
    return true;
  } catch {
    return false;
  }
}

async function scheduleNativeNotification(alarm: WakeAlarm): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  const fireAt = new Date(alarm.alarmAtMs);
  // Cancel any existing notification with the same ID first so updates replace cleanly
  try {
    await LocalNotifications.cancel({ notifications: [{ id: alarm.id }] });
  } catch {
    // ignore
  }
  await LocalNotifications.schedule({
    notifications: [
      {
        id: alarm.id,
        title: `Wake up · ${toTitleCase(alarm.stationName)} (${alarm.stationCode})`,
        body: `${alarm.trainNo} ${toTitleCase(alarm.trainName)} expected at ${alarm.etaClock} (${alarm.leadMinutes}m alert)`,
        channelId: CHANNEL_ID,
        schedule: { at: fireAt, allowWhileIdle: true },
        extra: {
          trainNo: alarm.trainNo,
          runDate: alarm.runDate,
          stationCode: alarm.stationCode,
        },
      },
    ],
  });
}

export async function setStationWakeAlarm(
  live: LiveTrainResponse,
  station: LiveStation,
  leadMinutes: number
): Promise<{ ok: boolean; alarm?: WakeAlarm; error?: string }> {
  const etaRaw = station.actual_arr || station.expected_arr || station.scheduled_arr;
  const etaMs = parseNtesTimeToEpochMs(etaRaw, live.run_date);
  if (etaMs === null) {
    return { ok: false, error: "Expected arrival time is unavailable for this station." };
  }

  const alarmAtMs = etaMs - leadMinutes * 60_000;
  if (alarmAtMs <= Date.now() + 15_000) {
    return {
      ok: false,
      error: `Too close to arrival — pick a shorter lead time (${leadMinutes}m alarm is already in the past).`,
    };
  }

  const allowed = await ensureChannelAndPermission();
  if (!allowed) {
    return {
      ok: false,
      error: "Notification permission denied. Enable notifications for RailPulse in Android Settings.",
    };
  }

  const alarm: WakeAlarm = {
    id: computeAlarmId(live.train_no, live.run_date, station.station_code),
    trainNo: live.train_no,
    trainName: live.train_name,
    runDate: live.run_date,
    stationCode: station.station_code.toUpperCase(),
    stationName: station.station_name,
    leadMinutes,
    etaClock: extractClock(etaRaw),
    alarmAtMs,
    alarmClock: formatEpochMsToIstClock(alarmAtMs),
  };

  try {
    await scheduleNativeNotification(alarm);
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Could not schedule notification.",
    };
  }

  const existing = loadAlarms().filter((a) => a.id !== alarm.id);
  saveAlarms([...existing, alarm]);
  return { ok: true, alarm };
}

export async function cancelStationWakeAlarm(alarmId: number): Promise<WakeAlarm[]> {
  if (Capacitor.isNativePlatform()) {
    try {
      await LocalNotifications.cancel({ notifications: [{ id: alarmId }] });
    } catch {
      // ignore
    }
  }
  const next = loadAlarms().filter((a) => a.id !== alarmId);
  saveAlarms(next);
  return next;
}

/**
 * Re-check any active alarms for `live` train/date and automatically reschedule
 * if the live expected arrival shifted by >= 1 minute.
 */
export async function resyncAlarmsForLive(
  live: LiveTrainResponse
): Promise<{ alarms: WakeAlarm[]; updates: string[] }> {
  const alarms = loadAlarms();
  const updates: string[] = [];
  let changed = false;
  const nextAlarms: WakeAlarm[] = [];

  for (const alarm of alarms) {
    if (alarm.trainNo !== live.train_no || alarm.runDate !== live.run_date) {
      nextAlarms.push(alarm);
      continue;
    }

    const station = live.stations.find(
      (s) => s.station_code.toUpperCase() === alarm.stationCode.toUpperCase()
    );
    if (!station || station.has_arrived) {
      // Train already arrived — cancel stale alarm
      if (Capacitor.isNativePlatform()) {
        try {
          await LocalNotifications.cancel({ notifications: [{ id: alarm.id }] });
        } catch {
          // ignore
        }
      }
      changed = true;
      continue;
    }

    const etaRaw = station.expected_arr || station.scheduled_arr;
    const etaMs = parseNtesTimeToEpochMs(etaRaw, live.run_date);
    if (etaMs === null) {
      nextAlarms.push(alarm);
      continue;
    }

    const newAlarmAtMs = etaMs - alarm.leadMinutes * 60_000;
    const shiftMin = Math.round((newAlarmAtMs - alarm.alarmAtMs) / 60_000);

    if (Math.abs(shiftMin) >= 1 && newAlarmAtMs > Date.now() + 15_000) {
      const updated: WakeAlarm = {
        ...alarm,
        etaClock: extractClock(etaRaw),
        alarmAtMs: newAlarmAtMs,
        alarmClock: formatEpochMsToIstClock(newAlarmAtMs),
      };
      try {
        await scheduleNativeNotification(updated);
      } catch {
        // Keep updated metadata so UI stays accurate
      }
      nextAlarms.push(updated);
      updates.push(`${updated.stationCode} alarm shifted to ${updated.alarmClock}`);
      changed = true;
    } else {
      nextAlarms.push(alarm);
    }
  }

  if (changed) saveAlarms(nextAlarms);
  return { alarms: nextAlarms, updates };
}
