// Client for the bot server. Development: same-origin /api, proxied by Vite.
// Deployed: VITE_API_URL = <bot Function URL>/api (see infra/configure-app.mjs).
// Sends only: pairing code, wallet address + public key, intent outcomes, lockout notices.
// Never the PIN, digits, wheel positions, gestures, phone secret or any private key.
import { isIntent, type Intent } from '@private-eye/shared'
import type { KV } from './storage'

const TOKEN_KEY = 'pinwheel.device-token'

export type Outcome = { status: 'sent'; txHash: string } | { status: 'failed' | 'rejected' | 'expired'; reason?: string }

export class Api {
  private token: string | null = null
  constructor(private kv: KV, private base: string = import.meta.env?.VITE_API_URL || '/api') {}

  async load(): Promise<boolean> {
    this.token = (await this.kv.get(TOKEN_KEY)) || null
    return !!this.token
  }
  get paired() {
    return !!this.token
  }

  private async req(path: string, init: { method?: string; body?: unknown } = {}): Promise<Response> {
    const r = await fetch(`${this.base}${path}`, {
      method: init.method ?? (init.body ? 'POST' : 'GET'),
      headers: { 'Content-Type': 'application/json', ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}) },
      body: init.body ? JSON.stringify(init.body) : undefined,
    })
    if (r.status === 401 && this.token) {
      // The server no longer knows this device (unpaired or re-paired elsewhere).
      this.token = null
      await this.kv.set(TOKEN_KEY, '')
    }
    return r
  }

  async pair(code: string, address: string, publicKey: string): Promise<void> {
    const r = await this.req('/pair', { body: { code, address, publicKey } })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`)
    this.token = j.token
    await this.kv.set(TOKEN_KEY, j.token)
  }

  async unpair(): Promise<void> {
    await this.req('/unpair', { method: 'POST' }).catch(() => null)
    this.token = null
    await this.kv.set(TOKEN_KEY, '')
  }

  async nextIntent(): Promise<Intent | null> {
    const r = await this.req('/intent')
    if (r.status !== 200) return null
    const j = await r.json()
    return isIntent(j.intent) ? j.intent : null
  }

  /** Is the intent still open on the server (not cancelled or expired)? */
  async isOpen(id: string): Promise<boolean> {
    const r = await this.req(`/intents/${encodeURIComponent(id)}`)
    if (!r.ok) return false
    const { status } = await r.json()
    return status === 'pending' || status === 'delivered'
  }

  async report(id: string, o: Outcome): Promise<void> {
    await this.req('/result', { body: { id, ...o } }).catch(() => null)
  }

  async lockout(minutes: number): Promise<void> {
    await this.req('/lockout', { body: { minutes } }).catch(() => null)
  }
}
