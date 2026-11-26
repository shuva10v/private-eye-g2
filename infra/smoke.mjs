// Smoke test of a deployed stack: node infra/smoke.mjs <BotUrl> <GuardUrl>
// Uses throwaway wallet ids (unenrolled records expire after 24 h via DynamoDB TTL, the
// enrolled one is tiny). Sends nothing to Telegram and touches no funds.
import { ristretto255_oprf, ed25519 } from '@noble/curves/ed25519.js'
import { randomBytes } from 'node:crypto'
import { confirmMessage, enrolMessage, oprfInput } from '../shared/src/guard-protocol.ts'

const [bot, guard] = process.argv.slice(2).map(u => u?.replace(/\/+$/, ''))
if (!bot || !guard) throw new Error('usage: node infra/smoke.mjs <BotUrl> <GuardUrl>')
const hex = b => Buffer.from(b).toString('hex')
const unhex = h => Uint8Array.from(Buffer.from(h, 'hex'))
let failures = 0
const check = (ok, what) => (console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}`), ok || failures++)

async function post(path, body) {
  const r = await fetch(guard + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return { status: r.status, body: await r.json().catch(() => null) }
}
async function attempt(walletId, pub, pin) {
  const input = oprfInput(walletId, pin)
  const b = ristretto255_oprf.voprf.blind(input)
  const r = await post('/guard/evaluate', { walletId, blinded: hex(b.blinded) })
  if (r.status !== 200) return r
  const y = ristretto255_oprf.voprf.finalize(input, b.blind, unhex(r.body.evaluated), b.blinded, unhex(pub), unhex(r.body.proof))
  return { ...r, y }
}

// --- guard: enrol, confirm resets the budget
const W1 = hex(randomBytes(16))
const pub1 = (await post('/guard/pubkey', { walletId: W1 })).body?.publicKey
check(/^[0-9a-f]{64}$/.test(pub1 ?? ''), 'guard /pubkey returns a VOPRF public key')
const a = await attempt(W1, pub1, [1, 2, 3, 4])
check(a.status === 200 && a.y?.length === 64, 'guard /evaluate + proof verifies (VOPRF)')
const secret = a.y.slice(0, 32) // stand-in for Argon2id(y, phone secret)
const walletPub = hex(ed25519.getPublicKey(secret))
check((await post('/guard/enrol', { walletId: W1, walletPub, sig: hex(ed25519.sign(enrolMessage(W1, walletPub), secret)) })).status === 200, 'guard /enrol binds the wallet key')
const b = await attempt(W1, pub1, [1, 2, 3, 4])
check(hex(b.y) === hex(a.y), 'same PIN gives the same OPRF output')
check((await post('/guard/confirm', { walletId: W1, epoch: b.body.epoch, sig: hex(ed25519.sign(confirmMessage(W1, b.body.epoch), secret)) })).status === 200, 'guard /confirm accepts a valid signature')
check((await attempt(W1, pub1, [9, 9, 9, 9])).body?.attemptsLeft === 4, 'budget reset after confirm')

// --- guard: budget and lock under parallel requests
const W2 = hex(randomBytes(16))
const pub2 = (await post('/guard/pubkey', { walletId: W2 })).body.publicKey
// A burst first (some may be throttled by the reserved concurrency: Lambda's own 429),
// then one at a time until the guard says 423. Exactly 5 must have been evaluated in total.
const rs = await Promise.all(Array.from({ length: 12 }, (_, i) => attempt(W2, pub2, [0, 0, 1, i % 10])))
let evaluated = rs.filter(r => r.status === 200).length
console.log(`      burst: ${evaluated} evaluated, ${rs.filter(r => r.status === 423).length} locked, ${rs.filter(r => r.status === 429).length} throttled`)
let locked
for (let i = 0; i < 10; i++) {
  locked = await attempt(W2, pub2, [0, 0, 2, i])
  if (locked.status === 200) evaluated++
  else if (locked.status === 423) break
}
check(evaluated === 5, `parallel + sequential guesses -> exactly 5 evaluated (got ${evaluated})`)
check(locked?.status === 423 && locked.body.retryAfterMs > 3_500_000, 'then locked for about 1 hour (423)')

// --- bot
const r1 = await fetch(`${bot}/api/intent`)
check(r1.status === 401, 'bot /api/intent without a device token -> 401')
const r2 = await fetch(`${bot}/telegram`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
check(r2.status === 403, 'bot /telegram without the webhook secret -> 403')
const pre = await fetch(`${bot}/api/intent`, { method: 'OPTIONS', headers: { Origin: 'http://localhost:5174', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization' } })
check(!!pre.headers.get('access-control-allow-origin'), 'bot CORS preflight allowed')

console.log(failures ? `\n${failures} check(s) failed` : '\nall checks passed')
process.exit(failures ? 1 : 0)
