// Phase 3 (Requests): leave, swaps, advances, the amount owed, fines, approvals,
// attendance fixes and messages. The database checks every rule; these calls
// only pass the values and turn the answers into words for the screens.
import type { SupabaseClient } from '@supabase/supabase-js';
import { WEEKDAY_SHORT, dubaiTime, formatAed, formatDate, isoWeekday, rangeText } from '@workforce/validation';
import { check } from './check';

type Db = SupabaseClient;

export type RequestKind = 'leave' | 'swap' | 'advance' | 'attendance';
export type RequestStatus = 'pending' | 'approved' | 'declined' | 'cancelled';
export type ThreadKind = 'office' | 'private_owner';

export const REQUEST_KIND_LABELS: Record<RequestKind, string> = {
  leave: 'Leave',
  swap: 'Swap',
  advance: 'Advance',
  attendance: 'Time fix',
};
export const STATUS_LABELS: Record<RequestStatus, string> = {
  pending: 'Waiting',
  approved: 'Approved',
  declined: 'Declined',
  cancelled: 'Cancelled',
};

export type LeaveType = {
  code: string; name: string; paid: boolean; needs_attachment: boolean; yearly_days: number | null;
  uses_balance: boolean; active: boolean; sort: number;
};
export type MyLeave = {
  code: string; name: string; paid: boolean; needs_attachment: boolean; uses_balance: boolean;
  balance: number | null; yearly_days: number | null; used_this_year: number; waiting_days: number;
};
export type AdvanceQuote = {
  owed_fils: number; amount_fils: number; months: number; total_fils: number; monthly_fils: number; last_fils: number;
  wage_fils: number; pay_after_fils: number; max_monthly_fils: number; max_pct: number; keep_pct: number | null;
  first_month: string; last_month: string; min_fils: number; max_fils: number; step_fils: number;
  months_min: number; months_max: number; ok: boolean; problem: string | null;
};
export type LedgerKind = 'advance' | 'repayment' | 'fine' | 'correction';
export type OwedSummary = {
  owed_fils: number; borrowed_fils: number; paid_back_fils: number;
  schedule: { pay_month: string; amount_fils: number }[];
  entries: { kind: LedgerKind; amount_fils: number; occurred_on: string; pay_month: string | null; note: string | null }[];
};
export type StaffBalances = { annual_leave_left: number; owed_fils: number | null; sick_days_this_year: number; on_leave_today: boolean };
export type MyRequest = {
  kind: RequestKind; id: string; status: RequestStatus; created_at: string; decided_at: string | null;
  decision_note: string | null; details: Record<string, any>;
};
export type WaitingRequest = {
  kind: RequestKind; id: string; employee_id: string; full_name: string; staff_no: number; created_at: string;
  amount_fils: number | null; start_date: string | null; end_date: string | null; can_decide: boolean; effect: Record<string, any>;
};
export type AnsweredRequest = {
  kind: RequestKind; id: string; employee_id: string; full_name: string; status: RequestStatus; decided_at: string | null;
  decided_by_name: string | null; decision_note: string | null; details: Record<string, any>;
};
export type RequestCounts = { total: number; leave: number; advance: number; swap: number; attendance: number; oldest_at: string | null };
export type ApprovalLimit = { id: string; role: 'hr' | 'operations' | 'accountant'; request_kind: RequestKind; max_amount_fils: number | null };
export type Thread = {
  thread_id: string; kind: ThreadKind; employee_id: string; full_name: string; staff_no: number; last_message_at: string;
  last_body: string | null; last_from_office: boolean | null; unread: number;
};
export type ChatMessage = { id: string; thread_id: string; from_office: boolean; body: string; read_at: string | null; created_at: string };
export type Fine = { id: string; employee_id: string; on_date: string; amount_fils: number; reason: string; created_at: string };
export type LeaveRequestRow = {
  id: string; employee_id: string; leave_type: string; start_date: string; end_date: string; days: number; status: RequestStatus;
  note: string | null; decision_note: string | null; attachment_path: string | null;
};

/* ---------- Employee: leave ---------- */

export async function myLeave(db: Db): Promise<MyLeave[]> {
  const rows = check(await db.rpc('my_leave')) as MyLeave[];
  return rows.map((r) => ({ ...r, balance: r.balance === null ? null : Number(r.balance) }));
}

export async function askLeave(db: Db, input: { type: string; start: string; end: string; note?: string; attachment?: string | null }): Promise<string> {
  return check(await db.rpc('ask_leave', {
    p_type: input.type, p_start: input.start, p_end: input.end, p_note: input.note ?? null, p_attachment: input.attachment ?? null,
  })) as string;
}

/** Upload a photo or signature into the staff member's own private folder. */
export async function uploadRequestFile(db: Db, employeeId: string, name: string, body: ArrayBuffer | Blob | string, contentType: string): Promise<string> {
  const path = `${employeeId}/${Date.now()}-${name.replace(/[^\w.-]/g, '_')}`;
  const up = await db.storage.from('request-files').upload(path, body, { contentType });
  if (up.error) throw new Error(up.error.message);
  return path;
}

/** Short-lived link to a sick note or signature (5 minutes). */
export async function requestFileLink(db: Db, path: string): Promise<string> {
  const { data, error } = await db.storage.from('request-files').createSignedUrl(path, 300);
  if (error) throw new Error(error.message);
  return data.signedUrl;
}

/* ---------- Employee: swaps ---------- */

export async function swapCandidates(db: Db, dutyId: string): Promise<{ employee_id: string; full_name: string }[]> {
  return check(await db.rpc('swap_candidates', { p_duty: dutyId })) as { employee_id: string; full_name: string }[];
}

export async function askSwap(db: Db, dutyId: string, toEmployeeId: string, note?: string): Promise<string> {
  return check(await db.rpc('ask_swap', { p_duty: dutyId, p_to: toEmployeeId, p_note: note ?? null })) as string;
}

/* ---------- Advances and the amount owed ---------- */

export async function advanceQuote(db: Db, employeeId: string, amountFils: number, months: number): Promise<AdvanceQuote> {
  return check(await db.rpc('advance_quote', { p_employee: employeeId, p_amount_fils: amountFils, p_months: months })) as AdvanceQuote;
}

export const ADVANCE_CONSENT_VERSION = 'advance-consent-v1';
/** The words staff agree to when they sign. Kept with the request. */
export function advanceConsentText(q: Pick<AdvanceQuote, 'amount_fils' | 'total_fils' | 'monthly_fils' | 'months'>): string {
  return `I ask for an advance of AED ${formatAed(q.amount_fils)}. I agree that AED ${formatAed(q.total_fils)}, which includes what I owe now, `
    + `is taken back from my salary over ${q.months} months, about AED ${formatAed(q.monthly_fils)} each month. `
    + 'There is no interest and no fee. No more than the law allows is taken from any one salary.';
}

export async function askAdvance(db: Db, input: { amountFils: number; months: number; signaturePath: string; consentText: string }): Promise<string> {
  return check(await db.rpc('ask_advance', {
    p_amount_fils: input.amountFils, p_months: input.months, p_signature: input.signaturePath,
    p_consent_version: ADVANCE_CONSENT_VERSION, p_consent_text: input.consentText,
  })) as string;
}

export async function owedSummary(db: Db, employeeId?: string): Promise<OwedSummary> {
  return check(await db.rpc('owed_summary', { p_employee: employeeId ?? null })) as OwedSummary;
}

export async function staffBalances(db: Db, employeeId: string): Promise<StaffBalances> {
  const b = check(await db.rpc('staff_balances', { p_employee: employeeId })) as StaffBalances;
  return { ...b, annual_leave_left: Number(b.annual_leave_left) };
}

/* ---------- Employee: attendance fixes and my requests ---------- */

export async function askAttendanceFix(db: Db, dutyId: string, field: 'clock_in_at' | 'clock_out_at', at: string, reason: string): Promise<string> {
  return check(await db.rpc('ask_attendance_fix', { p_duty: dutyId, p_field: field, p_wanted: at, p_reason: reason })) as string;
}

export async function myRequests(db: Db, limit = 30): Promise<MyRequest[]> {
  return check(await db.rpc('my_requests', { p_limit: limit })) as MyRequest[];
}

export async function cancelMyRequest(db: Db, kind: RequestKind, id: string) {
  check(await db.rpc('cancel_my_request', { p_kind: kind, p_id: id }));
}

/* ---------- Office: waiting list and decisions ---------- */

export async function requestsWaiting(db: Db): Promise<WaitingRequest[]> {
  return check(await db.rpc('requests_waiting')) as WaitingRequest[];
}

export async function requestsCount(db: Db): Promise<RequestCounts> {
  return check(await db.rpc('requests_count')) as RequestCounts;
}

export async function requestsAnswered(db: Db, limit = 30): Promise<AnsweredRequest[]> {
  return check(await db.rpc('requests_answered', { p_limit: limit })) as AnsweredRequest[];
}

export async function decideRequest(
  db: Db, kind: RequestKind, id: string, approve: boolean, opts: { note?: string; overrideReason?: string } = {},
): Promise<{ status: RequestStatus; duties_removed?: number; short?: { work_date: string; hotel: string }[] }> {
  return check(await db.rpc('decide_request', {
    p_kind: kind, p_id: id, p_approve: approve, p_note: opts.note ?? null, p_override: opts.overrideReason ?? null,
  })) as { status: RequestStatus; duties_removed?: number; short?: { work_date: string; hotel: string }[] };
}

export async function cancelLeave(db: Db, id: string, reason: string) {
  check(await db.rpc('cancel_leave', { p_id: id, p_reason: reason }));
}

export async function listLeaveTypes(db: Db): Promise<LeaveType[]> {
  return check(await db.from('leave_types').select('*').order('sort')) as LeaveType[];
}

export async function saveLeaveType(db: Db, code: string, change: Partial<Omit<LeaveType, 'code'>>) {
  check(await db.from('leave_types').update(change).eq('code', code));
}

export async function listApprovalLimits(db: Db): Promise<ApprovalLimit[]> {
  return check(await db.from('approval_limits').select('*').order('request_kind')) as ApprovalLimit[];
}

export async function setApprovalLimit(db: Db, role: ApprovalLimit['role'], kind: RequestKind, on: boolean, maxFils: number | null) {
  if (!on) {
    check(await db.from('approval_limits').delete().eq('role', role).eq('request_kind', kind));
    return;
  }
  check(await db.from('approval_limits').upsert({ role, request_kind: kind, max_amount_fils: maxFils }, { onConflict: 'role,request_kind' }));
}

/* ---------- Office: leave, ledger and fines on the staff record ---------- */

export async function employeeLeaveRequests(db: Db, employeeId: string): Promise<LeaveRequestRow[]> {
  return check(await db.from('leave_requests').select('*').eq('employee_id', employeeId).order('start_date', { ascending: false }).limit(50)) as LeaveRequestRow[];
}

export async function employeeLeaveLedger(db: Db, employeeId: string): Promise<{ id: string; leave_type: string; on_date: string; days: number; source: string; note: string | null }[]> {
  const rows = check(await db.from('leave_ledger').select('id, leave_type, on_date, days, source, note').eq('employee_id', employeeId)
    .order('on_date', { ascending: false }).order('created_at', { ascending: false }).limit(100)) as { id: string; leave_type: string; on_date: string; days: number; source: string; note: string | null }[];
  return rows.map((r) => ({ ...r, days: Number(r.days) }));
}

export async function adjustLeave(db: Db, employeeId: string, type: string, days: number, reason: string) {
  check(await db.rpc('adjust_leave', { p_employee: employeeId, p_type: type, p_days: days, p_reason: reason }));
}

export async function listFines(db: Db, employeeId: string): Promise<Fine[]> {
  return check(await db.from('fines').select('*').eq('employee_id', employeeId).order('on_date', { ascending: false }).limit(50)) as Fine[];
}

export async function issueFine(db: Db, employeeId: string, onDate: string, amountFils: number, reason: string) {
  check(await db.rpc('issue_fine', { p_employee: employeeId, p_on: onDate, p_amount_fils: amountFils, p_reason: reason }));
}

export async function recordRepayment(db: Db, employeeId: string, amountFils: number, onDate: string, note: string) {
  check(await db.rpc('record_repayment', { p_employee: employeeId, p_amount_fils: amountFils, p_on: onDate, p_note: note }));
}

export async function correctLedger(db: Db, employeeId: string, amountFils: number, reason: string) {
  check(await db.rpc('correct_ledger', { p_employee: employeeId, p_amount_fils: amountFils, p_reason: reason }));
}

/** Who is on approved leave in a date range (for the roster). */
export async function leaveInRange(db: Db, from: string, to: string): Promise<LeaveRequestRow[]> {
  return check(await db.from('leave_requests').select('*').eq('status', 'approved').lte('start_date', to).gte('end_date', from)) as LeaveRequestRow[];
}

/* ---------- Messages ---------- */

export async function sendMyMessage(db: Db, kind: ThreadKind, body: string) {
  check(await db.rpc('send_my_message', { p_kind: kind, p_body: body }));
}

export async function myThread(db: Db, kind: ThreadKind): Promise<{ id: string; messages: ChatMessage[] } | null> {
  const t = check(await db.from('message_threads').select('id').eq('kind', kind).maybeSingle()) as { id: string } | null;
  if (!t) return null;
  return { id: t.id, messages: await threadMessages(db, t.id) };
}

export async function threadMessages(db: Db, threadId: string): Promise<ChatMessage[]> {
  return check(await db.from('messages').select('id, thread_id, from_office, body, read_at, created_at').eq('thread_id', threadId)
    .order('created_at').limit(300)) as ChatMessage[];
}

export async function officeThreads(db: Db, limit = 50): Promise<Thread[]> {
  return check(await db.rpc('office_threads', { p_limit: limit })) as Thread[];
}

export async function replyMessage(db: Db, threadId: string, body: string) {
  check(await db.rpc('reply_message', { p_thread: threadId, p_body: body }));
}

export async function markThreadRead(db: Db, threadId: string) {
  check(await db.rpc('mark_thread_read', { p_thread: threadId }));
}

export async function helpContacts(db: Db): Promise<{ emergency_phone: string; office_phone: string | null }> {
  return check(await db.rpc('help_contacts')) as { emergency_phone: string; office_phone: string | null };
}

/* ---------- Words for the screens ---------- */

function shortDay(date: string) {
  return `${WEEKDAY_SHORT[isoWeekday(date) - 1]} ${Number(date.slice(8, 10))} ${formatDate(date).split(' ')[1]}`;
}
function dayMonth(date: string) {
  return formatDate(date).replace(/ \d{4}$/, '');
}
function plural(n: number, one: string, many = one + 's') {
  return `${n} ${n === 1 ? one : many}`;
}
function trimNumber(n: number) {
  return Number.isInteger(n) ? String(n) : n.toFixed(1).replace(/\.0$/, '');
}

export type RequestCard = {
  name: string;
  /** Short headline: "AED 400", "11 to 15 Jan", "Swap Thu" */
  ask: string;
  fact: string;
  /** The effect on staffing or salary. */
  check: string;
  /** The check is a problem (shown with ⚠ and the warning colour). */
  warn: boolean;
  /** Approving is not possible as it stands. */
  blocked: boolean;
  /** Only the owner can approve, with a written reason. */
  needsOverride: boolean;
  /** One line for lists: "Advance, 4 months" */
  line: string;
};

/** Turn a waiting request into the words on the Requests cards (approved design admin-3-requests). */
export function describeRequest(r: WaitingRequest): RequestCard {
  const e = r.effect;
  const first = r.full_name.split(' ')[0]!;
  if (r.kind === 'leave') {
    const range = e.start_date === e.end_date ? dayMonth(e.start_date) : rangeText(e.start_date, e.end_date).replace(/([A-Z][a-z]{2})[a-z]*/g, '$1');
    const days = plural(e.days, 'day');
    const left = e.uses_balance ? `Has ${trimNumber(Number(e.balance_before))} days left.` : e.yearly_days ? `${e.used_this_year} of ${e.yearly_days} days used this year.` : '';
    const shortages = (e.duties as { work_date: string; hotel_short: string; short_after: number }[]).filter((d) => d.short_after > 0);
    let checkText = '';
    let warn = false;
    if (e.problem) {
      checkText = e.problem;
      warn = true;
    } else if (shortages.length) {
      const byHotel = new Map<string, string[]>();
      for (const d of shortages) byHotel.set(d.hotel_short, [...(byHotel.get(d.hotel_short) ?? []), d.work_date]);
      checkText = [...byHotel].map(([h, ds]) => `${h} will be 1 short on ${ds.length === 1 ? longDate(ds[0]!) : plural(ds.length, 'day')}.`).join(' ');
      warn = true;
    } else {
      checkText = e.duties.length ? `${plural(e.duties.length, 'duty', 'duties')} will be removed. No post is left short.` : 'No duties on those days.';
    }
    if (e.leave_type === 'sick' && !e.has_attachment) {
      checkText += ' No sick note added.';
      warn = true;
    }
    return {
      name: r.full_name, ask: range,
      fact: `${e.leave_name} leave, ${days}.${left ? ' ' + left : ''}${e.note ? ` "${e.note}"` : ''}`.trim(),
      check: checkText, warn, blocked: !!e.problem, needsOverride: false,
      line: `${e.leave_name} leave`,
    };
  }
  if (r.kind === 'advance') {
    const owes = e.owed_fils > 0 ? `Owes ${formatAed(e.owed_fils)} now. ` : 'Owes nothing now. ';
    const fact = `Advance. ${owes}Wants to pay back over ${e.months} months, ${formatAed(e.monthly_fils)} each.`;
    let checkText = e.ok ? `Leaves ${e.keep_pct}% of the salary. Within the limit.` : (e.problem as string);
    if (e.ok && !e.within_my_limit) checkText += ' Above your approval limit, so the owner decides.';
    return {
      name: r.full_name, ask: `AED ${formatAed(e.amount_fils)}`, fact, check: checkText,
      warn: !e.ok || !e.within_my_limit, blocked: !e.ok, needsOverride: false, line: `Advance, ${e.months} months`,
    };
  }
  if (r.kind === 'swap') {
    const day = WEEKDAY_SHORT[isoWeekday(e.work_date) - 1]!;
    const problems = e.problems as { rule: string; hard: boolean; message: string }[];
    const hard = problems.find((p) => p.hard);
    const toFirst = String(e.to_name).split(' ')[0];
    let checkText: string;
    if (!e.duty_still_theirs) checkText = 'The duty has changed or already started. Decline this.';
    else if (hard) checkText = `${toFirst} cannot take it: ${hard.message}.`;
    else if (problems.some((p) => p.rule === 'week_hours')) checkText = `${toFirst} would reach ${e.to_week_hours_after} hours that week.`;
    else if (problems.length) checkText = `${toFirst}: ${problems[0]!.message}.`;
    else checkText = `${toFirst} would have ${e.to_week_hours_after} hours that week. Within the limits.`;
    return {
      name: r.full_name, ask: `Swap ${day}`,
      fact: `Wants to give the ${shortDay(e.work_date)} duty (${dubaiTime(e.starts_at)} to ${dubaiTime(e.ends_at)}) to ${e.to_name} at ${e.hotel_short}.${e.note ? ` "${e.note}"` : ''}`,
      check: checkText, warn: problems.length > 0 || !e.duty_still_theirs, blocked: !!hard || !e.duty_still_theirs,
      needsOverride: !hard && problems.length > 0 && e.duty_still_theirs, line: `Swap with ${toFirst} ${shortDay(e.work_date)}`,
    };
  }
  // attendance
  const what = e.field === 'clock_in_at' ? 'clock in' : 'clock out';
  return {
    name: r.full_name, ask: `Fix ${what}`,
    fact: `${shortDay(e.work_date)} at ${e.hotel_short}: wants ${what} at ${dubaiTime(e.wanted_at)}${e.old_at ? `, now ${dubaiTime(e.old_at)}` : ', none recorded'}. "${e.reason}"`,
    check: e.signed_off ? 'The hotel supervisor has signed this day off.' : `Duty was ${dubaiTime(e.starts_at)} to ${dubaiTime(e.ends_at)}. Changes the hours worked.`,
    warn: !!e.signed_off, blocked: !!e.signed_off, needsOverride: false, line: `Time fix, ${dayMonth(e.work_date)}`,
  };
}

function longDate(date: string) {
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  return `${Number(date.slice(8, 10))} ${months[Number(date.slice(5, 7)) - 1]}`;
}

/** One line for a staff member's own request: "Annual leave, 10 to 14 January" */
export function describeMyRequest(r: Pick<MyRequest, 'kind' | 'details'>): string {
  const d = r.details;
  if (r.kind === 'leave') return `${d.leave_name} leave, ${d.start_date === d.end_date ? longDate(d.start_date) : rangeText(d.start_date, d.end_date)}`;
  if (r.kind === 'advance') return `Advance AED ${formatAed(d.amount_fils)}, ${d.months} months`;
  if (r.kind === 'swap') return `Swap ${shortDay(d.work_date)} with ${String(d.to_name).split(' ')[0]}`;
  return `${d.field === 'clock_in_at' ? 'Clock in' : 'Clock out'} ${dubaiTime(d.wanted_at)}, ${dayMonth(d.work_date)}`;
}

/** "5 leave, 3 advance, 1 swap" */
export function countsLine(c: RequestCounts): string {
  const parts = [
    c.leave ? `${c.leave} leave` : '', c.advance ? `${c.advance} advance` : '', c.swap ? plural(c.swap, 'swap') : '',
    c.attendance ? plural(c.attendance, 'time fix', 'time fixes') : '',
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : 'Nothing waiting';
}

/** "January 2027" */
export function monthName(firstOfMonth: string): string {
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  return `${months[Number(firstOfMonth.slice(5, 7)) - 1]} ${firstOfMonth.slice(0, 4)}`;
}

/** "200 of 800 paid back. 3 payments left, and the last one is in the February salary." */
export function owedLine(s: OwedSummary): string {
  if (s.owed_fils <= 0) return 'You owe nothing.';
  const left = s.schedule.length;
  const paid = `${formatAed(s.paid_back_fils)} of ${formatAed(s.borrowed_fils)} paid back.`;
  if (!left) return paid;
  const last = monthName(s.schedule[left - 1]!.pay_month).split(' ')[0];
  return `${paid} ${plural(left, 'payment')} left, and the last one is in the ${last} salary.`;
}
