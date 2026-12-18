# @festiflow/queue

**Owner: Codex D** · branch prefix `feat/queue-` · edit only `packages/queue/src/**` and `packages/queue/test/**`.

Implements `QueueModule` from `@festiflow/contracts` (`packages/contracts/src/ports.ts`).

## What to build

| Export | Behaviour |
|---|---|
| `createQueueEngine(deps)` | Ticket lifecycle over a `QueueStore` with an injected `Clock`. Rules are in the `QueueEngine` doc comment. |
| `createMemoryQueueStore()` | In-process store for tests. Same conditional semantics as DynamoDB. |
| `createDynamoQueueStore(opts)` | DynamoDB store using the preinstalled `@aws-sdk/client-dynamodb` and `@aws-sdk/lib-dynamodb`. Uses conditional writes for versions, the active-session claim and sequences. Works against DynamoDB Local via `endpoint`. Table schema is up to you. Document it in this README so the lead can add it to the SAM template. |
| `estimateWaitSeconds` | `ceil(ahead / openLanes) * serviceSeconds - elapsedInService`, never below 0. Null with no open lane. |
| `adviseReturn` | `roam` if available ≥ there + back + buffer, `return-now` if available ≤ back + buffer, otherwise `stay`. `go-to-counter` when called. `unavailable` when the estimate is null or the ticket is resolved. |
| `hashProof` | SHA-256 hex via `node:crypto` or WebCrypto. |

Set `implementationStatus = 'implemented'` once `npm run test:conformance` passes for the queue suite.

## Acceptance fixture

`QUEUE_SCENARIO` and `makeQueueScenarioRecords` in `packages/contracts/src/fixtures.ts`: C22 in service, C23 ahead of C24, 180 s each. Expected results are ETA 360 s with `roam` at 18:00, `return-now` at 18:03, called at 18:06 and expired at 18:08.

## Commands

```sh
npm test -w @festiflow/queue
npm run typecheck -w @festiflow/queue
npm run test:conformance
```

Do not add dependencies yourself. Request them from the lead in your PR.
