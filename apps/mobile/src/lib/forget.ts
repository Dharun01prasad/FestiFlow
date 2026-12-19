import { clientFor } from './api';
import {
  clearActiveTicket, clearConnection, clearPendingJoin, clearProof, clearSession, getActiveTicket, getZoneOptIn, setZoneOptIn,
} from './storage';

/**
 * "Forget this market": withdraw any shared zone while the session still exists, then delete
 * consent, the pending join, the proof, the session and the connection. The next market starts clean.
 */
export async function forgetMarket(baseUrl: string, eventId: string): Promise<void> {
  if (await getZoneOptIn(baseUrl, eventId)) {
    await Promise.race([
      clientFor(baseUrl).withdrawObservations(eventId).catch(() => {}),
      new Promise((r) => setTimeout(r, 3000)),
    ]);
  }
  await setZoneOptIn(baseUrl, eventId, false);
  await clearPendingJoin();
  const active = await getActiveTicket();
  if (active) { await clearProof(active.ticketId); await clearActiveTicket(); }
  await clearSession(baseUrl);
  await clearConnection();
}
