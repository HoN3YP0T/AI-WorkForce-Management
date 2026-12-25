// Phase 2 (Work): hotels, posts, roster, duties, attendance, Today.
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  type DutyInput, type HotelInput, type PostInput, type ShiftInput, type ShiftKind,
  addDays, dubaiMoment,
} from '@workforce/validation';
import { check, fetchAll } from './check';

type Db = SupabaseClient;

export type Hotel = {
  id: string; name: string; short_name: string; address: string | null; lat: number; lng: number;
  clock_radius_m: number; contact_name: string | null; contact_phone: string | null; active: boolean;
  /** The same places every week. Otherwise only the days picked in the weekly schedule. */
  fixed_week: boolean;
};
export type ShiftTemplate = {
  id: string; hotel_id: string | null; name: string; kind: ShiftKind; start_time: string; end_time: string;
  break_minutes: number; active: boolean;
};
export type HotelPost = {
  id: string; hotel_id: string; department: string; job_role_id: string; shift_template_id: string; count_needed: number;
  required_skill_ids: string[]; language_ids: string[]; is_outdoor: boolean; weekdays: number[];
  area_note: string | null; uniform_note: string | null; valid_from: string; valid_to: string | null;
  job_roles?: { name: string } | null; shift_templates?: ShiftTemplate | null;
};
export type DutyStatus = 'draft' | 'sent' | 'seen' | 'cancelled';
export type Duty = {
  id: string; employee_id: string | null; hotel_id: string; post_id: string | null; work_date: string;
  starts_at: string; ends_at: string; break_minutes: number; department: string | null; shift_kind: ShiftKind;
  is_outdoor: boolean; area_note: string | null; pickup_time: string | null; pickup_place: string | null;
  supervisor_employee_id: string | null; uniform_note: string | null; status: DutyStatus; sent_at: string | null;
  seen_at: string | null; override_reason: string | null;
  employees?: { full_name: string; staff_no: number; job_role_id: string; job_roles?: { name: string } | null } | null;
  hotels?: { name: string; short_name: string } | null;
};
export type OpenPost = {
  hotel_id: string; hotel_name: string; hotel_short: string; post_id: string; work_date: string; department: string;
  job_role_id: string; job_role: string; shift_kind: ShiftKind; starts_at: string; ends_at: string; break_minutes: number;
  is_outdoor: boolean; required_skill_ids: string[]; language_ids: string[]; area_note: string | null;
  uniform_note: string | null; needed: number; filled: number; missing: number;
};
export type Suggestion = {
  employee_id: string; staff_no: number; full_name: string; job_role: string; week_minutes: number; times_at_hotel: number;
  has_skills: boolean; off_that_day: boolean; reason: string;
  problems: { rule: string; hard: boolean; message: string }[]; blocked: boolean; needs_override: boolean;
};
export type HotelToday = {
  hotel_id: string; hotel_name: string; hotel_short: string; posts_needed: number; posts_filled: number;
  clocked_in: number; start_later: number; not_arrived: number; month_minutes: number;
};
export type TodayTotals = { date: string; staff_off: number; salary_due_on: string; salary_through: string; days_to_salary: number };
export type NotArrived = {
  duty_id: string; employee_id: string; full_name: string; phone: string; hotel_id: string; hotel_short: string;
  starts_at: string; minutes_late: number;
};
export type AttendanceRecord = {
  id: string; duty_id: string; employee_id: string; hotel_id: string; work_date: string;
  clock_in_at: string | null; clock_out_at: string | null; clock_in_offline: boolean; clock_out_offline: boolean;
  worked_minutes: number | null; break_minutes: number | null; overtime_minutes: number | null;
  state: 'on_time' | 'late' | 'not_arrived' | 'absent' | 'off' | 'leave' | 'sick'; late_minutes: number; corrected: boolean;
};
export type AttendanceCorrection = {
  id: string; duty_id: string; field: 'clock_in_at' | 'clock_out_at'; old_value: string | null; new_value: string;
  reason: string; created_at: string;
};
export type Signoff = { id: string; hotel_id: string; from_date: string; to_date: string; signed_at: string; note: string | null };
export type MyDuty = {
  id: string; work_date: string; starts_at: string; ends_at: string; break_minutes: number; status: DutyStatus;
  hotel_id: string; hotel_name: string; hotel_short: string; hotel_address: string | null; hotel_lat: number; hotel_lng: number;
  clock_radius_m: number; department: string; job_role: string; area_note: string | null; pickup_time: string | null;
  pickup_place: string | null; supervisor_name: string | null; uniform_note: string | null; shift_kind: ShiftKind;
  is_new_hotel: boolean; change_summary: string | null; clock_in_at: string | null; clock_out_at: string | null;
};
export type Notification = {
  id: string; kind: string; title: string; body: string; payload: Record<string, unknown>; created_at: string; read_at: string | null;
};

/* ---------- Hotels, shifts, posts ---------- */

export async function listHotels(db: Db, opts: { activeOnly?: boolean } = {}): Promise<Hotel[]> {
  let q = db.from('hotels').select('*').order('name');
  if (opts.activeOnly) q = q.eq('active', true);
  return check(await q) as Hotel[];
}

export async function getHotel(db: Db, id: string): Promise<Hotel | null> {
  return check(await db.from('hotels').select('*').eq('id', id).maybeSingle()) as Hotel | null;
}

export async function saveHotel(db: Db, input: HotelInput, id?: string): Promise<string> {
  const row = { ...input, address: input.address ?? null, contact_name: input.contact_name ?? null, contact_phone: input.contact_phone ?? null };
  if (id) {
    check(await db.from('hotels').update(row).eq('id', id));
    return id;
  }
  // A new hotel has no fixed week: its days are picked in the weekly schedule.
  return (check(await db.from('hotels').insert({ ...row, fixed_week: false }).select('id').single()) as { id: string }).id;
}

export async function setHotelActive(db: Db, id: string, active: boolean) {
  check(await db.from('hotels').update({ active }).eq('id', id));
}

export async function listShifts(db: Db): Promise<ShiftTemplate[]> {
  return check(await db.from('shift_templates').select('*').eq('active', true).order('start_time')) as ShiftTemplate[];
}

export async function saveShift(db: Db, input: ShiftInput, id?: string) {
  if (id) check(await db.from('shift_templates').update(input).eq('id', id));
  else check(await db.from('shift_templates').insert(input));
}

export async function listPosts(db: Db, hotelId: string): Promise<HotelPost[]> {
  return check(
    await db.from('hotel_posts').select('*, job_roles(name), shift_templates(*)').eq('hotel_id', hotelId)
      .or(`valid_to.is.null,valid_to.gte.${new Date().toISOString().slice(0, 10)}`).order('department'),
  ) as HotelPost[];
}

export async function savePost(db: Db, hotelId: string, input: PostInput, id?: string) {
  const row = { ...input, hotel_id: hotelId, area_note: input.area_note ?? null, uniform_note: input.uniform_note ?? null, week_counts: null };
  if (id) check(await db.from('hotel_posts').update(row).eq('id', id));
  else check(await db.from('hotel_posts').insert(row));
}

/** A post is ended, not deleted, so old duties keep their link. */
export async function endPost(db: Db, id: string, lastDay: string) {
  check(await db.from('hotel_posts').update({ valid_to: lastDay }).eq('id', id));
}

export async function listSupervisorHotels(db: Db): Promise<{ profile_id: string; hotel_id: string }[]> {
  return check(await db.from('supervisor_hotels').select('profile_id, hotel_id')) as { profile_id: string; hotel_id: string }[];
}

export async function setSupervisor(db: Db, profileId: string, hotelId: string, on: boolean) {
  if (on) check(await db.from('supervisor_hotels').upsert({ profile_id: profileId, hotel_id: hotelId }));
  else check(await db.from('supervisor_hotels').delete().eq('profile_id', profileId).eq('hotel_id', hotelId));
}

/* ---------- Roster and duties ---------- */

const DUTY_SELECT = '*, employees!duties_employee_id_fkey(full_name, staff_no, job_role_id, job_roles(name)), hotels(name, short_name)';

/** Every duty in a week for the people who work at this hotel that week, so other hotels show too. */
export async function weekRoster(db: Db, hotelId: string, weekStart: string): Promise<{ here: Duty[]; elsewhere: Duty[] }> {
  const to = addDays(weekStart, 6);
  const here = await fetchAll<Duty>((a, b) => db.from('duties').select(DUTY_SELECT).eq('hotel_id', hotelId).neq('status', 'cancelled')
    .gte('work_date', weekStart).lte('work_date', to).order('starts_at').order('id').range(a, b));
  const ids = [...new Set(here.map((d) => d.employee_id).filter((x): x is string => !!x))];
  const elsewhere = ids.length
    ? (check(
        await db.from('duties').select(DUTY_SELECT).in('employee_id', ids).neq('hotel_id', hotelId).neq('status', 'cancelled')
          .gte('work_date', weekStart).lte('work_date', to),
      ) as Duty[])
    : [];
  return { here, elsewhere };
}

export async function employeeWeekDuties(db: Db, employeeId: string, weekStart: string): Promise<Duty[]> {
  return check(
    await db.from('duties').select(DUTY_SELECT).eq('employee_id', employeeId).neq('status', 'cancelled')
      .gte('work_date', weekStart).lte('work_date', addDays(weekStart, 6)).order('starts_at'),
  ) as Duty[];
}

export async function openPosts(db: Db, from: string, to: string, hotelId?: string): Promise<OpenPost[]> {
  return check(await db.rpc('open_posts', { p_from: from, p_to: to, p_hotel: hotelId ?? null })) as OpenPost[];
}

export async function fillSuggestions(
  db: Db,
  p: { hotelId: string; startsAt: string; endsAt: string; breakMinutes: number; jobRoleId?: string | null; skillIds?: string[]; languageIds?: string[]; outdoor?: boolean },
): Promise<Suggestion[]> {
  return check(
    await db.rpc('fill_suggestions', {
      p_hotel: p.hotelId, p_starts: p.startsAt, p_ends: p.endsAt, p_break: p.breakMinutes, p_job_role: p.jobRoleId ?? null,
      p_skill_ids: p.skillIds ?? [], p_language_ids: p.languageIds ?? [], p_is_outdoor: p.outdoor ?? false, p_limit: 15,
    }),
  ) as Suggestion[];
}

/** Start and end moments for a date and clock times; an end before the start is the next day. */
export function dutyTimes(date: string, start: string, end: string): { starts_at: string; ends_at: string } {
  return { starts_at: dubaiMoment(date, start), ends_at: dubaiMoment(end <= start ? addDays(date, 1) : date, end) };
}

export async function createDuty(db: Db, input: DutyInput, opts: { send?: boolean } = {}): Promise<string> {
  const { date, start_time, end_time, ...rest } = input;
  const row = { ...rest, ...dutyTimes(date, start_time, end_time), status: opts.send ? 'sent' : 'draft', work_date: date };
  return (check(await db.from('duties').insert(row).select('id').single()) as { id: string }).id;
}

/** Fill an open post for one day. */
export async function fillPost(db: Db, post: OpenPost, employeeId: string, opts: { send?: boolean; overrideReason?: string } = {}) {
  return check(
    await db.from('duties').insert({
      employee_id: employeeId, hotel_id: post.hotel_id, post_id: post.post_id, starts_at: post.starts_at, ends_at: post.ends_at,
      work_date: post.work_date, break_minutes: post.break_minutes, department: post.department, shift_kind: post.shift_kind,
      is_outdoor: post.is_outdoor, area_note: post.area_note, uniform_note: post.uniform_note,
      status: opts.send ? 'sent' : 'draft', override_reason: opts.overrideReason ?? null,
    }).select('id').single(),
  ) as { id: string };
}

/** The people who have no login yet. They have the duty, but no alert can reach them. */
export async function withoutLogin(db: Db, employeeIds: string[]): Promise<string[]> {
  return check(await db.rpc('without_login', { p_employees: employeeIds })) as string[];
}

/** What to say after one person was given a duty. */
export async function dutyTold(db: Db, person: { id: string; name: string }): Promise<string> {
  const none = await withoutLogin(db, [person.id]).catch(() => []);
  return none.length ? `${person.name} has the duty, but has no login yet, so no alert reached them. Please tell them yourself.`
    : `${person.name} has the duty and gets an alert to confirm it.`;
}

/** What to say after a sent duty went from one person to another. */
export async function dutyMoved(db: Db, to: { id: string; name: string }, from: string): Promise<string> {
  const none = await withoutLogin(db, [to.id]).catch(() => []);
  return `${to.name} replaces ${from}. ${none.length ? `${to.name} has no login yet, so please tell them yourself.` : 'Both are told.'}`;
}

export async function updateDuty(db: Db, id: string, change: Partial<Duty> & { override_reason?: string | null }) {
  const { employees: _e, hotels: _h, ...row } = change as Duty;
  check(await db.from('duties').update(row).eq('id', id));
}

export async function getDuty(db: Db, id: string): Promise<Duty | null> {
  return check(await db.from('duties').select(DUTY_SELECT).eq('id', id).maybeSingle()) as Duty | null;
}

/** Drafts are removed; sent duties are cancelled so staff are told. */
export async function removeDuty(db: Db, duty: Pick<Duty, 'id' | 'status'>) {
  if (duty.status === 'draft') check(await db.from('duties').delete().eq('id', duty.id));
  else check(await db.from('duties').update({ status: 'cancelled' }).eq('id', duty.id));
}

export async function sendRoster(db: Db, hotelId: string, weekStart: string): Promise<number> {
  return check(await db.rpc('send_roster', { p_hotel: hotelId, p_week_start: weekStart })) as number;
}

export async function copyLastWeek(db: Db, hotelId: string, weekStart: string): Promise<{ copied: number; skipped: { name: string; date: string; reason: string }[] }> {
  return check(await db.rpc('copy_last_week', { p_hotel: hotelId, p_week_start: weekStart })) as {
    copied: number; skipped: { name: string; date: string; reason: string }[];
  };
}

/* ---------- Today ---------- */

export async function todayByHotel(db: Db, date?: string): Promise<HotelToday[]> {
  return check(await db.rpc('today_by_hotel', { p_date: date ?? null })) as HotelToday[];
}

export async function todayTotals(db: Db, date?: string): Promise<TodayTotals> {
  return check(await db.rpc('today_totals', { p_date: date ?? null })) as TodayTotals;
}

export async function notArrived(db: Db, date?: string): Promise<NotArrived[]> {
  return check(await db.rpc('not_arrived', { p_date: date ?? null })) as NotArrived[];
}

/* ---------- Attendance (office) ---------- */

export type AttendanceRow = {
  duty_id: string; employee_id: string; staff_no: number; full_name: string; job_role: string; work_date: string;
  starts_at: string; ends_at: string; break_minutes: number; record_id: string | null; clock_in_at: string | null;
  clock_out_at: string | null; clock_in_offline: boolean | null; clock_out_offline: boolean | null; worked_minutes: number | null;
  overtime_minutes: number | null; state: AttendanceRecord['state'] | null; late_minutes: number | null; corrected: boolean | null;
};

/** One hotel's attendance for a day, with names (works for hotel supervisors too). */
export async function attendanceDay(db: Db, hotelId: string, date: string): Promise<AttendanceRow[]> {
  return check(await db.rpc('attendance_day', { p_hotel: hotelId, p_date: date })) as AttendanceRow[];
}

export async function attendanceRange(db: Db, from: string, to: string, hotelId?: string): Promise<{ duties: Duty[]; records: AttendanceRecord[] }> {
  const [duties, records] = await Promise.all([
    fetchAll<Duty>((a, b) => {
      let q = db.from('duties').select(DUTY_SELECT).gte('work_date', from).lte('work_date', to).in('status', ['sent', 'seen'])
        .not('employee_id', 'is', null).order('starts_at').order('id');
      if (hotelId) q = q.eq('hotel_id', hotelId);
      return q.range(a, b);
    }),
    fetchAll<AttendanceRecord>((a, b) => {
      let q = db.from('attendance_records').select('*').gte('work_date', from).lte('work_date', to).order('id');
      if (hotelId) q = q.eq('hotel_id', hotelId);
      return q.range(a, b);
    }),
  ]);
  return { duties, records };
}

export async function listCorrections(db: Db, dutyIds: string[]): Promise<AttendanceCorrection[]> {
  if (!dutyIds.length) return [];
  return check(await db.from('attendance_corrections').select('*').in('duty_id', dutyIds).order('created_at')) as AttendanceCorrection[];
}

export async function correctAttendance(db: Db, dutyId: string, field: 'clock_in_at' | 'clock_out_at', at: string, reason: string) {
  check(await db.rpc('correct_attendance', { p_duty: dutyId, p_field: field, p_new: at, p_reason: reason }));
}

export async function listSignoffs(db: Db, hotelId: string): Promise<Signoff[]> {
  return check(await db.from('attendance_signoffs').select('*').eq('hotel_id', hotelId).order('to_date', { ascending: false }).limit(10)) as Signoff[];
}

export async function signOff(db: Db, hotelId: string, to: string, note?: string): Promise<{ from: string; to: string }> {
  return check(await db.rpc('sign_off_attendance', { p_hotel: hotelId, p_to: to, p_note: note ?? null })) as { from: string; to: string };
}

/** Short-lived link to a clock-in selfie (5 minutes). */
export async function selfieLink(db: Db, path: string): Promise<string> {
  const { data, error } = await db.storage.from('attendance-selfies').createSignedUrl(path, 300);
  if (error) throw new Error(error.message);
  return data.signedUrl;
}

export async function punchesFor(db: Db, dutyId: string): Promise<{ kind: string; punched_at: string; distance_m: number; offline: boolean; selfie_path: string }[]> {
  return check(await db.from('attendance_events').select('kind, punched_at, distance_m, offline, selfie_path').eq('duty_id', dutyId).order('punched_at')) as {
    kind: string; punched_at: string; distance_m: number; offline: boolean; selfie_path: string;
  }[];
}

/* ---------- Employee app ---------- */

export async function myDuties(db: Db, from: string, to: string): Promise<MyDuty[]> {
  return check(await db.rpc('my_duties', { p_from: from, p_to: to })) as MyDuty[];
}

export async function markDutySeen(db: Db, dutyId: string) {
  check(await db.rpc('mark_duty_seen', { p_duty: dutyId }));
}

export async function myDutyChanges(db: Db, limit = 5): Promise<{ duty_id: string; summary: string; created_at: string; seen_at: string | null }[]> {
  return check(await db.rpc('my_duty_changes', { p_limit: limit })) as { duty_id: string; summary: string; created_at: string; seen_at: string | null }[];
}

export type Punch = {
  dutyId: string; kind: 'clock_in' | 'clock_out'; deviceTime: string; lat: number; lng: number; accuracy: number | null;
  selfiePath: string; offline: boolean; deviceId?: string | null; clientRef: string;
};

export async function clockPunch(db: Db, p: Punch): Promise<{ ok: boolean; at: string; distance_m: number; state?: string; late_minutes?: number; repeat?: boolean }> {
  return check(
    await db.rpc('clock_punch', {
      p_duty: p.dutyId, p_kind: p.kind, p_device_time: p.deviceTime, p_lat: p.lat, p_lng: p.lng, p_accuracy_m: p.accuracy,
      p_selfie_path: p.selfiePath, p_offline: p.offline, p_device_id: p.deviceId ?? null, p_client_ref: p.clientRef,
    }),
  ) as { ok: boolean; at: string; distance_m: number; state?: string; late_minutes?: number; repeat?: boolean };
}

/** Upload a selfie to the private bucket under the employee's own folder. Returns its path. */
export async function uploadSelfie(db: Db, employeeId: string, name: string, body: ArrayBuffer | Blob): Promise<string> {
  const path = `${employeeId}/${name}`;
  const { error } = await db.storage.from('attendance-selfies').upload(path, body, { contentType: 'image/jpeg', upsert: false });
  if (error && !/exists/i.test(error.message)) throw new Error(error.message);
  return path;
}

/** Days with a clock-in this month (for "Days worked"). */
export async function myDaysWorked(db: Db, employeeId: string, monthStart: string, today: string): Promise<{ worked: number; planned: number }> {
  const recs = check(
    await db.from('attendance_records').select('work_date, clock_in_at').eq('employee_id', employeeId).gte('work_date', monthStart).lte('work_date', today),
  ) as { work_date: string; clock_in_at: string | null }[];
  const planned = check(await db.rpc('my_duties', { p_from: monthStart, p_to: addDays(monthStart, 40) })) as MyDuty[];
  const month = monthStart.slice(0, 7);
  return {
    worked: new Set(recs.filter((r) => r.clock_in_at).map((r) => r.work_date)).size,
    planned: new Set(planned.filter((d) => d.work_date.startsWith(month)).map((d) => d.work_date)).size,
  };
}

/* ---------- Notifications ---------- */

export async function listNotifications(db: Db, limit = 30): Promise<Notification[]> {
  return check(await db.from('notifications').select('*').order('created_at', { ascending: false }).limit(limit)) as Notification[];
}

export async function markNotificationsRead(db: Db, ids: string[]) {
  if (!ids.length) return;
  check(await db.from('notifications').update({ read_at: new Date().toISOString() }).in('id', ids));
}

export type Skill = { id: string; name: string; kind: 'skill' | 'language' };
export async function listSkills(db: Db): Promise<Skill[]> {
  return check(await db.from('skills').select('id, name, kind').order('kind').order('name')) as Skill[];
}

/* ---------- Alerts on this phone ---------- */

/** This phone rings for the person who is signed in on it. */
export async function savePushToken(db: Db, app: 'employee' | 'admin', token: string, device?: string | null) {
  check(await db.rpc('save_push_token', { p_app: app, p_token: token, p_device: device ?? null }));
}

export async function dropPushToken(db: Db, token: string) {
  check(await db.rpc('drop_push_token', { p_token: token }));
}
