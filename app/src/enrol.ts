// Enrolment and unlock, with the PIN guard in the loop:
//   y    = VOPRF(guard key, walletId | PIN)          (one guard attempt; guard never sees the PIN)
//   seed = Argon2id(y, salt = phone secret)
//   key  = Ed25519(seed)
// A copy of the phone's storage is useless without the guard, and the guard allows
// only GUARD_MAX_UNCONFIRMED evaluations until the wallet key proves a correct PIN.
import { sign } from '@ton/crypto'
import { confirmMessage, enrolMessage } from '@private-eye/shared'
import { checkDigits, constantTimeEqual, deriveKeyPair, KDF, newPhoneSecret, walletAddress, wipe } from './keys'
import { oprf, toHex, type GuardApi } from './guard'
import { b64, hex, saveEnrolment, type Enrolment, type KV } from './storage'

const signHex = (msg: Uint8Array, secretKey: Buffer) => toHex(sign(Buffer.from(msg), secretKey))

/** Create the phone secret and wallet id, run one guarded derivation, bind the key at the guard. */
export async function enrol(kv: KV, guard: GuardApi, digits: number[]): Promise<{ enrolment: Enrolment; ms: number }> {
  checkDigits(digits)
  const walletId = toHex(crypto.getRandomValues(new Uint8Array(16)))
  const guardPub = await guard.pubkey(walletId)
  const phoneSecret = newPhoneSecret()
  const t0 = performance.now()
  const { y } = await oprf(guard, walletId, guardPub, digits)
  let kp
  try {
    kp = await deriveKeyPair(y, phoneSecret)
  } finally {
    y.fill(0)
  }
  const ms = Math.round(performance.now() - t0)
  try {
    const publicKey = hex.enc(kp.publicKey)
    await guard.enrol(walletId, publicKey, signHex(enrolMessage(walletId, publicKey), kp.secretKey))
    const enrolment: Enrolment = {
      v: 3,
      kdf: { ...KDF },
      walletId,
      guardPub,
      phoneSecret: b64.enc(phoneSecret),
      publicKey,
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

/**
 * One guarded PIN attempt. On a match, proves it to the guard (resets its budget) and returns
 * the key pair for immediate use; the caller must wipe() it. On a mismatch, returns how many
 * guard attempts are left.
 */
export async function unlock(e: Enrolment, guard: GuardApi, digits: number[]) {
  const k = e.kdf
  if (e.v !== 3 || k.version !== KDF.version || k.memoryKiB !== KDF.memoryKiB || k.iterations !== KDF.iterations || k.parallelism !== KDF.parallelism)
    throw new Error('Wallet was set up with other key settings. Reset it on the phone.')
  checkDigits(digits)
  const secret = b64.dec(e.phoneSecret)
  const t0 = performance.now()
  try {
    const { y, epoch, attemptsLeft } = await oprf(guard, e.walletId, e.guardPub, digits)
    let kp
    try {
      kp = await deriveKeyPair(y, secret)
    } finally {
      y.fill(0)
    }
    const ms = Math.round(performance.now() - t0)
    if (!constantTimeEqual(kp.publicKey, hex.dec(e.publicKey))) {
      wipe(kp)
      return { ok: false as const, ms, attemptsLeft }
    }
    // Prove the correct PIN so the guard resets the budget. Not fatal if it fails:
    // the PIN is right; the guard's counter just stays where it is.
    const confirmed = await guard
      .confirm(e.walletId, epoch, signHex(confirmMessage(e.walletId, epoch), kp.secretKey))
      .then(
        () => true,
        // If the guard lost this wallet's record, bind the key again (proves possession).
        err =>
          /not enrolled/.test((err as Error).message)
            ? guard.enrol(e.walletId, e.publicKey, signHex(enrolMessage(e.walletId, e.publicKey), kp.secretKey)).then(() => true, () => false)
            : false,
      )
    return { ok: true as const, keyPair: kp, ms, confirmed }
  } finally {
    secret.fill(0)
  }
}
