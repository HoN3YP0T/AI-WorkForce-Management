-- Phase 4 sample data (made-up, like the rest). Safe to run more than once.
-- Public holidays and Ramadan dates (check the moon-based dates each year),
-- October and November 2026 salaries paid (payslips in the app), December
-- worked out so far. November's repayments were already put in the ledger by
-- seed_phase3.sql, so closing November does not write them again.
do $$
begin
  insert into public.public_holidays (on_date, name) values
    ('2026-01-01', 'New Year''s Day'),
    ('2026-03-20', 'Eid al-Fitr (sample date, check)'),
    ('2026-03-21', 'Eid al-Fitr (sample date, check)'),
    ('2026-05-26', 'Arafat Day (sample date, check)'),
    ('2026-05-27', 'Eid al-Adha (sample date, check)'),
    ('2026-06-16', 'Hijri New Year (sample date, check)'),
    ('2026-08-25', 'Prophet''s Birthday (sample date, check)'),
    ('2026-12-01', 'Commemoration Day'),
    ('2026-12-02', 'National Day'),
    ('2026-12-03', 'National Day'),
    ('2027-01-01', 'New Year''s Day')
  on conflict (on_date) do nothing;
  insert into public.ramadan_periods (starts_on, ends_on, daily_hours) values
    ('2026-02-18', '2026-03-19', 6),
    ('2027-02-08', '2027-03-09', 6)
  on conflict (starts_on) do nothing;

  if not exists (select 1 from public.payroll_runs where pay_month = '2026-10-01') then
    perform public.payroll_calculate_internal('2026-10-01', null);
    perform public.payroll_close_internal('2026-10-01', null, 'Sample: paid through WPS', true);
  end if;
  if not exists (select 1 from public.payroll_runs where pay_month = '2026-11-01') then
    perform public.payroll_calculate_internal('2026-11-01', null);
    perform public.payroll_close_internal('2026-11-01', null, 'Sample: paid through WPS', false);
  end if;
  -- One person whose December repayment plus a fine would take pay below the
  -- WPS 85% minimum, so the Payroll page shows "Too much taken" and "Change to".
  if not exists (select 1 from public.fines where reason like '%(sample, payroll)%') then
    with e as (
      select em.id, public.wage_fils(em.id) as wage from public.employees em
      join public.repayment_schedule rs on rs.employee_id = em.id and rs.pay_month = '2026-12-01' and rs.replaced_at is null
      where em.staff_no between 2000 and 2149 and em.staff_no not in (2017, 2088)
      order by rs.amount_fils desc, em.staff_no limit 1
    ), f as (
      insert into public.fines (employee_id, on_date, amount_fils, reason, issued_by)
      select e.id, public.dubai_today() - 2, (floor(e.wage / 30.0 * 4 / 100) * 100)::bigint,
        'Left the post twice without telling the supervisor (sample, payroll)', null from e
      returning id, employee_id, on_date, amount_fils, reason)
    insert into public.ledger_entries (employee_id, kind, amount_fils, occurred_on, pay_month, source_table, source_id, note, created_by)
    select employee_id, 'fine', amount_fils, on_date, date_trunc('month', on_date)::date, 'fines', id, reason, null from f;
  end if;

  if not exists (select 1 from public.payroll_runs where pay_month = '2026-12-01') then
    perform public.payroll_calculate_internal('2026-12-01', null);
  end if;
end $$;
