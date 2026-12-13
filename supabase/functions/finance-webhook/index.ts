import { adminClient } from '../_shared/auth.ts'
import { syncConnection } from '../_shared/internal-finance-sync.ts'
import { deliverPendingFinancialTelegramNotifications } from '../_shared/telegram-finance.ts'
import { jsonResponse } from '../_shared/http.ts'

declare const EdgeRuntime: { waitUntil(task: Promise<void>): void }

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function equalHex(left: string, right: string): boolean {
  if (left.length !== right.length) return false
  let difference = 0
  for (let index = 0; index < left.length; index += 1) difference |= left.charCodeAt(index) ^ right.charCodeAt(index)
  return difference === 0
}

async function validSignature(rawBody: string, header: string | null, secret: string): Promise<boolean> {
  const match = header?.match(/^t=(\d{1,12}),v1=([0-9a-f]{64})$/)
  if (!match || Math.abs(Math.floor(Date.now() / 1000) - Number(match[1])) > 300) return false
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const digest = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${match[1]}.${rawBody}`))
  const expected = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
  return equalHex(expected, match[2])
}

async function processEvent(eventId: string, userId: string, connectionId: string): Promise<void> {
  const admin = adminClient()
  try {
    await syncConnection(userId, connectionId)
    await deliverPendingFinancialTelegramNotifications(userId).catch(() => console.warn('TELEGRAM_DELIVERY_PENDING'))
    await admin.from('financial_webhook_events')
      .update({ status: 'SUCCEEDED', processed_at: new Date().toISOString(), error_code: null })
      .eq('event_id', eventId)
  } catch {
    await admin.from('financial_webhook_events')
      .update({ status: 'FAILED', error_code: 'SYNC_FAILED' })
      .eq('event_id', eventId)
  }
}

Deno.serve(async (request) => {
  if (request.method !== 'POST') return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405)
  const secret = Deno.env.get('PLUGGY_WEBHOOK_SECRET')
  const clientId = Deno.env.get('PLUGGY_CLIENT_ID')
  if (!secret || !clientId) return jsonResponse({ error: 'WEBHOOK_NOT_CONFIGURED' }, 503)

  const rawBody = await request.text()
  if (rawBody.length > 16_384 || !await validSignature(rawBody, request.headers.get('X-Pluggy-Signature'), secret)) {
    return jsonResponse({ error: 'INVALID_SIGNATURE' }, 401)
  }

  let payload: unknown
  try { payload = JSON.parse(rawBody) } catch { return jsonResponse({ error: 'INVALID_PAYLOAD' }, 400) }
  if (!isRecord(payload) || payload.clientId !== clientId) return jsonResponse({ error: 'INVALID_CLIENT' }, 401)
  if (payload.event !== 'item/updated') return new Response(null, { status: 204 })
  if (typeof payload.itemId !== 'string' || !uuidPattern.test(payload.itemId)
    || typeof payload.eventId !== 'string' || !uuidPattern.test(payload.eventId)) {
    return jsonResponse({ error: 'INVALID_PAYLOAD' }, 400)
  }

  const admin = adminClient()
  const { data: connection, error: connectionError } = await admin.from('financial_connections')
    .select('id, user_id')
    .eq('provider', 'pluggy')
    .eq('external_item_id', payload.itemId)
    .eq('status', 'ACTIVE')
    .maybeSingle()
  if (connectionError) return jsonResponse({ error: 'FINANCIAL_CONNECTION_READ_FAILED' }, 500)
  if (!connection) return new Response(null, { status: 204 })

  const { data: inserted, error: insertError } = await admin.from('financial_webhook_events')
    .insert({ event_id: payload.eventId, connection_id: connection.id, user_id: connection.user_id, status: 'PENDING' })
    .select('event_id')
    .maybeSingle()
  if (insertError && insertError.code !== '23505') return jsonResponse({ error: 'WEBHOOK_EVENT_SAVE_FAILED' }, 500)
  if (inserted) EdgeRuntime.waitUntil(processEvent(payload.eventId, connection.user_id, connection.id))
  return new Response(null, { status: 204 })
})
