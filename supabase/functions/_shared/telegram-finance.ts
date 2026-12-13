import { adminClient } from './auth.ts'
import { financialCategories, financialCategoryLabels } from '../../../src/types.ts'

type TelegramPurchase = {
  id: string
  description: string
  merchant_name: string | null
  transaction_date: string
  amount: number
  currency_code: string
}

export class TelegramConfigError extends Error {
  constructor(readonly fields: string[]) { super('TELEGRAM_FINANCE_CONFIG_INVALID') }
}

export function getTelegramFinanceConfig() {
  const token = Deno.env.get('TELEGRAM_BOT_TOKEN')?.trim() ?? ''
  const chatId = Deno.env.get('TELEGRAM_FINANCE_CHAT_ID')?.trim() ?? ''
  const ownerId = Deno.env.get('TELEGRAM_FINANCE_USER_ID')?.trim() ?? ''
  const webhookSecret = Deno.env.get('TELEGRAM_WEBHOOK_SECRET')?.trim() ?? ''
  if (![token, chatId, ownerId, webhookSecret].some(Boolean)) return null
  const invalid: string[] = []
  if (!token) invalid.push('TELEGRAM_BOT_TOKEN')
  if (!/^[1-9]\d*$/.test(chatId)) invalid.push('TELEGRAM_FINANCE_CHAT_ID')
  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(ownerId)) invalid.push('TELEGRAM_FINANCE_USER_ID')
  if (!/^[A-Za-z0-9_-]{32,256}$/.test(webhookSecret)) invalid.push('TELEGRAM_WEBHOOK_SECRET')
  if (invalid.length) throw new TelegramConfigError(invalid)
  return { token, chatId, ownerId, webhookSecret }
}

function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

export async function telegramApi(token: string, method: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => { throw new Error('TELEGRAM_API_FAILED') })
  let result: unknown
  try { result = await response.json() } catch { throw new Error('TELEGRAM_API_FAILED') }
  if (!response.ok || typeof result !== 'object' || result === null || !('ok' in result) || result.ok !== true) {
    throw new Error('TELEGRAM_API_FAILED')
  }
  return result as Record<string, unknown>
}

function purchaseMessage(purchase: TelegramPurchase): string {
  const date = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeZone: 'UTC' }).format(new Date(`${purchase.transaction_date}T12:00:00Z`))
  return `<b>Compra nova para classificar</b>\n${escapeHtml(purchase.merchant_name ?? purchase.description)}\n${new Intl.NumberFormat('pt-BR', { style: 'currency', currency: purchase.currency_code }).format(Math.abs(purchase.amount))} · ${date}`
}

function purchaseKeyboard(transactionId: string) {
  const categories = financialCategories.filter((category) => category !== 'receitas' && category !== 'transferencias')
  const buttons = categories.map((category) => ({ text: financialCategoryLabels[category], callback_data: `category:${transactionId}:${category}` }))
  return { inline_keyboard: Array.from({ length: Math.ceil(buttons.length / 2) }, (_, index) => buttons.slice(index * 2, index * 2 + 2)) }
}

export async function deliverPendingFinancialTelegramNotifications(userId: string): Promise<void> {
  const config = getTelegramFinanceConfig()
  if (!config || config.ownerId !== userId) return

  const admin = adminClient()
  const expiredClaim = new Date(Date.now() - 5 * 60_000).toISOString()
  const { data: pending, error } = await admin.from('financial_telegram_notifications')
    .select('id, transaction_id, attempts')
    .eq('user_id', userId)
    .or(`status.eq.PENDING,and(status.eq.SENDING,claimed_at.lt.${expiredClaim})`)
    .order('created_at')
    .limit(20)
  if (error) throw new Error('TELEGRAM_QUEUE_READ_FAILED')

  for (const notification of pending ?? []) {
    const { data: claim, error: claimError } = await admin.from('financial_telegram_notifications')
      .update({ status: 'SENDING', claimed_at: new Date().toISOString(), attempts: notification.attempts + 1, error_code: null })
      .eq('id', notification.id)
      .or(`status.eq.PENDING,and(status.eq.SENDING,claimed_at.lt.${expiredClaim})`)
      .select('id')
      .maybeSingle()
    if (claimError) throw new Error('TELEGRAM_QUEUE_CLAIM_FAILED')
    if (!claim) continue

    try {
      const { data: purchase, error: purchaseError } = await admin.from('financial_transactions')
        .select('id, description, merchant_name, transaction_date, amount, currency_code, manual_category')
        .eq('id', notification.transaction_id)
        .eq('user_id', userId)
        .maybeSingle()
      if (purchaseError) throw new Error('TELEGRAM_PURCHASE_READ_FAILED')
      if (!purchase || purchase.manual_category !== null) {
        await admin.from('financial_telegram_notifications').update({ status: 'CLASSIFIED', classified_at: new Date().toISOString(), claimed_at: null }).eq('id', notification.id)
        continue
      }

      await telegramApi(config.token, 'sendMessage', {
        chat_id: config.chatId,
        text: purchaseMessage(purchase),
        parse_mode: 'HTML',
        reply_markup: purchaseKeyboard(purchase.id),
      })
      // Telegram has no idempotency key; a crash after send can duplicate on stale-claim retry.
      const { error: sentError } = await admin.from('financial_telegram_notifications')
        .update({ status: 'SENT', sent_at: new Date().toISOString(), claimed_at: null, error_code: null })
        .eq('id', notification.id)
      if (sentError) throw new Error('TELEGRAM_QUEUE_UPDATE_FAILED')
    } catch {
      await admin.from('financial_telegram_notifications')
        .update({ status: 'PENDING', claimed_at: null, error_code: 'TELEGRAM_DELIVERY_FAILED' })
        .eq('id', notification.id)
      throw new Error('TELEGRAM_DELIVERY_FAILED')
    }
  }
}
