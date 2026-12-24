// Staff extras: hours, letters, notice board, housing and transport, thank-you notes, record and gratuity.
// The database decides who may read or change each one.
import type { SupabaseClient } from '@supabase/supabase-js';
import { check } from './check';

type Db = SupabaseClient;

export type MyAttendance = {
  id: string; work_date: string; clock_in_at: string | null; clock_out_at: string | null; worked_minutes: number | null;
  overtime_minutes: number | null; late_minutes: number; state: 'on_time' | 'late' | 'not_arrived' | 'absent' | 'off' | 'leave' | 'sick';
  hotels?: { short_name: string } | null;
};
export type LetterKind = 'salary_certificate' | 'noc' | 'experience' | 'other';
export type LetterRequest = {
  id: string; employee_id: string; kind: LetterKind; purpose: string; status: 'requested' | 'ready' | 'declined';
  office_note: string | null; file_path: string | null; created_at: string; done_at: string | null;
  employees?: { full_name: string; staff_no: number } | null;
};
export type Notice = { id: string; title: string; body: string; until_date: string | null; created_at: string };
export type Housing = {
  employee_id: string; building: string | null; room: string | null; area: string | null;
  pickup_place: string | null; pickup_time: string | null; note: string | null;
};
export type Commendation = { id: string; on_date: string; note: string; hotels?: { short_name: string } | null };
export type RecordItem = { id: string; on_date: string; text: string; amount_fils?: number };
export type Gratuity = {
  joined_on: string; to_date: string; years: number; basic_fils: number; daily_fils: number; days: number;
  eligible: boolean; estimate_fils: number; earned_so_far_fils: number;
  rule: { min_years: number; first_years: number; days_first: number; days_after: number; max_years_pay: number };
};

export const LETTER_LABELS: Record<LetterKind, string> = {
  salary_certificate: 'Salary certificate', noc: 'NOC (no objection certificate)', experience: 'Experience letter', other: 'Other letter',
};
export const STATE_LABELS: Record<MyAttendance['state'], string> = {
  on_time: 'On time', late: 'Late', not_arrived: 'Not arrived', absent: 'Absent', off: 'Day off', leave: 'Leave', sick: 'Sick',
};

/** The person's own clock-in records between two days. */
export async function myAttendance(db: Db, from: string, to: string): Promise<MyAttendance[]> {
  return check(await db.from('attendance_records')
    .select('id, work_date, clock_in_at, clock_out_at, worked_minutes, overtime_minutes, late_minutes, state, hotels(short_name)')
    .gte('work_date', from).lte('work_date', to).order('work_date', { ascending: false })) as unknown as MyAttendance[];
}

/* Letters */
export async function myLetters(db: Db): Promise<LetterRequest[]> {
  return check(await db.from('letter_requests').select('*').order('created_at', { ascending: false })) as LetterRequest[];
}
export async function askLetter(db: Db, kind: LetterKind, purpose: string): Promise<string> {
  return check(await db.rpc('ask_letter', { p_kind: kind, p_purpose: purpose })) as string;
}
export async function listLetters(db: Db): Promise<LetterRequest[]> {
  return check(await db.from('letter_requests').select('*, employees(full_name, staff_no)')
    .order('status').order('created_at', { ascending: false }).limit(200)) as LetterRequest[];
}
export async function answerLetter(db: Db, id: string, status: 'ready' | 'declined', note?: string, filePath?: string) {
  check(await db.rpc('answer_letter', { p_id: id, p_status: status, p_note: note ?? null, p_file: filePath ?? null }));
}
/** Saves a letter file where only the person and the office can open it. */
export async function uploadLetterFile(db: Db, employeeId: string, name: string, body: ArrayBuffer | Blob, contentType: string): Promise<string> {
  const path = `${employeeId}/letters/${Date.now()}-${name.replace(/[^\w.-]/g, '_')}`;
  const up = await db.storage.from('staff-documents').upload(path, body, { contentType });
  if (up.error) throw new Error(up.error.message);
  return path;
}

/* Notice board */
export async function listNotices(db: Db): Promise<Notice[]> {
  return check(await db.from('notices').select('id, title, body, until_date, created_at').order('created_at', { ascending: false }).limit(50)) as Notice[];
}
export async function postNotice(db: Db, title: string, body: string, untilDate?: string | null) {
  check(await db.from('notices').insert({ title, body, until_date: untilDate || null }));
}
export async function removeNotice(db: Db, id: string) {
  check(await db.from('notices').delete().eq('id', id));
}

/* Housing and transport */
export async function getHousing(db: Db, employeeId: string): Promise<Housing | null> {
  return check(await db.from('employee_housing').select('*').eq('employee_id', employeeId).maybeSingle()) as Housing | null;
}
export async function saveHousing(db: Db, employeeId: string, h: Omit<Housing, 'employee_id'>) {
  const clean = Object.fromEntries(Object.entries(h).map(([k, v]) => [k, typeof v === 'string' && v.trim() ? v.trim() : null]));
  check(await db.from('employee_housing').upsert({ employee_id: employeeId, ...clean }));
}

/* Thank-you notes and record */
export async function listCommendations(db: Db, employeeId: string): Promise<Commendation[]> {
  return check(await db.from('commendations').select('id, on_date, note, hotels(short_name)').eq('employee_id', employeeId)
    .order('on_date', { ascending: false })) as unknown as Commendation[];
}
export async function addCommendation(db: Db, employeeId: string, note: string, hotelId?: string | null) {
  check(await db.from('commendations').insert({ employee_id: employeeId, note, hotel_id: hotelId || null }));
}
export async function myRecord(db: Db, employeeId: string): Promise<{ warnings: RecordItem[]; fines: RecordItem[]; thanks: Commendation[] }> {
  const [w, f, c] = await Promise.all([
    db.from('warnings').select('id, issued_on, reason').eq('employee_id', employeeId).order('issued_on', { ascending: false }),
    db.from('fines').select('id, on_date, amount_fils, reason').eq('employee_id', employeeId).order('on_date', { ascending: false }),
    listCommendations(db, employeeId),
  ]);
  return {
    warnings: ((check(w) ?? []) as { id: string; issued_on: string; reason: string }[]).map((x) => ({ id: x.id, on_date: x.issued_on, text: x.reason })),
    fines: ((check(f) ?? []) as { id: string; on_date: string; amount_fils: number; reason: string }[])
      .map((x) => ({ id: x.id, on_date: x.on_date, text: x.reason, amount_fils: Number(x.amount_fils) })),
    thanks: c,
  };
}

/* Gratuity */
export async function myGratuity(db: Db): Promise<Gratuity> {
  return check(await db.rpc('my_gratuity')) as Gratuity;
}
export async function gratuityFor(db: Db, employeeId: string): Promise<Gratuity> {
  return check(await db.rpc('gratuity_for', { p_employee: employeeId })) as Gratuity;
}
