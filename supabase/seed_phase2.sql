-- Phase 2 sample data: 5 made-up hotels, shifts, posts, a roster from last
-- Monday to next Sunday, and clock-ins for duties that have started.
-- Every name, place and number is made up. Needs seed.sql (150 staff) first.
-- Safe to run again: it only adds what is missing.
-- To try clock-in yourself, move one hotel's location to where you are
-- (website > Hotels) or stand within its distance.
select setseed(0.2612);

insert into public.hotels (name, short_name, address, lat, lng, clock_radius_m, contact_name, contact_phone) values
  ('Marina Crest Hotel', 'Marina Crest', 'Marina Walk, Dubai Marina (sample)', 25.0790, 55.1395, 250, 'Ms Hana (sample)', '+971 4 000 0001'),
  ('Azure Bay Resort', 'Azure Bay', 'Palm crescent (sample)', 25.1124, 55.1390, 300, 'Mr Omar (sample)', '+971 4 000 0002'),
  ('Creek Lantern Hotel', 'Creek Lantern', 'Creek side, Deira (sample)', 25.2650, 55.3080, 200, 'Ms Leila (sample)', '+971 4 000 0003'),
  ('Dune House Suites', 'Dune House', 'Al Barsha (sample)', 25.1130, 55.2000, 200, 'Mr Karim (sample)', '+971 4 000 0004'),
  ('Tower Nine Hotel', 'Tower Nine', 'Sheikh Zayed Road (sample)', 25.2180, 55.2780, 200, 'Ms Rania (sample)', '+971 4 000 0005')
on conflict (name) do nothing;

insert into public.shift_templates (hotel_id, name, kind, start_time, end_time, break_minutes)
select null, x.name, x.kind::public.shift_kind, x.s::time, x.e::time, 60
from (values ('Morning', 'morning', '07:00', '16:00'), ('Evening', 'evening', '14:00', '23:00'), ('Night', 'night', '22:00', '07:00')) x(name, kind, s, e)
where not exists (select 1 from public.shift_templates t where t.hotel_id is null and t.name = x.name);

-- Staff are spread over the hotels by staff number: each person has one hotel,
-- one shift and one day off a week (staff no mod 7).
drop table if exists seed_team;
create temporary table seed_team as
select e.id as employee_id, e.staff_no, e.job_role_id, jr.name as job,
  (array['Marina Crest Hotel','Marina Crest Hotel','Marina Crest Hotel','Azure Bay Resort','Azure Bay Resort','Azure Bay Resort',
         'Creek Lantern Hotel','Creek Lantern Hotel','Dune House Suites','Tower Nine Hotel'])[1 + (e.staff_no % 10)] as hotel_name,
  case when jr.name = 'Driver' then 'Morning'
       when e.staff_no % 9 = 0 then 'Night'
       when e.staff_no % 2 = 0 then 'Morning' else 'Evening' end as shift_name,
  1 + (e.staff_no % 7) as day_off   -- ISO weekday
from public.employees e join public.job_roles jr on jr.id = e.job_role_id
where e.status = 'active' and e.staff_no between 2000 and 2149;

-- Posts per hotel, job and shift: the team size less one in seven (days off),
-- rounded up, so a few posts are empty on some days.
insert into public.hotel_posts (hotel_id, department, job_role_id, shift_template_id, count_needed, area_note, uniform_note)
select h.id, t.job, t.job_role_id, st.id, ceil(count(*) * 6.0 / 7)::integer,
  case t.job when 'Housekeeping' then 'Rooms, floors 4 to 11' when 'Steward' then 'Main kitchen'
             when 'Waiter' then 'All-day restaurant' when 'Front desk' then 'Lobby' else 'Staff bus' end,
  case t.job when 'Housekeeping' then 'Grey tunic, badge' when 'Front desk' then 'Dark suit, badge' else 'Uniform, badge' end
from seed_team t
join public.hotels h on h.name = t.hotel_name
join public.shift_templates st on st.hotel_id is null and st.name = t.shift_name
where not exists (select 1 from public.hotel_posts hp where hp.hotel_id = h.id)
group by h.id, t.job, t.job_role_id, st.id;

-- The roster: last week and this week are sent, next week is still a draft.
do $$
declare
  v_mon date := date_trunc('week', public.dubai_today())::date;
  d date;
  r record;
  v_ok integer := 0;
  v_skip integer := 0;
begin
  if exists (select 1 from public.duties where work_date >= v_mon - 7) then
    raise notice 'Sample roster already there';
    return;
  end if;
  for d in select generate_series(v_mon - 7, v_mon + 13, interval '1 day')::date loop
    for r in
      select t.*, h.id as hotel_id, hp.id as post_id, st.start_time, st.end_time, st.kind, hp.area_note, hp.uniform_note
      from seed_team t
      join public.hotels h on h.name = t.hotel_name
      join public.shift_templates st on st.hotel_id is null and st.name = t.shift_name
      join public.hotel_posts hp on hp.hotel_id = h.id and hp.job_role_id = t.job_role_id and hp.shift_template_id = st.id
      where t.day_off <> extract(isodow from d)
        -- leave a few gaps so Fill a post has something to do
        and not (d = public.dubai_today() and t.staff_no % 37 = 5)
    loop
      begin
        insert into public.duties (employee_id, hotel_id, post_id, starts_at, ends_at, break_minutes, department, shift_kind,
          area_note, pickup_time, pickup_place, uniform_note, status, sent_at)
        values (r.employee_id, r.hotel_id, r.post_id, public.dubai_at(d, r.start_time),
          public.dubai_at(d + case when r.end_time <= r.start_time then 1 else 0 end, r.end_time), 60, r.job, r.kind,
          r.area_note, to_char(r.start_time - interval '45 minutes', 'HH24:MI'), 'Staff housing gate (sample)', r.uniform_note,
          case when d < v_mon + 7 then 'sent' else 'draft' end::public.duty_status,
          case when d < v_mon + 7 then now() end);
        v_ok := v_ok + 1;
      exception when others then
        v_skip := v_skip + 1;   -- e.g. an expired document blocks the duty, as it should
      end;
    end loop;
  end loop;
  raise notice 'Sample duties: % added, % blocked by the rules', v_ok, v_skip;
end $$;

-- Supervisors on the roster: the first front desk person at each hotel's duty.
update public.duties du set supervisor_employee_id = s.employee_id
from (select distinct on (t.hotel_name) h.id as hotel_id, t.employee_id
      from seed_team t join public.hotels h on h.name = t.hotel_name
      where t.job = 'Front desk' order by t.hotel_name, t.staff_no) s
where du.hotel_id = s.hotel_id and du.supervisor_employee_id is null and du.employee_id <> s.employee_id
  and du.work_date >= date_trunc('week', public.dubai_today())::date - 7;

-- Clock-ins for duties that have started: most on time, some late, a few never came.
-- Ended duties also get a clock-out. Selfies are not real files in sample data.
do $$
declare r record; v_in timestamptz; v_out timestamptz; v_roll double precision;
begin
  for r in
    select du.*, h.lat, h.lng from public.duties du join public.hotels h on h.id = du.hotel_id
    where du.status in ('sent', 'seen') and du.starts_at < now() - interval '10 minutes'
      and du.work_date >= date_trunc('week', public.dubai_today())::date - 7
      and not exists (select 1 from public.attendance_events ev where ev.duty_id = du.id)
  loop
    v_roll := random();
    continue when v_roll < 0.03;                                       -- did not come
    v_in := r.starts_at - make_interval(mins => (random() * 15)::int);
    if v_roll > 0.92 then v_in := r.starts_at + make_interval(mins => 6 + (random() * 50)::int); end if;  -- late
    insert into public.attendance_events (duty_id, employee_id, kind, punched_at, device_time, lat, lng, accuracy_m, distance_m, selfie_path, offline)
    values (r.id, r.employee_id, 'clock_in', v_in, v_in, r.lat + 0.0003, r.lng, 12, 33, r.employee_id || '/sample.jpg', random() < 0.05);
    if r.ends_at < now() then
      v_out := r.ends_at + make_interval(mins => (random() * 20)::int - 5);
      insert into public.attendance_events (duty_id, employee_id, kind, punched_at, device_time, lat, lng, accuracy_m, distance_m, selfie_path, offline)
      values (r.id, r.employee_id, 'clock_out', v_out, v_out, r.lat, r.lng + 0.0002, 15, 21, r.employee_id || '/sample.jpg', false);
    end if;
    perform public.rebuild_attendance(r.id);
  end loop;
  perform public.queue_attendance_alerts();
end $$;

drop table if exists seed_team;
