export * from './joinLink.ts';
export * from './zones.ts';

/**
 * Cross-platform FestiFlow API client (web and Expo). OWNER: lead.
 * Uses only fetch. No AWS, Node or DOM-specific imports.
 */
import { API_PREFIX, DEADLINE_HEADER, IF_VERSION_HEADER, REQUEST_ID_HEADER, ROLE_HEADER, ROUTES, SERVER_TIME_HEADER, buildPath } from '@festiflow/contracts';
import type {
  ApiErrorBody,
  CallNextBody,
  DemoAccountKey,
  OrgPinBody,
  PinBody,
  ClearPresenceBody, PresenceBody,
  DeskOpsBody,
  Role,
  SignInBody,
  SignUpBody,
  CompareBody,
  DemoClockBody,
  ErrorCode,
  EventSetup,
  GuestSessionBody,
  StaffSessionBody,
  JoinQueueBody,
  ObservationBody,
  RedeemBody,
  RouteName,
  RouteResponses,
} from '@festiflow/contracts';

export type FetchLike = (input: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal; credentials?: 'include' | 'omit' | 'same-origin' }) => Promise<{
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
}>;

export interface ClientOptions {
  /** Explicit base URL, e.g. http://localhost:3000 or http://192.168.1.20:3000. No trailing /api. */
  baseUrl: string;
  fetch?: FetchLike;
  /** Bearer session token for clients without cookies (mobile). Web uses an HttpOnly cookie. */
  getSessionToken?: () => string | null | Promise<string | null>;
  /** Per-request timeout in ms. Default 8000. */
  timeoutMs?: number;
  newRequestId?: () => string;
  /**
   * Which area this client acts for (contract 2.0). Sent as x-festiflow-role so the server reads
   * that role's session cookie; lets one browser hold visitor, vendor and organiser sessions.
   */
  role?: Role;
}

export class ApiError extends Error {
  readonly code: ErrorCode | 'NETWORK' | 'TIMEOUT';
  readonly status: number;
  readonly requestId: string;
  constructor(code: ApiError['code'], message: string, status: number, requestId: string) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.requestId = requestId;
  }
}

export interface ApiResult<T> {
  data: T;
  requestId: string;
  serverTime: string | null;
}

function defaultRequestId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export function createClient(options: ClientOptions) {
  const base = options.baseUrl.replace(/\/+$/, '');
  if (!/^https?:\/\//.test(base)) throw new Error('baseUrl must start with http:// or https://');
  const doFetch: FetchLike = options.fetch ?? ((globalThis as unknown as { fetch: FetchLike }).fetch);
  const timeoutMs = options.timeoutMs ?? 8000;
  const newId = options.newRequestId ?? defaultRequestId;

  async function call<N extends RouteName>(name: N, params: Record<string, string>, body?: unknown, requestId: string = newId(), extraHeaders: Record<string, string> = {}): Promise<ApiResult<RouteResponses[N]>> {
    const route = ROUTES[name];
    const headers: Record<string, string> = { accept: 'application/json', ...extraHeaders, [REQUEST_ID_HEADER]: requestId, [DEADLINE_HEADER]: String(timeoutMs) };
    if (options.role) headers[ROLE_HEADER] = options.role;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const token = options.getSessionToken ? await options.getSessionToken() : null;
    if (token) headers.authorization = `Bearer ${token}`;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : undefined;
    let res: Awaited<ReturnType<FetchLike>>;
    try {
      const init: Parameters<FetchLike>[1] = { method: route.method, headers, credentials: 'include' };
      if (body !== undefined) init.body = JSON.stringify(body);
      if (controller) init.signal = controller.signal;
      res = await doFetch(`${base}${API_PREFIX}${buildPath(route.path, params)}`, init);
    } catch (e) {
      const aborted = (e as { name?: string })?.name === 'AbortError';
      throw new ApiError(aborted ? 'TIMEOUT' : 'NETWORK', aborted ? 'Request timed out' : 'Network unavailable', 0, requestId);
    } finally {
      if (timer) clearTimeout(timer);
    }
    let json: unknown = null;
    try { json = await res.json(); } catch { json = null; }
    if (!res.ok) {
      const err = (json as ApiErrorBody | null)?.error;
      throw new ApiError(err?.code ?? 'INTERNAL', err?.message ?? `HTTP ${res.status}`, res.status, err?.requestId ?? requestId);
    }
    return { data: json as RouteResponses[N], requestId, serverTime: res.headers.get(SERVER_TIME_HEADER) };
  }

  return {
    baseUrl: base,
    health: () => call('health', {}),
    joinQueue: (eventId: string, body: JoinQueueBody, requestId?: string) => call('joinQueue', { eventId }, body, requestId),
    myPass: () => call('myPass', {}),
    callNext: (stallId: string, body: CallNextBody, requestId?: string) => call('callNext', { stallId }, body, requestId),
    redeem: (ticketId: string, body: RedeemBody, requestId?: string) => call('redeem', { ticketId }, body, requestId),
    expire: (ticketId: string, requestId?: string) => call('expire', { ticketId }, {}, requestId),
    cancel: (ticketId: string, requestId?: string) => call('cancel', { ticketId }, {}, requestId),
    snapshot: (eventId: string) => call('snapshot', { eventId }),
    compare: (eventId: string, body: CompareBody, requestId?: string) => call('compare', { eventId }, body, requestId),
    observe: (eventId: string, body: ObservationBody, requestId?: string) => call('observations', { eventId }, body, requestId),
    withdrawObservations: (eventId: string) => call('withdrawObservations', { eventId }),
    guestSession: (body: GuestSessionBody) => call('guestSession', {}, body),
    staffSession: (body: StaffSessionBody & { eventId?: string }) => call('staffSession', {}, body),
    me: () => call('me', {}),
    event: (eventId: string) => call('event', { eventId }),
    calledTickets: (stallId: string) => call('calledTickets', { stallId }),
    demoClock: (body: DemoClockBody) => call('demoClock', {}, body),
    createEvent: (body: EventSetup, requestId?: string) => call('createEvent', {}, body, requestId),
    updateEvent: (eventId: string, body: EventSetup, version: number, requestId?: string) => call('updateEvent', { eventId }, body, requestId, { [IF_VERSION_HEADER]: String(version) }),
    staffCodes: (eventId: string) => call('staffCodes', { eventId }),
    endSession: () => call('endSession', {}),
    signUp: (body: SignUpBody, requestId?: string) => call('signUp', {}, body, requestId),
    signIn: (body: SignInBody) => call('signIn', {}, body),
    listEvents: () => call('listEvents', {}),
    resolveEventCode: (code: string) => call('resolveEventCode', { code }),
    eventStatus: (eventId: string) => call('eventStatus', { eventId }),
    myPasses: () => call('myPasses', {}),
    desk: () => call('desk', {}),
    deskOps: (body: DeskOpsBody, requestId?: string) => call('deskOps', {}, body, requestId),
    orgOverview: () => call('orgOverview', {}),
    orgVendors: () => call('orgVendors', {}),
    removeVendor: (userId: string) => call('removeVendor', { userId }),
    orgVisitors: () => call('orgVisitors', {}),
    simulation: () => call('simulation', {}),
    simulationControl: (body: { action: 'start' | 'stop'; autoServe?: boolean }) => call('simulationControl', {}, body),
    demoSignIn: (account: DemoAccountKey) => call('demoSignIn', {}, { account }),
    eventMap: (eventId: string) => call('eventMap', { eventId }),
    deskPin: (body: PinBody) => call('deskPin', {}, body),
    presence: (eventId: string, body: PresenceBody) => call('presence', { eventId }, body),
    clearPresence: (eventId: string, body: ClearPresenceBody) => call('clearPresence', { eventId }, body),
    liveMap: (eventId: string) => call('liveMap', { eventId }),
    setPin: (eventId: string, stallId: string, body: OrgPinBody) => call('setPin', { eventId, stallId }, body),
    resetPin: (eventId: string, stallId: string) => call('resetPin', { eventId, stallId }),
  };
}

export type FestiClient = ReturnType<typeof createClient>;

/**
 * Poll tracker for the "refresh every 5 s while visible; two failed polls
 * suppress advice and show last update" rule. Pure state, no timers.
 */
export const POLL_INTERVAL_MS = 5000;
export const MAX_FAILED_POLLS = 2;

export interface PollState<T> {
  last: T | null;
  lastOkAt: string | null;
  failures: number;
  /** True once MAX_FAILED_POLLS consecutive polls failed: hide advice, show lastOkAt. */
  stale: boolean;
}

export function initialPollState<T>(): PollState<T> {
  return { last: null, lastOkAt: null, failures: 0, stale: false };
}

export function pollSucceeded<T>(_s: PollState<T>, value: T, at: string): PollState<T> {
  return { last: value, lastOkAt: at, failures: 0, stale: false };
}

export function pollFailed<T>(s: PollState<T>): PollState<T> {
  const failures = s.failures + 1;
  return { ...s, failures, stale: failures >= MAX_FAILED_POLLS };
}
