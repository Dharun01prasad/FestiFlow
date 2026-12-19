import { ApiError } from '@festiflow/client';
import { isFestiError } from '@festiflow/contracts';

// Codes whose server message is already written for people (sign-in, limits, permissions) are shown as sent.
const SERVER_WORDED = new Set(['BAD_REQUEST', 'UNAUTHENTICATED', 'FORBIDDEN', 'ALREADY_ACTIVE', 'NOT_FOUND']);

const FRIENDLY: Record<string, string> = {
  NETWORK: 'Cannot reach FestiFlow. Check your connection.',
  TIMEOUT: 'FestiFlow is taking too long to answer. Try again.',
  LANE_BUSY: 'This counter already has a guest called. Serve or mark them as a no-show first.',
  WRONG_STALL: 'That pass belongs to a different stall.',
  INVALID_PROOF: 'That pass code does not match. Ask the guest to show their pass again.',
  INVALID_TRANSITION: 'That ticket has already been handled.',
  EXPIRED: 'The call window has closed. Mark them as a no-show and call the next guest.',
  VERSION_CONFLICT: 'Something changed in the meantime. Refreshing.',
  NOT_IMPLEMENTED: 'This feature is not available yet.',
};

export function describeError(e: unknown): string {
  if (e instanceof ApiError) {
    if (SERVER_WORDED.has(e.code)) return e.message;
    return `${FRIENDLY[e.code] ?? e.message}${e.code === 'NETWORK' || e.code === 'TIMEOUT' ? '' : ` (ref ${e.requestId.slice(0, 8)})`}`;
  }
  if (isFestiError(e)) return FRIENDLY[e.code] && e.code !== 'BAD_REQUEST' ? FRIENDLY[e.code]! : e.message;
  return 'Something went wrong.';
}

export function errorCode(e: unknown): string | null {
  return e instanceof ApiError ? e.code : null;
}
