-- Pick any staff and give them all the same duty: one hotel, one shift, one or more days.
-- Also "free on this day" for the staff list, so the office can pick from people who can work.

-- For each person and day: give the duty, or say why not. p_check does the same work and then undoes it, so the
-- office sees the exact result before anything is saved. The duty rules are the ones every duty goes through (guard_duty).
--   p_work    {"shift": id} or {"start": "18:00", "end": "02:00", "break": 60}, and optional area, pickup_time, pickup_place, uniform
--   p_move    people who already have a duty that day are moved to this one, if it has not started
--   p_reason  the owner's written reason for going over a planning limit (never over a hard rule)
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
              and d between hp.valid_from and coalesce(hp.valid_to, 'infinity'::date) and extract(isodow from d)::smallint = any (hp.weekdays)
            order by (select count(*) from public.duties f where f.post_id = hp.id and f.work_date = d and f.status <> 'cancelled' and f.employee_id is not null) >= hp.count_needed,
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

------------------------------------------------------------------------------
-- Staff list: only people who are free on a day: no duty, no approved leave, papers valid, and a normal
-- day's work still fits in their week (hours, and a day off)
------------------------------------------------------------------------------
create function public.free_staff(p_day date) returns table (id uuid)
language sql stable security definer set search_path = '' as $$
  select e.id
  from public.employees e
  cross join (select coalesce(public.rule('normal_hours', p_day), '{"day": 8, "week": 48}') as v) h
  where public.staff_can('owner', 'hr', 'operations', 'accountant') and e.status = 'active'
    and not exists (select 1 from public.duties du where du.employee_id = e.id and du.status <> 'cancelled' and du.work_date = p_day)
    and not exists (select 1 from public.leave_requests lr where lr.employee_id = e.id and lr.status = 'approved' and p_day between lr.start_date and lr.end_date)
    and not exists (select 1 from (select distinct on (d.doc_type) d.expires_on from public.documents d
      where d.employee_id = e.id and d.doc_type in ('passport', 'visa_work_permit', 'emirates_id', 'medical_insurance', 'health_card')
      order by d.doc_type, d.expires_on desc) x where x.expires_on < p_day)
    and (select count(distinct du.work_date) < 6 and coalesce(sum(public.work_minutes(du.starts_at, du.ends_at, du.break_minutes)), 0)
           <= ((h.v ->> 'week')::integer - (h.v ->> 'day')::integer) * 60
         from public.duties du where du.employee_id = e.id and du.status <> 'cancelled'
           and du.work_date between date_trunc('week', p_day)::date and date_trunc('week', p_day)::date + 6)
$$;

drop function public.staff_page(text, text, uuid, uuid, integer, integer);
drop function public.staff_ids(text, text, uuid, uuid);

create function public.staff_ids(p_search text default null, p_status text default 'active', p_job uuid default null, p_hotel uuid default null, p_free date default null)
returns uuid[]
language sql stable security invoker set search_path = '' as $$
  select coalesce(array_agg(e.id order by e.staff_no), '{}') from public.employees e
  where (p_status = 'all' or e.status::text = p_status)
    and (p_job is null or e.job_role_id = p_job)
    and (p_hotel is null or exists (
      select 1 from public.duties du where du.employee_id = e.id and du.hotel_id = p_hotel and du.status <> 'cancelled'
        and du.work_date between date_trunc('week', public.dubai_today())::date and date_trunc('week', public.dubai_today())::date + 6))
    and (p_free is null or e.id in (select f.id from public.free_staff(p_free) f))
    and not exists (
      select 1 from regexp_split_to_table(lower(trim(coalesce(p_search, ''))), '\s+') w(word)
      where w.word <> '' and position(w.word in lower(e.full_name || ' ' || e.staff_no || ' ' || e.phone || ' ' || replace(e.phone, ' ', '') || ' ' || coalesce(e.email, ''))) = 0)
$$;

create function public.staff_page(p_search text default null, p_status text default 'active', p_job uuid default null,
  p_hotel uuid default null, p_limit integer default 50, p_offset integer default 0, p_free date default null)
returns jsonb
language sql stable security invoker set search_path = '' as $$
  with ids as materialized (select public.staff_ids(p_search, p_status, p_job, p_hotel, p_free) as all_ids),
  page as (
    select u.id, u.n from ids, unnest(ids.all_ids) with ordinality u(id, n)
    order by u.n limit least(greatest(p_limit, 1), 200) offset greatest(p_offset, 0)
  )
  select jsonb_build_object('total', (select cardinality(all_ids) from ids),
    'rows', coalesce((select jsonb_agg(to_jsonb(e) || jsonb_build_object('job_roles', jsonb_build_object('name', jr.name)) order by page.n)
      from page join public.employees e on e.id = page.id join public.job_roles jr on jr.id = e.job_role_id), '[]'))
$$;

do $$
declare f text;
begin
  foreach f in array array['public.give_duties(uuid[], uuid, date[], jsonb, boolean, boolean, text, boolean)',
    'public.free_staff(date)', 'public.staff_ids(text, text, uuid, uuid, date)', 'public.staff_page(text, text, uuid, uuid, integer, integer, date)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
alter function public.give_duties(uuid[], uuid, date[], jsonb, boolean, boolean, text, boolean) set statement_timeout = '60s';
