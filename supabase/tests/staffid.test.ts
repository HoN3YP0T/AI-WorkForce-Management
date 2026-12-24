import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, type TestDb } from './db';

// Digital staff ID: a short-lived signed code that hotel security can check.
let db: TestDb;
const u: Record<string, string> = {};
const emp: Record<string, string> = {};
const hr = () => ({ uid: u.hr!, aal: 'aal2' as const });
const ops = () => ({ uid: u.ops! });
const staff = (k: string) => ({ uid: u[k]! });
const anon = () => ({ uid: null });

beforeAll(async () => {
  db = await freshDb('workforce_test_staffid');
  for (const [key, role] of [['hr', 'hr'], ['ops', 'operations']] as const) {
    await db.admin(`insert into staff_invites (email, role, full_name) values ($1, $2, $3)`, [`${key}@test.local`, role, key]);
    u[key] = await db.signUp(`${key}@test.local`);
  }
  const job = (await db.admin(`select id from job_roles where name = 'Steward'`)).rows[0].id;
  let no = 7000;
  for (const key of ['a', 'b']) {
    const r = await db.as(hr(), `insert into employees (staff_no, full_name, email, phone, job_role_id, joined_on)
      values ($1, $2, $3, '+971501234567', $4, '2023-03-01') returning id`, [no++, key.toUpperCase() + ' Person', `${key}@test.local`, job]);
    emp[key] = r.rows[0].id;
    u[key] = await db.signUp(`${key}@test.local`);
  }
});

afterAll(async () => {
  await db?.close();
});

describe('digital staff ID', () => {
  it('gives staff a code that anyone can check', async () => {
    const mine = (await db.as(staff('a'), `select my_id_code() as c`)).rows[0].c;
    expect(mine.code).toMatch(/^[0-9a-f-]{36}\.\d+\.[0-9a-f]{32}$/);
    const r = (await db.as(anon(), `select check_staff_id($1) as r`, [mine.code])).rows[0].r;
    expect(r).toMatchObject({ valid: true, full_name: 'A Person', staff_no: 7000, job: 'Steward' });
    expect(r.phone).toBeUndefined();
  });

  it('refuses a changed or made-up code', async () => {
    const mine = (await db.as(staff('a'), `select my_id_code() as c`)).rows[0].c;
    const parts = mine.code.split('.');
    const forged = `${emp.b}.${parts[1]}.${parts[2]}`;
    expect((await db.as(anon(), `select check_staff_id($1) as r`, [forged])).rows[0].r).toMatchObject({ valid: false, reason: 'unknown' });
    expect((await db.as(anon(), `select check_staff_id('hello') as r`)).rows[0].r).toMatchObject({ valid: false });
  });

  it('refuses an old code, like a screenshot', async () => {
    const parts = (await db.as(staff('a'), `select my_id_code() as c`)).rows[0].c.code.split('.');
    const oldWin = String(Number(parts[1]) - 10);
    const sig = (await db.admin(`select id_code_sign($1) as s`, [`${parts[0]}.${oldWin}`])).rows[0].s;
    const r = (await db.as(anon(), `select check_staff_id($1) as r`, [`${parts[0]}.${oldWin}.${sig}`])).rows[0].r;
    expect(r).toMatchObject({ valid: false, reason: 'old' });
  });

  it('says not valid once the person has left', async () => {
    const code = (await db.as(staff('b'), `select my_id_code() as c`)).rows[0].c.code;
    await db.admin(`update employees set status = 'left', left_on = current_date, left_reason = 'test' where id = $1`, [emp.b]);
    expect((await db.as(anon(), `select check_staff_id($1) as r`, [code])).rows[0].r).toMatchObject({ valid: false, reason: 'left' });
    await expect(db.as(staff('b'), `select my_id_code()`)).rejects.toThrow(/Only staff|no longer active/);
  });

  it('only staff have a code, and nobody can read the secret', async () => {
    await expect(db.as(ops(), `select my_id_code()`)).rejects.toThrow(/Only staff/);
    await expect(db.as(staff('a'), `select * from id_card_secret`)).rejects.toThrow();
    await expect(db.as(anon(), `select id_code_sign('x')`)).rejects.toThrow();
  });
});
