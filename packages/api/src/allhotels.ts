// Work across every hotel at once: the roster board, attendance problems, sending and signing off
// every hotel, and staff and document lists searched and paged by the database.
import type { SupabaseClient } from '@supabase/supabase-js';
import { check, fetchAll } from './check';
import type { Employee, ExpiryRow } from './types';

type Db = SupabaseClient;

/* ---------- Roster ---------- */
export type RosterBoardRow = {
  hotel_id: string; hotel_name: string; hotel_short: string; needed: number[]; missing: number[];
  drafts: number; sent: number; seen: number;
};
export async function rosterBoard(db: Db, weekStart: string): Promise<RosterBoardRow[]> {
  return check(await db.rpc('roster_board', { p_week_start: weekStart })) as RosterBoardRow[];
}
export async function sendRosterAll(db: Db, weekStart: string): Promise<{ duties: number; hotels: number; people: number }> {
  return check(await db.rpc('send_roster_all', { p_week_start: weekStart })) as { duties: number; hotels: number; people: number };
}

/* ---------- Attendance ---------- */
export type AttendanceHotel = {
  hotel_id: string; hotel_name: string; hotel_short: string; duties: number; clocked_in: number; late: number; start_later: number;
  not_arrived: number; absent: number; no_clock_out: number; signed_to: string | null;
};
export type AttendanceProblemKind = 'not_arrived' | 'no_clock_out' | 'absent' | 'late';
export type AttendanceProblem = {
  duty_id: string; employee_id: string; staff_no: number; full_name: string; phone: string; job_role: string; hotel_id: string;
  hotel_short: string; work_date: string; starts_at: string; ends_at: string; clock_in_at: string | null; clock_out_at: string | null;
  late_minutes: number; problem: AttendanceProblemKind; locked: boolean;
};
export const PROBLEM_LABELS: Record<AttendanceProblemKind, string> = {
  not_arrived: 'Not arrived', no_clock_out: 'No clock-out', absent: 'Absent', late: 'Late',
};
export async function attendanceHotels(db: Db, date: string): Promise<AttendanceHotel[]> {
  return check(await db.rpc('attendance_hotels', { p_date: date })) as AttendanceHotel[];
}
export async function attendanceProblems(db: Db, date: string): Promise<AttendanceProblem[]> {
  return check(await db.rpc('attendance_problems', { p_date: date })) as AttendanceProblem[];
}
export async function signOffAll(db: Db, to: string): Promise<{ done: number; left: { hotel_id: string; hotel: string; reason: string }[] }> {
  return check(await db.rpc('sign_off_all', { p_to: to })) as { done: number; left: { hotel_id: string; hotel: string; reason: string }[] };
}

/** Everyone who already has a duty on a day, at any hotel. */
export async function busyOn(db: Db, date: string): Promise<Set<string>> {
  const rows = await fetchAll<{ employee_id: string }>((a, b) => db.from('duties').select('employee_id').eq('work_date', date)
    .neq('status', 'cancelled').not('employee_id', 'is', null).order('id').range(a, b));
  return new Set(rows.map((r) => r.employee_id));
}

/* ---------- Staff ---------- */
export type StaffFilter = { search?: string; status?: 'active' | 'left' | 'all'; jobId?: string; hotelId?: string; freeOn?: string };
const staffArgs = (f: StaffFilter) => ({
  p_search: f.search?.trim() || null, p_status: f.status ?? 'active', p_job: f.jobId || null, p_hotel: f.hotelId || null, p_free: f.freeOn || null,
});
/** One page of staff and how many match in total. `hotelId` means "has a duty there this week", `freeOn` "can still take a normal duty that day". */
export async function staffPage(db: Db, f: StaffFilter, page = 0, size = 50): Promise<{ total: number; rows: Employee[] }> {
  return check(await db.rpc('staff_page', { ...staffArgs(f), p_limit: size, p_offset: page * size })) as { total: number; rows: Employee[] };
}
/** The ids of everyone who matches, for doing one thing to all of them. */
export async function staffIds(db: Db, f: StaffFilter): Promise<string[]> {
  return check(await db.rpc('staff_ids', staffArgs(f))) as string[];
}

/* ---------- Documents ---------- */
export type DocumentsPage = { total: number; expired: number; in_30: number; later: number; rows: ExpiryRow[] };
export async function documentsPage(db: Db, f: { days: number; search?: string; type?: string }, page = 0, size = 50): Promise<DocumentsPage> {
  return check(await db.rpc('documents_page', {
    p_days: f.days, p_search: f.search?.trim() || null, p_type: f.type || null, p_limit: size, p_offset: page * size,
  })) as DocumentsPage;
}

/* ---------- Requests ---------- */
export async function approveRequests(db: Db, items: { kind: string; id: string }[]): Promise<{ done: number; failed: { kind: string; id: string; reason: string }[] }> {
  return check(await db.rpc('approve_requests', { p_items: items.map(({ kind, id }) => ({ kind, id })) })) as {
    done: number; failed: { kind: string; id: string; reason: string }[];
  };
}
