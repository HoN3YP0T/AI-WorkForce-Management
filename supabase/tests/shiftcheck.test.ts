import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, type TestDb } from './db';

// Shift start check, and the office clocking someone in when their phone could not.
let db: TestDb;
const u: Record<string, string> = {};
const emp: Record<string, string> = {};
const duty: Record<string, string> = {};
let hotel = '';
const hr = () => ({ uid: u.hr!, aal: 'aal2' as const });
const ops = () => ({ uid: u.ops! });
const staff = (k: string) => ({ uid: u[k]! });

beforeAll(async () => {
  db = await freshDb('workforce_test_shiftcheck');
  for (const [key, role] of [['hr', 'hr'], ['ops', 'operations']] as const) {
    await db.admin(`insert into staff_invites (email, role, full_name) values ($1, $2, $3)`, [`${key}@test.local`, role, key]);
    u[key] = await db.signUp(`${key}@test.local`);
  }
  const job = (await db.admin(`select id from job_roles where name = 'Steward'`)).rows[0].id;
  let no = 8000;
  for (const key of ['a', 'b', 'c']) {
    const r = await db.as(hr(), `insert into employees (staff_no, full_name, email, phone, job_role_id, joined_on)
      values ($1, $2, $3, '+971501234567', $4, '2023-03-01') returning id`, [no++, key.toUpperCase() + ' Person', `${key}@test.local`, job]);
    emp[key] = r.rows[0].id;
    await db.as(hr(), `insert into documents (employee_id, doc_type, expires_on) values ($1, 'passport', '2031-01-01')`, [emp[key]]);
    u[key] = await db.signUp(`${key}@test.local`);
  }
  hotel = (await db.as(ops(), `insert into hotels (name, short_name, lat, lng, clock_radius_m) values ('Marina Crest', 'Marina', 25.08, 55.14, 200) returning id`)).rows[0].id;
  // A shift that started 20 minutes ago (truncated to the minute so all three share one start time).
  for (const key of ['a', 'b', 'c']) {
    duty[key] = (await db.admin(`insert into duties (employee_id, hotel_id, starts_at, ends_at, work_date, break_minutes, shift_kind, status)
      values ($1, $2, date_trunc('minute', now()) - interval '20 minutes', date_trunc('minute', now()) + interval '8 hours', dubai_today(), 60, 'morning', 'sent') returning id`,
      [emp[key], hotel])).rows[0].id;
  }
});

afterAll(async () => {
  await db?.close();
});

describe('shift start check', () => {
  it('shows each running shift with who is missing', async () => {
    const r = (await db.as(ops(), `select * from shift_check()`)).rows;
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ hotel_short: 'Marina', expected: 3, clocked_in: 0 });
    expect(r[0].missing.map((m: { full_name: string }) => m.full_name)).toEqual(['A Person', 'B Person', 'C Person']);
  });

  it('the office can clock someone in, with a reason kept', async () => {
    await db.as(ops(), `select correct_attendance($1, 'clock_in_at', now() - interval '18 minutes', 'Phone had no internet, confirmed by office')`, [duty.a]);
    const r = (await db.as(ops(), `select * from shift_check()`)).rows[0];
    expect(r.clocked_in).toBe(1);
    expect(r.missing.map((m: { full_name: string }) => m.full_name)).toEqual(['B Person', 'C Person']);
    const c = (await db.admin(`select reason, status from attendance_corrections where duty_id = $1`, [duty.a])).rows[0];
    expect(c).toMatchObject({ status: 'approved' });
    await expect(db.as(ops(), `select correct_attendance($1, 'clock_in_at', now(), 'no')`, [duty.b])).rejects.toThrow(/reason/i);
  });

  it('sends one summary per shift, once', async () => {
    expect((await db.admin(`select queue_shift_checks() as n`)).rows[0].n).toBe(1);
    expect((await db.admin(`select queue_shift_checks() as n`)).rows[0].n).toBe(0);
    const n = (await db.admin(`select title, body from notifications where kind = 'shift_check' limit 1`)).rows[0];
    expect(n.title).toMatch(/Marina \d\d:\d\d: 1 of 3 in/);
    expect(n.body).toBe('Not in yet: B Person, C Person.');
  });

  it('staff cannot see the shift check', async () => {
    expect((await db.as(staff('a'), `select * from shift_check()`)).rows).toHaveLength(0);
  });
});
