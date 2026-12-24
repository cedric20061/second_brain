-- supabase/migrations/20261223215500_init_remember_cloud.sql
-- Schéma Cloud Second Brain (V3.2) : synchronisation des cartes Remember,
-- préférences de rappels multi-fuseaux, abonnements Web Push et planification pg_cron.

-- 1. Schemas & Extensions
create schema if not exists extensions;
create schema if not exists private;

revoke all on schema private from public, anon, authenticated;
grant usage on schema private to postgres, service_role;

create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;

-- 2. Trigger helper in private schema (not exposed to Data API)
create or replace function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := pg_catalog.now();
  return new;
end;
$$;

revoke all on function private.set_updated_at() from public, anon;

-- 3. Remember Cards table (cloud mirror of PGlite cards)
create table if not exists public.cards (
  sync_id     uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  content     text not null check (pg_catalog.char_length(pg_catalog.btrim(content)) > 0),
  note        text,
  source      text not null default 'manual' check (source in ('highlight', 'summary', 'manual')),
  page_title  text,
  page_url    text,
  created_at  timestamptz not null default now(),
  due_at      timestamptz not null default now(),
  interval    double precision not null default 0 check (interval >= 0),
  ease        double precision not null default 2.5 check (ease >= 1.3),
  reps        integer not null default 0 check (reps >= 0),
  updated_at  timestamptz not null default now(),
  deleted     boolean not null default false
);

create index if not exists cards_user_updated_idx
  on public.cards (user_id, updated_at asc);

create index if not exists cards_user_due_active_idx
  on public.cards (user_id, due_at asc)
  where deleted = false;

drop trigger if exists cards_set_updated_at on public.cards;
create trigger cards_set_updated_at
  before insert or update on public.cards
  for each row
  execute function private.set_updated_at();

-- 4. Per-user Reminder Settings & Daily Quota state
create table if not exists public.reminder_settings (
  user_id            uuid primary key references auth.users(id) on delete cascade,
  enabled            boolean not null default true,
  timezone           text not null default 'Europe/Paris',
  max_per_day        integer not null default 3 check (max_per_day between 0 and 20),
  min_gap_minutes    integer not null default 45 check (min_gap_minutes between 5 and 480),
  windows            jsonb not null default '[{"startHour":9,"endHour":12},{"startHour":14,"endHour":19}]'::jsonb,
  sent_date          date,
  sent_today         integer not null default 0 check (sent_today >= 0),
  last_sent_at       timestamptz,
  last_card_sync_id  uuid,
  updated_at         timestamptz not null default now()
);

drop trigger if exists reminder_settings_set_updated_at on public.reminder_settings;
create trigger reminder_settings_set_updated_at
  before insert or update on public.reminder_settings
  for each row
  execute function private.set_updated_at();

-- 5. Web Push Subscriptions (supports multiple mobile devices per user)
create table if not exists public.push_subscriptions (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users(id) on delete cascade,
  endpoint      text not null unique,
  p256dh        text not null,
  auth          text not null,
  device_label  text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists push_subscriptions_user_id_idx
  on public.push_subscriptions (user_id);

drop trigger if exists push_subscriptions_set_updated_at on public.push_subscriptions;
create trigger push_subscriptions_set_updated_at
  before insert or update on public.push_subscriptions
  for each row
  execute function private.set_updated_at();

-- 6. Public read-only config table (exposes public VAPID key to clients)
create table if not exists public.push_public_config (
  id                smallint primary key default 1 check (id = 1),
  vapid_public_key  text not null,
  updated_at        timestamptz not null default now()
);

-- 7. Explicit Grants (Principle of Least Privilege)
revoke all on public.cards, public.reminder_settings, public.push_subscriptions, public.push_public_config from anon;
grant select, insert, update, delete on public.cards to authenticated;
grant select, insert, update, delete on public.reminder_settings to authenticated;
grant select, insert, update, delete on public.push_subscriptions to authenticated;
grant select on public.push_public_config to anon, authenticated;

-- 8. Row Level Security (using cached (select auth.uid()) pattern)
alter table public.cards enable row level security;
alter table public.reminder_settings enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.push_public_config enable row level security;

create policy cards_select_own on public.cards
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy cards_insert_own on public.cards
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy cards_update_own on public.cards
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy cards_delete_own on public.cards
  for delete to authenticated
  using ((select auth.uid()) = user_id);

create policy reminder_settings_select_own on public.reminder_settings
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy reminder_settings_insert_own on public.reminder_settings
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy reminder_settings_update_own on public.reminder_settings
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy reminder_settings_delete_own on public.reminder_settings
  for delete to authenticated
  using ((select auth.uid()) = user_id);

create policy push_subscriptions_select_own on public.push_subscriptions
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy push_subscriptions_insert_own on public.push_subscriptions
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy push_subscriptions_update_own on public.push_subscriptions
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy push_subscriptions_delete_own on public.push_subscriptions
  for delete to authenticated
  using ((select auth.uid()) = user_id);

create policy push_public_config_read on public.push_public_config
  for select to anon, authenticated
  using (true);

-- 9. Cron invoker in private schema (reads project_url & cron_secret from Supabase Vault)
create or replace function private.invoke_send_reminders()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
begin
  select decrypted_secret into v_url
  from vault.decrypted_secrets
  where name = 'project_url'
  limit 1;

  select decrypted_secret into v_secret
  from vault.decrypted_secrets
  where name = 'cron_secret'
  limit 1;

  if v_url is null or v_secret is null then
    raise warning '[send-reminders] Missing project_url or cron_secret in vault';
    return;
  end if;

  perform net.http_post(
    url := v_url || '/functions/v1/send-reminders',
    headers := pg_catalog.jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', v_secret
    ),
    body := pg_catalog.jsonb_build_object('action', 'cron', 'triggeredAt', pg_catalog.now()),
    timeout_milliseconds := 10000
  );
end;
$$;

revoke all on function private.invoke_send_reminders() from public, anon, authenticated;
grant execute on function private.invoke_send_reminders() to postgres, service_role;

-- 10. Scheduled jobs (pg_cron): 15-minute reminders + daily cron history cleanup
select cron.schedule(
  'send-remember-reminders',
  '*/15 * * * *',
  $$ select private.invoke_send_reminders(); $$
);

select cron.schedule(
  'cleanup-cron-run-details',
  '0 3 * * *',
  $$ delete from cron.job_run_details where end_time < now() - interval '7 days'; $$
);
