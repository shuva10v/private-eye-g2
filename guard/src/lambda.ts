// AWS Lambda entry (Function URL, payload v2). CORS is configured on the Function URL.
import { Guard } from './core'
import { dynamoStore } from './dynamo'
import { masterSeed } from './secret'
import { route } from './routes'

let guard: Guard | null = null

const reply = (statusCode: number, body: unknown) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  body: JSON.stringify(body),
})

export async function handler(event: any) {
  if (!guard) {
    try {
      guard = new Guard(dynamoStore(process.env.GUARD_TABLE!), await masterSeed())
    } catch (e) {
      // Usually: the SSM parameter is missing in this region (run infra/setup-secrets.sh there).
      console.error(JSON.stringify({ init: 'failed', error: (e as Error).name, param: process.env.OPRF_MASTER_SEED_PARAM, region: process.env.AWS_REGION }))
      return reply(503, { error: 'guard not configured' })
    }
  }
  const body = event.isBase64Encoded ? Buffer.from(event.body ?? '', 'base64').toString('utf8') : event.body
  const r = await route(guard, event.requestContext?.http?.method ?? 'GET', event.rawPath ?? '/', body)
  // Log the outcome only (never bodies).
  console.log(JSON.stringify({ path: event.rawPath, status: r.status }))
  return reply(r.status, r.body)
}
