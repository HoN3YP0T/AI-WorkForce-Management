import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, type TestDb } from './db';

// Staff extras: letter requests, notice board, housing, thank-you notes, gratuity, and who can see what.
let db: TestDb;
const u: Record<string, string> = {};
const emp: Record<string, string> = {};

const owner = () => ({ uid: u.owner!, aal: 'aal2' as const });
const hr = () => ({ uid: u.hr!, aal: 'aal2' as const });
const ops = () => ({ uid: u.ops! });
const ramesh = () => ({ uid: u.ramesh! });
const grace = () => ({ uid: u.grace! });

beforeAll(async () => {
  db = await freshDb('workforce_test_extras');
  for (const [key, role] of [['owner', 'owner'], ['hr', 'hr'], ['ops', 'operations']] as const) {
    await db.admin(`insert into staff_invites (email, role, full_name) values ($1, $2, $3)`, [`${key}@test.local`, role, key]);
    u[key] = await db.signUp(`${key}@test.local`);
  }
  const job = (await db.admin(`select id from job_roles where name = 'Housekeeping'`)).rows[0].id;
  let no = 7000;
  for (const [key, joined] of [['ramesh', '2019-01-01'], ['grace', '2026-06-01']] as const) {
    const r = await db.as(hr(), `insert into employees (staff_no, full_name, email, phone, job_role_id, joined_on)
      values ($1, $2, $3, '+971501234567', $4, $5) returning id`, [no++, key, `${key}@test.local`, job, joined]);
    emp[key] = r.rows[0].id;
    await db.as(hr(), `insert into employee_pay_terms (employee_id, valid_from, basic_fils, allowances_fils) values ($1, $2, 182500, 50000)`,
      [emp[key], joined]);
    u[key] = await db.signUp(`${key}@test.local`);
  }
});

afterAll(async () => { await db?.close(); });

describe('letter requests', () => {
  it('staff ask, HR answers, the person is told, others cannot see it', async () => {
    const id = (await db.as(ramesh(), `select ask_letter('salary_certificate', 'For a bank loan') as id`)).rows[0].id;
    await expect(db.as(ramesh(), `select ask_letter('salary_certificate', 'Again')`)).rejects.toThrow(/APP_LETTER: You already asked/);
    expect((await db.as(grace(), `select count(*)::int as n from letter_requests`)).rows[0].n).toBe(0);
    expect((await db.as(hr(), `select count(*)::int as n from notifications where kind = 'letter_request'`)).rows[0].n).toBe(1);
    await expect(db.as(ops(), `select answer_letter($1, 'ready', 'x')`, [id])).rejects.toThrow(/APP_DENIED/);
    await expect(db.as(hr(), `select answer_letter($1, 'declined', '')`, [id])).rejects.toThrow(/Write why/);
    await expect(db.as(hr(), `select answer_letter($1, 'ready', null, 'elsewhere/x.pdf')`, [id])).rejects.toThrow(/wrong place/);
    await db.as(hr(), `select answer_letter($1, 'ready', 'Collect it on Thursday', $2)`, [id, `${emp.ramesh}/letters/cert.pdf`]);
    const r = (await db.as(ramesh(), `select status, office_note, file_path from letter_requests where id = $1`, [id])).rows[0];
    expect(r).toMatchObject({ status: 'ready', office_note: 'Collect it on Thursday' });
    expect((await db.as(ramesh(), `select title from notifications where kind = 'letter_answer'`)).rows[0].title).toBe('Your salary certificate is ready');
    await expect(db.as(ramesh(), `update letter_requests set status = 'ready' where id = $1`, [id])).rejects.toThrow();
  });
});

describe('notice board', () => {
  it('office posts, every employee is told and can read it; staff cannot post', async () => {
    await db.as(ops(), `insert into notices (title, body) values ('Bus times change', 'From Sunday the bus leaves at 6:15.')`);
    await expect(db.as(ramesh(), `insert into notices (title, body) values ('Hi', 'Hello there')`)).rejects.toThrow();
    expect((await db.as(grace(), `select count(*)::int as n from notices`)).rows[0].n).toBe(1);
    expect((await db.as(grace(), `select count(*)::int as n from notifications where kind = 'notice'`)).rows[0].n).toBe(1);
    await db.as(ops(), `insert into notices (title, body, until_date) values ('Old', 'Old news here', '2020-01-01')`);
    expect((await db.as(grace(), `select count(*)::int as n from notices`)).rows[0].n).toBe(1);
  });
});

describe('housing and thank-you notes', () => {
  it('the person sees their own only; the office writes', async () => {
    await db.as(hr(), `insert into employee_housing (employee_id, building, room, pickup_place, pickup_time) values ($1, 'Al Quoz 4', '12B', 'Gate 2', '06:15')`, [emp.ramesh]);
    expect((await db.as(ramesh(), `select room from employee_housing`)).rows).toEqual([{ room: '12B' }]);
    expect((await db.as(grace(), `select count(*)::int as n from employee_housing`)).rows[0].n).toBe(0);
    await expect(db.as(ramesh(), `update employee_housing set room = '1A'`)).resolves.toMatchObject({ rowCount: 0 });
    await db.as(owner(), `insert into commendations (employee_id, note) values ($1, 'Guests praised the room service')`, [emp.ramesh]);
    expect((await db.as(ramesh(), `select count(*)::int as n from commendations`)).rows[0].n).toBe(1);
    expect((await db.as(grace(), `select count(*)::int as n from commendations`)).rows[0].n).toBe(0);
    await expect(db.as(ramesh(), `insert into commendations (employee_id, note) values ($1, 'I am great at this')`, [emp.ramesh])).rejects.toThrow();
  });
});

describe('gratuity estimate', () => {
  it('21 days a year for the first 5 years, 30 after; nothing before a year; others cannot see it', async () => {
    const g = (await db.as(ramesh(), `select my_gratuity() as g`)).rows[0].g;
    // Basic 1,825/month -> daily 60. Years from 2019-01-01 to today, >5.
    expect(g.eligible).toBe(true);
    expect(Number(g.daily_fils)).toBe(6000);
    const years = Number(g.years);
    const days = 5 * 21 + (years - 5) * 30;
    expect(Math.abs(Number(g.estimate_fils) - days * 6000)).toBeLessThan(6000 * 2);
    const n = (await db.as(grace(), `select my_gratuity() as g`)).rows[0].g;
    expect(n.eligible).toBe(false);
    expect(Number(n.estimate_fils)).toBe(0);
    await expect(db.as(grace(), `select gratuity_for($1)`, [emp.ramesh])).rejects.toThrow(/APP_DENIED/);
    expect((await db.as(hr(), `select gratuity_for($1) as g`, [emp.ramesh])).rows[0].g.eligible).toBe(true);
  });
});
