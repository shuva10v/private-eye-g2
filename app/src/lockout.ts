// Wrong-PIN lockout: after 3 wrong PINs, refuse attempts for a cool-down that doubles
// each time (5 min, 10 min, 20 min...). A correct PIN resets it. This protects against
// someone guessing through the UI, not against extraction of the phone secret.
import type { KV } from './storage'

export const MAX_ATTEMPTS = 3
export const BASE_LOCK_MS = 5 * 60_000

interface State {
  fails: number
  locks: number
  lockedUntil: number
}
const KEY = 'pinwheel.lockout'
const empty: State = { fails: 0, locks: 0, lockedUntil: 0 }

async function read(kv: KV): Promise<State> {
  try {
    return { ...empty, ...JSON.parse((await kv.get(KEY)) || '{}') }
  } catch {
    // An unreadable record must not unlock: treat as locked once.
    return { fails: MAX_ATTEMPTS, locks: 1, lockedUntil: Date.now() + BASE_LOCK_MS }
  }
}

export class Lockout {
  constructor(private kv: KV, private now: () => number = Date.now) {}

  /** ms left on the current lock, or 0 if attempts are allowed. */
  async remainingMs(): Promise<number> {
    return Math.max(0, (await read(this.kv)).lockedUntil - this.now())
  }

  /** Record a wrong PIN. Returns attempts left (0 means just locked) and the lock length. */
  async fail(): Promise<{ left: number; lockedMs: number }> {
    const s = await read(this.kv)
    s.fails++
    let lockedMs = 0
    if (s.fails >= MAX_ATTEMPTS) {
      lockedMs = BASE_LOCK_MS * 2 ** s.locks
      s.locks++
      s.fails = 0
      s.lockedUntil = this.now() + lockedMs
    }
    await this.kv.set(KEY, JSON.stringify(s))
    return { left: lockedMs ? 0 : MAX_ATTEMPTS - s.fails, lockedMs }
  }

  async success(): Promise<void> {
    await this.kv.set(KEY, JSON.stringify(empty))
  }
}
