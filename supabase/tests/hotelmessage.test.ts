import type { SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MessageBoard, hotelReply, whatsappLink } from '../../packages/api/src/hotelmessage';
import { freshDb, type TestDb } from './db';

// From a hotel's message to sent duties: read, find the free people, send, answer the hotel.
let db: TestDb;
let ops = '';
let manager = '', owner = '';
let arabic = '';
const emp: Record<string, string> = {};
let hotels: { id: string; name: string; short_name: string; contact_phone: string }[];
let jobs: { id: string; name: string }[];
let shifts: { id: string; name: string; kind: string; start_time: string; end_time: string; hotel_id: string | null }[];

const CAST: Record<string, string> = { p_dates: '::date[]', p_work: '::jsonb', p_employee_ids: '::uuid[]', p_skill_ids: '::uuid[]', p_language_ids: '::uuid[]' };
/** The two steps the board asks the server for, as the operations manager. */
const server = {
  rpc: async (fn: string, args: Record<string, unknown>) => {
    try {
      const keys = Object.keys(args);
      const values = keys.map((k) => (k === 'p_work' ? JSON.stringify(args[k]) : args[k]));
      const list = keys.map((k, i) => `${k} => $${i + 1}${CAST[k] ?? ''}`).join(', ');
      const r = await db.as({ uid: ops, aal: 'aal2' }, `select * from ${fn}(${list})`, values);
      return { data: fn === 'give_duties' ? r.rows[0].give_duties : r.rows, error: null };
    } catch (e) {
      return { data: null, error: { message: (e as Error).message } };
    }
  },
} as unknown as SupabaseClient;

// 2027-04-08 is a Thursday.
const board = (over = false) => new MessageBoard(server, { today: '2027-04-08', hotels, jobs, shifts, skills: [{ id: arabic, name: 'Arabic', kind: 'language' }] }, over);
const ready = async (b: MessageBoard) => {
  for (let i = 0; i < 200; i++) {
    await new Promise((r) => setTimeout(r, 25));
    if (b.get().orders.every((o) => o.people || !o.hotelId)) return b.get().orders;
  }
  throw new Error('still looking');
};
const names = (ids: string[]) => ids.map((id) => Object.keys(emp).find((k) => emp[k] === id)).sort().join('');
const duties = async (k: string) => (await db.admin(
  `select work_date::text as d, hhmm(starts_at) as s, hhmm(ends_at) as e, status from duties where employee_id = $1 and status <> 'cancelled' order by 1`, [emp[k]])).rows;

beforeAll(async () => {
  db = await freshDb('workforce_test_hotelmessage');
  await db.admin(`insert into staff_invites (email, role, full_name) values ('ops@test.local', 'operations', 'ops')`);
  await db.admin(`insert into staff_invites (email, role, full_name) values ('owner@test.local', 'owner', 'owner')`);
  owner = await db.signUp('owner@test.local');
  manager = await db.signUp('ops@test.local');
  ops = manager;
  for (const [n, phone] of [['Azure Bay', '+971 4 000 0002'], ['Tower Nine', '+971 4 000 0005']]) {
    await db.admin(`insert into hotels (name, short_name, lat, lng, clock_radius_m, contact_phone) values ($1, $2, 25.11, 55.13, 200, $3)`, [`${n} Hotel`, n, phone]);
  }
  await db.admin(`insert into shift_templates (name, kind, start_time, end_time, break_minutes) values ('Morning', 'morning', '07:00', '16:00', 60)`);
  hotels = (await db.admin(`select id, name, short_name, contact_phone from hotels order by name`)).rows;
  jobs = (await db.admin(`select id, name from job_roles order by name`)).rows;
  shifts = (await db.admin(`select id, name, kind, start_time::text, end_time::text, hotel_id from shift_templates`)).rows;
  arabic = (await db.admin(`select id from skills where name = 'Arabic'`)).rows[0].id;
  let no = 7100;
  for (const [key, job] of [['a', 'Waiter'], ['b', 'Waiter'], ['c', 'Waiter'], ['d', 'Waiter'], ['s', 'Steward'], ['t', 'Steward']] as const) {
    emp[key] = (await db.admin(`insert into employees (staff_no, full_name, email, phone, job_role_id, joined_on)
      values ($1, $2, $3, '+971501234567', $4, '2023-03-01') returning id`,
      [no++, `${key.toUpperCase()} Test`, `${key}@test.local`, jobs.find((j) => j.name === job)!.id])).rows[0].id;
    // The passport of D runs out on the Saturday.
    await db.admin(`insert into documents (employee_id, doc_type, expires_on) values ($1, 'passport', $2)`, [emp[key], key === 'd' ? '2027-04-10' : '2031-01-01']);
  }
  await db.admin(`insert into employee_skills (employee_id, skill_id) values ($1, $2)`, [emp.c, arabic]);
  // A already works on the Friday.
  await db.admin(`insert into duties (employee_id, hotel_id, starts_at, ends_at, work_date, department, shift_kind, status)
    values ($1, $2, dubai_at('2027-04-09', '07:00'), dubai_at('2027-04-09', '16:00'), '2027-04-09', 'Banquets', 'morning', 'sent')`, [emp.a, hotels[0]!.id]);
});
afterAll(async () => { await db?.close(); });

describe('a hotel message', () => {
  it('picks people who are free, and leaves out who already works', async () => {
    const b = board();
    b.read('Need 2 waiters and 1 steward tomorrow 6pm to 2am, Tower Nine');
    const [w, s] = await ready(b);
    expect(names(w!.people!.map((p) => p.employee_id))).toBe('bcd');
    expect(w!.people!.every((p) => p.kind === 'free')).toBe(true);
    expect(w!.picked).toHaveLength(2);
    expect(s!.picked).toHaveLength(1);
  });

  it('nobody is picked for two requests on days that touch', async () => {
    const b = board();
    b.read('Azure Bay: 2 waiters tomorrow 6pm-2am. Tower Nine: 3 waiters Saturday 7am-4pm');
    const [x, y] = await ready(b);
    expect(x!.picked).toHaveLength(2);
    expect(x!.picked.filter((id) => y!.picked.includes(id))).toEqual([]);
    expect(y!.picked.length).toBeLessThan(3);   // there are only 4 waiters, so the second one stays short
  });

  it('who can take only some of the days is shown, not picked', async () => {
    const b = board();
    b.read('Tower Nine need 4 waiters Saturday and Sunday 7am-4pm');
    const [o] = await ready(b);
    expect(names(o!.picked)).toBe('abc');
    expect(o!.people!.find((p) => p.employee_id === emp.d)).toMatchObject({ days: 1, reason: expect.stringContaining('1 of 2 days') });
  });

  it('picks only who speaks the language', async () => {
    const b = board();
    b.read('2 Arabic speaking waiters tomorrow 6pm-2am Tower Nine');
    const [o] = await ready(b);
    expect(names(o!.picked)).toBe('c');
    expect(o!.people!.filter((p) => p.kind === 'free').length).toBe(3);
  });

  it('when too few are free, shows who could be moved, and moves only who is ticked', async () => {
    const b = board();
    b.read('Tower Nine: 4 waiters tomorrow 7am to 4pm');
    const [o] = await ready(b);
    expect(names(o!.picked)).toBe('bcd');
    expect(o!.people!.find((p) => p.employee_id === emp.a)).toMatchObject({ kind: 'move', reason: 'Works 07:00 to 16:00 at Azure Bay' });
    for (const id of o!.picked) b.toggle(o!.key, id);
    b.toggle(o!.key, emp.a!);
    const sent = await b.send(false);
    expect(sent[0]!.result).toMatchObject({ duties: 1, moved: 1 });
    expect((await db.admin(`select h.short_name from duties d join hotels h on h.id = d.hotel_id where d.employee_id = $1 and d.status <> 'cancelled'`, [emp.a])).rows).toEqual([{ short_name: 'Tower Nine' }]);
  });

  it('nobody is taken from the hotel that asks', async () => {
    const b = board();
    b.read('Tower Nine: 4 waiters tomorrow 2pm to 11pm');
    const [o] = await ready(b);
    expect(o!.people!.some((p) => p.employee_id === emp.a)).toBe(false);
  });

  it('somebody over a limit is offered to the owner only, and needs a reason', async () => {
    // T works 48 hours in the week of 12 April.
    for (let d = 12; d < 18; d++) await db.admin(`insert into duties (employee_id, hotel_id, starts_at, ends_at, work_date, break_minutes, department, shift_kind, status)
      values ($1, $2, dubai_at($3::date, '07:00'), dubai_at($3::date, '16:00'), $3::date, 60, 'Stewarding', 'morning', 'sent')`, [emp.t, hotels[0]!.id, `2027-04-${d}`]);
    const text = 'Azure Bay: 2 stewards 18 April 7am-4pm';
    const ops1 = board();
    ops1.read(text);
    expect(names((await ready(ops1))[0]!.people!.map((p) => p.employee_id))).toBe('s');
    const b = board(true);
    ops = owner;
    b.read(text);
    const [o] = await ready(b);
    expect(o!.people!.find((p) => p.employee_id === emp.t)).toMatchObject({ kind: 'limit' });
    expect(names(o!.picked)).toBe('s');
    b.toggle(o!.key, emp.t!);
    expect(b.needsReason()).toBe(true);
    b.setReason('Big wedding, agreed with T');
    expect(b.needsReason()).toBe(false);
    expect((await b.send(true))[0]!.result).toMatchObject({ duties: 2 });
    ops = manager;
  });

  it('a change looks again and clears the matching question', async () => {
    const b = board();
    b.read('1 steward tomorrow, azure bay');
    const [o] = await ready(b);
    expect(o!.check).toEqual(['No time in the message']);
    b.change(o!.key, { start: '10:00' });
    b.change(o!.key, { end: '18:00', count: 2 });
    const [n] = await ready(b);
    expect(n).toMatchObject({ start: '10:00', end: '18:00', shiftId: null, count: 2, check: [] });
    expect(names(n!.picked)).toBe('st');
    b.toggle(n!.key, emp.s!);
    expect(names(b.get().orders[0]!.picked)).toBe('t');
  });

  it('sends the duties and writes the answer for the hotel', async () => {
    const b = board();
    b.read('Tower Nine: 3 stewards tomorrow 6pm to 2am');
    await ready(b);
    const sent = await b.send(true);
    expect(sent[0]!.result).toMatchObject({ duties: 2, sent: true });
    expect((await duties('s'))[0]).toEqual({ d: '2027-04-09', s: '18:00', e: '02:00', status: 'sent' });
    expect(hotelReply(sent)).toBe([
      'Hello, here is the staff for Tower Nine Hotel.', '',
      '*Friday 9 April, 18:00 to 02:00*', '2 stewards:', '1. S Test, staff no. 7104', '2. T Test, staff no. 7105',
      'We are still looking for 1 more and will tell you soon.', '', 'Thank you.',
    ].join('\n'));
    expect(whatsappLink('+971 4 000 0005', 'a b')).toBe('https://wa.me/97140000005?text=a%20b');
  });

  it('a request without a hotel waits, and nothing is sent for it', async () => {
    const b = board();
    b.read('need 2 waiters tomorrow 6pm-2am');
    await ready(b);
    expect(b.get().orders[0]!.people).toBeNull();
    expect(await b.send(true)).toEqual([]);
  });
});
