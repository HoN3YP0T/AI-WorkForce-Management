-- Office tools: copy every hotel's week at once, open shifts staff can ask for,
-- messages to a group of staff, a monthly report per hotel, and changes to many staff at once.
-- Bulk approval of requests uses decide_request one by one from the apps, so it needs nothing here.

------------------------------------------------------------------------------
-- Copy last week for every hotel
------------------------------------------------------------------------------
create or replace function public.copy_last_week_all(p_week_start date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_copied integer := 0;
  v_skipped jsonb := '[]';
  v_hotels integer := 0;
  h record;
  r jsonb;
begin
  if not public.staff_can('owner', 'operations') then
    raise exception 'APP_DENIED: Only the owner or operations can change the roster';
  end if;
  for h in select id, short_name from public.hotels where active order by name loop
    r := public.copy_last_week(h.id, p_week_start);
    v_copied := v_copied + (r ->> 'copied')::integer;
    if (r ->> 'copied')::integer > 0 then v_hotels := v_hotels + 1; end if;
    v_skipped := v_skipped || coalesce((
      select jsonb_agg(x || jsonb_build_object('hotel', h.short_name)) from jsonb_array_elements(r -> 'skipped') x), '[]');
  end loop;
  return jsonb_build_object('copied', v_copied, 'hotels', v_hotels, 'skipped', v_skipped);
end $$;

------------------------------------------------------------------------------
-- Open shifts: empty places staff can ask for; the office approves
------------------------------------------------------------------------------
create table public.open_shift_claims (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.hotel_posts (id),
  hotel_id uuid not null references public.hotels (id),
  work_date date not null,
  employee_id uuid not null references public.employees (id),
  status public.request_status not null default 'pending',
  note text check (note is null or length(note) <= 300),
  duty_id uuid references public.duties (id),
  decided_by uuid references public.profiles (id),
  decided_at timestamptz,
  decision_note text,
  created_at timestamptz not null default now(),
  unique (post_id, work_date, employee_id)
);
create index open_shift_claims_status_idx on public.open_shift_claims (status, work_date);
alter table public.open_shift_claims enable row level security;
create policy open_shift_claims_read on public.open_shift_claims for select to authenticated
  using (employee_id = public.my_employee_id() or public.staff_can('owner', 'operations', 'hr')
    or hotel_id = any (public.my_hotel_ids()));
revoke all on public.open_shift_claims from anon;
revoke insert, update, delete, truncate on public.open_shift_claims from authenticated;

-- Places still empty, from now to p_days ahead, with times worked out from the post's shift.
create or replace function public.open_places(p_from date, p_to date)
returns table (post_id uuid, hotel_id uuid, hotel_name text, hotel_short text, work_date date, department text,
  job_role_id uuid, job_role text, starts_at timestamptz, ends_at timestamptz, break_minutes integer,
  is_outdoor boolean, area_note text, uniform_note text, shift_kind public.shift_kind, missing integer)
language sql stable security definer set search_path = '' as $$
  with days as (select d::date as d from generate_series(p_from, p_to, interval '1 day') d),
  p as (
    select hp.*, st.kind, st.break_minutes as brk, dd.d,
      public.dubai_at(dd.d, st.start_time) as s,
      public.dubai_at(dd.d + case when st.end_time <= st.start_time then 1 else 0 end, st.end_time) as e
    from public.hotel_posts hp
    join public.shift_templates st on st.id = hp.shift_template_id
    join public.hotels h on h.id = hp.hotel_id and h.active
    join days dd on dd.d between hp.valid_from and coalesce(hp.valid_to, 'infinity'::date)
                 and extract(isodow from dd.d)::smallint = any (hp.weekdays)
  )
  select p.id, p.hotel_id, h.name, h.short_name, p.d, p.department, p.job_role_id, jr.name, p.s, p.e, p.brk,
    p.is_outdoor, p.area_note, p.uniform_note, p.kind, greatest(0, p.count_needed - f.n)::integer
  from p
  join public.hotels h on h.id = p.hotel_id
  join public.job_roles jr on jr.id = p.job_role_id
  cross join lateral (
    select count(*)::integer as n from public.duties du
    where du.post_id = p.id and du.work_date = p.d and du.status <> 'cancelled' and du.employee_id is not null
  ) f
  where p.count_needed > f.n and p.s > now()
$$;
revoke all on function public.open_places(date, date) from public, anon, authenticated;

-- For staff: empty places for my job in the next two weeks, on days I have no duty.
create or replace function public.my_open_shifts(p_days integer default 14)
returns table (post_id uuid, hotel_name text, work_date date, department text, starts_at timestamptz, ends_at timestamptz,
  missing integer, area_note text, uniform_note text, my_claim public.request_status)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_emp uuid := public.my_employee_id();
  v_job uuid;
  v_today date := public.dubai_today();
begin
  if v_emp is null then return; end if;
  select job_role_id into v_job from public.employees where id = v_emp and status = 'active';
  if v_job is null then return; end if;
  return query
  select o.post_id, o.hotel_name, o.work_date, o.department, o.starts_at, o.ends_at, o.missing, o.area_note, o.uniform_note,
    (select c.status from public.open_shift_claims c where c.post_id = o.post_id and c.work_date = o.work_date and c.employee_id = v_emp)
  from public.open_places(v_today, v_today + least(greatest(p_days, 1), 31)) o
  where o.job_role_id = v_job
    and not exists (select 1 from public.duties du where du.employee_id = v_emp and du.status <> 'cancelled' and du.work_date = o.work_date)
  order by o.starts_at;
end $$;

create or replace function public.claim_open_shift(p_post uuid, p_date date, p_note text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_emp uuid := public.my_employee_id();
  o record;
  v_id uuid;
begin
  if v_emp is null then
    raise exception 'APP_DENIED: Only staff can ask for a shift';
  end if;
  select * into o from public.my_open_shifts(31) x where x.post_id = p_post and x.work_date = p_date;
  if o.post_id is null then
    raise exception 'APP_SHIFT: This shift is no longer open for you';
  end if;
  if o.my_claim is not null and o.my_claim <> 'cancelled' then
    raise exception 'APP_SHIFT: You already asked for this shift';
  end if;
  insert into public.open_shift_claims (post_id, hotel_id, work_date, employee_id, note)
  select p_post, hp.hotel_id, p_date, v_emp, nullif(trim(p_note), '') from public.hotel_posts hp where hp.id = p_post
  on conflict (post_id, work_date, employee_id) do update set status = 'pending', note = excluded.note, created_at = now(),
    decided_by = null, decided_at = null, decision_note = null
  returning id into v_id;
  perform public.notify(public.office_for_hotel((select hotel_id from public.hotel_posts where id = p_post)), 'open_shift',
    'Shift request', public.employee_name(v_emp) || ' asks for ' || o.hotel_name || ', ' || to_char(p_date, 'FMDy FMDD Mon')
      || ', ' || public.hhmm(o.starts_at) || ' to ' || public.hhmm(o.ends_at), jsonb_build_object('claim_id', v_id));
  return v_id;
end $$;

create or replace function public.cancel_open_shift_claim(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.open_shift_claims set status = 'cancelled'
  where id = p_id and employee_id = public.my_employee_id() and status = 'pending';
  if not found then
    raise exception 'APP_SHIFT: This request can no longer be cancelled';
  end if;
end $$;

-- For the office: shift requests waiting, with anything that would stop the duty.
create or replace function public.open_shift_claims_waiting()
returns table (id uuid, employee_id uuid, full_name text, staff_no integer, hotel_name text, work_date date,
  department text, starts_at timestamptz, ends_at timestamptz, still_missing integer, problem text, blocked boolean, note text, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.staff_can('owner', 'operations', 'supervisor') then
    raise exception 'APP_DENIED: Only the owner, operations or supervisors see shift requests';
  end if;
  return query
  select c.id, c.employee_id, e.full_name, e.staff_no, h.name, c.work_date, hp.department, t.s, t.e,
    coalesce((select o.missing from public.open_places(c.work_date, c.work_date) o where o.post_id = c.post_id), 0),
    pr.message, coalesce(pr.hard, false), c.note, c.created_at
  from public.open_shift_claims c
  join public.employees e on e.id = c.employee_id
  join public.hotels h on h.id = c.hotel_id
  join public.hotel_posts hp on hp.id = c.post_id
  join public.shift_templates st on st.id = hp.shift_template_id
  cross join lateral (select public.dubai_at(c.work_date, st.start_time) as s,
    public.dubai_at(c.work_date + case when st.end_time <= st.start_time then 1 else 0 end, st.end_time) as e) t
  left join lateral (select x.message, x.hard from public.duty_problems(c.employee_id, t.s, t.e, st.break_minutes, hp.is_outdoor, null) x
    order by x.hard desc limit 1) pr on true
  where c.status = 'pending' and (public.staff_can('owner', 'operations') or c.hotel_id = any (public.my_hotel_ids()))
  order by c.work_date, c.created_at;
end $$;

create or replace function public.decide_open_shift(p_id uuid, p_approve boolean, p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c public.open_shift_claims%rowtype;
  o record;
  v_duty uuid;
  v_summary text;
  v_others integer := 0;
begin
  if not public.staff_can('owner', 'operations') then
    raise exception 'APP_DENIED: Only the owner or operations can give duties';
  end if;
  select * into c from public.open_shift_claims where id = p_id for update;
  if c.id is null or c.status <> 'pending' then
    raise exception 'APP_SHIFT: This request was already answered';
  end if;

  if not p_approve then
    update public.open_shift_claims set status = 'declined', decided_by = auth.uid(), decided_at = now(), decision_note = nullif(trim(p_note), '')
    where id = p_id;
    perform public.notify(public.employee_login(c.employee_id), 'request_decided', 'Shift request',
      'Your request for ' || to_char(c.work_date, 'FMDy FMDD Mon') || ' was not approved'
        || coalesce(': ' || nullif(trim(p_note), ''), ''), jsonb_build_object('claim_id', p_id));
    return jsonb_build_object('status', 'declined');
  end if;

  select * into o from public.open_places(c.work_date, c.work_date) x where x.post_id = c.post_id;
  if o.post_id is null then
    raise exception 'APP_SHIFT: This shift is already full';
  end if;
  -- The duty checks (rest, 48 hours, documents) run on insert and stop it if anything is wrong.
  insert into public.duties (employee_id, hotel_id, post_id, starts_at, ends_at, work_date, break_minutes, department, shift_kind,
    is_outdoor, area_note, uniform_note, status, sent_at)
  values (c.employee_id, o.hotel_id, o.post_id, o.starts_at, o.ends_at, c.work_date, o.break_minutes, o.department, o.shift_kind,
    o.is_outdoor, o.area_note, o.uniform_note, 'sent', now())
  returning id into v_duty;

  update public.open_shift_claims set status = 'approved', duty_id = v_duty, decided_by = auth.uid(), decided_at = now(),
    decision_note = nullif(trim(p_note), '')
  where id = p_id;

  v_summary := 'New duty: ' || to_char(c.work_date, 'FMDay FMDD Mon') || ', ' || public.hhmm(o.starts_at) || ' to '
    || public.hhmm(o.ends_at) || ' at ' || o.hotel_short;
  insert into public.duty_changes (duty_id, employee_id, changed_by, what, summary, notified_at)
  values (v_duty, c.employee_id, auth.uid(), jsonb_build_object('added', true), v_summary, now());
  perform public.notify(public.employee_login(c.employee_id), 'duty_change', 'Shift request approved', v_summary,
    jsonb_build_object('duty_id', v_duty));

  -- When this was the last empty place, tell the others who asked.
  if o.missing <= 1 then
    with d as (
      update public.open_shift_claims set status = 'declined', decided_by = auth.uid(), decided_at = now(), decision_note = 'The shift was filled'
      where post_id = c.post_id and work_date = c.work_date and status = 'pending' and id <> p_id
      returning employee_id)
    select count(*) into v_others from d;
    perform public.notify(array(select unnest(public.employee_login(x.employee_id)) from public.open_shift_claims x
        where x.post_id = c.post_id and x.work_date = c.work_date and x.status = 'declined' and x.decided_at >= now() - interval '1 second'),
      'request_decided', 'Shift request', 'The shift on ' || to_char(c.work_date, 'FMDy FMDD Mon') || ' was filled by someone else', '{}');
  end if;
  return jsonb_build_object('status', 'approved', 'duty_id', v_duty, 'others_declined', v_others);
end $$;

------------------------------------------------------------------------------
-- Message a group of staff
------------------------------------------------------------------------------
create table public.group_messages (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) between 2 and 80),
  body text not null check (length(trim(body)) between 2 and 1000),
  staff_count integer not null,
  reached_count integer not null,
  sent_by uuid references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now()
);
alter table public.group_messages enable row level security;
create policy group_messages_read on public.group_messages for select to authenticated
  using (public.staff_can('owner', 'hr', 'operations'));
revoke all on public.group_messages from anon;
revoke insert, update, delete, truncate on public.group_messages from authenticated;

create or replace function public.message_staff(p_employee_ids uuid[], p_title text, p_body text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_staff integer;
  v_reached integer;
begin
  if not public.staff_can('owner', 'hr', 'operations') then
    raise exception 'APP_DENIED: Only the owner, HR or operations can message staff';
  end if;
  if coalesce(length(trim(p_title)), 0) < 2 or coalesce(length(trim(p_body)), 0) < 2 then
    raise exception 'APP_MESSAGE: Write a title and a message';
  end if;
  select count(*) into v_staff from public.employees where id = any (p_employee_ids) and status = 'active';
  if v_staff = 0 then
    raise exception 'APP_MESSAGE: Choose at least one person';
  end if;
  v_reached := public.notify(array(select p.id from public.profiles p join public.employees e on e.id = p.employee_id
      where e.id = any (p_employee_ids) and e.status = 'active'),
    'message_group', trim(p_title), trim(p_body), '{}');
  insert into public.group_messages (title, body, staff_count, reached_count) values (trim(p_title), trim(p_body), v_staff, v_reached);
  return jsonb_build_object('staff', v_staff, 'reached', v_reached);
end $$;

------------------------------------------------------------------------------
-- Monthly report per hotel (for invoices)
------------------------------------------------------------------------------
create or replace function public.hotel_month_report(p_hotel uuid, p_month date)
returns table (employee_id uuid, staff_no integer, full_name text, job_role text, duties integer, days_worked integer,
  worked_minutes integer, overtime_minutes integer, late_count integer, late_minutes integer, missed integer)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_from date := date_trunc('month', p_month)::date;
  v_to date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
begin
  if not (public.staff_can('owner', 'hr', 'operations', 'accountant') or p_hotel = any (public.my_hotel_ids())) then
    raise exception 'APP_DENIED: You cannot see this hotel''s report';
  end if;
  return query
  select e.id, e.staff_no, e.full_name, jr.name,
    count(du.id)::integer,
    count(ar.clock_in_at)::integer,
    coalesce(sum(ar.worked_minutes), 0)::integer,
    coalesce(sum(ar.overtime_minutes), 0)::integer,
    count(*) filter (where ar.late_minutes > 0)::integer,
    coalesce(sum(ar.late_minutes), 0)::integer,
    count(*) filter (where ar.state in ('absent', 'not_arrived'))::integer
  from public.duties du
  join public.employees e on e.id = du.employee_id
  join public.job_roles jr on jr.id = e.job_role_id
  left join public.attendance_records ar on ar.duty_id = du.id
  where du.hotel_id = p_hotel and du.status in ('sent', 'seen') and du.work_date between v_from and v_to
  group by e.id, e.staff_no, e.full_name, jr.name
  order by e.full_name;
end $$;

------------------------------------------------------------------------------
-- Change many staff at once
------------------------------------------------------------------------------
-- p_action: 'job_role' {job_role_id}; 'mark_left' {left_on, reason}; 'pay_rise' {from, percent | amount_fils}.
-- Each person is done on their own, so one problem does not stop the rest.
create or replace function public.bulk_staff_change(p_employee_ids uuid[], p_action text, p_value jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_done integer := 0;
  v_failed jsonb := '[]';
  v_job uuid;
  v_left date;
  v_from date;
  v_new bigint;
  e record;
  t public.employee_pay_terms%rowtype;
begin
  if p_action in ('job_role', 'mark_left') and not public.staff_can('owner', 'hr') then
    raise exception 'APP_DENIED: Only the owner or HR can change staff';
  elsif p_action = 'pay_rise' and not public.staff_can('owner', 'hr', 'accountant') then
    raise exception 'APP_DENIED: Only the owner, HR or the accountant can change pay';
  elsif p_action not in ('job_role', 'mark_left', 'pay_rise') then
    raise exception 'APP_STAFF: Unknown change';
  end if;

  if p_action = 'job_role' then
    v_job := (p_value ->> 'job_role_id')::uuid;
    if not exists (select 1 from public.job_roles where id = v_job) then
      raise exception 'APP_STAFF: Choose a job';
    end if;
  elsif p_action = 'mark_left' then
    v_left := coalesce((p_value ->> 'left_on')::date, public.dubai_today());
  else
    v_from := (p_value ->> 'from')::date;
    if v_from is null then raise exception 'APP_STAFF: Choose the date the new pay starts'; end if;
    if coalesce((p_value ->> 'percent')::numeric, 0) <= 0 and coalesce((p_value ->> 'amount_fils')::bigint, 0) <= 0 then
      raise exception 'APP_STAFF: Enter a rise above zero';
    end if;
  end if;

  for e in select id, full_name, status from public.employees where id = any (p_employee_ids) order by full_name loop
    begin
      if p_action = 'job_role' then
        update public.employees set job_role_id = v_job where id = e.id;
      elsif p_action = 'mark_left' then
        if e.status = 'left' then raise exception 'Already marked as left'; end if;
        update public.employees set status = 'left', left_on = v_left, left_reason = nullif(trim(p_value ->> 'reason'), '') where id = e.id;
        -- Their duties after the last day are no longer needed.
        delete from public.duties where employee_id = e.id and work_date > v_left and status = 'draft';
        update public.duties set status = 'cancelled' where employee_id = e.id and work_date > v_left and status in ('sent', 'seen');
      else
        select * into t from public.employee_pay_terms
        where employee_id = e.id and valid_from <= v_from order by valid_from desc limit 1;
        if t.id is null then raise exception 'Has no pay set yet'; end if;
        if exists (select 1 from public.employee_pay_terms where employee_id = e.id and valid_from > v_from) then
          raise exception 'Already has a pay change after this date';
        end if;
        v_new := case when coalesce((p_value ->> 'percent')::numeric, 0) > 0
          then round(t.basic_fils * (1 + (p_value ->> 'percent')::numeric / 100) / 100) * 100
          else t.basic_fils + (p_value ->> 'amount_fils')::bigint end;
        if t.valid_from = v_from then
          update public.employee_pay_terms set basic_fils = v_new where id = t.id;
        else
          update public.employee_pay_terms set valid_to = v_from - 1 where id = t.id;
          insert into public.employee_pay_terms (employee_id, valid_from, basic_fils, allowances_fils)
          values (e.id, v_from, v_new, t.allowances_fils);
        end if;
      end if;
      v_done := v_done + 1;
    exception when others then
      v_failed := v_failed || jsonb_build_object('name', e.full_name, 'reason', regexp_replace(sqlerrm, '^APP_[A-Z_]+: ', ''));
    end;
  end loop;
  return jsonb_build_object('done', v_done, 'failed', v_failed);
end $$;

------------------------------------------------------------------------------
-- Quick staffing: pick a hotel, a shift and days, say how many of each job,
-- and give the duties to the people picked, all in one go.
------------------------------------------------------------------------------
-- Every job, with how many active staff are free on all the days picked and
-- how many places at this hotel are still empty for it.
create or replace function public.quick_staff_jobs(p_hotel uuid, p_dates date[])
returns table (job_role_id uuid, job_role text, free_staff integer, empty_places integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.staff_can('owner', 'operations') then
    raise exception 'APP_DENIED: Only the owner or operations can give duties';
  end if;
  return query
  select jr.id, jr.name,
    (select count(*)::integer from public.employees e
      where e.job_role_id = jr.id and e.status = 'active'
        and not exists (select 1 from public.duties du where du.employee_id = e.id and du.status <> 'cancelled'
                        and du.work_date = any (p_dates))),
    coalesce((select sum(op.missing)::integer from public.open_posts(
        (select min(d) from unnest(p_dates) d), (select max(d) from unnest(p_dates) d), p_hotel) op
      where op.job_role_id = jr.id and op.work_date = any (p_dates)), 0)
  from public.job_roles jr
  where exists (select 1 from public.employees e where e.job_role_id = jr.id and e.status = 'active')
  order by jr.name;
end $$;

-- Best people for one job, for the shift on the first day picked.
create or replace function public.quick_staff_people(
  p_hotel uuid, p_shift_template uuid, p_dates date[], p_job_role uuid, p_limit integer default 8)
returns table (employee_id uuid, staff_no integer, full_name text, week_minutes integer, times_at_hotel integer,
  reason text, problems jsonb, blocked boolean, needs_override boolean, free_all_days boolean)
language plpgsql stable security definer set search_path = '' as $$
declare
  st public.shift_templates%rowtype;
  v_day date := (select min(d) from unnest(p_dates) d);
  v_post public.hotel_posts%rowtype;
begin
  if not public.staff_can('owner', 'operations') then
    raise exception 'APP_DENIED: Only the owner or operations can give duties';
  end if;
  select * into st from public.shift_templates where id = p_shift_template;
  if st.id is null then
    raise exception 'APP_SHIFT: Pick a shift';
  end if;
  select * into v_post from public.hotel_posts hp
  where hp.hotel_id = p_hotel and hp.job_role_id = p_job_role and hp.shift_template_id = p_shift_template
    and v_day between hp.valid_from and coalesce(hp.valid_to, 'infinity'::date)
  order by hp.created_at limit 1;

  return query
  select f.employee_id, f.staff_no, f.full_name, f.week_minutes, f.times_at_hotel, f.reason, f.problems, f.blocked,
    f.needs_override,
    not exists (select 1 from public.duties du where du.employee_id = f.employee_id and du.status <> 'cancelled'
                and du.work_date = any (p_dates))
  from public.fill_suggestions(p_hotel,
    public.dubai_at(v_day, st.start_time),
    public.dubai_at(v_day + case when st.end_time <= st.start_time then 1 else 0 end, st.end_time),
    st.break_minutes, p_job_role, coalesce(v_post.required_skill_ids, '{}'), coalesce(v_post.language_ids, '{}'),
    coalesce(v_post.is_outdoor, false), p_limit) f;
end $$;

-- Give the duties. Each person gets one duty per day picked. Anything that
-- breaks a rule is skipped and listed; the rest go through.
create or replace function public.quick_assign(
  p_hotel uuid, p_shift_template uuid, p_dates date[], p_employee_ids uuid[], p_send boolean default true)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  st public.shift_templates%rowtype;
  v_short text;
  v_done integer := 0;
  v_failed jsonb := '[]';
  v_days jsonb := '{}';
  v_post public.hotel_posts%rowtype;
  v_starts timestamptz;
  v_ends timestamptz;
  v_duty uuid;
  v_dates text;
  e record;
  d date;
begin
  if not public.staff_can('owner', 'operations') then
    raise exception 'APP_DENIED: Only the owner or operations can give duties';
  end if;
  if coalesce(array_length(p_dates, 1), 0) = 0 or coalesce(array_length(p_employee_ids, 1), 0) = 0 then
    raise exception 'APP_SHIFT: Pick at least one day and one person';
  end if;
  if array_length(p_dates, 1) > 14 or array_length(p_employee_ids, 1) > 100 then
    raise exception 'APP_SHIFT: Too many at once. Pick up to 14 days and 100 people.';
  end if;
  select * into st from public.shift_templates where id = p_shift_template and active;
  if st.id is null then
    raise exception 'APP_SHIFT: Pick a shift';
  end if;
  select short_name into v_short from public.hotels where id = p_hotel and active;
  if v_short is null then
    raise exception 'APP_SHIFT: This hotel is not active';
  end if;

  for e in select em.id, em.full_name, em.job_role_id, jr.name as job from public.employees em
           join public.job_roles jr on jr.id = em.job_role_id
           where em.id = any (p_employee_ids) order by em.full_name loop
    v_dates := null;
    foreach d in array (select array_agg(x order by x) from (select distinct unnest(p_dates) x) y) loop
      v_starts := public.dubai_at(d, st.start_time);
      v_ends := public.dubai_at(d + case when st.end_time <= st.start_time then 1 else 0 end, st.end_time);
      select * into v_post from public.hotel_posts hp
      where hp.hotel_id = p_hotel and hp.job_role_id = e.job_role_id and hp.shift_template_id = p_shift_template
        and d between hp.valid_from and coalesce(hp.valid_to, 'infinity'::date)
        and extract(isodow from d)::smallint = any (hp.weekdays)
      order by hp.created_at limit 1;
      begin
        if exists (select 1 from public.duties x where x.employee_id = e.id and x.status <> 'cancelled' and x.work_date = d) then
          raise exception 'APP_DUTY: Already has a duty that day';
        end if;
        insert into public.duties (employee_id, hotel_id, post_id, starts_at, ends_at, work_date, break_minutes, department,
          shift_kind, is_outdoor, area_note, uniform_note, status)
        values (e.id, p_hotel, v_post.id, v_starts, v_ends, d, st.break_minutes, coalesce(v_post.department, e.job),
          st.kind, coalesce(v_post.is_outdoor, false), v_post.area_note, v_post.uniform_note,
          case when p_send then 'sent'::public.duty_status else 'draft'::public.duty_status end)
        returning id into v_duty;
        v_done := v_done + 1;
        v_dates := coalesce(v_dates || ', ', '') || to_char(d, 'FMDy FMDD');
        if p_send then
          insert into public.duty_changes (duty_id, employee_id, changed_by, what, summary, notified_at)
          values (v_duty, e.id, auth.uid(), jsonb_build_object('added', true),
            'New duty: ' || to_char(d, 'FMDay FMDD Mon') || ', ' || public.hhmm(v_starts) || ' to ' || public.hhmm(v_ends)
              || ' at ' || v_short, now());
        end if;
      exception when others then
        v_failed := v_failed || jsonb_build_object('employee_id', e.id, 'name', e.full_name, 'date', d,
          'reason', regexp_replace(sqlerrm, '^APP_[A-Z_]+: ', ''));
      end;
    end loop;
    if p_send and v_dates is not null then
      perform public.notify(public.employee_login(e.id), 'duty_change', 'New duties',
        v_dates || ', ' || to_char(st.start_time, 'HH24:MI') || ' to ' || to_char(st.end_time, 'HH24:MI') || ' at ' || v_short
          || '. Please open and confirm them.', jsonb_build_object('hotel_id', p_hotel));
    end if;
  end loop;
  return jsonb_build_object('done', v_done, 'failed', v_failed, 'sent', p_send);
end $$;

------------------------------------------------------------------------------
-- Who can run what
------------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array[
    'public.copy_last_week_all(date)', 'public.my_open_shifts(integer)', 'public.claim_open_shift(uuid, date, text)',
    'public.cancel_open_shift_claim(uuid)', 'public.open_shift_claims_waiting()', 'public.decide_open_shift(uuid, boolean, text)',
    'public.message_staff(uuid[], text, text)', 'public.hotel_month_report(uuid, date)', 'public.bulk_staff_change(uuid[], text, jsonb)',
    'public.quick_staff_jobs(uuid, date[])', 'public.quick_staff_people(uuid, uuid, date[], uuid, integer)',
    'public.quick_assign(uuid, uuid, date[], uuid[], boolean)']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
