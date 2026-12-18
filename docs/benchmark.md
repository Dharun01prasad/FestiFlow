# Benchmark

```sh
npm run bench                                                     # memory store
FESTIFLOW_DYNAMODB_ENDPOINT=http://127.0.0.1:8000 npm run bench   # plus DynamoDB Local (docker compose -f infra/docker-compose.yml up -d)
FESTIFLOW_BENCH_RUNS=20 npm run bench                             # more runs
```

`scripts/bench.ts` prints one JSON report on stdout and a short summary on stderr. It combines:

- **Simulation** (`benchmarkSimulation` from `@festiflow/simulation`): `simulate` with 1,000 visitors over 1,800 s at 5 s ticks (seed 2026), and `comparePlans` at the 120 s snapshot. Serialization is excluded from the timings.
- **Replay packing** (`apps/web/src/lib/replay.ts`): turning a run into the transferable typed arrays the venue view uses.
- **Queue engine** (`packages/queue/test/bench.ts`): join, getPass, callNext and redeem latency, 80 guests at concurrency 4 (seed 2026), plus listing and snapshotting a stall with 1,000 historic tickets.

All inputs are fixed, so the counts reproduce exactly. Timings depend on the machine.

## Recorded run

13th Gen Intel Core i7-13650HX (20 logical CPUs), Windows 11, Node 24.14.1, DynamoDB Local 2.6.1 in Docker, 10 runs.

| Measure | p50 | p95 |
|---|---:|---:|
| `simulate` 1,000 visitors × 361 frames | 21.2 ms | 54.1 ms |
| `comparePlans` (2 plans) | 0.044 ms | 0.338 ms |
| Replay packing | 6.2 ms | 8.3 ms |

The packed run is 3.3 MB of typed arrays, against 43.7 MB as JSON frames.

| Queue operation | Memory p50 / p95 ms | DynamoDB Local p50 / p95 ms |
|---|---|---|
| join | 0.13 / 1.05 | 61.8 / 148.3 |
| getPass | 0.023 / 0.054 | 24.9 / 49.0 |
| callNext | 0.034 / 0.067 | 33.5 / 78.4 |
| redeem | 0.024 / 0.048 | 41.2 / 66.6 |

Stall history of 1,000 resolved tickets plus one waiting:

| Store | List | Snapshot |
|---|---:|---:|
| Memory | 0.05 ms | 0.29 ms |
| DynamoDB Local | 49.8 ms | 19.7 ms |

Both stay well inside the API's 10 s deadline.

The local Lambda runtime (`npm run aws:local`) reported **155 ms** duration for one comparison invoke, plus about 6 s of container start.

## What these numbers are not

- They don't measure HTTP, a real AWS region, cold starts in AWS, or phones.
- DynamoDB Local is a Java emulator. Its latency says nothing about DynamoDB in AWS.
- The surge is synthetic: simultaneous entry, uniform choices, fixed walking and service times. Under these assumptions, at 30 minutes, 441 (2+2) and 440 (3+1) of the 1,000 visitors have completed. That is a property of the model, not a measured saving of physical waiting.
