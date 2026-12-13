begin;
select plan(1);

do $$
declare
  owner_id uuid := gen_random_uuid();
  connection_id uuid := gen_random_uuid();
  bank_id uuid := gen_random_uuid();
  card_id uuid := gen_random_uuid();
  purchase_id uuid := gen_random_uuid();
  queued text[];
begin
  insert into auth.users (id) values (owner_id);
  insert into public.financial_connections (id, user_id, provider, external_item_id, institution_name, status)
    values (connection_id, owner_id, 'pluggy', gen_random_uuid(), 'Teste', 'ACTIVE');
  insert into public.financial_accounts (id, user_id, connection_id, external_account_id, account_type, name, currency_code)
    values (bank_id, owner_id, connection_id, gen_random_uuid(), 'BANK', 'Conta', 'BRL'),
           (card_id, owner_id, connection_id, gen_random_uuid(), 'CREDIT', 'Cartão', 'BRL');
  insert into public.financial_transactions (user_id, account_id, external_transaction_id, transaction_date, amount, currency_code, description, status, raw_metadata)
    values (owner_id, bank_id, gen_random_uuid(), current_date, -10, 'BRL', 'Histórico', 'POSTED', '{}');
  update public.financial_connections set telegram_notifications_enabled = true where id = connection_id;

  insert into public.financial_transactions (user_id, account_id, external_transaction_id, transaction_date, amount, currency_code, description, status, operation_type, manual_category, raw_metadata)
    select owner_id, account, external_id, current_date, amount, 'BRL', label, 'POSTED', operation, category, '{}'::jsonb
    from (values
      (bank_id, gen_random_uuid(), -10, 'Débito', 'CARTAO', null),
      (card_id, purchase_id, 10, 'Crédito', 'PAGAMENTO', null),
      (card_id, gen_random_uuid(), -10, 'Estorno', 'ESTORNO', null),
      (bank_id, gen_random_uuid(), 10, 'Entrada', 'PIX', null),
      (bank_id, gen_random_uuid(), -10, 'Fatura', 'PAGAMENTO_FATURA', null),
      (bank_id, gen_random_uuid(), -10, 'Transferência', 'TRANSFERENCIA_MESMA_INSTITUICAO', null),
      (card_id, gen_random_uuid(), 10, 'Classificada', 'PAGAMENTO', 'compras')
    ) t(account, external_id, amount, label, operation, category);
  insert into public.financial_transactions (user_id, account_id, external_transaction_id, transaction_date, amount, currency_code, description, status, raw_metadata)
    values (owner_id, card_id, purchase_id, current_date, 10, 'BRL', 'Crédito', 'POSTED', '{}')
    on conflict (account_id, external_transaction_id) do update set status = excluded.status;

  select array_agg(t.description) into queued from public.financial_telegram_notifications n
    join public.financial_transactions t on t.id = n.transaction_id
    where n.user_id = owner_id and n.status = 'PENDING';
  if cardinality(queued) is distinct from 2 or not queued @> array['Crédito', 'Débito'] then
    raise exception 'Fila incorreta: %', queued;
  end if;
  if has_table_privilege('authenticated', 'public.financial_telegram_notifications', 'SELECT')
    or has_table_privilege('anon', 'public.financial_telegram_notifications', 'SELECT')
    or not (select relrowsecurity from pg_class where oid = 'public.financial_telegram_notifications'::regclass) then
    raise exception 'Fila sem isolamento';
  end if;
end;
$$;

select pass('A fila privada contém apenas uma notificação por nova compra de crédito ou débito');
select * from finish();
rollback;
