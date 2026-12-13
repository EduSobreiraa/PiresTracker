import { adminClient } from '../_shared/auth.ts'
import { activeFinancialConnections, syncConnection } from '../_shared/internal-finance-sync.ts'
import { deliverPendingFinancialTelegramNotifications } from '../_shared/telegram-finance.ts'
import { handleOptions, jsonResponse } from '../_shared/http.ts'

function sameSecret(left: string, right: string): boolean {
  if (left.length !== right.length) return false
  let difference = 0
  for (let index = 0; index < left.length; index += 1) difference |= left.charCodeAt(index) ^ right.charCodeAt(index)
  return difference === 0
}

Deno.serve(async (request) => {
  const options = handleOptions(request)
  if (options) return options
  if (request.method !== 'POST') return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405)

  const secret = Deno.env.get('FINANCE_INTERNAL_SECRET')
  if (!secret || !sameSecret(request.headers.get('X-Finance-Internal') ?? '', secret)) {
    return jsonResponse({ error: 'AUTH_REQUIRED' }, 401)
  }

  try {
    const admin = adminClient()
    const { data: pendingEvents, error: eventError } = await admin.from('financial_webhook_events')
      .select('event_id, connection_id, user_id')
      .in('status', ['PENDING', 'FAILED'])
      .limit(100)
    if (eventError) throw new Error('FINANCIAL_WEBHOOK_QUEUE_READ_FAILED')

    const pendingByConnection = new Map<string, string[]>()
    for (const event of pendingEvents ?? []) {
      pendingByConnection.set(event.connection_id, [...(pendingByConnection.get(event.connection_id) ?? []), event.event_id])
    }
    const connections = await activeFinancialConnections()
    const byId = new Map(connections.map((connection) => [connection.id, connection]))
    for (const event of pendingEvents ?? []) {
      if (!byId.has(event.connection_id)) byId.set(event.connection_id, { id: event.connection_id, user_id: event.user_id })
    }

    let succeeded = 0
    let failed = 0
    for (const connection of byId.values()) {
      try {
        await syncConnection(connection.user_id, connection.id)
        await deliverPendingFinancialTelegramNotifications(connection.user_id).catch(() => console.warn('TELEGRAM_DELIVERY_PENDING'))
        succeeded += 1
        const events = pendingByConnection.get(connection.id)
        if (events?.length) await admin.from('financial_webhook_events')
          .update({ status: 'SUCCEEDED', processed_at: new Date().toISOString(), error_code: null })
          .in('event_id', events)
      } catch {
        failed += 1
        const events = pendingByConnection.get(connection.id)
        if (events?.length) await admin.from('financial_webhook_events')
          .update({ status: 'FAILED', error_code: 'SYNC_FAILED' })
          .in('event_id', events)
      }
    }
    return jsonResponse({ connections: byId.size, succeeded, failed }, failed ? 207 : 200)
  } catch {
    return jsonResponse({ error: 'FINANCE_SCHEDULED_SYNC_FAILED' }, 500)
  }
})
