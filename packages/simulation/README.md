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

## Paired replay and deterministic sampling

```ts
import { makeWinterMarketEvent, PLAN_2_2, PLAN_3_1, SURGE_CONFIG } from '@festiflow/contracts';
import { pairedReplay, pairedSurge, totalsAt, summarizeTrace, simulate, frameAt } from '@festiflow/simulation';

const venue = makeWinterMarketEvent();
const plans = [PLAN_2_2, PLAN_3_1];
const pair = pairedReplay(venue, 2026, plans, {
  demand: { cocoa: 60, photos: 20 },
  serviceSeconds: { cocoa: 60, photos: 60 },
  minutes: 40,
});
pair.results.map(r => [r.planId, r.clearSeconds, r.minutes[10]!.stalls]);

const traces = pairedSurge(venue, SURGE_CONFIG, plans);
const totals = totalsAt(traces[0]!, 120);
const reports = traces.map(trace => summarizeTrace(trace, 1800));
const replay = simulate(venue, SURGE_CONFIG);
frameAt(replay, 30, 2);       // 30 s elapsed at double speed, sample at 60 s
frameAt(replay, 50, 0, 60);   // paused at 60 s
frameAt(replay, 10, 1, 60);   // resumed for 10 s
frameAt(replay, 0);           // restart
```

**Fixed demand.** `pairedReplay` defaults to the 60/20 fixture above. A number of guests means simultaneous arrivals at zero. An array such as `{ cocoa: [0, 0, 30], photos: [90] }` gives each guest's arrival second. An omitted queue has zero demand. The seed labels this explicit input and never perturbs it. Each minute from zero through the requested horizon includes waiting, serving and completed counts per stall. Clear times include later arrivals beyond the chart horizon. At minute 10 the 60/20 fixture has 38 cocoa and 0 photo guests waiting with 2+2, versus 27 and 9 with 3+1. Switching to 40/40 reverses the winning plan.

**Concert release.** `visitorTrace(event, config)` stores one record per synthetic visitor and one shortest path per destination. `pairedSurge` generates the release once, then schedules that same population under each plan. The seed determines stall choices and display offsets. The configured travel and service durations are fixed. Visitor 0 in the seed 2026 baseline leaves the stage at 0 s, reaches cocoa at 90 s, starts at 90 s and finishes at 150 s. At 120 s, 327 are travelling, 667 waiting (346 cocoa and 321 photos), 4 serving, 2 completed and 0 stranded. These counts sum to 1,000.

`totalsAt` counts postcard participation as serving. Disconnected guests stay at the stage, marked arriving in the frozen frame format and stranded in the trace totals. Reachable queues without staff accumulate waiting guests. Either case with unresolved demand gives null clearance. `frameAt` returns the last complete tick, clamped to the run end. Treat returned frames as read-only. Only rehearsal aggregates belong in the organiser comparison.

## Local synthetic benchmark

Call `benchmarkSimulation(venue, 10, () => performance.now())` in a worker or use the test command below. The clock is supplied by the caller. The benchmark times full frame generation and a two-plan comparison of the same 120 s baseline snapshot separately. Serialization and reporting are outside both timers. Percentiles use nearest ranks, including the first run.

```powershell
$env:FESTIFLOW_BENCH_RUNS = '10'
node --expose-gc --test packages/simulation/test/bench.test.ts
```

On Windows x64, Ryzen 5 7235HS, Node 22.18.0, 10 local runs of seed 2026 with 1,000 visitors, 1,800 seconds and 5-second ticks measured the following.

| Operation | p50 ms | p95 ms |
| --- | ---: | ---: |
| Generate 361 frames | 79.424 | 173.829 |
| Compare two staffing plans | 0.123 | 1.256 |

The frame array occupied 43,652,224 bytes as UTF-8 JSON, with a largest frame of 124,530 bytes. A separate run retained roughly 40,728,848 heap bytes after garbage collection. Heap deltas vary by runtime and collection timing. A single baseline visitor trace serialized to 231,116 bytes.

| Staffing | Mean forecast wait (s) | p90 wait (s) | Waiting at 30 min | Serving | Completed | Stranded |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 2+2 | 5,023.42 | 9,060 | 555 | 4 | 441 | 0 |
| 3+1 | 6,477.86 | 15,420 | 556 | 4 | 440 | 0 |

Both wait distributions use the same 673 queue visitors and their eventual starts, including those beyond the 30-minute display window. The 327 postcard visitors count towards completions and are excluded from queue waits. These are synthetic projections under fixed service capacity. No physical waiting or savings were measured.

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
