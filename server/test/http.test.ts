import { beforeEach, describe, expect, it } from 'vitest'
import { createRouter, type Req } from '../src/routes'
import { memoryKV } from '../src/kv'
import { Store } from '../src/store'

const OWN = '0QB5t8j6F2b1OfgAlNYjDqj4yjMGyKpT6Mz6hhMBNS2XmrqR'
const PK = 'cd'.repeat(32)
const TO = '0:' + '11'.repeat(32)
const SECRET = 'webhook-secret-123'

let store: Store
let sent: { chatId: number; text: string }[]
let verifyResult = true
let handle: ReturnType<typeof createRouter>

beforeEach(() => {
  store = new Store(memoryKV())
  sent = []
  verifyResult = true
  handle = createRouter({
    store,
    notify: async (chatId, text) => void sent.push({ chatId, text }),
    verifyTransfer: async () => verifyResult,
    explorerTx: h => `https://testnet.tonviewer.com/transaction/${h}`,
    friendly: raw => raw,
    resolveName: async n => (n === 'vova.ton' ? TO : null),
    getBalance: async () => 5n,
    webhookSecret: SECRET,
  })
})

const call = (path: string, init: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {}) =>
  handle({
    method: init.method ?? (init.body ? 'POST' : 'GET'),
    path,
    headers: { ...(init.token ? { authorization: `Bearer ${init.token}` } : {}), ...init.headers },
    body: init.body ? JSON.stringify(init.body) : '',
  } satisfies Req)

async function pair(chatId = 5) {
  const code = await store.newPairCode(chatId)
  const r = await call('/api/pair', { body: { code, address: OWN, publicKey: PK } })
  expect(r.status).toBe(200)
  return (r.body as { token: string }).token
}

describe('API', () => {
  it('pairs with a valid code and notifies the chat; rejects a wrong code', async () => {
    expect((await call('/api/pair', { body: { code: '00000000', address: OWN, publicKey: PK } })).status).toBe(403)
    await pair()
    expect(sent.at(-1)!.text).toMatch(/Glasses paired/)
  })

  it('rate-limits wrong pairing codes', async () => {
    let last = 0
    for (let i = 0; i < 31; i++) last = (await call('/api/pair', { body: { code: '00000000', address: OWN, publicKey: PK } })).status
    expect(last).toBe(429)
  })

  it('the wrong-code limit is shared by all containers (it lives in the store)', async () => {
    const deps = { store, notify: async () => {}, verifyTransfer: async () => true, explorerTx: (h: string) => h, friendly: (r: string) => r, resolveName: async () => null, getBalance: async () => 0n }
    const containers = Array.from({ length: 4 }, () => createRouter(deps))
    const statuses: number[] = []
    for (let i = 0; i < 40; i++)
      statuses.push((await containers[i % 4]({ method: 'POST', path: '/api/pair', headers: {}, body: JSON.stringify({ code: '00000000', address: OWN, publicKey: PK }) })).status)
    expect(statuses.filter(s => s === 403)).toHaveLength(30)
    expect(statuses.at(-1)).toBe(429)
  })

  it('a correct code still pairs while under the limit, and only 8-digit codes are accepted', async () => {
    expect((await call('/api/pair', { body: { code: '123456', address: OWN, publicKey: PK } })).status).toBe(400)
    await pair()
  })

  it('requires the device token', async () => {
    expect((await call('/api/intent')).status).toBe(401)
    expect((await call('/api/intent', { token: 'nope' })).status).toBe(401)
  })

  it('delivers the intent, accepts one result, and reports a verified transfer to the chat', async () => {
    const token = await pair(5)
    expect((await call('/api/intent', { token })).status).toBe(204)
    const device = (await store.deviceByToken(token))!
    const { intent } = await store.createIntent(device, { name: 'vova.ton', address: TO, amountNano: '1000000000' })
    expect(((await call('/api/intent', { token })).body as any).intent).toEqual(intent)
    expect(((await call(`/api/intents/${intent.id}`, { token })).body as any).status).toBe('delivered')
    const hash = 'ab'.repeat(32)
    expect((await call('/api/result', { token, body: { id: intent.id, status: 'sent', txHash: hash } })).status).toBe(200)
    expect(sent.at(-1)).toEqual({ chatId: 5, text: `Sent 1 GRAM to vova.ton.\nhttps://testnet.tonviewer.com/transaction/${hash}` })
    expect((await call('/api/result', { token, body: { id: intent.id, status: 'failed' } })).status).toBe(409)
  })

  it('says so when a reported transfer cannot be confirmed on chain', async () => {
    verifyResult = false
    const token = await pair(5)
    const { intent } = await store.createIntent((await store.deviceByToken(token))!, { name: 'vova.ton', address: TO, amountNano: '1' })
    await call('/api/result', { token, body: { id: intent.id, status: 'sent', txHash: 'ab'.repeat(32) } })
    expect(sent.at(-1)!.text).toMatch(/could not confirm it on chain/)
  })

  it('another device can neither read nor close the intent', async () => {
    const a = await pair(5)
    const b = await pair(6)
    const { intent } = await store.createIntent((await store.deviceByToken(a))!, { name: 'vova.ton', address: TO, amountNano: '1' })
    expect((await call('/api/intent', { token: b })).status).toBe(204)
    expect((await call(`/api/intents/${intent.id}`, { token: b })).status).toBe(404)
    expect((await call('/api/result', { token: b, body: { id: intent.id, status: 'rejected' } })).status).toBe(409)
  })

  it('a lockout report cancels the open intent and warns the chat', async () => {
    const token = await pair(5)
    const d = (await store.deviceByToken(token))!
    await store.createIntent(d, { name: 'vova.ton', address: TO, amountNano: '1' })
    await call('/api/lockout', { token, body: { minutes: 5 } })
    expect(await store.openIntent(d.id)).toBeNull()
    expect(sent.at(-1)!.text).toMatch(/3 wrong PINs.*locked for 5 min/s)
  })

  it('rejects malformed results', async () => {
    const token = await pair(5)
    expect((await call('/api/result', { token, body: { id: 'x', status: 'stolen' } })).status).toBe(400)
    expect((await call('/api/result', { token, body: { id: 'x', status: 'sent', txHash: 'zz' } })).status).toBe(400)
  })
})

describe('Telegram webhook', () => {
  const update = (text: string, chatId = 77) => ({ update_id: 1, message: { chat: { id: chatId, type: 'private' }, text } })

  it('rejects requests without the secret token header', async () => {
    expect((await call('/telegram', { body: update('/start') })).status).toBe(403)
    expect((await call('/telegram', { body: update('/start'), headers: { 'x-telegram-bot-api-secret-token': 'wrong' } })).status).toBe(403)
    expect(sent).toHaveLength(0)
  })

  it('handles a message and replies to that chat', async () => {
    const r = await call('/telegram', { body: update('/start'), headers: { 'x-telegram-bot-api-secret-token': SECRET } })
    expect(r.status).toBe(200)
    expect(sent.at(-1)!.chatId).toBe(77)
    expect(sent.at(-1)!.text).toMatch(/Pairing code: \d{8}/)
  })

  it('ignores group messages and non-text updates, still answering 200', async () => {
    const h = { 'x-telegram-bot-api-secret-token': SECRET }
    expect((await call('/telegram', { body: { update_id: 2, message: { chat: { id: 1, type: 'group' }, text: '/start' } }, headers: h })).status).toBe(200)
    expect((await call('/telegram', { body: { update_id: 3, edited_message: {} }, headers: h })).status).toBe(200)
    expect(sent).toHaveLength(0)
  })
})
