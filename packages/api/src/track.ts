// Location during shifts: points from clock-in to clock-out, and how long location or internet was off.
import type { SupabaseClient } from '@supabase/supabase-js';
import { check } from './check';

type Db = SupabaseClient;

export type TrackPoint = {
  at: string; kind: 'location' | 'status'; lat?: number; lng?: number; acc?: number | null;
  gps: boolean; net: boolean; battery?: number | null;
  note?: 'ok' | 'gps_off' | 'permission_off' | 'tracking_stopped' | 'started' | 'stopped';
};

export type OffKind = 'gps_off' | 'no_location' | 'internet_off';
export type OffPeriod = { kind: OffKind; from: string; to: string; minutes: number; ongoing: boolean; hint: string };

export type ShiftTrack = {
  duty_id: string; employee_id: string; full_name: string; staff_no: number; phone: string | null;
  hotel_id: string; hotel_name: string; hotel_short: string; hotel_lat: number; hotel_lng: number; clock_radius_m: number;
  work_date: string; starts_at: string; ends_at: string; clock_in_at: string | null; clock_out_at: string | null;
  live: boolean; every_minutes: number; points: number;
  last: { at: string; lat: number; lng: number; accuracy_m: number | null; distance_m: number; battery_pct: number | null } | null;
  off: OffPeriod[];
  trail: { at: string; distance_m: number; online: boolean; lat: number; lng: number }[];
};

export type TrackDayRow = {
  duty_id: string; employee_id: string; full_name: string; staff_no: number; phone: string | null; hotel_id: string; hotel_short: string;
  starts_at: string; ends_at: string; clock_in_at: string; clock_out_at: string | null; live: boolean;
  last_at: string | null; last_lat: number | null; last_lng: number | null; last_distance_m: number | null; last_battery_pct: number | null;
  clock_radius_m: number; gps_off_minutes: number; no_location_minutes: number; internet_off_minutes: number; off_count: number;
  off_now: OffKind | null;
};

/** Send points saved on the phone. Throws APP_TRACK_WAIT while the clock-in has not reached the office. */
export async function trackPoints(db: Db, dutyId: string, points: TrackPoint[]): Promise<{ saved: number; given: number; stop: boolean }> {
  return check(await db.rpc('track_points', { p_duty: dutyId, p_points: points })) as { saved: number; given: number; stop: boolean };
}

export async function shiftTrack(db: Db, dutyId: string): Promise<ShiftTrack> {
  return check(await db.rpc('shift_track', { p_duty: dutyId })) as ShiftTrack;
}

/** Every clocked-in duty on a day (all hotels the login can see, or one hotel). */
export async function trackDay(db: Db, date?: string, hotelId?: string): Promise<TrackDayRow[]> {
  return check(await db.rpc('track_day', { p_date: date ?? null, p_hotel: hotelId ?? null })) as TrackDayRow[];
}

export const OFF_LABEL: Record<OffKind, string> = {
  gps_off: 'Location off',
  no_location: 'No location',
  internet_off: 'Internet off',
};

/** "12 min" or "1 h 5 min". */
function mins(n: number) {
  if (n < 60) return `${n} min`;
  const h = Math.floor(n / 60);
  const m = n % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** Off-time totals in a short line, or null when nothing was off. */
export function offLine(r: Pick<TrackDayRow, 'gps_off_minutes' | 'no_location_minutes' | 'internet_off_minutes'>): string | null {
  const parts: string[] = [];
  if (r.gps_off_minutes) parts.push(`Location off ${mins(r.gps_off_minutes)}`);
  if (r.no_location_minutes) parts.push(`No location ${mins(r.no_location_minutes)}`);
  if (r.internet_off_minutes) parts.push(`Internet off ${mins(r.internet_off_minutes)}`);
  return parts.length ? parts.join(', ') : null;
}

/** "At the hotel" (inside the clock-in distance) or "1.2 km away". */
export function placeLine(distanceM: number | null | undefined, radiusM: number): string {
  if (distanceM == null) return 'No location yet';
  if (distanceM <= radiusM) return 'At the hotel';
  return distanceM >= 1000 ? `${(distanceM / 1000).toFixed(1)} km away` : `${Math.round(distanceM)} m away`;
}

/** Map link for a point (opens Google Maps in the browser or the app). */
export function mapLink(lat: number, lng: number): string {
  return `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)},${lng.toFixed(6)}`;
}

export { mins as minutesShort };
