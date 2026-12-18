# @festiflow/queue

The MVP1 engine implements the frozen queue port with a single-process memory store.
Share one store across handlers. Use the server clock in production. Inject a manual
clock and deterministic ID and proof sources only in tests.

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

Ticket records contain a SHA-256 hash. Production proofs are derived with HMAC-SHA-256
from a random process key, ticket ID, session and request ID. Join receipts store the
original public pass and command digest. Only the identical join reproduces the proof.
Memory state and its key disappear on process exit. Use one process for this adapter.
The DynamoDB factory throws `NOT_IMPLEMENTED` until the mobile milestone.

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
