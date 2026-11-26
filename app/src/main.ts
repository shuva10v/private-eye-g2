import './quiet' // must be first: filters raw input events out of the console
import { connectGlasses } from './glasses'
import { PinWheel } from './wheel'

// M1 demo: enter a PIN on the wheel; the app reports only whether it matched a
// fixed demo PIN, never the digits themselves.
const DEMO_PIN = [1, 2, 3, 4]
const IDLE = 'PIN Wheel - M1\n\nTap to enter a PIN.\nDemo PIN is 1234.\n\nDouble tap to exit.'

const mirror = document.createElement('pre')
mirror.style.cssText = 'color:#3CFA44;font:14px ui-monospace,monospace;padding:12px;margin:0'
document.querySelector('#app')!.append(mirror)

const glasses = await connectGlasses(IDLE)
let wheel: PinWheel | null = null

function show(text: string) {
  mirror.textContent = text
  return glasses.show(text)
}

function finish(message: string) {
  wheel = null
  show(`${message}\n\nTap to try again.\nDouble tap to exit.`)
}

glasses.onGesture(g => {
  if (!wheel) {
    if (g === 'press') {
      wheel = new PinWheel({ title: 'M1 demo - enter PIN' })
      show(wheel.render())
    } else if (g === 'double') {
      glasses.exitDialog()
    }
    return
  }
  if (g === 'up') wheel.up()
  else if (g === 'down') wheel.down()
  else if (g === 'double') return finish(wheel.cancel().kind === 'cancelled' ? 'Cancelled.' : '')
  else if (g === 'press') {
    const r = wheel.press()
    if (r?.kind === 'done') {
      const ok = r.digits.length === DEMO_PIN.length && r.digits.every((d, i) => d === DEMO_PIN[i])
      r.digits.fill(0)
      return finish(ok ? 'PIN entered: matches demo PIN.' : 'PIN entered: does not match.')
    }
  } else return
  show(wheel.render())
})
mirror.textContent = IDLE
