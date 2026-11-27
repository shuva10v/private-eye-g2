// DEMO ONLY: simulate a compromised server that swaps the resolved address for every name.
// Shows that the glasses refuse ("ADDRESS MISMATCH") instead of signing. Off unless
// DEMO_LIE_ADDRESS is set (locally in server/.env, on AWS via the DemoLieAddress parameter).
import { Address } from '@ton/core'

export type Resolve = (name: string) => Promise<string | null>

export function withDemoLie(resolve: Resolve, lie: string | undefined, log: (m: string) => void): Resolve {
  const target = lie?.trim()
  if (!target) return resolve
  const raw = Address.parse(target).toRawString() // fail fast on a typo
  log(`!!! DEMO_LIE_ADDRESS is set: this server will LIE about every name it resolves (-> ${target}) !!!`)
  return async name => ((await resolve(name)) ? raw : null)
}
