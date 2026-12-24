import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { attendanceTrend, insightCards, insightLine, roundAed, type HomeInsights } from '../../packages/api/src/insights';
import { freshDb, type TestDb } from './db';

// Worth knowing on Today: the numbers, who may see which part, and the words made from them.
let db: TestDb;
const u: Record<string, string> = {};
const emp: Record<string, string> = {};
let azure = '', palm = '', morning = '', job = '';

const owner = () => ({ uid: u.owner!, aal: 'aal2' as const });
const hr = () => ({ uid: u.hr!, aal: 'aal2' as const });
const accountant = () => ({ uid: u.acc!, aal: 'aal2' as const });
const ops = () => ({ uid: u.ops! });
const supervisor = () => ({ uid: u.sup! });
const staff = () => ({ uid: u.a! });
const get = async (who: { uid: string; aal?: 'aal2' } = owner()) => (await db.as(who, `select home_insights() as r`)).rows[0].r as HomeInsights;

/** A shift this many days ago (07:00 to 16:00) and how it went. Written like the finished past, without the checks for new shifts. */
const past = async (who: string, daysAgo: number, how: 'on_time' | 'late' | 'gone' | 'no_out', hotel = azure) => {
  await db.admin(`set session_replication_role = replica`);
  const id = (await db.admin(`insert into duties (employee_id, hotel_id, work_date, starts_at, ends_at, break_minutes, department, shift_kind, status, sent_at)
    select $1, $2, d, dubai_at(d, '07:00'), dubai_at(d, '16:00'), 60, 'Steward', 'morning', 'seen', now() from (select dubai_today() - $3::int as d) x returning id`, [emp[who], hotel, daysAgo])).rows[0].id;
  if (how !== 'gone') await db.admin(`insert into attendance_records (duty_id, employee_id, hotel_id, work_date, clock_in_at, clock_out_at, worked_minutes, break_minutes, overtime_minutes, state, late_minutes)
    select id, employee_id, hotel_id, work_date, starts_at + make_interval(mins => $2), case when $3 then ends_at end, case when $3 then 480 end, 60, 0, $4::attendance_state, $2 from duties where id = $1`,
    [id, how === 'late' ? 20 : 0, how !== 'no_out', how === 'late' ? 'late' : 'on_time']);
  await db.admin(`set session_replication_role = origin`);
  return id as string;
};
const clear = () => db.admin(`truncate duties, notifications, attendance_signoffs cascade`);

beforeAll(async () => {
  db = await freshDb('workforce_test_insights');
  for (const [key, role] of [['owner', 'owner'], ['hr', 'hr'], ['ops', 'operations'], ['acc', 'accountant'], ['sup', 'supervisor']] as const) {
    await db.admin(`insert into staff_invites (email, role, full_name) values ($1, $2, $3)`, [`${key}@test.local`, role, key]);
    u[key] = await db.signUp(`${key}@test.local`);
  }
  job = (await db.admin(`select id from job_roles where name = 'Steward'`)).rows[0].id;
  let no = 8000;
  for (const key of ['a', 'b', 'c', 'd']) {
    emp[key] = (await db.admin(`insert into employees (staff_no, full_name, email, phone, job_role_id, joined_on)
      values ($1, $2, $3, '+971501234567', $4, '2023-03-01') returning id`, [no++, `${key.toUpperCase()} Test`, `${key}@test.local`, job])).rows[0].id;
    await db.admin(`insert into documents (employee_id, doc_type, expires_on) values ($1, 'passport', dubai_today() + 900)`, [emp[key]]);
    await db.admin(`insert into employee_pay_terms (employee_id, valid_from, basic_fils, allowances_fils) values ($1, '2023-03-01', 150000, 60000)`, [emp[key]]);
  }
  u.a = await db.signUp('a@test.local');
  const hotel = async (n: string) => (await db.admin(`insert into hotels (name, short_name, lat, lng, clock_radius_m) values ($1, $1, 25.11, 55.13, 200) returning id`, [n])).rows[0].id;
  azure = await hotel('Azure');
  palm = await hotel('Palm');
  await db.admin(`insert into supervisor_hotels (profile_id, hotel_id) values ($1, $2)`, [u.sup, palm]);
  morning = (await db.admin(`insert into shift_templates (name, kind, start_time, end_time, break_minutes) values ('Morning', 'morning', '07:00', '16:00', 60) returning id`)).rows[0].id;
});
afterAll(async () => { await db?.close(); });

describe('who sees what', () => {
  it('staff cannot open it', async () => {
    await expect(get(staff() as { uid: string })).rejects.toThrow(/APP_DENIED/);
  });

  it('money is only for the owner and the accountant, people only for the office', async () => {
    const parts = async (who: Parameters<typeof get>[0]) => Object.keys(await get(who)).filter((k) => ['short', 'idle', 'papers', 'no_login', 'no_out', 'money'].includes(k)).sort();
    expect(await parts(owner())).toEqual(['idle', 'money', 'no_login', 'no_out', 'papers', 'short']);
    expect(await parts(hr())).toEqual(['idle', 'no_login', 'papers']);
    expect(await parts(ops())).toEqual(['idle', 'no_login', 'no_out', 'papers', 'short']);
    expect(await parts(accountant())).toEqual(['money']);
    expect(await parts(supervisor())).toEqual(['short']);
    expect((await get(ops())).idle!.pay_fils).toBeNull();
  });

  it('a supervisor sees only their own hotels', async () => {
    await clear();
    for (let n = 1; n <= 3; n++) { await past('a', n, 'late', azure); await past('b', n, 'late', palm); }
    const x = await get(supervisor());
    expect(x.often.people.map((p) => p.full_name)).toEqual(['B Test']);
    expect(x.late_hotels.map((h) => h.hotel_short)).toEqual(['Palm']);
    expect(x.short!.free_tomorrow).toBeNull();
    expect((await get()).often.count).toBe(2);
  });
});

describe('the numbers', () => {
  it('counts late and missing by day, and the people it happens to again and again', async () => {
    await clear();
    await past('a', 1, 'late'); await past('a', 2, 'gone'); await past('a', 3, 'late');
    await past('b', 1, 'on_time'); await past('b', 2, 'late'); await past('b', 20, 'late');
    const x = await get();
    expect(x.days).toHaveLength(15);
    expect(x.days[13]).toMatchObject({ due: 2, late: 1, gone: 0 });
    expect(x.days[12]).toMatchObject({ due: 2, late: 1, gone: 1 });
    expect(x.often).toMatchObject({ count: 1, people: [{ full_name: 'A Test', late: 2, gone: 1 }] });
    expect(x.late_hotels).toMatchObject([{ hotel_short: 'Azure', due: 5, late: 3, gone: 1, rate: 80 }]);
  });

  it('someone on leave that day is not missing', async () => {
    await clear();
    const id = await past('a', 1, 'gone');
    await db.admin(`insert into attendance_records (duty_id, employee_id, hotel_id, work_date, state) select id, employee_id, hotel_id, work_date, 'sick' from duties where id = $1`, [id]);
    expect((await get()).days[13]).toMatchObject({ due: 0, gone: 0 });
  });

  it('finds people without work for 7 days, but not those on leave, new, or with papers that are over', async () => {
    await clear();
    await past('a', 2, 'on_time'); await past('b', 9, 'on_time');
    await db.admin(`insert into leave_requests (employee_id, leave_type, start_date, end_date, days, status) values ($1, 'annual', dubai_today() - 3, dubai_today() + 3, 7, 'approved')`, [emp.c]);
    let x = await get();
    expect(x.idle).toMatchObject({ count: 2, planned: 0, pay_fils: 98000 });   // 2 people, 2,100 a month, 7 days of 30
    expect(x.idle!.people.map((p) => p.full_name)).toEqual(['D Test', 'B Test']);
    await db.admin(`update documents set expires_on = dubai_today() - 1 where employee_id = $1`, [emp.d]);
    x = await get();
    expect(x.idle!.people.map((p) => p.full_name)).toEqual(['B Test']);
    expect(x.papers).toMatchObject({ over: 1, week: 0, month: 0, people: [{ full_name: 'D Test', doc_type: 'passport' }] });
    // A renewed paper takes the person off the list.
    await db.admin(`insert into documents (employee_id, doc_type, expires_on) values ($1, 'passport', dubai_today() + 700)`, [emp.d]);
    expect((await get()).papers).toMatchObject({ over: 0, people: [] });
    await db.admin(`delete from leave_requests`);
  });

  it('empty places for the next 7 days, the hotel with the most first', async () => {
    await clear();
    const post = (h: string, n: number) => db.admin(`insert into hotel_posts (hotel_id, department, job_role_id, shift_template_id, count_needed, valid_from) values ($1, 'Banquets', $2, $3, $4, '2026-01-01')`, [h, job, morning, n]);
    await post(azure, 1); await post(palm, 3);
    const x = await get(ops());
    const left = (await db.admin(`select count(*)::int as n from open_posts(dubai_today(), dubai_today() + 6, $1) where starts_at > now()`, [azure])).rows[0].n as number;
    expect(x.short).toMatchObject({ missing: left * 4, hotels: 2, most: [{ hotel_short: 'Palm', missing: left * 3, days: left, job_role: 'Steward' }, { hotel_short: 'Azure', missing: left }] });
    expect(x.short!.free_tomorrow).toBe(4);
    expect((await get(supervisor())).short).toMatchObject({ hotels: 1, most: [{ hotel_short: 'Palm' }] });
    await db.admin(`delete from hotel_posts`);
  });

  it('a forgotten clock-out shows until the planned end is used or the day is signed off', async () => {
    await clear();
    const id = await past('a', 1, 'no_out'); await past('b', 1, 'on_time');
    expect((await get()).no_out).toMatchObject({ count: 1, people: [{ duty_id: id, full_name: 'A Test', hotel_short: 'Azure' }] });
    await db.as(owner(), `select use_planned_end(array[$1::uuid])`, [id]);
    expect((await get()).no_out!.count).toBe(0);
    await past('a', 2, 'no_out');
    await db.admin(`insert into attendance_signoffs (hotel_id, from_date, to_date, signed_by) values ($1, dubai_today() - 5, dubai_today(), $2)`, [azure, u.owner]);
    expect((await get()).no_out!.count).toBe(0);
  });

  it('staff who never opened the app', async () => {
    const x = (await get()).no_login!;
    expect(x.count).toBe(3);
    expect(x.people.map((p) => p.full_name).sort()).toEqual(['B Test', 'C Test', 'D Test']);
  });

  it('the month: hours at the hotel rates, and salaries for the days that have passed', async () => {
    await clear();
    await db.admin(`insert into hotel_rates (job_role_id, valid_from, unit, rate_fils, ot_rate_fils) values ($1, '2026-01-01', 'hour', 2000, 2500)`, [job]);
    await past('a', 0, 'on_time');
    const m = (await get(accountant())).money!;
    const days = (await db.admin(`select extract(day from dubai_today())::int as d, extract(day from month_end(dubai_today()))::int as n`)).rows[0];
    expect(m).toMatchObject({ days: days.d, bill_fils: 16000, worked_minutes: 480, ot_minutes: 0 });
    expect(m.pay_fils).toBe(Math.round((4 * 210000 * days.d) / days.n));
  });

  it('an invoice still counts each person once and splits hours when the rate changes in the month', async () => {
    await clear();
    const month = (await db.admin(`select (date_trunc('month', dubai_today()) - interval '1 month')::date::text as m, dubai_today() - (date_trunc('month', dubai_today()) - interval '1 month')::date as ago`)).rows[0];
    await db.admin(`insert into hotel_rates (job_role_id, valid_from, unit, rate_fils, ot_rate_fils) values ($1, $2::date + 2, 'hour', 3000, 3500)`, [job, month.m]);
    for (const [who, n] of [['a', 0], ['a', 1], ['a', 2], ['b', 1]] as const) await past(who, month.ago - n, 'on_time');
    const w = (await db.admin(`select rate_fils::int, staff, days, normal_minutes::int, ot_minutes::int from invoice_work($1::date) order by 1`, [month.m])).rows;
    expect(w).toEqual([{ rate_fils: 2000, staff: 2, days: 3, normal_minutes: 1440, ot_minutes: 0 }, { rate_fils: 3000, staff: 1, days: 1, normal_minutes: 480, ot_minutes: 0 }]);
  });
});

describe('the words', () => {
  const day = (n: number, due: number, late: number, gone = 0) => ({ date: `2026-12-${String(n).padStart(2, '0')}`, due, late, gone });
  const base = (today: ReturnType<typeof day>): HomeInsights => ({
    at: '', date: '2026-12-24', days: [...Array.from({ length: 14 }, (_, i) => day(10 + i, 100, 5)), today], late_hotels: [], often: { count: 0, people: [] }, steady: { of: 0, ids: [] },
  });

  it('says better or worse only when the difference is real', () => {
    expect(attendanceTrend(base(day(24, 100, 5)))).toMatchObject({ mood: 'usual', usual: 5, title: 'Attendance is as usual' });
    expect(attendanceTrend(base(day(24, 100, 6))).mood).toBe('worse');
    expect(attendanceTrend(base(day(24, 100, 2, 1))).mood).toBe('better');
    expect(attendanceTrend(base(day(24, 200, 11))).mood).toBe('usual');
    expect(attendanceTrend(base(day(24, 4, 4))).mood).toBeNull();   // too early in the day
    expect(attendanceTrend({ ...base(day(24, 100, 9)), days: [...Array.from({ length: 14 }, (_, i) => day(10 + i, i > 11 ? 100 : 0, 0)), day(24, 100, 9)] })).toMatchObject({ mood: null, usual: null });
  });

  it('a quiet day has no cards, and one person is not "people"', () => {
    const x = base(day(24, 100, 5));
    expect(insightCards(x)).toEqual([]);
    expect(insightLine({ ...x, short: { missing: 0, hotels: 0, most: [], free_tomorrow: 3 } })).toBe('Attendance is as usual. Every place is filled for the next 7 days.');
    const one = { employee_id: '1', full_name: 'A Test', phone: '1', job_role: 'Steward' };
    const cards = insightCards({ ...x, often: { count: 1, people: [{ ...one, late: 3, gone: 0, last_on: '2026-12-23' }] },
      idle: { count: 1, planned: 0, pay_fils: 49000, people: [{ ...one, last_on: null, next_on: null }] } });
    expect(cards.map((c) => `${c.big} ${c.title}`)).toEqual(['1 person was late or missing 3 times or more in 2 weeks', '1 person has had no work for 7 days']);
    expect(cards[1]).toMatchObject({ note: 'About AED 490 in salaries.', act: { kind: 'who' } });   // HR cannot plan duties
  });

  it('rounds money for a quick look', () => {
    expect([49000, 1691190, 59650000, 255713545, 99999999].map(roundAed)).toEqual(['490', '16,900', '600,000', '2.6 million', '1.0 million']);
  });
});
