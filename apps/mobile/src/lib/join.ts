import type { FestiClient } from '@festiflow/client';
import type { FestiEvent } from '@festiflow/contracts';
import { clientFor, ensureGuestSession, errorCode, isTransient, unwrap } from './api';
import {
  clearActiveTicket, clearPendingJoin, clearProof, getActiveTicket, getPendingJoin, setActiveTicket, setConnection, setPendingJoin, setProof,
} from './storage';
import type { PendingJoin } from './storage';
import type { ConnectTarget } from '../screens/ConnectScreen';

export interface JoinScope { baseUrl: string; eventId: string; sessionId: string; stallId: string }

const sameScope = (p: PendingJoin, s: JoinScope) =>
  p.baseUrl === s.baseUrl && p.eventId === s.eventId && p.sessionId === s.sessionId && p.stallId === s.stallId;

export function newJoinRequestId(): string {
  const rnd = () => Math.floor(Math.random() * 0x100000000).toString(36);
  return `join-${Date.now().toString(36)}-${rnd()}${rnd()}`;
}

/**
 * Join with lost-response recovery.
 *
 * The request id is saved BEFORE the request. If the response is lost (network, timeout,
 * 5xx, app killed), the next attempt for the same endpoint, event, session and stall
 * replays that id, and the server returns the original result with its proof instead of
 * ALREADY_ACTIVE. The pending id is cleared once the proof is saved, or on a definitive
 * rejection. A replayed proof is kept only if its ticket is still this session's active pass.
 */
export async function joinWithRecovery(api: FestiClient, scope: JoinScope, newId: () => string = newJoinRequestId): Promise<'joined' | 'already-active'> {
  const pending = await getPendingJoin();
  let requestId = pending && sameScope(pending, scope) ? pending.requestId : null;
  if (!requestId) {
    requestId = newId();
    await setPendingJoin({ ...scope, requestId, createdAt: new Date().toISOString() });
  }
  let result;
  try {
    result = await unwrap(api.joinQueue(scope.eventId, { stallId: scope.stallId }, requestId));
  } catch (e) {
    if (isTransient(e)) throw e; // keep the pending id: a retry or restart replays it
    await clearPendingJoin();
    if (errorCode(e) === 'ALREADY_ACTIVE') return 'already-active';
    throw e;
  }
  const ticket = result.pass.ticket;
  await setProof(ticket.id, result.proof);
  await setActiveTicket({ baseUrl: scope.baseUrl, eventId: scope.eventId, ticketId: ticket.id, number: ticket.number });
  await clearPendingJoin();
  // Guard against applying an old receipt: drop the proof unless the server confirms this ticket is still active.
  try {
    const { pass } = await unwrap(api.myPass());
    if (!pass || pass.ticket.id !== ticket.id) {
      await clearProof(ticket.id);
      const active = await getActiveTicket();
      if (active?.ticketId === ticket.id) {
        if (pass) await setActiveTicket({ baseUrl: scope.baseUrl, eventId: scope.eventId, ticketId: pass.ticket.id, number: pass.ticket.number });
        else await clearActiveTicket();
      }
    }
  } catch {
    // Unconfirmed: keep the proof; the pass screen reconciles on its next successful poll.
  }
  return 'joined';
}

/** Bind a guest session, load the event, and join the linked stall (if any). */
export async function connectAndJoin(t: ConnectTarget): Promise<FestiEvent> {
  const sessionId = await ensureGuestSession(t.baseUrl, t.eventId);
  const api = clientFor(t.baseUrl);
  const { event } = await unwrap(api.event(t.eventId));
  await setConnection(t.baseUrl, t.eventId);
  if (t.stallId) await joinWithRecovery(api, { baseUrl: t.baseUrl, eventId: t.eventId, sessionId, stallId: t.stallId });
  return event;
}

/** On startup: finish a join whose response was lost before the app closed. Never throws. */
export async function resumePendingJoin(baseUrl: string, eventId: string, sessionId: string): Promise<void> {
  const pending = await getPendingJoin();
  if (!pending) return;
  if (pending.baseUrl !== baseUrl || pending.eventId !== eventId || pending.sessionId !== sessionId) { await clearPendingJoin(); return; }
  try { await joinWithRecovery(clientFor(baseUrl), pending); } catch { /* still unreachable: keep it for the next attempt */ }
}
