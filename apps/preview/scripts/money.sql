-- Made-up rates and client details, and last month's hours at 10 hotels, so the invoices have something in them.
insert into company_profile (legal_name, trn, licence_no, address, phone, email, bank_name, iban)
values ('Sample Staffing Services LLC', '100000000000003', 'SAMPLE-0001', 'Sample Building, Al Quoz', '+971 4 000 0000', 'accounts@example.com', 'Sample Bank', 'AE070331234567890123456')
on conflict (id) do update set legal_name = excluded.legal_name, trn = excluded.trn, address = excluded.address, iban = excluded.iban;
insert into hotel_rates (job_role_id, valid_from, unit, rate_fils, ot_rate_fils)
select id, date '2026-01-01', 'hour', r.f, r.f * 5 / 4 from job_roles j
cross join lateral (select case j.name when 'Supervisor' then 3200 when 'Front desk' then 2800 when 'Driver' then 2600 when 'Waiter' then 2300 else 2000 end f) r
on conflict do nothing;
insert into hotel_billing (hotel_id, legal_name, trn, address, email)
select id, name || ' LLC', '10000000' || lpad((row_number() over (order by name) + 100)::text, 7, '0'), coalesce(address, 'Dubai'), 'accounts@example.com' from hotels on conflict do nothing;

-- Past work goes in without the checks for new shifts: November is already paid and closed.
set session_replication_role = replica;
create temp table old_work as
select d.*, gen_random_uuid() new_id, w.back from duties d join attendance_records a on a.duty_id = d.id and a.clock_out_at is not null
cross join (values (21), (28), (35), (42)) w(back)
where d.work_date between date '2026-12-14' and date '2026-12-20' and d.hotel_id in (select id from hotels order by name limit 10)
  and not exists (select 1 from duties x where x.employee_id = d.employee_id and x.work_date = d.work_date - w.back);
insert into duties (id, employee_id, hotel_id, post_id, work_date, starts_at, ends_at, break_minutes, department, shift_kind, status, sent_at, seen_at, created_at)
select new_id, employee_id, hotel_id, post_id, work_date - back, starts_at - make_interval(days => back), ends_at - make_interval(days => back), break_minutes, department, shift_kind, 'seen',
  starts_at - make_interval(days => back + 3), starts_at - make_interval(days => back + 2), starts_at - make_interval(days => back + 4) from old_work;
insert into attendance_records (duty_id, employee_id, hotel_id, work_date, clock_in_at, clock_out_at, worked_minutes, break_minutes, overtime_minutes, night_overtime_minutes, state, late_minutes)
select o.new_id, a.employee_id, a.hotel_id, a.work_date - o.back, a.clock_in_at - make_interval(days => o.back), a.clock_out_at - make_interval(days => o.back), a.worked_minutes, a.break_minutes, a.overtime_minutes, a.night_overtime_minutes, a.state, a.late_minutes
from old_work o join attendance_records a on a.duty_id = o.id;
insert into attendance_signoffs (hotel_id, from_date, to_date, signed_by, signed_at) select id, date '2026-11-01', date '2026-11-30', (select id from profiles where role = 'owner' limit 1), '2026-12-01 09:00+04' from hotels h
where id in (select hotel_id from old_work) and not exists (select 1 from attendance_signoffs s where s.hotel_id = h.id and s.to_date >= date '2026-11-30');
drop table old_work;

-- One more week before the large sample starts, so Today has two weeks to compare with. A few people are late again and again, as in any large team.
select setseed(0.4211);
create temp table week_before as
select d.*, gen_random_uuid() new_id, x.late, x.gone, make_interval(mins => 6 + (random() * 40)::int) late_by from duties d
cross join lateral (select random() < case when hashtext(d.employee_id::text) % 23 = 0 then 0.4 else 0.045 end as late, random() < 0.012 as gone, d.id) x
where d.work_date between date '2026-12-14' and date '2026-12-20' and d.status in ('sent', 'seen') and d.employee_id is not null
  and not exists (select 1 from duties o where o.employee_id = d.employee_id and o.work_date = d.work_date - 7);
insert into duties (id, employee_id, hotel_id, post_id, work_date, starts_at, ends_at, break_minutes, department, shift_kind, status, sent_at, seen_at, created_at)
select new_id, employee_id, hotel_id, post_id, work_date - 7, starts_at - interval '7 days', ends_at - interval '7 days', break_minutes, department, shift_kind, 'seen',
  starts_at - interval '10 days', starts_at - interval '9 days', starts_at - interval '11 days' from week_before;
insert into attendance_records (duty_id, employee_id, hotel_id, work_date, clock_in_at, clock_out_at, worked_minutes, break_minutes, overtime_minutes, night_overtime_minutes, state, late_minutes)
select w.new_id, w.employee_id, w.hotel_id, w.work_date - 7, t.i, t.o, m.n, case when w.gone then null else w.break_minutes end, case when w.gone then null else greatest(0, m.n - 480) end, case when w.gone then null else 0 end,
  case when w.gone then 'absent' when w.late then 'late' else 'on_time' end::attendance_state, case when w.late and not w.gone then (extract(epoch from w.late_by) / 60)::int else 0 end
from week_before w
cross join lateral (select case when w.gone then null when w.late then w.starts_at - interval '7 days' + w.late_by else w.starts_at - interval '7 days 6 minutes' end as i,
  case when w.gone then null else w.ends_at - interval '7 days' + interval '4 minutes' end as o) t
cross join lateral (select ((extract(epoch from t.o - t.i) / 60)::int - w.break_minutes) as n) m;
insert into attendance_signoffs (hotel_id, from_date, to_date, signed_by, signed_at) select h.id, date '2026-12-01', date '2026-12-13', (select id from profiles where role = 'owner' limit 1), '2026-12-14 09:00+04' from hotels h
where not exists (select 1 from attendance_signoffs s where s.hotel_id = h.id and s.to_date >= date '2026-12-01');
drop table week_before;
set session_replication_role = origin;
