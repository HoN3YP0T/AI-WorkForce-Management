-- Phase 1 (Base): people, roles, staff records, documents, Excel import log,
-- notifications, push tokens and the change history.
-- Money is whole fils (bigint). Dates are Asia/Dubai calendar dates.
-- Every table has row level security.

------------------------------------------------------------------------------
-- Types
------------------------------------------------------------------------------
create type public.app_role as enum ('owner', 'hr', 'operations', 'accountant', 'supervisor', 'employee');
create type public.employee_status as enum ('active', 'left');
create type public.doc_type as enum ('passport', 'visa_work_permit', 'emirates_id', 'medical_insurance', 'health_card', 'other');
create type public.pay_method as enum ('bank', 'salary_card');
create type public.skill_kind as enum ('skill', 'language');

------------------------------------------------------------------------------
-- Shared trigger: updated_at
------------------------------------------------------------------------------
create or replace function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

------------------------------------------------------------------------------
-- Tables
------------------------------------------------------------------------------
create table public.job_roles (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(trim(name)) between 2 and 60),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.employees (
  id uuid primary key default gen_random_uuid(),
  staff_no integer not null unique check (staff_no > 0),
  full_name text not null check (length(trim(full_name)) >= 2),
  email text unique check (email is null or email = lower(trim(email))),
  phone text not null,
  nationality text,
  date_of_birth date,
  job_role_id uuid not null references public.job_roles (id),
  joined_on date not null,
  status public.employee_status not null default 'active',
  left_on date,
  left_reason text,
  preferred_language text not null default 'en' check (preferred_language in ('en', 'ar', 'hi', 'ur', 'ne', 'tl')),
  photo_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint left_needs_date check (status = 'active' or left_on is not null)
);
create index employees_job_role_idx on public.employees (job_role_id);
create index employees_status_idx on public.employees (status);

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  role public.app_role not null,
  employee_id uuid unique references public.employees (id),
  full_name text not null,
  email text not null,
  phone text,
  locale text not null default 'en',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint employee_role_has_record check (role <> 'employee' or employee_id is not null)
);

-- Admin staff (owner, hr, operations, accountant, supervisor) can only sign up
-- if the owner invited their email. Employees can only sign up if HR put their
-- email on a staff record.
create table public.staff_invites (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (email = lower(trim(email))),
  role public.app_role not null check (role <> 'employee'),
  full_name text not null,
  employee_id uuid references public.employees (id),
  invited_by uuid references public.profiles (id),
  used_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.employee_pay_terms (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id),
  valid_from date not null,
  valid_to date,
  basic_fils bigint not null check (basic_fils >= 0),
  allowances_fils bigint not null default 0 check (allowances_fils >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (employee_id, valid_from),
  check (valid_to is null or valid_to >= valid_from)
);

create table public.employee_bank_accounts (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id),
  method public.pay_method not null,
  bank_routing_code text,
  iban_or_card_no text not null,
  valid_from date not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (employee_id, valid_from)
);

create table public.skills (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  kind public.skill_kind not null default 'skill',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (name, kind)
);

create table public.employee_skills (
  employee_id uuid not null references public.employees (id),
  skill_id uuid not null references public.skills (id),
  level smallint not null default 1 check (level between 1 and 5),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (employee_id, skill_id)
);

create table public.warnings (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id),
  issued_on date not null,
  reason text not null check (length(trim(reason)) >= 3),
  file_path text,
  issued_by uuid references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id),
  doc_type public.doc_type not null,
  number text,
  issued_on date,
  expires_on date not null,
  file_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (issued_on is null or issued_on <= expires_on)
);
create index documents_employee_idx on public.documents (employee_id);
create index documents_expires_idx on public.documents (expires_on);

create table public.document_alerts_sent (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents (id) on delete cascade,
  expires_on date not null,          -- a renewed document gets new alerts
  days_before smallint not null check (days_before in (90, 60, 30, 7)),
  sent_at timestamptz not null default now(),
  unique (document_id, expires_on, days_before)
);

create table public.staff_imports (
  id uuid primary key default gen_random_uuid(),
  file_name text,
  row_count integer not null,
  ok_count integer not null,
  errors jsonb not null default '[]',
  created_by uuid references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now()
);

create table public.push_tokens (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles (id) on delete cascade default auth.uid(),
  app text not null check (app in ('employee', 'admin')),
  fcm_token text not null,
  device text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (profile_id, fcm_token)
);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null,
  title text not null,
  body text not null,
  payload jsonb not null default '{}',
  sent_at timestamptz,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_profile_idx on public.notifications (profile_id, created_at desc);

-- Change history. Insert only, by trigger. No one can edit or delete it.
create table public.audit_log (
  id bigint generated always as identity primary key,
  table_name text not null,
  row_id text,
  action text not null check (action in ('INSERT', 'UPDATE', 'DELETE')),
  old_row jsonb,
  new_row jsonb,
  actor uuid,
  at timestamptz not null default now()
);
create index audit_log_row_idx on public.audit_log (table_name, row_id);

------------------------------------------------------------------------------
-- updated_at triggers
------------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['job_roles','employees','profiles','staff_invites','employee_pay_terms',
    'employee_bank_accounts','skills','employee_skills','warnings','documents','push_tokens']
  loop
    execute format('create trigger touch_%1$s before update on public.%1$I
                    for each row execute function public.touch_updated_at()', t);
  end loop;
end $$;

------------------------------------------------------------------------------
-- Role helpers (security definer, so policies can read profiles safely)
------------------------------------------------------------------------------
create or replace function public.my_role() returns public.app_role
language sql stable security definer set search_path = '' as $$
  select p.role from public.profiles p where p.id = auth.uid() and p.active
$$;

create or replace function public.my_employee_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select p.employee_id from public.profiles p where p.id = auth.uid() and p.active
$$;

-- True when the user has one of the roles AND, for owner/hr/accountant, has
-- passed two-step login in this session (aal2).
create or replace function public.staff_can(variadic roles public.app_role[]) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare r public.app_role := public.my_role();
begin
  if r is null or not (r = any (roles)) then
    return false;
  end if;
  if r in ('owner', 'hr', 'accountant') then
    return coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2';
  end if;
  return true;
end $$;

revoke all on function public.my_role() from public;
revoke all on function public.my_employee_id() from public;
revoke all on function public.staff_can(public.app_role[]) from public;
grant execute on function public.my_role(), public.my_employee_id(), public.staff_can(public.app_role[]) to authenticated;

------------------------------------------------------------------------------
-- Sign-up: link a new login to an invite or a staff record, or refuse it
------------------------------------------------------------------------------
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_email text := lower(trim(new.email));
  v_inv public.staff_invites%rowtype;
  v_emp public.employees%rowtype;
begin
  select * into v_inv from public.staff_invites where email = v_email and used_at is null;
  if found then
    insert into public.profiles (id, role, employee_id, full_name, email)
    values (new.id, v_inv.role, v_inv.employee_id, v_inv.full_name, v_email);
    update public.staff_invites set used_at = now() where id = v_inv.id;
    return new;
  end if;

  select * into v_emp from public.employees where email = v_email;
  if found and v_emp.status = 'active'
     and not exists (select 1 from public.profiles where employee_id = v_emp.id) then
    insert into public.profiles (id, role, employee_id, full_name, email, phone, locale)
    values (new.id, 'employee', v_emp.id, v_emp.full_name, v_email, v_emp.phone, v_emp.preferred_language);
    return new;
  end if;

  raise exception 'APP_EMAIL_NOT_REGISTERED'
    using hint = 'This email is not on a staff record. Ask HR to add it.';
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Only the owner can change a profile's role, link or active flag.
-- Anyone can change their own language.
create or replace function public.guard_profile_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  -- Server code (service role, migrations, our own security definer functions)
  -- is not limited here. Only signed-in users through the API are.
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if (new.role, new.employee_id, new.active, new.email, new.id)
     is distinct from (old.role, old.employee_id, old.active, old.email, old.id)
     and not public.staff_can('owner') then
    raise exception 'Only the owner can change roles or access';
  end if;
  if new.role = 'owner' and old.role <> 'owner' and not public.staff_can('owner') then
    raise exception 'Only the owner can make an owner';
  end if;
  return new;
end $$;

create trigger guard_profile_update before update on public.profiles
  for each row execute function public.guard_profile_update();

-- A staff member who has left cannot keep a working login.
create or replace function public.employee_left_disables_login() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'left' and old.status = 'active' then
    update public.profiles set active = false where employee_id = new.id and role = 'employee';
  elsif new.status = 'active' and old.status = 'left' then
    update public.profiles set active = true where employee_id = new.id and role = 'employee';
  end if;
  return new;
end $$;

create trigger employee_left_disables_login after update of status on public.employees
  for each row execute function public.employee_left_disables_login();

------------------------------------------------------------------------------
-- Change history trigger
------------------------------------------------------------------------------
create or replace function public.write_audit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.audit_log (table_name, row_id, action, old_row, new_row, actor)
  values (
    tg_table_name,
    coalesce((to_jsonb(new) ->> 'id'), (to_jsonb(old) ->> 'id'),
             concat_ws(':', to_jsonb(new) ->> 'employee_id', to_jsonb(new) ->> 'skill_id')),
    tg_op,
    case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end,
    case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end,
    auth.uid()
  );
  return coalesce(new, old);
end $$;

do $$
declare t text;
begin
  foreach t in array array['employees','profiles','staff_invites','employee_pay_terms',
    'employee_bank_accounts','employee_skills','warnings','documents']
  loop
    execute format('create trigger audit_%1$s after insert or update or delete on public.%1$I
                    for each row execute function public.write_audit()', t);
  end loop;
end $$;

create or replace function public.audit_log_is_append_only() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'The change history cannot be edited or deleted';
end $$;

create trigger audit_log_no_update before update or delete on public.audit_log
  for each row execute function public.audit_log_is_append_only();
create trigger audit_log_no_truncate before truncate on public.audit_log
  for each statement execute function public.audit_log_is_append_only();

------------------------------------------------------------------------------
-- Row level security
------------------------------------------------------------------------------
alter table public.job_roles enable row level security;
alter table public.employees enable row level security;
alter table public.profiles enable row level security;
alter table public.staff_invites enable row level security;
alter table public.employee_pay_terms enable row level security;
alter table public.employee_bank_accounts enable row level security;
alter table public.skills enable row level security;
alter table public.employee_skills enable row level security;
alter table public.warnings enable row level security;
alter table public.documents enable row level security;
alter table public.document_alerts_sent enable row level security;
alter table public.staff_imports enable row level security;
alter table public.push_tokens enable row level security;
alter table public.notifications enable row level security;
alter table public.audit_log enable row level security;

-- Anonymous visitors get nothing, now or in later migrations.
revoke all on all tables in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;

-- job_roles, skills: everyone signed in can read; owner and HR manage.
create policy job_roles_read on public.job_roles for select to authenticated using (true);
create policy job_roles_write on public.job_roles for all to authenticated
  using (public.staff_can('owner', 'hr')) with check (public.staff_can('owner', 'hr'));
create policy skills_read on public.skills for select to authenticated using (true);
create policy skills_write on public.skills for all to authenticated
  using (public.staff_can('owner', 'hr')) with check (public.staff_can('owner', 'hr'));

-- employees: office roles read all; an employee reads only their own record.
-- Owner and HR add and edit. Nobody deletes (mark as left instead).
create policy employees_read on public.employees for select to authenticated
  using (public.staff_can('owner', 'hr', 'operations', 'accountant') or id = public.my_employee_id());
create policy employees_insert on public.employees for insert to authenticated
  with check (public.staff_can('owner', 'hr'));
create policy employees_update on public.employees for update to authenticated
  using (public.staff_can('owner', 'hr')) with check (public.staff_can('owner', 'hr'));

-- profiles: you read your own; owner and HR read all; owner changes roles.
create policy profiles_read on public.profiles for select to authenticated
  using (id = auth.uid() or public.staff_can('owner', 'hr'));
create policy profiles_update_self on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());
create policy profiles_update_owner on public.profiles for update to authenticated
  using (public.staff_can('owner')) with check (public.staff_can('owner'));

-- staff_invites: owner only.
create policy staff_invites_owner on public.staff_invites for all to authenticated
  using (public.staff_can('owner')) with check (public.staff_can('owner'));

-- pay terms: owner, HR and accountant manage; employee reads own.
create policy pay_terms_read on public.employee_pay_terms for select to authenticated
  using (public.staff_can('owner', 'hr', 'accountant') or employee_id = public.my_employee_id());
create policy pay_terms_insert on public.employee_pay_terms for insert to authenticated
  with check (public.staff_can('owner', 'hr', 'accountant'));
create policy pay_terms_update on public.employee_pay_terms for update to authenticated
  using (public.staff_can('owner', 'hr', 'accountant')) with check (public.staff_can('owner', 'hr', 'accountant'));

-- bank accounts: owner and accountant read and edit; HR can add a new one
-- (without reading back); employee reads own.
create policy bank_read on public.employee_bank_accounts for select to authenticated
  using (public.staff_can('owner', 'accountant') or employee_id = public.my_employee_id());
create policy bank_insert on public.employee_bank_accounts for insert to authenticated
  with check (public.staff_can('owner', 'hr', 'accountant'));
create policy bank_update on public.employee_bank_accounts for update to authenticated
  using (public.staff_can('owner', 'accountant')) with check (public.staff_can('owner', 'accountant'));

-- skills of staff: office roles read; owner, HR, operations manage; employee reads own.
create policy emp_skills_read on public.employee_skills for select to authenticated
  using (public.staff_can('owner', 'hr', 'operations', 'accountant') or employee_id = public.my_employee_id());
create policy emp_skills_write on public.employee_skills for all to authenticated
  using (public.staff_can('owner', 'hr', 'operations')) with check (public.staff_can('owner', 'hr', 'operations'));

-- warnings: owner, HR, operations read; owner and HR write; employee reads own.
create policy warnings_read on public.warnings for select to authenticated
  using (public.staff_can('owner', 'hr', 'operations') or employee_id = public.my_employee_id());
create policy warnings_insert on public.warnings for insert to authenticated
  with check (public.staff_can('owner', 'hr'));
create policy warnings_update on public.warnings for update to authenticated
  using (public.staff_can('owner', 'hr')) with check (public.staff_can('owner', 'hr'));

-- documents: owner, HR, operations read (operations needs valid documents to
-- give duties); owner and HR write; employee reads own.
create policy documents_read on public.documents for select to authenticated
  using (public.staff_can('owner', 'hr', 'operations') or employee_id = public.my_employee_id());
create policy documents_insert on public.documents for insert to authenticated
  with check (public.staff_can('owner', 'hr'));
create policy documents_update on public.documents for update to authenticated
  using (public.staff_can('owner', 'hr')) with check (public.staff_can('owner', 'hr'));
create policy documents_delete on public.documents for delete to authenticated
  using (public.staff_can('owner', 'hr'));

create policy alerts_sent_read on public.document_alerts_sent for select to authenticated
  using (public.staff_can('owner', 'hr'));

create policy staff_imports_rw on public.staff_imports for all to authenticated
  using (public.staff_can('owner', 'hr')) with check (public.staff_can('owner', 'hr'));

create policy push_tokens_own on public.push_tokens for all to authenticated
  using (profile_id = auth.uid()) with check (profile_id = auth.uid());

create policy notifications_own_read on public.notifications for select to authenticated
  using (profile_id = auth.uid());
create policy notifications_own_mark_read on public.notifications for update to authenticated
  using (profile_id = auth.uid()) with check (profile_id = auth.uid());

create policy audit_log_owner_read on public.audit_log for select to authenticated
  using (public.staff_can('owner'));

-- Belt and braces: nobody but the database owner may change the history.
revoke insert, update, delete, truncate on public.audit_log from authenticated, anon;
revoke update, delete, truncate on public.audit_log from service_role;
-- Notifications are created by server functions only.
revoke insert, delete on public.notifications from authenticated;
-- Only the read time of a notification can be changed by its reader.
revoke update on public.notifications from authenticated;
grant update (read_at) on public.notifications to authenticated;
revoke delete on public.employees from authenticated;

------------------------------------------------------------------------------
-- Document expiry
------------------------------------------------------------------------------
create or replace function public.dubai_today() returns date
language sql stable set search_path = '' as $$
  select (now() at time zone 'Asia/Dubai')::date
$$;

-- Documents with days left and their alert band. Uses the caller's access rules.
create view public.document_expiry
with (security_invoker = true) as
select
  d.id,
  d.employee_id,
  e.staff_no,
  e.full_name,
  e.status as employee_status,
  d.doc_type,
  d.number,
  d.expires_on,
  (d.expires_on - public.dubai_today()) as days_left,
  case
    when d.expires_on < public.dubai_today() then 'expired'
    when d.expires_on - public.dubai_today() <= 7 then '7'
    when d.expires_on - public.dubai_today() <= 30 then '30'
    when d.expires_on - public.dubai_today() <= 60 then '60'
    when d.expires_on - public.dubai_today() <= 90 then '90'
    else 'ok'
  end as band
from public.documents d
join public.employees e on e.id = d.employee_id;

grant select on public.document_expiry to authenticated;

-- Daily job: create alerts at 90, 60, 30 and 7 days for owner, HR and the
-- employee. Each band is sent once per document and expiry date.
create or replace function public.queue_document_alerts(p_today date default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_today date := coalesce(p_today, public.dubai_today());
  v_count integer := 0;
  r record;
  v_label text;
begin
  for r in
    select d.id, d.doc_type, d.expires_on, d.employee_id, e.full_name,
           (select min(b) from unnest(array[7, 30, 60, 90]) b where b >= d.expires_on - v_today) as band
    from public.documents d
    join public.employees e on e.id = d.employee_id and e.status = 'active'
    where d.expires_on >= v_today and d.expires_on - v_today <= 90
  loop
    insert into public.document_alerts_sent (document_id, expires_on, days_before)
    values (r.id, r.expires_on, r.band)
    on conflict do nothing;
    if not found then
      continue;
    end if;
    v_count := v_count + 1;
    v_label := initcap(replace(r.doc_type::text, '_', ' '));
    insert into public.notifications (profile_id, kind, title, body, payload)
    select p.id, 'document_expiry',
           v_label || ' expires on ' || to_char(r.expires_on, 'FMDD Mon YYYY'),
           case when p.employee_id = r.employee_id
                then 'Please renew it. Your ' || lower(v_label) || ' expires in ' || (r.expires_on - v_today) || ' days.'
                else r.full_name || '''s ' || lower(v_label) || ' expires in ' || (r.expires_on - v_today) || ' days.' end,
           jsonb_build_object('document_id', r.id, 'employee_id', r.employee_id, 'days_before', r.band)
    from public.profiles p
    where p.active and (p.role in ('owner', 'hr') or p.employee_id = r.employee_id);
  end loop;
  return v_count;
end $$;

revoke all on function public.queue_document_alerts(date) from public, authenticated, anon;

-- Run it every day at 06:00 Dubai (02:00 UTC) where pg_cron is available (Supabase has it).
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron with schema pg_catalog;
    perform cron.schedule('document-expiry-alerts', '0 2 * * *', 'select public.queue_document_alerts()');
  end if;
exception when others then
  raise notice 'pg_cron not set up (%). Schedule public.queue_document_alerts() daily by hand.', sqlerrm;
end $$;

------------------------------------------------------------------------------
-- Excel import (all rows or none)
------------------------------------------------------------------------------
create or replace function public.import_staff(p_rows jsonb, p_file_name text default null) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  r jsonb;
  i integer := 0;
  v_errors jsonb := '[]';
  v_job uuid;
  v_emp uuid;
  v_doc record;
begin
  if not public.staff_can('owner', 'hr') then
    raise exception 'Only the owner or HR can import staff';
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'No rows to import';
  end if;

  -- First pass: check everything the database knows about.
  for r in select * from jsonb_array_elements(p_rows) loop
    i := i + 1;
    if exists (select 1 from public.employees where staff_no = (r ->> 'staff_no')::integer) then
      v_errors := v_errors || jsonb_build_object('row', i, 'message', 'Staff no ' || (r ->> 'staff_no') || ' already exists');
    end if;
    if r ? 'email' and exists (select 1 from public.employees where email = lower(r ->> 'email')) then
      v_errors := v_errors || jsonb_build_object('row', i, 'message', 'Email ' || (r ->> 'email') || ' is already on another staff record');
    end if;
    if not exists (select 1 from public.job_roles where lower(name) = lower(trim(r ->> 'job'))) then
      v_errors := v_errors || jsonb_build_object('row', i, 'message', 'Job "' || (r ->> 'job') || '" is not in the list of jobs');
    end if;
  end loop;

  if jsonb_array_length(v_errors) > 0 then
    insert into public.staff_imports (file_name, row_count, ok_count, errors)
    values (p_file_name, jsonb_array_length(p_rows), 0, v_errors);
    return jsonb_build_object('imported', 0, 'errors', v_errors);
  end if;

  -- Second pass: insert.
  for r in select * from jsonb_array_elements(p_rows) loop
    select id into v_job from public.job_roles where lower(name) = lower(trim(r ->> 'job'));
    insert into public.employees (staff_no, full_name, email, phone, nationality, date_of_birth, job_role_id, joined_on)
    values ((r ->> 'staff_no')::integer, trim(r ->> 'full_name'), nullif(lower(r ->> 'email'), ''), r ->> 'phone',
            r ->> 'nationality', (r ->> 'date_of_birth')::date, v_job, (r ->> 'joined_on')::date)
    returning id into v_emp;

    insert into public.employee_pay_terms (employee_id, valid_from, basic_fils, allowances_fils)
    values (v_emp, (r ->> 'joined_on')::date, (r ->> 'basic_fils')::bigint, coalesce((r ->> 'allowances_fils')::bigint, 0));

    if r ? 'pay_method' and r ? 'iban_or_card_no' then
      insert into public.employee_bank_accounts (employee_id, method, bank_routing_code, iban_or_card_no, valid_from)
      values (v_emp, (r ->> 'pay_method')::public.pay_method, r ->> 'bank_routing_code', r ->> 'iban_or_card_no',
              (r ->> 'joined_on')::date);
    end if;

    for v_doc in
      select * from (values
        ('passport'::public.doc_type, r ->> 'passport_no', r ->> 'passport_expiry'),
        ('visa_work_permit', null, r ->> 'visa_expiry'),
        ('emirates_id', r ->> 'emirates_id_no', r ->> 'emirates_id_expiry'),
        ('medical_insurance', null, r ->> 'insurance_expiry'),
        ('health_card', null, r ->> 'health_card_expiry')
      ) as t(doc_type, number, expires_on)
      where expires_on is not null
    loop
      insert into public.documents (employee_id, doc_type, number, expires_on)
      values (v_emp, v_doc.doc_type, v_doc.number, v_doc.expires_on::date);
    end loop;
  end loop;

  insert into public.staff_imports (file_name, row_count, ok_count, errors)
  values (p_file_name, jsonb_array_length(p_rows), jsonb_array_length(p_rows), '[]');
  return jsonb_build_object('imported', jsonb_array_length(p_rows), 'errors', '[]'::jsonb);
end $$;

revoke all on function public.import_staff(jsonb, text) from public, anon;
grant execute on function public.import_staff(jsonb, text) to authenticated;

------------------------------------------------------------------------------
-- Private file storage for ID scans (short-lived signed links only)
------------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('staff-documents', 'staff-documents', false)
on conflict (id) do nothing;

-- Files are stored as <employee_id>/<file name>.
create policy staff_docs_read on storage.objects for select to authenticated
  using (bucket_id = 'staff-documents' and (
    public.staff_can('owner', 'hr', 'operations')
    or (storage.foldername(name))[1] = public.my_employee_id()::text));
create policy staff_docs_write on storage.objects for insert to authenticated
  with check (bucket_id = 'staff-documents' and public.staff_can('owner', 'hr'));
create policy staff_docs_update on storage.objects for update to authenticated
  using (bucket_id = 'staff-documents' and public.staff_can('owner', 'hr'));
create policy staff_docs_delete on storage.objects for delete to authenticated
  using (bucket_id = 'staff-documents' and public.staff_can('owner', 'hr'));

------------------------------------------------------------------------------
-- Starting lists (editable later)
------------------------------------------------------------------------------
insert into public.job_roles (name) values
  ('Housekeeping'), ('Steward'), ('Waiter'), ('Front desk'), ('Driver'), ('Supervisor')
on conflict do nothing;

insert into public.skills (name, kind) values
  ('Villas', 'skill'), ('Rooms', 'skill'), ('Laundry', 'skill'), ('Banquets', 'skill'),
  ('Night shift', 'skill'), ('Driving licence', 'skill'),
  ('Arabic', 'language'), ('English', 'language'), ('Hindi', 'language'), ('Urdu', 'language'),
  ('Nepali', 'language'), ('Tagalog', 'language')
on conflict do nothing;
