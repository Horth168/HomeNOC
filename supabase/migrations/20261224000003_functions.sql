-- ---------- Alert engine ----------
create or replace function private.add_event(p_network uuid, p_device uuid, p_at timestamptz, p_kind text, p_severity text, p_message text, p_source text, p_dedupe text default null)
returns void language sql security definer set search_path = '' as $$
  insert into public.events(network_id, device_id, occurred_at, kind, severity, message, source, dedupe_key)
  values (p_network, p_device, p_at, left(p_kind,60), p_severity, left(p_message,500), left(p_source,60), left(p_dedupe,200))
  on conflict (network_id, dedupe_key) where dedupe_key is not null do nothing
$$;

-- Feed one check result. Opens after `sustain_checks` consecutive breaches, resolves on the first good one.
-- A repeat inside the cooldown reopens the previous alert instead of creating a new notification.
create or replace function private.evaluate(p_network uuid, p_type text, p_subject text, p_device uuid, p_breach boolean,
  p_title text, p_explanation text, p_recovery text, p_at timestamptz, p_severity text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.alert_rules; n integer; prev uuid; sev text;
begin
  if p_breach is null then return; end if;
  select * into r from public.alert_rules where network_id = p_network and type = p_type;
  if not found then return; end if;
  if not p_breach or not r.enabled then
    delete from private.alert_breaches where network_id = p_network and type = p_type and subject = p_subject;
    update public.alerts set status = 'resolved', resolved_at = p_at
      where network_id = p_network and type = p_type and subject = p_subject and status = 'open' and started_at <= p_at;
    if found then
      perform private.add_event(p_network, p_device, p_at, p_type||'_recovered', 'info',
        case when r.enabled then p_recovery else p_title||' (rule disabled)' end, 'alert-engine');
    end if;
    return;
  end if;
  update public.alerts set occurrences = occurrences + 1, last_triggered_at = p_at, explanation = p_explanation
    where network_id = p_network and type = p_type and subject = p_subject and status = 'open';
  if found then return; end if;
  insert into private.alert_breaches values (p_network, p_type, p_subject, 1)
    on conflict (network_id, type, subject) do update set count = private.alert_breaches.count + 1 returning count into n;
  if n < r.sustain_checks then return; end if;
  sev := coalesce(p_severity, r.severity);
  select id into prev from public.alerts
    where network_id = p_network and type = p_type and subject = p_subject and status = 'resolved'
      and resolved_at > p_at - make_interval(mins => r.cooldown_minutes)
    order by resolved_at desc limit 1;
  if prev is not null then
    update public.alerts set status = 'open', resolved_at = null, occurrences = occurrences + 1, last_triggered_at = p_at, explanation = p_explanation where id = prev;
  else
    insert into public.alerts(network_id, type, subject, device_id, severity, title, explanation, started_at, last_triggered_at)
      values (p_network, p_type, p_subject, p_device, sev, p_title, p_explanation, p_at, p_at);
    perform private.add_event(p_network, p_device, p_at, p_type, sev, p_title, 'alert-engine');
  end if;
end $$;

-- ---------- Network setup ----------
create or replace function private.seed_home_equipment(n uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.devices(network_id,name,category,vendor,model,ip,driver,is_monitored,is_known,name_locked,status,status_reason) values
   (n,'Internet provider','isp',null,null,null,'none',false,true,true,'unavailable','Provider network; HomeNOC only tests internet reachability'),
   (n,'ISP ONU','isp',null,null,null,'none',false,true,true,'unavailable','No management address configured; SNMP support is not assumed'),
   (n,'MAIN-ROUTER','router','MikroTik',null,'192.168.88.1','routeros',true,true,true,'unknown',null),
   (n,'CORE-SWITCH','switch','MikroTik',null,'192.168.88.35','routeros',true,true,true,'unknown',null),
   (n,'ROOM-ROUTER','router','MikroTik',null,'192.168.88.33','routeros',true,true,true,'unknown',null),
   (n,'POE-SWITCH','switch','Ruijie Reyee',null,'192.168.88.54','snmp',true,true,true,'unknown',null),
   (n,'AP-1F','access_point','Ruijie Reyee',null,'192.168.88.47','snmp',true,true,true,'unknown',null),
   (n,'AP-2F','access_point','Ruijie Reyee',null,'192.168.88.45','snmp',true,true,true,'unknown',null),
   (n,'Camera NVR','nvr','Hikvision',null,'192.168.88.100','ping',true,true,true,'unknown',null),
   (n,'Raspberry Pi 4','server','Raspberry Pi','Pi 4','192.168.88.43','ping',true,true,true,'unknown',null);
  insert into public.devices(network_id,name,category,vendor,ip,driver,is_monitored,is_known,name_locked)
   select n,'Camera '||x.ip,'camera','Hikvision',('192.168.88.'||x.ip)::inet,'ping',true,true,true
   from unnest(array[11,12,13,14,15,16,17]) x(ip);
  -- Uplinks are suggestions until the owner confirms them.
  insert into public.device_connections(network_id,source_device_id,target_device_id,provenance,evidence)
   select n,a.id,b.id,'inferred','Suggested starting topology; confirm the cabling'
   from (values ('Internet provider','ISP ONU'),('ISP ONU','MAIN-ROUTER'),('MAIN-ROUTER','CORE-SWITCH'),('MAIN-ROUTER','ROOM-ROUTER'),
     ('MAIN-ROUTER','POE-SWITCH'),('POE-SWITCH','AP-1F'),('POE-SWITCH','AP-2F'),('POE-SWITCH','Camera NVR')) v(s,t)
   join public.devices a on a.network_id=n and a.name=v.s join public.devices b on b.network_id=n and b.name=v.t;
  -- Example camera ports.
  insert into public.device_connections(network_id,source_device_id,target_device_id,source_port,provenance,evidence)
   select n,a.id,b.id,v.port,'inferred','Suggested starting topology; confirm the cabling'
   from (values ('Gi1','192.168.88.11'),('Gi2','192.168.88.12'),('Gi3','192.168.88.13'),('Gi4','192.168.88.14'),('Gi5','192.168.88.15'),('Gi6','192.168.88.16'),('Gi7','192.168.88.17')) v(port,ip)
   join public.devices a on a.network_id=n and a.name='POE-SWITCH' join public.devices b on b.network_id=n and b.ip=v.ip::inet;
end $$;

create or replace function public.create_network(p_name text, p_cidr cidr default null, p_starter boolean default false, p_demo boolean default false)
returns uuid language plpgsql security definer set search_path = '' as $$
declare n uuid; me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  if (select count(*) from public.networks where owner_id = me) >= 10 then raise exception 'Network limit reached'; end if;
  if p_cidr is not null and not private.is_private_cidr(p_cidr) then raise exception 'Only private subnets between /20 and /32 can be monitored'; end if;
  insert into public.networks(owner_id, name, is_demo) values (me, trim(p_name), p_demo) returning id into n;
  insert into public.monitoring_settings(network_id, scan_cidrs) values (n, case when p_cidr is null then '{}'::cidr[] else array[p_cidr] end);
  insert into public.topology_layouts(network_id) values (n);
  insert into public.alert_rules(network_id,type,threshold,sustain_checks,cooldown_minutes,severity) values
    (n,'device_offline',null,1,30,'warning'),(n,'internet_down',null,2,10,'critical'),(n,'latency_high',150,3,30,'warning'),
    (n,'loss_high',20,3,30,'warning'),(n,'cpu_high',85,5,60,'warning'),(n,'memory_high',90,5,60,'warning'),
    (n,'new_device',null,1,0,'info'),(n,'ip_conflict',null,1,60,'warning'),(n,'agent_offline',5,1,10,'critical');
  if p_starter then perform private.seed_home_equipment(n); end if;
  return n;
end $$;

-- ---------- Agent pairing ----------
create or replace function private.hash(t text) returns text language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(t,'UTF8')),'hex')
$$;

create or replace function public.create_pairing_code(p_network uuid) returns table(code text, expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare raw text; e timestamptz := now() + interval '15 minutes';
begin
  if not private.owns_network(p_network) then raise exception 'Not found' using errcode = '42501'; end if;
  delete from private.pairing_codes c where c.network_id = p_network or c.expires_at < now();
  raw := upper(left(replace(gen_random_uuid()::text,'-',''),12));
  insert into private.pairing_codes(code_hash, network_id, expires_at) values (private.hash(raw), p_network, e);
  return query select substr(raw,1,4)||'-'||substr(raw,5,4)||'-'||substr(raw,9,4), e;
end $$;

create or replace function public.agent_pair(p_code text, p_name text, p_mode text, p_version text, p_platform text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare n uuid; a uuid; tok text; demo boolean;
begin
  delete from private.pairing_codes c where c.code_hash = private.hash(upper(regexp_replace(p_code,'[^0-9A-Za-z]','','g')))
    and c.expires_at > now() returning c.network_id into n;
  if n is null then raise exception 'Pairing code is invalid or expired' using errcode = '28000'; end if;
  select is_demo into demo from public.networks where id = n;
  if p_mode not in ('real','mock') or demo <> (p_mode = 'mock') then
    raise exception 'A % agent cannot join a % network', p_mode, case when demo then 'demo' else 'real' end using errcode = '22023';
  end if;
  tok := replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
  insert into public.agents(network_id,name,mode,version,platform) values (n,left(coalesce(nullif(trim(p_name),''),'Agent'),80),p_mode,left(p_version,40),left(p_platform,80)) returning id into a;
  insert into private.agent_tokens(agent_id, token_hash) values (a, private.hash(tok));
  perform private.add_event(n,null,now(),'agent_paired','info','Agent "'||left(p_name,80)||'" paired','homenoc');
  return jsonb_build_object('agent_id',a,'token',tok,'network_id',n);
end $$;

create or replace function private.auth_agent(p_agent uuid, p_token text) returns public.agents
language plpgsql stable security definer set search_path = '' as $$
declare a public.agents;
begin
  select ag.* into a from public.agents ag join private.agent_tokens t on t.agent_id = ag.id
    where ag.id = p_agent and t.token_hash = private.hash(p_token) and ag.revoked_at is null;
  if a.id is null then raise exception 'Agent is not authorised' using errcode = '28000'; end if;
  return a;
end $$;

create or replace function public.revoke_agent(p_agent uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare n uuid;
begin
  select network_id into n from public.agents where id = p_agent;
  if n is null or not private.owns_network(n) then raise exception 'Not found' using errcode = '42501'; end if;
  update public.agents set revoked_at = now() where id = p_agent;
  delete from private.agent_tokens where agent_id = p_agent;
  update public.alerts set status='resolved', resolved_at=now() where network_id=n and type='agent_offline' and subject=p_agent::text and status='open';
end $$;

create or replace function public.agent_config(p_agent uuid, p_token text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare a public.agents;
begin
  a := private.auth_agent(p_agent, p_token);
  return (select jsonb_build_object('network_id', a.network_id,
    'poll_interval_s', s.poll_interval_s, 'scan_interval_min', s.scan_interval_min, 'scan_enabled', s.scan_enabled,
    'scan_cidrs', to_jsonb(s.scan_cidrs), 'internet_targets', (select jsonb_agg(host(x)) from unnest(s.internet_targets) x),
    'scan_requested_at', s.scan_requested_at,
    'devices', coalesce((select jsonb_agg(jsonb_build_object('id',d.id,'name',d.name,'ip',host(d.ip),'driver',d.driver,'category',d.category) order by d.ip)
       from public.devices d where d.network_id = a.network_id and d.is_monitored and d.ip is not null and d.driver <> 'none'),'[]'))
   from public.monitoring_settings s where s.network_id = a.network_id);
end $$;

-- ---------- Discovery ----------
create or replace function private.record_discovery(n uuid, at timestamptz, rows jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare x record; d public.devices; other public.devices; baseline boolean; label text;
begin
  baseline := not exists (select 1 from public.ip_addresses where network_id = n and assignment = 'observed');
  for x in select * from jsonb_to_recordset(rows) as t(ip inet, mac macaddr, hostname text, vendor text, category text, randomized boolean) loop
    continue when x.ip is null or not private.is_private_ip(x.ip);
    d := null; other := null;
    if x.mac is not null then
      select * into d from public.devices where network_id = n and mac = x.mac;
      if d.id is null then
        select * into d from public.devices where network_id = n and ip = x.ip and mac is null order by is_monitored desc limit 1;
      end if;
      select * into other from public.devices where network_id = n and ip = x.ip and mac is not null and mac <> x.mac order by is_monitored desc limit 1;
    else
      select * into d from public.devices where network_id = n and ip = x.ip order by is_monitored desc limit 1;
    end if;
    if d.id is not null then
      -- A router can own several addresses with one MAC: keep the managed address.
      update public.devices set mac = coalesce(mac, x.mac),
        ip = case when is_monitored and ip is not null then ip else x.ip end,
        hostname = coalesce(nullif(x.hostname,''), hostname), vendor = coalesce(vendor, x.vendor),
        name = case when not name_locked and coalesce(x.hostname,'') <> '' then left(x.hostname,120) else name end,
        category = case when category = 'unknown' and x.category is not null then x.category else category end,
        last_seen_at = greatest(last_seen_at, at),
        status = case when is_monitored then status else 'online' end,
        status_since = case when is_monitored or status = 'online' then status_since else at end,
        updated_at = now()
        where id = d.id;
    else
      label := left(coalesce(nullif(x.hostname,''), x.vendor||' '||host(x.ip), host(x.ip)),120);
      insert into public.devices(network_id,name,category,vendor,ip,mac,hostname,status,status_since,last_seen_at,details)
        values (n,label,coalesce(x.category,'unknown'),x.vendor,x.ip,x.mac,x.hostname,'online',at,at,
          jsonb_build_object('discovered_at',at,'mac_randomized',coalesce(x.randomized,false))) returning * into d;
      if not baseline then
        perform private.evaluate(n,'new_device',d.id::text,d.id,true,'New device: '||label,
          format('%s%s answered a scan and is not in your inventory.%s Mark it as known if you recognise it.', host(x.ip),
            coalesce(' ('||x.mac::text||')',''), case when x.randomized then ' Its MAC is randomised, which phones do for privacy, so it may be a device you already own.' else '' end),
          'Device marked as known',at);
      end if;
    end if;
    if other.id is not null and other.id <> d.id then
      if other.is_monitored then
        perform private.evaluate(n,'ip_conflict',host(x.ip),other.id,true,'Address conflict on '||host(x.ip),
          format('%s is recorded as %s (%s) but %s also answered for it. Two devices may share this address, or the hardware was replaced.',host(x.ip),other.name,other.mac,x.mac),
          'Address conflict cleared on '||host(x.ip),at);
      else
        update public.devices set ip = null, status = 'offline', status_since = at, status_reason = 'Address reassigned to another device' where id = other.id;
      end if;
    elsif x.mac is not null then
      perform private.evaluate(n,'ip_conflict',host(x.ip),d.id,false,'','','Address conflict cleared on '||host(x.ip),at);
    end if;
    if x.mac is not null then
      insert into public.ip_addresses(network_id,ip,mac,device_id,first_seen_at,last_seen_at) values (n,x.ip,x.mac,d.id,at,at)
        on conflict (network_id,ip,mac) where assignment = 'observed'
        do update set last_seen_at = greatest(public.ip_addresses.last_seen_at, excluded.last_seen_at), device_id = excluded.device_id;
    end if;
  end loop;
  if baseline and jsonb_array_length(rows) > 0 then
    perform private.add_event(n,null,at,'baseline','info',jsonb_array_length(rows)||' devices recorded as the starting baseline','discovery');
  end if;
end $$;

-- Marking a device known closes its "new device" alert.
create or replace function private.device_touched() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.updated_at := now();
  if new.is_known and not old.is_known then
    perform private.evaluate(new.network_id,'new_device',new.id::text,new.id,false,'','',new.name||' marked as known',now());
  end if;
  return new;
end $$;
create trigger devices_touched before update on public.devices for each row execute function private.device_touched();

-- ---------- Retention ----------
-- Run by the scheduler, not by uploads, so data of a network whose agent is gone still expires.
create or replace function private.maintain() returns void
language plpgsql security definer set search_path = '' as $$
declare s public.monitoring_settings; n uuid;
begin
 for s in select * from public.monitoring_settings loop
  n := s.network_id;
  delete from public.interface_metrics where network_id = n and collected_at < now() - make_interval(days => s.raw_retention_days);
  delete from public.device_metrics where network_id = n and collected_at < now() - make_interval(days => s.raw_retention_days);
  delete from public.internet_metrics where network_id = n and collected_at < now() - make_interval(days => greatest(s.raw_retention_days, 31));
  delete from public.interface_metrics_hourly where network_id = n and hour < now() - make_interval(days => s.hourly_retention_days);
  delete from public.device_metrics_hourly where network_id = n and hour < now() - make_interval(days => s.hourly_retention_days);
  delete from public.events where network_id = n and occurred_at < now() - make_interval(days => s.event_retention_days);
  delete from public.alerts where network_id = n and status = 'resolved' and resolved_at < now() - make_interval(days => s.event_retention_days);
  delete from public.ip_addresses where network_id = n and assignment = 'observed' and last_seen_at < now() - make_interval(days => s.hourly_retention_days);
  delete from private.ingest_batches b using public.agents a where a.id = b.agent_id and a.network_id = n and b.received_at < now() - interval '15 days';
 end loop;
end $$;

-- Raised by the scheduler because a dead agent cannot report its own absence.
create or replace function private.check_agents() returns void
language plpgsql security definer set search_path = '' as $$
declare a record;
begin
  for a in select ag.*, greatest(coalesce(r.threshold,5)*60, s.poll_interval_s*3) as limit_s
    from public.agents ag join public.monitoring_settings s using (network_id)
    join public.alert_rules r on r.network_id = ag.network_id and r.type = 'agent_offline'
    where ag.revoked_at is null and ag.last_seen_at is not null loop
    if a.last_seen_at < now() - make_interval(secs => a.limit_s) then
      perform private.evaluate(a.network_id,'agent_offline',a.id::text,null,true,'Monitoring agent "'||a.name||'" is offline',
        format('No upload since %s UTC. Device states are frozen until it returns. Check that the PC is on and has internet.',to_char(a.last_seen_at at time zone 'UTC','YYYY-MM-DD HH24:MI')),'',now());
    end if;
  end loop;
end $$;

-- ---------- Ingest ----------
-- The API gives anonymous callers 3 seconds by default, too little for a first scan of a large subnet. The agent waits 20.
create or replace function public.agent_ingest(p_agent uuid, p_token text, p_batch jsonb) returns jsonb
language plpgsql security definer set search_path = '' set statement_timeout = '15s' as $$
declare
  a public.agents; n uuid; at timestamptz := (p_batch->>'collected_at')::timestamptz; h timestamptz; bid uuid := (p_batch->>'batch_id')::uuid;
  x record; old public.devices; net jsonb := p_batch->'internet'; s public.monitoring_settings; r_lat real; r_loss real; r_cpu real; r_mem real; newest boolean; net_newest boolean;
begin
  a := private.auth_agent(p_agent, p_token); n := a.network_id;
  if octet_length(p_batch::text) > 2000000 then raise exception 'Batch too large' using errcode = '22023'; end if;
  if bid is null or at is null or at > now() + interval '10 minutes' or at < now() - interval '14 days' then
    raise exception 'Batch id or timestamp is not acceptable (check the PC clock)' using errcode = '22023'; end if;
  -- Far above any home network; stops one caller from filling the free database.
  if exists (select 1 from (values ('devices',1000),('interfaces',4000),('leases',10000),('firewall',4000),('discovered',33000),('neighbors',4000),('events',1000)) v(k,most)
      where jsonb_typeof(p_batch->v.k) = 'array' and jsonb_array_length(p_batch->v.k) > v.most) then
    raise exception 'Batch has too many rows' using errcode = '22023'; end if;
  if (p_batch->>'mode') is distinct from a.mode then raise exception 'Agent mode changed since pairing' using errcode = '22023'; end if;
  -- One batch at a time per network keeps alert evaluation ordered.
  perform pg_advisory_xact_lock(hashtextextended(n::text, 0));
  select * into a from public.agents where id = p_agent; -- again: another batch may have finished while this one waited
  select * into s from public.monitoring_settings where network_id = n;

  insert into private.ingest_batches(agent_id, batch_id) values (p_agent, bid) on conflict do nothing;
  if not found then
    update public.agents set last_seen_at = now() where id = p_agent;
    return jsonb_build_object('ok',true,'duplicate',true,'scan_requested_at',s.scan_requested_at);
  end if;
  h := date_trunc('hour', at);
  -- A second agent that uploads an old backlog must not replace what the first one reported since.
  newest := (a.last_collected_at is null or at >= a.last_collected_at)
    and not exists (select 1 from public.agents o where o.network_id = n and o.id <> p_agent and o.revoked_at is null and o.last_collected_at > at + interval '15 minutes');

  if a.last_collected_at is not null and at - a.last_collected_at > make_interval(secs => greatest(300, s.poll_interval_s*3)) then
    perform private.add_event(n,null,at,'monitoring_gap','warning',format('No monitoring data between %s and %s UTC (agent was not running)',
      to_char(a.last_collected_at at time zone 'UTC','YYYY-MM-DD HH24:MI'),to_char(at at time zone 'UTC','YYYY-MM-DD HH24:MI')),'homenoc','gap:'||p_agent||':'||at);
  end if;
  update public.agents set last_seen_at = now(), last_collected_at = case when p_batch ? 'devices' then greatest(last_collected_at, at) else last_collected_at end, version = left(coalesce(p_batch->>'version',version),40),
    queue_depth = coalesce((p_batch->>'queue_depth')::int,0), last_error = left(p_batch->>'last_error',500),
    capabilities = coalesce(p_batch->'capabilities', capabilities) where id = p_agent;
  perform private.evaluate(n,'agent_offline',p_agent::text,null,false,'','','Monitoring agent "'||a.name||'" is back online',now());

  select max(threshold) filter (where type='latency_high'), max(threshold) filter (where type='loss_high'),
         max(threshold) filter (where type='cpu_high'), max(threshold) filter (where type='memory_high')
    into r_lat, r_loss, r_cpu, r_mem from public.alert_rules where network_id = n;

  -- Internet
  if jsonb_typeof(net) = 'object' then
    -- Late uploads fill history but never change the current state or its alerts.
    select internet_checked_at is null or internet_checked_at <= at into net_newest from public.networks where id = n;
    insert into public.internet_metrics values (n, at, net->>'status', (net->>'latency_ms')::real, (net->>'loss_pct')::real) on conflict do nothing;
    update public.networks set internet_since = case when internet_status is distinct from net->>'status' then at else internet_since end,
      internet_status = net->>'status', internet_latency_ms = (net->>'latency_ms')::real, internet_loss_pct = (net->>'loss_pct')::real, internet_checked_at = at
      where id = n and (internet_checked_at is null or internet_checked_at <= at);
    if net_newest and net->>'status' <> 'unknown' then
      perform private.evaluate(n,'internet_down','internet',null,net->>'status'='offline','Internet is unreachable',
        'None of the test addresses answered from the monitoring PC. If the main router is online, suspect the ONU or the provider.','Internet connection restored',at);
      perform private.evaluate(n,'latency_high','internet',null,(net->>'latency_ms')::real > r_lat,'High internet latency',
        format('Average reply took %s ms; the limit is %s ms.',net->>'latency_ms',r_lat),'Internet latency is back to normal',at);
      perform private.evaluate(n,'loss_high','internet',null,net->>'status'<>'offline' and (net->>'loss_pct')::real > r_loss,'Internet packet loss',
        format('%s%% of test packets were lost; the limit is %s%%.',net->>'loss_pct',r_loss),'Internet packet loss is back to normal',at);
    end if;
  end if;

  -- Devices
  for x in select * from jsonb_to_recordset(coalesce(p_batch->'devices','[]')) as t(device_id uuid, status text, status_reason text, source text,
      latency_ms real, loss_pct real, cpu_pct real, mem_used_bytes bigint, mem_total_bytes bigint, temperature_c real, voltage_v real, uptime_s bigint,
      active_connections int, firmware text, model text, identity text, poe_budget_w real, poe_used_w real, metric_status jsonb, details jsonb) loop
    select * into old from public.devices where id = x.device_id and network_id = n;
    continue when old.id is null;
    insert into public.device_metrics values (n,x.device_id,at,coalesce(x.source,'icmp'),x.status,x.latency_ms,x.loss_pct,x.cpu_pct,
      case when x.mem_total_bytes > 0 then 100.0*x.mem_used_bytes/x.mem_total_bytes end,x.temperature_c,x.active_connections) on conflict do nothing;
    if x.status in ('online','warning','offline') then
      insert into public.device_metrics_hourly as m values (n,x.device_id,h,1,(x.status<>'offline')::int,
        coalesce(x.latency_ms,0),(x.latency_ms is not null)::int,coalesce(x.loss_pct,0),(x.loss_pct is not null)::int,coalesce(x.cpu_pct,0),(x.cpu_pct is not null)::int,
        case when x.mem_total_bytes>0 then 100.0*x.mem_used_bytes/x.mem_total_bytes else 0 end,(coalesce(x.mem_total_bytes,0)>0)::int)
        on conflict (device_id,hour) do update set samples=m.samples+1, up_samples=m.up_samples+excluded.up_samples,
          latency_sum=m.latency_sum+excluded.latency_sum, latency_n=m.latency_n+excluded.latency_n, loss_sum=m.loss_sum+excluded.loss_sum, loss_n=m.loss_n+excluded.loss_n,
          cpu_sum=m.cpu_sum+excluded.cpu_sum, cpu_n=m.cpu_n+excluded.cpu_n, mem_sum=m.mem_sum+excluded.mem_sum, mem_n=m.mem_n+excluded.mem_n;
    end if;
    if old.last_checked_at is null or old.last_checked_at <= at then
      update public.devices set status = x.status, status_reason = left(x.status_reason,300),
        status_since = case when old.status is distinct from x.status then at else status_since end,
        last_seen_at = case when x.status in ('online','warning') then greatest(at,last_seen_at) else last_seen_at end, last_checked_at = at,
        latency_ms = x.latency_ms, loss_pct = x.loss_pct,
        -- keep the last good reading; metric_status says whether it is live
        cpu_pct = coalesce(x.cpu_pct,cpu_pct), mem_used_bytes = coalesce(x.mem_used_bytes,mem_used_bytes), mem_total_bytes = coalesce(x.mem_total_bytes,mem_total_bytes),
        temperature_c = coalesce(x.temperature_c,temperature_c), voltage_v = coalesce(x.voltage_v,voltage_v), uptime_s = coalesce(x.uptime_s,uptime_s),
        active_connections = coalesce(x.active_connections,active_connections), firmware = coalesce(left(x.firmware,120),firmware), model = coalesce(left(x.model,120),model),
        poe_budget_w = coalesce(x.poe_budget_w,poe_budget_w), poe_used_w = coalesce(x.poe_used_w,poe_used_w),
        metric_status = coalesce(x.metric_status,metric_status), details = details || coalesce(x.details,'{}') where id = x.device_id;
      if old.status is distinct from x.status and (old.status in ('online','warning','offline') and x.status in ('online','warning','offline')) then
        perform private.add_event(n,x.device_id,at,'status_change',case when x.status='offline' then 'warning' else 'info' end,
          format('%s changed from %s to %s',old.name,old.status,x.status)||coalesce(': '||x.status_reason,''),coalesce(x.source,'icmp'));
      end if;
      if x.uptime_s is not null and old.uptime_s is not null and x.uptime_s < old.uptime_s - 60 then
        perform private.add_event(n,x.device_id,at,'reboot','warning',old.name||' restarted (its uptime counter went back)',coalesce(x.source,'snmp'));
      end if;
    end if;
    if (old.last_checked_at is null or old.last_checked_at <= at) and x.status in ('online','warning','offline') then
      perform private.evaluate(n,'device_offline',x.device_id::text,x.device_id,x.status='offline',old.name||' is offline',
        rtrim(coalesce(x.status_reason,'It stopped answering checks'),'.')||'.'||coalesce(' Last seen '||to_char(old.last_seen_at at time zone 'UTC','YYYY-MM-DD HH24:MI')||' UTC.',''),
        old.name||' is back online',at,case when old.category in ('router','switch') then 'critical' end);
      perform private.evaluate(n,'latency_high',x.device_id::text,x.device_id,x.latency_ms > r_lat,'High latency to '||old.name,
        format('Average reply took %s ms; the limit is %s ms.',x.latency_ms,r_lat),'Latency to '||old.name||' is back to normal',at);
      perform private.evaluate(n,'loss_high',x.device_id::text,x.device_id,x.status<>'offline' and x.loss_pct > r_loss,'Packet loss to '||old.name,
        format('%s%% of test packets were lost; the limit is %s%%.',x.loss_pct,r_loss),'Packet loss to '||old.name||' is back to normal',at);
      perform private.evaluate(n,'cpu_high',x.device_id::text,x.device_id,x.cpu_pct > r_cpu,'High CPU on '||old.name,
        format('CPU load is %s%%; the limit is %s%%.',x.cpu_pct,r_cpu),'CPU on '||old.name||' is back to normal',at);
      perform private.evaluate(n,'memory_high',x.device_id::text,x.device_id,100.0*x.mem_used_bytes/nullif(x.mem_total_bytes,0) > r_mem,'High memory use on '||old.name,
        format('Memory use is %s%%; the limit is %s%%.',round(100.0*x.mem_used_bytes/nullif(x.mem_total_bytes,0)),r_mem),'Memory on '||old.name||' is back to normal',at);
    end if;
  end loop;

  -- Interfaces
  create temporary table if not exists _ifs (device_id uuid, name text, if_type text, comment text, mac macaddr, running boolean, disabled boolean,
    speed_bps bigint, full_duplex boolean, rx_bytes numeric, tx_bytes numeric, rx_errors bigint, tx_errors bigint, last_change_at timestamptz,
    poe_status text, poe_enabled boolean, poe_power_w real, neighbor text, is_wan boolean, source text,
    seconds real, rx_delta bigint, tx_delta bigint) on commit drop;
  truncate pg_temp._ifs;
  insert into pg_temp._ifs select t.* from jsonb_to_recordset(coalesce(p_batch->'interfaces','[]')) as t(device_id uuid, name text, if_type text, comment text, mac macaddr, running boolean, disabled boolean,
    speed_bps bigint, full_duplex boolean, rx_bytes numeric, tx_bytes numeric, rx_errors bigint, tx_errors bigint, last_change_at timestamptz,
    poe_status text, poe_enabled boolean, poe_power_w real, neighbor text, is_wan boolean, source text, seconds real, rx_delta bigint, tx_delta bigint)
    join public.devices d on d.id = t.device_id and d.network_id = n;
  insert into public.device_interfaces as i (network_id,device_id,name,if_type,comment,mac,running,disabled,speed_bps,full_duplex,rx_bytes,tx_bytes,rx_errors,tx_errors,
      rx_bps,tx_bps,last_change_at,poe_status,poe_enabled,poe_power_w,neighbor,is_wan,source,collected_at)
    select distinct on (device_id,name) n,device_id,left(name,120),if_type,left(comment,200),mac,running,disabled,speed_bps,full_duplex,rx_bytes,tx_bytes,rx_errors,tx_errors,
      (rx_delta*8/nullif(seconds,0))::bigint,(tx_delta*8/nullif(seconds,0))::bigint,last_change_at,poe_status,poe_enabled,poe_power_w,left(neighbor,200),coalesce(is_wan,false),source,at from pg_temp._ifs
    on conflict (device_id,name) do update set if_type=excluded.if_type, comment=excluded.comment, mac=coalesce(excluded.mac,i.mac), running=excluded.running, disabled=excluded.disabled,
      speed_bps=excluded.speed_bps, full_duplex=excluded.full_duplex, rx_bytes=excluded.rx_bytes, tx_bytes=excluded.tx_bytes, rx_errors=excluded.rx_errors, tx_errors=excluded.tx_errors,
      rx_bps=excluded.rx_bps, tx_bps=excluded.tx_bps, last_change_at=coalesce(excluded.last_change_at,i.last_change_at), poe_status=excluded.poe_status, poe_enabled=excluded.poe_enabled,
      poe_power_w=excluded.poe_power_w, neighbor=excluded.neighbor, is_wan=excluded.is_wan, source=excluded.source, collected_at=excluded.collected_at
      where i.collected_at is null or i.collected_at <= excluded.collected_at;
  with m as (
    insert into public.interface_metrics(network_id,interface_id,collected_at,source,seconds,rx_bytes,tx_bytes,rx_bps,tx_bps)
      select n,i.id,at,t.source,t.seconds,t.rx_delta,t.tx_delta,(t.rx_delta*8/t.seconds)::bigint,(t.tx_delta*8/t.seconds)::bigint
      from pg_temp._ifs t join public.device_interfaces i on i.device_id=t.device_id and i.name=left(t.name,120)
      where t.seconds > 0 and t.rx_delta is not null and t.tx_delta is not null and t.running
      on conflict do nothing returning *)
  insert into public.interface_metrics_hourly as g
    select n,m.interface_id,h,1,m.seconds,m.rx_bytes,m.tx_bytes,m.rx_bps,m.tx_bps from m
    on conflict (interface_id,hour) do update set samples=g.samples+1, seconds=g.seconds+excluded.seconds, rx_bytes=g.rx_bytes+excluded.rx_bytes, tx_bytes=g.tx_bytes+excluded.tx_bytes,
      rx_peak_bps=greatest(g.rx_peak_bps,excluded.rx_peak_bps), tx_peak_bps=greatest(g.tx_peak_bps,excluded.tx_peak_bps);
  if s.wan_interface_id is null then
    update public.monitoring_settings set wan_interface_id = (select i.id from public.device_interfaces i where i.network_id=n and i.is_wan and i.running order by i.created_at limit 1) where network_id=n
      and exists (select 1 from public.device_interfaces i where i.network_id=n and i.is_wan and i.running);
  end if;

  -- DHCP leases: a delivered list replaces that router's previous one
  if newest and jsonb_typeof(p_batch->'lease_devices') = 'array' then
    insert into public.dhcp_leases as l (network_id,device_id,ip,mac,hostname,comment,server,status,is_dynamic,expires_at,last_seen_at,collected_at)
      select distinct on (t.device_id,t.ip) n,t.device_id,t.ip,t.mac,left(t.hostname,200),left(t.comment,200),t.server,t.status,t.is_dynamic,t.expires_at,t.last_seen_at,at
      from jsonb_to_recordset(coalesce(p_batch->'leases','[]')) as t(device_id uuid, ip inet, mac macaddr, hostname text, comment text, server text, status text, is_dynamic boolean, expires_at timestamptz, last_seen_at timestamptz)
      join public.devices d on d.id=t.device_id and d.network_id=n
      on conflict (device_id,ip) do update set mac=excluded.mac, hostname=excluded.hostname, comment=excluded.comment, server=excluded.server, status=excluded.status,
        is_dynamic=excluded.is_dynamic, expires_at=excluded.expires_at, last_seen_at=excluded.last_seen_at, collected_at=excluded.collected_at;
    delete from public.dhcp_leases where network_id=n and collected_at < at
      and device_id in (select v::uuid from jsonb_array_elements_text(p_batch->'lease_devices') v);
  end if;

  -- Firewall counters (read-only view of the router)
  if newest and jsonb_typeof(p_batch->'firewall_devices') = 'array' then
    insert into public.firewall_rules as f
      select distinct on (t.device_id,t.table_name,t.position) t.device_id,n,t.table_name,t.position,t.chain,t.action,left(t.comment,200),left(t.summary,300),t.disabled,t.is_dynamic,t.bytes,t.packets,at
      from jsonb_to_recordset(coalesce(p_batch->'firewall','[]')) as t(device_id uuid, table_name text, position int, chain text, action text, comment text, summary text, disabled boolean, is_dynamic boolean, bytes numeric, packets numeric)
      join public.devices d on d.id=t.device_id and d.network_id=n
      on conflict (device_id,table_name,position) do update set chain=excluded.chain, action=excluded.action, comment=excluded.comment, summary=excluded.summary,
        disabled=excluded.disabled, is_dynamic=excluded.is_dynamic, bytes=excluded.bytes, packets=excluded.packets, collected_at=excluded.collected_at;
    delete from public.firewall_rules where network_id=n and collected_at < at
      and device_id in (select v::uuid from jsonb_array_elements_text(p_batch->'firewall_devices') v);
  end if;

  if newest and jsonb_typeof(p_batch->'discovered') = 'array' then perform private.record_discovery(n, at, p_batch->'discovered'); end if;
  if newest and coalesce((p_batch->>'scan_complete')::boolean,false) then
    update public.devices d set status='offline', status_since=at, status_reason='Not seen in recent scans' where d.network_id=n and not d.is_monitored and d.status='online'
      and d.last_seen_at < at - make_interval(mins => greatest(15, s.scan_interval_min*2+1));
  end if;

  -- One known neighbour on a port suggests a link; the owner decides whether it is confirmed.
  for x in select t.device_id, t.interface, min(d2.id::text)::uuid as peer, min(d2.name) as peer_name
      from jsonb_to_recordset(coalesce(p_batch->'neighbors','[]')) as t(device_id uuid, interface text, mac macaddr, ip inet)
      join public.devices d1 on d1.id=t.device_id and d1.network_id=n
      join public.devices d2 on d2.network_id=n and d2.id<>d1.id and (d2.mac=t.mac or d2.ip=t.ip)
      group by t.device_id, t.interface having count(distinct d2.id)=1 loop
    insert into public.device_connections as c (network_id,source_device_id,target_device_id,source_port,provenance,evidence)
      values (n,x.device_id,x.peer,left(x.interface,120),'inferred','Neighbour discovery saw '||x.peer_name||' on '||x.interface)
      on conflict (network_id, least(source_device_id,target_device_id), greatest(source_device_id,target_device_id))
      do update set source_port=case when c.source_device_id=excluded.source_device_id then coalesce(c.source_port,excluded.source_port) else c.source_port end,
        target_port=case when c.target_device_id=excluded.source_device_id then coalesce(c.target_port,excluded.source_port) else c.target_port end,
        evidence=excluded.evidence where c.provenance='inferred' and (c.source_port is null or c.target_port is null);
  end loop;

  for x in select * from jsonb_to_recordset(coalesce(p_batch->'events','[]')) as t(device_id uuid, occurred_at timestamptz, kind text, severity text, message text, source text, dedupe_key text) loop
    perform private.add_event(n,(select id from public.devices where id=x.device_id and network_id=n),coalesce(x.occurred_at,at),x.kind,
      case when x.severity in ('info','warning','critical') then x.severity else 'info' end,x.message,coalesce(x.source,'agent'),x.dedupe_key);
  end loop;

  return jsonb_build_object('ok',true,'duplicate',false,'scan_requested_at',s.scan_requested_at);
end $$;

-- ---------- Chart queries (RLS applies: security invoker) ----------
create or replace function public.interface_series(p_interface uuid, p_hours integer)
returns table(t timestamptz, rx_bps double precision, tx_bps double precision, rx_peak bigint, tx_peak bigint, samples bigint)
language sql stable set search_path = '' as $$
  with b as (select make_interval(secs => case when p_hours<=1 then 60 when p_hours<=6 then 120 when p_hours<=24 then 300 when p_hours<=168 then 3600 else 21600 end) w)
  select date_bin(b.w, m.collected_at, timestamptz '2020-01-01'), sum(m.rx_bytes)*8/sum(m.seconds)::float8, sum(m.tx_bytes)*8/sum(m.seconds)::float8, max(m.rx_bps), max(m.tx_bps), count(*)
    from public.interface_metrics m, b where p_hours<=24 and m.interface_id=p_interface and m.collected_at > now()-make_interval(hours=>p_hours) group by 1
  union all
  select date_bin(b.w, m.hour, timestamptz '2020-01-01'), sum(m.rx_bytes)*8/sum(m.seconds), sum(m.tx_bytes)*8/sum(m.seconds), max(m.rx_peak_bps), max(m.tx_peak_bps), sum(m.samples)
    from public.interface_metrics_hourly m, b where p_hours>24 and m.interface_id=p_interface and m.hour > now()-make_interval(hours=>p_hours) group by 1
  order by 1
$$;

create or replace function public.device_series(p_device uuid, p_hours integer)
returns table(t timestamptz, latency_ms double precision, loss_pct double precision, cpu_pct double precision, mem_pct double precision, up_pct double precision, samples bigint)
language sql stable set search_path = '' as $$
  with b as (select make_interval(secs => case when p_hours<=1 then 60 when p_hours<=6 then 120 when p_hours<=24 then 300 when p_hours<=168 then 3600 else 21600 end) w)
  select date_bin(b.w,m.collected_at,timestamptz '2020-01-01'), avg(m.latency_ms), avg(m.loss_pct), avg(m.cpu_pct), avg(m.mem_pct),
      100.0*count(*) filter (where m.status in ('online','warning'))/nullif(count(*) filter (where m.status in ('online','warning','offline')),0), count(*)
    from public.device_metrics m, b where p_hours<=24 and m.device_id=p_device and m.collected_at > now()-make_interval(hours=>p_hours) group by 1
  union all
  select date_bin(b.w,m.hour,timestamptz '2020-01-01'), sum(latency_sum)/nullif(sum(latency_n),0), sum(loss_sum)/nullif(sum(loss_n),0), sum(cpu_sum)/nullif(sum(cpu_n),0),
      sum(mem_sum)/nullif(sum(mem_n),0), 100.0*sum(up_samples)/nullif(sum(m.samples),0), sum(m.samples)
    from public.device_metrics_hourly m, b where p_hours>24 and m.device_id=p_device and m.hour > now()-make_interval(hours=>p_hours) group by 1
  order by 1
$$;

create or replace function public.internet_series(p_network uuid, p_hours integer)
returns table(t timestamptz, latency_ms double precision, loss_pct double precision, up_pct double precision)
language sql stable set search_path = '' as $$
  select date_bin(make_interval(secs => case when p_hours<=1 then 60 when p_hours<=24 then 300 when p_hours<=168 then 3600 else 21600 end),collected_at,timestamptz '2020-01-01'),
    avg(m.latency_ms), avg(m.loss_pct), 100.0*count(*) filter (where status in ('online','warning'))/nullif(count(*) filter (where status<>'unknown'),0)
  from public.internet_metrics m where network_id=p_network and collected_at > now()-make_interval(hours=>p_hours) group by 1 order by 1
$$;

create or replace function public.interface_usage(p_network uuid, p_hours integer)
returns table(interface_id uuid, rx_bytes numeric, tx_bytes numeric, rx_avg_bps double precision, tx_avg_bps double precision, rx_peak_bps bigint, tx_peak_bps bigint, seconds double precision)
language sql stable set search_path = '' as $$
  select m.interface_id, sum(m.rx_bytes), sum(m.tx_bytes), sum(m.rx_bytes)*8/sum(m.seconds), sum(m.tx_bytes)*8/sum(m.seconds), max(m.rx_peak_bps), max(m.tx_peak_bps), sum(m.seconds)
  from public.interface_metrics_hourly m where m.network_id=p_network and m.hour >= date_trunc('hour',now()-make_interval(hours=>p_hours)) group by 1
$$;

create or replace function public.daily_usage(p_interface uuid, p_days integer, p_tz text)
returns table(day date, rx_bytes numeric, tx_bytes numeric, seconds double precision)
language sql stable set search_path = '' as $$
  select (m.hour at time zone p_tz)::date, sum(m.rx_bytes), sum(m.tx_bytes), sum(m.seconds)
  from public.interface_metrics_hourly m where m.interface_id=p_interface and m.hour > now()-make_interval(days=>p_days) group by 1 order by 1
$$;

-- ---------- Grants ----------
revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.owns_network(uuid), private.is_private_cidr(cidr), private.all_private_cidrs(cidr[]), private.is_private_ip(inet) to authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function public.create_network(text,cidr,boolean,boolean), public.create_pairing_code(uuid), public.revoke_agent(uuid),
  public.interface_series(uuid,integer), public.device_series(uuid,integer), public.internet_series(uuid,integer),
  public.interface_usage(uuid,integer), public.daily_usage(uuid,integer,text) to authenticated;
-- The agent calls with the public key; its own token is the credential.
grant execute on function public.agent_pair(text,text,text,text,text), public.agent_config(uuid,text), public.agent_ingest(uuid,text,jsonb) to anon, authenticated;
