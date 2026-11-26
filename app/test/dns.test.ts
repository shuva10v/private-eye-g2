import { describe, expect, it } from 'vitest'
import { verifyRecipient, type Resolver } from '../src/dns'
import { prepare, PayError } from '../src/pay'
import { memoryKV } from '../src/storage'

const VOVA = '0:95e3c69c2f6c0adf2ae06e1b86f096db563e0214b1f9e532dcb7580ab2d10eeb'
const EVE = '0:' + 'ee'.repeat(32)
const chain: Resolver = async n => ({ 'g2-glasses-demo.ton': VOVA } as Record<string, string>)[n] ?? null

describe('verifyRecipient (what you sign is what you see)', () => {
  it('accepts when the server address matches the app’s own resolution', async () => {
    const a = await verifyRecipient('g2-glasses-demo.ton', VOVA, chain)
    expect(a.toRawString()).toBe(VOVA)
  })
  it('refuses when the server lies about the address', async () => {
    await expect(verifyRecipient('g2-glasses-demo.ton', EVE, chain)).rejects.toThrow('Address mismatch')
  })
  it('refuses names that do not resolve', async () => {
    await expect(verifyRecipient('nobody.ton', VOVA, chain)).rejects.toThrow('does not resolve')
  })
  it('for a raw/friendly address the intent address must be that same address', async () => {
    const friendly = '0QD9IzZvb59a4-luDvzMpIeg4hwwIPevM3fcnykNbmyREx7z'
    const raw = '0:fd23366f6f9f5ae3e96e0efccca487a0e21c3020f7af3377dc9f290d6e6c9113'
    await expect(verifyRecipient(friendly, raw, chain)).resolves.toBeTruthy()
    await expect(verifyRecipient(friendly, EVE, chain)).rejects.toThrow('Address mismatch')
  })
  it('compares addresses, not strings (case and format do not matter)', async () => {
    await expect(verifyRecipient('g2-glasses-demo.ton', VOVA.toUpperCase().replace('0X', '0x'), chain)).resolves.toBeTruthy()
  })
  it('a lying server is refused before any balance lookup or PIN prompt', async () => {
    const { vi } = await import('vitest')
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const intent = { id: 'i', name: 'g2-glasses-demo.ton', address: EVE, amountNano: '1', nonce: 'n', expiresAt: Date.now() + 60_000 }
    const e = { v: 1, kdf: {}, phoneSecret: '', publicKey: '', address: '0QB5t8j6F2b1OfgAlNYjDqj4yjMGyKpT6Mz6hhMBNS2XmrqR', createdAt: 0 } as never
    await expect(prepare(memoryKV(), e, intent, chain)).rejects.toThrow(PayError)
    await expect(prepare(memoryKV(), e, intent, chain)).rejects.toThrow('Address mismatch')
    expect(fetchSpy).not.toHaveBeenCalled()
    fetchSpy.mockRestore()
  })
})
