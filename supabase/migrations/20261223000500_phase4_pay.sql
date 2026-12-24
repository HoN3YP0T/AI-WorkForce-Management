-- Phase 4 (Pay), part 1: holidays, Ramadan, payroll tables, the new pay rules
-- and the pay module itself (pay_compute + pay_inputs).
--
-- Money is whole fils (bigint). Time zone Asia/Dubai. A night shift belongs to
-- the date it starts. Every pay figure comes from pay_compute, one pure
-- function, so the payroll, the staff estimate and the payslip always agree.

------------------------------------------------------------------------------
-- Calendar settings
------------------------------------------------------------------------------
create table public.public_holidays (
  id uuid primary key default gen_random_uuid(),
  on_date date not null unique,
  name text not null check (length(trim(name)) >= 2),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.ramadan_periods (
  id uuid primary key default gen_random_uuid(),
  starts_on date not null unique,
  ends_on date not null,
  daily_hours numeric(4, 2) not null default 6 check (daily_hours > 0 and daily_hours <= 12),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_on >= starts_on and ends_on - starts_on <= 31)
);

------------------------------------------------------------------------------
-- Payroll
------------------------------------------------------------------------------
create type public.payroll_status as enum ('draft', 'paid');

create table public.payroll_runs (
  id uuid primary key default gen_random_uuid(),
  pay_month date not null unique check (extract(day from pay_month) = 1),
  status public.payroll_status not null default 'draft',
  calculated_at timestamptz,
  calculated_by uuid references public.profiles (id),
  locked_at timestamptz,                 -- set when marked as paid; the month is closed from then on
  closed_by uuid references public.profiles (id),
  paid_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status = 'paid') = (locked_at is not null))
);

-- Written only by the pay functions. Frozen once the run is paid.
create table public.payroll_lines (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.payroll_runs (id),
  employee_id uuid not null references public.employees (id),
  basic_fils bigint not null,            -- earned this month (after days not paid)
  allowances_fils bigint not null,
  ot_minutes integer not null default 0,
  ot_fils bigint not null default 0,
  rest_day_fils bigint not null default 0,   -- rest days and public holidays worked
  adjustments_fils bigint not null default 0,
  unpaid_days numeric(5, 1) not null default 0,
  repayment_fils bigint not null default 0,
  fines_fils bigint not null default 0,
  other_deductions_fils bigint not null default 0,
  gross_fils bigint not null,
  net_fils bigint not null,
  wps_pct numeric(5, 1),
  take_limit_fils bigint check (take_limit_fils is null or take_limit_fils >= 0),  -- set by the office ("Change to 266")
  take_limit_note text,
  carry_repayment_fils bigint not null default 0,  -- not taken this month, taken next month
  carry_fines_fils bigint not null default 0,
  status text not null default 'ready' check (status in ('ready', 'to_fix')),
  issues jsonb not null default '[]',
  detail jsonb not null default '{}',    -- the full pay_compute result, for the payslip
  calc_version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (run_id, employee_id)
);
create index payroll_lines_employee_idx on public.payroll_lines (employee_id);

-- Corrections found after a month is closed. They go into the next open month.
create table public.payroll_adjustments (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id),
  for_month date not null check (extract(day from for_month) = 1),
  apply_in_month date not null check (extract(day from apply_in_month) = 1),
  amount_fils bigint not null check (amount_fils <> 0),
  reason text not null check (length(trim(reason)) >= 5),
  created_by uuid references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now(),
  check (apply_in_month > for_month)
);
create index payroll_adjustments_month_idx on public.payroll_adjustments (employee_id, apply_in_month);

-- One payslip per paid line. The payslip is the frozen line; it is shown in the
-- app and printed from the website (PDF file kept for later).
create table public.payslips (
  id uuid primary key default gen_random_uuid(),
  payroll_line_id uuid not null unique references public.payroll_lines (id),
  employee_id uuid not null references public.employees (id),
  pay_month date not null,
  pdf_path text,
  sent_at timestamptz not null default now(),
  seen_at timestamptz,
  created_at timestamptz not null default now()
);
create index payslips_employee_idx on public.payslips (employee_id, pay_month);

do $$
declare t text;
begin
  foreach t in array array['public_holidays', 'ramadan_periods', 'payroll_runs', 'payroll_lines'] loop
    execute format('create trigger touch_%1$s before update on public.%1$I
                    for each row execute function public.touch_updated_at()', t);
  end loop;
  foreach t in array array['public_holidays', 'ramadan_periods', 'payroll_runs', 'payroll_lines', 'payroll_adjustments', 'payslips'] loop
    execute format('create trigger audit_%1$s after insert or update or delete on public.%1$I
                    for each row execute function public.write_audit()', t);
  end loop;
end $$;

create trigger payroll_adjustments_no_change before update or delete on public.payroll_adjustments
  for each row execute function public.audit_log_is_append_only();
create trigger payroll_adjustments_no_truncate before truncate on public.payroll_adjustments
  for each statement execute function public.audit_log_is_append_only();

-- A paid month is locked: its run and lines can no longer change or go.
create or replace function public.payroll_locked() returns trigger
language plpgsql set search_path = '' as $$
declare v_paid boolean;
begin
  if tg_table_name = 'payroll_runs' then
    v_paid := old.status = 'paid';
  else
    select r.status = 'paid' into v_paid from public.payroll_runs r where r.id = old.run_id;
  end if;
  if coalesce(v_paid, false) then
    raise exception 'APP_LOCKED: This month is paid and closed. Add a correction to the next month instead.';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create trigger payroll_runs_locked before update or delete on public.payroll_runs
  for each row execute function public.payroll_locked();
create trigger payroll_lines_locked before update or delete on public.payroll_lines
  for each row execute function public.payroll_locked();

------------------------------------------------------------------------------
-- New pay rules (dated, editable in Settings). A labour adviser must
-- confirm them before real salaries are paid.
------------------------------------------------------------------------------
insert into public.pay_rules (key, value, valid_from, set_by, note) values
  ('absence',             '{"day_wage_share": 1}',                         '2026-01-01', null, 'A day absent without approved leave, or on unpaid leave, takes off a day''s wage'),
  ('sick_leave_pay',      '{"full_days": 15, "half_days": 30, "count": "calendar_year"}', '2026-01-01', null, 'First 15 days full pay, next 30 half pay, the rest unpaid'),
  ('public_holiday_work', '{"extra_pct": 50, "or_day_off": true}',         '2026-01-01', null, 'Another day off, or normal pay + 50%'),
  ('ramadan_hours',       '{"shorter_by_hours": 2}',                       '2026-01-01', null, 'Working day 2 hours shorter in Ramadan'),
  ('joining_month',       '{"method": "days_employed", "day_wage_days": 30}', '2026-01-01', null, 'Pay for the days employed, a day''s wage each'),
  ('take_back_order',     '{"first_cut": "repayment", "then": "fine", "rest": "next_month"}', '2026-01-01', null, 'When limits clash, WPS 85% wins; repayment cut first')
on conflict (key, valid_from) do nothing;

------------------------------------------------------------------------------
-- Small helpers
------------------------------------------------------------------------------
create or replace function public.month_end(p_month date) returns date
language sql immutable set search_path = '' as $$
  select (date_trunc('month', p_month) + interval '1 month - 1 day')::date
$$;

create or replace function public.month_name(p_month date) returns text
language sql immutable set search_path = '' as $$
  select trim(to_char(p_month, 'Month'))
$$;

-- Minutes of [p_from, p_to) that fall in the night window (22:00 to 04:00, Dubai).
create or replace function public.night_minutes(p_from timestamptz, p_to timestamptz, p_start time, p_end time) returns integer
language sql immutable set search_path = '' as $$
  select coalesce(sum(greatest(0, extract(epoch from (least(p_to, w.w_end) - greatest(p_from, w.w_start))) / 60)), 0)::integer
  from generate_series(((p_from at time zone 'Asia/Dubai')::date - 1)::timestamp,
                       ((p_to at time zone 'Asia/Dubai')::date)::timestamp, interval '1 day') g(d),
  lateral (select public.dubai_at(g.d::date, p_start) as w_start,
                  public.dubai_at(g.d::date + case when p_end <= p_start then 1 else 0 end, p_end) as w_end) w
  where p_to > p_from
$$;

create or replace function public.month_is_paid(p_on date) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.payroll_runs r where r.pay_month = date_trunc('month', p_on)::date and r.status = 'paid')
$$;

-- The first month that is not yet paid, from a month on.
create or replace function public.next_open_month(p_from date) returns date
language sql stable security definer set search_path = '' as $$
  select min(m)::date from generate_series(date_trunc('month', p_from), date_trunc('month', p_from) + interval '36 months', interval '1 month') m
  where not exists (select 1 from public.payroll_runs r where r.pay_month = m::date and r.status = 'paid')
$$;

------------------------------------------------------------------------------
-- The pay module. Pure: same inputs, same answer. All amounts in fils.
--
-- Inputs (jsonb): basic, allowances, month_days, employed_days, unpaid_days,
-- half_paid_days, ot_minutes, ot_night_minutes, rest_minutes, holiday_minutes,
-- adjustments, repayment_due, fines_due, take_limit (null = none), and rules:
-- hourly_days, hourly_hours, ot_day_pct, ot_night_pct, rest_pct, holiday_pct,
-- day_wage_days, repay_max_pct, total_max_pct, wps_min_pct.
--
-- Spec test case: basic 1,440, allowances 460, 8 overtime hours at +25%,
-- repayment 200 -> hourly 6.00, overtime 60, gross 1,960, net 1,760.
------------------------------------------------------------------------------
create or replace function public.pay_compute(p jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  r jsonb := coalesce(p -> 'rules', '{}');
  v_basic bigint := coalesce((p ->> 'basic')::bigint, 0);
  v_allow bigint := coalesce((p ->> 'allowances')::bigint, 0);
  v_month_days integer := coalesce((p ->> 'month_days')::integer, 30);
  v_employed integer := coalesce((p ->> 'employed_days')::integer, v_month_days);
  v_unpaid numeric := coalesce((p ->> 'unpaid_days')::numeric, 0);
  v_half numeric := coalesce((p ->> 'half_paid_days')::numeric, 0);
  v_ot integer := coalesce((p ->> 'ot_minutes')::integer, 0);
  v_ot_night integer := least(coalesce((p ->> 'ot_night_minutes')::integer, 0), coalesce((p ->> 'ot_minutes')::integer, 0));
  v_rest integer := coalesce((p ->> 'rest_minutes')::integer, 0);
  v_holiday integer := coalesce((p ->> 'holiday_minutes')::integer, 0);
  v_adj bigint := coalesce((p ->> 'adjustments')::bigint, 0);
  v_repay_due bigint := greatest(0, coalesce((p ->> 'repayment_due')::bigint, 0));
  v_fines_due bigint := greatest(0, coalesce((p ->> 'fines_due')::bigint, 0));
  v_limit bigint := (p ->> 'take_limit')::bigint;
  v_hourly_days integer := coalesce((r ->> 'hourly_days')::integer, 30);
  v_hourly_hours integer := coalesce((r ->> 'hourly_hours')::integer, 8);
  v_day_days integer := coalesce((r ->> 'day_wage_days')::integer, 30);
  v_hourly numeric;           -- fils an hour, exact
  v_day_basic numeric; v_day_allow numeric;
  v_earn_basic bigint; v_earn_allow bigint;
  v_lost_basic bigint; v_lost_allow bigint; v_lost_days numeric;
  v_ot_fils bigint; v_ot_day_fils bigint; v_ot_night_fils bigint; v_rest_fils bigint; v_holiday_fils bigint;
  v_gross bigint;
  v_max_repay bigint; v_max_total bigint; v_max_wps bigint; v_allowed bigint;
  v_repay bigint; v_fines bigint; v_taken bigint; v_due bigint;
  v_suggest bigint;
  v_net bigint;
  v_issues jsonb := '[]';
begin
  v_hourly := v_basic::numeric / (v_hourly_days * v_hourly_hours);
  v_day_basic := v_basic::numeric / v_day_days;
  v_day_allow := v_allow::numeric / v_day_days;

  -- Joining or leaving in the month: the days employed, a day's wage each.
  if v_employed >= v_month_days then
    v_earn_basic := v_basic; v_earn_allow := v_allow;
  else
    v_earn_basic := least(v_basic, round(v_day_basic * v_employed)::bigint);
    v_earn_allow := least(v_allow, round(v_day_allow * v_employed)::bigint);
  end if;

  -- Days not paid (absent, unpaid leave, sick beyond the paid days); half-paid sick days.
  v_lost_days := v_unpaid + v_half / 2;
  v_lost_basic := least(v_earn_basic, round(v_day_basic * v_lost_days)::bigint);
  v_lost_allow := least(v_earn_allow, round(v_day_allow * v_lost_days)::bigint);
  v_earn_basic := v_earn_basic - v_lost_basic;
  v_earn_allow := v_earn_allow - v_lost_allow;

  -- Overtime: basic hourly rate + 25%, + 50% at night. Rest days and public holidays: normal pay + 50%.
  v_ot_day_fils := round(v_hourly * (v_ot - v_ot_night) / 60 * (100 + coalesce((r ->> 'ot_day_pct')::numeric, 25)) / 100)::bigint;
  v_ot_night_fils := round(v_hourly * v_ot_night / 60 * (100 + coalesce((r ->> 'ot_night_pct')::numeric, 50)) / 100)::bigint;
  v_ot_fils := v_ot_day_fils + v_ot_night_fils;
  v_rest_fils := round(v_hourly * v_rest / 60 * (100 + coalesce((r ->> 'rest_pct')::numeric, 50)) / 100)::bigint;
  v_holiday_fils := round(v_hourly * v_holiday / 60 * (100 + coalesce((r ->> 'holiday_pct')::numeric, 50)) / 100)::bigint;

  v_gross := greatest(0, v_earn_basic + v_earn_allow + v_ot_fils + v_rest_fils + v_holiday_fils + v_adj);

  -- Limits on what is taken back. None of these can be overridden.
  v_max_repay := floor(v_gross * coalesce((r ->> 'repay_max_pct')::numeric, 15) / 100)::bigint;
  v_max_total := floor(v_gross * coalesce((r ->> 'total_max_pct')::numeric, 50) / 100)::bigint;
  v_max_wps := v_gross - ceil(v_gross * coalesce((r ->> 'wps_min_pct')::numeric, 85) / 100)::bigint;
  v_allowed := greatest(0, least(v_max_total, v_max_wps));

  v_due := v_repay_due + v_fines_due;
  v_taken := case when v_limit is null then v_due else least(v_due, v_limit) end;
  -- When less is taken, the repayment is cut first, then the fine.
  v_fines := least(v_fines_due, v_taken);
  v_repay := v_taken - v_fines;

  -- The most that can be taken this month without breaking a limit.
  v_suggest := least(v_allowed, least(v_repay_due, v_max_repay) + v_fines_due);
  v_suggest := least(v_suggest, v_due);
  if v_taken > v_allowed or v_repay > v_max_repay then
    v_issues := v_issues || jsonb_build_array(jsonb_build_object(
      'kind', 'too_much_taken',
      'pct', case when v_gross > 0 then floor((v_gross - v_taken) * 100.0 / v_gross) else 0 end,
      'wps_min_pct', coalesce((r ->> 'wps_min_pct')::numeric, 85),
      'max_fils', v_suggest));
  end if;

  v_net := v_gross - v_taken;

  return jsonb_build_object(
    'hourly_fils', round(v_hourly, 2),
    'ot_rate_fils', round(v_hourly * (100 + coalesce((r ->> 'ot_day_pct')::numeric, 25)) / 100, 2),
    'basic_fils', v_earn_basic,
    'allowances_fils', v_earn_allow,
    'unpaid_days', v_lost_days,
    'unpaid_fils', v_lost_basic + v_lost_allow,
    'not_employed_fils', (v_basic + v_allow) - (v_earn_basic + v_lost_basic) - (v_earn_allow + v_lost_allow),
    'full_basic_fils', v_basic,
    'full_allowances_fils', v_allow,
    'ot_minutes', v_ot,
    'ot_night_minutes', v_ot_night,
    'ot_fils', v_ot_fils,
    'rest_minutes', v_rest,
    'rest_fils', v_rest_fils,
    'holiday_minutes', v_holiday,
    'holiday_fils', v_holiday_fils,
    'adjustments_fils', v_adj,
    'gross_fils', v_gross,
    'repayment_due_fils', v_repay_due,
    'fines_due_fils', v_fines_due,
    'repayment_fils', v_repay,
    'fines_fils', v_fines,
    'taken_fils', v_taken,
    'carry_repayment_fils', v_repay_due - v_repay,
    'carry_fines_fils', v_fines_due - v_fines,
    'max_take_fils', v_suggest,
    'net_fils', v_net,
    'wps_pct', case when v_gross > 0 then round(v_net * 100.0 / v_gross, 1) end,
    'issues', v_issues,
    'status', case when jsonb_array_length(v_issues) > 0 then 'to_fix' else 'ready' end);
end $$;

-- The rules for a month, in the shape pay_compute takes. Read on the last day of the month.
create or replace function public.pay_rules_for(p_month date) returns jsonb
language sql stable security definer set search_path = '' as $$
  with d as (select public.month_end(p_month) as d)
  select jsonb_build_object(
    'hourly_days', coalesce((public.rule('hourly_rate_basis', d.d) ->> 'days')::integer, 30),
    'hourly_hours', coalesce((public.rule('hourly_rate_basis', d.d) ->> 'hours')::integer, 8),
    'ot_day_pct', coalesce((public.rule('overtime_pay', d.d) ->> 'day_pct')::numeric, 25),
    'ot_night_pct', coalesce((public.rule('overtime_pay', d.d) ->> 'night_pct')::numeric, 50),
    'night_start', coalesce(public.rule('overtime_pay', d.d) ->> 'night_start', '22:00'),
    'night_end', coalesce(public.rule('overtime_pay', d.d) ->> 'night_end', '04:00'),
    'rest_pct', coalesce((public.rule('rest_day_work', d.d) ->> 'extra_pct')::numeric, 50),
    'holiday_pct', coalesce((public.rule('public_holiday_work', d.d) ->> 'extra_pct')::numeric, 50),
    'day_wage_days', coalesce((public.rule('fines_basis', d.d) ->> 'days_in_month')::integer, 30),
    'repay_max_pct', coalesce((public.rule('advance_repayment_max_pct', d.d) ->> 'pct')::numeric, 15),
    'total_max_pct', coalesce((public.rule('total_deductions_max_pct', d.d) ->> 'pct')::numeric, 50),
    'wps_min_pct', coalesce((public.rule('wps_min_pct', d.d) ->> 'pct')::numeric, 85),
    'normal_day_hours', coalesce((public.rule('normal_hours', d.d) ->> 'day')::numeric, 8),
    'ramadan_shorter_by', coalesce((public.rule('ramadan_hours', d.d) ->> 'shorter_by_hours')::numeric, 2),
    'sick_full_days', coalesce((public.rule('sick_leave_pay', d.d) ->> 'full_days')::integer, 15),
    'sick_half_days', coalesce((public.rule('sick_leave_pay', d.d) ->> 'half_days')::integer, 30),
    'absence_share', coalesce((public.rule('absence', d.d) ->> 'day_wage_share')::numeric, 1))
  from d
$$;

-- Normal working minutes on a date (shorter in Ramadan).
create or replace function public.normal_day_minutes(p_date date, p_rules jsonb) returns integer
language sql stable security definer set search_path = '' as $$
  select (coalesce(
    (select rp.daily_hours from public.ramadan_periods rp where p_date between rp.starts_on and rp.ends_on order by rp.starts_on desc limit 1),
    (p_rules ->> 'normal_day_hours')::numeric) * 60)::integer
$$;

------------------------------------------------------------------------------
-- What goes into one person's pay for a month, read from the records.
-- p_until: count attendance only up to this date (the staff estimate "so far").
------------------------------------------------------------------------------
create or replace function public.pay_inputs(p_employee uuid, p_month date, p_take_limit bigint default null, p_until date default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_end date := public.month_end(p_month);
  v_until date := least(coalesce(p_until, public.month_end(p_month)), public.month_end(p_month));
  e public.employees%rowtype;
  t public.employee_pay_terms%rowtype;
  v_rules jsonb := public.pay_rules_for(p_month);
  v_from date; v_to date;
  v_employed integer := 0;
  v_unpaid numeric := 0; v_half numeric := 0;
  v_absent integer := 0; v_unpaid_leave integer := 0; v_sick_full integer := 0; v_sick_half integer := 0; v_sick_unpaid integer := 0;
  v_ot integer := 0; v_ot_night integer := 0; v_rest integer := 0; v_holiday integer := 0;
  v_days_worked integer := 0;
  v_repay bigint := 0; v_fines bigint := 0; v_adj bigint := 0;
  v_carry_repay bigint := 0; v_carry_fines bigint := 0;
  v_owed bigint;
  v_sick_before integer;
  d record; lv record;
  v_n integer;
begin
  select * into e from public.employees where id = p_employee;
  if not found then
    return null;
  end if;
  select * into t from public.employee_pay_terms pt
  where pt.employee_id = p_employee and pt.valid_from <= v_end and (pt.valid_to is null or pt.valid_to >= v_month)
  order by pt.valid_from desc limit 1;

  v_from := greatest(v_month, e.joined_on);
  v_to := least(v_end, coalesce(e.left_on, v_end));
  v_employed := greatest(0, v_to - v_from + 1);

  -- Approved leave in the month: unpaid days, and sick days by how many came before in the year.
  select count(*) into v_sick_before
  from public.leave_requests l, generate_series(l.start_date, l.end_date, interval '1 day') g(day)
  where l.employee_id = p_employee and l.status = 'approved' and l.leave_type = 'sick'
    and g.day::date >= date_trunc('year', v_month)::date and g.day::date < v_month;

  for lv in
    select g.day::date as day, l.leave_type, lt.paid
    from public.leave_requests l
    join public.leave_types lt on lt.code = l.leave_type
    cross join generate_series(greatest(l.start_date, v_from), least(l.end_date, v_to), interval '1 day') g(day)
    where l.employee_id = p_employee and l.status = 'approved' and l.start_date <= v_to and l.end_date >= v_from
    order by g.day
  loop
    if lv.leave_type = 'sick' then
      v_sick_before := v_sick_before + 1;
      if v_sick_before <= (v_rules ->> 'sick_full_days')::integer then
        v_sick_full := v_sick_full + 1;
      elsif v_sick_before <= (v_rules ->> 'sick_full_days')::integer + (v_rules ->> 'sick_half_days')::integer then
        v_sick_half := v_sick_half + 1;
      else
        v_sick_unpaid := v_sick_unpaid + 1;
      end if;
    elsif not lv.paid then
      v_unpaid_leave := v_unpaid_leave + 1;
    end if;
  end loop;

  -- Attendance, day by day. A night shift belongs to the day it starts.
  for d in
    select du.work_date,
      sum(coalesce(ar.worked_minutes, 0))::integer as worked,
      bool_or(du.is_rest_day_work) as rest_day,
      bool_or(ar.clock_in_at is not null) as came,
      bool_and(ar.clock_in_at is null and ar.state in ('absent', 'not_arrived') and du.ends_at < now()) as missed,
      max(ar.clock_out_at) as last_out
    from public.duties du
    left join public.attendance_records ar on ar.duty_id = du.id
    where du.employee_id = p_employee and du.status in ('sent', 'seen')
      and du.work_date between v_from and least(v_to, v_until)
    group by du.work_date
  loop
    if d.came then
      v_days_worked := v_days_worked + 1;
      if exists (select 1 from public.public_holidays h where h.on_date = d.work_date) then
        v_holiday := v_holiday + d.worked;
      elsif d.rest_day then
        v_rest := v_rest + d.worked;
      else
        v_n := greatest(0, d.worked - public.normal_day_minutes(d.work_date, v_rules));
        if v_n > 0 then
          v_ot := v_ot + v_n;
          if d.last_out is not null then
            v_ot_night := v_ot_night + least(v_n, public.night_minutes(d.last_out - make_interval(mins => v_n), d.last_out,
              (v_rules ->> 'night_start')::time, (v_rules ->> 'night_end')::time));
          end if;
        end if;
      end if;
    elsif coalesce(d.missed, false)
      and not exists (select 1 from public.leave_requests l where l.employee_id = p_employee and l.status = 'approved'
                      and d.work_date between l.start_date and l.end_date) then
      v_absent := v_absent + 1;
    end if;
  end loop;

  v_unpaid := v_unpaid_leave + v_sick_unpaid + v_absent * (v_rules ->> 'absence_share')::numeric;
  v_half := v_sick_half;

  -- What is taken back: this month's repayment plan, fines given this month,
  -- and what last month could not take. Never more than is owed.
  select coalesce(sum(rs.amount_fils), 0) into v_repay from public.repayment_schedule rs
  where rs.employee_id = p_employee and rs.pay_month = v_month and rs.replaced_at is null;
  select coalesce(sum(f.amount_fils), 0) into v_fines from public.fines f
  where f.employee_id = p_employee and f.on_date between v_month and v_end;
  select coalesce(pl.carry_repayment_fils, 0), coalesce(pl.carry_fines_fils, 0) into v_carry_repay, v_carry_fines
  from public.payroll_lines pl join public.payroll_runs r on r.id = pl.run_id
  where pl.employee_id = p_employee and r.status = 'paid' and r.pay_month < v_month
  order by r.pay_month desc limit 1;
  v_repay := v_repay + coalesce(v_carry_repay, 0);
  v_fines := v_fines + coalesce(v_carry_fines, 0);
  v_owed := greatest(0, public.owed_fils(p_employee));
  v_fines := least(v_fines, v_owed);
  v_repay := least(v_repay, v_owed - v_fines);

  select coalesce(sum(a.amount_fils), 0) into v_adj from public.payroll_adjustments a
  where a.employee_id = p_employee and a.apply_in_month = v_month;

  return jsonb_build_object(
    'employee_id', p_employee,
    'pay_month', v_month,
    'has_terms', t.id is not null,
    'basic', coalesce(t.basic_fils, 0),
    'allowances', coalesce(t.allowances_fils, 0),
    'month_days', v_end - v_month + 1,
    'employed_days', v_employed,
    'unpaid_days', v_unpaid,
    'half_paid_days', v_half,
    'absent_days', v_absent,
    'unpaid_leave_days', v_unpaid_leave,
    'sick_full_days', v_sick_full,
    'sick_half_days', v_sick_half,
    'sick_unpaid_days', v_sick_unpaid,
    'days_worked', v_days_worked,
    'ot_minutes', v_ot,
    'ot_night_minutes', v_ot_night,
    'rest_minutes', v_rest,
    'holiday_minutes', v_holiday,
    'adjustments', v_adj,
    'repayment_due', v_repay,
    'fines_due', v_fines,
    'take_limit', p_take_limit,
    'rules', v_rules);
end $$;

-- Inputs and result together, for one person and month.
create or replace function public.pay_for(p_employee uuid, p_month date, p_take_limit bigint default null, p_until date default null)
returns jsonb
language sql stable security definer set search_path = '' as $$
  with i as (select public.pay_inputs(p_employee, p_month, p_take_limit, p_until) as i)
  select case when i.i is null then null
    else jsonb_build_object('inputs', i.i - 'rules', 'result', public.pay_compute(i.i)) end
  from i
$$;
