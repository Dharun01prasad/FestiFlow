# FestiFlow: submission writeup (draft)

**Live:** https://d2yvzbafl3zy4m.cloudfront.net (press **Simulation** for a ready-made market with demo accounts)
**Repo:** https://github.com/Dharun01prasad/FestiFlow

## The problem

At winter markets and campus fairs, people stand in the cold for 20 minutes to get a hot drink or a photo. Vendors can't see how long their line really is. Organisers find out where the crowd is only by walking around. Standing in line is wasted time, and in winter it's an uncomfortable one.

## What we built

FestiFlow is a virtual queue with three apps, one per role:

- **Visitors** scan a stall's QR and get a numbered pass. They can hold up to three at once. Each pass shows people ahead, an estimated call time, and plain advice: *time to warm up*, *stay close*, *head back now*, *it's your turn*. A one-time QR code at the counter stops pass sharing. If visitors turn location on, the phone works out the walk back from where they really are.
- **Vendors** get a desk: the queue, who's next, counters, a pass scanner, pause and closing time, and a *running behind* button that updates every guest's estimate. They pin their stall once from inside it.
- **Organisers** create events, invite vendors and see every queue, vendor and waiting visitor live. Their **live map** (2D and 3D) follows the vendors' real pins and shows where people are gathering.

A **Simulation** button runs a whole demo market through the real queue engine, so judges can try every screen.

**Privacy by design.** Visitor coordinates never leave the phone. The phone computes walking times itself and sends only which 10 m square it is in. That square is filed under a random code made fresh each time sharing starts, never under the account, and it is forgotten after 90 seconds. The organiser sees only squares with 3 or more people. No trails are stored.

**Honest limits.** A virtual queue doesn't add capacity; it moves the wait somewhere warmer. It isn't a crowd-safety system. On the web, alerts and location work while the page is open. Background alerts with the phone locked are the next step, in the native app.

## Where AWS fits

FestiFlow is deployed as one AWS SAM stack in ap-southeast-2 (Sydney):

| AWS service | Role |
|---|---|
| **AWS Lambda** (Node.js 22) | The whole API: accounts, passes, the queue engine, vendor desk, live map, simulation |
| **Amazon API Gateway** (HTTP API) | HTTPS routes into Lambda |
| **Amazon DynamoDB** (on demand, with TTL) | Queues, passes, accounts, events, stall pins, presence squares that expire after 90 s |
| **Amazon CloudFront + Amazon S3** | Serves the web app and forwards `/api/*`, so the browser sees one secure origin |
| **AWS Secrets Manager** | Generated secret that signs one-time pass proofs |
| **AWS SAM CLI** | Infrastructure as code, local Lambda runs in the official runtime container, and the deploy |
| **AWS Budgets** | A $10/month cost alarm |

Lambda has no timers, so the simulation keeps its state in DynamoDB and advances while someone is watching. Many Lambda instances share it safely through a short conditional-write lock.

## How it was built

TypeScript throughout: React + Vite for the web, a Lambda-compatible Node API, a shared contracts package, and an Expo React Native guest app (in progress). There are about 190 automated tests (unit, API, mobile component and Playwright browser tests), and CI runs them on every pull request.

**AI coding tools used:** Claude Code (Anthropic) as the lead engineer across the app, API, AWS and docs. OpenAI Codex agents built the queue-engine and simulation libraries in the first phase.
