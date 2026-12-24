import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, type TestDb } from './db';

// Phase 2 (Work): hotels, roster, planning limits, clock in/out, attendance, alerts.
let db: TestDb;
const u: Record<string, string> = {};
const emp: Record<string, string> = {};
const hotel: Record<string, string> = {};
let housekeeping = '';
let villas = '';
let arabic = '';

const owner = () => ({ uid: u.owner!, aal: 'aal2' as const });
const hr = () => ({ uid: u.hr!, aal: 'aal2' as const });
const ops = () => ({ uid: u.ops! });
const accountant = () => ({ uid: u.accountant!, aal: 'aal2' as const });
const supervisor = () => ({ uid: u.supervisor! });
const ramesh = () => ({ uid: u.ramesh! });
const grace = () => ({ uid: u.grace! });
const anon = { uid: null };

// Marina Crest (made-up place on the Dubai Marina)
const MARINA = { lat: 25.0805, lng: 55.1403 };

/** A duty as the operations login, starting `fromNowMin` minutes from now. */
async function dutyNow(employee: string | null, fromNowMin: number, hours: number, h = hotel.marina, extra = '') {
  const r = await db.as(ops(), `insert into duties (employee_id, hotel_id, starts_at, ends_at, break_minutes ${extra ? ',' + extra.split('=')[0] : ''})
    values ($1, $2, now() + make_interval(mins => $3), now() + make_interval(mins => $3 + $4 * 60), 60 ${extra ? ',' + extra.split('=')[1] : ''}) returning id`,
    [employee, h, fromNowMin, hours]);
  return r.rows[0].id as string;
}

/** A duty on a Dubai date and clock time. */
async function dutyAt(who: { uid: string; aal?: 'aal1' | 'aal2' }, employee: string, date: string, start: string, end: string, opts: { hotel?: string; override?: string; outdoor?: boolean } = {}) {
  const r = await db.as(who, `insert into duties (employee_id, hotel_id, starts_at, ends_at, break_minutes, override_reason, is_outdoor)
    values ($1, $2, dubai_at($3::date, $4::time),
            dubai_at($3::date + case when $5::time <= $4::time then 1 else 0 end, $5::time), 60, $6, $7) returning id, work_date`,
    [employee, opts.hotel ?? hotel.marina, date, start, end, opts.override ?? null, opts.outdoor ?? false]);
  return r.rows[0] as { id: string; work_date: Date };
}

async function sendAll() {
  await db.admin(`update duties set status = 'sent' where status = 'draft' and employee_id is not null`);
}

beforeAll(async () => {
  db = await freshDb('workforce_test_p2');
  for (const [key, role] of [['owner', 'owner'], ['hr', 'hr'], ['ops', 'operations'], ['accountant', 'accountant'], ['supervisor', 'supervisor']] as const) {
    await db.admin(`insert into staff_invites (email, role, full_name) values ($1, $2, $3)`, [`${key}@test.local`, role, key]);
    u[key] = await db.signUp(`${key}@test.local`);
  }
  housekeeping = (await db.admin(`select id from job_roles where name = 'Housekeeping'`)).rows[0].id;
  villas = (await db.admin(`select id from skills where name = 'Villas'`)).rows[0].id;
  arabic = (await db.admin(`select id from skills where name = 'Arabic'`)).rows[0].id;
  let no = 3000;
  for (const key of ['ramesh', 'grace', 'joseph', 'sunita', 'anil']) {
    const r = await db.as(hr(), `insert into employees (staff_no, full_name, email, phone, job_role_id, joined_on)
      values ($1, $2, $3, '+971501234567', $4, '2023-03-01') returning id`, [no++, key[0]!.toUpperCase() + key.slice(1) + ' Test', `${key}@test.local`, housekeeping]);
    emp[key] = r.rows[0].id;
    await db.as(hr(), `insert into documents (employee_id, doc_type, expires_on) values ($1, 'passport', '2031-01-01')`, [emp[key]]);
  }
  u.ramesh = await db.signUp('ramesh@test.local');
  u.grace = await db.signUp('grace@test.local');
  // Sunita has the villa skill and Arabic.
  await db.as(hr(), `insert into employee_skills (employee_id, skill_id) values ($1, $2), ($1, $3)`, [emp.sunita, villas, arabic]);
  // Anil's Emirates ID ran out last year.
  await db.as(hr(), `insert into documents (employee_id, doc_type, expires_on) values ($1, 'emirates_id', '2025-01-04')`, [emp.anil]);

  for (const [key, name, short, lat, lng] of [['marina', 'Marina Crest Hotel', 'Marina Crest', MARINA.lat, MARINA.lng], ['azure', 'Azure Bay Resort', 'Azure Bay', 25.1124, 55.139]] as const) {
    const r = await db.as(ops(), `insert into hotels (name, short_name, lat, lng, clock_radius_m) values ($1, $2, $3, $4, 200) returning id`, [name, short, lat, lng]);
    hotel[key] = r.rows[0].id;
  }
  await db.as(owner(), `insert into supervisor_hotels (profile_id, hotel_id) values ($1, $2)`, [u.supervisor, hotel.marina]);
});

afterAll(async () => {
  await db?.close();
});

describe('hotels and posts', () => {
  it('only the owner and operations can add a hotel', async () => {
    await expect(db.as(hr(), `insert into hotels (name, short_name, lat, lng) values ('X Hotel', 'X', 25, 55)`)).rejects.toThrow(/row-level security/);
    await expect(db.as(ramesh(), `insert into hotels (name, short_name, lat, lng) values ('Y Hotel', 'Y', 25, 55)`)).rejects.toThrow(/row-level security/);
  });

  it('open posts count the people still missing on each day', async () => {
    const shift = (await db.as(ops(), `insert into shift_templates (name, kind, start_time, end_time, break_minutes) values ('Evening', 'evening', '15:00', '00:00', 60) returning id`)).rows[0].id;
    const post = (await db.as(ops(), `insert into hotel_posts (hotel_id, department, job_role_id, shift_template_id, count_needed, required_skill_ids, weekdays)
      values ($1, 'Housekeeping, villas', $2, $3, 2, array[$4]::uuid[], '{1,2,3,4,5}') returning id`, [hotel.azure, housekeeping, shift, villas])).rows[0].id;
    // 2027-03-01 is a Monday; Saturday and Sunday have no post.
    const r = await db.as(ops(), `select work_date::text, missing, starts_at, ends_at from open_posts('2027-03-01', '2027-03-07', $1) order by work_date`, [hotel.azure]);
    expect(r.rows.map((x) => x.work_date)).toEqual(['2027-03-01', '2027-03-02', '2027-03-03', '2027-03-04', '2027-03-05']);
    expect(r.rows[0].missing).toBe(2);
    // The evening shift ends at midnight, so it ends on the next day.
    expect(new Date(r.rows[0].ends_at).getTime() - new Date(r.rows[0].starts_at).getTime()).toBe(9 * 3600 * 1000);
    await db.as(ops(), `insert into duties (employee_id, hotel_id, post_id, starts_at, ends_at) values ($1, $2, $3, dubai_at('2027-03-01', '15:00'), dubai_at('2027-03-02', '00:00'))`, [emp.sunita, hotel.azure, post]);
    const r2 = await db.as(ops(), `select missing from open_posts('2027-03-01', '2027-03-01', $1)`, [hotel.azure]);
    expect(r2.rows[0].missing).toBe(1);
  });
});

describe('duties and planning limits', () => {
  it('a night shift belongs to the date it starts', async () => {
    const d = await dutyAt(ops(), emp.ramesh!, '2027-01-04', '22:00', '07:00');
    expect(d.work_date.toISOString().slice(0, 10)).toBe('2027-01-04');
  });

  it('blocks a clash with another duty, even for the owner', async () => {
    await expect(dutyAt(ops(), emp.ramesh!, '2027-01-05', '06:00', '12:00')).rejects.toThrow(/Already on duty 22:00 to 07:00/);
    await expect(dutyAt(owner(), emp.ramesh!, '2027-01-05', '06:00', '12:00', { override: 'Hotel asked for him' })).rejects.toThrow(/APP_DUTY_BLOCKED/);
  });

  it('blocks a duty when a document has expired, even for the owner', async () => {
    await expect(dutyAt(owner(), emp.anil!, '2027-01-04', '07:00', '16:00', { override: 'Very short of staff' })).rejects.toThrow(/Emirates Id expired on 4 Jan/);
  });

  it('blocks a duty for someone who has left', async () => {
    const job = housekeeping;
    const left = (await db.as(hr(), `insert into employees (staff_no, full_name, phone, job_role_id, joined_on, status, left_on) values (3999, 'Gone Person', '+97150', $1, '2022-01-01', 'left', '2026-01-01') returning id`, [job])).rows[0].id;
    await expect(dutyAt(ops(), left, '2027-01-04', '07:00', '16:00')).rejects.toThrow(/has left the company/);
  });

  it('keeps 48 hours a week and a day off; only the owner can go over, with a reason', async () => {
    // Joseph: Monday to Saturday 07:00-16:00 (8 hours of work each) = 48 hours.
    for (const day of ['2027-02-01', '2027-02-02', '2027-02-03', '2027-02-04', '2027-02-05', '2027-02-06']) {
      await dutyAt(ops(), emp.joseph!, day, '07:00', '16:00');
    }
    await expect(dutyAt(ops(), emp.joseph!, '2027-02-07', '07:00', '16:00')).rejects.toThrow(/APP_DUTY_LIMIT: Already at 48 hours this week/);
    // Operations cannot override, even with a reason.
    await expect(dutyAt(ops(), emp.joseph!, '2027-02-07', '07:00', '16:00', { override: 'Hotel event' })).rejects.toThrow(/APP_DUTY_LIMIT/);
    // The owner can, with a written reason, and the override is kept.
    const d = await dutyAt(owner(), emp.joseph!, '2027-02-07', '07:00', '16:00', { override: 'Hotel event, extra pay agreed' });
    const o = await db.admin(`select rule_key, reason from planning_overrides where duty_id = $1 order by rule_key`, [d.id]);
    expect(o.rows.map((x) => x.rule_key)).toEqual(['no_day_off', 'week_hours']);
    expect(o.rows[0].reason).toBe('Hotel event, extra pay agreed');
  });

  it('keeps work to 10 hours a day', async () => {
    await expect(dutyAt(ops(), emp.grace!, '2027-02-10', '06:00', '18:00')).rejects.toThrow(/Would work 11 hours that day/);
  });

  it('keeps outdoor work out of the summer midday heat', async () => {
    await expect(dutyAt(ops(), emp.grace!, '2027-07-01', '10:00', '16:00', { outdoor: true })).rejects.toThrow(/No outdoor work from 12:30 to 15:00/);
    const ok = await dutyAt(ops(), emp.grace!, '2027-07-01', '10:00', '16:00', { outdoor: false });
    expect(ok.id).toBeTruthy();
  });

  it('suggests people for a post with a reason and blocks unsafe choices', async () => {
    // A villa post on Sunday 7 Feb 2027 15:00-00:00 at Azure Bay.
    const r = await db.as(ops(), `select full_name, reason, blocked, needs_override, has_skills from fill_suggestions($1, dubai_at('2027-02-07', '15:00'), dubai_at('2027-02-08', '00:00'), 60, $2, array[$3]::uuid[], '{}', false)`,
      [hotel.azure, housekeeping, villas]);
    const by = Object.fromEntries(r.rows.map((x) => [x.full_name, x]));
    expect(r.rows[0].full_name).toBe('Sunita Test'); // has the skill, no problems
    // Her Azure Bay duty is in March, after this date, so it does not count yet.
    expect(by['Sunita Test'].reason).toBe('First time at this hotel');
    expect(by['Grace Test'].reason).toBe('Does not have the skill or language asked for');
    expect(by['Anil Test'].blocked).toBe(true);
    expect(by['Anil Test'].reason).toMatch(/Emirates Id expired/);
    expect(by['Joseph Test'].blocked).toBe(true); // already working that morning
    await expect(db.as(ramesh(), `select * from fill_suggestions($1, now(), now() + interval '8 hours')`, [hotel.azure])).rejects.toThrow(/Only the owner or operations/);
  });

  it('copy last week skips duties that would break a rule now', async () => {
    const r = await db.as(ops(), `select copy_last_week($1, '2027-02-08') as x`, [hotel.marina]);
    // Joseph's six days copy; the owner's override day (Sunday) would make it 7 days and 56 hours.
    expect(r.rows[0].x.copied).toBe(6);
    expect(r.rows[0].x.skipped).toHaveLength(1);
    expect(r.rows[0].x.skipped[0].reason).toMatch(/hours this week|day off/);
  });
});

describe('who can see duties', () => {
  let rameshDuty = '';
  let graceDuty = '';
  beforeAll(async () => {
    rameshDuty = (await dutyAt(ops(), emp.ramesh!, '2027-01-11', '14:00', '23:00')).id;
    graceDuty = (await dutyAt(ops(), emp.grace!, '2027-01-11', '07:00', '16:00', { hotel: hotel.azure })).id;
  });

  it('staff do not see a draft duty', async () => {
    const r = await db.as(ramesh(), `select id from duties where id = $1`, [rameshDuty]);
    expect(r.rows).toHaveLength(0);
  });

  it('sending the roster shows duties to staff and tells them', async () => {
    const n = await db.as(ops(), `select send_roster($1, '2027-01-11') as n`, [hotel.marina]);
    expect(n.rows[0].n).toBeGreaterThanOrEqual(1);
    const r = await db.as(ramesh(), `select id, hotel_name, starts_at from my_duties('2027-01-11', '2027-01-17')`);
    expect(r.rows.map((x) => x.id)).toContain(rameshDuty);
    const note = await db.as(ramesh(), `select title from notifications where kind = 'roster'`);
    expect(note.rows[0].title).toBe('Your duties are ready');
  });

  it("one employee cannot see another employee's duties", async () => {
    await db.as(ops(), `select send_roster($1, '2027-01-11')`, [hotel.azure]);
    expect((await db.as(ramesh(), `select id from duties where id = $1`, [graceDuty])).rows).toHaveLength(0);
    const mine = await db.as(ramesh(), `select employee_id from duties`);
    expect(new Set(mine.rows.map((x) => x.employee_id))).toEqual(new Set([emp.ramesh]));
    const viaFn = await db.as(grace(), `select id from my_duties('2027-01-01', '2027-12-31')`);
    expect(viaFn.rows.map((x) => x.id)).not.toContain(rameshDuty);
  });

  it('staff cannot give themselves duties or change them', async () => {
    await expect(dutyAt(ramesh(), emp.ramesh!, '2027-01-12', '14:00', '23:00')).rejects.toThrow(/row-level security/);
    const r = await db.as(ramesh(), `update duties set ends_at = ends_at + interval '1 hour' where id = $1`, [rameshDuty]);
    expect(r.rowCount).toBe(0);
  });

  it('a supervisor sees only their own hotel', async () => {
    const r = await db.as(supervisor(), `select distinct hotel_id from duties`);
    expect(r.rows.map((x) => x.hotel_id)).toEqual([hotel.marina]);
    const t = await db.as(supervisor(), `select hotel_id from today_by_hotel()`);
    expect(t.rows.map((x) => x.hotel_id)).toEqual([hotel.marina]);
  });

  it('a changed duty must be seen again, and the employee is told what changed', async () => {
    await db.as(ops(), `update duties set hotel_id = $2 where id = $1`, [rameshDuty, hotel.azure]);
    const d = await db.as(ramesh(), `select status, change_summary, is_new_hotel from my_duties('2027-01-11', '2027-01-11')`);
    expect(d.rows[0].status).toBe('sent');
    expect(d.rows[0].change_summary).toBe('Monday 11 Jan moved to Azure Bay');
    expect(d.rows[0].is_new_hotel).toBe(true);
    const n = await db.as(ramesh(), `select body from notifications where kind = 'duty_change'`);
    expect(n.rows[0].body).toBe('Monday 11 Jan moved to Azure Bay');
    await db.as(ramesh(), `select mark_duty_seen($1)`, [rameshDuty]);
    const s = await db.as(ramesh(), `select status from my_duties('2027-01-11', '2027-01-11')`);
    expect(s.rows[0].status).toBe('seen');
  });

  it('a sent duty cannot be deleted, only cancelled', async () => {
    const r = await db.as(ops(), `delete from duties where id = $1`, [graceDuty]);
    expect(r.rowCount).toBe(0);
    await db.as(ops(), `update duties set status = 'cancelled' where id = $1`, [graceDuty]);
    const n = await db.as(grace(), `select title from notifications where kind = 'duty_change'`);
    expect(n.rows[0].title).toBe('Duty cancelled');
  });
});

describe('clock in and out', () => {
  let duty = '';
  let lateDuty = '';
  const selfie = (e: string) => `${e}/selfie-${Math.random().toString(36).slice(2)}.jpg`;

  beforeAll(async () => {
    duty = await dutyNow(emp.grace!, 30, 9);        // starts in 30 minutes
    lateDuty = await dutyNow(emp.ramesh!, -40, 9);  // started 40 minutes ago
    await sendAll();
  });

  it('refuses a clock-in far from the hotel', async () => {
    await expect(db.as(grace(), `select clock_punch($1, 'clock_in', now(), 25.2048, 55.2708, 10, $2)`, [duty, selfie(emp.grace!)]))
      .rejects.toThrow(/APP_CLOCK_FAR: You are \d+ m from Marina Crest Hotel/);
  });

  it('needs a selfie in your own folder', async () => {
    await expect(db.as(grace(), `select clock_punch($1, 'clock_in', now(), $2, $3, 10, $4)`, [duty, MARINA.lat, MARINA.lng, selfie(emp.ramesh!)]))
      .rejects.toThrow(/A selfie is needed/);
  });

  it('cannot clock in for someone else', async () => {
    await expect(db.as(ramesh(), `select clock_punch($1, 'clock_in', now(), $2, $3, 10, $4)`, [duty, MARINA.lat, MARINA.lng, selfie(emp.ramesh!)]))
      .rejects.toThrow(/not yours/);
  });

  it('clocks in on time at the hotel, once', async () => {
    const r = await db.as(grace(), `select clock_punch($1, 'clock_in', now(), $2, $3, 12, $4, false, 'phone-1', 'ref-1') as x`,
      [duty, MARINA.lat + 0.001, MARINA.lng, selfie(emp.grace!)]);
    expect(r.rows[0].x.ok).toBe(true);
    expect(r.rows[0].x.state).toBe('on_time');
    expect(r.rows[0].x.distance_m).toBeLessThan(200);
    // The same punch sent again (bad network) is not saved twice.
    const again = await db.as(grace(), `select clock_punch($1, 'clock_in', now(), $2, $3, 12, $4, false, 'phone-1', 'ref-1') as x`, [duty, MARINA.lat, MARINA.lng, selfie(emp.grace!)]);
    expect(again.rows[0].x.repeat).toBe(true);
    await expect(db.as(grace(), `select clock_punch($1, 'clock_in', now(), $2, $3, 12, $4)`, [duty, MARINA.lat, MARINA.lng, selfie(emp.grace!)]))
      .rejects.toThrow(/already clocked in/);
  });

  it('marks a late arrival and keeps an offline punch with the phone time', async () => {
    const r = await db.as(ramesh(), `select clock_punch($1, 'clock_in', now() - interval '20 minutes', $2, $3, 8, $4, true, 'phone-2', 'ref-2') as x`,
      [lateDuty, MARINA.lat, MARINA.lng, selfie(emp.ramesh!)]);
    expect(r.rows[0].x.state).toBe('late');
    expect(r.rows[0].x.late_minutes).toBeGreaterThanOrEqual(19);
    const rec = await db.as(ramesh(), `select clock_in_offline, state from attendance_records where duty_id = $1`, [lateDuty]);
    expect(rec.rows[0]).toEqual({ clock_in_offline: true, state: 'late' });
  });

  it('refuses an offline punch with an unbelievable phone time', async () => {
    await expect(db.as(ramesh(), `select clock_punch($1, 'clock_out', now() + interval '2 hours', $2, $3, 8, $4, true)`, [lateDuty, MARINA.lat, MARINA.lng, selfie(emp.ramesh!)]))
      .rejects.toThrow(/not believable/);
  });

  it('clocks out and works out the hours without the break', async () => {
    await db.as(ramesh(), `select clock_punch($1, 'clock_out', now(), $2, $3, 8, $4)`, [lateDuty, MARINA.lat, MARINA.lng, selfie(emp.ramesh!)]);
    const rec = await db.as(ramesh(), `select worked_minutes, clock_out_at from attendance_records where duty_id = $1`, [lateDuty]);
    expect(rec.rows[0].clock_out_at).not.toBeNull();
    // Clocked in 20 minutes ago (late), under 5 hours, so no break is taken off.
    expect(rec.rows[0].worked_minutes).toBeGreaterThanOrEqual(19);
    expect(rec.rows[0].worked_minutes).toBeLessThanOrEqual(21);
  });

  it('staff cannot write punches or attendance directly, or change a punch', async () => {
    await expect(db.as(ramesh(), `insert into attendance_events (duty_id, employee_id, kind, punched_at, device_time, lat, lng, distance_m, selfie_path)
      values ($1, $2, 'clock_in', now(), now(), 0, 0, 0, 'x')`, [lateDuty, emp.ramesh])).rejects.toThrow(/permission denied/);
    await expect(db.as(ramesh(), `update attendance_records set worked_minutes = 900 where duty_id = $1`, [lateDuty])).rejects.toThrow(/permission denied/);
    await expect(db.admin(`update attendance_events set punched_at = now() where duty_id = $1`, [lateDuty])).rejects.toThrow(/cannot be edited/);
  });

  it("one employee cannot read another's attendance", async () => {
    const r = await db.as(ramesh(), `select employee_id from attendance_records`);
    expect(new Set(r.rows.map((x) => x.employee_id))).toEqual(new Set([emp.ramesh]));
    expect((await db.as(ramesh(), `select id from attendance_events where employee_id = $1`, [emp.grace])).rows).toHaveLength(0);
  });

  it('selfies go only into your own folder', async () => {
    await db.as(ramesh(), `insert into storage.objects (bucket_id, name) values ('attendance-selfies', $1)`, [`${emp.ramesh}/a.jpg`]);
    await expect(db.as(ramesh(), `insert into storage.objects (bucket_id, name) values ('attendance-selfies', $1)`, [`${emp.grace}/a.jpg`])).rejects.toThrow(/row-level security/);
    expect((await db.as(grace(), `select name from storage.objects where bucket_id = 'attendance-selfies'`)).rows).toHaveLength(0);
  });
});

describe('attendance corrections and sign-off', () => {
  let duty = '';
  beforeAll(async () => {
    duty = await dutyNow(emp.sunita!, -300, 4, hotel.marina);   // started 5 hours ago, ended an hour ago
    await sendAll();
  });

  it('a correction needs a reason, and only owner or operations can make it', async () => {
    await expect(db.as(ops(), `select correct_attendance($1, 'clock_in_at', now() - interval '300 minutes', '')`, [duty])).rejects.toThrow(/reason/);
    await expect(db.as(supervisor(), `select correct_attendance($1, 'clock_in_at', now() - interval '300 minutes', 'Phone broken')`, [duty])).rejects.toThrow(/Only the owner or operations/);
    await db.as(ops(), `select correct_attendance($1, 'clock_in_at', now() - interval '300 minutes', 'Phone was broken, supervisor saw her')`, [duty]);
    await db.as(ops(), `select correct_attendance($1, 'clock_out_at', now() - interval '60 minutes', 'Phone was broken, supervisor saw her')`, [duty]);
    const rec = await db.as(ops(), `select worked_minutes, corrected, state from attendance_records where duty_id = $1`, [duty]);
    expect(rec.rows[0]).toEqual({ worked_minutes: 240, corrected: true, state: 'on_time' });
    const hist = await db.as(owner(), `select count(*)::int as n from audit_log where table_name = 'attendance_corrections'`);
    expect(hist.rows[0].n).toBe(2);
  });

  it("a supervisor sees names in their own hotel's attendance, and nothing for another hotel", async () => {
    const day = (await db.admin(`select work_date from duties where id = $1`, [duty])).rows[0].work_date;
    const mine = await db.as(supervisor(), `select full_name, worked_minutes from attendance_day($1, $2)`, [hotel.marina, day]);
    expect(mine.rows.map((x) => x.full_name)).toContain('Sunita Test');
    const other = await db.as(supervisor(), `select * from attendance_day($1, dubai_today())`, [hotel.azure]);
    expect(other.rows).toHaveLength(0);
    expect((await db.as(ramesh(), `select * from attendance_day($1, dubai_today())`, [hotel.marina])).rows).toHaveLength(0);
  });

  it('only the supervisor of that hotel can sign off, and then the day is locked', async () => {
    const other = (await db.as(ops(), `select id from hotels where id <> $1 limit 1`, [hotel.marina])).rows[0].id;
    await expect(db.as(supervisor(), `select sign_off_attendance($1, dubai_today())`, [other])).rejects.toThrow(/supervisor/);
    // Ramesh clocked in at Marina Crest above and also clocked out, so nothing is open.
    // Grace clocked in but her duty has not ended, so it does not block.
    await db.as(supervisor(), `select sign_off_attendance($1, dubai_today())`, [hotel.marina]);
    await expect(db.as(ops(), `select correct_attendance($1, 'clock_out_at', now() - interval '30 minutes', 'Late correction here')`, [duty]))
      .rejects.toThrow(/already signed off/);
  });
});

describe('today and alerts', () => {
  it('counts clocked in, start later and not arrived by hotel', async () => {
    const before = (await db.as(ops(), `select * from today_by_hotel() where hotel_id = $1`, [hotel.marina])).rows[0];
    const missing = await dutyNow(emp.joseph!, -30, 8, hotel.marina);
    await sendAll();
    const after = (await db.as(ops(), `select * from today_by_hotel() where hotel_id = $1`, [hotel.marina])).rows[0];
    expect(after.not_arrived).toBe(before.not_arrived + 1);
    expect(after.posts_filled).toBe(before.posts_filled + 1);
    const na = await db.as(ops(), `select full_name, minutes_late from not_arrived() where duty_id = $1`, [missing]);
    expect(na.rows[0].full_name).toBe('Joseph Test');
    expect(na.rows[0].minutes_late).toBeGreaterThanOrEqual(29);
  });

  it('sends one no-show alert to owner, operations and the hotel supervisor', async () => {
    await db.admin(`select queue_attendance_alerts()`);
    await db.admin(`select queue_attendance_alerts()`);
    const r = await db.admin(`select p.role from notifications n join profiles p on p.id = n.profile_id where n.kind = 'no_show' and n.title like 'Joseph%' order by p.role`);
    expect(r.rows.map((x) => x.role)).toEqual(['owner', 'operations', 'supervisor']);
  });

  it('marks a finished duty with no clock-in as absent', async () => {
    const d = await dutyNow(emp.anil!, -600, 1, hotel.azure).catch(() => null); // Anil is blocked by his documents
    expect(d).toBeNull();
    const gone = await dutyNow(emp.grace!, -1500, 8, hotel.azure); // yesterday
    await sendAll();
    await db.admin(`select queue_attendance_alerts()`);
    const r = await db.admin(`select state from attendance_records where duty_id = $1`, [gone]);
    expect(r.rows[0].state).toBe('absent');
  });

  it('alerts once about empty posts for today and tomorrow', async () => {
    const shift = (await db.as(ops(), `insert into shift_templates (name, kind, start_time, end_time) values ('Morning', 'morning', '07:00', '16:00') returning id`)).rows[0].id;
    await db.as(ops(), `insert into hotel_posts (hotel_id, department, job_role_id, shift_template_id, count_needed) values ($1, 'Front desk', $2, $3, 2)`, [hotel.marina, housekeeping, shift]);
    const n1 = (await db.admin(`select queue_empty_post_alerts() as n`)).rows[0].n;
    const n2 = (await db.admin(`select queue_empty_post_alerts() as n`)).rows[0].n;
    expect(n1).toBeGreaterThanOrEqual(2);
    expect(n2).toBe(0);
  });

  it('salary countdown points to the 1st of next month through WPS', async () => {
    const r = await db.as(accountant(), `select today_totals('2026-12-22') as t`);
    expect(r.rows[0].t.salary_due_on).toBe('2027-01-01');
    expect(r.rows[0].t.days_to_salary).toBe(10);
    await expect(db.as(ramesh(), `select today_totals()`)).rejects.toThrow(/Office staff only/);
  });

  it('anonymous visitors cannot call any of it', async () => {
    for (const sql of [`select * from today_by_hotel()`, `select * from my_duties('2027-01-01', '2027-01-31')`, `select * from open_posts('2027-01-01', '2027-01-02')`,
      `select queue_attendance_alerts()`, `select * from hotels`]) {
      await expect(db.as(anon, sql)).rejects.toThrow(/permission denied/);
    }
  });

  it('staff cannot run the alert jobs or read the rules', async () => {
    await expect(db.as(ramesh(), `select queue_attendance_alerts()`)).rejects.toThrow(/permission denied/);
    expect((await db.as(ramesh(), `select * from pay_rules`)).rows).toHaveLength(0);
    expect((await db.as(ops(), `select * from pay_rules`)).rows.length).toBeGreaterThan(5);
  });
});
