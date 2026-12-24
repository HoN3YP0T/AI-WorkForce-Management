import type { DocType, EmployeeStatus, PayMethod, Role } from '@workforce/validation';

export type Profile = {
  id: string;
  role: Role;
  employee_id: string | null;
  full_name: string;
  email: string;
  phone: string | null;
  locale: string;
  active: boolean;
};

export type JobRole = { id: string; name: string };

export type Employee = {
  id: string;
  staff_no: number;
  full_name: string;
  email: string | null;
  phone: string;
  nationality: string | null;
  date_of_birth: string | null;
  job_role_id: string;
  joined_on: string;
  status: EmployeeStatus;
  left_on: string | null;
  left_reason: string | null;
  preferred_language: string;
  photo_path?: string | null;
  job_roles?: { name: string } | null;
};

export type PayTerms = { id: string; employee_id: string; valid_from: string; valid_to: string | null; basic_fils: number; allowances_fils: number };
export type BankAccount = { id: string; employee_id: string; method: PayMethod; bank_routing_code: string | null; iban_or_card_no: string; valid_from: string };
export type StaffDocument = { id: string; employee_id: string; doc_type: DocType; number: string | null; issued_on: string | null; expires_on: string; file_path: string | null };
export type Warning = { id: string; employee_id: string; issued_on: string; reason: string };
export type ExpiryRow = {
  id: string; employee_id: string; staff_no: number; full_name: string; employee_status: EmployeeStatus;
  doc_type: DocType; number: string | null; expires_on: string; days_left: number; band: 'expired' | '7' | '30' | '60' | '90' | 'ok';
};
export type StaffInvite = { id: string; email: string; role: Role; full_name: string; used_at: string | null; created_at: string };
