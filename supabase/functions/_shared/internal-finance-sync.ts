import { adminClient } from './auth.ts'

export async function syncConnection(userId: string, connectionId: string): Promise<void> {
  const url = Deno.env.get('SUPABASE_URL')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const secret = Deno.env.get('FINANCE_INTERNAL_SECRET')
  if (!url || !serviceKey || !secret) throw new Error('FINANCE_INTERNAL_CONFIG_MISSING')

  const response = await fetch(`${url}/functions/v1/finance-sync`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${serviceKey}`,
      apikey: serviceKey,
      'Content-Type': 'application/json',
      'X-Finance-Internal': secret,
    },
    body: JSON.stringify({ userId, connectionId }),
    signal: AbortSignal.timeout(120_000),
  })
  if (!response.ok) throw new Error('FINANCIAL_SYNC_FAILED')
}

export async function activeFinancialConnections() {
  const { data, error } = await adminClient().from('financial_connections')
    .select('id, user_id')
    .eq('status', 'ACTIVE')
  if (error) throw new Error('FINANCIAL_CONNECTIONS_READ_FAILED')
  return data ?? []
}
