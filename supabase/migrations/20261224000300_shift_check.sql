-- Shift start check: one line per hotel and start time, "7 of 8 in",
-- with who is missing. Also sent as one notification 15 minutes after
-- each shift starts, so the office does not check people one by one.

create or replace function public.shift_check(p_date date default null)
returns table (hotel_id uuid, hotel_short text, starts_at timestamptz, ends_at timestamptz,
  expected integer, clocked_in integer, missing jsonb)
language sql stable security definer set search_path = '' as $$
  with g as (select coalesce((public.rule('clock_in') ->> 'late_grace_minutes')::integer, 5) as grace)
  select du.hotel_id, h.short_name, du.starts_at, max(du.ends_at),
    count(*)::integer,
    count(*) filter (where ar.clock_in_at is not null)::integer,
    coalesce(jsonb_agg(jsonb_build_object('duty_id', du.id, 'employee_id', e.id, 'full_name', e.full_name, 'phone', e.phone,
      'minutes_late', greatest(0, (extract(epoch from (now() - du.starts_at)) / 60)::integer))
      order by e.full_name) filter (where ar.clock_in_at is null), '[]'::jsonb)
  from g, public.duties du
  join public.hotels h on h.id = du.hotel_id
  join public.employees e on e.id = du.employee_id
  left join public.attendance_records ar on ar.duty_id = du.id
  where du.work_date = coalesce(p_date, public.dubai_today())
    and du.status in ('sent', 'seen')
    and du.starts_at + make_interval(mins => g.grace) <= now()
    and du.ends_at > now()
    and (public.staff_can('owner', 'hr', 'operations', 'accountant') or du.hotel_id = any (public.my_hotel_ids()))
  group by du.hotel_id, h.short_name, du.starts_at
  order by du.starts_at, h.short_name
$$;
revoke all on function public.shift_check(date) from public, anon;
grant execute on function public.shift_check(date) to authenticated;

-- Every 5 minutes: one summary per hotel and start time, sent once,
-- 15 minutes (the no-show alert time) after the shift started.
create or replace function public.queue_shift_checks() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_mins integer := coalesce((public.rule('clock_in') ->> 'no_show_alert_minutes')::integer, 15);
  v_count integer := 0;
  r record;
begin
  for r in
    select du.hotel_id, h.short_name, du.starts_at, count(*)::integer as expected,
      count(*) filter (where ar.clock_in_at is not null)::integer as clocked,
      string_agg(e.full_name, ', ' order by e.full_name) filter (where ar.clock_in_at is null) as missing
    from public.duties du
    join public.hotels h on h.id = du.hotel_id
    join public.employees e on e.id = du.employee_id
    left join public.attendance_records ar on ar.duty_id = du.id
    where du.status in ('sent', 'seen')
      and du.starts_at + make_interval(mins => v_mins) <= now()
      and du.starts_at > now() - interval '2 hours'
      and du.ends_at > now()
    group by du.hotel_id, h.short_name, du.starts_at
  loop
    insert into public.alert_keys (key) values ('shift_check:' || r.hotel_id || ':' || extract(epoch from r.starts_at)::bigint) on conflict do nothing;
    if found then
      v_count := v_count + 1;
      perform public.notify(public.office_for_hotel(r.hotel_id), 'shift_check',
        r.short_name || ' ' || public.hhmm(r.starts_at) || ': ' || r.clocked || ' of ' || r.expected || ' in'
          || case when r.clocked = r.expected then ' ✓' else '' end,
        case when r.missing is null then 'Everyone has clocked in.' else 'Not in yet: ' || r.missing || '.' end,
        jsonb_build_object('hotel_id', r.hotel_id, 'starts_at', r.starts_at));
    end if;
  end loop;
  return v_count;
end $$;
revoke all on function public.queue_shift_checks() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('shift-checks', '*/5 * * * *', 'select public.queue_shift_checks()');
  end if;
exception when others then
  raise notice 'pg_cron not set up (%). Schedule queue_shift_checks() by hand.', sqlerrm;
end $$;
