-- Phase 3 (Requests), part 3: effects, the waiting list, decisions, messages,
-- the monthly leave job, access rules and function grants.

------------------------------------------------------------------------------
-- The effect of a request, shown before deciding
------------------------------------------------------------------------------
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
           greatest(0, (select hp.count_needed from public.hotel_posts hp where hp.id = d.post_id)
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

------------------------------------------------------------------------------
-- The waiting list for office staff (only what this login may decide;
-- the owner sees all). Advances are left out for anyone who may not see pay.
------------------------------------------------------------------------------
create or replace function public.requests_waiting()
returns table (kind text, id uuid, employee_id uuid, full_name text, staff_no integer, created_at timestamptz,
  amount_fils bigint, start_date date, end_date date, can_decide boolean, effect jsonb)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.staff_can('owner', 'hr', 'operations', 'accountant') then
    raise exception 'Office staff only';
  end if;
  return query
  select x.kind, x.id, x.employee_id, e.full_name, e.staff_no, x.created_at, x.amount_fils, x.start_date, x.end_date,
    public.can_decide(x.kind, x.amount_fils), public.request_effect(x.kind, x.id)
  from (
    select 'leave'::text as kind, r.id, r.employee_id, r.created_at, null::bigint as amount_fils, r.start_date, r.end_date
      from public.leave_requests r where r.status = 'pending' and public.can_decide('leave')
    union all
    select 'swap', r.id, r.from_employee_id, r.created_at, null, d.work_date, d.work_date
      from public.swap_requests r join public.duties d on d.id = r.duty_id where r.status = 'pending' and public.can_decide('swap')
    union all
    select 'advance', r.id, r.employee_id, r.created_at, r.amount_fils, null, null
      from public.advance_requests r where r.status = 'pending' and public.staff_can('owner', 'accountant')
    union all
    select 'attendance', r.id, r.employee_id, r.created_at, null, d.work_date, d.work_date
      from public.attendance_fix_requests r join public.duties d on d.id = r.duty_id where r.status = 'pending' and public.can_decide('attendance')
  ) x
  join public.employees e on e.id = x.employee_id
  order by x.created_at;
end $$;

-- Counts for the Today and Overview cards.
create or replace function public.requests_count() returns jsonb
language sql stable security definer set search_path = '' as $$
  with w as (select kind, created_at from public.requests_waiting())
  select jsonb_build_object(
    'total', (select count(*) from w),
    'leave', (select count(*) from w where kind = 'leave'),
    'advance', (select count(*) from w where kind = 'advance'),
    'swap', (select count(*) from w where kind = 'swap'),
    'attendance', (select count(*) from w where kind = 'attendance'),
    'oldest_at', (select min(created_at) from w))
$$;

------------------------------------------------------------------------------
-- Deciding
------------------------------------------------------------------------------
create or replace function public.decide_request(p_kind text, p_id uuid, p_approve boolean, p_note text default null, p_override text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  lr public.leave_requests%rowtype;
  sr public.swap_requests%rowtype;
  ar public.advance_requests%rowtype;
  fr public.attendance_fix_requests%rowtype;
  du public.duties%rowtype;
  lt public.leave_types%rowtype;
  v_problem text;
  v_status public.request_status := case when p_approve then 'approved' else 'declined' end;
  v_note text := nullif(trim(p_note), '');
  v_removed integer := 0;
  v_short jsonb := '[]';
  q jsonb;
  v_first date;
  v_left bigint;
  i integer;
  v_corr uuid;
  v_word text := case when p_approve then 'approved' else 'declined' end;
begin
  if p_kind = 'leave' then
    select * into lr from public.leave_requests where id = p_id for update;
    if not found then raise exception 'Request not found'; end if;
    if not public.can_decide('leave') then raise exception 'You cannot decide leave requests'; end if;
    if lr.status <> 'pending' then raise exception 'APP_REQUEST: This request was already answered'; end if;
    select * into lt from public.leave_types where code = lr.leave_type;
    if p_approve then
      v_problem := public.leave_problem(lr.employee_id, lr.leave_type, lr.start_date, lr.end_date, lr.id, false);
      if v_problem is not null then
        raise exception 'APP_REQUEST: %', v_problem;
      end if;
      select coalesce(jsonb_agg(jsonb_build_object('work_date', e ->> 'work_date', 'hotel', e ->> 'hotel_short')), '[]') into v_short
      from jsonb_array_elements(public.request_effect('leave', p_id) -> 'duties') e where (e ->> 'short_after')::integer > 0;
      insert into public.leave_ledger (employee_id, leave_type, on_date, days, source, source_id, note)
      values (lr.employee_id, lr.leave_type, lr.start_date, -lr.days, 'taken', lr.id, public.date_range_text(lr.start_date, lr.end_date));
      -- Duties in the leave are removed (not ones already clocked in); the posts show as empty on the roster.
      perform set_config('workforce.quiet_duty_alerts', 'on', true);
      update public.duties d set status = 'cancelled'
      where d.employee_id = lr.employee_id and d.status <> 'cancelled' and d.work_date between lr.start_date and lr.end_date
        and not exists (select 1 from public.attendance_records rec where rec.duty_id = d.id and rec.clock_in_at is not null);
      get diagnostics v_removed = row_count;
      perform set_config('workforce.quiet_duty_alerts', 'off', true);
    end if;
    update public.leave_requests set status = v_status, decided_by = auth.uid(), decided_at = now(), decision_note = v_note where id = p_id;
    perform public.notify(public.employee_login(lr.employee_id), 'request_decided', 'Leave ' || v_word,
      lt.name || ' leave, ' || public.date_range_text(lr.start_date, lr.end_date) || ' ' || v_word || coalesce('. ' || v_note, ''),
      jsonb_build_object('kind', 'leave', 'id', p_id, 'status', v_status));
    return jsonb_build_object('status', v_status, 'duties_removed', v_removed, 'short', v_short);
  end if;

  if p_kind = 'swap' then
    select * into sr from public.swap_requests where id = p_id for update;
    if not found then raise exception 'Request not found'; end if;
    if not public.can_decide('swap') then raise exception 'You cannot decide swaps'; end if;
    if sr.status <> 'pending' then raise exception 'APP_REQUEST: This request was already answered'; end if;
    select * into du from public.duties where id = sr.duty_id for update;
    if p_approve then
      if du.employee_id is distinct from sr.from_employee_id or du.status = 'cancelled' or du.starts_at <= now() then
        raise exception 'APP_REQUEST: The duty has changed or already started. Decline this request';
      end if;
      -- guard_duty checks the colleague: hard problems block; planning limits need the owner and a reason.
      update public.duties set employee_id = sr.to_employee_id, override_reason = nullif(trim(p_override), '') where id = du.id;
    end if;
    update public.swap_requests set status = v_status, decided_by = auth.uid(), decided_at = now(), decision_note = v_note,
      override_reason = case when p_approve then nullif(trim(p_override), '') end where id = p_id;
    perform public.notify(public.employee_login(sr.from_employee_id), 'request_decided', 'Swap ' || v_word,
      to_char(du.work_date, 'FMDy FMDD Mon') || ' to ' || public.employee_name(sr.to_employee_id) || ': ' || v_word || coalesce('. ' || v_note, ''),
      jsonb_build_object('kind', 'swap', 'id', p_id, 'status', v_status));
    return jsonb_build_object('status', v_status);
  end if;

  if p_kind = 'advance' then
    select * into ar from public.advance_requests where id = p_id for update;
    if not found then raise exception 'Request not found'; end if;
    if not public.can_decide('advance', ar.amount_fils) then
      raise exception 'APP_REQUEST: This amount is above your approval limit. The owner must decide';
    end if;
    if ar.status <> 'pending' then raise exception 'APP_REQUEST: This request was already answered'; end if;
    if p_approve then
      -- Checked again with today's numbers: the 15% repayment limit cannot be overridden.
      q := public.advance_quote(ar.employee_id, ar.amount_fils, ar.months);
      if not (q ->> 'ok')::boolean then
        raise exception 'APP_LIMIT: %', q ->> 'problem';
      end if;
      insert into public.ledger_entries (employee_id, kind, amount_fils, occurred_on, source_table, source_id, note)
      values (ar.employee_id, 'advance', ar.amount_fils, public.dubai_today(), 'advance_requests', ar.id,
        'Advance, ' || ar.months || ' months');
      v_first := (q ->> 'first_month')::date;
      update public.repayment_schedule set replaced_at = now()
      where employee_id = ar.employee_id and replaced_at is null and pay_month >= v_first;
      v_left := (q ->> 'total_fils')::bigint;
      i := 0;
      while v_left > 0 and i < ar.months loop
        insert into public.repayment_schedule (advance_request_id, employee_id, pay_month, amount_fils)
        values (ar.id, ar.employee_id, (v_first + make_interval(months => i))::date,
          case when i = ar.months - 1 then v_left else least(v_left, (q ->> 'monthly_fils')::bigint) end);
        v_left := v_left - case when i = ar.months - 1 then v_left else least(v_left, (q ->> 'monthly_fils')::bigint) end;
        i := i + 1;
      end loop;
    end if;
    update public.advance_requests set status = v_status, decided_by = auth.uid(), decided_at = now(), decision_note = v_note where id = p_id;
    perform public.notify(public.employee_login(ar.employee_id), 'request_decided', 'Advance ' || v_word,
      'AED ' || public.aed(ar.amount_fils) || ' ' || v_word || coalesce('. ' || v_note, ''),
      jsonb_build_object('kind', 'advance', 'id', p_id, 'status', v_status));
    return jsonb_build_object('status', v_status);
  end if;

  if p_kind = 'attendance' then
    select * into fr from public.attendance_fix_requests where id = p_id for update;
    if not found then raise exception 'Request not found'; end if;
    if not public.can_decide('attendance') then raise exception 'You cannot decide attendance fixes'; end if;
    if fr.status <> 'pending' then raise exception 'APP_REQUEST: This request was already answered'; end if;
    if p_approve then
      -- correct_attendance checks the role, the time and the sign-off again, and keeps the reason.
      perform public.correct_attendance(fr.duty_id, fr.field, fr.wanted_at, 'Asked by staff: ' || fr.reason);
      select id into v_corr from public.attendance_corrections where duty_id = fr.duty_id and field = fr.field order by created_at desc limit 1;
    end if;
    update public.attendance_fix_requests set status = v_status, decided_by = auth.uid(), decided_at = now(), decision_note = v_note,
      correction_id = v_corr where id = p_id;
    select * into du from public.duties where id = fr.duty_id;
    perform public.notify(public.employee_login(fr.employee_id), 'request_decided', 'Time fix ' || v_word,
      to_char(du.work_date, 'FMDD Mon') || ', ' || case fr.field when 'clock_in_at' then 'clock in' else 'clock out' end
        || ' ' || public.hhmm(fr.wanted_at) || ': ' || v_word || coalesce('. ' || v_note, ''),
      jsonb_build_object('kind', 'attendance', 'id', p_id, 'status', v_status));
    return jsonb_build_object('status', v_status);
  end if;

  raise exception 'Unknown request kind';
end $$;

-- Staff cancel their own request while it waits.
create or replace function public.cancel_my_request(p_kind text, p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_emp uuid := public.my_employee_id();
begin
  if p_kind = 'leave' then
    update public.leave_requests set status = 'cancelled' where id = p_id and employee_id = v_emp and status = 'pending';
  elsif p_kind = 'swap' then
    update public.swap_requests set status = 'cancelled' where id = p_id and from_employee_id = v_emp and status = 'pending';
  elsif p_kind = 'advance' then
    update public.advance_requests set status = 'cancelled' where id = p_id and employee_id = v_emp and status = 'pending';
  elsif p_kind = 'attendance' then
    update public.attendance_fix_requests set status = 'cancelled' where id = p_id and employee_id = v_emp and status = 'pending';
  else
    raise exception 'Unknown request kind';
  end if;
  if not found then
    raise exception 'APP_REQUEST: This request can no longer be cancelled';
  end if;
end $$;

-- HR cancels approved leave that has not started (the days go back to the balance).
create or replace function public.cancel_leave(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare lr public.leave_requests%rowtype;
begin
  if not public.can_decide('leave') then
    raise exception 'You cannot change leave';
  end if;
  if p_reason is null or length(trim(p_reason)) < 5 then
    raise exception 'APP_REASON: Write the reason';
  end if;
  select * into lr from public.leave_requests where id = p_id for update;
  if not found or lr.status <> 'approved' then
    raise exception 'APP_REQUEST: Only approved leave can be cancelled';
  end if;
  if lr.start_date <= public.dubai_today() then
    raise exception 'APP_REQUEST: This leave has started. Change the days with a leave adjustment instead';
  end if;
  update public.leave_requests set status = 'cancelled', decision_note = trim(p_reason) where id = p_id;
  insert into public.leave_ledger (employee_id, leave_type, on_date, days, source, source_id, note)
  select lr.employee_id, lr.leave_type, public.dubai_today(), -l.days, 'given_back', lr.id, 'Leave cancelled: ' || trim(p_reason)
  from public.leave_ledger l where l.source = 'taken' and l.source_id = lr.id;
  perform public.notify(public.employee_login(lr.employee_id), 'request_decided', 'Leave cancelled',
    public.date_range_text(lr.start_date, lr.end_date) || ': ' || trim(p_reason), jsonb_build_object('kind', 'leave', 'id', p_id, 'status', 'cancelled'));
end $$;

-- A staff member's own requests, newest first, all kinds.
create or replace function public.my_requests(p_limit integer default 30)
returns table (kind text, id uuid, status public.request_status, created_at timestamptz, decided_at timestamptz,
  decision_note text, details jsonb)
language sql stable security definer set search_path = '' as $$
  select * from (
    select 'leave'::text, r.id, r.status, r.created_at, r.decided_at, r.decision_note,
      jsonb_build_object('leave_type', r.leave_type, 'leave_name', lt.name, 'start_date', r.start_date, 'end_date', r.end_date, 'days', r.days)
    from public.leave_requests r join public.leave_types lt on lt.code = r.leave_type where r.employee_id = public.my_employee_id()
    union all
    select 'swap', r.id, r.status, r.created_at, r.decided_at, r.decision_note,
      jsonb_build_object('work_date', d.work_date, 'starts_at', d.starts_at, 'hotel_short', h.short_name, 'to_name', e.full_name)
    from public.swap_requests r join public.duties d on d.id = r.duty_id join public.hotels h on h.id = d.hotel_id
    join public.employees e on e.id = r.to_employee_id
    where r.from_employee_id = public.my_employee_id()
    union all
    select 'advance', r.id, r.status, r.created_at, r.decided_at, r.decision_note,
      jsonb_build_object('amount_fils', r.amount_fils, 'months', r.months, 'monthly_fils', r.monthly_fils)
    from public.advance_requests r where r.employee_id = public.my_employee_id()
    union all
    select 'attendance', r.id, r.status, r.created_at, r.decided_at, r.decision_note,
      jsonb_build_object('field', r.field, 'wanted_at', r.wanted_at, 'work_date', d.work_date)
    from public.attendance_fix_requests r join public.duties d on d.id = r.duty_id where r.employee_id = public.my_employee_id()
  ) x order by 4 desc limit p_limit
$$;

-- Recently answered requests for the office list (what this login may see).
create or replace function public.requests_answered(p_limit integer default 30)
returns table (kind text, id uuid, employee_id uuid, full_name text, status public.request_status, decided_at timestamptz,
  decided_by_name text, decision_note text, details jsonb)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.staff_can('owner', 'hr', 'operations', 'accountant') then
    raise exception 'Office staff only';
  end if;
  return query
  select x.kind, x.id, x.employee_id, e.full_name, x.status, x.decided_at, p.full_name, x.decision_note, x.details
  from (
    select 'leave'::text as kind, r.id, r.employee_id, r.status, r.decided_at, r.decided_by, r.decision_note,
      jsonb_build_object('leave_name', lt.name, 'start_date', r.start_date, 'end_date', r.end_date, 'days', r.days) as details
    from public.leave_requests r join public.leave_types lt on lt.code = r.leave_type
    where r.status in ('approved', 'declined') and public.staff_can('owner', 'hr', 'operations', 'accountant')
    union all
    select 'swap', r.id, r.from_employee_id, r.status, r.decided_at, r.decided_by, r.decision_note,
      jsonb_build_object('work_date', d.work_date, 'to_name', te.full_name)
    from public.swap_requests r join public.duties d on d.id = r.duty_id join public.employees te on te.id = r.to_employee_id
    where r.status in ('approved', 'declined') and public.staff_can('owner', 'hr', 'operations')
    union all
    select 'advance', r.id, r.employee_id, r.status, r.decided_at, r.decided_by, r.decision_note,
      jsonb_build_object('amount_fils', r.amount_fils, 'months', r.months)
    from public.advance_requests r where r.status in ('approved', 'declined') and public.staff_can('owner', 'accountant')
    union all
    select 'attendance', r.id, r.employee_id, r.status, r.decided_at, r.decided_by, r.decision_note,
      jsonb_build_object('field', r.field, 'wanted_at', r.wanted_at, 'work_date', d.work_date)
    from public.attendance_fix_requests r join public.duties d on d.id = r.duty_id
    where r.status in ('approved', 'declined') and public.staff_can('owner', 'hr', 'operations')
  ) x
  join public.employees e on e.id = x.employee_id
  left join public.profiles p on p.id = x.decided_by
  order by x.decided_at desc nulls last
  limit p_limit;
end $$;

------------------------------------------------------------------------------
-- Messages to the office and private reports to the owner
------------------------------------------------------------------------------
create or replace function public.send_my_message(p_kind public.thread_kind, p_body text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_emp uuid := public.my_employee_id();
  v_thread uuid;
  v_id uuid;
begin
  if v_emp is null then
    raise exception 'Only staff can send messages here';
  end if;
  if p_body is null or length(trim(p_body)) = 0 then
    raise exception 'APP_REQUEST: Write your message';
  end if;
  insert into public.message_threads (employee_id, kind) values (v_emp, p_kind)
  on conflict (employee_id, kind) do update set last_message_at = now()
  returning id into v_thread;
  insert into public.messages (thread_id, sender_profile_id, from_office, body)
  values (v_thread, auth.uid(), false, trim(p_body)) returning id into v_id;
  if p_kind = 'private_owner' then
    perform public.notify(public.office_logins(array['owner']::public.app_role[]), 'message', 'Private report',
      public.employee_name(v_emp) || ' sent you a private report', jsonb_build_object('thread_id', v_thread));
  else
    perform public.notify(public.office_logins(array['owner', 'hr', 'operations']::public.app_role[]), 'message', 'Message from staff',
      public.employee_name(v_emp) || ': ' || left(trim(p_body), 80), jsonb_build_object('thread_id', v_thread));
  end if;
  return v_id;
end $$;

create or replace function public.can_read_thread(p_thread uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.message_threads t where t.id = p_thread and (
    t.employee_id = public.my_employee_id()
    or (t.kind = 'office' and public.staff_can('owner', 'hr', 'operations', 'accountant'))
    or (t.kind = 'private_owner' and public.staff_can('owner'))))
$$;

create or replace function public.reply_message(p_thread uuid, p_body text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  t public.message_threads%rowtype;
  v_id uuid;
begin
  select * into t from public.message_threads where id = p_thread;
  if not found or t.employee_id = public.my_employee_id() or not public.can_read_thread(p_thread) then
    raise exception 'You do not have permission to do this';
  end if;
  if p_body is null or length(trim(p_body)) = 0 then
    raise exception 'APP_REQUEST: Write your message';
  end if;
  insert into public.messages (thread_id, sender_profile_id, from_office, body) values (p_thread, auth.uid(), true, trim(p_body))
  returning id into v_id;
  update public.message_threads set last_message_at = now() where id = p_thread;
  -- The staff member's own messages are now read.
  update public.messages set read_at = now() where thread_id = p_thread and not from_office and read_at is null;
  perform public.notify(public.employee_login(t.employee_id), 'message',
    case t.kind when 'private_owner' then 'Reply from the owner' else 'Reply from the office' end,
    left(trim(p_body), 120), jsonb_build_object('thread_id', p_thread));
  return v_id;
end $$;

-- Mark the other side's messages in a thread as read.
create or replace function public.mark_thread_read(p_thread uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_mine boolean;
begin
  if not public.can_read_thread(p_thread) then
    raise exception 'You do not have permission to do this';
  end if;
  select employee_id = public.my_employee_id() into v_mine from public.message_threads where id = p_thread;
  update public.messages set read_at = now()
  where thread_id = p_thread and read_at is null and from_office = coalesce(v_mine, false);
end $$;

-- Office list of conversations with the newest first.
create or replace function public.office_threads(p_limit integer default 50)
returns table (thread_id uuid, kind public.thread_kind, employee_id uuid, full_name text, staff_no integer,
  last_message_at timestamptz, last_body text, last_from_office boolean, unread integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.staff_can('owner', 'hr', 'operations', 'accountant') then
    raise exception 'Office staff only';
  end if;
  return query
  select t.id, t.kind, t.employee_id, e.full_name, e.staff_no, t.last_message_at,
    (select m.body from public.messages m where m.thread_id = t.id order by m.created_at desc limit 1),
    (select m.from_office from public.messages m where m.thread_id = t.id order by m.created_at desc limit 1),
    (select count(*)::integer from public.messages m where m.thread_id = t.id and not m.from_office and m.read_at is null)
  from public.message_threads t join public.employees e on e.id = t.employee_id
  where t.kind = 'office' or public.staff_can('owner')
  order by t.last_message_at desc
  limit p_limit;
end $$;

create or replace function public.help_contacts() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(public.rule('help_contacts'), '{"emergency_phone": "999"}'::jsonb)
$$;

------------------------------------------------------------------------------
-- Jobs (pg_cron): earned leave on the 1st of each month
------------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('annual-leave-accrual', '30 0 1 * *', 'select public.accrue_annual_leave()');
  end if;
exception when others then
  raise notice 'pg_cron not set up (%). Schedule accrue_annual_leave() by hand.', sqlerrm;
end $$;

------------------------------------------------------------------------------
-- Row level security
------------------------------------------------------------------------------
alter table public.leave_types enable row level security;
alter table public.leave_ledger enable row level security;
alter table public.leave_requests enable row level security;
alter table public.swap_requests enable row level security;
alter table public.advance_requests enable row level security;
alter table public.repayment_schedule enable row level security;
alter table public.ledger_entries enable row level security;
alter table public.fines enable row level security;
alter table public.attendance_fix_requests enable row level security;
alter table public.approval_limits enable row level security;
alter table public.message_threads enable row level security;
alter table public.messages enable row level security;

revoke all on public.leave_types, public.leave_ledger, public.leave_requests, public.swap_requests, public.advance_requests,
  public.repayment_schedule, public.ledger_entries, public.fines, public.attendance_fix_requests, public.approval_limits,
  public.message_threads, public.messages from anon;

create policy leave_types_read on public.leave_types for select to authenticated using (true);
create policy leave_types_write on public.leave_types for all to authenticated
  using (public.staff_can('owner', 'hr')) with check (public.staff_can('owner', 'hr'));

create policy leave_ledger_read on public.leave_ledger for select to authenticated
  using (public.staff_can('owner', 'hr', 'accountant') or employee_id = public.my_employee_id());

-- Operations reads leave requests too: they plan the roster around them.
create policy leave_requests_read on public.leave_requests for select to authenticated
  using (public.staff_can('owner', 'hr', 'operations', 'accountant') or employee_id = public.my_employee_id());

create policy swap_requests_read on public.swap_requests for select to authenticated
  using (public.staff_can('owner', 'hr', 'operations') or from_employee_id = public.my_employee_id());

-- Money: the owner and the accountant, and the staff member themself.
create policy advance_requests_read on public.advance_requests for select to authenticated
  using (public.staff_can('owner', 'accountant') or employee_id = public.my_employee_id());
create policy repayment_schedule_read on public.repayment_schedule for select to authenticated
  using (public.staff_can('owner', 'accountant') or employee_id = public.my_employee_id());
create policy ledger_entries_read on public.ledger_entries for select to authenticated
  using (public.staff_can('owner', 'accountant') or employee_id = public.my_employee_id());
create policy fines_read on public.fines for select to authenticated
  using (public.staff_can('owner', 'hr', 'accountant') or employee_id = public.my_employee_id());

create policy att_fix_requests_read on public.attendance_fix_requests for select to authenticated
  using (public.staff_can('owner', 'hr', 'operations') or employee_id = public.my_employee_id());

create policy approval_limits_read on public.approval_limits for select to authenticated
  using (public.staff_can('owner', 'hr', 'operations', 'accountant'));
create policy approval_limits_write on public.approval_limits for all to authenticated
  using (public.staff_can('owner')) with check (public.staff_can('owner'));

-- Private reports are for the owner only.
create policy threads_read on public.message_threads for select to authenticated
  using (employee_id = public.my_employee_id()
    or (kind = 'office' and public.staff_can('owner', 'hr', 'operations', 'accountant'))
    or (kind = 'private_owner' and public.staff_can('owner')));
create policy messages_read on public.messages for select to authenticated
  using (public.can_read_thread(thread_id));

-- Every write goes through the checked functions above.
revoke insert, update, delete, truncate on public.leave_ledger, public.leave_requests, public.swap_requests, public.advance_requests,
  public.repayment_schedule, public.ledger_entries, public.fines, public.attendance_fix_requests, public.message_threads,
  public.messages from authenticated;
revoke delete on public.leave_types from authenticated;
revoke update, delete, truncate on public.ledger_entries, public.leave_ledger, public.fines from service_role;

------------------------------------------------------------------------------
-- Request files: sick notes, tickets, signatures. Private, as <employee_id>/<file>.
------------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('request-files', 'request-files', false)
on conflict (id) do nothing;

create policy request_files_read on storage.objects for select to authenticated
  using (bucket_id = 'request-files' and (
    public.staff_can('owner', 'hr', 'accountant')
    or (storage.foldername(name))[1] = public.my_employee_id()::text));
create policy request_files_write on storage.objects for insert to authenticated
  with check (bucket_id = 'request-files' and (storage.foldername(name))[1] = public.my_employee_id()::text);

------------------------------------------------------------------------------
-- Function access
------------------------------------------------------------------------------
do $$
declare f text;
begin
  -- Internal helpers and jobs.
  foreach f in array array[
    'public.wage_fils(uuid, date)', 'public.owed_fils(uuid)', 'public.leave_balance(uuid, text)',
    'public.leave_used_in_year(uuid, text, integer, boolean)', 'public.approvers_for(text)', 'public.office_logins(public.app_role[])',
    'public.own_request_file(text)', 'public.employee_name(uuid)',
    'public.leave_problem(uuid, text, date, date, uuid, boolean)', 'public.accrue_annual_leave(date)']
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  -- Signed-in users (each checks the role or the owner of the data inside).
  foreach f in array array[
    'public.month_start(date)', 'public.aed(bigint)', 'public.date_range_text(date, date)',
    'public.can_decide(text, bigint)', 'public.can_read_thread(uuid)',
    'public.my_leave()', 'public.staff_balances(uuid)', 'public.ask_leave(text, date, date, text, text)', 'public.adjust_leave(uuid, text, numeric, text)',
    'public.swap_candidates(uuid)', 'public.ask_swap(uuid, uuid, text)',
    'public.advance_quote(uuid, bigint, integer)', 'public.ask_advance(bigint, integer, text, text, text)', 'public.owed_summary(uuid)',
    'public.issue_fine(uuid, date, bigint, text)', 'public.record_repayment(uuid, bigint, date, text)', 'public.correct_ledger(uuid, bigint, text)',
    'public.ask_attendance_fix(uuid, text, timestamptz, text)',
    'public.request_effect(text, uuid)', 'public.requests_waiting()', 'public.requests_count()', 'public.requests_answered(integer)',
    'public.decide_request(text, uuid, boolean, text, text)', 'public.cancel_my_request(text, uuid)', 'public.cancel_leave(uuid, text)',
    'public.my_requests(integer)',
    'public.send_my_message(public.thread_kind, text)', 'public.reply_message(uuid, text)', 'public.mark_thread_read(uuid)',
    'public.office_threads(integer)', 'public.help_contacts()']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
