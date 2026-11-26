import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PinWheel } from '../src/wheel'
import { chiSquare, CHI2_CRIT_DF9, CHI2_CRIT_DF99 } from './stats'

const fixed = (d: number) => (buf: Uint8Array) => ((buf[0] = d), buf)

/** Turn the wheel to `target` by the shortest path, then press. */
function enter(w: PinWheel, target: number) {
  const fwd = (target - w.current + 10) % 10
  if (fwd <= 5) for (let i = 0; i < fwd; i++) w.up()
  else for (let i = 0; i < 10 - fwd; i++) w.down()
  return w.press()
}

describe('PinWheel', () => {
  it('returns the four entered digits', () => {
    const w = new PinWheel({ title: 't' })
    const pin = [7, 0, 3, 9]
    let r = null
    for (const d of pin) r = enter(w, d)
    expect(r).toEqual({ kind: 'done', digits: pin })
  })

  it('wraps 9 -> 0 going up and 0 -> 9 going down', () => {
    const w = new PinWheel({ title: 't', random: fixed(9) })
    expect(w.current).toBe(9)
    w.up()
    expect(w.current).toBe(0)
    w.down()
    expect(w.current).toBe(9)
    for (let i = 0; i < 10; i++) w.up()
    expect(w.current).toBe(9) // a full turn is the identity
  })

  it('cancel forgets entered digits and ignores further input', () => {
    const w = new PinWheel({ title: 't' })
    enter(w, 1)
    enter(w, 2)
    expect(w.entered).toBe(2)
    expect(w.cancel()).toEqual({ kind: 'cancelled' })
    expect(w.entered).toBe(0)
    expect(w.press()).toBeNull()
    w.up()
    expect(w.press()).toBeNull()
  })

  it('first-digit start positions are uniform (chi-square, p=0.001)', () => {
    const counts = Array(10).fill(0)
    for (let i = 0; i < 100_000; i++) counts[new PinWheel({ title: 't' }).current]++
    expect(chiSquare(counts)).toBeLessThan(CHI2_CRIT_DF9)
  })

  it('later starts are uniform and independent of the previous start (chi-square on pairs)', () => {
    const pairs = Array(100).fill(0)
    for (let i = 0; i < 100_000; i++) {
      const w = new PinWheel({ title: 't' })
      const a = w.current
      w.press()
      pairs[a * 10 + w.current]++
    }
    expect(chiSquare(pairs)).toBeLessThan(CHI2_CRIT_DF99)
  })

  it('the swipe offset needed is uniform whatever the PIN digit (what an observer sees)', () => {
    for (const digit of [0, 5, 9]) {
      const offsets = Array(10).fill(0)
      for (let i = 0; i < 50_000; i++) offsets[(digit - new PinWheel({ title: 't' }).current + 10) % 10]++
      expect(chiSquare(offsets)).toBeLessThan(CHI2_CRIT_DF9)
    }
  })

  it('the screen depends only on the wheel position and count entered, never on entered digits', () => {
    const a = new PinWheel({ title: 't', random: fixed(4) })
    const b = new PinWheel({ title: 't', random: fixed(4) })
    enter(a, 1)
    enter(b, 8)
    expect(a.render()).toBe(b.render())
    expect(a.render()).toContain('● ○ ○ ○')
  })
})

describe('nothing sensitive is logged', () => {
  afterEach(() => vi.restoreAllMocks())

  it('wheel and random sources contain no logging, storage or network calls', () => {
    for (const f of ['wheel.ts', 'random.ts']) {
      const src = readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8')
      expect(src, f).not.toMatch(/console\.|localStorage|sessionStorage|fetch\(|XMLHttpRequest|setLocalStorage/)
    }
  })

  it('a full PIN entry writes nothing to the console', () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug', 'trace'] as const).map(l => vi.spyOn(console, l))
    const w = new PinWheel({ title: 't' })
    for (const d of [4, 4, 2, 1]) enter(w, d)
    w.render()
    for (const s of spies) expect(s).not.toHaveBeenCalled()
  })

  it('the console filter drops raw input events from the bridge but keeps other logs', async () => {
    const seen: unknown[][] = []
    const orig = console.log
    console.log = (...a: unknown[]) => void seen.push(a)
    try {
      vi.resetModules()
      await import('../src/quiet')
      console.log('[EvenAppBridge] EvenHub event: {"textEvent":{"eventType":1}}')
      console.log('[EvenAppBridge] Bridge initialized')
    } finally {
      console.log = orig
    }
    expect(seen).toEqual([['[EvenAppBridge] Bridge initialized']])
  })
})

describe('layout', () => {
  it('keeps the title to one line and the screen to 9 lines', () => {
    const w = new PinWheel({ title: 'Send 0.05 GRAM to ' + 'x'.repeat(60) })
    const lines = w.render().split('\n')
    expect(lines[0].length).toBeLessThanOrEqual(44)
    expect(lines).toHaveLength(9)
  })
})
