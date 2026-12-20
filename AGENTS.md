# AGENTS.md: rules for every agent working on FestiFlow

Read this before any Git write. It is the source of truth for branches, path ownership, commands and fixtures. Only the lead changes this file.

## Roles and path ownership

| Agent | Owns (may edit) | Branch prefix |
|---|---|---|
| **Lead (Claude)** | Everything **except** the two worker paths below: `apps/**`, `packages/contracts`, `packages/client`, `packages/mocks`, `packages/conformance`, `infra/**`, `docs/**`, `scripts/**`, `.github/**`, every `package.json`, `package-lock.json`, root configs, `AGENTS.md`, `CLAUDE.md`, `README.md` | `feat/lead-` |
| **Codex D (queue)** | `packages/queue/src/**`, `packages/queue/test/**`, `packages/queue/README.md` | `feat/queue-` |
| **Codex J (simulation)** | `packages/simulation/src/**`, `packages/simulation/test/**`, `packages/simulation/README.md` | `feat/sim-` |

- Every agent may **read** all source.
- Never edit another owner's files to unblock yourself. That includes `package.json`, lockfiles, configs, contracts and the conformance suite. Ask in a PR comment or a repo issue instead. Dependency requests go to the lead.
- CI runs `node scripts/check-ownership.mjs` on every PR. A violation fails the PR.
- UI, API, AWS/SAM and mobile work stay with the lead. They are never delegated.
- **Current mode (from v1.1.0):** Dharun has paused the Codex workers, and the lead works alone. Ownership is unchanged: the lead still doesn't edit `packages/queue/{src,test}` or `packages/simulation/{src,test}`, and the platform is built on their existing ports.

## Branches, PRs and merges

- One short-lived branch per agent per MVP, e.g. `feat/queue-mvp1`. Base and PR target are always `main`. There is no shared integration branch.
- `main` changes only by reviewed PR. **Only the lead merges.** No force pushes, history rewrites or rule bypasses.
- Before asking for a merge: `git fetch origin && git merge origin/main` into your branch with a clean tree, rerun all checks, then push normally. If a merge conflict touches files you don't own, abort that merge and ask the lead.
- Every PR body includes scope, the checks you ran with their output summary, one failure case you tested, unresolved limits and a review request. Never include secrets, tokens or private ticket proofs.
- A finished worker stays on review duty until the PR merges. Requested changes come before waiting for the next gate.

## Release gates (tags)

| Tag | Meaning | Unblocks |
|---|---|---|
| `ff-contract-v1` | Foundation: frozen contract, fixtures, placeholders, conformance suites | MVP1 |
| `ff-mvp1` | Web MVP merged and tested on main | MVP2 |
| `ff-mvp2` | Expo Android guest app merged and tested | MVP3 |
| `ff-mvp3` | Finished experience merged and tested | release fixes |
| `v1.0.0` | Release | — |

Only the lead creates tags, always on a tested `main` commit. Tags never move. Before starting a phase, verify your gate:

```sh
git ls-remote --exit-code --refs origin refs/tags/<gate>   # exit 2 = absent
git fetch origin --prune --tags
git merge-base --is-ancestor <gate> origin/main
git switch -c <branch> origin/main
```

While waiting for a gate, poll every 90 s and back off to at most 5 min. After 20 min with no progress, post one blocker comment and continue with independent tests or docs.

## Merge order within an MVP

Codex D (queue) → Codex J (simulation) → lead. If a PR is blocked, an independent green PR may merge first. Library PRs must never depend on a later UI change to pass.

## Commands

Requires Node `>=22.18 <25` (see `.nvmrc`). Tests use Node's built-in runner with native TypeScript type stripping, so there is no build step for libraries.

```sh
npm ci                      # clean install (root workspaces; apps/mobile is separate)
npm run typecheck           # tsc --noEmit in every workspace
npm test                    # node:test in every workspace
npm run build               # web production build
npm run test:conformance    # port conformance: mocks always, real packages once implemented
npm run check:ownership     # path ownership for the current branch vs origin/main
npm test -w @festiflow/queue        # one workspace
npm run dev                 # local API :3000 + web :5173 (in-memory store, single process, no Docker needed)
npm run test:e2e            # Playwright, two/three browser contexts, separate e2e event, fresh API on :3100
```

MVP2 added `npm run mobile` (Expo dev server), `npm run mobile:check` and `npm run test:e2e:dynamo`. MVP3 added `npm run demo`, `npm run bench` and `npm run aws:local`.

### Local AWS tooling (lead)

```sh
npm run build -w @festiflow/api                                   # bundles apps/api/dist/api.mjs
sam local invoke -t infra/template.yaml CompareFunction -e infra/events/compare.json   # Docker required
docker compose -f infra/docker-compose.yml up -d                  # DynamoDB Local on 127.0.0.1:8000
```

### TypeScript rules (needed for native type stripping)

- Relative imports include the `.ts` extension, e.g. `import { x } from './x.ts'`.
- Use `import type` for type-only imports.
- No `enum`, `namespace`, or constructor parameter properties (`erasableSyntaxOnly`).

## The contract (`packages/contracts`, frozen at `ff-contract-v1`)

- `src/types.ts`: domain types (Event, Zone, Stall, Lane, Ticket, Pass, Snapshot, Plan, Comparison, Observation, simulation frames). ISO UTC timestamps, durations in seconds, and an envelope of `eventId, version, source (live|rehearsal), seed, sampledAt`.
- `src/ports.ts`: **the interfaces workers implement** (`QueueModule`, `SimulationModule`, `QueueStore`) and the exact behavioural rules in doc comments.
- `src/routes.ts`: HTTP routes under `/api`, headers and request/response bodies. Revision 1.1 adds lead-only routes (sessions, `/me`, event info, the vendor's called list, observation withdrawal and the local demo clock). Revision 1.2 adds organiser event setup (`POST /events`, `PUT /events/{id}`, `GET /events/{id}/staff-codes`, `DELETE /sessions/current`) with `src/setup.ts` (`EventSetup`, `parseEventSetup`, `eventFromSetup`). Worker ports are unchanged; the seeded fixture events stay read-only. **Revision 2.0** (`src/platform.ts`) adds accounts, organisations, per-role session cookies, several passes per visitor, stall operations, the vendor desk, organiser lists and the local simulation. It changes some lead-only response shapes (`/me`, `POST /events`). Queue and simulation ports are unchanged, and the Expo app's v1 routes still work. **Revision 2.1** (`src/location.ts`) adds stall pins, coarse presence cells and the organiser live map. Visitor coordinates never reach the server: presence accepts only `{ cell, observedAt }`. **Revision 2.2** adds a random `shareId` to presence (the cell is filed under it, not the account), `DELETE` presence takes `{ shareId }`, and a `RATE_LIMITED` (429) error code. **Revision 2.3** adds event codes (`src/eventCode.ts`, `GET /event-codes/{code}`, `EventSummary.code`).
- `src/errors.ts`: `FestiError` codes mapped to HTTP status. Unimplemented code throws `NOT_IMPLEMENTED` and never returns fake data.
- `src/fixtures.ts`: frozen fixtures, listed below.

Changes after the tag need a versioned replacement (`CONTRACT_VERSION` bump) announced here. Until then, build against the frozen contract.

## Fixtures

| Fixture | Use |
|---|---|
| `makeWinterMarketEvent(id)` | 60 × 40 m market: carol stage, cocoa and photo queues, sheltered postcard table, editable walking times |
| `DEMO_EVENT_ID` / `E2E_EVENT_ID` | The demo event and a **separate** event for automated end-to-end clients |
| `QUEUE_SCENARIO`, `makeQueueScenarioRecords` | C22 in service, C23 ahead of C24, 180 s each. Expected: ETA 360 s with `roam` at 18:00, `return-now` at 18:03, called at 18:06, invalid at 18:08 |
| `REPLAY_SCENARIOS`, `PLAN_2_2`, `PLAN_3_1` | 80-visitor surge comparisons: 60/20 (3+1 wins, photos 10→20 min), 40/40 (reverses), 40/20 (tie keeps baseline) |
| `SURGE_CONFIG` | 1,000 seeded synthetic visitors over 30 min, 5 s ticks |

## Mocks and placeholders

- `packages/queue` and `packages/simulation` start as **typed placeholders**. Each export throws `NOT_IMPLEMENTED` and `implementationStatus` is `'placeholder'`. Workers replace only `src/` and `test/`, keep every export signature, and set `implementationStatus = 'implemented'` when the conformance suite passes.
- `packages/mocks` holds the lead's **explicitly labelled** mock modules, used for UI development and to validate the conformance suites. Mocks are never wired into a demo, AWS or release build. The API refuses to start with a mock outside local development.
- `packages/conformance` runs every suite against the mocks on each build. It runs them against the real packages as soon as they report `implemented`, and shows a visible skip until then.

## Demo and data rules

- One laptop: guest, vendor and organiser browser contexts, plus an Android emulator or a phone on a trusted LAN. A phone cannot reach the laptop's `localhost`. Use the emulator host `10.0.2.2` or a private LAN address. Never use a public tunnel for guest data.
- Synthetic traffic never enters a real event's queues. The local simulation runs only on its own event (`winter-market-live`, labelled "simulation"), and its visitors are labelled "Simulated visitor" everywhere. Opt-in observations, queue counts and synthetic visitors stay separate and labelled.
- Location is opt-in, foreground only, and reduced to a zone **on the device**. No coordinates are uploaded and no trails are shown. Observations expire after 60 s. Guests who deny location keep every queue function.
- This is not a crowd-safety assessment. Never claim measured savings without measuring physical waiting.
- CI and tests use fixtures only. No cloud calls, no paid resources and no secrets in the repo. Use `.env.example` for configuration shape.
