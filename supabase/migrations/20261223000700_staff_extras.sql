-- Staff extras:
-- letter requests, office notice board, housing and transport, thank-you notes from hotels, and an
-- end-of-service gratuity estimate. New tables only; no approved table is changed.

------------------------------------------------------------------------------
-- Letter requests: salary certificate, NOC, experience letter
------------------------------------------------------------------------------
create type public.letter_kind as enum ('salary_certificate', 'noc', 'experience', 'other');
create type public.letter_status as enum ('requested', 'ready', 'declined');

create table public.letter_requests (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id),
  kind public.letter_kind not null,
  purpose text not null check (length(trim(purpose)) between 2 and 300),   -- e.g. "For a bank loan at ADCB"
  status public.letter_status not null default 'requested',
  office_note text check (office_note is null or length(office_note) <= 500),
  file_path text,                       -- in staff-documents: <employee_id>/letters/<file>
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  done_at timestamptz,
  done_by uuid references public.profiles (id)
);
create index letter_requests_employee_idx on public.letter_requests (employee_id, created_at desc);

------------------------------------------------------------------------------
-- Notice board: office news for all staff
------------------------------------------------------------------------------
create table public.notices (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) between 2 and 120),
  body text not null check (length(trim(body)) between 2 and 2000),
  until_date date,                      -- hidden after this day; empty = until removed
  posted_by uuid references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

------------------------------------------------------------------------------
-- Housing and transport (one row per person)
------------------------------------------------------------------------------
create table public.employee_housing (
  employee_id uuid primary key references public.employees (id),
  building text check (building is null or length(building) <= 120),
  room text check (room is null or length(room) <= 40),
  area text check (area is null or length(area) <= 120),
  pickup_place text check (pickup_place is null or length(pickup_place) <= 120),
  pickup_time text check (pickup_time is null or length(pickup_time) <= 40),
  note text check (note is null or length(note) <= 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

------------------------------------------------------------------------------
-- Thank-you notes (good feedback from a hotel or the office)
------------------------------------------------------------------------------
create table public.commendations (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id),
  on_date date not null default public.dubai_today(),
  hotel_id uuid references public.hotels (id),
  note text not null check (length(trim(note)) between 5 and 500),
  given_by uuid references public.profiles (id) default auth.uid(),
  created_at timestamptz not null default now()
);
create index commendations_employee_idx on public.commendations (employee_id, on_date desc);

------------------------------------------------------------------------------
-- updated_at and change history
------------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['letter_requests', 'notices', 'employee_housing'] loop
    execute format('create trigger touch_%1$s before update on public.%1$I
                    for each row execute function public.touch_updated_at()', t);
  end loop;
  foreach t in array array['letter_requests', 'notices', 'employee_housing', 'commendations'] loop
    execute format('create trigger audit_%1$s after insert or update or delete on public.%1$I
                    for each row execute function public.write_audit()', t);
  end loop;
end $$;

------------------------------------------------------------------------------
-- Who can see and change what
------------------------------------------------------------------------------
alter table public.letter_requests enable row level security;
alter table public.notices enable row level security;
alter table public.employee_housing enable row level security;
alter table public.commendations enable row level security;
revoke all on public.letter_requests, public.notices, public.employee_housing, public.commendations from anon;

-- Letters: the person and HR/owner read; changes only through ask_letter and answer_letter.
create policy letters_read on public.letter_requests for select to authenticated
  using (public.staff_can('owner', 'hr') or employee_id = public.my_employee_id());
revoke insert, update, delete, truncate on public.letter_requests from authenticated;

-- Notices: every signed-in person reads current ones; office posts and removes.
create policy notices_read on public.notices for select to authenticated
  using (until_date is null or until_date >= public.dubai_today() or public.staff_can('owner', 'hr', 'operations'));
create policy notices_write on public.notices for insert to authenticated
  with check (public.staff_can('owner', 'hr', 'operations'));
create policy notices_change on public.notices for update to authenticated
  using (public.staff_can('owner', 'hr', 'operations')) with check (public.staff_can('owner', 'hr', 'operations'));
create policy notices_remove on public.notices for delete to authenticated
  using (public.staff_can('owner', 'hr', 'operations'));

-- Housing: the person reads their own; office reads and writes.
create policy housing_read on public.employee_housing for select to authenticated
  using (public.staff_can('owner', 'hr', 'operations') or employee_id = public.my_employee_id());
create policy housing_insert on public.employee_housing for insert to authenticated
  with check (public.staff_can('owner', 'hr', 'operations'));
create policy housing_update on public.employee_housing for update to authenticated
  using (public.staff_can('owner', 'hr', 'operations')) with check (public.staff_can('owner', 'hr', 'operations'));

-- Thank-you notes: the person reads their own; office adds. Kept, not edited.
create policy commendations_read on public.commendations for select to authenticated
  using (public.staff_can('owner', 'hr', 'operations') or employee_id = public.my_employee_id());
create policy commendations_insert on public.commendations for insert to authenticated
  with check (public.staff_can('owner', 'hr', 'operations'));
revoke update, delete, truncate on public.commendations from authenticated;

------------------------------------------------------------------------------
-- Letters: ask and answer
------------------------------------------------------------------------------
create or replace function public.ask_letter(p_kind public.letter_kind, p_purpose text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_emp uuid := public.my_employee_id();
  v_id uuid;
  v_name text;
  v_label text := case p_kind when 'salary_certificate' then 'Salary certificate' when 'noc' then 'NOC'
                              when 'experience' then 'Experience letter' else 'Letter' end;
begin
  if v_emp is null then
    raise exception 'APP_DENIED: Only staff can ask for a letter';
  end if;
  if exists (select 1 from public.letter_requests where employee_id = v_emp and kind = p_kind and status = 'requested') then
    raise exception 'APP_LETTER: You already asked for this letter. The office will answer soon.';
  end if;
  insert into public.letter_requests (employee_id, kind, purpose) values (v_emp, p_kind, trim(p_purpose)) returning id into v_id;
  select full_name into v_name from public.employees where id = v_emp;
  perform public.notify(array(select id from public.profiles where role in ('owner', 'hr') and active), 'letter_request',
    v_label || ' asked', v_name || ': ' || trim(p_purpose), jsonb_build_object('letter_id', v_id));
  return v_id;
end $$;

create or replace function public.answer_letter(p_id uuid, p_status public.letter_status, p_note text default null, p_file text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  r public.letter_requests%rowtype;
  v_label text;
begin
  if not public.staff_can('owner', 'hr') then
    raise exception 'APP_DENIED: Only the owner and HR can answer letter requests';
  end if;
  if p_status = 'requested' then
    raise exception 'APP_LETTER: Choose ready or declined';
  end if;
  select * into r from public.letter_requests where id = p_id for update;
  if not found then raise exception 'APP_LETTER: Request not found'; end if;
  if p_status = 'declined' and coalesce(trim(p_note), '') = '' then
    raise exception 'APP_LETTER: Write why it is declined, so the person knows';
  end if;
  if p_file is not null and p_file not like r.employee_id::text || '/letters/%' then
    raise exception 'APP_LETTER: The file is in the wrong place';
  end if;
  update public.letter_requests
     set status = p_status, office_note = nullif(trim(coalesce(p_note, '')), ''), file_path = coalesce(p_file, file_path),
         done_at = now(), done_by = auth.uid()
   where id = p_id;
  v_label := case r.kind when 'salary_certificate' then 'Your salary certificate' when 'noc' then 'Your NOC'
                         when 'experience' then 'Your experience letter' else 'Your letter' end;
  perform public.notify(array(select id from public.profiles where employee_id = r.employee_id and active), 'letter_answer',
    v_label || case p_status when 'ready' then ' is ready' else ' was declined' end,
    coalesce(nullif(trim(coalesce(p_note, '')), ''), case when p_file is not null then 'Open it in the app.' else 'Ask the office for details.' end),
    jsonb_build_object('letter_id', p_id));
end $$;

------------------------------------------------------------------------------
-- New notice: tell every active staff member
------------------------------------------------------------------------------
create or replace function public.after_notice() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.notify(array(select id from public.profiles where role = 'employee' and active), 'notice',
    new.title, left(new.body, 200), jsonb_build_object('notice_id', new.id));
  return new;
end $$;
create trigger after_notice after insert on public.notices for each row execute function public.after_notice();

-- New thank-you note: tell the person.
create or replace function public.after_commendation() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.notify(array(select id from public.profiles where employee_id = new.employee_id and active), 'commendation',
    'A thank-you note for you', left(new.note, 200), jsonb_build_object('commendation_id', new.id));
  return new;
end $$;
create trigger after_commendation after insert on public.commendations for each row execute function public.after_commendation();

------------------------------------------------------------------------------
-- End-of-service gratuity estimate (a dated pay rule, never hard-coded)
------------------------------------------------------------------------------
insert into public.pay_rules (key, value, valid_from, note)
values ('gratuity', '{"min_years": 1, "first_years": 5, "days_first": 21, "days_after": 30, "max_years_pay": 2}', '2022-02-02',
        'UAE Labour Law (Decree-Law 33 of 2021, Art. 51), to check with our PRO')
on conflict (key, valid_from) do nothing;

create or replace function public.gratuity_for(p_employee uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  e public.employees%rowtype;
  v_rule jsonb := coalesce(public.rule('gratuity'), '{"min_years": 1, "first_years": 5, "days_first": 21, "days_after": 30, "max_years_pay": 2}');
  v_to date := public.dubai_today();
  v_years numeric;
  v_basic bigint;
  v_daily numeric;
  v_days numeric;
  v_amount numeric;
  v_first numeric := (v_rule ->> 'first_years')::numeric;
begin
  if not (p_employee = public.my_employee_id() or public.staff_can('owner', 'hr', 'accountant')) then
    raise exception 'APP_DENIED: Not allowed';
  end if;
  select * into e from public.employees where id = p_employee;
  if not found then raise exception 'APP_DENIED: Staff not found'; end if;
  if e.status = 'left' and e.left_on is not null then v_to := e.left_on; end if;
  v_years := greatest(0, (v_to - e.joined_on)) / 365.0;
  select t.basic_fils into v_basic from public.employee_pay_terms t
   where t.employee_id = p_employee and t.valid_from <= v_to order by t.valid_from desc limit 1;
  v_basic := coalesce(v_basic, 0);
  v_daily := v_basic * 12 / 365.0;
  v_days := least(v_years, v_first) * (v_rule ->> 'days_first')::numeric
          + greatest(v_years - v_first, 0) * (v_rule ->> 'days_after')::numeric;
  v_amount := least(v_days * v_daily, v_basic * 12 * (v_rule ->> 'max_years_pay')::numeric);
  return jsonb_build_object(
    'joined_on', e.joined_on, 'to_date', v_to, 'years', round(v_years, 2),
    'basic_fils', v_basic, 'daily_fils', round(v_daily), 'days', round(v_days, 1),
    'eligible', v_years >= (v_rule ->> 'min_years')::numeric,
    'estimate_fils', case when v_years >= (v_rule ->> 'min_years')::numeric then round(v_amount) else 0 end,
    'earned_so_far_fils', round(v_amount),
    'rule', v_rule);
end $$;

create or replace function public.my_gratuity() returns jsonb
language sql stable security definer set search_path = '' as $$
  select public.gratuity_for(public.my_employee_id())
$$;

do $$
declare f text;
begin
  foreach f in array array['public.ask_letter(public.letter_kind, text)', 'public.answer_letter(uuid, public.letter_status, text, text)',
    'public.gratuity_for(uuid)', 'public.my_gratuity()']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
revoke all on function public.after_notice() from public, anon, authenticated;
revoke all on function public.after_commendation() from public, anon, authenticated;
