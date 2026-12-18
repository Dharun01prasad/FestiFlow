/**
 * Transport-neutral router. The Lambda adapter and the local Node server both
 * translate to and from these shapes. OWNER: lead.
 */
import {
  API_PREFIX,
  CONTRACT_VERSION,
  ERROR_HTTP_STATUS,
  FestiError,
  REQUEST_ID_HEADER,
  ROUTES,
  SERVER_TIME_HEADER,
  isFestiError,
  matchPath,
} from '@festiflow/contracts';
import type { ApiErrorBody, Clock, RouteName } from '@festiflow/contracts';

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
  mode: 'local' | 'aws';
  handlers: Partial<Record<RouteName, RouteHandler>>;
}

const REQUEST_ID_RE = /^[A-Za-z0-9_-]{8,128}$/;

function newRequestId(): string {
  return globalThis.crypto.randomUUID();
}

export function createRouter(opts: RouterOptions) {
  const handlers: Partial<Record<RouteName, RouteHandler>> = {
    health: async () => ({ body: { ok: true, contractVersion: CONTRACT_VERSION, mode: opts.mode } }),
    ...opts.handlers,
  };

  return async function handle(req: ApiRequest): Promise<ApiResponse> {
    const headers = Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k.toLowerCase(), v]));
    const supplied = headers[REQUEST_ID_HEADER];
    const requestId = supplied && REQUEST_ID_RE.test(supplied) ? supplied : newRequestId();
    const baseHeaders = {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      [REQUEST_ID_HEADER]: requestId,
      [SERVER_TIME_HEADER]: opts.clock.now().toISOString(),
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
      const handler = handlers[matched.name];
      if (!handler) throw new FestiError('NOT_IMPLEMENTED', `Route ${matched.name} is not implemented yet`);
      let body: unknown = null;
      if (req.body) {
        try { body = JSON.parse(req.body); } catch { throw new FestiError('BAD_REQUEST', 'Body is not valid JSON'); }
      }
      const out = await handler({ params: matched.params, requestId, body, headers });
      return { status: out.status ?? 200, headers: { ...baseHeaders, ...out.headers }, body: JSON.stringify(out.body) };
    } catch (e) {
      const fe = isFestiError(e) ? e : null;
      const code = fe?.code ?? 'INTERNAL';
      const err: ApiErrorBody = { error: { code, message: fe ? fe.message : 'Internal error', requestId, ...(fe?.details ? { details: fe.details } : {}) } };
      if (!fe) console.error(JSON.stringify({ level: 'error', requestId, message: String((e as Error)?.stack ?? e) }));
      return { status: ERROR_HTTP_STATUS[code], headers: baseHeaders, body: JSON.stringify(err) };
    }
  };
}
