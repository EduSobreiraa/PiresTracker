# Minha Rotina

Aplicativo web instalável para consultar a semana, acompanhar estudos e academia, e manter compromissos recorrentes.

Minha Rotina, Meus Projetos e Finanças compartilham o cabeçalho, a navegação e o padrão visual de cartões e ações. No desktop, o menu lateral pode ser recolhido; no celular, as abas ficam no topo. A rotina apresenta a semana acima da agenda e do resumo, e os projetos mantêm etapas e tarefas expansíveis.

## Executar localmente

Instale as dependências e inicie o servidor:

```sh
npm install
npm run dev
```

Sem variáveis do Supabase, o app usa o modo de demonstração local. Ele salva os dados no navegador e não sincroniza entre dispositivos.

A aba Finanças exibe os saldos e as faturas atuais, além dos gastos em reais e do orçamento do mês selecionado, a partir de novembro de 2026. O botão **Categorizar** abre as movimentações sem categoria de todo o período. Os gráficos usam saídas bancárias efetivadas, incluindo o pagamento da fatura, sem somar as compras do cartão em duplicidade.

Para usar o Supabase, copie `.env.example` para `.env.local` e preencha `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY`. Use somente a chave publicável no frontend. Nunca use uma chave `service_role`.

O acesso usa [GitHub OAuth pelo Supabase](https://supabase.com/docs/guides/auth/social-login/auth-github). Entrar no painel Supabase com GitHub não configura automaticamente o login GitHub do aplicativo. Crie uma OAuth App em [GitHub Developer Settings](https://github.com/settings/developers), use a URL do app como Homepage URL e cadastre este callback:

```text
https://vwroeysxtkzryizzqnjq.supabase.co/auth/v1/callback
```

Em Supabase > Authentication > Sign In / Providers > GitHub, habilite o provedor e informe o Client ID e Client Secret da OAuth App. Guarde o Client Secret somente no Supabase, nunca no frontend. Em Authentication > URL Configuration, permita `http://localhost:5173/` e `http://127.0.0.1:5173/` para desenvolvimento e a URL HTTPS do app quando publicado, conforme a [configuração oficial de redirects](https://supabase.com/docs/guides/auth/redirect-urls). O app retorna para a origem atual após o login.

O primeiro login GitHub cria o usuário de Auth no projeto. Depois de criar sua conta, desative novos cadastros nas configurações de Auth se quiser manter o projeto restrito ao seu uso pessoal.

## Rotina e banco de dados

A primeira abertura cria a rotina confirmada da planilha v0.6 para a conta autenticada ou para a demonstração local. Compromissos e deslocamentos aparecem sem checkbox; estudos e academia registram conclusões por data. A timeline destaca a atividade atual ou a próxima, e o resumo usa a quantidade de sessões ativas planejadas na semana. Ao remover uma atividade recorrente, o app preserva o histórico das conclusões.

As migrações em `supabase/migrations` criam `routine_items`, `completions`, as políticas RLS e `study_goals`. `20261012160308_add_study_goal_tasks.sql` adiciona o vínculo entre tarefa e objetivo, com exclusão em cascata dentro da mesma conta; `20261012160737_seed_aws_practice_task.sql` separa a prática adicional do curso AWS. Ambas foram aplicadas ao projeto Supabase conectado. Em outro projeto, aplique as migrações em ordem.

## Verificar

```sh
npm run test
npm run typecheck
npm run build
```

Para publicar em Cloudflare Pages, use `npm run build`, publique `dist` e configure as duas variáveis do Supabase nas variáveis de ambiente do projeto.

## Vinculação financeira

O incremento 0.1A adiciona as tabelas `financial_link_sessions` e `financial_connections`, além das funções `finance-connect-start` e `finance-connect-confirm`. A função de início emite um Connect Token com `clientUserId` igual ao UUID do usuário autenticado. A função de confirmação valida o token no escopo do Item antes de gravar a conexão. O banco guarda apenas o hash do Connect Token.

### Sincronização Pluggy

A implementação local prevê acionar a sincronização no evento Pluggy `item/updated` e também por uma reconciliação diária às 06:00 no fuso `America/Bahia`. A migration `20261207150000_add_pluggy_webhook_and_daily_sync.sql` configura um único job `finance-sync-daily`; antes de aplicá-la, cadastre no Supabase Vault `pirestracker_project_url`, `pirestracker_publishable_key` e `finance_internal_secret`. Configure `FINANCE_INTERNAL_SECRET`, `PLUGGY_CLIENT_ID` e `PLUGGY_WEBHOOK_SECRET` (segredo de assinatura HMAC do Pluggy) nos segredos das Edge Functions. Implante `finance-sync`, `finance-sync-scheduled` e `finance-webhook`; depois cadastre no dashboard Pluggy um webhook `item/updated` apontando para `/functions/v1/finance-webhook` e habilite a assinatura HMAC da aplicação. O service role continua restrito aos secrets internos do Supabase e não vai no cron.

O cron busca novamente os dados que o Pluggy já disponibilizou. Ele não força atualização bancária da conexão. A categorização de compras continua sendo uma etapa separada da importação.

### Classificação pelo Telegram

A migration `20261207180000_add_telegram_finance_classification.sql` cria uma fila privada de notificações para compras novas sem categoria. O primeiro sync de cada conexão só prepara a conexão; compras novas dos próximos eventos Pluggy geram mensagens no Telegram com botões de categoria. Ao tocar em uma categoria, a função `finance-telegram-webhook` grava `manual_category` somente para o usuário configurado e não sobrescreve uma categoria já escolhida.

#### 1. Criar o bot e reunir os IDs

1. No Telegram, abra `@BotFather`, envie `/newbot` e guarde o token retornado. Não publique esse token.
2. Descubra seu ID numérico privado do Telegram (por exemplo, com `@userinfobot`). Esse será `TELEGRAM_FINANCE_CHAT_ID`.
3. No Supabase, abra **Authentication > Users** e copie o UUID da sua conta. Esse será `TELEGRAM_FINANCE_USER_ID`.
4. Gere um `TELEGRAM_WEBHOOK_SECRET` aleatório com 32 a 256 caracteres, usando somente letras, números, `_` ou `-`.

#### 2. Cadastrar os secrets no painel Supabase

Abra o projeto **PiresTracker** (`vwroeysxtkzryizzqnjq`) no [Dashboard do Supabase](https://supabase.com/dashboard/project/vwroeysxtkzryizzqnjq), entre em **Edge Functions > Secrets** e adicione estes pares de chave e valor:

| Key | Value |
| --- | --- |
| `TELEGRAM_BOT_TOKEN` | Token recebido do `@BotFather` |
| `TELEGRAM_FINANCE_CHAT_ID` | Seu ID numérico privado do Telegram |
| `TELEGRAM_FINANCE_USER_ID` | UUID da sua conta em **Authentication > Users** |
| `TELEGRAM_WEBHOOK_SECRET` | Segredo aleatório criado no passo 4 |

Salve os secrets. As Edge Functions leem esses valores do ambiente do projeto; não crie variáveis `VITE_` para eles e não os coloque no Git. O Supabase injeta `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` no runtime das Edge Functions. Consulte [secrets das Edge Functions](https://supabase.com/docs/guides/functions/secrets).

Para o webhook de compras do Pluggy funcionar, confirme também nessa mesma página que já existem `PLUGGY_CLIENT_ID`, `PLUGGY_CLIENT_SECRET`, `PLUGGY_WEBHOOK_SECRET` e `FINANCE_INTERNAL_SECRET`. A configuração do cron diário ainda usa os secrets do Vault descritos na seção **Sincronização Pluggy**.

#### 3. Aplicar a migration e publicar as funções

No terminal, a partir da raiz deste repositório, autentique e vincule o CLI ao projeto correto:

```sh
npx supabase login
npx supabase link --project-ref vwroeysxtkzryizzqnjq
```

Confira primeiro quais migrations estão pendentes e o destino. `db push --dry-run` não aplica alterações; `db push --remote` pede confirmação antes de modificar o banco:

```sh
npx supabase db push --dry-run --remote
npx supabase db push --remote
```

Isso aplica todas as migrations pendentes do repositório, incluindo `20261207180000_add_telegram_finance_classification.sql`; não cole essa migration manualmente no SQL Editor, para manter o histórico do CLI alinhado. Veja o fluxo oficial de [database migrations](https://supabase.com/docs/guides/deployment/database-migrations).

Publique as funções atualizadas individualmente:

```sh
npx supabase functions deploy finance-sync
npx supabase functions deploy finance-webhook
npx supabase functions deploy finance-sync-scheduled
npx supabase functions deploy finance-telegram-webhook
```

O `project-ref` no config local já aponta para `vwroeysxtkzryizzqnjq`. Antes de confirmar qualquer comando remoto, confira a linha `Target` do CLI. Consulte [deploy de Edge Functions](https://supabase.com/docs/guides/functions/deploy).

#### 4. Registrar o webhook no Telegram

Inicie uma conversa privada com o bot enviando `/start`. Após a publicação, rode no projeto vinculado:

```sh
npx supabase db query --remote --file supabase/scripts/register-telegram-webhook.sql
```

O script usa a credencial interna do Vault para solicitar o registro à função. A função valida o titular e o chat privado, recusa substituir um webhook de outro endereço e usa [setWebhook](https://core.telegram.org/bots/api#setwebhook) com os secrets das Edge Functions. Não copie os valores para o terminal.

O `request_id` indica que a solicitação entrou na fila. Confira o resultado no SQL Editor, substituindo `123` pelo número recebido:

```sql
select status_code, content, timed_out from net._http_response where id = 123;
```

Aguarde o status HTTP 200 com `REGISTERED` e envie `/start` novamente para conferir a resposta do bot. O webhook Pluggy continua separado e deve apontar para `/functions/v1/finance-webhook`. Quando uma compra nova chegar, classifique-a tocando num botão da mensagem. Se o Telegram estiver temporariamente indisponível, as notificações ficam na fila para uma nova tentativa no próximo webhook Pluggy ou na reconciliação diária.

Configure `PLUGGY_CLIENT_ID` e `PLUGGY_CLIENT_SECRET` nos secrets das Edge Functions. O código usa `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` fornecidos pelo Supabase. Nunca coloque esses valores em variáveis `VITE_`.

Para testar localmente, crie `supabase/functions/.env` com os dois secrets da Pluggy. Esse arquivo é ignorado pelo Git. Inicie o Supabase local e execute:

```sh
npx supabase start
npx supabase test db --local
npx supabase functions serve finance-connect-start finance-connect-confirm --env-file supabase/functions/.env
```

O runtime local valida a sessão Supabase e usa os secrets do arquivo local. As funções `finance-connect-start`, `finance-connect-confirm`, `finance-sync` e `finance-categorize` estão publicadas no projeto Supabase vinculado.

Para cadastrar pontualmente um Item MeuPluggy já autorizado, use `supabase/scripts/bootstrap-financial-item.ts` em um terminal administrativo com as variáveis `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `PLUGGY_CLIENT_ID` e `PLUGGY_CLIENT_SECRET` exportadas. Confirme que `SUPABASE_URL` aponta para o projeto correto e que o Item foi autorizado pelo proprietário antes de executar. Informe o UUID do usuário proprietário, o `itemId` e a confirmação obrigatória:

```sh
deno run --allow-env=SUPABASE_URL,SUPABASE_SERVICE_ROLE_KEY,PLUGGY_CLIENT_ID,PLUGGY_CLIENT_SECRET --allow-net=api.pluggy.ai,<project-ref>.supabase.co supabase/scripts/bootstrap-financial-item.ts <owner-user-uuid> <pluggy-item-uuid> --confirm-owner-and-authorization
```

O script consulta o Item diretamente na Pluggy, exige o conector MeuPluggy e não troca o proprietário de um Item já cadastrado. A chamada repetida para o mesmo proprietário não duplica a conexão. A confirmação administrativa continua necessária porque a consulta à API, sozinha, não prova a titularidade da conta bancária.

O incremento 0.1B adiciona a Edge Function `finance-sync`. Ela recebe somente `connectionId`, valida a sessão Supabase e consulta a conexão do usuário antes de acessar a Pluggy. Contas, transações e faturas são atualizadas por chaves externas únicas; a categoria manual fica fora do payload de sincronização. A função registra o resultado e as contagens da execução. Ela não calcula receitas, despesas ou saldo mensal.

## Classificação de movimentações

A migração `20261014100000_add_financial_ai_categories.sql` adiciona uma categoria sugerida pela IA sem sobrescrever `manual_category`. A migração `20261014110000_add_financial_classification_checkpoint.sql` cria um marco separado para a classificação automática e o inicializa com a última sincronização existente. O Gemini recebe apenas movimentações sem categoria criadas depois desse marco. A primeira sincronização de uma conexão não envia dados ao modelo, pois pode importar histórico. A função processa até 50 registros por sincronização e repete os pendentes até concluir a classificação.

Configure `GEMINI_API_KEY` como secret das Edge Functions no Supabase. Para execução local, adicione o valor a `supabase/functions/.env`. A chave nunca pertence às variáveis `VITE_`. A função usa o modelo `gemini-3.5-flash-lite` e envia descrição, estabelecimento, valor e tipo da operação; não envia data, conta ou identificador bancário. O prompt em português está em `financialClassificationPrompt`, em `supabase/functions/_shared/gemini-categorization.ts`. Ele pede uma categoria permitida por movimentação, trata descrições como dados não confiáveis e usa `outros` quando faltam informações. O nível gratuito pode usar o conteúdo enviado para melhorar os produtos do Google, conforme a [página de preços da Gemini API](https://ai.google.dev/gemini-api/docs/pricing).

A tela mostra a sugestão e permite escolher uma categoria manual. A categoria manual tem prioridade e permanece intacta quando a Pluggy sincroniza a movimentação novamente.

## Instalar no iPhone

Abra o endereço HTTPS no Safari, toque em **Compartilhar** e escolha **Adicionar à Tela de Início**. A PWA atualiza os arquivos estáticos quando uma nova versão é publicada; feche e reabra o app se uma atualização ainda não aparecer. Dados e autenticação do Supabase não são armazenados pelo cache offline.
