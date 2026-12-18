/**
 * AWS Lambda entry points.
 *
 * - handler:        API Gateway HTTP API (payload v2) or REST (v1) proxy -> router.
 * - compareHandler: direct invoke with a CompareRequest JSON event -> comparePlans.
 *                   Same function as POST /api/events/{id}/compare uses.
 */
import { makeWinterMarketEvent, parseCompareBody, isFestiError, FestiError } from '@festiflow/contracts';
import type { CompareRequest, Comparison, Snapshot } from '@festiflow/contracts';
import { simulationModule } from '@festiflow/simulation';
import { createApp } from './app.ts';
import { configFromEnv } from './config.ts';

interface HttpEvent {
  version?: string;
  rawPath?: string;
  path?: string;
  rawQueryString?: string;
  httpMethod?: string;
  requestContext?: { http?: { method?: string }; requestId?: string };
  headers?: Record<string, string | undefined>;
  cookies?: string[];
  body?: string | null;
  isBase64Encoded?: boolean;
}

let appPromise: Promise<ReturnType<typeof createApp>> | null = null;

export async function handler(event: HttpEvent) {
  appPromise ??= configFromEnv().then(createApp);
  const app = await appPromise;
  const headers: Record<string, string | undefined> = { ...(event.headers ?? {}) };
  if (event.cookies?.length) headers.cookie = event.cookies.join('; ');
  const body = event.body ? (event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body) : null;
  const out = await app({
    method: event.requestContext?.http?.method ?? event.httpMethod ?? 'GET',
    path: event.rawPath ?? event.path ?? '/',
    headers,
    body,
  });
  const { 'set-cookie': setCookie, ...rest } = out.headers;
  return { statusCode: out.status, headers: rest, body: out.body, ...(setCookie ? { cookies: [setCookie], multiValueHeaders: { 'set-cookie': [setCookie] } } : {}) };
}

export interface CompareEvent {
  eventId: string;
  snapshot: Snapshot;
  baselinePlanId: string;
  plans: CompareRequest['plans'];
}

export interface CompareResult {
  ok: boolean;
  comparison?: Comparison;
  error?: { code: string; message: string };
  awsRequestId: string | null;
  implementation: string;
}

export async function compareHandler(event: CompareEvent, context?: { awsRequestId?: string }): Promise<CompareResult> {
  const awsRequestId = context?.awsRequestId ?? null;
  try {
    if (simulationModule.implementationStatus !== 'implemented') throw new FestiError('NOT_IMPLEMENTED', '@festiflow/simulation is not implemented yet');
    const body = parseCompareBody(event);
    if (!event || typeof event.snapshot !== 'object' || event.snapshot === null) throw new FestiError('BAD_REQUEST', 'snapshot is required');
    const comparison = simulationModule.comparePlans(makeWinterMarketEvent(event.eventId), { eventId: event.eventId, snapshot: event.snapshot, baselinePlanId: body.baselinePlanId, plans: body.plans });
    return { ok: true, comparison, awsRequestId, implementation: '@festiflow/simulation.comparePlans' };
  } catch (e) {
    const err = isFestiError(e) ? { code: e.code, message: e.message } : { code: 'INTERNAL', message: 'Internal error' };
    return { ok: false, error: err, awsRequestId, implementation: '@festiflow/simulation.comparePlans' };
  }
}
