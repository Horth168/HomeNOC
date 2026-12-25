-- Pi-hole: a new way to read a device, and alerts for blocking that stays off and names that are not answered.
-- Taken in the order an upload uses them, so that this cannot deadlock with a running one.
set local lock_timeout = '5s';
lock table public.alert_rules, public.networks, public.devices in access exclusive mode;

alter table public.devices drop constraint devices_driver_check,
  add constraint devices_driver_check check (driver in ('ping','routeros','snmp','hikvision','pihole','none'));
alter table public.alert_rules drop constraint alert_rules_type_check,
  add constraint alert_rules_type_check check (type in ('device_offline','internet_down','latency_high','loss_high','cpu_high','memory_high','new_device','ip_conflict','agent_offline','disk_problem','recording_stopped','pihole_off','dns_down'));

-- Every network gets both rules, now and when it is created.
create function private.seed_pihole_rules() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.alert_rules(network_id,type,threshold,sustain_checks,cooldown_minutes,severity) values
    (new.id,'pihole_off',null,10,60,'warning'),(new.id,'dns_down',null,3,60,'critical') on conflict (network_id,type) do nothing;
  return null;
end $$;
create trigger networks_pihole_rules after insert on public.networks for each row execute function private.seed_pihole_rules();
insert into public.alert_rules(network_id,type,threshold,sustain_checks,cooldown_minutes,severity)
  select n.id, v.type, null, v.sustain, 60, v.severity from public.networks n cross join (values ('pihole_off',10,'warning'),('dns_down',3,'critical')) v(type,sustain,severity)
  on conflict (network_id,type) do nothing;

-- Runs once per upload. A value that could not be read is left alone: null never opens or closes an alert.
create function private.check_pihole() returns trigger
language plpgsql security definer set search_path = '' as $$
declare b text;
begin
  if new.last_checked_at is not distinct from old.last_checked_at then return null; end if;
  -- A computer that is off has its own alert.
  if new.metric_status->'dns'->>'state' = 'live' and new.status in ('online','warning') then
    perform private.evaluate(new.network_id,'dns_down',new.id::text,new.id,case new.details->>'dns_ok' when 'true' then false when 'false' then true end,
      'Websites may not open: '||new.name||' stopped answering','The Pi-hole does not answer when devices look up website names, so most websites and apps will not open at home. Restart the Raspberry Pi. Until it is back, you can set the main router''s DNS to 1.1.1.1.',
      new.name||' answers website names again',new.last_checked_at);
  end if;
  if new.metric_status->'pihole'->>'state' = 'live' then
    b := new.details->'pihole'->>'blocking';
    perform private.evaluate(new.network_id,'pihole_off',new.id::text,new.id,case when b = 'enabled' then false when b in ('disabled','failed') then true end,
      'Ad and scam blocking is off on '||new.name,'The Pi-hole still answers, but it blocks nothing. Turn blocking on again on its own page.',
      'Ad and scam blocking is on again on '||new.name,new.last_checked_at);
  end if;
  return null;
end $$;
create trigger devices_pihole_alerts after update of last_checked_at on public.devices for each row when (new.driver = 'pihole' and new.is_monitored) execute function private.check_pihole();

-- When the owner stops reading a Pi-hole, its last values and alerts must not linger.
create function private.pihole_dropped() returns trigger
language plpgsql security definer set search_path = '' as $$
declare at timestamptz := now() + interval '10 minutes'; -- uploads may be that far ahead, and an alert only closes after it started
begin
  new.details := new.details - 'pihole' - 'dns_ok';
  new.metric_status := new.metric_status - 'pihole' - 'dns';
  perform private.evaluate(new.network_id,'dns_down',new.id::text,new.id,false,'','','DNS alerts closed: '||new.name||' is no longer read',at);
  perform private.evaluate(new.network_id,'pihole_off',new.id::text,new.id,false,'','','Blocking alerts closed: '||new.name||' is no longer read',at);
  return new;
end $$;
create trigger devices_pihole_dropped before update of driver, is_monitored on public.devices for each row
  when (old.driver = 'pihole' and old.is_monitored and (new.driver <> 'pihole' or not new.is_monitored)) execute function private.pihole_dropped();
revoke all on function private.seed_pihole_rules(), private.check_pihole(), private.pihole_dropped() from public;

-- As before, and blocking that stays off now also reaches phones that only want serious alerts.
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
        new.severity = 'critical' or new.type in ('device_offline','recording_stopped','pihole_off')
      from public.networks n where n.id = new.network_id and not n.is_demo
        and exists (select 1 from public.push_subscriptions s where s.user_id = n.owner_id)
        and (select count(*) from private.push_queue q where q.user_id = n.owner_id) < 50;
  exception when others then raise warning 'queue_alert: %', sqlerrm;
  end;
  return new;
end $$;
