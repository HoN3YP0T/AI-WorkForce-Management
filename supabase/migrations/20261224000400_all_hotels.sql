-- Work across every hotel at once, for 100 to 1,000 staff: one roster week board, one list of
-- attendance problems, sending and signing off every hotel in one step, staff pages searched on the
-- server, and a faster salary calculation. No table is changed.

------------------------------------------------------------------------------
-- Faster salaries: the same figures, worked out once per person
------------------------------------------------------------------------------
-- Without "materialized" the inputs were worked out again for every place they are used.
create or replace function public.pay_for(p_employee uuid, p_month date, p_take_limit bigint default null, p_until date default null)
returns jsonb
language sql stable security definer set search_path = '' as $$
  with i as materialized (select public.pay_inputs(p_employee, p_month, p_take_limit, p_until) as i)
  select case when i.i is null then null
    else jsonb_build_object('inputs', i.i - 'rules', 'result', public.pay_compute(i.i)) end
  from i
$$;

------------------------------------------------------------------------------
-- Roster: the week at every hotel
------------------------------------------------------------------------------
create or replace function public.roster_board(p_week_start date)
returns table (hotel_id uuid, hotel_name text, hotel_short text, needed integer[], missing integer[],
  drafts integer, sent integer, seen integer)
language plpgsql stable security definer set search_path = '' as $$
declare v_week date := date_trunc('week', p_week_start)::date;
begin
  if not public.staff_can('owner', 'hr', 'operations', 'accountant') then
    raise exception 'APP_DENIED: Only the office can see every hotel';
  end if;
  return query
  with days as (select v_week + n as d, n from generate_series(0, 6) n),
  posts as (
    select op.hotel_id as h, op.work_date as d, sum(op.needed)::integer as needed, sum(op.missing)::integer as missing
    from public.open_posts(v_week, v_week + 6) op group by 1, 2
  ),
  duty as (
    select du.hotel_id as h, count(*) filter (where du.status = 'draft')::integer as drafts,
      count(*) filter (where du.status in ('sent', 'seen'))::integer as sent, count(*) filter (where du.status = 'seen')::integer as seen
    from public.duties du
    where du.work_date between v_week and v_week + 6 and du.employee_id is not null and du.status <> 'cancelled'
    group by 1
  )
  select ho.id, ho.name, ho.short_name,
    array_agg(coalesce(po.needed, 0) order by days.n), array_agg(coalesce(po.missing, 0) order by days.n),
    coalesce(max(duty.drafts), 0), coalesce(max(duty.sent), 0), coalesce(max(duty.seen), 0)
  from public.hotels ho
  cross join days
  left join posts po on po.h = ho.id and po.d = days.d
  left join duty on duty.h = ho.id
  where ho.active
  group by ho.id, ho.name, ho.short_name
  order by ho.name;
end $$;

-- Send every hotel's drafts for a week. Each person gets one alert, also when they work at two hotels.
create or replace function public.send_roster_all(p_week_start date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_week date := date_trunc('week', p_week_start)::date;
  v_duties integer; v_hotels integer; v_people uuid[];
  v_person uuid;
begin
  if not public.staff_can('owner', 'operations') then
    raise exception 'APP_DENIED: Only the owner or operations can send the roster';
  end if;
  with s as (
    update public.duties du set status = 'sent', sent_at = now()
    where du.status = 'draft' and du.employee_id is not null and du.work_date between v_week and v_week + 6
      and exists (select 1 from public.hotels h where h.id = du.hotel_id and h.active)
    returning du.hotel_id, du.employee_id
  ), log as (
    insert into public.roster_sends (hotel_id, week_start, duty_count)
    select s.hotel_id, v_week, count(*) from s group by s.hotel_id returning 1
  )
  select count(*), count(distinct s.hotel_id), array_agg(distinct s.employee_id)
  into v_duties, v_hotels, v_people from s;
  foreach v_person in array coalesce(v_people, '{}') loop
    perform public.notify(public.employee_login(v_person), 'roster', 'Your duties are ready',
      'Duties for ' || to_char(v_week, 'FMDD') || ' to ' || to_char(v_week + 6, 'FMDD Mon') || ' are ready. Please open and confirm them.',
      jsonb_build_object('week_start', v_week));
  end loop;
  return jsonb_build_object('duties', v_duties, 'hotels', v_hotels, 'people', coalesce(cardinality(v_people), 0));
end $$;

------------------------------------------------------------------------------
-- Attendance: every hotel, and only the duties that need someone
------------------------------------------------------------------------------
create or replace function public.attendance_hotels(p_date date)
returns table (hotel_id uuid, hotel_name text, hotel_short text, duties integer, clocked_in integer, late integer,
  start_later integer, not_arrived integer, absent integer, no_clock_out integer, signed_to date)
language sql stable security definer set search_path = '' as $$
  with g as (select make_interval(mins => coalesce((public.rule('clock_in') ->> 'late_grace_minutes')::integer, 5)) as grace),
  mine as (
    select h.id, h.name, h.short_name from public.hotels h
    where h.active and (public.staff_can('owner', 'hr', 'operations', 'accountant') or h.id = any (public.my_hotel_ids()))
  ),
  a as (
    select du.hotel_id as h, count(*)::integer as duties,
      count(*) filter (where ar.clock_in_at is not null)::integer as clocked,
      count(*) filter (where ar.state = 'late')::integer as late,
      count(*) filter (where ar.clock_in_at is null and du.starts_at + g.grace > now())::integer as later,
      count(*) filter (where ar.clock_in_at is null and du.starts_at + g.grace <= now() and du.ends_at > now())::integer as missing,
      count(*) filter (where ar.clock_in_at is null and du.ends_at <= now())::integer as absent,
      count(*) filter (where ar.clock_in_at is not null and ar.clock_out_at is null and du.ends_at < now())::integer as no_out
    from g, public.duties du left join public.attendance_records ar on ar.duty_id = du.id
    where du.work_date = p_date and du.status in ('sent', 'seen') and du.employee_id is not null
    group by 1
  )
  select mine.id, mine.name, mine.short_name, coalesce(a.duties, 0), coalesce(a.clocked, 0), coalesce(a.late, 0), coalesce(a.later, 0),
    coalesce(a.missing, 0), coalesce(a.absent, 0), coalesce(a.no_out, 0),
    (select max(so.to_date) from public.attendance_signoffs so where so.hotel_id = mine.id)
  from mine left join a on a.h = mine.id
  order by mine.name
$$;

create or replace function public.attendance_problems(p_date date)
returns table (duty_id uuid, employee_id uuid, staff_no integer, full_name text, phone text, job_role text, hotel_id uuid,
  hotel_short text, work_date date, starts_at timestamptz, ends_at timestamptz, clock_in_at timestamptz, clock_out_at timestamptz,
  late_minutes integer, problem text, locked boolean)
language sql stable security definer set search_path = '' as $$
  with g as (select make_interval(mins => coalesce((public.rule('clock_in') ->> 'late_grace_minutes')::integer, 5)) as grace),
  x as (
    select du.id, e.id as eid, e.staff_no, e.full_name, e.phone, jr.name as job, du.hotel_id as hid, h.short_name, du.work_date,
      du.starts_at, du.ends_at, ar.clock_in_at, ar.clock_out_at, coalesce(ar.late_minutes, 0) as late,
      case when ar.clock_in_at is null and du.starts_at + g.grace <= now() and du.ends_at > now() then 'not_arrived'
           when ar.clock_in_at is not null and ar.clock_out_at is null and du.ends_at < now() then 'no_clock_out'
           when ar.clock_in_at is null and du.ends_at <= now() then 'absent'
           when ar.state = 'late' then 'late' end as problem
    from g, public.duties du
    join public.employees e on e.id = du.employee_id
    join public.job_roles jr on jr.id = e.job_role_id
    join public.hotels h on h.id = du.hotel_id
    left join public.attendance_records ar on ar.duty_id = du.id
    where du.work_date = p_date and du.status in ('sent', 'seen')
      and (public.staff_can('owner', 'hr', 'operations', 'accountant') or du.hotel_id = any (public.my_hotel_ids()))
  )
  select x.id, x.eid, x.staff_no, x.full_name, x.phone, x.job, x.hid, x.short_name, x.work_date, x.starts_at, x.ends_at,
    x.clock_in_at, x.clock_out_at, x.late, x.problem,
    exists (select 1 from public.attendance_signoffs so where so.hotel_id = x.hid and so.to_date >= p_date)
  from x where x.problem is not null
  order by array_position(array['not_arrived', 'no_clock_out', 'absent', 'late'], x.problem), x.starts_at, x.full_name
$$;

-- Sign off every hotel that is ready, up to a date. Hotels with something to fix are listed with the reason.
create or replace function public.sign_off_all(p_to date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_done integer := 0;
  v_left jsonb := '[]';
  h record;
begin
  if not public.staff_can('owner', 'operations') then
    raise exception 'APP_DENIED: Only the owner or operations can sign off every hotel';
  end if;
  for h in
    select ho.id, ho.short_name from public.hotels ho
    where ho.active
      and exists (select 1 from public.duties du where du.hotel_id = ho.id and du.status in ('sent', 'seen') and du.employee_id is not null
                  and du.work_date between date_trunc('month', p_to)::date and p_to)
      and not exists (select 1 from public.attendance_signoffs so where so.hotel_id = ho.id and so.to_date >= p_to)
    order by ho.name
  loop
    begin
      perform public.sign_off_attendance(h.id, p_to, null);
      v_done := v_done + 1;
    exception when others then
      v_left := v_left || jsonb_build_object('hotel_id', h.id, 'hotel', h.short_name, 'reason', regexp_replace(sqlerrm, '^APP_[A-Z_]+: ', ''));
    end;
  end loop;
  return jsonb_build_object('done', v_done, 'left', v_left);
end $$;

------------------------------------------------------------------------------
-- Staff: searched and paged on the server
------------------------------------------------------------------------------
-- Everyone who matches. Each word can match the name, phone, email or staff number, in any order.
-- Runs with the reader's own access rules.
create or replace function public.staff_ids(p_search text default null, p_status text default 'active', p_job uuid default null, p_hotel uuid default null)
returns uuid[]
language sql stable security invoker set search_path = '' as $$
  select coalesce(array_agg(e.id order by e.staff_no), '{}') from public.employees e
  where (p_status = 'all' or e.status::text = p_status)
    and (p_job is null or e.job_role_id = p_job)
    and (p_hotel is null or exists (
      select 1 from public.duties du where du.employee_id = e.id and du.hotel_id = p_hotel and du.status <> 'cancelled'
        and du.work_date between date_trunc('week', public.dubai_today())::date and date_trunc('week', public.dubai_today())::date + 6))
    and not exists (
      select 1 from regexp_split_to_table(lower(trim(coalesce(p_search, ''))), '\s+') w(word)
      where w.word <> '' and position(w.word in lower(e.full_name || ' ' || e.staff_no || ' ' || e.phone || ' ' || replace(e.phone, ' ', '') || ' ' || coalesce(e.email, ''))) = 0)
$$;

create or replace function public.staff_page(p_search text default null, p_status text default 'active', p_job uuid default null,
  p_hotel uuid default null, p_limit integer default 50, p_offset integer default 0)
returns jsonb
language sql stable security invoker set search_path = '' as $$
  with ids as materialized (select public.staff_ids(p_search, p_status, p_job, p_hotel) as all_ids),
  page as (
    select u.id, u.n from ids, unnest(ids.all_ids) with ordinality u(id, n)
    order by u.n limit least(greatest(p_limit, 1), 200) offset greatest(p_offset, 0)
  )
  select jsonb_build_object('total', (select cardinality(all_ids) from ids),
    'rows', coalesce((select jsonb_agg(to_jsonb(e) || jsonb_build_object('job_roles', jsonb_build_object('name', jr.name)) order by page.n)
      from page join public.employees e on e.id = page.id join public.job_roles jr on jr.id = e.job_role_id), '[]'))
$$;

------------------------------------------------------------------------------
-- Documents to renew: counts for everyone, one page of rows
------------------------------------------------------------------------------
create or replace function public.documents_page(p_days integer default 90, p_search text default null, p_type text default null,
  p_limit integer default 50, p_offset integer default 0)
returns jsonb
language sql stable security invoker set search_path = '' as $$
  with m as materialized (
    select d.* from public.document_expiry d
    where d.employee_status = 'active' and d.days_left <= p_days
      and (p_type is null or d.doc_type::text = p_type)
      and not exists (select 1 from regexp_split_to_table(lower(trim(coalesce(p_search, ''))), '\s+') w(word)
                      where w.word <> '' and position(w.word in lower(d.full_name || ' ' || d.staff_no)) = 0)
  )
  select jsonb_build_object('total', count(*), 'expired', count(*) filter (where m.days_left < 0),
    'in_30', count(*) filter (where m.days_left between 0 and 30), 'later', count(*) filter (where m.days_left > 30),
    'rows', coalesce((select jsonb_agg(to_jsonb(p) order by p.expires_on, p.full_name, p.id) from (
      select * from m order by m.expires_on, m.full_name, m.id limit least(greatest(p_limit, 1), 200) offset greatest(p_offset, 0)) p), '[]'))
  from m
$$;

------------------------------------------------------------------------------
-- Requests: approve many in one step. Each one is checked on its own.
------------------------------------------------------------------------------
create or replace function public.approve_requests(p_items jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_done integer := 0;
  v_failed jsonb := '[]';
  x record;
begin
  if not public.staff_can('owner', 'hr', 'operations', 'accountant') then
    raise exception 'APP_DENIED: Only the office can answer requests';
  end if;
  if jsonb_array_length(p_items) > 500 then
    raise exception 'APP_REQUEST: Approve at most 500 at a time';
  end if;
  for x in select i ->> 'kind' as kind, (i ->> 'id')::uuid as id from jsonb_array_elements(p_items) i loop
    begin
      perform public.decide_request(x.kind, x.id, true);
      v_done := v_done + 1;
    exception when others then
      v_failed := v_failed || jsonb_build_object('kind', x.kind, 'id', x.id, 'reason', regexp_replace(sqlerrm, '^APP_[A-Z_]+: ', ''));
    end;
  end loop;
  return jsonb_build_object('done', v_done, 'failed', v_failed);
end $$;

------------------------------------------------------------------------------
-- Who can run what, and more time for the steps that touch every hotel
------------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array[
    'public.roster_board(date)', 'public.send_roster_all(date)', 'public.attendance_hotels(date)', 'public.attendance_problems(date)',
    'public.sign_off_all(date)', 'public.staff_ids(text, text, uuid, uuid)', 'public.staff_page(text, text, uuid, uuid, integer, integer)',
    'public.documents_page(integer, text, text, integer, integer)', 'public.approve_requests(jsonb)']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  -- Supabase stops a normal request after 8 seconds. The API reads these longer limits from the function.
  foreach f in array array[
    'public.payroll_calculate(date)', 'public.payroll_mark_paid(date, text)', 'public.copy_last_week_all(date)', 'public.send_roster_all(date)',
    'public.sign_off_all(date)', 'public.approve_requests(jsonb)', 'public.bulk_staff_change(uuid[], text, jsonb)', 'public.message_staff(uuid[], text, text)']
  loop
    execute format('alter function %s set statement_timeout = ''60s''', f);
  end loop;
end $$;
