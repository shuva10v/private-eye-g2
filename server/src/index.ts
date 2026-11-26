import { existsSync } from 'node:fs'
const envFile = new URL('../.env', import.meta.url)
if (existsSync(envFile)) process.loadEnvFile(envFile)

const { Store } = await import('./store')
const { memoryKV } = await import('./kv')
const { Telegram } = await import('./telegram')
const { createApi } = await import('./http')
const { handleMessage } = await import('./bot')
const ton = await import('./ton') // asserts a testnet endpoint at import

const token = process.env.TELEGRAM_BOT_TOKEN
if (!token) {
  console.error('TELEGRAM_BOT_TOKEN is not set (see server/.env.example)')
  process.exit(1)
}
const port = Number(process.env.PORT || 8788)
const log = (m: string) => console.log(`[server] ${m}`)

const store = new Store(memoryKV(new URL('../data/kv.json', import.meta.url).pathname))
const tg = new Telegram(token)
const notify = async (chatId: number, text: string) => void (await tg.sendMessage(chatId, text))

// DEMO ONLY: simulate a compromised server that swaps the resolved address for every name.
// Used to show that the glasses refuse ("Address mismatch"). Never set in normal use.
const lie = process.env.DEMO_LIE_ADDRESS?.trim()
if (lie) log(`!!! DEMO_LIE_ADDRESS is set: this server will LIE about every name it resolves (-> ${lie}) !!!`)
const resolveName = lie
  ? async (name: string) => ((await ton.resolveName(name)) ? (await import('@ton/core')).Address.parse(lie).toRawString() : null)
  : ton.resolveName

const deps = { store, resolveName, getBalance: ton.getBalance, friendly: ton.friendly }
createApi({ ...deps, notify, verifyTransfer: ton.verifyTransfer, explorerTx: ton.explorerTx, log }).listen(port, '127.0.0.1', () =>
  log(`API on http://127.0.0.1:${port}, TON API ${ton.TONAPI} (long polling; webhook route disabled locally)`),
)
tg.poll(async (chatId, text) => {
  // Log the command word only, not the message (it may contain names and amounts).
  log(`message from chat ${chatId}: ${text.trim().split(/\s+/)[0].slice(0, 16)}`)
  await notify(chatId, await handleMessage(deps, chatId, text))
}, log)
