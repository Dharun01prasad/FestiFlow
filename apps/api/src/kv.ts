/**
 * Minimal key-value port for lead-owned server state (sessions, observations,
 * demo clock offset). Memory for a single local process; DynamoDB (Local or AWS)
 * when handlers run in separate processes, e.g. under `sam local start-api`.
 * Queue tickets are NOT stored here: they use @festiflow/queue's QueueStore.
 */
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';

export interface KvItem<T> { value: T; expiresAt: number | null }

export interface KvStore {
  get<T>(pk: string, sk: string): Promise<T | null>;
  put<T>(pk: string, sk: string, value: T, ttlSeconds?: number): Promise<void>;
  /** Write only if no live item exists under the key. True when written (atomic in both stores). */
  putIfAbsent<T>(pk: string, sk: string, value: T, ttlSeconds?: number): Promise<boolean>;
  delete(pk: string, sk: string): Promise<void>;
  /** All live items under a partition key. */
  list<T>(pk: string): Promise<Array<{ sk: string; value: T }>>;
  readonly kind: 'memory' | 'dynamodb';
}

export function createMemoryKv(nowMs: () => number = Date.now): KvStore {
  const data = new Map<string, Map<string, KvItem<unknown>>>();
  const live = (i: KvItem<unknown> | undefined) => i && (i.expiresAt === null || i.expiresAt > nowMs());
  return {
    kind: 'memory',
    async get<T>(pk: string, sk: string) {
      const i = data.get(pk)?.get(sk);
      return live(i) ? structuredClone(i!.value as T) : null;
    },
    async put<T>(pk: string, sk: string, value: T, ttl?: number) {
      if (!data.has(pk)) data.set(pk, new Map());
      data.get(pk)!.set(sk, { value: structuredClone(value), expiresAt: ttl ? nowMs() + ttl * 1000 : null });
    },
    async putIfAbsent<T>(pk: string, sk: string, value: T, ttl?: number) {
      if (live(data.get(pk)?.get(sk))) return false;
      if (!data.has(pk)) data.set(pk, new Map());
      data.get(pk)!.set(sk, { value: structuredClone(value), expiresAt: ttl ? nowMs() + ttl * 1000 : null });
      return true;
    },
    async delete(pk, sk) { data.get(pk)?.delete(sk); },
    async list<T>(pk: string) {
      return [...(data.get(pk)?.entries() ?? [])].filter(([, i]) => live(i)).map(([sk, i]) => ({ sk, value: structuredClone(i.value as T) }));
    },
  };
}

export interface DynamoKvOptions { tableName: string; endpoint?: string; region?: string }

/**
 * Table schema: pk (S, HASH), sk (S, RANGE), value (JSON), expiresAt (N, epoch seconds, DynamoDB TTL attribute).
 * Reads filter expired items because DynamoDB TTL deletion is lazy.
 */
export function createDynamoKv(opts: DynamoKvOptions, nowMs: () => number = Date.now): KvStore {
  const client = new DynamoDBClient({
    region: opts.region ?? process.env.AWS_REGION ?? 'us-east-1',
    ...(opts.endpoint ? { endpoint: opts.endpoint, credentials: { accessKeyId: 'local', secretAccessKey: 'local' } } : {}),
  });
  const doc = DynamoDBDocumentClient.from(client, { marshallOptions: { removeUndefinedValues: true } });
  const TableName = opts.tableName;
  const nowS = () => Math.floor(nowMs() / 1000);
  const alive = (it: Record<string, unknown> | undefined) => it && (typeof it.expiresAt !== 'number' || it.expiresAt > nowS());
  return {
    kind: 'dynamodb',
    async get<T>(pk: string, sk: string) {
      const r = await doc.send(new GetCommand({ TableName, Key: { pk, sk }, ConsistentRead: true }));
      return alive(r.Item) ? (r.Item!.value as T) : null;
    },
    async put<T>(pk: string, sk: string, value: T, ttl?: number) {
      await doc.send(new PutCommand({ TableName, Item: { pk, sk, value, ...(ttl ? { expiresAt: nowS() + ttl } : {}) } }));
    },
    async putIfAbsent<T>(pk: string, sk: string, value: T, ttl?: number) {
      try {
        await doc.send(new PutCommand({
          TableName, Item: { pk, sk, value, ...(ttl ? { expiresAt: nowS() + ttl } : {}) },
          // An expired item that TTL has not deleted yet counts as absent.
          ConditionExpression: 'attribute_not_exists(pk) OR (attribute_exists(expiresAt) AND expiresAt <= :now)',
          ExpressionAttributeValues: { ':now': nowS() },
        }));
        return true;
      } catch (e) {
        if ((e as { name?: string }).name === 'ConditionalCheckFailedException') return false;
        throw e;
      }
    },
    async delete(pk, sk) { await doc.send(new DeleteCommand({ TableName, Key: { pk, sk } })); },
    async list<T>(pk: string) {
      const out: Array<{ sk: string; value: T }> = [];
      let start: Record<string, unknown> | undefined;
      do {
        const r = await doc.send(new QueryCommand({ TableName, KeyConditionExpression: 'pk = :pk', ExpressionAttributeValues: { ':pk': pk }, ConsistentRead: true, ExclusiveStartKey: start }));
        for (const it of r.Items ?? []) if (alive(it)) out.push({ sk: it.sk as string, value: it.value as T });
        start = r.LastEvaluatedKey;
      } while (start);
      return out;
    },
  };
}
