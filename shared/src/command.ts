// Parse "send <amount> [gram|ton] to <name-or-address> ["comment"]" from Telegram.
import { Address } from '@ton/core'
import { parseGram, CURRENCY_WORDS } from './amount'

export type Target = { kind: 'dns'; name: string } | { kind: 'address'; address: string }

export interface SendCommand {
  amountNano: bigint
  target: Target
  comment?: string
}

/** A TON DNS name we try to resolve: something.ton or something.t.me (lower-cased). */
export function parseTarget(raw: string): Target {
  // Tolerate chat habits: a leading @ and trailing punctuation ("send 1 gram to vova.ton.").
  const t = raw.trim().replace(/^@/, '').replace(/[.,!?;:]+$/, '')
  const lower = t.toLowerCase()
  if (/^([a-z0-9-]{1,63}\.)+(ton|t\.me)$/.test(lower)) return { kind: 'dns', name: lower }
  try {
    const a = Address.parse(t)
    return { kind: 'address', address: a.toRawString() }
  } catch {
    throw new Error(`"${raw}" is neither a .ton / .t.me name nor a TON address`)
  }
}

const SEND_RE = new RegExp(
  `^\\s*send\\s+(\\S+)\\s*(?:(${CURRENCY_WORDS.join('|')})\\s+)?to\\s+(\\S+)(?:\\s+["“](.{1,120})["”])?\\s*$`,
  'i',
)

/** Returns null if the text is not a send command at all; throws if it is one but malformed. */
export function parseSend(text: string): SendCommand | null {
  if (!/^\s*send\b/i.test(text)) return null
  const m = SEND_RE.exec(text)
  if (!m) throw new Error('Format: send 1 gram to name.ton')
  const amountNano = parseGram(m[1])
  return { amountNano, target: parseTarget(m[3]), comment: m[4] }
}
