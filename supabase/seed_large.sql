-- Large sample: brings the made-up data to 1,000 staff at 40 hotels, for testing speed and
-- the office screens at full size. Every name, place and number is made up.
-- Run after seed.sql, seed_phase2..4 and seed_demo.sql. Never load it into a live database.
-- Safe to run again: it does nothing if the staff are already there.
select setseed(0.7351);

do $$
begin
  if exists (select 1 from public.employees where staff_no between 3000 and 3849) then
    raise exception 'The large sample is already loaded';
  end if;
end $$;

-- 850 more staff (staff no 3000-3849), each with a different name.
with first_names as (
  select a, row_number() over () - 1 as i from unnest(array['Ramesh','Sunita','Bibek','Tenzin','Farida','Grace','Anil',
    'Joseph','Maria','Liza','Noel','Asif','Irfan','Priya','Sanjay','Mohammed','Aisha','Rohan','Kiran','Joy','Angelica',
    'Dawa','Pema','Rina','Suresh','Imran','Fatima','Ramon','Jasmine','Ali','Bishnu','Sabina','Deepak','Hana','Kwame',
    'Esther','Nimal','Chaminda','Rashid','Nadia']) a
), last_names as (
  select b, row_number() over () - 1 as i from unnest(array['Thapa','Rai','Lama','Dorji','Noor','Wanjiru','Kumar','Mensah',
    'Santos','Cruz','Garcia','Khan','Malik','Sharma','Gurung','Shrestha','Reyes','Bautista','Ahmed','Hussain','Pillai',
    'Nair','Tamang','Magar','Mendoza','Perera','Fernando','Osei','Otieno','Begum']) b
), jobs as (
  select array_agg(id order by name) as ids from public.job_roles where name <> 'Supervisor'
), nat as (
  select array['Nepal','India','Philippines','Pakistan','Kenya','Ghana','Sri Lanka','Bangladesh'] as c
)
insert into public.employees (staff_no, full_name, email, phone, nationality, date_of_birth, job_role_id, joined_on)
select 3000 + n, f.a || ' ' || l.b, 'staff' || (3000 + n) || '@example.com',
  '+971 50 ' || lpad((1000000 + n * 7)::text, 7, '0'), nat.c[1 + n % 8],
  date '1975-01-01' + (random() * 10000)::int,
  -- half the staff are housekeeping, as at a real hotel supplier
  case when n % 2 = 0 then (select id from public.job_roles where name = 'Housekeeping') else jobs.ids[1 + (n / 2) % array_length(jobs.ids, 1)] end,
  date '2021-01-01' + (random() * 1800)::int
from generate_series(0, 849) n
cross join jobs cross join nat
join first_names f on f.i = n % 40
join last_names l on l.i = (n / 40 + n) % 30;

insert into public.employee_pay_terms (employee_id, valid_from, basic_fils, allowances_fils)
select id, joined_on, (1200 + 60 * floor(random() * 24))::bigint * 100, (400 + 20 * floor(random() * 26))::bigint * 100
from public.employees where staff_no between 3000 and 3849;

insert into public.employee_bank_accounts (employee_id, method, bank_routing_code, iban_or_card_no, valid_from)
select id, case when random() < 0.67 then 'salary_card'::public.pay_method else 'bank' end,
  '8' || lpad((floor(random() * 100000000))::int::text, 8, '0'),
  'AE07' || lpad((floor(random() * 1e9))::bigint::text, 9, '0') || lpad((floor(random() * 1e9))::bigint::text, 10, '0'), joined_on
from public.employees where staff_no between 3000 and 3849;

-- Documents run out over two to three years; about 1 in 100 has already expired.
insert into public.documents (employee_id, doc_type, number, expires_on)
select e.id, d.doc_type, 'SAMPLE-' || e.staff_no, public.dubai_today() + (-4 + random() * 900)::int
from public.employees e
cross join (values ('passport'::public.doc_type), ('visa_work_permit'), ('emirates_id'), ('medical_insurance'), ('health_card')) d(doc_type)
where e.staff_no between 3000 and 3849;

insert into public.employee_skills (employee_id, skill_id, level)
select e.id, s.id, 1 + (random() * 4)::int
from public.employees e join public.skills s on random() < 0.25
where e.staff_no between 3000 and 3849
on conflict do nothing;

-- 35 more hotels.
insert into public.hotels (name, short_name, address, lat, lng, clock_radius_m, contact_name, contact_phone)
select a || ' ' || b, a, 'Dubai (sample)', 24.98 + n * 0.008, 55.05 + n * 0.008, 200, 'Duty manager (sample)', '+971 4 000 0' || (100 + n)
from (select a, b, row_number() over () as n from unnest(
  array['Amber Gate','Bay Lights','Cedar Court','Coral Point','Desert Pearl','East Wharf','Falcon View','Garden Mile','Gulf Star','Harbour Nine',
        'Ivory Sands','Jade Terrace','Kite Beach','Lagoon Park','Lighthouse','Maple Row','Meridian Sky','North Quay','Oasis Lane','Old Souk',
        'Olive Tree','Palm Square','Pearl Harbour','Quartz','Red Dune','Riverside','Saffron House','Silver Oak','South Pier','Spice Market',
        'Sunset Mile','Teal Bay','Upper Creek','Vista Grand','White Dhow'],
  array['Hotel','Resort','Hotel','Suites','Resort','Hotel','Hotel','Residences','Hotel','Hotel','Resort','Hotel','Resort','Hotel','Hotel','Suites',
        'Hotel','Hotel','Residences','Hotel','Suites','Hotel','Resort','Hotel','Resort','Hotel','Suites','Hotel','Hotel','Hotel','Resort','Resort',
        'Hotel','Hotel','Hotel']) x(a, b)) h
on conflict (name) do nothing;

create temporary table big_team as
with h as (select id, row_number() over (order by name) - 1 as i from public.hotels where contact_name = 'Duty manager (sample)')
select e.id as employee_id, e.staff_no, e.job_role_id, jr.name as job, h.id as hotel_id,
  case when jr.name = 'Driver' then 'Morning' when e.staff_no % 9 = 0 then 'Night'
       when (e.staff_no / 35) % 2 = 0 then 'Morning' else 'Evening' end as shift_name,
  1 + ((e.staff_no + e.staff_no / 35) % 7) as day_off   -- spread over the week inside each hotel
from public.employees e join public.job_roles jr on jr.id = e.job_role_id
join h on h.i = (e.staff_no - 3000) % 35
where e.staff_no between 3000 and 3819;   -- the last 30 have no hotel: they are the relief staff

insert into public.hotel_posts (hotel_id, department, job_role_id, shift_template_id, count_needed, area_note, uniform_note)
select t.hotel_id, t.job, t.job_role_id, st.id, greatest(1, floor(count(*) * 6.0 / 7))::integer, 'Ask the supervisor', 'Uniform, badge'
from big_team t join public.shift_templates st on st.hotel_id is null and st.name = t.shift_name
group by t.hotel_id, t.job, t.job_role_id, st.id;

-- Last week and this week are sent, next week is a draft.
do $$
declare
  v_mon date := date_trunc('week', public.dubai_today())::date;
  d date; r record; v_ok integer := 0; v_skip integer := 0;
begin
  perform set_config('workforce.quiet_duty_alerts', 'on', true);
  for d in select generate_series(v_mon - 7, v_mon + 13, interval '1 day')::date loop
    for r in
      select t.*, hp.id as post_id, st.start_time, st.end_time, st.kind, hp.area_note, hp.uniform_note
      from big_team t
      join public.shift_templates st on st.hotel_id is null and st.name = t.shift_name
      join public.hotel_posts hp on hp.hotel_id = t.hotel_id and hp.job_role_id = t.job_role_id and hp.shift_template_id = st.id
      where t.day_off <> extract(isodow from d) and not (d = public.dubai_today() and t.staff_no % 41 = 5)
    loop
      begin
        insert into public.duties (employee_id, hotel_id, post_id, starts_at, ends_at, break_minutes, department, shift_kind,
          area_note, pickup_time, pickup_place, uniform_note, status, sent_at)
        values (r.employee_id, r.hotel_id, r.post_id, public.dubai_at(d, r.start_time),
          public.dubai_at(d + case when r.end_time <= r.start_time then 1 else 0 end, r.end_time), 60, r.job, r.kind,
          r.area_note, to_char(r.start_time - interval '45 minutes', 'HH24:MI'), 'Staff housing gate (sample)', r.uniform_note,
          case when d < v_mon + 7 then 'sent' else 'draft' end::public.duty_status, case when d < v_mon + 7 then now() end);
        v_ok := v_ok + 1;
      exception when others then v_skip := v_skip + 1;   -- for example an expired document blocks the duty
      end;
    end loop;
  end loop;
  raise notice 'Large sample duties: % added, % blocked by the rules', v_ok, v_skip;
end $$;

-- Clock-ins for duties that have started: most on time, some late, about 1 in 100 never came.
do $$
declare r record; v_in timestamptz; v_roll double precision;
begin
  for r in
    select du.*, t.staff_no, h.lat, h.lng from public.duties du join big_team t on t.employee_id = du.employee_id join public.hotels h on h.id = du.hotel_id
    where du.status = 'sent' and du.starts_at < now() - interval '10 minutes'
  loop
    v_roll := random();
    continue when v_roll < 0.01;
    v_in := case when v_roll > 0.95 then r.starts_at + make_interval(mins => 6 + (random() * 50)::int)
                 else r.starts_at - make_interval(mins => (random() * 15)::int) end;
    insert into public.attendance_events (duty_id, employee_id, kind, punched_at, device_time, lat, lng, accuracy_m, distance_m, selfie_path, offline)
    values (r.id, r.employee_id, 'clock_in', v_in, v_in, r.lat + 0.0003, r.lng, 12, 33, r.employee_id || '/sample.jpg', random() < 0.05);
    if r.ends_at < now() and not (r.work_date = public.dubai_today() - 1 and r.staff_no % 137 = 5) then   -- a few forgot to clock out
      insert into public.attendance_events (duty_id, employee_id, kind, punched_at, device_time, lat, lng, accuracy_m, distance_m, selfie_path, offline)
      values (r.id, r.employee_id, 'clock_out', r.ends_at + interval '4 minutes', r.ends_at + interval '4 minutes', r.lat, r.lng, 15, 21, r.employee_id || '/sample.jpg', false);
    end if;
    perform public.rebuild_attendance(r.id);
  end loop;
end $$;

-- Most people have opened their duties; a few told the office early that they are late or cannot come.
update public.duties set status = 'seen', seen_at = now() - interval '3 hours'
where status = 'sent' and employee_id in (select employee_id from big_team)
  and random() < case when work_date <= public.dubai_today() then 0.96 when work_date = public.dubai_today() + 1 then 0.88 else 0.6 end;
insert into public.duty_reports (duty_id, employee_id, kind, minutes, note)
select x.id, x.employee_id, case when x.n = 2 then 'late' else 'cannot_come' end, case when x.n = 2 then 30 end,
  (array['Fever since last night', 'Bus broke down', 'My son is in hospital'])[x.n]
from (select du.id, du.employee_id, row_number() over (order by md5(du.id::text)) as n from public.duties du
      where du.status in ('sent', 'seen') and du.starts_at between now() + interval '20 minutes' and now() + interval '20 hours'
        and du.employee_id in (select employee_id from big_team)) x where x.n <= 3;

drop table big_team;
analyze;
