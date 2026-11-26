// Node HTTP adapter around the router (local development).
import { createServer } from 'node:http'
import { createRouter, type RouteDeps } from './routes'

export function createApi(deps: RouteDeps) {
  const handle = createRouter(deps)
  return createServer(async (req, res) => {
    const chunks: Buffer[] = []
    let size = 0
    for await (const c of req) {
      size += c.length
      if (size > 65536) break
      chunks.push(c)
    }
    const headers: Record<string, string | undefined> = {}
    for (const [k, v] of Object.entries(req.headers)) headers[k.toLowerCase()] = Array.isArray(v) ? v[0] : v
    const r = await handle({
      method: req.method ?? 'GET',
      path: new URL(req.url ?? '/', 'http://x').pathname,
      headers,
      body: Buffer.concat(chunks).toString('utf8'),
    })
    res.writeHead(r.status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    res.end(r.body === undefined ? undefined : JSON.stringify(r.body))
  })
}
