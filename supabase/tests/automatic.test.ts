import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, type TestDb } from './db';

// The automatic part: it asks, offers, approves and plans by the owner's rules, and lists what it did.
let db: TestDb;
const u: Record<string, string> = {};
const emp: Record<string, string> = {};
const hotel: Record<string, string> = {};
let steward = '';

const owner = () => ({ uid: u.owner!, aal: 'aal2' as const });
const hr = () => ({ uid: u.hr!, aal: 'aal2' as const });
const ops = () => ({ uid: u.ops! });
const staff = (k: string) => ({ uid: u[k]! });
const one = async (who: Parameters<TestDb['as']>[0], sql: string, p: unknown[] = []) => (await db.as(who, sql, p)).rows[0]?.r;
const admin1 = async (sql: string, p: unknown[] = []) => (await db.admin(sql, p)).rows[0]?.r;

const duty = async (who: string, startsIn: number, hours = 8) =>
  (await db.admin(`insert into duties (employee_id, hotel_id, starts_at, ends_at, break_minutes, department, shift_kind, status, sent_at)
    values ($1, $2, date_trunc('minute', now()) + make_interval(mins => $3), date_trunc('minute', now()) + make_interval(mins => $3 + $4 * 60), 60, 'Banquets', 'morning', 'sent', now()) returning id`,
    [emp[who], hotel.one, startsIn, hours])).rows[0].id as string;
const clear = () => db.admin(`truncate duties, notifications, auto_log, alert_keys, leave_requests cascade`);
const set = (key: string, active: boolean, value: object) => db.as(owner(), `select save_auto_setting($1, $2, $3::jsonb)`, [key, active, JSON.stringify(value)]);
const only = async (key: string, value: object) => { await db.admin(`update auto_settings set active = false`); await set(key, true, value); };
const run = () => admin1(`select auto_run() as r`);
const alerts = async (who: string, kind: string) => (await db.admin(`select title, body from notifications where profile_id = $1 and kind = $2 order by created_at`, [u[who], kind])).rows;
const log = async () => (await db.admin(`select kind, title, count, detail from auto_log order by created_at`)).rows;

beforeAll(async () => {
  db = await freshDb('workforce_test_automatic');
  for (const [key, role] of [['owner', 'owner'], ['hr', 'hr'], ['ops', 'operations']] as const) {
    await db.admin(`insert into staff_invites (email, role, full_name) values ($1, $2, $3)`, [`${key}@test.local`, role, key]);
    u[key] = await db.signUp(`${key}@test.local`);
  }
  steward = await admin1(`select id as r from job_roles where name = 'Steward'`);
  for (const [key, name] of [['one', 'Azure Bay'], ['two', 'Tower Nine']] as const) {
    hotel[key] = (await db.as(ops(), `insert into hotels (name, short_name, lat, lng) values ($1, $1, 25.11, 55.13) returning id`, [name])).rows[0].id;
  }
  let no = 9000;
  for (const [key, name] of [['a', 'Asha Tamang'], ['b', 'Bilal Khan'], ['c', 'Carla Reyes'], ['d', 'Dawa Lama']] as const) {
    emp[key] = (await db.as(hr(), `insert into employees (staff_no, full_name, email, phone, job_role_id, joined_on)
      values ($1, $2, $3, $4, $5, '2023-03-01') returning id`, [no, name, `${key}@test.local`, `+971 50 300 ${no++}`, steward])).rows[0].id;
    await db.as(hr(), `insert into documents (employee_id, doc_type, expires_on) values ($1, 'passport', '2031-01-01')`, [emp[key]]);
    u[key] = await db.signUp(`${key}@test.local`);
  }
});
afterAll(async () => { await db?.close(); });

describe('settings', () => {
  it('only the owner changes them, inside sensible numbers', async () => {
    await expect(db.as(ops(), `select save_auto_setting('requests', true, '{}')`)).rejects.toThrow(/Only the owner/);
    await expect(set('ask_missing', true, { after_minutes: 1 })).rejects.toThrow(/Check the numbers/);
    await expect(set('ask_missing', true, { other: 1 })).rejects.toThrow(/Unknown setting/);
    await expect(set('requests', true, { swap: 5 })).rejects.toThrow(/Check the numbers/);
    expect((await db.as(staff('a'), `select * from auto_settings`)).rows).toEqual([]);
    expect((await db.as(staff('a'), `select * from auto_log`)).rows).toEqual([]);
    await expect(db.as(staff('a'), `select auto_run()`)).rejects.toThrow(/permission denied/);
    await expect(db.as(owner(), `select work_as_owner()`)).rejects.toThrow(/permission denied/);
  });
  it('does nothing when a part is off', async () => {
    await clear(); await db.admin(`update auto_settings set active = false`);
    await duty('a', -60);
    expect(await run()).toEqual({});
    expect(await alerts('a', 'are_you_coming')).toEqual([]);
  });
});

describe('people who have not come', () => {
  it('asks each person once, after the wait, and not those who already said why', async () => {
    await clear(); await only('ask_missing', { after_minutes: 10 });
    await duty('a', -30); await duty('b', -5);
    const c = await duty('c', -30);
    await db.as(staff('c'), `select report_duty($1, 'late', 40)`, [c]);
    expect(await run()).toEqual({ ask_missing: 1 });
    expect((await alerts('a', 'are_you_coming')).length).toBe(1);
    expect((await run()).ask_missing).toBe(0);
    expect(await log()).toMatchObject([{ kind: 'ask_missing', count: 1, detail: [{ name: 'Asha Tamang' }] }]);
    const m = (await one(ops(), `select control_room() as r`)).missing.find((x: any) => x.full_name === 'Asha Tamang');
    expect(m.asked_at).toBeTruthy();
  });
  it('offers the shift, and the first to say yes gets it', async () => {
    await clear(); await only('offer_cover', { after_minutes: 20, people: 2 });
    const id = await duty('a', -30);
    expect((await run()).offer_cover).toBe(1);
    const offer = async (k: string) => (await db.as(staff(k), `select * from my_cover_offers()`)).rows[0];
    const [cc, bb] = [await offer('c'), (await offer('b')) ?? (await offer('d'))];
    expect(cc.hotel).toBe('Azure Bay');
    expect(bb).toBeTruthy();
    expect(await offer('a')).toBeUndefined();
    // Someone else cannot answer for them.
    await expect(db.as(staff('a'), `select answer_cover_offer($1, true)`, [cc.id])).rejects.toThrow(/closed/);
    const made = await one(staff('c'), `select answer_cover_offer($1, true) as r`, [cc.id]);
    expect((await db.admin(`select employee_id, covers_duty, status from duties where id = $1`, [made])).rows[0]).toEqual({ employee_id: emp.c, covers_duty: id, status: 'seen' });
    // They just said yes, so the phone does not ring again about their own new duty.
    expect((await db.admin(`select n.read_at is not null as r from notifications n where n.kind = 'duty_change' and n.payload ->> 'duty_id' = $1`, [made])).rows).toEqual([{ r: true }]);
    // It is gone for the others, and the owner can see who came.
    const who = (await db.admin(`select employee_id from duty_offers where id = $1`, [bb.id])).rows[0].employee_id === emp.b ? 'b' : 'd';
    expect(await offer(who)).toBeUndefined();
    await expect(db.as(staff(who), `select answer_cover_offer($1, true)`, [bb.id])).rejects.toThrow(/already has this shift/);
    expect((await alerts('owner', 'cover_found'))[0].title).toBe('Carla Reyes is coming');
    expect((await run()).offer_cover).toBe(0);
    // The change history says the program did it, and staff rights are back to normal.
    expect(await admin1(`select by_auto as r from audit_log where table_name = 'duties' and row_id = $1 and action = 'INSERT'`, [made])).toBe(true);
    await expect(db.as(staff('c'), `select control_room()`)).rejects.toThrow(/Office staff only/);
  });
  it('a no closes the offer for that person', async () => {
    await clear();
    const id = await duty('a', 90);
    expect(await one(ops(), `select offer_cover($1, 3) as r`, [id])).toBe(3);
    const o = (await db.as(staff('c'), `select * from my_cover_offers()`)).rows[0];
    await db.as(staff('c'), `select answer_cover_offer($1, false)`, [o.id]);
    expect((await db.as(staff('c'), `select * from my_cover_offers()`)).rows).toEqual([]);
    await expect(db.as(staff('c'), `select offer_cover($1, 1)`, [id])).rejects.toThrow(/Only the owner or operations/);
  });
  it('does not ask someone who is missing from their own shift, or who cannot come', async () => {
    await clear();
    const tomorrow = await duty('a', 20 * 60);
    await duty('b', -120);
    const c = await duty('c', 60);
    await db.as(staff('c'), `select report_duty($1, 'cannot_come', null, 'I am sick')`, [c]);
    expect(await one(ops(), `select offer_cover($1, 5) as r`, [tomorrow])).toBe(1);
    expect((await db.admin(`select employee_id from duty_offers`)).rows).toEqual([{ employee_id: emp.d }]);
    expect((await alerts('d', 'cover_offer')).length).toBe(1);
  });
});

describe('requests inside the rules', () => {
  const ask = async (k: string, from: number, days: number, type = 'unpaid') =>
    (await db.admin(`insert into leave_requests (employee_id, leave_type, start_date, end_date, days) values ($1, $2, dubai_today() + $3::int, dubai_today() + $3::int + $4::int - 1, $4) returning id`, [emp[k], type, from, days])).rows[0].id as string;
  const state = (id: string) => admin1(`select status::text as r from leave_requests where id = $1`, [id]);
  it('approves the short ones and leaves the rest for the office', async () => {
    await clear(); await only('requests', { leave_days: 3 });
    const short = await ask('a', 20, 2), long = await ask('b', 20, 9), sick = await ask('c', 20, 1, 'sick');
    expect((await run()).requests).toBe(1);
    expect([await state(short), await state(long), await state(sick)]).toEqual(['approved', 'pending', 'pending']);
    expect((await run()).requests).toBe(0);
    expect(await log()).toMatchObject([{ kind: 'requests', title: 'Approved by your rules', count: 1 }]);
    expect(await admin1(`select by_auto as r from audit_log where table_name = 'leave_requests' and row_id = $1 and action = 'UPDATE' limit 1`, [short])).toBe(true);
    const today = await one(owner(), `select auto_today() as r`);
    expect(today.done).toMatchObject([{ kind: 'requests', count: 1, detail: [{ name: 'Asha Tamang', note: 'Leave' }] }]);
  });
  it('keeps to the money, swap and time limits', async () => {
    const ok = (kind: string, e: object, amount: number | null, v = { leave_days: 3, advance_fils: 50000, swap: true, time_fix_minutes: 30 }) =>
      admin1(`select auto_request_ok($1, $2::jsonb, $3, $4::jsonb) as r`, [kind, JSON.stringify(e), amount, JSON.stringify(v)]);
    expect(await ok('advance', { ok: true }, 50000)).toBe(true);
    expect(await ok('advance', { ok: true }, 50001)).toBe(false);
    expect(await ok('advance', { ok: false }, 100)).toBe(false);
    expect(await ok('leave', { days: 2, leave_type: 'annual', problem: null, duties: [{ short_after: 1 }] }, null)).toBe(false);
    expect(await ok('leave', { days: 2, leave_type: 'sick', problem: null, has_attachment: true, duties: [] }, null)).toBe(true);
    expect(await ok('swap', { duty_still_theirs: true, problems: [] }, null)).toBe(true);
    expect(await ok('swap', { duty_still_theirs: true, problems: [{ rule: 'x' }] }, null)).toBe(false);
    const fix = { field: 'clock_in_at', signed_off: false, starts_at: '2026-12-20T03:00:00Z', ends_at: '2026-12-20T12:00:00Z' };
    expect(await ok('attendance', { ...fix, wanted_at: '2026-12-20T03:10:00Z' }, null)).toBe(true);
    expect(await ok('attendance', { ...fix, wanted_at: '2026-12-20T04:10:00Z' }, null)).toBe(false);
    expect(await ok('attendance', { ...fix, signed_off: true, wanted_at: '2026-12-20T03:10:00Z' }, null)).toBe(false);
    expect(await ok('other', {}, null)).toBe(false);
  });
});

describe('next week', () => {
  it('copies, fills and leaves drafts to check, once a week', async () => {
    await clear();
    const morning = await admin1(`insert into shift_templates (name, kind, start_time, end_time) values ('Morning', 'morning', '07:00', '16:00') returning id as r`);
    await db.admin(`insert into hotel_posts (hotel_id, department, job_role_id, shift_template_id, count_needed) values ($1, 'Banquets', $2, $3, 1)`, [hotel.one, steward, morning]);
    const now = (await db.admin(`select extract(isodow from now() at time zone 'Asia/Dubai')::int as d, extract(hour from now() at time zone 'Asia/Dubai')::int as h`)).rows[0];
    await only('next_week', { weekday: now.d, hour: now.h });
    const r = (await run()).next_week;
    expect(r).toMatchObject({ filled: 7, empty: 0, drafts: 7 });
    expect((await db.admin(`select distinct status::text from duties`)).rows).toEqual([{ status: 'draft' }]);
    // Nobody works all seven days.
    expect(await admin1(`select max(n)::int as r from (select count(*) as n from duties group by employee_id) x`)).toBeLessThanOrEqual(6);
    expect((await alerts('owner', 'next_week')).length).toBe(1);
    expect((await run()).next_week).toBeUndefined();
    expect((await one(owner(), `select auto_today() as r`)).next_week).toMatchObject({ drafts: 7, sent: 0, empty: 0 });
  });
});

describe('new papers from staff', () => {
  const file = async (k: string, name: string) => { const p = `${emp[k]}/new/${name}`; await db.as(staff(k), `insert into storage.objects (bucket_id, name) values ('staff-documents', $1)`, [p]); return p; };
  it('saves the new date only after the office confirms', async () => {
    await db.admin(`insert into documents (employee_id, doc_type, expires_on, number) values ($1, 'visa_work_permit', dubai_today() + 5, 'OLD')`, [emp.a]);
    const p = await file('a', 'visa.jpg');
    const send = (k: string, path: string, days = 700) => one(staff(k), `select send_document('visa_work_permit', dubai_today() + $1::int, 'NEW-1', $2) as r`, [days, path]);
    await expect(send('a', p, -1)).rejects.toThrow(/already run out/);
    await expect(send('b', p)).rejects.toThrow(/Add a photo/);
    const id = await send('a', p);
    await expect(send('a', p)).rejects.toThrow(/already sent/);
    expect((await db.as(staff('b'), `select * from document_updates`)).rows).toEqual([]);
    expect((await db.as(staff('b'), `select * from document_updates_waiting()`)).rows).toEqual([]);
    expect((await db.as(hr(), `select full_name, old_expires_on < expires_on as later from document_updates_waiting()`)).rows).toEqual([{ full_name: 'Asha Tamang', later: true }]);
    const now = () => db.admin(`select number, expires_on - dubai_today() as days, file_path from documents where employee_id = $1 and doc_type = 'visa_work_permit'`, [emp.a]);
    expect((await now()).rows[0].number).toBe('OLD');
    await expect(db.as(staff('a'), `select decide_document($1, true)`, [id])).rejects.toThrow(/Only the owner or HR/);
    await db.as(hr(), `select decide_document($1, true)`, [id]);
    expect((await now()).rows).toEqual([{ number: 'NEW-1', days: 700, file_path: p }]);
    expect((await alerts('a', 'document_update'))[0].title).toBe('Your new visa work permit is saved');
  });
  it('sends it back with a reason, and staff cannot write in other folders', async () => {
    const id = await one(staff('a'), `select send_document('health_card', dubai_today() + 300, null, $1) as r`, [await file('a', 'card.jpg')]);
    await expect(db.as(hr(), `select decide_document($1, false)`, [id])).rejects.toThrow(/Write what is wrong/);
    await db.as(hr(), `select decide_document($1, false, null, 'The photo is not clear')`, [id]);
    expect((await alerts('a', 'document_update')).at(-1)).toEqual({ title: 'Please send your health card again', body: 'The photo is not clear' });
    await expect(db.as(staff('a'), `insert into storage.objects (bucket_id, name) values ('staff-documents', $1)`, [`${emp.a}/visa.jpg`])).rejects.toThrow(/row-level security/);
    await expect(db.as(staff('a'), `insert into storage.objects (bucket_id, name) values ('staff-documents', $1)`, [`${emp.b}/new/visa.jpg`])).rejects.toThrow(/row-level security/);
  });
});

describe('hours for salaries', () => {
  it('shows everyone at once, and closes forgotten clock-outs with the planned end time', async () => {
    await clear();
    const day = await admin1(`select (dubai_today() - 1)::text as r`);
    const past = async (k: string, t: string, inAt: string | null, outAt: string | null) => {
      const id = (await db.admin(`insert into duties (employee_id, hotel_id, starts_at, ends_at, break_minutes, department, shift_kind, status, sent_at)
        values ($1, $2, $3::timestamptz, $4::timestamptz, 60, 'Banquets', 'morning', 'sent', now()) returning id`, [emp[k], hotel[t], `${day} 07:00+04`, `${day} 16:00+04`])).rows[0].id;
      if (inAt) await db.admin(`insert into attendance_records (duty_id, employee_id, hotel_id, work_date, clock_in_at, clock_out_at, state)
        select id, employee_id, hotel_id, work_date, $2, $3, 'on_time' from duties where id = $1`, [id, `${day} ${inAt}+04`, outAt && `${day} ${outAt}+04`]);
      return id as string;
    };
    await past('a', 'one', '06:58', '16:03');
    const forgot = await past('b', 'two', '07:00', null);
    await past('d', 'two', null, null);
    const c = () => one(owner(), `select hours_check() as r`);
    expect(await c()).toMatchObject({ to: day, people: 3, duties: 3, right: 1, hotels: 2, no_clock_out: [{ full_name: 'Bilal Khan', hotel: 'Tower Nine' }], absent: [{ full_name: 'Dawa Lama' }] });
    await expect(db.as(staff('a'), `select hours_check()`)).rejects.toThrow(/Only the owner/);
    await expect(db.as(staff('b'), `select use_planned_end($1::uuid[])`, [[forgot]])).rejects.toThrow(/Only the owner or operations/);
    expect((await one(owner(), `select sign_off_all($1::date) as r`, [day])).left).toMatchObject([{ hotel: 'Tower Nine' }]);
    // The salary page fixes the same thing in one step, and works the month out again.
    await db.admin(`insert into employee_pay_terms (employee_id, valid_from, basic_fils, allowances_fils) select id, '2023-03-01', 150000, 50000 from employees where status = 'active'`);
    const status = () => admin1(`select l.status::text as r from payroll_lines l where l.employee_id = $1`, [emp.b]);
    await db.as(owner(), `select payroll_calculate($1::date)`, [day]);
    expect(await status()).toBe('to_fix');
    expect(await one(owner(), `select payroll_fix_all($1::date) as r`, [day])).toMatchObject({ clock_outs: 1, left: 0 });
    expect(await status()).toBe('ready');
    expect(await one(owner(), `select use_planned_end($1::uuid[]) as r`, [[forgot]])).toEqual({ done: 0, failed: [] });
    expect((await db.admin(`select reason from attendance_corrections where duty_id = $1`, [forgot])).rows[0].reason).toMatch(/Planned end time/);
    expect((await one(owner(), `select sign_off_all($1::date) as r`, [day]))).toEqual({ done: 1, left: [] });
    expect(await c()).toMatchObject({ duties: 0, no_clock_out: [], absent: [] });
  });
});

describe('messages', () => {
  it('shows who has not read a message, and reminds only them', async () => {
    await clear();
    const m = await one(ops(), `select message_staff($1::uuid[], 'Uniforms', 'Collect the new uniform.') as r`, [[emp.a, emp.b, emp.c]]);
    await db.as(staff('a'), `update notifications set read_at = now() where profile_id = $1`, [u.a]);
    const row = async () => (await db.as(ops(), `select * from message_reads()`)).rows.find((x) => x.id === m.id);
    expect(await row()).toMatchObject({ reached_count: 3, read_count: 1, unread: ['Bilal Khan', 'Carla Reyes'] });
    expect(await one(ops(), `select remind_message($1) as r`, [m.id])).toBe(2);
    await expect(db.as(ops(), `select remind_message($1)`, [m.id])).rejects.toThrow(/less than an hour ago/);
    await db.as(staff('b'), `update notifications set read_at = now() where profile_id = $1 and payload ->> 'reminder' = 'true'`, [u.b]);
    expect(await row()).toMatchObject({ reached_count: 3, read_count: 2, unread: ['Carla Reyes'] });
    expect((await db.as(staff('a'), `select * from message_reads()`)).rows).toEqual([]);
  });
});
