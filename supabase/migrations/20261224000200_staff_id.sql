-- Digital staff ID: a QR code in MyWorkforce that changes every 30 seconds.
-- Hotel security scan it and a public page says whether the person is
-- valid staff today. Only name, job, staff number and today's
-- duty are shown, never phone, salary or documents.

create table if not exists public.id_card_secret (
  id integer primary key default 1 check (id = 1),
  secret bytea not null default extensions.gen_random_bytes(32)
);
alter table public.id_card_secret enable row level security;
revoke all on public.id_card_secret from anon, authenticated;
insert into public.id_card_secret (id) values (1) on conflict (id) do nothing;

create or replace function public.id_code_sign(p_payload text) returns text
language sql stable security definer set search_path = '' as $$
  select left(encode(extensions.hmac(convert_to(p_payload, 'UTF8'), s.secret, 'sha256'), 'hex'), 32)
  from public.id_card_secret s where s.id = 1
$$;
revoke all on function public.id_code_sign(text) from public, anon, authenticated;

-- The signed-in staff member's current code. Good for about two minutes.
create or replace function public.my_id_code() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_emp uuid := public.my_employee_id();
  v_win bigint := floor(extract(epoch from now()) / 30)::bigint;
  v_payload text;
begin
  if v_emp is null then
    raise exception 'APP_FORBIDDEN: Only staff have a staff ID';
  end if;
  if not exists (select 1 from public.employees e where e.id = v_emp and e.status = 'active') then
    raise exception 'APP_FORBIDDEN: This staff ID is no longer active';
  end if;
  v_payload := v_emp::text || '.' || v_win::text;
  return jsonb_build_object('code', v_payload || '.' || public.id_code_sign(v_payload),
    'refresh_at', to_timestamp((v_win + 1) * 30));
end $$;
revoke all on function public.my_id_code() from public, anon;
grant execute on function public.my_id_code() to authenticated;

-- What hotel security sees after scanning. Anyone may call it.
create or replace function public.check_staff_id(p_code text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_parts text[] := string_to_array(coalesce(p_code, ''), '.');
  v_emp uuid;
  v_win bigint;
  v_now bigint := floor(extract(epoch from now()) / 30)::bigint;
  e record;
  d record;
begin
  if cardinality(v_parts) <> 3 or v_parts[1] !~ '^[0-9a-f-]{36}$' or v_parts[2] !~ '^[0-9]{1,12}$' then
    return jsonb_build_object('valid', false, 'reason', 'unknown');
  end if;
  if public.id_code_sign(v_parts[1] || '.' || v_parts[2]) is distinct from v_parts[3] then
    return jsonb_build_object('valid', false, 'reason', 'unknown');
  end if;
  v_emp := v_parts[1]::uuid;
  v_win := v_parts[2]::bigint;
  if v_win < v_now - 4 or v_win > v_now + 1 then
    return jsonb_build_object('valid', false, 'reason', 'old');
  end if;
  select emp.full_name, emp.staff_no, emp.status, jr.name as job into e
  from public.employees emp join public.job_roles jr on jr.id = emp.job_role_id where emp.id = v_emp;
  if not found or e.status <> 'active' then
    return jsonb_build_object('valid', false, 'reason', 'left');
  end if;
  select h.name as hotel, du.starts_at, du.ends_at into d
  from public.duties du join public.hotels h on h.id = du.hotel_id
  where du.employee_id = v_emp and du.status in ('sent', 'seen')
    and du.ends_at > now() - interval '2 hours' and du.starts_at < now() + interval '18 hours'
  order by du.starts_at limit 1;
  return jsonb_build_object('valid', true, 'full_name', e.full_name, 'staff_no', e.staff_no, 'job', e.job,
    'duty', case when d.hotel is null then null else jsonb_build_object('hotel', d.hotel, 'starts_at', d.starts_at, 'ends_at', d.ends_at) end,
    'checked_at', now());
end $$;
revoke all on function public.check_staff_id(text) from public;
grant execute on function public.check_staff_id(text) to anon, authenticated;
