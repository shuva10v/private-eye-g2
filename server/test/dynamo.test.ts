import { describe, expect, it } from 'vitest'
import { fakeDynamo } from '../../shared/testing/fake-dynamo'
import { dynamoKV } from '../src/dynamo'
import { Store } from '../src/store'

const ADDR = '0:' + 'ab'.repeat(32)
const PK = 'cd'.repeat(32)

describe('dynamoKV (against a fake client)', () => {
  it('compare-and-set, delete with version, and expired items count as absent', async () => {
    const now = { t: 1_000_000 }
    const kv = dynamoKV('T', fakeDynamo() as any, () => now.t)
    expect(await kv.put('k', { a: 1 }, null)).toBe(true)
    expect(await kv.put('k', { a: 2 }, null)).toBe(false)
    expect(await kv.put('k', { a: 2 }, 1)).toBe(true)
    expect(await kv.get('k')).toEqual({ value: { a: 2 }, version: 2 })
    expect(await kv.del('k', 1)).toBeNull()
    expect(await kv.del('k', 2)).toEqual({ a: 2 })
    await kv.put('t', 'x', null, 1001)
    now.t = 1_001_000
    expect(await kv.get('t')).toBeNull()
    expect(await kv.put('t', 'y', null)).toBe(true) // an expired leftover may be replaced
  })

  it('the bot store works on it: pairing codes are single-use under concurrency', async () => {
    const s = new Store(dynamoKV('T', fakeDynamo() as any))
    const code = await s.newPairCode(9)
    const rs = await Promise.all([s.pair(code, ADDR, PK), s.pair(code, ADDR, PK), s.pair(code, ADDR, PK)])
    expect(rs.filter(Boolean)).toHaveLength(1)
    const d = rs.find(Boolean)!.device
    const { intent } = await s.createIntent(d, { name: 'x.ton', address: ADDR, amountNano: '1' })
    expect((await s.openIntent(d.id))!.id).toBe(intent.id)
    const closes = await Promise.all([s.close(d.id, intent.id, 'rejected'), s.close(d.id, intent.id, 'failed')])
    expect(closes.filter(Boolean)).toHaveLength(1)
  })
})
