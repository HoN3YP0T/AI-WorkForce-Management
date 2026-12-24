import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, type TestDb } from './db';

// Pick staff and give them all the same duty; and the "free on this day" staff list.
let db: TestDb;
const u: Record<string, string> = {};
const emp: Record<string, string> = {};
let azure = '', palm = '', morning = '', post = '';

const owner = () => ({ uid: u.owner!, aal: 'aal2' as const });
const ops = () => ({ uid: u.ops! });
const staff = (k: string) => ({ uid: u[k]! });
type Person = { employee_id: string; given: string[]; moved: number; failed: { date: string; kind: string; can_move: boolean; reason: string }[] };
type Result = { duties: number; moved: number; people: Person[]; sent: boolean; checked_only: boolean };

// 2027-04-05 is a Monday.
const day = (n: number) => `2027-04-${String(4 + n).padStart(2, '0')}`;
const give = async (o: { who?: { uid: string }; people: string[]; hotel?: string; days: string[]; work?: object; send?: boolean; move?: boolean; reason?: string; check?: boolean }) =>
  (await db.as(o.who ?? ops(), `select give_duties($1::uuid[], $2, $3::date[], $4::jsonb, $5, $6, $7, $8) as r`,
    [o.people.map((k) => emp[k]), o.hotel ?? azure, o.days, JSON.stringify(o.work ?? { shift: morning }), o.send ?? true, o.move ?? false, o.reason ?? null, o.check ?? false])).rows[0].r as Result;
const of = (r: Result, k: string) => r.people.find((p) => p.employee_id === emp[k])!;
const duties = async (k: string) => (await db.admin(`select du.id, du.work_date::text, h.short_name, du.status, du.post_id, hhmm(du.starts_at) as s, hhmm(du.ends_at) as e, du.shift_kind, du.department
  from duties du join hotels h on h.id = du.hotel_id where du.employee_id = $1 and du.status <> 'cancelled' order by 2`, [emp[k]])).rows;
const alerts = async (k: string) => (await db.admin(`select title, body from notifications where profile_id = $1 order by created_at, id`, [u[k]])).rows;

beforeAll(async () => {
  db = await freshDb('workforce_test_givemany');
  for (const [key, role] of [['owner', 'owner'], ['hr', 'hr'], ['ops', 'operations']] as const) {
    await db.admin(`insert into staff_invites (email, role, full_name) values ($1, $2, $3)`, [`${key}@test.local`, role, key]);
    u[key] = await db.signUp(`${key}@test.local`);
  }
  const job = (await db.admin(`select id from job_roles where name = 'Steward'`)).rows[0].id;
  let no = 7000;
  for (const key of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) {
    emp[key] = (await db.admin(`insert into employees (staff_no, full_name, email, phone, job_role_id, joined_on)
      values ($1, $2, $3, '+971501234567', $4, '2023-03-01') returning id`, [no++, `${key.toUpperCase()} Test`, `${key}@test.local`, job])).rows[0].id;
    await db.admin(`insert into documents (employee_id, doc_type, expires_on) values ($1, 'passport', $2)`, [emp[key], key === 'c' ? '2027-04-06' : '2031-01-01']);
    u[key] = await db.signUp(`${key}@test.local`);
  }
  const hotel = async (n: string) => (await db.admin(`insert into hotels (name, short_name, lat, lng, clock_radius_m) values ($1, $1, 25.11, 55.13, 200) returning id`, [n])).rows[0].id;
  azure = await hotel('Azure');
  palm = await hotel('Palm');
  morning = (await db.admin(`insert into shift_templates (name, kind, start_time, end_time, break_minutes) values ('Morning', 'morning', '07:00', '16:00', 60) returning id`)).rows[0].id;
  post = (await db.admin(`insert into hotel_posts (hotel_id, department, job_role_id, shift_template_id, count_needed, valid_from, area_note)
    values ($1, 'Banquets', $2, $3, 2, '2026-01-01', 'Hall A') returning id`, [azure, job, morning])).rows[0].id;
});
afterAll(async () => { await db?.close(); });

describe('give many staff a duty', () => {
  it('only the owner and operations can', async () => {
    await expect(give({ who: { uid: u.hr! }, people: ['a'], days: [day(1)] })).rejects.toThrow(/APP_DENIED/);
    await expect(give({ who: staff('a'), people: ['a'], days: [day(1)] })).rejects.toThrow(/APP_DENIED/);
  });

  it('a check shows the exact result and saves nothing', async () => {
    const r = await give({ people: ['a', 'b', 'c'], days: [day(2), day(3)], check: true });
    expect(r).toMatchObject({ duties: 5, moved: 0, checked_only: true });
    expect(of(r, 'a').given).toEqual([day(2), day(3)]);
    expect(of(r, 'c')).toMatchObject({ given: [day(2)], failed: [{ date: day(3), kind: 'blocked', reason: expect.stringContaining('Passport expired') }] });
    expect(await duties('a')).toEqual([]);
    expect(await alerts('a')).toEqual([]);
    expect((await db.admin(`select count(*)::int n from duty_changes`)).rows[0].n).toBe(0);
  });

  it('gives the duties, fills the hotel\'s places, and sends one alert each', async () => {
    const r = await give({ people: ['a', 'b'], days: [day(2), day(3)], work: { shift: morning, pickup_time: '06:15', pickup_place: 'Camp gate' } });
    expect(r).toMatchObject({ duties: 4, sent: true, checked_only: false });
    expect(await duties('a')).toMatchObject([{ work_date: day(2), short_name: 'Azure', status: 'sent', post_id: post, department: 'Banquets', s: '07:00', e: '16:00' }, { work_date: day(3) }]);
    expect(await alerts('a')).toEqual([{ title: 'New duties', body: 'Tue 6 Apr, Wed 7 Apr, 07:00 to 16:00 at Azure. Please open and confirm.' }]);
    const seen = await db.as(staff('a'), `select pickup_time, pickup_place, area_note from my_duties($1::date, $1::date)`, [day(2)]);
    expect(seen.rows).toEqual([{ pickup_time: '06:15', pickup_place: 'Camp gate', area_note: 'Hall A' }]);
  });

  it('takes any hours, over midnight too', async () => {
    const r = await give({ people: ['d'], days: [day(1)], work: { start: '22:00', end: '06:00', break: 30 }, send: false });
    expect(r).toMatchObject({ duties: 1, sent: false });
    expect(await duties('d')).toMatchObject([{ status: 'draft', s: '22:00', e: '06:00', shift_kind: 'night', post_id: null, department: 'Steward' }]);
    expect(await alerts('d')).toEqual([]);
    await expect(give({ people: ['d'], days: [day(5)], work: { start: '06:00', end: '23:00' } })).rejects.toThrow(/up to 16 hours/);
    await expect(give({ people: ['d'], days: [day(5)], work: {} })).rejects.toThrow(/Pick a shift/);
    await expect(give({ people: ['d'], days: [], work: { shift: morning } })).rejects.toThrow(/at least one day/);
  });

  it('leaves people who already work alone, and moves them only when asked', async () => {
    const same = await give({ people: ['a'], days: [day(2)] });
    expect(of(same, 'a').failed).toEqual([{ date: day(2), kind: 'same', can_move: false, reason: 'Already has this duty' }]);
    const busy = await give({ people: ['a'], hotel: palm, days: [day(2)] });
    expect(of(busy, 'a').failed).toEqual([{ date: day(2), kind: 'busy', can_move: true, reason: 'Works 07:00 to 16:00 at Azure' }]);
    const before = await duties('a');
    const moved = await give({ people: ['a'], hotel: palm, days: [day(2)], move: true });
    expect(moved).toMatchObject({ duties: 1, moved: 1 });
    const after = await duties('a');
    expect(after).toHaveLength(2);
    expect(after[0]).toMatchObject({ id: before[0].id, short_name: 'Palm', status: 'sent', post_id: null });
    expect((await alerts('a')).at(-1)).toEqual({ title: 'Duty changed', body: 'Tuesday 6 Apr moved to Palm' });
    // The place at the first hotel is empty again.
    const empty = await db.as(ops(), `select missing from open_posts($1::date, $1::date, $2)`, [day(2), azure]);
    expect(empty.rows).toEqual([{ missing: 1 }]);
  });

  it('moves a draft and sends it as a new duty', async () => {
    const r = await give({ people: ['d'], days: [day(1)], move: true });
    expect(r).toMatchObject({ duties: 1, moved: 1 });
    expect(await duties('d')).toMatchObject([{ status: 'sent', s: '07:00', short_name: 'Azure' }]);
    expect(await alerts('d')).toEqual([{ title: 'New duty', body: 'Mon 5 Apr, 07:00 to 16:00 at Azure. Please open and confirm.' }]);
  });

  it('does not move somebody who said they cannot come', async () => {
    await give({ people: ['f'], days: [day(4)] });
    await db.admin(`insert into duty_reports (duty_id, employee_id, kind, note) select id, employee_id, 'cannot_come', 'Fever' from duties where employee_id = $1`, [emp.f]);
    const r = await give({ people: ['f'], hotel: palm, days: [day(4)], move: true });
    expect(of(r, 'f').failed).toMatchObject([{ kind: 'busy', can_move: false, reason: 'Said they cannot come that day' }]);
  });

  it('stops at the weekly limit; only the owner goes over it, with a reason', async () => {
    const week = [1, 2, 3, 4, 5, 6, 7].map(day);
    const r = await give({ people: ['e'], days: week, check: true });
    expect(of(r, 'e').given).toHaveLength(6);
    expect(of(r, 'e').failed).toMatchObject([{ date: day(7), kind: 'limit' }]);
    expect(of(await give({ people: ['e'], days: week, reason: 'Hotel is full', check: true }), 'e').given).toHaveLength(6);
    const over = await give({ who: owner(), people: ['e'], days: week, reason: 'Hotel is full' });
    expect(of(over, 'e').given).toHaveLength(7);
    expect((await db.admin(`select distinct reason from planning_overrides o join duties d on d.id = o.duty_id where d.employee_id = $1`, [emp.e])).rows).toEqual([{ reason: 'Hotel is full' }]);
    // A reason never gets past a hard rule.
    expect(of(await give({ who: owner(), people: ['c'], days: [day(9)], reason: 'Hotel is full', check: true }), 'c').failed).toMatchObject([{ kind: 'blocked' }]);
  });

  it('refuses a shift that has started', async () => {
    const r = await give({ people: ['g'], days: ['2026-01-05'], check: true });
    expect(of(r, 'g').failed).toMatchObject([{ kind: 'blocked', reason: 'This shift started at 07:00' }]);
  });

  it('lists staff who are free on a day', async () => {
    const free = async (d: string | null, who = ops()) => (await db.as(who, `select staff_ids(p_free => $1::date) as r`, [d])).rows[0].r as string[];
    expect(await free(null)).toHaveLength(7);
    expect(await free(day(2))).not.toContain(emp.a);
    expect(await free(day(2))).toContain(emp.g);
    expect(await free(day(3))).not.toContain(emp.c); // passport runs out the day before
    expect((await db.as(owner(), `select staff_ids(p_free => $1::date) as r`, [day(2)])).rows[0].r).toEqual(await free(day(2)));
    // f works Thursday only; e works all seven days, so next week they are free again.
    expect(await free(day(5))).toContain(emp.f);
    expect(await free(day(8))).toContain(emp.e);
    await give({ people: ['g'], days: [15, 16, 17, 18, 19, 20].map(day) });
    expect(await free(day(21))).not.toContain(emp.g); // six days already: that is the day off
    await db.admin(`insert into leave_requests (employee_id, leave_type, start_date, end_date, days, status) values ($1, 'annual', $2, $2, 1, 'approved')`, [emp.g, day(2)]);
    expect(await free(day(2))).not.toContain(emp.g);
    expect((await db.as(staff('a'), `select * from free_staff($1::date)`, [day(8)])).rows).toEqual([]);
    const page = (await db.as(ops(), `select staff_page(p_free => $1::date) as r`, [day(2)])).rows[0].r;
    expect(page.total).toBe((await free(day(2))).length);
  });
});
