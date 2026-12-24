// Hotel invoices: company and client details, rates, the month board, and issued invoices.
// Every amount is worked out by the database from signed-off attendance; these calls pass values on.
import type { SupabaseClient } from '@supabase/supabase-js';
import { check, fetchAll } from './check';

type Db = SupabaseClient;

export type CompanyProfile = {
  legal_name: string; trn: string | null; licence_no: string | null; address: string; city: string; phone: string | null; email: string | null;
  bank_name: string | null; iban: string | null; invoice_prefix: string; credit_prefix: string; vat_bp: number; payment_days: number;
};
export type HotelBilling = {
  hotel_id: string; legal_name: string; trn: string | null; address: string; city: string; email: string | null; po_number: string | null; payment_days: number | null;
};
export type RateUnit = 'hour' | 'day';
/** hotel_id null: the normal rate for every hotel. */
export type HotelRate = { id: string; hotel_id: string | null; job_role_id: string; valid_from: string; unit: RateUnit; rate_fils: number; ot_rate_fils: number };
export type InvoiceProblem = 'month_running' | 'not_signed_off' | 'no_rate' | 'no_client' | 'no_company' | 'below_zero';
export type InvoiceStatus = 'issued' | 'paid' | 'credited';
export type InvoiceBoardRow = {
  hotel_id: string; hotel_name: string; hotel_short: string; staff: number; hours: number; net_fils: number; vat_fils: number; total_fils: number;
  problems: InvoiceProblem[]; jobs_without_rate: string[]; signed_to: string | null;
  invoice_id: string | null; number: string | null; status: InvoiceStatus | null; issued_on: string | null; due_on: string | null; paid_on: string | null;
};
export type InvoiceLine = { sort: number; description: string; quantity: number; unit: 'hour' | 'day' | 'item'; rate_fils: number; net_fils: number; extra_id?: string | null };
export type InvoiceSeller = Omit<CompanyProfile, 'invoice_prefix' | 'credit_prefix'>;
export type InvoiceBuyer = Omit<HotelBilling, 'hotel_id'> & { site?: string };
export type InvoiceDraft = InvoiceBoardRow & { seller: InvoiceSeller | null; buyer: InvoiceBuyer | null; lines: InvoiceLine[] };
export type Invoice = {
  id: string; doc_type: 'invoice' | 'credit_note'; number: string; hotel_id: string; period_month: string; issued_on: string; supply_date: string; due_on: string;
  status: InvoiceStatus; seller: InvoiceSeller; buyer: InvoiceBuyer; net_fils: number; vat_bp: number; vat_fils: number; total_fils: number;
  credits_id: string | null; reason: string | null; paid_on: string | null; paid_note: string | null;
};
export type InvoiceFull = Invoice & { lines: InvoiceLine[]; credits: { id: string; number: string; issued_on: string } | null; credited_by: { id: string; number: string } | null };

export const INVOICE_PROBLEMS: Record<InvoiceProblem, string> = {
  month_running: 'The month is not over',
  not_signed_off: 'Attendance not signed off',
  no_rate: 'No rate',
  no_client: 'No client details',
  no_company: 'No company details',
  below_zero: 'Discount is more than the total',
};
export const INVOICE_UNITS = { hour: 'hours', day: 'days', item: '' } as const;

/* ---------- Setup ---------- */
export async function getCompanyProfile(db: Db): Promise<CompanyProfile | null> {
  return check(await db.from('company_profile').select('*').maybeSingle()) as CompanyProfile | null;
}
export async function saveCompanyProfile(db: Db, p: CompanyProfile): Promise<void> {
  check(await db.rpc('save_company_profile', { p }));
}
export async function listHotelBilling(db: Db): Promise<HotelBilling[]> {
  return fetchAll((a, b) => db.from('hotel_billing').select('*').order('hotel_id').range(a, b));
}
export async function saveHotelBilling(db: Db, rows: HotelBilling[]): Promise<void> {
  if (rows.length) check(await db.from('hotel_billing').upsert(rows, { onConflict: 'hotel_id' }));
}
export async function listHotelRates(db: Db): Promise<HotelRate[]> {
  return fetchAll((a, b) => db.from('hotel_rates').select('*').order('valid_from', { ascending: false }).order('id').range(a, b));
}
/** A rate starts on a day and stays until a newer one. Saving the same day again replaces it. */
export async function saveHotelRates(db: Db, rows: Omit<HotelRate, 'id'>[]): Promise<void> {
  if (rows.length) check(await db.from('hotel_rates').upsert(rows, { onConflict: 'hotel_id,job_role_id,valid_from' }));
}
/** Go back to the normal rate for one job at one hotel. */
export async function removeHotelRate(db: Db, hotelId: string, jobId: string): Promise<void> {
  check(await db.from('hotel_rates').delete().eq('hotel_id', hotelId).eq('job_role_id', jobId));
}
/** The rate in use on a day, the hotel's own first. The list must be newest first, as listHotelRates gives it. */
export function rateOn(rates: HotelRate[], hotelId: string | null, jobId: string, day: string): HotelRate | null {
  const at = (h: string | null) => rates.find((r) => r.hotel_id === h && r.job_role_id === jobId && r.valid_from <= day) ?? null;
  return (hotelId ? at(hotelId) : null) ?? at(null);
}

/* ---------- A month ---------- */
export async function invoiceBoard(db: Db, month: string): Promise<InvoiceBoardRow[]> {
  return check(await db.rpc('invoice_board', { p_month: month })) as InvoiceBoardRow[];
}
export async function invoicePreview(db: Db, hotelId: string, month: string): Promise<InvoiceDraft | null> {
  return check(await db.rpc('invoice_preview', { p_hotel: hotelId, p_month: month })) as InvoiceDraft | null;
}
export async function addInvoiceExtra(db: Db, x: { hotel_id: string; period_month: string; description: string; quantity: number; rate_fils: number }): Promise<void> {
  check(await db.from('invoice_extras').insert(x));
}
export async function removeInvoiceExtra(db: Db, id: string): Promise<void> {
  check(await db.from('invoice_extras').delete().eq('id', id));
}
export type IssueResult = { done: number; total_fils: number; left: { hotel_id: string; hotel: string; problems: InvoiceProblem[] }[] };
export async function issueInvoices(db: Db, month: string, hotelIds: string[]): Promise<IssueResult> {
  return check(await db.rpc('issue_invoices', { p_month: month, p_hotels: hotelIds })) as IssueResult;
}

/* ---------- Issued ---------- */
export async function getInvoice(db: Db, id: string): Promise<InvoiceFull | null> {
  const inv = check(await db.from('invoices').select('*, lines:invoice_lines(*)').eq('id', id).maybeSingle()) as (Invoice & { lines: InvoiceLine[] }) | null;
  if (!inv) return null;
  const credits = inv.credits_id ? check(await db.from('invoices').select('id, number, issued_on').eq('id', inv.credits_id).maybeSingle()) as InvoiceFull['credits'] : null;
  const creditedBy = inv.status === 'credited' ? check(await db.from('invoices').select('id, number').eq('credits_id', inv.id).maybeSingle()) as InvoiceFull['credited_by'] : null;
  return { ...inv, lines: [...inv.lines].sort((a, b) => a.sort - b.sort), credits, credited_by: creditedBy };
}
/** Every invoice that is not paid yet, for any month, the oldest due date first. */
export async function unpaidInvoices(db: Db): Promise<Invoice[]> {
  return fetchAll((a, b) => db.from('invoices').select('*').eq('doc_type', 'invoice').eq('status', 'issued').order('due_on').order('number').range(a, b));
}
export async function setInvoicesPaid(db: Db, ids: string[], paidOn: string | null, note?: string): Promise<number> {
  return check(await db.rpc('set_invoices_paid', { p_invoices: ids, p_paid_on: paidOn, p_note: note || null })) as number;
}
/** Cancels the whole invoice. Returns the id of the credit note. */
export async function creditInvoice(db: Db, id: string, reason: string): Promise<string> {
  return check(await db.rpc('credit_invoice', { p_invoice: id, p_reason: reason })) as string;
}
