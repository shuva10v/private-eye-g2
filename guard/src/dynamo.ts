// DynamoDB implementation of GuardStore: compare-and-set on `version` with a
// conditional PutItem, so concurrent Lambdas cannot exceed the attempt budget.
import { ConditionalCheckFailedException, DynamoDBClient, GetItemCommand, PutItemCommand } from '@aws-sdk/client-dynamodb'
import type { GuardRecord, GuardStore } from './core'

const N = (n: number) => ({ N: String(n) })

export function dynamoStore(table: string, client = new DynamoDBClient({})): GuardStore {
  return {
    async get(walletId) {
      const r = await client.send(new GetItemCommand({ TableName: table, Key: { walletId: { S: walletId } }, ConsistentRead: true }))
      const i = r.Item
      if (!i) return null
      return {
        walletId,
        walletPub: i.walletPub?.S,
        unconfirmed: Number(i.unconfirmed.N),
        epoch: Number(i.epoch.N),
        locks: Number(i.locks.N),
        lockedUntil: Number(i.lockedUntil.N),
        version: Number(i.version.N),
        ttl: i.ttl ? Number(i.ttl.N) : undefined,
      }
    },
    async put(rec, expected) {
      const Item: Record<string, any> = {
        walletId: { S: rec.walletId },
        unconfirmed: N(rec.unconfirmed),
        epoch: N(rec.epoch),
        locks: N(rec.locks),
        lockedUntil: N(rec.lockedUntil),
        version: N(rec.version),
      }
      if (rec.walletPub) Item.walletPub = { S: rec.walletPub }
      if (rec.ttl) Item.ttl = N(rec.ttl)
      try {
        await client.send(
          new PutItemCommand({
            TableName: table,
            Item,
            ...(expected === null
              ? { ConditionExpression: 'attribute_not_exists(walletId)' }
              : { ConditionExpression: 'version = :v', ExpressionAttributeValues: { ':v': N(expected) } }),
          }),
        )
        return true
      } catch (e) {
        if (e instanceof ConditionalCheckFailedException || (e as Error).name === 'ConditionalCheckFailedException') return false
        throw e
      }
    },
  }
}
