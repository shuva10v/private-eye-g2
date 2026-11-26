import { describe, expect, it } from 'vitest'
import { INTENT_TTL_MS, PAIR_CODE_TTL_MS, Store } from '../src/store'

const ADDR = '0:' + 'ab'.repeat(32)
const PK = 'cd'.repeat(32)
const fields = { name: 'vova.ton', address: '0:' + '11'.repeat(32), amountNano: '1000000000' }

describe('pairing', () => {
  it('a code pairs once, then is gone', () => {
    const s = new Store(null)
    const code = s.newPairCode(42)
    expect(code).toMatch(/^\d{6}$/)
    const r = s.pair(code, ADDR, PK)!
    expect(s.deviceByToken(r.token)!.chatId).toBe(42)
    expect(s.pair(code, ADDR, PK)).toBeNull()
  })
  it('codes expire', () => {
    let t = 0
    const s = new Store(null, () => t)
    const code = s.newPairCode(1)
    t += PAIR_CODE_TTL_MS + 1
    expect(s.pair(code, ADDR, PK)).toBeNull()
  })
  it('stores only a hash of the device token', () => {
    const s = new Store(null)
    const { token } = s.pair(s.newPairCode(1), ADDR, PK)!
    expect(JSON.stringify((s as any).state)).not.toContain(token)
  })
  it('re-pairing a chat replaces the old device and cancels its intents', () => {
    const s = new Store(null)
    const a = s.pair(s.newPairCode(7), ADDR, PK)!
    const { intent } = s.createIntent(a.device, fields)
    const b = s.pair(s.newPairCode(7), ADDR, PK)!
    expect(s.deviceByToken(a.token)).toBeNull()
    expect(s.deviceByToken(b.token)).not.toBeNull()
    expect(s.record(intent.id)!.status).toBe('cancelled')
  })
})

describe('intents', () => {
  it('are delivered only to the owning device and closed once', () => {
    const s = new Store(null)
    const a = s.pair(s.newPairCode(1), ADDR, PK)!.device
    const b = s.pair(s.newPairCode(2), ADDR, PK)!.device
    const { intent } = s.createIntent(a, fields)
    expect(s.openIntent(b.id)).toBeNull()
    expect(s.openIntent(a.id)!.id).toBe(intent.id)
    expect(s.close(b.id, intent.id, 'rejected')).toBeNull()
    expect(s.close(a.id, intent.id, 'rejected')!.status).toBe('rejected')
    expect(s.close(a.id, intent.id, 'failed')).toBeNull()
    expect(s.openIntent(a.id)).toBeNull()
  })
  it('a new request cancels the open one', () => {
    const s = new Store(null)
    const d = s.pair(s.newPairCode(1), ADDR, PK)!.device
    const first = s.createIntent(d, fields).intent
    const second = s.createIntent(d, fields)
    expect(second.replaced.map(r => r.intent.id)).toEqual([first.id])
    expect(s.openIntent(d.id)!.id).toBe(second.intent.id)
  })
  it('expire, but a confirmed transfer may still close an expired or cancelled one', () => {
    let t = 0
    const s = new Store(null, () => t)
    const d = s.pair(s.newPairCode(1), ADDR, PK)!.device
    const { intent } = s.createIntent(d, fields)
    expect(intent.expiresAt).toBe(INTENT_TTL_MS)
    t = INTENT_TTL_MS
    expect(s.openIntent(d.id)).toBeNull()
    expect(s.record(intent.id)!.status).toBe('expired')
    expect(s.close(d.id, intent.id, 'sent', 'aa'.repeat(32))!.status).toBe('sent')

    const other = s.createIntent(d, fields).intent
    s.cancelOpen(d.id)
    expect(s.close(d.id, other.id, 'rejected')).toBeNull()
    expect(s.close(d.id, other.id, 'sent')!.status).toBe('sent')
  })
})
