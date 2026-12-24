import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, loadSeed, type TestDb } from './db';

let db: TestDb;
const u: Record<string, string> = {};
const emp: Record<string, string> = {};

const owner = () => ({ uid: u.owner!, aal: 'aal2' as const });
const hr = () => ({ uid: u.hr!, aal: 'aal2' as const });
const hrNoMfa = () => ({ uid: u.hr!, aal: 'aal1' as const });
const ops = () => ({ uid: u.ops! });
const accountant = () => ({ uid: u.accountant!, aal: 'aal2' as const });
const supervisor = () => ({ uid: u.supervisor! });
const ramesh = () => ({ uid: u.ramesh! });
const grace = () => ({ uid: u.grace! });
const anon = { uid: null };

beforeAll(async () => {
  db = await freshDb();
  // Office logins are invited by email.
  for (const [key, role] of [['owner', 'owner'], ['hr', 'hr'], ['ops', 'operations'], ['accountant', 'accountant'], ['supervisor', 'supervisor']] as const) {
    await db.admin(`insert into staff_invites (email, role, full_name) values ($1, $2, $3)`, [`${key}@test.local`, role, key]);
    u[key] = await db.signUp(`${key}@test.local`);
  }
  const job = (await db.admin(`select id from job_roles where name = 'Housekeeping'`)).rows[0].id;
  for (const [key, no, name] of [['ramesh', 1042, 'Ramesh Thapa'], ['grace', 1043, 'Grace Wanjiru']] as const) {
    const r = await db.as(hr(), `insert into employees (staff_no, full_name, email, phone, job_role_id, joined_on)
      values ($1, $2, $3, '+971501234567', $4, '2023-03-01') returning id`, [no, name, `${key}@test.local`, job]);
    emp[key] = r.rows[0].id;
    await db.as(hr(), `insert into employee_pay_terms (employee_id, valid_from, basic_fils, allowances_fils) values ($1, '2023-03-01', 144000, 46000)`, [emp[key]]);
    await db.as(hr(), `insert into employee_bank_accounts (employee_id, method, iban_or_card_no, valid_from) values ($1, 'salary_card', '5000123412341234', '2023-03-01')`, [emp[key]]);
    await db.as(hr(), `insert into documents (employee_id, doc_type, number, expires_on) values ($1, 'passport', 'P123', '2031-06-01')`, [emp[key]]);
    await db.as(hr(), `insert into warnings (employee_id, issued_on, reason) values ($1, '2026-11-01', 'Late three times')`, [emp[key]]);
    u[key] = await db.signUp(`${key}@test.local`);
  }
});

afterAll(async () => {
  await db?.close();
});

describe('sign-up', () => {
  it('gives invited office staff their invited role', async () => {
    const r = await db.admin(`select role from profiles where id = $1`, [u.hr]);
    expect(r.rows[0].role).toBe('hr');
  });

  it('links an employee login to their staff record', async () => {
    const r = await db.admin(`select role, employee_id from profiles where id = $1`, [u.ramesh]);
    expect(r.rows[0]).toEqual({ role: 'employee', employee_id: emp.ramesh });
  });

  it('refuses an email that is not on a staff record or invite', async () => {
    await expect(db.signUp('stranger@test.local')).rejects.toThrow(/APP_EMAIL_NOT_REGISTERED/);
  });

  it('refuses a login for someone marked as left', async () => {
    const job = (await db.admin(`select id from job_roles limit 1`)).rows[0].id;
    await db.as(hr(), `insert into employees (staff_no, full_name, email, phone, job_role_id, joined_on, status, left_on)
      values (1099, 'Left Person', 'left@test.local', '+971500000000', $1, '2022-01-01', 'left', '2026-01-01')`, [job]);
    await expect(db.signUp('left@test.local')).rejects.toThrow(/APP_EMAIL_NOT_REGISTERED/);
  });
});

describe('one employee cannot see another employee', () => {
  const tables = ['employees', 'employee_pay_terms', 'employee_bank_accounts', 'documents', 'warnings'];

  for (const t of tables) {
    it(`${t}: Ramesh sees only his own rows`, async () => {
      const col = t === 'employees' ? 'id' : 'employee_id';
      const r = await db.as(ramesh(), `select ${col} as e from ${t}`);
      expect(r.rows.length).toBeGreaterThan(0);
      expect(new Set(r.rows.map((x) => x.e))).toEqual(new Set([emp.ramesh]));
    });

    it(`${t}: asking for Grace's rows by id returns nothing`, async () => {
      const col = t === 'employees' ? 'id' : 'employee_id';
      const r = await db.as(ramesh(), `select * from ${t} where ${col} = $1`, [emp.grace]);
      expect(r.rows).toHaveLength(0);
    });
  }

  it('the expiry list shows only his own documents', async () => {
    const r = await db.as(ramesh(), `select employee_id from document_expiry`);
    expect(r.rows.every((x) => x.employee_id === emp.ramesh)).toBe(true);
  });

  it('he cannot see other people’s profiles', async () => {
    const r = await db.as(ramesh(), `select id from profiles`);
    expect(r.rows.map((x) => x.id)).toEqual([u.ramesh]);
  });

  it('he cannot change his own record, documents or pay', async () => {
    const r1 = await db.as(ramesh(), `update employees set full_name = 'X' where id = $1`, [emp.ramesh]);
    expect(r1.rowCount).toBe(0);
    const r2 = await db.as(ramesh(), `update employee_pay_terms set basic_fils = 999999 where employee_id = $1`, [emp.ramesh]);
    expect(r2.rowCount).toBe(0);
    await expect(db.as(ramesh(), `insert into documents (employee_id, doc_type, expires_on) values ($1, 'other', '2030-01-01')`, [emp.ramesh])).rejects.toThrow(/row-level security/);
  });

  it('he cannot make himself owner', async () => {
    await expect(db.as(ramesh(), `update profiles set role = 'owner' where id = $1`, [u.ramesh])).rejects.toThrow(/Only the owner/);
  });

  it('he can change his own language', async () => {
    const r = await db.as(ramesh(), `update profiles set locale = 'ne' where id = $1`, [u.ramesh]);
    expect(r.rowCount).toBe(1);
  });
});

describe('office roles', () => {
  it('HR must pass two-step login before seeing staff', async () => {
    expect((await db.as(hrNoMfa(), `select id from employees`)).rows).toHaveLength(0);
    expect((await db.as(hr(), `select id from employees`)).rows.length).toBeGreaterThanOrEqual(2);
    await expect(db.as(hrNoMfa(), `insert into documents (employee_id, doc_type, expires_on) values ($1, 'other', '2030-01-01')`, [emp.grace])).rejects.toThrow(/row-level security/);
  });

  it('operations sees staff and documents but not pay or bank details, and cannot add staff', async () => {
    expect((await db.as(ops(), `select id from employees`)).rows.length).toBeGreaterThanOrEqual(2);
    expect((await db.as(ops(), `select id from documents`)).rows.length).toBeGreaterThanOrEqual(2);
    expect((await db.as(ops(), `select id from employee_pay_terms`)).rows).toHaveLength(0);
    expect((await db.as(ops(), `select id from employee_bank_accounts`)).rows).toHaveLength(0);
    const job = (await db.admin(`select id from job_roles limit 1`)).rows[0].id;
    await expect(db.as(ops(), `insert into employees (staff_no, full_name, phone, job_role_id, joined_on) values (9, 'Xx', '+971500000000', $1, '2026-01-01')`, [job])).rejects.toThrow(/row-level security/);
  });

  it('accountant sees pay and bank details but not documents', async () => {
    expect((await db.as(accountant(), `select id from employee_pay_terms`)).rows.length).toBeGreaterThanOrEqual(2);
    expect((await db.as(accountant(), `select id from employee_bank_accounts`)).rows.length).toBeGreaterThanOrEqual(2);
    expect((await db.as(accountant(), `select id from documents`)).rows).toHaveLength(0);
  });

  it('HR can add a bank account but cannot read bank details back', async () => {
    await db.as(hr(), `insert into employee_bank_accounts (employee_id, method, iban_or_card_no, valid_from) values ($1, 'bank', 'AE070331234567890123456', '2027-01-01')`, [emp.grace]);
    expect((await db.as(hr(), `select id from employee_bank_accounts`)).rows).toHaveLength(0);
  });

  it('a supervisor cannot read staff records', async () => {
    expect((await db.as(supervisor(), `select id from employees`)).rows).toHaveLength(0);
    expect((await db.as(supervisor(), `select id from documents`)).rows).toHaveLength(0);
  });

  it('anonymous visitors see nothing', async () => {
    for (const t of ['employees', 'documents', 'profiles', 'job_roles', 'audit_log']) {
      await expect(db.as(anon, `select * from ${t}`)).rejects.toThrow(/permission denied/);
    }
  });

  it('anonymous visitors cannot call the role helpers or the import', async () => {
    await expect(db.as(anon, `select public.staff_can('owner')`)).rejects.toThrow(/permission denied/);
    await expect(db.as(anon, `select public.import_staff('[]'::jsonb)`)).rejects.toThrow(/permission denied/);
    await expect(db.as(ramesh(), `select public.queue_document_alerts()`)).rejects.toThrow(/permission denied/);
  });

  it('only the owner can change roles', async () => {
    const blocked = await db.as(hr(), `update profiles set role = 'owner' where id = $1`, [u.ops]);
    expect(blocked.rowCount).toBe(0);
    await expect(db.as(hr(), `update profiles set role = 'owner' where id = $1`, [u.hr])).rejects.toThrow(/Only the owner/);
    const r = await db.as(owner(), `update profiles set role = 'operations' where id = $1 returning role`, [u.supervisor]);
    expect(r.rows[0].role).toBe('operations');
    await db.as(owner(), `update profiles set role = 'supervisor' where id = $1`, [u.supervisor]);
  });

  it('staff are never deleted, only marked as left', async () => {
    await expect(db.as(owner(), `delete from employees where id = $1`, [emp.grace])).rejects.toThrow(/permission denied/);
  });
});

describe('leaving the company', () => {
  it('marking someone as left turns off their login and keeps their records', async () => {
    await db.as(hr(), `update employees set status = 'left', left_on = '2026-12-20' where id = $1`, [emp.grace]);
    expect((await db.admin(`select active from profiles where id = $1`, [u.grace])).rows[0].active).toBe(false);
    expect((await db.as(grace(), `select id from employees`)).rows).toHaveLength(0);
    expect((await db.as(hr(), `select status from employees where id = $1`, [emp.grace])).rows[0].status).toBe('left');
    expect((await db.as(hr(), `select id from documents where employee_id = $1`, [emp.grace])).rows).toHaveLength(1);
    await db.as(hr(), `update employees set status = 'active', left_on = null where id = $1`, [emp.grace]);
    expect((await db.admin(`select active from profiles where id = $1`, [u.grace])).rows[0].active).toBe(true);
  });
});

describe('change history', () => {
  it('records who changed what', async () => {
    await db.as(hr(), `update employees set phone = '+971509999999' where id = $1`, [emp.ramesh]);
    const r = await db.admin(`select actor, old_row->>'phone' as old_phone, new_row->>'phone' as new_phone
      from audit_log where table_name = 'employees' and row_id = $1 and action = 'UPDATE' order by id desc limit 1`, [emp.ramesh]);
    expect(r.rows[0]).toEqual({ actor: u.hr, old_phone: '+971501234567', new_phone: '+971509999999' });
  });

  it('nobody can edit or delete it, not even the owner or the database owner', async () => {
    await expect(db.as(owner(), `delete from audit_log`)).rejects.toThrow(/permission denied/);
    await expect(db.as(owner(), `update audit_log set actor = null`)).rejects.toThrow(/permission denied/);
    await expect(db.as('service', `delete from audit_log`)).rejects.toThrow(/permission denied/);
    await expect(db.admin(`delete from audit_log`)).rejects.toThrow(/cannot be edited or deleted/);
    await expect(db.admin(`truncate audit_log`)).rejects.toThrow(/cannot be edited or deleted/);
  });

  it('only the owner can read it', async () => {
    expect((await db.as(owner(), `select id from audit_log`)).rows.length).toBeGreaterThan(0);
    expect((await db.as(hr(), `select id from audit_log`)).rows).toHaveLength(0);
  });
});

describe('document expiry alerts', () => {
  it('sends one alert per band to owner, HR and the employee only', async () => {
    const doc = (await db.as(hr(), `insert into documents (employee_id, doc_type, expires_on) values ($1, 'emirates_id', '2027-01-04') returning id`, [emp.ramesh])).rows[0].id;

    const first = await db.admin(`select queue_document_alerts('2026-12-22')`);
    expect(first.rows[0].queue_document_alerts).toBe(1);
    const again = await db.admin(`select queue_document_alerts('2026-12-23')`);
    expect(again.rows[0].queue_document_alerts).toBe(0); // still in the 30-day band

    const to = (await db.admin(`select n.profile_id from notifications n where n.payload->>'document_id' = $1`, [doc])).rows.map((r) => r.profile_id);
    expect(new Set(to)).toEqual(new Set([u.owner, u.hr, u.ramesh]));

    const next = await db.admin(`select queue_document_alerts('2026-12-28')`); // 7 days left
    expect(next.rows[0].queue_document_alerts).toBe(1);

    // Renewed: a new expiry date starts the alerts again.
    await db.as(hr(), `update documents set expires_on = '2027-03-20' where id = $1`, [doc]);
    const renewed = await db.admin(`select queue_document_alerts('2026-12-28')`);
    expect(renewed.rows[0].queue_document_alerts).toBe(1);
  });

  it('the employee reads their own alerts and can only mark them as read', async () => {
    const mine = await db.as(ramesh(), `select id from notifications`);
    expect(mine.rows.length).toBeGreaterThan(0);
    const r = await db.as(ramesh(), `update notifications set read_at = now() where id = $1`, [mine.rows[0].id]);
    expect(r.rowCount).toBe(1);
    await expect(db.as(ramesh(), `update notifications set title = 'x' where id = $1`, [mine.rows[0].id])).rejects.toThrow(/permission denied/);
    expect((await db.as(grace(), `select id from notifications where profile_id = $1`, [u.ramesh])).rows).toHaveLength(0);
  });

  it('the list shows days left and band', async () => {
    const r = await db.as(hr(), `select band from document_expiry where doc_type = 'passport' and employee_id = $1`, [emp.ramesh]);
    expect(r.rows[0].band).toBe('ok');
  });
});

describe('Excel import', () => {
  const row = (n: number, extra: Record<string, unknown> = {}) => ({
    staff_no: n, full_name: `Test Person ${n}`, phone: '+971501111111', job: 'housekeeping', joined_on: '2026-01-01',
    basic_fils: 144000, allowances_fils: 46000, pay_method: 'bank', iban_or_card_no: 'AE070331234567890123456',
    passport_no: 'P1', passport_expiry: '2030-01-01', visa_expiry: '2027-06-01', ...extra,
  });

  it('imports nothing when any row has a problem, and says which', async () => {
    const r = await db.as(hr(), `select import_staff($1::jsonb, 'staff.xlsx') as res`, [JSON.stringify([row(5001), row(1042), row(5002, { job: 'Astronaut' })])]);
    const res = r.rows[0].res;
    expect(res.imported).toBe(0);
    expect(res.errors).toContainEqual({ row: 2, message: 'Staff no 1042 already exists' });
    expect(res.errors).toContainEqual({ row: 3, message: 'Job "Astronaut" is not in the list of jobs' });
    expect((await db.as(hr(), `select id from employees where staff_no = 5001`)).rows).toHaveLength(0);
  });

  it('imports staff with pay, bank and documents', async () => {
    const r = await db.as(hr(), `select import_staff($1::jsonb, 'staff.xlsx') as res`, [JSON.stringify([row(5001), row(5002, { email: 'p5002@test.local' })])]);
    expect(r.rows[0].res.imported).toBe(2);
    const e = (await db.admin(`select id, email from employees where staff_no = 5002`)).rows[0];
    expect(e.email).toBe('p5002@test.local');
    expect((await db.admin(`select basic_fils::int from employee_pay_terms where employee_id = $1`, [e.id])).rows[0].basic_fils).toBe(144000);
    expect((await db.admin(`select count(*)::int as n from documents where employee_id = $1`, [e.id])).rows[0].n).toBe(2);
    expect((await db.admin(`select count(*)::int as n from employee_bank_accounts where employee_id = $1`, [e.id])).rows[0].n).toBe(1);
  });

  it('only owner and HR can import', async () => {
    await expect(db.as(ops(), `select import_staff($1::jsonb)`, [JSON.stringify([row(6001)])])).rejects.toThrow(/Only the owner or HR/);
    await expect(db.as(ramesh(), `select import_staff($1::jsonb)`, [JSON.stringify([row(6001)])])).rejects.toThrow(/Only the owner or HR/);
  });
});

describe('private document files', () => {
  it('an employee can open only files in their own folder', async () => {
    await db.admin(`insert into storage.objects (bucket_id, name) values ('staff-documents', $1), ('staff-documents', $2)`,
      [`${emp.ramesh}/passport.jpg`, `${emp.grace}/passport.jpg`]);
    const mine = await db.as(ramesh(), `select name from storage.objects`);
    expect(mine.rows.map((r) => r.name)).toEqual([`${emp.ramesh}/passport.jpg`]);
    const all = await db.as(hr(), `select name from storage.objects`);
    expect(all.rows).toHaveLength(2);
    await expect(db.as(ramesh(), `insert into storage.objects (bucket_id, name) values ('staff-documents', $1)`, [`${emp.ramesh}/x.jpg`])).rejects.toThrow(/row-level security/);
  });
});

describe('sample data', () => {
  it('loads 150 made-up staff with pay terms and documents', async () => {
    await loadSeed(db);
    const n = await db.admin(`select count(*)::int as n from employees where staff_no >= 2000 and staff_no < 3000`);
    expect(n.rows[0].n).toBe(150);
    const noPay = await db.admin(`select count(*)::int as n from employees e where staff_no >= 2000 and not exists (select 1 from employee_pay_terms p where p.employee_id = e.id)`);
    expect(noPay.rows[0].n).toBe(0);
    const bad = await db.admin(`select count(*)::int as n from employee_pay_terms where basic_fils % 100 <> 0 or basic_fils <= 0`);
    expect(bad.rows[0].n).toBe(0);
  });
});
