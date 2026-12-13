import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { adminClient } = vi.hoisted(() => ({ adminClient: vi.fn() }))
vi.mock('../_shared/auth.ts', () => ({ adminClient }))

const env: Record<string, string> = {
  SUPABASE_URL: 'https://example.invalid',
  TELEGRAM_BOT_TOKEN: 'test-bot',
  TELEGRAM_FINANCE_CHAT_ID: '1234',
  TELEGRAM_FINANCE_USER_ID: '00000000-0000-4000-8000-000000000001',
  TELEGRAM_WEBHOOK_SECRET: 'x'.repeat(32),
  FINANCE_INTERNAL_SECRET: 'test-internal',
}
const endpoint = env.SUPABASE_URL + '/functions/v1/finance-telegram-webhook'
const setupHeaders = { 'X-Finance-Internal': env.FINANCE_INTERNAL_SECRET }
const telegramHeaders = { 'X-Telegram-Bot-Api-Secret-Token': env.TELEGRAM_WEBHOOK_SECRET }
const api = vi.fn<typeof fetch>()
let handler: (request: Request) => Promise<Response>

function post(path: string, headers: Record<string, string>, body: unknown = {}) {
  return handler(new Request(endpoint + path, { method: 'POST', headers, body: JSON.stringify(body) }))
}

beforeEach(async () => {
  vi.resetModules()
  vi.stubGlobal('Deno', { env: { get: (key: string) => env[key] }, serve: (fn: typeof handler) => { handler = fn } })
  vi.stubGlobal('fetch', api)
  const db = {
    from: vi.fn().mockReturnThis(), select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue({ data: [{ id: 'connection' }] }),
  }
  adminClient.mockReturnValue(db)
  await import('./index.ts')
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

describe('Telegram financeiro', () => {
  it('oferece as 15 categorias de compra em botões aceitos pelo Telegram', async () => {
    const { purchaseKeyboard } = await import('../_shared/telegram-finance.ts')
    const { isFinancialCategory } = await import('../../../src/types.ts')
    const id = '00000000-0000-4000-8000-000000000005'
    const buttons = purchaseKeyboard(id).inline_keyboard.flat()
    expect(buttons.map(button => button.text)).toEqual([
      'Alimentação fora', 'Combustível', 'Veículo', 'Transporte', 'Saúde', 'Academia',
      'Educação', 'Lazer', 'Vestuário', 'Tecnologia', 'Assinaturas', 'Presentes',
      'Cuidados pessoais', 'Tarifas e impostos', 'Outros',
    ])
    for (const button of buttons) {
      expect(new TextEncoder().encode(button.callback_data).length).toBeLessThanOrEqual(64)
      expect(isFinancialCategory(button.callback_data.split(':')[2])).toBe(true)
    }
    expect(['receitas', 'transferencias'].every(isFinancialCategory)).toBe(true)
    expect(['moradia', 'supermercado', 'compras', 'contas_assinaturas'].some(isFinancialCategory)).toBe(false)
  })

  it('informa apenas os nomes de campos inválidos e somente no registro autenticado', async () => {
    const original = env.TELEGRAM_FINANCE_CHAT_ID
    try {
      env.TELEGRAM_FINANCE_CHAT_ID = 'invalid-chat'
      expect(await (await post('/setup', setupHeaders)).json()).toEqual({
        error: 'TELEGRAM_NOT_CONFIGURED', fields: ['TELEGRAM_FINANCE_CHAT_ID'],
      })
      expect(await (await post('', {})).json()).toEqual({ error: 'TELEGRAM_NOT_CONFIGURED' })
      expect(api).not.toHaveBeenCalled()
    } finally {
      env.TELEGRAM_FINANCE_CHAT_ID = original
    }
  })

  it('separa a autenticação do registro e a dos eventos', async () => {
    expect((await post('/setup', telegramHeaders)).status).toBe(401)
    expect((await post('', setupHeaders)).status).toBe(401)
    expect(adminClient).not.toHaveBeenCalled()
    expect(api).not.toHaveBeenCalled()
  })

  it('registra somente o destino do projeto e confirma o webhook', async () => {
    for (const result of [{ url: '' }, { type: 'private', id: 1234 }, true, { url: endpoint }]) {
      api.mockResolvedValueOnce(Response.json({ ok: true, result }))
    }
    const response = await post('/setup', setupHeaders, { url: 'https://wrong.invalid' })
    expect(await response.json()).toEqual({ status: 'REGISTERED' })
    expect(api.mock.calls.map(([url]) => String(url).split('/').at(-1))).toEqual(['getWebhookInfo', 'getChat', 'setWebhook', 'getWebhookInfo'])
    expect(JSON.parse(String(api.mock.calls[2][1]?.body))).toEqual({
      url: endpoint, secret_token: env.TELEGRAM_WEBHOOK_SECRET, allowed_updates: ['message', 'callback_query'],
    })
  })

  it('preserva outro webhook já vinculado ao bot', async () => {
    api.mockResolvedValueOnce(Response.json({ ok: true, result: { url: 'https://other.invalid' } }))
    expect((await post('/setup', setupHeaders)).status).toBe(409)
    expect(api).toHaveBeenCalledTimes(1)
  })

  it('só responde ao /start no chat privado do titular', async () => {
    api.mockResolvedValueOnce(Response.json({ ok: true }))
    for (const [id, type] of [[99, 'private'], [1234, 'group'], [1234, 'private']]) {
      await post('', telegramHeaders, { message: { text: '/start', from: { id }, chat: { id, type } } })
    }
    expect(api).toHaveBeenCalledTimes(1)
    expect(api.mock.calls[0][0]).toMatch(/sendMessage$/)
  })
})
