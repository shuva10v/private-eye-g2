// M0: hello glasses. Shows that swipe up, swipe down, press and double press
// are each received and told apart.
import {
  waitForEvenAppBridge,
  CreateStartUpPageContainer,
  TextContainerProperty,
  TextContainerUpgrade,
} from '@evenrealities/even_hub_sdk'
import { decodeEvent, type Gesture } from './input'

const MAIN = { containerID: 1, containerName: 'main' }
const counts: Record<string, number> = { up: 0, down: 0, press: 0, double: 0 }
let last = '-'

function screen(): string {
  return [
    'PIN Wheel - M0 input check',
    '',
    `Swipe up:      ${counts.up}`,
    `Swipe down:    ${counts.down}`,
    `Press:         ${counts.press}`,
    `Double press:  ${counts.double}`,
    '',
    `Last: ${last}`,
  ].join('\n')
}

document.querySelector('#app')!.innerHTML =
  '<pre id="mirror" style="color:#3CFA44;font:14px ui-monospace,monospace;padding:12px"></pre>'
const mirror = document.querySelector('#mirror')!

const bridge = await waitForEvenAppBridge()
const created = await bridge.createStartUpPageContainer(
  new CreateStartUpPageContainer({
    containerTotalNum: 1,
    textObject: [
      new TextContainerProperty({
        ...MAIN, xPosition: 0, yPosition: 0, width: 576, height: 288,
        borderWidth: 0, paddingLength: 12, content: screen(), isEventCapture: 1,
      }),
    ],
  }),
)
console.log('[m0] createStartUpPageContainer ->', created)
mirror.textContent = screen()

let busy = Promise.resolve<unknown>(null)
function render() {
  const content = screen()
  mirror.textContent = content
  // Serialise bridge calls; concurrent calls can break the BLE link.
  busy = busy.then(() => bridge.textContainerUpgrade(new TextContainerUpgrade({ ...MAIN, content })))
}

const labels: Partial<Record<Gesture, string>> = {
  up: 'swipe up', down: 'swipe down', press: 'press', double: 'double press',
}

bridge.onEvenHubEvent(e => {
  const g = decodeEvent(e)
  if (!g) return
  console.log('[m0] gesture:', g)
  if (g in counts) {
    counts[g]++
    last = labels[g]!
    render()
  }
})
