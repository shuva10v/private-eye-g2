/** Pairing codes: 8 digits. With the global failure limit below, guessing one in its
 *  10-minute life is about 300 tries out of 10^8. */
export const PAIR_CODE_DIGITS = 8
/** Wrong pairing codes allowed per minute across the whole service (all Lambda containers). */
export const PAIR_FAILS_PER_MIN = 30

/** A payment request. The server sends only this; the app builds and signs the transfer itself. */
export interface Intent {
  id: string
  name: string // what the user typed: a .ton name or a raw address
  address: string // what the server resolved the name to
  amountNano: string // decimal string (JSON has no bigint)
  comment?: string
  nonce: string
  expiresAt: number // unix ms
}

export function isIntent(x: unknown): x is Intent {
  const i = x as Intent
  return (
    !!i && typeof i.id === 'string' && typeof i.name === 'string' && typeof i.address === 'string' &&
    typeof i.amountNano === 'string' && /^\d+$/.test(i.amountNano) && typeof i.nonce === 'string' &&
    typeof i.expiresAt === 'number' && (i.comment === undefined || typeof i.comment === 'string')
  )
}
