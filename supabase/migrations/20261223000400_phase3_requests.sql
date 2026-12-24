-- Phase 3 (Requests): leave, swaps, advances, the amount-owed ledger, fines,
-- approvals (with the effect on staffing or salary shown first), attendance
-- fixes asked by staff, and messages to the office.
-- Money is whole fils (bigint). The amount owed and the leave balance are sums
-- of ledgers, never stored numbers. Only adds tables; Phase 1 and 2 tables are
-- unchanged. Two Phase 2 functions are replaced: duty_problems (a person on
-- approved leave cannot be given a duty) and after_duty (one message for a
-- leave approval instead of one per removed duty).

------------------------------------------------------------------------------
-- Types
------------------------------------------------------------------------------
create type public.request_status as enum ('pending', 'approved', 'declined', 'cancelled');
create type public.ledger_kind as enum ('advance', 'repayment', 'fine', 'correction');
create type public.thread_kind as enum ('office', 'private_owner');

------------------------------------------------------------------------------
-- Rules (dated, editable)
------------------------------------------------------------------------------
insert into public.pay_rules (key, value, valid_from, set_by, note) values
  ('advance_request', '{"min_fils": 10000, "max_fils": 100000, "step_fils": 10000, "months_min": 3, "months_max": 6, "first_repayment": "next_month"}',
   '2026-01-01', null, 'What staff can ask for in the app. Repayment is also capped by advance_repayment_max_pct'),
  ('annual_leave', '{"days_per_month_after_1_year": 2.5, "days_per_month_after_6_months": 2}',
   '2026-01-01', null, 'Earned on the 1st of each month for the month before (30 days a year after one year)'),
  ('leave_request', '{"sick_days_back": 7, "max_days": 60}',
   '2026-01-01', null, 'Sick leave can be asked up to 7 days back; one request is at most 60 days'),
  ('fines_basis', '{"wage": "basic_plus_allowances", "days_in_month": 30}',
   '2026-01-01', null, 'A day''s wage for the 5-day fine limit = (basic + allowances) / 30'),
  ('help_contacts', '{"emergency_phone": "999", "office_phone": null}',
   '2026-01-01', null, 'Numbers behind the Help screen buttons in MyWorkforce');

------------------------------------------------------------------------------
-- Leave
------------------------------------------------------------------------------
create table public.leave_types (
  code text primary key check (code ~ '^[a-z_]+$'),
  name text not null,
  paid boolean not null default true,
  needs_attachment boolean not null default false,
  yearly_days integer,                 -- null = no yearly limit
  uses_balance boolean not null default false,  -- true = taken from the earned balance (annual)
  active boolean not null default true,
  sort integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into public.leave_types (code, name, paid, needs_attachment, yearly_days, uses_balance, sort) values
  ('annual', 'Annual', true, false, null, true, 1),
  ('sick', 'Sick', true, true, 90, false, 2),
  ('emergency', 'Emergency', true, false, 5, false, 3),
  ('unpaid', 'Unpaid', false, false, null, false, 4);

-- Balance = sum(days). + earned / opening / given back, − taken. Never edited.
create table public.leave_ledger (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id),
  leave_type text not null references public.leave_types (code),
  on_date date not null,
  days numeric(6, 2) not null check (days <> 0),
  source text not null check (source in ('opening', 'earned', 'taken', 'given_back', 'adjustment')),
  source_id uuid,
  note text,
  created_by uuid references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now()
);
create index leave_ledger_employee_idx on public.leave_ledger (employee_id, leave_type);
create unique index leave_ledger_earned_once on public.leave_ledger (employee_id, leave_type, on_date) where source = 'earned';

create table public.leave_requests (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id),
  leave_type text not null references public.leave_types (code),
  start_date date not null,
  end_date date not null,
  days integer not null check (days > 0),
  note text,
  attachment_path text,
  status public.request_status not null default 'pending',
  decided_by uuid references public.profiles (id),
  decided_at timestamptz,
  decision_note text,
  created_by uuid references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_date >= start_date)
);
create index leave_requests_employee_idx on public.leave_requests (employee_id, start_date);
create index leave_requests_pending_idx on public.leave_requests (status) where status = 'pending';

------------------------------------------------------------------------------
-- Swaps
------------------------------------------------------------------------------
create table public.swap_requests (
  id uuid primary key default gen_random_uuid(),
  duty_id uuid not null references public.duties (id),
  from_employee_id uuid not null references public.employees (id),
  to_employee_id uuid not null references public.employees (id),
  note text,
  status public.request_status not null default 'pending',
  decided_by uuid references public.profiles (id),
  decided_at timestamptz,
  decision_note text,
  override_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (from_employee_id <> to_employee_id)
);
create unique index swap_requests_one_pending on public.swap_requests (duty_id) where status = 'pending';

------------------------------------------------------------------------------
-- Advances, repayment plan and the amount-owed ledger
------------------------------------------------------------------------------
create table public.advance_requests (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id),
  amount_fils bigint not null check (amount_fils > 0),
  months integer not null check (months between 1 and 24),
  owed_before_fils bigint not null,     -- what was owed when asked
  total_fils bigint not null,           -- owed_before + amount: the whole amount the plan pays back
  monthly_fils bigint not null check (monthly_fils > 0),
  wage_fils bigint not null,            -- monthly wage used for the 15% check
  signature_path text,                  -- signed on screen (private file)
  consent_version text not null,
  consent_text text not null,
  status public.request_status not null default 'pending',
  decided_by uuid references public.profiles (id),
  decided_at timestamptz,
  decision_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index advance_requests_one_pending on public.advance_requests (employee_id) where status = 'pending';

-- The plan for paying back. A newer approved advance replaces the months still
-- to come (replaced_at). Phase 4 payroll takes each month's amount, never more
-- than the deduction limits allow and never more than is owed.
create table public.repayment_schedule (
  id uuid primary key default gen_random_uuid(),
  advance_request_id uuid not null references public.advance_requests (id),
  employee_id uuid not null references public.employees (id),
  pay_month date not null check (extract(day from pay_month) = 1),
  amount_fils bigint not null check (amount_fils > 0),
  replaced_at timestamptz,
  created_at timestamptz not null default now()
);
create index repayment_schedule_employee_idx on public.repayment_schedule (employee_id, pay_month) where replaced_at is null;

-- Amount owed = sum(amount_fils). + advance / fine, − repayment, ± correction.
-- Never edited or deleted: a mistake is fixed with a new correction row.
create table public.ledger_entries (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id),
  kind public.ledger_kind not null,
  amount_fils bigint not null check (amount_fils <> 0),
  occurred_on date not null,
  pay_month date check (pay_month is null or extract(day from pay_month) = 1),
  source_table text,
  source_id uuid,
  note text,
  created_by uuid references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now(),
  check ((kind in ('advance', 'fine') and amount_fils > 0) or (kind = 'repayment' and amount_fils < 0) or kind = 'correction')
);
create index ledger_entries_employee_idx on public.ledger_entries (employee_id, occurred_on);

create table public.fines (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id),
  on_date date not null,
  amount_fils bigint not null check (amount_fils > 0),
  reason text not null check (length(trim(reason)) >= 10),
  written_record_path text,
  issued_by uuid references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now()
);
create index fines_employee_idx on public.fines (employee_id, on_date);

------------------------------------------------------------------------------
-- Attendance fixes asked by staff ("I forgot to clock out")
------------------------------------------------------------------------------
create table public.attendance_fix_requests (
  id uuid primary key default gen_random_uuid(),
  duty_id uuid not null references public.duties (id),
  employee_id uuid not null references public.employees (id),
  field text not null check (field in ('clock_in_at', 'clock_out_at')),
  wanted_at timestamptz not null,
  reason text not null check (length(trim(reason)) >= 5),
  status public.request_status not null default 'pending',
  decided_by uuid references public.profiles (id),
  decided_at timestamptz,
  decision_note text,
  correction_id uuid references public.attendance_corrections (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index attendance_fix_one_pending on public.attendance_fix_requests (duty_id, field) where status = 'pending';

------------------------------------------------------------------------------
-- Who approves what, and up to which amount. The owner approves everything.
------------------------------------------------------------------------------
create table public.approval_limits (
  id uuid primary key default gen_random_uuid(),
  role public.app_role not null check (role in ('hr', 'operations', 'accountant')),
  request_kind text not null check (request_kind in ('leave', 'swap', 'advance', 'attendance')),
  max_amount_fils bigint check (max_amount_fils is null or max_amount_fils > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (role, request_kind)
);
insert into public.approval_limits (role, request_kind, max_amount_fils) values
  ('hr', 'leave', null),
  ('operations', 'swap', null),
  ('operations', 'attendance', null),
  ('accountant', 'advance', 100000);

------------------------------------------------------------------------------
-- Messages to the office, and private reports to the owner
------------------------------------------------------------------------------
create table public.message_threads (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id),
  kind public.thread_kind not null,
  last_message_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (employee_id, kind)
);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.message_threads (id),
  sender_profile_id uuid references public.profiles (id),
  from_office boolean not null,
  body text not null check (length(trim(body)) between 1 and 2000),
  attachment_path text,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index messages_thread_idx on public.messages (thread_id, created_at);

------------------------------------------------------------------------------
-- updated_at, change history, append-only
------------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['leave_types', 'leave_requests', 'swap_requests', 'advance_requests', 'attendance_fix_requests',
    'approval_limits', 'message_threads']
  loop
    execute format('create trigger touch_%1$s before update on public.%1$I
                    for each row execute function public.touch_updated_at()', t);
  end loop;
  -- Change history for every pay, leave and approval table (not for message text).
  foreach t in array array['leave_types', 'leave_ledger', 'leave_requests', 'swap_requests', 'advance_requests',
    'repayment_schedule', 'ledger_entries', 'fines', 'attendance_fix_requests', 'approval_limits']
  loop
    execute format('create trigger audit_%1$s after insert or update or delete on public.%1$I
                    for each row execute function public.write_audit()', t);
  end loop;
end $$;

create trigger ledger_entries_no_change before update or delete on public.ledger_entries
  for each row execute function public.audit_log_is_append_only();
create trigger ledger_entries_no_truncate before truncate on public.ledger_entries
  for each statement execute function public.audit_log_is_append_only();
create trigger leave_ledger_no_change before update or delete on public.leave_ledger
  for each row execute function public.audit_log_is_append_only();
create trigger leave_ledger_no_truncate before truncate on public.leave_ledger
  for each statement execute function public.audit_log_is_append_only();
create trigger fines_no_change before update or delete on public.fines
  for each row execute function public.audit_log_is_append_only();

------------------------------------------------------------------------------
-- Small helpers
------------------------------------------------------------------------------
create or replace function public.month_start(p_date date) returns date
language sql immutable set search_path = '' as $$
  select date_trunc('month', p_date)::date
$$;

-- Monthly wage (basic + allowances) on a date, from the dated pay terms.
create or replace function public.wage_fils(p_employee uuid, p_on date default null) returns bigint
language sql stable security definer set search_path = '' as $$
  select t.basic_fils + t.allowances_fils from public.employee_pay_terms t
  where t.employee_id = p_employee and t.valid_from <= coalesce(p_on, public.dubai_today())
    and (t.valid_to is null or t.valid_to >= coalesce(p_on, public.dubai_today()))
  order by t.valid_from desc limit 1
$$;

create or replace function public.owed_fils(p_employee uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(l.amount_fils), 0)::bigint from public.ledger_entries l where l.employee_id = p_employee
$$;

create or replace function public.leave_balance(p_employee uuid, p_type text default 'annual') returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(l.days), 0) from public.leave_ledger l where l.employee_id = p_employee and l.leave_type = p_type
$$;

-- Days of a type taken (approved) or waiting in a calendar year.
create or replace function public.leave_used_in_year(p_employee uuid, p_type text, p_year integer, p_pending boolean default true) returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(r.days), 0)::integer from public.leave_requests r
  where r.employee_id = p_employee and r.leave_type = p_type and extract(year from r.start_date) = p_year
    and (r.status = 'approved' or (p_pending and r.status = 'pending'))
$$;

-- "1,760" from fils, for messages written by the database.
create or replace function public.aed(p_fils bigint) returns text
language sql immutable set search_path = '' as $$
  select case when p_fils % 100 = 0 then to_char(p_fils / 100, 'FM999,999,990')
              else to_char(p_fils / 100.0, 'FM999,999,990.00') end
$$;

create or replace function public.date_range_text(p_from date, p_to date) returns text
language sql immutable set search_path = '' as $$
  select case when p_from = p_to then to_char(p_from, 'FMDD Mon')
              when date_trunc('month', p_from) = date_trunc('month', p_to) then to_char(p_from, 'FMDD') || ' to ' || to_char(p_to, 'FMDD Mon')
              else to_char(p_from, 'FMDD Mon') || ' to ' || to_char(p_to, 'FMDD Mon') end
$$;

-- Can this login decide this kind of request (and this amount)?
create or replace function public.can_decide(p_kind text, p_amount_fils bigint default null) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  r public.app_role := public.my_role();
  lim public.approval_limits%rowtype;
begin
  if r = 'owner' then
    return public.staff_can('owner');
  end if;
  if r is null or r not in ('hr', 'operations', 'accountant') or not public.staff_can(r) then
    return false;
  end if;
  select * into lim from public.approval_limits where role = r and request_kind = p_kind;
  if not found then
    return false;
  end if;
  return lim.max_amount_fils is null or p_amount_fils is null or p_amount_fils <= lim.max_amount_fils;
end $$;

-- Logins that can decide a kind of request (for the "new request" alert).
create or replace function public.approvers_for(p_kind text) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct p.id), '{}') from public.profiles p
  where p.active and (p.role = 'owner'
    or exists (select 1 from public.approval_limits l where l.role = p.role and l.request_kind = p_kind))
$$;

create or replace function public.office_logins(p_roles public.app_role[]) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(p.id), '{}') from public.profiles p where p.active and p.role = any (p_roles)
$$;

-- A file a staff member attached must be in their own folder of the private bucket.
create or replace function public.own_request_file(p_path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_path is not null and split_part(p_path, '/', 1) = public.my_employee_id()::text
    and exists (select 1 from storage.objects o where o.bucket_id = 'request-files' and o.name = p_path)
$$;

create or replace function public.employee_name(p_employee uuid) returns text
language sql stable security definer set search_path = '' as $$
  select full_name from public.employees where id = p_employee
$$;

