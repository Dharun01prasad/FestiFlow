# Architecture

## Components

```
 guest phone (Expo / mobile web)      vendor desk (web)      organiser cockpit (web)
            \                               |                        /
             \______________ @festiflow/client (fetch, explicit base URL) ______________/
                                            |
                                    /api  (apps/api router)
                     session binding · request ids · deadlines · version checks
                         |                                  |
              @festiflow/queue (QueueModule)      @festiflow/simulation (SimulationModule)
              ticket lifecycle, ETA, advice        comparePlans (pure), seeded replay
                         |
                   QueueStore port
          memory (tests) · DynamoDB Local (local multi-process) · DynamoDB (AWS)
```

- **One comparison function.** The `/compare` handler, the SAM-invoked comparison Lambda and the organiser's synthetic replay all call `simulation.comparePlans`. Live snapshots come from queue counts. Rehearsal snapshots come from `snapshotFromFrame` and carry `source: "rehearsal"` and a seed.
- **No in-memory state across requests.** Handlers are stateless. Local multi-process runs use DynamoDB Local or a shared file-backed store, never one Lambda process's memory.
- **Identity on the server.** Guests get an opaque session (HttpOnly cookie on web, bearer token on mobile). Staff sessions bind to one event and, for vendors, one stall. The browser never sends a role.
- **Private pass.** The raw redemption proof is returned once at join and stored only as a SHA-256 hash.
- **Time.** All countdowns use server time (the `x-server-time` header). The demo clock is injected only in local demo mode.

## Ticket lifecycle

`waiting → called → redeemed`, `waiting|called → cancelled`, `called → expired` (after the 120 s call window). The full rules are in `packages/contracts/src/ports.ts`.

## Privacy

Location is opt-in and foreground only. It is reduced to a zone on the device, and readings that are inaccurate (over 50 m) or outside the venue are dropped. The server accepts only `{ zoneId, observedAt }` and rejects any coordinates. Observations expire after 60 s.

## AWS mapping (proposed, not deployed)

| Concern | Local | AWS (later, only after explicit spend approval) |
|---|---|---|
| Web UI | Vite dev server | Amplify Hosting |
| HTTPS routes | local Node server / `sam local start-api` | API Gateway |
| Logic | same handlers | Lambda (Node) |
| Records | DynamoDB Local | DynamoDB |
| Staff sign-in | local sample roles (local mode only) | Cognito |
