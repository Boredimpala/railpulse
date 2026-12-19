export interface TrainSearchResult {
  train_no: string;
  train_name: string;
  type?: string | null;
  source: string;
  source_name: string;
  destination: string;
  destination_name: string;
}

export interface SearchResponse {
  query: string;
  count: number;
  source: string;
  results: TrainSearchResult[];
  cached: boolean;
  cache_ttl_remaining: number;
  offline?: boolean;
  synced_at?: number;
}

export interface LiveStation {
  sr: number;
  station_code: string;
  station_name: string;
  distance_km: number;
  scheduled_arr: string | null;
  scheduled_dep: string | null;
  expected_arr: string | null;
  expected_dep: string | null;
  actual_arr: string | null;
  actual_dep: string | null;
  arr_delay_min: number | null;
  dep_delay_min: number | null;
  delay_min: number | null;
  has_arrived: boolean;
  has_departed: boolean;
  platform: string | null;
  is_source: boolean;
  is_destination: boolean;
  eta_unavailable: boolean;
}

export interface LiveTrainResponse {
  train_no: string;
  train_name: string;
  run_date: string;
  ntes_date?: string;
  provider: string;
  source: string;
  source_name: string;
  destination: string;
  destination_name: string;
  status: "scheduled" | "live" | "completed" | "unknown";
  is_arrived_destination: boolean;
  delay_min: number;
  total_distance_km: number;
  distance_covered_km: number;
  current_position: string;
  last_station_code: string | null;
  last_station_name: string | null;
  next_station_code: string | null;
  next_station_name: string | null;
  next_stop_code: string | null;
  next_stop_name: string | null;
  last_updated: string | null;
  last_updated_full: string | null;
  alert_msg: string | null;
  coach_position: string[];
  stations_passed_logged: number;
  stations: LiveStation[];
  cached: boolean;
  cache_ttl_remaining: number;
  offline?: boolean;
  synced_at?: number;
}

export interface StationArrivalRecord {
  train_no: string;
  run_date: string;
  station_code: string;
  station_name: string;
  scheduled_arr: string | null;
  actual_arr: string | null;
  delay_min: number | null;
  platform: string | null;
}

export interface StationHistoryResponse {
  train_no: string;
  station_code: string;
  station_name: string | null;
  total_runs: number;
  avg_delay_min: number | null;
  on_time_pct: number | null;
  on_time_threshold_min: number;
  arrivals: StationArrivalRecord[];
}

export interface CoachInfo {
  coach: string;
  class_code: string;
  position_from_engine: number;
  vacant_berths: number | null;
}

export interface BerthSegment {
  from_code: string;
  from_name: string;
  to_code: string;
  to_name: string;
  occupied: boolean;
  quota: string | null;
  split_no: number | null;
}

export interface BerthInfo {
  berth_no: number;
  berth_type: string;
  berth_code_raw: string | null;
  cabin: string | null;
  enabled: boolean;
  from_code: string | null;
  to_code: string | null;
  has_vacant_segment: boolean;
  segments: BerthSegment[];
}

export interface SeatChartResponse {
  train_no: string;
  train_name: string | null;
  run_date: string;
  chart_date?: string | null;
  retried_previous_date?: boolean;
  origin_departure_time?: string | null;
  train_start_date?: string;
  source?: string;
  source_name?: string;
  destination?: string;
  destination_name?: string;
  boarding_station: string;
  remote_station?: string;
  next_remote_station?: string | null;
  chart_ready: boolean;
  message: string | null;
  upstream_status?: string | null;
  chart_one_date: string | null;
  chart_two_date: string | null;
  requested_coach: string | null;
  selected_coach: string | null;
  selected_class: string | null;
  total_berths?: number;
  berths_with_vacancy?: number;
  coaches: CoachInfo[];
  berths: BerthInfo[];
  vacant_berth_summary: {
    chart_type: number | null;
    class_code: string;
    coach_vacant_berths?: number;
    vacant_segments_in_coach: number;
  } | null;
  provider: string;
  cached: boolean;
  cache_ttl_remaining: number;
  offline?: boolean;
  synced_at?: number;
}

export interface RecentTrain {
  train_no: string;
  train_name: string;
  source: string;
  destination: string;
  last_viewed: number;
}

export interface ClassVacancy {
  class_code: string;
  vacant: number;
}

export interface ClassAvailabilityResponse {
  train_no: string;
  run_date: string;
  chart_ready: boolean;
  chart_date: string | null;
  classes: ClassVacancy[];
  total_vacant: number | null;
}

export interface TrainsBetweenItem {
  train_no: string;
  train_name: string;
  source: string;
  source_name: string;
  destination: string;
  destination_name: string;
  from_code: string;
  from_name: string;
  to_code: string;
  to_name: string;
  dep_time: string;
  arr_time: string;
  travel_time: string;
  day_of_run: string;
  train_type: string;
  train_type_desc: string;
  classes: string[];
  is_unreserved: boolean;
}

export type PreChartStatusKind = "avl" | "rac" | "wl" | "regret" | "unknown";

export interface PreChartClassEntry {
  class_code: string;
  status_kind: PreChartStatusKind;
  display: string;
  vacant_count?: number;
}

export interface PreChartTrainAvailability {
  train_no: string;
  classes: PreChartClassEntry[];
  overall: "green" | "amber" | "red" | "gray";
}

export interface WakeAlarm {
  id: number;
  trainNo: string;
  trainName: string;
  runDate: string;
  stationCode: string;
  stationName: string;
  leadMinutes: number;
  etaClock: string;
  alarmAtMs: number;
  alarmClock: string;
}

export type NavTab = "track" | "seats" | "recent";
