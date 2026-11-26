import { describe, expect, it } from 'vitest'
import { checkIntent, markUsed, PayError, wasUsed } from '../src/pay'
import { memoryKV } from '../src/storage'

const good = {
  id: 'i1', name: 'test wallet', address: '0QD9IzZvb59a4-luDvzMpIeg4hwwIPevM3fcnykNbmyREx7z',
  amountNano: '50000000', nonce: 'n', expiresAt: Date.now() + 60_000,
}

describe('checkIntent', () => {
  it('accepts a well-formed intent', () => {
    const r = checkIntent(good)
    expect(r.amountNano).toBe(50_000_000n)
  })
  it('rejects expired, malformed, zero-amount and bad-address intents', () => {
    expect(() => checkIntent({ ...good, expiresAt: Date.now() - 1 })).toThrow('expired')
    expect(() => checkIntent({ ...good, amountNano: '0' })).toThrow('Bad amount')
    expect(() => checkIntent({ ...good, amountNano: '-5' })).toThrow('Malformed')
    expect(() => checkIntent({ ...good, amountNano: 5 })).toThrow('Malformed')
    expect(() => checkIntent({ ...good, address: 'vova.ton' })).toThrow('Bad address')
    expect(() => checkIntent({ ...good, comment: 'x'.repeat(200) })).toThrow(PayError)
    expect(() => checkIntent(null)).toThrow('Malformed')
  })
})

describe('single use', () => {
  it('remembers used intent ids', async () => {
    const kv = memoryKV()
    expect(await wasUsed(kv, 'a')).toBe(false)
    await markUsed(kv, 'a')
    expect(await wasUsed(kv, 'a')).toBe(true)
    expect(await wasUsed(kv, 'b')).toBe(false)
  })
})

describe('signAndSend', () => {
  it('refuses a key that does not match the enrolment and never touches the network', async () => {
    const { vi } = await import('vitest')
    const { Address } = await import('@ton/core')
    const { keyPairFromSeed } = await import('@ton/crypto')
    const { enrol } = await import('../src/enrol')
    const { signAndSend } = await import('../src/pay')
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const kv = memoryKV()
    const { inProcessGuard } = await import('./fake-guard')
    const { enrolment } = await enrol(kv, inProcessGuard().api, [2, 5, 8, 0])
    const wrong = keyPairFromSeed(Buffer.alloc(32, 1))
    const p = {
      intent: { ...good, id: 'x' }, label: 'test', to: Address.parse(good.address), amountNano: 1n, amountText: '0.000000001',
      addressTail: 'REx7z', seqno: 0, bounce: false,
    }
    await expect(signAndSend(kv, enrolment, p, wrong)).rejects.toThrow('Key mismatch')
    expect(wrong.secretKey.every(b => b === 0)).toBe(true) // wiped even on failure
    expect(await wasUsed(kv, 'x')).toBe(false)
    expect(fetchSpy).not.toHaveBeenCalled()
    fetchSpy.mockRestore()
  })
})

describe('displayName', () => {
  it('shortens addresses and long names for the lens', async () => {
    const { displayName } = await import('../src/pay')
    expect(displayName('0QD9IzZvb59a4-luDvzMpIeg4hwwIPevM3fcnykNbmyREx7z')).toBe('0QD9...REx7z')
    expect(displayName('0:fd23366f6f9f5ae3e96e0efccca487a0e21c3020f7af3377dc9f290d6e6c9113')).toBe('0QD9...REx7z')
    expect(displayName('vova.ton')).toBe('vova.ton')
    expect(displayName('a'.repeat(40) + '.ton')).toBe('a'.repeat(25) + '...')
  })
})
