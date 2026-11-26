// Server state: pairing codes, paired devices, intents. Persisted to a JSON file.
// Holds no PIN, phone secret, private key or gesture data: the app never sends them.
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Intent } from '@pinwheel/shared'

export const PAIR_CODE_TTL_MS = 10 * 60_000
export const INTENT_TTL_MS = 5 * 60_000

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

interface State {
  devices: Device[]
  intents: IntentRecord[]
}

export const hashToken = (t: string) => createHash('sha256').update(t).digest('hex')

export class Store {
  private codes = new Map<string, { chatId: number; expiresAt: number }>() // memory only
  private state: State = { devices: [], intents: [] }

  constructor(private file: string | null, private now: () => number = Date.now) {
    if (file && existsSync(file)) this.state = JSON.parse(readFileSync(file, 'utf8'))
  }

  private save() {
    if (!this.file) return
    mkdirSync(dirname(this.file), { recursive: true })
    writeFileSync(`${this.file}.tmp`, JSON.stringify(this.state, null, 1))
    renameSync(`${this.file}.tmp`, this.file)
  }

  // ---- pairing -------------------------------------------------------------

  newPairCode(chatId: number): string {
    for (const [c, v] of this.codes) if (v.chatId === chatId || v.expiresAt < this.now()) this.codes.delete(c)
    let code: string
    do code = String(randomInt(0, 1_000_000)).padStart(6, '0')
    while (this.codes.has(code))
    this.codes.set(code, { chatId, expiresAt: this.now() + PAIR_CODE_TTL_MS })
    return code
  }

  /** Redeem a code. Returns the device token (shown once) or null. One device per chat. */
  pair(code: string, address: string, publicKey: string): { token: string; device: Device } | null {
    const c = this.codes.get(code)
    if (!c || c.expiresAt < this.now()) return null
    this.codes.delete(code)
    const token = randomBytes(32).toString('base64url')
    const device: Device = { id: randomUUID(), tokenHash: hashToken(token), chatId: c.chatId, address, publicKey, pairedAt: this.now() }
    // Re-pairing replaces the old device and cancels its open intents.
    for (const old of this.state.devices.filter(d => d.chatId === c.chatId)) this.cancelOpen(old.id)
    this.state.devices = this.state.devices.filter(d => d.chatId !== c.chatId).concat(device)
    this.save()
    return { token, device }
  }

  deviceByToken(token: string): Device | null {
    const h = hashToken(token)
    return this.state.devices.find(d => d.tokenHash === h) ?? null
  }

  deviceByChat(chatId: number): Device | null {
    return this.state.devices.find(d => d.chatId === chatId) ?? null
  }

  unpair(deviceId: string): void {
    this.cancelOpen(deviceId)
    this.state.devices = this.state.devices.filter(d => d.id !== deviceId)
    this.save()
  }

  // ---- intents ---------------------------------------------------------------

  /** Create an intent for the chat's device. Any older open intent is cancelled (returned). */
  createIntent(device: Device, fields: Pick<Intent, 'name' | 'address' | 'amountNano' | 'comment'>) {
    const replaced = this.cancelOpen(device.id)
    const intent: Intent = {
      id: randomUUID(),
      ...fields,
      nonce: randomBytes(16).toString('base64url'),
      expiresAt: this.now() + INTENT_TTL_MS,
    }
    this.state.intents.push({ intent, deviceId: device.id, chatId: device.chatId, status: 'pending', createdAt: this.now() })
    this.state.intents = this.state.intents.slice(-500)
    this.save()
    return { intent, replaced }
  }

  private expire() {
    let changed = false
    for (const r of this.state.intents)
      if ((r.status === 'pending' || r.status === 'delivered') && r.intent.expiresAt <= this.now()) {
        r.status = 'expired'
        changed = true
      }
    if (changed) this.save()
  }

  /** The open intent for a device, if any. Marks it delivered. */
  openIntent(deviceId: string): Intent | null {
    this.expire()
    const r = this.state.intents.find(r => r.deviceId === deviceId && (r.status === 'pending' || r.status === 'delivered'))
    if (!r) return null
    if (r.status === 'pending') {
      r.status = 'delivered'
      this.save()
    }
    return r.intent
  }

  record(id: string): IntentRecord | null {
    return this.state.intents.find(r => r.intent.id === id) ?? null
  }

  /** Close an open intent with a final status. Only the owning device may do this, once. */
  close(deviceId: string, id: string, status: Exclude<IntentStatus, 'pending' | 'delivered'>, txHash?: string): IntentRecord | null {
    const r = this.record(id)
    if (!r || r.deviceId !== deviceId) return null
    // The chain is the truth: a transfer the device saw confirmed may close an intent that was
    // meanwhile cancelled or expired. Other outcomes only close an intent that is still open.
    const closable: IntentStatus[] = status === 'sent' ? ['pending', 'delivered', 'expired', 'cancelled'] : ['pending', 'delivered', 'expired']
    if (!closable.includes(r.status)) return null
    r.status = status
    if (txHash) r.txHash = txHash
    this.save()
    return r
  }

  cancelOpen(deviceId: string): IntentRecord[] {
    const open = this.state.intents.filter(r => r.deviceId === deviceId && (r.status === 'pending' || r.status === 'delivered'))
    for (const r of open) r.status = 'cancelled'
    if (open.length) this.save()
    return open
  }
}
