# @festiflow/queue

Use `createMemoryQueueStore()` in one process or `createDynamoQueueStore(options)` across
processes. Both implement the frozen queue port. Use the server clock in production.
Inject a manual clock and deterministic ID and proof sources only in tests.

## Restoring a pass and serving a guest

- Bind the guest session, event and vendor stall on the server. Never take a role from the request body.
- Use `getPass(eventId, sessionId)` on refresh. A new join while a pass is active fails with
  `ALREADY_ACTIVE`, even at a different stall. Keep the original proof private on the guest device.
- Assign a fresh request ID to each action. On a lost response retry the identical command
  with the same ID. A changed command fails with `BAD_REQUEST`. An empty call also has a receipt.
- Call the lowest waiting sequence on an open lane. Redeem using the proof strictly before
  `expiresAt`. At the deadline, redemption fails with `EXPIRED`. Run `expire` to release the
  lane and session. The engine has no background timer. Cancellation also releases both claims.
- A successful redemption retried with its original ID returns the same result. A second
  handover using a new ID fails with `INVALID_TRANSITION`. Use the request ID to avoid repeating
  physical fulfilment after a lost response.

Supply the last observed ticket version as `expectedVersion` on cancel, redeem and expire.
Identical retries replay their receipt first. A fresh stale action fails with
`VERSION_CONFLICT`. Refresh before issuing a new action. If connectivity fails, keep
the original request ID and retry once connected. A timeout cannot confirm a handover.

## DynamoDB integration

Use a table with string partition key `pk`, string sort key `sk` and no secondary index.
Composite components use JSON arrays to avoid delimiter collisions. Digests are SHA-256.

| Partition | Sort key | Content |
| --- | --- | --- |
| ticket#ID | item | Private ticket and revision |
| stall#[event, stall] | seq# followed by 16 zero-padded digits | Ordered copy, revision |
| stall#[event, stall] | counter | Last issued sequence |
| stall#[event, stall] | lane#ID | Outstanding call claim |
| active#[event, session digest] | item | Active ticket for refresh |
| receipt#request digest | item | Command digest and original result or rejection |

The engine conditionally writes the ticket, ordered copy, relevant claims, sequence
and receipt in one transaction. Independent clients refetch and recompute after
contention, up to eight attempts with jitter. The standalone sequence allocator
uses atomic ADD. Stall reads use paged, strongly consistent queries over the
stall history. Counts across stalls are sampled independently. The store has no
automatic history pruning. Keep the table server-only and out of logs.

Configure the same `FESTIFLOW_PROOF_SECRET` (at least 32 random characters) on every
API process. Never inject `newProof` in this mode. With the stable secret the engine
implements contract rev 1.1, deriving a 16-character Crockford proof from the first
80 bits of HMAC-SHA256 over `ticketId|sessionId|requestId`. Records and receipts
contain the proof digest only. A lost join response can be recovered by replaying
the identical command. A mismatched key fails closed. A DynamoDB engine rejects
a missing secret or a proof generator override. Do not rotate the key during an event.

### Local checks

Use the lead's `npm run ddb:up` to start DynamoDB Local and create the tables.
For a running local container, set the endpoint first and use `node infra/create-local-tables.mjs`.
Set `FESTIFLOW_DYNAMODB_ENDPOINT` to its loopback URL (normally
`http://127.0.0.1:8000`). Run `node --test packages/queue/test/local.ts` from the root.
This suite creates and removes only its own randomly named local tables, runs the
shared behaviour and store checks, and exercises independent clients.

For the shared store checks set `FESTIFLOW_DYNAMODB_TABLE=festiflow-queue`.
The API uses `FESTIFLOW_QUEUE_TABLE=festiflow-queue` and
`FESTIFLOW_APP_TABLE=festiflow-app` instead. Use `AWS_REGION=us-east-1` locally.
The adapter uses dummy credentials with a local endpoint. Never omit the local
endpoint in a test.

## Organiser example

The caller supplies a monotonic version per event. The result includes queue counts
and the sampling time. Opt-in zone observations are a separate input.

```ts
import { systemClock } from '@festiflow/contracts';
import type { QueueEngine } from '@festiflow/contracts';
import { queueSnapshot } from '@festiflow/queue';

export function organiserView(engine: QueueEngine, eventId: string, version: number) {
  return queueSnapshot(engine, eventId, version, systemClock);
}
```

## Local verification

From the workspace root, run `npm test -w @festiflow/queue` and `npm run test:conformance`.
The fixed-clock C22–C25 test covers the six-minute ETA at 18:00, return at 18:03,
call at 18:06 and precise expiry at 18:08 UTC. It uses only local fixture records.
