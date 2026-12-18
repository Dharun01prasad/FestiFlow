import { createHash, createHmac, randomBytes } from 'node:crypto';
import { crockfordEncode, FestiError, isFestiError } from '@festiflow/contracts';
import type { ErrorCode, QueueStore } from '@festiflow/contracts';

const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export async function hashProof(proof: string): Promise<string> {
  return digest(proof);
}

const localKey = randomBytes(32);
export function issueProof(ticketId: string, sessionId: string, requestId: string, secret?: string): string {
  const mac = createHmac('sha256', secret || localKey)
    .update(`${ticketId}|${sessionId}|${requestId}`, 'utf8').digest();
  return secret ? crockfordEncode(mac.subarray(0, 10)) : mac.toString('base64url');
}

type Receipt<T> = { fingerprint: string } & (
  { value: T } | { error: ErrorCode; message: string }
);

// Optional internal capability. The public QueueStore port is unchanged.
export interface TransactionalStore extends QueueStore {
  transaction<T>(work: (tx: QueueStore) => Promise<T>): Promise<T>;
}

export function isTransactional(store: QueueStore): store is TransactionalStore {
  return 'transaction' in store && typeof store.transaction === 'function';
}

const tails = new WeakMap<QueueStore, Promise<void>>();
export function serial<T>(store: QueueStore, operation: () => Promise<T>): Promise<T> {
  const result = (tails.get(store) ?? Promise.resolve()).then(operation);
  tails.set(store, result.then(() => {}, () => {}));
  return result;
}

export async function request<T, C extends { requestId: string }>(
  store: QueueStore, eventId: string, action: string, command: C, operation: (cmd: C, tx: QueueStore) => Promise<T>,
): Promise<T> {
  const cmd = { ...command };
  if (!cmd.requestId?.trim()) throw new FestiError('BAD_REQUEST', 'A request ID is required.');
  const fields = Object.keys(cmd).sort().map(key => [key, cmd[key as keyof C]]);
  const fingerprint = digest(JSON.stringify([eventId, action, fields]));

  async function attempt(tx: QueueStore): Promise<Receipt<T>> {
    const previous = await tx.getIdempotent<Receipt<T>>(cmd.requestId);
    if (previous) return previous;
    let outcome: Receipt<T>;
    try {
      outcome = { fingerprint, value: await operation(cmd, tx) };
    } catch (error) {
      if (!isFestiError(error) || error.code === 'INTERNAL' || error.code === 'DEADLINE_EXCEEDED') throw error;
      outcome = { fingerprint, error: error.code, message: error.message };
    }
    return tx.putIdempotent(cmd.requestId, outcome);
  }

  // Replay and validate after commit, including recorded business errors and empty calls.
  const receipt = isTransactional(store) ? await store.transaction(attempt) : await serial(store, () => attempt(store));
  if (receipt.fingerprint !== fingerprint) {
    throw new FestiError('BAD_REQUEST', 'Request ID already used with different parameters.');
  }
  if ('error' in receipt) throw new FestiError(receipt.error, receipt.message);
  return receipt.value;
}
