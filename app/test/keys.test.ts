import { describe, expect, it } from 'vitest'
import { argon2id } from 'hash-wasm'
import { deriveKeyPair, deriveSeed, KDF, newPhoneSecret, walletAddress, wipe } from '../src/keys'

const secret = Uint8Array.from({ length: 32 }, (_, i) => i)

describe('key derivation', () => {
  it('same PIN and phone secret give the same key and address', async () => {
    const a = await deriveKeyPair([1, 2, 3, 4], secret)
    const b = await deriveKeyPair([1, 2, 3, 4], secret)
    expect(Buffer.from(a.publicKey).equals(b.publicKey)).toBe(true)
    expect(walletAddress(a.publicKey)).toBe(walletAddress(b.publicKey))
  })

  it('a different PIN gives a different key', async () => {
    const a = await deriveKeyPair([1, 2, 3, 4], secret)
    const b = await deriveKeyPair([1, 2, 3, 5], secret)
    expect(Buffer.from(a.publicKey).equals(b.publicKey)).toBe(false)
    expect(walletAddress(a.publicKey)).not.toBe(walletAddress(b.publicKey))
  })

  it('a different phone secret gives a different key for the same PIN', async () => {
    const a = await deriveKeyPair([1, 2, 3, 4], secret)
    const b = await deriveKeyPair([1, 2, 3, 4], newPhoneSecret())
    expect(Buffer.from(a.publicKey).equals(b.publicKey)).toBe(false)
  })

  it('seed is Argon2id(ASCII PIN, salt = phone secret) with the documented parameters', async () => {
    const seed = await deriveSeed([0, 0, 0, 0], secret)
    const expected = await argon2id({
      password: '0000', salt: secret, parallelism: 1, iterations: 4, memorySize: 131072, hashLength: 32, outputType: 'binary',
    })
    expect(Buffer.from(seed).equals(Buffer.from(expected))).toBe(true)
    expect(KDF).toMatchObject({ memoryKiB: 131072, iterations: 4, parallelism: 1 })
  })

  it('address is a testnet, non-bounceable W5 address', async () => {
    const kp = await deriveKeyPair([9, 8, 7, 6], secret)
    expect(walletAddress(kp.publicKey)).toMatch(/^0Q[A-Za-z0-9_-]{46}$/)
  })

  it('wipe zeroes the secret key', async () => {
    const kp = await deriveKeyPair([1, 1, 1, 1], secret)
    wipe(kp)
    expect(kp.secretKey.every(b => b === 0)).toBe(true)
  })

  it('rejects malformed input', async () => {
    await expect(deriveSeed([1, 2, 3], secret)).rejects.toThrow('bad PIN')
    await expect(deriveSeed([1, 2, 3, 10], secret)).rejects.toThrow('bad PIN')
    await expect(deriveSeed([1, 2, 3, 4], new Uint8Array(16))).rejects.toThrow('bad phone secret')
  })
})
