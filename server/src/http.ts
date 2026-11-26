// HTTP API for the glasses app (behind Vite's /api proxy in development).
// The app authenticates with the device token it got at pairing.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { Address } from '@ton/core'
import { lockoutText, resultText } from './bot'
import type { Device, Store } from './store'

export interface ApiDeps {
  store: Store
  notify(chatId: number, text: string): Promise<void>
  verifyTransfer(hash: string, from: string, to: string, amountNano: bigint): Promise<boolean>
  explorerTx(hash: string): string
  friendly(raw: string): string
  log?(msg: string): void
}

const MAX_BODY = 4096
const PAIR_FAILS_PER_MIN = 10

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

async function readJson(req: IncomingMessage): Promise<any> {
  let size = 0
  const chunks: Buffer[] = []
  for await (const c of req) {
    size += c.length
    if (size > MAX_BODY) throw new HttpError(413, 'body too large')
    chunks.push(c)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
  } catch {
    throw new HttpError(400, 'bad json')
  }
}

export function createApi(deps: ApiDeps) {
  const { store } = deps
  const log = deps.log ?? (() => {})
  let pairFails: number[] = []

  function auth(req: IncomingMessage): Device {
    const m = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')
    const d = m && store.deviceByToken(m[1])
    if (!d) throw new HttpError(401, 'not paired')
    return d
  }

  async function route(req: IncomingMessage, res: ServerResponse): Promise<[number, unknown?]> {
    const url = new URL(req.url ?? '/', 'http://x')
    const path = url.pathname
    const method = req.method ?? 'GET'

    if (method === 'POST' && path === '/api/pair') {
      const now = Date.now()
      pairFails = pairFails.filter(t => t > now - 60_000)
      if (pairFails.length >= PAIR_FAILS_PER_MIN) throw new HttpError(429, 'too many attempts, wait a minute')
      const { code, address, publicKey } = await readJson(req)
      if (typeof code !== 'string' || !/^\d{6}$/.test(code)) throw new HttpError(400, 'code must be 6 digits')
      if (typeof publicKey !== 'string' || !/^[0-9a-f]{64}$/.test(publicKey)) throw new HttpError(400, 'bad public key')
      let raw: string
      try {
        raw = Address.parse(address).toRawString()
      } catch {
        throw new HttpError(400, 'bad address')
      }
      const r = store.pair(code, raw, publicKey)
      if (!r) {
        pairFails.push(now)
        throw new HttpError(403, 'wrong or expired code')
      }
      log(`paired device ${r.device.id}`)
      await deps.notify(r.device.chatId, `Glasses paired. Wallet ${deps.friendly(raw)}\nNow try: send 0.05 gram to name.ton`)
      return [200, { token: r.token }]
    }

    const device = auth(req)

    if (method === 'GET' && path === '/api/intent') {
      const intent = store.openIntent(device.id)
      return intent ? [200, { intent }] : [204]
    }

    const st = /^\/api\/intents\/([\w-]{1,64})$/.exec(path)
    if (method === 'GET' && st) {
      const r = store.record(st[1])
      if (!r || r.deviceId !== device.id) throw new HttpError(404, 'unknown intent')
      if (r.intent.expiresAt <= Date.now() && (r.status === 'pending' || r.status === 'delivered')) return [200, { status: 'expired' }]
      return [200, { status: r.status }]
    }

    if (method === 'POST' && path === '/api/result') {
      const { id, status, txHash, reason } = await readJson(req)
      if (!['sent', 'failed', 'rejected', 'expired'].includes(status)) throw new HttpError(400, 'bad status')
      if (txHash !== undefined && (typeof txHash !== 'string' || !/^[0-9a-f]{64}$/.test(txHash))) throw new HttpError(400, 'bad tx hash')
      const why = typeof reason === 'string' ? reason.slice(0, 120) : undefined
      const r = store.close(device.id, String(id), status, txHash)
      if (!r) throw new HttpError(409, 'intent not open')
      log(`intent ${r.intent.id} -> ${status}`)
      // Reply now; confirm on chain in the background before telling the user it was sent.
      void (async () => {
        let verified: boolean | null = null
        if (status === 'sent' && txHash)
          verified = await deps.verifyTransfer(txHash, device.address, r.intent.address, BigInt(r.intent.amountNano)).catch(() => false)
        await deps.notify(r.chatId, resultText(r, verified, txHash ? deps.explorerTx(txHash) : null, why))
      })().catch(e => log(`notify failed: ${e}`))
      return [200, { ok: true }]
    }

    if (method === 'POST' && path === '/api/lockout') {
      const { minutes } = await readJson(req)
      const m = Number.isFinite(minutes) ? Math.max(1, Math.min(24 * 60, Math.round(minutes))) : 5
      store.cancelOpen(device.id)
      await deps.notify(device.chatId, lockoutText(m))
      return [200, { ok: true }]
    }

    if (method === 'POST' && path === '/api/unpair') {
      store.unpair(device.id)
      await deps.notify(device.chatId, 'Glasses unpaired.')
      return [200, { ok: true }]
    }

    throw new HttpError(404, 'not found')
  }

  return createServer(async (req, res) => {
    let status = 500
    let body: unknown
    try {
      ;[status, body] = await route(req, res)
    } catch (err) {
      status = err instanceof HttpError ? err.status : 500
      body = { error: err instanceof HttpError ? err.message : 'internal error' }
      if (!(err instanceof HttpError)) log(`error: ${(err as Error).stack}`)
    }
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    res.end(body === undefined ? undefined : JSON.stringify(body))
  })
}
