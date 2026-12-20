# FestiFlow

Less physical waiting outdoors at a winter market.

A visitor scans the QR at the cocoa stall, gets a numbered pass and goes somewhere warm. The pass says how many people are ahead, when they'll be called and when to head back. The vendor's desk shows the queue, who's next and a scanner for the one-time pass code. The organiser sees every queue, vendor and visitor live.

A virtual ticket doesn't add service capacity. FestiFlow moves the wait somewhere warmer. It is not a crowd-safety assessment.

> **Live:** https://d2yvzbafl3zy4m.cloudfront.net (press **Simulation** for a demo market with ready-made accounts)
>
> **Status:** v2 platform, deployed on AWS (Lambda + API Gateway + DynamoDB, web on S3 + CloudFront) and runnable locally.
> - **Web:** organiser, vendor and visitor accounts, each with its own app; organisations, events, invite codes and up to 3 passes per visitor. Stalls are pinned by their vendors; visitors can opt in to walking times from where they are (coordinates stay on the phone), and organisers get a live 2D/3D map with crowd heat. The visitor app installs to the home screen, can keep the screen on, and chimes, buzzes and notifies when it's time. A **Simulation** button runs a demo market with ready-made accounts. Everything runs against a session-bound API with the real queue engine (memory or DynamoDB).
> - **Guest app:** the Expo Android app (single pass, no sign-in) is tested at the component and protocol level, but **not yet on an Android device** (no Android SDK on the build machine).
> - **AWS:** one SAM stack in ap-southeast-2: the API runs on Lambda behind an HTTP API, data lives in DynamoDB, and CloudFront serves the web app and `/api/*` from one HTTPS origin. The Simulation button works there too. A $10 monthly AWS budget watches spend. Deploy steps are in [infra/README.md](infra/README.md); limits are in [docs/known-limitations.md](docs/known-limitations.md).

## Repository layout

```
apps/
  web/        React + Vite: visitor app (mobile web), vendor desk, organiser dashboard, sign-up
  api/        Lambda-compatible API handlers, accounts, simulation + local server
  mobile/     Expo React Native guest app (Android first), isolated dependencies
packages/
  contracts/   shared types, ports, routes, fixtures (contract revision 2.0)
  queue/       virtual queue engine, ETA, return advice, stores
  simulation/  deterministic staffing comparison + seeded replay (used by /api/compare)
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
npm run demo       # API http://localhost:3000, web http://localhost:5173 (in-memory store)
DEMO_SIMULATE=1 npm run demo   # same, with the simulation already running
```

Open http://localhost:5173.

- **Fastest:** press **Simulation** → **Start simulation**. You get a demo market, simulated visitors, and organiser, vendor and visitor accounts to open in separate tabs.
- **From scratch:** sign up as an organiser (`/signup?as=organiser`), create an event, send a vendor their invite code (they sign up at `/signup?as=vendor`), and open the stall's join link on a phone.

What each person sees, the demo accounts, and how the simulation works: [docs/user-guide.md](docs/user-guide.md). Setting up an event and how the estimates work: [docs/organiser-guide.md](docs/organiser-guide.md).

The footer says what is running (local mode, store). A warning appears at the top only if the API is unreachable or a mock module is wired in.

### Checks

```sh
npm run typecheck && npm test && npm run build
npm run test:e2e     # Playwright: organiser → vendor → visitor flow, the simulation, and the mobile client path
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

### Deploying to AWS

See [infra/README.md](infra/README.md). In short: `npm run build`, `sam deploy` with `Mode=aws`, then sync `apps/web/dist` to the stack's bucket.

### Local AWS execution (Docker + AWS SAM CLI, no AWS account or charges)

```sh
npm run build -w @festiflow/api
sam local invoke -t infra/template.yaml CompareFunction -e infra/events/compare.json
```

This runs the same `comparePlans` function the API uses, inside the official Lambda Node.js 22 runtime container.

```sh
npm run aws:local   # same, plus result and a redacted Lambda request ID
```

### Benchmark

`npm run bench` prints a reproducible JSON report (seeded simulation, replay packing, queue engine). Recorded numbers are in [docs/benchmark.md](docs/benchmark.md).

## Documentation

- [docs/user-guide.md](docs/user-guide.md): the three apps, accounts and the simulation
- [docs/organiser-guide.md](docs/organiser-guide.md): event setup and how the estimates work
- [docs/setup.md](docs/setup.md): requirements, commands, environment
- [docs/architecture.md](docs/architecture.md): design, accounts and passes, privacy, AWS mapping
- [docs/demo-script.md](docs/demo-script.md): the 160-second recording script
- [docs/benchmark.md](docs/benchmark.md): method and recorded results
- [docs/known-limitations.md](docs/known-limitations.md): what is not verified and why
- [apps/mobile/README.md](apps/mobile/README.md): Expo guest app
- [AGENTS.md](AGENTS.md): contribution rules

## Licence

MIT. See [LICENSE](LICENSE).
