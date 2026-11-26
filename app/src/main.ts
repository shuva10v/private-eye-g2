import './quiet' // must be first: filters raw input events out of the console
import './polyfill'
import { connectGlasses } from './glasses'
import { PinWheel } from './wheel'
import { mountPhone } from './phone'
import { bridgeKV, mirrorKV, webKV, clearEnrolment, loadEnrolment, type Enrolment } from './storage'
import { enrol, unlock } from './enrol'
import { wipe } from './keys'
import type { Gesture } from './input'

const phone = mountPhone()
const glasses = await connectGlasses('PIN Wheel\n\nStarting...')
const kv = mirrorKV(bridgeKV(glasses.bridge), webKV())

let enrolment: Enrolment | null = null
try {
  enrolment = await loadEnrolment(kv)
} catch (err) {
  phone.status(`Stored wallet unreadable: ${(err as Error).message}`)
}

// ---- screens ---------------------------------------------------------------

type Mode =
  | { m: 'idle' }
  | { m: 'wheel'; wheel: PinWheel; done: (digits: number[]) => void }
  | { m: 'busy' }
let mode: Mode = { m: 'idle' }
let idleText = ''
let onIdlePress: () => void = () => {}

const tail = (a: string) => a.slice(-4)

function idle(text: string, onPress: () => void) {
  mode = { m: 'idle' }
  idleText = text
  onIdlePress = onPress
  glasses.show(`${text}\n\nDouble tap to exit.`)
}

function askPin(title: string, done: (digits: number[]) => void, onCancel: () => void) {
  const wheel = new PinWheel({ title })
  mode = { m: 'wheel', wheel, done }
  cancelTo = onCancel
  glasses.show(wheel.render())
}
let cancelTo: () => void = () => {}

function busy(text: string) {
  mode = { m: 'busy' }
  glasses.show(text)
}

// ---- flows -----------------------------------------------------------------

function home() {
  if (!enrolment) {
    phone.status('Not set up. Choose a PIN on the glasses.')
    phone.wallet(null)
    return idle('Welcome to PIN Wheel\n\nTap to choose a 4-digit PIN.\nYou will enter it twice.', setup)
  }
  phone.status('Ready.')
  console.log(`[pinwheel] wallet ${enrolment.address}`)
  phone.wallet(enrolment.address, 'Fund it from the testnet faucet: @testgiver_ton_bot')
  idle(`PIN Wheel\n\nWallet ...${tail(enrolment.address)}\n\nTap to check your PIN.`, checkPin)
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
        idle(`Wallet ready\n\nAddress ends ...${tail(e.address)}\nFull address is on your phone.\n\nTap to check your PIN.`, checkPin)
      } catch (err) {
        phone.status(`Setup failed: ${(err as Error).message}`)
        idle('Setup failed.\n\nTap to try again.', setup)
      } finally {
        first.fill(0)
      }
    }, () => (first.fill(0), home()))
  }, home)
}

function checkPin() {
  const e = enrolment!
  askPin('Check PIN', async digits => {
    busy('Checking...')
    try {
      const r = await unlock(e, digits)
      if (r.ok) wipe(r.keyPair)
      console.log(`[pinwheel] PIN check ${r.ok ? 'ok' : 'failed'}; derivation ${r.ms} ms`)
      phone.status(`PIN check: ${r.ok ? 'correct' : 'wrong'} (${r.ms} ms)`)
      idle(r.ok ? 'PIN correct.\n\nTap to check again.' : 'Wrong PIN.\n\nTap to try again.', checkPin)
    } catch (err) {
      phone.status((err as Error).message)
      home()
    } finally {
      digits.fill(0)
    }
  }, home)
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
    else if (g === 'double') glasses.exitDialog()
    else if (g === 'fg-enter') glasses.show(`${idleText}\n\nDouble tap to exit.`)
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
