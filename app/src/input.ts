import { OsEventTypeList, type EvenHubEvent } from '@evenrealities/even_hub_sdk'

export type Gesture = 'up' | 'down' | 'press' | 'double' | 'fg-enter' | 'fg-exit' | 'exit'

// Map a raw SDK event to a gesture. With a text container capturing input:
// swipes arrive on textEvent (1 = up, 2 = down); presses arrive on sysEvent
// (0, omitted by protobuf, = press; 3 = double press). Lifecycle events are on sysEvent too.
export function decodeEvent(e: EvenHubEvent): Gesture | null {
  if (e.textEvent) {
    const t = e.textEvent.eventType
    if (t === OsEventTypeList.SCROLL_TOP_EVENT) return 'up'
    if (t === OsEventTypeList.SCROLL_BOTTOM_EVENT) return 'down'
    return null
  }
  if (e.sysEvent) {
    switch (e.sysEvent.eventType ?? OsEventTypeList.CLICK_EVENT) {
      case OsEventTypeList.CLICK_EVENT: return 'press'
      case OsEventTypeList.DOUBLE_CLICK_EVENT: return 'double'
      case OsEventTypeList.FOREGROUND_ENTER_EVENT: return 'fg-enter'
      case OsEventTypeList.FOREGROUND_EXIT_EVENT: return 'fg-exit'
      case OsEventTypeList.ABNORMAL_EXIT_EVENT:
      case OsEventTypeList.SYSTEM_EXIT_EVENT: return 'exit'
    }
  }
  return null
}
