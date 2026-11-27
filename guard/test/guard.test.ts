import { describe, expect, it } from 'vitest'
import { ristretto255_oprf, ed25519 } from '@noble/curves/ed25519.js'
import { confirmMessage, enrolMessage, GUARD_LOCK_SCHEDULE_MS, oprfInput } from '@private-eye/shared'
import { Guard, memoryStore } from '../src/core'
import { route } from '../src/routes'

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex')
const unhex = (h: string) => Uint8Array.from(Buffer.from(h, 'hex'))
const SEED = new Uint8Array(32).fill(9)
const W = 'a1'.repeat(16)

function setup(now = { t: 1_000_000 }) {
  const store = memoryStore()
  const guard = new Guard(store, SEED, () => now.t)
  return { store, guard, now }
}

/** The app's side of one attempt: blind, ask the guard, verify the proof, finalize. */
async function attempt(guard: Guard, walletId: string, pin: number[]) {
  const pub = unhex(guard.publicKey(walletId))
  const input = oprfInput(walletId, pin)
  const b = ristretto255_oprf.voprf.blind(input)
  const r = await guard.evaluate(walletId, hex(b.blinded))
  const y = ristretto255_oprf.voprf.finalize(input, b.blind, unhex(r.evaluated), b.blinded, pub, unhex(r.proof))
  return { y: hex(y), epoch: r.epoch, attemptsLeft: r.attemptsLeft }
}

/** Wallet key "derived" from y (stand-in for Argon2id(y, phone secret) in the app). */
const walletKey = (y: string) => {
  const secret = unhex(y).slice(0, 32)
  return { secret, pub: hex(ed25519.getPublicKey(secret)) }
}

async function enrolled(pin = [2, 5, 8, 0]) {
  const s = setup()
  const a = await attempt(s.guard, W, pin)
  const k = walletKey(a.y)
  await s.guard.enrol(W, k.pub, hex(ed25519.sign(enrolMessage(W, k.pub), k.secret)))
  return { ...s, k, pin }
}

describe('guard protocol', () => {
  it('same PIN gives the same output; another PIN or wallet gives a different one', async () => {
    const { guard } = setup()
    const a = await attempt(guard, W, [1, 2, 3, 4])
    const b = await attempt(guard, W, [1, 2, 3, 4])
    const c = await attempt(guard, W, [1, 2, 3, 5])
    const d = await attempt(guard, 'b2'.repeat(16), [1, 2, 3, 4])
    expect(a.y).toBe(b.y)
    expect(a.y).not.toBe(c.y)
    expect(a.y).not.toBe(d.y)
  })

  it('the guard only ever receives a blinded point, never the PIN (fresh blinding each time)', async () => {
    const seen: string[] = []
    const store = memoryStore()
    const guard = new Guard(store, SEED)
    const orig = guard.evaluate.bind(guard)
    guard.evaluate = async (w, blinded) => (seen.push(blinded), orig(w, blinded))
    await attempt(guard, W, [2, 5, 8, 0])
    await attempt(guard, W, [2, 5, 8, 0])
    expect(seen[0]).not.toBe(seen[1]) // unlinkable: the same PIN looks different every time
    for (const s of seen) expect(s).not.toContain(Buffer.from('2580').toString('hex'))
    expect(JSON.stringify(store.dump())).not.toMatch(/2580|blinded/)
  })

  it('a tampered evaluation fails the proof check (server misbehaviour is not a wrong PIN)', async () => {
    const { guard } = setup()
    const input = oprfInput(W, [1, 1, 1, 1])
    const b = ristretto255_oprf.voprf.blind(input)
    const r = await guard.evaluate(W, hex(b.blinded))
    const other = new Guard(memoryStore(), new Uint8Array(32).fill(7)) // a different key
    const pub = unhex(guard.publicKey(W))
    const forged = await other.evaluate(W, hex(b.blinded))
    expect(() => ristretto255_oprf.voprf.finalize(input, b.blind, unhex(forged.evaluated), b.blinded, pub, unhex(forged.proof))).toThrow()
    expect(() => ristretto255_oprf.voprf.finalize(input, b.blind, unhex(r.evaluated), b.blinded, pub, unhex(r.proof))).not.toThrow()
  })

  it('the per-wallet key is deterministic from the master seed', () => {
    expect(new Guard(memoryStore(), SEED).publicKey(W)).toBe(new Guard(memoryStore(), SEED).publicKey(W))
    expect(new Guard(memoryStore(), SEED).publicKey(W)).not.toBe(new Guard(memoryStore(), SEED).publicKey('b2'.repeat(16)))
  })
})

describe('attempt budget', () => {
  it('a thief with the phone storage gets 5 guesses, then a lock (1 h, 4 h, 24 h, 24 h...)', async () => {
    const { guard, now } = await enrolled()
    const left = []
    for (let i = 0; i < 5; i++) left.push((await attempt(guard, W, [0, 0, 0, i])).attemptsLeft)
    expect(left).toEqual([4, 3, 2, 1, 0])
    await expect(attempt(guard, W, [0, 0, 1, 0])).rejects.toMatchObject({ status: 423 })
    for (const [i, ms] of [GUARD_LOCK_SCHEDULE_MS[0], GUARD_LOCK_SCHEDULE_MS[1], GUARD_LOCK_SCHEDULE_MS[2], GUARD_LOCK_SCHEDULE_MS[2]].entries()) {
      now.t += ms - 1
      await expect(attempt(guard, W, [0, 0, 2, i])).rejects.toMatchObject({ status: 423 })
      now.t += 1
      for (let j = 0; j < 5; j++) await attempt(guard, W, [0, 1, j, i])
    }
  })

  it('the correct PIN plus a signature resets the budget', async () => {
    const { guard, k, pin } = await enrolled()
    for (let i = 0; i < 4; i++) await attempt(guard, W, [9, 9, 9, i])
    const ok = await attempt(guard, W, pin) // 5th attempt: also triggers the lock
    expect(walletKey(ok.y).pub).toBe(k.pub)
    await guard.confirm(W, ok.epoch, hex(ed25519.sign(confirmMessage(W, ok.epoch), k.secret)))
    expect((await attempt(guard, W, pin)).attemptsLeft).toBe(4) // lock cleared, budget reset
  })

  it('a confirm signature cannot be forged or replayed', async () => {
    const { guard, k, pin } = await enrolled()
    const a = await attempt(guard, W, pin)
    const thief = ed25519.utils.randomSecretKey()
    await expect(guard.confirm(W, a.epoch, hex(ed25519.sign(confirmMessage(W, a.epoch), thief)))).rejects.toMatchObject({ status: 403 })
    const sig = hex(ed25519.sign(confirmMessage(W, a.epoch), k.secret))
    await guard.confirm(W, a.epoch, sig)
    await expect(guard.confirm(W, a.epoch, sig)).rejects.toMatchObject({ status: 409 }) // epoch moved on
  })

  it('parallel guesses cannot exceed the budget', async () => {
    const { guard } = await enrolled()
    const results = await Promise.allSettled(Array.from({ length: 20 }, (_, i) => attempt(guard, W, [1, 0, 0, i % 10])))
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(5)
  })
})

describe('enrolment', () => {
  it('binds the wallet key once, only with a valid signature, only after an evaluation', async () => {
    const { guard } = setup()
    const k = walletKey('cc'.repeat(32))
    const sig = hex(ed25519.sign(enrolMessage(W, k.pub), k.secret))
    await expect(guard.enrol(W, k.pub, sig)).rejects.toMatchObject({ status: 409 }) // no evaluation yet
    await attempt(guard, W, [1, 2, 3, 4])
    await expect(guard.enrol(W, k.pub, '00'.repeat(64))).rejects.toMatchObject({ status: 403 })
    await guard.enrol(W, k.pub, sig)
    const k2 = walletKey('dd'.repeat(32))
    await expect(guard.enrol(W, k2.pub, hex(ed25519.sign(enrolMessage(W, k2.pub), k2.secret)))).rejects.toMatchObject({ status: 409 })
  })

  it('records that never finish enrolment expire (DynamoDB TTL)', async () => {
    const { guard, store } = setup()
    await attempt(guard, 'cd'.repeat(16), [1, 2, 3, 4])
    expect(store.dump()[0].ttl).toBeGreaterThan(0)
  })
})

describe('routes', () => {
  it('maps errors to HTTP statuses and rejects junk', async () => {
    const { guard } = setup()
    expect((await route(guard, 'GET', '/guard/pubkey', '')).status).toBe(405)
    expect((await route(guard, 'POST', '/guard/pubkey', '{bad')).status).toBe(400)
    expect((await route(guard, 'POST', '/guard/pubkey', JSON.stringify({ walletId: 'x' }))).status).toBe(400)
    expect((await route(guard, 'POST', '/guard/evaluate', JSON.stringify({ walletId: W, blinded: 'zz' }))).status).toBe(400)
    expect((await route(guard, 'POST', '/guard/nope', '{}')).status).toBe(404)
    const ok = await route(guard, 'POST', '/guard/pubkey', JSON.stringify({ walletId: W }))
    expect(ok.status).toBe(200)
  })
  it('an invalid curve point still costs an attempt', async () => {
    const { guard, store } = setup()
    const r = await route(guard, 'POST', '/guard/evaluate', JSON.stringify({ walletId: W, blinded: 'ff'.repeat(32) }))
    expect(r.status).toBe(400)
    expect(store.dump()[0].unconfirmed).toBe(1)
  })
})
