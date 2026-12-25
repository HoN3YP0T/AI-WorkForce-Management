// The automatic part: what it may do (the owner's settings), what it did today, and the pieces staff
// and the office answer: "are you coming", a shift to cover, new papers, message reads.
// The rules are in the database (…_automatic.sql); auto_run() works every 5 minutes.
import type { SupabaseClient } from '@supabase/supabase-js';
import type { DocType } from '@workforce/validation';
import { check } from './check';

type Db = SupabaseClient;

/* ---------- Settings (owner) ---------- */
export type AutoValues = {
  ask_missing: { after_minutes: number };
  offer_cover: { after_minutes: number; people: number };
  requests: { leave_days: number; advance_fils: number; swap: boolean; time_fix_minutes: number };
  next_week: { weekday: number; hour: number };
};
export type AutoKey = keyof AutoValues;
export type AutoSetting = { [K in AutoKey]: { key: K; active: boolean; value: AutoValues[K]; updated_at: string } }[AutoKey];
export const AUTO_KEYS: AutoKey[] = ['ask_missing', 'offer_cover', 'requests', 'next_week'];
export async function autoSettings(db: Db): Promise<AutoSetting[]> {
  const rows = check(await db.from('auto_settings').select('key, active, value, updated_at')) as AutoSetting[];
  return AUTO_KEYS.flatMap((k) => rows.filter((r) => r.key === k));
}
export async function saveAutoSetting<K extends AutoKey>(db: Db, key: K, active: boolean, value: AutoValues[K]): Promise<void> {
  check(await db.rpc('save_auto_setting', { p_key: key, p_active: active, p_value: value }));
}

/* ---------- What was done today ---------- */
export type AutoKind = AutoKey | 'cover';
export type AutoDone = {
  kind: AutoKind; title: string; count: number; at: string;
  detail: { name?: string; employee_id?: string; note?: string; week?: string; copied?: number; filled?: number; empty?: number }[];
};
export type AutoToday = {
  done: AutoDone[]; on: Record<AutoKey, boolean>; papers: number;
  next_week: { week_start: string; drafts: number; sent: number; empty: number; /** Hotels whose days are still to be picked. */ no_days: number };
};
export async function autoToday(db: Db, date?: string): Promise<AutoToday> {
  return check(await db.rpc('auto_today', { p_date: date ?? null })) as AutoToday;
}

/** One line for each thing it did, in plain words. */
export function autoLine(d: AutoDone): { title: string; sub: string } {
  const names = d.detail.map((x) => x.name).filter(Boolean) as string[];
  const some = names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', ');
  const people = d.count === 1 ? '1 person' : `${d.count} people`;
  if (d.kind === 'ask_missing') return { title: `Asked ${people} if they are coming`, sub: some };
  if (d.kind === 'offer_cover') return { title: d.count === 1 ? 'Offered 1 shift to free staff' : `Offered ${d.count} shifts to free staff`, sub: `For ${some}` };
  if (d.kind === 'requests') return { title: d.count === 1 ? 'Approved 1 request by your rules' : `Approved ${d.count} requests by your rules`, sub: some };
  if (d.kind === 'cover') return { title: d.title, sub: d.detail[0]?.note ?? '' };
  const w = d.detail[0];
  return { title: d.title, sub: w ? `${d.count.toLocaleString('en-US')} shifts planned, ${w.empty ?? 0} places still empty` : '' };
}

/* ---------- People who have not come ---------- */
/** Returns how many were asked. Each person is asked once for a shift. */
export async function askMissing(db: Db): Promise<number> {
  return check(await db.rpc('ask_missing', { p_after: 0 })) as number;
}
/** Offer the rest of a shift to the best free people. The first to say yes gets it. */
export async function offerCover(db: Db, dutyId: string, people = 5): Promise<number> {
  return check(await db.rpc('offer_cover', { p_duty: dutyId, p_people: people })) as number;
}

/* ---------- Next week ---------- */
export type WeekReady = { week_start: string; copied: number; skipped: number; filled: number; empty: number; drafts: number };
export async function prepareWeek(db: Db, weekStart: string): Promise<WeekReady> {
  return check(await db.rpc('prepare_week', { p_week_start: weekStart })) as WeekReady;
}

/* ---------- Staff: am I coming, and a shift offered to me ---------- */
/** When the office asked "are you coming?" for my duties, by duty. */
export async function myAsks(db: Db, dutyIds: string[]): Promise<Record<string, string>> {
  if (!dutyIds.length) return {};
  const rows = check(await db.from('duty_asks').select('duty_id, asked_at').in('duty_id', dutyIds)) as { duty_id: string; asked_at: string }[];
  return Object.fromEntries(rows.map((r) => [r.duty_id, r.asked_at]));
}
export type CoverOffer = { id: string; hotel: string; address: string | null; job: string; starts_at: string; ends_at: string; offered_at: string };
export async function myCoverOffers(db: Db): Promise<CoverOffer[]> {
  return check(await db.rpc('my_cover_offers')) as CoverOffer[];
}
export async function answerCoverOffer(db: Db, id: string, yes: boolean): Promise<string | null> {
  return check(await db.rpc('answer_cover_offer', { p_id: id, p_yes: yes })) as string | null;
}

/* ---------- New papers ---------- */
export type PaperWaiting = {
  id: string; employee_id: string; full_name: string; staff_no: number; doc_type: DocType; number: string | null;
  expires_on: string; old_expires_on: string | null; file_path: string; created_at: string;
};
export type MyPaper = { id: string; doc_type: DocType; expires_on: string; status: 'pending' | 'approved' | 'declined' | 'cancelled'; note: string | null; created_at: string };
export async function papersWaiting(db: Db): Promise<PaperWaiting[]> {
  return check(await db.rpc('document_updates_waiting')) as PaperWaiting[];
}
export async function decidePaper(db: Db, id: string, approve: boolean, opts: { expires?: string; note?: string } = {}): Promise<void> {
  check(await db.rpc('decide_document', { p_id: id, p_approve: approve, p_expires: opts.expires ?? null, p_note: opts.note?.trim() || null }));
}
export async function myPapersSent(db: Db): Promise<MyPaper[]> {
  return check(await db.from('document_updates').select('id, doc_type, expires_on, status, note, created_at').order('created_at', { ascending: false }).limit(20)) as MyPaper[];
}
/** The photo goes to the person's own "new" folder; the record changes only when the office confirms. */
export async function sendPaper(db: Db, employeeId: string, p: { type: DocType; expires: string; number?: string; file: ArrayBuffer | Blob; contentType: string }): Promise<string> {
  const path = `${employeeId}/new/${p.type}-${Date.now()}.${p.contentType === 'image/png' ? 'png' : 'jpg'}`;
  const up = await db.storage.from('staff-documents').upload(path, p.file, { contentType: p.contentType });
  if (up.error) throw new Error('The photo could not be sent. Check your internet and try again.');
  return check(await db.rpc('send_document', { p_type: p.type, p_expires: p.expires, p_number: p.number?.trim() || null, p_path: path })) as string;
}

/* ---------- Hours for salaries ---------- */
export type HoursItem = {
  duty_id: string; employee_id: string; full_name: string; staff_no: number; phone: string; hotel: string;
  work_date: string; starts_at: string; ends_at: string; clock_in_at: string | null;
};
export type HoursCheck = {
  from: string | null; to: string; people: number; duties: number; right: number; worked_minutes: number; hotels: number;
  no_clock_out: HoursItem[]; absent: HoursItem[];
};
/** Everything not signed off yet, for all staff at once. */
export async function hoursCheck(db: Db, to?: string): Promise<HoursCheck> {
  return check(await db.rpc('hours_check', { p_to: to ?? null })) as HoursCheck;
}
/** For people who forgot to clock out: the planned end time, kept in the change history. */
export async function usePlannedEnd(db: Db, dutyIds: string[]): Promise<{ done: number; failed: { name: string; reason: string }[] }> {
  return check(await db.rpc('use_planned_end', { p_duties: dutyIds })) as { done: number; failed: { name: string; reason: string }[] };
}

/* ---------- Salaries ---------- */
export async function payrollFixAll(db: Db, month: string): Promise<{ clock_outs: number; done: number; moved_fils: number; left: number }> {
  return check(await db.rpc('payroll_fix_all', { p_month: month })) as { clock_outs: number; done: number; moved_fils: number; left: number };
}

/* ---------- Messages ---------- */
export type MessageRead = {
  id: string; title: string; body: string; staff_count: number; reached_count: number; read_count: number;
  unread: string[]; reminded_at: string | null; created_at: string;
};
export async function messageReads(db: Db): Promise<MessageRead[]> {
  return check(await db.rpc('message_reads', { p_limit: 30 })) as MessageRead[];
}
/** Sends the message again, only to those who have not read it. Returns how many. */
export async function remindMessage(db: Db, id: string): Promise<number> {
  return check(await db.rpc('remind_message', { p_id: id })) as number;
}
