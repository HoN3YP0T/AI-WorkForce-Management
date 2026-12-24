import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, type TestDb } from './db';

// Location during shifts: points from clock-in to clock-out, and how long GPS or internet was off.
let db: TestDb;
const u: Record<string, string> = {};
const emp: Record<string, string> = {};
const hotel: Record<string, string> = {};

const owner = () => ({ uid: u.owner!, aal: 'aal2' as const });
const ownerNoCode = () => ({ uid: u.owner! });
const hr = () => ({ uid: u.hr!, aal: 'aal2' as const });
const ops = () => ({ uid: u.ops! });
const accountant = () => ({ uid: u.accountant!, aal: 'aal2' as const });
const supervisor = () => ({ uid: u.supervisor! });
const otherSupervisor = () => ({ uid: u.supervisor2! });
const grace = () => ({ uid: u.grace! });
const ramesh = () => ({ uid: u.ramesh! });
const anon = { uid: null };

const MARINA = { lat: 25.0805, lng: 55.1403 };
const selfie = (e: string) => `${e}/selfie-${Math.random().toString(36).slice(2)}.jpg`;
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const at = (min: number, extra: Record<string, unknown> = {}) =>
  ({ at: ago(min), kind: 'location', lat: MARINA.lat + 0.0003, lng: MARINA.lng, acc: 20, gps: true, net: true, battery: 80, ...extra });

async function dutyNow(employee: string, fromNowMin: number, hours: number) {
  const r = await db.as(ops(), `insert into duties (employee_id, hotel_id, starts_at, ends_at, break_minutes, status)
    values ($1, $2, now() + make_interval(mins => $3), now() + make_interval(mins => $3 + $4 * 60), 60, 'sent') returning id`,
    [employee, hotel.marina, fromNowMin, hours]);
  return r.rows[0].id as string;
}

const send = (who: { uid: string }, duty: string, points: unknown[]) =>
  db.as(who, `select track_points($1, $2::jsonb) as x`, [duty, JSON.stringify(points)]).then((r) => r.rows[0].x);
const gaps = (duty: string) =>
  db.admin(`select kind, minutes, ongoing, hint from track_gaps($1) order by from_at`, [duty]).then((r) => r.rows);

beforeAll(async () => {
  db = await freshDb('workforce_test_track');
  for (const [key, role] of [['owner', 'owner'], ['hr', 'hr'], ['ops', 'operations'], ['accountant', 'accountant'],
    ['supervisor', 'supervisor'], ['supervisor2', 'supervisor']] as const) {
    await db.admin(`insert into staff_invites (email, role, full_name) values ($1, $2, $3)`, [`${key}@test.local`, role, key]);
    u[key] = await db.signUp(`${key}@test.local`);
  }
  const job = (await db.admin(`select id from job_roles where name = 'Housekeeping'`)).rows[0].id;
  let no = 5000;
  for (const key of ['grace', 'ramesh']) {
    const r = await db.as(hr(), `insert into employees (staff_no, full_name, email, phone, job_role_id, joined_on)
      values ($1, $2, $3, '+971501234567', $4, '2023-03-01') returning id`, [no++, key + ' Test', `${key}@test.local`, job]);
    emp[key] = r.rows[0].id;
    await db.as(hr(), `insert into documents (employee_id, doc_type, expires_on) values ($1, 'passport', '2031-01-01')`, [emp[key]]);
    u[key] = await db.signUp(`${key}@test.local`);
  }
  for (const [key, name, short, lat, lng] of [['marina', 'Marina Crest Hotel', 'Marina Crest', MARINA.lat, MARINA.lng], ['azure', 'Azure Bay Resort', 'Azure Bay', 25.1124, 55.139]] as const) {
    const r = await db.as(ops(), `insert into hotels (name, short_name, lat, lng, clock_radius_m) values ($1, $2, $3, $4, 200) returning id`, [name, short, lat, lng]);
    hotel[key] = r.rows[0].id;
  }
  await db.as(owner(), `insert into supervisor_hotels (profile_id, hotel_id) values ($1, $2), ($3, $4)`,
    [u.supervisor, hotel.marina, u.supervisor2, hotel.azure]);
});

afterAll(async () => {
  await db?.close();
});

describe('sending points', () => {
  let duty = '';
  beforeAll(async () => {
    duty = await dutyNow(emp.grace!, -120, 9); // started 2 hours ago
  });

  it('keeps points on the phone until the clock-in reaches the office', async () => {
    await expect(send(grace(), duty, [at(100)])).rejects.toThrow(/APP_TRACK_WAIT/);
  });

  it('saves points between clock-in and now, once, with the distance from the hotel', async () => {
    // Clocked in offline 110 minutes ago; the punch reached the office later.
    await db.as(grace(), `select clock_punch($1, 'clock_in', now() - interval '110 minutes', $2, $3, 10, $4, true, null, 'in-1')`,
      [duty, MARINA.lat, MARINA.lng, selfie(emp.grace!)]);
    const pts = [at(130), at(105), at(100), at(95)];
    const r = await send(grace(), duty, pts);
    expect(r.saved).toBe(3); // the point before clock-in is dropped
    expect(r.stop).toBe(false);
    const again = await send(grace(), duty, [pts[1], pts[2]]);
    expect(again.saved).toBe(0);
    const p = await db.admin(`select distance_m from shift_pings where duty_id = $1 and kind = 'location' limit 1`, [duty]);
    expect(p.rows[0].distance_m).toBeGreaterThan(20);
    expect(p.rows[0].distance_m).toBeLessThan(50);
  });

  it('refuses points for someone else, from the office, or with a time in the future', async () => {
    await expect(send(ramesh(), duty, [at(90)])).rejects.toThrow(/not yours/);
    await expect(send(ops(), duty, [at(90)])).rejects.toThrow(/Only staff/);
    await expect(db.as(anon, `select track_points($1, '[]'::jsonb)`, [duty])).rejects.toThrow(/permission denied/);
    const r = await send(grace(), duty, [{ ...at(0), at: new Date(Date.now() + 3600_000).toISOString() }]);
    expect(r.saved).toBe(0);
  });

  it('nobody can write or change points directly', async () => {
    await expect(db.as(grace(), `insert into shift_pings (duty_id, employee_id, kind, recorded_at, gps_on, online) values ($1, $2, 'status', now(), true, true)`, [duty, emp.grace]))
      .rejects.toThrow(/permission denied/);
    await expect(db.as(owner(), `delete from shift_pings where duty_id = $1`, [duty])).rejects.toThrow(/permission denied/);
    await expect(db.admin(`update shift_pings set lat = 0 where duty_id = $1`, [duty])).rejects.toThrow(/cannot be edited or deleted/);
  });
});

describe('off-time', () => {
  let duty = '';
  beforeAll(async () => {
    duty = await dutyNow(emp.ramesh!, -180, 9); // started 3 hours ago
    await db.as(ramesh(), `select clock_punch($1, 'clock_in', now() - interval '170 minutes', $2, $3, 10, $4, true, null, 'in-2')`,
      [duty, MARINA.lat, MARINA.lng, selfie(emp.ramesh!)]);
    await send(ramesh(), duty, [
      at(165), at(160), at(155),
      // Location turned off from about 155 to 120 minutes ago; the phone said so at 150.
      { at: ago(150), kind: 'status', gps: false, net: true, battery: 70, note: 'gps_off' },
      at(120), at(115),
      // No internet from 115 to 95 minutes ago: points taken offline, sent later.
      at(110, { net: false }), at(105, { net: false }), at(100, { net: false }),
      at(95), at(90),
      // Battery at 3%, then nothing for 40 minutes.
      at(85, { battery: 3 }),
      at(45), at(40), at(35), at(30),
      // Nothing for the last 30 minutes: still going.
    ]);
  });

  it('works out GPS off, internet off, a dead battery and a gap still going', async () => {
    const g = await gaps(duty);
    expect(g.map((x) => x.kind)).toEqual(['gps_off', 'internet_off', 'no_location', 'no_location']);
    expect(g[0].minutes).toBeGreaterThanOrEqual(35);
    expect(g[0].minutes).toBeLessThanOrEqual(36);
    expect(g[0].hint).toMatch(/turned off/);
    expect(g[1].minutes).toBeGreaterThanOrEqual(20);
    expect(g[1].minutes).toBeLessThanOrEqual(21);
    expect(g[2].hint).toMatch(/battery was 3%/);
    expect(g[2].minutes).toBeGreaterThanOrEqual(40);
    expect(g[3].ongoing).toBe(true);
    expect(g[3].minutes).toBeGreaterThanOrEqual(30);
  });

  it('ignores a short gap under the 15-minute rule', async () => {
    const g = await gaps(duty);
    // 30 to 45 minutes ago the points were 5 minutes apart: no gap there.
    expect(g.filter((x) => x.kind !== 'internet_off').length).toBe(3);
  });

  it('stops counting at clock-out', async () => {
    await db.as(ramesh(), `select clock_punch($1, 'clock_out', now() - interval '20 minutes', $2, $3, 10, $4, true, null, 'out-2')`,
      [duty, MARINA.lat, MARINA.lng, selfie(emp.ramesh!)]);
    // Last point 30 minutes ago, clock-out 20 minutes ago: 10 minutes, under the rule, so no gap at the end.
    const g = await gaps(duty);
    expect(g.map((x) => x.kind)).toEqual(['gps_off', 'internet_off', 'no_location']);
    expect(g.some((x) => x.ongoing)).toBe(false);
  });
});

describe('who sees it', () => {
  let duty = '';
  beforeAll(async () => {
    duty = (await db.admin(`select id from duties where employee_id = $1 limit 1`, [emp.grace])).rows[0].id;
  });

  it('owner, HR, operations, the hotel supervisor and the person see the duty', async () => {
    for (const who of [owner(), hr(), ops(), supervisor(), grace()]) {
      const r = await db.as(who, `select shift_track($1) as x`, [duty]);
      expect(r.rows[0].x.full_name).toBe('grace Test');
      expect(r.rows[0].x.points).toBeGreaterThanOrEqual(3);
    }
  });

  it('the accountant, another hotel supervisor, another worker, owner without the two-step code and anonymous do not', async () => {
    for (const who of [accountant(), otherSupervisor(), ramesh(), ownerNoCode()]) {
      await expect(db.as(who, `select shift_track($1)`, [duty])).rejects.toThrow(/cannot see this duty/);
      const p = await db.as(who, `select count(*)::int as n from shift_pings where duty_id = $1`, [duty]);
      expect(p.rows[0].n).toBe(0);
    }
    await expect(db.as(anon, `select shift_track($1)`, [duty])).rejects.toThrow(/permission denied/);
    await expect(db.as(grace(), `select * from track_gaps($1)`, [duty])).rejects.toThrow(/permission denied/);
  });

  it('the day list shows each clocked-in person with last place and off minutes, only to those who may see it', async () => {
    const r = await db.as(owner(), `select full_name, live, last_distance_m, no_location_minutes, gps_off_minutes, internet_off_minutes, off_count from track_day()`);
    expect(r.rows.length).toBe(2);
    const rr = r.rows.find((x) => x.full_name === 'ramesh Test');
    expect(rr.gps_off_minutes).toBeGreaterThanOrEqual(35);
    expect(rr.internet_off_minutes).toBeGreaterThanOrEqual(20);
    expect(rr.live).toBe(false);
    const gg = r.rows.find((x) => x.full_name === 'grace Test');
    expect(gg.live).toBe(true);
    expect((await db.as(supervisor(), `select * from track_day()`)).rows.length).toBe(2);
    expect((await db.as(otherSupervisor(), `select * from track_day()`)).rows.length).toBe(0);
    expect((await db.as(accountant(), `select * from track_day()`)).rows.length).toBe(0);
    expect((await db.as(ramesh(), `select * from track_day()`)).rows.length).toBe(0);
  });
});
