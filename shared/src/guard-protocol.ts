// PIN guard protocol (VOPRF over ristretto255, RFC 9497). Shared by the app and the guard
// so the exact bytes that get signed are defined in one place.
//
// The app sends only a blinded point derived from the PIN; the guard never learns the PIN.
// Each evaluation costs one attempt; a signature with the wallet key proves the PIN was
// right and resets the count.

export const GUARD_MAX_UNCONFIRMED = 5
/** Cool-down after each lock: 1 h, 4 h, then 24 h for every further lock. */
export const GUARD_LOCK_SCHEDULE_MS = [3_600_000, 4 * 3_600_000, 24 * 3_600_000]
export const lockDuration = (locks: number) => GUARD_LOCK_SCHEDULE_MS[Math.min(locks, GUARD_LOCK_SCHEDULE_MS.length - 1)]

const enc = new TextEncoder()

/** walletId: 32 lowercase hex chars (128 random bits made by the app at enrolment). */
export const isWalletId = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f]{32}$/.test(s)
export const isHex = (s: unknown, bytes: number): s is string => typeof s === 'string' && new RegExp(`^[0-9a-f]{${bytes * 2}}$`).test(s)

/** Per-wallet VOPRF key info (the guard derives the key from its master seed and this). */
export const keyInfo = (walletId: string) => enc.encode(`pinwheel-guard-v1|${walletId}`)

/** OPRF input: domain, wallet and the PIN digits. Built and wiped by the app only. */
export function oprfInput(walletId: string, digits: readonly number[]): Uint8Array {
  const prefix = enc.encode(`pinwheel-pin-v1|${walletId}|`)
  const out = new Uint8Array(prefix.length + digits.length)
  out.set(prefix)
  digits.forEach((d, i) => (out[prefix.length + i] = 0x30 + d))
  return out
}

// Messages signed with the wallet's Ed25519 key. They start with an ASCII label and are
// longer than 32 bytes, so they can never be mistaken for a TON cell hash (what wallets sign).
export const confirmMessage = (walletId: string, epoch: number) => enc.encode(`pinwheel-guard-confirm-v1|${walletId}|${epoch}`)
export const enrolMessage = (walletId: string, walletPub: string) => enc.encode(`pinwheel-guard-enrol-v1|${walletId}|${walletPub}`)

export type GuardEvaluateResponse = { evaluated: string; proof: string; epoch: number; attemptsLeft: number }
export type GuardLocked = { error: 'locked'; retryAfterMs: number }
