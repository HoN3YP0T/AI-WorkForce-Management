-- A new duty always tells the person.
-- Before, only the functions that give many duties told people. One duty given
-- by itself (Give a duty, Fill a post) was saved as sent, but the phone stayed
-- quiet, while cancelling the same duty did ring.
--
-- The check waits until the whole change is saved. If the function that saved
-- the duty has already told the person, nothing is added, so nobody gets two
-- alerts for one duty. Several duties saved together make one alert.

create or replace function public.tell_new_duty() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_login uuid[];
  v_first record;
  v_count integer;
  v_days text;
begin
  -- Sample data and the automatic jobs have no one signed in; the jobs tell people themselves.
  if auth.uid() is null or coalesce(current_setting('workforce.quiet_duty_alerts', true), '') = 'on' then
    return null;
  end if;
  v_login := public.employee_login(new.employee_id);
  -- Someone who took the shift on their own phone knows about it.
  if auth.uid() = any (v_login) then
    return null;
  end if;
  if exists (select 1 from public.notifications n
             where n.profile_id = any (v_login) and n.created_at = now() and n.kind in ('duty_change', 'roster')) then
    return null;
  end if;

  -- What was given in this change and is still to come. The duty may have changed again since.
  select count(*), string_agg(to_char(du.work_date, 'FMDy FMDD Mon'), ', ' order by du.starts_at) into v_count, v_days
  from public.duties du
  where du.employee_id = new.employee_id and du.status = 'sent' and du.sent_at = now() and du.ends_at > now();
  if v_count = 0 then
    return null;
  end if;
  insert into public.duty_changes (duty_id, employee_id, changed_by, what, summary, notified_at)
  select du.id, du.employee_id, auth.uid(), jsonb_build_object('added', true),
    'New duty: ' || to_char(du.work_date, 'FMDay FMDD Mon') || ', ' || public.hhmm(du.starts_at) || ' to ' || public.hhmm(du.ends_at) || ' at ' || h.short_name, now()
  from public.duties du join public.hotels h on h.id = du.hotel_id
  where du.employee_id = new.employee_id and du.status = 'sent' and du.sent_at = now() and du.ends_at > now()
    and not exists (select 1 from public.duty_changes dc where dc.duty_id = du.id and dc.created_at = now());

  select du.id, du.starts_at, du.ends_at, h.short_name into v_first
  from public.duties du join public.hotels h on h.id = du.hotel_id
  where du.employee_id = new.employee_id and du.status = 'sent' and du.sent_at = now() and du.ends_at > now()
  order by du.starts_at limit 1;
  if v_count = 1 then
    perform public.notify(v_login, 'duty_change', 'New duty',
      v_days || ', ' || public.hhmm(v_first.starts_at) || ' to ' || public.hhmm(v_first.ends_at) || ' at ' || v_first.short_name || '. Please open and confirm.',
      jsonb_build_object('duty_id', v_first.id));
  else
    perform public.notify(v_login, 'duty_change', 'New duties', v_days || '. Please open and confirm.');
  end if;
  return null;
end $$;
revoke all on function public.tell_new_duty() from public, anon, authenticated;

create constraint trigger duties_tell_new after insert on public.duties
  deferrable initially deferred for each row
  when (new.status = 'sent' and new.employee_id is not null)
  execute function public.tell_new_duty();

create constraint trigger duties_tell_sent after update on public.duties
  deferrable initially deferred for each row
  when (old.status = 'draft' and new.status = 'sent' and new.employee_id is not null)
  execute function public.tell_new_duty();

-- Which of these people have no working login, so an alert cannot reach them.
-- The office is told to call them instead.
create or replace function public.without_login(p_employees uuid[]) returns uuid[]
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.staff_can('owner', 'operations', 'hr') then
    raise exception 'APP_DENIED: Only the office can see this';
  end if;
  return (select coalesce(array_agg(e.id), '{}') from public.employees e
          where e.id = any (p_employees) and not exists (select 1 from public.profiles p where p.employee_id = e.id and p.active));
end $$;
revoke all on function public.without_login(uuid[]) from public, anon;
grant execute on function public.without_login(uuid[]) to authenticated;
