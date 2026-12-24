-- Hotel invoices: rates for each job, a live total from signed-off attendance, and numbered tax
-- invoices that cannot be edited once issued. Only the owner and the accountant see any of it.
-- Money is whole fils. A line is always quantity x rate, and VAT is worked out once on the total.

------------------------------------------------------------------------------
-- Who sends the invoice, and who gets it
------------------------------------------------------------------------------
create table public.company_profile (
  id boolean primary key default true check (id),   -- one row
  legal_name text not null check (length(trim(legal_name)) between 2 and 200),
  trn text check (trn ~ '^[0-9]{15}$'),
  licence_no text,
  address text not null check (length(trim(address)) >= 5),
  city text not null default 'Dubai',
  phone text,
  email text,
  bank_name text,
  iban text check (iban ~ '^AE[0-9]{21}$'),
  invoice_prefix text not null default 'INV-' check (invoice_prefix ~ '^[A-Za-z0-9/-]{0,12}$'),
  credit_prefix text not null default 'CN-' check (credit_prefix ~ '^[A-Za-z0-9/-]{0,12}$'),
  vat_bp integer not null default 500 check (vat_bp between 0 and 2500),   -- 500 = 5%
  payment_days integer not null default 30 check (payment_days between 0 and 180),
  next_invoice_no integer not null default 1 check (next_invoice_no >= 1),
  next_credit_no integer not null default 1 check (next_credit_no >= 1),
  updated_at timestamptz not null default now(),
  check (invoice_prefix <> credit_prefix),
  constraint company_vat_needs_trn check (trn is not null or vat_bp = 0)   -- only a registered company may charge VAT
);

create table public.hotel_billing (
  hotel_id uuid primary key references public.hotels (id) on delete cascade,
  legal_name text not null check (length(trim(legal_name)) between 2 and 200),
  trn text check (trn ~ '^[0-9]{15}$'),
  address text not null check (length(trim(address)) >= 5),
  city text not null default 'Dubai',
  email text,
  po_number text,
  payment_days integer check (payment_days between 0 and 180),   -- empty: the company's normal days
  updated_at timestamptz not null default now()
);

-- hotel_id empty: the normal rate for every hotel. A hotel's own rate wins over it.
create table public.hotel_rates (
  id uuid primary key default gen_random_uuid(),
  hotel_id uuid references public.hotels (id) on delete cascade,
  job_role_id uuid not null references public.job_roles (id),
  valid_from date not null,
  unit text not null check (unit in ('hour', 'day')),
  rate_fils bigint not null check (rate_fils between 1 and 10000000),
  ot_rate_fils bigint not null check (ot_rate_fils between 0 and 10000000),   -- for one hour of overtime
  created_at timestamptz not null default now(),
  unique nulls not distinct (hotel_id, job_role_id, valid_from)
);

------------------------------------------------------------------------------
-- Invoices and credit notes, as they were issued
------------------------------------------------------------------------------
create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  doc_type text not null default 'invoice' check (doc_type in ('invoice', 'credit_note')),
  number text not null unique,
  hotel_id uuid not null references public.hotels (id),
  period_month date not null check (extract(day from period_month) = 1),
  issued_on date not null,
  supply_date date not null,
  due_on date not null,
  status text not null default 'issued' check (status in ('issued', 'paid', 'credited')),
  seller jsonb not null,
  buyer jsonb not null,
  net_fils bigint not null check (net_fils >= 0),
  vat_bp integer not null,
  vat_fils bigint not null check (vat_fils >= 0),
  total_fils bigint not null,
  credits_id uuid references public.invoices (id),   -- on a credit note: the invoice it cancels
  reason text,
  paid_on date,
  paid_note text,
  issued_by uuid references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now(),
  check (total_fils = net_fils + vat_fils),
  check ((status = 'paid') = (paid_on is not null)),
  check ((doc_type = 'credit_note') = (credits_id is not null))
);
-- One live invoice for a hotel and month. After a credit note the month can be invoiced again.
create unique index invoices_one_live on public.invoices (hotel_id, period_month) where doc_type = 'invoice' and status <> 'credited';
create unique index invoices_one_credit on public.invoices (credits_id) where credits_id is not null;
create index invoices_month_idx on public.invoices (period_month);

create table public.invoice_lines (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices (id) on delete cascade,
  sort integer not null,
  description text not null,
  quantity numeric(12, 2) not null,
  unit text not null check (unit in ('hour', 'day', 'item')),
  rate_fils bigint not null,
  net_fils bigint not null check (net_fils = round(quantity * rate_fils)),
  unique (invoice_id, sort)
);

-- Transport, uniforms or a discount, added by hand before the invoice is issued.
create table public.invoice_extras (
  id uuid primary key default gen_random_uuid(),
  hotel_id uuid not null references public.hotels (id) on delete cascade,
  period_month date not null check (extract(day from period_month) = 1),
  description text not null check (length(trim(description)) between 2 and 200),
  quantity numeric(12, 2) not null default 1 check (quantity > 0),
  rate_fils bigint not null check (rate_fils <> 0 and abs(rate_fils) <= 100000000),   -- below zero: a discount
  created_at timestamptz not null default now()
);
create index invoice_extras_idx on public.invoice_extras (hotel_id, period_month);

do $$
declare t text;
begin
  foreach t in array array['company_profile', 'hotel_billing', 'hotel_rates', 'invoices', 'invoice_lines', 'invoice_extras'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.staff_can(''owner'', ''accountant''))', t || '_read', t);
    if t <> 'invoice_lines' then
      execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.write_audit()', 'audit_' || t, t);
    end if;
  end loop;
  foreach t in array array['hotel_billing', 'hotel_rates', 'invoice_extras'] loop
    execute format('create policy %I on public.%I for all to authenticated using (public.staff_can(''owner'', ''accountant'')) with check (public.staff_can(''owner'', ''accountant''))', t || '_write', t);
  end loop;
  foreach t in array array['company_profile', 'hotel_billing'] loop
    execute format('create trigger %I before update on public.%I for each row execute function public.touch_updated_at()', 'touch_' || t, t);
  end loop;
end $$;
-- Issued invoices change only through the functions below.
revoke insert, update, delete, truncate on public.company_profile, public.invoices, public.invoice_lines from authenticated;

-- The next numbers are never typed over, so two invoices can never share a number.
create or replace function public.save_company_profile(p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.staff_can('owner', 'accountant') then
    raise exception 'APP_DENIED: Only the owner or the accountant can change company details';
  end if;
  insert into public.company_profile as c (id, legal_name, trn, licence_no, address, city, phone, email, bank_name, iban, invoice_prefix, credit_prefix, vat_bp, payment_days)
  values (true, trim(p ->> 'legal_name'), nullif(regexp_replace(p ->> 'trn', '\s', '', 'g'), ''), nullif(trim(p ->> 'licence_no'), ''), trim(p ->> 'address'),
    coalesce(nullif(trim(p ->> 'city'), ''), 'Dubai'), nullif(trim(p ->> 'phone'), ''), nullif(trim(p ->> 'email'), ''), nullif(trim(p ->> 'bank_name'), ''),
    nullif(upper(regexp_replace(p ->> 'iban', '\s', '', 'g')), ''), coalesce(p ->> 'invoice_prefix', 'INV-'), coalesce(p ->> 'credit_prefix', 'CN-'),
    coalesce((p ->> 'vat_bp')::integer, 500), coalesce((p ->> 'payment_days')::integer, 30))
  on conflict (id) do update set legal_name = excluded.legal_name, trn = excluded.trn, licence_no = excluded.licence_no, address = excluded.address,
    city = excluded.city, phone = excluded.phone, email = excluded.email, bank_name = excluded.bank_name, iban = excluded.iban,
    invoice_prefix = excluded.invoice_prefix, credit_prefix = excluded.credit_prefix, vat_bp = excluded.vat_bp, payment_days = excluded.payment_days;
end $$;

------------------------------------------------------------------------------
-- What a month comes to, live from attendance
------------------------------------------------------------------------------
-- One row for each hotel, job and rate. The job is the post's job, which is what the hotel asked for.
create or replace function public.invoice_work(p_month date, p_hotel uuid default null)
returns table (hotel_id uuid, job_role_id uuid, job text, unit text, rate_fils bigint, ot_rate_fils bigint,
  staff integer, days integer, normal_minutes bigint, ot_minutes bigint)
language sql stable security definer set search_path = '' as $$
  with worked as (
    select ar.hotel_id as h, coalesce(hp.job_role_id, e.job_role_id) as j, ar.work_date as d, ar.employee_id as e,
      ar.worked_minutes - coalesce(ar.overtime_minutes, 0) as normal, coalesce(ar.overtime_minutes, 0) as ot
    from public.attendance_records ar
    join public.duties du on du.id = ar.duty_id
    join public.employees e on e.id = ar.employee_id
    left join public.hotel_posts hp on hp.id = du.post_id
    where ar.work_date between date_trunc('month', p_month)::date and public.month_end(p_month)
      and du.status in ('sent', 'seen') and coalesce(ar.worked_minutes, 0) > 0
      and (p_hotel is null or ar.hotel_id = p_hotel)
  ),
  priced as materialized (
    select x.h, x.j, x.d, r.unit, r.rate_fils, r.ot_rate_fils
    from (select distinct w.h, w.j, w.d from worked w) x
    left join lateral (
      select hr.unit, hr.rate_fils, hr.ot_rate_fils from public.hotel_rates hr
      where hr.job_role_id = x.j and (hr.hotel_id = x.h or hr.hotel_id is null) and hr.valid_from <= x.d
      order by (hr.hotel_id is not null) desc, hr.valid_from desc limit 1) r on true
  )
  select w.h, w.j, jr.name, p.unit, p.rate_fils, p.ot_rate_fils, count(distinct w.e)::integer, count(*)::integer, sum(w.normal)::bigint, sum(w.ot)::bigint
  from worked w
  join priced p on p.h = w.h and p.j = w.j and p.d = w.d
  join public.job_roles jr on jr.id = w.j
  group by w.h, w.j, jr.name, p.unit, p.rate_fils, p.ot_rate_fils
$$;

-- The lines an invoice would have now. Work without a rate is left out here and reported on the board.
create or replace function public.invoice_draft_lines(p_month date, p_hotel uuid default null)
returns table (hotel_id uuid, sort integer, description text, quantity numeric, unit text, rate_fils bigint, net_fils bigint, extra_id uuid)
language sql stable security definer set search_path = '' as $$
  with w as (select * from public.invoice_work(p_month, p_hotel) x where x.rate_fils is not null),
  l as (
    select w.hotel_id as h, 1 as part, w.job as name, w.rate_fils as r,
      w.job || case when w.unit = 'day' then ', days worked' else ', normal hours' end || ' (' || w.staff || ' staff)' as txt,
      case when w.unit = 'day' then w.days::numeric else round(w.normal_minutes / 60.0, 2) end as qty, w.unit as u, null::uuid as ex
    from w
    union all
    select w.hotel_id, 2, w.job, w.ot_rate_fils, w.job || ', overtime hours', round(w.ot_minutes / 60.0, 2), 'hour', null
    from w where w.ot_minutes > 0 and w.ot_rate_fils > 0
    union all
    select x.hotel_id, 3, to_char(x.created_at, 'YYYYMMDDHH24MISSUS'), x.rate_fils, x.description, x.quantity, 'item', x.id
    from public.invoice_extras x where x.period_month = date_trunc('month', p_month)::date and (p_hotel is null or x.hotel_id = p_hotel)
  )
  select l.h, row_number() over (partition by l.h order by (l.part = 3), l.name, l.part, l.r)::integer, l.txt, l.qty, l.u, l.r, round(l.qty * l.r)::bigint, l.ex
  from l where l.qty > 0
$$;

create or replace function public.invoice_vat(p_net bigint, p_vat_bp integer) returns bigint
language sql immutable set search_path = '' as $$ select round(p_net * p_vat_bp / 10000.0)::bigint $$;

-- Every hotel for a month: its invoice, or what it comes to and what is still missing.
create or replace function public.invoice_board(p_month date)
returns table (hotel_id uuid, hotel_name text, hotel_short text, staff integer, hours numeric, net_fils bigint, vat_fils bigint, total_fils bigint,
  problems text[], jobs_without_rate text[], signed_to date, invoice_id uuid, number text, status text, issued_on date, due_on date, paid_on date)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_month date := date_trunc('month', p_month)::date;
  v_end date := public.month_end(p_month);
  c public.company_profile%rowtype;
begin
  if not public.staff_can('owner', 'accountant') then
    raise exception 'APP_DENIED: Only the owner or the accountant can see invoices';
  end if;
  select * into c from public.company_profile;
  return query
  with work as materialized (select * from public.invoice_work(v_month)),
  w as (
    select x.hotel_id as h, round(sum(x.normal_minutes + x.ot_minutes) / 60.0, 1) as hours,
      array_agg(distinct x.job) filter (where x.rate_fils is null) as no_rate
    from work x group by 1
  ),
  people as (
    select ar.hotel_id as h, count(distinct ar.employee_id)::integer as n from public.attendance_records ar
    where ar.work_date between v_month and v_end and coalesce(ar.worked_minutes, 0) > 0 group by 1
  ),
  net as (select l.hotel_id as h, sum(l.net_fils)::bigint as net from public.invoice_draft_lines(v_month) l group by 1),
  so as (select s.hotel_id as h, max(s.to_date) as signed_to from public.attendance_signoffs s group by 1),
  base as (
    select h.id, h.name, h.short_name, coalesce(people.n, 0) as staff, coalesce(w.hours, 0) as hours, i as inv,
      coalesce(i.net_fils, net.net, 0) as net, so.signed_to,
      case when i.id is not null then '{}'::text[] else array_remove(array[
        case when v_end >= public.dubai_today() then 'month_running' end,
        case when w.h is not null and (so.signed_to is null or so.signed_to < v_end) then 'not_signed_off' end,
        case when w.no_rate is not null then 'no_rate' end,
        case when hb.hotel_id is null then 'no_client' end,
        case when c.id is null then 'no_company' end,
        case when coalesce(net.net, 0) < 0 then 'below_zero' end], null) end as problems,
      coalesce(w.no_rate, '{}') as no_rate
    from public.hotels h
    left join w on w.h = h.id
    left join people on people.h = h.id
    left join net on net.h = h.id
    left join so on so.h = h.id
    left join public.hotel_billing hb on hb.hotel_id = h.id
    left join public.invoices i on i.hotel_id = h.id and i.period_month = v_month and i.doc_type = 'invoice' and i.status <> 'credited'
    where w.h is not null or net.h is not null or i.id is not null
  )
  select b.id, b.name, b.short_name, b.staff, b.hours, b.net,
    coalesce((b.inv).vat_fils, public.invoice_vat(greatest(b.net, 0), coalesce(c.vat_bp, 500))),
    coalesce((b.inv).total_fils, b.net + public.invoice_vat(greatest(b.net, 0), coalesce(c.vat_bp, 500))),
    b.problems, b.no_rate, b.signed_to, (b.inv).id, (b.inv).number, (b.inv).status, (b.inv).issued_on, (b.inv).due_on, (b.inv).paid_on
  from base b order by b.name;
end $$;

-- One hotel's month before it is issued, for the invoice page.
create or replace function public.invoice_preview(p_hotel uuid, p_month date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_board jsonb;
begin
  select to_jsonb(b) into v_board from public.invoice_board(p_month) b where b.hotel_id = p_hotel;
  if v_board is null then return null; end if;
  return v_board || jsonb_build_object(
    'seller', (select to_jsonb(c) - 'next_invoice_no' - 'next_credit_no' from public.company_profile c),
    'buyer', (select to_jsonb(b) from public.hotel_billing b where b.hotel_id = p_hotel),
    'lines', coalesce((select jsonb_agg(to_jsonb(l) order by l.sort) from public.invoice_draft_lines(p_month, p_hotel) l), '[]'));
end $$;

------------------------------------------------------------------------------
-- Issue, credit, paid
------------------------------------------------------------------------------
-- Issue the invoices that are ready. A hotel with something missing is left, with the reason.
create or replace function public.issue_invoices(p_month date, p_hotels uuid[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  c public.company_profile%rowtype;
  hb public.hotel_billing%rowtype;
  b record;
  v_id uuid; v_net bigint; v_vat bigint;
  v_done integer := 0; v_total bigint := 0; v_left jsonb := '[]';
begin
  if not public.staff_can('owner', 'accountant') then
    raise exception 'APP_DENIED: Only the owner or the accountant can issue invoices';
  end if;
  -- The lock keeps the numbers in one unbroken order when two people issue at the same time.
  select * into c from public.company_profile for update;
  if not found then raise exception 'APP_INVOICE: Add your company details first'; end if;
  for b in select * from public.invoice_board(v_month) x where x.hotel_id = any (p_hotels) and x.invoice_id is null order by x.hotel_name loop
    if cardinality(b.problems) > 0 then
      v_left := v_left || jsonb_build_object('hotel_id', b.hotel_id, 'hotel', b.hotel_short, 'problems', to_jsonb(b.problems));
      continue;
    end if;
    select * into hb from public.hotel_billing x where x.hotel_id = b.hotel_id;
    insert into public.invoices (number, hotel_id, period_month, issued_on, supply_date, due_on, seller, buyer, net_fils, vat_bp, vat_fils, total_fils)
    values (c.invoice_prefix || lpad(c.next_invoice_no::text, greatest(5, length(c.next_invoice_no::text)), '0'), b.hotel_id, v_month, public.dubai_today(),
      public.month_end(v_month), public.dubai_today() + coalesce(hb.payment_days, c.payment_days),
      to_jsonb(c) - array['id', 'next_invoice_no', 'next_credit_no', 'updated_at', 'invoice_prefix', 'credit_prefix'],
      (to_jsonb(hb) - array['hotel_id', 'updated_at']) || jsonb_build_object('site', b.hotel_name), 0, c.vat_bp, 0, 0)
    returning id into v_id;
    insert into public.invoice_lines (invoice_id, sort, description, quantity, unit, rate_fils, net_fils)
    select v_id, l.sort, l.description, l.quantity, l.unit, l.rate_fils, l.net_fils from public.invoice_draft_lines(v_month, b.hotel_id) l;
    select coalesce(sum(l.net_fils), 0) into v_net from public.invoice_lines l where l.invoice_id = v_id;
    v_vat := public.invoice_vat(v_net, c.vat_bp);
    update public.invoices set net_fils = v_net, vat_fils = v_vat, total_fils = v_net + v_vat where id = v_id;
    c.next_invoice_no := c.next_invoice_no + 1;
    v_done := v_done + 1;
    v_total := v_total + v_net + v_vat;
  end loop;
  update public.company_profile set next_invoice_no = c.next_invoice_no where id and next_invoice_no <> c.next_invoice_no;
  return jsonb_build_object('done', v_done, 'total_fils', v_total, 'left', v_left);
end $$;

-- An issued invoice is never edited. A credit note cancels all of it, and the month can be invoiced again.
create or replace function public.credit_invoice(p_invoice uuid, p_reason text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  c public.company_profile%rowtype;
  i public.invoices%rowtype;
  v_id uuid;
begin
  if not public.staff_can('owner', 'accountant') then
    raise exception 'APP_DENIED: Only the owner or the accountant can cancel an invoice';
  end if;
  if length(trim(coalesce(p_reason, ''))) < 3 then
    raise exception 'APP_INVOICE: Write why the invoice is cancelled';
  end if;
  select * into c from public.company_profile for update;
  select * into i from public.invoices where id = p_invoice for update;
  if not found or i.doc_type <> 'invoice' then raise exception 'APP_INVOICE: Invoice not found'; end if;
  if i.status = 'credited' then raise exception 'APP_INVOICE: This invoice is already cancelled'; end if;
  if i.status = 'paid' then raise exception 'APP_INVOICE: This invoice is marked as paid. Undo the payment first'; end if;
  insert into public.invoices (doc_type, number, hotel_id, period_month, issued_on, supply_date, due_on, seller, buyer, net_fils, vat_bp, vat_fils, total_fils, credits_id, reason)
  values ('credit_note', c.credit_prefix || lpad(c.next_credit_no::text, greatest(5, length(c.next_credit_no::text)), '0'), i.hotel_id, i.period_month, public.dubai_today(),
    i.supply_date, public.dubai_today(), i.seller, i.buyer, i.net_fils, i.vat_bp, i.vat_fils, i.total_fils, i.id, trim(p_reason))
  returning id into v_id;
  insert into public.invoice_lines (invoice_id, sort, description, quantity, unit, rate_fils, net_fils)
  select v_id, l.sort, l.description, l.quantity, l.unit, l.rate_fils, l.net_fils from public.invoice_lines l where l.invoice_id = i.id;
  update public.company_profile set next_credit_no = next_credit_no + 1 where id;
  update public.invoices set status = 'credited' where id = i.id;
  return v_id;
end $$;

-- p_paid_on empty: undo.
create or replace function public.set_invoices_paid(p_invoices uuid[], p_paid_on date, p_note text default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare v_n integer;
begin
  if not public.staff_can('owner', 'accountant') then
    raise exception 'APP_DENIED: Only the owner or the accountant can mark invoices as paid';
  end if;
  if p_paid_on > public.dubai_today() then
    raise exception 'APP_INVOICE: The payment date cannot be in the future';
  end if;
  if exists (select 1 from public.invoices i where i.id = any (p_invoices) and p_paid_on < i.issued_on) then
    raise exception 'APP_INVOICE: The payment date is before the invoice date';
  end if;
  update public.invoices set status = case when p_paid_on is null then 'issued' else 'paid' end, paid_on = p_paid_on,
    paid_note = case when p_paid_on is not null then nullif(trim(p_note), '') end
  where id = any (p_invoices) and doc_type = 'invoice' and status = case when p_paid_on is null then 'paid' else 'issued' end;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

------------------------------------------------------------------------------
-- Who can run what
------------------------------------------------------------------------------
revoke all on function public.invoice_work(date, uuid), public.invoice_draft_lines(date, uuid), public.invoice_vat(bigint, integer) from public, anon, authenticated;
do $$
declare f text;
begin
  foreach f in array array['public.save_company_profile(jsonb)', 'public.invoice_board(date)', 'public.invoice_preview(uuid, date)', 'public.issue_invoices(date, uuid[])',
    'public.credit_invoice(uuid, text)', 'public.set_invoices_paid(uuid[], date, text)']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  alter function public.issue_invoices(date, uuid[]) set statement_timeout = '60s';
end $$;
