import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, type TestDb } from './db';

// Office tools: quick staffing, open shifts, copy every hotel, group messages,
// the hotel month report and changes to many staff at once.
let db: TestDb;
const u: Record<string, string> = {};
const emp: Record<string, string> = {};
const job: Record<string, string> = {};
let azure = '';
let morning = '';
let stewardPost = '';

const owner = () => ({ uid: u.owner!, aal: 'aal2' as const });
const hr = () => ({ uid: u.hr!, aal: 'aal2' as const });
const ops = () => ({ uid: u.ops! });
const accountant = () => ({ uid: u.accountant!, aal: 'aal2' as const });
const supervisor = () => ({ uid: u.supervisor! });
const staff = (k: string) => ({ uid: u[k]! });

// 2027-04-05 is a Monday.
const D1 = '2027-04-05';
const D2 = '2027-04-06';

beforeAll(async () => {
  db = await freshDb('workforce_test_office');
  for (const [key, role] of [['owner', 'owner'], ['hr', 'hr'], ['ops', 'operations'], ['accountant', 'accountant'], ['supervisor', 'supervisor']] as const) {
    await db.admin(`insert into staff_invites (email, role, full_name) values ($1, $2, $3)`, [`${key}@test.local`, role, key]);
    u[key] = await db.signUp(`${key}@test.local`);
  }
  for (const name of ['Steward', 'Housekeeping']) {
    job[name] = (await db.admin(`select id from job_roles where name = $1`, [name])).rows[0].id;
  }
  let no = 5000;
  for (const [key, j] of [['s1', 'Steward'], ['s2', 'Steward'], ['s3', 'Steward'], ['h1', 'Housekeeping'], ['h2', 'Housekeeping'], ['h3', 'Housekeeping']] as const) {
    const r = await db.as(hr(), `insert into employees (staff_no, full_name, email, phone, job_role_id, joined_on)
      values ($1, $2, $3, '+971501234567', $4, '2023-03-01') returning id`, [no++, key.toUpperCase() + ' Test', `${key}@test.local`, job[j]]);
    emp[key] = r.rows[0].id;
    await db.as(hr(), `insert into documents (employee_id, doc_type, expires_on) values ($1, 'passport', '2031-01-01')`, [emp[key]]);
  }
  for (const key of ['s1', 's2', 's3']) u[key] = await db.signUp(`${key}@test.local`);
  azure = (await db.as(ops(), `insert into hotels (name, short_name, lat, lng, clock_radius_m) values ('Azure Bay Resort', 'Azure Bay', 25.11, 55.13, 200) returning id`)).rows[0].id;
  morning = (await db.as(ops(), `insert into shift_templates (name, kind, start_time, end_time, break_minutes) values ('Morning', 'morning', '07:00', '16:00', 60) returning id`)).rows[0].id;
  stewardPost = (await db.as(ops(), `insert into hotel_posts (hotel_id, department, job_role_id, shift_template_id, count_needed, valid_from)
    values ($1, 'Banquets', $2, $3, 2, '2026-01-01') returning id`, [azure, job.Steward, morning])).rows[0].id;
});

afterAll(async () => {
  await db?.close();
});

describe('quick staffing', () => {
  it('lists each job with free staff and empty places', async () => {
    const r = await db.as(ops(), `select job_role, free_staff, empty_places from quick_staff_jobs($1, array[$2::date])`, [azure, D1]);
    const by = Object.fromEntries(r.rows.map((x) => [x.job_role, x]));
    expect(by.Steward).toMatchObject({ free_staff: 3, empty_places: 2 });
    expect(by.Housekeeping).toMatchObject({ free_staff: 3, empty_places: 0 });
  });

  it('only the owner and operations can use it', async () => {
    await expect(db.as(hr(), `select * from quick_staff_jobs($1, array[$2::date])`, [azure, D1])).rejects.toThrow(/APP_DENIED/);
    await expect(db.as(staff('s1'), `select quick_assign($1, $2, array[$3::date], array[$4::uuid], true)`, [azure, morning, D1, emp.s1])).rejects.toThrow(/APP_DENIED/);
  });

  it('suggests people for one job', async () => {
    const r = await db.as(ops(), `select full_name, blocked, free_all_days from quick_staff_people($1, $2, array[$3::date, $4::date], $5)`, [azure, morning, D1, D2, job.Steward]);
    expect(r.rows).toHaveLength(3);
    expect(r.rows.every((x) => !x.blocked && x.free_all_days)).toBe(true);
  });

  it('gives one duty per person per day, sends them and tells each person once', async () => {
    const r = await db.as(ops(), `select quick_assign($1, $2, array[$3::date, $4::date], array[$5::uuid, $6::uuid, $7::uuid], true) as x`,
      [azure, morning, D1, D2, emp.s1, emp.s2, emp.h1]);
    expect(r.rows[0].x).toMatchObject({ done: 6, failed: [] });
    const d = await db.admin(`select employee_id, status, post_id, department from duties where hotel_id = $1 order by work_date`, [azure]);
    expect(d.rows).toHaveLength(6);
    expect(d.rows.every((x) => x.status === 'sent')).toBe(true);
    expect(d.rows.find((x) => x.employee_id === emp.s1).post_id).toBe(stewardPost);
    expect(d.rows.find((x) => x.employee_id === emp.h1).department).toBe('Housekeeping');
    const n = await db.as(staff('s1'), `select title, body from notifications where kind = 'duty_change'`);
    expect(n.rows).toHaveLength(1);
    expect(n.rows[0].body).toMatch(/Mon 5, Tue 6, 07:00 to 16:00 at Azure Bay/);
    const mine = await db.as(staff('s1'), `select change_summary from my_duties($1, $2)`, [D1, D2]);
    expect(mine.rows[0].change_summary).toMatch(/New duty/);
  });

  it('skips a day the person already works and lists it', async () => {
    const r = await db.as(ops(), `select quick_assign($1, $2, array[$3::date], array[$4::uuid, $5::uuid], false) as x`, [azure, morning, D1, emp.s1, emp.s3]);
    expect(r.rows[0].x.done).toBe(1);
    expect(r.rows[0].x.failed).toEqual([expect.objectContaining({ name: 'S1 Test', reason: 'Already has a duty that day' })]);
    const draft = await db.admin(`select status from duties where employee_id = $1`, [emp.s3]);
    expect(draft.rows[0].status).toBe('draft');
  });
});

describe('open shifts', () => {
  let day = '';
  beforeAll(async () => {
    day = (await db.admin(`select (dubai_today() + 3)::text as d`)).rows[0].d;
  });

  it('staff see empty places for their job on days they are free', async () => {
    const r = await db.as(staff('s1'), `select hotel_name, work_date::text, missing from my_open_shifts(7) where work_date = $1`, [day]);
    expect(r.rows).toEqual([{ hotel_name: 'Azure Bay Resort', work_date: day, missing: 2 }]);
  });

  it('staff ask, the office sees it and approves; the last place declines the rest', async () => {
    const ids: Record<string, string> = {};
    for (const k of ['s1', 's2', 's3']) {
      ids[k] = (await db.as(staff(k), `select claim_open_shift($1, $2::date, 'I can come') as id`, [stewardPost, day])).rows[0].id;
    }
    await expect(db.as(staff('s1'), `select claim_open_shift($1, $2::date)`, [stewardPost, day])).rejects.toThrow(/already asked/);
    const w = await db.as(ops(), `select full_name, still_missing from open_shift_claims_waiting()`);
    expect(w.rows).toHaveLength(3);
    await expect(db.as(hr(), `select decide_open_shift($1, true)`, [ids.s2])).rejects.toThrow(/APP_DENIED/);
    expect((await db.as(ops(), `select decide_open_shift($1, true) as x`, [ids.s2])).rows[0].x.status).toBe('approved');
    const last = (await db.as(ops(), `select decide_open_shift($1, true) as x`, [ids.s3])).rows[0].x;
    expect(last.others_declined).toBe(1);
    const s1 = await db.as(staff('s1'), `select status, decision_note from open_shift_claims where id = $1`, [ids.s1]);
    expect(s1.rows[0]).toEqual({ status: 'declined', decision_note: 'The shift was filled' });
    const duty = await db.as(staff('s2'), `select status from my_duties($1::date, $1::date)`, [day]);
    expect(duty.rows[0].status).toBe('sent');
    const gone = await db.as(staff('s1'), `select * from my_open_shifts(7) where work_date = $1`, [day]);
    expect(gone.rows).toHaveLength(0);
  });

  it('staff can cancel a waiting request', async () => {
    const d2 = (await db.admin(`select (dubai_today() + 4)::text as d`)).rows[0].d;
    const id = (await db.as(staff('s1'), `select claim_open_shift($1, $2::date) as id`, [stewardPost, d2])).rows[0].id;
    await db.as(staff('s1'), `select cancel_open_shift_claim($1)`, [id]);
    await expect(db.as(staff('s1'), `select cancel_open_shift_claim($1)`, [id])).rejects.toThrow(/no longer be cancelled/);
  });
});

describe('copy every hotel', () => {
  it('copies last week into next week as drafts for all hotels', async () => {
    const r = await db.as(ops(), `select copy_last_week_all('2027-04-12') as x`);
    expect(r.rows[0].x).toMatchObject({ copied: 7, hotels: 1 });
    await expect(db.as(hr(), `select copy_last_week_all('2027-04-12')`)).rejects.toThrow(/APP_DENIED/);
  });
});

describe('group messages', () => {
  it('reaches everyone picked who has the app', async () => {
    const r = await db.as(ops(), `select message_staff(array[$1, $2, $3]::uuid[], 'Uniform check', 'Bring your black shoes on Friday') as x`, [emp.s1, emp.s2, emp.h1]);
    expect(r.rows[0].x).toMatchObject({ staff: 3, reached: 2 });
    const n = await db.as(staff('s2'), `select title from notifications where kind = 'message_group'`);
    expect(n.rows[0].title).toBe('Uniform check');
    await expect(db.as(accountant(), `select message_staff(array[$1]::uuid[], 'Hi', 'Hello there')`, [emp.s1])).rejects.toThrow(/APP_DENIED/);
  });
});

describe('hotel month report', () => {
  it('counts sent duties per person, not drafts', async () => {
    const r = await db.as(accountant(), `select full_name, duties, days_worked from hotel_month_report($1, '2027-04-01')`, [azure]);
    expect(r.rows.map((x) => [x.full_name, x.duties])).toEqual([['H1 Test', 2], ['S1 Test', 2], ['S2 Test', 2]]);
    await expect(db.as(supervisor(), `select * from hotel_month_report($1, '2027-04-01')`, [azure])).rejects.toThrow(/APP_DENIED/);
  });
});

describe('changes to many staff', () => {
  it('gives a pay rise to everyone who has pay set and lists the rest', async () => {
    await db.as(owner(), `insert into employee_pay_terms (employee_id, valid_from, basic_fils) values ($1, '2026-01-01', 150000)`, [emp.h2]);
    const r = await db.as(accountant(), `select bulk_staff_change(array[$1, $2]::uuid[], 'pay_rise', '{"from":"2027-01-01","percent":10}') as x`, [emp.h2, emp.h3]);
    expect(r.rows[0].x).toEqual({ done: 1, failed: [{ name: 'H3 Test', reason: 'Has no pay set yet' }] });
    const t = await db.admin(`select valid_from::text, valid_to::text, basic_fils from employee_pay_terms where employee_id = $1 order by valid_from`, [emp.h2]);
    expect(t.rows).toEqual([
      { valid_from: '2026-01-01', valid_to: '2026-12-31', basic_fils: '150000' },
      { valid_from: '2027-01-01', valid_to: null, basic_fils: '165000' },
    ]);
  });

  it('changes the job of many staff', async () => {
    const r = await db.as(hr(), `select bulk_staff_change(array[$1]::uuid[], 'job_role', $2) as x`, [emp.h3, JSON.stringify({ job_role_id: job.Steward })]);
    expect(r.rows[0].x.done).toBe(1);
    expect((await db.admin(`select job_role_id from employees where id = $1`, [emp.h3])).rows[0].job_role_id).toBe(job.Steward);
  });

  it('marks staff as left and cancels their later duties', async () => {
    await db.as(ops(), `select quick_assign($1, $2, array['2027-05-03'::date], array[$3::uuid], true)`, [azure, morning, emp.h2]);
    await expect(db.as(ops(), `select bulk_staff_change(array[$1]::uuid[], 'mark_left', '{}')`, [emp.h2])).rejects.toThrow(/APP_DENIED/);
    const r = await db.as(hr(), `select bulk_staff_change(array[$1]::uuid[], 'mark_left', '{"left_on":"2027-04-30","reason":"Went home"}') as x`, [emp.h2]);
    expect(r.rows[0].x.done).toBe(1);
    const d = await db.admin(`select status from duties where employee_id = $1 and work_date = '2027-05-03'`, [emp.h2]);
    expect(d.rows[0].status).toBe('cancelled');
  });
});
