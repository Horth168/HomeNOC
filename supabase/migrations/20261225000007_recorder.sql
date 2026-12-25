-- Hikvision recorders: a new way to read a device, and alerts for its disks and recordings.
-- Taken in the order an upload uses them, so that this cannot deadlock with a running one.
set local lock_timeout = '5s';
lock table public.alert_rules, public.networks, public.devices in access exclusive mode;

alter table public.devices drop constraint devices_driver_check,
  add constraint devices_driver_check check (driver in ('ping','routeros','snmp','hikvision','none'));
alter table public.alert_rules drop constraint alert_rules_type_check,
  add constraint alert_rules_type_check check (type in ('device_offline','internet_down','latency_high','loss_high','cpu_high','memory_high','new_device','ip_conflict','agent_offline','disk_problem','recording_stopped'));

-- Every network gets both rules, now and when it is created.
create function private.seed_recorder_rules() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.alert_rules(network_id,type,threshold,sustain_checks,cooldown_minutes,severity) values
    (new.id,'disk_problem',null,2,60,'critical'),(new.id,'recording_stopped',null,3,60,'warning') on conflict (network_id,type) do nothing;
  return null;
end $$;
create trigger networks_recorder_rules after insert on public.networks for each row execute function private.seed_recorder_rules();
insert into public.alert_rules(network_id,type,threshold,sustain_checks,cooldown_minutes,severity)
  select n.id, v.type, null, v.sustain, 60, v.severity from public.networks n cross join (values ('disk_problem',2,'critical'),('recording_stopped',3,'warning')) v(type,sustain,severity)
  on conflict (network_id,type) do nothing;

-- Runs once per upload. A value that could not be read is left alone: null never opens or closes an alert.
create function private.check_recorder() returns trigger
language plpgsql security definer set search_path = '' as $$
declare disks jsonb; chans jsonb; bad text; n integer; good integer;
begin
  if new.last_checked_at is not distinct from old.last_checked_at then return null; end if;
  if new.metric_status->'disks'->>'state' = 'live' and jsonb_typeof(new.details->'disks') = 'array' then
    disks := new.details->'disks';
    select count(*), string_agg(left(d->>'name',60)||': '||left(d->>'status',40), ', ') filter (where d->>'ok' = 'false'), count(*) filter (where d->>'ok' = 'true') into n, bad, good from jsonb_array_elements(disks) d;
    perform private.evaluate(new.network_id,'disk_problem',new.id::text,new.id,case when n = 0 or bad is not null then true when good = n then false end,'Disk problem on '||new.name,
      case when n = 0 then 'The recorder reports no disk, so nothing is being recorded. Check that the disk is still connected.'
        else 'The recorder reports '||left(bad,300)||'. Recordings may be lost. Check the disk in the recorder''s Storage page.' end,
      'Disks on '||new.name||' are fine again',new.last_checked_at);
  end if;
  if new.metric_status->'recording'->>'state' = 'live' and jsonb_typeof(new.details->'channels') = 'array' then
    chans := new.details->'channels';
    select count(*), string_agg(left(c->>'name',80), ', ') filter (where c->>'recording' = 'false'), count(*) filter (where c->>'recording' = 'true') into n, bad, good from jsonb_array_elements(chans) c;
    perform private.evaluate(new.network_id,'recording_stopped',new.id::text,new.id,case when bad is not null then true when good = n then false end,'Cameras not being recorded on '||new.name,
      left(bad,400)||': not recording now. If a camera records only on motion or at set times, this is normal and you can turn this rule off.',
      'No camera on '||new.name||' is reported as not recording any more',new.last_checked_at);
  end if;
  return null;
end $$;
create trigger devices_recorder_alerts after update of last_checked_at on public.devices for each row when (new.driver = 'hikvision' and new.is_monitored) execute function private.check_recorder();

-- When the owner stops reading a recorder, its last values and alerts must not linger.
create function private.recorder_dropped() returns trigger
language plpgsql security definer set search_path = '' as $$
declare at timestamptz := now() + interval '10 minutes'; -- uploads may be that far ahead, and an alert only closes after it started
begin
  new.details := new.details - 'disks' - 'channels';
  new.metric_status := new.metric_status - 'disks' - 'recording';
  perform private.evaluate(new.network_id,'disk_problem',new.id::text,new.id,false,'','','Disk alerts closed: '||new.name||' is no longer read',at);
  perform private.evaluate(new.network_id,'recording_stopped',new.id::text,new.id,false,'','','Recording alerts closed: '||new.name||' is no longer read',at);
  return new;
end $$;
create trigger devices_recorder_dropped before update of driver, is_monitored on public.devices for each row
  when (old.driver = 'hikvision' and old.is_monitored and (new.driver <> 'hikvision' or not new.is_monitored)) execute function private.recorder_dropped();
revoke all on function private.seed_recorder_rules(), private.check_recorder(), private.recorder_dropped() from public;
