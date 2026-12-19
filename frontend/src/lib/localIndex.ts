import type { TrainSearchResult } from "./types";

export type StationTuple = [code: string, name: string];
export type TrainTuple = [
  trainNo: string,
  trainName: string,
  fromCode: string,
  toCode: string,
  stopCodes: string[],
];

export interface StationSearchItem {
  code: string;
  name: string;
}

let stationsPromise: Promise<StationTuple[]> | null = null;
let trainsPromise: Promise<TrainTuple[]> | null = null;
let stationMapCache: Map<string, string> | null = null;

export function loadStationsIndex(): Promise<StationTuple[]> {
  if (!stationsPromise) {
    stationsPromise = fetch("/data/stations-index.json")
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<StationTuple[]>;
      })
      .then((rows) => {
        const map = new Map<string, string>();
        for (const [code, name] of rows) {
          map.set(code.toUpperCase(), name);
        }
        stationMapCache = map;
        return rows;
      })
      .catch((err) => {
        stationsPromise = null;
        throw err;
      });
  }
  return stationsPromise;
}

export function loadTrainsIndex(): Promise<TrainTuple[]> {
  if (!trainsPromise) {
    trainsPromise = fetch("/data/trains-index.json")
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<TrainTuple[]>;
      })
      .catch((err) => {
        trainsPromise = null;
        throw err;
      });
  }
  return trainsPromise;
}

export function lookupStationName(code: string): string {
  return stationMapCache?.get(code.toUpperCase()) || code.toUpperCase();
}

export async function searchTrainsLocal(
  query: string,
  limit = 15
): Promise<TrainSearchResult[]> {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const [trains] = await Promise.all([loadTrainsIndex(), loadStationsIndex().catch(() => [])]);

  const exactNum: TrainTuple[] = [];
  const prefixNum: TrainTuple[] = [];
  const prefixName: TrainTuple[] = [];
  const containsOther: TrainTuple[] = [];

  for (const row of trains) {
    const num = row[0].toLowerCase();
    const name = row[1].toLowerCase();
    if (num === q) {
      exactNum.push(row);
    } else if (num.startsWith(q)) {
      prefixNum.push(row);
    } else if (name.startsWith(q)) {
      prefixName.push(row);
    } else if (num.includes(q) || name.includes(q)) {
      containsOther.push(row);
    }
  }

  const combined = [...exactNum, ...prefixNum, ...prefixName, ...containsOther].slice(0, limit);
  return combined.map(([trainNo, trainName, fromCode, toCode]) => ({
    train_no: trainNo,
    train_name: trainName,
    source: fromCode,
    source_name: lookupStationName(fromCode),
    destination: toCode,
    destination_name: lookupStationName(toCode),
  }));
}

export async function searchStationsLocal(
  query: string,
  limit = 12
): Promise<StationSearchItem[]> {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const stations = await loadStationsIndex();

  const exactCode: StationSearchItem[] = [];
  const prefixCode: StationSearchItem[] = [];
  const prefixName: StationSearchItem[] = [];
  const containsOther: StationSearchItem[] = [];

  for (const [code, name] of stations) {
    const cl = code.toLowerCase();
    const nl = name.toLowerCase();
    if (cl === q) {
      exactCode.push({ code, name });
    } else if (cl.startsWith(q)) {
      prefixCode.push({ code, name });
    } else if (nl.startsWith(q)) {
      prefixName.push({ code, name });
    } else if (cl.includes(q) || nl.includes(q)) {
      containsOther.push({ code, name });
    }
  }

  return [...exactCode, ...prefixCode, ...prefixName, ...containsOther].slice(0, limit);
}

export async function findTrainsBetween(
  fromCode: string,
  toCode: string,
  limit = 60
): Promise<TrainSearchResult[]> {
  const from = fromCode.trim().toUpperCase();
  const to = toCode.trim().toUpperCase();
  if (!from || !to || from === to) return [];

  const [trains] = await Promise.all([loadTrainsIndex(), loadStationsIndex().catch(() => [])]);
  const matches: TrainSearchResult[] = [];

  for (const [trainNo, trainName, src, dst, stops] of trains) {
    const fi = stops.indexOf(from);
    if (fi < 0) continue;
    const ti = stops.indexOf(to, fi + 1);
    if (ti < 0) continue;
    matches.push({
      train_no: trainNo,
      train_name: trainName,
      source: src,
      source_name: lookupStationName(src),
      destination: dst,
      destination_name: lookupStationName(dst),
    });
    if (matches.length >= limit) break;
  }

  return matches;
}
