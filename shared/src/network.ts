// Testnet guard. Hackathon rule: never send, sign or broadcast on mainnet.
// Endpoints must be on this allowlist, and the chain itself must report global id -3.
export const TESTNET_GLOBAL_ID = -3
export const MAINNET_GLOBAL_ID = -239

export const TESTNET_HOSTS = ['testnet.tonapi.io', 'testnet.toncenter.com'] as const

export const DEFAULT_ENDPOINTS = {
  tonapi: 'https://testnet.tonapi.io',
  toncenter: 'https://testnet.toncenter.com/api/v2/jsonRPC',
  toncenterV3: 'https://testnet.toncenter.com/api/v3',
  explorer: 'https://testnet.tonviewer.com',
}

export class MainnetRefused extends Error {}

/** Throw unless the URL is https on a known testnet host. */
export function assertTestnetEndpoint(url: string): void {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    throw new MainnetRefused(`not a URL: ${url}`)
  }
  if (u.protocol !== 'https:' || !(TESTNET_HOSTS as readonly string[]).includes(u.hostname))
    throw new MainnetRefused(`refusing non-testnet endpoint: ${u.host}`)
}

/** Throw unless the chain's global id (config param 19) is the testnet one. */
export function assertTestnetGlobalId(id: number): void {
  if (id !== TESTNET_GLOBAL_ID) throw new MainnetRefused(`network global id is ${id}, expected testnet (-3)`)
}
