// Phase 4 (Pay): the staff member's pay and payslips, the payroll steps, pay
// rules, holidays and Ramadan dates. Every figure comes from the database's
// pay module (pay_compute); these calls pass values and turn results into words.
import type { SupabaseClient } from '@supabase/supabase-js';
import { formatAed, formatDate } from '@workforce/validation';
import { check } from './check';

type Db = SupabaseClient;

export type PayResult = {
  hourly_fils: number; ot_rate_fils: number; basic_fils: number; allowances_fils: number;
  full_basic_fils: number; full_allowances_fils: number; unpaid_days: number; unpaid_fils: number; not_employed_fils: number;
  ot_minutes: number; ot_night_minutes: number; ot_fils: number; rest_minutes: number; rest_fils: number;
  holiday_minutes: number; holiday_fils: number; adjustments_fils: number; gross_fils: number;
  repayment_due_fils: number; fines_due_fils: number; repayment_fils: number; fines_fils: number; taken_fils: number;
  carry_repayment_fils: number; carry_fines_fils: number; max_take_fils: number; net_fils: number; wps_pct: number | null;
  issues: PayIssue[]; status: 'ready' | 'to_fix';
};
export type PayInputs = {
  employed_days: number; month_days: number; absent_days: number; unpaid_leave_days: number;
  sick_full_days: number; sick_half_days: number; sick_unpaid_days: number; days_worked: number;
  ot_minutes: number; ot_night_minutes: number; rest_minutes: number; holiday_minutes: number; adjustments: number;
  repayment_due: number; fines_due: number; has_terms: boolean;
};
export type PayIssue =
  | { kind: 'too_much_taken'; pct: number; wps_min_pct: number; max_fils: number }
  | { kind: 'no_pay_terms' }
  | { kind: 'open_attendance'; count: number };
export type PayCard = {
  pay_month: string; month_name: string; paid: boolean; due_on: string; days_to_go: number; so_far?: boolean;
  payslip_id?: string; paid_at?: string; inputs: PayInputs; result: PayResult;
};
export type PayslipRow = { id: string; pay_month: string; month_name: string; gross_fils: number; net_fils: number; sent_at: string; seen_at: string | null };
export type Payslip = {
  id: string; pay_month: string; month_name: string; paid_at: string; name: string; staff_no: number; job: string;
  pay_method: 'bank' | 'salary_card' | null; account_last4: string | null; inputs: PayInputs; result: PayResult;
  take_limit_note: string | null;
};
export type PayrollLine = {
  id: string; employee_id: string; name: string; staff_no: number; job: string; basic_fils: number; allowances_fils: number;
  extra_fils: number; ot_minutes: number; taken_fils: number; repayment_fils: number; fines_fils: number; adjustments_fils: number;
  unpaid_days: number; gross_fils: number; net_fils: number; wps_pct: number | null; take_limit_fils: number | null;
  carry_fils: number; status: 'ready' | 'to_fix'; issues: PayIssue[];
};
export type PayrollView = {
  pay_month: string; month_name: string; run_id: string | null; status: 'not_started' | 'draft' | 'paid';
  calculated_at: string | null; locked_at: string | null; paid_note: string | null; due_on: string; days_left: number;
  month_ended: boolean;
  attendance: { check_to: string; unsigned: number; hotels: { hotel_id: string; name: string; short_name: string; signed_to: string | null; ok: boolean }[] };
  to_fix: number; lines: PayrollLine[];
  totals: { count: number; basic_fils: number; allowances_fils: number; extra_fils: number; taken_fils: number; gross_fils: number; net_fils: number } | null;
  can_mark_paid: boolean; mark_paid_blocked_by: string | null;
};
export type PayrollMonth = { pay_month: string; status: 'not_started' | 'draft' | 'paid'; net_fils: number; people: number };
export type PayRule = { id: string; key: string; value: Record<string, unknown>; valid_from: string; valid_to: string | null; note: string | null };
export type Holiday = { id: string; on_date: string; name: string };
export type RamadanPeriod = { id: string; starts_on: string; ends_on: string; daily_hours: number };

const num = (v: unknown) => (v == null ? 0 : Number(v));
function normal<T extends { result: PayResult }>(c: T): T {
  if (!c?.result) return c;
  const r = c.result as Record<string, unknown>;
  for (const k of Object.keys(r)) if (k !== 'issues' && k !== 'status' && k !== 'wps_pct') r[k] = num(r[k]);
  return c;
}

/* ---------- Staff: my pay and payslips ---------- */

/** This month's pay so far (or a paid month). */
export async function myPay(db: Db, month?: string): Promise<PayCard | null> {
  return normal(check(await db.rpc('my_pay', { p_month: month ?? null })) as PayCard);
}

/** One person's pay, for the owner and the accountant. */
export async function staffPay(db: Db, employeeId: string, month?: string): Promise<PayCard | null> {
  return normal(check(await db.rpc('staff_pay', { p_employee: employeeId, p_month: month ?? null })) as PayCard);
}

export async function payslipsFor(db: Db, employeeId?: string): Promise<PayslipRow[]> {
  return check(await db.rpc('payslips_for', { p_employee: employeeId ?? null })) as PayslipRow[];
}

export async function getPayslip(db: Db, id: string): Promise<Payslip> {
  return normal(check(await db.rpc('payslip', { p_id: id })) as Payslip);
}

/* ---------- Payroll (owner and accountant) ---------- */

export async function payrollMonths(db: Db): Promise<PayrollMonth[]> {
  return check(await db.rpc('payroll_months')) as PayrollMonth[];
}

/** Calculates (or recalculates) a month that is not paid yet, then returns it. */
export async function payrollCalculate(db: Db, month: string): Promise<PayrollView> {
  return check(await db.rpc('payroll_calculate', { p_month: month })) as PayrollView;
}

export async function payrollView(db: Db, month: string): Promise<PayrollView> {
  return check(await db.rpc('payroll_view', { p_month: month })) as PayrollView;
}

/** "Change to 266": take back this much at most this month. null takes the limit off. */
export async function payrollSetTakeBack(db: Db, lineId: string, amountFils: number | null, note?: string) {
  return check(await db.rpc('payroll_set_take_back', { p_line: lineId, p_amount_fils: amountFils, p_note: note ?? null })) as {
    status: string; net_fils: number; taken_fils: number; carry_fils: number;
  };
}

export async function payrollMarkPaid(db: Db, month: string, note?: string) {
  return check(await db.rpc('payroll_mark_paid', { p_month: month, p_note: note ?? null })) as { payslips: number; net_fils: number };
}

/** A correction to a paid month. It goes into the next open month. */
export async function addPayrollAdjustment(db: Db, employeeId: string, forMonth: string, amountFils: number, reason: string) {
  return check(await db.rpc('add_payroll_adjustment', {
    p_employee: employeeId, p_for_month: forMonth, p_amount_fils: amountFils, p_reason: reason,
  })) as { id: string; apply_in_month: string; month_name: string };
}

export async function listPayrollAdjustments(db: Db, employeeId: string) {
  return check(await db.from('payroll_adjustments').select('id, for_month, apply_in_month, amount_fils, reason, created_at')
    .eq('employee_id', employeeId).order('created_at', { ascending: false })) as {
    id: string; for_month: string; apply_in_month: string; amount_fils: number; reason: string; created_at: string;
  }[];
}

/* ---------- Settings: pay rules, holidays, Ramadan ---------- */

export async function listPayRules(db: Db): Promise<PayRule[]> {
  return check(await db.from('pay_rules').select('id, key, value, valid_from, valid_to, note').order('key').order('valid_from', { ascending: false })) as PayRule[];
}

export async function setPayRule(db: Db, key: string, value: Record<string, unknown>, validFrom: string, note?: string) {
  check(await db.rpc('set_pay_rule', { p_key: key, p_value: value, p_valid_from: validFrom, p_note: note ?? null }));
}

export async function listHolidays(db: Db, year?: number): Promise<Holiday[]> {
  let q = db.from('public_holidays').select('id, on_date, name').order('on_date');
  if (year) q = q.gte('on_date', `${year}-01-01`).lte('on_date', `${year}-12-31`);
  return check(await q) as Holiday[];
}
export async function addHoliday(db: Db, onDate: string, name: string) {
  check(await db.from('public_holidays').insert({ on_date: onDate, name }));
}
export async function deleteHoliday(db: Db, id: string) {
  check(await db.from('public_holidays').delete().eq('id', id));
}
export async function listRamadan(db: Db): Promise<RamadanPeriod[]> {
  return (check(await db.from('ramadan_periods').select('id, starts_on, ends_on, daily_hours').order('starts_on', { ascending: false })) as RamadanPeriod[])
    .map((r) => ({ ...r, daily_hours: Number(r.daily_hours) }));
}
export async function addRamadan(db: Db, startsOn: string, endsOn: string, dailyHours: number) {
  check(await db.from('ramadan_periods').insert({ starts_on: startsOn, ends_on: endsOn, daily_hours: dailyHours }));
}
export async function deleteRamadan(db: Db, id: string) {
  check(await db.from('ramadan_periods').delete().eq('id', id));
}

/* ---------- Words ---------- */

export type PayLine = { label: string; note?: string; fils: number; sign: '' | '+' | '-' };

const hours = (mins: number) => {
  const h = mins / 60;
  const t = Number.isInteger(h) ? String(h) : h.toFixed(1);
  return `${t} ${h === 1 ? 'hour' : 'hours'}`;
};
const days = (n: number) => `${Number(n) % 1 === 0 ? Number(n) : Number(n).toFixed(1)} ${Number(n) === 1 ? 'day' : 'days'}`;

/**
 * The lines of a payslip or estimate, in order. allowanceLabel: the staff app
 * says "Housing and food" (design employee-3-pay), the website "Allowances".
 */
export function payLines(c: { inputs: PayInputs; result: PayResult }, allowanceLabel = 'Allowances'): PayLine[] {
  const r = c.result; const i = c.inputs;
  const out: PayLine[] = [
    { label: 'Basic salary', fils: r.full_basic_fils, sign: '' },
    { label: allowanceLabel, fils: r.full_allowances_fils, sign: '' },
  ];
  if (r.not_employed_fils > 0) {
    out.push({ label: 'Days before joining', note: `Paid for ${days(i.employed_days)} of ${i.month_days}`, fils: r.not_employed_fils, sign: '-' });
  }
  if (r.unpaid_fils > 0) {
    const parts: string[] = [];
    if (i.absent_days) parts.push(`${days(i.absent_days)} absent`);
    if (i.unpaid_leave_days) parts.push(`${days(i.unpaid_leave_days)} unpaid leave`);
    if (i.sick_half_days) parts.push(`${days(i.sick_half_days)} sick at half pay`);
    if (i.sick_unpaid_days) parts.push(`${days(i.sick_unpaid_days)} sick unpaid`);
    out.push({ label: 'Days not paid', note: parts.join(', '), fils: r.unpaid_fils, sign: '-' });
  }
  if (r.ot_fils > 0) {
    const night = r.ot_night_minutes > 0 ? `, ${hours(r.ot_night_minutes)} at night` : '';
    out.push({ label: 'Extra hours', note: `${hours(r.ot_minutes)} at ${formatAed(Math.round(r.ot_rate_fils))}${night}`, fils: r.ot_fils, sign: '+' });
  }
  if (r.rest_fils > 0) out.push({ label: 'Work on rest days', note: `${hours(r.rest_minutes)}, normal pay + 50%`, fils: r.rest_fils, sign: '+' });
  if (r.holiday_fils > 0) out.push({ label: 'Work on public holidays', note: `${hours(r.holiday_minutes)}, normal pay + 50%`, fils: r.holiday_fils, sign: '+' });
  if (r.adjustments_fils) out.push({ label: 'Correction from an earlier month', fils: Math.abs(r.adjustments_fils), sign: r.adjustments_fils > 0 ? '+' : '-' });
  if (r.repayment_fils > 0) out.push({ label: 'Advance repayment', fils: r.repayment_fils, sign: '-' });
  if (r.fines_fils > 0) out.push({ label: 'Fine', fils: r.fines_fils, sign: '-' });
  return out;
}

/** "AED 95 moves to the January salary." or null. */
export function carryText(c: { pay_month: string; result: PayResult }): string | null {
  const carry = c.result.carry_repayment_fils + c.result.carry_fines_fils;
  if (carry <= 0) return null;
  const next = new Date(`${c.pay_month}T00:00:00Z`);
  next.setUTCMonth(next.getUTCMonth() + 1);
  const name = next.toLocaleString('en-US', { month: 'long', timeZone: 'UTC' });
  return `AED ${formatAed(carry)} moves to the ${name} salary.`;
}

/** The problem on a payroll line, in words, with the fix if there is one. */
export function issueText(issue: PayIssue, name: string): { text: string; strong: string; fix?: { label: string; amount_fils: number } } {
  switch (issue.kind) {
    case 'too_much_taken': {
      const max = Math.floor(issue.max_fils / 100) * 100;
      return {
        strong: `${name} would get ${issue.pct}% of the salary.`,
        text: ` WPS needs at least ${issue.wps_min_pct}%. Take back AED ${formatAed(max)} or less this month.`,
        fix: { label: `Change to ${formatAed(max)}`, amount_fils: max },
      };
    }
    case 'no_pay_terms':
      return { strong: `${name} has no salary set for this month.`, text: ' Add the basic and allowances on the staff record.' };
    case 'open_attendance':
      return {
        strong: `${name} has ${issue.count === 1 ? 'a duty' : `${issue.count} duties`} with a clock-in but no clock-out.`,
        text: ' Correct the time on the Attendance page.',
      };
  }
}

export const PAYROLL_STATUS_LABELS = { ready: 'Ready', to_fix: 'Too much taken' } as const;

/** Status tag for a line: the first problem decides the words. */
export function lineStatus(l: Pick<PayrollLine, 'status' | 'issues'>): { text: string; tone: 'ok' | 'bad' } {
  if (l.status === 'ready') return { text: 'Ready', tone: 'ok' };
  const k = l.issues[0]?.kind;
  return { text: k === 'no_pay_terms' ? 'No salary set' : k === 'open_attendance' ? 'Time to fix' : 'Too much taken', tone: 'bad' };
}

/** "Due by 1 January, 10 days left" */
export function dueLine(v: { due_on: string; days_left?: number; days_to_go?: number; status?: string; paid?: boolean }): string {
  const d = formatDate(v.due_on).replace(/ \d{4}$/, '');
  if (v.status === 'paid' || v.paid) return `Paid. Was due by ${d}`;
  const left = v.days_left ?? v.days_to_go ?? 0;
  if (left < 0) return `Was due by ${d}, ${-left} ${left === -1 ? 'day' : 'days'} ago`;
  if (left === 0) return `Due today, ${d}`;
  return `Due by ${d}, ${left} ${left === 1 ? 'day' : 'days'} left`;
}

/** Names and units for the Settings > Pay rules page. */
export const PAY_RULE_LABELS: Record<string, string> = {
  salary_due: 'Salary due',
  wps_min_pct: 'WPS minimum paid to each worker',
  advance_repayment_max_pct: 'Advance repayment, most a month',
  total_deductions_max_pct: 'All deductions together, most',
  fines_max_days: 'Fines, most a month',
  fines_basis: "A day's wage",
  normal_hours: 'Normal hours',
  break_rule: 'Break',
  overtime_limit: 'Overtime limit',
  overtime_pay: 'Overtime pay',
  rest_day_work: 'Work on a rest day',
  public_holiday_work: 'Work on a public holiday',
  outdoor_ban: 'Outdoor work',
  hourly_rate_basis: 'Hourly rate',
  absence: 'Absence',
  sick_leave_pay: 'Sick leave pay',
  ramadan_hours: 'Ramadan',
  joining_month: 'Joining mid-month',
  take_back_order: 'When limits clash',
  advance_request: 'Advances',
  annual_leave: 'Annual leave',
  leave_request: 'Leave requests',
  clock_in: 'Clock-in',
  tracking: 'Location during shifts',
  help_contacts: 'Help numbers',
  gratuity: 'End-of-service gratuity',
};

/** A rule's value in plain words. */
export function payRuleText(key: string, v: Record<string, any>): string {
  switch (key) {
    case 'salary_due': return `Day ${v.day_of_next_month} of the next month, through ${v.through}`;
    case 'wps_min_pct': return `${v.pct}% of wages due`;
    case 'advance_repayment_max_pct': return `${v.pct}% of that month's wage, no interest, signed consent`;
    case 'total_deductions_max_pct': return `${v.pct}% of the wage (cannot be overridden)`;
    case 'fines_max_days': return `${v.days} days' wages a month, with a written reason (cannot be overridden)`;
    case 'fines_basis': return `(basic + allowances) / ${v.days_in_month}`;
    case 'normal_hours': return `${v.day} a day, ${v.week} a week`;
    case 'break_rule': return `${v.minutes} minutes in total after ${v.after_hours} hours in a row, not counted as work`;
    case 'overtime_limit': return `${v.day_hours} hours a day, ${v.three_week_hours} hours in 3 weeks`;
    case 'overtime_pay': return `Basic hourly rate + ${v.day_pct}%, or + ${v.night_pct}% from ${v.night_start} to ${v.night_end}`;
    case 'rest_day_work': return `Another day off, or normal pay + ${v.extra_pct}%`;
    case 'public_holiday_work': return `Another day off, or normal pay + ${v.extra_pct}%`;
    case 'outdoor_ban': return `None from ${v.start} to ${v.end}, ${v.from} to ${v.to} (month-day)`;
    case 'hourly_rate_basis': return `Basic / ${v.days} / ${v.hours}`;
    case 'absence': return `A day absent without approved leave, or on unpaid leave, takes off ${v.day_wage_share === 1 ? "a day's wage" : `${v.day_wage_share} of a day's wage`}`;
    case 'sick_leave_pay': return `First ${v.full_days} days a year at full pay, next ${v.half_days} at half pay, the rest unpaid`;
    case 'ramadan_hours': return `The working day is ${v.shorter_by_hours} hours shorter`;
    case 'joining_month': return `Pay for the days employed, a day's wage each`;
    case 'take_back_order': return `The WPS minimum wins: the repayment is cut first, then the fine, and the rest moves to the next month`;
    case 'advance_request': return `AED ${formatAed(v.min_fils)} to ${formatAed(v.max_fils)} in steps of ${formatAed(v.step_fils)}, paid back over ${v.months_min} to ${v.months_max} months`;
    case 'annual_leave': return `${v.days_per_month_after_6_months} days a month after 6 months, ${v.days_per_month_after_1_year} after a year`;
    case 'leave_request': return `Sick leave up to ${v.sick_days_back} days back, ${v.max_days} days at most`;
    case 'tracking': return `A point every ${v.every_minutes} minutes; no point for ${v.gap_minutes} minutes counts as off; stops ${v.after_end_minutes} minutes after the duty if nobody clocks out`;
    case 'clock_in': return `From ${v.early_minutes} minutes early, late after ${v.late_grace_minutes} minutes, alert after ${v.no_show_alert_minutes}`;
    case 'gratuity': return `${v.days_first} days' basic a year for the first ${v.first_years} years, ${v.days_after} days after; none before ${v.min_years} year; at most ${v.max_years_pay} years' pay`;
    case 'help_contacts': return `Emergency ${v.emergency_phone ?? 'not set'}, office ${v.office_phone ?? 'not set'}`;
    default: return JSON.stringify(v);
  }
}
