export type ErrorCode =
  | 'BAD_REQUEST'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'INVALID_TRANSITION'
  | 'ALREADY_ACTIVE'
  | 'WRONG_STALL'
  | 'LANE_BUSY'
  | 'INVALID_PROOF'
  | 'EXPIRED'
  | 'VERSION_CONFLICT'
  | 'DEADLINE_EXCEEDED'
  | 'RATE_LIMITED'
  | 'NOT_IMPLEMENTED'
  | 'INTERNAL';

export const ERROR_HTTP_STATUS: Readonly<Record<ErrorCode, number>> = {
  BAD_REQUEST: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  INVALID_TRANSITION: 409,
  ALREADY_ACTIVE: 409,
  WRONG_STALL: 409,
  LANE_BUSY: 409,
  INVALID_PROOF: 403,
  EXPIRED: 410,
  VERSION_CONFLICT: 409,
  DEADLINE_EXCEEDED: 504,
  RATE_LIMITED: 429,
  NOT_IMPLEMENTED: 501,
  INTERNAL: 500,
};

/** Thrown by library code. The API maps it to ApiErrorBody. */
export class FestiError extends Error {
  readonly code: ErrorCode;
  readonly details: Record<string, unknown> | undefined;

  constructor(code: ErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'FestiError';
    this.code = code;
    this.details = details;
  }
}

export function isFestiError(value: unknown): value is FestiError {
  return value instanceof FestiError || (typeof value === 'object' && value !== null && (value as { name?: unknown }).name === 'FestiError' && typeof (value as { code?: unknown }).code === 'string');
}

/** Placeholder marker. Unimplemented library functions throw this, never return fake data. */
export function notImplemented(what: string): never {
  throw new FestiError('NOT_IMPLEMENTED', `${what} is not implemented yet`);
}

export interface ApiErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    requestId: string;
    details?: Record<string, unknown>;
  };
}
