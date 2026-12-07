create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

create table if not exists public.financial_webhook_events (
  event_id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  connection_id uuid not null,
  status text not null check (status in ('PENDING', 'SUCCEEDED', 'FAILED')),
  error_code text check (error_code is null or error_code ~ '^[A-Z0-9_]{1,80}$'),
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  constraint financial_webhook_events_connection_owner_fk
    foreign key (connection_id, user_id)
    references public.financial_connections (id, user_id) on delete cascade
);

create index if not exists financial_webhook_events_pending_idx
  on public.financial_webhook_events (received_at)
  where status in ('PENDING', 'FAILED');

alter table public.financial_webhook_events enable row level security;
revoke all on public.financial_webhook_events from anon, authenticated;
grant all on public.financial_webhook_events to service_role;

do $$
declare
  existing_job record;
begin
  for existing_job in select jobid from cron.job where jobname = 'finance-sync-daily'
  loop
    perform cron.unschedule(existing_job.jobid);
  end loop;
end;
$$;

select cron.schedule(
  'finance-sync-daily',
  '0 9 * * *', -- 06:00 America/Bahia (UTC-3)
  $$
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name = 'pirestracker_project_url') || '/functions/v1/finance-sync-scheduled',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'apikey', (select decrypted_secret from vault.decrypted_secrets where name = 'pirestracker_publishable_key'),
        'X-Finance-Internal', (select decrypted_secret from vault.decrypted_secrets where name = 'finance_internal_secret')
      ),
      body := '{}'::jsonb
    );
  $$
);
