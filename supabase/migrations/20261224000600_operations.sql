-- Running a big day: one live control screen for every hotel, a replacement in one step when someone
-- does not come, staff who say early that they are late or cannot come, and empty places filled for
-- a whole week at once by the same rules as before.

alter table public.duties add column covers_duty uuid references public.duties (id);
create index duties_covers_idx on public.duties (covers_duty) where covers_duty is not null;

-- What a staff member told the office about a duty before clocking in.
create table public.duty_reports (
  duty_id uuid primary key references public.duties (id) on delete cascade,
  employee_id uuid not null references public.employees (id),
  kind text not null check (kind in ('late', 'cannot_come')),
  minutes integer check (minutes between 5 and 240),
  note text check (length(note) <= 300),
  created_at timestamptz not null default now(),
  check ((kind = 'late') = (minutes is not null))
);
alter table public.duty_reports enable row level security;
revoke all on public.duty_reports from anon;
revoke insert, update, delete, truncate on public.duty_reports from authenticated;
create policy duty_reports_read on public.duty_reports for select to authenticated
  using (employee_id = public.my_employee_id() or public.staff_can('owner', 'hr', 'operations', 'accountant')
    or exists (select 1 from public.duties du where du.id = duty_id and du.hotel_id = any (public.my_hotel_ids())));
create trigger audit_duty_reports after insert or update or delete on public.duty_reports for each row execute function public.write_audit();

------------------------------------------------------------------------------
-- Staff: confirm everything, say early that you are late or cannot come
------------------------------------------------------------------------------
create or replace function public.confirm_my_duties() returns integer
language plpgsql security definer set search_path = '' as $$
declare v_ids uuid[];
begin
  with s as (
    update public.duties set status = 'seen', seen_at = now()
    where employee_id = public.my_employee_id() and status = 'sent' and ends_at > now() returning id
  ) select array_agg(id) into v_ids from s;
  update public.duty_changes set seen_at = now() where employee_id = public.my_employee_id() and duty_id = any (v_ids) and seen_at is null;
  return coalesce(cardinality(v_ids), 0);
end $$;

create or replace function public.report_duty(p_duty uuid, p_kind text, p_minutes integer default null, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  du public.duties%rowtype;
  v_name text; v_hotel text; v_to uuid[];
begin
  select * into du from public.duties where id = p_duty and employee_id = public.my_employee_id() and status in ('sent', 'seen');
  if not found then raise exception 'APP_REPORT: Duty not found'; end if;
  if du.ends_at <= now() then raise exception 'APP_REPORT: This duty is over'; end if;
  if exists (select 1 from public.attendance_records ar where ar.duty_id = p_duty and ar.clock_in_at is not null) then
    raise exception 'APP_REPORT: You are already clocked in';
  end if;
  if p_kind = 'late' and du.starts_at > now() + interval '12 hours' then
    raise exception 'APP_REPORT: You can say you are late from 12 hours before the start';
  end if;
  insert into public.duty_reports (duty_id, employee_id, kind, minutes, note)
  values (p_duty, du.employee_id, p_kind, case when p_kind = 'late' then p_minutes end, nullif(trim(p_note), ''))
  on conflict (duty_id) do update set kind = excluded.kind, minutes = excluded.minutes, note = excluded.note, created_at = now();
  select e.full_name into v_name from public.employees e where e.id = du.employee_id;
  select h.short_name into v_hotel from public.hotels h where h.id = du.hotel_id;
  select array_agg(p.id) into v_to from public.profiles p
  where p.active and (p.role in ('owner', 'operations') or (p.role = 'supervisor' and exists (
    select 1 from public.supervisor_hotels sh where sh.profile_id = p.id and sh.hotel_id = du.hotel_id)));
  perform public.notify(v_to, 'duty_report',
    v_name || case when p_kind = 'late' then ' is running ' || p_minutes || ' minutes late' else ' cannot come' end,
    v_hotel || ', ' || to_char(du.work_date, 'FMDy FMDD Mon') || ' ' || public.hhmm(du.starts_at) || coalesce('. ' || nullif(trim(p_note), ''), ''),
    jsonb_build_object('duty_id', p_duty));
end $$;

create or replace function public.take_back_report(p_duty uuid) returns void
language sql security definer set search_path = '' as $$
  delete from public.duty_reports where duty_id = p_duty and employee_id = public.my_employee_id()
$$;

------------------------------------------------------------------------------
-- The control screen: everything that needs someone, in one answer
------------------------------------------------------------------------------
create or replace function public.control_room(p_date date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_day date := coalesce(p_date, public.dubai_today());
  v_all boolean := public.staff_can('owner', 'hr', 'operations', 'accountant');
  v_mine uuid[] := public.my_hotel_ids();
  v_grace interval := make_interval(mins => coalesce((public.rule('clock_in') ->> 'late_grace_minutes')::integer, 5));
  v_out jsonb;
begin
  if not v_all and cardinality(v_mine) = 0 then
    raise exception 'APP_DENIED: Office staff only';
  end if;
  with du as materialized (
    select d.id, d.employee_id, d.hotel_id, d.work_date, d.starts_at, d.ends_at, d.status, d.covers_duty, ar.clock_in_at, ar.clock_out_at, ar.state
    from public.duties d left join public.attendance_records ar on ar.duty_id = d.id
    where d.work_date between v_day - 1 and v_day + 6 and d.status <> 'cancelled' and d.employee_id is not null
      and (v_all or d.hotel_id = any (v_mine))
  ),
  sent as materialized (select * from du where du.status in ('sent', 'seen')),
  places as materialized (select * from public.open_posts(v_day, v_day + 6)),
  missing as materialized (
    select s.*, r.kind as report, r.minutes as report_minutes, r.note as report_note, r.created_at as reported_at,
      (s.starts_at + v_grace <= now()) as started
    from sent s left join public.duty_reports r on r.duty_id = s.id
    where s.clock_in_at is null and s.ends_at > now() and s.work_date >= v_day - 1
      and ((s.starts_at + v_grace <= now()) or r.kind is not null)
  ),
  hrs as (
    select h, public.dubai_at(v_day, make_time(h, 0, 0)) + interval '30 minutes' as at from generate_series(0, 23) h
  ),
  blocked as (
    -- Someone whose papers run out before a duty they already have.
    select s.employee_id, x.doc_type, x.expires_on, min(s.starts_at) as first_at, count(*)::integer as n
    from sent s
    join lateral (
      select distinct on (doc.doc_type) doc.doc_type, doc.expires_on from public.documents doc
      where doc.employee_id = s.employee_id and doc.doc_type in ('passport', 'visa_work_permit', 'emirates_id', 'medical_insurance', 'health_card')
      order by doc.doc_type, doc.expires_on desc) x on x.expires_on < s.work_date
    where s.starts_at > now()
    group by 1, 2, 3
  )
  select jsonb_build_object(
    'at', now(), 'date', v_day,
    'needed', (select coalesce(sum(p.needed), 0) from places p where p.work_date = v_day),
    'filled', (select coalesce(sum(p.filled), 0) from places p where p.work_date = v_day),
    'on_shift', (select count(*) from sent s where s.clock_in_at is not null and s.clock_out_at is null and s.ends_at > now()),
    'due_now', (select count(*) from sent s where s.starts_at + v_grace <= now() and s.ends_at > now()),
    'late', (select count(*) from sent s where s.work_date = v_day and s.state = 'late'),
    'start_later', (select count(*) from sent s where s.work_date = v_day and s.starts_at > now() and s.clock_in_at is null),
    'hours', (select jsonb_agg(jsonb_build_object('h', hrs.h,
        'needed', (select coalesce(sum(p.needed), 0) from places p where hrs.at between p.starts_at and p.ends_at),
        'planned', (select count(*) from sent s where hrs.at between s.starts_at and s.ends_at),
        'here', case when hrs.at - interval '30 minutes' <= now() then (select count(*) from sent s
          where s.clock_in_at <= least(hrs.at, now()) and coalesce(s.clock_out_at, greatest(s.ends_at, s.clock_in_at)) >= least(hrs.at, now())) end) order by hrs.h) from hrs),
    'missing', (select coalesce(jsonb_agg(jsonb_build_object('duty_id', m.id, 'employee_id', m.employee_id, 'full_name', e.full_name, 'phone', e.phone, 'job_role', jr.name,
        'hotel_id', m.hotel_id, 'hotel_short', h.short_name, 'starts_at', m.starts_at, 'ends_at', m.ends_at, 'started', m.started,
        'minutes_late', greatest(0, (extract(epoch from (now() - m.starts_at)) / 60)::integer),
        'report', m.report, 'report_minutes', m.report_minutes, 'report_note', m.report_note,
        'asked_at', (select a.asked_at from public.duty_asks a where a.duty_id = m.id),
        'offered', (select count(*) from public.duty_offers o where o.duty_id = m.id and o.answer <> 'no'),
        'cover', (select jsonb_build_object('duty_id', c.id, 'full_name', ce.full_name, 'phone', ce.phone, 'starts_at', c.starts_at, 'here', c.clock_in_at is not null)
                  from sent c join public.employees ce on ce.id = c.employee_id where c.covers_duty = m.id limit 1))
        order by exists (select 1 from sent c where c.covers_duty = m.id), (m.report = 'cannot_come') desc nulls last, m.starts_at, h.short_name, e.full_name), '[]')
      from missing m join public.employees e on e.id = m.employee_id join public.job_roles jr on jr.id = e.job_role_id join public.hotels h on h.id = m.hotel_id),
    'empty', (select coalesce(jsonb_agg(jsonb_build_object('post_id', p.post_id, 'work_date', p.work_date, 'hotel_id', p.hotel_id, 'hotel_short', p.hotel_short,
        'job_role', p.job_role, 'department', p.department, 'starts_at', p.starts_at, 'ends_at', p.ends_at, 'missing', p.missing) order by p.starts_at, p.hotel_short, p.job_role), '[]')
      from places p where p.missing > 0 and p.ends_at > now() and p.work_date <= v_day + 1),
    'blocked', (select coalesce(jsonb_agg(jsonb_build_object('employee_id', b.employee_id, 'full_name', e.full_name, 'doc_type', b.doc_type, 'expires_on', b.expires_on,
        'first_at', b.first_at, 'duties', b.n) order by b.first_at, e.full_name), '[]') from blocked b join public.employees e on e.id = b.employee_id),
    'days', (select jsonb_agg(jsonb_build_object('date', d.d,
        'needed', (select coalesce(sum(p.needed), 0) from places p where p.work_date = d.d), 'filled', (select coalesce(sum(p.filled), 0) from places p where p.work_date = d.d),
        'drafts', (select count(*) from du where du.work_date = d.d and du.status = 'draft'),
        'sent', (select count(*) from sent s where s.work_date = d.d), 'confirmed', (select count(*) from sent s where s.work_date = d.d and (s.status = 'seen' or s.clock_in_at is not null))) order by d.d)
      from (select v_day + n as d from generate_series(0, 6) n) d))
  into v_out;
  return v_out;
end $$;

------------------------------------------------------------------------------
-- Replace someone who is not there
------------------------------------------------------------------------------
-- The best free people for the rest of a duty, by the normal suggestion rules.
create or replace function public.cover_options(p_duty uuid, p_starts timestamptz default null, p_limit integer default 5)
returns table (employee_id uuid, staff_no integer, full_name text, phone text, job_role text, week_minutes integer, times_at_hotel integer, reason text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  du public.duties%rowtype;
  hp public.hotel_posts%rowtype;
begin
  select * into du from public.duties where id = p_duty;
  if not found then raise exception 'APP_DUTY: Duty not found'; end if;
  select * into hp from public.hotel_posts where id = du.post_id;
  return query
  select f.employee_id, f.staff_no, f.full_name, e.phone, f.job_role, f.week_minutes, f.times_at_hotel, f.reason
  from public.fill_suggestions(du.hotel_id, greatest(du.starts_at, coalesce(p_starts, du.starts_at)), du.ends_at, du.break_minutes,
    coalesce(hp.job_role_id, (select x.job_role_id from public.employees x where x.id = du.employee_id)),
    coalesce(hp.required_skill_ids, '{}'), coalesce(hp.language_ids, '{}'), du.is_outdoor, 40) f
  join public.employees e on e.id = f.employee_id
  where not f.blocked and not f.needs_override and f.has_skills and f.off_that_day and f.employee_id is distinct from du.employee_id
    -- Not someone who is missing from their own shift now, or who said they cannot come.
    and not exists (select 1 from public.duties x left join public.attendance_records ar on ar.duty_id = x.id
      where x.employee_id = f.employee_id and x.status in ('sent', 'seen') and ar.clock_in_at is null and x.starts_at between now() - interval '24 hours' and now())
    and not exists (select 1 from public.duties x join public.duty_reports r on r.duty_id = x.id
      where x.employee_id = f.employee_id and r.kind = 'cannot_come' and x.ends_at > now() - interval '12 hours')
  limit p_limit;
end $$;

-- Before the start, the duty moves to the new person. After the start, the first person stays on record
-- as not arrived and the new person gets the rest of the shift.
create or replace function public.cover_duty(p_duty uuid, p_employee uuid, p_starts timestamptz default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  du public.duties%rowtype;
  v_starts timestamptz; v_new uuid; v_short text;
begin
  if not public.staff_can('owner', 'operations') then
    raise exception 'APP_DENIED: Only the owner or operations can replace someone';
  end if;
  select * into du from public.duties where id = p_duty for update;
  if not found or du.status not in ('sent', 'seen') then raise exception 'APP_DUTY: Duty not found'; end if;
  if du.ends_at <= now() then raise exception 'APP_DUTY: This duty is over'; end if;
  if exists (select 1 from public.attendance_records ar where ar.duty_id = p_duty and ar.clock_in_at is not null) then
    raise exception 'APP_DUTY: This person has clocked in';
  end if;
  if exists (select 1 from public.duties c where c.covers_duty = p_duty and c.status <> 'cancelled') then
    raise exception 'APP_DUTY: Someone is already covering this duty';
  end if;
  if exists (select 1 from public.duties x join public.employees e on e.id = x.employee_id
             where x.employee_id = p_employee and x.status <> 'cancelled' and x.work_date = du.work_date and x.id <> p_duty) then
    raise exception 'APP_DUTY: This person already has a duty that day';
  end if;
  v_starts := case when du.starts_at > now() then du.starts_at else greatest(du.starts_at, coalesce(p_starts, date_trunc('minute', now()))) end;
  if v_starts > du.ends_at - interval '30 minutes' then raise exception 'APP_DUTY: Too little of this shift is left'; end if;
  if du.starts_at > now() then
    update public.duties set status = 'cancelled' where id = p_duty;
  end if;
  insert into public.duties (employee_id, hotel_id, post_id, starts_at, ends_at, work_date, break_minutes, department, shift_kind, is_outdoor,
    area_note, pickup_place, uniform_note, supervisor_employee_id, status, covers_duty)
  values (p_employee, du.hotel_id, du.post_id, v_starts, du.ends_at, du.work_date, case when du.ends_at - v_starts > interval '5 hours' then du.break_minutes else 0 end,
    du.department, du.shift_kind, du.is_outdoor, du.area_note, du.pickup_place, du.uniform_note, du.supervisor_employee_id, 'sent', p_duty)
  returning id into v_new;
  select h.short_name into v_short from public.hotels h where h.id = du.hotel_id;
  insert into public.duty_changes (duty_id, employee_id, changed_by, what, summary, notified_at)
  values (v_new, p_employee, auth.uid(), jsonb_build_object('added', true, 'covers', p_duty),
    'New duty: ' || to_char(du.work_date, 'FMDay FMDD Mon') || ', ' || public.hhmm(v_starts) || ' to ' || public.hhmm(du.ends_at) || ' at ' || v_short, now());
  perform public.notify(public.employee_login(p_employee), 'duty_change', 'You are needed at ' || v_short,
    to_char(du.work_date, 'FMDy FMDD Mon') || ', ' || public.hhmm(v_starts) || ' to ' || public.hhmm(du.ends_at) || '. Please open and confirm it.', jsonb_build_object('duty_id', v_new));
  return v_new;
end $$;

-- Ask everyone who has not opened a day's duty to confirm it. The same person is asked once in 2 hours.
create or replace function public.remind_unseen(p_date date) returns integer
language plpgsql security definer set search_path = '' as $$
declare v_to uuid[];
begin
  if not public.staff_can('owner', 'operations') then
    raise exception 'APP_DENIED: Only the owner or operations can send reminders';
  end if;
  select array_agg(distinct p.id) into v_to
  from public.duties du join public.profiles p on p.employee_id = du.employee_id and p.active
  where du.work_date = p_date and du.status = 'sent' and du.ends_at > now()
    and not exists (select 1 from public.notifications n where n.profile_id = p.id and n.kind = 'duty_reminder' and n.created_at > now() - interval '2 hours');
  if v_to is null then return 0; end if;
  return public.notify(v_to, 'duty_reminder', 'Please confirm your duty', 'You have a duty on ' || to_char(p_date, 'FMDay FMDD Mon') || '. Open it and confirm that you are coming.',
    jsonb_build_object('date', p_date));
end $$;

------------------------------------------------------------------------------
-- Fill every empty place at once
------------------------------------------------------------------------------
-- Works out who could take each empty place, without saving anything. People who know the hotel come
-- first, then those with the fewest hours that week. Nobody gets two duties in a day, more than 6 days
-- or the weekly hours, less than 10 hours between duties, or a duty their papers do not allow.
create or replace function public.auto_fill_plan(p_from date, p_to date, p_hotel uuid default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_from date := greatest(p_from, public.dubai_today());
  v_limit integer := (coalesce(public.rule('normal_hours', p_from), '{"week": 48}') ->> 'week')::integer * 60;
  pl record; c record;
  v_items jsonb := '[]'; v_left jsonb; v_total integer; v_done integer := 0;
begin
  if not public.staff_can('owner', 'operations') then
    raise exception 'APP_DENIED: Only the owner or operations can fill places';
  end if;
  if p_to < p_from or p_to - p_from > 13 then raise exception 'APP_FILL: Pick up to 14 days'; end if;

  drop table if exists pg_temp.af_place, pg_temp.af_emp, pg_temp.af_week, pg_temp.af_busy, pg_temp.af_times;
  create temporary table af_place on commit drop as
  select row_number() over (order by op.work_date, cardinality(op.required_skill_ids) + cardinality(op.language_ids) desc, op.starts_at, op.hotel_short, op.post_id)::integer as n,
    op.*, public.work_minutes(op.starts_at, op.ends_at, op.break_minutes) as mins, date_trunc('week', op.work_date)::date as week, false as done
  from public.open_posts(v_from, p_to, p_hotel) op cross join lateral generate_series(1, op.missing) g
  where op.starts_at > now();
  select count(*) into v_total from pg_temp.af_place;

  create temporary table af_emp on commit drop as
  select e.id, e.full_name, e.staff_no, e.job_role_id,
    array(select es.skill_id from public.employee_skills es where es.employee_id = e.id) as skills,
    (select min(x.expires_on) from (select distinct on (d.doc_type) d.expires_on from public.documents d
       where d.employee_id = e.id and d.doc_type in ('passport', 'visa_work_permit', 'emirates_id', 'medical_insurance', 'health_card')
       order by d.doc_type, d.expires_on desc) x) as papers_to
  from public.employees e where e.status = 'active' and e.job_role_id in (select distinct p.job_role_id from pg_temp.af_place p);
  create index on pg_temp.af_emp (job_role_id);

  create temporary table af_busy on commit drop as
  select du.employee_id, du.work_date, du.starts_at, du.ends_at from public.duties du
  where du.status <> 'cancelled' and du.employee_id is not null and du.work_date between v_from - 1 and p_to + 1;
  create index on pg_temp.af_busy (employee_id);

  create temporary table af_week on commit drop as
  select du.employee_id, date_trunc('week', du.work_date)::date as week,
    sum(public.work_minutes(du.starts_at, du.ends_at, du.break_minutes))::integer as mins, count(distinct du.work_date)::integer as days
  from public.duties du
  where du.status <> 'cancelled' and du.employee_id is not null and du.work_date between date_trunc('week', v_from)::date and date_trunc('week', p_to)::date + 6
  group by 1, 2;
  create unique index on pg_temp.af_week (employee_id, week);

  create temporary table af_times on commit drop as
  select du.employee_id, du.hotel_id, count(*)::integer as n from public.duties du
  where du.status in ('sent', 'seen') and du.employee_id is not null and du.work_date between v_from - 180 and v_from
    and du.hotel_id in (select distinct p.hotel_id from pg_temp.af_place p)
  group by 1, 2;
  create unique index on pg_temp.af_times (employee_id, hotel_id);

  for pl in select * from pg_temp.af_place order by n loop
    for c in
      select e.id, e.full_name, e.staff_no, coalesce(w.mins, 0) as mins, coalesce(t.n, 0) as times
      from pg_temp.af_emp e
      left join pg_temp.af_week w on w.employee_id = e.id and w.week = pl.week
      left join pg_temp.af_times t on t.employee_id = e.id and t.hotel_id = pl.hotel_id
      where e.job_role_id = pl.job_role_id
        and coalesce(w.mins, 0) + pl.mins <= v_limit and coalesce(w.days, 0) < 6
        and (e.papers_to is null or e.papers_to >= pl.work_date)
        and pl.required_skill_ids <@ e.skills and (cardinality(pl.language_ids) = 0 or pl.language_ids && e.skills)
        and not exists (select 1 from pg_temp.af_busy b where b.employee_id = e.id
          and (b.work_date = pl.work_date or tstzrange(b.starts_at - interval '10 hours', b.ends_at + interval '10 hours') && tstzrange(pl.starts_at, pl.ends_at)))
        and not exists (select 1 from public.leave_requests lr where lr.employee_id = e.id and lr.status = 'approved' and pl.work_date between lr.start_date and lr.end_date)
      order by (coalesce(t.n, 0) > 0) desc, coalesce(w.mins, 0), coalesce(t.n, 0) desc, e.staff_no
      limit 5
    loop
      -- The same check the database makes when a duty is saved.
      continue when exists (select 1 from public.duty_problems(c.id, pl.starts_at, pl.ends_at, pl.break_minutes, pl.is_outdoor, null));
      insert into pg_temp.af_busy values (c.id, pl.work_date, pl.starts_at, pl.ends_at);
      insert into pg_temp.af_week as w values (c.id, pl.week, pl.mins, 1) on conflict (employee_id, week) do update set mins = w.mins + excluded.mins, days = w.days + 1;
      update pg_temp.af_place set done = true where n = pl.n;
      v_items := v_items || jsonb_build_object('post_id', pl.post_id, 'work_date', pl.work_date, 'hotel_id', pl.hotel_id, 'hotel_short', pl.hotel_short, 'job_role', pl.job_role,
        'department', pl.department, 'starts_at', pl.starts_at, 'ends_at', pl.ends_at, 'employee_id', c.id, 'full_name', c.full_name, 'staff_no', c.staff_no,
        'times_at_hotel', c.times, 'week_minutes', c.mins + pl.mins);
      v_done := v_done + 1;
      exit;
    end loop;
  end loop;

  select coalesce(jsonb_agg(to_jsonb(x) order by x.work_date, x.hotel_short, x.job_role), '[]') into v_left from (
    select p.post_id, p.work_date, p.hotel_id, p.hotel_short, p.job_role, p.starts_at, p.ends_at, count(*)::integer as missing
    from pg_temp.af_place p where not p.done group by 1, 2, 3, 4, 5, 6, 7) x;
  return jsonb_build_object('places', v_total, 'filled', v_done, 'items', v_items, 'left', v_left);
end $$;

-- Save the plan, or the part of it the office kept. Each duty is checked again; one alert for each person.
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
      if (select count(*) from public.duties du where du.post_id = hp.id and du.work_date = x.d and du.status <> 'cancelled' and du.employee_id is not null) >= hp.count_needed then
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

-- Tell staff with the right job that extra shifts are open. They ask for one in their app.
create or replace function public.offer_open_places(p_from date, p_to date, p_hotel uuid default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare v_to uuid[]; v_n integer;
begin
  if not public.staff_can('owner', 'operations') then
    raise exception 'APP_DENIED: Only the owner or operations can offer shifts';
  end if;
  select coalesce(sum(op.missing), 0) into v_n from public.open_posts(greatest(p_from, public.dubai_today()), p_to, p_hotel) op where op.starts_at > now();
  if v_n = 0 then return 0; end if;
  select array_agg(distinct p.id) into v_to
  from public.open_posts(greatest(p_from, public.dubai_today()), p_to, p_hotel) op
  join public.employees e on e.job_role_id = op.job_role_id and e.status = 'active'
  join public.profiles p on p.employee_id = e.id and p.active
  where op.missing > 0 and op.starts_at > now()
    and not exists (select 1 from public.duties du where du.employee_id = e.id and du.work_date = op.work_date and du.status <> 'cancelled');
  if v_to is null then return 0; end if;
  return public.notify(v_to, 'extra_shifts', 'Extra shifts are open', 'There are extra shifts you can ask for. Open Extra shifts to see them.', '{}');
end $$;

do $$
declare f text;
begin
  foreach f in array array['public.confirm_my_duties()', 'public.report_duty(uuid, text, integer, text)', 'public.take_back_report(uuid)', 'public.control_room(date)',
    'public.cover_options(uuid, timestamptz, integer)', 'public.cover_duty(uuid, uuid, timestamptz)', 'public.remind_unseen(date)', 'public.auto_fill_plan(date, date, uuid)',
    'public.auto_fill_apply(jsonb, boolean)', 'public.offer_open_places(date, date, uuid)']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  alter function public.auto_fill_plan(date, date, uuid) set statement_timeout = '60s';
  alter function public.auto_fill_apply(jsonb, boolean) set statement_timeout = '60s';
end $$;
