import { createHash, createHmac, randomBytes } from 'node:crypto';
import { FestiError, isFestiError } from '@festiflow/contracts';
import type { ErrorCode, QueueStore } from '@festiflow/contracts';

const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export async function hashProof(proof: string): Promise<string> {
  return digest(proof);
}

// A retry must reproduce JoinResult without persisting a bearer proof in a receipt.
// This secret has the lifetime of the process hosting the memory store.
const signingKey = randomBytes(32);
export function issueProof(ticketId: string, sessionId: string, requestId: string): string {
  return createHmac('sha256', signingKey)
    .update(JSON.stringify([ticketId, sessionId, requestId])).digest('base64url');
}

type Receipt<T> = { fingerprint: string } & (
  { value: T } | { error: ErrorCode; message: string }
);

// Serialize the read/modify/receipt sequence across engines sharing one local store.
// The individual conditional store operations remain the final authority.
const tails = new WeakMap<QueueStore, Promise<void>>();
export function serial<T>(store: QueueStore, operation: () => Promise<T>): Promise<T> {
  const result = (tails.get(store) ?? Promise.resolve()).then(operation);
  tails.set(store, result.then(() => {}, () => {}));
  return result;
}

export function request<T, C extends { requestId: string }>(
  store: QueueStore, eventId: string, action: string, command: C, operation: (cmd: C) => Promise<T>,
): Promise<T> {
  const cmd = { ...command };
  const fields = Object.keys(cmd).sort().map(key => [key, cmd[key as keyof C]]);
  const fingerprint = digest(JSON.stringify([eventId, action, fields]));
  return serial(store, async () => {
    if (!cmd.requestId?.trim()) throw new FestiError('BAD_REQUEST', 'A request ID is required.');
    let receipt = await store.getIdempotent<Receipt<T>>(cmd.requestId);
    if (!receipt) {
      let outcome: Receipt<T>;
      try {
        outcome = { fingerprint, value: await operation(cmd) };
      } catch (error) {
        if (!isFestiError(error) || error.code === 'INTERNAL' || error.code === 'DEADLINE_EXCEEDED') throw error;
        outcome = { fingerprint, error: error.code, message: error.message };
      }
      receipt = await store.putIdempotent(cmd.requestId, outcome);
    }
    if (receipt.fingerprint !== fingerprint) {
      throw new FestiError('BAD_REQUEST', 'Request ID already used with different parameters.');
    }
    if ('error' in receipt) throw new FestiError(receipt.error, receipt.message);
    return receipt.value;
  });
}
