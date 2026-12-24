-- Sample data for building and testing. Every name, number and date here is
-- made up. Never load this into a live database.
-- 150 staff (staff no 2000-2149), pay terms, salary card or bank, documents.
select setseed(0.4223);

with first_names(a) as (
  select unnest(array['Ramesh','Sunita','Bibek','Tenzin','Farida','Grace','Anil','Joseph','Maria','Liza',
    'Noel','Asif','Irfan','Priya','Sanjay','Mohammed','Aisha','Rohan','Kiran','Joy','Angelica','Dawa',
    'Pema','Rina','Suresh','Imran','Fatima','Ramon','Jasmine','Ali'])
), last_names(b) as (
  select unnest(array['Thapa','Rai','Lama','Dorji','Noor','Wanjiru','Kumar','Mensah','Santos','Cruz',
    'Garcia','Khan','Malik','Sharma','Gurung','Shrestha','Reyes','Bautista','Ahmed','Hussain','Pillai',
    'Nair','Tamang','Magar','Mendoza'])
), nat(c) as (
  select unnest(array['Nepal','India','Philippines','Pakistan','Kenya','Ghana','Sri Lanka','Bangladesh'])
), people as (
  select g as n,
    (select a from first_names order by random() + g * 0 limit 1) as first_name,
    (select b from last_names order by random() + g * 0 limit 1) as last_name,
    (select c from nat order by random() + g * 0 limit 1) as nationality,
    (select id from public.job_roles where name <> 'Supervisor' order by random() + g * 0 limit 1) as job_role_id,
    date '2021-01-01' + (random() * 1800)::int as joined_on,
    date '1975-01-01' + (random() * 10000)::int as dob
  from generate_series(0, 149) g
)
insert into public.employees (staff_no, full_name, email, phone, nationality, date_of_birth, job_role_id, joined_on)
select 2000 + n,
  first_name || ' ' || last_name,
  'staff' || (2000 + n) || '@example.com',
  '+971 5' || (floor(random() * 6))::int || ' ' || lpad((floor(random() * 10000000))::int::text, 7, '0'),
  nationality, dob, job_role_id, joined_on
from people;

-- Pay: basic 1,200-2,600 AED in steps of 60, allowances 400-900 in steps of 20. Stored in fils.
insert into public.employee_pay_terms (employee_id, valid_from, basic_fils, allowances_fils)
select id, joined_on,
  (1200 + 60 * floor(random() * 24))::bigint * 100,
  (400 + 20 * floor(random() * 26))::bigint * 100
from public.employees where staff_no between 2000 and 2149;

-- Two in three on a salary card, the rest on a bank account.
insert into public.employee_bank_accounts (employee_id, method, bank_routing_code, iban_or_card_no, valid_from)
select id,
  case when random() < 0.67 then 'salary_card'::public.pay_method else 'bank' end,
  '8' || lpad((floor(random() * 100000000))::int::text, 8, '0'),
  'AE07' || lpad((floor(random() * 1e9))::bigint::text, 9, '0') || lpad((floor(random() * 1e9))::bigint::text, 10, '0'),
  joined_on
from public.employees where staff_no between 2000 and 2149;

-- Documents: expiry dates spread from a few days ago to three years ahead,
-- so the 90 / 60 / 30 / 7 day alerts have something to show.
insert into public.documents (employee_id, doc_type, number, expires_on)
select e.id, d.doc_type,
  case d.doc_type when 'passport' then chr(65 + (random() * 25)::int) || lpad((floor(random() * 10000000))::int::text, 7, '0')
                  when 'emirates_id' then '784-' || (1975 + (random() * 30)::int) || '-' || lpad((floor(random() * 10000000))::int::text, 7, '0') || '-' || (random() * 9)::int
                  else null end,
  public.dubai_today() + (-10 + random() * 1100)::int
from public.employees e
cross join (values ('passport'::public.doc_type), ('visa_work_permit'), ('emirates_id'), ('medical_insurance'), ('health_card')) d(doc_type)
where e.staff_no between 2000 and 2149;

-- A few languages and skills.
insert into public.employee_skills (employee_id, skill_id, level)
select e.id, s.id, 1 + (random() * 4)::int
from public.employees e
join public.skills s on random() < 0.25
where e.staff_no between 2000 and 2149
on conflict do nothing;
