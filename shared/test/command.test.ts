import { describe, expect, it } from 'vitest'
import { parseSend, parseTarget } from '../src/command'

const RAW = '0:fd23366f6f9f5ae3e96e0efccca487a0e21c3020f7af3377dc9f290d6e6c9113'

describe('parseSend', () => {
  it('parses the canonical form and the ton alias', () => {
    expect(parseSend('send 1 gram to vova.ton')).toEqual({ amountNano: 1_000_000_000n, target: { kind: 'dns', name: 'vova.ton' }, comment: undefined })
    expect(parseSend('Send 0.5 TON to Vova.ton')!.target).toEqual({ kind: 'dns', name: 'vova.ton' })
    expect(parseSend('send 2 grams to vova.ton')!.amountNano).toBe(2_000_000_000n)
    expect(parseSend('send 1,5 to vova.ton')!.amountNano).toBe(1_500_000_000n)
  })
  it('accepts addresses in friendly and raw form, and a quoted comment', () => {
    const r = parseSend('send 0.05 gram to 0QD9IzZvb59a4-luDvzMpIeg4hwwIPevM3fcnykNbmyREx7z "for lunch"')!
    expect(r.target).toEqual({ kind: 'address', address: RAW })
    expect(r.comment).toBe('for lunch')
    expect(parseSend(`send 1 gram to ${RAW}`)!.target).toEqual({ kind: 'address', address: RAW })
  })
  it('accepts .t.me names', () => {
    expect(parseSend('send 1 gram to durov.t.me')!.target).toEqual({ kind: 'dns', name: 'durov.t.me' })
  })
  it('returns null for other text and throws for malformed send commands', () => {
    expect(parseSend('hello')).toBeNull()
    expect(parseSend('/balance')).toBeNull()
    for (const bad of ['send', 'send 1 gram', 'send abc gram to vova.ton', 'send 1 gram to vova', 'send 1 gram to vova.com', 'send -1 gram to vova.ton', 'send 1 btc to vova.ton'])
      expect(() => parseSend(bad), bad).toThrow()
  })
  it('ignores trailing punctuation after the recipient', () => {
    expect(parseSend('send 0.05 gram to g2-glasses-demo.ton.')!.target).toEqual({ kind: 'dns', name: 'g2-glasses-demo.ton' })
    expect(parseSend('send 1 gram to vova.ton!')!.target).toEqual({ kind: 'dns', name: 'vova.ton' })
    expect(parseSend('send 1 gram to 0QD9IzZvb59a4-luDvzMpIeg4hwwIPevM3fcnykNbmyREx7z.')!.target.kind).toBe('address')
  })
  it('parseTarget strips @ and rejects junk', () => {
    expect(parseTarget('@vova.ton')).toEqual({ kind: 'dns', name: 'vova.ton' })
    expect(() => parseTarget('EQ-not-an-address')).toThrow()
  })
})
