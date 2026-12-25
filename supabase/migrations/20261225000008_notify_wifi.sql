-- Phone notifications for alerts, and saved Wi-Fi passwords.

-- ---------- Phones ----------
create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  label text,
  level text not null default 'serious' check (level in ('serious','all')),
  created_at timestamptz not null default now(),
  last_sent_at timestamptz
);
create index push_subscriptions_user_idx on public.push_subscriptions(user_id);
alter table public.push_subscriptions enable row level security;
create policy push_subscriptions_select on public.push_subscriptions for select to authenticated using (user_id = (select auth.uid()));
create policy push_subscriptions_update on public.push_subscriptions for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy push_subscriptions_delete on public.push_subscriptions for delete to authenticated using (user_id = (select auth.uid()));
revoke all on public.push_subscriptions from anon, authenticated;
grant select (id, endpoint, label, level, created_at, last_sent_at), update (level), delete on public.push_subscriptions to authenticated;

-- The sender posts to this address, so only the known push services are accepted.
create or replace function public.save_push(p_endpoint text, p_p256dh text, p_auth text, p_label text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); r uuid;
begin
  if me is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if p_endpoint is null or length(p_endpoint) > 1000 or p_endpoint !~ '^https://(web\.push\.apple\.com|fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com)/[A-Za-z0-9_.~:%/?=&+-]+$' then
    raise exception 'This browser uses a notification service that is not supported';
  end if;
  if p_p256dh is null or p_auth is null or p_p256dh !~ '^[A-Za-z0-9_-]{87}$' or p_auth !~ '^[A-Za-z0-9_-]{22}$' then raise exception 'The browser sent an invalid notification key'; end if;
  perform pg_advisory_xact_lock(hashtextextended('push:'||me::text, 0));
  if (select count(*) from public.push_subscriptions where user_id = me and endpoint <> p_endpoint) >= 10 then raise exception 'You can use notifications on 10 devices at most. Remove one first.'; end if;
  -- The address is a secret only that browser knows, so whoever signed in there last receives its messages.
  insert into public.push_subscriptions(user_id, endpoint, p256dh, auth, label) values (me, p_endpoint, p_p256dh, p_auth, left(p_label, 60))
    on conflict (endpoint) do update set user_id = me, p256dh = excluded.p256dh, auth = excluded.auth, label = excluded.label,
      level = case when public.push_subscriptions.user_id = me then public.push_subscriptions.level else 'serious' end
    returning id into r;
  return r;
end $$;

-- ---------- Sender ----------
-- One row. The function's address is set after it is deployed; until then nothing is sent.
create table private.push_config (
  one boolean primary key default true check (one),
  function_url text, app_url text,
  token text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  public_key text, private_jwk jsonb
);
insert into private.push_config default values;
create table private.push_queue (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null, body text not null, url text not null, tag text not null, serious boolean not null,
  created_at timestamptz not null default now(), claimed_at timestamptz, attempts integer not null default 0
);
create index push_queue_user_idx on private.push_queue(user_id);
revoke all on private.push_config, private.push_queue from public, anon, authenticated;

-- Set when an alert has been announced, or needed no announcement. It survives the cooldown, so a device that comes and goes is one message.
alter table public.alerts add column notified_at timestamptz;
update public.alerts set notified_at = now();
create or replace function private.queue_alert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Readings kept during an outage arrive late: a problem from hours ago is announced only once a new reading confirms it.
  if new.notified_at is not null or new.status <> 'open' or new.last_triggered_at < now() - interval '30 minutes' then return new; end if;
  new.notified_at := now();
  if new.severity not in ('critical','warning') then return new; end if;
  begin
    insert into private.push_queue(user_id, title, body, url, tag, serious)
      select n.owner_id, left(new.title, 120), left(new.explanation, 300), '/alerts', new.id::text,
        new.severity = 'critical' or new.type in ('device_offline','recording_stopped')
      from public.networks n where n.id = new.network_id and not n.is_demo
        and exists (select 1 from public.push_subscriptions s where s.user_id = n.owner_id)
        and (select count(*) from private.push_queue q where q.user_id = n.owner_id) < 50;
  exception when others then raise warning 'queue_alert: %', sqlerrm;
  end;
  return new;
end $$;
create trigger alerts_queue_push before insert or update of last_triggered_at on public.alerts for each row execute function private.queue_alert();

create or replace function private.push_wake() returns void
language plpgsql security definer set search_path = '' as $$
declare c private.push_config;
begin
  if not exists (select 1 from private.push_queue where attempts < 3 and created_at > now() - interval '1 hour' and (claimed_at is null or claimed_at < now() - interval '2 minutes')) then return; end if;
  select * into c from private.push_config;
  if c.function_url is null or to_regnamespace('net') is null then return; end if;
  execute 'select net.http_post(url := $1, headers := $2, body := $3, timeout_milliseconds := 20000)'
    using c.function_url, jsonb_build_object('content-type','application/json','x-push-token',c.token), '{}'::jsonb;
exception when others then
  -- Monitoring data matters more than a message: never undo an upload because sending failed.
  raise warning 'push_wake: %', sqlerrm;
end $$;
create or replace function private.push_wake_trigger() returns trigger
language plpgsql security definer set search_path = '' as $$ begin perform private.push_wake(); return null; end $$;
create trigger push_queue_wake after insert on private.push_queue for each statement execute function private.push_wake_trigger();

create or replace function private.push_check(p_token text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_token is null or not exists (select 1 from private.push_config where token = p_token) then raise exception 'Not allowed' using errcode = '42501'; end if;
end $$;
create or replace function public.push_init(p_token text, p_public text, p_private jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c private.push_config;
begin
  perform private.push_check(p_token);
  update private.push_config set public_key = p_public, private_jwk = p_private where public_key is null;
  select * into c from private.push_config;
  return jsonb_build_object('public_key', c.public_key, 'private_jwk', c.private_jwk, 'app_url', c.app_url);
end $$;
create or replace function public.push_claim(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c private.push_config; m jsonb; s jsonb;
begin
  perform private.push_check(p_token);
  select * into c from private.push_config;
  with due as (
    select id from private.push_queue where attempts < 3 and created_at > now() - interval '1 hour' and (claimed_at is null or claimed_at < now() - interval '2 minutes')
    order by id limit 100 for update skip locked
  ), got as (
    update private.push_queue q set claimed_at = now(), attempts = attempts + 1 from due where q.id = due.id
    returning q.id, q.user_id, q.title, q.body, q.url, q.tag, q.serious
  ) select coalesce(jsonb_agg(to_jsonb(got) order by id), '[]') into m from got;
  select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'user_id',p.user_id,'endpoint',p.endpoint,'p256dh',p.p256dh,'auth',p.auth,'level',p.level)), '[]') into s
    from public.push_subscriptions p where p.user_id in (select (x->>'user_id')::uuid from jsonb_array_elements(m) x);
  return jsonb_build_object('public_key', c.public_key, 'private_jwk', c.private_jwk, 'app_url', c.app_url, 'messages', m, 'subscriptions', s);
end $$;
create or replace function public.push_done(p_token text, p_ids bigint[], p_sent uuid[], p_dead uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.push_check(p_token);
  delete from private.push_queue where id = any(p_ids);
  update public.push_subscriptions set last_sent_at = now() where id = any(p_sent);
  delete from public.push_subscriptions where id = any(p_dead);
end $$;

create or replace function public.push_key() returns text
language sql stable security definer set search_path = '' as $$ select public_key from private.push_config where function_url is not null or public_key is not null $$;
create or replace function public.send_test_push() returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if not exists (select 1 from public.push_subscriptions where user_id = me) then raise exception 'Turn on notifications first'; end if;
  perform pg_advisory_xact_lock(hashtextextended('push:'||me::text, 0));
  if exists (select 1 from private.push_queue where user_id = me and tag = 'test' and created_at > now() - interval '30 seconds')
     or exists (select 1 from public.push_subscriptions where user_id = me and last_sent_at > now() - interval '10 seconds') then
    raise exception 'Wait a moment before sending another test';
  end if;
  insert into private.push_queue(user_id, title, body, url, tag, serious) values (me, 'Notifications are working', 'HomeNOC will tell you here when something needs attention.', '/alerts', 'test', true);
end $$;

-- ---------- Wi-Fi ----------
create table public.wifi_networks (
  id uuid primary key default gen_random_uuid(),
  network_id uuid not null references public.networks(id) on delete cascade,
  name text not null check (octet_length(name) between 1 and 32),
  security text not null default 'wpa2' check (security in ('wpa2','wpa3','open')),
  note text check (length(note) <= 200),
  secret_id uuid,
  has_password boolean generated always as (secret_id is not null) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (network_id, name)
);
alter table public.wifi_networks enable row level security;
create policy wifi_networks_select on public.wifi_networks for select to authenticated using (network_id in (select id from public.networks where owner_id = (select auth.uid())));
create policy wifi_networks_delete on public.wifi_networks for delete to authenticated using (network_id in (select id from public.networks where owner_id = (select auth.uid())));
revoke all on public.wifi_networks from anon, authenticated;
grant select (id, network_id, name, security, note, has_password, created_at, updated_at), delete on public.wifi_networks to authenticated;

-- p_password: null keeps the saved one. The password itself is encrypted in Supabase Vault, never in this table.
create or replace function public.save_wifi(p_network uuid, p_id uuid, p_name text, p_security text, p_note text, p_password text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare w public.wifi_networks;
begin
  if not private.owns_network(p_network) then raise exception 'Network not found' using errcode = '42501'; end if;
  if p_name is null or octet_length(p_name) not between 1 and 32 then raise exception 'A Wi-Fi name has 1 to 32 characters'; end if;
  if p_password is not null and (p_security = 'open' or octet_length(p_password) not between 8 and 63) then raise exception 'A Wi-Fi password has 8 to 63 characters'; end if;
  if p_id is null then
    if (select count(*) from public.wifi_networks where network_id = p_network) >= 20 then raise exception 'You can save 20 Wi-Fi networks at most'; end if;
    insert into public.wifi_networks(network_id, name, security, note) values (p_network, p_name, p_security, nullif(p_note,'')) returning * into w;
  else
    update public.wifi_networks set name = p_name, security = p_security, note = nullif(p_note,''), updated_at = now() where id = p_id and network_id = p_network returning * into w;
    if not found then raise exception 'Wi-Fi network not found' using errcode = '42501'; end if;
  end if;
  if p_security = 'open' then
    delete from vault.secrets where id = w.secret_id;
    update public.wifi_networks set secret_id = null where id = w.id;
  elsif p_password is not null then
    if w.secret_id is null then update public.wifi_networks set secret_id = vault.create_secret(p_password) where id = w.id;
    else perform vault.update_secret(w.secret_id, p_password); end if;
  end if;
  return w.id;
end $$;
create or replace function public.wifi_password(p_id uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare w public.wifi_networks;
begin
  select * into w from public.wifi_networks where id = p_id;
  if w.id is null or not private.owns_network(w.network_id) then raise exception 'Wi-Fi network not found' using errcode = '42501'; end if;
  return (select decrypted_secret from vault.decrypted_secrets where id = w.secret_id);
end $$;
create or replace function private.drop_wifi_secret() returns trigger
language plpgsql security definer set search_path = '' as $$ begin delete from vault.secrets where id = old.secret_id; return null; end $$;
create trigger wifi_networks_drop_secret after delete on public.wifi_networks for each row when (old.secret_id is not null) execute function private.drop_wifi_secret();

-- ---------- Access ----------
revoke all on function public.save_push(text,text,text,text), public.push_key(), public.send_test_push(), public.save_wifi(uuid,uuid,text,text,text,text), public.wifi_password(uuid),
  public.push_init(text,text,jsonb), public.push_claim(text), public.push_done(text,bigint[],uuid[],uuid[]) from public, anon, authenticated;
grant execute on function public.save_push(text,text,text,text), public.push_key(), public.send_test_push(), public.save_wifi(uuid,uuid,text,text,text,text), public.wifi_password(uuid) to authenticated;
grant execute on function public.push_init(text,text,jsonb), public.push_claim(text), public.push_done(text,bigint[],uuid[],uuid[]) to service_role;
revoke all on function private.queue_alert(), private.push_wake(), private.push_wake_trigger(), private.push_check(text), private.drop_wifi_secret() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then create extension if not exists pg_net; end if;
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    -- Retries, and messages whose first call failed. It calls the sender only when something is waiting.
    perform cron.schedule('homenoc-push', '* * * * *', 'select private.push_wake()');
    perform cron.schedule('homenoc-push-clean', '*/10 * * * *', $job$delete from private.push_queue where created_at < now() - interval '1 hour'$job$);
  end if;
end $$;
