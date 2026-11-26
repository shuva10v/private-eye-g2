// PIN + phone secret -> Argon2id seed -> Ed25519 key pair -> wallet v5r1 (testnet).
//
// Rules: never log, store or send the PIN, the seed or the secret key. Callers get
// the key pair, use it, then call wipe(). Only the public key and address are kept.
import './polyfill'
import { argon2id } from 'hash-wasm'
import { keyPairFromSeed, type KeyPair } from '@ton/crypto'
import { WalletContractV5R1 } from '@ton/ton'

/**
 * Argon2id cost: 128 MiB, 4 passes, 1 lane. About 0.3 s on an Apple M3 (Node and the
 * simulator WebView); measured numbers are in the README. Changing any of these changes
 * every wallet address, so they are stored with the enrolment record and checked.
 */
export const KDF = { version: 2, memoryKiB: 128 * 1024, iterations: 4, parallelism: 1 } as const

/** -3 is the TON testnet global id. It is part of the wallet id and thus of the address. */
export const TESTNET_GLOBAL_ID = -3

export const PHONE_SECRET_BYTES = 32

export function newPhoneSecret(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(PHONE_SECRET_BYTES))
}

/** Argon2id(PIN, salt = phone secret) -> 32-byte seed. Wipes its own copy of the PIN. */
export async function deriveSeed(digits: readonly number[], phoneSecret: Uint8Array): Promise<Uint8Array> {
  if (phoneSecret.length !== PHONE_SECRET_BYTES) throw new Error('bad phone secret')
  if (digits.length < 4 || digits.some(d => !Number.isInteger(d) || d < 0 || d > 9)) throw new Error('bad PIN')
  // Bytes, not a string: a Uint8Array can be wiped, a JS string cannot.
  const password = Uint8Array.from(digits, d => 0x30 + d)
  try {
    return await argon2id({
      password,
      salt: phoneSecret,
      parallelism: KDF.parallelism,
      iterations: KDF.iterations,
      memorySize: KDF.memoryKiB,
      hashLength: 32,
      outputType: 'binary',
    })
  } finally {
    password.fill(0)
  }
}

export async function deriveKeyPair(digits: readonly number[], phoneSecret: Uint8Array): Promise<KeyPair> {
  const seed = await deriveSeed(digits, phoneSecret)
  // Buffer.from(Uint8Array) copies; keep a handle on the copy so it can be wiped too.
  const seedBuf = Buffer.from(seed)
  try {
    return keyPairFromSeed(seedBuf)
  } finally {
    seed.fill(0)
    seedBuf.fill(0)
  }
}

/** Best effort: overwrite key material we hold. (JS gives no guarantee about copies.) */
export function wipe(kp: KeyPair): void {
  kp.secretKey.fill(0)
}

export function testnetWallet(publicKey: Uint8Array): WalletContractV5R1 {
  return WalletContractV5R1.create({
    publicKey: Buffer.from(publicKey),
    walletId: {
      networkGlobalId: TESTNET_GLOBAL_ID,
      context: { walletVersion: 'v5r1', workchain: 0, subwalletNumber: 0 },
    },
  })
}

/** User-facing form of a wallet address: testnet-only, non-bounceable (0Q...). */
export function walletAddress(publicKey: Uint8Array): string {
  return testnetWallet(publicKey).address.toString({ testOnly: true, bounceable: false, urlSafe: true })
}

export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let x = 0
  for (let i = 0; i < a.length; i++) x |= a[i] ^ b[i]
  return x === 0
}
