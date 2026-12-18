# FestiFlow

Less physical waiting outdoors at a winter market.

A student in the cocoa queue at an outdoor Christmas market can step away to a sheltered postcard table. The vendor calls them back when it's their turn. When the carol concert ends and 80 people arrive at once, the organiser compares staffing plans for cocoa and photos using live demand, and sees both the benefit and the downside before approving a change.

A virtual ticket doesn't add service capacity. FestiFlow moves the wait somewhere warmer and helps staff spend their limited workers well. It is not a crowd-safety assessment.

> **Status:** MVP2. The web guest, vendor desk and organiser cockpit run against a session-bound API with the real queue engine (memory or DynamoDB) and staffing simulation. The Expo Android guest app is built and tested at the component and protocol level. It has **not yet been verified on an Android device**, because no Android SDK is installed on the build machine. The finished venue view and demo (MVP3) are in progress.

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
npm run test:e2e     # Playwright: guest, vendor and organiser contexts, plus the mobile client path
npm run mobile:check # Expo app typecheck and jest-expo tests (after npm ci in apps/mobile)
```

### Android guest app (Expo)

The guest app lives in `apps/mobile` with its own dependencies. On the same Wi-Fi:

```sh
WEB_HOST=0.0.0.0 npm run dev                 # open the web app on a computer via its LAN address
cd apps/mobile && npm ci && npx expo start --lan
```

Scan a stall's join QR in the app, or paste the join link. The Android emulator reaches the computer at `http://10.0.2.2:5173`. The app refuses public tunnel addresses, because guest data stays on the venue network. Details, checks and device status are in [apps/mobile/README.md](apps/mobile/README.md).

### DynamoDB Local (Docker)

```sh
docker compose -f infra/docker-compose.yml up -d
npm run test:e2e:dynamo   # fresh tables + a per-run proof secret, then the Playwright suite
```

To run the API on DynamoDB yourself, set `FESTIFLOW_DYNAMODB_ENDPOINT`, both table names and a server-only `FESTIFLOW_PROOF_SECRET` (see `.env.example`). The API refuses to start on DynamoDB without that secret.

### Local AWS execution (Docker + AWS SAM CLI, no AWS account or charges)

```sh
npm run build -w @festiflow/api
sam local invoke -t infra/template.yaml CompareFunction -e infra/events/compare.json
```

This runs the same `comparePlans` function the API uses, inside the official Lambda Node.js 22 runtime container.

See [AGENTS.md](AGENTS.md) for contribution rules and [docs/architecture.md](docs/architecture.md) for the design.

## Licence

MIT. See [LICENSE](LICENSE).
