import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createApi } from '../src/http'
import { Store } from '../src/store'

const OWN = '0QB5t8j6F2b1OfgAlNYjDqj4yjMGyKpT6Mz6hhMBNS2XmrqR'
const PK = 'cd'.repeat(32)
const TO = '0:' + '11'.repeat(32)

let store: Store
let base: string
let sent: { chatId: number; text: string }[]
let close: () => void
let verifyResult = true

beforeEach(async () => {
  store = new Store(null)
  sent = []
  const server = createApi({
    store,
    notify: async (chatId, text) => void sent.push({ chatId, text }),
    verifyTransfer: async () => verifyResult,
    explorerTx: h => `https://testnet.tonviewer.com/transaction/${h}`,
    friendly: raw => raw,
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  close = () => server.close()
})
afterEach(() => close())

const call = (path: string, init: { method?: string; token?: string; body?: unknown } = {}) =>
  fetch(base + path, {
    method: init.method ?? (init.body ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
  })

async function pair(chatId = 5) {
  const code = store.newPairCode(chatId)
  const r = await call('/api/pair', { body: { code, address: OWN, publicKey: PK } })
  expect(r.status).toBe(200)
  return ((await r.json()) as { token: string }).token
}

const settle = () => new Promise(r => setTimeout(r, 20))

describe('API', () => {
  it('pairs with a valid code and notifies the chat; rejects a wrong code', async () => {
    expect((await call('/api/pair', { body: { code: '000000', address: OWN, publicKey: PK } })).status).toBe(403)
    await pair()
    expect(sent.at(-1)!.text).toMatch(/Glasses paired/)
  })

  it('rate-limits wrong pairing codes', async () => {
    let last = 0
    for (let i = 0; i < 12; i++) last = (await call('/api/pair', { body: { code: '000000', address: OWN, publicKey: PK } })).status
    expect(last).toBe(429)
  })

  it('requires the device token', async () => {
    expect((await call('/api/intent')).status).toBe(401)
    expect((await call('/api/intent', { token: 'nope' })).status).toBe(401)
  })

  it('delivers the intent, accepts one result, and reports a verified transfer to the chat', async () => {
    const token = await pair(5)
    expect((await call('/api/intent', { token })).status).toBe(204)
    const device = store.deviceByToken(token)!
    const { intent } = store.createIntent(device, { name: 'vova.ton', address: TO, amountNano: '1000000000' })
    const got = (await (await call('/api/intent', { token })).json()) as any
    expect(got.intent).toEqual(intent)
    expect(((await (await call(`/api/intents/${intent.id}`, { token })).json()) as any).status).toBe('delivered')

    const hash = 'ab'.repeat(32)
    expect((await call('/api/result', { token, body: { id: intent.id, status: 'sent', txHash: hash } })).status).toBe(200)
    await settle()
    expect(sent.at(-1)).toEqual({ chatId: 5, text: `Sent 1 GRAM to vova.ton.\nhttps://testnet.tonviewer.com/transaction/${hash}` })
    expect((await call('/api/result', { token, body: { id: intent.id, status: 'failed' } })).status).toBe(409)
  })

  it('says so when a reported transfer cannot be confirmed on chain', async () => {
    verifyResult = false
    const token = await pair(5)
    const { intent } = store.createIntent(store.deviceByToken(token)!, { name: 'vova.ton', address: TO, amountNano: '1' })
    await call('/api/result', { token, body: { id: intent.id, status: 'sent', txHash: 'ab'.repeat(32) } })
    await settle()
    expect(sent.at(-1)!.text).toMatch(/could not confirm it on chain/)
    verifyResult = true
  })

  it('another device can neither read nor close the intent', async () => {
    const a = await pair(5)
    const b = await pair(6)
    const { intent } = store.createIntent(store.deviceByToken(a)!, { name: 'vova.ton', address: TO, amountNano: '1' })
    expect((await call('/api/intent', { token: b })).status).toBe(204)
    expect((await call(`/api/intents/${intent.id}`, { token: b })).status).toBe(404)
    expect((await call('/api/result', { token: b, body: { id: intent.id, status: 'rejected' } })).status).toBe(409)
  })

  it('a lockout report cancels the open intent and warns the chat', async () => {
    const token = await pair(5)
    const d = store.deviceByToken(token)!
    store.createIntent(d, { name: 'vova.ton', address: TO, amountNano: '1' })
    await call('/api/lockout', { token, body: { minutes: 5 } })
    expect(store.openIntent(d.id)).toBeNull()
    expect(sent.at(-1)!.text).toMatch(/3 wrong PINs.*locked for 5 min/s)
  })

  it('rejects malformed results', async () => {
    const token = await pair(5)
    expect((await call('/api/result', { token, body: { id: 'x', status: 'stolen' } })).status).toBe(400)
    expect((await call('/api/result', { token, body: { id: 'x', status: 'sent', txHash: 'zz' } })).status).toBe(400)
  })
})
