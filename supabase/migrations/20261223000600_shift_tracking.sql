-- Live location during shifts, with a record of how long location or internet was off.
-- Location is collected from clock-in to clock-out only, and staff are told so in MyWorkforce.
--
-- New table only; no approved table is changed.
-- The phone sends two kinds of rows for a duty:
--   location: where the phone was (every few minutes while clocked in)
--   status:   what the phone saw when something was wrong or came right again
--             (location turned off, permission taken away, tracking not running, no internet)
-- Off-time is worked out from these rows when it is read (track_gaps), so the rule can change
-- (Settings > Pay rules, key "tracking") without rewriting anything.

insert into public.pay_rules (key, value, valid_from, set_by, note) values
  ('tracking', '{"every_minutes": 5, "gap_minutes": 15, "after_end_minutes": 120, "low_battery_pct": 5}', '2026-01-01', null,
   'Location during shifts: a point every 5 minutes; no point for 15 minutes counts as location off; tracking stops 2 hours after the duty ends if nobody clocks out');

create table public.shift_pings (
  id bigint generated always as identity primary key,
  duty_id uuid not null references public.duties (id),
  employee_id uuid not null references public.employees (id),
  kind text not null check (kind in ('location', 'status')),
  recorded_at timestamptz not null,       -- phone time when it was taken
  received_at timestamptz not null default now(),
  lat double precision check (lat between -90 and 90),
  lng double precision check (lng between -180 and 180),
  accuracy_m real,
  distance_m integer,                     -- from the hotel, worked out by the server
  gps_on boolean not null,                -- location on and allowed on the phone
  online boolean not null,                -- the phone had internet when it was taken
  battery_pct smallint check (battery_pct between 0 and 100),
  note text check (note in ('ok', 'gps_off', 'permission_off', 'tracking_stopped', 'started', 'stopped')),
  check (kind = 'status' or (lat is not null and lng is not null)),
  unique (duty_id, kind, recorded_at)     -- a resend from the phone is saved once
);
create index shift_pings_duty_idx on public.shift_pings (duty_id, recorded_at);

create trigger shift_pings_no_change before update or delete on public.shift_pings
  for each row execute function public.audit_log_is_append_only();

alter table public.shift_pings enable row level security;
revoke all on public.shift_pings from anon;
-- Same readers as clock-in punches: owner, HR, operations, the hotel's supervisor, and the person themself.
create policy shift_pings_read on public.shift_pings for select to authenticated
  using (public.staff_can('owner', 'hr', 'operations') or employee_id = public.my_employee_id()
    or exists (select 1 from public.duties du where du.id = duty_id and du.hotel_id = any (public.my_hotel_ids())));
revoke insert, update, delete, truncate on public.shift_pings from authenticated;

------------------------------------------------------------------------------
-- Who may see a duty's tracking
------------------------------------------------------------------------------
create or replace function public.can_see_track(p_duty uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.duties du where du.id = p_duty and (
      public.staff_can('owner', 'hr', 'operations')
      or du.hotel_id = any (public.my_hotel_ids())
      or (du.employee_id is not null and du.employee_id = public.my_employee_id())))
$$;

------------------------------------------------------------------------------
-- The phone sends its saved points (up to 300 at a time)
------------------------------------------------------------------------------
-- p_points: [{ "at": iso time, "kind": "location"|"status", "lat", "lng", "acc", "gps": bool, "net": bool,
--              "battery": 0-100, "note": text }]
-- Points are kept only between clock-in and clock-out (or 2 hours after the duty's end when nobody
-- clocks out). Before the clock-in reaches the server (an offline clock-in), the phone keeps them.
create or replace function public.track_points(p_duty uuid, p_points jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_emp uuid := public.my_employee_id();
  du public.duties%rowtype;
  h public.hotels%rowtype;
  cfg jsonb := coalesce(public.rule('tracking'), '{}');
  v_after interval := make_interval(mins => coalesce((cfg ->> 'after_end_minutes')::integer, 120));
  v_in timestamptz;
  v_out timestamptz;
  v_until timestamptz;
  v_saved integer := 0;
  v_given integer;
begin
  if v_emp is null then
    raise exception 'APP_TRACK: Only staff send their location';
  end if;
  if p_points is null or jsonb_typeof(p_points) <> 'array' then
    raise exception 'APP_TRACK: No points';
  end if;
  v_given := jsonb_array_length(p_points);
  if v_given > 300 then
    raise exception 'APP_TRACK: Send at most 300 points at a time';
  end if;
  select * into du from public.duties where id = p_duty and employee_id = v_emp;
  if not found then
    raise exception 'APP_TRACK: This duty is not yours';
  end if;
  select * into h from public.hotels where id = du.hotel_id;

  -- The window: from the clock-in punch (or a corrected clock-in) to the clock-out.
  select least(min(e.punched_at), max(ar.clock_in_at)) into v_in
  from public.attendance_records ar
  left join public.attendance_events e on e.duty_id = ar.duty_id and e.kind = 'clock_in'
  where ar.duty_id = p_duty;
  if v_in is null then
    select min(e.punched_at) into v_in from public.attendance_events e where e.duty_id = p_duty and e.kind = 'clock_in';
  end if;
  if v_in is null then
    raise exception 'APP_TRACK_WAIT: The clock-in has not reached the office yet';
  end if;
  select greatest(max(ar.clock_out_at), max(e.punched_at)) into v_out
  from public.attendance_records ar
  left join public.attendance_events e on e.duty_id = ar.duty_id and e.kind = 'clock_out'
  where ar.duty_id = p_duty;
  v_until := coalesce(v_out, du.ends_at + v_after);

  with pts as (
    select (x ->> 'at')::timestamptz as at,
      coalesce(x ->> 'kind', 'location') as kind,
      (x ->> 'lat')::double precision as lat, (x ->> 'lng')::double precision as lng,
      (x ->> 'acc')::real as acc,
      coalesce((x ->> 'gps')::boolean, x ->> 'kind' = 'location') as gps,
      coalesce((x ->> 'net')::boolean, true) as net,
      least(100, greatest(0, round((x ->> 'battery')::numeric)))::smallint as battery,
      nullif(x ->> 'note', '') as note
    from jsonb_array_elements(p_points) x
  ), ok as (
    select * from pts
    where at is not null and kind in ('location', 'status')
      and at >= v_in - interval '2 minutes' and at <= v_until + interval '2 minutes'
      and at <= now() + interval '5 minutes'
      and at >= now() - make_interval(hours => coalesce((public.rule('clock_in') ->> 'offline_max_hours')::integer, 72))
      and (kind = 'status' or (lat between -90 and 90 and lng between -180 and 180))
      and (note is null or note in ('ok', 'gps_off', 'permission_off', 'tracking_stopped', 'started', 'stopped'))
  ), ins as (
    insert into public.shift_pings (duty_id, employee_id, kind, recorded_at, lat, lng, accuracy_m, distance_m, gps_on, online,
      battery_pct, note)
    select p_duty, v_emp, ok.kind, ok.at,
      case when ok.kind = 'location' then ok.lat end, case when ok.kind = 'location' then ok.lng end,
      case when ok.kind = 'location' then ok.acc end,
      case when ok.kind = 'location' then round(public.distance_m(ok.lat, ok.lng, h.lat, h.lng))::integer end,
      case when ok.kind = 'location' then true else ok.gps end, ok.net, ok.battery, ok.note
    from ok
    on conflict (duty_id, kind, recorded_at) do nothing
    returning 1
  )
  select count(*) into v_saved from ins;

  return jsonb_build_object('saved', v_saved, 'given', v_given, 'until', v_until,
    'stop', v_out is not null or now() > du.ends_at + v_after);
end $$;

------------------------------------------------------------------------------
-- Off-time for one duty, worked out from the points (internal: no access check)
------------------------------------------------------------------------------
-- kind: gps_off      the phone said location was off (or not allowed)
--       no_location  nothing came from the phone for longer than gap_minutes
--       internet_off the phone had no internet (its points were sent later)
-- Times are "last seen fine" to "first seen fine again", so they are to within one point (5 minutes).
create or replace function public.track_gaps(p_duty uuid)
returns table (kind text, from_at timestamptz, to_at timestamptz, minutes integer, ongoing boolean, hint text)
language plpgsql stable security definer set search_path = '' as $$
declare
  du public.duties%rowtype;
  cfg jsonb := coalesce(public.rule('tracking'), '{}');
  v_gap interval := make_interval(mins => coalesce((cfg ->> 'gap_minutes')::integer, 15));
  v_after interval := make_interval(mins => coalesce((cfg ->> 'after_end_minutes')::integer, 120));
  v_low integer := coalesce((cfg ->> 'low_battery_pct')::integer, 5);
  v_in timestamptz;
  v_out timestamptz;
  v_end timestamptz;
  v_open boolean;
  v_prev timestamptz;
  v_prev_batt smallint;
  v_off_from timestamptz;
  v_off_first_recv timestamptz;
  v_last_on timestamptz;
  r record;
  v_note text;
begin
  select * into du from public.duties where id = p_duty;
  if not found then return; end if;
  select ar.clock_in_at, ar.clock_out_at into v_in, v_out from public.attendance_records ar where ar.duty_id = p_duty;
  if v_in is null then return; end if;
  v_open := v_out is null and now() < du.ends_at + v_after;
  v_end := coalesce(v_out, least(now(), du.ends_at + v_after));
  if v_end <= v_in then return; end if;

  -- 1. Location gaps: no location point for longer than gap_minutes.
  v_prev := v_in;
  v_prev_batt := null;
  for r in
    select p.recorded_at, p.battery_pct from public.shift_pings p
    where p.duty_id = p_duty and p.kind = 'location' and p.recorded_at > v_in and p.recorded_at <= v_end
    union all select v_end, null::smallint
    order by 1
  loop
    if r.recorded_at - v_prev > v_gap then
      -- What did the phone say during the gap?
      select case
          when bool_or(p.note = 'permission_off') then 'permission_off'
          when bool_or(not p.gps_on) then 'gps_off'
          when bool_or(p.note = 'tracking_stopped') then 'tracking_stopped'
          else null end
        into v_note
      from public.shift_pings p
      where p.duty_id = p_duty and p.kind = 'status' and p.recorded_at > v_prev and p.recorded_at <= r.recorded_at;
      kind := case when v_note in ('gps_off', 'permission_off') then 'gps_off' else 'no_location' end;
      from_at := v_prev;
      to_at := r.recorded_at;
      minutes := ceil(extract(epoch from (to_at - from_at)) / 60)::integer;
      ongoing := v_open and r.recorded_at = v_end;
      hint := case
        when v_note = 'permission_off' then 'Location permission was taken away from MyWorkforce'
        when v_note = 'gps_off' then 'Location was turned off on the phone'
        when v_note = 'tracking_stopped' then 'MyWorkforce was not running (phone restarted or the app was stopped)'
        when v_prev_batt is not null and v_prev_batt <= v_low then format('Phone battery was %s%%', v_prev_batt)
        when ongoing then 'Nothing from the phone yet (no signal, phone off, or location off)'
        else 'Nothing came from the phone (phone off, or location off)' end;
      return next;
    end if;
    v_prev := r.recorded_at;
    v_prev_batt := r.battery_pct;
  end loop;

  -- 2. Internet off: points the phone took without internet.
  v_last_on := v_in;
  v_off_from := null;
  for r in
    select p.recorded_at, p.online, p.received_at from public.shift_pings p
    where p.duty_id = p_duty and p.recorded_at > v_in and p.recorded_at <= v_end
    order by p.recorded_at, p.kind
  loop
    if not r.online then
      if v_off_from is null then
        v_off_from := v_last_on;
        v_off_first_recv := r.received_at;
      end if;
      v_off_first_recv := least(v_off_first_recv, r.received_at);
    else
      if v_off_from is not null then
        kind := 'internet_off'; from_at := v_off_from; to_at := r.recorded_at;
        minutes := ceil(extract(epoch from (to_at - from_at)) / 60)::integer;
        ongoing := false; hint := 'No internet on the phone; its points were sent later';
        if minutes > 0 then return next; end if;
        v_off_from := null;
      end if;
      v_last_on := r.recorded_at;
    end if;
  end loop;
  if v_off_from is not null then
    -- Still off at the last point: it came back by the time the points arrived.
    kind := 'internet_off'; from_at := v_off_from; to_at := least(greatest(v_off_first_recv, v_off_from), v_end);
    minutes := ceil(extract(epoch from (to_at - from_at)) / 60)::integer;
    ongoing := false; hint := 'No internet on the phone; its points were sent later';
    if minutes > 0 then return next; end if;
  end if;
end $$;

------------------------------------------------------------------------------
-- One duty's tracking, for the office (and the person themself)
------------------------------------------------------------------------------
create or replace function public.shift_track(p_duty uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  cfg jsonb := coalesce(public.rule('tracking'), '{}');
  v_after interval := make_interval(mins => coalesce((cfg ->> 'after_end_minutes')::integer, 120));
  v jsonb;
begin
  if not public.can_see_track(p_duty) then
    raise exception 'APP_TRACK: You cannot see this duty';
  end if;
  select jsonb_build_object(
    'duty_id', du.id, 'employee_id', e.id, 'full_name', e.full_name, 'staff_no', e.staff_no, 'phone', e.phone,
    'hotel_id', h.id, 'hotel_name', h.name, 'hotel_short', h.short_name, 'hotel_lat', h.lat, 'hotel_lng', h.lng,
    'clock_radius_m', h.clock_radius_m, 'work_date', du.work_date, 'starts_at', du.starts_at, 'ends_at', du.ends_at,
    'clock_in_at', ar.clock_in_at, 'clock_out_at', ar.clock_out_at,
    'live', ar.clock_in_at is not null and ar.clock_out_at is null and now() < du.ends_at + v_after,
    'every_minutes', coalesce((cfg ->> 'every_minutes')::integer, 5),
    'points', (select count(*) from public.shift_pings p where p.duty_id = du.id and p.kind = 'location'),
    'last', (select jsonb_build_object('at', p.recorded_at, 'lat', p.lat, 'lng', p.lng, 'accuracy_m', p.accuracy_m,
               'distance_m', p.distance_m, 'battery_pct', p.battery_pct)
             from public.shift_pings p where p.duty_id = du.id and p.kind = 'location' order by p.recorded_at desc limit 1),
    'off', coalesce((select jsonb_agg(jsonb_build_object('kind', g.kind, 'from', g.from_at, 'to', g.to_at, 'minutes', g.minutes,
               'ongoing', g.ongoing, 'hint', g.hint) order by g.from_at) from public.track_gaps(du.id) g), '[]'),
    'trail', coalesce((select jsonb_agg(jsonb_build_object('at', p.recorded_at, 'distance_m', p.distance_m, 'online', p.online,
               'lat', p.lat, 'lng', p.lng) order by p.recorded_at)
             from public.shift_pings p where p.duty_id = du.id and p.kind = 'location'), '[]'))
  into v
  from public.duties du
  join public.employees e on e.id = du.employee_id
  join public.hotels h on h.id = du.hotel_id
  left join public.attendance_records ar on ar.duty_id = du.id
  where du.id = p_duty;
  return v;
end $$;

------------------------------------------------------------------------------
-- Every clocked-in duty on a day: where each person was last, and off-time totals
------------------------------------------------------------------------------
create or replace function public.track_day(p_date date default null, p_hotel uuid default null)
returns table (duty_id uuid, employee_id uuid, full_name text, staff_no integer, phone text, hotel_id uuid, hotel_short text,
  starts_at timestamptz, ends_at timestamptz, clock_in_at timestamptz, clock_out_at timestamptz, live boolean,
  last_at timestamptz, last_lat double precision, last_lng double precision, last_distance_m integer, last_battery_pct smallint,
  clock_radius_m integer, gps_off_minutes integer, no_location_minutes integer, internet_off_minutes integer, off_count integer,
  off_now text)
language sql stable security definer set search_path = '' as $$
  with cfg as (select make_interval(mins => coalesce((public.rule('tracking') ->> 'after_end_minutes')::integer, 120)) as after),
  d as (
    select du.*, ar.clock_in_at, ar.clock_out_at from public.duties du
    join public.attendance_records ar on ar.duty_id = du.id and ar.clock_in_at is not null
    where du.work_date = coalesce(p_date, public.dubai_today()) and du.status in ('sent', 'seen')
      and (p_hotel is null or du.hotel_id = p_hotel)
      and (public.staff_can('owner', 'hr', 'operations') or du.hotel_id = any (public.my_hotel_ids()))
  )
  select d.id, e.id, e.full_name, e.staff_no, e.phone, h.id, h.short_name, d.starts_at, d.ends_at, d.clock_in_at, d.clock_out_at,
    d.clock_out_at is null and now() < d.ends_at + cfg.after,
    lp.recorded_at, lp.lat, lp.lng, lp.distance_m, lp.battery_pct, h.clock_radius_m,
    coalesce(g.gps, 0), coalesce(g.noloc, 0), coalesce(g.net, 0), coalesce(g.n, 0), g.now_kind
  from d
  cross join cfg
  join public.employees e on e.id = d.employee_id
  join public.hotels h on h.id = d.hotel_id
  left join lateral (
    select p.recorded_at, p.lat, p.lng, p.distance_m, p.battery_pct from public.shift_pings p
    where p.duty_id = d.id and p.kind = 'location' order by p.recorded_at desc limit 1) lp on true
  left join lateral (
    select sum(t.minutes) filter (where t.kind = 'gps_off')::integer as gps,
      sum(t.minutes) filter (where t.kind = 'no_location')::integer as noloc,
      sum(t.minutes) filter (where t.kind = 'internet_off')::integer as net,
      count(*)::integer as n,
      max(t.kind) filter (where t.ongoing) as now_kind
    from public.track_gaps(d.id) t) g on true
  order by h.short_name, d.starts_at, e.full_name
$$;

------------------------------------------------------------------------------
-- Function access
------------------------------------------------------------------------------
revoke all on function public.track_gaps(uuid) from public, anon, authenticated;
do $$
declare f text;
begin
  foreach f in array array['public.can_see_track(uuid)', 'public.track_points(uuid, jsonb)', 'public.shift_track(uuid)',
    'public.track_day(date, uuid)']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
