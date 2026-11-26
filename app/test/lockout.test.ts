import { describe, expect, it } from 'vitest'
import { BASE_LOCK_MS, Lockout } from '../src/lockout'
import { memoryKV } from '../src/storage'

describe('Lockout', () => {
  it('locks after three wrong PINs, with a doubling cool-down', async () => {
    let t = 1_000_000
    const l = new Lockout(memoryKV(), () => t)
    expect(await l.fail()).toEqual({ left: 2, lockedMs: 0 })
    expect(await l.fail()).toEqual({ left: 1, lockedMs: 0 })
    expect(await l.fail()).toEqual({ left: 0, lockedMs: BASE_LOCK_MS })
    expect(await l.remainingMs()).toBe(BASE_LOCK_MS)
    t += BASE_LOCK_MS
    expect(await l.remainingMs()).toBe(0)
    await l.fail()
    await l.fail()
    expect((await l.fail()).lockedMs).toBe(2 * BASE_LOCK_MS)
  })

  it('a correct PIN resets the counter', async () => {
    const l = new Lockout(memoryKV())
    await l.fail()
    await l.fail()
    await l.success()
    expect(await l.fail()).toEqual({ left: 2, lockedMs: 0 })
  })

  it('survives a restart (state is in storage)', async () => {
    const kv = memoryKV()
    await new Lockout(kv).fail()
    await new Lockout(kv).fail()
    expect((await new Lockout(kv).fail()).left).toBe(0)
    expect(await new Lockout(kv).remainingMs()).toBeGreaterThan(0)
  })

  it('an unreadable record counts as locked', async () => {
    const kv = memoryKV()
    await kv.set('pinwheel.lockout', '{corrupt')
    expect(await new Lockout(kv).remainingMs()).toBeGreaterThan(0)
  })
})
