# FestiFlow

Less physical waiting outdoors at a winter market.

A student in the cocoa queue at an outdoor Christmas market can step away to a sheltered postcard table. The vendor calls them back when it's their turn. When the carol concert ends and 80 people arrive at once, the organiser compares staffing plans for cocoa and photos using live demand, and sees both the benefit and the downside before approving a change.

A virtual ticket doesn't add service capacity. FestiFlow moves the wait somewhere warmer and helps staff spend their limited workers well. It is not a crowd-safety assessment.

> **Status:** foundation (`ff-contract-v1`). The shared contract, fixtures and test harness are in place. The queue engine and simulation are being implemented, and the web app, mobile app and AWS wiring arrive in later milestones.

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

## Quick start

Requires Node 22.18 or later (`.nvmrc`).

```sh
npm ci
npm run typecheck
npm test
npm run build
```

See [AGENTS.md](AGENTS.md) for contribution rules and [docs/architecture.md](docs/architecture.md) for the design.

## Licence

MIT. See [LICENSE](LICENSE).
