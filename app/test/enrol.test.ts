import { describe, expect, it } from 'vitest'
import { argon2id } from 'hash-wasm'
import { enrol, unlock } from '../src/enrol'
import { loadEnrolment, memoryKV, mirrorKV, type KV } from '../src/storage'
import { GuardLocked } from '../src/guard'
import { inProcessGuard } from './fake-guard'

const PIN = [2, 5, 8, 0]

describe('enrolment with the PIN guard', () => {
  it('stores only public data plus the phone secret, and unlocks with the same PIN', async () => {
    const kv = memoryKV()
    const g = inProcessGuard()
    await enrol(kv, g.api, [...PIN])
    const stored = (await kv.get('pinwheel.enrolment.kdf3'))!
    expect(Object.keys(JSON.parse(stored)).sort()).toEqual(['address', 'createdAt', 'guardPub', 'kdf', 'phoneSecret', 'publicKey', 'v', 'walletId'])
    expect(stored).not.toContain('2580')
    const e = (await loadEnrolment(kv))!
    const ok = await unlock(e, g.api, [...PIN])
    expect(ok.ok).toBe(true)
    expect(ok.ok && ok.confirmed).toBe(true)
    expect((await unlock(e, g.api, [2, 5, 8, 1])).ok).toBe(false)
  })

  it('the guard never receives the PIN: only blinded points, wallet id, public key, signatures', async () => {
    const g = inProcessGuard()
    const { enrolment } = await enrol(memoryKV(), g.api, [...PIN])
    await unlock(enrolment, g.api, [...PIN])
    await unlock(enrolment, g.api, [1, 1, 1, 1])
    const wire = JSON.stringify(g.calls)
    for (const leak of ['2580', '1111', Buffer.from('2580').toString('hex'), enrolment.phoneSecret]) expect(wire).not.toContain(leak)
    for (const c of g.calls) expect(Object.keys(c.body as object).sort()).toEqual(
      ({ '/pubkey': ['walletId'], '/evaluate': ['blinded', 'walletId'], '/enrol': ['sig', 'walletId', 'walletPub'], '/confirm': ['epoch', 'sig', 'walletId'] } as Record<string, string[]>)[c.path],
    )
  })

  it('a thief with a full copy of the phone storage gets 5 guesses at the guard, then a lock', async () => {
    const kv = memoryKV()
    const g = inProcessGuard()
    await enrol(kv, g.api, [...PIN])
    const stolen = (await loadEnrolment(kv))! // everything the phone stores
    const left: number[] = []
    for (let i = 0; i < 5; i++) {
      const r = await unlock(stolen, g.api, [0, 0, 0, i])
      expect(r.ok).toBe(false)
      if (!r.ok) left.push(r.attemptsLeft)
    }
    expect(left).toEqual([4, 3, 2, 1, 0])
    await expect(unlock(stolen, g.api, [0, 0, 1, 0])).rejects.toBeInstanceOf(GuardLocked)
  })

  it('without the guard, the phone storage does not allow an offline check of a PIN guess', async () => {
    // The old (v2) design: Argon2id(PIN, phone secret) could be tested offline against the
    // stored public key. Now the Argon2 password is the guard's OPRF output, so the same
    // computation with the PIN gives an unrelated key.
    const kv = memoryKV()
    const g = inProcessGuard()
    const { enrolment } = await enrol(kv, g.api, [...PIN])
    const salt = Uint8Array.from(Buffer.from(enrolment.phoneSecret, 'base64'))
    const { deriveKeyPair } = await import('../src/keys')
    const offline = await deriveKeyPair(new TextEncoder().encode('2580'), salt)
    expect(Buffer.from(offline.publicKey).toString('hex')).not.toBe(enrolment.publicKey)
    void argon2id
  })

  it('a correct PIN resets the guard budget', async () => {
    const g = inProcessGuard()
    const { enrolment } = await enrol(memoryKV(), g.api, [...PIN])
    for (let i = 0; i < 4; i++) await unlock(enrolment, g.api, [9, 9, 9, i])
    expect((await unlock(enrolment, g.api, [...PIN])).ok).toBe(true)
    const r = await unlock(enrolment, g.api, [9, 9, 9, 9])
    expect(!r.ok && r.attemptsLeft).toBe(4)
  })

  it('refuses a record made with other KDF settings', async () => {
    const g = inProcessGuard()
    const { enrolment } = await enrol(memoryKV(), g.api, [1, 2, 3, 4])
    await expect(unlock({ ...enrolment, kdf: { ...enrolment.kdf, iterations: 1 } }, g.api, [1, 2, 3, 4])).rejects.toThrow(/other key settings/)
  })
})

describe('mirrorKV', () => {
  it('writes to every store and reads from the first that has a value', async () => {
    const a = memoryKV()
    const b = memoryKV()
    const kv = mirrorKV(a, b)
    await kv.set('k', 'v')
    expect(await a.get('k')).toBe('v')
    expect(await b.get('k')).toBe('v')
    expect(await mirrorKV(memoryKV(), b).get('k')).toBe('v')
  })

  it('tolerates one failing store but not all', async () => {
    const broken: KV = { get: async () => { throw new Error('x') }, set: async () => { throw new Error('x') } }
    const ok = memoryKV()
    await mirrorKV(broken, ok).set('k', 'v')
    expect(await mirrorKV(broken, ok).get('k')).toBe('v')
    await expect(mirrorKV(broken).set('k', 'v')).rejects.toThrow()
  })
})

describe('guard record loss', () => {
  it('a correct PIN re-binds the wallet key if the guard lost its record', async () => {
    const g = inProcessGuard()
    const { enrolment } = await enrol(memoryKV(), g.api, [...PIN])
    // Simulate a lost record: a fresh guard with the same master seed (same OPRF key), empty table.
    const fresh = inProcessGuard()
    const r = await unlock(enrolment, fresh.api, [...PIN])
    expect(r.ok && r.confirmed).toBe(true)
    expect(fresh.store.dump()[0].walletPub).toBe(enrolment.publicKey)
  })
})
