import { describe, expect, it } from 'vitest'
import { Address, beginCell, Cell, loadMessage } from '@ton/core'
import { keyPairFromSeed, signVerify } from '@ton/crypto'
import { WalletContractV5R1 } from '@ton/ton'
import { buildTransfer, normalizedHash } from '../src/ton'
import { testnetWallet } from '../src/keys'
import { MainnetRefused } from '@private-eye/shared'

const kp = keyPairFromSeed(Buffer.alloc(32, 7))
const wallet = testnetWallet(kp.publicKey)
const to = Address.parse('0QD9IzZvb59a4-luDvzMpIeg4hwwIPevM3fcnykNbmyREx7z')
const base = { wallet, secretKey: kp.secretKey, to, amountNano: 50_000_000n, comment: 'hi', bounce: false, validUntil: 1_900_000_000 }

/** W5R1 external body = signed payload bits + 512-bit signature at the end. */
function verify(body: Cell): boolean {
  const s = body.beginParse()
  const bits = s.remainingBits - 512
  const payload = beginCell().storeBits(s.loadBits(bits))
  while (s.remainingRefs) payload.storeRef(s.loadRef())
  const sig = body.beginParse().skip(bits).loadBuffer(64)
  return signVerify(payload.endCell().hash(), sig, kp.publicKey)
}

describe('buildTransfer', () => {
  it('first transfer carries the wallet init; later ones do not', () => {
    const first = loadMessage(Cell.fromBase64(buildTransfer({ ...base, seqno: 0 }).boc).beginParse())
    expect(first.init).toBeTruthy()
    expect(first.info.dest!.toString()).toBe(wallet.address.toString())
    const later = loadMessage(Cell.fromBase64(buildTransfer({ ...base, seqno: 5 }).boc).beginParse())
    expect(later.init).toBeFalsy()
  })

  it('is signed by the wallet key and binds seqno and expiry', () => {
    const msg = loadMessage(Cell.fromBase64(buildTransfer({ ...base, seqno: 3 }).boc).beginParse())
    expect(verify(msg.body)).toBe(true)
    // W5R1 signed payload: opcode(32) wallet_id(32) valid_until(32) seqno(32) ...
    const s = msg.body.beginParse()
    s.skip(32 + 32)
    expect(s.loadUint(32)).toBe(base.validUntil)
    expect(s.loadUint(32)).toBe(3)
  })

  it('a different key does not verify (sanity check of the verifier)', () => {
    const other = keyPairFromSeed(Buffer.alloc(32, 8))
    const msg = loadMessage(Cell.fromBase64(buildTransfer({ ...base, seqno: 1, secretKey: other.secretKey }).boc).beginParse())
    expect(verify(msg.body)).toBe(false)
  })

  it('normalized hash matches the external message body', () => {
    const { boc, normHash } = buildTransfer({ ...base, seqno: 0 })
    const msg = loadMessage(Cell.fromBase64(boc).beginParse())
    expect(normHash).toBe(normalizedHash(wallet.address, msg.body))
    expect(normHash).toMatch(/^[0-9a-f]{64}$/)
  })

  it('refuses a wallet built for mainnet', () => {
    const mainnet = WalletContractV5R1.create({ publicKey: kp.publicKey, walletId: { networkGlobalId: -239 } })
    expect(() => buildTransfer({ ...base, wallet: mainnet, seqno: 0 })).toThrow(MainnetRefused)
  })
})

describe('assertTestnet (network global id from the chain)', () => {
  const reply = (id: number) =>
    (async () =>
      new Response(JSON.stringify({ ok: true, result: { config: { bytes: beginCell().storeInt(id, 32).endCell().toBoc().toString('base64') } } }))) as typeof fetch
  it('passes when the chain reports -3 and refuses -239', async () => {
    const { assertTestnet } = await import('../src/ton')
    await expect(assertTestnet(reply(-3))).resolves.toBeUndefined()
    await expect(assertTestnet(reply(-239))).rejects.toThrow(MainnetRefused)
  })
})
