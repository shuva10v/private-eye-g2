// The PIN wheel. Pure state machine: gestures in, screen text out.
//
// Security rules for this file:
//  - Each digit's wheel starts at an independent uniform random position (randomDigit),
//    so the number and direction of swipes are independent of the PIN.
//  - Never log, store or send digits, start positions or the gesture sequence.
//    There are deliberately no console calls here (a test enforces it).
//  - Entered digits are shown only as progress dots.
import { randomDigit, type ByteSource } from './random'

export type WheelResult = { kind: 'done'; digits: number[] } | { kind: 'cancelled' }

export interface WheelOptions {
  length?: number
  title: string // what is being approved, shown on the top line
  hint?: string
  random?: ByteSource
}

export class PinWheel {
  readonly length: number
  private digits: number[] = []
  private pos: number
  private finished = false
  private readonly random?: ByteSource

  constructor(private readonly opts: WheelOptions) {
    this.length = opts.length ?? 4
    this.random = opts.random
    this.pos = randomDigit(this.random)
  }

  /** Swipe up: next digit (wraps 9 -> 0). */
  up(): void {
    if (!this.finished) this.pos = (this.pos + 1) % 10
  }

  /** Swipe down: previous digit (wraps 0 -> 9). */
  down(): void {
    if (!this.finished) this.pos = (this.pos + 9) % 10
  }

  /** Press: select the current digit. Returns the result when the PIN is complete. */
  press(): WheelResult | null {
    if (this.finished) return null
    this.digits.push(this.pos)
    if (this.digits.length < this.length) {
      this.pos = randomDigit(this.random) // fresh independent start for the next digit
      return null
    }
    this.finished = true
    const digits = this.digits
    this.digits = []
    this.pos = 0
    return { kind: 'done', digits }
  }

  /** Double press: abandon entry and forget everything entered so far. */
  cancel(): WheelResult {
    this.digits.fill(0)
    this.digits = []
    this.pos = 0
    this.finished = true
    return { kind: 'cancelled' }
  }

  get entered(): number {
    return this.digits.length
  }

  /** Current wheel position. Exposed for tests only. */
  get current(): number {
    return this.pos
  }

  render(): string {
    const p = this.pos
    const at = (d: number) => (p + d + 10) % 10
    // Vertical wheel, higher digits below: swiping up scrolls the next digit into the
    // marked centre row. Two neighbours either side.
    const pad = ' '.repeat(40)
    const progress = Array.from({ length: this.length }, (_, i) => (i < this.digits.length ? '●' : '○')).join(' ')
    // One line only: a wrapped title would push the wheel off the 288 px screen.
    const title = this.opts.title.length > 44 ? `${this.opts.title.slice(0, 41)}...` : this.opts.title
    return [
      title,
      '',
      `${pad}    ${at(-2)}`,
      `${pad}    ${at(-1)}`,
      `${pad}>  ${p}  <`,
      `${pad}    ${at(1)}`,
      `${pad}    ${at(2)}`,
      `PIN  ${progress}`,
      this.opts.hint ?? 'Swipe: turn   Tap: pick   Double tap: cancel',
    ].join('\n')
  }
}
