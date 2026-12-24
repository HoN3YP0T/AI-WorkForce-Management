export const ROLES = ['owner', 'hr', 'operations', 'accountant', 'supervisor', 'employee'] as const;
export type Role = (typeof ROLES)[number];

/** Roles that must use two-step login. */
export const MFA_ROLES: readonly Role[] = ['owner', 'hr', 'accountant'];

/** Roles that use the admin app and website. */
export const ADMIN_ROLES: readonly Role[] = ['owner', 'hr', 'operations', 'accountant', 'supervisor'];

export const ROLE_LABELS: Record<Role, string> = {
  owner: 'Owner',
  hr: 'HR',
  operations: 'Operations',
  accountant: 'Accountant',
  supervisor: 'Supervisor',
  employee: 'Employee',
};

export const DOC_TYPES = ['passport', 'visa_work_permit', 'emirates_id', 'medical_insurance', 'health_card', 'other'] as const;
export type DocType = (typeof DOC_TYPES)[number];

export const DOC_LABELS: Record<DocType, string> = {
  passport: 'Passport',
  visa_work_permit: 'Visa and work permit',
  emirates_id: 'Emirates ID',
  medical_insurance: 'Medical insurance',
  health_card: 'Health card',
  other: 'Other',
};

export const PAY_METHODS = ['bank', 'salary_card'] as const;
export type PayMethod = (typeof PAY_METHODS)[number];

export const EMPLOYEE_STATUSES = ['active', 'left'] as const;
export type EmployeeStatus = (typeof EMPLOYEE_STATUSES)[number];
