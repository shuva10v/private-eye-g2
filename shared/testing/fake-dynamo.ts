// A tiny in-memory stand-in for DynamoDBClient that understands exactly the commands and
// condition expressions our adapters use. Not DynamoDB: the deployed smoke test covers that.
import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb'

type Attr = { S?: string; N?: string }
type Item = Record<string, Attr>

export function fakeDynamo() {
  const tables = new Map<string, Map<string, Item>>()
  const t = (name: string) => tables.get(name) ?? (tables.set(name, new Map()), tables.get(name)!)
  const keyOf = (k: Item) => JSON.stringify(k)

  function check(cond: string | undefined, cur: Item | undefined, vals: Item = {}, names: Record<string, string> = {}) {
    if (!cond) return true
    const attr = (n: string) => cur?.[names[n] ?? n]
    return cond.split(' OR ').some(part => {
      part = part.trim()
      let m
      if ((m = /^attribute_not_exists\((\w+)\)$/.exec(part))) return !cur || !cur[m[1]]
      if ((m = /^attribute_exists\((\w+)\)$/.exec(part))) return !!cur && !!cur[m[1]]
      if ((m = /^(#?\w+) = (:\w+)$/.exec(part))) return attr(m[1])?.N === vals[m[2]].N
      if ((m = /^(#?\w+) <= (:\w+)$/.exec(part))) return attr(m[1]) !== undefined && Number(attr(m[1])!.N) <= Number(vals[m[2]].N)
      throw new Error(`fakeDynamo: unsupported condition "${part}"`)
    })
  }
  const fail = () => {
    throw new ConditionalCheckFailedException({ message: 'conditional check failed', $metadata: {} })
  }

  const client = {
    calls: [] as { op: string; input: any }[],
    async send(cmd: any) {
      const op = cmd.constructor.name as string
      const i = cmd.input
      this.calls.push({ op, input: i })
      await Promise.resolve() // let concurrent callers interleave, like real I/O
      const tab = t(i.TableName)
      if (op === 'GetItemCommand') return { Item: structuredClone(tab.get(keyOf(i.Key))) }
      if (op === 'PutItemCommand') {
        const keyName = 'pk' in i.Item ? 'pk' : 'walletId'
        const k = keyOf({ [keyName]: i.Item[keyName] })
        if (!check(i.ConditionExpression, tab.get(k), i.ExpressionAttributeValues, i.ExpressionAttributeNames)) fail()
        tab.set(k, structuredClone(i.Item))
        return {}
      }
      if (op === 'DeleteItemCommand') {
        const k = keyOf(i.Key)
        const cur = tab.get(k)
        if (!check(i.ConditionExpression, cur, i.ExpressionAttributeValues, i.ExpressionAttributeNames)) fail()
        tab.delete(k)
        return { Attributes: i.ReturnValues === 'ALL_OLD' ? cur : undefined }
      }
      throw new Error(`fakeDynamo: unsupported ${op}`)
    },
  }
  return client
}
