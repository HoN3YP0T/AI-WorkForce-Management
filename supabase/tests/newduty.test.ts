import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, type TestDb } from './db';

// However a duty is given, the person gets one alert for it: never none, never two.
let db: TestDb;
const u: Record<string, string> = {};
const emp: Record<string, string> = {};
let azure = '', morning = '', post = '', steward = '';

const ops = () => ({ uid: u.ops! });
// 2027-04-05 is a Monday.
const day = (n: number) => `2027-04-${String(4 + n).padStart(2, '0')}`;
const alerts = async (k: string) => (await db.admin(`select title, body, payload from notifications where profile_id = $1 order by created_at, id`, [u[k]])).rows;
const changes = async (k: string) => (await db.admin(`select summary from duty_changes where employee_id = $1 order by created_at, summary`, [emp[k]])).rows.map((r) => r.summary);
/** Saves a duty the way the website and the office app do for one person. */
const save = async (k: string, d: string, status = 'sent') => (await db.as(ops(), `insert into duties (employee_id, hotel_id, post_id, starts_at, ends_at, work_date, break_minutes, department, shift_kind, status)
  values ($1, $2, $3, ($4 || 'T07:00+04')::timestamptz, ($4 || 'T16:00+04')::timestamptz, $4::date, 60, 'Banquets', 'morning', $5::duty_status) returning id`, [emp[k], azure, post, d, status])).rows[0].id as string;

beforeAll(async () => {
  db = await freshDb('workforce_test_newduty');
  for (const [key, role] of [['owner', 'owner'], ['ops', 'operations']] as const) {
    await db.admin(`insert into staff_invites (email, role, full_name) values ($1, $2, $3)`, [`${key}@test.local`, role, key]);
    u[key] = await db.signUp(`${key}@test.local`);
  }
  steward = (await db.admin(`select id from job_roles where name = 'Steward'`)).rows[0].id;
  let no = 8000;
  for (const key of ['one', 'draft', 'many', 'quick', 'fill', 'sick', 'cover', 'roster', 'all', 'claim', 'none', 'move', 'other']) {
    emp[key] = (await db.admin(`insert into employees (staff_no, full_name, email, phone, job_role_id, joined_on)
      values ($1, $2, $3, '+971501234567', $4, '2023-03-01') returning id`, [no++, `${key} Test`, `${key}@test.local`, steward])).rows[0].id;
    await db.admin(`insert into documents (employee_id, doc_type, expires_on) values ($1, 'passport', '2031-01-01')`, [emp[key]]);
    u[key] = await db.signUp(`${key}@test.local`);
  }
  azure = (await db.admin(`insert into hotels (name, short_name, lat, lng, clock_radius_m) values ('Azure', 'Azure', 25.11, 55.13, 200) returning id`)).rows[0].id;
  morning = (await db.admin(`insert into shift_templates (name, kind, start_time, end_time, break_minutes) values ('Morning', 'morning', '07:00', '16:00', 60) returning id`)).rows[0].id;
  post = (await db.admin(`insert into hotel_posts (hotel_id, department, job_role_id, shift_template_id, count_needed, valid_from)
    values ($1, 'Banquets', $2, $3, 20, '2026-01-01') returning id`, [azure, steward, morning])).rows[0].id;
});
afterAll(async () => { await db?.close(); });

describe('a new duty tells the person once', () => {
  it('one duty saved as sent', async () => {
    const id = await save('one', day(1));
    expect(await alerts('one')).toEqual([{ title: 'New duty', body: 'Mon 5 Apr, 07:00 to 16:00 at Azure. Please open and confirm.', payload: { duty_id: id } }]);
    expect(await changes('one')).toEqual(['New duty: Monday 5 Apr, 07:00 to 16:00 at Azure']);
  });

  it('cancelling it tells them again', async () => {
    await db.as(ops(), `update duties set status = 'cancelled' where employee_id = $1`, [emp.one]);
    expect((await alerts('one')).map((a) => a.title)).toEqual(['New duty', 'Duty cancelled']);
  });

  it('a draft is quiet until it is sent', async () => {
    const id = await save('draft', day(1), 'draft');
    expect(await alerts('draft')).toEqual([]);
    await db.as(ops(), `update duties set break_minutes = 45 where id = $1`, [id]);
    expect(await alerts('draft')).toEqual([]);
    await db.as(ops(), `update duties set status = 'sent' where id = $1`, [id]);
    expect(await alerts('draft')).toMatchObject([{ title: 'New duty', payload: { duty_id: id } }]);
  });

  it('several duties saved together make one alert', async () => {
    await db.as(ops(), `insert into duties (employee_id, hotel_id, starts_at, ends_at, work_date, break_minutes, department, shift_kind, status)
      select $1, $2, (d || 'T07:00+04')::timestamptz, (d || 'T16:00+04')::timestamptz, d::date, 60, 'Banquets', 'morning', 'sent' from unnest($3::text[]) d`, [emp.many, azure, [day(2), day(1)]]);
    expect(await alerts('many')).toMatchObject([{ title: 'New duties', body: 'Mon 5 Apr, Tue 6 Apr. Please open and confirm.' }]);
    expect(await changes('many')).toHaveLength(2);
  });

  it('a duty given to someone else tells both, once each', async () => {
    const id = await save('move', day(1));
    await db.as(ops(), `update duties set employee_id = $2 where id = $1`, [id, emp.other]);
    expect((await alerts('move')).map((a) => a.title)).toEqual(['New duty', 'Duty changed']);
    expect((await alerts('other')).map((a) => a.title)).toEqual(['New duty']);
  });

  it('nobody is told about a duty that is over, or about sample data', async () => {
    await save('none', '2026-01-05');
    await db.admin(`insert into duties (employee_id, hotel_id, starts_at, ends_at, work_date, break_minutes, department, shift_kind, status)
      values ($1, $2, '2027-04-05T07:00+04', '2027-04-05T16:00+04', '2027-04-05', 60, 'Banquets', 'morning', 'sent')`, [emp.none, azure]);
    expect(await alerts('none')).toEqual([]);
  });

  it('the ways that tell people themselves do not tell them twice', async () => {
    await db.as(ops(), `select quick_assign($1, $2, $3::date[], $4::uuid[], true)`, [azure, morning, [day(1), day(2)], [emp.quick]]);
    expect(await alerts('quick')).toHaveLength(1);

    await db.as(ops(), `select auto_fill_apply($1::jsonb, true)`, [JSON.stringify([{ post_id: post, work_date: day(1), employee_id: emp.fill }])]);
    expect(await alerts('fill')).toHaveLength(1);

    const sick = await save('sick', day(1));
    await db.as(ops(), `select cover_duty($1, $2)`, [sick, emp.cover]);
    expect(await alerts('cover')).toHaveLength(1);

    await save('roster', day(8), 'draft');
    await db.as(ops(), `select send_roster($1, $2)`, [azure, day(8)]);
    expect((await alerts('roster')).map((a) => a.title)).toEqual(['Your duties are ready']);

    await save('all', day(15), 'draft');
    await db.as(ops(), `select send_roster_all($1)`, [day(15)]);
    expect((await alerts('all')).map((a) => a.title)).toEqual(['Your duties are ready']);
  });

  it('the office is told who has no login, so no alert can reach them', async () => {
    const id = (await db.admin(`insert into employees (staff_no, full_name, phone, job_role_id, joined_on) values (8100, 'Paper Test', '+971501234567', $1, '2023-03-01') returning id`, [steward])).rows[0].id;
    expect((await db.as(ops(), `select without_login($1::uuid[]) as r`, [[id, emp.one]])).rows[0].r).toEqual([id]);
    await expect(db.as({ uid: u.one! }, `select without_login($1::uuid[]) as r`, [[id]])).rejects.toThrow(/APP_DENIED/);
  });

  it('a shift that someone asked for tells them once', async () => {
    const soon = (await db.admin(`select ((now() at time zone 'Asia/Dubai')::date + 2)::text as d`)).rows[0].d as string;
    const id = (await db.as({ uid: u.claim! }, `select claim_open_shift($1, $2) as id`, [post, soon])).rows[0].id;
    await db.as(ops(), `select decide_open_shift($1, true)`, [id]);
    expect((await alerts('claim')).map((a) => a.title)).toEqual(['Shift request approved']);
  });
});
