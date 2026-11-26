// Minimal key-value storage with compare-and-set. The bot's state logic is written once
// against this; memory (tests, local dev) and DynamoDB (Lambda) implement it.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export interface Versioned<T> {
  value: T
  version: number
}

export interface CasKV {
  get<T>(key: string): Promise<Versioned<T> | null>
  /** expected = null: must not exist. Returns false on conflict. ttl in unix seconds (optional). */
  put<T>(key: string, value: T, expected: number | null, ttl?: number): Promise<boolean>
  /** Delete; with `expected`, only if the version matches. Returns the deleted value. */
  del<T>(key: string, expected?: number): Promise<T | null>
}

export function memoryKV(file: string | null = null, now: () => number = Date.now): CasKV {
  type Row = { value: unknown; version: number; ttl?: number }
  let rows = new Map<string, Row>()
  if (file && existsSync(file)) rows = new Map(Object.entries(JSON.parse(readFileSync(file, 'utf8'))))
  const save = () => {
    if (!file) return
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(`${file}.tmp`, JSON.stringify(Object.fromEntries(rows)))
    renameSync(`${file}.tmp`, file)
  }
  const live = (k: string) => {
    const r = rows.get(k)
    if (r?.ttl && r.ttl * 1000 <= now()) {
      rows.delete(k)
      return undefined
    }
    return r
  }
  return {
    async get<T>(k: string) {
      const r = live(k)
      return r ? { value: structuredClone(r.value) as T, version: r.version } : null
    },
    async put(k, value, expected, ttl) {
      const r = live(k)
      if (expected === null ? r !== undefined : r?.version !== expected) return false
      rows.set(k, { value: structuredClone(value), version: (r?.version ?? 0) + 1, ...(ttl ? { ttl } : {}) })
      save()
      return true
    },
    async del<T>(k: string, expected?: number) {
      const r = live(k)
      if (!r || (expected !== undefined && r.version !== expected)) return null
      rows.delete(k)
      save()
      return r.value as T
    },
  }
}
