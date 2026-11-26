// Transport-independent request handling: used by the local Node server and by Lambda.
// Routes: /api/* for the glasses app (device token auth), /telegram for the bot webhook.
import { Address } from '@ton/core'
import { handleMessage, lockoutText, resultText, type BotDeps } from './bot'
import type { Device, Store } from './store'

export interface Req {
  method: string
  path: string
  headers: Record<string, string | undefined> // lower-case names
  body: string
}
export interface Res {
  status: number
  body?: unknown
}

export interface RouteDeps extends BotDeps {
  store: Store
  notify(chatId: number, text: string): Promise<void>
  verifyTransfer(hash: string, from: string, to: string, amountNano: bigint): Promise<boolean>
  explorerTx(hash: string): string
  /** Telegram webhook secret (X-Telegram-Bot-Api-Secret-Token). Unset = webhook disabled. */
  webhookSecret?: string
  log?(msg: string): void
}

const MAX_BODY = 8192
const PAIR_FAILS_PER_MIN = 10

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

export function createRouter(deps: RouteDeps) {
  const { store } = deps
  const log = deps.log ?? (() => {})
  let pairFails: number[] = [] // per process; on Lambda per warm container

  const json = (req: Req): any => {
    if (req.body.length > MAX_BODY) throw new HttpError(413, 'body too large')
    try {
      return JSON.parse(req.body || '{}')
    } catch {
      throw new HttpError(400, 'bad json')
    }
  }

  async function auth(req: Req): Promise<Device> {
    const m = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')
    const d = m && (await store.deviceByToken(m[1]))
    if (!d) throw new HttpError(401, 'not paired')
    return d
  }

  async function telegram(req: Req): Promise<Res> {
    if (!deps.webhookSecret || req.headers['x-telegram-bot-api-secret-token'] !== deps.webhookSecret) throw new HttpError(403, 'forbidden')
    const m = json(req).message
    if (m?.chat?.type === 'private' && typeof m.text === 'string') {
      log(`message from chat ${m.chat.id}: ${m.text.trim().split(/\s+/)[0].slice(0, 16)}`)
      try {
        await deps.notify(m.chat.id, await handleMessage(deps, m.chat.id, m.text))
      } catch (e) {
        log(`handler: ${(e as Error).message}`)
      }
    }
    return { status: 200, body: { ok: true } } // always 200, or Telegram retries the update
  }

  async function route(req: Req): Promise<Res> {
    const { method, path } = req
    if (method === 'POST' && path === '/telegram') return telegram(req)

    if (method === 'POST' && path === '/api/pair') {
      const now = Date.now()
      pairFails = pairFails.filter(t => t > now - 60_000)
      if (pairFails.length >= PAIR_FAILS_PER_MIN) throw new HttpError(429, 'too many attempts, wait a minute')
      const { code, address, publicKey } = json(req)
      if (typeof code !== 'string' || !/^\d{6}$/.test(code)) throw new HttpError(400, 'code must be 6 digits')
      if (typeof publicKey !== 'string' || !/^[0-9a-f]{64}$/.test(publicKey)) throw new HttpError(400, 'bad public key')
      let raw: string
      try {
        raw = Address.parse(address).toRawString()
      } catch {
        throw new HttpError(400, 'bad address')
      }
      const r = await store.pair(code, raw, publicKey)
      if (!r) {
        pairFails.push(now)
        throw new HttpError(403, 'wrong or expired code')
      }
      log(`paired device ${r.device.id}`)
      await deps.notify(r.device.chatId, `Glasses paired. Wallet ${deps.friendly(raw)}\nNow try: send 0.05 gram to name.ton`)
      return { status: 200, body: { token: r.token } }
    }

    if (!path.startsWith('/api/')) throw new HttpError(404, 'not found')
    const device = await auth(req)

    if (method === 'GET' && path === '/api/intent') {
      const intent = await store.openIntent(device.id)
      return intent ? { status: 200, body: { intent } } : { status: 204 }
    }

    const st = /^\/api\/intents\/([\w-]{1,64})$/.exec(path)
    if (method === 'GET' && st) {
      const r = await store.record(st[1])
      if (!r || r.deviceId !== device.id) throw new HttpError(404, 'unknown intent')
      return { status: 200, body: { status: r.status } }
    }

    if (method === 'POST' && path === '/api/result') {
      const { id, status, txHash, reason } = json(req)
      if (!['sent', 'failed', 'rejected', 'expired'].includes(status)) throw new HttpError(400, 'bad status')
      if (txHash !== undefined && (typeof txHash !== 'string' || !/^[0-9a-f]{64}$/.test(txHash))) throw new HttpError(400, 'bad tx hash')
      const why = typeof reason === 'string' ? reason.slice(0, 120) : undefined
      const r = await store.close(device.id, String(id), status, txHash)
      if (!r) throw new HttpError(409, 'intent not open')
      log(`intent ${r.intent.id} -> ${status}`)
      // Confirm on chain before telling the user it was sent. Inline, not in the background:
      // Lambda freezes the process once the response is returned.
      let verified: boolean | null = null
      if (status === 'sent' && txHash)
        verified = await deps.verifyTransfer(txHash, device.address, r.intent.address, BigInt(r.intent.amountNano)).catch(() => false)
      await deps.notify(r.chatId, resultText(r, verified, txHash ? deps.explorerTx(txHash) : null, why)).catch(e => log(`notify: ${e}`))
      return { status: 200, body: { ok: true, verified } }
    }

    if (method === 'POST' && path === '/api/lockout') {
      const { minutes } = json(req)
      const m = Number.isFinite(minutes) ? Math.max(1, Math.min(24 * 60, Math.round(minutes))) : 5
      await store.cancelOpen(device.id)
      await deps.notify(device.chatId, lockoutText(m))
      return { status: 200, body: { ok: true } }
    }

    if (method === 'POST' && path === '/api/unpair') {
      await store.unpair(device.id)
      await deps.notify(device.chatId, 'Glasses unpaired.')
      return { status: 200, body: { ok: true } }
    }

    throw new HttpError(404, 'not found')
  }

  return async function handle(req: Req): Promise<Res> {
    try {
      return await route(req)
    } catch (err) {
      if (err instanceof HttpError) return { status: err.status, body: { error: err.message } }
      log(`error: ${(err as Error).stack}`)
      return { status: 500, body: { error: 'internal error' } }
    }
  }
}
