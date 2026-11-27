// Server state: pairing codes, paired devices, intents. Holds no PIN, phone secret,
// private key or gesture data: the app never sends them.
//
// Keys:  code#<8 digits> -> {chatId, expiresAt}          (TTL)
//        pairfails#<min> -> number                         (TTL; global wrong-code counter)
//        device#<id>     -> Device
//        token#<sha256>  -> {deviceId}
//        chat#<chatId>   -> {deviceId}
//        intent#<id>     -> IntentRecord                  (TTL, 7 days)
//        open#<deviceId> -> {intentId}                    (the one open intent)
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto'
import { PAIR_CODE_DIGITS, PAIR_FAILS_PER_MIN, type Intent } from '@private-eye/shared'
import type { CasKV } from './kv'

export const PAIR_CODE_TTL_MS = 10 * 60_000
export const INTENT_TTL_MS = 5 * 60_000
const INTENT_KEEP_S = 7 * 24 * 3600

export interface Device {
  id: string
  tokenHash: string
  chatId: number
  address: string
  publicKey: string
  pairedAt: number
}

export type IntentStatus = 'pending' | 'delivered' | 'sent' | 'failed' | 'rejected' | 'cancelled' | 'expired'

export interface IntentRecord {
  intent: Intent
  deviceId: string
  chatId: number
  status: IntentStatus
  createdAt: number
  txHash?: string
}

export const hashToken = (t: string) => createHash('sha256').update(t).digest('hex')
const OPEN: IntentStatus[] = ['pending', 'delivered']

export class Store {
  constructor(private kv: CasKV, private now: () => number = Date.now) {}

  private ttl(ms: number) {
    return Math.floor((this.now() + ms) / 1000)
  }

  /** Read-modify-write one key with retries. fn returns the new value, or undefined to skip. */
  private async mutate<T>(key: string, fn: (cur: T | null) => T | undefined, ttl?: number): Promise<T | null> {
    for (let i = 0; i < 8; i++) {
      const cur = await this.kv.get<T>(key)
      const next = fn(cur ? cur.value : null)
      if (next === undefined) return cur ? cur.value : null
      if (await this.kv.put(key, next, cur ? cur.version : null, ttl)) return next
    }
    throw new Error('storage busy')
  }

  // ---- pairing -------------------------------------------------------------

  async newPairCode(chatId: number): Promise<string> {
    for (;;) {
      const code = String(randomInt(0, 10 ** PAIR_CODE_DIGITS)).padStart(PAIR_CODE_DIGITS, '0')
      if (await this.kv.put(`code#${code}`, { chatId, expiresAt: this.now() + PAIR_CODE_TTL_MS }, null, this.ttl(PAIR_CODE_TTL_MS)))
        return code
    }
  }

  /**
   * Wrong pairing codes are counted in storage (not in process memory), so the limit holds
   * across all Lambda containers. Returns false when the limit for this minute is reached.
   */
  async pairAttemptAllowed(): Promise<boolean> {
    const n = (await this.kv.get<number>(`pairfails#${Math.floor(this.now() / 60_000)}`))?.value ?? 0
    return n < PAIR_FAILS_PER_MIN
  }

  async recordPairFailure(): Promise<void> {
    const minute = Math.floor(this.now() / 60_000)
    await this.mutate<number>(`pairfails#${minute}`, n => (n ?? 0) + 1, (minute + 2) * 60)
  }

  /** Redeem a code (atomic, single use). Returns the device token (shown once) or null. */
  async pair(code: string, address: string, publicKey: string): Promise<{ token: string; device: Device } | null> {
    const c = await this.kv.del<{ chatId: number; expiresAt: number }>(`code#${code}`)
    if (!c || c.expiresAt < this.now()) return null
    const old = await this.deviceByChat(c.chatId)
    if (old) await this.unpair(old.id) // one device per chat; re-pairing replaces it
    const token = randomBytes(32).toString('base64url')
    const device: Device = { id: randomUUID(), tokenHash: hashToken(token), chatId: c.chatId, address, publicKey, pairedAt: this.now() }
    await this.kv.put(`device#${device.id}`, device, null)
    await this.kv.put(`token#${device.tokenHash}`, { deviceId: device.id }, null)
    await this.mutate(`chat#${c.chatId}`, () => ({ deviceId: device.id }))
    return { token, device }
  }

  async deviceByToken(token: string): Promise<Device | null> {
    const t = await this.kv.get<{ deviceId: string }>(`token#${hashToken(token)}`)
    return t ? ((await this.kv.get<Device>(`device#${t.value.deviceId}`))?.value ?? null) : null
  }

  async deviceByChat(chatId: number): Promise<Device | null> {
    const c = await this.kv.get<{ deviceId: string }>(`chat#${chatId}`)
    return c ? ((await this.kv.get<Device>(`device#${c.value.deviceId}`))?.value ?? null) : null
  }

  async unpair(deviceId: string): Promise<void> {
    await this.cancelOpen(deviceId)
    const d = await this.kv.del<Device>(`device#${deviceId}`)
    if (!d) return
    await this.kv.del(`token#${d.tokenHash}`)
    const c = await this.kv.get<{ deviceId: string }>(`chat#${d.chatId}`)
    if (c?.value.deviceId === deviceId) await this.kv.del(`chat#${d.chatId}`, c.version)
  }

  // ---- intents ---------------------------------------------------------------

  /** Create an intent for the device. Any older open intent is cancelled (returned). */
  async createIntent(device: Device, fields: Pick<Intent, 'name' | 'address' | 'amountNano' | 'comment'>) {
    const replaced = await this.cancelOpen(device.id)
    const intent: Intent = { id: randomUUID(), ...fields, nonce: randomBytes(16).toString('base64url'), expiresAt: this.now() + INTENT_TTL_MS }
    const rec: IntentRecord = { intent, deviceId: device.id, chatId: device.chatId, status: 'pending', createdAt: this.now() }
    await this.kv.put(`intent#${intent.id}`, rec, null, this.ttl(INTENT_KEEP_S * 1000))
    await this.mutate(`open#${device.id}`, () => ({ intentId: intent.id }))
    return { intent, replaced }
  }

  async record(id: string): Promise<IntentRecord | null> {
    const r = (await this.kv.get<IntentRecord>(`intent#${id}`))?.value ?? null
    if (r && OPEN.includes(r.status) && r.intent.expiresAt <= this.now()) return { ...r, status: 'expired' }
    return r
  }

  private async openRecord(deviceId: string): Promise<IntentRecord | null> {
    const o = await this.kv.get<{ intentId: string }>(`open#${deviceId}`)
    if (!o) return null
    const r = await this.record(o.value.intentId)
    if (!r || !OPEN.includes(r.status)) {
      await this.kv.del(`open#${deviceId}`, o.version)
      return null
    }
    return r
  }

  /** The open intent for a device, if any. Marks it delivered. */
  async openIntent(deviceId: string): Promise<Intent | null> {
    const r = await this.openRecord(deviceId)
    if (!r) return null
    if (r.status === 'pending')
      await this.mutate<IntentRecord>(`intent#${r.intent.id}`, cur => (cur?.status === 'pending' ? { ...cur, status: 'delivered' } : undefined))
    return r.intent
  }

  /** Close an intent with a final status. Only the owning device may do this, once. */
  async close(deviceId: string, id: string, status: Exclude<IntentStatus, 'pending' | 'delivered'>, txHash?: string): Promise<IntentRecord | null> {
    // The chain is the truth: a transfer the device saw confirmed may close an intent that was
    // meanwhile cancelled or expired. Other outcomes only close an intent that is still open.
    const closable: IntentStatus[] = status === 'sent' ? ['pending', 'delivered', 'expired', 'cancelled'] : ['pending', 'delivered', 'expired']
    let closed: IntentRecord | null = null
    await this.mutate<IntentRecord>(`intent#${id}`, cur => {
      closed = null // reset on every attempt: a retry after a lost race must not keep a stale result
      if (!cur || cur.deviceId !== deviceId) return undefined
      const effective = OPEN.includes(cur.status) && cur.intent.expiresAt <= this.now() ? 'expired' : cur.status
      if (!closable.includes(effective)) return undefined
      closed = { ...cur, status, ...(txHash ? { txHash } : {}) }
      return closed
    }, this.ttl(INTENT_KEEP_S * 1000))
    return closed
  }

  async cancelOpen(deviceId: string): Promise<IntentRecord[]> {
    const o = await this.kv.get<{ intentId: string }>(`open#${deviceId}`)
    if (!o) return []
    await this.kv.del(`open#${deviceId}`, o.version)
    let cancelled: IntentRecord | null = null
    await this.mutate<IntentRecord>(`intent#${o.value.intentId}`, cur => {
      cancelled = null // reset on every attempt (see close)
      if (!cur || !OPEN.includes(cur.status)) return undefined
      cancelled = { ...cur, status: 'cancelled' }
      return cancelled
    }, this.ttl(INTENT_KEEP_S * 1000))
    return cancelled ? [cancelled] : []
  }
}
