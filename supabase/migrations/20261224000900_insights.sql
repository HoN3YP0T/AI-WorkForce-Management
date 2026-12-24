-- The same answer as before, much faster for a large team: the rate is looked up once for each hotel, job and day,
-- and carried back to the people of that day without a second join (22 million comparisons for 14,000 shifts).
create or replace function public.invoice_work(p_month date, p_hotel uuid default null)
returns table (hotel_id uuid, job_role_id uuid, job text, unit text, rate_fils bigint, ot_rate_fils bigint,
  staff integer, days integer, normal_minutes bigint, ot_minutes bigint)
language sql stable security definer set search_path = '' as $$
  with by_day as (
    select ar.hotel_id as h, coalesce(hp.job_role_id, e.job_role_id) as j, ar.work_date as d, array_agg(ar.employee_id) as people,
      sum(ar.worked_minutes - coalesce(ar.overtime_minutes, 0)) as normal, sum(coalesce(ar.overtime_minutes, 0)) as ot
    from public.attendance_records ar
    join public.duties du on du.id = ar.duty_id
    join public.employees e on e.id = ar.employee_id
    left join public.hotel_posts hp on hp.id = du.post_id
    where ar.work_date between date_trunc('month', p_month)::date and public.month_end(p_month)
      and du.status in ('sent', 'seen') and coalesce(ar.worked_minutes, 0) > 0
      and (p_hotel is null or ar.hotel_id = p_hotel)
    group by 1, 2, 3
  ),
  priced as materialized (
    select b.*, r.unit, r.rate_fils, r.ot_rate_fils
    from by_day b
    left join lateral (
      select hr.unit, hr.rate_fils, hr.ot_rate_fils from public.hotel_rates hr
      where hr.job_role_id = b.j and (hr.hotel_id = b.h or hr.hotel_id is null) and hr.valid_from <= b.d
      order by (hr.hotel_id is not null) desc, hr.valid_from desc limit 1) r on true
  ),
  summed as (
    select p.h, p.j, p.unit, p.rate_fils, p.ot_rate_fils, sum(cardinality(p.people))::integer as days, sum(p.normal)::bigint as normal, sum(p.ot)::bigint as ot,
      jsonb_agg(p.people) as people
    from priced p group by 1, 2, 3, 4, 5
  )
  select s.h, s.j, jr.name, s.unit, s.rate_fils, s.ot_rate_fils,
    (select count(distinct x.id)::integer from jsonb_array_elements(s.people) d(day), jsonb_array_elements_text(d.day) x(id)), s.days, s.normal, s.ot
  from summed s join public.job_roles jr on jr.id = s.j
$$;

-- What is worth knowing on Today: how attendance goes against the last two weeks, and the few things that
-- are easy to miss in a large team (the same people late, hotels short all week, people without work, papers
-- running out, forgotten clock-outs, staff who cannot open the app, and the month in money).
-- Read only. Each part is there only for those who may see it: null means "not for you".
create function public.home_insights() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_day date := public.dubai_today();
  v_month date := date_trunc('month', public.dubai_today())::date;
  v_all boolean := public.staff_can('owner', 'hr', 'operations', 'accountant');
  v_people boolean := public.staff_can('owner', 'hr', 'operations');
  v_plans boolean := public.staff_can('owner', 'operations');
  v_money boolean := public.staff_can('owner', 'accountant');
  v_mine uuid[] := public.my_hotel_ids();
  v_grace interval := make_interval(mins => coalesce((public.rule('clock_in') ->> 'late_grace_minutes')::integer, 5));
  v_out jsonb;
  v_part jsonb;
  v_rules jsonb;
begin
  if not v_all and cardinality(v_mine) = 0 then
    raise exception 'APP_DENIED: Office staff only';
  end if;

  -- Attendance: today so far and the 14 days before. Late and never came, out of those whose shift has started.
  with du as materialized (
    select d.id, d.employee_id, d.hotel_id, d.work_date, d.starts_at, d.ends_at, ar.clock_in_at,
      (ar.clock_in_at is not null and ar.state = 'late') as late, (ar.clock_in_at is null) as gone
    from public.duties d left join public.attendance_records ar on ar.duty_id = d.id
    where d.work_date between v_day - 14 and v_day and d.status in ('sent', 'seen') and d.employee_id is not null
      and d.starts_at + v_grace <= now() and coalesce(ar.state::text, '') not in ('off', 'leave', 'sick')
      and (v_all or d.hotel_id = any (v_mine))
  ),
  per as (
    select du.employee_id, count(*)::integer as due, count(*) filter (where du.late)::integer as late, count(*) filter (where du.gone)::integer as gone,
      max(du.work_date) filter (where du.late or du.gone) as last_on
    from du where du.work_date > v_day - 14 group by 1
  ),
  often as (
    select p.*, e.full_name, e.phone, jr.name as job_role from per p join public.employees e on e.id = p.employee_id join public.job_roles jr on jr.id = e.job_role_id
    where p.late + p.gone >= 3 and e.status = 'active'
  ),
  hot as (
    select du.hotel_id, count(*)::integer as due, count(*) filter (where du.late)::integer as late, count(*) filter (where du.gone)::integer as gone
    from du where du.work_date > v_day - 7 group by 1
  )
  select jsonb_build_object(
    'at', now(), 'date', v_day,
    'days', (select jsonb_agg(jsonb_build_object('date', g.d, 'due', coalesce(x.due, 0), 'late', coalesce(x.late, 0), 'gone', coalesce(x.gone, 0)) order by g.d)
      from (select v_day - n as d from generate_series(0, 14) n) g
      left join (select du.work_date, count(*) as due, count(*) filter (where du.late) as late, count(*) filter (where du.gone) as gone from du group by 1) x on x.work_date = g.d),
    'late_hotels', (select coalesce(jsonb_agg(to_jsonb(y) order by y.rate desc, y.hotel_short), '[]') from (
      select hot.hotel_id, h.short_name as hotel_short, hot.due, hot.late, hot.gone, round((hot.late + hot.gone) * 100.0 / hot.due, 1) as rate
      from hot join public.hotels h on h.id = hot.hotel_id where hot.late + hot.gone >= 3 order by 6 desc, 2 limit 3) y),
    'often', jsonb_build_object('count', (select count(*) from often),
      'people', (select coalesce(jsonb_agg(jsonb_build_object('employee_id', o.employee_id, 'full_name', o.full_name, 'phone', o.phone, 'job_role', o.job_role,
          'late', o.late, 'gone', o.gone, 'last_on', o.last_on) order by o.gone + o.late desc, o.gone desc, o.last_on desc, o.full_name), '[]')
        from (select * from often order by gone + late desc, gone desc, last_on desc, full_name limit 200) o)),
    'steady', jsonb_build_object('of', (select count(*) from per where due >= 8), 'ids', (select coalesce(jsonb_agg(p.employee_id), '[]')
      from per p join public.employees e on e.id = p.employee_id where p.due >= 8 and p.late + p.gone = 0 and e.status = 'active'))
  ) into v_out;

  -- Empty places in the next 7 days, by hotel.
  if v_plans or not v_all then
    with op as materialized (select * from public.open_posts(v_day, v_day + 6) p where p.missing > 0 and p.starts_at > now()),
    h as (
      select op.hotel_id, op.hotel_short, sum(op.missing)::integer as missing, count(distinct op.work_date)::integer as days,
        (select y.job_role from op y where y.hotel_id = op.hotel_id group by y.job_role order by sum(y.missing) desc, y.job_role limit 1) as job_role
      from op group by 1, 2
    )
    select jsonb_build_object('missing', (select coalesce(sum(h.missing), 0) from h), 'hotels', (select count(*) from h),
      'most', (select coalesce(jsonb_agg(to_jsonb(t) order by t.missing desc, t.hotel_short), '[]') from (select * from h order by h.missing desc, h.hotel_short limit 5) t),
      'free_tomorrow', case when v_plans then (select count(*) from public.free_staff(v_day + 1)) end)
    into v_part;
    v_out := v_out || jsonb_build_object('short', v_part);
  end if;

  if v_people then
    -- No shift in the last 7 days, not on leave, papers in order: people who could be working.
    with paper as (
      select x.employee_id, min(x.expires_on) as first_end from (
        select distinct on (d.employee_id, d.doc_type) d.employee_id, d.expires_on from public.documents d
        where d.doc_type in ('passport', 'visa_work_permit', 'emirates_id', 'medical_insurance', 'health_card')
        order by d.employee_id, d.doc_type, d.expires_on desc) x group by 1
    ),
    idle as (
      select e.id, e.full_name, e.phone, jr.name as job_role,
        (select max(du.work_date) from public.duties du where du.employee_id = e.id and du.status in ('sent', 'seen') and du.work_date < v_day) as last_on,
        (select min(du.work_date) from public.duties du where du.employee_id = e.id and du.status <> 'cancelled' and du.work_date > v_day) as next_on
      from public.employees e join public.job_roles jr on jr.id = e.job_role_id left join paper on paper.employee_id = e.id
      where e.status = 'active' and e.joined_on <= v_day - 7 and coalesce(paper.first_end, v_day) >= v_day
        and not exists (select 1 from public.duties du where du.employee_id = e.id and du.status in ('sent', 'seen') and du.work_date between v_day - 6 and v_day)
        and not exists (select 1 from public.leave_requests l where l.employee_id = e.id and l.status = 'approved' and l.start_date <= v_day and l.end_date >= v_day - 6)
    )
    select jsonb_build_object('count', count(*), 'planned', count(i.next_on),
      'pay_fils', case when v_money then coalesce(sum((select (pt.basic_fils + pt.allowances_fils) * 7 / 30 from public.employee_pay_terms pt
        where pt.employee_id = i.id and pt.valid_from <= v_day and (pt.valid_to is null or pt.valid_to >= v_day) order by pt.valid_from desc limit 1)), 0) end,
      'people', coalesce(jsonb_agg(jsonb_build_object('employee_id', i.id, 'full_name', i.full_name, 'phone', i.phone, 'job_role', i.job_role, 'last_on', i.last_on, 'next_on', i.next_on)
        order by i.next_on nulls first, i.last_on nulls first, i.full_name), '[]'))
    into v_part from idle i;
    v_out := v_out || jsonb_build_object('idle', v_part);

    -- Papers that have run out or run out in the next 30 days, one line for each person: the first one to end.
    with doc as (
      select distinct on (d.employee_id, d.doc_type) d.employee_id, d.doc_type, d.expires_on from public.documents d
      where d.doc_type in ('passport', 'visa_work_permit', 'emirates_id', 'medical_insurance', 'health_card')
      order by d.employee_id, d.doc_type, d.expires_on desc
    ),
    first_end as (
      select distinct on (doc.employee_id) doc.employee_id, doc.doc_type, doc.expires_on, e.full_name, e.phone, jr.name as job_role,
        (select count(*) from public.duties du where du.employee_id = doc.employee_id and du.status <> 'cancelled' and du.work_date > greatest(doc.expires_on, v_day - 1))::integer as duties
      from doc join public.employees e on e.id = doc.employee_id and e.status = 'active' join public.job_roles jr on jr.id = e.job_role_id
      where doc.expires_on <= v_day + 30 order by doc.employee_id, doc.expires_on
    )
    select jsonb_build_object('over', count(*) filter (where f.expires_on < v_day), 'week', count(*) filter (where f.expires_on between v_day and v_day + 7),
      'month', count(*) filter (where f.expires_on >= v_day), 'planned', count(*) filter (where f.duties > 0),
      'people', coalesce(jsonb_agg(jsonb_build_object('employee_id', f.employee_id, 'full_name', f.full_name, 'phone', f.phone, 'job_role', f.job_role,
        'doc_type', f.doc_type, 'expires_on', f.expires_on, 'duties', f.duties) order by f.expires_on, f.full_name) filter (where f.expires_on <= v_day + 7), '[]'))
    into v_part from first_end f;
    v_out := v_out || jsonb_build_object('papers', v_part);

    -- Staff without a login do not see their duties and get no alerts.
    select jsonb_build_object('count', count(*), 'people', coalesce(jsonb_agg(jsonb_build_object('employee_id', x.id, 'full_name', x.full_name, 'phone', x.phone, 'job_role', x.job_role,
        'email', x.email, 'next_on', x.next_on) order by x.next_on nulls last, x.full_name), '[]'))
    into v_part from (
      select e.id, e.full_name, e.phone, e.email, jr.name as job_role,
        (select min(du.work_date) from public.duties du where du.employee_id = e.id and du.status in ('sent', 'seen') and du.work_date >= v_day) as next_on
      from public.employees e join public.job_roles jr on jr.id = e.job_role_id
      where e.status = 'active' and not exists (select 1 from public.profiles p where p.employee_id = e.id)) x;
    v_out := v_out || jsonb_build_object('no_login', v_part);
  end if;

  -- Shifts of the last 7 days with a clock-in and no clock-out: their hours are missing until someone says when they ended.
  if v_plans then
    select jsonb_build_object('count', count(*), 'people', coalesce(jsonb_agg(jsonb_build_object('duty_id', x.id, 'employee_id', x.employee_id, 'full_name', x.full_name, 'phone', x.phone,
        'job_role', x.job_role, 'hotel_short', x.short_name, 'work_date', x.work_date, 'ends_at', x.ends_at) order by x.work_date desc, x.full_name), '[]'))
    into v_part from (
      select du.id, du.employee_id, e.full_name, e.phone, jr.name as job_role, h.short_name, du.work_date, du.ends_at
      from public.duties du join public.attendance_records ar on ar.duty_id = du.id
      join public.employees e on e.id = du.employee_id join public.job_roles jr on jr.id = e.job_role_id join public.hotels h on h.id = du.hotel_id
      where du.status in ('sent', 'seen') and du.work_date between v_day - 7 and v_day and du.ends_at < now() - interval '1 hour'
        and ar.clock_in_at is not null and ar.clock_out_at is null
        and not exists (select 1 from public.attendance_signoffs s where s.hotel_id = du.hotel_id and du.work_date between s.from_date and s.to_date)) x;
    v_out := v_out || jsonb_build_object('no_out', v_part);
  end if;

  -- The month so far: what the hours come to on invoices, and salaries for the days that have passed (an estimate).
  if v_money then
    v_rules := public.pay_rules_for(v_month);
    select jsonb_build_object('month', v_month, 'days', extract(day from v_day)::integer,
      'bill_fils', (select coalesce(sum(l.net_fils), 0) from public.invoice_draft_lines(v_month) l),
      'pay_fils', (
        select coalesce(sum(((t.basic_fils + t.allowances_fils)::numeric * (least(v_day, coalesce(e.left_on, v_day)) - greatest(v_month, e.joined_on) + 1) / extract(day from public.month_end(v_month)))
            + t.basic_fils::numeric / ((v_rules ->> 'hourly_days')::numeric * (v_rules ->> 'hourly_hours')::numeric) * coalesce(o.ot, 0) / 60 * (100 + (v_rules ->> 'ot_day_pct')::numeric) / 100), 0)::bigint
        from public.employees e
        join lateral (select pt.basic_fils, pt.allowances_fils from public.employee_pay_terms pt
          where pt.employee_id = e.id and pt.valid_from <= v_day and (pt.valid_to is null or pt.valid_to >= v_month) order by pt.valid_from desc limit 1) t on true
        left join (select ar.employee_id, sum(ar.overtime_minutes) as ot from public.attendance_records ar where ar.work_date between v_month and v_day group by 1) o on o.employee_id = e.id
        where e.joined_on <= v_day and coalesce(e.left_on, v_day) >= v_month),
      'worked_minutes', coalesce(sum(ar.worked_minutes), 0), 'ot_minutes', coalesce(sum(ar.overtime_minutes), 0))
    into v_part from public.attendance_records ar where ar.work_date between v_month and v_day;
    v_out := v_out || jsonb_build_object('money', v_part);
  end if;
  return v_out;
end $$;
revoke all on function public.home_insights() from public, anon;
grant execute on function public.home_insights() to authenticated;
