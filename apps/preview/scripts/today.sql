begin; select set_config('request.jwt.claims', json_build_object('sub',(select id from profiles where role='owner'),'role','authenticated','aal','aal2')::text, true);
select message_staff((select array_agg(id) from employees where status='active'), 'Bus times change on Monday', 'The morning bus leaves the housing gate at 06:10 from Monday. Please be there 5 minutes early.');
select message_staff((select array_agg(e.id) from employees e join job_roles j on j.id=e.job_role_id where j.name='Housekeeping'), 'New uniform for housekeeping', 'Collect your new grey tunic from the store before Sunday, 12:00 to 18:00.'); commit;
update notifications set read_at=now()-interval '1 hour' where kind='message_group' and random()<0.82; update group_messages set created_at=now()-interval '5 hours';
-- Phones of people at work now send their location (test copy only); a few have it off.
insert into shift_pings (duty_id, employee_id, kind, recorded_at, lat, lng, accuracy_m, distance_m, gps_on, online, battery_pct, note)
select d.id, d.employee_id, 'location', m.t, h.lat + 0.0002, h.lng + 0.0002, 12, 30, true, true, 70, 'ok'
from duties d join attendance_records a on a.duty_id = d.id join hotels h on h.id = d.hotel_id join employees e on e.id = d.employee_id
cross join lateral generate_series(greatest(a.clock_in_at, now() - interval '3 hours'), now(), interval '5 minutes') m(t)
where a.clock_in_at is not null and a.clock_out_at is null and d.starts_at < now() and d.ends_at > now() and e.staff_no % 97 <> 0
on conflict do nothing;
-- Most of the people who were asked to take a shift have said no, so there is always somebody left to ask for the next one.
update duty_offers o set answer = 'no', answered_at = now() from (select id, row_number() over (partition by duty_id order by id) n from duty_offers where answer = 'waiting') w where w.id = o.id and w.n > 2;
