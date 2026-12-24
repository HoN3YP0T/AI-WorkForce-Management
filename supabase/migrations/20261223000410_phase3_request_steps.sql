-- Phase 3 (Requests), part 2: duty rules with leave, and the steps staff and office take
-- (leave, swaps, advances, fines, repayments, corrections, attendance fixes).

------------------------------------------------------------------------------
-- Duty rules: add "on leave" as a hard block (rest unchanged from Phase 2)
------------------------------------------------------------------------------
create or replace function public.duty_problems(
  p_employee uuid, p_starts timestamptz, p_ends timestamptz, p_break integer,
  p_is_outdoor boolean default false, p_exclude uuid default null)
returns table (rule text, hard boolean, message text)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_date date := (p_starts at time zone 'Asia/Dubai')::date;
  v_week date := date_trunc('week', v_date)::date;
  v_emp public.employees%rowtype;
  v_mins integer := public.work_minutes(p_starts, p_ends, p_break);
  v_hours jsonb := coalesce(public.rule('normal_hours', v_date), '{"day": 8, "week": 48}');
  v_ot jsonb := coalesce(public.rule('overtime_limit', v_date), '{"day_hours": 2, "three_week_hours": 144}');
  v_ban jsonb := public.rule('outdoor_ban', v_date);
  v_week_limit integer := (v_hours ->> 'week')::integer * 60;
  v_day_limit integer := ((v_hours ->> 'day')::integer + (v_ot ->> 'day_hours')::integer) * 60;
  v_week_mins integer;
  v_day_mins integer;
  v_ot3 integer;
  v_days integer;
  r record;
  d date;
begin
  select * into v_emp from public.employees where id = p_employee;
  if not found then
    return query select 'no_employee'::text, true, 'Staff record not found'::text;
    return;
  end if;

  if v_emp.status = 'left' then
    return query select 'left'::text, true, (v_emp.full_name || ' has left the company')::text;
  end if;

  -- Approved leave that day.
  for r in
    select lr.start_date, lr.end_date, lt.name from public.leave_requests lr join public.leave_types lt on lt.code = lr.leave_type
    where lr.employee_id = p_employee and lr.status = 'approved' and v_date between lr.start_date and lr.end_date
    limit 1
  loop
    return query select 'leave'::text, true,
      ('On ' || lower(r.name) || ' leave ' || public.date_range_text(r.start_date, r.end_date))::text;
  end loop;

  -- Documents: the newest document of each required type must not have expired.
  for r in
    select distinct on (doc.doc_type) doc.doc_type, doc.expires_on
    from public.documents doc
    where doc.employee_id = p_employee and doc.doc_type in ('passport', 'visa_work_permit', 'emirates_id', 'medical_insurance', 'health_card')
    order by doc.doc_type, doc.expires_on desc
  loop
    if r.expires_on < v_date then
      return query select 'documents'::text, true,
        (initcap(replace(r.doc_type::text, '_', ' ')) || ' expired on ' || to_char(r.expires_on, 'FMDD Mon'))::text;
    end if;
  end loop;

  -- Clash with another duty.
  for r in
    select du.starts_at, du.ends_at, h.short_name from public.duties du join public.hotels h on h.id = du.hotel_id
    where du.employee_id = p_employee and du.status <> 'cancelled' and du.id is distinct from p_exclude
      and tstzrange(du.starts_at, du.ends_at) && tstzrange(p_starts, p_ends)
  loop
    return query select 'clash'::text, true,
      ('Already on duty ' || public.hhmm(r.starts_at) || ' to ' || public.hhmm(r.ends_at) || ' at ' || r.short_name)::text;
  end loop;

  -- Hours this week (Monday to Sunday).
  select coalesce(sum(public.work_minutes(du.starts_at, du.ends_at, du.break_minutes)), 0) into v_week_mins
  from public.duties du
  where du.employee_id = p_employee and du.status <> 'cancelled' and du.id is distinct from p_exclude
    and du.work_date between v_week and v_week + 6;
  if v_week_mins + v_mins > v_week_limit then
    return query select 'week_hours'::text, false,
      case when v_week_mins >= v_week_limit
           then 'Already at ' || round(v_week_mins / 60.0) || ' hours this week'
           else 'Would reach ' || round((v_week_mins + v_mins) / 60.0) || ' hours this week (limit ' || (v_week_limit / 60) || ')' end;
  end if;

  -- Hours that day (normal hours + the daily overtime limit).
  select coalesce(sum(public.work_minutes(du.starts_at, du.ends_at, du.break_minutes)), 0) into v_day_mins
  from public.duties du
  where du.employee_id = p_employee and du.status <> 'cancelled' and du.id is distinct from p_exclude and du.work_date = v_date;
  if v_day_mins + v_mins > v_day_limit then
    return query select 'day_hours'::text, false,
      ('Would work ' || trim_scale(round((v_day_mins + v_mins) / 60.0, 1)) || ' hours that day (limit ' || (v_day_limit / 60) || ')')::text;
  end if;

  -- Overtime in 3 weeks: hours above the normal day, summed over the 21 days ending that day.
  select coalesce(sum(greatest(0, m - (v_hours ->> 'day')::integer * 60)), 0) into v_ot3
  from (
    select du.work_date, sum(public.work_minutes(du.starts_at, du.ends_at, du.break_minutes))::integer
           + case when du.work_date = v_date then v_mins else 0 end as m
    from public.duties du
    where du.employee_id = p_employee and du.status <> 'cancelled' and du.id is distinct from p_exclude
      and du.work_date between v_date - 20 and v_date
    group by du.work_date
    union all
    select v_date, v_mins where not exists (
      select 1 from public.duties du where du.employee_id = p_employee and du.status <> 'cancelled'
        and du.id is distinct from p_exclude and du.work_date = v_date)
  ) x;
  if v_ot3 > (v_ot ->> 'three_week_hours')::integer * 60 then
    return query select 'overtime_3_weeks'::text, false,
      ('Overtime would reach ' || round(v_ot3 / 60.0) || ' hours in 3 weeks (limit ' || (v_ot ->> 'three_week_hours') || ')')::text;
  end if;

  -- A day off every week.
  select count(distinct du.work_date) into v_days from public.duties du
  where du.employee_id = p_employee and du.status <> 'cancelled' and du.id is distinct from p_exclude
    and du.work_date between v_week and v_week + 6 and du.work_date <> v_date;
  if v_days >= 6 then
    return query select 'no_day_off'::text, false, 'No day off left this week'::text;
  end if;

  -- Outdoor work in the summer midday heat.
  if p_is_outdoor and v_ban is not null then
    foreach d in array array[v_date, v_date + 1] loop
      if to_char(d, 'MM-DD') between v_ban ->> 'from' and v_ban ->> 'to'
         and tstzrange(p_starts, p_ends) && tstzrange(public.dubai_at(d, (v_ban ->> 'start')::time), public.dubai_at(d, (v_ban ->> 'end')::time)) then
        return query select 'outdoor_ban'::text, false,
          ('No outdoor work from ' || (v_ban ->> 'start') || ' to ' || (v_ban ->> 'end') || ' in summer')::text;
        exit;
      end if;
    end loop;
  end if;
end $$;

------------------------------------------------------------------------------
-- after_duty: same as Phase 2, but stays quiet about duties removed by a leave
-- approval (the staff member gets one "leave approved" message instead).
------------------------------------------------------------------------------
create or replace function public.after_duty() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_hotel text;
  v_old_hotel text;
  v_summary text;
  v_day text := to_char(new.work_date, 'FMDay FMDD Mon');
  v_quiet boolean := coalesce(current_setting('workforce.quiet_duty_alerts', true), '') = 'on';
begin
  -- Record the owner's override, rule by rule.
  if new.override_reason is not null and (tg_op = 'INSERT' or new.override_reason is distinct from old.override_reason
       or (new.employee_id, new.starts_at, new.ends_at) is distinct from (old.employee_id, old.starts_at, old.ends_at)) then
    insert into public.planning_overrides (duty_id, rule_key, message, reason, approved_by)
    select new.id, p.rule, p.message, new.override_reason, auth.uid()
    from public.duty_problems(new.employee_id, new.starts_at, new.ends_at, new.break_minutes, new.is_outdoor, new.id) p
    where not p.hard;
  end if;

  if tg_op <> 'UPDATE' or old.status not in ('sent', 'seen') then
    return null;
  end if;

  select short_name into v_hotel from public.hotels where id = new.hotel_id;
  select short_name into v_old_hotel from public.hotels where id = old.hotel_id;

  if new.status = 'cancelled' and old.status <> 'cancelled' then
    v_summary := v_day || ' duty at ' || v_old_hotel || ' is cancelled';
    insert into public.duty_changes (duty_id, employee_id, changed_by, what, summary, notified_at)
    values (new.id, old.employee_id, auth.uid(), jsonb_build_object('cancelled', true), v_summary, case when v_quiet then null else now() end);
    if not v_quiet then
      perform public.notify(public.employee_login(old.employee_id), 'duty_change', 'Duty cancelled', v_summary,
        jsonb_build_object('duty_id', new.id));
    end if;
    return null;
  end if;

  if new.employee_id is distinct from old.employee_id then
    if old.employee_id is not null then
      v_summary := v_day || ' duty at ' || v_old_hotel || ' was given to someone else';
      insert into public.duty_changes (duty_id, employee_id, changed_by, what, summary, notified_at)
      values (new.id, old.employee_id, auth.uid(), jsonb_build_object('removed', true), v_summary, now());
      perform public.notify(public.employee_login(old.employee_id), 'duty_change', 'Duty changed', v_summary, jsonb_build_object('duty_id', new.id));
    end if;
    if new.employee_id is not null then
      v_summary := 'New duty: ' || v_day || ', ' || public.hhmm(new.starts_at) || ' to ' || public.hhmm(new.ends_at) || ' at ' || v_hotel;
      insert into public.duty_changes (duty_id, employee_id, changed_by, what, summary, notified_at)
      values (new.id, new.employee_id, auth.uid(), jsonb_build_object('added', true), v_summary, now());
      perform public.notify(public.employee_login(new.employee_id), 'duty_change', 'New duty', v_summary, jsonb_build_object('duty_id', new.id));
    end if;
    return null;
  end if;

  if new.status = 'sent' and old.status in ('sent', 'seen') and new.employee_id is not null
     and (new.hotel_id, new.starts_at, new.ends_at, new.area_note, new.pickup_time, new.pickup_place, new.uniform_note)
         is distinct from (old.hotel_id, old.starts_at, old.ends_at, old.area_note, old.pickup_time, old.pickup_place, old.uniform_note) then
    v_summary := case
      when new.hotel_id <> old.hotel_id then v_day || ' moved to ' || v_hotel
      when (new.starts_at, new.ends_at) is distinct from (old.starts_at, old.ends_at)
        then v_day || ' is now ' || public.hhmm(new.starts_at) || ' to ' || public.hhmm(new.ends_at)
      when (new.pickup_time, new.pickup_place) is distinct from (old.pickup_time, old.pickup_place)
        then v_day || ': pickup is now ' || coalesce(new.pickup_time, '') || coalesce(' at ' || new.pickup_place, '')
      else v_day || ' duty details changed' end;
    insert into public.duty_changes (duty_id, employee_id, changed_by, what, summary, notified_at)
    values (new.id, new.employee_id, auth.uid(),
      jsonb_strip_nulls(jsonb_build_object(
        'hotel', case when new.hotel_id <> old.hotel_id then jsonb_build_array(v_old_hotel, v_hotel) end,
        'time', case when (new.starts_at, new.ends_at) is distinct from (old.starts_at, old.ends_at)
                     then jsonb_build_array(public.hhmm(old.starts_at) || '-' || public.hhmm(old.ends_at), public.hhmm(new.starts_at) || '-' || public.hhmm(new.ends_at)) end,
        'pickup', case when (new.pickup_time, new.pickup_place) is distinct from (old.pickup_time, old.pickup_place)
                       then jsonb_build_array(old.pickup_time, new.pickup_time) end)),
      v_summary, now());
    perform public.notify(public.employee_login(new.employee_id), 'duty_change', 'Duty changed', v_summary, jsonb_build_object('duty_id', new.id));
  end if;
  return null;
end $$;

------------------------------------------------------------------------------
-- Leave: balance, asking, accrual
------------------------------------------------------------------------------
-- The signed-in staff member's leave, one row per type.
create or replace function public.my_leave()
returns table (code text, name text, paid boolean, needs_attachment boolean, uses_balance boolean,
  balance numeric, yearly_days integer, used_this_year integer, waiting_days integer)
language sql stable security definer set search_path = '' as $$
  select lt.code, lt.name, lt.paid, lt.needs_attachment, lt.uses_balance,
    case when lt.uses_balance then public.leave_balance(public.my_employee_id(), lt.code) end,
    lt.yearly_days,
    public.leave_used_in_year(public.my_employee_id(), lt.code, extract(year from public.dubai_today())::integer, false),
    (select coalesce(sum(r.days), 0)::integer from public.leave_requests r
      where r.employee_id = public.my_employee_id() and r.leave_type = lt.code and r.status = 'pending')
  from public.leave_types lt
  where lt.active and public.my_employee_id() is not null
  order by lt.sort, lt.name
$$;

-- Leave balances for any staff member (office roles that may see them).
create or replace function public.staff_balances(p_employee uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (public.staff_can('owner', 'hr', 'operations', 'accountant') or coalesce(p_employee = public.my_employee_id(), false)) then
    raise exception 'You do not have permission to do this';
  end if;
  return jsonb_build_object(
    'annual_leave_left', public.leave_balance(p_employee, 'annual'),
    'owed_fils', case when public.staff_can('owner', 'accountant') or coalesce(p_employee = public.my_employee_id(), false)
                      then public.owed_fils(p_employee) end,
    'sick_days_this_year', public.leave_used_in_year(p_employee, 'sick', extract(year from public.dubai_today())::integer, false),
    'on_leave_today', exists (select 1 from public.leave_requests r where r.employee_id = p_employee and r.status = 'approved'
                              and public.dubai_today() between r.start_date and r.end_date));
end $$;

-- Rules for a leave request, used when asking and again when approving.
create or replace function public.leave_problem(p_employee uuid, p_type text, p_start date, p_end date, p_exclude uuid default null, p_asking boolean default true)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  lt public.leave_types%rowtype;
  v_rules jsonb := coalesce(public.rule('leave_request'), '{"sick_days_back": 7, "max_days": 60}');
  v_days integer := p_end - p_start + 1;
  v_balance numeric;
  v_waiting integer;
  v_used integer;
  r record;
begin
  select * into lt from public.leave_types where code = p_type and active;
  if not found then
    return 'That kind of leave is not available';
  end if;
  if p_end < p_start then
    return 'The last day is before the first day';
  end if;
  if v_days > (v_rules ->> 'max_days')::integer then
    return 'One request can be at most ' || (v_rules ->> 'max_days') || ' days';
  end if;
  if p_asking then
    if p_type = 'sick' and p_start < public.dubai_today() - (v_rules ->> 'sick_days_back')::integer then
      return 'Sick leave can be asked up to ' || (v_rules ->> 'sick_days_back') || ' days back';
    end if;
    if p_type <> 'sick' and p_start < public.dubai_today() then
      return 'Choose a day from today on';
    end if;
  end if;
  for r in
    select x.start_date, x.end_date from public.leave_requests x
    where x.employee_id = p_employee and x.status in ('pending', 'approved') and x.id is distinct from p_exclude
      and daterange(x.start_date, x.end_date, '[]') && daterange(p_start, p_end, '[]')
    limit 1
  loop
    return 'You already asked for leave on ' || public.date_range_text(r.start_date, r.end_date);
  end loop;
  if lt.uses_balance then
    v_balance := public.leave_balance(p_employee, p_type);
    select coalesce(sum(x.days), 0) into v_waiting from public.leave_requests x
    where x.employee_id = p_employee and x.leave_type = p_type and x.status = 'pending' and x.id is distinct from p_exclude;
    if v_days > v_balance - v_waiting then
      return 'Only ' || trim_scale(greatest(0, v_balance - v_waiting)) || ' ' || lower(lt.name) || ' leave days left';
    end if;
  elsif lt.yearly_days is not null then
    select coalesce(sum(x.days), 0) into v_used from public.leave_requests x
    where x.employee_id = p_employee and x.leave_type = p_type and x.status in ('pending', 'approved')
      and x.id is distinct from p_exclude and extract(year from x.start_date) = extract(year from p_start);
    if v_used + v_days > lt.yearly_days then
      return 'At most ' || lt.yearly_days || ' days of ' || lower(lt.name) || ' leave a year (' || v_used || ' used or asked)';
    end if;
  end if;
  return null;
end $$;

create or replace function public.ask_leave(p_type text, p_start date, p_end date, p_note text default null, p_attachment text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_emp uuid := public.my_employee_id();
  v_problem text;
  v_id uuid;
  lt public.leave_types%rowtype;
begin
  if v_emp is null then
    raise exception 'Only staff can ask for leave in the app';
  end if;
  select * into lt from public.leave_types where code = p_type;
  v_problem := public.leave_problem(v_emp, p_type, p_start, p_end);
  if v_problem is not null then
    raise exception 'APP_REQUEST: %', v_problem;
  end if;
  if lt.needs_attachment and nullif(trim(p_attachment), '') is null then
    raise exception 'APP_REQUEST: Add a photo of the sick note';
  end if;
  if nullif(trim(p_attachment), '') is not null and not public.own_request_file(p_attachment) then
    raise exception 'APP_REQUEST: The photo was not saved. Try again';
  end if;
  insert into public.leave_requests (employee_id, leave_type, start_date, end_date, days, note, attachment_path)
  values (v_emp, p_type, p_start, p_end, p_end - p_start + 1, nullif(trim(p_note), ''), nullif(trim(p_attachment), ''))
  returning id into v_id;
  perform public.notify(public.approvers_for('leave'), 'request_new', 'Leave asked',
    public.employee_name(v_emp) || ': ' || lower(lt.name) || ' leave, ' || public.date_range_text(p_start, p_end),
    jsonb_build_object('kind', 'leave', 'id', v_id));
  return v_id;
end $$;

-- Earned annual leave, added on the 1st of each month for the month before.
-- 2 days a month after 6 months, 2.5 after a year (30 a year). Runs by pg_cron.
create or replace function public.accrue_annual_leave(p_month date default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_on date := public.month_start(coalesce(p_month, public.dubai_today()));
  v_rule jsonb := coalesce(public.rule('annual_leave', v_on), '{"days_per_month_after_1_year": 2.5, "days_per_month_after_6_months": 2}');
  n integer;
begin
  insert into public.leave_ledger (employee_id, leave_type, on_date, days, source, note, created_by)
  select e.id, 'annual', v_on,
    case when e.joined_on <= v_on - interval '1 year' then (v_rule ->> 'days_per_month_after_1_year')::numeric
         else (v_rule ->> 'days_per_month_after_6_months')::numeric end,
    'earned', 'Earned for ' || to_char(v_on - 1, 'FMMonth YYYY'), null
  from public.employees e
  where e.status = 'active' and e.joined_on <= v_on - interval '6 months'
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- HR adds or takes away leave days with a reason (opening balance, a mistake).
create or replace function public.adjust_leave(p_employee uuid, p_type text, p_days numeric, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.staff_can('owner', 'hr') then
    raise exception 'Only the owner or HR can change leave days';
  end if;
  if p_days is null or p_days = 0 or abs(p_days) > 60 then
    raise exception 'APP_REQUEST: Enter the number of days (up to 60)';
  end if;
  if p_reason is null or length(trim(p_reason)) < 5 then
    raise exception 'APP_REASON: Write the reason';
  end if;
  insert into public.leave_ledger (employee_id, leave_type, on_date, days, source, note)
  values (p_employee, p_type, public.dubai_today(), p_days, 'adjustment', trim(p_reason));
end $$;

------------------------------------------------------------------------------
-- Swaps
------------------------------------------------------------------------------
-- Colleagues who could take one of my duties (names only, nothing else about them).
create or replace function public.swap_candidates(p_duty uuid)
returns table (employee_id uuid, full_name text)
language plpgsql stable security definer set search_path = '' as $$
declare du public.duties%rowtype;
begin
  select * into du from public.duties d where d.id = p_duty and d.employee_id = public.my_employee_id() and d.status in ('sent', 'seen');
  if not found then
    raise exception 'Duty not found';
  end if;
  return query
  select e.id, e.full_name from public.employees e
  where e.status = 'active' and e.id <> du.employee_id
    and e.job_role_id = (select job_role_id from public.employees where id = du.employee_id)
    and not exists (select 1 from public.duty_problems(e.id, du.starts_at, du.ends_at, du.break_minutes, du.is_outdoor, du.id) p where p.hard)
  order by (select count(*) from public.duties x where x.employee_id = e.id and x.hotel_id = du.hotel_id and x.status <> 'cancelled') desc,
    e.full_name
  limit 40;
end $$;

create or replace function public.ask_swap(p_duty uuid, p_to uuid, p_note text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  du public.duties%rowtype;
  v_id uuid;
  v_hard text;
begin
  select * into du from public.duties where id = p_duty and employee_id = public.my_employee_id() and status in ('sent', 'seen');
  if not found then
    raise exception 'Duty not found';
  end if;
  if du.starts_at < now() + interval '2 hours' then
    raise exception 'APP_REQUEST: This duty starts too soon to swap. Call your supervisor';
  end if;
  if exists (select 1 from public.swap_requests s where s.duty_id = p_duty and s.status = 'pending') then
    raise exception 'APP_REQUEST: You already asked to swap this duty';
  end if;
  if not exists (select 1 from public.employees e where e.id = p_to and e.status = 'active' and e.id <> du.employee_id) then
    raise exception 'APP_REQUEST: Choose a colleague';
  end if;
  select string_agg(p.message, '. ') into v_hard
  from public.duty_problems(p_to, du.starts_at, du.ends_at, du.break_minutes, du.is_outdoor, du.id) p where p.hard;
  if v_hard is not null then
    raise exception 'APP_REQUEST: % cannot take this duty', split_part(public.employee_name(p_to), ' ', 1);
  end if;
  insert into public.swap_requests (duty_id, from_employee_id, to_employee_id, note)
  values (p_duty, du.employee_id, p_to, nullif(trim(p_note), '')) returning id into v_id;
  perform public.notify(public.approvers_for('swap'), 'request_new', 'Swap asked',
    public.employee_name(du.employee_id) || ' wants to give ' || to_char(du.work_date, 'FMDy FMDD Mon') || ' to ' || public.employee_name(p_to),
    jsonb_build_object('kind', 'swap', 'id', v_id));
  return v_id;
end $$;

------------------------------------------------------------------------------
-- Advances
------------------------------------------------------------------------------
-- What an advance would mean for each salary. The app shows this before sending;
-- the same numbers are checked again when sending and when approving.
create or replace function public.advance_quote(p_employee uuid, p_amount_fils bigint, p_months integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_rule jsonb := coalesce(public.rule('advance_request'), '{"min_fils": 10000, "max_fils": 100000, "step_fils": 10000, "months_min": 3, "months_max": 6}');
  v_pct integer := coalesce((public.rule('advance_repayment_max_pct') ->> 'pct')::integer, 15);
  v_wage bigint := public.wage_fils(p_employee);
  v_owed bigint := greatest(0, public.owed_fils(p_employee));
  v_total bigint;
  v_monthly bigint;
  v_max bigint;
  v_problem text;
  v_first date := (public.month_start(public.dubai_today()) + interval '1 month')::date;
begin
  if not (public.staff_can('owner', 'accountant') or coalesce(p_employee = public.my_employee_id(), false)) then
    raise exception 'You do not have permission to do this';
  end if;
  v_total := v_owed + coalesce(p_amount_fils, 0);
  -- Rounded up to whole dirhams, as staff see it. The last month takes the rest.
  v_monthly := ceil(v_total / greatest(p_months, 1) / 100.0)::bigint * 100;
  v_max := case when v_wage is null then 0 else floor(v_wage * v_pct / 100.0)::bigint end;
  v_problem := case
    when v_wage is null or v_wage <= 0 then 'Your salary is not on your record yet. Ask HR'
    when p_amount_fils is null or p_amount_fils < (v_rule ->> 'min_fils')::bigint or p_amount_fils > (v_rule ->> 'max_fils')::bigint
      then 'Choose between AED ' || public.aed((v_rule ->> 'min_fils')::bigint) || ' and ' || public.aed((v_rule ->> 'max_fils')::bigint)
    when p_amount_fils % (v_rule ->> 'step_fils')::bigint <> 0 then 'Choose a round amount'
    when p_months is null or p_months < (v_rule ->> 'months_min')::integer or p_months > (v_rule ->> 'months_max')::integer
      then 'Choose ' || (v_rule ->> 'months_min') || ' to ' || (v_rule ->> 'months_max') || ' months'
    when v_monthly > v_max then 'That takes too much from one salary. Choose more months or a smaller amount.'
  end;
  return jsonb_build_object(
    'owed_fils', v_owed, 'amount_fils', p_amount_fils, 'months', p_months, 'total_fils', v_total,
    'monthly_fils', v_monthly, 'last_fils', v_total - v_monthly * (greatest(p_months, 1) - 1),
    'wage_fils', coalesce(v_wage, 0), 'pay_after_fils', coalesce(v_wage, 0) - v_monthly,
    'max_monthly_fils', v_max, 'max_pct', v_pct,
    'keep_pct', case when coalesce(v_wage, 0) > 0 then floor(100.0 * (v_wage - v_monthly) / v_wage) end,
    'first_month', v_first, 'last_month', (v_first + make_interval(months => greatest(p_months, 1) - 1))::date,
    'min_fils', (v_rule ->> 'min_fils')::bigint, 'max_fils', (v_rule ->> 'max_fils')::bigint, 'step_fils', (v_rule ->> 'step_fils')::bigint,
    'months_min', (v_rule ->> 'months_min')::integer, 'months_max', (v_rule ->> 'months_max')::integer,
    'ok', v_problem is null, 'problem', v_problem);
end $$;

create or replace function public.ask_advance(p_amount_fils bigint, p_months integer, p_signature text, p_consent_version text, p_consent_text text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_emp uuid := public.my_employee_id();
  q jsonb;
  v_id uuid;
begin
  if v_emp is null then
    raise exception 'Only staff can ask for an advance in the app';
  end if;
  if exists (select 1 from public.advance_requests a where a.employee_id = v_emp and a.status = 'pending') then
    raise exception 'APP_REQUEST: You already have an advance waiting for an answer';
  end if;
  q := public.advance_quote(v_emp, p_amount_fils, p_months);
  if not (q ->> 'ok')::boolean then
    raise exception 'APP_REQUEST: %', q ->> 'problem';
  end if;
  if not public.own_request_file(p_signature) then
    raise exception 'APP_REQUEST: Sign on the screen first';
  end if;
  if p_consent_text is null or length(p_consent_text) < 20 or nullif(trim(p_consent_version), '') is null then
    raise exception 'APP_REQUEST: The agreement text is missing';
  end if;
  insert into public.advance_requests (employee_id, amount_fils, months, owed_before_fils, total_fils, monthly_fils, wage_fils,
    signature_path, consent_version, consent_text)
  values (v_emp, p_amount_fils, p_months, (q ->> 'owed_fils')::bigint, (q ->> 'total_fils')::bigint, (q ->> 'monthly_fils')::bigint,
    (q ->> 'wage_fils')::bigint, p_signature, p_consent_version, p_consent_text)
  returning id into v_id;
  perform public.notify(public.approvers_for('advance'), 'request_new', 'Advance asked',
    public.employee_name(v_emp) || ': AED ' || public.aed(p_amount_fils) || ', ' || p_months || ' months',
    jsonb_build_object('kind', 'advance', 'id', v_id));
  return v_id;
end $$;

-- What I owe, what I paid back and the months still to come.
create or replace function public.owed_summary(p_employee uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_emp uuid := coalesce(p_employee, public.my_employee_id());
  v_from date := public.month_start(public.dubai_today());
begin
  if v_emp is null or not (public.staff_can('owner', 'accountant') or coalesce(v_emp = public.my_employee_id(), false)) then
    raise exception 'You do not have permission to do this';
  end if;
  return jsonb_build_object(
    'owed_fils', public.owed_fils(v_emp),
    'borrowed_fils', (select coalesce(sum(amount_fils), 0) from public.ledger_entries where employee_id = v_emp and kind in ('advance', 'fine')),
    'paid_back_fils', (select coalesce(-sum(amount_fils), 0) from public.ledger_entries where employee_id = v_emp and kind = 'repayment'),
    'schedule', (select coalesce(jsonb_agg(jsonb_build_object('pay_month', s.pay_month, 'amount_fils', s.amount_fils) order by s.pay_month), '[]')
                 from public.repayment_schedule s where s.employee_id = v_emp and s.replaced_at is null and s.pay_month >= v_from
                   and not exists (select 1 from public.ledger_entries l where l.employee_id = v_emp and l.kind = 'repayment' and l.pay_month = s.pay_month)),
    'entries', (select coalesce(jsonb_agg(jsonb_build_object('kind', l.kind, 'amount_fils', l.amount_fils, 'occurred_on', l.occurred_on,
                   'pay_month', l.pay_month, 'note', l.note) order by l.occurred_on desc, l.created_at desc), '[]')
                from (select * from public.ledger_entries x where x.employee_id = v_emp order by x.occurred_on desc, x.created_at desc limit 50) l));
end $$;

------------------------------------------------------------------------------
-- Fines, repayments outside payroll, corrections (office)
------------------------------------------------------------------------------
create or replace function public.issue_fine(p_employee uuid, p_on date, p_amount_fils bigint, p_reason text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_days integer := coalesce((public.rule('fines_max_days', p_on) ->> 'days')::integer, 5);
  v_basis integer := coalesce((public.rule('fines_basis', p_on) ->> 'days_in_month')::integer, 30);
  v_wage bigint := public.wage_fils(p_employee, p_on);
  v_max bigint;
  v_month bigint;
  v_id uuid;
begin
  if not public.staff_can('owner', 'hr') then
    raise exception 'Only the owner or HR can give a fine';
  end if;
  if p_reason is null or length(trim(p_reason)) < 10 then
    raise exception 'APP_REASON: Write what happened (the written record of the fine)';
  end if;
  if p_amount_fils is null or p_amount_fils <= 0 then
    raise exception 'APP_REQUEST: Enter the amount';
  end if;
  if p_on > public.dubai_today() then
    raise exception 'APP_REQUEST: The date cannot be in the future';
  end if;
  if v_wage is null then
    raise exception 'APP_REQUEST: Add the salary to the staff record first';
  end if;
  v_max := floor(v_wage * v_days / v_basis::numeric)::bigint;
  select coalesce(sum(amount_fils), 0) into v_month from public.fines
  where employee_id = p_employee and on_date >= public.month_start(p_on) and on_date < public.month_start(p_on) + interval '1 month';
  -- A deduction limit: nobody can go over it, the owner included.
  if v_month + p_amount_fils > v_max then
    raise exception 'APP_LIMIT: Fines in a month can be at most % days'' wages (AED %). AED % is already given this month',
      v_days, public.aed(v_max), public.aed(v_month);
  end if;
  insert into public.fines (employee_id, on_date, amount_fils, reason) values (p_employee, p_on, p_amount_fils, trim(p_reason))
  returning id into v_id;
  insert into public.ledger_entries (employee_id, kind, amount_fils, occurred_on, pay_month, source_table, source_id, note)
  values (p_employee, 'fine', p_amount_fils, p_on, public.month_start(p_on), 'fines', v_id, trim(p_reason));
  perform public.notify(public.employee_login(p_employee), 'fine', 'Fine', 'AED ' || public.aed(p_amount_fils) || ': ' || trim(p_reason),
    jsonb_build_object('fine_id', v_id));
  return v_id;
end $$;

-- A repayment made outside payroll (for example in cash). Payroll writes its own in Phase 4.
create or replace function public.record_repayment(p_employee uuid, p_amount_fils bigint, p_on date, p_note text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not public.staff_can('owner', 'accountant') then
    raise exception 'Only the owner or the accountant can record a repayment';
  end if;
  if p_amount_fils is null or p_amount_fils <= 0 then
    raise exception 'APP_REQUEST: Enter the amount';
  end if;
  if p_amount_fils > public.owed_fils(p_employee) then
    raise exception 'APP_REQUEST: That is more than the AED % owed', public.aed(public.owed_fils(p_employee));
  end if;
  if p_note is null or length(trim(p_note)) < 5 then
    raise exception 'APP_REASON: Write how it was paid';
  end if;
  insert into public.ledger_entries (employee_id, kind, amount_fils, occurred_on, source_table, note)
  values (p_employee, 'repayment', -p_amount_fils, coalesce(p_on, public.dubai_today()), 'manual', trim(p_note))
  returning id into v_id;
  return v_id;
end $$;

-- Fix a mistake in the ledger with a new row (+ adds to what is owed, − takes off).
create or replace function public.correct_ledger(p_employee uuid, p_amount_fils bigint, p_reason text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not public.staff_can('owner', 'accountant') then
    raise exception 'Only the owner or the accountant can correct the amount owed';
  end if;
  if p_amount_fils is null or p_amount_fils = 0 then
    raise exception 'APP_REQUEST: Enter the amount';
  end if;
  if p_reason is null or length(trim(p_reason)) < 10 then
    raise exception 'APP_REASON: Write the reason for the correction';
  end if;
  if public.owed_fils(p_employee) + p_amount_fils < 0 then
    raise exception 'APP_REQUEST: The amount owed cannot go below zero';
  end if;
  insert into public.ledger_entries (employee_id, kind, amount_fils, occurred_on, source_table, note)
  values (p_employee, 'correction', p_amount_fils, public.dubai_today(), 'manual', trim(p_reason))
  returning id into v_id;
  return v_id;
end $$;

------------------------------------------------------------------------------
-- Attendance fixes asked by staff
------------------------------------------------------------------------------
create or replace function public.ask_attendance_fix(p_duty uuid, p_field text, p_wanted timestamptz, p_reason text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  du public.duties%rowtype;
  v_id uuid;
begin
  select * into du from public.duties where id = p_duty and employee_id = public.my_employee_id() and status in ('sent', 'seen');
  if not found then
    raise exception 'Duty not found';
  end if;
  if p_field not in ('clock_in_at', 'clock_out_at') then
    raise exception 'Unknown field';
  end if;
  if du.starts_at > now() then
    raise exception 'APP_REQUEST: This duty has not started yet';
  end if;
  if du.work_date < public.dubai_today() - 14 then
    raise exception 'APP_REQUEST: Ask within 14 days of the duty';
  end if;
  if p_wanted is null or p_wanted < du.starts_at - interval '6 hours' or p_wanted > du.ends_at + interval '6 hours' or p_wanted > now() then
    raise exception 'APP_REQUEST: Choose a time near the duty (% to %)', public.hhmm(du.starts_at), public.hhmm(du.ends_at);
  end if;
  if p_reason is null or length(trim(p_reason)) < 5 then
    raise exception 'APP_REASON: Say what happened';
  end if;
  if exists (select 1 from public.attendance_signoffs s where s.hotel_id = du.hotel_id and du.work_date between s.from_date and s.to_date) then
    raise exception 'APP_REQUEST: This day is already signed off. Talk to your supervisor';
  end if;
  if exists (select 1 from public.attendance_fix_requests f where f.duty_id = p_duty and f.field = p_field and f.status = 'pending') then
    raise exception 'APP_REQUEST: You already asked to fix this time';
  end if;
  insert into public.attendance_fix_requests (duty_id, employee_id, field, wanted_at, reason)
  values (p_duty, du.employee_id, p_field, p_wanted, trim(p_reason)) returning id into v_id;
  perform public.notify(public.approvers_for('attendance'), 'request_new', 'Time fix asked',
    public.employee_name(du.employee_id) || ': ' || case p_field when 'clock_in_at' then 'clock in' else 'clock out' end
      || ' at ' || public.hhmm(p_wanted) || ' on ' || to_char(du.work_date, 'FMDD Mon'),
    jsonb_build_object('kind', 'attendance', 'id', v_id));
  return v_id;
end $$;

