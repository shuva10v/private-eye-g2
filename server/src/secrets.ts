// Secrets: from SSM Parameter Store (SecureString) on Lambda, from env vars locally.
const cache = new Map<string, string>()

export async function secret(envName: string, paramEnvName: string, required = true): Promise<string | undefined> {
  const direct = process.env[envName]
  if (direct) return direct
  const param = process.env[paramEnvName]
  if (!param) {
    if (required) throw new Error(`${envName} or ${paramEnvName} must be set`)
    return undefined
  }
  if (cache.has(param)) return cache.get(param)
  const { SSMClient, GetParameterCommand } = await import('@aws-sdk/client-ssm')
  const r = await new SSMClient({}).send(new GetParameterCommand({ Name: param, WithDecryption: true }))
  const v = r.Parameter?.Value?.trim()
  if (!v && required) throw new Error(`SSM parameter ${param} is empty`)
  if (v) cache.set(param, v)
  return v
}
