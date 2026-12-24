-- Phase 2 (Work): hotels, posts, shifts, roster and duties, planning limits,
-- clock in and out (GPS + selfie + offline), attendance, supervisor sign-off,
-- and alerts (no-shows, empty posts, duty changes).
-- Money is not touched here. Times are timestamptz; a duty's work_date is the
-- Asia/Dubai date on which it starts (a night shift belongs to its start date).

------------------------------------------------------------------------------
-- Types
------------------------------------------------------------------------------
create type public.shift_kind as enum ('morning', 'evening', 'night');
create type public.duty_status as enum ('draft', 'sent', 'seen', 'cancelled');
create type public.punch_kind as enum ('clock_in', 'clock_out');
create type public.attendance_state as enum ('on_time', 'late', 'not_arrived', 'absent', 'off', 'leave', 'sick');

------------------------------------------------------------------------------
-- Rules (dated, editable). Phase 2 uses the planning limits; the pay values
-- are stored now so that Phase 4 reads the same list.
------------------------------------------------------------------------------
create table public.pay_rules (
  id uuid primary key default gen_random_uuid(),
  key text not null,
  value jsonb not null,
  valid_from date not null,
  valid_to date,
  set_by uuid references public.profiles (id) default auth.uid(),
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (key, valid_from),
  check (valid_to is null or valid_to >= valid_from)
);

-- The rule value that applies on a date.
create or replace function public.rule(p_key text, p_on date default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  select r.value from public.pay_rules r
  where r.key = p_key
    and r.valid_from <= coalesce(p_on, public.dubai_today())
    and (r.valid_to is null or r.valid_to >= coalesce(p_on, public.dubai_today()))
  order by r.valid_from desc
  limit 1
$$;

insert into public.pay_rules (key, value, valid_from, set_by, note) values
  ('salary_due',                '{"day_of_next_month": 1, "through": "WPS"}', '2026-01-01', null, 'Salary due on the 1st of the next month'),
  ('wps_min_pct',               '{"pct": 85}',                                 '2026-01-01', null, 'WPS minimum paid to each worker'),
  ('advance_repayment_max_pct', '{"pct": 15}',                                 '2026-01-01', null, 'No interest, signed consent'),
  ('total_deductions_max_pct',  '{"pct": 50}',                                 '2026-01-01', null, 'Cannot be overridden'),
  ('fines_max_days',            '{"days": 5}',                                 '2026-01-01', null, 'A month, written record required. Cannot be overridden'),
  ('normal_hours',              '{"day": 8, "week": 48}',                      '2026-01-01', null, 'Planning limit'),
  ('break_rule',                '{"after_hours": 5, "minutes": 60}',           '2026-01-01', null, 'Not counted as work'),
  ('overtime_limit',            '{"day_hours": 2, "three_week_hours": 144}',   '2026-01-01', null, 'Planning limit'),
  ('overtime_pay',              '{"day_pct": 25, "night_pct": 50, "night_start": "22:00", "night_end": "04:00"}', '2026-01-01', null, 'Default overtime profile'),
  ('rest_day_work',             '{"extra_pct": 50, "or_day_off": true}',       '2026-01-01', null, 'Another day off, or normal pay + 50%'),
  ('outdoor_ban',               '{"from": "06-15", "to": "09-15", "start": "12:30", "end": "15:00"}', '2026-01-01', null, 'No outdoor work in the midday heat'),
  ('hourly_rate_basis',         '{"days": 30, "hours": 8}',                    '2026-01-01', null, 'basic / 30 / 8'),
  ('clock_in',                  '{"early_minutes": 60, "late_grace_minutes": 5, "no_show_alert_minutes": 15, "gps_accuracy_allowance_m": 50, "offline_max_hours": 72}', '2026-01-01', null, 'Clock-in window and alerts');

------------------------------------------------------------------------------
-- Hotels, supervisors, shifts and posts
------------------------------------------------------------------------------
create table public.hotels (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(trim(name)) >= 2),
  short_name text not null check (length(trim(short_name)) >= 2),
  address text,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  clock_radius_m integer not null default 200 check (clock_radius_m between 25 and 2000),
  contact_name text,
  contact_phone text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.supervisor_hotels (
  profile_id uuid not null references public.profiles (id) on delete cascade,
  hotel_id uuid not null references public.hotels (id),
  created_at timestamptz not null default now(),
  primary key (profile_id, hotel_id)
);

create table public.shift_templates (
  id uuid primary key default gen_random_uuid(),
  hotel_id uuid references public.hotels (id),   -- null = for every hotel
  name text not null,
  kind public.shift_kind not null,
  start_time time not null,
  end_time time not null,                         -- end before start = ends next day
  break_minutes integer not null default 60 check (break_minutes between 0 and 180),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (start_time <> end_time)
);

create table public.hotel_posts (
  id uuid primary key default gen_random_uuid(),
  hotel_id uuid not null references public.hotels (id),
  department text not null,
  job_role_id uuid not null references public.job_roles (id),
  shift_template_id uuid not null references public.shift_templates (id),
  count_needed integer not null check (count_needed between 1 and 200),
  required_skill_ids uuid[] not null default '{}',   -- must have all of these
  language_ids uuid[] not null default '{}',         -- must speak at least one of these
  is_outdoor boolean not null default false,
  weekdays smallint[] not null default '{1,2,3,4,5,6,7}' check (weekdays <@ '{1,2,3,4,5,6,7}'),  -- ISO: 1 = Monday
  area_note text,
  uniform_note text,
  valid_from date not null default '2026-01-01',
  valid_to date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (valid_to is null or valid_to >= valid_from)
);
create index hotel_posts_hotel_idx on public.hotel_posts (hotel_id);

------------------------------------------------------------------------------
-- Duties (the roster)
------------------------------------------------------------------------------
create table public.duties (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid references public.employees (id),
  hotel_id uuid not null references public.hotels (id),
  post_id uuid references public.hotel_posts (id),
  work_date date not null,          -- set from starts_at (Dubai date)
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  break_minutes integer not null default 60 check (break_minutes between 0 and 180),
  department text,
  shift_kind public.shift_kind not null default 'morning',
  is_outdoor boolean not null default false,
  area_note text,
  pickup_time text,                 -- plain text in Version 1
  pickup_place text,                -- plain text in Version 1
  supervisor_employee_id uuid references public.employees (id),
  uniform_note text,
  is_rest_day_work boolean not null default false,
  status public.duty_status not null default 'draft',
  sent_at timestamptz,
  seen_at timestamptz,
  override_reason text,
  created_by uuid references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at > starts_at),
  check (ends_at - starts_at <= interval '16 hours')
);
create index duties_employee_date_idx on public.duties (employee_id, work_date);
create index duties_hotel_date_idx on public.duties (hotel_id, work_date);
create index duties_post_date_idx on public.duties (post_id, work_date);

create table public.roster_sends (
  id uuid primary key default gen_random_uuid(),
  hotel_id uuid not null references public.hotels (id),
  week_start date not null,
  duty_count integer not null,
  sent_by uuid references public.profiles (id) default auth.uid(),
  sent_at timestamptz not null default now()
);

create table public.duty_changes (
  id uuid primary key default gen_random_uuid(),
  duty_id uuid not null references public.duties (id),
  employee_id uuid references public.employees (id),
  changed_by uuid references public.profiles (id),
  what jsonb not null,
  summary text not null,
  notified_at timestamptz,
  seen_at timestamptz,
  created_at timestamptz not null default now()
);
create index duty_changes_duty_idx on public.duty_changes (duty_id);

create table public.planning_overrides (
  id uuid primary key default gen_random_uuid(),
  duty_id uuid not null references public.duties (id),
  rule_key text not null,
  message text not null,
  reason text not null check (length(trim(reason)) >= 5),
  approved_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);

------------------------------------------------------------------------------
-- Attendance
------------------------------------------------------------------------------
create table public.attendance_events (
  id uuid primary key default gen_random_uuid(),
  duty_id uuid not null references public.duties (id),
  employee_id uuid not null references public.employees (id),
  kind public.punch_kind not null,
  punched_at timestamptz not null,     -- the time used: phone time when offline, server time when online
  device_time timestamptz not null,
  received_at timestamptz not null default now(),
  lat double precision not null,
  lng double precision not null,
  accuracy_m double precision,
  distance_m integer not null,
  selfie_path text not null,
  offline boolean not null default false,
  device_id text,
  client_ref text,                      -- the phone's own id for the punch, so a resend is not saved twice
  created_at timestamptz not null default now(),
  unique (employee_id, client_ref)
);
create index attendance_events_duty_idx on public.attendance_events (duty_id);

create table public.attendance_records (
  id uuid primary key default gen_random_uuid(),
  duty_id uuid not null unique references public.duties (id),
  employee_id uuid not null references public.employees (id),
  hotel_id uuid not null references public.hotels (id),
  work_date date not null,
  clock_in_at timestamptz,
  clock_out_at timestamptz,
  clock_in_offline boolean not null default false,
  clock_out_offline boolean not null default false,
  worked_minutes integer,
  break_minutes integer,
  overtime_minutes integer,
  night_overtime_minutes integer,       -- worked out with pay in Phase 4
  state public.attendance_state not null,
  late_minutes integer not null default 0,
  corrected boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index attendance_records_hotel_date_idx on public.attendance_records (hotel_id, work_date);
create index attendance_records_employee_date_idx on public.attendance_records (employee_id, work_date);

create table public.attendance_corrections (
  id uuid primary key default gen_random_uuid(),
  duty_id uuid not null references public.duties (id),
  field text not null check (field in ('clock_in_at', 'clock_out_at')),
  old_value timestamptz,
  new_value timestamptz not null,
  reason text not null check (length(trim(reason)) >= 5),
  status text not null default 'approved' check (status in ('pending', 'approved', 'declined')),
  requested_by uuid references public.profiles (id) default auth.uid(),
  decided_by uuid references public.profiles (id),
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create index attendance_corrections_duty_idx on public.attendance_corrections (duty_id);

create table public.attendance_signoffs (
  id uuid primary key default gen_random_uuid(),
  hotel_id uuid not null references public.hotels (id),
  from_date date not null,
  to_date date not null,
  signed_by uuid not null references public.profiles (id) default auth.uid(),
  signed_at timestamptz not null default now(),
  note text,
  check (to_date >= from_date)
);

-- One alert per key (no-show per duty, empty posts per hotel and day ...).
create table public.alert_keys (
  key text primary key,
  sent_at timestamptz not null default now()
);

------------------------------------------------------------------------------
-- updated_at, change history, append-only
------------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['pay_rules','hotels','shift_templates','hotel_posts','duties','attendance_records'] loop
    execute format('create trigger touch_%1$s before update on public.%1$I
                    for each row execute function public.touch_updated_at()', t);
  end loop;
  foreach t in array array['pay_rules','hotels','supervisor_hotels','shift_templates','hotel_posts','duties',
    'planning_overrides','attendance_events','attendance_records','attendance_corrections','attendance_signoffs'] loop
    execute format('create trigger audit_%1$s after insert or update or delete on public.%1$I
                    for each row execute function public.write_audit()', t);
  end loop;
end $$;

-- The audit trigger names rows by id; supervisor_hotels has none, so give it a readable one.
create or replace function public.write_audit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.audit_log (table_name, row_id, action, old_row, new_row, actor)
  values (
    tg_table_name,
    coalesce((to_jsonb(new) ->> 'id'), (to_jsonb(old) ->> 'id'),
             concat_ws(':', coalesce(to_jsonb(new) ->> 'employee_id', to_jsonb(old) ->> 'employee_id', to_jsonb(new) ->> 'profile_id', to_jsonb(old) ->> 'profile_id'),
                            coalesce(to_jsonb(new) ->> 'skill_id', to_jsonb(old) ->> 'skill_id', to_jsonb(new) ->> 'hotel_id', to_jsonb(old) ->> 'hotel_id'))),
    tg_op,
    case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end,
    case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end,
    auth.uid()
  );
  return coalesce(new, old);
end $$;

create trigger attendance_events_no_change before update or delete on public.attendance_events
  for each row execute function public.audit_log_is_append_only();
create trigger attendance_corrections_no_change before update or delete on public.attendance_corrections
  for each row execute function public.audit_log_is_append_only();

------------------------------------------------------------------------------
-- Small helpers
------------------------------------------------------------------------------
-- Hotels this login supervises.
create or replace function public.my_hotel_ids() returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(sh.hotel_id), '{}') from public.supervisor_hotels sh
  join public.profiles p on p.id = sh.profile_id and p.active
  where sh.profile_id = auth.uid()
$$;

-- A Dubai date + clock time as a moment.
create or replace function public.dubai_at(p_date date, p_time time) returns timestamptz
language sql immutable set search_path = '' as $$
  select (p_date + p_time) at time zone 'Asia/Dubai'
$$;

-- Distance in metres between two points (haversine).
create or replace function public.distance_m(lat1 double precision, lng1 double precision, lat2 double precision, lng2 double precision)
returns double precision language sql immutable set search_path = '' as $$
  select 2 * 6371000 * asin(least(1, sqrt(
    power(sin(radians(lat2 - lat1) / 2), 2) +
    cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2))))
$$;

-- Minutes of work in a duty (break not counted).
create or replace function public.work_minutes(p_starts timestamptz, p_ends timestamptz, p_break integer) returns integer
language sql immutable set search_path = '' as $$
  select greatest(0, (extract(epoch from (p_ends - p_starts)) / 60)::integer - coalesce(p_break, 0))
$$;

create or replace function public.hhmm(p_at timestamptz) returns text
language sql stable set search_path = '' as $$
  select to_char(p_at at time zone 'Asia/Dubai', 'HH24:MI')
$$;

-- Insert a notification for a set of logins (server use only).
create or replace function public.notify(p_profiles uuid[], p_kind text, p_title text, p_body text, p_payload jsonb default '{}')
returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  insert into public.notifications (profile_id, kind, title, body, payload)
  select distinct p.id, p_kind, p_title, p_body, coalesce(p_payload, '{}')
  from public.profiles p where p.id = any (p_profiles) and p.active;
  get diagnostics n = row_count;
  return n;
end $$;

-- Owner and operations, plus the supervisors of a hotel.
create or replace function public.office_for_hotel(p_hotel uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct p.id), '{}') from public.profiles p
  where p.active and (p.role in ('owner', 'operations')
    or (p.role = 'supervisor' and exists (select 1 from public.supervisor_hotels sh where sh.profile_id = p.id and sh.hotel_id = p_hotel)))
$$;

create or replace function public.employee_login(p_employee uuid) returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(p.id), '{}') from public.profiles p where p.employee_id = p_employee and p.active
$$;

------------------------------------------------------------------------------
-- Planning checks. Hard problems can never be overridden; planning limits can
-- be overridden by the owner with a written reason.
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
-- Duty guard: set work_date, block unsafe duties, keep staff informed
------------------------------------------------------------------------------
create or replace function public.guard_duty() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_hard text;
  v_planning text;
  v_is_owner boolean;
begin
  new.work_date := (new.starts_at at time zone 'Asia/Dubai')::date;

  if tg_op = 'UPDATE' and old.status in ('sent', 'seen') and new.status = 'draft' then
    raise exception 'APP_DUTY: A duty that was sent cannot go back to draft. Cancel it instead.';
  end if;

  -- A changed duty that staff already had must be seen again.
  if tg_op = 'UPDATE' and old.status in ('sent', 'seen') and new.status <> 'cancelled'
     and (new.employee_id, new.hotel_id, new.starts_at, new.ends_at, new.area_note, new.pickup_time, new.pickup_place, new.uniform_note)
         is distinct from (old.employee_id, old.hotel_id, old.starts_at, old.ends_at, old.area_note, old.pickup_time, old.pickup_place, old.uniform_note) then
    new.status := 'sent';
    new.seen_at := null;
  end if;
  if new.status = 'sent' and new.sent_at is null then
    new.sent_at := now();
  end if;

  if new.employee_id is null or new.status = 'cancelled' then
    return new;
  end if;
  if tg_op = 'UPDATE' and (new.employee_id, new.starts_at, new.ends_at, new.break_minutes, new.is_outdoor)
       is not distinct from (old.employee_id, old.starts_at, old.ends_at, old.break_minutes, old.is_outdoor)
     and old.status <> 'cancelled' then
    return new;
  end if;

  select string_agg(p.message, '. ') filter (where p.hard), string_agg(p.message, '. ') filter (where not p.hard)
  into v_hard, v_planning
  from public.duty_problems(new.employee_id, new.starts_at, new.ends_at, new.break_minutes, new.is_outdoor, new.id) p;

  if v_hard is not null then
    raise exception 'APP_DUTY_BLOCKED: %', v_hard;
  end if;
  if v_planning is not null then
    -- auth.uid() is null only for server jobs and migrations (anonymous visitors cannot write duties).
    v_is_owner := public.staff_can('owner') or auth.uid() is null;
    if new.override_reason is null or length(trim(new.override_reason)) < 5 or not v_is_owner then
      raise exception 'APP_DUTY_LIMIT: %', v_planning
        using hint = 'Only the owner can go over a planning limit, with a written reason.';
    end if;
  else
    new.override_reason := null;
  end if;
  return new;
end $$;

create trigger guard_duty before insert or update on public.duties
  for each row execute function public.guard_duty();

create or replace function public.after_duty() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_hotel text;
  v_old_hotel text;
  v_summary text;
  v_day text := to_char(new.work_date, 'FMDay FMDD Mon');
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
    values (new.id, old.employee_id, auth.uid(), jsonb_build_object('cancelled', true), v_summary, now());
    perform public.notify(public.employee_login(old.employee_id), 'duty_change', 'Duty cancelled', v_summary,
      jsonb_build_object('duty_id', new.id));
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

create trigger after_duty after insert or update on public.duties
  for each row execute function public.after_duty();

------------------------------------------------------------------------------
-- Posts that still need people
------------------------------------------------------------------------------
create or replace function public.open_posts(p_from date, p_to date, p_hotel uuid default null)
returns table (
  hotel_id uuid, hotel_name text, hotel_short text, post_id uuid, work_date date, department text,
  job_role_id uuid, job_role text, shift_kind public.shift_kind, starts_at timestamptz, ends_at timestamptz,
  break_minutes integer, is_outdoor boolean, required_skill_ids uuid[], language_ids uuid[],
  area_note text, uniform_note text, needed integer, filled integer, missing integer)
language sql stable security definer set search_path = '' as $$
  with days as (select d::date as d from generate_series(p_from, p_to, interval '1 day') d),
  p as (
    select hp.*, st.kind, st.start_time, st.end_time, st.break_minutes as brk, dd.d,
      public.dubai_at(dd.d, st.start_time) as s,
      public.dubai_at(dd.d + case when st.end_time <= st.start_time then 1 else 0 end, st.end_time) as e
    from public.hotel_posts hp
    join public.shift_templates st on st.id = hp.shift_template_id
    join public.hotels h on h.id = hp.hotel_id and h.active
    join days dd on dd.d between hp.valid_from and coalesce(hp.valid_to, 'infinity'::date)
                 and extract(isodow from dd.d)::smallint = any (hp.weekdays)
    where (p_hotel is null or hp.hotel_id = p_hotel)
      and (auth.uid() is null or public.staff_can('owner', 'hr', 'operations', 'accountant') or hp.hotel_id = any (public.my_hotel_ids()))
  )
  select p.hotel_id, h.name, h.short_name, p.id, p.d, p.department, p.job_role_id, jr.name, p.kind, p.s, p.e,
    p.brk, p.is_outdoor, p.required_skill_ids, p.language_ids, p.area_note, p.uniform_note,
    p.count_needed, least(p.count_needed, f.n)::integer, greatest(0, p.count_needed - f.n)::integer
  from p
  join public.hotels h on h.id = p.hotel_id
  join public.job_roles jr on jr.id = p.job_role_id
  cross join lateral (
    select count(*)::integer as n from public.duties du
    where du.post_id = p.id and du.work_date = p.d and du.status <> 'cancelled' and du.employee_id is not null
  ) f
  order by p.d, h.name, p.s, p.department
$$;

------------------------------------------------------------------------------
-- Fill a post: who could take it, with the reason and any problem
------------------------------------------------------------------------------
create or replace function public.fill_suggestions(
  p_hotel uuid, p_starts timestamptz, p_ends timestamptz, p_break integer default 60,
  p_job_role uuid default null, p_skill_ids uuid[] default '{}', p_language_ids uuid[] default '{}',
  p_is_outdoor boolean default false, p_limit integer default 12)
returns table (
  employee_id uuid, staff_no integer, full_name text, job_role text, week_minutes integer,
  times_at_hotel integer, has_skills boolean, off_that_day boolean, reason text,
  problems jsonb, blocked boolean, needs_override boolean)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_date date := (p_starts at time zone 'Asia/Dubai')::date;
  v_week date := date_trunc('week', v_date)::date;
  v_short text;
begin
  if not public.staff_can('owner', 'operations') then
    raise exception 'Only the owner or operations can give duties';
  end if;
  select short_name into v_short from public.hotels where id = p_hotel;

  return query
  with c as (
    select e.id, e.staff_no, e.full_name, jr.name as job,
      (select coalesce(sum(public.work_minutes(du.starts_at, du.ends_at, du.break_minutes)), 0)::integer from public.duties du
        where du.employee_id = e.id and du.status <> 'cancelled' and du.work_date between v_week and v_week + 6) as wk,
      (select count(*)::integer from public.duties du
        where du.employee_id = e.id and du.hotel_id = p_hotel and du.status <> 'cancelled' and du.work_date < v_date) as times,
      (coalesce(array_length(p_skill_ids, 1), 0) = 0 or p_skill_ids <@ array(select es.skill_id from public.employee_skills es where es.employee_id = e.id))
        and (coalesce(array_length(p_language_ids, 1), 0) = 0 or p_language_ids && array(select es.skill_id from public.employee_skills es where es.employee_id = e.id)) as skills_ok,
      not exists (select 1 from public.duties du where du.employee_id = e.id and du.status <> 'cancelled' and du.work_date = v_date) as off_day
    from public.employees e
    join public.job_roles jr on jr.id = e.job_role_id
    where e.status = 'active' and (p_job_role is null or e.job_role_id = p_job_role)
  ),
  scored as (
    select c.*,
      (select coalesce(jsonb_agg(jsonb_build_object('rule', pr.rule, 'hard', pr.hard, 'message', pr.message)), '[]'::jsonb)
         from public.duty_problems(c.id, p_starts, p_ends, p_break, p_is_outdoor, null) pr) as probs
    from c
  )
  select s.id, s.staff_no, s.full_name, s.job, s.wk, s.times, s.skills_ok, s.off_day,
    case
      when jsonb_array_length(s.probs) > 0 then s.probs -> 0 ->> 'message'
      when not s.skills_ok then 'Does not have the skill or language asked for'
      when s.times > 0 then 'Worked at ' || v_short || ' ' || s.times || case when s.times = 1 then ' time' else ' times' end
      else 'First time at this hotel' end,
    s.probs,
    exists (select 1 from jsonb_array_elements(s.probs) x where (x.value ->> 'hard')::boolean),
    jsonb_array_length(s.probs) > 0 and not exists (select 1 from jsonb_array_elements(s.probs) x where (x.value ->> 'hard')::boolean)
  from scored s
  order by
    (jsonb_array_length(s.probs) = 0) desc,
    s.skills_ok desc,
    s.off_day desc,
    exists (select 1 from jsonb_array_elements(s.probs) x where (x.value ->> 'hard')::boolean),
    s.times desc,
    s.wk asc,
    s.full_name
  limit p_limit;
end $$;

------------------------------------------------------------------------------
-- Roster actions
------------------------------------------------------------------------------
create or replace function public.send_roster(p_hotel uuid, p_week_start date) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_week date := date_trunc('week', p_week_start)::date;
  v_count integer;
  r record;
begin
  if not public.staff_can('owner', 'operations') then
    raise exception 'Only the owner or operations can send the roster';
  end if;
  with s as (
    update public.duties set status = 'sent', sent_at = now()
    where hotel_id = p_hotel and status = 'draft' and employee_id is not null and work_date between v_week and v_week + 6
    returning employee_id
  )
  select count(*) into v_count from s;
  if v_count = 0 then
    return 0;
  end if;
  insert into public.roster_sends (hotel_id, week_start, duty_count) values (p_hotel, v_week, v_count);
  for r in
    select distinct du.employee_id from public.duties du
    where du.hotel_id = p_hotel and du.status = 'sent' and du.work_date between v_week and v_week + 6
      and du.sent_at >= now() - interval '1 minute' and du.employee_id is not null
  loop
    perform public.notify(public.employee_login(r.employee_id), 'roster', 'Your duties are ready',
      'Duties for ' || to_char(v_week, 'FMDD') || ' to ' || to_char(v_week + 6, 'FMDD Mon') || ' are ready. Please open and confirm them.',
      jsonb_build_object('week_start', v_week));
  end loop;
  return v_count;
end $$;

-- Copy last week's duties at a hotel into this week as drafts. Duties that
-- would break a rule now are skipped and listed.
create or replace function public.copy_last_week(p_hotel uuid, p_week_start date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_week date := date_trunc('week', p_week_start)::date;
  v_copied integer := 0;
  v_skipped jsonb := '[]';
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

------------------------------------------------------------------------------
-- Employee: my duties, "I have seen this"
------------------------------------------------------------------------------
create or replace function public.my_duties(p_from date, p_to date)
returns table (
  id uuid, work_date date, starts_at timestamptz, ends_at timestamptz, break_minutes integer, status public.duty_status,
  hotel_id uuid, hotel_name text, hotel_short text, hotel_address text, hotel_lat double precision, hotel_lng double precision,
  clock_radius_m integer, department text, job_role text, area_note text, pickup_time text, pickup_place text,
  supervisor_name text, uniform_note text, shift_kind public.shift_kind, is_new_hotel boolean,
  change_summary text, clock_in_at timestamptz, clock_out_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select du.id, du.work_date, du.starts_at, du.ends_at, du.break_minutes, du.status,
    h.id, h.name, h.short_name, h.address, h.lat, h.lng, h.clock_radius_m,
    coalesce(du.department, jr.name), jr.name, du.area_note, du.pickup_time, du.pickup_place,
    sup.full_name, du.uniform_note, du.shift_kind,
    not exists (select 1 from public.duties x where x.employee_id = du.employee_id and x.hotel_id = du.hotel_id
                and x.status <> 'cancelled' and x.work_date < du.work_date),
    case when du.status = 'sent' then (select dc.summary from public.duty_changes dc where dc.duty_id = du.id
                                         and dc.employee_id = du.employee_id order by dc.created_at desc limit 1) end,
    ar.clock_in_at, ar.clock_out_at
  from public.duties du
  join public.hotels h on h.id = du.hotel_id
  join public.employees e on e.id = du.employee_id
  join public.job_roles jr on jr.id = e.job_role_id
  left join public.employees sup on sup.id = du.supervisor_employee_id
  left join public.attendance_records ar on ar.duty_id = du.id
  where du.employee_id = public.my_employee_id() and du.status in ('sent', 'seen')
    and du.work_date between p_from and p_to
  order by du.starts_at
$$;

create or replace function public.mark_duty_seen(p_duty uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.duties set status = 'seen', seen_at = now()
  where id = p_duty and employee_id = public.my_employee_id() and status = 'sent';
  if not found and not exists (select 1 from public.duties where id = p_duty and employee_id = public.my_employee_id()) then
    raise exception 'Duty not found';
  end if;
  update public.duty_changes set seen_at = now() where duty_id = p_duty and employee_id = public.my_employee_id() and seen_at is null;
end $$;

-- Recent duty changes for the employee's "Latest" list.
create or replace function public.my_duty_changes(p_limit integer default 10)
returns table (duty_id uuid, summary text, created_at timestamptz, seen_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select dc.duty_id, dc.summary, dc.created_at, dc.seen_at from public.duty_changes dc
  where dc.employee_id = public.my_employee_id()
  order by dc.created_at desc limit p_limit
$$;

------------------------------------------------------------------------------
-- Clock in and out
------------------------------------------------------------------------------
create or replace function public.rebuild_attendance(p_duty uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  du public.duties%rowtype;
  v_in timestamptz; v_out timestamptz;
  v_in_off boolean := false; v_out_off boolean := false;
  v_fix record;
  v_corrected boolean := false;
  v_span integer; v_break integer; v_worked integer; v_planned integer;
  v_grace integer := coalesce((public.rule('clock_in') ->> 'late_grace_minutes')::integer, 5);
  v_break_rule jsonb := coalesce(public.rule('break_rule'), '{"after_hours": 5, "minutes": 60}');
  v_state public.attendance_state;
  v_late integer := 0;
begin
  select * into du from public.duties where id = p_duty;
  select ev.punched_at, ev.offline into v_in, v_in_off from public.attendance_events ev
    where ev.duty_id = p_duty and ev.kind = 'clock_in' order by ev.punched_at limit 1;
  select ev.punched_at, ev.offline into v_out, v_out_off from public.attendance_events ev
    where ev.duty_id = p_duty and ev.kind = 'clock_out' order by ev.punched_at desc limit 1;

  -- An office correction (with its reason) wins over the punches.
  for v_fix in
    select distinct on (c.field) c.field, c.new_value from public.attendance_corrections c
    where c.duty_id = p_duty and c.status = 'approved' order by c.field, c.created_at desc
  loop
    v_corrected := true;
    if v_fix.field = 'clock_in_at' then v_in := v_fix.new_value; v_in_off := false;
    else v_out := v_fix.new_value; v_out_off := false; end if;
  end loop;

  if v_in is null and v_out is null then
    delete from public.attendance_records where duty_id = p_duty;
    return;
  end if;

  if v_in is not null then
    v_late := greatest(0, (extract(epoch from (v_in - du.starts_at)) / 60)::integer);
    v_state := case when v_late > v_grace then 'late' else 'on_time' end;
    if v_late <= v_grace then v_late := 0; end if;
  else
    v_state := 'not_arrived';
  end if;

  if v_in is not null and v_out is not null then
    -- Paid time starts at the planned start: arriving early is not overtime.
    v_span := greatest(0, (extract(epoch from (v_out - greatest(v_in, du.starts_at))) / 60)::integer);
    v_break := case when v_span > (v_break_rule ->> 'after_hours')::integer * 60
                    then least(du.break_minutes, (v_break_rule ->> 'minutes')::integer) else 0 end;
    v_worked := greatest(0, v_span - v_break);
    v_planned := public.work_minutes(du.starts_at, du.ends_at, du.break_minutes);
  end if;

  insert into public.attendance_records as ar (duty_id, employee_id, hotel_id, work_date, clock_in_at, clock_out_at,
    clock_in_offline, clock_out_offline, worked_minutes, break_minutes, overtime_minutes, state, late_minutes, corrected)
  values (p_duty, du.employee_id, du.hotel_id, du.work_date, v_in, v_out, coalesce(v_in_off, false), coalesce(v_out_off, false),
    v_worked, v_break, case when v_worked is not null then greatest(0, v_worked - v_planned) end, v_state, v_late, v_corrected)
  on conflict (duty_id) do update set
    employee_id = excluded.employee_id, hotel_id = excluded.hotel_id, work_date = excluded.work_date,
    clock_in_at = excluded.clock_in_at, clock_out_at = excluded.clock_out_at,
    clock_in_offline = excluded.clock_in_offline, clock_out_offline = excluded.clock_out_offline,
    worked_minutes = excluded.worked_minutes, break_minutes = excluded.break_minutes,
    overtime_minutes = excluded.overtime_minutes, state = excluded.state, late_minutes = excluded.late_minutes,
    corrected = excluded.corrected;
end $$;

-- The only way to clock in or out. Checks the duty is yours, the time window,
-- the distance from the hotel and the selfie. Offline punches keep the phone's
-- time and place and are marked as offline.
create or replace function public.clock_punch(
  p_duty uuid, p_kind public.punch_kind, p_device_time timestamptz, p_lat double precision, p_lng double precision,
  p_accuracy_m double precision, p_selfie_path text, p_offline boolean default false, p_device_id text default null,
  p_client_ref text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_emp uuid := public.my_employee_id();
  du public.duties%rowtype;
  h public.hotels%rowtype;
  v_cfg jsonb := coalesce(public.rule('clock_in'), '{}');
  v_at timestamptz;
  v_dist double precision;
  v_allow double precision;
  v_prev public.attendance_events%rowtype;
  v_rec public.attendance_records%rowtype;
begin
  if v_emp is null then
    raise exception 'APP_CLOCK: Only staff can clock in';
  end if;
  if p_client_ref is not null then
    select * into v_prev from public.attendance_events where employee_id = v_emp and client_ref = p_client_ref;
    if found then
      return jsonb_build_object('ok', true, 'at', v_prev.punched_at, 'distance_m', v_prev.distance_m, 'repeat', true);
    end if;
  end if;

  select * into du from public.duties where id = p_duty and employee_id = v_emp for update;
  if not found or du.status not in ('sent', 'seen') then
    raise exception 'APP_CLOCK: This duty is not yours or was cancelled';
  end if;
  select * into h from public.hotels where id = du.hotel_id;

  if p_offline then
    if p_device_time > now() + interval '5 minutes'
       or p_device_time < now() - make_interval(hours => coalesce((v_cfg ->> 'offline_max_hours')::integer, 72)) then
      raise exception 'APP_CLOCK: The phone time saved offline is not believable. Ask your supervisor to correct it.';
    end if;
    v_at := p_device_time;
  else
    v_at := now();
  end if;

  if p_selfie_path is null or split_part(p_selfie_path, '/', 1) <> v_emp::text then
    raise exception 'APP_CLOCK: A selfie is needed to clock in or out';
  end if;
  if p_lat is null or p_lng is null then
    raise exception 'APP_CLOCK: Your location is needed to clock in or out';
  end if;

  v_dist := public.distance_m(p_lat, p_lng, h.lat, h.lng);
  v_allow := h.clock_radius_m + least(coalesce(p_accuracy_m, 0), coalesce((v_cfg ->> 'gps_accuracy_allowance_m')::double precision, 50));
  if v_dist > v_allow then
    raise exception 'APP_CLOCK_FAR: You are % m from %. Come within % m to clock in.', round(v_dist), h.name, h.clock_radius_m;
  end if;

  if p_kind = 'clock_in' then
    if v_at < du.starts_at - make_interval(mins => coalesce((v_cfg ->> 'early_minutes')::integer, 60)) then
      raise exception 'APP_CLOCK: Too early. You can clock in from % (an hour before your duty).',
        public.hhmm(du.starts_at - make_interval(mins => coalesce((v_cfg ->> 'early_minutes')::integer, 60)));
    end if;
    if v_at > du.ends_at then
      raise exception 'APP_CLOCK: This duty has ended. Ask your supervisor to correct your time.';
    end if;
    if exists (select 1 from public.attendance_events where duty_id = p_duty and kind = 'clock_in') then
      raise exception 'APP_CLOCK: You have already clocked in for this duty';
    end if;
  else
    if not exists (select 1 from public.attendance_events where duty_id = p_duty and kind = 'clock_in')
       and not exists (select 1 from public.attendance_corrections where duty_id = p_duty and field = 'clock_in_at' and status = 'approved') then
      raise exception 'APP_CLOCK: Clock in first';
    end if;
    if exists (select 1 from public.attendance_events where duty_id = p_duty and kind = 'clock_out') then
      raise exception 'APP_CLOCK: You have already clocked out for this duty';
    end if;
    if v_at > du.ends_at + interval '6 hours' then
      raise exception 'APP_CLOCK: It is too late to clock out for this duty. Ask your supervisor to correct your time.';
    end if;
  end if;

  insert into public.attendance_events (duty_id, employee_id, kind, punched_at, device_time, lat, lng, accuracy_m, distance_m,
    selfie_path, offline, device_id, client_ref)
  values (p_duty, v_emp, p_kind, v_at, p_device_time, p_lat, p_lng, p_accuracy_m, round(v_dist)::integer,
    p_selfie_path, coalesce(p_offline, false), p_device_id, p_client_ref);

  perform public.rebuild_attendance(p_duty);
  select * into v_rec from public.attendance_records where duty_id = p_duty;
  return jsonb_build_object('ok', true, 'at', v_at, 'distance_m', round(v_dist), 'state', v_rec.state,
    'late_minutes', v_rec.late_minutes, 'worked_minutes', v_rec.worked_minutes);
end $$;

-- Office correction of a clock time. A reason is required and kept forever.
create or replace function public.correct_attendance(p_duty uuid, p_field text, p_new timestamptz, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  du public.duties%rowtype;
  v_old timestamptz;
begin
  if not public.staff_can('owner', 'operations') then
    raise exception 'Only the owner or operations can correct attendance';
  end if;
  if p_field not in ('clock_in_at', 'clock_out_at') then
    raise exception 'Unknown field';
  end if;
  if p_reason is null or length(trim(p_reason)) < 5 then
    raise exception 'APP_REASON: Write the reason for the correction';
  end if;
  select * into du from public.duties where id = p_duty;
  if not found or du.employee_id is null or du.status = 'cancelled' then
    raise exception 'Duty not found';
  end if;
  if p_new < du.starts_at - interval '6 hours' or p_new > du.ends_at + interval '6 hours' then
    raise exception 'APP_REASON: That time is too far from the duty (% to %)', public.hhmm(du.starts_at), public.hhmm(du.ends_at);
  end if;
  if exists (select 1 from public.attendance_signoffs s where s.hotel_id = du.hotel_id and du.work_date between s.from_date and s.to_date) then
    raise exception 'APP_REASON: The hotel supervisor has already signed off this day';
  end if;
  execute format('select %I from public.attendance_records where duty_id = $1', p_field) into v_old using p_duty;
  insert into public.attendance_corrections (duty_id, field, old_value, new_value, reason, status, decided_by, decided_at)
  values (p_duty, p_field, v_old, p_new, trim(p_reason), 'approved', auth.uid(), now());
  perform public.rebuild_attendance(p_duty);
end $$;

-- Hotel supervisor (or owner / operations) signs the attendance off up to a date.
create or replace function public.sign_off_attendance(p_hotel uuid, p_to date, p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_from date;
  v_open integer;
begin
  if not (public.staff_can('owner', 'operations') or (public.my_role() = 'supervisor' and p_hotel = any (public.my_hotel_ids()))) then
    raise exception 'Only this hotel''s supervisor, the owner or operations can sign off';
  end if;
  if p_to > public.dubai_today() then
    raise exception 'APP_REASON: You cannot sign off days that have not happened';
  end if;
  select coalesce(max(to_date) + 1, date_trunc('month', p_to)::date) into v_from from public.attendance_signoffs where hotel_id = p_hotel;
  if v_from > p_to then
    raise exception 'APP_REASON: Already signed off up to %', to_char(v_from - 1, 'FMDD Mon');
  end if;
  -- Duties that have ended with no clock-out still need fixing first.
  select count(*) into v_open from public.duties du
  left join public.attendance_records ar on ar.duty_id = du.id
  where du.hotel_id = p_hotel and du.status in ('sent', 'seen') and du.employee_id is not null
    and du.work_date between v_from and p_to and du.ends_at < now()
    and ar.clock_in_at is not null and ar.clock_out_at is null;
  if v_open > 0 then
    raise exception 'APP_REASON: % duties have a clock-in but no clock-out. Correct them first.', v_open;
  end if;
  insert into public.attendance_signoffs (hotel_id, from_date, to_date, note) values (p_hotel, v_from, p_to, p_note);
  return jsonb_build_object('from', v_from, 'to', p_to);
end $$;

------------------------------------------------------------------------------
-- Today: posts filled, clocked in, start later, not arrived, by hotel
------------------------------------------------------------------------------
create or replace function public.today_by_hotel(p_date date default null)
returns table (hotel_id uuid, hotel_name text, hotel_short text, posts_needed integer, posts_filled integer,
  clocked_in integer, start_later integer, not_arrived integer, month_minutes integer)
language sql stable security definer set search_path = '' as $$
  with d as (select coalesce(p_date, public.dubai_today()) as d),
  g as (select coalesce((public.rule('clock_in') ->> 'late_grace_minutes')::integer, 5) as grace),
  hs as (
    select h.* from public.hotels h
    where h.active and (public.staff_can('owner', 'hr', 'operations', 'accountant') or h.id = any (public.my_hotel_ids()))
  ),
  posts as (select op.hotel_id, sum(op.needed)::integer as needed, sum(op.filled)::integer as filled
            from d, public.open_posts(d.d, d.d) op group by op.hotel_id),
  extra as (select du.hotel_id, count(*)::integer as n from d, public.duties du
            where du.work_date = d.d and du.post_id is null and du.status <> 'cancelled' and du.employee_id is not null
            group by du.hotel_id),
  att as (
    select du.hotel_id,
      count(*) filter (where ar.clock_in_at is not null)::integer as clocked,
      count(*) filter (where ar.clock_in_at is null and du.starts_at + make_interval(mins => g.grace) > now())::integer as later,
      count(*) filter (where ar.clock_in_at is null and du.starts_at + make_interval(mins => g.grace) <= now())::integer as missing
    from d, g, public.duties du
    left join public.attendance_records ar on ar.duty_id = du.id
    where du.work_date = d.d and du.status in ('sent', 'seen') and du.employee_id is not null
    group by du.hotel_id
  ),
  mon as (
    select ar.hotel_id, sum(ar.worked_minutes)::integer as m from d, public.attendance_records ar
    where ar.work_date between date_trunc('month', d.d)::date and d.d group by ar.hotel_id
  )
  select hs.id, hs.name, hs.short_name,
    coalesce(posts.needed, 0) + coalesce(extra.n, 0), coalesce(posts.filled, 0) + coalesce(extra.n, 0),
    coalesce(att.clocked, 0), coalesce(att.later, 0), coalesce(att.missing, 0), coalesce(mon.m, 0)
  from hs
  left join posts on posts.hotel_id = hs.id
  left join extra on extra.hotel_id = hs.id
  left join att on att.hotel_id = hs.id
  left join mon on mon.hotel_id = hs.id
  order by hs.name
$$;

create or replace function public.today_totals(p_date date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_date date := coalesce(p_date, public.dubai_today());
  v_due jsonb := coalesce(public.rule('salary_due', v_date), '{"day_of_next_month": 1}');
  v_due_on date := (date_trunc('month', v_date) + interval '1 month')::date + ((v_due ->> 'day_of_next_month')::integer - 1);
  v_off integer;
begin
  if not public.staff_can('owner', 'hr', 'operations', 'accountant') and cardinality(public.my_hotel_ids()) = 0 then
    raise exception 'Office staff only';
  end if;
  select count(*) into v_off from public.employees e
  where e.status = 'active' and not exists (
    select 1 from public.duties du where du.employee_id = e.id and du.work_date = v_date and du.status <> 'cancelled');
  return jsonb_build_object('date', v_date, 'staff_off', v_off, 'salary_due_on', v_due_on,
    'salary_through', coalesce(v_due ->> 'through', 'WPS'), 'days_to_salary', v_due_on - v_date);
end $$;

create or replace function public.not_arrived(p_date date default null)
returns table (duty_id uuid, employee_id uuid, full_name text, phone text, hotel_id uuid, hotel_short text,
  starts_at timestamptz, minutes_late integer)
language sql stable security definer set search_path = '' as $$
  select du.id, e.id, e.full_name, e.phone, h.id, h.short_name, du.starts_at,
    (extract(epoch from (now() - du.starts_at)) / 60)::integer
  from public.duties du
  join public.employees e on e.id = du.employee_id
  join public.hotels h on h.id = du.hotel_id
  left join public.attendance_records ar on ar.duty_id = du.id
  where du.work_date = coalesce(p_date, public.dubai_today()) and du.status in ('sent', 'seen')
    and ar.clock_in_at is null
    and du.starts_at + make_interval(mins => coalesce((public.rule('clock_in') ->> 'late_grace_minutes')::integer, 5)) <= now()
    and du.ends_at > now()
    and (public.staff_can('owner', 'hr', 'operations', 'accountant') or du.hotel_id = any (public.my_hotel_ids()))
  order by du.starts_at
$$;

-- One hotel's attendance for a day, with names. Supervisors cannot read staff
-- records, so this gives them only what they need for their own hotels.
create or replace function public.attendance_day(p_hotel uuid, p_date date)
returns table (duty_id uuid, employee_id uuid, staff_no integer, full_name text, job_role text, work_date date,
  starts_at timestamptz, ends_at timestamptz, break_minutes integer, record_id uuid, clock_in_at timestamptz,
  clock_out_at timestamptz, clock_in_offline boolean, clock_out_offline boolean, worked_minutes integer,
  overtime_minutes integer, state public.attendance_state, late_minutes integer, corrected boolean)
language sql stable security definer set search_path = '' as $$
  select du.id, e.id, e.staff_no, e.full_name, jr.name, du.work_date, du.starts_at, du.ends_at, du.break_minutes,
    ar.id, ar.clock_in_at, ar.clock_out_at, ar.clock_in_offline, ar.clock_out_offline, ar.worked_minutes,
    ar.overtime_minutes, ar.state, ar.late_minutes, ar.corrected
  from public.duties du
  join public.employees e on e.id = du.employee_id
  join public.job_roles jr on jr.id = e.job_role_id
  left join public.attendance_records ar on ar.duty_id = du.id
  where du.hotel_id = p_hotel and du.work_date = p_date and du.status in ('sent', 'seen')
    and (public.staff_can('owner', 'hr', 'operations', 'accountant') or p_hotel = any (public.my_hotel_ids()))
  order by du.starts_at, e.full_name
$$;

------------------------------------------------------------------------------
-- Alerts (run by pg_cron)
------------------------------------------------------------------------------
-- Every 5 minutes: staff not arrived 15 minutes after the start, and duties that
-- ended with no clock-in are marked absent.
create or replace function public.queue_attendance_alerts() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_mins integer := coalesce((public.rule('clock_in') ->> 'no_show_alert_minutes')::integer, 15);
  v_count integer := 0;
  r record;
begin
  for r in
    select du.id, du.hotel_id, du.starts_at, e.full_name, h.short_name from public.duties du
    join public.employees e on e.id = du.employee_id
    join public.hotels h on h.id = du.hotel_id
    left join public.attendance_records ar on ar.duty_id = du.id
    where du.status in ('sent', 'seen') and ar.clock_in_at is null
      and du.starts_at + make_interval(mins => v_mins) <= now() and du.ends_at > now()
      and du.starts_at > now() - interval '1 day'
  loop
    insert into public.alert_keys (key) values ('no_show:' || r.id) on conflict do nothing;
    if found then
      v_count := v_count + 1;
      perform public.notify(public.office_for_hotel(r.hotel_id), 'no_show', r.full_name || ' has not arrived',
        r.short_name || ', duty started at ' || public.hhmm(r.starts_at) || '. Call them or send a cover.',
        jsonb_build_object('duty_id', r.id, 'hotel_id', r.hotel_id));
    end if;
  end loop;

  insert into public.attendance_records (duty_id, employee_id, hotel_id, work_date, state)
  select du.id, du.employee_id, du.hotel_id, du.work_date, 'absent'
  from public.duties du
  where du.status in ('sent', 'seen') and du.employee_id is not null and du.ends_at < now()
    and du.ends_at > now() - interval '3 days'
    and not exists (select 1 from public.attendance_records ar where ar.duty_id = du.id)
  on conflict (duty_id) do nothing;
  return v_count;
end $$;

-- Every morning: empty posts today and tomorrow, one alert per hotel and day.
create or replace function public.queue_empty_post_alerts(p_today date default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_today date := coalesce(p_today, public.dubai_today());
  v_count integer := 0;
  r record;
begin
  for r in
    select x.hotel_id, x.hotel_short, x.work_date, sum(x.missing)::integer as missing
    from public.open_posts(v_today, v_today + 1) x
    where x.missing > 0
    group by x.hotel_id, x.hotel_short, x.work_date
  loop
    insert into public.alert_keys (key) values ('empty:' || r.hotel_id || ':' || r.work_date) on conflict do nothing;
    if found then
      v_count := v_count + 1;
      perform public.notify(public.office_for_hotel(r.hotel_id), 'empty_post',
        r.missing || case when r.missing = 1 then ' post is' else ' posts are' end || ' empty at ' || r.hotel_short,
        case when r.work_date = v_today then 'Today' else 'Tomorrow' end || ', ' || to_char(r.work_date, 'FMDy FMDD Mon') || '. Open Fill a post.',
        jsonb_build_object('hotel_id', r.hotel_id, 'work_date', r.work_date));
    end if;
  end loop;
  return v_count;
end $$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('attendance-alerts', '*/5 * * * *', 'select public.queue_attendance_alerts()');
    perform cron.schedule('empty-post-alerts', '0 2 * * *', 'select public.queue_empty_post_alerts()');
  end if;
exception when others then
  raise notice 'pg_cron not set up (%). Schedule the alert functions by hand.', sqlerrm;
end $$;

------------------------------------------------------------------------------
-- Row level security
------------------------------------------------------------------------------
alter table public.pay_rules enable row level security;
alter table public.hotels enable row level security;
alter table public.supervisor_hotels enable row level security;
alter table public.shift_templates enable row level security;
alter table public.hotel_posts enable row level security;
alter table public.duties enable row level security;
alter table public.roster_sends enable row level security;
alter table public.duty_changes enable row level security;
alter table public.planning_overrides enable row level security;
alter table public.attendance_events enable row level security;
alter table public.attendance_records enable row level security;
alter table public.attendance_corrections enable row level security;
alter table public.attendance_signoffs enable row level security;
alter table public.alert_keys enable row level security;

revoke all on public.pay_rules, public.hotels, public.supervisor_hotels, public.shift_templates, public.hotel_posts,
  public.duties, public.roster_sends, public.duty_changes, public.planning_overrides, public.attendance_events,
  public.attendance_records, public.attendance_corrections, public.attendance_signoffs, public.alert_keys from anon;

-- Rules: office roles read; owner changes them.
create policy pay_rules_read on public.pay_rules for select to authenticated
  using (public.staff_can('owner', 'hr', 'operations', 'accountant'));
create policy pay_rules_write on public.pay_rules for all to authenticated
  using (public.staff_can('owner')) with check (public.staff_can('owner'));

-- Hotels: every login reads (staff need the name and clock-in place); owner and operations change.
create policy hotels_read on public.hotels for select to authenticated using (true);
create policy hotels_write on public.hotels for insert to authenticated with check (public.staff_can('owner', 'operations'));
create policy hotels_update on public.hotels for update to authenticated
  using (public.staff_can('owner', 'operations')) with check (public.staff_can('owner', 'operations'));

create policy sup_hotels_read on public.supervisor_hotels for select to authenticated
  using (public.staff_can('owner', 'hr', 'operations') or profile_id = auth.uid());
create policy sup_hotels_write on public.supervisor_hotels for all to authenticated
  using (public.staff_can('owner', 'operations')) with check (public.staff_can('owner', 'operations'));

create policy shifts_read on public.shift_templates for select to authenticated
  using (public.staff_can('owner', 'hr', 'operations', 'accountant', 'supervisor'));
create policy shifts_write on public.shift_templates for all to authenticated
  using (public.staff_can('owner', 'operations')) with check (public.staff_can('owner', 'operations'));

create policy posts_read on public.hotel_posts for select to authenticated
  using (public.staff_can('owner', 'hr', 'operations', 'accountant') or hotel_id = any (public.my_hotel_ids()));
create policy posts_write on public.hotel_posts for all to authenticated
  using (public.staff_can('owner', 'operations')) with check (public.staff_can('owner', 'operations'));

-- Duties: office reads all, a supervisor their hotels, an employee their own sent duties.
-- Owner and operations plan them. Only drafts can be deleted; sent duties are cancelled.
create policy duties_read on public.duties for select to authenticated
  using (public.staff_can('owner', 'hr', 'operations', 'accountant')
    or hotel_id = any (public.my_hotel_ids())
    or (employee_id = public.my_employee_id() and status in ('sent', 'seen')));
create policy duties_insert on public.duties for insert to authenticated
  with check (public.staff_can('owner', 'operations') and status in ('draft', 'sent'));
create policy duties_update on public.duties for update to authenticated
  using (public.staff_can('owner', 'operations')) with check (public.staff_can('owner', 'operations'));
create policy duties_delete on public.duties for delete to authenticated
  using (public.staff_can('owner', 'operations') and status = 'draft');

create policy roster_sends_read on public.roster_sends for select to authenticated
  using (public.staff_can('owner', 'hr', 'operations'));
create policy duty_changes_read on public.duty_changes for select to authenticated
  using (public.staff_can('owner', 'hr', 'operations') or employee_id = public.my_employee_id());
create policy overrides_read on public.planning_overrides for select to authenticated
  using (public.staff_can('owner', 'operations'));

create policy att_events_read on public.attendance_events for select to authenticated
  using (public.staff_can('owner', 'hr', 'operations') or employee_id = public.my_employee_id()
    or exists (select 1 from public.duties du where du.id = duty_id and du.hotel_id = any (public.my_hotel_ids())));
create policy att_records_read on public.attendance_records for select to authenticated
  using (public.staff_can('owner', 'hr', 'operations', 'accountant') or employee_id = public.my_employee_id()
    or hotel_id = any (public.my_hotel_ids()));
create policy att_fix_read on public.attendance_corrections for select to authenticated
  using (public.staff_can('owner', 'hr', 'operations', 'accountant')
    or exists (select 1 from public.duties du where du.id = duty_id
               and (du.employee_id = public.my_employee_id() or du.hotel_id = any (public.my_hotel_ids()))));
create policy att_signoffs_read on public.attendance_signoffs for select to authenticated
  using (public.staff_can('owner', 'hr', 'operations', 'accountant') or hotel_id = any (public.my_hotel_ids()));
-- alert_keys: no policies, so no API access.

-- Writes that must go through the checked functions only.
revoke insert, update, delete on public.attendance_events, public.attendance_records, public.attendance_corrections,
  public.attendance_signoffs, public.roster_sends, public.duty_changes, public.planning_overrides from authenticated;
revoke all on public.alert_keys from authenticated;

------------------------------------------------------------------------------
-- Selfies: private bucket, stored as <employee_id>/<file>
------------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('attendance-selfies', 'attendance-selfies', false)
on conflict (id) do nothing;

create policy selfies_read on storage.objects for select to authenticated
  using (bucket_id = 'attendance-selfies' and (
    public.staff_can('owner', 'hr', 'operations')
    or (storage.foldername(name))[1] = public.my_employee_id()::text));
create policy selfies_write on storage.objects for insert to authenticated
  with check (bucket_id = 'attendance-selfies' and (storage.foldername(name))[1] = public.my_employee_id()::text);

------------------------------------------------------------------------------
-- Function access: API roles get only what they need
------------------------------------------------------------------------------
do $$
declare f text;
begin
  -- Internal: triggers, jobs and helpers that read across staff.
  foreach f in array array[
    'public.guard_duty()', 'public.after_duty()',
    'public.notify(uuid[], text, text, text, jsonb)', 'public.office_for_hotel(uuid)', 'public.employee_login(uuid)',
    'public.duty_problems(uuid, timestamptz, timestamptz, integer, boolean, uuid)',
    'public.rebuild_attendance(uuid)', 'public.queue_attendance_alerts()', 'public.queue_empty_post_alerts(date)',
    'public.rule(text, date)']
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  -- Signed-in users (each checks the role inside).
  foreach f in array array[
    'public.my_hotel_ids()', 'public.dubai_at(date, time)', 'public.distance_m(double precision, double precision, double precision, double precision)',
    'public.work_minutes(timestamptz, timestamptz, integer)', 'public.hhmm(timestamptz)',
    'public.open_posts(date, date, uuid)',
    'public.fill_suggestions(uuid, timestamptz, timestamptz, integer, uuid, uuid[], uuid[], boolean, integer)',
    'public.send_roster(uuid, date)', 'public.copy_last_week(uuid, date)',
    'public.my_duties(date, date)', 'public.mark_duty_seen(uuid)', 'public.my_duty_changes(integer)',
    'public.clock_punch(uuid, public.punch_kind, timestamptz, double precision, double precision, double precision, text, boolean, text, text)',
    'public.correct_attendance(uuid, text, timestamptz, text)', 'public.sign_off_attendance(uuid, date, text)',
    'public.today_by_hotel(date)', 'public.today_totals(date)', 'public.not_arrived(date)', 'public.attendance_day(uuid, date)']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
-- dubai_today() is used by views; keep it away from anonymous visitors too.
revoke all on function public.dubai_today() from public, anon;
grant execute on function public.dubai_today() to authenticated;
