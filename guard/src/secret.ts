// Loads the OPRF master seed: from SSM Parameter Store (SecureString) on Lambda,
// or from OPRF_MASTER_SEED (hex) locally. Cached for the life of the container.
let cached: Uint8Array | null = null

export async function masterSeed(): Promise<Uint8Array> {
  if (cached) return cached
  let hex = process.env.OPRF_MASTER_SEED
  const param = process.env.OPRF_MASTER_SEED_PARAM
  if (!hex && param) {
    const { SSMClient, GetParameterCommand } = await import('@aws-sdk/client-ssm')
    const r = await new SSMClient({}).send(new GetParameterCommand({ Name: param, WithDecryption: true }))
    hex = r.Parameter?.Value
  }
  if (!hex || !/^[0-9a-f]{64,}$/i.test(hex.trim())) throw new Error('OPRF master seed missing or not hex (>= 32 bytes)')
  cached = Uint8Array.from(Buffer.from(hex.trim(), 'hex'))
  return cached
}
