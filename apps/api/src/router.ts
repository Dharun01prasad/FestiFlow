/**
 * Transport-neutral router. The Lambda adapter and the local Node server both
 * translate to and from these shapes. OWNER: lead.
 */
import {
  API_PREFIX,
  DEADLINE_HEADER,
  ERROR_HTTP_STATUS,
  FestiError,
  REQUEST_ID_HEADER,
  ROUTES,
  SERVER_TIME_HEADER,
  isFestiError,
  matchPath,
} from '@festiflow/contracts';
import type { ApiErrorBody, Clock, RouteName, RuntimeModeName } from '@festiflow/contracts';

export interface ApiRequest {
  method: string;
  path: string;
  headers: Record<string, string | undefined>;
  body: string | null;
}

export interface ApiResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

export interface RouteContext {
  params: Record<string, string>;
  requestId: string;
  body: unknown;
  headers: Record<string, string | undefined>;
}

export type RouteHandler = (ctx: RouteContext) => Promise<{ status?: number; body: unknown; headers?: Record<string, string> }>;

export interface RouterOptions {
  clock: Clock;
  /** Per-request clock (e.g. with the local demo offset) for the server-time header. */
  clockFor?: () => Promise<Clock>;
  mode: RuntimeModeName;
  handlers: Partial<Record<RouteName | string, RouteHandler>>;
  /** Upper bound for any request, ms. Clients may ask for less via x-deadline-ms. */
  maxDeadlineMs?: number;
}

const REQUEST_ID_RE = /^[A-Za-z0-9_-]{8,128}$/;
const MAX_BODY = 16 * 1024;

function newRequestId(): string {
  return globalThis.crypto.randomUUID();
}

export function createRouter(opts: RouterOptions) {
  const maxDeadline = opts.maxDeadlineMs ?? 10_000;

  return async function handle(req: ApiRequest): Promise<ApiResponse> {
    const headers = Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k.toLowerCase(), v]));
    const supplied = headers[REQUEST_ID_HEADER];
    const requestId = supplied && REQUEST_ID_RE.test(supplied) ? supplied : newRequestId();
    let clock = opts.clock;
    try { if (opts.clockFor) clock = await opts.clockFor(); } catch { /* fall back to base clock */ }
    const baseHeaders = {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      [REQUEST_ID_HEADER]: requestId,
      [SERVER_TIME_HEADER]: clock.now().toISOString(),
    };
    try {
      const path = req.path.split('?')[0]!;
      if (!path.startsWith(`${API_PREFIX}/`)) throw new FestiError('NOT_FOUND', 'Unknown route');
      const sub = path.slice(API_PREFIX.length);
      let matched: { name: RouteName; params: Record<string, string> } | null = null;
      let pathMatched = false;
      for (const [name, route] of Object.entries(ROUTES) as Array<[RouteName, (typeof ROUTES)[RouteName]]>) {
        const params = matchPath(route.path, sub);
        if (!params) continue;
        pathMatched = true;
        if (route.method === req.method.toUpperCase()) { matched = { name, params }; break; }
      }
      if (!matched) throw new FestiError(pathMatched ? 'BAD_REQUEST' : 'NOT_FOUND', pathMatched ? 'Method not allowed' : 'Unknown route');
      const handler = opts.handlers[matched.name];
      if (!handler) throw new FestiError('NOT_IMPLEMENTED', `Route ${matched.name} is not implemented yet`);
      let body: unknown = null;
      if (req.body) {
        if (req.body.length > MAX_BODY) throw new FestiError('BAD_REQUEST', 'Body too large');
        try { body = JSON.parse(req.body); } catch { throw new FestiError('BAD_REQUEST', 'Body is not valid JSON'); }
      }
      const asked = Number(headers[DEADLINE_HEADER]);
      const deadline = Number.isFinite(asked) && asked > 0 ? Math.min(asked, maxDeadline) : maxDeadline;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new FestiError('DEADLINE_EXCEEDED', `Server deadline of ${deadline} ms exceeded`)), deadline);
      });
      try {
        const out = await Promise.race([handler({ params: matched.params, requestId, body, headers }), timeout]);
        return { status: out.status ?? 200, headers: { ...baseHeaders, ...out.headers }, body: JSON.stringify(out.body) };
      } finally {
        clearTimeout(timer);
      }
    } catch (e) {
      const fe = isFestiError(e) ? e : null;
      const code = fe?.code ?? 'INTERNAL';
      const err: ApiErrorBody = { error: { code, message: fe ? fe.message : 'Internal error', requestId, ...(fe?.details ? { details: fe.details } : {}) } };
      if (!fe) console.error(JSON.stringify({ level: 'error', requestId, message: String((e as Error)?.stack ?? e) }));
      return { status: ERROR_HTTP_STATUS[code], headers: baseHeaders, body: JSON.stringify(err) };
    }
  };
}
