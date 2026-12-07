create table public.financial_budgets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  monthly_limit numeric(12, 2) not null check (monthly_limit >= 0),
  category_limits jsonb not null default '{}'::jsonb check (jsonb_typeof(category_limits) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, month)
);

alter table public.financial_budgets enable row level security;

create policy "Users can view their financial budgets"
  on public.financial_budgets for select using (auth.uid() = user_id);
create policy "Users can create their financial budgets"
  on public.financial_budgets for insert with check (auth.uid() = user_id);
create policy "Users can update their financial budgets"
  on public.financial_budgets for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "Users can delete their financial budgets"
  on public.financial_budgets for delete using (auth.uid() = user_id);

grant select, insert, update, delete on public.financial_budgets to authenticated;
