-- HomeNOC schema. All user-owned rows hang off networks.owner_id.
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

create or replace function private.is_private_cidr(c cidr) returns boolean
language sql immutable set search_path = '' as $$
  select family(c) = 4 and masklen(c) between 20 and 32
     and (c operator(pg_catalog.<<=) '10.0.0.0/8'::cidr
       or c operator(pg_catalog.<<=) '172.16.0.0/12'::cidr
       or c operator(pg_catalog.<<=) '192.168.0.0/16'::cidr)
$$;

create or replace function private.all_private_cidrs(cs cidr[]) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(bool_and(private.is_private_cidr(c)), true) from unnest(cs) c
$$;

create or replace function private.is_private_ip(ip inet) returns boolean
language sql immutable set search_path = '' as $$
  select ip is null or (family(ip) = 4 and masklen(ip) = 32
     and (ip operator(pg_catalog.<<=) '10.0.0.0/8'::inet
       or ip operator(pg_catalog.<<=) '172.16.0.0/12'::inet
       or ip operator(pg_catalog.<<=) '192.168.0.0/16'::inet))
$$;

create table public.users (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text check (char_length(display_name) <= 80),
  theme text not null default 'dark' check (theme in ('dark','light','system')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.networks (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  -- Demo networks accept only simulated agents; real networks accept only real ones.
  is_demo boolean not null default false,
  internet_status text not null default 'unknown' check (internet_status in ('online','offline','warning','unknown')),
  internet_latency_ms real,
  internet_loss_pct real,
  internet_checked_at timestamptz,
  internet_since timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index networks_owner_idx on public.networks(owner_id);

create table public.agents (
  id uuid primary key default gen_random_uuid(),
  network_id uuid not null references public.networks(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  mode text not null default 'real' check (mode in ('real','mock')),
  version text,
  platform text,
  last_seen_at timestamptz,
  last_collected_at timestamptz,
  queue_depth integer not null default 0,
  last_error text,
  capabilities jsonb not null default '{}',
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create index agents_network_idx on public.agents(network_id);

-- Token hashes live outside the exposed schema so no client can ever read them.
create table private.agent_tokens (
  agent_id uuid primary key references public.agents(id) on delete cascade,
  token_hash text not null unique,
  created_at timestamptz not null default now()
);
create table private.pairing_codes (
  code_hash text primary key,
  network_id uuid not null references public.networks(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index pairing_codes_network_idx on private.pairing_codes(network_id);
-- Makes uploads idempotent: a replayed batch id is acknowledged but not stored twice.
create table private.ingest_batches (
  agent_id uuid not null references public.agents(id) on delete cascade,
  batch_id uuid not null,
  received_at timestamptz not null default now(),
  primary key (agent_id, batch_id)
);
create index ingest_batches_received_idx on private.ingest_batches(received_at);

create table public.devices (
  id uuid primary key default gen_random_uuid(),
  network_id uuid not null references public.networks(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 120),
  category text not null default 'unknown' check (category in
    ('router','switch','access_point','computer','laptop','smartphone','camera','nvr','server','iot','isp','unknown')),
  icon text,
  vendor text, model text, location text, notes text,
  ip inet check (private.is_private_ip(ip)),
  mac macaddr,
  hostname text,
  driver text not null default 'ping' check (driver in ('ping','routeros','snmp','none')),
  is_monitored boolean not null default false,
  is_known boolean not null default false,
  -- user edits win over discovery
  name_locked boolean not null default false,
  status text not null default 'unknown' check (status in ('online','offline','warning','unknown','unavailable')),
  status_reason text,
  status_since timestamptz,
  last_seen_at timestamptz,
  last_checked_at timestamptz,
  latency_ms real, loss_pct real,
  cpu_pct real, mem_used_bytes bigint, mem_total_bytes bigint,
  temperature_c real, voltage_v real, uptime_s bigint, active_connections integer,
  firmware text,
  poe_budget_w real, poe_used_w real,
  -- {"cpu":{"state":"live|unavailable","source":"routeros-rest","reason":"..."}}
  metric_status jsonb not null default '{}',
  details jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, network_id)
);
create unique index devices_network_mac_idx on public.devices(network_id, mac) where mac is not null;
create index devices_network_ip_idx on public.devices(network_id, ip);

create table public.device_interfaces (
  id uuid primary key default gen_random_uuid(),
  network_id uuid not null,
  device_id uuid not null,
  name text not null,
  if_type text,
  comment text,
  mac macaddr,
  running boolean, disabled boolean,
  speed_bps bigint, full_duplex boolean,
  rx_bytes numeric(24,0), tx_bytes numeric(24,0),
  rx_errors bigint, tx_errors bigint,
  rx_bps bigint, tx_bps bigint,
  last_change_at timestamptz,
  poe_status text, poe_enabled boolean, poe_power_w real,
  neighbor text,
  is_wan boolean not null default false,
  source text,
  collected_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (device_id, network_id) references public.devices(id, network_id) on delete cascade,
  unique (device_id, name)
);
create index device_interfaces_network_idx on public.device_interfaces(network_id);

create table public.device_connections (
  id uuid primary key default gen_random_uuid(),
  network_id uuid not null references public.networks(id) on delete cascade,
  source_device_id uuid not null,
  target_device_id uuid not null,
  source_port text, target_port text,
  provenance text not null default 'manual' check (provenance in ('confirmed','manual','inferred')),
  evidence text,
  created_at timestamptz not null default now(),
  check (source_device_id <> target_device_id),
  foreign key (source_device_id, network_id) references public.devices(id, network_id) on delete cascade,
  foreign key (target_device_id, network_id) references public.devices(id, network_id) on delete cascade
);
create unique index device_connections_pair_idx on public.device_connections
  (network_id, least(source_device_id, target_device_id), greatest(source_device_id, target_device_id));
create index device_connections_source_idx on public.device_connections(source_device_id, network_id);
create index device_connections_target_idx on public.device_connections(target_device_id, network_id);

-- Raw samples: short retention. Hourly tables: long retention.
create table public.device_metrics (
  network_id uuid not null references public.networks(id) on delete cascade,
  device_id uuid not null references public.devices(id) on delete cascade,
  collected_at timestamptz not null,
  source text not null,
  status text not null,
  latency_ms real, loss_pct real, cpu_pct real, mem_pct real, temperature_c real, active_connections integer,
  primary key (device_id, collected_at)
);
create index device_metrics_retention_idx on public.device_metrics(network_id, collected_at);

create table public.device_metrics_hourly (
  network_id uuid not null references public.networks(id) on delete cascade,
  device_id uuid not null references public.devices(id) on delete cascade,
  hour timestamptz not null,
  samples integer not null default 0, up_samples integer not null default 0,
  latency_sum double precision not null default 0, latency_n integer not null default 0,
  loss_sum double precision not null default 0, loss_n integer not null default 0,
  cpu_sum double precision not null default 0, cpu_n integer not null default 0,
  mem_sum double precision not null default 0, mem_n integer not null default 0,
  primary key (device_id, hour)
);
create index device_metrics_hourly_retention_idx on public.device_metrics_hourly(network_id, hour);

create table public.interface_metrics (
  network_id uuid not null references public.networks(id) on delete cascade,
  interface_id uuid not null references public.device_interfaces(id) on delete cascade,
  collected_at timestamptz not null,
  source text not null,
  seconds real not null check (seconds > 0),
  rx_bytes bigint not null, tx_bytes bigint not null,
  rx_bps bigint not null, tx_bps bigint not null,
  primary key (interface_id, collected_at)
);
create index interface_metrics_retention_idx on public.interface_metrics(network_id, collected_at);

create table public.interface_metrics_hourly (
  network_id uuid not null references public.networks(id) on delete cascade,
  interface_id uuid not null references public.device_interfaces(id) on delete cascade,
  hour timestamptz not null,
  samples integer not null, seconds double precision not null,
  rx_bytes bigint not null, tx_bytes bigint not null,
  rx_peak_bps bigint not null, tx_peak_bps bigint not null,
  primary key (interface_id, hour)
);
create index interface_metrics_hourly_retention_idx on public.interface_metrics_hourly(network_id, hour);

create table public.internet_metrics (
  network_id uuid not null references public.networks(id) on delete cascade,
  collected_at timestamptz not null,
  status text not null, latency_ms real, loss_pct real,
  primary key (network_id, collected_at)
);

create table public.dhcp_leases (
  id uuid primary key default gen_random_uuid(),
  network_id uuid not null,
  device_id uuid not null,
  ip inet not null, mac macaddr, hostname text, comment text, server text,
  status text, is_dynamic boolean,
  expires_at timestamptz, last_seen_at timestamptz,
  collected_at timestamptz not null,
  foreign key (device_id, network_id) references public.devices(id, network_id) on delete cascade,
  unique (device_id, ip)
);
create index dhcp_leases_network_idx on public.dhcp_leases(network_id, ip);

-- IPAM: current holders, inventory-only reservations and history.
create table public.ip_addresses (
  id uuid primary key default gen_random_uuid(),
  network_id uuid not null references public.networks(id) on delete cascade,
  ip inet not null check (private.is_private_ip(ip)),
  mac macaddr,
  device_id uuid references public.devices(id) on delete set null,
  assignment text not null default 'observed' check (assignment in ('observed','reserved')),
  label text check (char_length(label) <= 120), note text check (char_length(note) <= 500),
  first_seen_at timestamptz, last_seen_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index ip_addresses_observed_idx on public.ip_addresses(network_id, ip, mac) where assignment = 'observed';
create unique index ip_addresses_reserved_idx on public.ip_addresses(network_id, ip) where assignment = 'reserved';
create index ip_addresses_device_idx on public.ip_addresses(device_id);

create table public.firewall_rules (
  device_id uuid not null references public.devices(id) on delete cascade,
  network_id uuid not null references public.networks(id) on delete cascade,
  table_name text not null check (table_name in ('filter','nat')),
  position integer not null,
  chain text, action text, comment text, summary text, disabled boolean, is_dynamic boolean,
  bytes numeric(24,0), packets numeric(24,0),
  collected_at timestamptz not null,
  primary key (device_id, table_name, position)
);
create index firewall_rules_network_idx on public.firewall_rules(network_id);

create table public.alert_rules (
  id uuid primary key default gen_random_uuid(),
  network_id uuid not null references public.networks(id) on delete cascade,
  type text not null check (type in ('device_offline','internet_down','latency_high','loss_high','cpu_high','memory_high','new_device','ip_conflict','agent_offline')),
  enabled boolean not null default true,
  threshold real,
  sustain_checks integer not null default 3 check (sustain_checks between 1 and 60),
  cooldown_minutes integer not null default 30 check (cooldown_minutes between 0 and 1440),
  severity text not null default 'warning' check (severity in ('info','warning','critical')),
  unique (network_id, type)
);

create table public.alerts (
  id uuid primary key default gen_random_uuid(),
  network_id uuid not null references public.networks(id) on delete cascade,
  type text not null,
  subject text not null default '',
  device_id uuid references public.devices(id) on delete cascade,
  severity text not null,
  title text not null,
  explanation text not null,
  status text not null default 'open' check (status in ('open','resolved')),
  occurrences integer not null default 1,
  started_at timestamptz not null,
  last_triggered_at timestamptz not null,
  resolved_at timestamptz,
  acknowledged_at timestamptz
);
create unique index alerts_one_open_idx on public.alerts(network_id, type, subject) where status = 'open';
create index alerts_recent_idx on public.alerts(network_id, started_at desc);
create index alerts_device_idx on public.alerts(device_id);

create table private.alert_breaches (
  network_id uuid not null references public.networks(id) on delete cascade,
  type text not null, subject text not null, count integer not null,
  primary key (network_id, type, subject)
);

create table public.events (
  id bigint generated always as identity primary key,
  network_id uuid not null references public.networks(id) on delete cascade,
  device_id uuid references public.devices(id) on delete set null,
  occurred_at timestamptz not null,
  kind text not null,
  severity text not null default 'info' check (severity in ('info','warning','critical')),
  message text not null,
  source text not null,
  dedupe_key text
);
create index events_recent_idx on public.events(network_id, occurred_at desc);
create index events_device_idx on public.events(device_id);
create unique index events_dedupe_idx on public.events(network_id, dedupe_key) where dedupe_key is not null;

create table public.topology_layouts (
  network_id uuid primary key references public.networks(id) on delete cascade,
  positions jsonb not null default '{}',
  updated_at timestamptz not null default now()
);

create table public.monitoring_settings (
  network_id uuid primary key references public.networks(id) on delete cascade,
  poll_interval_s integer not null default 60 check (poll_interval_s between 30 and 3600),
  scan_interval_min integer not null default 10 check (scan_interval_min between 5 and 1440),
  scan_enabled boolean not null default true,
  scan_cidrs cidr[] not null default '{}' check (private.all_private_cidrs(scan_cidrs) and cardinality(scan_cidrs) <= 8),
  internet_targets inet[] not null default '{1.1.1.1,8.8.8.8}' check (cardinality(internet_targets) between 1 and 4),
  wan_interface_id uuid references public.device_interfaces(id) on delete set null,
  raw_retention_days integer not null default 3 check (raw_retention_days between 1 and 7),
  hourly_retention_days integer not null default 180 check (hourly_retention_days between 30 and 365),
  event_retention_days integer not null default 90 check (event_retention_days between 7 and 730),
  scan_requested_at timestamptz,
  updated_at timestamptz not null default now()
);
create index monitoring_settings_wan_idx on public.monitoring_settings(wan_interface_id);
