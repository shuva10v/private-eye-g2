import { describe, expect, it } from 'vitest'
import { memoryKV } from '../src/kv'
import { INTENT_TTL_MS, PAIR_CODE_TTL_MS, Store } from '../src/store'

const ADDR = '0:' + 'ab'.repeat(32)
const PK = 'cd'.repeat(32)
const fields = { name: 'vova.ton', address: '0:' + '11'.repeat(32), amountNano: '1000000000' }

function mk(now?: { t: number }) {
  const clock = now ? () => now.t : Date.now
  const kv = memoryKV(null, clock)
  return { s: new Store(kv, clock), kv }
}
const paired = async (s: Store, chat: number) => (await s.pair(await s.newPairCode(chat), ADDR, PK))!

describe('pairing', () => {
  it('a code pairs once, then is gone', async () => {
    const { s } = mk()
    const code = await s.newPairCode(42)
    expect(code).toMatch(/^\d{8}$/)
    const r = (await s.pair(code, ADDR, PK))!
    expect((await s.deviceByToken(r.token))!.chatId).toBe(42)
    expect(await s.pair(code, ADDR, PK)).toBeNull()
  })
  it('codes expire', async () => {
    const now = { t: 1_000_000 }
    const { s } = mk(now)
    const code = await s.newPairCode(1)
    now.t += PAIR_CODE_TTL_MS + 1
    expect(await s.pair(code, ADDR, PK)).toBeNull()
  })
  it('two concurrent redemptions of one code: exactly one wins', async () => {
    const { s } = mk()
    const code = await s.newPairCode(1)
    const rs = await Promise.all([s.pair(code, ADDR, PK), s.pair(code, ADDR, PK)])
    expect(rs.filter(Boolean)).toHaveLength(1)
  })
  it('stores only a hash of the device token', async () => {
    const { mkdtempSync, readFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    const { tmpdir } = await import('node:os')
    const file = join(mkdtempSync(join(tmpdir(), 'pw-')), 'kv.json')
    const s = new Store(memoryKV(file))
    const { token } = await paired(s, 1)
    expect(readFileSync(file, 'utf8')).not.toContain(token)
  })
  it('re-pairing a chat replaces the old device and cancels its intents', async () => {
    const { s } = mk()
    const a = await paired(s, 7)
    const { intent } = await s.createIntent(a.device, fields)
    const b = await paired(s, 7)
    expect(await s.deviceByToken(a.token)).toBeNull()
    expect(await s.deviceByToken(b.token)).not.toBeNull()
    expect((await s.record(intent.id))!.status).toBe('cancelled')
  })
  it('unpair removes the device, its token and the chat link', async () => {
    const { s } = mk()
    const a = await paired(s, 3)
    await s.unpair(a.device.id)
    expect(await s.deviceByToken(a.token)).toBeNull()
    expect(await s.deviceByChat(3)).toBeNull()
  })
})

describe('intents', () => {
  it('are delivered only to the owning device and closed once', async () => {
    const { s } = mk()
    const a = (await paired(s, 1)).device
    const b = (await paired(s, 2)).device
    const { intent } = await s.createIntent(a, fields)
    expect(await s.openIntent(b.id)).toBeNull()
    expect((await s.openIntent(a.id))!.id).toBe(intent.id)
    expect((await s.record(intent.id))!.status).toBe('delivered')
    expect(await s.close(b.id, intent.id, 'rejected')).toBeNull()
    expect((await s.close(a.id, intent.id, 'rejected'))!.status).toBe('rejected')
    expect(await s.close(a.id, intent.id, 'failed')).toBeNull()
    expect(await s.openIntent(a.id)).toBeNull()
  })
  it('a new request cancels the open one', async () => {
    const { s } = mk()
    const d = (await paired(s, 1)).device
    const first = (await s.createIntent(d, fields)).intent
    const second = await s.createIntent(d, fields)
    expect(second.replaced.map(r => r.intent.id)).toEqual([first.id])
    expect((await s.openIntent(d.id))!.id).toBe(second.intent.id)
  })
  it('expire, but a confirmed transfer may still close an expired or cancelled one', async () => {
    const now = { t: 0 }
    const { s } = mk(now)
    const d = (await paired(s, 1)).device
    const { intent } = await s.createIntent(d, fields)
    expect(intent.expiresAt).toBe(INTENT_TTL_MS)
    now.t = INTENT_TTL_MS
    expect(await s.openIntent(d.id)).toBeNull()
    expect((await s.record(intent.id))!.status).toBe('expired')
    expect((await s.close(d.id, intent.id, 'sent', 'aa'.repeat(32)))!.status).toBe('sent')

    const other = (await s.createIntent(d, fields)).intent
    await s.cancelOpen(d.id)
    expect(await s.close(d.id, other.id, 'rejected')).toBeNull()
    expect((await s.close(d.id, other.id, 'sent'))!.status).toBe('sent')
  })
})

describe('memoryKV', () => {
  it('compare-and-set, delete with version, TTL', async () => {
    const now = { t: 0 }
    const kv = memoryKV(null, () => now.t)
    expect(await kv.put('k', 1, null)).toBe(true)
    expect(await kv.put('k', 2, null)).toBe(false)
    expect(await kv.put('k', 2, 1)).toBe(true)
    expect(await kv.put('k', 3, 1)).toBe(false)
    expect(await kv.del('k', 1)).toBeNull()
    expect(await kv.del('k', 2)).toBe(2)
    await kv.put('t', 'x', null, 10)
    now.t = 10_000
    expect(await kv.get('t')).toBeNull()
  })
})

describe('races', () => {
  it('two concurrent closes of one intent: exactly one wins (memory KV too)', async () => {
    const { s } = mk()
    const d = (await paired(s, 1)).device
    for (let i = 0; i < 20; i++) {
      const { intent } = await s.createIntent(d, fields)
      const r = await Promise.all([s.close(d.id, intent.id, 'rejected'), s.close(d.id, intent.id, 'failed')])
      expect(r.filter(Boolean)).toHaveLength(1)
    }
  })
})
