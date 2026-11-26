// The real guard logic (guard/src/core.ts) behind the app's GuardApi, in-process.
import { Guard, GuardError, memoryStore } from '../../guard/src/core'
import { GuardLocked, GuardUnavailable, type GuardApi } from '../src/guard'

export function inProcessGuard(now: () => number = Date.now) {
  const store = memoryStore()
  const guard = new Guard(store, new Uint8Array(32).fill(3), now)
  const calls: { path: string; body: unknown }[] = []
  const wrap = async <T>(path: string, body: unknown, fn: () => Promise<T> | T): Promise<T> => {
    calls.push({ path, body: JSON.parse(JSON.stringify(body)) })
    try {
      return await fn()
    } catch (e) {
      if (e instanceof GuardError && e.status === 423) throw new GuardLocked(Number(e.extra.retryAfterMs))
      if (e instanceof GuardError) throw new GuardUnavailable(e.message)
      throw e
    }
  }
  const api: GuardApi = {
    pubkey: w => wrap('/pubkey', { walletId: w }, () => guard.publicKey(w)),
    evaluate: (w, b) => wrap('/evaluate', { walletId: w, blinded: b }, () => guard.evaluate(w, b)),
    enrol: (w, p, s) => wrap('/enrol', { walletId: w, walletPub: p, sig: s }, () => guard.enrol(w, p, s)),
    confirm: (w, e, s) => wrap('/confirm', { walletId: w, epoch: e, sig: s }, () => guard.confirm(w, e, s)),
  }
  return { api, store, calls }
}
