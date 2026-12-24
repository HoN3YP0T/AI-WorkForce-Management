import { z } from 'zod';
import { DOC_TYPES, PAY_METHODS, ROLES } from './enums';
import { aedToFils } from './money';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2027-03-14');
const optionalText = z.string().trim().max(200).optional().or(z.literal('').transform(() => undefined));

/** UAE-friendly phone check: digits, spaces, +, at least 9 digits. */
export const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+?[\d\s-]{9,20}$/, 'Enter a phone number like +971 50 123 4567');

export const emailSchema = z.string().trim().toLowerCase().email('Enter a valid email address');

export const employeeInputSchema = z.object({
  staff_no: z.coerce.number().int().positive('Staff number must be a positive number'),
  full_name: z.string().trim().min(2, 'Enter the full name').max(120),
  email: emailSchema.optional().or(z.literal('').transform(() => undefined)),
  phone: phoneSchema,
  nationality: optionalText,
  date_of_birth: isoDate.optional().or(z.literal('').transform(() => undefined)),
  job_role_id: z.string().uuid('Choose a job'),
  joined_on: isoDate,
  preferred_language: z.enum(['en', 'ar', 'hi', 'ur', 'ne', 'tl']).default('en'),
});
export type EmployeeInput = z.infer<typeof employeeInputSchema>;

export const payTermsInputSchema = z.object({
  valid_from: isoDate,
  basic_fils: z.number().int().nonnegative(),
  allowances_fils: z.number().int().nonnegative(),
});
export type PayTermsInput = z.infer<typeof payTermsInputSchema>;

export const bankInputSchema = z.object({
  method: z.enum(PAY_METHODS),
  bank_routing_code: optionalText,
  iban_or_card_no: z.string().trim().min(6, 'Enter the IBAN or salary card number').max(40),
  valid_from: isoDate,
});
export type BankInput = z.infer<typeof bankInputSchema>;

export const documentInputSchema = z
  .object({
    doc_type: z.enum(DOC_TYPES),
    number: optionalText,
    issued_on: isoDate.optional().or(z.literal('').transform(() => undefined)),
    expires_on: isoDate,
  })
  .refine((d) => !d.issued_on || d.issued_on <= d.expires_on, { message: 'Expiry must be after the issue date', path: ['expires_on'] });
export type DocumentInput = z.infer<typeof documentInputSchema>;

export const inviteInputSchema = z.object({
  email: emailSchema,
  role: z.enum(ROLES).exclude(['employee']),
  full_name: z.string().trim().min(2).max(120),
});
export type InviteInput = z.infer<typeof inviteInputSchema>;

/* ---------- Excel import ---------- */

/** Column headings of the staff import sheet, in order. */
export const IMPORT_COLUMNS = [
  'Staff no',
  'Full name',
  'Email',
  'Phone',
  'Nationality',
  'Date of birth',
  'Job',
  'Joined on',
  'Basic salary (AED)',
  'Allowances (AED)',
  'Pay method',
  'Bank routing code',
  'IBAN or card no',
  'Passport no',
  'Passport expiry',
  'Visa expiry',
  'Emirates ID no',
  'Emirates ID expiry',
  'Insurance expiry',
  'Health card expiry',
] as const;
export type ImportColumn = (typeof IMPORT_COLUMNS)[number];

function cellToIsoDate(v: unknown): string | undefined {
  if (v === null || v === undefined || v === '') return undefined;
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    // Excel dates are calendar dates; read them in UTC to avoid shifting a day.
    return v.toISOString().slice(0, 10);
  }
  const s = String(v).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s); // 14/03/2027 (UAE style, day first)
  if (dmy) return `${dmy[3]}-${dmy[2]!.padStart(2, '0')}-${dmy[1]!.padStart(2, '0')}`;
  return s; // left as is so validation shows the problem
}

const importDate = z.preprocess(cellToIsoDate, isoDate.optional());
const importRequiredDate = z.preprocess(cellToIsoDate, isoDate);
const importMoney = z.preprocess(
  (v) => (v === null || v === undefined || v === '' ? undefined : v),
  z.union([z.string(), z.number()]).transform((v, ctx) => {
    try {
      const fils = aedToFils(v);
      if (fils < 0) throw new Error();
      return fils;
    } catch {
      ctx.addIssue({ code: 'custom', message: `"${v}" is not an amount in AED` });
      return z.NEVER;
    }
  }),
);
const importText = z.preprocess((v) => (v === null || v === undefined ? undefined : String(v).trim() || undefined), z.string().max(200).optional());

export const importRowSchema = z.object({
  staff_no: z.coerce.number().int().positive('Staff no must be a number'),
  full_name: z.preprocess((v) => String(v ?? '').trim(), z.string().min(2, 'Full name is missing')),
  email: z.preprocess((v) => (v ? String(v).trim().toLowerCase() : undefined), z.string().email('Email is not valid').optional()),
  phone: z.preprocess((v) => String(v ?? '').trim(), phoneSchema),
  nationality: importText,
  date_of_birth: importDate,
  job: z.preprocess((v) => String(v ?? '').trim(), z.string().min(2, 'Job is missing')),
  joined_on: importRequiredDate,
  basic_fils: importMoney,
  allowances_fils: importMoney.optional(),
  pay_method: z.preprocess(
    (v) => {
      const s = String(v ?? '').trim().toLowerCase();
      if (!s) return undefined;
      if (s.startsWith('bank')) return 'bank';
      if (s.includes('card')) return 'salary_card';
      return s;
    },
    z.enum(PAY_METHODS, { message: 'Pay method must be Bank or Salary card' }).optional(),
  ),
  bank_routing_code: importText,
  iban_or_card_no: importText,
  passport_no: importText,
  passport_expiry: importDate,
  visa_expiry: importDate,
  emirates_id_no: importText,
  emirates_id_expiry: importDate,
  insurance_expiry: importDate,
  health_card_expiry: importDate,
});
export type ImportRow = z.infer<typeof importRowSchema>;

const COLUMN_KEYS: Record<ImportColumn, keyof ImportRow> = {
  'Staff no': 'staff_no',
  'Full name': 'full_name',
  Email: 'email',
  Phone: 'phone',
  Nationality: 'nationality',
  'Date of birth': 'date_of_birth',
  Job: 'job',
  'Joined on': 'joined_on',
  'Basic salary (AED)': 'basic_fils',
  'Allowances (AED)': 'allowances_fils',
  'Pay method': 'pay_method',
  'Bank routing code': 'bank_routing_code',
  'IBAN or card no': 'iban_or_card_no',
  'Passport no': 'passport_no',
  'Passport expiry': 'passport_expiry',
  'Visa expiry': 'visa_expiry',
  'Emirates ID no': 'emirates_id_no',
  'Emirates ID expiry': 'emirates_id_expiry',
  'Insurance expiry': 'insurance_expiry',
  'Health card expiry': 'health_card_expiry',
};

export type ImportCheck = {
  rows: ImportRow[];
  errors: { row: number; message: string }[];
};

/**
 * Check a sheet (first row = headings). Row numbers in errors match the Excel row numbers.
 */
export function checkImportSheet(sheet: unknown[][]): ImportCheck {
  const errors: ImportCheck['errors'] = [];
  const rows: ImportRow[] = [];
  const header = (sheet[0] ?? []).map((h) => String(h ?? '').trim().toLowerCase());
  const index = new Map<ImportColumn, number>();
  for (const col of IMPORT_COLUMNS) {
    const i = header.indexOf(col.toLowerCase());
    if (i >= 0) index.set(col, i);
  }
  for (const req of ['Staff no', 'Full name', 'Phone', 'Job', 'Joined on', 'Basic salary (AED)'] as const) {
    if (!index.has(req)) errors.push({ row: 1, message: `Column "${req}" is missing` });
  }
  if (errors.length) return { rows, errors };

  const seenNo = new Set<number>();
  const seenEmail = new Set<string>();
  sheet.slice(1).forEach((cells, i) => {
    const excelRow = i + 2;
    if (!cells || cells.every((c) => c === null || c === undefined || String(c).trim() === '')) return;
    const obj: Record<string, unknown> = {};
    for (const [col, ci] of index) obj[COLUMN_KEYS[col]] = cells[ci];
    const parsed = importRowSchema.safeParse(obj);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) errors.push({ row: excelRow, message: issue.message });
      return;
    }
    const r = parsed.data;
    if (seenNo.has(r.staff_no)) errors.push({ row: excelRow, message: `Staff no ${r.staff_no} is used twice in the sheet` });
    seenNo.add(r.staff_no);
    if (r.email) {
      if (seenEmail.has(r.email)) errors.push({ row: excelRow, message: `Email ${r.email} is used twice in the sheet` });
      seenEmail.add(r.email);
    }
    if (r.pay_method && !r.iban_or_card_no) errors.push({ row: excelRow, message: 'IBAN or card no is missing for the pay method' });
    rows.push(r);
  });
  if (!rows.length && !errors.length) errors.push({ row: 2, message: 'The sheet has no staff rows' });
  return { rows, errors };
}

/* ---------- Phase 2: hotels, posts, duties ---------- */

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time like 07:00');

export const hotelInputSchema = z.object({
  name: z.string().trim().min(2, 'Enter the hotel name').max(120),
  short_name: z.string().trim().min(2, 'Enter a short name').max(40),
  address: optionalText,
  lat: z.coerce.number().min(-90).max(90, 'Latitude is between -90 and 90'),
  lng: z.coerce.number().min(-180).max(180, 'Longitude is between -180 and 180'),
  clock_radius_m: z.coerce.number().int().min(25, 'At least 25 m').max(2000, 'At most 2,000 m'),
  contact_name: optionalText,
  contact_phone: phoneSchema.optional().or(z.literal('').transform(() => undefined)),
});
export type HotelInput = z.infer<typeof hotelInputSchema>;

export const SHIFT_KINDS = ['morning', 'evening', 'night'] as const;
export type ShiftKind = (typeof SHIFT_KINDS)[number];
export const SHIFT_LABELS: Record<ShiftKind, string> = { morning: 'Morning', evening: 'Evening', night: 'Night' };

export const shiftInputSchema = z.object({
  name: z.string().trim().min(2).max(40),
  kind: z.enum(SHIFT_KINDS),
  start_time: clock,
  end_time: clock,
  break_minutes: z.coerce.number().int().min(0).max(180),
}).refine((s) => s.start_time !== s.end_time, { message: 'Start and end cannot be the same', path: ['end_time'] });
export type ShiftInput = z.infer<typeof shiftInputSchema>;

export const postInputSchema = z.object({
  department: z.string().trim().min(2, 'Enter the department').max(80),
  job_role_id: z.string().uuid('Choose a job'),
  shift_template_id: z.string().uuid('Choose a shift'),
  count_needed: z.coerce.number().int().min(1, 'At least 1').max(200),
  required_skill_ids: z.array(z.string().uuid()).default([]),
  language_ids: z.array(z.string().uuid()).default([]),
  is_outdoor: z.boolean().default(false),
  weekdays: z.array(z.number().int().min(1).max(7)).min(1, 'Pick at least one day'),
  area_note: optionalText,
  uniform_note: optionalText,
});
export type PostInput = z.infer<typeof postInputSchema>;

export const dutyInputSchema = z.object({
  employee_id: z.string().uuid('Choose a person'),
  hotel_id: z.string().uuid('Choose a hotel'),
  post_id: z.string().uuid().nullish(),
  date: isoDate,
  start_time: clock,
  end_time: clock,
  break_minutes: z.coerce.number().int().min(0).max(180),
  department: optionalText,
  shift_kind: z.enum(SHIFT_KINDS),
  is_outdoor: z.boolean().default(false),
  area_note: optionalText,
  pickup_time: optionalText,
  pickup_place: optionalText,
  uniform_note: optionalText,
  override_reason: optionalText,
});
export type DutyInput = z.infer<typeof dutyInputSchema>;

export const correctionInputSchema = z.object({
  field: z.enum(['clock_in_at', 'clock_out_at']),
  time: clock,
  reason: z.string().trim().min(5, 'Write the reason (at least 5 letters)').max(300),
});
export type CorrectionInput = z.infer<typeof correctionInputSchema>;
