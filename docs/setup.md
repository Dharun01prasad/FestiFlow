# Setup

## Requirements

| Tool | Version | Needed for |
|---|---|---|
| Node.js | 22.18 or later, below 25 (`.nvmrc`) | everything |
| npm | ships with Node | everything |
| Docker | any recent version | DynamoDB Local, the local Lambda runtime |
| AWS SAM CLI | 1.175 tested | `npm run aws:local` (no AWS account needed) |
| Playwright Chromium | `npx playwright install chromium` | `npm run test:e2e` |
| Android SDK / Expo dev build | optional | running the guest app on a device (not verified here) |

## Install and check

```sh
npm ci
npm run typecheck && npm test && npm run build
npx playwright install chromium && npm run test:e2e
```

## Run

| Command | What it starts |
|---|---|
| `npm run demo` | Seeded solo demo: API and web, real modules, 23 guests already served, so the next cocoa join is C24. `DEMO_HOST=0.0.0.0` exposes the web app on your private LAN. |
| `npm run dev` | API (:3000) and web (:5173) with an empty in-memory store. `WEB_HOST=0.0.0.0` for LAN. |
| `npm run mobile` | Expo dev server for `apps/mobile` (run `npm ci` in `apps/mobile` first). |
| `npm run bench` | Reproducible benchmark (see [benchmark.md](benchmark.md)). |
| `npm run aws:local` | The comparison Lambda in the AWS Lambda runtime container via SAM. Prints a redacted request ID. |
| `npm run test:e2e:dynamo` | The browser suite against DynamoDB Local, with fresh tables and a per-run proof secret. |

## DynamoDB Local

```sh
docker compose -f infra/docker-compose.yml up -d
node infra/create-local-tables.mjs
FESTIFLOW_DYNAMODB_ENDPOINT=http://127.0.0.1:8000 FESTIFLOW_QUEUE_TABLE=festiflow-queue FESTIFLOW_APP_TABLE=festiflow-app \
  FESTIFLOW_PROOF_SECRET=<32+ random characters, never committed> npm run dev
```

## Environment

See [.env.example](../.env.example). Important variables:

- `FESTIFLOW_MODE`: `local-dev`, `demo` or `aws`. Mocks and sample staff codes are refused outside local modes.
- `FESTIFLOW_PROOF_SECRET`: required with DynamoDB. Server-only, the same value in every process.
- `FESTIFLOW_VENUE_ANCHOR="lat,lng[,rotationDeg]"`: enables opt-in zone sharing in the guest app.

## Phone on the LAN

Run `DEMO_HOST=0.0.0.0 npm run demo` and open the printed `http://192.168.x.x:5173` link on a phone on the same Wi-Fi. Never use a public tunnel: guest data stays on the venue network, and the guest app refuses tunnel hosts. The Android emulator reaches the computer at `http://10.0.2.2:5173`.
