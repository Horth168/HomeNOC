-- Two kinds of speed test: 'international' (Cloudflare) and 'local' (a server in the owner's own city, through Ookla's tool).
alter table public.speed_tests add column kind text not null default 'international' check (kind in ('international','local'));

-- Replaced rather than overloaded: calls that name only the network keep working and mean 'international'.
drop function public.request_speed_test(uuid);
create function public.request_speed_test(p_network uuid, p_kind text default 'international') returns uuid
language plpgsql security definer set search_path = '' as $$
declare r uuid; k text;
begin
  if not private.owns_network(p_network) then raise exception 'Not found' using errcode = '42501'; end if;
  if p_kind is null or p_kind not in ('international','local') then raise exception 'Unknown kind of speed test' using errcode = '22023'; end if;
  perform 1 from public.networks where id = p_network for no key update; -- one request at a time, without holding up the agent's uploads
  if not exists (select 1 from public.agents where network_id = p_network and revoked_at is null) then raise exception 'Connect a monitoring agent first. It runs the test.'; end if;
  perform private.expire_speed_tests(p_network);
  select id, kind into r, k from public.speed_tests where network_id = p_network and status in ('requested','running');
  if found then
    if k <> p_kind then raise exception 'The other speed test is still running. Wait for it to finish.'; end if;
    return r;
  end if;
  if (select count(*) from public.speed_tests where network_id = p_network and requested_at > now() - interval '1 hour') >= 10 then
    raise exception 'You can run 10 speed tests an hour. Each one can use several hundred MB.'; end if;
  delete from public.speed_tests where network_id = p_network and requested_at < now() - interval '1 year';
  insert into public.speed_tests(network_id, kind) values (p_network, p_kind) returning id into r;
  return r;
end $$;

-- For agent 1.2 and newer: the test and its kind.
create function public.agent_next_speed_job(p_agent uuid, p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a public.agents; r jsonb;
begin
  a := private.auth_agent(p_agent, p_token);
  perform private.expire_speed_tests(a.network_id);
  update public.speed_tests set status = 'running', agent_id = a.id, started_at = now()
    where id = (select id from public.speed_tests where network_id = a.network_id and status = 'requested' for update skip locked limit 1)
    returning jsonb_build_object('id', id, 'kind', kind) into r;
  return r;
end $$;

-- Agent 1.1 asks here. It knows only the international test, so it must never be handed a local one.
create or replace function public.agent_next_speed_test(p_agent uuid, p_token text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare a public.agents; r uuid;
begin
  a := private.auth_agent(p_agent, p_token);
  perform private.expire_speed_tests(a.network_id);
  update public.speed_tests set status = 'running', agent_id = a.id, started_at = now()
    where id = (select id from public.speed_tests where network_id = a.network_id and status = 'requested' and kind = 'international' for update skip locked limit 1)
    returning id into r;
  return r;
end $$;

revoke execute on function public.request_speed_test(uuid,text), public.agent_next_speed_job(uuid,text) from public, anon, authenticated;
grant execute on function public.request_speed_test(uuid,text) to authenticated;
grant execute on function public.agent_next_speed_job(uuid,text) to anon, authenticated;
