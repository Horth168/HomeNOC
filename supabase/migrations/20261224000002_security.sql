-- Row Level Security: a row is visible only to the owner of its network.
create or replace function private.owns_network(n uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.networks where id = n and owner_id = (select auth.uid()))
$$;
revoke all on function private.owns_network(uuid) from public;
grant execute on function private.owns_network(uuid) to authenticated;
grant execute on function private.is_private_cidr(cidr), private.all_private_cidrs(cidr[]), private.is_private_ip(inet) to authenticated;

revoke all on all tables in schema public from anon, authenticated;

alter table public.users enable row level security;
create policy users_select on public.users for select to authenticated using (id = (select auth.uid()));
create policy users_update on public.users for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));
grant select on public.users to authenticated;
grant update (display_name, theme) on public.users to authenticated;

alter table public.networks enable row level security;
create policy networks_select on public.networks for select to authenticated using (owner_id = (select auth.uid()));
create policy networks_update on public.networks for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy networks_delete on public.networks for delete to authenticated using (owner_id = (select auth.uid()));
grant select, delete on public.networks to authenticated;
grant update (name) on public.networks to authenticated;

do $$
declare t text;
begin
  foreach t in array array['agents','devices','device_interfaces','device_connections','device_metrics','device_metrics_hourly',
    'interface_metrics','interface_metrics_hourly','internet_metrics','dhcp_leases','ip_addresses','firewall_rules',
    'alert_rules','alerts','events','topology_layouts','monitoring_settings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select to authenticated using (network_id in (select id from public.networks where owner_id = (select auth.uid())))', t||'_select', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
  -- Tables the owner edits. Column grants keep monitored values read-only from the browser.
  foreach t in array array['devices','device_connections','topology_layouts','ip_addresses'] loop
    execute format('create policy %I on public.%I for insert to authenticated with check (network_id in (select id from public.networks where owner_id = (select auth.uid())))', t||'_insert', t);
    execute format('create policy %I on public.%I for delete to authenticated using (network_id in (select id from public.networks where owner_id = (select auth.uid())))', t||'_delete', t);
    execute format('grant delete on public.%I to authenticated', t);
  end loop;
  foreach t in array array['devices','device_connections','topology_layouts','alert_rules','alerts','monitoring_settings'] loop
    execute format('create policy %I on public.%I for update to authenticated using (network_id in (select id from public.networks where owner_id = (select auth.uid()))) with check (network_id in (select id from public.networks where owner_id = (select auth.uid())))', t||'_update', t);
  end loop;
end $$;

grant insert (network_id,name,category,icon,vendor,model,location,notes,ip,mac,driver,is_monitored,is_known,name_locked) on public.devices to authenticated;
grant update (name,category,icon,vendor,model,location,notes,ip,mac,driver,is_monitored,is_known,name_locked) on public.devices to authenticated;
grant insert (network_id,source_device_id,target_device_id,source_port,target_port,provenance,evidence) on public.device_connections to authenticated;
grant update (source_port,target_port,provenance,evidence) on public.device_connections to authenticated;
grant insert, update on public.topology_layouts to authenticated;
grant update (enabled,threshold,sustain_checks,cooldown_minutes,severity) on public.alert_rules to authenticated;
grant update (acknowledged_at) on public.alerts to authenticated;
grant update (poll_interval_s,scan_interval_min,scan_enabled,scan_cidrs,internet_targets,wan_interface_id,raw_retention_days,hourly_retention_days,event_retention_days,scan_requested_at) on public.monitoring_settings to authenticated;

-- IP inventory: users manage reservations only; observations come from the agent.
drop policy ip_addresses_insert on public.ip_addresses;
drop policy ip_addresses_delete on public.ip_addresses;
create policy ip_addresses_insert on public.ip_addresses for insert to authenticated
  with check (assignment = 'reserved' and network_id in (select id from public.networks where owner_id = (select auth.uid())));
create policy ip_addresses_delete on public.ip_addresses for delete to authenticated
  using (assignment = 'reserved' and network_id in (select id from public.networks where owner_id = (select auth.uid())));
grant insert (network_id,ip,mac,assignment,label,note) on public.ip_addresses to authenticated;

-- A WAN interface must belong to the same network.
create or replace function private.check_settings() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.wan_interface_id is not null and not exists
     (select 1 from public.device_interfaces i where i.id = new.wan_interface_id and i.network_id = new.network_id) then
    raise exception 'WAN interface does not belong to this network';
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger monitoring_settings_check before update on public.monitoring_settings
  for each row execute function private.check_settings();

-- Profile row for every sign-up.
create or replace function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.users(id, display_name) values (new.id, left(new.raw_user_meta_data->>'display_name', 80)) on conflict do nothing;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function private.handle_new_user();

revoke all on all tables in schema private from public, anon, authenticated;
