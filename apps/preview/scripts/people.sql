insert into staff_invites(email,role,full_name) values ('owner@example.com','owner','Sample Owner'),('ops@example.com','operations','Sample Operations'),
 ('hr@example.com','hr','Sample HR'),('acc@example.com','accountant','Sample Accountant') on conflict do nothing;
insert into auth.users(email) values ('owner@example.com'),('ops@example.com'),('hr@example.com'),('acc@example.com');
-- One staff member for the staff app: works tonight, some duties not confirmed yet.
update employees set email='staff@example.com' where id=(select d.employee_id from duties d join employees e on e.id=d.employee_id
  where d.starts_at > now() + interval '4 hours' and d.starts_at < now() + interval '14 hours' and d.status in ('sent','seen') and d.pickup_time is not null and not exists (select 1 from duty_reports r where r.employee_id=d.employee_id)
  order by (select count(*) from duties x where x.employee_id=d.employee_id and x.starts_at>now() and x.status in ('sent','seen')) desc, e.staff_no limit 1);
update duties set status='sent', seen_at=null where employee_id=(select id from employees where email='staff@example.com') and starts_at>now() and status='seen';
insert into auth.users(email) values ('staff@example.com');
-- Logins for most staff (test copy only), so message reads and alerts look like real use.
insert into auth.users(email) select email from employees where status='active' and email is not null and email <> 'staff@example.com' and staff_no % 12 <> 0;
