import { describe, expect, it } from 'vitest';
import { aedToFils, formatAed, daysBetween, expiryBand, dubaiToday, checkImportSheet, IMPORT_COLUMNS, documentInputSchema } from '../src';

describe('money in fils', () => {
  it('converts AED text to whole fils without floats', () => {
    expect(aedToFils('1,440')).toBe(144000);
    expect(aedToFils('6.5')).toBe(650);
    expect(aedToFils('0.07')).toBe(7);
    expect(aedToFils('AED 1,760.50')).toBe(176050);
    expect(aedToFils(460)).toBe(46000);
    expect(aedToFils('-200')).toBe(-20000);
  });
  it('rejects bad amounts', () => {
    expect(() => aedToFils('12.345')).toThrow();
    expect(() => aedToFils('abc')).toThrow();
    expect(() => aedToFils('')).toThrow();
  });
  it('formats fils for display', () => {
    expect(formatAed(176000, { prefix: true })).toBe('AED 1,760');
    expect(formatAed(176050)).toBe('1,760.50');
    expect(formatAed(-20000)).toBe('− 200');
    expect(() => formatAed(1.5)).toThrow();
  });
});

describe('dates in Dubai', () => {
  it('uses the Dubai date, not UTC', () => {
    // 21:30 UTC on 31 Dec is 01:30 on 1 Jan in Dubai
    expect(dubaiToday(new Date('2026-12-31T21:30:00Z'))).toBe('2027-01-01');
  });
  it('counts days and alert bands at 90, 60, 30 and 7', () => {
    expect(daysBetween('2026-12-22', '2027-01-04')).toBe(13);
    expect(expiryBand('2026-12-22', '2026-12-21')).toBe('expired');
    expect(expiryBand('2026-12-22', '2026-12-22')).toBe(7);
    expect(expiryBand('2026-12-22', '2026-12-29')).toBe(7);
    expect(expiryBand('2026-12-22', '2026-12-30')).toBe(30);
    expect(expiryBand('2026-12-22', '2027-02-20')).toBe(60);
    expect(expiryBand('2026-12-22', '2027-03-22')).toBe(90);
    expect(expiryBand('2026-12-22', '2027-03-23')).toBe('ok');
  });
  it('rejects an expiry before the issue date', () => {
    expect(documentInputSchema.safeParse({ doc_type: 'passport', issued_on: '2027-01-01', expires_on: '2026-01-01' }).success).toBe(false);
  });
});

describe('Excel import check', () => {
  const head = [...IMPORT_COLUMNS];
  const row = (o: Partial<Record<(typeof IMPORT_COLUMNS)[number], unknown>>) => head.map((h) => o[h] ?? null);
  const good = {
    'Staff no': 1042, 'Full name': 'Ramesh Thapa', Email: 'Ramesh@Example.com', Phone: '+971 50 123 4567',
    Job: 'Housekeeping', 'Joined on': new Date(Date.UTC(2023, 2, 1)), 'Basic salary (AED)': 1440, 'Allowances (AED)': '460',
    'Pay method': 'Salary card', 'IBAN or card no': '5000123412341234', 'Passport expiry': '14/06/2031',
  };

  it('reads a good row, with money in fils and dates as YYYY-MM-DD', () => {
    const res = checkImportSheet([head, row(good)]);
    expect(res.errors).toEqual([]);
    expect(res.rows[0]).toMatchObject({
      staff_no: 1042, email: 'ramesh@example.com', joined_on: '2023-03-01', basic_fils: 144000, allowances_fils: 46000,
      pay_method: 'salary_card', passport_expiry: '2031-06-14',
    });
  });

  it('reports problems with the Excel row number', () => {
    const res = checkImportSheet([
      head,
      row(good),
      row({ ...good, 'Full name': '', 'Basic salary (AED)': 'lots' }),
      row({ ...good, 'Staff no': 1042 }),
    ]);
    expect(res.errors).toContainEqual({ row: 3, message: 'Full name is missing' });
    expect(res.errors).toContainEqual({ row: 3, message: '"lots" is not an amount in AED' });
    expect(res.errors.some((e) => e.row === 4 && e.message.includes('used twice'))).toBe(true);
  });

  it('says which required column is missing', () => {
    const res = checkImportSheet([['Full name', 'Phone']]);
    expect(res.errors.map((e) => e.message)).toContain('Column "Staff no" is missing');
  });

  it('skips empty rows', () => {
    const res = checkImportSheet([head, row(good), head.map(() => '')]);
    expect(res.rows).toHaveLength(1);
  });
});
