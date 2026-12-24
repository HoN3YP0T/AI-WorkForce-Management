import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, type TestDb } from './db';

// Running a big day: staff who report late or absent, the control screen, replacements, reminders and
// filling every empty place at once.
let db: TestDb;
const u: Record<string, string> = {};
const emp: Record<string, string> = {};
const hotel: Record<string, string> = {};
const post: Record<string, string> = {};

const hr = () => ({ uid: u.hr!, aal: 'aal2' as const });
const ops = () => ({ uid: u.ops! });
const supervisor = () => ({ uid: u.supervisor! });
const staff = (k: string) => ({ uid: u[k]! });

const W = '2027-04-05'; // a Monday far ahead
const on = (n: number) => `2027-04-${String(5 + n).padStart(2, '0')}`;

/** A duty that starts this many minutes from now and lasts 8 hours. */
const duty = async (who: string, at: string, startsIn: number, status = 'sent') =>
  (await db.admin(`insert into duties (employee_id, hotel_id, starts_at, ends_at, break_minutes, department, shift_kind, status, sent_at)
    values ($1, $2, date_trunc('minute', now()) + make_interval(mins => $3), date_trunc('minute', now()) + make_interval(mins => $3 + 480), 60, 'Banquets', 'morning', $4::duty_status, now())
    returning id`, [emp[who], hotel[at], startsIn, status])).rows[0].id as string;
const clear = () => db.admin(`truncate duties, notifications cascade`);
const room = async (who = ops()) => (await db.as(who, `select control_room() as r`)).rows[0].r;
const alerts = async (who: string, kind: string) =>
  (await db.admin(`select title, body from notifications where profile_id = $1 and kind = $2 order by created_at`, [u[who], kind])).rows;
const plan = async (from: string, to: string, at?: string) => (await db.as(ops(), `select auto_fill_plan($1::date, $2::date, $3::uuid) as r`, [from, to, at ? hotel[at] : null])).rows[0].r;
const apply = async (items: unknown[], send: boolean) => (await db.as(ops(), `select auto_fill_apply($1::jsonb, $2) as r`, [JSON.stringify(items), send])).rows[0].r;

beforeAll(async () => {
  db = await freshDb('workforce_test_operations');
  for (const [key, role] of [['owner', 'owner'], ['hr', 'hr'], ['ops', 'operations'], ['supervisor', 'supervisor'], ['other', 'supervisor']] as const) {
    await db.admin(`insert into staff_invites (email, role, full_name) values ($1, $2, $3)`, [`${key}@test.local`, role, key]);
    u[key] = await db.signUp(`${key}@test.local`);
  }
  const job = async (name: string) => (await db.admin(`select id from job_roles where name = $1`, [name])).rows[0].id as string;
  const steward = await job('Steward');
  let no = 9000;
  for (const [key, name, j, papers] of [['a', 'Asha Tamang', steward, '2031-01-01'], ['b', 'Bilal Khan', steward, '2031-01-01'],
    ['c', 'Carla Reyes', steward, on(2)], ['d', 'Dawa Lama', await job('Driver'), '2031-01-01']] as const) {
    emp[key] = (await db.as(hr(), `insert into employees (staff_no, full_name, email, phone, job_role_id, joined_on)
      values ($1, $2, $3, $4, $5, '2023-03-01') returning id`, [no, name, `${key}@test.local`, `+971 50 200 ${no++}`, j])).rows[0].id;
    await db.as(hr(), `insert into documents (employee_id, doc_type, expires_on) values ($1, 'passport', $2)`, [emp[key], papers]);
    u[key] = await db.signUp(`${key}@test.local`);
  }
  const morning = (await db.as(ops(), `insert into shift_templates (name, kind, start_time, end_time, break_minutes) values ('Morning', 'morning', '07:00', '16:00', 60) returning id`)).rows[0].id;
  for (const [key, name] of [['one', 'Azure Bay'], ['two', 'Bay Lights']] as const) {
    hotel[key] = (await db.as(ops(), `insert into hotels (name, short_name, lat, lng, clock_radius_m) values ($1, $1, 25.11, 55.13, 200) returning id`, [name])).rows[0].id;
    post[key] = (await db.as(ops(), `insert into hotel_posts (hotel_id, department, job_role_id, shift_template_id, count_needed, valid_from)
      values ($1, 'Banquets', $2, $3, 1, $4) returning id`, [hotel[key], steward, morning, W])).rows[0].id;
  }
  await db.admin(`insert into supervisor_hotels (profile_id, hotel_id) values ($1, $2), ($3, $4)`, [u.supervisor, hotel.one, u.other, hotel.two]);
});

afterAll(async () => {
  await db?.close();
});

describe('staff tell the office early', () => {
  it('confirms every waiting duty of that person only', async () => {
    await clear();
    await duty('a', 'one', 600);
    await duty('a', 'one', 600 + 1440 * 2);
    await duty('b', 'one', 600);
    await duty('a', 'one', 600 + 1440 * 4, 'draft');
    expect((await db.as(staff('a'), `select confirm_my_duties() as n`)).rows[0].n).toBe(2);
    expect((await db.as(staff('a'), `select confirm_my_duties() as n`)).rows[0].n).toBe(0);
    expect((await db.admin(`select status, count(*)::int as n from duties group by 1 order by 1`)).rows).toEqual([{ status: 'draft', n: 1 }, { status: 'sent', n: 1 }, { status: 'seen', n: 2 }]);
  });

  it('tells operations and the supervisor of that hotel, and can be taken back', async () => {
    await clear();
    const id = await duty('a', 'one', 120);
    await db.as(staff('a'), `select report_duty($1, 'late', 45, ' Bus ')`, [id]);
    expect((await alerts('ops', 'duty_report'))[0]).toMatchObject({ title: 'Asha Tamang is running 45 minutes late' });
    expect(await alerts('supervisor', 'duty_report')).toHaveLength(1);
    expect(await alerts('other', 'duty_report')).toHaveLength(0);
    expect((await room()).missing[0]).toMatchObject({ duty_id: id, report: 'late', report_minutes: 45, report_note: 'Bus', started: false });
    await db.as(staff('a'), `select report_duty($1, 'cannot_come', null, 'Fever')`, [id]);
    expect((await room()).missing[0]).toMatchObject({ report: 'cannot_come', report_minutes: null });
    await db.as(staff('b'), `select take_back_report($1)`, [id]);
    expect((await room()).missing).toHaveLength(1);
    await db.as(staff('a'), `select take_back_report($1)`, [id]);
    expect((await room()).missing).toHaveLength(0);
  });

  it('refuses other people\'s duties, duties that are over and "late" long before the start', async () => {
    await clear();
    const id = await duty('a', 'one', 60 * 20);
    await expect(db.as(staff('b'), `select report_duty($1, 'cannot_come')`, [id])).rejects.toThrow(/APP_REPORT: Duty not found/);
    await expect(db.as(staff('a'), `select report_duty($1, 'late', 30)`, [id])).rejects.toThrow(/12 hours before/);
    await expect(db.as(staff('a'), `insert into duty_reports (duty_id, employee_id, kind) values ($1, $2, 'cannot_come')`, [id, emp.a])).rejects.toThrow(/permission denied/);
    await clear();
    const over = await duty('a', 'one', -600);
    await expect(db.as(staff('a'), `select report_duty($1, 'cannot_come')`, [over])).rejects.toThrow(/over/);
  });
});

describe('control screen', () => {
  it('lists who is not there and lets a supervisor see their own hotels only', async () => {
    await clear();
    const id = await duty('a', 'one', -60);
    await duty('b', 'two', -60);
    await duty('d', 'two', 60);
    const all = await room();
    expect(all.missing.map((m: { full_name: string }) => m.full_name)).toEqual(['Asha Tamang', 'Bilal Khan']);
    expect(all).toMatchObject({ on_shift: 0, due_now: 2 });
    expect(all.hours).toHaveLength(24);
    expect(all.days).toHaveLength(7);
    const mine = await room(supervisor());
    expect(mine.missing.map((m: { duty_id: string }) => m.duty_id)).toEqual([id]);
    expect(mine.due_now).toBe(1);
  });

  it('is closed to staff', async () => {
    await expect(room(staff('a'))).rejects.toThrow(/APP_DENIED/);
    await expect(db.as({ uid: null }, `select control_room()`)).rejects.toThrow(/permission denied/);
  });
});

describe('replacements', () => {
  it('moves a duty that has not started to the new person', async () => {
    await clear();
    const id = await duty('a', 'one', 180);
    const free = (await db.as(ops(), `select employee_id from cover_options($1)`, [id])).rows.map((r) => r.employee_id);
    expect(free).toEqual(expect.arrayContaining([emp.b, emp.c]));
    expect(free).not.toContain(emp.a);
    expect(free).not.toContain(emp.d); // a driver cannot replace a steward
    const made = (await db.as(ops(), `select cover_duty($1, $2) as id`, [id, emp.b])).rows[0].id;
    expect((await db.admin(`select id, status, employee_id, covers_duty from duties order by created_at, status`)).rows).toEqual(expect.arrayContaining([
      { id, status: 'cancelled', employee_id: emp.a, covers_duty: null }, { id: made, status: 'sent', employee_id: emp.b, covers_duty: id }]));
    expect(await alerts('b', 'duty_change')).toEqual([expect.objectContaining({ title: 'You are needed at Azure Bay' })]);
  });

  it('gives the rest of a started shift and keeps the first person on record', async () => {
    await clear();
    const id = await duty('a', 'one', -60);
    const made = (await db.as(ops(), `select cover_duty($1, $2) as id`, [id, emp.b])).rows[0].id;
    const rows = (await db.admin(`select id, status, starts_at > now() - interval '3 minutes' as from_now from duties`)).rows;
    expect(rows).toEqual(expect.arrayContaining([{ id, status: 'sent', from_now: false }, { id: made, status: 'sent', from_now: true }]));
    expect((await room()).missing.find((m: { duty_id: string }) => m.duty_id === id).cover).toMatchObject({ duty_id: made, full_name: 'Bilal Khan', here: false });
    await expect(db.as(ops(), `select cover_duty($1, $2)`, [id, emp.c])).rejects.toThrow(/already covering/);
  });

  it('refuses someone who has a duty that day, and anyone but the owner and operations', async () => {
    await clear();
    const id = await duty('a', 'one', 180);
    await duty('b', 'two', 180);
    await expect(db.as(ops(), `select cover_duty($1, $2)`, [id, emp.b])).rejects.toThrow(/APP_DUTY/);
    for (const who of [hr(), supervisor(), staff('b')]) await expect(db.as(who, `select cover_duty($1, $2)`, [id, emp.c])).rejects.toThrow(/APP_DENIED/);
    await expect(db.as(staff('b'), `select * from cover_options($1)`, [id])).rejects.toThrow(/Only the owner or operations/);
  });
});

describe('reminders', () => {
  it('asks each person once in two hours', async () => {
    await clear();
    await db.admin(`insert into duties (employee_id, hotel_id, starts_at, ends_at, break_minutes, department, shift_kind, status, sent_at)
      select unnest(array[$1, $2]::uuid[]), $3, dubai_at($4::date, '07:00'), dubai_at($4::date, '16:00'), 60, 'Banquets', 'morning', 'sent', now()`, [emp.a, emp.b, hotel.one, W]);
    await db.as(staff('b'), `select confirm_my_duties()`);
    const remind = async () => (await db.as(ops(), `select remind_unseen($1::date) as n`, [W])).rows[0].n;
    expect(await remind()).toBe(1);
    expect(await remind()).toBe(0);
    expect(await alerts('a', 'duty_reminder')).toHaveLength(1);
    expect(await alerts('b', 'duty_reminder')).toHaveLength(0);
    await expect(db.as(staff('a'), `select remind_unseen($1::date)`, [W])).rejects.toThrow(/APP_DENIED/);
  });
});

describe('fill every empty place', () => {
  it('gives one duty a day, at most 6 days or 48 hours a week, and never past the papers', async () => {
    await clear();
    const p = await plan(W, on(6));
    expect(p.places).toBe(14); // two hotels, one place each, seven days
    const by = (k: string) => p.items.filter((i: { employee_id: string }) => i.employee_id === emp[k]);
    for (const k of ['a', 'b', 'c']) {
      const days = by(k).map((i: { work_date: string }) => i.work_date);
      expect(new Set(days).size).toBe(days.length);
      expect(days.length).toBeLessThanOrEqual(6);
      expect(Math.max(0, ...by(k).map((i: { week_minutes: number }) => i.week_minutes))).toBeLessThanOrEqual(48 * 60);
    }
    expect(by('c').every((i: { work_date: string }) => i.work_date <= on(2))).toBe(true);
    expect(by('d')).toHaveLength(0);
    expect(p.filled).toBe(p.items.length);
    expect(p.filled + p.left.reduce((n: number, x: { missing: number }) => n + x.missing, 0)).toBe(14);
    expect((await db.admin(`select count(*)::int as n from duties`)).rows[0].n).toBe(0); // a plan saves nothing
  });

  it('puts people who know the hotel first and leaves out approved leave', async () => {
    await clear();
    await db.admin(`insert into duties (employee_id, hotel_id, starts_at, ends_at, break_minutes, department, shift_kind, status, sent_at)
      select $1, $2, dubai_at(dubai_today() - n, '07:00'), dubai_at(dubai_today() - n, '16:00'), 60, 'Banquets', 'morning', 'seen', now() from generate_series(3, 5) n`, [emp.b, hotel.two]);
    expect((await plan(on(4), on(4), 'two')).items[0]).toMatchObject({ employee_id: emp.b, times_at_hotel: 3 });
    await db.admin(`insert into leave_requests (employee_id, leave_type, start_date, end_date, days, status) values ($1, 'annual', $2, $2, 1, 'approved')`, [emp.b, on(4)]);
    expect((await plan(on(4), on(4), 'two')).items[0]).toMatchObject({ employee_id: emp.a });
    await db.admin(`delete from leave_requests`);
  });

  it('saves drafts quietly, or sends with one alert for each person', async () => {
    await clear();
    const p = await plan(W, on(1));
    expect(await apply(p.items.slice(0, 1), false)).toMatchObject({ done: 1, people: 0, failed: [] });
    expect((await db.admin(`select status from duties`)).rows).toEqual([{ status: 'draft' }]);
    expect((await db.admin(`select count(*)::int as n from notifications`)).rows[0].n).toBe(0);
    const again = await apply(p.items, true); // the first place is filled already
    expect(again).toMatchObject({ done: p.items.length - 1 });
    expect(again.failed[0].reason).toBe('This place was filled in the meantime');
    for (const k of ['a', 'b', 'c']) expect((await alerts(k, 'duty_change')).length).toBeLessThanOrEqual(1);
    expect((await plan(W, on(1))).places).toBe(4 - p.items.length);
  });

  it('checks each duty again when it is saved', async () => {
    await clear();
    const bad = await apply([{ post_id: post.one, work_date: on(5), employee_id: emp.c }], true); // papers end on day 2
    expect(bad).toMatchObject({ done: 0 });
    expect(bad.failed[0]).toMatchObject({ name: 'Carla Reyes' });
  });

  it('is for the owner and operations, up to 14 days', async () => {
    await expect(plan(W, '2027-04-19')).rejects.toThrow(/APP_FILL/);
    for (const who of [hr(), supervisor(), staff('a')]) {
      await expect(db.as(who, `select auto_fill_plan($1::date, $1::date)`, [W])).rejects.toThrow(/APP_DENIED/);
      await expect(db.as(who, `select auto_fill_apply('[]'::jsonb, true)`)).rejects.toThrow(/APP_DENIED/);
      await expect(db.as(who, `select offer_open_places($1::date, $1::date)`, [W])).rejects.toThrow(/APP_DENIED/);
    }
  });

  it('offers open places only to people with that job who are free', async () => {
    await clear();
    const a = await plan(W, W, 'one');
    await apply(a.items, false);
    await db.admin(`truncate notifications cascade`);
    const n = (await db.as(ops(), `select offer_open_places($1::date, $1::date) as n`, [W])).rows[0].n;
    expect(n).toBe(2); // three stewards, one is busy that day
    expect(await alerts('d', 'extra_shifts')).toHaveLength(0);
  });
});
