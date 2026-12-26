import type { SupabaseClient } from '@supabase/supabase-js';
import {
  type BankInput, type DocumentInput, type EmployeeInput, type ImportRow, type InviteInput, type PayTermsInput,
  MFA_ROLES,
} from '@workforce/validation';
import type { BankAccount, Employee, ExpiryRow, JobRole, PayTerms, Profile, StaffDocument, StaffInvite, Warning } from './types';

export * from './types';
export * from './work';
export * from './requests';
export * from './pay';
export * from './track';
export * from './extras';
export * from './office';
export * from './allhotels';
export * from './givemany';
export * from './hotelmessage';
export * from './staffid';
export * from './shiftcheck';
export * from './schedule';
export * from './send';
export { AppError, friendlyError, isPlanningLimit } from './check';
import { check, fetchAll } from './check';

type Db = SupabaseClient;

/* ---------- Session ---------- */

export async function getMyProfile(db: Db): Promise<Profile | null> {
  const { data: u } = await db.auth.getUser();
  if (!u.user) return null;
  const res = await db.from('profiles').select('*').eq('id', u.user.id).maybeSingle();
  return check(res) as Profile | null;
}

/** Does this login still need the two-step code in this session? */
export async function needsSecondStep(db: Db, profile: Profile): Promise<'enroll' | 'verify' | null> {
  if (!MFA_ROLES.includes(profile.role)) return null;
  const { data } = await db.auth.mfa.getAuthenticatorAssuranceLevel();
  if (data?.currentLevel === 'aal2') return null;
  return data?.nextLevel === 'aal2' ? 'verify' : 'enroll';
}

/* ---------- Staff ---------- */

export async function listJobRoles(db: Db): Promise<JobRole[]> {
  return check(await db.from('job_roles').select('id, name').order('name')) as JobRole[];
}

export async function listEmployees(db: Db, opts: { search?: string; status?: 'active' | 'left' | 'all' } = {}): Promise<Employee[]> {
  return fetchAll<Employee>((from, to) => {
    let q = db.from('employees').select('*, job_roles(name)').order('staff_no');
    if (opts.status && opts.status !== 'all') q = q.eq('status', opts.status);
    if (opts.search?.trim()) {
      const s = opts.search.trim().replace(/[%,()]/g, '');
      q = /^\d+$/.test(s) ? q.eq('staff_no', Number(s)) : q.or(`full_name.ilike.%${s}%,phone.ilike.%${s}%,email.ilike.%${s}%`);
    }
    return q.range(from, to);
  });
}

export async function getEmployee(db: Db, id: string): Promise<Employee | null> {
  return check(await db.from('employees').select('*, job_roles(name)').eq('id', id).maybeSingle()) as Employee | null;
}

export async function createEmployee(db: Db, input: EmployeeInput): Promise<string> {
  const res = check(await db.from('employees').insert(input).select('id').single()) as { id: string };
  return res.id;
}

/** Saves the whole edit form. Empty optional fields are cleared. */
export async function updateEmployee(db: Db, id: string, input: EmployeeInput) {
  const row = { ...input, email: input.email ?? null, nationality: input.nationality ?? null, date_of_birth: input.date_of_birth ?? null };
  check(await db.from('employees').update(row).eq('id', id));
}

export async function markLeft(db: Db, id: string, leftOn: string, reason: string) {
  check(await db.from('employees').update({ status: 'left', left_on: leftOn, left_reason: reason }).eq('id', id));
}

export async function listPayTerms(db: Db, employeeId: string): Promise<PayTerms[]> {
  return check(await db.from('employee_pay_terms').select('*').eq('employee_id', employeeId).order('valid_from', { ascending: false })) as PayTerms[];
}

export async function addPayTerms(db: Db, employeeId: string, input: PayTermsInput) {
  check(await db.from('employee_pay_terms').insert({ ...input, employee_id: employeeId }));
}

export async function listBankAccounts(db: Db, employeeId: string): Promise<BankAccount[]> {
  return check(await db.from('employee_bank_accounts').select('*').eq('employee_id', employeeId).order('valid_from', { ascending: false })) as BankAccount[];
}

/** HR can add but not read back bank details, so this does not return the row. */
export async function addBankAccount(db: Db, employeeId: string, input: BankInput) {
  check(await db.from('employee_bank_accounts').insert({ ...input, employee_id: employeeId }));
}

export async function listWarnings(db: Db, employeeId: string): Promise<Warning[]> {
  return check(await db.from('warnings').select('id, employee_id, issued_on, reason').eq('employee_id', employeeId).order('issued_on', { ascending: false })) as Warning[];
}

export async function addWarning(db: Db, employeeId: string, issuedOn: string, reason: string) {
  check(await db.from('warnings').insert({ employee_id: employeeId, issued_on: issuedOn, reason }));
}

/* ---------- Documents ---------- */

export async function listDocuments(db: Db, employeeId: string): Promise<StaffDocument[]> {
  return check(await db.from('documents').select('*').eq('employee_id', employeeId).order('expires_on')) as StaffDocument[];
}

export async function addDocument(db: Db, employeeId: string, input: DocumentInput, file?: { body: Blob | ArrayBuffer; name: string; contentType: string }) {
  let file_path: string | undefined;
  if (file) {
    file_path = `${employeeId}/${input.doc_type}-${Date.now()}-${file.name.replace(/[^\w.-]/g, '_')}`;
    const up = await db.storage.from('staff-documents').upload(file_path, file.body, { contentType: file.contentType });
    if (up.error) throw new Error(up.error.message);
  }
  check(await db.from('documents').insert({ ...input, employee_id: employeeId, file_path }));
}

export async function updateDocument(db: Db, id: string, input: Partial<DocumentInput>) {
  check(await db.from('documents').update(input).eq('id', id));
}

/** Short-lived link to a private scan (5 minutes). */
export async function documentLink(db: Db, filePath: string): Promise<string> {
  const { data, error } = await db.storage.from('staff-documents').createSignedUrl(filePath, 300);
  if (error) throw new Error(error.message);
  return data.signedUrl;
}

export async function listExpiring(db: Db, maxDays = 90): Promise<ExpiryRow[]> {
  return fetchAll<ExpiryRow>((a, b) => db.from('document_expiry').select('*').eq('employee_status', 'active')
    .lte('days_left', maxDays).order('expires_on').order('id').range(a, b));
}

/* ---------- Import ---------- */

export async function importStaff(db: Db, rows: ImportRow[], fileName: string): Promise<{ imported: number; errors: { row: number; message: string }[] }> {
  const res = await db.rpc('import_staff', { p_rows: rows, p_file_name: fileName });
  return check(res) as { imported: number; errors: { row: number; message: string }[] };
}

/* ---------- Users and roles (owner) ---------- */

export async function listProfiles(db: Db): Promise<Profile[]> {
  return check(await db.from('profiles').select('*').neq('role', 'employee').order('full_name')) as Profile[];
}

export async function listInvites(db: Db): Promise<StaffInvite[]> {
  return check(await db.from('staff_invites').select('*').order('created_at', { ascending: false })) as StaffInvite[];
}

export async function inviteStaff(db: Db, input: InviteInput) {
  check(await db.from('staff_invites').insert(input));
}

export async function setProfileAccess(db: Db, id: string, change: { role?: Profile['role']; active?: boolean }) {
  check(await db.from('profiles').update(change).eq('id', id));
}
export * from './invoices';
export * from './operations';
export * from './auto';
export * from './insights';
