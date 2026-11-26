import { describe, expect, it } from 'vitest'
import { enrol, unlock } from '../src/enrol'
import { deriveKeyPair } from '../src/keys'
import { b64, loadEnrolment, memoryKV, mirrorKV, type KV } from '../src/storage'

describe('enrolment', () => {
  it('stores only the phone secret, public key and address, and unlocks with the same PIN', async () => {
    const kv = memoryKV()
    const { enrolment } = await enrol(kv, [2, 5, 8, 0])
    const stored = (await kv.get('pinwheel.enrolment.kdf2'))!
    expect(Object.keys(JSON.parse(stored)).sort()).toEqual(['address', 'createdAt', 'kdf', 'phoneSecret', 'publicKey', 'v'])

    // The private key must not be in storage in any common encoding.
    const kp = await deriveKeyPair([2, 5, 8, 0], b64.dec(enrolment.phoneSecret))
    for (const enc of ['hex', 'base64'] as const) {
      expect(stored).not.toContain(Buffer.from(kp.secretKey.subarray(0, 32)).toString(enc))
    }
    expect(stored).not.toContain('2580')

    const loaded = (await loadEnrolment(kv))!
    const ok = await unlock(loaded, [2, 5, 8, 0])
    expect(ok.ok).toBe(true)
    const bad = await unlock(loaded, [2, 5, 8, 1])
    expect(bad.ok).toBe(false)
  })

  it('refuses to unlock a record made with other KDF settings', async () => {
    const kv = memoryKV()
    const { enrolment } = await enrol(kv, [1, 2, 3, 4])
    await expect(unlock({ ...enrolment, kdf: { ...enrolment.kdf, iterations: 1 } }, [1, 2, 3, 4])).rejects.toThrow(/other key settings/)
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
    const lost = mirrorKV(memoryKV(), b) // e.g. SDK storage wiped by a simulator restart
    expect(await lost.get('k')).toBe('v')
  })

  it('tolerates one failing store but not all', async () => {
    const broken: KV = { get: async () => { throw new Error('x') }, set: async () => { throw new Error('x') } }
    const ok = memoryKV()
    await mirrorKV(broken, ok).set('k', 'v')
    expect(await mirrorKV(broken, ok).get('k')).toBe('v')
    await expect(mirrorKV(broken).set('k', 'v')).rejects.toThrow()
  })
})
