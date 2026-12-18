# FestiFlow

Less physical waiting outdoors at a winter market.

A student in the cocoa queue at an outdoor Christmas market can step away to a sheltered postcard table. The vendor calls them back when it's their turn. When the carol concert ends and 80 people arrive at once, the organiser compares staffing plans for cocoa and photos using live demand, and sees both the benefit and the downside before approving a change.

A virtual ticket doesn't add service capacity. FestiFlow moves the wait somewhere warmer and helps staff spend their limited workers well. It is not a crowd-safety assessment.

> **Status:** MVP1 (web). The guest, vendor desk and organiser cockpit run locally against a session-bound API, using the real queue engine and staffing simulation. The Expo Android app (MVP2) and the finished venue view and demo (MVP3) are in progress.

## Repository layout

```
apps/
  web/        React + Vite: guest (mobile web), vendor desk, organiser cockpit
  api/        Lambda-compatible API handlers + local server
  mobile/     Expo React Native guest app (Android first), isolated dependencies
packages/
  contracts/   frozen shared types, ports, routes, fixtures (ff-contract-v1)
  queue/       virtual queue engine, ETA, return advice, stores
  simulation/  deterministic staffing comparison + seeded 1,000-visitor replay
  client/      cross-platform fetch client (web + Expo)
  conformance/ port conformance suites
  mocks/       labelled mock modules for development only
infra/        AWS SAM template and local DynamoDB configuration
docs/         architecture and setup
```

## Quick start (local only, no cloud, no Docker)

Requires Node 22.18 or later (`.nvmrc`).

```sh
npm ci
npm run dev        # API http://localhost:3000, web http://localhost:5173
```

Open http://localhost:5173 and try it as three people. Use separate browser windows or profiles so each has its own session:

1. **Guest:** pick a stall's join code (or open `/join/winter-market-2026?stall=cocoa`) and join. The pass shows your number, ETA and whether you have time for the indoor postcard table.
2. **Vendor:** open `/vendor` and choose the *Cocoa vendor* sample, then **Call next guest**. The guest's screen switches to *Called* with a two-minute countdown and a private one-time pass code and QR. Type or scan the code to redeem. A second redemption is refused.
3. **Organiser:** open `/organiser` and choose the *Organiser* sample. The live queue counts update every 5 s. **Compare with live counts** shows each staffing plan's clearing time, its benefit and its downside. The rehearsal panel replays the 80-visitor carol-concert surge (synthetic, clearly labelled).

A banner at the top always says what is running: local mode, the in-memory store, and any mock modules. The sample staff codes exist only in local mode.

### Checks

```sh
npm run typecheck && npm test && npm run build
npm run test:e2e     # Playwright: guest, vendor and organiser in separate browser contexts
```

### Local AWS execution (Docker + AWS SAM CLI, no AWS account or charges)

```sh
npm run build -w @festiflow/api
sam local invoke -t infra/template.yaml CompareFunction -e infra/events/compare.json
```

This runs the same `comparePlans` function the API uses, inside the official Lambda Node.js 22 runtime container.

See [AGENTS.md](AGENTS.md) for contribution rules and [docs/architecture.md](docs/architecture.md) for the design.

## Licence

MIT. See [LICENSE](LICENSE).
