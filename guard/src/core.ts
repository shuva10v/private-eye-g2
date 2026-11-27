// The PIN guard. Evaluates the VOPRF on blinded PINs and enforces an attempt budget that
// only a valid wallet signature can reset. Holds no PIN and no wallet key.
import { ristretto255_oprf } from '@noble/curves/ed25519.js'
import { ed25519 } from '@noble/curves/ed25519.js'
import {
  confirmMessage, enrolMessage, GUARD_MAX_UNCONFIRMED, isHex, isWalletId, keyInfo, lockDuration,
  type GuardEvaluateResponse,
} from '@private-eye/shared'

export interface GuardRecord {
  walletId: string
  walletPub?: string // hex Ed25519; set once at enrolment
  unconfirmed: number // evaluations since the last proven success
  epoch: number // bumped on every success; binds confirm signatures
  locks: number
  lockedUntil: number // unix ms
  version: number // optimistic concurrency
  ttl?: number // unix seconds; only on records that never finished enrolment
}

/** Storage with compare-and-set. put() must fail if the stored version != expected. */
export interface GuardStore {
  get(walletId: string): Promise<GuardRecord | null>
  /** expected = null means "must not exist yet". Returns false on conflict. */
  put(rec: GuardRecord, expected: number | null): Promise<boolean>
}

export class GuardError extends Error {
  constructor(public status: number, message: string, public extra: Record<string, unknown> = {}) {
    super(message)
  }
}

const hexToBytes = (h: string) => Uint8Array.from(Buffer.from(h, 'hex'))
const toHex = (b: Uint8Array) => Buffer.from(b).toString('hex')
const UNENROLLED_TTL_S = 24 * 3600

export class Guard {
  constructor(private store: GuardStore, private masterSeed: Uint8Array, private now: () => number = Date.now) {
    if (masterSeed.length < 32) throw new Error('OPRF master seed must be at least 32 bytes')
  }

  private keys(walletId: string) {
    return ristretto255_oprf.voprf.deriveKeyPair(this.masterSeed, keyInfo(walletId))
  }

  /** The wallet's VOPRF public key. The app pins it at enrolment. */
  publicKey(walletId: string): string {
    if (!isWalletId(walletId)) throw new GuardError(400, 'bad walletId')
    return toHex(this.keys(walletId).publicKey)
  }

  /** Read-modify-write with retries on concurrent updates. */
  private async update<T>(walletId: string, fn: (r: GuardRecord | null) => { rec: GuardRecord; result: T }): Promise<T> {
    for (let i = 0; i < 8; i++) {
      const cur = await this.store.get(walletId)
      const { rec, result } = fn(cur)
      if (await this.store.put({ ...rec, version: (cur?.version ?? 0) + 1 }, cur ? cur.version : null)) return result
    }
    throw new GuardError(503, 'busy, try again')
  }

  /**
   * Spend one attempt and evaluate. The attempt is recorded before the evaluation is
   * computed, so no failure path yields a free guess.
   */
  async evaluate(walletId: string, blindedHex: string): Promise<GuardEvaluateResponse> {
    if (!isWalletId(walletId)) throw new GuardError(400, 'bad walletId')
    if (!isHex(blindedHex, 32)) throw new GuardError(400, 'bad blinded element')
    const now = this.now()
    const epoch = await this.update(walletId, cur => {
      const r: GuardRecord = cur ?? {
        walletId, unconfirmed: 0, epoch: 0, locks: 0, lockedUntil: 0, version: 0,
        ttl: Math.floor(now / 1000) + UNENROLLED_TTL_S,
      }
      if (r.lockedUntil > now) throw new GuardError(423, 'locked', { retryAfterMs: r.lockedUntil - now })
      const unconfirmed = (r.unconfirmed >= GUARD_MAX_UNCONFIRMED ? 0 : r.unconfirmed) + 1 // a served lock starts a new budget
      const lockNow = unconfirmed >= GUARD_MAX_UNCONFIRMED
      return {
        rec: {
          ...r,
          unconfirmed,
          locks: lockNow ? r.locks + 1 : r.locks,
          lockedUntil: lockNow ? now + lockDuration(r.locks) : r.lockedUntil,
        },
        result: { epoch: r.epoch, attemptsLeft: GUARD_MAX_UNCONFIRMED - unconfirmed },
      }
    })
    const k = this.keys(walletId)
    let out
    try {
      out = ristretto255_oprf.voprf.blindEvaluate(k.secretKey, k.publicKey, hexToBytes(blindedHex))
    } catch {
      throw new GuardError(400, 'invalid blinded element') // the attempt stays spent
    }
    return { evaluated: toHex(out.evaluated), proof: toHex(out.proof), epoch: epoch.epoch, attemptsLeft: epoch.attemptsLeft }
  }

  /** Bind the wallet public key, once. Requires an evaluation first and a signature by that key. */
  async enrol(walletId: string, walletPub: string, sigHex: string): Promise<void> {
    if (!isWalletId(walletId) || !isHex(walletPub, 32) || !isHex(sigHex, 64)) throw new GuardError(400, 'bad request')
    if (!verify(sigHex, enrolMessage(walletId, walletPub), walletPub)) throw new GuardError(403, 'bad signature')
    await this.update(walletId, cur => {
      if (!cur) throw new GuardError(409, 'evaluate first')
      if (cur.walletPub) throw new GuardError(409, 'already enrolled')
      const { ttl: _drop, ...rest } = cur
      return { rec: { ...rest, walletPub, unconfirmed: 0, locks: 0, lockedUntil: 0, epoch: cur.epoch + 1 }, result: null }
    })
  }

  /** Proof that the PIN was right: resets the attempt budget and any lock. */
  async confirm(walletId: string, epoch: number, sigHex: string): Promise<void> {
    if (!isWalletId(walletId) || !Number.isSafeInteger(epoch) || !isHex(sigHex, 64)) throw new GuardError(400, 'bad request')
    await this.update(walletId, cur => {
      if (!cur?.walletPub) throw new GuardError(404, 'not enrolled')
      if (cur.epoch !== epoch) throw new GuardError(409, 'stale epoch')
      if (!verify(sigHex, confirmMessage(walletId, epoch), cur.walletPub)) throw new GuardError(403, 'bad signature')
      return { rec: { ...cur, unconfirmed: 0, locks: 0, lockedUntil: 0, epoch: cur.epoch + 1 }, result: null }
    })
  }
}

function verify(sigHex: string, msg: Uint8Array, pubHex: string): boolean {
  try {
    return ed25519.verify(hexToBytes(sigHex), msg, hexToBytes(pubHex))
  } catch {
    return false
  }
}

export function memoryStore(): GuardStore & { dump(): GuardRecord[] } {
  const m = new Map<string, GuardRecord>()
  return {
    async get(id) {
      const r = m.get(id)
      return r ? { ...r } : null
    },
    async put(rec, expected) {
      const cur = m.get(rec.walletId)
      if (expected === null ? cur !== undefined : cur?.version !== expected) return false
      m.set(rec.walletId, { ...rec })
      return true
    },
    dump: () => [...m.values()],
  }
}
