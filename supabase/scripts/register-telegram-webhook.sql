-- Executar somente no projeto PiresTracker após publicar finance-telegram-webhook.
-- O segredo interno fica no Vault e o token do bot fica na Edge Function.
select net.http_post(
  url := 'https://vwroeysxtkzryizzqnjq.supabase.co/functions/v1/finance-telegram-webhook/setup',
  headers := jsonb_build_object(
    'Content-Type', 'application/json',
    'X-Finance-Internal', internal.decrypted_secret
  ),
  body := '{}'::jsonb,
  timeout_milliseconds := 50000
) as request_id
from vault.decrypted_secrets internal
where internal.name = 'finance_internal_secret'
  and exists (
    select 1 from vault.decrypted_secrets project
    where project.name = 'pirestracker_project_url'
      and rtrim(project.decrypted_secret, '/') = 'https://vwroeysxtkzryizzqnjq.supabase.co'
  );
