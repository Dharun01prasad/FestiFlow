import type { FestiEvent } from '@festiflow/contracts';
import { clientFor, ensureGuestSession, errorCode, unwrap } from './api';
import { setConnection, setProof } from './storage';
import type { ConnectTarget } from '../screens/ConnectScreen';

/**
 * Bind a guest session, load the event and (if the link names a stall) join it.
 * The one-time proof is written to SecureStore before anything else can drop it.
 * ALREADY_ACTIVE is not an error: the existing pass is recovered from /me/pass.
 */
export async function connectAndJoin(t: ConnectTarget): Promise<FestiEvent> {
  await ensureGuestSession(t.baseUrl, t.eventId);
  const api = clientFor(t.baseUrl);
  const { event } = await unwrap(api.event(t.eventId));
  await setConnection(t.baseUrl, t.eventId);
  if (t.stallId) {
    try {
      const res = await unwrap(api.joinQueue(t.eventId, { stallId: t.stallId }));
      await setProof(res.pass.ticket.id, res.proof);
    } catch (e) {
      if (errorCode(e) !== 'ALREADY_ACTIVE') throw e;
    }
  }
  return event;
}
