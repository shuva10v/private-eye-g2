// From an intent to a broadcast transfer. Everything shown on the lens comes from the
// intent fields checked here; the transfer is built locally from the same fields.
import './polyfill'
import { Address } from '@ton/core'
import { formatGram, isIntent, type Intent } from '@private-eye/shared'
import { testnetWallet, wipe } from './keys'
import type { KeyPair } from '@ton/crypto'
import { broadcast, buildTransfer, getAccount, getSeqno } from './ton'
import { hex, type Enrolment, type KV } from './storage'
import { RecipientError, toncenterResolve, verifyRecipient, type Resolver } from './dns'

/** Keep this much on top of the amount for fees (a first transfer also deploys the wallet). */
export const FEE_RESERVE_NANO = 50_000_000n
export const SIGNATURE_VALIDITY_S = 60

export class PayError extends Error {}

/** Short label for the lens: addresses as 0QD9...REx7z, names clipped to fit one line. */
export function displayName(name: string): string {
  try {
    const a = Address.parse(name).toString({ testOnly: true, bounceable: false })
    return `${a.slice(0, 4)}...${a.slice(-5)}`
  } catch {
    return name.length > 28 ? `${name.slice(0, 25)}...` : name
  }
}

export interface Prepared {
  intent: Intent
  label: string
  to: Address
  amountNano: bigint
  amountText: string
  addressTail: string
  seqno: number
  bounce: boolean
}

const USED_KEY = 'pinwheel.used-intents'

export async function wasUsed(kv: KV, id: string): Promise<boolean> {
  return JSON.parse((await kv.get(USED_KEY)) || '[]').includes(id)
}

export async function markUsed(kv: KV, id: string): Promise<void> {
  const used: string[] = JSON.parse((await kv.get(USED_KEY)) || '[]')
  used.push(id)
  await kv.set(USED_KEY, JSON.stringify(used.slice(-200)))
}

/** Static checks of an intent. No network. */
export function checkIntent(x: unknown, now = Date.now()): { intent: Intent; to: Address; amountNano: bigint } {
  if (!isIntent(x)) throw new PayError('Malformed request')
  if (x.expiresAt <= now) throw new PayError('Request expired')
  let to: Address
  try {
    to = Address.parse(x.address)
  } catch {
    throw new PayError('Bad address')
  }
  if (to.workChain !== 0) throw new PayError('Unsupported address')
  const amountNano = BigInt(x.amountNano)
  if (amountNano <= 0n) throw new PayError('Bad amount')
  if (x.comment && x.comment.length > 120) throw new PayError('Comment too long')
  return { intent: x, to, amountNano }
}

/** Everything that needs the network, done before the PIN is asked for. */
export async function prepare(kv: KV, e: Enrolment, raw: unknown, resolve: Resolver = toncenterResolve): Promise<Prepared> {
  const checked = checkIntent(raw)
  const { intent, amountNano } = checked
  if (await wasUsed(kv, intent.id)) throw new PayError('Request already used')
  // Resolve the name ourselves; refuse if the server's address differs.
  let to: Address
  try {
    to = await verifyRecipient(intent.name, intent.address, resolve)
  } catch (err) {
    if (err instanceof RecipientError) throw new PayError(err.message)
    throw err
  }
  const own = await getAccount(e.address)
  if (own.balance < amountNano + FEE_RESERVE_NANO)
    throw new PayError(`Not enough GRAM (have ${formatGram(own.balance)})`)
  const seqno = await getSeqno(e.address, own)
  const dest = await getAccount(to.toString())
  return {
    intent,
    label: displayName(intent.name),
    to,
    amountNano,
    amountText: formatGram(amountNano),
    addressTail: to.toString({ testOnly: true, bounceable: false }).slice(-5),
    seqno,
    // Usual wallet rule: non-bounceable to an undeployed account so the coins arrive
    // (bounceable would come straight back); bounceable to a deployed contract so a
    // contract that rejects the transfer returns the coins.
    bounce: dest.status === 'active',
  }
}

/** Sign with the unlocked key, wipe it, then broadcast. Marks the intent used first. */
export async function signAndSend(kv: KV, e: Enrolment, p: Prepared, kp: KeyPair): Promise<{ normHash: string }> {
  let built: { boc: string; normHash: string }
  try {
    if (hex.enc(kp.publicKey) !== e.publicKey) throw new PayError('Key mismatch')
    built = buildTransfer({
      wallet: testnetWallet(kp.publicKey),
      secretKey: kp.secretKey,
      seqno: p.seqno,
      to: p.to,
      amountNano: p.amountNano,
      comment: p.intent.comment,
      bounce: p.bounce,
      validUntil: Math.floor(Date.now() / 1000) + SIGNATURE_VALIDITY_S,
    })
  } finally {
    wipe(kp)
  }
  await markUsed(kv, p.intent.id)
  await broadcast(built.boc)
  return { normHash: built.normHash }
}
