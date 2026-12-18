import { isIsoUtc } from './clock.ts';
import { FestiError } from './errors.ts';
import type { CallNextBody, CompareBody, JoinQueueBody, ObservationBody, RedeemBody } from './routes.ts';
import type { Plan } from './types.ts';

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

function obj(body: unknown): Record<string, unknown> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new FestiError('BAD_REQUEST', 'Body must be a JSON object');
  return body as Record<string, unknown>;
}

export function requireId(value: unknown, field: string): string {
  if (typeof value !== 'string' || !ID_RE.test(value)) throw new FestiError('BAD_REQUEST', `${field} must be an id of 1-64 letters, digits, _ or -`, { field });
  return value;
}

export function parseJoinQueueBody(body: unknown): JoinQueueBody {
  const b = obj(body);
  return { stallId: requireId(b.stallId, 'stallId') };
}

export function parseCallNextBody(body: unknown): CallNextBody {
  const b = obj(body);
  return { laneId: requireId(b.laneId, 'laneId') };
}

export function parseRedeemBody(body: unknown): RedeemBody {
  const b = obj(body);
  if (typeof b.proof !== 'string' || b.proof.length < 4 || b.proof.length > 128) throw new FestiError('BAD_REQUEST', 'proof must be a string of 4-128 characters', { field: 'proof' });
  return { proof: b.proof };
}

export function parseObservationBody(body: unknown): ObservationBody {
  const b = obj(body);
  if (!isIsoUtc(b.observedAt)) throw new FestiError('BAD_REQUEST', 'observedAt must be an ISO UTC timestamp', { field: 'observedAt' });
  // Coordinates are never accepted, even if a client sends them.
  for (const banned of ['lat', 'lng', 'lon', 'latitude', 'longitude', 'coords', 'position']) {
    if (banned in b) throw new FestiError('BAD_REQUEST', 'Coordinates are not accepted; send a zoneId only', { field: banned });
  }
  return { zoneId: requireId(b.zoneId, 'zoneId'), observedAt: b.observedAt };
}

export function parsePlan(value: unknown, index: number): Plan {
  const p = obj(value);
  const workersRaw = obj(p.workers);
  const workers: Record<string, number> = {};
  for (const [stallId, n] of Object.entries(workersRaw)) {
    requireId(stallId, `plans[${index}].workers key`);
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > 100) throw new FestiError('BAD_REQUEST', `plans[${index}].workers.${stallId} must be an integer 0-100`);
    workers[stallId] = n;
  }
  const label = typeof p.label === 'string' && p.label.length <= 80 ? p.label : null;
  if (label === null) throw new FestiError('BAD_REQUEST', `plans[${index}].label must be a string of at most 80 characters`);
  return { id: requireId(p.id, `plans[${index}].id`), label, workers };
}

export function parseCompareBody(body: unknown): CompareBody {
  const b = obj(body);
  if (!Array.isArray(b.plans) || b.plans.length < 1 || b.plans.length > 8) throw new FestiError('BAD_REQUEST', 'plans must be an array of 1-8 plans');
  const plans = b.plans.map(parsePlan);
  const baselinePlanId = requireId(b.baselinePlanId, 'baselinePlanId');
  if (!plans.some((p) => p.id === baselinePlanId)) throw new FestiError('BAD_REQUEST', 'baselinePlanId must name one of plans');
  if (new Set(plans.map((p) => p.id)).size !== plans.length) throw new FestiError('BAD_REQUEST', 'plan ids must be unique');
  const out: CompareBody = { baselinePlanId, plans };
  if (b.snapshotVersion !== undefined) {
    if (typeof b.snapshotVersion !== 'number' || !Number.isInteger(b.snapshotVersion)) throw new FestiError('BAD_REQUEST', 'snapshotVersion must be an integer');
    out.snapshotVersion = b.snapshotVersion;
  }
  return out;
}
