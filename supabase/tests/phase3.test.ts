import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, type TestDb } from './db';

// Phase 3 (Requests): leave, swaps, advances, the amount-owed ledger, fines,
// approvals with their effect, attendance fixes, messages to the office.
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
const supervisor = () => ({ uid: u.supervisor! });
const ramesh = () => ({ uid: u.ramesh! });
const grace = () => ({ uid: u.grace! });
const joseph = () => ({ uid: u.joseph! });
const anon = { uid: null };

async function dutyAt(employee: string, date: string, start: string, end: string, opts: { post?: string; status?: string } = {}) {
  const r = await db.as(ops(), `insert into duties (employee_id, hotel_id, post_id, starts_at, ends_at, break_minutes, status)
    values ($1, $2, $6, dubai_at($3::date, $4::time), dubai_at($3::date + case when $5::time <= $4::time then 1 else 0 end, $5::time), 60, $7)
    returning id`, [employee, marina, date, start, end, opts.post ?? null, opts.status ?? 'sent']);
  return r.rows[0].id as string;
}

/** A file in the private request bucket, uploaded as the staff member. */
async function upload(who: { uid: string }, employeeId: string, name: string) {
  const path = `${employeeId}/${name}`;
  await db.as(who, `insert into storage.objects (bucket_id, name) values ('request-files', $1)`, [path]);
  return path;
}

async function notes(uid: string) {
  return (await db.admin(`select kind, title, body from notifications where profile_id = $1 order by created_at`, [uid])).rows;
}

beforeAll(async () => {
  db = await freshDb('workforce_test_p3');
  for (const [key, role] of [['owner', 'owner'], ['hr', 'hr'], ['ops', 'operations'], ['accountant', 'accountant'], ['supervisor', 'supervisor']] as const) {
    await db.admin(`insert into staff_invites (email, role, full_name) values ($1, $2, $3)`, [`${key}@test.local`, role, key]);
    u[key] = await db.signUp(`${key}@test.local`);
  }
  housekeeping = (await db.admin(`select id from job_roles where name = 'Housekeeping'`)).rows[0].id;
  let no = 4000;
  for (const key of ['ramesh', 'grace', 'joseph', 'anil']) {
    const r = await db.as(hr(), `insert into employees (staff_no, full_name, email, phone, job_role_id, joined_on)
      values ($1, $2, $3, '+971501234567', $4, '2023-03-01') returning id`, [no++, key[0]!.toUpperCase() + key.slice(1) + ' Test', `${key}@test.local`, housekeeping]);
    emp[key] = r.rows[0].id;
    await db.as(hr(), `insert into documents (employee_id, doc_type, expires_on) values ($1, 'passport', '2031-01-01')`, [emp[key]]);
    // Basic 1,440 and allowances 460: a wage of 1,900 a month.
    await db.as(hr(), `insert into employee_pay_terms (employee_id, valid_from, basic_fils, allowances_fils) values ($1, '2023-03-01', 144000, 46000)`, [emp[key]]);
  }
  for (const key of ['ramesh', 'grace', 'joseph']) u[key] = await db.signUp(`${key}@test.local`);
  marina = (await db.as(ops(), `insert into hotels (name, short_name, lat, lng, clock_radius_m) values ('Marina Crest Hotel', 'Marina Crest', 25.08, 55.14, 200) returning id`)).rows[0].id;
  await db.as(owner(), `insert into supervisor_hotels (profile_id, hotel_id) values ($1, $2)`, [u.supervisor, marina]);
});

afterAll(async () => {
  await db?.close();
});

describe('leave', () => {
  it('the balance is the sum of the leave ledger, and HR adds days with a reason', async () => {
    await expect(db.as(ops(), `select adjust_leave($1, 'annual', 10, 'Opening balance')`, [emp.ramesh])).rejects.toThrow(/Only the owner or HR/);
    await expect(db.as(hr(), `select adjust_leave($1, 'annual', 10, '')`, [emp.ramesh])).rejects.toThrow(/Write the reason/);
    await db.as(hr(), `select adjust_leave($1, 'annual', 10, 'Opening balance')`, [emp.ramesh]);
    const r = await db.as(ramesh(), `select code, balance from my_leave() where code = 'annual'`);
    expect(Number(r.rows[0].balance)).toBe(10);
    await expect(db.admin(`update leave_ledger set days = 99`)).rejects.toThrow(/cannot be edited/);
    await expect(db.as(ramesh(), `insert into leave_ledger (employee_id, leave_type, on_date, days, source) values ($1, 'annual', '2027-01-01', 30, 'opening')`, [emp.ramesh]))
      .rejects.toThrow(/permission denied/);
  });

  it('staff ask for leave within their balance, without overlaps', async () => {
    const id = (await db.as(ramesh(), `select ask_leave('annual', '2027-01-11', '2027-01-15', 'Family visit') as id`)).rows[0].id;
    expect(id).toBeTruthy();
    // 10 days, 5 already asked: 5 left.
    await expect(db.as(ramesh(), `select ask_leave('annual', '2027-02-01', '2027-02-07')`)).rejects.toThrow(/Only 5 annual leave days left/);
    await expect(db.as(ramesh(), `select ask_leave('emergency', '2027-01-14', '2027-01-14')`)).rejects.toThrow(/already asked for leave on 11 to 15 Jan/);
    await expect(db.as(ramesh(), `select ask_leave('annual', '2026-01-05', '2026-01-06')`)).rejects.toThrow(/from today on/);
    // HR and the owner were told.
    expect((await notes(u.hr!)).some((n) => n.kind === 'request_new' && n.body.includes('11 to 15 Jan'))).toBe(true);
  });

  it('sick leave needs a photo of the sick note in the staff member\'s own folder', async () => {
    await expect(db.as(grace(), `select ask_leave('sick', current_date, current_date)`)).rejects.toThrow(/Add a photo of the sick note/);
    const other = await upload(ramesh(), emp.ramesh!, 'note.jpg');
    await expect(db.as(grace(), `select ask_leave('sick', current_date, current_date, null, $1)`, [other])).rejects.toThrow(/photo was not saved/);
    // Staff cannot put files in someone else's folder.
    await expect(db.as(grace(), `insert into storage.objects (bucket_id, name) values ('request-files', $1)`, [`${emp.ramesh}/fake.jpg`])).rejects.toThrow(/row-level security/);
    const mine = await upload(grace(), emp.grace!, 'sick-note.jpg');
    const id = (await db.as(grace(), `select ask_leave('sick', current_date, current_date, null, $1) as id`, [mine])).rows[0].id;
    // Grace can cancel it while it waits.
    await db.as(grace(), `select cancel_my_request('leave', $1)`, [id]);
    await expect(db.as(grace(), `select cancel_my_request('leave', $1)`, [id])).rejects.toThrow(/can no longer be cancelled/);
  });

  it('one staff member cannot see another\'s leave, ledger or files', async () => {
    expect((await db.as(grace(), `select * from leave_requests where employee_id = $1`, [emp.ramesh])).rowCount).toBe(0);
    expect((await db.as(grace(), `select * from leave_ledger where employee_id = $1`, [emp.ramesh])).rowCount).toBe(0);
    expect((await db.as(grace(), `select * from storage.objects where name like $1`, [`${emp.ramesh}/%`])).rowCount).toBe(0);
    expect((await db.as(grace(), `select * from my_requests()`)).rows.every((r) => r.kind !== 'leave' || r.status === 'cancelled')).toBe(true);
    expect((await db.as(ramesh(), `select * from my_requests()`)).rows.map((r) => r.kind)).toContain('leave');
    await expect(db.as(anon, `select * from my_leave()`)).rejects.toThrow(/permission denied/);
    await expect(db.as(supervisor(), `select * from requests_waiting()`)).rejects.toThrow(/Office staff only/);
  });

  it('shows who would be short, then approving takes the days and removes the duties', async () => {
    const shift = (await db.as(ops(), `insert into shift_templates (name, kind, start_time, end_time, break_minutes) values ('Morning', 'morning', '07:00', '16:00', 60) returning id`)).rows[0].id;
    const post = (await db.as(ops(), `insert into hotel_posts (hotel_id, department, job_role_id, shift_template_id, count_needed, weekdays)
      values ($1, 'Housekeeping', $2, $3, 1, '{1,2,3,4,5,6,7}') returning id`, [marina, housekeeping, shift])).rows[0].id;
    const duty = await dutyAt(emp.ramesh!, '2027-01-13', '07:00', '16:00', { post });
    const req = (await db.as(hr(), `select id, effect from requests_waiting() where kind = 'leave'`)).rows[0];
    expect(req.effect.balance_before).toBe(10);
    expect(req.effect.balance_after).toBe(5);
    expect(req.effect.duties).toHaveLength(1);
    expect(req.effect.duties[0].short_after).toBe(1);
    expect(req.effect.duties[0].hotel_short).toBe('Marina Crest');

    await expect(db.as(ops(), `select decide_request('leave', $1, true)`, [req.id])).rejects.toThrow(/cannot decide leave/);
    await db.admin(`delete from notifications`);
    const res = (await db.as(hr(), `select decide_request('leave', $1, true) as r`, [req.id])).rows[0].r;
    expect(res.duties_removed).toBe(1);
    expect(res.short).toEqual([{ work_date: '2027-01-13', hotel: 'Marina Crest' }]);
    expect(Number((await db.as(ramesh(), `select balance from my_leave() where code = 'annual'`)).rows[0].balance)).toBe(5);
    expect((await db.admin(`select status from duties where id = $1`, [duty])).rows[0].status).toBe('cancelled');
    // One message about the leave, not one per removed duty.
    const n = await notes(u.ramesh!);
    expect(n.map((x) => x.title)).toEqual(['Leave approved']);
    await expect(db.as(hr(), `select decide_request('leave', $1, false)`, [req.id])).rejects.toThrow(/already answered/);
  });

  it('nobody can be given a duty on approved leave, not even by the owner', async () => {
    await expect(dutyAt(emp.ramesh!, '2027-01-14', '07:00', '16:00')).rejects.toThrow(/On annual leave 11 to 15 Jan/);
    await expect(db.as(owner(), `insert into duties (employee_id, hotel_id, starts_at, ends_at, override_reason)
      values ($1, $2, dubai_at('2027-01-14', '07:00'), dubai_at('2027-01-14', '16:00'), 'Very short of staff')`, [emp.ramesh, marina]))
      .rejects.toThrow(/APP_DUTY_BLOCKED/);
  });

  it('HR can cancel approved leave before it starts and the days go back', async () => {
    const id = (await db.admin(`select id from leave_requests where employee_id = $1 and status = 'approved'`, [emp.ramesh])).rows[0].id;
    await db.as(hr(), `select cancel_leave($1, 'Hotel asked him to stay')`, [id]);
    expect(Number((await db.as(ramesh(), `select balance from my_leave() where code = 'annual'`)).rows[0].balance)).toBe(10);
    // Back on the roster.
    await dutyAt(emp.ramesh!, '2027-01-14', '07:00', '16:00');
  });

  it('a yearly limit applies to sick and emergency leave', async () => {
    await expect(db.as(joseph(), `select ask_leave('emergency', '2027-03-01', '2027-03-06')`)).rejects.toThrow(/At most 5 days of emergency leave a year/);
  });

  it('earned leave is added once a month: 2.5 days after a year', async () => {
    const n1 = (await db.admin(`select accrue_annual_leave('2027-02-01') as n`)).rows[0].n;
    expect(n1).toBe(4);
    const n2 = (await db.admin(`select accrue_annual_leave('2027-02-01') as n`)).rows[0].n;
    expect(n2).toBe(0);
    const r = await db.admin(`select days, note from leave_ledger where employee_id = $1 and source = 'earned'`, [emp.joseph]);
    expect(Number(r.rows[0].days)).toBe(2.5);
    expect(r.rows[0].note).toBe('Earned for January 2027');
  });
});

describe('advances and the amount owed', () => {
  it('shows the effect on each salary before sending, and keeps repayment within 15%', async () => {
    const q = (await db.as(ramesh(), `select advance_quote($1, 40000, 4) as q`, [emp.ramesh])).rows[0].q;
    expect(q).toMatchObject({ owed_fils: 0, total_fils: 40000, monthly_fils: 10000, wage_fils: 190000, max_monthly_fils: 28500, pay_after_fils: 180000, ok: true });
    const big = (await db.as(ramesh(), `select advance_quote($1, 100000, 3) as q`, [emp.ramesh])).rows[0].q;
    expect(big.ok).toBe(false);
    expect(big.problem).toMatch(/too much from one salary/);
    const odd = (await db.as(ramesh(), `select advance_quote($1, 45000, 4) as q`, [emp.ramesh])).rows[0].q;
    expect(odd.problem).toMatch(/round amount/);
    // Nobody can look at someone else's numbers.
    await expect(db.as(grace(), `select advance_quote($1, 40000, 4)`, [emp.ramesh])).rejects.toThrow(/permission/);
    await expect(db.as(hr(), `select advance_quote($1, 40000, 4)`, [emp.ramesh])).rejects.toThrow(/permission/);
  });

  it('needs a signature on screen, and only one advance can wait at a time', async () => {
    const consent = 'I agree that this advance is paid back from my salary, with no interest or fees.';
    await expect(db.as(ramesh(), `select ask_advance(40000, 4, null, 'v1', $1)`, [consent])).rejects.toThrow(/Sign on the screen/);
    const sig = await upload(ramesh(), emp.ramesh!, 'signature-1.svg');
    await expect(db.as(ramesh(), `select ask_advance(100000, 3, $1, 'v1', $2)`, [sig, consent])).rejects.toThrow(/too much from one salary/);
    await db.as(ramesh(), `select ask_advance(40000, 4, $1, 'v1', $2)`, [sig, consent]);
    await expect(db.as(ramesh(), `select ask_advance(20000, 4, $1, 'v1', $2)`, [sig, consent])).rejects.toThrow(/already have an advance waiting/);
  });

  it('money is private: HR, operations and other staff cannot see advances or the ledger', async () => {
    expect((await db.as(hr(), `select * from advance_requests`)).rowCount).toBe(0);
    expect((await db.as(ops(), `select * from advance_requests`)).rowCount).toBe(0);
    expect((await db.as(grace(), `select * from advance_requests`)).rowCount).toBe(0);
    expect((await db.as(hr(), `select * from requests_waiting() where kind = 'advance'`)).rowCount).toBe(0);
    expect((await db.as(accountant(), `select * from advance_requests`)).rowCount).toBe(1);
    await expect(db.as(hr(), `select owed_summary($1)`, [emp.ramesh])).rejects.toThrow(/permission/);
    expect((await db.as(hr(), `select staff_balances($1) as b`, [emp.ramesh])).rows[0].b.owed_fils).toBeNull();
  });

  it('the accountant approves up to their limit; above it, only the owner', async () => {
    const id = (await db.as(accountant(), `select id from requests_waiting() where kind = 'advance'`)).rows[0].id;
    await expect(db.as(accountant(), `update approval_limits set max_amount_fils = 30000 where role = 'accountant'`)).resolves.toMatchObject({ rowCount: 0 });
    await db.as(owner(), `update approval_limits set max_amount_fils = 30000 where role = 'accountant'`);
    const w = (await db.as(accountant(), `select can_decide from requests_waiting() where kind = 'advance'`)).rows[0];
    expect(w.can_decide).toBe(false);
    await expect(db.as(accountant(), `select decide_request('advance', $1, true)`, [id])).rejects.toThrow(/above your approval limit/);
    await db.as(owner(), `update approval_limits set max_amount_fils = 100000 where role = 'accountant'`);
    await db.as(accountant(), `select decide_request('advance', $1, true, 'Paid in cash today')`, [id]);
    const s = (await db.as(ramesh(), `select owed_summary() as s`)).rows[0].s;
    expect(s.owed_fils).toBe(40000);
    expect(s.schedule.map((x: { amount_fils: number }) => x.amount_fils)).toEqual([10000, 10000, 10000, 10000]);
    expect((await notes(u.ramesh!)).some((n) => n.title === 'Advance approved')).toBe(true);
  });

  it('a new advance includes what is owed and replaces the months still to come', async () => {
    const sig = await upload(ramesh(), emp.ramesh!, 'signature-2.svg');
    const consent = 'I agree that this advance is paid back from my salary, with no interest or fees.';
    const q = (await db.as(ramesh(), `select advance_quote($1, 20000, 4) as q`, [emp.ramesh])).rows[0].q;
    expect(q).toMatchObject({ owed_fils: 40000, total_fils: 60000, monthly_fils: 15000 });
    const id = (await db.as(ramesh(), `select ask_advance(20000, 4, $1, 'v1', $2) as id`, [sig, consent])).rows[0].id;
    await db.as(owner(), `select decide_request('advance', $1, true)`, [id]);
    const s = (await db.as(ramesh(), `select owed_summary() as s`)).rows[0].s;
    expect(s.owed_fils).toBe(60000);
    expect(s.schedule.map((x: { amount_fils: number }) => x.amount_fils)).toEqual([15000, 15000, 15000, 15000]);
    expect((await db.admin(`select count(*)::int as n from repayment_schedule where employee_id = $1 and replaced_at is not null`, [emp.ramesh])).rows[0].n).toBe(4);
  });

  it('the ledger cannot be edited: mistakes are fixed with new rows', async () => {
    await expect(db.admin(`update ledger_entries set amount_fils = 1`)).rejects.toThrow(/cannot be edited/);
    await expect(db.admin(`delete from ledger_entries`)).rejects.toThrow(/cannot be edited/);
    await expect(db.as(accountant(), `insert into ledger_entries (employee_id, kind, amount_fils, occurred_on) values ($1, 'correction', -60000, '2027-01-01')`, [emp.ramesh]))
      .rejects.toThrow(/permission denied/);
    await expect(db.as(accountant(), `select record_repayment($1, 70000, null, 'Cash at the office')`, [emp.ramesh])).rejects.toThrow(/more than the AED 600 owed/);
    await db.as(accountant(), `select record_repayment($1, 10000, null, 'Cash at the office')`, [emp.ramesh]);
    await expect(db.as(accountant(), `select correct_ledger($1, -60000, 'Wrong amount entered')`, [emp.ramesh])).rejects.toThrow(/cannot go below zero/);
    await expect(db.as(hr(), `select correct_ledger($1, -1000, 'Wrong amount entered')`, [emp.ramesh])).rejects.toThrow(/Only the owner or the accountant/);
    await db.as(accountant(), `select correct_ledger($1, -1000, 'Wrong amount entered')`, [emp.ramesh]);
    expect((await db.as(ramesh(), `select owed_summary() as s`)).rows[0].s.owed_fils).toBe(49000);
    expect((await db.as(grace(), `select * from ledger_entries where employee_id = $1`, [emp.ramesh])).rowCount).toBe(0);
  });
});

describe('fines', () => {
  it('need a written reason and stay within 5 days\' wages a month, even for the owner', async () => {
    await expect(db.as(ops(), `select issue_fine($1, current_date, 10000, 'Late three times this week')`, [emp.grace])).rejects.toThrow(/Only the owner or HR/);
    await expect(db.as(hr(), `select issue_fine($1, current_date, 10000, 'Late')`, [emp.grace])).rejects.toThrow(/Write what happened/);
    // 5 days of a 1,900 wage = 316.66.
    await db.as(hr(), `select issue_fine($1, current_date, 30000, 'Left the post without telling the supervisor')`, [emp.grace]);
    await expect(db.as(owner(), `select issue_fine($1, current_date, 5000, 'Late three times this week')`, [emp.grace])).rejects.toThrow(/APP_LIMIT: Fines in a month can be at most 5 days' wages \(AED 316.66\)/);
    expect((await db.as(grace(), `select owed_summary() as s`)).rows[0].s.owed_fils).toBe(30000);
    expect((await db.as(ramesh(), `select * from fines`)).rowCount).toBe(0);
    expect((await notes(u.grace!)).some((n) => n.kind === 'fine')).toBe(true);
  });
});

describe('swaps', () => {
  it('staff ask to give a duty to a colleague; operations approve and the duty moves', async () => {
    const duty = await dutyAt(emp.ramesh!, '2027-01-20', '07:00', '16:00');
    const c = (await db.as(ramesh(), `select * from swap_candidates($1)`, [duty])).rows;
    expect(c.map((x) => x.full_name)).toEqual(expect.arrayContaining(['Grace Test', 'Joseph Test']));
    expect(Object.keys(c[0])).toEqual(['employee_id', 'full_name']);
    await expect(db.as(grace(), `select * from swap_candidates($1)`, [duty])).rejects.toThrow(/Duty not found/);
    const id = (await db.as(ramesh(), `select ask_swap($1, $2, 'Doctor visit') as id`, [duty, emp.joseph])).rows[0].id;
    await expect(db.as(ramesh(), `select ask_swap($1, $2)`, [duty, emp.grace])).rejects.toThrow(/already asked to swap/);
    expect((await db.as(grace(), `select * from swap_requests`)).rowCount).toBe(0);
    const w = (await db.as(ops(), `select effect from requests_waiting() where kind = 'swap'`)).rows[0];
    expect(w.effect).toMatchObject({ to_name: 'Joseph Test', duty_still_theirs: true, problems: [] });
    await db.as(ops(), `select decide_request('swap', $1, true)`, [id]);
    expect((await db.admin(`select employee_id from duties where id = $1`, [duty])).rows[0].employee_id).toBe(emp.joseph);
    expect((await notes(u.joseph!)).some((n) => n.title === 'New duty')).toBe(true);
  });

  it('a swap that breaks a planning limit needs the owner and a reason', async () => {
    // Joseph already works Monday to Saturday that week (48 hours).
    for (const day of ['2027-02-15', '2027-02-16', '2027-02-17', '2027-02-18', '2027-02-19', '2027-02-20']) await dutyAt(emp.joseph!, day, '07:00', '16:00');
    const duty = await dutyAt(emp.grace!, '2027-02-21', '07:00', '16:00');
    const id = (await db.as(grace(), `select ask_swap($1, $2) as id`, [duty, emp.joseph])).rows[0].id;
    const w = (await db.as(ops(), `select effect from requests_waiting() where kind = 'swap' and id = $1`, [id])).rows[0];
    expect(w.effect.to_week_hours_after).toBe(56);
    expect(w.effect.problems.map((p: { rule: string }) => p.rule)).toContain('week_hours');
    await expect(db.as(ops(), `select decide_request('swap', $1, true)`, [id])).rejects.toThrow(/APP_DUTY_LIMIT/);
    await expect(db.as(owner(), `select decide_request('swap', $1, true)`, [id])).rejects.toThrow(/APP_DUTY_LIMIT/);
    await db.as(owner(), `select decide_request('swap', $1, true, null, 'Joseph agreed, extra pay')`, [id]);
    expect((await db.admin(`select employee_id from duties where id = $1`, [duty])).rows[0].employee_id).toBe(emp.joseph);
  });

  it('a colleague with a hard problem cannot be asked for', async () => {
    const duty = await dutyAt(emp.grace!, '2027-01-14', '07:00', '16:00');
    // Ramesh is on duty that day already.
    await expect(db.as(grace(), `select ask_swap($1, $2)`, [duty, emp.ramesh])).rejects.toThrow(/Ramesh cannot take this duty/);
  });
});

describe('attendance fixes asked by staff', () => {
  it('staff ask, operations approve, and the correction keeps the reason', async () => {
    const r = await db.as(ops(), `insert into duties (employee_id, hotel_id, starts_at, ends_at, status)
      values ($1, $2, now() - interval '10 hours', now() - interval '1 hour', 'sent') returning id, starts_at, ends_at`, [emp.grace, marina]);
    const duty = r.rows[0];
    await expect(db.as(grace(), `select ask_attendance_fix($1, 'clock_out_at', now() + interval '1 hour', 'Forgot to clock out')`, [duty.id])).rejects.toThrow(/Choose a time near the duty/);
    await expect(db.as(ramesh(), `select ask_attendance_fix($1, 'clock_out_at', $2, 'Forgot to clock out')`, [duty.id, duty.ends_at])).rejects.toThrow(/Duty not found/);
    const id = (await db.as(grace(), `select ask_attendance_fix($1, 'clock_out_at', $2, 'Forgot to clock out') as id`, [duty.id, duty.ends_at])).rows[0].id;
    expect((await db.as(hr(), `select * from requests_waiting() where kind = 'attendance'`)).rowCount).toBe(0);
    const w = (await db.as(ops(), `select effect from requests_waiting() where kind = 'attendance'`)).rows[0];
    expect(w.effect).toMatchObject({ field: 'clock_out_at', old_at: null, reason: 'Forgot to clock out' });
    await db.as(ops(), `select decide_request('attendance', $1, true)`, [id]);
    const c = (await db.admin(`select reason, new_value from attendance_corrections where duty_id = $1`, [duty.id])).rows[0];
    expect(c.reason).toBe('Asked by staff: Forgot to clock out');
    expect((await db.admin(`select correction_id from attendance_fix_requests where id = $1`, [id])).rows[0].correction_id).toBeTruthy();
  });
});

describe('the waiting list', () => {
  it('each office role sees what it may decide; the owner sees everything', async () => {
    await db.as(hr(), `select adjust_leave($1, 'annual', 5, 'Opening balance')`, [emp.grace]);
    await db.as(grace(), `select ask_leave('annual', '2027-04-01', '2027-04-02')`);
    const d = await dutyAt(emp.ramesh!, '2027-01-27', '07:00', '16:00');
    await db.as(ramesh(), `select ask_swap($1, $2)`, [d, emp.grace]);
    const kinds = async (who: { uid: string; aal?: 'aal1' | 'aal2' }) => (await db.as(who, `select kind from requests_waiting()`)).rows.map((r) => r.kind).sort();
    expect(await kinds(hr())).toEqual(['leave']);
    expect(await kinds(ops())).toEqual(['swap']);
    expect(await kinds(accountant())).toEqual([]);
    expect(await kinds(owner())).toEqual(['leave', 'swap']);
    const c = (await db.as(owner(), `select requests_count() as c`)).rows[0].c;
    expect(c).toMatchObject({ total: 2, leave: 1, swap: 1, advance: 0 });
    await expect(db.as(ownerNoCode(), `select * from requests_waiting()`)).rejects.toThrow(/Office staff only/);
    await expect(db.as(ramesh(), `select * from requests_waiting()`)).rejects.toThrow(/Office staff only/);
    await expect(db.as(ramesh(), `select decide_request('swap', id, true) from swap_requests where status = 'pending'`)).rejects.toThrow(/cannot decide/);
  });
});

describe('messages', () => {
  it('staff message the office; office roles read and reply; other staff cannot read', async () => {
    await db.as(ramesh(), `select send_my_message('office', 'My uniform is torn, can I get a new one?')`);
    const t = (await db.as(ops(), `select * from office_threads()`)).rows;
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ kind: 'office', full_name: 'Ramesh Test', unread: 1 });
    expect((await db.as(accountant(), `select * from messages`)).rowCount).toBe(1);
    expect((await db.as(grace(), `select * from messages`)).rowCount).toBe(0);
    expect((await db.as(supervisor(), `select * from messages`)).rowCount).toBe(0);
    await expect(db.as(ramesh(), `insert into messages (thread_id, from_office, body) values ($1, true, 'Approved!')`, [t[0].thread_id])).rejects.toThrow(/permission denied/);
    await expect(db.as(grace(), `select reply_message($1, 'hi')`, [t[0].thread_id])).rejects.toThrow(/permission/);
    await db.as(ops(), `select reply_message($1, 'Come to the office on Thursday')`, [t[0].thread_id]);
    expect((await notes(u.ramesh!)).some((n) => n.title === 'Reply from the office')).toBe(true);
    const mine = (await db.as(ramesh(), `select body, from_office, read_at from messages order by created_at`)).rows;
    expect(mine.map((m) => m.from_office)).toEqual([false, true]);
    await db.as(ramesh(), `select mark_thread_read($1)`, [t[0].thread_id]);
    expect((await db.as(ramesh(), `select read_at from messages where from_office`)).rows[0].read_at).toBeTruthy();
  });

  it('a private report is seen by the owner only', async () => {
    await db.as(grace(), `select send_my_message('private_owner', 'My supervisor shouts at me')`);
    for (const who of [hr(), ops(), accountant(), supervisor(), ramesh(), ownerNoCode()]) {
      expect((await db.as(who, `select * from messages where body like 'My supervisor%'`)).rowCount).toBe(0);
    }
    expect((await db.as(hr(), `select * from office_threads() where kind = 'private_owner'`)).rowCount).toBe(0);
    expect((await db.as(owner(), `select * from office_threads() where kind = 'private_owner'`)).rowCount).toBe(1);
    expect((await notes(u.hr!)).some((n) => n.title === 'Private report')).toBe(false);
    expect((await notes(u.owner!)).some((n) => n.title === 'Private report')).toBe(true);
  });
});

describe('change history', () => {
  it('records approvals and ledger rows', async () => {
    const r = await db.admin(`select table_name, count(*)::int as n from audit_log
      where table_name in ('leave_requests', 'advance_requests', 'ledger_entries', 'swap_requests', 'fines') group by table_name order by 1`);
    expect(r.rows.map((x) => x.table_name)).toEqual(['advance_requests', 'fines', 'leave_requests', 'ledger_entries', 'swap_requests']);
  });
});
