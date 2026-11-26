// Thin wrapper over the SDK: one full-screen text container that captures input.
import {
  waitForEvenAppBridge,
  CreateStartUpPageContainer,
  TextContainerProperty,
  TextContainerUpgrade,
  type EvenAppBridge,
} from '@evenrealities/even_hub_sdk'
import { decodeEvent, type Gesture } from './input'

const MAIN = { containerID: 1, containerName: 'main' }

export interface Glasses {
  show(text: string): Promise<void>
  onGesture(fn: (g: Gesture) => void): void
  exitDialog(): void
  bridge: EvenAppBridge
}

export async function connectGlasses(initial: string): Promise<Glasses> {
  const bridge = await waitForEvenAppBridge()
  await bridge.createStartUpPageContainer(
    new CreateStartUpPageContainer({
      containerTotalNum: 1,
      textObject: [
        new TextContainerProperty({
          ...MAIN, xPosition: 0, yPosition: 0, width: 576, height: 288,
          borderWidth: 0, paddingLength: 12, content: initial, isEventCapture: 1,
        }),
      ],
    }),
  )
  // Serialise bridge calls; concurrent calls can break the BLE link.
  let queue: Promise<unknown> = Promise.resolve()
  let latest = initial
  return {
    bridge,
    show(text) {
      latest = text
      const p = queue.then(() =>
        // Skip stale frames if gestures arrive faster than the link draws.
        latest === text ? bridge.textContainerUpgrade(new TextContainerUpgrade({ ...MAIN, content: text })) : null,
      )
      queue = p.catch(() => null)
      return p.then(() => undefined)
    },
    onGesture(fn) {
      bridge.onEvenHubEvent(e => {
        const g = decodeEvent(e)
        if (g) fn(g)
      })
    },
    exitDialog() {
      bridge.shutDownPageContainer(1)
    },
  }
}
