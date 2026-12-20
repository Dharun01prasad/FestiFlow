# Architecture

## Components

```
 visitor app (web / Expo)            vendor desk (web)      organiser dashboard (web)
            \                               |                        /
             \______________ @festiflow/client (fetch, explicit base URL) ______________/
                                            |
                                    /api  (apps/api router)
        accounts · per-role sessions · request ids · deadlines · version checks · simulation
                         |                                  |
              @festiflow/queue (QueueModule)      @festiflow/simulation (SimulationModule)
              ticket lifecycle, ETA, advice        comparePlans (pure), seeded replay
                         |
                   QueueStore port
          memory (tests) · DynamoDB Local (local multi-process) · DynamoDB (AWS)
```

- **One comparison function.** The `/compare` handler and the SAM-invoked comparison Lambda call `simulation.comparePlans`. (v2 has no web screen for it.)
- **No in-memory state across requests.** Handlers are stateless. Multi-process runs use DynamoDB (Local), never one Lambda process's memory. The DynamoDB queue store commits each command as one conditional transaction (ticket, ordered row, active and lane claims, counter, idempotency receipt). Lost-response retries replay the receipt, and proofs are re-derived from one server-only `FESTIFLOW_PROOF_SECRET` (the API refuses DynamoDB without it).
- **Identity on the server.** Every session is an opaque token (HttpOnly cookie on web, bearer token on mobile) bound to one role. Vendor sessions are bound to one event and stall. The browser never chooses its permissions: it only says which of its role cookies to send (`x-festiflow-role`).
- **Private pass.** The raw redemption proof is returned once at join and stored only as a SHA-256 hash.
- **Time.** All countdowns use server time (the `x-server-time` header). The demo clock is injected only in local demo mode.

## Accounts, organisations and passes (contract 2.0)

- **Accounts** have exactly one role: organiser, vendor or visitor (a visitor acts as the `guest` session role). Passwords are hashed with scrypt and compared in constant time. An email is claimed per role with a conditional put, so two sign-ups can't take the same one.
- **Organisations** own events. An organiser creates one at sign-up or joins one with its `ORG-…` code. A vendor signs up with a `VEN-…` code that ties the account to one stall of one event. Removing a vendor ends their sessions on their next request.
- **Per-role cookies** (`ff_session`, `ff_session_vendor`, `ff_session_org`) let one browser be a visitor, a vendor and an organiser in different tabs.
- **Several passes, one engine.** The queue engine allows one active ticket per session. A visitor's pass at a stall uses the engine session `<visitor>~<stallId>`, so a visitor can hold one pass per stall (at most 3) with no change to `@festiflow/queue`. A per-visitor index keeps each pass's one-time proof for its owner and deletes it when the ticket resolves.
- **Stall operations** (paused, closing time, running late, note) live next to the event. Joining checks them first, including "last orders" (now + estimated wait past closing). The delay is added to the ETA, and return advice is recomputed with `queue.adviseReturn` against the nearest warm place.
- **Live venue map (2.1).** Stall pins (places, not people) are stored with coordinates and projected to venue metres with the event's anchor. Visitor phones project their own reading, check the geofence, compute walking times locally and send only a 10 m cell id (`PUT /events/{id}/presence` accepts exactly `{ shareId, cell, observedAt }`, kept 90 s). Since 2.2 the cell is filed under `shareId`, a random code the phone makes each time sharing starts, never under the account; a separate counter (a number only) limits each account to 12 updates a minute. Organisers get counts per cell, hiding cells under 3. Pass advice uses pinned distances. The organiser's 2D map is SVG; the 3D view is an isometric Canvas 2D drawing (no WebGL).
- **Simulation** (`apps/api/src/simulation.ts`, local and demo modes) creates a fixed demo organisation, event and accounts, then runs a timer that adds simulated visitors and has simulated staff call, check in, and sometimes miss them, all through the same queue commands as real users.

## Guest app (Expo, Android first)

`apps/mobile` uses `@festiflow/client` and `@festiflow/contracts` from source through Metro. It has a Bearer session in SecureStore, recovers the pass from `/me/pass`, and keeps the one-time proof in SecureStore only until the ticket resolves. Endpoint policy: plain HTTP only to private or emulator hosts, and public tunnels are refused.

## Ticket lifecycle

`waiting → called → redeemed`, `waiting|called → cancelled`, `called → expired` (after the 120 s call window). The full rules are in `packages/contracts/src/ports.ts`.

## Privacy

Location is opt-in and foreground only. Visitors' coordinates never leave the phone. The phone works out walking times to pinned stalls itself and sends only `{ shareId, cell, observedAt }`, where the cell is a 10 m square of the venue and `shareId` is a random code made fresh each time sharing starts, and only while the visitor says they are inside. The server files the cell under that code, not the account, so even the database never records who is where. Readings worse than 50 m are dropped. The server rejects any other field. Cells expire after 90 s, and the organiser's heat map hides cells with fewer than 3 people. Stall pins are places, not people, so they are stored.

## AWS deployment

`infra/template.yaml` deploys one stack (`sam deploy`, Mode=aws):

| Concern | Local | AWS |
|---|---|---|
| Web UI | Vite dev server | S3 (private, origin access control) behind CloudFront |
| HTTPS routes | local Node server / `sam local start-api` | CloudFront `/api/*` to API Gateway HTTP API |
| Logic | same handlers | Lambda (Node 22, one bundled handler) |
| Records | memory or DynamoDB Local | DynamoDB on demand, TTL on `expiresAt` |
| Pass-proof secret | env var | Secrets Manager, generated at deploy time |
| Sign-in | accounts in the app table (scrypt) | same (Cognito would replace it in production) |

CloudFront serves the web app and the API from one origin, so session cookies are first-party and `Secure`. It forwards cookies and `x-festiflow-role` to the API and caches no API responses. A CloudFront Function rewrites extension-less paths to `index.html` on the web behaviour only, so API 404s stay JSON. `npm run aws:local` still runs the comparison Lambda in the official runtime container without an account.
