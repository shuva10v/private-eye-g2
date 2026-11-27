import { describe, expect, it } from 'vitest'
import { ristretto255_oprf } from '@noble/curves/ed25519.js'
import { oprfInput } from '@private-eye/shared'
import { fakeDynamo } from '../../shared/testing/fake-dynamo'
import { dynamoStore } from '../src/dynamo'
import { Guard } from '../src/core'

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex')
const W = 'e1'.repeat(16)

describe('guard dynamoStore (against a fake client)', () => {
  it('round-trips records and enforces the budget under parallel requests', async () => {
    const client = fakeDynamo()
    const guard = new Guard(dynamoStore('G', client as any), new Uint8Array(32).fill(1))
    const blinded = () => hex(ristretto255_oprf.voprf.blind(oprfInput(W, [1, 2, 3, 4])).blinded)
    const rs = await Promise.allSettled(Array.from({ length: 12 }, () => guard.evaluate(W, blinded())))
    expect(rs.filter(r => r.status === 'fulfilled')).toHaveLength(5)
    const puts = client.calls.filter(c => c.op === 'PutItemCommand').map(c => c.input.ConditionExpression)
    expect(new Set(puts)).toEqual(new Set(['attribute_not_exists(walletId)', 'version = :v']))
    const get = await dynamoStore('G', client as any).get(W)
    expect(get).toMatchObject({ walletId: W, unconfirmed: 5, locks: 1, version: 5 })
    expect(get!.lockedUntil).toBeGreaterThan(Date.now())
  })
})
