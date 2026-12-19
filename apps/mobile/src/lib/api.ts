import { ApiError, checkEndpoint, createClient } from '@festiflow/client';
import type { FestiClient } from '@festiflow/client';
import { clearSession, getToken, setSession } from './storage';

let serverOffsetMs = 0;
export const serverNow = () => Date.now() + serverOffsetMs;
export function noteServerTime(iso: string | null): void {
  if (!iso) return;
  const t = Date.parse(iso);
  if (!Number.isNaN(t)) serverOffsetMs = t - Date.now();
}

/** Client bound to one endpoint, authenticating with the stored bearer token. */
export function clientFor(baseUrl: string): FestiClient {
  const check = checkEndpoint(baseUrl);
  if (!check.ok) throw new Error(check.reason);
  return createClient({ baseUrl: check.baseUrl, getSessionToken: () => getToken(check.baseUrl), timeoutMs: 8000 });
}

export async function unwrap<T>(p: Promise<{ data: T; serverTime: string | null }>): Promise<T> {
  const r = await p;
  noteServerTime(r.serverTime);
  return r.data;
}

/** Resume this device's guest session for the event, or create one. The server binds the role. Returns the session id. */
export async function ensureGuestSession(baseUrl: string, eventId: string): Promise<string> {
  const api = clientFor(baseUrl);
  const bind = async () => {
    const { token, principal } = await unwrap(api.guestSession({ eventId }));
    if (principal.role !== 'guest') throw new Error('Unexpected role');
    await setSession(baseUrl, token, principal.sessionId);
    return principal.sessionId;
  };
  try {
    return await bind();
  } catch (e) {
    if (e instanceof ApiError && e.code === 'UNAUTHENTICATED') {
      await clearSession(baseUrl);
      return bind();
    }
    throw e;
  }
}

/** Outcomes where the server may or may not have applied the request: keep the request id and retry it. */
export function isTransient(e: unknown): boolean {
  if (!(e instanceof ApiError)) return true;
  return e.code === 'NETWORK' || e.code === 'TIMEOUT' || e.code === 'INTERNAL' || e.code === 'DEADLINE_EXCEEDED' || e.status === 429 || e.status >= 500;
}

const FRIENDLY: Record<string, string> = {
  NETWORK: 'Cannot reach FestiFlow. Check you are on the venue Wi-Fi.',
  TIMEOUT: 'FestiFlow is taking too long to answer.',
  UNAUTHENTICATED: 'Your session ended. Scan the stall QR code again.',
  ALREADY_ACTIVE: 'You already have a ticket for this event.',
  NOT_FOUND: 'That queue or event was not found.',
  INVALID_TRANSITION: 'That ticket has already been handled.',
};
export function describe(e: unknown): string {
  if (e instanceof ApiError) return FRIENDLY[e.code] ?? e.message;
  if (e instanceof Error) return e.message;
  return 'Something went wrong.';
}
export function errorCode(e: unknown): string | null {
  return e instanceof ApiError ? e.code : null;
}
