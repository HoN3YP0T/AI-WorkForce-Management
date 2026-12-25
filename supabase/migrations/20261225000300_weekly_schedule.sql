-- A weekly schedule for each hotel. Hotels do not all need the same staff every week: one needs people
-- tomorrow and nobody the day after. So the need for a place is now kept day by day:
--   * a hotel with a fixed week keeps its regular places, and one day can still be changed;
--   * any other hotel needs staff only on the days picked in the weekly schedule.
-- Everything that looks for empty places (Today, the roster, filling, offers to staff) uses post_need / post_needs.

alter table public.hotels add column fixed_week boolean not null default true;
comment on column public.hotels.fixed_week is 'true: the same places every week. false: only the days picked in the weekly schedule.';
-- A regular week with a different number each day, Monday first. Empty: count_needed on each of the weekdays.
alter table public.hotel_posts add column week_counts smallint[] check (week_counts is null or cardinality(week_counts) = 7);

create table public.post_days (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.hotel_posts (id),
  work_date date not null,
  needed integer not null check (needed between 0 and 200),
  set_by uuid references public.profiles (id),
  updated_at timestamptz not null default now(),
  unique (post_id, work_date)
);
create index post_days_date_idx on public.post_days (work_date);
alter table public.post_days enable row level security;
revoke all on public.post_days from anon;
revoke insert, update, delete, truncate on public.post_days from authenticated;
create policy post_days_read on public.post_days for select to authenticated
  using (public.staff_can('owner', 'hr', 'operations', 'accountant')
    or exists (select 1 from public.hotel_posts hp where hp.id = post_id and hp.hotel_id = any (public.my_hotel_ids())));
create trigger touch_post_days before update on public.post_days for each row execute function public.touch_updated_at();
create trigger audit_post_days after insert or update or delete on public.post_days for each row execute function public.write_audit();

------------------------------------------------------------------------------
-- How many people a place needs on a day
------------------------------------------------------------------------------
-- The regular week alone, without the days changed by hand.
create or replace function public.regular_need(hp public.hotel_posts, p_date date) returns integer
language sql stable set search_path = '' as $$
  select case
    when p_date < hp.valid_from or p_date > coalesce(hp.valid_to, 'infinity'::date) then 0
    when not (select h.fixed_week from public.hotels h where h.id = hp.hotel_id) then 0
    when hp.week_counts is not null then hp.week_counts[extract(isodow from p_date)::integer]
    when extract(isodow from p_date)::smallint = any (hp.weekdays) then hp.count_needed
    else 0 end
$$;

create or replace function public.post_need(p_post uuid, p_date date) returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case when p_date > coalesce(hp.valid_to, 'infinity'::date) then 0 else coalesce(pd.needed, public.regular_need(hp, p_date)) end
    from public.hotel_posts hp left join public.post_days pd on pd.post_id = hp.id and pd.work_date = p_date
    where hp.id = p_post), 0)
$$;

-- Every place and day with somebody needed.
create or replace function public.post_needs(p_from date, p_to date, p_hotel uuid default null)
returns table (post_id uuid, work_date date, needed integer)
language sql stable security definer set search_path = '' as $$
  select x.id, x.d, x.needed from (
    select hp.id, dd.d, coalesce(pd.needed, case
        when not h.fixed_week or dd.d < hp.valid_from then 0
        when hp.week_counts is not null then hp.week_counts[extract(isodow from dd.d)::integer]
        when extract(isodow from dd.d)::smallint = any (hp.weekdays) then hp.count_needed
        else 0 end)::integer as needed
    from public.hotel_posts hp
    join public.hotels h on h.id = hp.hotel_id and h.active
    cross join (select g::date as d from generate_series(p_from, p_to, interval '1 day') g) dd
    left join public.post_days pd on pd.post_id = hp.id and pd.work_date = dd.d
    where (p_hotel is null or hp.hotel_id = p_hotel) and dd.d <= coalesce(hp.valid_to, 'infinity'::date)
  ) x where x.needed > 0
$$;

------------------------------------------------------------------------------
-- The weekly schedule
------------------------------------------------------------------------------
-- Every hotel with its kinds of work: how many are needed and how many have the duty, Monday to Sunday.
-- `usual` and `last_day` are what the hotel had the last time, so one press can pick a day again.
-- `extra` has a duty there without a place; `told` is how many of the day already know about their duty.
create or replace function public.week_schedule(p_week date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_week date := date_trunc('week', p_week)::date;
begin
  if not public.staff_can('owner', 'hr', 'operations', 'accountant') then
    raise exception 'APP_DENIED: Only the office can see the schedule';
  end if;
  return (
    with days as (select n, v_week + n as d from generate_series(0, 6) n),
    needs as materialized (select * from public.post_needs(v_week, v_week + 6)),
    given as materialized (
      select du.hotel_id, du.post_id, du.work_date, count(*)::integer as n, (count(*) filter (where du.status <> 'draft'))::integer as told from public.duties du
      where du.work_date between v_week and v_week + 6 and du.status <> 'cancelled' and du.employee_id is not null group by 1, 2, 3),
    lines as (
      select hp.hotel_id, hp.created_at, hp.id, jsonb_build_object(
        'post_id', hp.id, 'department', hp.department, 'area_note', hp.area_note, 'job_role_id', hp.job_role_id, 'job', jr.name,
        'shift_template_id', st.id, 'shift', st.name, 'kind', st.kind, 'start', to_char(st.start_time, 'HH24:MI'), 'end', to_char(st.end_time, 'HH24:MI'),
        'needed', (select jsonb_agg(coalesce(ne.needed, 0) order by days.n) from days left join needs ne on ne.post_id = hp.id and ne.work_date = days.d),
        'given', (select jsonb_agg(coalesce(gi.n, 0) order by days.n) from days left join given gi on gi.post_id = hp.id and gi.work_date = days.d),
        'usual', coalesce((select pd.needed from public.post_days pd where pd.post_id = hp.id and pd.needed > 0 and pd.work_date < v_week + 7 order by pd.work_date desc limit 1),
          (select max(c) from unnest(hp.week_counts) c where c > 0), hp.count_needed),
        'last_day', greatest((select max(pd.work_date) from public.post_days pd where pd.post_id = hp.id and pd.needed > 0 and pd.work_date < v_week + 7),
          (select max(du.work_date) from public.duties du where du.post_id = hp.id and du.status <> 'cancelled' and du.work_date < v_week + 7))) as line,
        st.start_time, jr.name as job
      from public.hotel_posts hp
      join public.job_roles jr on jr.id = hp.job_role_id
      join public.shift_templates st on st.id = hp.shift_template_id
      where hp.valid_to is null or hp.valid_to >= v_week)
    select jsonb_build_object('week', v_week, 'hotels', coalesce(jsonb_agg(jsonb_build_object(
        'id', h.id, 'name', h.name, 'short', h.short_name, 'fixed_week', h.fixed_week,
        'extra', (select jsonb_agg(coalesce(gi.n, 0) order by days.n) from days left join given gi on gi.hotel_id = h.id and gi.post_id is null and gi.work_date = days.d),
        'told', (select jsonb_agg((select coalesce(sum(gi.told), 0) from given gi where gi.hotel_id = h.id and gi.work_date = days.d) order by days.n) from days),
        'lines', (select coalesce(jsonb_agg(l.line order by l.start_time, l.job, l.created_at, l.id), '[]') from lines l where l.hotel_id = h.id)
      ) order by h.name), '[]'))
    from public.hotels h where h.active);
end $$;

-- The place for a job and a shift at a hotel. Made when the hotel never had one; it then needs nobody until a day is set.
create or replace function public.place_for(p_hotel uuid, p_job uuid, p_shift uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  select hp.id into v_id from public.hotel_posts hp
  where hp.hotel_id = p_hotel and hp.job_role_id = p_job and hp.shift_template_id = p_shift and (hp.valid_to is null or hp.valid_to > public.dubai_today() + 60)
  order by hp.created_at, hp.id limit 1;
  if v_id is not null then return v_id; end if;
  if not exists (select 1 from public.shift_templates st where st.id = p_shift and st.active and (st.hotel_id is null or st.hotel_id = p_hotel)) then
    raise exception 'APP_SHIFT: Pick a shift';
  end if;
  insert into public.hotel_posts (hotel_id, department, job_role_id, shift_template_id, count_needed, weekdays)
  select p_hotel, jr.name, jr.id, p_shift, 1, '{}' from public.job_roles jr where jr.id = p_job
  returning id into v_id;
  if v_id is null then raise exception 'APP_SHIFT: Pick a job'; end if;
  return v_id;
end $$;

create or replace function public.set_need(p_post uuid, p_date date, p_needed integer) returns void
language plpgsql security definer set search_path = '' as $$
declare hp public.hotel_posts%rowtype;
begin
  select * into strict hp from public.hotel_posts where id = p_post;
  if p_needed = public.regular_need(hp, p_date) then
    delete from public.post_days where post_id = p_post and work_date = p_date;
  else
    insert into public.post_days as pd (post_id, work_date, needed, set_by) values (p_post, p_date, p_needed, auth.uid())
    on conflict (post_id, work_date) do update set needed = excluded.needed, set_by = excluded.set_by where pd.needed <> excluded.needed;
  end if;
end $$;

-- Save any number of days. Each item: {"date", "needed"} with "post_id", or with "hotel_id", "job_role_id" and "shift_template_id".
create or replace function public.set_schedule(p_items jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare i jsonb; v_date date; v_needed integer; v_n integer := 0;
begin
  if not public.staff_can('owner', 'operations') then
    raise exception 'APP_DENIED: Only the owner or operations can change the schedule';
  end if;
  if jsonb_array_length(p_items) > 3000 then raise exception 'APP_SHIFT: Too many changes at once'; end if;
  for i in select * from jsonb_array_elements(p_items) loop
    v_date := (i ->> 'date')::date; v_needed := (i ->> 'needed')::integer;
    if v_date is null or v_date < public.dubai_today() then raise exception 'APP_SHIFT: This day is over'; end if;
    if v_date > public.dubai_today() + 400 then raise exception 'APP_SHIFT: Pick a day in the next year'; end if;
    if v_needed is null or v_needed not between 0 and 200 then raise exception 'APP_SHIFT: A place can need 0 to 200 people'; end if;
    perform public.set_need(coalesce((i ->> 'post_id')::uuid,
      public.place_for((i ->> 'hotel_id')::uuid, (i ->> 'job_role_id')::uuid, (i ->> 'shift_template_id')::uuid)), v_date, v_needed);
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- A hotel asked for this many more people. Places that are still empty count towards them.
create or replace function public.ask_for_staff(p_hotel uuid, p_job uuid, p_shift uuid, p_dates date[], p_count integer) returns void
language plpgsql security definer set search_path = '' as $$
declare v_post uuid; d date;
begin
  if not public.staff_can('owner', 'operations') then
    raise exception 'APP_DENIED: Only the owner or operations can change the schedule';
  end if;
  if p_count not between 1 and 200 or coalesce(cardinality(p_dates), 0) not between 1 and 31 then raise exception 'APP_SHIFT: Pick 1 to 200 people and up to 31 days'; end if;
  v_post := public.place_for(p_hotel, p_job, p_shift);
  foreach d in array p_dates loop
    continue when d < public.dubai_today();
    perform public.set_need(v_post, d, least(200, greatest(public.post_need(v_post, d),
      p_count + (select count(*) from public.duties du where du.post_id = v_post and du.work_date = d and du.status <> 'cancelled' and du.employee_id is not null)::integer)));
  end loop;
end $$;

-- Pick the same days and numbers as the week before, for hotels without a fixed week that have nothing picked yet.
create or replace function public.copy_schedule(p_week date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_week date := date_trunc('week', p_week)::date; v_hotels integer; v_places integer;
begin
  if not public.staff_can('owner', 'operations') then
    raise exception 'APP_DENIED: Only the owner or operations can change the schedule';
  end if;
  with busy as (select distinct hp.hotel_id from public.post_needs(v_week, v_week + 6) n join public.hotel_posts hp on hp.id = n.post_id where n.work_date >= public.dubai_today()),
  put as (
    insert into public.post_days as pd (post_id, work_date, needed, set_by)
    select n.post_id, n.work_date + 7, n.needed, auth.uid()
    from public.post_needs(v_week - 7, v_week - 1) n join public.hotel_posts hp on hp.id = n.post_id join public.hotels h on h.id = hp.hotel_id
    where not h.fixed_week and n.work_date + 7 >= public.dubai_today() and n.work_date + 7 <= coalesce(hp.valid_to, 'infinity'::date)
      and hp.hotel_id not in (select b.hotel_id from busy b)
    on conflict (post_id, work_date) do update set needed = excluded.needed, set_by = excluded.set_by
    returning pd.post_id, pd.needed)
  select count(distinct hp.hotel_id), coalesce(sum(put.needed), 0) into v_hotels, v_places from put join public.hotel_posts hp on hp.id = put.post_id;
  return jsonb_build_object('hotels', v_hotels, 'places', v_places);
end $$;

-- Turn the fixed week of a hotel on or off. On: the week on the screen is the week that repeats (also for a hotel that
-- already has one); weeks changed by hand stay as they are.
-- Off: what is on the schedule up to the end of that week stays, later weeks are empty until days are picked.
create or replace function public.set_fixed_week(p_hotel uuid, p_fixed boolean, p_week date) returns void
language plpgsql security definer set search_path = '' as $$
declare v_week date := date_trunc('week', p_week)::date; v_today date := public.dubai_today();
begin
  if not public.staff_can('owner', 'operations') then
    raise exception 'APP_DENIED: Only the owner or operations can change the schedule';
  end if;
  perform 1 from public.hotels h where h.id = p_hotel for update;
  if p_fixed then
    update public.hotel_posts hp set week_counts = w.counts,
      weekdays = coalesce((select array_agg(d::smallint order by d) from unnest(w.counts) with ordinality x(c, d) where c > 0), '{}'),
      count_needed = coalesce((select max(c) from unnest(w.counts) c where c > 0), hp.count_needed)
    from (select x.id, array_agg(public.post_need(x.id, v_week + n)::smallint order by n) as counts
          from public.hotel_posts x cross join generate_series(0, 6) n where x.hotel_id = p_hotel group by x.id) w
    where w.id = hp.id and (hp.valid_to is null or hp.valid_to >= v_today);
    update public.hotels set fixed_week = true where id = p_hotel;
    delete from public.post_days pd using public.hotel_posts hp
    where hp.id = pd.post_id and hp.hotel_id = p_hotel and pd.work_date >= v_today and pd.needed = public.regular_need(hp, pd.work_date);
  elsif (select h.fixed_week from public.hotels h where h.id = p_hotel) then
    insert into public.post_days (post_id, work_date, needed, set_by)
    select n.post_id, n.work_date, n.needed, auth.uid() from public.post_needs(v_today, greatest(least(v_week, v_today + 60) + 6, v_today), p_hotel) n
    on conflict (post_id, work_date) do nothing;
    update public.hotels set fixed_week = false where id = p_hotel;
  end if;
end $$;

-- The hotel needs nobody there any more: take back the duties of these days that no place needs and that have not started.
-- Each person who already had the duty gets the usual "Duty cancelled" alert. Returns how many people had one.
create or replace function public.cancel_not_needed(p_hotel uuid, p_dates date[]) returns integer
language plpgsql security definer set search_path = '' as $$
declare r record; v_n integer := 0;
begin
  if not public.staff_can('owner', 'operations') then
    raise exception 'APP_DENIED: Only the owner or operations can cancel duties';
  end if;
  for r in
    select du.id, du.status from public.duties du
    where du.hotel_id = p_hotel and du.work_date = any (p_dates) and du.status <> 'cancelled' and du.starts_at > now()
      and not exists (select 1 from public.attendance_records ar where ar.duty_id = du.id and ar.clock_in_at is not null)
      and case when du.post_id is null then not exists (select 1 from public.post_needs(du.work_date, du.work_date, p_hotel)) else public.post_need(du.post_id, du.work_date) = 0 end
    order by du.starts_at
  loop
    if r.status = 'draft' then delete from public.duties where id = r.id;
    else update public.duties set status = 'cancelled' where id = r.id; v_n := v_n + 1; end if;
  end loop;
  return v_n;
end $$;

------------------------------------------------------------------------------
-- The same functions as before, now with the need of the day
------------------------------------------------------------------------------
create or replace function public.open_posts(p_from date, p_to date, p_hotel uuid default null)
returns table (
  hotel_id uuid, hotel_name text, hotel_short text, post_id uuid, work_date date, department text,
  job_role_id uuid, job_role text, shift_kind public.shift_kind, starts_at timestamptz, ends_at timestamptz,
  break_minutes integer, is_outdoor boolean, required_skill_ids uuid[], language_ids uuid[],
  area_note text, uniform_note text, needed integer, filled integer, missing integer)
language sql stable security definer set search_path = '' as $$
  with p as (
    select hp.*, dd.needed, st.kind, st.start_time, st.end_time, st.break_minutes as brk, dd.work_date as d,
      public.dubai_at(dd.work_date, st.start_time) as s,
      public.dubai_at(dd.work_date + case when st.end_time <= st.start_time then 1 else 0 end, st.end_time) as e
    from public.post_needs(p_from, p_to, p_hotel) dd
    join public.hotel_posts hp on hp.id = dd.post_id
    join public.shift_templates st on st.id = hp.shift_template_id
    where (auth.uid() is null or public.staff_can('owner', 'hr', 'operations', 'accountant') or hp.hotel_id = any (public.my_hotel_ids()))
  )
  select p.hotel_id, h.name, h.short_name, p.id, p.d, p.department, p.job_role_id, jr.name, p.kind, p.s, p.e,
    p.brk, p.is_outdoor, p.required_skill_ids, p.language_ids, p.area_note, p.uniform_note,
    p.needed, least(p.needed, f.n)::integer, greatest(0, p.needed - f.n)::integer
  from p
  join public.hotels h on h.id = p.hotel_id
  join public.job_roles jr on jr.id = p.job_role_id
  cross join lateral (
    select count(*)::integer as n from public.duties du
    where du.post_id = p.id and du.work_date = p.d and du.status <> 'cancelled' and du.employee_id is not null
  ) f
  order by p.d, h.name, p.s, p.department
$$;

create or replace function public.open_places(p_from date, p_to date)
returns table (post_id uuid, hotel_id uuid, hotel_name text, hotel_short text, work_date date, department text,
  job_role_id uuid, job_role text, starts_at timestamptz, ends_at timestamptz, break_minutes integer,
  is_outdoor boolean, area_note text, uniform_note text, shift_kind public.shift_kind, missing integer)
language sql stable security definer set search_path = '' as $$
  with p as (
    select hp.*, dd.needed, st.kind, st.break_minutes as brk, dd.work_date as d,
      public.dubai_at(dd.work_date, st.start_time) as s,
      public.dubai_at(dd.work_date + case when st.end_time <= st.start_time then 1 else 0 end, st.end_time) as e
    from public.post_needs(p_from, p_to) dd
    join public.hotel_posts hp on hp.id = dd.post_id
    join public.shift_templates st on st.id = hp.shift_template_id
  )
  select p.id, p.hotel_id, h.name, h.short_name, p.d, p.department, p.job_role_id, jr.name, p.s, p.e, p.brk,
    p.is_outdoor, p.area_note, p.uniform_note, p.kind, greatest(0, p.needed - f.n)::integer
  from p
  join public.hotels h on h.id = p.hotel_id
  join public.job_roles jr on jr.id = p.job_role_id
  cross join lateral (
    select count(*)::integer as n from public.duties du
    where du.post_id = p.id and du.work_date = p.d and du.status <> 'cancelled' and du.employee_id is not null
  ) f
  where p.needed > f.n and p.s > now()
$$;

-- Copy last week's duties, but nobody to a day the weekly schedule leaves out.
create or replace function public.copy_last_week(p_hotel uuid, p_week_start date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_week date := date_trunc('week', p_week_start)::date;
  v_copied integer := 0;
  v_skipped jsonb := '[]';
  v_fixed boolean := (select h.fixed_week from public.hotels h where h.id = p_hotel);
  r record;
begin
  if not public.staff_can('owner', 'operations') then
    raise exception 'Only the owner or operations can change the roster';
  end if;
  for r in
    select du.*, e.full_name from public.duties du join public.employees e on e.id = du.employee_id
    where du.hotel_id = p_hotel and du.status <> 'cancelled' and du.employee_id is not null
      and du.work_date between v_week - 7 and v_week - 1
    order by du.starts_at
  loop
    if exists (select 1 from public.duties x where x.employee_id = r.employee_id and x.status <> 'cancelled'
               and x.work_date = r.work_date + 7) then
      continue;
    end if;
    -- Without a fixed week, and on a day changed by hand, only as many as the schedule asks for.
    if (not v_fixed or exists (select 1 from public.post_days pd where pd.post_id = r.post_id and pd.work_date = r.work_date + 7))
       and (r.post_id is null or public.post_need(r.post_id, r.work_date + 7) <= (select count(*) from public.duties x
         where x.post_id = r.post_id and x.work_date = r.work_date + 7 and x.status <> 'cancelled' and x.employee_id is not null)) then
      continue;
    end if;
    begin
      insert into public.duties (employee_id, hotel_id, post_id, starts_at, ends_at, break_minutes, department, shift_kind,
        is_outdoor, area_note, pickup_time, pickup_place, supervisor_employee_id, uniform_note, status, work_date)
      values (r.employee_id, r.hotel_id, r.post_id, r.starts_at + interval '7 days', r.ends_at + interval '7 days', r.break_minutes,
        r.department, r.shift_kind, r.is_outdoor, r.area_note, r.pickup_time, r.pickup_place, r.supervisor_employee_id,
        r.uniform_note, 'draft', r.work_date + 7);
      v_copied := v_copied + 1;
    exception when others then
      v_skipped := v_skipped || jsonb_build_object('name', r.full_name, 'date', r.work_date + 7,
        'reason', regexp_replace(sqlerrm, '^APP_[A-Z_]+: ', ''));
    end;
  end loop;
  return jsonb_build_object('copied', v_copied, 'skipped', v_skipped);
end $$;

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
        and public.post_need(hp.id, d) > 0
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

create or replace function public.give_duties(
  p_employee_ids uuid[], p_hotel uuid, p_dates date[], p_work jsonb, p_send boolean default true,
  p_move boolean default false, p_reason text default null, p_check boolean default false)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  st public.shift_templates%rowtype;
  v_post public.hotel_posts%rowtype;
  v_old public.duties%rowtype;
  v_dates date[];
  v_short text;
  v_start time; v_end time; v_break integer; v_kind public.shift_kind;
  v_starts timestamptz; v_ends timestamptz;
  v_area text := nullif(trim(p_work ->> 'area'), '');
  v_pickup_time text := nullif(trim(p_work ->> 'pickup_time'), '');
  v_pickup_place text := nullif(trim(p_work ->> 'pickup_place'), '');
  v_uniform text := nullif(trim(p_work ->> 'uniform'), '');
  v_reason text := nullif(trim(p_reason), '');
  v_people jsonb := '[]'; v_given jsonb; v_failed jsonb;
  v_done integer := 0; v_moved integer := 0; v_moved_one integer; v_new_days text; v_new_count integer;
  v_duty uuid; v_can_move boolean; v_text text;
  e record; d date;
begin
  if not public.staff_can('owner', 'operations') then
    raise exception 'APP_DENIED: Only the owner or operations can give duties';
  end if;
  select array_agg(distinct x order by x) into v_dates from unnest(p_dates) x where x is not null;
  if coalesce(cardinality(v_dates), 0) = 0 or coalesce(cardinality(p_employee_ids), 0) = 0 then
    raise exception 'APP_SHIFT: Pick at least one day and one person';
  end if;
  if cardinality(v_dates) > 14 or cardinality(p_employee_ids) > 100 then
    raise exception 'APP_SHIFT: Too many at once. Pick up to 14 days and 100 people.';
  end if;
  select short_name into v_short from public.hotels where id = p_hotel and active;
  if v_short is null then raise exception 'APP_SHIFT: This hotel is not active'; end if;

  if nullif(p_work ->> 'shift', '') is not null then
    select * into st from public.shift_templates where id = (p_work ->> 'shift')::uuid and active and (hotel_id is null or hotel_id = p_hotel);
    if st.id is null then raise exception 'APP_SHIFT: Pick a shift'; end if;
    v_start := st.start_time; v_end := st.end_time; v_break := st.break_minutes; v_kind := st.kind;
  else
    if coalesce(p_work ->> 'start', '') !~ '^\d\d:\d\d$' or coalesce(p_work ->> 'end', '') !~ '^\d\d:\d\d$' then
      raise exception 'APP_SHIFT: Pick a shift, or write the start and end time';
    end if;
    v_start := (p_work ->> 'start')::time; v_end := (p_work ->> 'end')::time; v_break := coalesce((p_work ->> 'break')::integer, 60);
    if v_break not between 0 and 180 then raise exception 'APP_SHIFT: The break can be 0 to 180 minutes'; end if;
    if v_start = v_end or (extract(epoch from v_end - v_start) / 3600 + case when v_end < v_start then 24 else 0 end) > 16 then
      raise exception 'APP_SHIFT: A duty can be up to 16 hours long';
    end if;
    v_kind := case when v_start >= '20:00' or v_start < '05:00' then 'night' when v_start >= '12:00' then 'evening' else 'morning' end;
  end if;

  begin
    for e in select em.id, em.staff_no, em.full_name, em.job_role_id, jr.name as job
             from public.employees em join public.job_roles jr on jr.id = em.job_role_id
             where em.id = any (p_employee_ids) order by em.full_name, em.id loop
      v_given := '[]'; v_failed := '[]'; v_moved_one := 0; v_new_days := null; v_new_count := 0;
      foreach d in array v_dates loop
        v_starts := public.dubai_at(d, v_start);
        v_ends := public.dubai_at(d + case when v_end <= v_start then 1 else 0 end, v_end);
        begin
          if v_starts <= now() then
            raise exception 'APP_DUTY: This shift started at %', public.hhmm(v_starts);
          end if;
          -- The place on the hotel's plan this duty fills, if the hotel has one for this job and shift.
          v_post := null;
          if st.id is not null then
            select * into v_post from public.hotel_posts hp
            where hp.hotel_id = p_hotel and hp.job_role_id = e.job_role_id and hp.shift_template_id = st.id
              and public.post_need(hp.id, d) > 0
            order by (select count(*) from public.duties f where f.post_id = hp.id and f.work_date = d and f.status <> 'cancelled' and f.employee_id is not null) >= public.post_need(hp.id, d),
              hp.created_at, hp.id limit 1;
          end if;

          v_old := null;
          select * into v_old from public.duties du
          where du.employee_id = e.id and du.status <> 'cancelled' and du.work_date = d order by du.starts_at limit 1;
          if v_old.id is not null then
            select h.short_name into v_text from public.hotels h where h.id = v_old.hotel_id;
            if v_old.hotel_id = p_hotel and v_old.starts_at = v_starts and v_old.ends_at = v_ends then
              v_failed := v_failed || jsonb_build_object('date', d, 'kind', 'same', 'can_move', false, 'reason', 'Already has this duty');
              continue;
            end if;
            v_can_move := v_old.starts_at > now()
              and not exists (select 1 from public.attendance_records ar where ar.duty_id = v_old.id)
              and not exists (select 1 from public.duty_reports dr where dr.duty_id = v_old.id and dr.kind = 'cannot_come')
              and not exists (select 1 from public.duties x where x.employee_id = e.id and x.status <> 'cancelled' and x.work_date = d and x.id <> v_old.id);
            if not (p_move and v_can_move) then
              v_failed := v_failed || jsonb_build_object('date', d, 'kind', 'busy', 'can_move', v_can_move, 'reason',
                case when exists (select 1 from public.duty_reports dr where dr.duty_id = v_old.id and dr.kind = 'cannot_come') then 'Said they cannot come that day'
                     else 'Works ' || public.hhmm(v_old.starts_at) || ' to ' || public.hhmm(v_old.ends_at) || ' at ' || v_text end);
              continue;
            end if;
            -- after_duty tells the person about a duty they already had; a draft that is sent now is told below, as new.
            update public.duties set hotel_id = p_hotel, post_id = v_post.id, starts_at = v_starts, ends_at = v_ends, break_minutes = v_break,
              department = coalesce(v_post.department, e.job), shift_kind = v_kind, is_outdoor = coalesce(v_post.is_outdoor, false),
              area_note = coalesce(v_area, v_post.area_note), pickup_time = v_pickup_time, pickup_place = v_pickup_place,
              uniform_note = coalesce(v_uniform, v_post.uniform_note), supervisor_employee_id = null, override_reason = v_reason,
              status = case when status = 'draft' and p_send then 'sent' else status end
            where id = v_old.id;
            v_duty := v_old.id;
            v_moved_one := v_moved_one + 1;
          else
            insert into public.duties (employee_id, hotel_id, post_id, starts_at, ends_at, work_date, break_minutes, department,
              shift_kind, is_outdoor, area_note, pickup_time, pickup_place, uniform_note, override_reason, status)
            values (e.id, p_hotel, v_post.id, v_starts, v_ends, d, v_break, coalesce(v_post.department, e.job),
              v_kind, coalesce(v_post.is_outdoor, false), coalesce(v_area, v_post.area_note), v_pickup_time, v_pickup_place,
              coalesce(v_uniform, v_post.uniform_note), v_reason, case when p_send then 'sent' else 'draft' end::public.duty_status)
            returning id into v_duty;
          end if;
          v_given := v_given || to_jsonb(d);
          if p_send and (v_old.id is null or v_old.status = 'draft') then
            insert into public.duty_changes (duty_id, employee_id, changed_by, what, summary, notified_at)
            values (v_duty, e.id, auth.uid(), jsonb_build_object('added', true),
              'New duty: ' || to_char(d, 'FMDay FMDD Mon') || ', ' || public.hhmm(v_starts) || ' to ' || public.hhmm(v_ends) || ' at ' || v_short, now());
            v_new_days := coalesce(v_new_days || ', ', '') || to_char(d, 'FMDy FMDD Mon');
            v_new_count := v_new_count + 1;
          end if;
        exception when others then
          v_failed := v_failed || jsonb_build_object('date', d, 'can_move', false, 'kind', case when sqlerrm like 'APP_DUTY_LIMIT:%' then 'limit' else 'blocked' end,
            'reason', regexp_replace(sqlerrm, '^APP_[A-Z_]+: ', ''));
        end;
      end loop;
      -- One alert for each person, however many days.
      if v_new_count > 0 then
        perform public.notify(public.employee_login(e.id), 'duty_change', case when v_new_count = 1 then 'New duty' else 'New duties' end,
          v_new_days || ', ' || to_char(v_start, 'HH24:MI') || ' to ' || to_char(v_end, 'HH24:MI') || ' at ' || v_short || '. Please open and confirm.',
          jsonb_build_object('hotel_id', p_hotel));
      end if;
      v_done := v_done + jsonb_array_length(v_given);
      v_moved := v_moved + v_moved_one;
      v_people := v_people || jsonb_build_object('employee_id', e.id, 'staff_no', e.staff_no, 'full_name', e.full_name, 'job_role_id', e.job_role_id, 'job', e.job,
        'given', v_given, 'moved', v_moved_one, 'failed', v_failed);
    end loop;
    if p_check then raise exception 'only a check' using errcode = 'WFCHK'; end if;
  exception when sqlstate 'WFCHK' then
    null;   -- everything above is undone; the result is kept
  end;
  return jsonb_build_object('duties', v_done, 'moved', v_moved, 'people', v_people, 'sent', p_send, 'checked_only', p_check);
end $$;

create or replace function public.auto_fill_apply(p_items jsonb, p_send boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  x record; hp public.hotel_posts%rowtype; st public.shift_templates%rowtype;
  v_starts timestamptz; v_ends timestamptz; v_duty uuid; v_done integer := 0; v_failed jsonb := '[]'; v_people jsonb := '{}'; k text;
begin
  if not public.staff_can('owner', 'operations') then
    raise exception 'APP_DENIED: Only the owner or operations can fill places';
  end if;
  if jsonb_array_length(p_items) > 1500 then raise exception 'APP_FILL: Too many at once. Pick fewer days.'; end if;
  for x in select (i ->> 'post_id')::uuid as post_id, (i ->> 'work_date')::date as d, (i ->> 'employee_id')::uuid as employee_id
           from jsonb_array_elements(p_items) i order by 2 loop
    begin
      select * into strict hp from public.hotel_posts where id = x.post_id for update;
      select * into strict st from public.shift_templates where id = hp.shift_template_id;
      if (select count(*) from public.duties du where du.post_id = hp.id and du.work_date = x.d and du.status <> 'cancelled' and du.employee_id is not null) >= public.post_need(hp.id, x.d) then
        raise exception 'APP_DUTY: This place was filled in the meantime';
      end if;
      if exists (select 1 from public.duties du where du.employee_id = x.employee_id and du.status <> 'cancelled' and du.work_date = x.d) then
        raise exception 'APP_DUTY: Already has a duty that day';
      end if;
      v_starts := public.dubai_at(x.d, st.start_time);
      v_ends := public.dubai_at(x.d + case when st.end_time <= st.start_time then 1 else 0 end, st.end_time);
      insert into public.duties (employee_id, hotel_id, post_id, starts_at, ends_at, work_date, break_minutes, department, shift_kind, is_outdoor, area_note, uniform_note, status)
      values (x.employee_id, hp.hotel_id, hp.id, v_starts, v_ends, x.d, st.break_minutes, hp.department, st.kind, hp.is_outdoor, hp.area_note, hp.uniform_note,
        case when p_send then 'sent' else 'draft' end::public.duty_status)
      returning id into v_duty;
      v_done := v_done + 1;
      if p_send then
        insert into public.duty_changes (duty_id, employee_id, changed_by, what, summary, notified_at)
        select v_duty, x.employee_id, auth.uid(), jsonb_build_object('added', true),
          'New duty: ' || to_char(x.d, 'FMDay FMDD Mon') || ', ' || public.hhmm(v_starts) || ' to ' || public.hhmm(v_ends) || ' at ' || h.short_name, now()
        from public.hotels h where h.id = hp.hotel_id;
        v_people := jsonb_set(v_people, array[x.employee_id::text], to_jsonb(coalesce((v_people ->> x.employee_id::text)::integer, 0) + 1));
      end if;
    exception when others then
      v_failed := v_failed || jsonb_build_object('employee_id', x.employee_id, 'date', x.d,
        'name', (select e.full_name from public.employees e where e.id = x.employee_id), 'reason', regexp_replace(sqlerrm, '^APP_[A-Z_]+: ', ''));
    end;
  end loop;
  for k in select jsonb_object_keys(v_people) loop
    perform public.notify(public.employee_login(k::uuid), 'duty_change', 'New duties',
      case when v_people ->> k = '1' then 'You have 1 new duty.' else 'You have ' || (v_people ->> k) || ' new duties.' end || ' Please open and confirm.', '{}');
  end loop;
  return jsonb_build_object('done', v_done, 'people', (select count(*) from jsonb_object_keys(v_people)), 'failed', v_failed);
end $$;

create or replace function public.request_effect(p_kind text, p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  lr public.leave_requests%rowtype;
  sr public.swap_requests%rowtype;
  ar public.advance_requests%rowtype;
  fr public.attendance_fix_requests%rowtype;
  du public.duties%rowtype;
  lt public.leave_types%rowtype;
  v_week date;
  v_mins integer;
  v jsonb;
  q jsonb;
  v_old timestamptz;
begin
  if not public.staff_can('owner', 'hr', 'operations', 'accountant') then
    raise exception 'Office staff only';
  end if;

  if p_kind = 'leave' then
    select * into lr from public.leave_requests where id = p_id;
    if not found then raise exception 'Request not found'; end if;
    select * into lt from public.leave_types where code = lr.leave_type;
    -- Duties in the leave and whether each post would be short without this person.
    select coalesce(jsonb_agg(jsonb_build_object(
        'duty_id', d.id, 'work_date', d.work_date, 'hotel_short', h.short_name, 'starts_at', d.starts_at,
        'department', d.department,
        'short_after', case when d.post_id is null then 1 else
           greatest(0, public.post_need(d.post_id, d.work_date)
             - (select count(*) from public.duties x where x.post_id = d.post_id and x.work_date = d.work_date
                  and x.status <> 'cancelled' and x.employee_id is not null and x.id <> d.id))::integer end)
        order by d.starts_at), '[]')
    into v
    from public.duties d join public.hotels h on h.id = d.hotel_id
    where d.employee_id = lr.employee_id and d.status <> 'cancelled' and d.work_date between lr.start_date and lr.end_date;
    return jsonb_build_object(
      'leave_type', lr.leave_type, 'leave_name', lt.name, 'paid', lt.paid, 'uses_balance', lt.uses_balance,
      'start_date', lr.start_date, 'end_date', lr.end_date, 'days', lr.days, 'note', lr.note,
      'has_attachment', lr.attachment_path is not null, 'attachment_path', lr.attachment_path,
      'balance_before', case when lt.uses_balance then public.leave_balance(lr.employee_id, lr.leave_type) end,
      'balance_after', case when lt.uses_balance then public.leave_balance(lr.employee_id, lr.leave_type) - lr.days end,
      'used_this_year', public.leave_used_in_year(lr.employee_id, lr.leave_type, extract(year from lr.start_date)::integer, false),
      'yearly_days', lt.yearly_days,
      'problem', case when lr.status = 'pending' then public.leave_problem(lr.employee_id, lr.leave_type, lr.start_date, lr.end_date, lr.id, false) end,
      'duties', v);
  end if;

  if p_kind = 'swap' then
    select * into sr from public.swap_requests where id = p_id;
    if not found then raise exception 'Request not found'; end if;
    select * into du from public.duties where id = sr.duty_id;
    v_week := date_trunc('week', du.work_date)::date;
    select coalesce(sum(public.work_minutes(x.starts_at, x.ends_at, x.break_minutes)), 0) into v_mins
    from public.duties x where x.employee_id = sr.to_employee_id and x.status <> 'cancelled' and x.work_date between v_week and v_week + 6;
    return jsonb_build_object(
      'duty_id', du.id, 'work_date', du.work_date, 'starts_at', du.starts_at, 'ends_at', du.ends_at,
      'hotel_short', (select short_name from public.hotels where id = du.hotel_id),
      'from_name', public.employee_name(sr.from_employee_id), 'to_name', public.employee_name(sr.to_employee_id),
      'note', sr.note,
      'duty_still_theirs', du.employee_id = sr.from_employee_id and du.status <> 'cancelled' and du.starts_at > now(),
      'to_week_hours_after', round((v_mins + public.work_minutes(du.starts_at, du.ends_at, du.break_minutes)) / 60.0),
      'problems', (select coalesce(jsonb_agg(jsonb_build_object('rule', p.rule, 'hard', p.hard, 'message', p.message)), '[]')
                   from public.duty_problems(sr.to_employee_id, du.starts_at, du.ends_at, du.break_minutes, du.is_outdoor, du.id) p));
  end if;

  if p_kind = 'advance' then
    if not public.staff_can('owner', 'accountant') then
      raise exception 'Only the owner or the accountant can see advances';
    end if;
    select * into ar from public.advance_requests where id = p_id;
    if not found then raise exception 'Request not found'; end if;
    q := public.advance_quote(ar.employee_id, ar.amount_fils, ar.months);
    return q || jsonb_build_object('asked_monthly_fils', ar.monthly_fils, 'asked_owed_fils', ar.owed_before_fils,
      'signature_path', ar.signature_path, 'consent_version', ar.consent_version,
      'within_my_limit', public.can_decide('advance', ar.amount_fils));
  end if;

  if p_kind = 'attendance' then
    select * into fr from public.attendance_fix_requests where id = p_id;
    if not found then raise exception 'Request not found'; end if;
    select * into du from public.duties where id = fr.duty_id;
    execute format('select %I from public.attendance_records where duty_id = $1', fr.field) into v_old using fr.duty_id;
    return jsonb_build_object('field', fr.field, 'old_at', v_old, 'wanted_at', fr.wanted_at, 'reason', fr.reason,
      'work_date', du.work_date, 'starts_at', du.starts_at, 'ends_at', du.ends_at,
      'hotel_short', (select short_name from public.hotels where id = du.hotel_id),
      'signed_off', exists (select 1 from public.attendance_signoffs s where s.hotel_id = du.hotel_id and du.work_date between s.from_date and s.to_date));
  end if;

  raise exception 'Unknown request kind';
end $$;

create or replace function public.auto_today(p_date date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_day date := coalesce(p_date, public.dubai_today()); v_week date := date_trunc('week', public.dubai_today())::date + 7;
begin
  if not public.staff_can('owner', 'operations') then raise exception 'APP_DENIED: Only the owner or operations can see this'; end if;
  return jsonb_build_object(
    'done', (select coalesce(jsonb_agg(jsonb_build_object('kind', x.kind, 'title', x.title, 'count', x.count, 'at', x.at, 'detail', x.detail) order by x.at desc), '[]') from (
      select l.kind, case when l.kind in ('cover', 'next_week') then l.title else min(l.title) end as title, sum(l.count)::integer as count, max(l.created_at) as at,
        jsonb_path_query_array(jsonb_agg(l.detail), '$[*][*]') as detail
      from public.auto_log l where (l.created_at at time zone 'Asia/Dubai')::date = v_day group by l.kind, case when l.kind in ('cover', 'next_week') then l.id::text end, case when l.kind in ('cover', 'next_week') then l.title end, l.title) x),
    'on', (select coalesce(jsonb_object_agg(s.key, s.active), '{}') from public.auto_settings s),
    'papers', (select count(*) from public.document_updates where status = 'pending'),
    'next_week', jsonb_build_object('week_start', v_week,
      'drafts', (select count(*) from public.duties du where du.status = 'draft' and du.employee_id is not null and du.work_date between v_week and v_week + 6),
      'sent', (select count(*) from public.duties du where du.status in ('sent', 'seen') and du.work_date between v_week and v_week + 6),
      'empty', (select coalesce(sum(op.missing), 0) from public.open_posts(v_week, v_week + 6) op),
      -- Hotels whose days are still to be picked.
      'no_days', (select count(*) from public.hotels h where h.active and not h.fixed_week and not exists (select 1 from public.post_needs(v_week, v_week + 6, h.id))
        and not exists (select 1 from public.duties du where du.hotel_id = h.id and du.work_date between v_week and v_week + 6 and du.status <> 'cancelled'))));
end $$;

------------------------------------------------------------------------------
-- Who can run what
------------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array['public.week_schedule(date)', 'public.set_schedule(jsonb)', 'public.ask_for_staff(uuid, uuid, uuid, date[], integer)', 'public.copy_schedule(date)',
    'public.set_fixed_week(uuid, boolean, date)', 'public.cancel_not_needed(uuid, date[])'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  foreach f in array array['public.regular_need(public.hotel_posts, date)', 'public.post_need(uuid, date)', 'public.post_needs(date, date, uuid)', 'public.place_for(uuid, uuid, uuid)', 'public.set_need(uuid, date, integer)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;
-- Replacing a function drops its time limit, so it is set again.
alter function public.auto_fill_apply(jsonb, boolean) set statement_timeout = '60s';
alter function public.give_duties(uuid[], uuid, date[], jsonb, boolean, boolean, text, boolean) set statement_timeout = '60s';
