// Local dev server for the guard (Vite proxies /guard here).
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { Guard, memoryStore, type GuardStore } from './core'
import { masterSeed } from './secret'
import { route } from './routes'

const envFile = new URL('../.env', import.meta.url)
if (existsSync(envFile)) process.loadEnvFile(envFile)
const port = Number(process.env.GUARD_PORT || 8789)
// Memory store persisted to a JSON file so local state survives restarts.
const file = new URL('../data/state.json', import.meta.url)
const mem = memoryStore()
if (existsSync(file)) for (const r of JSON.parse(readFileSync(file, 'utf8'))) await mem.put(r, null)
const store: GuardStore = {
  get: id => mem.get(id),
  async put(rec, expected) {
    const ok = await mem.put(rec, expected)
    if (ok) {
      mkdirSync(new URL('../data/', import.meta.url), { recursive: true })
      writeFileSync(file, JSON.stringify(mem.dump(), null, 1))
    }
    return ok
  },
}
const guard = new Guard(store, await masterSeed())

createServer(async (req, res) => {
  const chunks: Buffer[] = []
  for await (const c of req) chunks.push(c)
  const r = await route(guard, req.method ?? 'GET', new URL(req.url ?? '/', 'http://x').pathname, Buffer.concat(chunks).toString('utf8'))
  console.log(`[guard] ${req.url} -> ${r.status}`)
  res.writeHead(r.status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(r.body))
}).listen(port, '127.0.0.1', () => console.log(`[guard] local on http://127.0.0.1:${port} (state in guard/data/state.json)`))
