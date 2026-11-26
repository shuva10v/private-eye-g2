import { describe, expect, it } from 'vitest'
import { assertTestnetEndpoint, assertTestnetGlobalId, DEFAULT_ENDPOINTS, MainnetRefused } from '../src/network'

describe('mainnet guard', () => {
  it('accepts the testnet endpoints', () => {
    expect(() => assertTestnetEndpoint(DEFAULT_ENDPOINTS.tonapi)).not.toThrow()
    expect(() => assertTestnetEndpoint(DEFAULT_ENDPOINTS.toncenter)).not.toThrow()
  })
  it('refuses mainnet and look-alike endpoints', () => {
    for (const url of [
      'https://tonapi.io',
      'https://toncenter.com/api/v2/jsonRPC',
      'https://mainnet.tonapi.io',
      'https://testnet.tonapi.io.evil.com',
      'https://testnet-tonapi.io',
      'http://testnet.tonapi.io', // not https
      'https://ton-mainnet.example/testnet.tonapi.io',
      'not a url',
    ])
      expect(() => assertTestnetEndpoint(url), url).toThrow(MainnetRefused)
  })
  it('refuses a chain that reports the mainnet global id', () => {
    expect(() => assertTestnetGlobalId(-3)).not.toThrow()
    expect(() => assertTestnetGlobalId(-239)).toThrow(MainnetRefused)
    expect(() => assertTestnetGlobalId(0)).toThrow(MainnetRefused)
  })
})
