# Changelog

## Unreleased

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
