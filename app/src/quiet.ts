// The Even bridge layer logs every raw input event ("[EvenAppBridge] EvenHub event: {...}").
// During PIN entry that would be a log of the gesture sequence, so drop those lines.
// Import this module first so the filter is installed before anything else logs.
const BLOCK = /^\[EvenAppBridge\] EvenHub event/

for (const level of ['log', 'debug', 'info', 'warn'] as const) {
  const original = console[level].bind(console)
  console[level] = (...args: unknown[]) => {
    if (typeof args[0] === 'string' && BLOCK.test(args[0])) return
    original(...args)
  }
}
export {}
