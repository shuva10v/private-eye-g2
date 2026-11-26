import { describe, expect, it } from 'vitest'
import { decodeEvent } from '../src/input'

// Event shapes as observed from the simulator (M0).
describe('decodeEvent', () => {
  it('maps the four gestures', () => {
    expect(decodeEvent({ textEvent: { containerID: 1, containerName: 'main', eventType: 1 } } as never)).toBe('up')
    expect(decodeEvent({ textEvent: { containerID: 1, containerName: 'main', eventType: 2 } } as never)).toBe('down')
    expect(decodeEvent({ sysEvent: { eventSource: 1 } } as never)).toBe('press') // eventType 0 omitted
    expect(decodeEvent({ sysEvent: { eventType: 3, eventSource: 1 } } as never)).toBe('double')
  })
  it('maps lifecycle events and ignores the rest', () => {
    expect(decodeEvent({ sysEvent: { eventType: 4 } } as never)).toBe('fg-enter')
    expect(decodeEvent({ sysEvent: { eventType: 5 } } as never)).toBe('fg-exit')
    expect(decodeEvent({ sysEvent: { eventType: 6 } } as never)).toBe('exit')
    expect(decodeEvent({ sysEvent: { eventType: 7 } } as never)).toBe('exit')
    expect(decodeEvent({ audioEvent: {} } as never)).toBeNull()
    expect(decodeEvent({} as never)).toBeNull()
  })
})
