// Transport-independent routing for the guard (used by Lambda and the local dev server).
import { Guard, GuardError } from './core'

export interface Reply {
  status: number
  body: unknown
}

export async function route(guard: Guard, method: string, path: string, body: string | undefined): Promise<Reply> {
  try {
    if (method !== 'POST') return { status: 405, body: { error: 'POST only' } }
    if ((body?.length ?? 0) > 2048) return { status: 413, body: { error: 'body too large' } }
    let j: any
    try {
      j = JSON.parse(body || '{}')
    } catch {
      return { status: 400, body: { error: 'bad json' } }
    }
    switch (path) {
      case '/guard/pubkey':
        return { status: 200, body: { publicKey: guard.publicKey(j.walletId) } }
      case '/guard/evaluate':
        return { status: 200, body: await guard.evaluate(j.walletId, j.blinded) }
      case '/guard/enrol':
        await guard.enrol(j.walletId, j.walletPub, j.sig)
        return { status: 200, body: { ok: true } }
      case '/guard/confirm':
        await guard.confirm(j.walletId, j.epoch, j.sig)
        return { status: 200, body: { ok: true } }
      default:
        return { status: 404, body: { error: 'not found' } }
    }
  } catch (err) {
    if (err instanceof GuardError) return { status: err.status, body: { error: err.message, ...err.extra } }
    console.error('[guard] internal error', (err as Error).message)
    return { status: 500, body: { error: 'internal error' } }
  }
}
