# Changelog

## v2.0.3

- **Event QR and event code (contract 2.3).** Every event has a public code like `FF-7K3QX2` and a QR (`/e/{code}`) on the organiser's *QR & invites* page, ready for posters. The Simulation page shows the demo market's.
- **Visitors no longer see every event.** The Stalls tab asks to **Scan event QR** or **enter the event code**, then remembers only *Your events* (and events you hold passes at). The **Scan** tab reads event QRs as well as stall QRs.
- **Your map** on My passes: the entrance, your stalls with your ticket numbers, warm places, and, with location on, you and the walk to each stall. Nothing else is shown, and nothing is sent.
- **Android app (APK).** `apps/android` is a Trusted Web Activity: the live app full-screen in Chrome, with its own icon and notifications, and event and stall QR links opening in the app. It asks for Android's notification permission when the visitor turns alerts on. `/.well-known/assetlinks.json` verifies it.

## v2.0.2

- **Install FestiFlow like an app.** A web app manifest, icons and a service worker (which caches nothing, so data is always live) let visitors add FestiFlow to their home screen. On Android it's one tap; on iPhone it's Share → Add to Home Screen.
- **While you wait.** My passes has a *While you wait* panel: **Keep screen on** (Wake Lock, remembered), **Alert me when it's my turn**, and **Add to home screen**. Being called, or told to head back, now plays a short chime as well as buzzing.
- **Fix:** turn alerts never appeared on Android, which only allows notifications through a service worker. They now go through it.
- Docs: a live-site demo video script, a submission writeup draft, and the live URL in the README.

## v2.0.1

- **Layouts are just the entrance and the stalls.** Event setup no longer offers walkways or stages, new events and the winter market template start without them, and the live map (2D and 3D) and the simulation's market show only the entrance and stalls. Older events keep working; any walkway or stage they had is hidden on the live map.
- **Location is anonymous in the database too (contract 2.2).** The visitor's phone makes up a random share code each time location is turned on and sends `{ shareId, cell, observedAt }`. The server files the 10 m square under that code, not the account, so nothing stored says who is where, even for the 90 seconds a square is kept. Each account may send at most 12 updates a minute (`RATE_LIMITED`, 429), so nobody can fake a crowd.
- The simulation's strollers walk in small groups (entrance, in front of the busiest stalls), so the crowd heat map shows busy squares.
- **Fix:** the landing page's "Scan a stall's QR" and "Browse stalls" buttons and the Simulation start button were squashed by a live-map legend style (#19).

## Unreleased (v2 platform)

- **Deployed on AWS.** `infra/template.yaml` now deploys the whole app: Lambda behind an HTTP API, DynamoDB, a generated Secrets Manager proof secret, and the web app on private S3 behind CloudFront, which also forwards `/api/*` so the browser sees one HTTPS origin. Steps are in `infra/README.md`.
  - The **Simulation** works on Lambda. Its state now lives in the app table (shared by every instance), and with no timer it advances while pages poll, at most every 2.5 s. It is on when the stack sets `EnableSimulation=1`.

- **Live venue map and location (contract 2.1).**
  - Vendors pin their stall once from the desk ("Are you inside your stall?"); organisers can reset a pin and place warm places on the map.
  - Visitors opt in on My passes ("Are you at the event?"). Walking times and "head back now" are worked out on the phone from where they really are. The phone sends only a 10 m square, never coordinates.
  - Organiser **Live map**: the layout follows the pins (the drawn plan stays dashed), crowd heat per 10 m square (3+ only), queue sizes, and a **3D** isometric view.
  - The simulation's market is pinned (cocoa and bakery on swapped sides) with simulated crowd heat, and offers demo positions.
  - The hand-edited **walking times are removed** from event setup. Walking times now come from pins.

- **Fix:** after a visitor signed out, signing in as an organiser or vendor from the header went back to the visitor's `/passes`. The page you return to after sign-in is now used only if it belongs to the role you signed in as. Otherwise you land on that role's home.

FestiFlow as a platform: accounts, one app per role, and a Simulation button.

- **Accounts and organisations.** Sign up and sign in as an organiser, vendor or visitor (`/signup`, `/signin`). An organiser creates an organisation or joins one with its `ORG-…` code. A vendor signs up with their stall's `VEN-…` invite code. Passwords use scrypt. Sign-in locks for 15 minutes after 5 failures. Each role has its own session cookie, so one browser can be several roles in different tabs.
- **Visitor app** (`/passes`, `/scan`, `/stalls`): my passes, a QR scanner and the stall list. Up to 3 passes at once, one per stall, with place in line, ETA, warm-up advice, call countdown, one-time QR and code, reminders and leave queue. No account needed; with one, passes follow you.
- **Vendor desk** (`/vendor`): queue size, next up, time to clear, served today, call next per counter, scan or type the pass code, no-show, and stall settings: pause, running behind, closing time with automatic last orders, minutes per guest, open counters, a note for guests, and the stall's join QR.
- **Organiser dashboard** (`/organiser`): live overview of every queue, events (create, edit, join QRs and invite codes), vendors (last seen, remove) and visitors (in a queue now or finished in the last two hours).
- **Simulation** (`/simulation`, header button; local and demo modes): one click creates a demo market, organisation and organiser, vendor and visitor accounts, then simulated visitors join and simulated staff serve, all through the real queue engine.
- **Advice** now points to the nearest warm place, not the first in the list, and includes the vendor's running-late delay.
- **Removed from the web app:** the organiser cockpit's staffing comparison, the 1,000-visitor venue view, and sample staff sign-in. `/api/compare` and `@festiflow/simulation` are unchanged. `/pass` redirects to `/passes`, and `/venue` to `/simulation`.
- **Contract revision 2.0.** New routes for accounts, events list and status, `/me/passes`, the desk, the organisation lists and the simulation. Queue and simulation worker ports are unchanged. The Expo app's v1 routes still work.
- New UI design system, a new `docs/user-guide.md`, and a rewritten e2e suite (organiser → vendor → visitor, plus the simulation), run on memory and DynamoDB Local.

## v1.1.0

Organiser event setup and a refreshed web UI.

- **Event setup** (`/organiser` → **+ New event** or **Event setup**): a drag-and-drop venue layout on the 60 × 40 m grid; stalls with ticket prefixes, counters, counters open and minutes per guest; trained staff, call window and walk-back buffer; automatic walking times with per-route overrides; an optional location anchor ("use this device's location"). It is validated in the browser and on the server with the same parser.
- **Join and staff codes:** printable join QR codes per queue stall, plus a minted organiser code and one vendor code per queue stall. Sample codes can't reach organiser-created events, and minted codes can't reach the sample.
- **Safe edits:** version-checked saves; stalls or counters with active guests can't be removed; the seeded demo stays read-only.
- **Cockpit for any event:** the current plan is one worker per open counter, and the rehearsal takes a typed-in crowd. The seeded demo keeps its 2+2 vs 3+1 story.
- **UI:** the always-on "Local development…" banner is gone. Status moved to the footer, and a warning appears only if the API is down or a mock module is wired in. New home page, header navigation with the current page marked, refreshed styles and a print layout.
- Contract revision 1.2 (additive; worker ports unchanged). New `docs/organiser-guide.md`, including how the predictions work.

## v1.0.1

Fixes review findings on PR #8 and PR #12 that were missed before v1.0.0 was merged.

Guest app (`apps/mobile`):
- **Lost join response.** The join request ID is saved in SecureStore before the request, scoped to endpoint, event, guest session and stall. A timeout keeps it. A rescan or app restart replays it and gets back the original ticket and one-time proof, rather than `ALREADY_ACTIVE` with no proof. It is cleared once the proof is saved or the join is rejected outright. A replayed receipt is checked against `/me/pass`, and its proof is discarded if that ticket is no longer active.
- **Proof cleanup across restarts.** The active ticket is persisted. The first successful poll that shows no pass or a different ticket deletes the old proof. Failed polls keep it. A slow proof load for one ticket can no longer appear on the next ticket.
- **Per-market zone consent.** Consent is keyed by endpoint and event, so a new market starts with sharing off. The pre-1.0.1 global flag is deleted and never honoured. "Forget this market" withdraws zone data before deleting the session, then clears consent, pending join, proof, token and connection.

Venue view (`apps/web`):
- The paired chart, its table, description and tooltip now say "remaining (waiting or being served)". The values were always people not yet finished, including the guest at the counter.
- An approval in the decision panel is reset when the demand scenario changes.

## v1.0.0

MVP3: venue view, 1,000-visitor replay, paired comparison, demo, benchmark and docs.
