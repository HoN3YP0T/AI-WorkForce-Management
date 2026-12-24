import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, type TestDb } from './db';

// Work across every hotel at once: the roster board, attendance problems, sending and signing off
// every hotel, staff and documents searched on the server, and approving many requests.
let db: TestDb;
const u: Record<string, string> = {};
const emp: Record<string, string> = {};
const hotel: Record<string, string> = {};
const post: Record<string, string> = {};
let steward = '';
let driver = '';

const owner = () => ({ uid: u.owner!, aal: 'aal2' as const });
const hr = () => ({ uid: u.hr!, aal: 'aal2' as const });
const ops = () => ({ uid: u.ops! });
const accountant = () => ({ uid: u.accountant!, aal: 'aal2' as const });
const supervisor = () => ({ uid: u.supervisor! });
const staff = (k: string) => ({ uid: u[k]! });

// Mondays far ahead for the roster. Attendance uses yesterday, in Dubai time.
const W1 = '2027-04-05';
const W2 = '2027-04-12';
let yesterday = '';

const duty = async (who: string, at: string, date: string, status = 'draft') =>
  (await db.admin(`insert into duties (employee_id, hotel_id, post_id, starts_at, ends_at, break_minutes, department, shift_kind, status, sent_at)
    values ($1, $2, $3, dubai_at($4::date, '07:00'), dubai_at($4::date, '16:00'), 60, 'Banquets', 'morning', $5::duty_status, case when $5 = 'draft' then null else now() end)
    returning id`, [emp[who], hotel[at], post[at], date, status])).rows[0].id as string;
const punch = async (id: string, who: string, kind: string, offset: string) =>
  db.admin(`insert into attendance_events (duty_id, employee_id, kind, punched_at, device_time, lat, lng, accuracy_m, distance_m, selfie_path, offline)
    select id, $2, $3::punch_kind, starts_at + $4::interval, starts_at + $4::interval, 25.11, 55.13, 10, 10, 'x/y.jpg', false from duties where id = $1`, [id, emp[who], kind, offset]);

beforeAll(async () => {
  db = await freshDb('workforce_test_allhotels');
  for (const [key, role] of [['owner', 'owner'], ['hr', 'hr'], ['ops', 'operations'], ['accountant', 'accountant'], ['supervisor', 'supervisor']] as const) {
    await db.admin(`insert into staff_invites (email, role, full_name) values ($1, $2, $3)`, [`${key}@test.local`, role, key]);
    u[key] = await db.signUp(`${key}@test.local`);
  }
  steward = (await db.admin(`select id from job_roles where name = 'Steward'`)).rows[0].id;
  driver = (await db.admin(`select id from job_roles where name = 'Driver'`)).rows[0].id;
  let no = 7000;
  for (const [key, name, j] of [['a', 'Asha Tamang', steward], ['b', 'Bilal Khan', steward], ['c', 'Carla Reyes', steward], ['d', 'Dawa Tamang', driver]] as const) {
    emp[key] = (await db.as(hr(), `insert into employees (staff_no, full_name, email, phone, job_role_id, joined_on)
      values ($1, $2, $3, $4, $5, '2023-03-01') returning id`, [no, name, `${key}@test.local`, `+971 50 100 ${no++}`, j])).rows[0].id;
    await db.as(hr(), `insert into documents (employee_id, doc_type, expires_on) values ($1, 'passport', '2031-01-01')`, [emp[key]]);
    u[key] = await db.signUp(`${key}@test.local`);
  }
  const morning = (await db.as(ops(), `insert into shift_templates (name, kind, start_time, end_time, break_minutes) values ('Morning', 'morning', '07:00', '16:00', 60) returning id`)).rows[0].id;
  for (const [key, name, count] of [['one', 'Azure Bay', 2], ['two', 'Bay Lights', 1], ['quiet', 'Cedar Court', 0]] as const) {
    hotel[key] = (await db.as(ops(), `insert into hotels (name, short_name, lat, lng, clock_radius_m) values ($1, $1, 25.11, 55.13, 200) returning id`, [name])).rows[0].id;
    if (count) post[key] = (await db.as(ops(), `insert into hotel_posts (hotel_id, department, job_role_id, shift_template_id, count_needed, valid_from)
      values ($1, 'Banquets', $2, $3, $4, '2026-01-01') returning id`, [hotel[key], steward, morning, count])).rows[0].id;
  }
  await db.admin(`insert into supervisor_hotels (profile_id, hotel_id) values ($1, $2)`, [u.supervisor, hotel.one]);
  yesterday = (await db.admin(`select to_char(dubai_today() - 1, 'YYYY-MM-DD') as d`)).rows[0].d;
});

afterAll(async () => {
  await db?.close();
});

describe('roster board', () => {
  it('shows what each hotel needs, what is empty and what is not sent', async () => {
    await duty('a', 'one', W1);
    await duty('c', 'two', W1);
    const r = await db.as(ops(), `select * from roster_board($1::date)`, [W1]);
    expect(r.rows.map((x) => x.hotel_name)).toEqual(['Azure Bay', 'Bay Lights', 'Cedar Court']);
    expect(r.rows[0]).toMatchObject({ needed: [2, 2, 2, 2, 2, 2, 2], missing: [1, 2, 2, 2, 2, 2, 2], drafts: 1, sent: 0 });
    expect(r.rows[1]).toMatchObject({ missing: [0, 1, 1, 1, 1, 1, 1], drafts: 1 });
    expect(r.rows[2]).toMatchObject({ needed: [0, 0, 0, 0, 0, 0, 0], missing: [0, 0, 0, 0, 0, 0, 0], drafts: 0 });
  });

  it('is for the office only', async () => {
    await expect(db.as(staff('a'), `select * from roster_board($1::date)`, [W1])).rejects.toThrow(/APP_DENIED/);
    await expect(db.as(supervisor(), `select * from roster_board($1::date)`, [W1])).rejects.toThrow(/APP_DENIED/);
    await expect(db.as({ uid: null }, `select * from roster_board($1::date)`, [W1])).rejects.toThrow(/permission denied/);
  });

  it('sends every hotel in one step, one alert for each person, and only that week', async () => {
    await duty('a', 'two', '2027-04-06'); // the same person at a second hotel
    const later = await duty('b', 'one', W2);
    await expect(db.as(hr(), `select send_roster_all($1::date)`, [W1])).rejects.toThrow(/APP_DENIED/);
    const r = await db.as(ops(), `select send_roster_all($1::date) as r`, [W1]);
    expect(r.rows[0].r).toEqual({ duties: 3, hotels: 2, people: 2 });
    const n = await db.admin(`select count(*)::int as n from notifications where profile_id = $1 and payload ->> 'week_start' = $2`, [u.a, W1]);
    expect(n.rows[0].n).toBe(1);
    expect((await db.admin(`select status from duties where id = $1`, [later])).rows[0].status).toBe('draft');
    expect((await db.admin(`select sum(duty_count)::int as n from roster_sends where week_start = $1`, [W1])).rows[0].n).toBe(3);
    const again = await db.as(owner(), `select send_roster_all($1::date) as r`, [W1]);
    expect(again.rows[0].r).toEqual({ duties: 0, hotels: 0, people: 0 });
  });
});

describe('attendance at every hotel', () => {
  it('lists only the duties that need someone', async () => {
    const late = await duty('a', 'one', yesterday, 'sent');
    await punch(late, 'a', 'clock_in', '30 minutes');
    await punch(late, 'a', 'clock_out', '9 hours');
    const open = await duty('b', 'one', yesterday, 'sent');
    await punch(open, 'b', 'clock_in', '-5 minutes');
    const good = await duty('c', 'two', yesterday, 'sent');
    await punch(good, 'c', 'clock_in', '-5 minutes');
    await punch(good, 'c', 'clock_out', '9 hours');
    for (const id of [late, open, good]) await db.admin(`select rebuild_attendance($1)`, [id]);

    const p = await db.as(ops(), `select full_name, problem, locked from attendance_problems($1::date)`, [yesterday]);
    expect(p.rows).toEqual([
      { full_name: 'Bilal Khan', problem: 'no_clock_out', locked: false },
      { full_name: 'Asha Tamang', problem: 'late', locked: false },
    ]);
    const h = await db.as(ops(), `select hotel_name, duties, clocked_in, late, no_clock_out, absent from attendance_hotels($1::date)`, [yesterday]);
    expect(h.rows[0]).toEqual({ hotel_name: 'Azure Bay', duties: 2, clocked_in: 2, late: 1, no_clock_out: 1, absent: 0 });
    expect(h.rows[1]).toMatchObject({ hotel_name: 'Bay Lights', duties: 1, clocked_in: 1, late: 0 });
  });

  it('a supervisor sees their own hotel, staff see nothing', async () => {
    const h = await db.as(supervisor(), `select hotel_name from attendance_hotels($1::date)`, [yesterday]);
    expect(h.rows).toEqual([{ hotel_name: 'Azure Bay' }]);
    expect((await db.as(staff('a'), `select * from attendance_problems($1::date)`, [yesterday])).rows).toHaveLength(0);
    expect((await db.as(staff('a'), `select * from attendance_hotels($1::date)`, [yesterday])).rows).toHaveLength(0);
  });

  it('signs off the hotels that are ready and says why the others are not', async () => {
    await expect(db.as(accountant(), `select sign_off_all($1::date)`, [yesterday])).rejects.toThrow(/APP_DENIED/);
    const r = (await db.as(ops(), `select sign_off_all($1::date) as r`, [yesterday])).rows[0].r;
    expect(r.done).toBe(1);
    expect(r.left).toHaveLength(1);
    expect(r.left[0]).toMatchObject({ hotel: 'Azure Bay' });
    expect(r.left[0].reason).not.toMatch(/^APP_/);
    const so = await db.admin(`select h.name from attendance_signoffs s join hotels h on h.id = s.hotel_id`);
    expect(so.rows).toEqual([{ name: 'Bay Lights' }]);
  });
});

describe('staff searched on the server', () => {
  const names = async (who: Parameters<TestDb['as']>[0], args: string, params: unknown[] = []) => {
    const r = (await db.as(who, `select staff_page(${args}) as r`, params)).rows[0].r;
    return { total: r.total as number, names: (r.rows as { full_name: string }[]).map((x) => x.full_name) };
  };

  it('finds by words in any order, staff number and phone', async () => {
    expect(await names(hr(), `'tamang asha'`)).toEqual({ total: 1, names: ['Asha Tamang'] });
    expect(await names(hr(), `'TAMANG'`)).toEqual({ total: 2, names: ['Asha Tamang', 'Dawa Tamang'] });
    expect(await names(hr(), `'7002'`)).toEqual({ total: 1, names: ['Carla Reyes'] });
    expect(await names(hr(), `'501007001'`)).toEqual({ total: 1, names: ['Bilal Khan'] });
    expect(await names(hr(), `'100%'`)).toEqual({ total: 0, names: [] });
  });

  it('gives one page with the true total', async () => {
    expect(await names(hr(), `p_limit => 2, p_offset => 2`)).toEqual({ total: 4, names: ['Carla Reyes', 'Dawa Tamang'] });
    expect(await names(hr(), `p_job => $1`, [driver])).toEqual({ total: 1, names: ['Dawa Tamang'] });
    expect(await names(hr(), `p_status => 'left'`)).toEqual({ total: 0, names: [] });
  });

  it('keeps the reader inside their own access', async () => {
    expect(await names(staff('a'), '')).toEqual({ total: 1, names: ['Asha Tamang'] });
    expect((await db.as(staff('a'), `select staff_ids() as r`)).rows[0].r).toEqual([emp.a]);
    expect((await db.as(ops(), `select staff_ids() as r`)).rows[0].r).toHaveLength(4);
  });
});

describe('documents to renew', () => {
  it('counts all of them and returns one page, soonest first', async () => {
    for (const [k, days] of [['a', -3], ['b', 10], ['c', 60], ['d', 200]] as const) {
      await db.admin(`insert into documents (employee_id, doc_type, expires_on) values ($1, 'health_card', dubai_today() + $2::int)`, [emp[k], days]);
    }
    const page = async (args: string) => (await db.as(hr(), `select documents_page(${args}) as r`)).rows[0].r;
    const all = await page(`90, p_limit => 2`);
    expect(all).toMatchObject({ total: 3, expired: 1, in_30: 1, later: 1 });
    expect(all.rows.map((x: { full_name: string }) => x.full_name)).toEqual(['Asha Tamang', 'Bilal Khan']);
    expect((await page(`90, p_limit => 2, p_offset => 2`)).rows).toHaveLength(1);
    expect(await page(`90, 'carla'`)).toMatchObject({ total: 1, later: 1 });
    expect(await page(`90, null, 'passport'`)).toMatchObject({ total: 0, rows: [] });
  });
});

describe('approve many requests', () => {
  it('approves the good ones, reports the rest, and keeps the rules', async () => {
    const ask = async (k: string, from: string, to: string) =>
      (await db.admin(`insert into leave_requests (employee_id, leave_type, start_date, end_date, days, status)
        values ($1, 'unpaid', $2::date, $3::date, $3::date - $2::date + 1, 'pending') returning id`, [emp[k], from, to])).rows[0].id as string;
    const first = await ask('b', '2027-06-01', '2027-06-03');
    const second = await ask('c', '2027-06-01', '2027-06-02');
    const gone = '00000000-0000-0000-0000-00000000dead';
    const items = JSON.stringify([{ kind: 'leave', id: first }, { kind: 'leave', id: gone }, { kind: 'leave', id: second }]);
    await expect(db.as(staff('a'), `select approve_requests($1::jsonb)`, [items])).rejects.toThrow(/APP_DENIED/);
    const r = (await db.as(owner(), `select approve_requests($1::jsonb) as r`, [items])).rows[0].r;
    expect(r.done).toBe(2);
    expect(r.failed).toHaveLength(1);
    expect(r.failed[0]).toMatchObject({ kind: 'leave', id: gone });
    const st = await db.admin(`select status::text from leave_requests where id = any($1::uuid[])`, [[first, second]]);
    expect(st.rows.every((x) => x.status === 'approved')).toBe(true);
    const twice = (await db.as(owner(), `select approve_requests($1::jsonb) as r`, [JSON.stringify([{ kind: 'leave', id: first }])])).rows[0].r;
    expect(twice.done).toBe(0);
  });
});
