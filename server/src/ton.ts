// Server-side TON reads (testnet only): DNS resolution, balance, transaction check.
import { Address } from '@ton/core'
import { assertTestnetEndpoint, DEFAULT_ENDPOINTS } from '@private-eye/shared'

export const TONAPI = process.env.TONAPI_URL || DEFAULT_ENDPOINTS.tonapi
assertTestnetEndpoint(TONAPI) // refuse to start against anything but testnet
export const EXPLORER = DEFAULT_ENDPOINTS.explorer

const wait = (ms: number) => new Promise(r => setTimeout(r, ms))

async function get(path: string): Promise<{ status: number; body: any }> {
  for (let i = 0; ; i++) {
    const r = await fetch(`${TONAPI}${path}`, { headers: process.env.TONAPI_KEY ? { Authorization: `Bearer ${process.env.TONAPI_KEY}` } : {} })
    if (r.status === 429 && i < 4) {
      await wait(1100 * (i + 1))
      continue
    }
    return { status: r.status, body: await r.json().catch(() => ({})) }
  }
}

/** Resolve a .ton / .t.me name to a raw address, or null if it does not resolve on testnet. */
export async function resolveName(name: string): Promise<string | null> {
  const { status, body } = await get(`/v2/dns/${encodeURIComponent(name)}/resolve`)
  if (status !== 200 || !body.wallet?.address) return null
  return Address.parse(body.wallet.address).toRawString()
}

export async function getBalance(address: string): Promise<bigint> {
  const { status, body } = await get(`/v2/accounts/${encodeURIComponent(address)}`)
  if (status === 404) return 0n
  if (status !== 200) throw new Error(body.error ?? `HTTP ${status}`)
  return BigInt(body.balance)
}

/**
 * Check that a reported transaction really is a successful transfer of `amountNano`
 * from `from` to `to`. Retries while the indexer catches up.
 */
export async function verifyTransfer(hash: string, from: string, to: string, amountNano: bigint): Promise<boolean> {
  if (!/^[0-9a-f]{64}$/.test(hash)) return false
  for (let i = 0; i < 6; i++) {
    const { status, body } = await get(`/v2/blockchain/transactions/${hash}`)
    if (status === 200) {
      const fromOk = Address.parse(body.account.address).equals(Address.parse(from))
      const out = (body.out_msgs ?? []).find(
        (m: any) => m.destination && Address.parse(m.destination.address).equals(Address.parse(to)) && BigInt(m.value) === amountNano,
      )
      return body.success === true && !body.aborted && fromOk && !!out
    }
    await wait(3000)
  }
  return false
}

export const explorerTx = (hash: string) => `${EXPLORER}/transaction/${hash}`
export const friendly = (raw: string) => Address.parse(raw).toString({ testOnly: true, bounceable: false })
