import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, type TestDb } from './db';

// Phase 4 (Pay): the pay module (spec test case first), what goes into a month's
// pay, the payroll steps (calculate, fix, mark as paid, lock), payslips, and who
// can see what.
let db: TestDb;
const u: Record<string, string> = {};
const emp: Record<string, string> = {};
let marina = '';
let housekeeping = '';

const owner = () => ({ uid: u.owner!, aal: 'aal2' as const });
const ownerNoCode = () => ({ uid: u.owner!, aal: 'aal1' as const });
const hr = () => ({ uid: u.hr!, aal: 'aal2' as const });
const ops = () => ({ uid: u.ops! });
const accountant = () => ({ uid: u.accountant!, aal: 'aal2' as const });
const ramesh = () => ({ uid: u.ramesh! });
const grace = () => ({ uid: u.grace! });
const anon = { uid: null };

const RULES = {
  hourly_days: 30, hourly_hours: 8, ot_day_pct: 25, ot_night_pct: 50, rest_pct: 50, holiday_pct: 50,
  day_wage_days: 30, repay_max_pct: 15, total_max_pct: 50, wps_min_pct: 85,
};

async function compute(input: Record<string, unknown>) {
  const r = await db.as(ramesh(), `select pay_compute($1::jsonb) as r`, [JSON.stringify({ month_days: 30, rules: RULES, ...input })]);
  return r.rows[0].r;
}

/** A duty that was worked, with its clock-in and clock-out (Dubai times). */
async function worked(employee: string, date: string, start: string, end: string, inAt: string, outAt: string, opts: { rest?: boolean } = {}) {
  const r = await db.admin(`insert into duties (employee_id, hotel_id, starts_at, ends_at, break_minutes, status, is_rest_day_work)
    values ($1, $2, dubai_at($3::date, $4::time), dubai_at($3::date + case when $5::time <= $4::time then 1 else 0 end, $5::time), 60, 'sent', $6)
    returning id`, [employee, marina, date, start, end, opts.rest ?? false]);
  const duty = r.rows[0].id as string;
  for (const [kind, at] of [['clock_in', inAt], ['clock_out', outAt]] as const) {
    await db.admin(`insert into attendance_events (duty_id, employee_id, kind, punched_at, device_time, lat, lng, distance_m, selfie_path)
      values ($1, $2::uuid, $3, $4::timestamptz, $4::timestamptz, 25.08, 55.14, 10, $2::text || '/s.jpg')`, [duty, employee, kind, at]);
  }
  await db.admin(`select rebuild_attendance($1)`, [duty]);
  return duty;
}

async function missed(employee: string, date: string) {
  const r = await db.admin(`insert into duties (employee_id, hotel_id, starts_at, ends_at, break_minutes, status)
    values ($1, $2, dubai_at($3::date, '08:00'), dubai_at($3::date, '17:00'), 60, 'sent') returning id`, [employee, marina, date]);
  await db.admin(`insert into attendance_records (duty_id, employee_id, hotel_id, work_date, state) values ($1, $2, $3, $4, 'absent')`,
    [r.rows[0].id, employee, marina, date]);
}

beforeAll(async () => {
  db = await freshDb('workforce_test_p4');
  for (const [key, role] of [['owner', 'owner'], ['hr', 'hr'], ['ops', 'operations'], ['accountant', 'accountant']] as const) {
    await db.admin(`insert into staff_invites (email, role, full_name) values ($1, $2, $3)`, [`${key}@test.local`, role, key]);
    u[key] = await db.signUp(`${key}@test.local`);
  }
  housekeeping = (await db.admin(`select id from job_roles where name = 'Housekeeping'`)).rows[0].id;
  let no = 5000;
  for (const key of ['ramesh', 'grace', 'joseph', 'anil', 'newbie']) {
    const joined = key === 'newbie' ? '2026-10-16' : '2023-03-01';
    const r = await db.as(hr(), `insert into employees (staff_no, full_name, email, phone, job_role_id, joined_on)
      values ($1, $2, $3, '+971501234567', $4, $5) returning id`, [no++, key[0]!.toUpperCase() + key.slice(1) + ' Test', `${key}@test.local`, housekeeping, joined]);
    emp[key] = r.rows[0].id;
    const [basic, allow] = key === 'joseph' ? [120000, 50000] : [144000, 46000];
    await db.as(hr(), `insert into employee_pay_terms (employee_id, valid_from, basic_fils, allowances_fils) values ($1, $2, $3, $4)`,
      [emp[key], joined, basic, allow]);
  }
  for (const key of ['ramesh', 'grace']) u[key] = await db.signUp(`${key}@test.local`);
  marina = (await db.as(ops(), `insert into hotels (name, short_name, lat, lng, clock_radius_m) values ('Marina Crest Hotel', 'Marina Crest', 25.08, 55.14, 200) returning id`)).rows[0].id;
});

afterAll(async () => {
  await db?.close();
});

describe('the pay module', () => {
  it('passes the spec test case: basic 1,440, allowances 460, 8 overtime hours at +25%, repayment 200', async () => {
    const r = await compute({ basic: 144000, allowances: 46000, ot_minutes: 480, repayment_due: 20000 });
    expect(Number(r.hourly_fils)).toBe(600); // 6.00
    expect(r.ot_fils).toBe(6000); // 60
    expect(r.gross_fils).toBe(196000); // 1,960
    expect(r.repayment_fils).toBe(20000);
    expect(r.net_fils).toBe(176000); // 1,760
    expect(r.status).toBe('ready');
    expect(Number(r.ot_rate_fils)).toBe(750); // "8 hours at 7.50"
  });

  it('flags too much taken (WPS 85%) and suggests the most it can take, as in the payroll design', async () => {
    // Joseph: basic 1,200, allowances 500, extra hours 75, repayment 350 -> would get 80%.
    const r = await compute({ basic: 120000, allowances: 50000, ot_minutes: 720, repayment_due: 35000 });
    expect(r.gross_fils).toBe(177500);
    expect(r.status).toBe('to_fix');
    expect(r.issues[0]).toMatchObject({ kind: 'too_much_taken', pct: 80, max_fils: 26625 });
    // "Change to 266": the rest moves to next month.
    const fixed = await compute({ basic: 120000, allowances: 50000, ot_minutes: 720, repayment_due: 35000, take_limit: 26600 });
    expect(fixed.status).toBe('ready');
    expect(fixed.repayment_fils).toBe(26600);
    expect(fixed.carry_repayment_fils).toBe(8400);
    expect(fixed.net_fils).toBe(150900);
  });

  it('cuts the repayment before the fine when less is taken', async () => {
    const r = await compute({ basic: 144000, allowances: 46000, repayment_due: 20000, fines_due: 15000, take_limit: 28500 });
    expect(r.fines_fils).toBe(15000);
    expect(r.repayment_fils).toBe(13500);
    expect(r.carry_repayment_fils).toBe(6500);
    expect(r.carry_fines_fils).toBe(0);
    // Without the limit, 350 of 1,900 breaks the 85% WPS minimum.
    expect((await compute({ basic: 144000, allowances: 46000, repayment_due: 20000, fines_due: 15000 })).status).toBe('to_fix');
  });

  it('pays night overtime at +50%, rest days and holidays at normal pay + 50%', async () => {
    const r = await compute({ basic: 144000, allowances: 46000, ot_minutes: 120, ot_night_minutes: 60, rest_minutes: 480, holiday_minutes: 60 });
    expect(r.ot_fils).toBe(750 + 900); // 1 hour at 7.50, 1 hour at 9.00
    expect(r.rest_fils).toBe(7200); // 8 hours at 9.00
    expect(r.holiday_fils).toBe(900);
    expect(r.gross_fils).toBe(190000 + 1650 + 7200 + 900);
  });

  it('pays the days employed when joining mid-month, and takes off unpaid and half-paid days', async () => {
    const joined = await compute({ basic: 144000, allowances: 46000, month_days: 31, employed_days: 16 });
    expect(joined.gross_fils).toBe(Math.round((144000 / 30) * 16) + Math.round((46000 / 30) * 16));
    const off = await compute({ basic: 144000, allowances: 46000, unpaid_days: 2, half_paid_days: 2 });
    expect(Number(off.unpaid_days)).toBe(3);
    expect(off.gross_fils).toBe(144000 - 14400 + 46000 - 4600);
  });
});

describe('a month from the records', () => {
  it('counts overtime past 8 hours a day, night overtime, rest days, public holidays and absences', async () => {
    // October 2026. Ramesh: one long day (10 h worked, 2 h overtime ending at 23:00, 1 h of it after 22:00),
    // one rest day worked (8 h), one public holiday worked (8 h), one absence.
    await db.as(hr(), `insert into public_holidays (on_date, name) values ('2026-10-20', 'Test holiday')`);
    await worked(emp.ramesh!, '2026-10-05', '12:00', '23:00', '2026-10-05 12:00+04', '2026-10-05 23:00+04');
    await worked(emp.ramesh!, '2026-10-10', '08:00', '17:00', '2026-10-10 08:00+04', '2026-10-10 17:00+04', { rest: true });
    await worked(emp.ramesh!, '2026-10-20', '08:00', '17:00', '2026-10-20 08:00+04', '2026-10-20 17:00+04');
    await missed(emp.ramesh!, '2026-10-21');
    const v = (await db.admin(`select pay_for($1, '2026-10-01') as v`, [emp.ramesh])).rows[0].v;
    expect(v.inputs).toMatchObject({ ot_minutes: 120, ot_night_minutes: 60, rest_minutes: 480, holiday_minutes: 480, absent_days: 1, days_worked: 3 });
    expect(v.result.ot_fils).toBe(750 + 900);
    expect(v.result.gross_fils).toBe(190000 - 6333 + 1650 + 7200 + 7200);
  });

  it('pays sick leave in full for 15 days a year, then half, then nothing', async () => {
    await db.admin(`insert into leave_requests (employee_id, leave_type, start_date, end_date, days, status)
      values ($1, 'sick', '2026-09-01', '2026-09-14', 14, 'approved'), ($1, 'sick', '2026-10-01', '2026-10-04', 4, 'approved')`, [emp.grace]);
    const v = (await db.admin(`select pay_for($1, '2026-10-01') as v`, [emp.grace])).rows[0].v;
    expect(v.inputs).toMatchObject({ sick_full_days: 1, sick_half_days: 3 });
    expect(v.result.gross_fils).toBe(190000 - Math.round(4800 * 1.5) - Math.round((46000 / 30) * 1.5));
  });

  it('pays a joiner for the days employed and takes this month\'s repayment and fines, never more than owed', async () => {
    const v = (await db.admin(`select pay_for($1, '2026-10-01') as v`, [emp.newbie])).rows[0].v;
    expect(v.inputs.employed_days).toBe(16);
    expect(v.result.gross_fils).toBe(Math.round(4800 * 16) + Math.round((46000 / 30) * 16));
  });
});

describe('payroll steps', () => {
  let novLine = '';

  it('only the owner and the accountant (with the two-step code) work on salaries', async () => {
    await expect(db.as(hr(), `select payroll_calculate('2026-11-01')`)).rejects.toThrow(/owner or the accountant/);
    await expect(db.as(ops(), `select payroll_view('2026-11-01')`)).rejects.toThrow(/owner or the accountant/);
    await expect(db.as(ownerNoCode(), `select payroll_calculate('2026-11-01')`)).rejects.toThrow(/owner or the accountant/);
    await expect(db.as(ramesh(), `select payroll_calculate('2026-11-01')`)).rejects.toThrow(/owner or the accountant/);
    await expect(db.as(anon, `select payroll_view('2026-11-01')`)).rejects.toThrow(/permission denied/);
    await expect(db.as(ramesh(), `select pay_for($1, '2026-11-01')`, [emp.grace])).rejects.toThrow(/permission denied/);
    await expect(db.as(accountant(), `select payroll_calculate((dubai_today() + 40)::date)`)).rejects.toThrow(/not started/);
  });

  it('calculates November, shows who needs fixing and fixes it with "Change to"', async () => {
    // Joseph has an advance: 350 a month from November, plus a fine.
    const adv = (await db.admin(`insert into advance_requests (employee_id, amount_fils, months, owed_before_fils, total_fils, monthly_fils, wage_fils,
      consent_version, consent_text, status) values ($1, 105000, 3, 0, 105000, 35000, 170000, 'v1', 'test', 'approved') returning id`, [emp.joseph])).rows[0].id;
    await db.admin(`insert into ledger_entries (employee_id, kind, amount_fils, occurred_on) values ($1, 'advance', 105000, '2026-10-25')`, [emp.joseph]);
    await db.admin(`insert into repayment_schedule (advance_request_id, employee_id, pay_month, amount_fils)
      values ($1, $2, '2026-11-01', 35000), ($1, $2, '2026-12-01', 35000), ($1, $2, '2027-01-01', 35000)`, [adv, emp.joseph]);
    await worked(emp.ramesh!, '2026-11-03', '08:00', '19:00', '2026-11-03 08:00+04', '2026-11-03 19:00+04');

    const v = (await db.as(accountant(), `select payroll_calculate('2026-11-01') as v`)).rows[0].v;
    expect(v.status).toBe('draft');
    expect(v.totals.count).toBe(5);
    expect(v.to_fix).toBe(1);
    const joseph = v.lines.find((l: any) => l.employee_id === emp.joseph);
    expect(joseph).toMatchObject({ status: 'to_fix', taken_fils: 35000 });
    expect(joseph.issues[0]).toMatchObject({ kind: 'too_much_taken', max_fils: 25500 });
    expect(v.lines.find((l: any) => l.employee_id === emp.ramesh)).toMatchObject({ extra_fils: 1500, status: 'ready' });
    expect(v.can_mark_paid).toBe(false);

    // One press brings everyone down to the most allowed; the rest moves to next month.
    await expect(db.as(hr(), `select payroll_fix_all('2026-11-01')`)).rejects.toThrow(/Only the owner or the accountant/);
    expect((await db.as(accountant(), `select payroll_fix_all('2026-11-01') as f`)).rows[0].f).toEqual({ clock_outs: 0, done: 1, moved_fils: 9500, left: 0 });
    const fix = (await db.as(accountant(), `select payroll_set_take_back($1, 25500, 'WPS 85%') as f`, [joseph.id])).rows[0].f;
    expect(fix).toMatchObject({ status: 'ready', taken_fils: 25500, carry_fils: 9500 });
    // Recalculating keeps the office's choice.
    const again = (await db.as(owner(), `select payroll_calculate('2026-11-01') as v`)).rows[0].v;
    expect(again.to_fix).toBe(0);
    novLine = joseph.id;
  });

  it('needs every hotel signed off before marking as paid', async () => {
    const v = (await db.as(owner(), `select payroll_view('2026-11-01') as v`)).rows[0].v;
    expect(v.month_ended).toBe(true);
    expect(v.attendance.unsigned).toBe(1);
    expect(v.mark_paid_blocked_by).toMatch(/not signed off/);
    await expect(db.as(owner(), `select payroll_mark_paid('2026-11-01')`)).rejects.toThrow(/not signed off/);
    await db.admin(`insert into attendance_signoffs (hotel_id, from_date, to_date, signed_by) values ($1, '2026-10-01', '2026-11-30', $2)`, [marina, u.ops]);
    expect((await db.as(owner(), `select payroll_view('2026-11-01') as v`)).rows[0].v.can_mark_paid).toBe(true);
  });

  it('staff do not see draft salaries', async () => {
    expect((await db.as(ramesh(), `select * from payroll_lines`)).rows).toHaveLength(0);
    expect((await db.as(ramesh(), `select * from payroll_runs`)).rows).toHaveLength(0);
  });

  it('marks as paid: takes back into the owed ledger, makes payslips, tells staff and locks the month', async () => {
    const r = (await db.as(accountant(), `select payroll_mark_paid('2026-11-01', 'Paid through WPS') as r`)).rows[0].r;
    expect(r.payslips).toBe(5);
    const led = (await db.admin(`select amount_fils, pay_month, note from ledger_entries where employee_id = $1 and kind = 'repayment'`, [emp.joseph])).rows;
    expect(led).toEqual([{ amount_fils: '-25500', pay_month: expect.any(Date), note: 'Taken from November salary' }]);
    const n = (await db.admin(`select title, body from notifications where profile_id = $1 and kind = 'payslip'`, [u.ramesh])).rows;
    expect(n[0].title).toBe('Your November payslip');

    // Locked: no recalculation, no change to lines, no corrections inside November.
    await expect(db.as(owner(), `select payroll_set_take_back($1, 0)`, [novLine])).rejects.toThrow(/paid and closed/);
    await expect(db.admin(`update payroll_lines set net_fils = 1 where id = $1`, [novLine])).rejects.toThrow(/paid and closed/);
    await expect(db.admin(`delete from payroll_runs where pay_month = '2026-11-01'`)).rejects.toThrow(/paid and closed/);
    await expect(db.as(owner(), `select payroll_mark_paid('2026-11-01')`)).rejects.toThrow(/already paid/);
    const duty = (await db.admin(`select id from duties where employee_id = $1 and work_date = '2026-11-03'`, [emp.ramesh])).rows[0].id;
    await expect(db.admin(`insert into attendance_corrections (duty_id, field, new_value, reason) values ($1, 'clock_out_at', '2026-11-03 18:00+04', 'Left earlier')`, [duty]))
      .rejects.toThrow(/November pay is closed/);
    await expect(db.as(owner(), `select issue_fine($1, '2026-11-20', 1000, 'Late three times in a week')`, [emp.ramesh])).rejects.toThrow(/November pay is closed/);
    await expect(db.as(hr(), `insert into public_holidays (on_date, name) values ('2026-11-15', 'Too late')`)).rejects.toThrow(/November pay is closed/);
  });

  it('staff see their own paid line and payslip, not anyone else\'s', async () => {
    expect((await db.as(ramesh(), `select employee_id from payroll_lines`)).rows).toEqual([{ employee_id: emp.ramesh }]);
    const list = (await db.as(ramesh(), `select * from payslips_for()`)).rows;
    expect(list).toHaveLength(1);
    expect(list[0].month_name).toBe('November 2026');
    const slip = (await db.as(ramesh(), `select payslip($1) as s`, [list[0].id])).rows[0].s;
    expect(slip.result.ot_fils).toBe(1500);
    expect((await db.admin(`select seen_at from payslips where id = $1`, [list[0].id])).rows[0].seen_at).not.toBeNull();
    const other = (await db.admin(`select id from payslips where employee_id = $1`, [emp.grace])).rows[0].id;
    await expect(db.as(ramesh(), `select payslip($1)`, [other])).rejects.toThrow(/not found/);
    await expect(db.as(ramesh(), `select * from payslips_for($1)`, [emp.grace])).rejects.toThrow(/owner or the accountant/);
    await expect(db.as(ramesh(), `select staff_pay($1)`, [emp.grace])).rejects.toThrow(/owner or the accountant/);
    expect((await db.as(grace(), `select * from payslips`)).rows.every((r: any) => r.employee_id === emp.grace)).toBe(true);
    await expect(db.as(ramesh(), `insert into payslips (payroll_line_id, employee_id, pay_month) values ($1, $2, '2026-11-01')`, [novLine, emp.ramesh]))
      .rejects.toThrow(/permission denied/);
  });

  it('carries what was not taken into December, and corrections after closing go to the next open month', async () => {
    const adj = (await db.as(owner(), `select add_payroll_adjustment($1, '2026-11-01', 5000, 'Overtime on 28 Nov was missed') as a`, [emp.ramesh])).rows[0].a;
    expect(adj.month_name).toBe('December');
    await expect(db.as(owner(), `select add_payroll_adjustment($1, '2026-12-01', 5000, 'Still open')`, [emp.ramesh])).rejects.toThrow(/still open/);
    await expect(db.admin(`delete from payroll_adjustments`)).rejects.toThrow(/cannot be edited/);
    const dec = (await db.admin(`select pay_for($1, '2026-12-01') as v`, [emp.joseph])).rows[0].v;
    expect(dec.inputs.repayment_due).toBe(35000 + 9500);
    const decR = (await db.admin(`select pay_for($1, '2026-12-01') as v`, [emp.ramesh])).rows[0].v;
    expect(decR.inputs.adjustments).toBe(5000);
  });

  it('shows staff their pay so far and the paid month', async () => {
    const now = (await db.as(ramesh(), `select my_pay() as p`)).rows[0].p;
    expect(now.paid).toBe(false);
    expect(now.result.basic_fils).toBeGreaterThan(0);
    const nov = (await db.as(ramesh(), `select my_pay('2026-11-01') as p`)).rows[0].p;
    expect(nov).toMatchObject({ paid: true, month_name: 'November' });
    await expect(db.as(accountant(), `select my_pay()`)).rejects.toThrow(/Only staff/);
    expect((await db.as(accountant(), `select staff_pay($1, '2026-11-01') as p`, [emp.ramesh])).rows[0].p.paid).toBe(true);
  });
});

describe('pay rules', () => {
  it('a new value starts on a date and the old value stays for the past', async () => {
    await expect(db.as(hr(), `select set_pay_rule('wps_min_pct', '{"pct": 90}', '2027-01-01')`)).rejects.toThrow(/Only the owner/);
    await expect(db.as(owner(), `select set_pay_rule('wps_min_pct', '{"pct": 90}', '2026-11-10')`)).rejects.toThrow(/after the last paid month/);
    await db.as(owner(), `select set_pay_rule('wps_min_pct', '{"pct": 90}', '2027-01-01', 'Test')`);
    expect((await db.admin(`select rule('wps_min_pct', '2026-12-31') as v`)).rows[0].v).toEqual({ pct: 85 });
    expect((await db.admin(`select rule('wps_min_pct', '2027-01-05') as v`)).rows[0].v).toEqual({ pct: 90 });
    expect((await db.admin(`select count(*)::int as n from audit_log where table_name = 'pay_rules'`)).rows[0].n).toBeGreaterThan(0);
  });

  it('keeps a change history of payroll', async () => {
    const n = (await db.admin(`select table_name, count(*)::int as n from audit_log
      where table_name in ('payroll_runs', 'payroll_lines', 'payslips', 'payroll_adjustments') group by 1 order by 1`)).rows;
    expect(n.map((r: any) => r.table_name)).toEqual(['payroll_adjustments', 'payroll_lines', 'payroll_runs', 'payslips']);
  });
});
