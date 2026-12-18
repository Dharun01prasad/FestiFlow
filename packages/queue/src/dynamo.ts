import { createHash, randomInt } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { DynamoDBClient, TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient, GetCommand, QueryCommand, TransactWriteCommand, UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import type { QueryCommandInput, TransactWriteCommandInput } from '@aws-sdk/lib-dynamodb';
import { ACTIVE_TICKET_STATUSES, FestiError } from '@festiflow/contracts';
import type { DynamoQueueStoreOptions, QueueStore, TicketRecord } from '@festiflow/contracts';
import type { TransactionalStore } from './requests.ts';

type Key = { pk: string; sk: string };
type Write = NonNullable<TransactWriteCommandInput['TransactItems']>[number];
type Row = Record<string, unknown>;
const key = (pk: string, sk = 'item'): Key => ({ pk, sk });
const hash = (id: string) => createHash('sha256').update(id).digest('hex');
const ticketKey = (id: string) => key('ticket#' + id);
const stallKey = (event: string, stall: string) => 'stall#' + JSON.stringify([event, stall]);
const activeKey = (event: string, session: string) => key('active#' + JSON.stringify([event, hash(session)]));
const receiptKey = (id: string) => key('receipt#' + hash(id));
const active = (t: TicketRecord) => ACTIVE_TICKET_STATUSES.includes(t.status);
const conflict = () => new FestiError('VERSION_CONFLICT', 'Concurrent queue update. Refresh and retry.');
const absent = 'attribute_not_exists(pk)';

export function createDynamoQueueStore(options: DynamoQueueStoreOptions): QueueStore {
  const { tableName: TableName, region, endpoint } = options;
  const client = DynamoDBDocumentClient.from(new DynamoDBClient({
    region: region ?? 'us-east-1', endpoint, maxAttempts: 3,
    // Explicit endpoints are for local testing only. Never send real credentials to them.
    ...(endpoint ? { credentials: { accessKeyId: 'local', secretAccessKey: 'local' } } : {}),
  }));

  async function get(k: Key) {
    const result = await client.send(new GetCommand({ TableName, Key: k, ConsistentRead: true }));
    return result.Item;
  }

  const reads = {
    async getTicket(id: string): Promise<TicketRecord | null> {
      return (await get(ticketKey(id)))?.ticket ?? null;
    },
    async findActiveTicket(event: string, session: string): Promise<TicketRecord | null> {
      return (await get(activeKey(event, session)))?.ticket ?? null;
    },
    async getIdempotent<T>(id: string): Promise<T | null> {
      return (await get(receiptKey(id)))?.result ?? null;
    },
    async listStallTickets(event: string, stall: string): Promise<TicketRecord[]> {
      const tickets: TicketRecord[] = [];
      let cursor: QueryCommandInput['ExclusiveStartKey'];
      do {
        const page = await client.send(new QueryCommand({
          TableName, ConsistentRead: true, ExclusiveStartKey: cursor,
          KeyConditionExpression: 'pk = :stall AND begins_with(sk, :prefix)',
          ExpressionAttributeValues: { ':stall': stallKey(event, stall), ':prefix': 'seq#' },
        }));
        for (const row of page.Items ?? []) tickets.push(row.ticket);
        cursor = page.LastEvaluatedKey;
      } while (cursor);
      return tickets;
    },
  };

  // One attempt builds a fresh write set. Reads are strongly consistent and the
  // final transaction validates claims, the candidate version and the receipt.
  function scope(writes: Write[]): QueueStore {
    const seen = new Map<string, TicketRecord>();
    function put(k: Key, fields: Row, condition?: string, values?: Row) {
      writes.push({ Put: { TableName, Item: { ...k, ...fields },
        ConditionExpression: condition, ExpressionAttributeValues: values } });
    }

    function claim(k: Key, before: boolean, after: boolean, t: TicketRecord) {
      const match = 'ownerId = :owner';
      const values = { ':owner': t.id };
      if (after) {
        put(k, { ownerId: t.id, ticket: t }, before ? match : absent, before ? values : undefined);
      } else if (before) {
        writes.push({ Delete: { TableName, Key: k, ConditionExpression: match, ExpressionAttributeValues: values } });
      }
    }

    function save(t: TicketRecord, previous?: TicketRecord) {
      const pk = stallKey(t.eventId, t.stallId);
      const ordered = key(pk, 'seq#' + String(t.sequence).padStart(16, '0'));
      const condition = previous ? 'revision = :old' : absent;
      const values = previous ? { ':old': previous.version } : undefined;
      const data = { ticket: t, revision: t.version };
      put(ticketKey(t.id), data, condition, values);
      put(ordered, data, condition, values);
      claim(activeKey(t.eventId, t.sessionId), !!previous && active(previous), active(t), t);
      const oldLane = previous?.status === 'called' ? previous.laneId : null;
      const newLane = t.status === 'called' ? t.laneId : null;
      if (oldLane && oldLane !== newLane) claim(key(pk, 'lane#' + oldLane), true, false, t);
      if (newLane) claim(key(pk, 'lane#' + newLane), newLane === oldLane, true, t);
    }

    return {
      ...reads,
      async getTicket(id) {
        const t = await reads.getTicket(id);
        if (t) seen.set(id, t);
        return t;
      },
      async listStallTickets(event, stall) {
        const tickets = await reads.listStallTickets(event, stall);
        for (const t of tickets) seen.set(t.id, t);
        return tickets;
      },
      async createTicket(t) { save(t); },
      async updateTicket(t, expected) {
        const old = seen.get(t.id) ?? await reads.getTicket(t.id);
        if (!old || old.version !== expected || t.version !== expected + 1 ||
            old.eventId !== t.eventId || old.stallId !== t.stallId ||
            old.sessionId !== t.sessionId || old.sequence !== t.sequence) throw conflict();
        save(t, old);
      },
      async nextSequence(event, stall) {
        const k = key(stallKey(event, stall), 'counter');
        const old = await get(k);
        const next = (old?.counterValue ?? 0) + 1;
        put(k, { counterValue: next }, old ? 'counterValue = :old' : absent,
          old ? { ':old': old.counterValue } : undefined);
        return next;
      },
      async putIdempotent<T>(id: string, result: T) {
        put(receiptKey(id), { result }, absent);
        return result;
      },
    };
  }

  async function transaction<T>(work: (tx: QueueStore) => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const writes: Write[] = [];
      const result = await work(scope(writes));
      if (!writes.length) return result;
      try {
        await client.send(new TransactWriteCommand({ TransactItems: writes }));
        return result;
      } catch (error) {
        if (!(error instanceof TransactionCanceledException)) throw error;
        const reasons = error.CancellationReasons ?? [];
        if (reasons.some(r => !['None', 'ConditionalCheckFailed', 'TransactionConflict'].includes(r.Code ?? ''))) {
          throw error;
        }
        if (attempt >= 7) throw conflict();
        await sleep(randomInt(1, Math.min(160, 5 * 2 ** attempt)));
      }
    }
  }

  const store: TransactionalStore = {
    ...reads, transaction,
    async createTicket(t) {
      return transaction(async tx => {
        if (active(t) && await tx.findActiveTicket(t.eventId, t.sessionId)) {
          throw new FestiError('ALREADY_ACTIVE', 'Session already has an active pass.');
        }
        if (await tx.getTicket(t.id)) throw conflict();
        if (t.status === 'called' && t.laneId && await get(key(stallKey(t.eventId, t.stallId), 'lane#' + t.laneId))) {
          throw new FestiError('LANE_BUSY', 'Lane has an outstanding call.');
        }
        await tx.createTicket(t);
      });
    },
    async updateTicket(t, expected) {
      return transaction(tx => tx.updateTicket(t, expected));
    },
    async nextSequence(event, stall) {
      const result = await client.send(new UpdateCommand({
        TableName, Key: key(stallKey(event, stall), 'counter'),
        UpdateExpression: 'ADD counterValue :one', ExpressionAttributeValues: { ':one': 1 },
        ReturnValues: 'UPDATED_NEW',
      }));
      return result.Attributes!.counterValue;
    },
    async putIdempotent<T>(id: string, result: T) {
      return transaction(async tx => {
        const old = await tx.getIdempotent<T>(id);
        return old ?? tx.putIdempotent(id, result);
      });
    },
  };
  return store;
}
