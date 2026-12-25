-- Internet speed tests. The owner asks for one, the agent on the home PC runs it, and only the agent can record a result.
create table public.speed_tests (
  id uuid primary key default gen_random_uuid(),
  network_id uuid not null references public.networks(id) on delete cascade,
  agent_id uuid references public.agents(id) on delete set null,
  status text not null default 'requested' check (status in ('requested','running','done','failed')),
  phase text check (phase in ('latency','download','upload')),
  requested_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  download_bps bigint check (download_bps between 0 and 1000000000000),
  upload_bps bigint check (upload_bps between 0 and 1000000000000),
  latency_ms real check (latency_ms between 0 and 60000),
  jitter_ms real check (jitter_ms between 0 and 60000),
  bytes_used bigint check (bytes_used >= 0),
  server text check (char_length(server) <= 80),
  error text check (char_length(error) <= 300)
);
create index speed_tests_history on public.speed_tests (network_id, requested_at desc);
create index speed_tests_agent on public.speed_tests (agent_id);
-- At most one unfinished test for each network, even when two devices press the button together.
create unique index speed_tests_one_open on public.speed_tests (network_id) where status in ('requested','running');

alter table public.speed_tests enable row level security;
revoke all on public.speed_tests from public, anon, authenticated;
grant select on public.speed_tests to authenticated;
create policy speed_tests_read on public.speed_tests for select to authenticated using ((select private.owns_network(network_id)));

-- Ends tests that were never picked up, or whose agent stopped halfway.
create function private.expire_speed_tests(p_network uuid) returns void
language sql security definer set search_path = '' as $$
  update public.speed_tests set status = 'failed', phase = null, finished_at = now(),
    error = case status when 'requested' then 'The monitoring agent did not start this test. Check that it is running and up to date.' else 'The monitoring agent stopped before the test finished.' end
  where network_id = p_network and ((status = 'requested' and requested_at < now() - interval '2 minutes') or (status = 'running' and started_at < now() - interval '3 minutes'));
$$;

create function public.request_speed_test(p_network uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare r uuid;
begin
  if not private.owns_network(p_network) then raise exception 'Not found' using errcode = '42501'; end if;
  perform 1 from public.networks where id = p_network for no key update; -- one request at a time, without holding up the agent's uploads
  if not exists (select 1 from public.agents where network_id = p_network and revoked_at is null) then raise exception 'Connect a monitoring agent first. It runs the test.'; end if;
  perform private.expire_speed_tests(p_network);
  select id into r from public.speed_tests where network_id = p_network and status in ('requested','running');
  if found then return r; end if;
  if (select count(*) from public.speed_tests where network_id = p_network and requested_at > now() - interval '1 hour') >= 10 then
    raise exception 'You can run 10 speed tests an hour. Each one can use several hundred MB.'; end if;
  delete from public.speed_tests where network_id = p_network and requested_at < now() - interval '1 year';
  insert into public.speed_tests(network_id) values (p_network) returning id into r;
  return r;
end $$;

create function public.agent_next_speed_test(p_agent uuid, p_token text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare a public.agents; r uuid;
begin
  a := private.auth_agent(p_agent, p_token);
  perform private.expire_speed_tests(a.network_id);
  update public.speed_tests set status = 'running', agent_id = a.id, started_at = now()
    where id = (select id from public.speed_tests where network_id = a.network_id and status = 'requested' for update skip locked limit 1)
    returning id into r;
  return r;
end $$;

-- Progress and result. False means the test is no longer open, so nothing was changed.
create function public.agent_speed_update(p_agent uuid, p_token text, p_test uuid, p_result jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
declare a public.agents; s text := p_result->>'status';
begin
  a := private.auth_agent(p_agent, p_token);
  if s is null or s not in ('running','done','failed') then raise exception 'Unknown status' using errcode = '22023'; end if;
  update public.speed_tests t set status = s, phase = case when s = 'running' then p_result->>'phase' end,
    finished_at = case when s <> 'running' then now() end,
    latency_ms = coalesce((p_result->>'latency_ms')::real, t.latency_ms), jitter_ms = coalesce((p_result->>'jitter_ms')::real, t.jitter_ms),
    download_bps = coalesce((p_result->>'download_bps')::bigint, t.download_bps), upload_bps = coalesce((p_result->>'upload_bps')::bigint, t.upload_bps),
    bytes_used = coalesce((p_result->>'bytes_used')::bigint, t.bytes_used), server = coalesce(left(p_result->>'server', 80), t.server),
    error = case when s = 'failed' then left(coalesce(p_result->>'error', 'The test failed.'), 300) end
  where t.id = p_test and t.agent_id = a.id and t.status = 'running';
  return found;
end $$;

revoke execute on function private.expire_speed_tests(uuid), public.request_speed_test(uuid), public.agent_next_speed_test(uuid,text), public.agent_speed_update(uuid,text,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.request_speed_test(uuid) to authenticated;
grant execute on function public.agent_next_speed_test(uuid,text), public.agent_speed_update(uuid,text,uuid,jsonb) to anon, authenticated;
