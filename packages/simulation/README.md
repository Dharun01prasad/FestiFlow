# @festiflow/simulation

Deterministic TypeScript functions for the organiser and guest clients. The package takes its clock and demand from inputs. It makes no network calls and changes no queue or staffing assignment.

## Comparing staffing

```ts
import { makeWinterMarketEvent, REPLAY_SCENARIOS, SURGE_CONFIG } from '@festiflow/contracts';
import { comparePlans, simulate, scheduleLine, countsAtMinute } from '@festiflow/simulation';

const event = makeWinterMarketEvent();
const request = REPLAY_SCENARIOS[0]!.request;
const decision = comparePlans(event, request);
const line = scheduleLine(Array.from({ length: 60 }, (_, id) =>
  ({ id, arrivalSeconds: 0, serviceSeconds: 60 })), 2);
countsAtMinute(line, 1); // 56 waiting, 2 serving, 2 completed

const run = simulate(event, SURGE_CONFIG);
const snapshot = run.frames[24]!.snapshot; // 120 s, rehearsal only
comparePlans(event, { ...request, snapshot });
```

For live comparisons supply the server snapshot unchanged. The estimate starts at `sampledAt`, with waiting and called people present, no subsequent arrivals or travel, and each proposed worker immediately free. Clearance in seconds is `ceil(demand / workers) * serviceSeconds`. A proposal at a closed counter assumes it reopens. No demand clears at zero. Positive demand without workers gives null clearance and an infeasibility warning. A null benefit means at least one plan cannot clear. Ties retain the baseline. Staff decide whether to act.

| Synthetic cocoa / photos | 2+2 clearance | 3+1 clearance | Decision |
| --- | ---: | ---: | --- |
| 60 / 20 | 30 min | 20 min | Consider 3+1. Photos rise from 10 to 20 min. |
| 40 / 40 | 20 min | 40 min | Keep 2+2. |
| 40 / 20 | 20 min | 20 min | Keep 2+2 on the tie. |

These fixtures assume 60 s per guest. The results estimate clearance, with no measurement of physical waiting outdoors.

## Service, walking and rehearsal

- Call `scheduleLine(arrivals, workers, paused)` per stall. Arrival ties follow input order. The first available worker wins, with lower index breaking ties. A pause lasts for the entire forecast. Visits without a start have null timing fields. `countsAtMinute` counts starts and completions at the boundary immediately.
- `estimateServiceSeconds(configured, samples)` uses the median of three or more completed service durations. With fewer samples it labels the configured pace assumed. Invalid durations raise `BAD_REQUEST`.
- `walkingSeconds(event, from, to)` uses directed shortest paths in seconds. `outingFits(event, from, activity, available, duration)` checks both walks, time at the activity (default zero) and the event return buffer. Missing routes or unknown ETA suppress the outing.
- The seeded rehearsal releases guests together from the stage. Each independently chooses a stall with equal probability. Walking follows configured edges between zone centres. Postcards take 60 s without a queue. Queue service uses each configured constant pace. Completed agents are marked leaving. A disconnected destination leaves the visitor at the stage. Frames require a whole number of ticks and at most five million sampled states.
- `snapshotFromFrame` exports counts only. Synthetic agents never enter live queues. Zone counts are illustrative and cannot establish crowd safety.

## Checks

Use Node 22.18.0 from the repository root.

```sh
npm ci
npm run typecheck
npm test -w @festiflow/simulation
npm run test:conformance
npm test
npm run build
npm run check:ownership
```
