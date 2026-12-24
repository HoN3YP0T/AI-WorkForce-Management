-- Phase 4 (Pay), part 2: payroll steps (calculate, fix, mark as paid and lock),
-- the staff member's pay and payslips, corrections after a month is closed,
-- pay rule changes, access rules and function grants.

------------------------------------------------------------------------------
-- A closed (paid) month cannot change: no attendance corrections, fines,
-- holidays or Ramadan dates inside it. Corrections go into the next month.
------------------------------------------------------------------------------
create or replace function public.guard_closed_month() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_day date; v_day2 date;
begin
  if tg_table_name = 'attendance_corrections' then
    select du.work_date into v_day from public.duties du where du.id = new.duty_id;
  elsif tg_table_name = 'fines' then
    v_day := new.on_date;
  elsif tg_table_name = 'public_holidays' then
    v_day := case when tg_op = 'DELETE' then old.on_date else new.on_date end;
    if tg_op = 'UPDATE' then v_day2 := old.on_date; end if;
  elsif tg_table_name = 'ramadan_periods' then
    if tg_op <> 'DELETE' then
      select min(d)::date into v_day from generate_series(new.starts_on, new.ends_on, interval '1 day') d where public.month_is_paid(d::date);
    end if;
    if tg_op <> 'INSERT' then
      select min(d)::date into v_day2 from generate_series(old.starts_on, old.ends_on, interval '1 day') d where public.month_is_paid(d::date);
    end if;
  end if;
  if (v_day is not null and public.month_is_paid(v_day)) or (v_day2 is not null and public.month_is_paid(v_day2)) then
    raise exception 'APP_LOCKED: % pay is closed. Add a correction to the next pay instead.',
      public.month_name(coalesce(case when v_day is not null and public.month_is_paid(v_day) then v_day end, v_day2));
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

create trigger attendance_corrections_closed_month before insert on public.attendance_corrections
  for each row execute function public.guard_closed_month();
create trigger fines_closed_month before insert on public.fines
  for each row execute function public.guard_closed_month();
create trigger public_holidays_closed_month before insert or update or delete on public.public_holidays
  for each row execute function public.guard_closed_month();
create trigger ramadan_periods_closed_month before insert or update or delete on public.ramadan_periods
  for each row execute function public.guard_closed_month();

------------------------------------------------------------------------------
-- Calculating a month
------------------------------------------------------------------------------
-- Write (or rewrite) one person's line in a draft run.
create or replace function public.payroll_line_upsert(p_run uuid, p_employee uuid, p_take_limit bigint, p_take_note text)
returns public.payroll_lines
language plpgsql security definer set search_path = '' as $$
declare
  r public.payroll_runs%rowtype;
  v jsonb; i jsonb; res jsonb;
  v_issues jsonb;
  v_open integer;
  line public.payroll_lines%rowtype;
begin
  select * into r from public.payroll_runs where id = p_run;
  v := public.pay_for(p_employee, r.pay_month, p_take_limit, null);
  i := v -> 'inputs'; res := v -> 'result';
  v_issues := res -> 'issues';
  if not (i ->> 'has_terms')::boolean then
    v_issues := v_issues || jsonb_build_array(jsonb_build_object('kind', 'no_pay_terms'));
  end if;
  -- Duties that ended with a clock-in but no clock-out still need a correction.
  select count(*) into v_open from public.duties du join public.attendance_records ar on ar.duty_id = du.id
  where du.employee_id = p_employee and du.status in ('sent', 'seen')
    and du.work_date between r.pay_month and public.month_end(r.pay_month)
    and du.ends_at < now() and ar.clock_in_at is not null and ar.clock_out_at is null;
  if v_open > 0 then
    v_issues := v_issues || jsonb_build_array(jsonb_build_object('kind', 'open_attendance', 'count', v_open));
  end if;

  insert into public.payroll_lines as pl (run_id, employee_id, basic_fils, allowances_fils, ot_minutes, ot_fils, rest_day_fils,
    adjustments_fils, unpaid_days, repayment_fils, fines_fils, other_deductions_fils, gross_fils, net_fils, wps_pct,
    take_limit_fils, take_limit_note, carry_repayment_fils, carry_fines_fils, status, issues, detail)
  values (p_run, p_employee, (res ->> 'basic_fils')::bigint, (res ->> 'allowances_fils')::bigint, (res ->> 'ot_minutes')::integer,
    (res ->> 'ot_fils')::bigint, (res ->> 'rest_fils')::bigint + (res ->> 'holiday_fils')::bigint,
    (res ->> 'adjustments_fils')::bigint, (res ->> 'unpaid_days')::numeric, (res ->> 'repayment_fils')::bigint,
    (res ->> 'fines_fils')::bigint, 0, (res ->> 'gross_fils')::bigint, (res ->> 'net_fils')::bigint, (res ->> 'wps_pct')::numeric,
    p_take_limit, p_take_note, (res ->> 'carry_repayment_fils')::bigint, (res ->> 'carry_fines_fils')::bigint,
    case when jsonb_array_length(v_issues) > 0 then 'to_fix' else 'ready' end, v_issues,
    jsonb_build_object('inputs', i, 'result', res))
  on conflict (run_id, employee_id) do update set
    basic_fils = excluded.basic_fils, allowances_fils = excluded.allowances_fils, ot_minutes = excluded.ot_minutes,
    ot_fils = excluded.ot_fils, rest_day_fils = excluded.rest_day_fils, adjustments_fils = excluded.adjustments_fils,
    unpaid_days = excluded.unpaid_days, repayment_fils = excluded.repayment_fils, fines_fils = excluded.fines_fils,
    gross_fils = excluded.gross_fils, net_fils = excluded.net_fils, wps_pct = excluded.wps_pct,
    take_limit_fils = excluded.take_limit_fils, take_limit_note = excluded.take_limit_note,
    carry_repayment_fils = excluded.carry_repayment_fils, carry_fines_fils = excluded.carry_fines_fils,
    status = excluded.status, issues = excluded.issues, detail = excluded.detail
  where pl.detail is distinct from excluded.detail or pl.issues is distinct from excluded.issues
     or pl.take_limit_fils is distinct from excluded.take_limit_fils
  returning * into line;
  if line.id is null then
    select * into line from public.payroll_lines where run_id = p_run and employee_id = p_employee;
  end if;
  return line;
end $$;

-- Everyone employed in the month gets a line. The office's "take back less"
-- choices are kept. Paid months cannot be recalculated.
create or replace function public.payroll_calculate_internal(p_month date, p_by uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  r public.payroll_runs%rowtype;
  e record;
begin
  insert into public.payroll_runs (pay_month) values (v_month) on conflict (pay_month) do nothing;
  select * into r from public.payroll_runs where pay_month = v_month for update;
  if r.status = 'paid' then
    raise exception 'APP_LOCKED: % pay is paid and closed', public.month_name(v_month);
  end if;
  delete from public.payroll_lines pl where pl.run_id = r.id and not exists (
    select 1 from public.employees em where em.id = pl.employee_id and em.joined_on <= public.month_end(v_month)
      and (em.left_on is null or em.left_on >= v_month));
  for e in
    select em.id, pl.take_limit_fils, pl.take_limit_note from public.employees em
    left join public.payroll_lines pl on pl.run_id = r.id and pl.employee_id = em.id
    where em.joined_on <= public.month_end(v_month) and (em.left_on is null or em.left_on >= v_month)
  loop
    perform public.payroll_line_upsert(r.id, e.id, e.take_limit_fils, e.take_limit_note);
  end loop;
  update public.payroll_runs set calculated_at = now(), calculated_by = p_by where id = r.id;
  return r.id;
end $$;

create or replace function public.payroll_calculate(p_month date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_run uuid;
begin
  if not public.staff_can('owner', 'accountant') then
    raise exception 'Only the owner or the accountant can work on salaries';
  end if;
  if date_trunc('month', p_month)::date > date_trunc('month', public.dubai_today())::date then
    raise exception 'APP_REASON: That month has not started yet';
  end if;
  if public.month_is_paid(p_month) then
    return public.payroll_view(p_month);
  end if;
  v_run := public.payroll_calculate_internal(p_month, auth.uid());
  return public.payroll_view(p_month);
end $$;

-- Payroll page: the steps, every line and the totals.
create or replace function public.payroll_view(p_month date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_end date := public.month_end(p_month);
  v_today date := public.dubai_today();
  v_check_to date := least(public.month_end(p_month), public.dubai_today());
  r public.payroll_runs%rowtype;
  v_due date;
  v_hotels jsonb; v_unsigned integer;
  v_lines jsonb; v_totals jsonb;
  v_to_fix integer;
begin
  if not public.staff_can('owner', 'accountant') then
    raise exception 'Only the owner or the accountant can see salaries';
  end if;
  select * into r from public.payroll_runs where pay_month = v_month;
  v_due := (v_month + interval '1 month')::date + (coalesce((public.rule('salary_due', v_end) ->> 'day_of_next_month')::integer, 1) - 1);

  -- Step 1: each hotel with duties this month, signed off up to the month's end (or today).
  select coalesce(jsonb_agg(jsonb_build_object('hotel_id', h.id, 'name', h.name, 'short_name', h.short_name,
           'signed_to', s.signed_to, 'ok', s.signed_to is not null and s.signed_to >= v_check_to) order by h.name), '[]'),
         count(*) filter (where s.signed_to is null or s.signed_to < v_check_to)
  into v_hotels, v_unsigned
  from public.hotels h
  left join lateral (select max(so.to_date) as signed_to from public.attendance_signoffs so where so.hotel_id = h.id) s on true
  where exists (select 1 from public.duties du where du.hotel_id = h.id and du.status in ('sent', 'seen')
                and du.employee_id is not null and du.work_date between v_month and v_check_to);

  select coalesce(jsonb_agg(jsonb_build_object(
      'id', pl.id, 'employee_id', pl.employee_id, 'name', em.full_name, 'staff_no', em.staff_no, 'job', jr.name,
      'basic_fils', pl.basic_fils, 'allowances_fils', pl.allowances_fils,
      'extra_fils', pl.ot_fils + pl.rest_day_fils, 'ot_minutes', pl.ot_minutes,
      'taken_fils', pl.repayment_fils + pl.fines_fils + pl.other_deductions_fils,
      'repayment_fils', pl.repayment_fils, 'fines_fils', pl.fines_fils, 'adjustments_fils', pl.adjustments_fils,
      'unpaid_days', pl.unpaid_days, 'gross_fils', pl.gross_fils, 'net_fils', pl.net_fils, 'wps_pct', pl.wps_pct,
      'take_limit_fils', pl.take_limit_fils, 'carry_fils', pl.carry_repayment_fils + pl.carry_fines_fils,
      'status', pl.status, 'issues', pl.issues) order by (pl.status = 'to_fix') desc, em.full_name), '[]'),
    jsonb_build_object(
      'count', count(*), 'basic_fils', coalesce(sum(pl.basic_fils), 0), 'allowances_fils', coalesce(sum(pl.allowances_fils), 0),
      'extra_fils', coalesce(sum(pl.ot_fils + pl.rest_day_fils), 0),
      'taken_fils', coalesce(sum(pl.repayment_fils + pl.fines_fils + pl.other_deductions_fils), 0),
      'gross_fils', coalesce(sum(pl.gross_fils), 0), 'net_fils', coalesce(sum(pl.net_fils), 0)),
    count(*) filter (where pl.status = 'to_fix')
  into v_lines, v_totals, v_to_fix
  from public.payroll_lines pl
  join public.employees em on em.id = pl.employee_id
  join public.job_roles jr on jr.id = em.job_role_id
  where pl.run_id = r.id;

  return jsonb_build_object(
    'pay_month', v_month,
    'month_name', public.month_name(v_month),
    'run_id', r.id,
    'status', coalesce(r.status::text, 'not_started'),
    'calculated_at', r.calculated_at,
    'locked_at', r.locked_at,
    'paid_note', r.paid_note,
    'due_on', v_due,
    'days_left', v_due - v_today,
    'month_ended', v_today > v_end,
    'attendance', jsonb_build_object('check_to', v_check_to, 'unsigned', v_unsigned, 'hotels', v_hotels),
    'to_fix', coalesce(v_to_fix, 0),
    'lines', coalesce(v_lines, '[]'),
    'totals', v_totals,
    'can_mark_paid', r.status = 'draft' and v_today > v_end and v_unsigned = 0 and coalesce(v_to_fix, 0) = 0
                     and coalesce((v_totals ->> 'count')::integer, 0) > 0,
    'mark_paid_blocked_by', case
      when r.id is null then 'Not calculated yet'
      when r.status = 'paid' then null
      when v_today <= v_end then 'You can mark ' || public.month_name(v_month) || ' as paid once the month is over'
      when v_unsigned > 0 then v_unsigned || case when v_unsigned = 1 then ' hotel has' else ' hotels have' end || ' not signed off attendance'
      when coalesce(v_to_fix, 0) > 0 then 'Fix ' || v_to_fix || case when v_to_fix = 1 then ' person' else ' people' end || ' first'
      end);
end $$;

-- "Change to 266": take back less this month; the rest moves to next month.
create or replace function public.payroll_set_take_back(p_line uuid, p_amount_fils bigint, p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  pl public.payroll_lines%rowtype;
  r public.payroll_runs%rowtype;
  v_new public.payroll_lines%rowtype;
begin
  if not public.staff_can('owner', 'accountant') then
    raise exception 'Only the owner or the accountant can change salaries';
  end if;
  if p_amount_fils is not null and p_amount_fils < 0 then
    raise exception 'APP_REASON: The amount cannot be below zero';
  end if;
  select * into pl from public.payroll_lines where id = p_line;
  if not found then
    raise exception 'Salary line not found';
  end if;
  select * into r from public.payroll_runs where id = pl.run_id;
  if r.status = 'paid' then
    raise exception 'APP_LOCKED: % pay is paid and closed', public.month_name(r.pay_month);
  end if;
  v_new := public.payroll_line_upsert(r.id, pl.employee_id, p_amount_fils, nullif(trim(coalesce(p_note, '')), ''));
  return jsonb_build_object('status', v_new.status, 'net_fils', v_new.net_fils, 'taken_fils', v_new.repayment_fils + v_new.fines_fils,
    'carry_fils', v_new.carry_repayment_fils + v_new.carry_fines_fils, 'issues', v_new.issues);
end $$;

-- Close the month: take back what each line says (into the amount-owed ledger),
-- make the payslips, tell each person. From here the month is locked.
-- p_write_ledger is false only for sample data whose repayments are already in the ledger.
create or replace function public.payroll_close_internal(p_month date, p_by uuid, p_note text, p_write_ledger boolean default true) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  r public.payroll_runs%rowtype;
  pl record;
  v_n integer := 0;
begin
  select * into r from public.payroll_runs where pay_month = v_month for update;
  if not found then
    raise exception 'APP_REASON: Calculate % salaries first', public.month_name(v_month);
  end if;
  if r.status = 'paid' then
    raise exception 'APP_LOCKED: % pay is already paid and closed', public.month_name(v_month);
  end if;
  for pl in select * from public.payroll_lines where run_id = r.id loop
    if p_write_ledger and pl.repayment_fils + pl.fines_fils > 0 then
      insert into public.ledger_entries (employee_id, kind, amount_fils, occurred_on, pay_month, source_table, source_id, note, created_by)
      values (pl.employee_id, 'repayment', -(pl.repayment_fils + pl.fines_fils), public.month_end(v_month), v_month, 'payroll_lines', pl.id,
        'Taken from ' || public.month_name(v_month) || ' salary', p_by);
    end if;
    insert into public.payslips (payroll_line_id, employee_id, pay_month) values (pl.id, pl.employee_id, v_month);
    perform public.notify(public.employee_login(pl.employee_id), 'payslip',
      'Your ' || public.month_name(v_month) || ' payslip',
      'AED ' || public.aed(pl.net_fils) || ' paid. Tap to see each line.',
      jsonb_build_object('pay_month', v_month, 'line_id', pl.id));
    v_n := v_n + 1;
  end loop;
  update public.payroll_runs set status = 'paid', locked_at = now(), closed_by = p_by, paid_note = p_note where id = r.id;
  return v_n;
end $$;

create or replace function public.payroll_mark_paid(p_month date, p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v jsonb;
  v_n integer;
begin
  if not public.staff_can('owner', 'accountant') then
    raise exception 'Only the owner or the accountant can mark salaries as paid';
  end if;
  if public.month_is_paid(p_month) then
    raise exception 'APP_LOCKED: % pay is already paid and closed', public.month_name(p_month);
  end if;
  -- Recalculate first, so nothing changed since the last look is missed.
  perform public.payroll_calculate_internal(p_month, auth.uid());
  v := public.payroll_view(p_month);
  if not (v ->> 'can_mark_paid')::boolean then
    raise exception 'APP_REASON: %', coalesce(v ->> 'mark_paid_blocked_by', 'Not ready to mark as paid');
  end if;
  v_n := public.payroll_close_internal(p_month, auth.uid(), nullif(trim(coalesce(p_note, '')), ''));
  return jsonb_build_object('payslips', v_n, 'net_fils', (v -> 'totals' ->> 'net_fils')::bigint);
end $$;

-- Months to choose from on the Payroll page.
create or replace function public.payroll_months() returns table (pay_month date, status text, net_fils bigint, people integer)
language sql stable security definer set search_path = '' as $$
  select m.m::date, coalesce(r.status::text, 'not_started'),
    (select coalesce(sum(pl.net_fils), 0)::bigint from public.payroll_lines pl where pl.run_id = r.id),
    (select count(*)::integer from public.payroll_lines pl where pl.run_id = r.id)
  from generate_series(date_trunc('month', public.dubai_today()) - interval '11 months', date_trunc('month', public.dubai_today()), interval '1 month') m(m)
  left join public.payroll_runs r on r.pay_month = m.m::date
  where public.staff_can('owner', 'accountant')
  order by 1 desc
$$;

------------------------------------------------------------------------------
-- A person's pay: the estimate so far, or the paid line
------------------------------------------------------------------------------
create or replace function public.pay_card(p_employee uuid, p_month date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_end date := public.month_end(p_month);
  v_due date := (date_trunc('month', p_month) + interval '1 month')::date
                + (coalesce((public.rule('salary_due', public.month_end(p_month)) ->> 'day_of_next_month')::integer, 1) - 1);
  pl public.payroll_lines%rowtype;
  ps public.payslips%rowtype;
  v jsonb;
begin
  select l.* into pl from public.payroll_lines l join public.payroll_runs r on r.id = l.run_id
  where l.employee_id = p_employee and r.pay_month = v_month and r.status = 'paid';
  if found then
    select * into ps from public.payslips where payroll_line_id = pl.id;
    return jsonb_build_object('pay_month', v_month, 'month_name', public.month_name(v_month), 'paid', true, 'due_on', v_due,
      'days_to_go', 0, 'payslip_id', ps.id, 'paid_at', ps.sent_at,
      'inputs', (pl.detail -> 'inputs') - 'rules', 'result', pl.detail -> 'result');
  end if;
  v := public.pay_for(p_employee, v_month, null, least(public.dubai_today(), v_end));
  if v is null then
    return null;
  end if;
  return jsonb_build_object('pay_month', v_month, 'month_name', public.month_name(v_month), 'paid', false, 'due_on', v_due,
    'days_to_go', greatest(0, v_due - public.dubai_today()), 'so_far', public.dubai_today() <= v_end,
    'inputs', v -> 'inputs', 'result', v -> 'result');
end $$;

create or replace function public.my_pay(p_month date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_emp uuid := public.my_employee_id();
begin
  if v_emp is null then
    raise exception 'Only staff have pay here';
  end if;
  return public.pay_card(v_emp, coalesce(p_month, public.dubai_today()));
end $$;

create or replace function public.staff_pay(p_employee uuid, p_month date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (public.staff_can('owner', 'accountant') or coalesce(p_employee = public.my_employee_id(), false)) then
    raise exception 'Only the owner or the accountant can see pay';
  end if;
  return public.pay_card(p_employee, coalesce(p_month, public.dubai_today()));
end $$;

-- Payslips list (own, or one person's for the office).
create or replace function public.payslips_for(p_employee uuid default null)
returns table (id uuid, pay_month date, month_name text, gross_fils bigint, net_fils bigint, sent_at timestamptz, seen_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare v_emp uuid := coalesce(p_employee, public.my_employee_id());
begin
  if v_emp is null or not (public.staff_can('owner', 'accountant') or coalesce(v_emp = public.my_employee_id(), false)) then
    raise exception 'Only the owner or the accountant can see payslips';
  end if;
  return query
    select ps.id, ps.pay_month, public.month_name(ps.pay_month) || ' ' || extract(year from ps.pay_month)::text,
      pl.gross_fils, pl.net_fils, ps.sent_at, ps.seen_at
    from public.payslips ps join public.payroll_lines pl on pl.id = ps.payroll_line_id
    where ps.employee_id = v_emp order by ps.pay_month desc;
end $$;

-- One payslip, every line. Opening your own marks it as seen.
create or replace function public.payslip(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  ps public.payslips%rowtype;
  pl public.payroll_lines%rowtype;
  em record;
  v_bank record;
begin
  select * into ps from public.payslips where id = p_id;
  if not found or not (public.staff_can('owner', 'accountant') or coalesce(ps.employee_id = public.my_employee_id(), false)) then
    raise exception 'Payslip not found';
  end if;
  select * into pl from public.payroll_lines where id = ps.payroll_line_id;
  select e.full_name, e.staff_no, jr.name as job into em from public.employees e join public.job_roles jr on jr.id = e.job_role_id
  where e.id = ps.employee_id;
  select b.method, right(b.iban_or_card_no, 4) as last4 into v_bank from public.employee_bank_accounts b
  where b.employee_id = ps.employee_id and b.valid_from <= public.month_end(ps.pay_month) order by b.valid_from desc limit 1;
  if ps.employee_id = public.my_employee_id() and ps.seen_at is null then
    update public.payslips set seen_at = now() where id = p_id;
  end if;
  return jsonb_build_object('id', ps.id, 'pay_month', ps.pay_month,
    'month_name', public.month_name(ps.pay_month) || ' ' || extract(year from ps.pay_month)::text,
    'paid_at', ps.sent_at, 'name', em.full_name, 'staff_no', em.staff_no, 'job', em.job,
    'pay_method', v_bank.method, 'account_last4', v_bank.last4,
    'inputs', (pl.detail -> 'inputs') - 'rules', 'result', pl.detail -> 'result',
    'take_limit_note', pl.take_limit_note);
end $$;

------------------------------------------------------------------------------
-- Corrections after a month is closed, and pay rule changes
------------------------------------------------------------------------------
create or replace function public.add_payroll_adjustment(p_employee uuid, p_for_month date, p_amount_fils bigint, p_reason text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_for date := date_trunc('month', p_for_month)::date;
  v_apply date;
  v_id uuid;
begin
  if not public.staff_can('owner', 'accountant') then
    raise exception 'Only the owner or the accountant can correct salaries';
  end if;
  if p_amount_fils is null or p_amount_fils = 0 then
    raise exception 'APP_REASON: Enter the amount to add or take off';
  end if;
  if p_reason is null or length(trim(p_reason)) < 5 then
    raise exception 'APP_REASON: Write the reason for the correction';
  end if;
  if not public.month_is_paid(v_for) then
    raise exception 'APP_REASON: % pay is still open. Fix it there instead.', public.month_name(v_for);
  end if;
  v_apply := public.next_open_month((v_for + interval '1 month')::date);
  insert into public.payroll_adjustments (employee_id, for_month, apply_in_month, amount_fils, reason)
  values (p_employee, v_for, v_apply, p_amount_fils, trim(p_reason)) returning id into v_id;
  return jsonb_build_object('id', v_id, 'apply_in_month', v_apply, 'month_name', public.month_name(v_apply));
end $$;

-- A new value for a pay rule from a date. The old value stays for the past.
create or replace function public.set_pay_rule(p_key text, p_value jsonb, p_valid_from date, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare v_cur public.pay_rules%rowtype;
begin
  if not public.staff_can('owner') then
    raise exception 'Only the owner can change pay rules';
  end if;
  if not exists (select 1 from public.pay_rules where key = p_key) then
    raise exception 'Unknown pay rule';
  end if;
  if p_value is null or jsonb_typeof(p_value) <> 'object' then
    raise exception 'APP_REASON: The rule value is not valid';
  end if;
  if p_valid_from is null or public.month_is_paid(p_valid_from) then
    raise exception 'APP_LOCKED: Choose a date after the last paid month';
  end if;
  select * into v_cur from public.pay_rules where key = p_key and valid_from = p_valid_from;
  if found then
    update public.pay_rules set value = p_value, note = coalesce(nullif(trim(coalesce(p_note, '')), ''), note), set_by = auth.uid()
    where id = v_cur.id;
    return;
  end if;
  update public.pay_rules set valid_to = p_valid_from - 1
  where key = p_key and valid_from < p_valid_from and (valid_to is null or valid_to >= p_valid_from);
  insert into public.pay_rules (key, value, valid_from, valid_to, set_by, note)
  values (p_key, p_value, p_valid_from,
    (select min(r.valid_from) - 1 from public.pay_rules r where r.key = p_key and r.valid_from > p_valid_from),
    auth.uid(), nullif(trim(coalesce(p_note, '')), ''));
end $$;

------------------------------------------------------------------------------
-- Row level security
------------------------------------------------------------------------------
alter table public.public_holidays enable row level security;
alter table public.ramadan_periods enable row level security;
alter table public.payroll_runs enable row level security;
alter table public.payroll_lines enable row level security;
alter table public.payroll_adjustments enable row level security;
alter table public.payslips enable row level security;

revoke all on public.public_holidays, public.ramadan_periods, public.payroll_runs, public.payroll_lines,
  public.payroll_adjustments, public.payslips from anon;

create policy public_holidays_read on public.public_holidays for select to authenticated using (true);
create policy public_holidays_write on public.public_holidays for all to authenticated
  using (public.staff_can('owner', 'hr')) with check (public.staff_can('owner', 'hr'));
create policy ramadan_periods_read on public.ramadan_periods for select to authenticated using (true);
create policy ramadan_periods_write on public.ramadan_periods for all to authenticated
  using (public.staff_can('owner', 'hr')) with check (public.staff_can('owner', 'hr'));

-- A run's status, for the policy below (staff cannot read runs themselves).
create or replace function public.run_is_paid(p_run uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.payroll_runs r where r.id = p_run and r.status = 'paid')
$$;

-- Money: the owner and the accountant; staff see only their own paid lines and payslips.
create policy payroll_runs_read on public.payroll_runs for select to authenticated
  using (public.staff_can('owner', 'accountant'));
create policy payroll_lines_read on public.payroll_lines for select to authenticated
  using (public.staff_can('owner', 'accountant')
    or (employee_id = public.my_employee_id() and public.run_is_paid(run_id)));
create policy payroll_adjustments_read on public.payroll_adjustments for select to authenticated
  using (public.staff_can('owner', 'accountant') or employee_id = public.my_employee_id());
create policy payslips_read on public.payslips for select to authenticated
  using (public.staff_can('owner', 'accountant') or employee_id = public.my_employee_id());

-- Every payroll write goes through the checked functions above.
revoke insert, update, delete, truncate on public.payroll_runs, public.payroll_lines, public.payroll_adjustments, public.payslips
  from authenticated;
revoke update, delete, truncate on public.payroll_adjustments from service_role;

------------------------------------------------------------------------------
-- Function access
------------------------------------------------------------------------------
do $$
declare f text;
begin
  -- Internal: they read anyone's pay without checking who asks.
  foreach f in array array[
    'public.payroll_locked()', 'public.guard_closed_month()',
    'public.month_is_paid(date)', 'public.next_open_month(date)', 'public.pay_rules_for(date)',
    'public.normal_day_minutes(date, jsonb)', 'public.pay_inputs(uuid, date, bigint, date)', 'public.pay_for(uuid, date, bigint, date)',
    'public.payroll_line_upsert(uuid, uuid, bigint, text)', 'public.payroll_calculate_internal(date, uuid)',
    'public.payroll_close_internal(date, uuid, text, boolean)', 'public.pay_card(uuid, date)']
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  -- Signed-in users (each checks the role or the owner of the data inside).
  foreach f in array array[
    'public.month_end(date)', 'public.month_name(date)', 'public.run_is_paid(uuid)', 'public.night_minutes(timestamptz, timestamptz, time, time)',
    'public.pay_compute(jsonb)',
    'public.payroll_calculate(date)', 'public.payroll_view(date)', 'public.payroll_set_take_back(uuid, bigint, text)',
    'public.payroll_mark_paid(date, text)', 'public.payroll_months()',
    'public.my_pay(date)', 'public.staff_pay(uuid, date)', 'public.payslips_for(uuid)', 'public.payslip(uuid)',
    'public.add_payroll_adjustment(uuid, date, bigint, text)', 'public.set_pay_rule(text, jsonb, date, text)']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
