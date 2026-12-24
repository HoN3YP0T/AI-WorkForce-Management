// Office tools (Dec 2026): quick staffing, open shifts, copy every hotel, group messages,
// the hotel month report and changes to many staff at once.
import type { SupabaseClient } from '@supabase/supabase-js';
import { check, fetchAll } from './check';

type Db = SupabaseClient;
type Failed = { name: string; reason: string; date?: string; employee_id?: string };

/* ---------- Quick staffing ---------- */
export type QuickJob = { job_role_id: string; job_role: string; free_staff: number; empty_places: number };
export type QuickPerson = {
  employee_id: string; staff_no: number; full_name: string; week_minutes: number; times_at_hotel: number;
  reason: string; problems: { rule: string; hard: boolean; message: string }[]; blocked: boolean;
  needs_override: boolean; free_all_days: boolean;
};
export type QuickAssignResult = { done: number; failed: Failed[]; sent: boolean };

export async function quickStaffJobs(db: Db, hotelId: string, dates: string[]): Promise<QuickJob[]> {
  return check(await db.rpc('quick_staff_jobs', { p_hotel: hotelId, p_dates: dates })) as QuickJob[];
}

export async function quickStaffPeople(db: Db, p: { hotelId: string; shiftId: string; dates: string[]; jobRoleId: string; limit?: number }): Promise<QuickPerson[]> {
  return check(await db.rpc('quick_staff_people', {
    p_hotel: p.hotelId, p_shift_template: p.shiftId, p_dates: p.dates, p_job_role: p.jobRoleId, p_limit: p.limit ?? 8,
  })) as QuickPerson[];
}

export async function quickAssign(db: Db, p: { hotelId: string; shiftId: string; dates: string[]; employeeIds: string[]; send: boolean }): Promise<QuickAssignResult> {
  return check(await db.rpc('quick_assign', {
    p_hotel: p.hotelId, p_shift_template: p.shiftId, p_dates: p.dates, p_employee_ids: p.employeeIds, p_send: p.send,
  })) as QuickAssignResult;
}

/** Ticked by default: the first `count` people with no problem who are free on every day picked. */
export function autoPick(people: QuickPerson[], count: number): string[] {
  const good = people.filter((x) => !x.blocked && !x.needs_override && x.free_all_days);
  return good.slice(0, count).map((x) => x.employee_id);
}

/* ---------- Copy every hotel ---------- */
export async function copyLastWeekAll(db: Db, weekStart: string): Promise<{ copied: number; hotels: number; skipped: (Failed & { hotel: string })[] }> {
  return check(await db.rpc('copy_last_week_all', { p_week_start: weekStart })) as { copied: number; hotels: number; skipped: (Failed & { hotel: string })[] };
}

/* ---------- Open shifts ---------- */
export type ClaimStatus = 'pending' | 'approved' | 'declined' | 'cancelled';
export type OpenShift = {
  post_id: string; hotel_name: string; work_date: string; department: string; starts_at: string; ends_at: string;
  missing: number; area_note: string | null; uniform_note: string | null; my_claim: ClaimStatus | null;
};
export type ShiftClaim = {
  id: string; employee_id: string; full_name: string; staff_no: number; hotel_name: string; work_date: string;
  department: string; starts_at: string; ends_at: string; still_missing: number; problem: string | null;
  blocked: boolean; note: string | null; created_at: string;
};

export async function myOpenShifts(db: Db, days = 14): Promise<OpenShift[]> {
  return check(await db.rpc('my_open_shifts', { p_days: days })) as OpenShift[];
}
export async function myShiftClaims(db: Db): Promise<{ id: string; post_id: string; work_date: string; status: ClaimStatus }[]> {
  return check(await db.from('open_shift_claims').select('id, post_id, work_date, status').order('created_at', { ascending: false }).limit(50)) as {
    id: string; post_id: string; work_date: string; status: ClaimStatus;
  }[];
}
export async function claimOpenShift(db: Db, postId: string, date: string, note?: string): Promise<string> {
  return check(await db.rpc('claim_open_shift', { p_post: postId, p_date: date, p_note: note ?? null })) as string;
}
export async function cancelShiftClaim(db: Db, id: string) {
  check(await db.rpc('cancel_open_shift_claim', { p_id: id }));
}
export async function shiftClaimsWaiting(db: Db): Promise<ShiftClaim[]> {
  return check(await db.rpc('open_shift_claims_waiting')) as ShiftClaim[];
}
export async function decideShiftClaim(db: Db, id: string, approve: boolean, note?: string): Promise<{ status: string; others_declined?: number }> {
  return check(await db.rpc('decide_open_shift', { p_id: id, p_approve: approve, p_note: note ?? null })) as { status: string; others_declined?: number };
}

/* ---------- Group messages ---------- */
export type GroupMessage = { id: string; title: string; body: string; staff_count: number; reached_count: number; created_at: string };
export async function messageStaff(db: Db, employeeIds: string[], title: string, body: string): Promise<{ staff: number; reached: number }> {
  return check(await db.rpc('message_staff', { p_employee_ids: employeeIds, p_title: title, p_body: body })) as { staff: number; reached: number };
}
export async function listGroupMessages(db: Db): Promise<GroupMessage[]> {
  return check(await db.from('group_messages').select('*').order('created_at', { ascending: false }).limit(30)) as GroupMessage[];
}
/** Staff with a duty at a hotel between two dates (for "everyone at this hotel this week"). */
export async function staffAtHotel(db: Db, hotelId: string, from: string, to: string): Promise<string[]> {
  const rows = await fetchAll<{ employee_id: string }>((a, b) => db.from('duties').select('employee_id').eq('hotel_id', hotelId)
    .neq('status', 'cancelled').gte('work_date', from).lte('work_date', to).not('employee_id', 'is', null).order('id').range(a, b));
  return [...new Set(rows.map((r) => r.employee_id))];
}

/* ---------- Hotel month report ---------- */
export type HotelMonthRow = {
  employee_id: string; staff_no: number; full_name: string; job_role: string; duties: number; days_worked: number;
  worked_minutes: number; overtime_minutes: number; late_count: number; late_minutes: number; missed: number;
};
export async function hotelMonthReport(db: Db, hotelId: string, month: string): Promise<HotelMonthRow[]> {
  return check(await db.rpc('hotel_month_report', { p_hotel: hotelId, p_month: month })) as HotelMonthRow[];
}
const hrs = (m: number) => (m / 60).toFixed(2);
/** The report as CSV, which Excel opens. */
export function hotelMonthCsv(rows: HotelMonthRow[], hotel: string, month: string): string {
  const q = (s: string | number) => `"${String(s).replace(/"/g, '""')}"`;
  const head = ['Staff no', 'Name', 'Job', 'Duties', 'Days worked', 'Hours worked', 'Overtime hours', 'Times late', 'Minutes late', 'Missed'];
  const lines = [[`${hotel} ${month}`], head, ...rows.map((r) => [r.staff_no, r.full_name, r.job_role, r.duties, r.days_worked,
    hrs(r.worked_minutes), hrs(r.overtime_minutes), r.late_count, r.late_minutes, r.missed])];
  const t = rows.reduce((a, r) => ({ d: a.d + r.duties, w: a.w + r.days_worked, m: a.m + r.worked_minutes, o: a.o + r.overtime_minutes }), { d: 0, w: 0, m: 0, o: 0 });
  lines.push(['', 'Total', '', t.d, t.w, hrs(t.m), hrs(t.o), '', '', '']);
  return lines.map((l) => l.map(q).join(',')).join('\r\n');
}

/* ---------- Changes to many staff ---------- */
export type BulkChange =
  | { action: 'job_role'; value: { job_role_id: string } }
  | { action: 'mark_left'; value: { left_on: string; reason?: string } }
  | { action: 'pay_rise'; value: { from: string; percent?: number; amount_fils?: number } };
export async function bulkStaffChange(db: Db, employeeIds: string[], change: BulkChange): Promise<{ done: number; failed: Failed[] }> {
  return check(await db.rpc('bulk_staff_change', { p_employee_ids: employeeIds, p_action: change.action, p_value: change.value })) as { done: number; failed: Failed[] };
}
