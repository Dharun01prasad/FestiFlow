# Known limitations

## Not verified

- **Android device and APK.** The build machine has no Android SDK or adb, so no APK has been built and no phone or emulator has been tested. What is verified: TypeScript, jest-expo component tests, the Android Hermes bundle (`expo export`), and the guest app's network path against the real API and the web vendor desk (`e2e/mobile-protocol.spec.ts`, from Node).
- **AWS in the cloud.** Nothing is deployed. The "AWS execution" is the real Lambda handler inside the official AWS Lambda runtime container via SAM CLI (`npm run aws:local`), and DynamoDB Local for storage. A hosted deployment needs Dharun's separate approval of plan and spend.
- **Physical outcomes.** FestiFlow has not been run at a real market. No reduction in physical waiting, cold exposure or crowding has been measured.

## By design

- **Not a crowd-safety system.** Zone counts come only from phones that opted in. They undercount by an unknown amount and are not a density or safety assessment.
- **Staffing comparison model.** It assumes no new arrivals, no travel, and a fixed service time per guest per worker. Real service times vary, and the comparison shows its assumptions next to every result.
- **Synthetic rehearsal.** The 1,000-visitor surge uses simultaneous entry, uniform stall choice, and fixed walking and service times. Long-tail waits extend beyond the 30-minute replay.
- **Staff sign-in.** The sample codes and the staff codes minted for organiser-created events work only in local and demo modes, so event setup is a local feature in this build. A production deployment needs real staff identity (for example Cognito), which isn't implemented.
- **Venue size.** Custom venues use the same 60 × 40 m grid as the sample (the simulation and venue renderers depend on it). Areas are rectangles in the editor.
- **Rehearsals for custom events.** The organiser cockpit's sudden-crowd comparison works for any event. The 1,000-visitor time-stepped replay in the venue view runs on the sample market only.
- **Demo clock.** Local mode only. It shifts server time for every session on that server.

## Technical

- **Queue consistency.** Each command is one DynamoDB transaction. The pass view and the organiser snapshot use separate reads, so they can briefly show different commits. A client that loses a response must retry with the same request ID to learn the outcome (see `packages/queue/README.md`).
- **Stall history reads.** Listing a stall reads its full ticket history: 1,000 tickets take about 50 ms on DynamoDB Local. A long-running event would need archiving or a bounded index.
- **Proof secret.** Every API process sharing a DynamoDB table must use the same `FESTIFLOW_PROOF_SECRET`. A mismatch makes lost-response join retries fail closed.
- **Location edge cases.** A reading counts only if its whole accuracy disk is inside one zone, so guests near zone edges or with poor GPS are not counted. Zone sharing needs the venue anchor (`FESTIFLOW_VENUE_ANCHOR`).
- **Event edits.** An update checks the event version, but the version check and the write are separate key-value operations. Two organisers saving the same event at the same instant on separate API processes could lose one change.
- **Isometric view.** It needs WebGL. Without it, or after a lost context, the view is drawn in 2D and the page says so. The isometric blocks are schematic and not to scale.
- **IPv6 plain HTTP.** The guest app allows plain HTTP only to private IPv4, emulator and loopback hosts. IPv6 private addresses need HTTPS.
