import './quiet' // must be first: filters raw input events out of the console
import './polyfill'
import { connectGlasses } from './glasses'
import { PinWheel } from './wheel'
import { mountPhone } from './phone'
import { bridgeKV, mirrorKV, webKV, clearEnrolment, loadEnrolment, type Enrolment } from './storage'
import { enrol, unlock } from './enrol'
import { wipe } from './keys'
import { Lockout } from './lockout'
import { displayName, PayError, prepare, signAndSend, type Prepared } from './pay'
import { assertTestnet, explorerTx, waitForTransaction } from './ton'
import type { Gesture } from './input'
import type { Intent } from '@private-eye/shared'
import { Api, type Outcome } from './api'
import { GuardLocked, GuardUnavailable, httpGuard } from './guard'

const phone = mountPhone()
const glasses = await connectGlasses('Private Eye\n\nStarting...')
const kv = mirrorKV(bridgeKV(glasses.bridge), webKV())
const lockout = new Lockout(kv)
const api = new Api(kv)
const guard = httpGuard()
await api.load()

// ---- screens ---------------------------------------------------------------

type Mode = { m: 'idle' } | { m: 'wheel'; wheel: PinWheel; done: (digits: number[]) => void } | { m: 'busy' }
let mode: Mode = { m: 'busy' }
let idleText = ''
let onIdlePress: () => void = () => {}
let onIdleDouble: () => void = () => glasses.exitDialog()
let cancelTo: () => void = () => {}

const tail = (a: string) => a.slice(-5)

/** A resting screen. Press runs onPress; double press exits unless a handler is given. */
function idle(text: string, onPress: () => void, onDouble?: () => void, doubleHint = 'Double tap to exit.') {
  mode = { m: 'idle' }
  idleText = `${text}\n\n${doubleHint}`
  onIdlePress = onPress
  onIdleDouble = onDouble ?? (() => glasses.exitDialog())
  glasses.show(idleText)
}

function askPin(title: string, done: (digits: number[]) => void, onCancel: () => void) {
  const wheel = new PinWheel({ title })
  mode = { m: 'wheel', wheel, done }
  cancelTo = onCancel
  glasses.show(wheel.render())
}

function busy(text: string) {
  mode = { m: 'busy' }
  return glasses.show(text)
}

// ---- startup: refuse anything but testnet ----------------------------------

try {
  await assertTestnet()
} catch (err) {
  const msg = (err as Error).message
  console.log(`[private-eye] refusing to start: ${msg}`)
  phone.status(`Refusing to start: ${msg}`)
  await busy(`Refusing to start.\n\n${msg.slice(0, 120)}`)
  throw err
}

let enrolment: Enrolment | null = null
try {
  enrolment = await loadEnrolment(kv)
} catch (err) {
  phone.status(`Stored wallet unreadable: ${(err as Error).message}`)
}

// ---- flows -----------------------------------------------------------------

/** Intent currently on screen (confirm, wheel or in flight); polling pauses while set. */
let active: { intent: Intent; abort: (why: string) => void } | null = null

function home() {
  active = null
  if (!enrolment) {
    phone.status('Not set up. Choose a PIN on the glasses.')
    phone.wallet(null)
    phone.pairing('hidden')
    return idle('Welcome to Private Eye\n\nTap to choose a 4-digit PIN.\nYou will enter it twice.', setup)
  }
  phone.wallet(enrolment.address, 'Fund it from the testnet faucet: @testgiver_ton_bot')
  console.log(`[private-eye] wallet ${enrolment.address}`)
  if (!api.paired) {
    phone.status('Ready. Pair with Telegram to receive payment requests.')
    phone.pairing('unpaired')
    return idle(`Private Eye\n\nWallet ...${tail(enrolment.address)}\n\nPair with Telegram on your phone.`, home)
  }
  phone.status('Ready. Waiting for payment requests.')
  phone.pairing('paired')
  idle(`Private Eye\n\nWallet ...${tail(enrolment.address)}\n\nWaiting for requests from\nyour Telegram bot.`, () => void checkInbox())
}

// ---- inbox: poll the server while the app is open --------------------------

const seen = new Set<string>()
let polling = false

async function checkInbox() {
  if (polling || !api.paired || !enrolment) return
  polling = true
  try {
    if (active) {
      // Cancelled in Telegram (or expired) while on screen: drop it, unless already signing.
      if (!(await api.isOpen(active.intent.id))) active?.abort('Request cancelled\nor expired.')
      return
    }
    if (mode.m !== 'idle') return
    const intent = await api.nextIntent()
    if (!intent || seen.has(intent.id) || !enrolment) {
      if (!api.paired) home()
      return
    }
    seen.add(intent.id)
    console.log('[private-eye] payment request received')
    pay(intent)
  } catch {
    // offline: try again on the next tick
  } finally {
    polling = false
  }
}
setInterval(checkInbox, 2500)

function setup() {
  askPin('New PIN (1 of 2)', first => {
    askPin('Confirm PIN (2 of 2)', async second => {
      const same = first.length === second.length && first.every((d, i) => d === second[i])
      second.fill(0)
      if (!same) {
        first.fill(0)
        return idle('PINs did not match.\n\nTap to start again.', setup)
      }
      busy('Creating your wallet...')
      phone.status('Deriving key...')
      try {
        const { enrolment: e, ms } = await enrol(kv, guard, first)
        enrolment = e
        // A new wallet: the old pairing refers to the old address, so pair again.
        if (api.paired) await api.unpair()
        console.log(`[private-eye] enrolled; key derivation took ${ms} ms`)
        console.log(`[private-eye] wallet ${e.address}`)
        phone.status(`Wallet created. Key derivation took ${ms} ms.`)
        phone.wallet(e.address, 'Fund it from the testnet faucet: @testgiver_ton_bot')
        idle(`Wallet ready\n\nAddress ends ...${tail(e.address)}\nFull address is on your phone.\n\nTap to continue.`, home)
      } catch (err) {
        phone.status(`Setup failed: ${(err as Error).message}`)
        idle('Setup failed.\n\nTap to try again.', setup)
      } finally {
        first.fill(0)
      }
    }, () => (first.fill(0), home()))
  }, home)
}

async function pay(intent: Intent) {
  const e = enrolment!
  // 'review' covers the confirm screen and the wheel; once 'committed', no abort.
  let stage: 'review' | 'committed' | 'done' = 'review'
  const finish = (o: Outcome | null, screen: string, status: string) => {
    stage = 'done'
    active = null
    if (o) void api.report(intent.id, o)
    phone.status(status)
    idle(`${screen}\n\nTap to continue.`, home)
  }
  active = {
    intent,
    abort: why => {
      if (stage !== 'review') return
      if (mode.m === 'wheel') mode.wheel.cancel()
      stage = 'done'
      active = null
      phone.status(why.replace(/\n/g, ' '))
      idle(`${why}\n\nTap to continue.`, home)
    },
  }

  await busy('Checking the request...')
  let p: Prepared
  try {
    p = await prepare(kv, e, intent)
  } catch (err) {
    const msg = err instanceof PayError ? err.message : `Network error: ${(err as Error).message}`
    if (msg === 'Request expired') return finish({ status: 'expired' }, 'Request expired.', msg)
    if (msg === 'Address mismatch') {
      console.log('[private-eye] refused: address mismatch')
      return finish(
        { status: 'failed', reason: 'address mismatch: the app resolved the name to a different address' },
        `ADDRESS MISMATCH\n\n${displayName(intent.name)} resolves to a\ndifferent address than the\nserver sent. Nothing was signed.`,
        `Refused: the server's address for ${intent.name} does not match what the app resolved. Nothing was signed.`,
      )
    }
    return finish({ status: 'failed', reason: msg }, msg.slice(0, 160), msg)
  }
  const what = `Send ${p.amountText} GRAM to ${p.label}`
  const confirm = () => {
    const left = Math.max(0, Math.round((p.intent.expiresAt - Date.now()) / 60_000))
    idle(
      `Send ${p.amountText} GRAM\nto ${p.label}\naddress ...${p.addressTail}\n${p.intent.comment ? `"${p.intent.comment}"\n` : ''}Expires in ${left} min\n\nTap to approve with your PIN.`,
      enterPin,
      () => finish({ status: 'rejected' }, 'Request rejected.', 'Request rejected.'),
      'Double tap to reject.',
    )
  }
  const enterPin = async () => {
    const lockedMs = await lockout.remainingMs()
    if (lockedMs > 0)
      return finish({ status: 'failed', reason: 'PIN entry locked' }, `Too many wrong PINs.\nTry again in ${Math.ceil(lockedMs / 60_000)} min.`, 'PIN entry locked.')
    if (p.intent.expiresAt <= Date.now()) return finish({ status: 'expired' }, 'Request expired.', 'Request expired.')
    askPin(what, digits => approve(digits), confirm)
  }
  const approve = async (digits: number[]) => {
    stage = 'committed'
    await busy('Checking PIN...')
    let r: Awaited<ReturnType<typeof unlock>>
    try {
      r = await unlock(e, guard, digits)
    } catch (err) {
      if (err instanceof GuardLocked) {
        const min = Math.ceil(err.retryAfterMs / 60_000)
        void api.lockout(min)
        return finish({ status: 'failed', reason: 'PIN guard locked' }, `PIN entry locked by the\nPIN guard for ${min} min.`, `The PIN guard locked PIN entry for ${min} min.`)
      }
      if (err instanceof GuardUnavailable)
        return finish({ status: 'failed', reason: 'PIN guard unavailable' }, `Cannot check the PIN:\n${err.message.slice(0, 60)}`, err.message)
      return finish({ status: 'failed', reason: 'wallet cannot be unlocked' }, 'Cannot unlock this wallet.\nSee your phone.', (err as Error).message)
    } finally {
      digits.fill(0)
    }
    if (!r.ok) {
      const local = await lockout.fail()
      // The guard's budget is the one that holds against a copied phone; show the tighter one.
      const left = Math.min(local.left, r.attemptsLeft)
      const lockedMs = local.lockedMs || (r.attemptsLeft === 0 ? 3_600_000 : 0)
      console.log(`[private-eye] wrong PIN; ${left} attempts left`)
      if (lockedMs) {
        stage = 'done'
        active = null
        void api.lockout(lockedMs / 60_000) // the server cancels the request and warns the user
        phone.status(`Too many wrong PINs. Locked for ${lockedMs / 60_000} min. Request cancelled.`)
        return idle(`Wrong PIN.\nToo many wrong PINs:\nlocked for ${lockedMs / 60_000} min.\n\nRequest cancelled. Tap to continue.`, home)
      }
      stage = 'review'
      phone.status(`Wrong PIN. ${left} ${left === 1 ? 'try' : 'tries'} left.`)
      return idle(
        `Wrong PIN.\n${left} ${left === 1 ? 'try' : 'tries'} left.\n\nTap to try again.`,
        enterPin,
        () => finish({ status: 'rejected' }, 'Request rejected.', 'Request rejected.'),
        'Double tap to reject.',
      )
    }
    await lockout.success()
    // Last check before signing: the request may have been cancelled in Telegram.
    if (!(await api.isOpen(intent.id).catch(() => false))) {
      wipe(r.keyPair)
      stage = 'done'
      active = null
      phone.status('Request was cancelled or expired. Nothing was sent.')
      return idle('Request cancelled\nor expired.\nNothing was sent.\n\nTap to continue.', home)
    }
    await busy('Signing and sending...')
    let normHash: string
    try {
      ;({ normHash } = await signAndSend(kv, e, p, r.keyPair))
    } catch (err) {
      wipe(r.keyPair)
      const m = (err as Error).message
      return finish({ status: 'failed', reason: m.slice(0, 100) }, `Send failed.\n${m.slice(0, 100)}`, `Send failed: ${m}`)
    }
    console.log(`[private-eye] broadcast; message hash ${normHash}`)
    phone.status('Sent. Waiting for the network...')
    await busy(`${what}\n\nSent. Waiting for the network...`)
    const tx = await waitForTransaction(normHash).catch(() => null)
    if (!tx) {
      phone.result(`Not confirmed yet. Message hash ${normHash}`)
      return finish(null, `${what}\n\nSent, not confirmed yet.\nCheck your phone.`, 'Sent, not confirmed yet.')
    }
    console.log(`[private-eye] tx ${tx.hash} success=${tx.success}`)
    phone.result(`Transaction ${tx.hash}`, explorerTx(tx.hash))
    if (tx.success)
      finish({ status: 'sent', txHash: tx.hash }, `Sent ${p.amountText} GRAM\nto ${p.label}\n\nTx ...${tx.hash.slice(-8)}\nLink is on your phone.`, `Sent ${p.amountText} GRAM to ${p.label}.`)
    else finish({ status: 'failed', reason: tx.reason }, `Transfer failed: ${tx.reason}`, `Transaction failed: ${tx.reason}`)
  }
  confirm()
}

phone.onPair(async code => {
  if (!enrolment) return
  try {
    await api.pair(code, enrolment.address, enrolment.publicKey)
    phone.pairing('paired')
    home()
  } catch (err) {
    phone.pairing('unpaired', `Pairing failed: ${(err as Error).message}`)
  }
})

phone.onUnpair(async () => {
  await api.unpair()
  home()
})

phone.onReset(async () => {
  await api.unpair()
  await clearEnrolment(kv)
  enrolment = null
  home()
})

// ---- input -----------------------------------------------------------------

glasses.onGesture((g: Gesture) => {
  if (mode.m === 'busy') return
  if (mode.m === 'idle') {
    if (g === 'press') onIdlePress()
    else if (g === 'double') onIdleDouble()
    else if (g === 'fg-enter') glasses.show(idleText)
    return
  }
  const { wheel, done } = mode
  if (g === 'up') wheel.up()
  else if (g === 'down') wheel.down()
  else if (g === 'double') return (wheel.cancel(), cancelTo())
  else if (g === 'press') {
    const r = wheel.press()
    if (r?.kind === 'done') return done(r.digits)
  } else if (g === 'fg-exit' || g === 'exit') {
    // Leaving mid-entry discards the digits; the request is shown again on return.
    wheel.cancel()
    if (active) seen.delete(active.intent.id)
    return home()
  }
  else return
  glasses.show(wheel.render())
})

home()
console.log('[private-eye] ready')
