// Telegram message handling. Pure logic over injected dependencies, so it can be tested.
import { formatGram, parseSend, type Intent } from '@private-eye/shared'
import { INTENT_TTL_MS, PAIR_CODE_TTL_MS, type IntentRecord, type Store } from './store'

export interface BotDeps {
  store: Store
  resolveName(name: string): Promise<string | null>
  getBalance(address: string): Promise<bigint>
  friendly(raw: string): string
}

const HELP = [
  'Private Eye approves TON testnet transfers on your Even G2 glasses with a PIN only you can see.',
  '',
  '/start - pair your glasses (shows a pairing code)',
  'send 1 gram to name.ton - request a transfer (also: "ton"; a raw address works too; optional "comment" in quotes)',
  '/balance - wallet balance',
  '/cancel - cancel the open request',
  '/help - this text',
  '',
  'Testnet only. Test coins have no value.',
].join('\n')

const tail = (a: string) => a.slice(-5)

export async function handleMessage(deps: BotDeps, chatId: number, text: string): Promise<string> {
  const { store } = deps
  const t = text.trim()
  const cmd = t.split(/\s+/)[0].toLowerCase().replace(/@\w+$/, '')

  if (cmd === '/start') {
    const code = await store.newPairCode(chatId)
    const existing = await store.deviceByChat(chatId)
    return [
      `Pairing code: ${code}`,
      `Enter it on the Private Eye phone screen within ${PAIR_CODE_TTL_MS / 60_000} minutes.`,
      existing ? `\n(Already paired with wallet ...${tail(deps.friendly(existing.address))}; pairing again replaces it.)` : '',
      '\nThen: send 1 gram to name.ton',
    ].join('\n')
  }
  if (cmd === '/help') return HELP

  const device = await store.deviceByChat(chatId)
  if (cmd === '/balance') {
    if (!device) return 'Not paired yet. Send /start.'
    const bal = await deps.getBalance(device.address)
    return `Wallet ${deps.friendly(device.address)}\nBalance: ${formatGram(bal)} GRAM (testnet)`
  }
  if (cmd === '/cancel') {
    if (!device) return 'Not paired yet. Send /start.'
    const open = await store.cancelOpen(device.id)
    return open.length ? `Cancelled: ${describe(open[0].intent)}` : 'Nothing to cancel.'
  }

  let parsed
  try {
    parsed = parseSend(t)
  } catch (err) {
    return `${(err as Error).message}\nExample: send 1 gram to name.ton`
  }
  if (!parsed) return `I did not understand that.\n\n${HELP}`
  if (!device) return 'Not paired yet. Send /start, then enter the code on your phone.'

  let address: string
  let name: string
  if (parsed.target.kind === 'dns') {
    name = parsed.target.name
    const resolved = await deps.resolveName(name)
    if (!resolved) return `Could not resolve ${name} on TON testnet.`
    address = resolved
  } else {
    address = parsed.target.address
    name = deps.friendly(address)
  }
  if (address === device.address) return 'That is your own wallet.'

  const { intent, replaced } = await store.createIntent(device, {
    name,
    address,
    amountNano: parsed.amountNano.toString(),
    comment: parsed.comment,
  })
  const lines: string[] = []
  if (replaced.length) lines.push('Your previous request was cancelled.', '')
  lines.push(describe(intent), `Address: ${deps.friendly(address)}`)
  if (parsed.comment) lines.push(`Comment: "${parsed.comment}"`)
  lines.push('', `Open your glasses to confirm. The request expires in ${INTENT_TTL_MS / 60_000} minutes.`)
  return lines.join('\n')
}

export function describe(i: Intent): string {
  return `Send ${formatGram(BigInt(i.amountNano))} GRAM to ${i.name}`
}

/** Bot text for a result reported by the glasses (after server-side checks). */
export function resultText(r: IntentRecord, verified: boolean | null, link: string | null, reason?: string): string {
  const what = `${formatGram(BigInt(r.intent.amountNano))} GRAM to ${r.intent.name}`
  switch (r.status) {
    case 'sent':
      return verified
        ? `Sent ${what}.\n${link}`
        : `The glasses report they sent ${what}, but I could not confirm it on chain yet.\n${link ?? ''}`.trim()
    case 'rejected':
      return `You rejected the request on your glasses: ${what}.`
    case 'expired':
      return `The request expired before it was approved: ${what}.`
    default:
      return `Transfer of ${what} failed${reason ? `: ${reason}` : ''}.`
  }
}

export function lockoutText(minutes: number): string {
  return `Warning: 3 wrong PINs were entered on your glasses. PIN entry is locked for ${minutes} min and the request was cancelled.\nIf this was not you, keep your phone close and consider resetting the wallet.`
}
