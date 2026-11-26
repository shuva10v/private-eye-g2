import { describe, expect, it } from 'vitest'
import { argon2id } from 'hash-wasm'
import { checkDigits, deriveKeyPair, deriveSeed, KDF, newPhoneSecret, walletAddress, wipe } from '../src/keys'

const secret = Uint8Array.from({ length: 32 }, (_, i) => i)
const pw = (s: string) => new TextEncoder().encode(s)

describe('key derivation', () => {
  it('same password and phone secret give the same key and address', async () => {
    const a = await deriveKeyPair(pw('oprf-output-1'), secret)
    const b = await deriveKeyPair(pw('oprf-output-1'), secret)
    expect(Buffer.from(a.publicKey).equals(b.publicKey)).toBe(true)
    expect(walletAddress(a.publicKey)).toBe(walletAddress(b.publicKey))
  })

  it('a different password (i.e. a different PIN) gives a different key', async () => {
    const a = await deriveKeyPair(pw('oprf-output-1'), secret)
    const b = await deriveKeyPair(pw('oprf-output-2'), secret)
    expect(Buffer.from(a.publicKey).equals(b.publicKey)).toBe(false)
  })

  it('a different phone secret gives a different key', async () => {
    const a = await deriveKeyPair(pw('oprf-output-1'), secret)
    const b = await deriveKeyPair(pw('oprf-output-1'), newPhoneSecret())
    expect(Buffer.from(a.publicKey).equals(b.publicKey)).toBe(false)
  })

  it('seed is Argon2id(password, salt = phone secret) with the documented parameters', async () => {
    const seed = await deriveSeed(pw('abcd'), secret)
    const expected = await argon2id({
      password: 'abcd', salt: secret, parallelism: 1, iterations: 4, memorySize: 131072, hashLength: 32, outputType: 'binary',
    })
    expect(Buffer.from(seed).equals(Buffer.from(expected))).toBe(true)
    expect(KDF).toMatchObject({ version: 3, memoryKiB: 131072, iterations: 4, parallelism: 1 })
  })

  it('address is a testnet, non-bounceable W5 address', async () => {
    const kp = await deriveKeyPair(pw('xyzw'), secret)
    expect(walletAddress(kp.publicKey)).toMatch(/^0Q[A-Za-z0-9_-]{46}$/)
  })

  it('wipe zeroes the secret key', async () => {
    const kp = await deriveKeyPair(pw('wipe'), secret)
    wipe(kp)
    expect(kp.secretKey.every(b => b === 0)).toBe(true)
  })

  it('rejects malformed input', async () => {
    expect(() => checkDigits([1, 2, 3])).toThrow('bad PIN')
    expect(() => checkDigits([1, 2, 3, 10])).toThrow('bad PIN')
    await expect(deriveSeed(pw('abcd'), new Uint8Array(16))).rejects.toThrow('bad phone secret')
  })
})
