// Persistent app state. Written to both the Even SDK's key-value storage
// (bridge.setLocalStorage) and the WebView's localStorage; read from the SDK first.
// Why both: in simulator 0.9.5 the SDK storage is lost when the simulator restarts,
// while localStorage survives. On a phone we expect the SDK storage to persist
// (not verified: no hardware). Both live inside the Even app's sandbox.
import './polyfill'
import type { EvenAppBridge } from '@evenrealities/even_hub_sdk'

export interface KV {
  get(key: string): Promise<string | null>
  set(key: string, value: string): Promise<void>
}

export function bridgeKV(bridge: EvenAppBridge): KV {
  return {
    async get(key) {
      const v = await bridge.getLocalStorage(key)
      return v ? v : null
    },
    async set(key, value) {
      if (!(await bridge.setLocalStorage(key, value))) throw new Error(`storage write failed: ${key}`)
    },
  }
}

export function webKV(): KV {
  return {
    get: async k => {
      try {
        return localStorage.getItem(k)
      } catch {
        return null
      }
    },
    set: async (k, v) => localStorage.setItem(k, v),
  }
}

/** Writes go to every store; reads return the first non-empty value. */
export function mirrorKV(...stores: KV[]): KV {
  return {
    async get(k) {
      for (const s of stores) {
        const v = await s.get(k).catch(() => null)
        if (v) return v
      }
      return null
    },
    async set(k, v) {
      // Sequential: the kit advises against concurrent bridge calls.
      let wrote = 0
      for (const s of stores) wrote += await s.set(k, v).then(() => 1, () => 0)
      if (!wrote) throw new Error(`storage write failed: ${k}`)
    },
  }
}

export function memoryKV(): KV {
  const m = new Map<string, string>()
  return { get: async k => m.get(k) ?? null, set: async (k, v) => void m.set(k, v) }
}

/** What we keep after enrolment. Never the PIN, the seed or the private key. */
export interface Enrolment {
  v: 3
  kdf: { version: number; memoryKiB: number; iterations: number; parallelism: number }
  walletId: string // hex, 16 bytes: identifies the wallet at the PIN guard
  guardPub: string // hex: the guard's VOPRF public key for this wallet, pinned at enrolment
  phoneSecret: string // base64, 32 bytes
  publicKey: string // hex, 32 bytes
  address: string // testnet, non-bounceable
  createdAt: number
}

// Includes the KDF version: a wallet made with other KDF settings is a different wallet.
const KEY = 'pinwheel.enrolment.kdf3'

export async function loadEnrolment(kv: KV): Promise<Enrolment | null> {
  const raw = await kv.get(KEY)
  if (!raw) return null
  const e = JSON.parse(raw) as Enrolment
  if (e.v !== 3 || !e.walletId || !e.guardPub || !e.phoneSecret || !e.publicKey || !e.address) throw new Error('corrupt enrolment record')
  return e
}

export async function saveEnrolment(kv: KV, e: Enrolment): Promise<void> {
  await kv.set(KEY, JSON.stringify(e))
}

export async function clearEnrolment(kv: KV): Promise<void> {
  await kv.set(KEY, '')
}

export const b64 = {
  enc: (b: Uint8Array) => Buffer.from(b).toString('base64'),
  dec: (s: string) => new Uint8Array(Buffer.from(s, 'base64')),
}
export const hex = {
  enc: (b: Uint8Array) => Buffer.from(b).toString('hex'),
  dec: (s: string) => new Uint8Array(Buffer.from(s, 'hex')),
}
