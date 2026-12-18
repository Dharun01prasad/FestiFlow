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

For live comparisons supply the server snapshot unchanged. The estimate starts at `sampledAt`, with waiting and called people present, no subsequent arrivals or travel, and each proposed worker immediately free. Clearance in seconds is `ceil(demand / workers) * serviceSeconds`. A proposal at a closed counter assumes it reopens. No demand clears at zero. Positive demand without workers gives null clearance and an infeasibility warning. A null benefit means at least one plan cannot clear. Among the fastest finite plans, prefer the baseline if present, otherwise the first in request order. If all plans are infeasible the baseline ID remains with no finite tie. Staff decide whether to act.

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

## Mobile helpers

```ts
import { makeWinterMarketEvent } from '@festiflow/contracts';
import { estimateCall, selectActivity, zoneForReading } from '@festiflow/simulation';

const event = makeWinterMarketEvent();
const now = '2026-12-19T18:00:00.000Z'; // use server time in the app
const estimate = estimateCall({
  ahead: 2, openLanes: 1, serviceSeconds: 180,
  elapsedInServiceSeconds: 0, completedServiceSeconds: [],
}); // 360 s available, assumed pace
const waiting = {
  stallId: 'cocoa', etaSeconds: estimate.etaSeconds, sampledAt: now,
  now, failedPolls: 0, paused: false, activitySeconds: 60,
};
selectActivity(event, waiting); // roam, 120 + 60 + 120 + 60 = 360 s, no location
selectActivity(event, { ...waiting, etaSeconds: 180 }); // return-now

// Synthetic example of a foreground, opted-in reading already converted to venue metres.
const zoneId = zoneForReading(event, { x: 16, y: 5, accuracyMetres: 2, observedAt: now }, now);
const observations = zoneId ? [{ eventId: event.id, zoneId, observedAt: now }] : [];
selectActivity(event, { ...waiting, observations });
```

Use the waiting pass's server ETA and server time when available. The helper subtracts the sample age once. For a local estimate, `ahead` includes people in service. `estimateCall` uses the contract's whole batches across open lanes and deducts elapsed service up to one service period. A paused queue or no lanes yields null. Called and resolved tickets follow the server pass directly.

The shortest configured outing wins, with stall order breaking ties. Omit `observations` on opt-out to use the queue as the starting point and allow for the return from the activity. With opt-in, pass only one guest's current observations. Unknown or conflicting zones suppress advice. Two failed polls, paused service, future timestamps or data aged 60 s or more also suppress advice. A null zone means do not submit an observation.

Only call the zone helper with explicit opt-in while visible. The app owns permissions, coordinate conversion and stopping on exit or opt-out. The accuracy disk must fit strictly within one venue zone. An edge touch, overlapping match, invalid reading or accuracy over 50 m returns null. The function retains nothing. Keep coordinates off the network.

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
