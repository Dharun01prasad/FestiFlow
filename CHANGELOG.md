# Changelog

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
