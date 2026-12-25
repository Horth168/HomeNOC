-- Network tools: ping, trace route, DNS lookup, website check and public address. The owner asks for one, and the agent at home runs it.
-- One address or name at a time. It must start with a letter or digit, so it can never be read as an option of a command.
create function private.tool_target(t text) returns text
language sql immutable set search_path = '' as $$
  select case
    when x ~ '^(0|[1-9]\d{0,2})(\.(0|[1-9]\d{0,2})){3}$' then case when
      split_part(x,'.',1)::int between 1 and 223 and split_part(x,'.',1)::int <> 127 and x !~ '^169\.254\.'
      and greatest(split_part(x,'.',2)::int, split_part(x,'.',3)::int, split_part(x,'.',4)::int) <= 255 then x end
    when char_length(x) <= 253 and x ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$' then x
  end from (select lower(btrim(t)) x) s
$$;

create table public.tool_runs (
  id uuid primary key default gen_random_uuid(),
  network_id uuid not null references public.networks(id) on delete cascade,
  agent_id uuid references public.agents(id) on delete set null,
  tool text not null check (tool in ('ping','trace','dns','website','public_ip')),
  target text check (target is not distinct from private.tool_target(target)), -- "=" would let a bad target through as unknown
  status text not null default 'requested' check (status in ('requested','running','done','failed')),
  requested_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  result jsonb check (jsonb_typeof(result) = 'object' and octet_length(result::text) <= 16000),
  error text check (char_length(error) <= 300)
);
create index tool_runs_history on public.tool_runs (network_id, requested_at desc);
create index tool_runs_agent on public.tool_runs (agent_id);
-- At most one unfinished run for each network, even when two devices press a button together.
create unique index tool_runs_one_open on public.tool_runs (network_id) where status in ('requested','running');

alter table public.tool_runs enable row level security;
revoke all on public.tool_runs from public, anon, authenticated;
grant select on public.tool_runs to authenticated;
create policy tool_runs_read on public.tool_runs for select to authenticated using ((select private.owns_network(network_id)));

create function private.expire_tool_runs(p_network uuid) returns void
language sql security definer set search_path = '' as $$
  update public.tool_runs set status = 'failed', finished_at = now(),
    error = case status when 'requested' then 'The monitoring agent did not start this. Check that it is running and up to date.' else 'The monitoring agent stopped before this finished.' end
  where network_id = p_network and ((status = 'requested' and requested_at < now() - interval '1 minute') or (status = 'running' and started_at < now() - interval '2 minutes'));
$$;

create function public.request_tool(p_network uuid, p_tool text, p_target text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare r public.tool_runs; v_target text;
begin
  if not private.owns_network(p_network) then raise exception 'Not found' using errcode = '42501'; end if;
  if p_tool is null or p_tool not in ('ping','trace','dns','website','public_ip') then raise exception 'Unknown tool' using errcode = '22023'; end if;
  if p_tool <> 'public_ip' then
    v_target := private.tool_target(p_target);
    if v_target is null then raise exception 'Enter one address, such as 8.8.8.8 or google.com.' using errcode = '22023'; end if;
  end if;
  perform 1 from public.networks where id = p_network for no key update; -- one request at a time, without holding up the agent's uploads
  if not exists (select 1 from public.agents where network_id = p_network and revoked_at is null) then raise exception 'Connect a monitoring agent first. It runs the tools.'; end if;
  perform private.expire_tool_runs(p_network);
  select * into r from public.tool_runs where network_id = p_network and status in ('requested','running');
  if found then
    if r.tool <> p_tool or r.target is distinct from v_target then raise exception 'Another tool is still running. Wait for it to finish.'; end if;
    return r.id;
  end if;
  if (select count(*) from public.tool_runs where network_id = p_network and requested_at > now() - interval '1 hour') >= 60 then
    raise exception 'You can run 60 tools an hour. Try again later.'; end if;
  delete from public.tool_runs where network_id = p_network and requested_at < now() - interval '7 days';
  insert into public.tool_runs(network_id, tool, target) values (p_network, p_tool, v_target) returning * into r;
  return r.id;
end $$;

create function public.agent_next_tool(p_agent uuid, p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a public.agents; r jsonb;
begin
  a := private.auth_agent(p_agent, p_token);
  perform private.expire_tool_runs(a.network_id);
  update public.tool_runs set status = 'running', agent_id = a.id, started_at = now()
    where id = (select id from public.tool_runs where network_id = a.network_id and status = 'requested' for update skip locked limit 1)
    returning jsonb_build_object('id', id, 'tool', tool, 'target', target) into r;
  return r;
end $$;

-- Progress and result. False means the run is no longer open, so nothing was changed.
create function public.agent_tool_update(p_agent uuid, p_token text, p_run uuid, p_result jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
declare a public.agents; s text := p_result->>'status';
begin
  a := private.auth_agent(p_agent, p_token);
  if s is null or s not in ('running','done','failed') then raise exception 'Unknown status' using errcode = '22023'; end if;
  update public.tool_runs t set status = s, finished_at = case when s <> 'running' then now() end, result = coalesce(p_result->'result', t.result),
    error = case when s = 'failed' then left(coalesce(p_result->>'error', 'The tool failed.'), 300) end
  where t.id = p_run and t.agent_id = a.id and t.status = 'running';
  return found;
end $$;

revoke execute on function private.tool_target(text), private.expire_tool_runs(uuid), public.request_tool(uuid,text,text), public.agent_next_tool(uuid,text), public.agent_tool_update(uuid,text,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.request_tool(uuid,text,text) to authenticated;
grant execute on function public.agent_next_tool(uuid,text), public.agent_tool_update(uuid,text,uuid,jsonb) to anon, authenticated;

-- Results hold the home's public address, so they go after 7 days even when nobody opens the tools again.
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('homenoc-tool-runs', '23 4 * * *', $job$delete from public.tool_runs where requested_at < now() - interval '7 days'$job$);
  end if;
end $$;
