-- Demo data for trying every feature.
-- Run after seed.sql and seed_phase2..4. Made-up staff only. Safe to run again.
--
-- 1. Relief staff: 6 people per job have no duties from now on, so "Give duty" and "Fill a post"
--    have people under 48 hours a week. Their sent duties are cancelled (as the app does);
--    drafts are removed.
-- 2. Documents: expired documents are renewed for 2 years, except for 3 people kept with an
--    expired document so the expiry alert and the "document expired" block can still be seen.
-- 3. Demo logins: set with the :demo_emails list below (emails of the tester), see docs/SETUP.md.

drop table if exists demo_expired;
create temporary table demo_expired as
select distinct d.employee_id
from (select distinct on (employee_id, doc_type) employee_id, doc_type, expires_on
      from public.documents
      where doc_type in ('passport', 'visa_work_permit', 'emirates_id', 'medical_insurance', 'health_card')
      order by employee_id, doc_type, expires_on desc) d
where d.expires_on < public.dubai_today();

-- Keep 3 with an expired document (lowest staff numbers), renew the rest.
insert into public.documents (employee_id, doc_type, number, issued_on, expires_on)
select d.employee_id, d.doc_type, d.number, public.dubai_today(), public.dubai_today() + interval '2 years'
from (select distinct on (doc.employee_id, doc.doc_type) doc.*
      from public.documents doc
      where doc.doc_type in ('passport', 'visa_work_permit', 'emirates_id', 'medical_insurance', 'health_card')
      order by doc.employee_id, doc.doc_type, doc.expires_on desc) d
join public.employees e on e.id = d.employee_id
where d.expires_on < public.dubai_today()
  and d.employee_id not in (select x.employee_id from demo_expired x join public.employees e2 on e2.id = x.employee_id
                            order by e2.staff_no limit 3);

-- Relief staff: per roster job, the 6 highest staff numbers with valid documents and no login.
drop table if exists demo_relief;
create temporary table demo_relief as
select employee_id from (
  select e.id as employee_id, row_number() over (partition by e.job_role_id order by e.staff_no desc) as n
  from public.employees e
  join public.job_roles jr on jr.id = e.job_role_id and jr.name in ('Housekeeping', 'Steward', 'Waiter', 'Front desk', 'Driver')
  where e.status = 'active' and e.staff_no between 2000 and 2149
    and not exists (select 1 from public.profiles p where p.employee_id = e.id)
    and e.id not in (select employee_id from demo_expired)
) x where n <= 6;

delete from public.duties du
using demo_relief r
where du.employee_id = r.employee_id and du.status = 'draft' and du.starts_at > now();

update public.duties du set status = 'cancelled'
from demo_relief r
where du.employee_id = r.employee_id and du.status in ('sent', 'seen') and du.starts_at > now()
  and not exists (select 1 from public.attendance_events ev where ev.duty_id = du.id);

select (select count(*) from demo_relief) as relief_staff,
       (select count(*) from demo_expired) - 3 as renewed_people;
