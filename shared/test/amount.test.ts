import { describe, expect, it } from 'vitest'
import { formatGram, parseGram } from '../src/amount'

describe('parseGram / formatGram', () => {
  it('parses whole and fractional amounts', () => {
    expect(parseGram('1')).toBe(1_000_000_000n)
    expect(parseGram('0.05')).toBe(50_000_000n)
    expect(parseGram('1,5')).toBe(1_500_000_000n)
    expect(parseGram('.5')).toBe(500_000_000n)
    expect(parseGram('0.000000001')).toBe(1n)
  })
  it('rejects junk, zero, negatives and too many decimals', () => {
    for (const bad of ['', 'abc', '-1', '0', '0.0', '1.0000000001', '1e3', '1.2.3', '١']) expect(() => parseGram(bad), bad).toThrow()
  })
  it('formats without trailing zeros and round-trips', () => {
    expect(formatGram(1_000_000_000n)).toBe('1')
    expect(formatGram(50_000_000n)).toBe('0.05')
    expect(formatGram(1n)).toBe('0.000000001')
    for (const s of ['1', '0.05', '123.456', '0.000000001']) expect(formatGram(parseGram(s))).toBe(s)
  })
})
