import './quiet' // must be first: filters raw input events out of the console
import './polyfill'
import { connectGlasses } from './glasses'
import { PinWheel } from './wheel'
import { mountPhone } from './phone'
import { bridgeKV, mirrorKV, webKV, clearEnrolment, loadEnrolment, type Enrolment } from './storage'
import { enrol, unlock } from './enrol'
import { wipe } from './keys'
import { Lockout } from './lockout'
import { PayError, prepare, signAndSend, type Prepared } from './pay'
import { assertTestnet, explorerTx, waitForTransaction } from './ton'
import type { Gesture } from './input'
import type { Intent } from '@pinwheel/shared'

const phone = mountPhone()
const glasses = await connectGlasses('PIN Wheel\n\nStarting...')
const kv = mirrorKV(bridgeKV(glasses.bridge), webKV())
const lockout = new Lockout(kv)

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
  console.log(`[pinwheel] refusing to start: ${msg}`)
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

// M3: a hard-coded payment request. M4 replaces this with intents from the bot.
function demoIntent(): Intent {
  return {
    id: crypto.randomUUID(),
    name: 'test wallet',
    address: '0QD9IzZvb59a4-luDvzMpIeg4hwwIPevM3fcnykNbmyREx7z',
    amountNano: '50000000', // 0.05 GRAM
    comment: 'PIN Wheel M3',
    nonce: crypto.randomUUID(),
    expiresAt: Date.now() + 10 * 60_000,
  }
}

// ---- flows -----------------------------------------------------------------

function home() {
  if (!enrolment) {
    phone.status('Not set up. Choose a PIN on the glasses.')
    phone.wallet(null)
    return idle('Welcome to PIN Wheel\n\nTap to choose a 4-digit PIN.\nYou will enter it twice.', setup)
  }
  phone.status('Ready.')
  phone.wallet(enrolment.address, 'Fund it from the testnet faucet: @testgiver_ton_bot')
  console.log(`[pinwheel] wallet ${enrolment.address}`)
  idle(`PIN Wheel\n\nWallet ...${tail(enrolment.address)}\n\nTap to pay the demo request.`, () => pay(demoIntent()))
}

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
        const { enrolment: e, ms } = await enrol(kv, first)
        enrolment = e
        console.log(`[pinwheel] enrolled; key derivation took ${ms} ms`)
        console.log(`[pinwheel] wallet ${e.address}`)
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
  await busy('Checking the request...')
  let p: Prepared
  try {
    p = await prepare(kv, e, intent)
  } catch (err) {
    const msg = err instanceof PayError ? err.message : `Network error: ${(err as Error).message}`
    phone.status(msg)
    return idle(`${msg.slice(0, 160)}\n\nTap to go back.`, home)
  }
  const what = `Send ${p.amountText} GRAM to ${p.intent.name}`
  const confirm = () => {
    const left = Math.max(0, Math.round((p.intent.expiresAt - Date.now()) / 60_000))
    idle(
      `Send ${p.amountText} GRAM\nto ${p.intent.name}\naddress ...${p.addressTail}\n${p.intent.comment ? `"${p.intent.comment}"\n` : ''}Expires in ${left} min\n\nTap to approve with your PIN.`,
      enterPin,
      reject,
      'Double tap to reject.',
    )
  }
  const reject = () => {
    phone.status('Request rejected.')
    idle('Request rejected.\n\nTap to continue.', home)
  }
  const enterPin = async () => {
    const lockedMs = await lockout.remainingMs()
    if (lockedMs > 0) return idle(`Too many wrong PINs.\nTry again in ${Math.ceil(lockedMs / 60_000)} min.\n\nTap to go back.`, home)
    if (p.intent.expiresAt <= Date.now()) return idle('Request expired.\n\nTap to go back.', home)
    askPin(what, digits => approve(digits), confirm)
  }
  const approve = async (digits: number[]) => {
    await busy('Checking PIN...')
    let r: Awaited<ReturnType<typeof unlock>>
    try {
      r = await unlock(e, digits)
    } catch (err) {
      phone.status((err as Error).message)
      return idle('Cannot unlock this wallet.\nSee your phone.\n\nTap to go back.', home)
    } finally {
      digits.fill(0)
    }
    if (!r.ok) {
      const { left, lockedMs } = await lockout.fail()
      console.log(`[pinwheel] wrong PIN; ${left} attempts left`)
      if (lockedMs) {
        phone.status(`Too many wrong PINs. Locked for ${lockedMs / 60_000} min. Request cancelled.`)
        // M4: tell the server so the bot can warn the user.
        return idle(`Wrong PIN.\nToo many wrong PINs:\nlocked for ${lockedMs / 60_000} min.\n\nRequest cancelled. Tap to go back.`, home)
      }
      phone.status(`Wrong PIN. ${left} ${left === 1 ? 'try' : 'tries'} left.`)
      return idle(`Wrong PIN.\n${left} ${left === 1 ? 'try' : 'tries'} left.\n\nTap to try again.`, enterPin, reject, 'Double tap to reject.')
    }
    await lockout.success()
    await busy('Signing and sending...')
    let normHash: string
    try {
      ;({ normHash } = await signAndSend(kv, e, p, r.keyPair))
    } catch (err) {
      wipe(r.keyPair)
      phone.status(`Send failed: ${(err as Error).message}`)
      return idle(`Send failed.\n${(err as Error).message.slice(0, 100)}\n\nTap to go back.`, home)
    }
    console.log(`[pinwheel] broadcast; message hash ${normHash}`)
    phone.status('Sent. Waiting for the network...')
    await busy(`${what}\n\nSent. Waiting for the network...`)
    const tx = await waitForTransaction(normHash).catch(() => null)
    if (!tx) {
      phone.result(`Not confirmed yet. Message hash ${normHash}`)
      return idle(`${what}\n\nSent, not confirmed yet.\nCheck your phone.\n\nTap to continue.`, home)
    }
    console.log(`[pinwheel] tx ${tx.hash} success=${tx.success}`)
    phone.status(tx.success ? `Sent ${p.amountText} GRAM to ${p.intent.name}.` : `Transaction failed: ${tx.reason}`)
    phone.result(`Transaction ${tx.hash}`, explorerTx(tx.hash))
    idle(
      tx.success
        ? `Sent ${p.amountText} GRAM\nto ${p.intent.name}\n\nTx ...${tx.hash.slice(-8)}\nLink is on your phone.\n\nTap to continue.`
        : `Transfer failed: ${tx.reason}\n\nTap to continue.`,
      home,
    )
  }
  confirm()
}

phone.onReset(async () => {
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
  } else if (g === 'fg-exit' || g === 'exit') return (wheel.cancel(), home())
  else return
  glasses.show(wheel.render())
})

home()
console.log('[pinwheel] ready')
