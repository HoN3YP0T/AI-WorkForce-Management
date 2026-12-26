-- Nothing is planned ahead: every made-up hotel starts empty, and staff go there only when the office sends them.
-- Weeks that are over keep what was needed then. This week shows who was sent, nobody is still to be found.
insert into post_days (post_id, work_date, needed)
select n.post_id, n.work_date, n.needed from post_needs(date_trunc('week', dubai_today())::date - 28, date_trunc('week', dubai_today())::date - 1) n;
insert into post_days (post_id, work_date, needed)
select du.post_id, du.work_date, count(*) from duties du where du.work_date between date_trunc('week', dubai_today())::date and dubai_today() and du.post_id is not null and du.status <> 'cancelled' and du.employee_id is not null group by 1, 2;
update hotels set fixed_week = false;
create temp table ahead as select id from duties where work_date > dubai_today() or (work_date = dubai_today() and (status = 'draft' or employee_id is null));
delete from swap_requests where duty_id in (select id from ahead);   -- a swap needs a duty
delete from duty_changes where duty_id in (select id from ahead);
delete from duties where id in (select id from ahead);
