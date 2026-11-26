// AWS Lambda entry (Function URL, payload v2). CORS is configured on the Function URL.
import { Guard } from './core'
import { dynamoStore } from './dynamo'
import { masterSeed } from './secret'
import { route } from './routes'

let guard: Guard | null = null

export async function handler(event: any) {
  guard ??= new Guard(dynamoStore(process.env.GUARD_TABLE!), await masterSeed())
  const body = event.isBase64Encoded ? Buffer.from(event.body ?? '', 'base64').toString('utf8') : event.body
  const r = await route(guard, event.requestContext?.http?.method ?? 'GET', event.rawPath ?? '/', body)
  // Log the outcome only (never bodies).
  console.log(JSON.stringify({ path: event.rawPath, status: r.status }))
  return { statusCode: r.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(r.body) }
}
