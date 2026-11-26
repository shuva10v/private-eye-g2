import { deriveKeyPair, KDF, newPhoneSecret, walletAddress, wipe, constantTimeEqual } from './keys'
import { b64, hex, saveEnrolment, type Enrolment, type KV } from './storage'

/** Create the phone secret, derive the key from the PIN, persist only public data. */
export async function enrol(kv: KV, digits: number[]): Promise<{ enrolment: Enrolment; ms: number }> {
  const phoneSecret = newPhoneSecret()
  const t0 = performance.now()
  const kp = await deriveKeyPair(digits, phoneSecret)
  const ms = Math.round(performance.now() - t0)
  try {
    const enrolment: Enrolment = {
      v: 1,
      kdf: { ...KDF },
      phoneSecret: b64.enc(phoneSecret),
      publicKey: hex.enc(kp.publicKey),
      address: walletAddress(kp.publicKey),
      createdAt: Date.now(),
    }
    await saveEnrolment(kv, enrolment)
    return { enrolment, ms }
  } finally {
    wipe(kp)
    phoneSecret.fill(0)
  }
}

/** Derive from a PIN attempt; return the key pair only if it matches the enrolled public key. */
export async function unlock(e: Enrolment, digits: number[]) {
  const k = e.kdf
  if (k.version !== KDF.version || k.memoryKiB !== KDF.memoryKiB || k.iterations !== KDF.iterations || k.parallelism !== KDF.parallelism)
    throw new Error('Wallet was set up with other key settings. Reset it on the phone.')
  const secret = b64.dec(e.phoneSecret)
  const t0 = performance.now()
  try {
    const kp = await deriveKeyPair(digits, secret)
    const ms = Math.round(performance.now() - t0)
    if (!constantTimeEqual(kp.publicKey, hex.dec(e.publicKey))) {
      wipe(kp)
      return { ok: false as const, ms }
    }
    return { ok: true as const, keyPair: kp, ms }
  } finally {
    secret.fill(0)
  }
}
