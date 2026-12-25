-- Push alerts: every row in notifications also rings on the person's phone.
--   1. The phone gives its address (save_push_token) when the person allows alerts.
--   2. A new alert wakes the sender (supabase/functions/push) once the change is saved.
--   3. The sender takes what is waiting (push_claim), gives it to Firebase and reports back (push_done).
-- Nothing here can stop a duty, a request or a salary from being saved: without a sender the alerts simply stay in the apps.

------------------------------------------------------------------------------
-- The phones
------------------------------------------------------------------------------

-- One phone rings for one person only: the last one who signed in on it.
create unique index push_tokens_phone_idx on public.push_tokens (fcm_token);
create index push_tokens_profile_idx on public.push_tokens (profile_id);

-- Phones are added and removed through the two functions below only.
revoke insert, update on public.push_tokens from authenticated;

create or replace function public.save_push_token(p_app text, p_token text, p_device text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_role public.app_role;
begin
  select role into v_role from public.profiles where id = auth.uid() and active;
  if v_role is null or (p_app = 'employee') is distinct from (v_role = 'employee') then
    raise exception 'This login does not belong to this app' using errcode = '42501';
  end if;
  if length(coalesce(trim(p_token), '')) not between 10 and 4096 then raise exception 'This phone gave no address for alerts'; end if;
  insert into public.push_tokens as t (profile_id, app, fcm_token, device) values (auth.uid(), p_app, trim(p_token), left(p_device, 80))
  on conflict (fcm_token) do update set profile_id = excluded.profile_id, app = excluded.app, device = excluded.device, updated_at = now(),
    created_at = case when t.profile_id = excluded.profile_id then t.created_at else now() end
  where t.profile_id <> excluded.profile_id or t.app <> excluded.app or t.updated_at < now() - interval '7 days';
end $$;

create or replace function public.drop_push_token(p_token text)
returns void language sql security definer set search_path = '' as $$
  delete from public.push_tokens where fcm_token = trim(p_token) and profile_id = auth.uid()
$$;

------------------------------------------------------------------------------
-- What rings, how, and what a locked phone shows
------------------------------------------------------------------------------

-- The group an alert belongs to. The person can switch each group on or off in the phone's own settings.
-- The same names are in packages/validation/src/alerts.ts.
create or replace function public.push_channel(p_kind text) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_kind in ('are_you_coming', 'cover_offer', 'no_show', 'duty_report') then 'urgent'
    when p_kind in ('duty_change', 'roster', 'duty_reminder', 'extra_shifts', 'open_shift', 'empty_post', 'cover_found', 'shift_check', 'next_week') then 'duties'
    when p_kind in ('request_new', 'request_decided', 'letter_request', 'letter_answer') then 'requests'
    when p_kind in ('payslip', 'fine') then 'pay'
    when p_kind in ('document_expiry', 'document_update') then 'papers'
    else 'messages' end
$$;

-- Anybody can read a locked phone, and the text passes through Google. So no amounts and no private reports: those are read in the app.
create or replace function public.push_text(p_kind text, p_title text, p_body text) returns text
language sql immutable set search_path = '' as $$
  select case
    when p_kind = 'payslip' then 'Your salary is paid. Open the app to see each line.'
    when p_kind = 'fine' or p_title ilike 'private report%' or p_body ~* '\mAED\M' then 'Open the app to see it.'
    when length(p_body) > 240 then left(p_body, 237) || '...'
    else p_body end
$$;

------------------------------------------------------------------------------
-- The sender's two steps
------------------------------------------------------------------------------
alter table public.notifications add column push_claimed_at timestamptz;
create index notifications_push_idx on public.notifications (created_at) where sent_at is null;

-- Takes the alerts that still have to ring, one row for each phone. Two senders at once never take the same alert.
-- Not taken: alerts already read, older than the phone's sign-in, or older than 6 hours (a late alert is worse than none).
-- An alert that was taken but not reported back is taken again after 2 minutes.
create or replace function public.push_claim(p_limit integer default 200)
returns table (notification_id uuid, token text, app text, kind text, title text, body text, payload jsonb, channel text, urgent boolean, keep_seconds integer)
language plpgsql security definer set search_path = '' as $$
begin
  return query
  with waiting as (
    select n.id from public.notifications n
    where n.sent_at is null and n.read_at is null and n.created_at > now() - interval '6 hours'
      and (n.push_claimed_at is null or n.push_claimed_at < now() - interval '2 minutes')
      and exists (select 1 from public.push_tokens t join public.profiles p on p.id = t.profile_id
        where t.profile_id = n.profile_id and t.created_at <= n.created_at and p.active)
    order by public.push_channel(n.kind) <> 'urgent', n.created_at
    limit least(greatest(p_limit, 1), 500) for update of n skip locked
  ), taken as (
    update public.notifications n set push_claimed_at = now() from waiting w where n.id = w.id returning n.*
  )
  select n.id, t.fcm_token, t.app, n.kind, n.title, public.push_text(n.kind, n.title, n.body), n.payload, c.name, c.name = 'urgent',
    case when c.name = 'urgent' then 2 * 3600 when c.name = 'duties' then 12 * 3600 else 2 * 86400 end
  from taken n join public.push_tokens t on t.profile_id = n.profile_id and t.created_at <= n.created_at
  cross join lateral (select public.push_channel(n.kind) as name) c
  order by c.name <> 'urgent', n.created_at;
end $$;

-- p_dead: phones that Firebase no longer knows (app removed, or a new address).
create or replace function public.push_done(p_ids uuid[], p_dead text[] default '{}')
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.notifications set sent_at = now() where id = any (p_ids) and sent_at is null;
  delete from public.push_tokens where fcm_token = any (p_dead);
end $$;

-- A duty the person has confirmed needs no more ringing, for example the shift they just said yes to.
create or replace function public.duty_seen_reads_alert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.notifications set read_at = now()
  where profile_id = any (public.employee_login(new.employee_id)) and kind = 'duty_change' and read_at is null and payload ->> 'duty_id' = new.id::text;
  return null;
end $$;
create trigger duties_seen_alert after update of status on public.duties for each row
  when (new.status = 'seen' and old.status is distinct from new.status) execute function public.duty_seen_reads_alert();

------------------------------------------------------------------------------
-- Waking the sender. Its address and key are two entries in Supabase Vault: push_url and push_key (docs/SETUP.md, Push alerts).
------------------------------------------------------------------------------
create or replace function public.push_wake() returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_url text; v_key text;
begin
  if to_regclass('vault.decrypted_secrets') is null or not exists (select 1 from pg_catalog.pg_extension where extname = 'pg_net') then return false; end if;
  execute 'select max(decrypted_secret) filter (where name = ''push_url''), max(decrypted_secret) filter (where name = ''push_key'') from vault.decrypted_secrets where name in (''push_url'', ''push_key'')'
    into v_url, v_key;
  if v_url is null or v_key is null then return false; end if;
  execute 'select net.http_post(url := $1, body := ''{}''::jsonb, headers := $2, timeout_milliseconds := 60000)'
    using v_url, jsonb_build_object('Content-Type', 'application/json', 'x-push-key', v_key);
  return true;
exception when others then
  raise warning 'Push alerts: the sender could not be called (%)', sqlerrm;
  return false;
end $$;

-- Once for each saved change, however many people it tells (a week's roster makes hundreds of alerts).
create or replace function public.push_on_new_alert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(current_setting('app.push_woken', true), '') <> '1' then
    perform set_config('app.push_woken', '1', true);
    perform public.push_wake();
  end if;
  return null;
end $$;
create trigger notifications_push after insert on public.notifications for each statement execute function public.push_on_new_alert();

-- Every minute: what is still waiting, for example after the internet was down.
create or replace function public.push_retry() returns boolean
language sql security definer set search_path = '' as $$
  select case when exists (select 1 from public.notifications n
      where n.sent_at is null and n.read_at is null and n.created_at > now() - interval '6 hours'
        and exists (select 1 from public.push_tokens t where t.profile_id = n.profile_id and t.created_at <= n.created_at))
    then public.push_wake() else false end
$$;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then create extension if not exists pg_net; end if;
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('push-alerts', '* * * * *', 'select public.push_retry()');
  end if;
exception when others then
  raise notice 'Push alerts: pg_net or pg_cron not set up (%). See docs/SETUP.md.', sqlerrm;
end $$;

revoke all on function public.save_push_token(text, text, text), public.drop_push_token(text), public.push_channel(text), public.push_text(text, text, text),
  public.push_claim(integer), public.push_done(uuid[], text[]), public.push_wake(), public.push_on_new_alert(), public.push_retry(), public.duty_seen_reads_alert() from public, anon, authenticated;
grant execute on function public.save_push_token(text, text, text), public.drop_push_token(text) to authenticated;
grant execute on function public.push_claim(integer), public.push_done(uuid[], text[]) to service_role;
