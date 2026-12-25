-- Both blocks are skipped where the extension or publication does not exist (local tests).
do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('homenoc-check-agents', '* * * * *', 'select private.check_agents()');
    perform cron.schedule('homenoc-retention', '17 * * * *', 'select private.maintain()');
    -- The scheduler logs every run; without this its own history would slowly fill the free database.
    perform cron.schedule('homenoc-cron-log', '41 3 * * *', $job$delete from cron.job_run_details where end_time < now() - interval '3 days'$job$);
  else
    raise notice 'pg_cron is unavailable: agent-offline alerts and automatic clean-up will not run';
  end if;
end $$;
do $$ begin
  -- Realtime only for alerts; metrics are polled to stay inside free-tier message limits.
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.alerts;
  end if;
end $$;
