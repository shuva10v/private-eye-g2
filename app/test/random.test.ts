import { describe, expect, it } from 'vitest'
import { randomDigit, type ByteSource } from '../src/random'
import { chiSquare, CHI2_CRIT_DF9 } from './stats'

function bytes(...seq: number[]): ByteSource {
  let i = 0
  return buf => {
    buf[0] = seq[i++]
    return buf
  }
}

describe('randomDigit', () => {
  it('maps the accepted byte range onto 0..9 exactly evenly (exhaustive)', () => {
    const counts = Array(10).fill(0)
    for (let b = 0; b < 256; b++) {
      let used = 0
      const d = randomDigit(buf => ((buf[0] = used++ === 0 ? b : 0), buf))
      if (b < 250) counts[d]++
      else expect(used).toBe(2) // rejected: a second byte was drawn
    }
    expect(counts).toEqual(Array(10).fill(25))
  })

  it('rejects bytes 250..255 and draws again', () => {
    expect(randomDigit(bytes(250, 255, 253, 7))).toBe(7)
    expect(randomDigit(bytes(249))).toBe(9)
  })

  it('is uniform over many CSPRNG samples (chi-square, p=0.001)', () => {
    const counts = Array(10).fill(0)
    for (let i = 0; i < 200_000; i++) counts[randomDigit()]++
    expect(chiSquare(counts)).toBeLessThan(CHI2_CRIT_DF9)
  })
})
