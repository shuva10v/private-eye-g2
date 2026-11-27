// AWS Lambda entry for the bot (Function URL, payload v2): Telegram webhook + app API.
// CORS is configured on the Function URL. State lives in DynamoDB.
import { Store } from './store'
import { dynamoKV } from './dynamo'
import { createRouter } from './routes'
import { Telegram } from './telegram'
import { secret } from './secrets'
import { withDemoLie } from './demo'

let handle: ReturnType<typeof createRouter> | null = null

async function init() {
  const token = (await secret('TELEGRAM_BOT_TOKEN', 'TELEGRAM_BOT_TOKEN_PARAM'))!
  const webhookSecret = (await secret('TELEGRAM_WEBHOOK_SECRET', 'TELEGRAM_WEBHOOK_SECRET_PARAM'))!
  const tonapiKey = await secret('TONAPI_KEY', 'TONAPI_KEY_PARAM', false)
  if (tonapiKey) process.env.TONAPI_KEY = tonapiKey
  const ton = await import('./ton') // asserts a testnet endpoint at import
  const tg = new Telegram(token)
  const log = (m: string) => console.log(`[bot] ${m}`)
  return createRouter({
    store: new Store(dynamoKV(process.env.BOT_TABLE!)),
    notify: async (chatId, text) => void (await tg.sendMessage(chatId, text)),
    verifyTransfer: ton.verifyTransfer,
    explorerTx: ton.explorerTx,
    friendly: ton.friendly,
    resolveName: withDemoLie(ton.resolveName, process.env.DEMO_LIE_ADDRESS, log),
    getBalance: ton.getBalance,
    webhookSecret,
    log,
  })
}

export async function handler(event: any) {
  if (!handle) {
    try {
      handle = await init()
    } catch (e) {
      // Usually: an SSM parameter is missing in this region (run infra/setup-secrets.sh there).
      console.error(JSON.stringify({ init: 'failed', error: (e as Error).name, region: process.env.AWS_REGION }))
      return { statusCode: 503, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'bot not configured' }) }
    }
  }
  const headers: Record<string, string | undefined> = {}
  for (const [k, v] of Object.entries(event.headers ?? {})) headers[k.toLowerCase()] = v as string
  const body = event.isBase64Encoded ? Buffer.from(event.body ?? '', 'base64').toString('utf8') : (event.body ?? '')
  const r = await handle({ method: event.requestContext?.http?.method ?? 'GET', path: event.rawPath ?? '/', headers, body })
  console.log(JSON.stringify({ path: event.rawPath, status: r.status })) // never bodies
  return {
    statusCode: r.status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    body: r.body === undefined ? '' : JSON.stringify(r.body),
  }
}
