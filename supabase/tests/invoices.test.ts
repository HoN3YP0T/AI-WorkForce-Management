import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { freshDb, type TestDb } from './db';

// Hotel invoices: rates, live totals from attendance, issuing with unbroken numbers, credit notes and payments.
let db: TestDb;
const u: Record<string, string> = {};
const emp: Record<string, string> = {};
const hotel: Record<string, string> = {};
const job: Record<string, string> = {};
const post: Record<string, string> = {};
let month = ''; // the month before this one, so it is over
let day = (_n: number) => '';

const owner = () => ({ uid: u.owner!, aal: 'aal2' as const });
const accountant = () => ({ uid: u.accountant!, aal: 'aal2' as const });
const hr = () => ({ uid: u.hr!, aal: 'aal2' as const });
const ops = () => ({ uid: u.ops! });

const work = async (who: string, at: string, date: string, hoursLate = 0) => {
  const id = (await db.admin(`insert into duties (employee_id, hotel_id, post_id, starts_at, ends_at, break_minutes, department, shift_kind, status, sent_at)
    values ($1, $2, $3, dubai_at($4::date, '07:00'), dubai_at($4::date, '16:00'), 60, 'Banquets', 'morning', 'sent', now()) returning id`,
    [emp[who], hotel[at], post[`${at}:${who[0]}`] ?? null, date])).rows[0].id;
  for (const [kind, off] of [['clock_in', '0 minutes'], ['clock_out', `${540 + hoursLate * 60} minutes`]]) {
    await db.admin(`insert into attendance_events (duty_id, employee_id, kind, punched_at, device_time, lat, lng, accuracy_m, distance_m, selfie_path, offline)
      select id, $2, $3::punch_kind, starts_at + $4::interval, starts_at + $4::interval, 25.11, 55.13, 10, 10, 'x/y.jpg', false from duties where id = $1`, [id, emp[who], kind, off]);
  }
  await db.admin(`select rebuild_attendance($1)`, [id]);
};
const board = async () => (await db.as(owner(), `select * from invoice_board($1::date)`, [month])).rows;
const issue = async (...at: string[]) => (await db.as(accountant(), `select issue_invoices($1::date, $2::uuid[]) as r`, [month, at.map((x) => hotel[x])])).rows[0].r;
const rate = (at: string | null, j: string, from: string, unit: string, fils: number, ot: number) =>
  db.as(accountant(), `insert into hotel_rates (hotel_id, job_role_id, valid_from, unit, rate_fils, ot_rate_fils) values ($1, $2, $3, $4, $5, $6)`, [at && hotel[at], job[j], from, unit, fils, ot]);

beforeAll(async () => {
  db = await freshDb('workforce_test_invoices');
  for (const [key, role] of [['owner', 'owner'], ['hr', 'hr'], ['ops', 'operations'], ['accountant', 'accountant']] as const) {
    await db.admin(`insert into staff_invites (email, role, full_name) values ($1, $2, $3)`, [`${key}@test.local`, role, key]);
    u[key] = await db.signUp(`${key}@test.local`);
  }
  month = (await db.admin(`select to_char(date_trunc('month', dubai_today()) - interval '1 month', 'YYYY-MM-DD') as d`)).rows[0].d;
  day = (n) => month.slice(0, 8) + String(n).padStart(2, '0');
  for (const name of ['Steward', 'Housekeeping']) job[name] = (await db.admin(`select id from job_roles where name = $1`, [name])).rows[0].id;
  let no = 8000;
  for (const [key, j] of [['s1', 'Steward'], ['s2', 'Steward'], ['h1', 'Housekeeping']] as const) {
    emp[key] = (await db.as(hr(), `insert into employees (staff_no, full_name, email, phone, job_role_id, joined_on) values ($1, $2, $3, '+971501234567', $4, '2023-03-01') returning id`,
      [no++, `${key} Test`, `${key}@test.local`, job[j]])).rows[0].id;
    await db.as(hr(), `insert into documents (employee_id, doc_type, expires_on) values ($1, 'passport', '2031-01-01')`, [emp[key]]);
  }
  const morning = (await db.as(ops(), `insert into shift_templates (name, kind, start_time, end_time, break_minutes) values ('Morning', 'morning', '07:00', '16:00', 60) returning id`)).rows[0].id;
  for (const [key, name] of [['azure', 'Azure Bay'], ['bay', 'Bay Lights'], ['quiet', 'Cedar Court']] as const) {
    hotel[key] = (await db.as(ops(), `insert into hotels (name, short_name, lat, lng, clock_radius_m) values ($1, $1, 25.11, 55.13, 200) returning id`, [name])).rows[0].id;
    for (const [k, j] of [['s', 'Steward'], ['h', 'Housekeeping']] as const) {
      post[`${key}:${k}`] = (await db.as(ops(), `insert into hotel_posts (hotel_id, department, job_role_id, shift_template_id, count_needed, valid_from)
        values ($1, 'Banquets', $2, $3, 2, '2026-01-01') returning id`, [hotel[key], job[j], morning])).rows[0].id;
    }
  }
  // Azure: stewards 3 days of 8 hours, one with 1.5 hours over; housekeeping 1 day. Bay: one steward day.
  await work('s1', 'azure', day(2));
  await work('s1', 'azure', day(3), 1.5);
  await work('s2', 'azure', day(20));
  await work('h1', 'azure', day(2));
  await work('s2', 'bay', day(4));
});

afterAll(async () => {
  await db?.close();
});

describe('what a month comes to', () => {
  it('lists what is missing for each hotel, and leaves out hotels with no work', async () => {
    const b = await board();
    expect(b.map((x) => x.hotel_name)).toEqual(['Azure Bay', 'Bay Lights']);
    expect(b[0].problems).toEqual(['not_signed_off', 'no_rate', 'no_client', 'no_company']);
    expect(b[0].jobs_without_rate).toEqual(['Housekeeping', 'Steward']);
    expect(b[0]).toMatchObject({ staff: 3, hours: '33.5', net_fils: '0' });
  });

  it('uses the hotel rate before the normal rate, and the rate of that day', async () => {
    await rate(null, 'Steward', '2026-01-01', 'hour', 1800, 2250);
    await rate(null, 'Housekeeping', '2026-01-01', 'day', 14000, 2000);
    await rate('azure', 'Steward', day(1), 'hour', 2000, 2500);
    await rate('azure', 'Steward', day(15), 'hour', 2150, 2500);
    const d = (await db.as(owner(), `select invoice_preview($1, $2::date) as r`, [hotel.azure, month])).rows[0].r;
    expect(d.lines.map((l: any) => [l.description, Number(l.quantity), l.rate_fils, l.net_fils])).toEqual([
      ['Housekeeping, days worked (1 staff)', 1, 14000, 14000],
      ['Steward, normal hours (1 staff)', 16, 2000, 32000],
      ['Steward, normal hours (1 staff)', 8, 2150, 17200],
      ['Steward, overtime hours', 1.5, 2500, 3750],
    ]);
    const b = await board();
    expect(b[0]).toMatchObject({ net_fils: '66950', vat_fils: '3348', total_fils: '70298' });
    expect(b[1]).toMatchObject({ net_fils: '14400' });
  });
});

describe('issuing', () => {
  it('leaves a hotel that is not ready and says why', async () => {
    await expect(issue('azure')).rejects.toThrow(/Add your company details/);
    await db.as(owner(), `select save_company_profile($1::jsonb)`, [JSON.stringify({ legal_name: 'Sample Staffing LLC', trn: '100 0000 0000 0003', address: 'Office 1, Sample Street', iban: 'AE07 0331 2345 6789 0123 456' })]);
    const r = await issue('azure', 'bay');
    expect(r.done).toBe(0);
    expect(r.left.map((x: any) => x.problems)).toEqual([['not_signed_off', 'no_client'], ['not_signed_off', 'no_client']]);
  });

  it('issues with numbers in order, and the lines add up', async () => {
    await db.as(ops(), `select sign_off_all(month_end($1::date))`, [month]);
    for (const k of ['azure', 'bay']) await db.as(accountant(), `insert into hotel_billing (hotel_id, legal_name, address, payment_days) values ($1, $2, 'Sample Road 5', $3)`, [hotel[k], `${k} Hospitality LLC`, k === 'bay' ? 15 : null]);
    await db.as(accountant(), `insert into invoice_extras (hotel_id, period_month, description, quantity, rate_fils) values ($1, $2, 'Transport', 26, 25000), ($1, $2, 'Discount', 1, -50000)`, [hotel.azure, month]);
    const r = await issue('azure', 'bay', 'quiet');
    expect(r).toMatchObject({ done: 2, left: [] });
    const i = (await db.as(owner(), `select number, status, net_fils::int, vat_fils::int, total_fils::int, due_on - issued_on as days, seller ->> 'trn' as trn, buyer ->> 'legal_name' as buyer from invoices order by number`)).rows;
    expect(i[0]).toEqual({ number: 'INV-00001', status: 'issued', net_fils: 666950, vat_fils: 33348, total_fils: 700298, days: 30, trn: '100000000000003', buyer: 'azure Hospitality LLC' });
    expect(i[1]).toMatchObject({ number: 'INV-00002', net_fils: 14400, vat_fils: 720, days: 15 });
    const l = (await db.as(owner(), `select sum(l.net_fils)::int as n, count(*)::int as c from invoice_lines l join invoices i on i.id = l.invoice_id where i.number = 'INV-00001'`)).rows[0];
    expect(l).toEqual({ n: 666950, c: 6 });
  });

  it('issues a month only once', async () => {
    expect(await issue('azure', 'bay')).toMatchObject({ done: 0, left: [] });
    expect((await board()).map((x) => x.number)).toEqual(['INV-00001', 'INV-00002']);
  });

  it('keeps an issued invoice as it was when rates and details change', async () => {
    await rate('azure', 'Steward', day(2), 'hour', 9900, 9900);
    await db.as(accountant(), `update hotel_billing set legal_name = 'New Name LLC' where hotel_id = $1`, [hotel.azure]);
    const i = (await db.as(owner(), `select total_fils::int, buyer ->> 'legal_name' as buyer from invoices where number = 'INV-00001'`)).rows[0];
    expect(i).toEqual({ total_fils: 700298, buyer: 'azure Hospitality LLC' });
    await expect(db.as(owner(), `update invoices set total_fils = 1`)).rejects.toThrow(/permission denied/);
    await expect(db.as(owner(), `delete from invoice_lines`)).rejects.toThrow(/permission denied/);
    await expect(db.as(owner(), `update company_profile set next_invoice_no = 1`)).rejects.toThrow(/permission denied/);
  });
});

describe('paid and cancelled', () => {
  const id = async (n: string) => (await db.admin(`select id from invoices where number = $1`, [n])).rows[0].id as string;

  it('marks as paid, and undoes it', async () => {
    const pay = (when: string | null) => db.as(accountant(), `select set_invoices_paid($1::uuid[], ${when}, 'Transfer') as n`, [[bay]]);
    const bay = await id('INV-00002');
    await expect(pay(`dubai_today() + 1`)).rejects.toThrow(/future/);
    await expect(pay(`dubai_today() - 1`)).rejects.toThrow(/before the invoice date/);
    expect((await pay(`dubai_today()`)).rows[0].n).toBe(1);
    await expect(db.as(accountant(), `select credit_invoice($1, 'Wrong rate')`, [bay])).rejects.toThrow(/Undo the payment/);
    expect((await pay('null')).rows[0].n).toBe(1);
    expect((await db.admin(`select status, paid_on, paid_note from invoices where id = $1`, [bay])).rows[0]).toEqual({ status: 'issued', paid_on: null, paid_note: null });
  });

  it('cancels with a credit note for the same amount, then the month can be issued again', async () => {
    const first = await id('INV-00001');
    await expect(db.as(accountant(), `select credit_invoice($1, ' ')`, [first])).rejects.toThrow(/Write why/);
    const c = (await db.as(accountant(), `select credit_invoice($1, 'Wrong steward rate') as id`, [first])).rows[0].id;
    expect((await db.admin(`select doc_type, number, total_fils::int, credits_id from invoices where id = $1`, [c])).rows[0]).toEqual({ doc_type: 'credit_note', number: 'CN-00001', total_fils: 700298, credits_id: first });
    await expect(db.as(accountant(), `select credit_invoice($1, 'Again')`, [first])).rejects.toThrow(/already cancelled/);
    expect(await issue('azure')).toMatchObject({ done: 1 });
    const again = (await db.admin(`select number, net_fils::int from invoices where hotel_id = $1 and status = 'issued' and doc_type = 'invoice'`, [hotel.azure])).rows;
    expect(again).toEqual([{ number: 'INV-00003', net_fils: 14000 + 8 * 2 * 9900 + 8 * 2150 + Math.round(1.5 * 9900) + 650000 - 50000 }]);
  });
});

describe('who can see money from hotels', () => {
  it('only the owner and the accountant, with two-step login', async () => {
    for (const who of [hr(), ops(), { uid: u.owner! }]) {
      await expect(db.as(who, `select * from invoice_board($1::date)`, [month])).rejects.toThrow(/APP_DENIED/);
      await expect(db.as(who, `select issue_invoices($1::date, '{}')`, [month])).rejects.toThrow(/APP_DENIED/);
      for (const t of ['invoices', 'invoice_lines', 'hotel_rates', 'hotel_billing', 'company_profile', 'invoice_extras']) {
        expect((await db.as(who, `select * from ${t}`)).rows, t).toHaveLength(0);
      }
    }
    await expect(db.as(ops(), `insert into hotel_rates (hotel_id, job_role_id, valid_from, unit, rate_fils, ot_rate_fils) values (null, $1, '2026-02-01', 'hour', 1, 1)`, [job.Steward])).rejects.toThrow(/row-level security/);
    await expect(db.as(owner(), `select * from invoice_work($1::date)`, [month])).rejects.toThrow(/permission denied/);
  });

  it('charges no VAT without a VAT number', async () => {
    await expect(db.as(owner(), `select save_company_profile($1::jsonb)`, [JSON.stringify({ legal_name: 'Sample Staffing LLC', address: 'Office 1, Sample Street', vat_bp: 500 })])).rejects.toThrow(/company_vat_needs_trn/);
    await db.as(owner(), `select save_company_profile($1::jsonb)`, [JSON.stringify({ legal_name: 'Sample Staffing LLC', address: 'Office 1, Sample Street', vat_bp: 0 })]);
    expect((await db.admin(`select next_invoice_no from company_profile`)).rows[0].next_invoice_no).toBe(4);
  });
});
