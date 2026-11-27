// TON testnet access and transfer building. No API keys: public rate limits apply,
// so calls are few and retried on HTTP 429.
import './polyfill'
import { Address, beginCell, Cell, external, internal, SendMode, storeMessage } from '@ton/core'
import type { WalletContractV5R1 } from '@ton/ton'
import {
  assertTestnetEndpoint, assertTestnetGlobalId, DEFAULT_ENDPOINTS, TESTNET_GLOBAL_ID, MainnetRefused,
} from '@private-eye/shared'

export const endpoints = {
  tonapi: import.meta.env?.VITE_TONAPI_URL || DEFAULT_ENDPOINTS.tonapi,
  toncenter: import.meta.env?.VITE_TONCENTER_URL || DEFAULT_ENDPOINTS.toncenter,
  explorer: DEFAULT_ENDPOINTS.explorer,
}

/** Refuse to run against anything but testnet: endpoint allowlist + the chain's own global id. */
export async function assertTestnet(fetchFn: typeof fetch = fetch): Promise<void> {
  assertTestnetEndpoint(endpoints.tonapi)
  assertTestnetEndpoint(endpoints.toncenter)
  const r = await fetchFn(endpoints.toncenter, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: 1, jsonrpc: '2.0', method: 'getConfigParam', params: { config_id: 19 } }),
  })
  const j = await r.json()
  if (!j.ok) throw new Error(`network check failed: ${JSON.stringify(j).slice(0, 120)}`)
  const id = Cell.fromBase64(j.result.config.bytes).beginParse().loadInt(32)
  assertTestnetGlobalId(id)
}

const wait = (ms: number) => new Promise(r => setTimeout(r, ms))

async function tonapi(path: string, init?: RequestInit): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(`${endpoints.tonapi}${path}`, init)
    if (r.status !== 429 || attempt >= 5) return r
    await wait(1100 * (attempt + 1))
  }
}

export interface AccountState {
  status: 'active' | 'uninit' | 'nonexist' | 'frozen'
  balance: bigint
}

export async function getAccount(address: string): Promise<AccountState> {
  const r = await tonapi(`/v2/accounts/${encodeURIComponent(address)}`)
  if (r.status === 404) return { status: 'nonexist', balance: 0n }
  const j = await r.json()
  if (!r.ok) throw new Error(`account lookup failed: ${j.error ?? r.status}`)
  return { status: j.status, balance: BigInt(j.balance) }
}

export async function getSeqno(address: string, state: AccountState): Promise<number> {
  if (state.status !== 'active') return 0
  const r = await tonapi(`/v2/blockchain/accounts/${encodeURIComponent(address)}/methods/seqno`)
  const j = await r.json()
  if (!r.ok || !j.success) throw new Error(`seqno lookup failed: ${j.error ?? r.status}`)
  return Number(j.decoded?.state ?? j.stack?.[0]?.num)
}

export interface TransferParams {
  wallet: WalletContractV5R1
  secretKey: Buffer
  seqno: number
  to: Address
  amountNano: bigint
  comment?: string
  bounce: boolean
  validUntil: number // unix seconds
}

/** Build and sign the external message. Built here from intent fields only; never from server bytes. */
export function buildTransfer(p: TransferParams): { boc: string; normHash: string } {
  if (p.wallet.walletId.networkGlobalId !== TESTNET_GLOBAL_ID) throw new MainnetRefused('wallet is not a testnet wallet')
  const body = p.wallet.createTransfer({
    seqno: p.seqno,
    secretKey: p.secretKey,
    timeout: p.validUntil,
    sendMode: SendMode.PAY_GAS_SEPARATELY | SendMode.IGNORE_ERRORS,
    messages: [internal({ to: p.to, value: p.amountNano, bounce: p.bounce, body: p.comment || undefined })],
  })
  const ext = external({ to: p.wallet.address, init: p.seqno === 0 ? p.wallet.init : undefined, body })
  const boc = beginCell().store(storeMessage(ext)).endCell().toBoc().toString('base64')
  return { boc, normHash: normalizedHash(p.wallet.address, body) }
}

/**
 * TEP-467 normalized hash of an external-in message: src = addr_none, import_fee = 0,
 * no init, body as a reference. Explorers index the transaction by it.
 */
export function normalizedHash(dest: Address, body: Cell): string {
  return beginCell()
    .storeUint(2, 2) // ext_in_msg_info$10
    .storeUint(0, 2) // src: addr_none
    .storeAddress(dest)
    .storeCoins(0)
    .storeBit(false) // no init
    .storeBit(true) // body in a reference
    .storeRef(body)
    .endCell()
    .hash()
    .toString('hex')
}

export async function broadcast(boc: string): Promise<void> {
  const r = await tonapi('/v2/blockchain/message', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ boc }),
  })
  if (!r.ok) throw new Error(`broadcast rejected: ${(await r.text()).slice(0, 160)}`)
}

export interface TxResult {
  hash: string
  success: boolean
  reason?: string
}

/** Poll until the transaction that consumed our message appears, or give up. */
export async function waitForTransaction(normHash: string, timeoutMs = 90_000): Promise<TxResult | null> {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    await wait(3000)
    const r = await tonapi(`/v2/blockchain/messages/${normHash}/transaction`)
    if (r.status === 404) continue
    const j = await r.json()
    if (!r.ok) continue
    const outOk = (j.out_msgs?.length ?? 0) > 0
    const success = j.success === true && !j.aborted && outOk
    const reason = success ? undefined : j.aborted ? 'aborted' : !outOk ? 'wallet sent nothing (check balance)' : 'failed'
    return { hash: j.hash, success, reason }
  }
  return null
}

export const explorerTx = (hash: string) => `${endpoints.explorer}/transaction/${hash}`
