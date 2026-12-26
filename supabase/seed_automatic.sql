-- Sample data for the automatic part. Run last, once an owner login exists.
-- Turns every part on except planning next week, removes next week's drafts, adds a few new
-- papers sent by staff, and lets it work once. Made-up staff only.
update public.auto_settings set active = key <> 'next_week';
delete from public.duties where status = 'draft' and work_date >= date_trunc('week', public.dubai_today())::date + 7;

insert into public.document_updates (employee_id, doc_type, number, expires_on, file_path, created_at)
select d.employee_id, d.doc_type, 'SAMPLE-' || (70000 + d.n), public.dubai_today() + 700 + d.n::int, d.employee_id || '/new/sample.jpg', now() - make_interval(hours => d.n::int * 3)
from (select x.employee_id, x.doc_type, row_number() over (order by x.expires_on, x.employee_id) as n
      from public.documents x join public.employees e on e.id = x.employee_id and e.status = 'active'
      where x.doc_type in ('visa_work_permit', 'emirates_id', 'medical_insurance') and x.expires_on between public.dubai_today() and public.dubai_today() + 30) d
where d.n <= 4 and not exists (select 1 from public.document_updates);

select public.auto_run();
