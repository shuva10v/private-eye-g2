// The app's own name resolution, deliberately through a different provider than the
// server (server: TonAPI; app: toncenter's DNS index), so one lying or broken indexer
// cannot fool both. Testnet only.
import './polyfill'
import { Address } from '@ton/core'
import { assertTestnetEndpoint, DEFAULT_ENDPOINTS, parseTarget } from '@private-eye/shared'

const BASE = import.meta.env?.VITE_TONCENTER_V3_URL || DEFAULT_ENDPOINTS.toncenterV3

export type Resolver = (name: string) => Promise<string | null>

/** Resolve a .ton / .t.me name to a raw address via toncenter v3, or null. */
export const toncenterResolve: Resolver = async name => {
  assertTestnetEndpoint(BASE)
  for (let i = 0; i < 4; i++) {
    const r = await fetch(`${BASE}/dns/records?domain=${encodeURIComponent(name)}`)
    if (r.status === 429) {
      await new Promise(res => setTimeout(res, 1100 * (i + 1)))
      continue
    }
    if (!r.ok) throw new Error(`DNS lookup failed (HTTP ${r.status})`)
    const j = await r.json()
    const rec = (j.records ?? []).find((x: { domain?: string }) => x.domain?.toLowerCase() === name.toLowerCase())
    return rec?.dns_wallet ? Address.parse(rec.dns_wallet).toRawString() : null
  }
  throw new Error('DNS lookup rate-limited')
}

export class RecipientError extends Error {}

/**
 * What we sign is what we see: the address in the intent must be what the name the user
 * typed resolves to, checked here and not taken from the server.
 * Returns the address to pay (the app's own resolution).
 */
export async function verifyRecipient(name: string, intentAddress: string, resolve: Resolver): Promise<Address> {
  let claimed: Address
  try {
    claimed = Address.parse(intentAddress)
  } catch {
    throw new RecipientError('Bad address')
  }
  let target
  try {
    target = parseTarget(name)
  } catch {
    throw new RecipientError('Bad recipient name')
  }
  let mine: Address
  if (target.kind === 'address') {
    mine = Address.parse(target.address)
  } else {
    const raw = await resolve(target.name)
    if (!raw) throw new RecipientError(`${target.name} does not resolve`)
    mine = Address.parse(raw)
  }
  if (!mine.equals(claimed)) throw new RecipientError('Address mismatch')
  return mine
}
