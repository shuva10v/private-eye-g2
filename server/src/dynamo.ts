// CasKV on DynamoDB. Item: { pk, v (JSON string), version, ttl? }. Compare-and-set via
// conditional writes; TTL attribute `ttl` (unix seconds) is enabled on the table.
import { ConditionalCheckFailedException, DeleteItemCommand, DynamoDBClient, GetItemCommand, PutItemCommand } from '@aws-sdk/client-dynamodb'
import type { CasKV } from './kv'

const isConflict = (e: unknown) => e instanceof ConditionalCheckFailedException || (e as Error)?.name === 'ConditionalCheckFailedException'

export function dynamoKV(table: string, client = new DynamoDBClient({}), now: () => number = Date.now): CasKV {
  return {
    async get(key) {
      const r = await client.send(new GetItemCommand({ TableName: table, Key: { pk: { S: key } }, ConsistentRead: true }))
      const i = r.Item
      if (!i) return null
      // DynamoDB deletes expired items lazily (up to days later): treat them as gone.
      if (i.ttl && Number(i.ttl.N) * 1000 <= now()) return null
      return { value: JSON.parse(i.v.S!), version: Number(i.version.N) }
    },
    async put(key, value, expected, ttl) {
      try {
        await client.send(
          new PutItemCommand({
            TableName: table,
            Item: {
              pk: { S: key },
              v: { S: JSON.stringify(value) },
              version: { N: String(expected === null ? 1 : expected + 1) },
              ...(ttl ? { ttl: { N: String(ttl) } } : {}),
            },
            ...(expected === null
              ? // "must not exist" also accepts an expired leftover that TTL has not removed yet
                { ConditionExpression: 'attribute_not_exists(pk) OR #t <= :now', ExpressionAttributeNames: { '#t': 'ttl' }, ExpressionAttributeValues: { ':now': { N: String(Math.floor(now() / 1000)) } } }
              : { ConditionExpression: 'version = :v', ExpressionAttributeValues: { ':v': { N: String(expected) } } }),
          }),
        )
        return true
      } catch (e) {
        if (isConflict(e)) return false
        throw e
      }
    },
    async del(key, expected) {
      try {
        const r = await client.send(
          new DeleteItemCommand({
            TableName: table,
            Key: { pk: { S: key } },
            ReturnValues: 'ALL_OLD',
            ...(expected !== undefined
              ? { ConditionExpression: 'version = :v', ExpressionAttributeValues: { ':v': { N: String(expected) } } }
              : { ConditionExpression: 'attribute_exists(pk)' }),
          }),
        )
        const i = r.Attributes
        if (!i || (i.ttl && Number(i.ttl.N) * 1000 <= now())) return null
        return JSON.parse(i.v.S!)
      } catch (e) {
        if (isConflict(e)) return null
        throw e
      }
    },
  }
}
