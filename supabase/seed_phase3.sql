-- Phase 3 sample data: leave balances, advances with repayment plans, a few
-- fines, requests waiting for an answer (5 leave, 3 advance, 1 swap) and
-- messages from staff. Every name and number is made up. Needs seed.sql and
-- seed_phase2.sql first. Only touches sample staff (staff no 2000-2149) and
-- does nothing if it has run before.
do $$
declare
  r record;
  v_amount bigint;
  v_months integer;
  v_monthly bigint;
  v_req uuid;
  v_first date;
  v_left bigint;
  i integer;
  v_today date := public.dubai_today();
  v_month date := date_trunc('month', public.dubai_today())::date;
  v_thread uuid;
  v_duty record;
  v_to uuid;
begin
  if exists (select 1 from public.leave_ledger where note = 'Sample opening balance') then
    raise notice 'Phase 3 sample data is already loaded';
    return;
  end if;
  perform setseed(0.3141);

  -- Opening annual leave balances (4 to 28 days) for staff past 6 months.
  insert into public.leave_ledger (employee_id, leave_type, on_date, days, source, note, created_by)
  select e.id, 'annual', v_month, 4 + floor(random() * 25)::int, 'opening', 'Sample opening balance', null
  from public.employees e where e.staff_no between 2000 and 2149 and e.joined_on <= v_today - 180;

  -- Some leave already taken this year.
  insert into public.leave_requests (employee_id, leave_type, start_date, end_date, days, status, decided_at, decision_note, created_by)
  select e.id, 'sick', d, d + 1, 2, 'approved', d::timestamptz, 'Sample', null
  from public.employees e cross join lateral (select date '2026-09-01' + (random() * 80)::int as d) x
  where e.staff_no between 2000 and 2149 and e.staff_no % 11 = 0;

  -- 15 approved advances with their repayment plans, two of them partly paid back.
  for r in select e.id, e.staff_no, public.wage_fils(e.id) as wage from public.employees e
           where e.staff_no between 2000 and 2149 and e.staff_no % 10 = 3 and public.wage_fils(e.id) is not null loop
    v_amount := (3 + floor(random() * 6))::bigint * 10000;      -- 300 to 800
    v_months := 3 + floor(random() * 4)::int;                    -- 3 to 6
    v_monthly := ceil(v_amount / v_months / 100.0)::bigint * 100;
    continue when v_monthly > floor(r.wage * 0.15);
    v_first := (v_month - interval '1 month')::date;             -- first taken from last month's salary
    insert into public.advance_requests (employee_id, amount_fils, months, owed_before_fils, total_fils, monthly_fils, wage_fils,
      consent_version, consent_text, status, decided_at, decision_note, created_at)
    values (r.id, v_amount, v_months, 0, v_amount, v_monthly, r.wage, 'sample', 'Sample advance (made-up data, no signature)',
      'approved', v_first - 5, 'Sample', v_first - 6)
    returning id into v_req;
    insert into public.ledger_entries (employee_id, kind, amount_fils, occurred_on, source_table, source_id, note, created_by)
    values (r.id, 'advance', v_amount, v_first - 5, 'advance_requests', v_req, 'Advance, ' || v_months || ' months', null);
    v_left := v_amount;
    for i in 0 .. v_months - 1 loop
      insert into public.repayment_schedule (advance_request_id, employee_id, pay_month, amount_fils)
      values (v_req, r.id, (v_first + make_interval(months => i))::date, case when i = v_months - 1 then v_left else v_monthly end);
      v_left := v_left - v_monthly;
    end loop;
    -- Last month's salary already paid back its part.
    insert into public.ledger_entries (employee_id, kind, amount_fils, occurred_on, pay_month, source_table, note, created_by)
    values (r.id, 'repayment', -v_monthly, v_month, v_first, 'sample', 'Taken from the ' || to_char(v_first, 'FMMonth') || ' salary', null);
  end loop;

  -- Two fines this month, with the written reason.
  for r in select e.id from public.employees e where e.staff_no in (2017, 2088) loop
    with f as (
      insert into public.fines (employee_id, on_date, amount_fils, reason, issued_by)
      values (r.id, v_today - 3, 5000, 'Late three times in one week after a written warning (sample)', null) returning id, employee_id, on_date, amount_fils, reason)
    insert into public.ledger_entries (employee_id, kind, amount_fils, occurred_on, pay_month, source_table, source_id, note, created_by)
    select employee_id, 'fine', amount_fils, on_date, date_trunc('month', on_date)::date, 'fines', id, reason, null from f;
  end loop;

  -- Waiting: 5 leave requests. The first falls on rostered days, so its effect shows on staffing.
  for r in select e.id, e.staff_no, row_number() over (order by e.staff_no) as n from public.employees e
           where e.staff_no between 2000 and 2149 and e.staff_no % 10 = 1 and public.leave_balance(e.id) >= 8 limit 5 loop
    insert into public.leave_requests (employee_id, leave_type, start_date, end_date, days, note, created_at, created_by)
    values (r.id, case when r.n = 4 then 'emergency' else 'annual' end,
      case r.n when 1 then v_today + 6 when 2 then date '2027-01-11' when 3 then date '2027-01-18' when 4 then v_today + 9 else date '2027-02-01' end,
      case r.n when 1 then v_today + 8 when 2 then date '2027-01-15' when 3 then date '2027-01-21' when 4 then v_today + 10 else date '2027-02-07' end,
      case r.n when 1 then 3 when 2 then 5 when 3 then 4 when 4 then 2 else 7 end,
      case r.n when 2 then 'Family visit' when 4 then 'Family emergency at home' end,
      now() - make_interval(hours => (r.n * 9)::int), null);
  end loop;

  -- Waiting: 3 advances.
  for r in select e.id, public.wage_fils(e.id) as wage, row_number() over (order by e.staff_no) as n from public.employees e
           where e.staff_no between 2000 and 2149 and e.staff_no % 10 = 7 and public.wage_fils(e.id) is not null limit 3 loop
    v_amount := (array[40000, 30000, 60000])[r.n];
    v_months := (array[4, 3, 6])[r.n];
    v_monthly := ceil((public.owed_fils(r.id) + v_amount) / v_months / 100.0)::bigint * 100;
    insert into public.advance_requests (employee_id, amount_fils, months, owed_before_fils, total_fils, monthly_fils, wage_fils,
      consent_version, consent_text, created_at)
    values (r.id, v_amount, v_months, public.owed_fils(r.id), public.owed_fils(r.id) + v_amount, v_monthly, r.wage,
      'sample', 'Sample advance (made-up data, no signature)', now() - make_interval(hours => (r.n * 7)::int));
  end loop;

  -- Waiting: 1 swap, a sent duty in the coming days given to a colleague with the same job who is off that day.
  select du.id, du.employee_id, du.work_date, e.job_role_id into v_duty
  from public.duties du join public.employees e on e.id = du.employee_id
  where du.status in ('sent', 'seen') and du.starts_at > now() + interval '1 day' and e.staff_no between 2000 and 2149
  order by du.starts_at limit 1;
  if found then
    select e.id into v_to from public.employees e
    where e.job_role_id = v_duty.job_role_id and e.id <> v_duty.employee_id and e.status = 'active' and e.staff_no between 2000 and 2149
      and not exists (select 1 from public.duties x where x.employee_id = e.id and x.work_date = v_duty.work_date and x.status <> 'cancelled')
    order by e.staff_no limit 1;
    if v_to is not null then
      insert into public.swap_requests (duty_id, from_employee_id, to_employee_id, note, created_at)
      values (v_duty.id, v_duty.employee_id, v_to, 'Doctor appointment that day', now() - interval '3 hours');
    end if;
  end if;

  -- Messages: two to the office (one answered) and one private report to the owner.
  for r in select e.id, row_number() over (order by e.staff_no) as n from public.employees e where e.staff_no in (2005, 2042, 2063) loop
    insert into public.message_threads (employee_id, kind, last_message_at)
    values (r.id, case when r.n = 3 then 'private_owner'::public.thread_kind else 'office' end, now() - make_interval(hours => (r.n * 5)::int))
    returning id into v_thread;
    insert into public.messages (thread_id, from_office, body, created_at) values
      (v_thread, false, (array['My uniform is torn. Can I get a new one before Friday?',
                              'The bus to Azure Bay was 30 minutes late again today.',
                              'Someone at the hotel takes our tips. I do not want my supervisor to know I told you.'])[r.n],
       now() - make_interval(hours => (r.n * 5)::int));
    if r.n = 1 then
      insert into public.messages (thread_id, from_office, body, read_at, created_at)
      values (v_thread, true, 'Yes, come to the office on Thursday at 10.', null, now() - interval '2 hours');
      update public.messages set read_at = now() - interval '3 hours' where thread_id = v_thread and not from_office;
    end if;
  end loop;
end $$;
