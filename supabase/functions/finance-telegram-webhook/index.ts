import { adminClient } from '../_shared/auth.ts'
import { getTelegramFinanceConfig, telegramApi, TelegramConfigError } from '../_shared/telegram-finance.ts'
import { financialCategoryLabels, isFinancialCategory } from '../../../src/types.ts'
import { jsonResponse } from '../_shared/http.ts'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function sameSecret(left: string, right: string): boolean {
  if (left.length !== right.length) return false
  let difference = 0
  for (let index = 0; index < left.length; index += 1) difference |= left.charCodeAt(index) ^ right.charCodeAt(index)
  return difference === 0
}

function categoryAction(value: unknown): { transactionId: string; category: keyof typeof financialCategoryLabels } | null {
  if (typeof value !== 'string') return null
  const match = /^category:([0-9a-f-]{36}):([a-z_]+)$/.exec(value)
  if (!match || !isFinancialCategory(match[2]) || match[2] === 'receitas' || match[2] === 'transferencias') return null
  return { transactionId: match[1], category: match[2] }
}

// O registro usa os secrets já cadastrados no servidor. Nenhum destino vem do pedido.
async function registerWebhook(config: NonNullable<ReturnType<typeof getTelegramFinanceConfig>>) {
  const projectUrl = Deno.env.get('SUPABASE_URL')
  if (!projectUrl) return jsonResponse({ error: 'PROJECT_NOT_CONFIGURED' }, 503)
  const url = new URL('/functions/v1/finance-telegram-webhook', projectUrl).href
  const { data, error } = await adminClient().from('financial_connections')
    .select('id').eq('user_id', config.ownerId).eq('status', 'ACTIVE').limit(1)
  if (error || !data?.length) return jsonResponse({ error: 'NO_ACTIVE_CONNECTION_FOR_OWNER' }, 409)

  let step = 'BOT'
  try {
    const info = await telegramApi(config.token, 'getWebhookInfo', {})
    if (!isRecord(info.result)) return jsonResponse({ error: 'INVALID_WEBHOOK_INFO' }, 502)
    if (info.result.url && info.result.url !== url) return jsonResponse({ error: 'OTHER_WEBHOOK_REGISTERED' }, 409)
    step = 'PRIVATE_CHAT'
    const chat = await telegramApi(config.token, 'getChat', { chat_id: config.chatId })
    if (!isRecord(chat.result) || chat.result.type !== 'private' || String(chat.result.id) !== config.chatId) {
      return jsonResponse({ error: 'INVALID_PRIVATE_CHAT' }, 409)
    }
    step = 'REGISTRATION'
    await telegramApi(config.token, 'setWebhook', {
      url, secret_token: config.webhookSecret, allowed_updates: ['message', 'callback_query'],
    })
    step = 'VERIFICATION'
    const verified = await telegramApi(config.token, 'getWebhookInfo', {})
    if (!isRecord(verified.result) || verified.result.url !== url) return jsonResponse({ error: 'WEBHOOK_NOT_CONFIRMED' }, 502)
    return jsonResponse({ status: 'REGISTERED' })
  } catch {
    return jsonResponse({ error: `TELEGRAM_${step}_FAILED` }, 502)
  }
}

Deno.serve(async (request) => {
  if (request.method !== 'POST') return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405)
  const setup = new URL(request.url).pathname.endsWith('/setup')
  if (setup) {
    const internal = Deno.env.get('FINANCE_INTERNAL_SECRET')
    if (!internal || !sameSecret(request.headers.get('X-Finance-Internal') ?? '', internal)) {
      return jsonResponse({ error: 'AUTH_REQUIRED' }, 401)
    }
  }
  let config: ReturnType<typeof getTelegramFinanceConfig>
  try {
    config = getTelegramFinanceConfig()
  } catch (cause) {
    const fields = setup && cause instanceof TelegramConfigError ? cause.fields : undefined
    return jsonResponse({ error: 'TELEGRAM_NOT_CONFIGURED', fields }, 503)
  }
  if (!config) return jsonResponse({ error: 'TELEGRAM_NOT_CONFIGURED' }, 503)
  if (setup) return registerWebhook(config)
  if (!sameSecret(request.headers.get('X-Telegram-Bot-Api-Secret-Token') ?? '', config.webhookSecret)) {
    return jsonResponse({ error: 'INVALID_TELEGRAM_SECRET' }, 401)
  }

  if (Number(request.headers.get('Content-Length') ?? 0) > 16_384) return jsonResponse({ error: 'PAYLOAD_TOO_LARGE' }, 413)
  const rawBody = await request.text()
  if (rawBody.length > 16_384) return jsonResponse({ error: 'PAYLOAD_TOO_LARGE' }, 413)
  let update: unknown
  try { update = JSON.parse(rawBody) } catch { return jsonResponse({ error: 'INVALID_PAYLOAD' }, 400) }
  if (!isRecord(update)) return jsonResponse({ error: 'INVALID_PAYLOAD' }, 400)

  if (isRecord(update.message) && typeof update.message.text === 'string' && update.message.text.trim() === '/start') {
    const chat = update.message.chat
    const sender = update.message.from
    if (isRecord(chat) && chat.type === 'private' && String(chat.id) === config.chatId && isRecord(sender) && String(sender.id) === config.chatId) {
      await telegramApi(config.token, 'sendMessage', { chat_id: config.chatId, text: 'Pronto. Quando uma compra nova chegar, escolha a categoria nos botões da mensagem.' })
    }
    return new Response(null, { status: 200 })
  }

  const callback = update.callback_query
  if (!isRecord(callback)) return new Response(null, { status: 200 })
  const message = callback.message
  const sender = callback.from
  const action = categoryAction(callback.data)
  if (typeof callback.id !== 'string' || !isRecord(message) || !isRecord(message.chat) || message.chat.type !== 'private'
    || String(message.chat.id) !== config.chatId || !isRecord(sender) || String(sender.id) !== config.chatId
    || typeof message.message_id !== 'number' || !action) {
    return new Response(null, { status: 200 })
  }

  const admin = adminClient()
  const { data: transaction, error: readError } = await admin.from('financial_transactions')
    .select('id, manual_category')
    .eq('id', action.transactionId)
    .eq('user_id', config.ownerId)
    .maybeSingle()
  if (readError) return jsonResponse({ error: 'FINANCIAL_TRANSACTION_READ_FAILED' }, 500)
  if (!transaction) {
    await telegramApi(config.token, 'answerCallbackQuery', { callback_query_id: callback.id, text: 'Essa compra não está mais disponível.' })
    return new Response(null, { status: 200 })
  }

  let selectedCategory = transaction.manual_category
  if (selectedCategory === null) {
    const { data: updated, error: updateError } = await admin.from('financial_transactions')
      .update({ manual_category: action.category })
      .eq('id', action.transactionId)
      .eq('user_id', config.ownerId)
      .is('manual_category', null)
      .select('manual_category')
      .maybeSingle()
    if (updateError) return jsonResponse({ error: 'FINANCIAL_CATEGORY_SAVE_FAILED' }, 500)
    selectedCategory = updated?.manual_category ?? action.category
  }

  const finalLabel = isFinancialCategory(selectedCategory) ? financialCategoryLabels[selectedCategory] : selectedCategory
  const chosenLabel = financialCategoryLabels[action.category]
  const answer = selectedCategory === action.category ? `Classificado: ${chosenLabel}` : `Já estava classificado: ${finalLabel}`
  const { error: queueError } = await admin.from('financial_telegram_notifications')
    .update({ status: 'CLASSIFIED', classified_at: new Date().toISOString(), claimed_at: null })
    .eq('transaction_id', action.transactionId)
    .eq('user_id', config.ownerId)
  if (queueError) return jsonResponse({ error: 'TELEGRAM_QUEUE_UPDATE_FAILED' }, 500)

  await telegramApi(config.token, 'answerCallbackQuery', { callback_query_id: callback.id, text: answer })
  if (typeof message.text === 'string') {
    try {
      await telegramApi(config.token, 'editMessageText', {
        chat_id: config.chatId,
        message_id: message.message_id,
        text: `${message.text}\n\n✅ ${answer}`,
        reply_markup: { inline_keyboard: [] },
      })
    } catch { /* Telegram may already have edited this callback message. */ }
  }
  return new Response(null, { status: 200 })
})
