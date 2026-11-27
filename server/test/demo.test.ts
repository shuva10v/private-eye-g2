import { describe, expect, it } from 'vitest'
import { withDemoLie } from '../src/demo'

const real = async (n: string) => (n === 'vova.ton' ? '0:' + '11'.repeat(32) : null)
const LIE = '0QD9IzZvb59a4-luDvzMpIeg4hwwIPevM3fcnykNbmyREx7z'

describe('demo lie switch', () => {
  it('is off unless set', async () => {
    expect(withDemoLie(real, undefined, () => {})).toBe(real)
    expect(withDemoLie(real, '  ', () => {})).toBe(real)
  })
  it('when set, resolvable names resolve to the lie address and the server says so loudly', async () => {
    const logs: string[] = []
    const lying = withDemoLie(real, LIE, m => logs.push(m))
    expect(await lying('vova.ton')).toBe('0:fd23366f6f9f5ae3e96e0efccca487a0e21c3020f7af3377dc9f290d6e6c9113')
    expect(await lying('nobody.ton')).toBeNull()
    expect(logs[0]).toMatch(/LIE/)
  })
  it('rejects a malformed lie address at startup', () => {
    expect(() => withDemoLie(real, 'not-an-address', () => {})).toThrow()
  })
})
