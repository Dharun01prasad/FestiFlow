# @festiflow/simulation

**Owner: Codex J** · branch prefix `feat/sim-` · edit only `packages/simulation/src/**` and `packages/simulation/test/**`.

Implements `SimulationModule` from `@festiflow/contracts` (`packages/contracts/src/ports.ts`). Everything must be pure and deterministic, with no dependencies and no AWS, DOM or network imports. It runs in Node, the browser and Lambda.

## What to build

| Export | Behaviour |
|---|---|
| `comparePlans(event, request)` | Demand per stall = `waiting + called` from `request.snapshot.queues`. Per stall `clearSeconds = ceil(demand / workers) * serviceSeconds` (0 when demand is 0, null when demand > 0 and workers = 0). Plan `clearSeconds` = max over stalls, or null if any stall is null. `benefitSeconds = baseline - plan`. `downsides` = stalls that clear later than under the baseline. Recommend the strictly fastest plan and keep the baseline on ties (`tie: true` when another plan equals the best). Envelope fields (`eventId, version, source, seed, sampledAt`) are copied from the snapshot. `results` follow `request.plans` order. `stalls` follow `snapshot.queues` order. Fill `assumptions` with plain statements, e.g. no later arrivals, no travel, and whether service times are assumed or observed. Throw `FestiError('BAD_REQUEST')` if a plan exceeds `event.trainedWorkers`. |
| `simulate(event, config)` | Seeded PRNG (no `Math.random`). `config.visitorCount` agents leave the stage at t=0 and walk to cocoa, photos or postcards over the venue graph. They queue and get served by `config.plan.workers`. Emit one frame per `tickSeconds` until `durationSeconds`. Same seed gives identical frames. |
| `snapshotFromFrame` | Aggregate counts only, with `source: 'rehearsal'` and `seed: config.seed`. Zone counts use `basis: 'synthetic'`. No individual positions. |
| `walkingSeconds` | Shortest path over `event.walkingTimes` (Dijkstra). Null if unreachable. |

Set `implementationStatus = 'implemented'` once `npm run test:conformance` passes for the simulation suite.

## Acceptance fixtures

`REPLAY_SCENARIOS` and `SURGE_CONFIG` in `packages/contracts/src/fixtures.ts`:
- 60/20: `3+1` wins, 30 min → 20 min, and photos rise from 10 to 20 min.
- 40/40: the result reverses and `2+2` is kept, 20 min vs 40 min.
- 40/20: a tie at 20 min keeps the baseline.

The 1,000-agent surge must run in under 2 s in Node on a laptop. Include a timing test.

## Commands

```sh
npm test -w @festiflow/simulation
npm run typecheck -w @festiflow/simulation
npm run test:conformance
```

Do not add dependencies yourself. Request them from the lead in your PR.
