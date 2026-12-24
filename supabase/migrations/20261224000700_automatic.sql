-- The automatic part: the program does the repeated work by the owner's rules, for every hotel,
-- and lists what it did. Every automatic step can be turned off.

------------------------------------------------------------------------------
-- Settings, and the list of what was done
------------------------------------------------------------------------------
create table public.auto_settings (
  key text primary key check (key in ('ask_missing', 'offer_cover', 'requests', 'next_week')),
  active boolean not null default false,
  value jsonb not null,
  updated_by uuid references public.profiles (id),
  updated_at timestamptz not null default now()
);
insert into public.auto_settings (key, active, value) values
  ('ask_missing', true, '{"after_minutes": 10}'),
  ('offer_cover', false, '{"after_minutes": 25, "people": 5}'),
  ('requests', false, '{"leave_days": 3, "advance_fils": 50000, "swap": true, "time_fix_minutes": 30}'),
  ('next_week', true, '{"weekday": 4, "hour": 10}');

create table public.auto_log (
  id uuid primary key default gen_random_uuid(),
  kind text not null,
  title text not null,
  count integer not null default 0,
  detail jsonb not null default '[]',
  created_at timestamptz not null default now()
);
create index auto_log_time_idx on public.auto_log (created_at desc);

create table public.duty_asks (
  duty_id uuid primary key references public.duties (id) on delete cascade,
  asked_at timestamptz not null default now()
);

-- A shift offered to a few free people. The first to say yes gets it.
create table public.duty_offers (
  id uuid primary key default gen_random_uuid(),
  duty_id uuid not null references public.duties (id) on delete cascade,
  employee_id uuid not null references public.employees (id),
  answer text not null default 'waiting' check (answer in ('waiting', 'yes', 'no')),
  offered_at timestamptz not null default now(),
  answered_at timestamptz,
  unique (duty_id, employee_id)
);
create index duty_offers_employee_idx on public.duty_offers (employee_id, answer);

-- A new visa, ID or card sent by the staff member. The office only confirms it.
create table public.document_updates (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id),
  doc_type public.doc_type not null,
  number text check (length(number) <= 60),
  expires_on date not null,
  file_path text not null,
  status public.request_status not null default 'pending',
  note text check (length(note) <= 300),
  decided_by uuid references public.profiles (id),
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create index document_updates_status_idx on public.document_updates (status, created_at);

do $$
declare t text;
begin
  foreach t in array array['auto_settings', 'auto_log', 'duty_asks', 'duty_offers', 'document_updates'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete, truncate on public.%I from authenticated', t);
  end loop;
  foreach t in array array['auto_settings', 'duty_offers', 'document_updates'] loop
    execute format('create trigger audit_%1$s after insert or update or delete on public.%1$I for each row execute function public.write_audit()', t);
  end loop;
end $$;
create policy auto_settings_read on public.auto_settings for select to authenticated using (public.staff_can('owner', 'hr', 'operations', 'accountant'));
create policy auto_log_read on public.auto_log for select to authenticated using (public.staff_can('owner', 'operations'));
create policy duty_asks_read on public.duty_asks for select to authenticated
  using (public.staff_can('owner', 'hr', 'operations') or exists (select 1 from public.duties du where du.id = duty_id and du.employee_id = public.my_employee_id()));
create policy duty_offers_read on public.duty_offers for select to authenticated using (employee_id = public.my_employee_id() or public.staff_can('owner', 'hr', 'operations'));
create policy document_updates_read on public.document_updates for select to authenticated using (employee_id = public.my_employee_id() or public.staff_can('owner', 'hr', 'operations'));
-- Staff may add a file only to their own "new" folder; they cannot change or delete it.
create policy staff_docs_send on storage.objects for insert to authenticated
  with check (bucket_id = 'staff-documents' and (storage.foldername(name))[1] = public.my_employee_id()::text and (storage.foldername(name))[2] = 'new');

create or replace function public.save_auto_setting(p_key text, p_active boolean, p_value jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.auto_settings%rowtype; n numeric; k text;
begin
  if not public.staff_can('owner') then raise exception 'APP_DENIED: Only the owner can change the automatic part'; end if;
  select * into v from public.auto_settings where key = p_key;
  if not found then raise exception 'APP_AUTO: Unknown setting'; end if;
  for k in select jsonb_object_keys(p_value) loop
    if not v.value ? k then raise exception 'APP_AUTO: Unknown setting'; end if;
    if jsonb_typeof(p_value -> k) <> jsonb_typeof(v.value -> k) then raise exception 'APP_AUTO: Check the numbers'; end if;
    if jsonb_typeof(p_value -> k) = 'number' then
      n := (p_value ->> k)::numeric;
      if n <> trunc(n) or n < 0 or (k = 'after_minutes' and n not between 5 and 240) or (k = 'people' and n not between 1 and 20) or (k = 'leave_days' and n > 30)
        or (k = 'time_fix_minutes' and n > 120) or (k = 'weekday' and n not between 1 and 7) or (k = 'hour' and n not between 0 and 23) then
        raise exception 'APP_AUTO: Check the numbers';
      end if;
    end if;
  end loop;
  update public.auto_settings set active = p_active, value = v.value || p_value, updated_by = auth.uid(), updated_at = now() where key = p_key;
end $$;

------------------------------------------------------------------------------
-- Working in the owner's name, marked as automatic
------------------------------------------------------------------------------
alter table public.audit_log add column by_auto boolean not null default false;
create or replace function public.write_audit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.audit_log (table_name, row_id, action, old_row, new_row, actor, by_auto)
  values (
    tg_table_name,
    coalesce((to_jsonb(new) ->> 'id'), (to_jsonb(old) ->> 'id'), to_jsonb(new) ->> 'key', to_jsonb(new) ->> 'duty_id', to_jsonb(old) ->> 'duty_id',
             concat_ws(':', to_jsonb(new) ->> 'employee_id', to_jsonb(new) ->> 'skill_id')),
    tg_op,
    case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end,
    case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end,
    auth.uid(), coalesce(auth.jwt() ->> 'auto', '') = 'true'
  );
  return coalesce(new, old);
end $$;

-- Until the end of the transaction, or until the claims it returns are put back.
create or replace function public.work_as_owner() returns text
language plpgsql security definer set search_path = '' as $$
declare v_old text := coalesce(current_setting('request.jwt.claims', true), ''); v_owner uuid;
begin
  select id into v_owner from public.profiles where role = 'owner' and active order by created_at limit 1;
  if v_owner is null then raise exception 'APP_AUTO: There is no owner login yet'; end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_owner, 'role', 'authenticated', 'aal', 'aal2', 'auto', 'true')::text, true);
  return v_old;
end $$;

------------------------------------------------------------------------------
-- 1. Ask people who have not come
------------------------------------------------------------------------------
create or replace function public.ask_missing(p_after integer default 0) returns integer
language plpgsql security definer set search_path = '' as $$
declare r record; v_names jsonb := '[]'; n integer := 0;
begin
  if not public.staff_can('owner', 'operations') then raise exception 'APP_DENIED: Only the owner or operations can ask staff'; end if;
  for r in
    select du.id, du.employee_id, du.starts_at, e.full_name, h.short_name from public.duties du
    join public.employees e on e.id = du.employee_id join public.hotels h on h.id = du.hotel_id
    left join public.attendance_records ar on ar.duty_id = du.id
    where du.status in ('sent', 'seen') and ar.clock_in_at is null and du.starts_at + make_interval(mins => p_after) <= now() and du.ends_at > now()
      and not exists (select 1 from public.duty_reports x where x.duty_id = du.id)
      and not exists (select 1 from public.duties c where c.covers_duty = du.id and c.status <> 'cancelled')
    order by du.starts_at, e.full_name
  loop
    insert into public.duty_asks (duty_id) values (r.id) on conflict do nothing;
    continue when not found;
    perform public.notify(public.employee_login(r.employee_id), 'are_you_coming', 'Are you coming today?',
      'Your shift started at ' || public.hhmm(r.starts_at) || '. Clock in, or tell us if you are late or cannot come.', jsonb_build_object('duty_id', r.id));
    v_names := v_names || jsonb_build_object('name', r.full_name, 'employee_id', r.employee_id, 'note', r.short_name || ', ' || public.hhmm(r.starts_at));
    n := n + 1;
  end loop;
  if n > 0 then insert into public.auto_log (kind, title, count, detail) values ('ask_missing', 'Asked who is coming', n, v_names); end if;
  return n;
end $$;

------------------------------------------------------------------------------
-- 2. Offer the shift of someone who does not come
------------------------------------------------------------------------------
create or replace function public.offer_cover(p_duty uuid, p_people integer default 5) returns integer
language plpgsql security definer set search_path = '' as $$
declare du public.duties%rowtype; v_emp uuid[]; v_short text;
begin
  if not public.staff_can('owner', 'operations') then raise exception 'APP_DENIED: Only the owner or operations can offer shifts'; end if;
  select * into du from public.duties where id = p_duty for update;
  if not found or du.status not in ('sent', 'seen') or du.ends_at <= now() + interval '30 minutes' then raise exception 'APP_DUTY: This shift cannot be offered'; end if;
  if exists (select 1 from public.duties c where c.covers_duty = p_duty and c.status <> 'cancelled') then raise exception 'APP_DUTY: Someone is already covering this duty'; end if;
  select array_agg(c.employee_id) into v_emp from (
    select o.employee_id from public.cover_options(p_duty, greatest(du.starts_at, now()), 40) o
    join public.profiles p on p.employee_id = o.employee_id and p.active
    where not exists (select 1 from public.duty_offers f where f.employee_id = o.employee_id and (f.duty_id = p_duty or (f.answer = 'waiting' and f.offered_at > now() - interval '1 hour')))
    limit least(greatest(p_people, 1), 20)) c;
  if v_emp is null then return 0; end if;
  insert into public.duty_offers (duty_id, employee_id) select p_duty, unnest(v_emp);
  select short_name into v_short from public.hotels where id = du.hotel_id;
  perform public.notify(array(select id from public.profiles where employee_id = any (v_emp) and active), 'cover_offer',
    case when (du.starts_at at time zone 'Asia/Dubai')::date > public.dubai_today() then 'Can you work tomorrow?' else 'Can you work today?' end,
    v_short || ', until ' || public.hhmm(du.ends_at) || '. The first to say yes gets the shift.', jsonb_build_object('duty_id', p_duty));
  return cardinality(v_emp);
end $$;

create or replace function public.my_cover_offers()
returns table (id uuid, hotel text, address text, job text, starts_at timestamptz, ends_at timestamptz, offered_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select o.id, h.name, h.address, du.department, greatest(du.starts_at, now()), du.ends_at, o.offered_at
  from public.duty_offers o join public.duties du on du.id = o.duty_id join public.hotels h on h.id = du.hotel_id
  left join public.attendance_records ar on ar.duty_id = du.id
  where o.employee_id = public.my_employee_id() and o.answer = 'waiting' and du.status in ('sent', 'seen') and du.ends_at > now() + interval '30 minutes'
    and ar.clock_in_at is null and not exists (select 1 from public.duties c where c.covers_duty = du.id and c.status <> 'cancelled')
  order by du.starts_at
$$;

create or replace function public.answer_cover_offer(p_id uuid, p_yes boolean) returns uuid
language plpgsql security definer set search_path = '' as $$
declare o public.duty_offers%rowtype; du public.duties%rowtype; v_old text; v_new uuid; v_name text; v_missing text;
begin
  select * into o from public.duty_offers where id = p_id and employee_id = public.my_employee_id() and answer = 'waiting';
  if not found then raise exception 'APP_DUTY: This offer is closed'; end if;
  if not p_yes then
    update public.duty_offers set answer = 'no', answered_at = now() where id = p_id;
    return null;
  end if;
  select * into du from public.duties where id = o.duty_id for update;
  if du.status not in ('sent', 'seen') or exists (select 1 from public.duties c where c.covers_duty = du.id and c.status <> 'cancelled')
    or exists (select 1 from public.attendance_records ar where ar.duty_id = du.id and ar.clock_in_at is not null) then
    raise exception 'APP_DUTY: Someone else already has this shift. Thank you.';
  end if;
  update public.duty_offers set answer = 'yes', answered_at = now() where id = p_id;
  v_old := public.work_as_owner();
  -- cover_duty checks every duty rule again: something may have changed since the offer.
  begin
    v_new := public.cover_duty(du.id, o.employee_id, date_trunc('minute', now()));
  exception when others then
    raise exception 'APP_DUTY: You can no longer take this shift. The office can help you.';
  end;
  update public.duties set status = 'seen', seen_at = now() where id = v_new;
  select full_name into v_name from public.employees where id = o.employee_id;
  select full_name into v_missing from public.employees where id = du.employee_id;
  insert into public.auto_log (kind, title, count, detail) values ('cover', v_name || ' took the shift of ' || v_missing, 1,
    jsonb_build_array(jsonb_build_object('name', v_name, 'employee_id', o.employee_id, 'note', 'Covers ' || v_missing || ' until ' || public.hhmm(du.ends_at))));
  perform public.notify(public.office_for_hotel(du.hotel_id), 'cover_found', v_name || ' is coming', 'Covers ' || v_missing || ' until ' || public.hhmm(du.ends_at) || '.', jsonb_build_object('duty_id', v_new));
  perform set_config('request.jwt.claims', v_old, true);
  return v_new;
end $$;

------------------------------------------------------------------------------
-- 3. Requests inside the owner's rules
------------------------------------------------------------------------------
-- The same facts the office sees before pressing Approve, plus the owner's own limits.
create or replace function public.auto_request_ok(p_kind text, e jsonb, p_amount bigint, v jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(case p_kind
    when 'leave' then (e ->> 'problem') is null and (e ->> 'days')::numeric <= (v ->> 'leave_days')::numeric
      and not exists (select 1 from jsonb_array_elements(e -> 'duties') d where (d ->> 'short_after')::integer > 0)
      and (e ->> 'leave_type' <> 'sick' or (e ->> 'has_attachment')::boolean)
    when 'advance' then (e ->> 'ok')::boolean and p_amount <= (v ->> 'advance_fils')::bigint
    when 'swap' then (v ->> 'swap')::boolean and (e ->> 'duty_still_theirs')::boolean and jsonb_array_length(e -> 'problems') = 0
    when 'attendance' then not (e ->> 'signed_off')::boolean and abs(extract(epoch from ((e ->> 'wanted_at')::timestamptz
        - (e ->> case when e ->> 'field' = 'clock_in_at' then 'starts_at' else 'ends_at' end)::timestamptz))) <= (v ->> 'time_fix_minutes')::integer * 60
    else false end, false)
$$;

create or replace function public.auto_requests() returns integer
language plpgsql security definer set search_path = '' as $$
declare v jsonb; r record; n integer := 0; v_items jsonb := '[]';
begin
  if not public.staff_can('owner') then raise exception 'APP_DENIED: Only the owner can run this'; end if;
  select value into v from public.auto_settings where key = 'requests';
  for r in select w.kind, w.id, w.employee_id, w.full_name, w.amount_fils from public.requests_waiting() w loop
    -- Read the effect again: an answer a moment ago can change what the next one does.
    continue when not public.auto_request_ok(r.kind, public.request_effect(r.kind, r.id), r.amount_fils, v);
    begin
      perform public.decide_request(r.kind, r.id, true);
      n := n + 1;
      v_items := v_items || jsonb_build_object('name', r.full_name, 'employee_id', r.employee_id, 'note',
        case r.kind when 'leave' then 'Leave' when 'advance' then 'Advance, AED ' || to_char(r.amount_fils / 100, 'FM999,999') when 'swap' then 'Swap' else 'Clock time' end);
    exception when others then null;  -- stays on the list for the office
    end;
  end loop;
  if n > 0 then insert into public.auto_log (kind, title, count, detail) values ('requests', 'Approved by your rules', n, v_items); end if;
  return n;
end $$;

------------------------------------------------------------------------------
-- 4. Next week's roster, ready to check
------------------------------------------------------------------------------
create or replace function public.prepare_week(p_week_start date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_week date := date_trunc('week', p_week_start)::date; c jsonb; p jsonb; a jsonb; v_empty integer; v_drafts integer;
begin
  if not public.staff_can('owner', 'operations') then raise exception 'APP_DENIED: Only the owner or operations can change the roster'; end if;
  if v_week <= public.dubai_today() - 7 then raise exception 'APP_FILL: This week is over'; end if;
  c := public.copy_last_week_all(v_week);
  p := public.auto_fill_plan(greatest(v_week, public.dubai_today()), v_week + 6);
  a := case when jsonb_array_length(p -> 'items') > 0 then public.auto_fill_apply(p -> 'items', false) else '{"done": 0}' end;
  select coalesce(sum(missing), 0) into v_empty from public.open_posts(v_week, v_week + 6);
  select count(*) into v_drafts from public.duties where status = 'draft' and employee_id is not null and work_date between v_week and v_week + 6;
  insert into public.auto_log (kind, title, count, detail) values ('next_week', 'Roster ready for ' || to_char(v_week, 'FMDD Mon') || ' to ' || to_char(v_week + 6, 'FMDD Mon'), v_drafts,
    jsonb_build_array(jsonb_build_object('week', v_week, 'copied', c -> 'copied', 'filled', a -> 'done', 'empty', v_empty)));
  return jsonb_build_object('week_start', v_week, 'copied', c -> 'copied', 'skipped', jsonb_array_length(c -> 'skipped'), 'filled', a -> 'done', 'empty', v_empty, 'drafts', v_drafts);
end $$;

------------------------------------------------------------------------------
-- The runner: every 5 minutes, only the parts that are turned on
------------------------------------------------------------------------------
create or replace function public.auto_run() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s record; d record; n integer; v_out jsonb := '{}'; v_old text; v_local timestamp := now() at time zone 'Asia/Dubai'; v_week date := date_trunc('week', public.dubai_today())::date + 7; q jsonb; v_names jsonb;
begin
  v_old := public.work_as_owner();
  for s in select * from public.auto_settings where active order by key loop
    begin
      if s.key = 'ask_missing' then
        v_out := v_out || jsonb_build_object(s.key, public.ask_missing((s.value ->> 'after_minutes')::integer));
      elsif s.key = 'requests' then
        v_out := v_out || jsonb_build_object(s.key, public.auto_requests());
      elsif s.key = 'offer_cover' then
        n := 0; v_names := '[]';
        for d in
          select du.id, du.employee_id, e.full_name from public.duties du join public.employees e on e.id = du.employee_id
          left join public.attendance_records ar on ar.duty_id = du.id left join public.duty_reports r on r.duty_id = du.id
          where du.status in ('sent', 'seen') and ar.clock_in_at is null and du.ends_at > now() + interval '2 hours'
            and (r.kind = 'cannot_come' and du.starts_at < now() + interval '24 hours'
              or r.kind is null and du.starts_at + make_interval(mins => (s.value ->> 'after_minutes')::integer) <= now())
            and not exists (select 1 from public.duties c where c.covers_duty = du.id and c.status <> 'cancelled')
            and not exists (select 1 from public.duty_offers o where o.duty_id = du.id)
          order by du.starts_at limit 40
        loop
          if public.offer_cover(d.id, (s.value ->> 'people')::integer) > 0 then
            n := n + 1; v_names := v_names || jsonb_build_object('name', d.full_name, 'employee_id', d.employee_id, 'note', 'Shift offered to free staff');
          end if;
        end loop;
        if n > 0 then insert into public.auto_log (kind, title, count, detail) values ('offer_cover', 'Offered shifts that need cover', n, v_names); end if;
        v_out := v_out || jsonb_build_object(s.key, n);
      elsif s.key = 'next_week' and extract(isodow from v_local) = (s.value ->> 'weekday')::integer and extract(hour from v_local) >= (s.value ->> 'hour')::integer then
        insert into public.alert_keys (key) values ('next_week:' || v_week) on conflict do nothing;
        if found then
          q := public.prepare_week(v_week);
          perform public.notify(array(select id from public.profiles where role in ('owner', 'operations') and active), 'next_week', 'Next week''s roster is ready',
            (q ->> 'drafts') || ' duties are planned and ' || (q ->> 'empty') || ' places are still empty. Check it and send it.', jsonb_build_object('week_start', v_week));
          v_out := v_out || jsonb_build_object(s.key, q);
        end if;
      end if;
    exception when others then v_out := v_out || jsonb_build_object(s.key, sqlerrm);
    end;
  end loop;
  perform set_config('request.jwt.claims', v_old, true);
  return v_out;
end $$;

-- What was done today, and how the parts are set. One call for the Today screens.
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
      'empty', (select coalesce(sum(op.missing), 0) from public.open_posts(v_week, v_week + 6) op)));
end $$;

------------------------------------------------------------------------------
-- 5. New papers sent by staff
------------------------------------------------------------------------------
create or replace function public.send_document(p_type public.doc_type, p_expires date, p_number text, p_path text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_emp uuid := public.my_employee_id(); v_id uuid; v_name text;
begin
  if v_emp is null then raise exception 'APP_DENIED: Staff only'; end if;
  if p_expires is null or p_expires <= public.dubai_today() then raise exception 'APP_REQUEST: Check the date. This paper has already run out.'; end if;
  if p_path not like v_emp || '/new/%' or not exists (select 1 from storage.objects o where o.bucket_id = 'staff-documents' and o.name = p_path) then
    raise exception 'APP_REQUEST: Add a photo of the paper first';
  end if;
  if exists (select 1 from public.document_updates where employee_id = v_emp and doc_type = p_type and status = 'pending') then
    raise exception 'APP_REQUEST: You have already sent this one. The office is checking it.';
  end if;
  insert into public.document_updates (employee_id, doc_type, expires_on, number, file_path) values (v_emp, p_type, p_expires, nullif(trim(p_number), ''), p_path) returning id into v_id;
  select full_name into v_name from public.employees where id = v_emp;
  perform public.notify(array(select id from public.profiles where role in ('owner', 'hr') and active), 'document_update', v_name || ' sent a new ' || lower(replace(p_type::text, '_', ' ')),
    'Runs out on ' || to_char(p_expires, 'FMDD Mon YYYY') || '. Check it and confirm.', jsonb_build_object('employee_id', v_emp, 'update_id', v_id));
  return v_id;
end $$;

create or replace function public.document_updates_waiting()
returns table (id uuid, employee_id uuid, full_name text, staff_no integer, doc_type public.doc_type, number text, expires_on date, old_expires_on date, file_path text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select u.id, u.employee_id, e.full_name, e.staff_no, u.doc_type, u.number, u.expires_on,
    (select max(d.expires_on) from public.documents d where d.employee_id = u.employee_id and d.doc_type = u.doc_type), u.file_path, u.created_at
  from public.document_updates u join public.employees e on e.id = u.employee_id
  where u.status = 'pending' and public.staff_can('owner', 'hr') order by u.created_at
$$;

-- The office can correct the date it reads on the photo.
create or replace function public.decide_document(p_id uuid, p_approve boolean, p_expires date default null, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare u public.document_updates%rowtype; v_date date; v_label text; v_doc uuid;
begin
  if not public.staff_can('owner', 'hr') then raise exception 'APP_DENIED: Only the owner or HR can confirm papers'; end if;
  select * into u from public.document_updates where id = p_id and status = 'pending' for update;
  if not found then raise exception 'APP_REQUEST: This paper was already answered'; end if;
  v_date := coalesce(p_expires, u.expires_on);
  v_label := lower(replace(u.doc_type::text, '_', ' '));
  if not p_approve and nullif(trim(p_note), '') is null then raise exception 'APP_REASON: Write what is wrong, so they can send it again'; end if;
  update public.document_updates set status = case when p_approve then 'approved' else 'declined' end::public.request_status, expires_on = v_date,
    note = nullif(trim(p_note), ''), decided_by = auth.uid(), decided_at = now() where id = p_id;
  if p_approve then
    if v_date <= public.dubai_today() then raise exception 'APP_REQUEST: This paper has already run out'; end if;
    select id into v_doc from public.documents where employee_id = u.employee_id and doc_type = u.doc_type order by expires_on desc limit 1;
    if v_doc is null then
      insert into public.documents (employee_id, doc_type, number, expires_on, file_path) values (u.employee_id, u.doc_type, u.number, v_date, u.file_path);
    else
      update public.documents set number = coalesce(u.number, number), issued_on = null, expires_on = v_date, file_path = u.file_path where id = v_doc;
    end if;
  end if;
  perform public.notify(public.employee_login(u.employee_id), 'document_update', case when p_approve then 'Your new ' || v_label || ' is saved' else 'Please send your ' || v_label || ' again' end,
    case when p_approve then 'It runs out on ' || to_char(v_date, 'FMDD Mon YYYY') || '.' else trim(p_note) end, '{}');
end $$;

------------------------------------------------------------------------------
-- 6. Hours and salaries for everyone at once
------------------------------------------------------------------------------
-- Hours not signed off yet, for everyone at once: how much is right, and the few that need someone.
create or replace function public.hours_check(p_to date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_to date := coalesce(p_to, public.dubai_today() - 1);
begin
  if not public.staff_can('owner', 'operations', 'accountant') then raise exception 'APP_DENIED: Only the owner, operations or the accountant can see this'; end if;
  return (
    with t as (
      select h.id, h.short_name, coalesce((select max(so.to_date) + 1 from public.attendance_signoffs so where so.hotel_id = h.id), date_trunc('month', v_to)::date) as from_date
      from public.hotels h where h.active),
    d as materialized (
      select du.id, du.employee_id, du.work_date, du.starts_at, du.ends_at, t.id as hotel_id, t.short_name, ar.clock_in_at, ar.clock_out_at, ar.worked_minutes
      from t join public.duties du on du.hotel_id = t.id and du.work_date between t.from_date and v_to
      left join public.attendance_records ar on ar.duty_id = du.id
      where du.status in ('sent', 'seen') and du.employee_id is not null and du.ends_at < now()),
    list as (
      select d.*, e.full_name, e.staff_no, e.phone from d join public.employees e on e.id = d.employee_id
      where d.clock_in_at is null or d.clock_out_at is null)
    select jsonb_build_object('from', (select min(work_date) from d), 'to', v_to,
      'people', (select count(distinct employee_id) from d), 'duties', (select count(*) from d),
      'right', (select count(*) from d where clock_in_at is not null and clock_out_at is not null),
      'worked_minutes', (select coalesce(sum(worked_minutes), 0) from d),
      'hotels', (select count(distinct hotel_id) from d),
      'no_clock_out', (select coalesce(jsonb_agg(jsonb_build_object('duty_id', l.id, 'employee_id', l.employee_id, 'full_name', l.full_name, 'staff_no', l.staff_no, 'phone', l.phone,
          'hotel', l.short_name, 'work_date', l.work_date, 'starts_at', l.starts_at, 'ends_at', l.ends_at, 'clock_in_at', l.clock_in_at) order by l.work_date, l.full_name), '[]')
        from list l where l.clock_in_at is not null),
      'absent', (select coalesce(jsonb_agg(jsonb_build_object('duty_id', l.id, 'employee_id', l.employee_id, 'full_name', l.full_name, 'staff_no', l.staff_no, 'phone', l.phone,
          'hotel', l.short_name, 'work_date', l.work_date, 'starts_at', l.starts_at, 'ends_at', l.ends_at, 'clock_in_at', null) order by l.work_date desc, l.full_name), '[]')
        from list l where l.clock_in_at is null)));
end $$;

-- People who forgot to clock out: use the planned end time for all of them, kept as normal corrections.
create or replace function public.use_planned_end(p_duties uuid[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r record; n integer := 0; v_failed jsonb := '[]';
begin
  if not public.staff_can('owner', 'operations') then raise exception 'APP_DENIED: Only the owner or operations can correct hours'; end if;
  for r in
    select du.id, greatest(du.ends_at, ar.clock_in_at + interval '1 minute') as at, e.full_name from public.duties du join public.attendance_records ar on ar.duty_id = du.id
    join public.employees e on e.id = du.employee_id
    where du.id = any (p_duties) and ar.clock_in_at is not null and ar.clock_out_at is null and du.ends_at < now() order by du.starts_at
  loop
    begin
      perform public.correct_attendance(r.id, 'clock_out_at', r.at, 'Forgot to clock out. Planned end time used.');
      n := n + 1;
    exception when others then
      v_failed := v_failed || jsonb_build_object('name', r.full_name, 'reason', regexp_replace(sqlerrm, '^APP_[A-Z_]+: ', ''));
    end;
  end loop;
  return jsonb_build_object('done', n, 'failed', v_failed);
end $$;

-- Fix what can be fixed for the whole month in one step: forgotten clock-outs get the planned end time,
-- and "too much taken" comes down to the most allowed (the rest moves to next month). People with
-- another problem, for example no salary set, stay on the list.
create or replace function public.payroll_fix_all(p_month date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_month date := date_trunc('month', p_month)::date; r public.payroll_runs%rowtype; pl record; v_done integer := 0; v_moved bigint := 0; x jsonb; v_left integer; v_clock integer := 0;
begin
  if not public.staff_can('owner', 'accountant') then raise exception 'APP_DENIED: Only the owner or the accountant can change salaries'; end if;
  select * into r from public.payroll_runs where pay_month = v_month;
  if not found then raise exception 'APP_REASON: Work out the salaries first'; end if;
  if r.status = 'paid' then raise exception 'APP_LOCKED: This month is paid and closed'; end if;
  if public.staff_can('owner') then
    x := public.use_planned_end(array(select du.id from public.duties du join public.attendance_records ar on ar.duty_id = du.id
      where du.status in ('sent', 'seen') and du.work_date >= v_month and du.work_date < (v_month + interval '1 month')::date
        and du.ends_at < now() and ar.clock_in_at is not null and ar.clock_out_at is null));
    v_clock := (x ->> 'done')::integer;
    if v_clock > 0 then perform public.payroll_calculate(v_month); end if;
  end if;
  for pl in select l.id, (i ->> 'max_fils')::bigint as most
            from public.payroll_lines l cross join lateral jsonb_array_elements(l.issues) i
            where l.run_id = r.id and l.status = 'to_fix' and i ->> 'kind' = 'too_much_taken' and i ->> 'max_fils' is not null loop
    x := public.payroll_set_take_back(pl.id, pl.most, 'Brought down to the most allowed this month');
    v_done := v_done + 1; v_moved := v_moved + (x ->> 'carry_fils')::bigint;
  end loop;
  select count(*) into v_left from public.payroll_lines where run_id = r.id and status = 'to_fix';
  return jsonb_build_object('clock_outs', v_clock, 'done', v_done, 'moved_fils', v_moved, 'left', v_left);
end $$;

------------------------------------------------------------------------------
-- 7. Messages: who has read them, and one reminder for the rest
------------------------------------------------------------------------------
create or replace function public.message_staff(p_employee_ids uuid[], p_title text, p_body text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_staff integer; v_reached integer; v_id uuid := gen_random_uuid();
begin
  if not public.staff_can('owner', 'hr', 'operations') then
    raise exception 'APP_DENIED: Only the owner, HR or operations can message staff';
  end if;
  if coalesce(length(trim(p_title)), 0) < 2 or coalesce(length(trim(p_body)), 0) < 2 then
    raise exception 'APP_MESSAGE: Write a title and a message';
  end if;
  select count(*) into v_staff from public.employees where id = any (p_employee_ids) and status = 'active';
  if v_staff = 0 then raise exception 'APP_MESSAGE: Choose at least one person'; end if;
  v_reached := public.notify(array(select p.id from public.profiles p join public.employees e on e.id = p.employee_id
      where e.id = any (p_employee_ids) and e.status = 'active'), 'message_group', trim(p_title), trim(p_body), jsonb_build_object('group_id', v_id));
  insert into public.group_messages (id, title, body, staff_count, reached_count) values (v_id, trim(p_title), trim(p_body), v_staff, v_reached);
  return jsonb_build_object('id', v_id, 'staff', v_staff, 'reached', v_reached);
end $$;
alter table public.group_messages add column reminded_at timestamptz;
create index notifications_group_idx on public.notifications ((payload ->> 'group_id')) where kind = 'message_group';

create or replace function public.message_reads(p_limit integer default 30)
returns table (id uuid, title text, body text, staff_count integer, reached_count integer, read_count integer, unread text[], reminded_at timestamptz, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select g.id, g.title, g.body, g.staff_count, g.reached_count, coalesce(x.n, 0)::integer, coalesce(x.names, '{}'), g.reminded_at, g.created_at
  from public.group_messages g
  left join lateral (
    select count(*) filter (where y.seen) as n, (array_agg(e.full_name order by e.full_name) filter (where not y.seen))[1:200] as names
    from (select n.profile_id, bool_or(n.read_at is not null) as seen from public.notifications n where n.kind = 'message_group' and n.payload ->> 'group_id' = g.id::text group by 1) y
    join public.profiles p on p.id = y.profile_id join public.employees e on e.id = p.employee_id) x on true
  where public.staff_can('owner', 'hr', 'operations')
  order by g.created_at desc limit least(p_limit, 100)
$$;

create or replace function public.remind_message(p_id uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare g public.group_messages%rowtype;
begin
  if not public.staff_can('owner', 'hr', 'operations') then raise exception 'APP_DENIED: Only the owner, HR or operations can message staff'; end if;
  select * into g from public.group_messages where id = p_id for update;
  if not found then raise exception 'APP_MESSAGE: Message not found'; end if;
  if g.reminded_at > now() - interval '1 hour' then raise exception 'APP_MESSAGE: You reminded them less than an hour ago'; end if;
  update public.group_messages set reminded_at = now() where id = p_id;
  return public.notify(array(select n.profile_id from public.notifications n where n.kind = 'message_group' and n.payload ->> 'group_id' = p_id::text group by 1 having bool_and(n.read_at is null)),
    'message_group', left('Please read: ' || g.title, 80), g.body, jsonb_build_object('group_id', p_id, 'reminder', true));
end $$;

------------------------------------------------------------------------------
-- Who can run what
------------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array['public.save_auto_setting(text, boolean, jsonb)', 'public.ask_missing(integer)',
    'public.offer_cover(uuid, integer)', 'public.my_cover_offers()', 'public.answer_cover_offer(uuid, boolean)', 'public.auto_requests()', 'public.prepare_week(date)', 'public.auto_today(date)',
    'public.send_document(public.doc_type, date, text, text)', 'public.document_updates_waiting()', 'public.decide_document(uuid, boolean, date, text)', 'public.payroll_fix_all(date)', 'public.hours_check(date)', 'public.use_planned_end(uuid[])',
    'public.message_reads(integer)', 'public.remind_message(uuid)', 'public.message_staff(uuid[], text, text)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  foreach f in array array['public.work_as_owner()', 'public.auto_run()', 'public.auto_request_ok(text, jsonb, bigint, jsonb)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  alter function public.prepare_week(date) set statement_timeout = '120s';
  alter function public.auto_run() set statement_timeout = '180s';
end $$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('automatic-work', '*/5 * * * *', 'select public.auto_run()');
  end if;
exception when others then
  raise notice 'pg_cron not set up (%). Run auto_run() every 5 minutes by hand.', sqlerrm;
end $$;
