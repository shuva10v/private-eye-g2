import { describe, expect, it } from 'vitest'
import { handleMessage, type BotDeps } from '../src/bot'
import { Store } from '../src/store'
import { memoryKV } from '../src/kv'

const OWN = '0:' + 'ab'.repeat(32)
const VOVA = '0:' + '11'.repeat(32)

function setup(names: Record<string, string> = { 'vova.ton': VOVA }) {
  const store = new Store(memoryKV())
  const deps: BotDeps = {
    store,
    resolveName: async n => names[n] ?? null,
    getBalance: async () => 1_949_011_462n,
    friendly: raw => `F(${raw.slice(-6)})`,
  }
  const pairChat = async (chatId: number) => (await store.pair(await store.newPairCode(chatId), OWN, 'cd'.repeat(32)))!.device
  return { store, deps, pairChat }
}

describe('bot', () => {
  it('/start gives a 6-digit pairing code', async () => {
    const { deps } = setup()
    expect(await handleMessage(deps, 1, '/start')).toMatch(/Pairing code: \d{6}/)
  })
  it('send before pairing asks to pair', async () => {
    const { deps } = setup()
    expect(await handleMessage(deps, 1, 'send 1 gram to vova.ton')).toMatch(/Not paired/)
  })
  it('send resolves the name and creates an intent for the paired device', async () => {
    const { deps, pairChat, store } = setup()
    const d = await pairChat(1)
    const reply = await handleMessage(deps, 1, 'send 1 gram to vova.ton "hi"')
    expect(reply).toMatch(/Send 1 GRAM to vova.ton/)
    expect(reply).toMatch(/Open your glasses to confirm/)
    const i = (await store.openIntent(d.id))!
    expect(i).toMatchObject({ name: 'vova.ton', address: VOVA, amountNano: '1000000000', comment: 'hi' })
  })
  it('accepts "ton" as the currency word', async () => {
    const { deps, pairChat } = setup()
    await pairChat(1)
    expect(await handleMessage(deps, 1, 'send 0.5 ton to vova.ton')).toMatch(/Send 0.5 GRAM/)
  })
  it('reports names that do not resolve and refuses sending to yourself', async () => {
    const { deps, pairChat } = setup({ 'me.ton': OWN })
    await pairChat(1)
    expect(await handleMessage(deps, 1, 'send 1 gram to nobody.ton')).toMatch(/Could not resolve nobody.ton/)
    expect(await handleMessage(deps, 1, 'send 1 gram to me.ton')).toMatch(/your own wallet/)
  })
  it('malformed send commands get the format hint', async () => {
    const { deps } = setup()
    expect(await handleMessage(deps, 1, 'send lots to vova')).toMatch(/send 1 gram to name.ton/)
  })
  it('/cancel cancels the open request, /balance shows the balance', async () => {
    const { deps, pairChat, store } = setup()
    const d = await pairChat(1)
    await handleMessage(deps, 1, 'send 1 gram to vova.ton')
    expect(await handleMessage(deps, 1, '/cancel')).toMatch(/Cancelled: Send 1 GRAM to vova.ton/)
    expect(await store.openIntent(d.id)).toBeNull()
    expect(await handleMessage(deps, 1, '/cancel')).toBe('Nothing to cancel.')
    expect(await handleMessage(deps, 1, '/balance')).toMatch(/1.949011462 GRAM/)
  })
  it('chats are isolated', async () => {
    const { deps, pairChat, store } = setup()
    await pairChat(1)
    const other = await pairChat(2)
    await handleMessage(deps, 1, 'send 1 gram to vova.ton')
    expect(await store.openIntent(other.id)).toBeNull()
  })
})
