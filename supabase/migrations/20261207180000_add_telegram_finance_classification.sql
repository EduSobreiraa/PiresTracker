alter table public.financial_connections
  add column if not exists telegram_notifications_enabled boolean not null default false;

update public.financial_connections
set telegram_notifications_enabled = true
where last_synced_at is not null and telegram_notifications_enabled = false;

create table if not exists public.financial_telegram_notifications (
  id uuid primary key default gen_random_uuid(),
  transaction_id uuid not null unique references public.financial_transactions (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'PENDING' check (status in ('PENDING', 'SENDING', 'SENT', 'CLASSIFIED')),
  attempts integer not null default 0 check (attempts >= 0),
  claimed_at timestamptz,
  sent_at timestamptz,
  classified_at timestamptz,
  error_code text check (error_code is null or error_code ~ '^[A-Z0-9_]{1,80}$'),
  created_at timestamptz not null default now()
);

create index if not exists financial_telegram_notifications_pending_idx
  on public.financial_telegram_notifications (created_at)
  where status in ('PENDING', 'SENDING');

alter table public.financial_telegram_notifications enable row level security;
revoke all on public.financial_telegram_notifications from anon, authenticated;
grant all on public.financial_telegram_notifications to service_role;

create or replace function public.queue_financial_telegram_classification()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.manual_category is not null
    or new.amount = 0
    or coalesce(new.operation_type, '') = 'PAGAMENTO_FATURA'
    or coalesce(new.operation_type, '') ilike '%transfer%'
  then
    return new;
  end if;

  insert into public.financial_telegram_notifications (transaction_id, user_id)
  select new.id, new.user_id
  where exists (
    select 1
    from public.financial_accounts account
    join public.financial_connections connection
      on connection.id = account.connection_id and connection.user_id = account.user_id
    where account.id = new.account_id
      and account.user_id = new.user_id
      -- Na Pluggy, a compra no crédito aumenta a dívida e o débito reduz o saldo.
      and ((account.account_type = 'CREDIT' and new.amount > 0)
        or (account.account_type = 'BANK' and new.amount < 0))
      and connection.telegram_notifications_enabled
  )
  on conflict (transaction_id) do nothing;

  return new;
end;
$$;

revoke all on function public.queue_financial_telegram_classification() from public, anon, authenticated;
grant execute on function public.queue_financial_telegram_classification() to service_role;

drop trigger if exists financial_transactions_queue_telegram on public.financial_transactions;
create trigger financial_transactions_queue_telegram
  after insert on public.financial_transactions
  for each row execute function public.queue_financial_telegram_classification();
