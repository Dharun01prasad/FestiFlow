# Known limitations

## Not verified

- **Android device and APK.** The build machine has no Android SDK or adb, so no APK has been built and no phone or emulator has been tested. What is verified: TypeScript, jest-expo component tests, the Android Hermes bundle (`expo export`), and the guest app's network path against the real API (`e2e/mobile-protocol.spec.ts`, from Node).
- **AWS hosting is a demo stack.** One SAM stack (Lambda, HTTP API, DynamoDB on demand, S3 + CloudFront, a generated Secrets Manager proof secret) on the CloudFront default domain, with no custom domain, WAF, alarms or backups. Deploys are manual (`sam deploy` plus an S3 sync), not CI. Cold starts can add about a second to the first request.
- **Location on real phones.** Stall pins, the geofence and on-device walking times are tested with emulated browser geolocation (Playwright) and unit tests, not on a real phone at a real venue. GPS error (5-20 m outdoors) limits walking times between nearby stalls.
- **Physical outcomes.** FestiFlow has not been run at a real market. No reduction in physical waiting, cold exposure or crowding has been measured.

## By design

- **Not a crowd-safety system.** Crowd heat and zone counts come only from phones that opted in, and squares with fewer than 3 are hidden. They undercount by an unknown amount and are not a density or safety assessment.
- **Staffing comparison model.** It assumes no new arrivals, no travel, and a fixed service time per guest per worker. Real service times vary, and the comparison shows its assumptions next to every result.
- **Synthetic rehearsal.** The 1,000-visitor surge uses simultaneous entry, uniform stall choice, and fixed walking and service times. Long-tail waits extend beyond the 30-minute replay.
- **Accounts are basic.** Email and password with scrypt hashing, HttpOnly session cookies, a 15-minute lock after 5 failed sign-ins. There is **no email verification, password reset, account deletion or 2FA**, and emails are never sent. A production deployment needs a managed identity service (for example Cognito).
- **Legacy staff codes.** The pre-v2 sample codes (`demo-vendor-cocoa` and so on) and minted staff codes still sign in a stall or event session in local and demo modes. The Expo guest app and the protocol test use them. The web app uses accounts only.
- **Guest app (Expo) is one pass.** The web visitor app holds up to 3 passes and accounts. The Expo app still uses the v1 single-pass flow (`/me/pass` returns the earliest pass) and has no sign-in.
- **Simulation.** Runs locally, and on AWS when the stack sets `EnableSimulation=1`. Locally it ticks on a timer. Lambda has no timer, so on AWS it advances only while someone has a page open, at most every 2.5 s. Its state lives in the app table, so all Lambda instances share it. Its event, organisation and accounts are fixed and their password is public by design, so anyone with the URL can start or stop it. The demo clock and the sample staff codes stay local-only.
- **Venue size.** Custom venues use the same 60 × 40 m grid as the sample (the simulation and venue renderers depend on it). Areas are rectangles in the editor.
- **No staffing comparison or venue rehearsal on screen.** v2 removed the organiser cockpit comparison and the 1,000-visitor venue view from the web app. The comparison API (`/api/compare`) and `@festiflow/simulation` are unchanged and tested.
- **Visitor list.** The organiser's visitor list covers people in a queue now and people who finished in the last two hours. There is no history export.
- **Three passes per visitor.** One per stall, at most three at once, to stop one person holding places everywhere.
- **Demo clock.** Local mode only. It shifts server time for every session on that server.

## Technical

- **Queue consistency.** Each command is one DynamoDB transaction. The pass view and the organiser snapshot use separate reads, so they can briefly show different commits. A client that loses a response must retry with the same request ID to learn the outcome (see `packages/queue/README.md`).
- **Stall history reads.** Listing a stall reads its full ticket history: 1,000 tickets take about 50 ms on DynamoDB Local. A long-running event would need archiving or a bounded index.
- **Proof secret.** Every API process sharing a DynamoDB table must use the same `FESTIFLOW_PROOF_SECRET`. A mismatch makes lost-response join retries fail closed.
- **Location edge cases.** A reading counts only if its whole accuracy disk is inside one zone, so guests near zone edges or with poor GPS are not counted. Zone sharing needs the venue anchor (`FESTIFLOW_VENUE_ANCHOR`).
- **Event edits.** An update checks the event version, but the version check and the write are separate key-value operations. Two organisers saving the same event (or a vendor changing counters) at the same instant on separate API processes could lose one change.
- **Organiser lists scan.** The overview and visitor list read every stall's ticket history on each refresh. Fine for a market; a large festival would need an index.
- **The Android app is a Trusted Web Activity.** It runs the live site in the phone's Chrome, so it needs Chrome (or another TWA-capable browser) and a connection. Alerts and location still need the app open in front, like the web. If the `assetlinks.json` fingerprint doesn't match the signing key, Chrome shows a small URL bar above the app.
- **Event codes are public by design** (6 characters, derived from the event id). Knowing one only shows that event's stalls. Looking a code up reads the event index, which is fine at hackathon scale but would need a lookup table at thousands of events.
- **Alerts need the page open.** The chime, vibration and notification come from the open page (or the installed app in front). With the page closed or the phone locked, nothing arrives until it's opened again. Web push or the native app would fix this. **Keep screen on** uses the browser's Wake Lock (Chrome, Edge, Safari 16.4+), and sound plays only after the visitor has touched the page once.
- **Location on the web is foreground only.** The browser stops sharing when the page is closed or the phone is locked. The venue is the 60 × 40 m grid (plus a 15 m margin), so a larger site needs a bigger grid.
- **Pins need the venue location.** Without it, stalls can't be pinned, walking advice is off and the live map shows only the drawn plan.
- **Camera scanning.** Browsers only open the camera on `https://` or `localhost`. On a plain-HTTP LAN address the scanner says so and offers the typed code or link instead.
- **IPv6 plain HTTP.** The guest app allows plain HTTP only to private IPv4, emulator and loopback hosts. IPv6 private addresses need HTTPS.
