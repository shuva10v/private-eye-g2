// Client for the PIN guard (VOPRF over ristretto255, RFC 9497).
// Sends only a freshly blinded point; the PIN never leaves the app. Verifies the guard's
// proof against the public key pinned at enrolment, so a misbehaving guard shows up as
// a guard error, not as a wrong PIN.
import { ristretto255_oprf } from '@noble/curves/ed25519.js'
import { oprfInput, type GuardEvaluateResponse } from '@private-eye/shared'

export class GuardLocked extends Error {
  constructor(public retryAfterMs: number) {
    super('PIN entry locked by the guard')
  }
}
export class GuardUnavailable extends Error {}

/** The guard's API as seen by the app. HTTP in production, in-process in tests. */
export interface GuardApi {
  pubkey(walletId: string): Promise<string>
  evaluate(walletId: string, blinded: string): Promise<GuardEvaluateResponse>
  enrol(walletId: string, walletPub: string, sig: string): Promise<void>
  confirm(walletId: string, epoch: number, sig: string): Promise<void>
}

const hex = (b: Uint8Array) => Array.from(b, x => x.toString(16).padStart(2, '0')).join('')
const unhex = (h: string) => Uint8Array.from(h.match(/../g) ?? [], x => parseInt(x, 16))

export function httpGuard(base = import.meta.env?.VITE_GUARD_URL || '/guard'): GuardApi {
  async function post(path: string, body: unknown) {
    let r: Response
    try {
      r = await fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    } catch {
      throw new GuardUnavailable('cannot reach the PIN guard')
    }
    const j = await r.json().catch(() => ({}))
    if (r.status === 423) throw new GuardLocked(Number(j.retryAfterMs) || 0)
    if (!r.ok) throw new GuardUnavailable(`PIN guard: ${j.error ?? r.status}`)
    return j
  }
  return {
    pubkey: async walletId => (await post('/pubkey', { walletId })).publicKey,
    evaluate: (walletId, blinded) => post('/evaluate', { walletId, blinded }),
    enrol: async (walletId, walletPub, sig) => void (await post('/enrol', { walletId, walletPub, sig })),
    confirm: async (walletId, epoch, sig) => void (await post('/confirm', { walletId, epoch, sig })),
  }
}

/**
 * One PIN attempt: blind, evaluate (costs one guard attempt), verify the proof, finalize.
 * Returns the 64-byte OPRF output. Wipes its copy of the input.
 */
export async function oprf(guard: GuardApi, walletId: string, guardPub: string, digits: readonly number[]) {
  const input = oprfInput(walletId, digits)
  try {
    const b = ristretto255_oprf.voprf.blind(input)
    const r = await guard.evaluate(walletId, hex(b.blinded))
    let y: Uint8Array
    try {
      y = ristretto255_oprf.voprf.finalize(input, b.blind, unhex(r.evaluated), b.blinded, unhex(guardPub), unhex(r.proof))
    } catch {
      throw new GuardUnavailable('PIN guard proof check failed')
    } finally {
      b.blind.fill(0)
    }
    return { y, epoch: r.epoch, attemptsLeft: r.attemptsLeft }
  } finally {
    input.fill(0)
  }
}

export { hex as toHex }
