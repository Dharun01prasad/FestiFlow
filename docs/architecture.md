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
- **No in-memory state across requests.** Handlers are stateless. Multi-process runs use DynamoDB (Local), never one Lambda process's memory. The DynamoDB queue store commits each command as one conditional transaction (ticket, ordered row, active and lane claims, counter, idempotency receipt). Lost-response retries replay the receipt, and proofs are re-derived from one server-only `FESTIFLOW_PROOF_SECRET` (the API refuses DynamoDB without it).
- **Identity on the server.** Guests get an opaque session (HttpOnly cookie on web, bearer token on mobile). Staff sessions bind to one event and, for vendors, one stall. The browser never sends a role.
- **Private pass.** The raw redemption proof is returned once at join and stored only as a SHA-256 hash.
- **Time.** All countdowns use server time (the `x-server-time` header). The demo clock is injected only in local demo mode.

## Venue view and rehearsal (web)

```
 /venue ─┬─ Rehearsal tab (SYNTHETIC, purple, dashed frame, watermark)
         │    Web Worker: simulation.simulate(event, SURGE_CONFIG + plan)  → packRun() → transferable buffers
         │    main thread: requestAnimationFrame → t += dt × speed → positionsAt(t) (lerp between 5 s ticks)
         │                 → Canvas 2D map, or WebGL isometric blocks + GPU points, + 2D overlay (labels, markers)
         │    scrubber / play / speed · camera pan-zoom (pointer, wheel, keyboard) · paired tables
         │    paired comparison (comparePlans drain model) + decision panel (benefit AND downside)
         └─ Live tab (LIVE, green, solid frame): organiser session only; aggregate snapshot every 5 s;
              zone fill = opt-in counts; queue markers = waiting + called; never individual positions
```

- Playback time is simulated seconds advanced from wall-clock deltas (capped at 250 ms per frame), so 30 fps and 144 fps show the same scene at the same moment. Reduced motion starts paused and snaps to ticks.
- A packed 1,000-visitor, 361-frame run is 3.3 MB of typed arrays instead of about 44 MB of JSON.
- If WebGL is unavailable or its context is lost, the same scene is drawn with Canvas 2D and the page says so.

## Guest app (Expo, Android first)

`apps/mobile` uses `@festiflow/client` and `@festiflow/contracts` from source through Metro. It has a Bearer session in SecureStore, recovers the pass from `/me/pass`, and keeps the one-time proof in SecureStore only until the ticket resolves. Endpoint policy: plain HTTP only to private or emulator hosts, and public tunnels are refused.

## Ticket lifecycle

`waiting → called → redeemed`, `waiting|called → cancelled`, `called → expired` (after the 120 s call window). The full rules are in `packages/contracts/src/ports.ts`.

## Privacy

Location is opt-in and foreground only. It is reduced to a zone on the device: a reading counts only if its whole accuracy disk lies inside one zone, and readings that are inaccurate (over 50 m), stale, near a boundary or outside the venue are dropped. The server accepts only `{ zoneId, observedAt }` and rejects any coordinates. Observations expire after 60 s.

## AWS execution today

`npm run aws:local` runs the comparison Lambda handler inside the official AWS Lambda Node.js 22 runtime container with SAM CLI and prints a redacted request ID. `npm run test:e2e:dynamo` runs the full browser suite against DynamoDB Local. Nothing is deployed to an AWS account.

## AWS mapping (proposed, not deployed)

| Concern | Local | AWS (later, only after explicit spend approval) |
|---|---|---|
| Web UI | Vite dev server | Amplify Hosting |
| HTTPS routes | local Node server / `sam local start-api` | API Gateway |
| Logic | same handlers | Lambda (Node) |
| Records | DynamoDB Local | DynamoDB |
| Staff sign-in | local sample roles (local mode only) | Cognito |
