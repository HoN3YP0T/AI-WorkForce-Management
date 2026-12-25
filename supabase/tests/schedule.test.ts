import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, type TestDb } from './db';

// The weekly schedule: a hotel needs staff only on the days picked for that week.
let db: TestDb;
const u: Record<string, string> = {};
const emp: Record<string, string> = {};
let creek = '', fixed = '', morning = '', evening = '', waiter = '', steward = '', post = '';

const ops = () => ({ uid: u.ops! });
// Weeks from the Monday two weeks ahead, so no day is ever over.
let mon = '';
const day = (n: number) => { const d = new Date(`${mon}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
type Line = { post_id: string; job: string; needed: number[]; given: number[]; usual: number; last_day: string | null };
type Hotel = { id: string; fixed_week: boolean; extra: number[]; told: number[]; lines: Line[] };
const call = async (sql: string, params: unknown[] = [], who: { uid: string; aal?: 'aal2' } = ops()) => (await db.as(who, `select ${sql} as r`, params)).rows[0].r;
const week = async (h: string, d = mon): Promise<Hotel> => (await call('week_schedule($1)', [d])).hotels.find((x: Hotel) => x.id === h);
const set = (items: object[]) => call('set_schedule($1::jsonb)', [JSON.stringify(items)]);
const missing = async (h: string, a: string, b: string) => (await db.as(ops(), `select work_date::text d, sum(missing)::int n from open_posts($1, $2, $3) group by 1 order by 1`, [a, b, h])).rows.map((r) => [r.d, r.n]);
const alerts = async (k: string) => (await db.admin(`select title from notifications where profile_id = $1 order by created_at, id`, [u[k]])).rows.map((r) => r.title);

beforeAll(async () => {
  db = await freshDb('workforce_test_schedule');
  mon = (await db.admin(`select (date_trunc('week', dubai_today())::date + 14)::text d`)).rows[0].d;
  for (const [key, role] of [['ops', 'operations'], ['acc', 'accountant']] as const) {
    await db.admin(`insert into staff_invites (email, role, full_name) values ($1, $2, $3)`, [`${key}@test.local`, role, key]);
    u[key] = await db.signUp(`${key}@test.local`);
  }
  const job = async (n: string) => (await db.admin(`select id from job_roles where name = $1`, [n])).rows[0].id;
  waiter = await job('Waiter'); steward = await job('Steward');
  let no = 8200;
  for (const key of ['a', 'b', 'c', 'd']) {
    emp[key] = (await db.admin(`insert into employees (staff_no, full_name, email, phone, job_role_id, joined_on)
      values ($1, $2, $3, '+971501234567', $4, '2023-03-01') returning id`, [no++, `${key} Test`, `${key}@test.local`, waiter])).rows[0].id;
    await db.admin(`insert into documents (employee_id, doc_type, expires_on) values ($1, 'passport', '2031-01-01')`, [emp[key]]);
    u[key] = await db.signUp(`${key}@test.local`);
  }
  const hotel = async (n: string, f: boolean) => (await db.admin(`insert into hotels (name, short_name, lat, lng, clock_radius_m, fixed_week) values ($1, $1, 25.11, 55.13, 200, $2) returning id`, [n, f])).rows[0].id;
  creek = await hotel('Creek', false); fixed = await hotel('Fixed', true);
  const shift = async (n: string, k: string, a: string, b: string) => (await db.admin(`insert into shift_templates (name, kind, start_time, end_time, break_minutes) values ($1, $2, $3, $4, 60) returning id`, [n, k, a, b])).rows[0].id;
  morning = await shift('Morning', 'morning', '07:00', '16:00'); evening = await shift('Evening', 'evening', '14:00', '23:00');
  post = (await db.admin(`insert into hotel_posts (hotel_id, department, job_role_id, shift_template_id, count_needed, weekdays) values ($1, 'Restaurant', $2, $3, 3, '{1,2,3,4,5}') returning id`, [fixed, waiter, morning])).rows[0].id;
});
afterAll(async () => { await db?.close(); });

describe('weekly schedule', () => {
  it('a hotel without a fixed week needs nobody until days are picked', async () => {
    expect(await week(creek)).toMatchObject({ fixed_week: false, lines: [] });
    await set([{ hotel_id: creek, job_role_id: waiter, shift_template_id: morning, date: day(0), needed: 2 }, { hotel_id: creek, job_role_id: waiter, shift_template_id: morning, date: day(2), needed: 4 },
      { hotel_id: creek, job_role_id: steward, shift_template_id: evening, date: day(2), needed: 1 }]);
    const w = await week(creek);
    expect(w.lines.map((l) => [l.job, l.needed])).toEqual([['Waiter', [2, 0, 4, 0, 0, 0, 0]], ['Steward', [0, 0, 1, 0, 0, 0, 0]]]);
    expect(w.lines[0]).toMatchObject({ usual: 4, last_day: day(2) });
    expect(await missing(creek, day(0), day(13))).toEqual([[day(0), 2], [day(2), 5]]);
  });

  it('a fixed week repeats, and one day can be different', async () => {
    expect((await week(fixed)).lines[0]!.needed).toEqual([3, 3, 3, 3, 3, 0, 0]);
    const p = { post_id: post, date: day(1) };
    await set([{ ...p, needed: 0 }, { post_id: post, date: day(5), needed: 2 }]);
    expect((await week(fixed)).lines[0]!.needed).toEqual([3, 0, 3, 3, 3, 2, 0]);
    expect((await week(fixed, day(7))).lines[0]!.needed).toEqual([3, 3, 3, 3, 3, 0, 0]);
    await set([{ ...p, needed: 3 }, { post_id: post, date: day(5), needed: 0 }]);
    expect((await db.admin(`select count(*)::int n from post_days where post_id = $1`, [post])).rows[0].n).toBe(0);
  });

  it('filling, giving and counting follow the picked days', async () => {
    const plan = await call('auto_fill_plan($1, $2, $3)', [day(0), day(6), creek]);
    expect(plan.items.map((x: { work_date: string }) => x.work_date).sort()).toEqual([day(0), day(0), day(2), day(2), day(2), day(2)]);
    await call('auto_fill_apply($1::jsonb, true)', [JSON.stringify(plan.items)]);
    const w = (await week(creek)).lines[0]!;
    expect(w.given).toEqual([2, 0, 4, 0, 0, 0, 0]);
    // A duty on a day the hotel is not on the schedule is still seen, next to the places.
    await call(`give_duties($1::uuid[], $2, $3::date[], $4::jsonb)`, [[emp.a], creek, [day(4)], JSON.stringify({ shift: morning })]);
    expect(await week(creek)).toMatchObject({ extra: [0, 0, 0, 0, 1, 0, 0], told: [2, 0, 4, 0, 1, 0, 0] });
    expect(await missing(creek, day(0), day(6))).toEqual([[day(0), 0], [day(2), 1]]);
  });

  it('copies the schedule and the people to the next week, only for the picked days', async () => {
    expect(await call('copy_schedule($1)', [day(7)])).toEqual({ hotels: 1, places: 7 });
    expect((await week(creek, day(7))).lines[0]!.needed).toEqual([2, 0, 4, 0, 0, 0, 0]);
    expect(await call('copy_schedule($1)', [day(7)])).toEqual({ hotels: 0, places: 0 });   // already picked
    await set([{ post_id: (await week(creek)).lines[0]!.post_id, date: day(9), needed: 1 }]);
    expect(await call('copy_last_week($1, $2)', [creek, day(7)])).toEqual({ copied: 3, skipped: [] });
    expect((await week(creek, day(7)))).toMatchObject({ extra: [0, 0, 0, 0, 0, 0, 0] });
  });

  it('a day that is not needed any more takes back its duties and tells the people once', async () => {
    const line = (await week(creek)).lines[0]!;
    const before = await alerts('b');
    await set([{ post_id: line.post_id, date: day(2), needed: 0 }]);
    expect((await week(creek)).lines[0]!.given[2]).toBe(4);   // nothing is cancelled without asking
    expect(await call('cancel_not_needed($1, $2::date[])', [creek, [day(2)]])).toBe(4);
    expect((await week(creek)).lines[0]!).toMatchObject({ needed: [2, 0, 0, 0, 0, 0, 0], given: [2, 0, 0, 0, 0, 0, 0] });
    expect((await alerts('b')).slice(before.length)).toEqual(['Duty cancelled']);
    // Drafts of the next week go without an alert.
    await set([{ post_id: line.post_id, date: day(7), needed: 0 }]);
    expect(await call('cancel_not_needed($1, $2::date[])', [creek, [day(7)]])).toBe(0);
    expect((await week(creek, day(7))).lines[0]!.given[0]).toBe(0);
  });

  it('a hotel can start and stop having a fixed week', async () => {
    await call('set_fixed_week($1, true, $2)', [creek, mon]);
    expect((await week(creek, day(14))).lines.map((l) => l.needed)).toEqual([[2, 0, 0, 0, 0, 0, 0], [0, 0, 1, 0, 0, 0, 0]]);
    // The week on the screen can become the fixed one at any time.
    await set([{ post_id: post, date: day(3), needed: 1 }]);
    await call('set_fixed_week($1, true, $2)', [fixed, mon]);
    expect((await week(fixed, day(14))).lines[0]!.needed).toEqual([3, 3, 3, 1, 3, 0, 0]);
    expect((await db.admin(`select weekdays, count_needed from hotel_posts where id = $1`, [post])).rows[0]).toEqual({ weekdays: [1, 2, 3, 4, 5], count_needed: 3 });
    await call('set_fixed_week($1, false, $2)', [fixed, mon]);
    expect((await week(fixed)).lines[0]!.needed).toEqual([3, 3, 3, 1, 3, 0, 0]);
    expect((await week(fixed, day(7))).lines[0]!.needed).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });

  it('Today says how many hotels still have no days next week', async () => {
    const at = async () => (await call('auto_today()')).next_week.no_days;
    const n = await at();
    const next = (await db.admin(`select (date_trunc('week', dubai_today())::date + 7)::text d`)).rows[0].d;
    const h = (await db.admin(`insert into hotels (name, short_name, lat, lng, clock_radius_m, fixed_week) values ('New', 'New', 25.11, 55.13, 200, false) returning id`)).rows[0].id;
    expect(await at()).toBe(n + 1);
    await set([{ hotel_id: h, job_role_id: waiter, shift_template_id: morning, date: next, needed: 1 }]);
    expect(await at()).toBe(n);
    await db.admin(`update hotels set active = false where id = $1`, [h]);
  });

  it('a hotel message raises the need, and reading it twice does not double it', async () => {
    const ask = () => call('ask_for_staff($1, $2, $3, $4::date[], 5)', [fixed, waiter, evening, [day(8), day(10)]]);
    await ask(); await ask();
    expect((await week(fixed, day(7))).lines.find((l) => l.post_id !== post)!.needed).toEqual([0, 5, 0, 5, 0, 0, 0]);
  });

  it('only the owner and operations change it, and never a day that is over', async () => {
    const acc = { uid: u.acc!, aal: 'aal2' as const }, a = { uid: u.a! };
    expect((await call('week_schedule($1)', [mon], acc)).hotels).toHaveLength(2);
    await expect(call('week_schedule($1)', [mon], a)).rejects.toThrow(/APP_DENIED/);
    for (const f of [`set_schedule('[]')`, `copy_schedule('${mon}')`, `set_fixed_week('${creek}', false, '${mon}')`, `cancel_not_needed('${creek}', '{}')`])
      await expect(call(f, [], acc)).rejects.toThrow(/APP_DENIED/);
    await expect(set([{ post_id: post, date: '2026-01-05', needed: 1 }])).rejects.toThrow(/This day is over/);
    await expect(db.as(ops(), `insert into post_days (post_id, work_date, needed) values ($1, $2, 1)`, [post, day(0)])).rejects.toThrow(/permission denied/);
    expect((await db.as(a, `select * from post_days`)).rows).toEqual([]);
  });
});
