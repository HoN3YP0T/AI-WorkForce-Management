// Running the day: the live control screen, replacing someone, filling a week's empty places, and
// what staff tell the office about a duty. The rules are in the database (…_operations.sql).
import type { SupabaseClient } from '@supabase/supabase-js';
import { check } from './check';

type Db = SupabaseClient;

export type ReportKind = 'late' | 'cannot_come';
export type ControlMissing = {
  duty_id: string; employee_id: string; full_name: string; phone: string; job_role: string; hotel_id: string; hotel_short: string;
  starts_at: string; ends_at: string; started: boolean; minutes_late: number;
  report: ReportKind | null; report_minutes: number | null; report_note: string | null;
  cover: { duty_id: string; full_name: string; phone: string; starts_at: string; here: boolean } | null;
  /** When the program or the office asked if they are coming, and how many free people got the shift offered. */
  asked_at: string | null; offered: number;
};
export type ControlEmpty = {
  post_id: string; work_date: string; hotel_id: string; hotel_short: string; job_role: string; department: string; starts_at: string; ends_at: string; missing: number;
};
export type ControlHour = { h: number; needed: number; planned: number; here: number | null };
export type ControlDay = { date: string; needed: number; filled: number; drafts: number; sent: number; confirmed: number };
export type ControlRoom = {
  at: string; date: string; needed: number; filled: number; on_shift: number; due_now: number; late: number; start_later: number;
  hours: ControlHour[]; missing: ControlMissing[]; empty: ControlEmpty[]; days: ControlDay[];
  blocked: { employee_id: string; full_name: string; doc_type: string; expires_on: string; first_at: string; duties: number }[];
};
export async function controlRoom(db: Db, date?: string): Promise<ControlRoom> {
  return check(await db.rpc('control_room', { p_date: date ?? null })) as ControlRoom;
}

/** Empty places of one hotel put together, the most urgent first. */
export function emptyByHotel(empty: ControlEmpty[]): { hotel_id: string; hotel_short: string; missing: number; first: ControlEmpty; list: ControlEmpty[] }[] {
  const by = new Map<string, ControlEmpty[]>();
  for (const x of empty) by.set(x.hotel_id, [...(by.get(x.hotel_id) ?? []), x]);
  return [...by.values()].map((list) => ({ hotel_id: list[0]!.hotel_id, hotel_short: list[0]!.hotel_short, missing: list.reduce((a, x) => a + x.missing, 0), first: list[0]!, list }))
    .sort((a, b) => a.first.starts_at.localeCompare(b.first.starts_at) || b.missing - a.missing);
}

export type CoverOption = { employee_id: string; staff_no: number; full_name: string; phone: string; job_role: string; week_minutes: number; times_at_hotel: number; reason: string };
/** Free people for the rest of a duty. startsAt only matters once the duty has started. */
export async function coverOptions(db: Db, dutyId: string, startsAt?: string, limit = 5): Promise<CoverOption[]> {
  return check(await db.rpc('cover_options', { p_duty: dutyId, p_starts: startsAt ?? null, p_limit: limit })) as CoverOption[];
}
export async function coverDuty(db: Db, dutyId: string, employeeId: string, startsAt?: string): Promise<string> {
  return check(await db.rpc('cover_duty', { p_duty: dutyId, p_employee: employeeId, p_starts: startsAt ?? null })) as string;
}
/** When a replacement could start: the next quarter of an hour after the travel time, never before the duty. */
export function coverStart(startsAt: string, travelMinutes = 45, now = Date.now()): string {
  const quarter = 15 * 60_000;
  return new Date(Math.max(new Date(startsAt).getTime(), Math.ceil((now + travelMinutes * 60_000) / quarter) * quarter)).toISOString();
}
/** Returns how many people were asked. */
export async function remindUnseen(db: Db, date: string): Promise<number> {
  return check(await db.rpc('remind_unseen', { p_date: date })) as number;
}

/* ---------- Fill everything ---------- */
export type FillItem = {
  post_id: string; work_date: string; hotel_id: string; hotel_short: string; job_role: string; department: string; starts_at: string; ends_at: string;
  employee_id: string; full_name: string; staff_no: number; times_at_hotel: number; week_minutes: number;
};
export type FillLeft = { post_id: string; work_date: string; hotel_id: string; hotel_short: string; job_role: string; starts_at: string; ends_at: string; missing: number };
export type FillPlan = { places: number; filled: number; items: FillItem[]; left: FillLeft[] };
export async function autoFillPlan(db: Db, from: string, to: string, hotelId?: string): Promise<FillPlan> {
  return check(await db.rpc('auto_fill_plan', { p_from: from, p_to: to, p_hotel: hotelId ?? null })) as FillPlan;
}
export type FillResult = { done: number; people: number; failed: { employee_id: string; name: string; date: string; reason: string }[] };
/** A whole week for every hotel can be thousands of duties, so they go in groups. All days of one person stay together: each person gets one alert. */
export async function autoFillApply(db: Db, items: FillItem[], send: boolean, onProgress?: (done: number) => void): Promise<FillResult> {
  const by = new Map<string, { post_id: string; work_date: string; employee_id: string }[]>();
  for (const { post_id, work_date, employee_id } of items) by.set(employee_id, [...(by.get(employee_id) ?? []), { post_id, work_date, employee_id }]);
  const groups: { post_id: string; work_date: string; employee_id: string }[][] = [[]];
  for (const mine of by.values()) {
    if (groups[groups.length - 1]!.length + mine.length > 200) groups.push([]);
    groups[groups.length - 1]!.push(...mine);
  }
  const all: FillResult = { done: 0, people: 0, failed: [] };
  let sent = 0;
  for (const p_items of groups.filter((g) => g.length)) {
    const r = check(await db.rpc('auto_fill_apply', { p_items, p_send: send })) as FillResult;
    all.done += r.done; all.people += r.people; all.failed.push(...r.failed);
    onProgress?.(sent += p_items.length);
  }
  return all;
}
/** Tell free staff with the right jobs that extra shifts are open. Returns how many were told. */
export async function offerOpenPlaces(db: Db, from: string, to: string, hotelId?: string): Promise<number> {
  return check(await db.rpc('offer_open_places', { p_from: from, p_to: to, p_hotel: hotelId ?? null })) as number;
}

/* ---------- Staff ---------- */
export type DutyReport = { duty_id: string; kind: ReportKind; minutes: number | null; note: string | null; created_at: string };
export async function myReports(db: Db, dutyIds: string[]): Promise<DutyReport[]> {
  if (!dutyIds.length) return [];
  return check(await db.from('duty_reports').select('duty_id, kind, minutes, note, created_at').in('duty_id', dutyIds)) as DutyReport[];
}
export async function reportDuty(db: Db, dutyId: string, kind: ReportKind, minutes?: number, note?: string): Promise<void> {
  check(await db.rpc('report_duty', { p_duty: dutyId, p_kind: kind, p_minutes: minutes ?? null, p_note: note || null }));
}
export async function takeBackReport(db: Db, dutyId: string): Promise<void> {
  check(await db.rpc('take_back_report', { p_duty: dutyId }));
}
export async function confirmMyDuties(db: Db): Promise<number> {
  return check(await db.rpc('confirm_my_duties')) as number;
}
