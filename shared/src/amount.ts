// GRAM amounts. 1 GRAM = 10^9 nano. Pure functions, used by the bot and the app.
const NANO = 1_000_000_000n

/** Parse a decimal GRAM amount ("1", "0.05", "1,5") to nano. Throws on anything else. */
export function parseGram(text: string): bigint {
  const s = text.trim().replace(',', '.')
  const m = /^(\d{1,12})(?:\.(\d{1,9}))?$/.exec(s) ?? /^()\.(\d{1,9})$/.exec(s)
  if (!m) throw new Error(`not an amount: ${text}`)
  const whole = BigInt(m[1] || '0')
  const frac = BigInt((m[2] ?? '').padEnd(9, '0'))
  const nano = whole * NANO + frac
  if (nano <= 0n) throw new Error('amount must be positive')
  return nano
}

/** Format nano as GRAM without trailing zeros: 1000000000n -> "1", 50000000n -> "0.05". */
export function formatGram(nano: bigint): string {
  const neg = nano < 0n
  const v = neg ? -nano : nano
  const whole = v / NANO
  const frac = (v % NANO).toString().padStart(9, '0').replace(/0+$/, '')
  return `${neg ? '-' : ''}${whole}${frac ? `.${frac}` : ''}`
}

/** Currency words accepted in messages. The coin was renamed Toncoin -> Gram in June 2026. */
export const CURRENCY_WORDS = ['gram', 'grams', 'ton', 'tons', 'toncoin'] as const
