-- Most of the made-up hotels have no fixed week: they need staff only on the days picked in the weekly schedule.
-- Days that are over keep what was needed then. From tomorrow every such hotel has its own days, and next week is still to be picked.
update hotels h set fixed_week = false from (select id, row_number() over (order by name) n from hotels where active) x where x.id = h.id and (x.n % 5 in (1, 2, 4) or h.name like 'Creek Lantern%');
create temp table picked as
select h.id as hotel_id, h.name, row_number() over (order by h.name) as n from hotels h where h.active and not h.fixed_week;
-- Off days (5 is Friday). Creek Lantern needs people tomorrow and nobody the day after.
create temp table off_day as
select p.hotel_id, dubai_today() + g as d from picked p cross join generate_series(1, 6 - extract(isodow from dubai_today())::int + 1) g
where extract(isodow from dubai_today() + g)::int = any (case when p.name like 'Creek Lantern%' then '{6}'::int[] when p.n % 4 = 0 then '{6}' when p.n % 4 = 1 then '{7}' when p.n % 4 = 2 then '{5,7}' else '{6,7}' end);
insert into post_days (post_id, work_date, needed)
select hp.id, d.d, hp.count_needed from picked p join hotel_posts hp on hp.hotel_id = p.hotel_id
cross join (select generate_series(date_trunc('week', dubai_today())::date - 28, date_trunc('week', dubai_today())::date + 6, interval '1 day')::date as d) d
where d.d between hp.valid_from and coalesce(hp.valid_to, 'infinity') and extract(isodow from d.d)::smallint = any (hp.weekdays)
  and not exists (select 1 from off_day o where o.hotel_id = p.hotel_id and o.d = d.d);
do $$
declare r record;
begin
  for r in select du.id from duties du join picked p on p.hotel_id = du.hotel_id
           where du.status = 'draft' or (du.post_id is not null and exists (select 1 from off_day o where o.hotel_id = du.hotel_id and o.d = du.work_date)) loop
    begin delete from duties where id = r.id; exception when foreign_key_violation then null; end;   -- somebody asked to swap it: it stays
  end loop;
end $$;
