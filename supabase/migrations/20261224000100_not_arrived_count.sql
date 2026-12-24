-- Today's "not arrived" count matches the Staff not arrived list: only duties still running.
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
      count(*) filter (where ar.clock_in_at is null and du.starts_at + make_interval(mins => g.grace) <= now() and du.ends_at > now())::integer as missing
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
