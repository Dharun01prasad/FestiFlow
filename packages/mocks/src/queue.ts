/**
 * MOCK queue module. OWNER: lead.
 * Used for UI development before @festiflow/queue lands and to validate the
 * conformance suite itself. Never wired into a production or demo build:
 * apps/api refuses to start outside local-dev with a mock (apps/api/src/wiring.ts).
 */
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { ACTIVE_TICKET_STATUSES, FestiError, TICKET_TRANSITIONS, addSeconds, crockfordEncode, secondsBetween } from '@festiflow/contracts';
import type {
  AdviceInput,
  EtaInput,
  JoinResult,
  Pass,
  QueueCount,
  QueueEngine,
  QueueEngineDeps,
  QueueModule,
  QueueStore,
  ReturnAdvice,
  Ticket,
  TicketRecord,
  TicketStatus,
} from '@festiflow/contracts';

const tick = () => new Promise<void>((r) => setImmediate(r));
const clone = <T>(v: T): T => structuredClone(v);

export function createMockMemoryQueueStore(): QueueStore {
  const tickets = new Map<string, TicketRecord>();
  const active = new Map<string, string>();
  const seqs = new Map<string, number>();
  const idem = new Map<string, unknown>();
  const activeKey = (e: string, s: string) => `${e}|${s}`;
  return {
    async getTicket(id) { await tick(); const t = tickets.get(id); return t ? clone(t) : null; },
    async listStallTickets(e, s) {
      await tick();
      return [...tickets.values()].filter((t) => t.eventId === e && t.stallId === s).sort((a, b) => a.sequence - b.sequence).map(clone);
    },
    async findActiveTicket(e, s) { await tick(); const id = active.get(activeKey(e, s)); return id ? clone(tickets.get(id)!) : null; },
    async createTicket(r) {
      await tick();
      const isActive = ACTIVE_TICKET_STATUSES.includes(r.status);
      if (isActive && active.has(activeKey(r.eventId, r.sessionId))) throw new FestiError('ALREADY_ACTIVE', 'Session already holds an active ticket');
      if (tickets.has(r.id)) throw new FestiError('VERSION_CONFLICT', 'Ticket exists');
      tickets.set(r.id, clone(r));
      if (isActive) active.set(activeKey(r.eventId, r.sessionId), r.id);
    },
    async updateTicket(r, expected) {
      await tick();
      const cur = tickets.get(r.id);
      if (!cur || cur.version !== expected || r.version !== expected + 1) throw new FestiError('VERSION_CONFLICT', 'Ticket changed');
      tickets.set(r.id, clone(r));
      if (!ACTIVE_TICKET_STATUSES.includes(r.status) && active.get(activeKey(r.eventId, r.sessionId)) === r.id) active.delete(activeKey(r.eventId, r.sessionId));
    },
    async nextSequence(e, s) { await tick(); const k = `${e}|${s}`; const n = (seqs.get(k) ?? 0) + 1; seqs.set(k, n); return n; },
    async getIdempotent<T>(id: string) { await tick(); return idem.has(id) ? clone(idem.get(id) as T) : null; },
    async putIdempotent<T>(id: string, v: T) { await tick(); if (!idem.has(id)) idem.set(id, clone(v)); return clone(idem.get(id) as T); },
  };
}

export function mockEstimateWaitSeconds(i: EtaInput): number | null {
  if (i.openLanes <= 0) return null;
  return Math.max(0, Math.ceil(i.ahead / i.openLanes) * i.serviceSeconds - (i.elapsedInServiceSeconds ?? 0));
}

export function mockAdviseReturn(i: AdviceInput): ReturnAdvice {
  const base = { activityStallId: i.activityStallId };
  if (i.ticket.status === 'called') return { ...base, kind: 'go-to-counter', secondsAvailable: 0, requiredSeconds: null, reason: 'Your number is called. Go to the counter now.' };
  if (i.ticket.status !== 'waiting' || i.secondsAvailable === null) return { ...base, kind: 'unavailable', secondsAvailable: i.secondsAvailable, requiredSeconds: null, reason: 'No reliable estimate right now.' };
  const round = i.toActivitySeconds + i.fromActivitySeconds + i.bufferSeconds;
  const back = i.fromActivitySeconds + i.bufferSeconds;
  if (i.secondsAvailable <= back) return { ...base, kind: 'return-now', secondsAvailable: i.secondsAvailable, requiredSeconds: back, reason: 'If you are away, head back now.' };
  if (i.secondsAvailable >= round) return { ...base, kind: 'roam', secondsAvailable: i.secondsAvailable, requiredSeconds: round, reason: 'Enough time for a round trip indoors.' };
  return { ...base, kind: 'stay', secondsAvailable: i.secondsAvailable, requiredSeconds: round, reason: 'Not enough time for a round trip. Stay close.' };
}

export async function mockHashProof(proof: string): Promise<string> {
  return createHash('sha256').update(proof, 'utf8').digest('hex');
}

function publicTicket(r: TicketRecord): Ticket {
  const { sessionId: _s, proofHash: _p, ...t } = r;
  return t;
}

export function createMockQueueEngine(deps: QueueEngineDeps): QueueEngine {
  const { event, store, clock } = deps;
  const newId = deps.newId ?? (() => randomUUID());
  const newProof = deps.newProof ?? (() => randomBytes(18).toString('base64url'));
  const now = () => clock.now().toISOString();

  const stallOf = (id: string) => {
    const s = event.stalls.find((x) => x.id === id);
    if (!s) throw new FestiError('NOT_FOUND', `Unknown stall ${id}`);
    return s;
  };
  const openLanes = (stallId: string) => event.lanes.filter((l) => l.stallId === stallId && l.open);
  const walk = (a: string, b: string) => event.walkingTimes.find((w) => w.fromZoneId === a && w.toZoneId === b)?.seconds;

  async function once<T>(requestId: string, fn: () => Promise<T>): Promise<T> {
    const prior = await store.getIdempotent<T>(requestId);
    if (prior !== null) return prior;
    return store.putIdempotent(requestId, await fn());
  }

  async function transition(r: TicketRecord, to: TicketStatus, patch: Partial<TicketRecord>): Promise<Ticket> {
    if (!TICKET_TRANSITIONS[r.status].includes(to)) throw new FestiError('INVALID_TRANSITION', `Cannot move ${r.status} to ${to}`);
    const next: TicketRecord = { ...r, ...patch, status: to, version: r.version + 1 };
    try {
      await store.updateTicket(next, r.version);
    } catch (e) {
      if (e instanceof FestiError && e.code === 'VERSION_CONFLICT') throw new FestiError('INVALID_TRANSITION', 'Ticket changed concurrently');
      throw e;
    }
    return publicTicket(next);
  }

  async function load(id: string): Promise<TicketRecord> {
    const r = await store.getTicket(id);
    if (!r || r.eventId !== event.id) throw new FestiError('NOT_FOUND', 'Ticket not found');
    return r;
  }

  async function passFor(r: TicketRecord): Promise<Pass> {
    const t = now();
    const lanes = openLanes(r.stallId);
    const service = lanes[0]?.serviceSeconds ?? 0;
    const all = await store.listStallTickets(r.eventId, r.stallId);
    const inService = all.filter((x) => x.status === 'redeemed' && x.resolvedAt && secondsBetween(x.resolvedAt, t) < service);
    let ahead = 0;
    if (r.status === 'waiting') {
      ahead = all.filter((x) => x.sequence < r.sequence && (x.status === 'waiting' || x.status === 'called')).length + inService.length;
    }
    const latest = inService.map((x) => secondsBetween(x.resolvedAt!, t)).sort((a, b) => a - b)[0];
    const eta = r.status === 'called' ? 0 : mockEstimateWaitSeconds({ ahead, openLanes: lanes.length, serviceSeconds: service, ...(latest !== undefined ? { elapsedInServiceSeconds: latest } : {}) });
    const activity = event.stalls.find((s) => s.kind === 'activity');
    const stall = stallOf(r.stallId);
    const to = activity ? walk(stall.zoneId, activity.zoneId) : undefined;
    const from = activity ? walk(activity.zoneId, stall.zoneId) : undefined;
    const ticket = publicTicket(r);
    const advice: ReturnAdvice = activity && to !== undefined && from !== undefined
      ? mockAdviseReturn({ ticket, secondsAvailable: eta, toActivitySeconds: to, fromActivitySeconds: from, bufferSeconds: event.returnBufferSeconds, activityStallId: activity.id, now: t })
      : { kind: 'unavailable', secondsAvailable: eta, requiredSeconds: null, activityStallId: null, reason: 'No activity configured.' };
    return { ticket, ahead, etaSeconds: eta, advice, serverTime: t };
  }

  return {
    join: (cmd) => once<JoinResult>(cmd.requestId, async () => {
      if (cmd.eventId !== event.id) throw new FestiError('NOT_FOUND', 'Unknown event');
      const stall = stallOf(cmd.stallId);
      if (stall.kind !== 'queue') throw new FestiError('BAD_REQUEST', 'This stall has no queue');
      if (await store.findActiveTicket(cmd.eventId, cmd.sessionId)) throw new FestiError('ALREADY_ACTIVE', 'You already hold a ticket');
      const seq = await store.nextSequence(cmd.eventId, cmd.stallId);
      const id = newId();
      // PROOF_FORMAT (contract rev 1.1) when a server secret is configured.
      const proof = deps.proofSecret
        ? crockfordEncode(new Uint8Array(createHmac('sha256', deps.proofSecret).update(`${id}|${cmd.sessionId}|${cmd.requestId}`, 'utf8').digest().subarray(0, 10)))
        : newProof();
      const rec: TicketRecord = {
        id, eventId: cmd.eventId, stallId: cmd.stallId, laneId: null, number: `${stall.ticketPrefix}${seq}`, sequence: seq,
        status: 'waiting', joinedAt: now(), calledAt: null, expiresAt: null, resolvedAt: null, version: 1, sessionId: cmd.sessionId, proofHash: await mockHashProof(proof),
      };
      await store.createTicket(rec);
      return { pass: await passFor(rec), proof };
    }),

    async getPass(eventId, sessionId) {
      const r = await store.findActiveTicket(eventId, sessionId);
      return r ? passFor(r) : null;
    },

    callNext: (cmd) => once<Ticket | null>(cmd.requestId, async () => {
      const lane = event.lanes.find((l) => l.id === cmd.laneId);
      if (!lane || lane.stallId !== cmd.stallId) throw new FestiError('WRONG_STALL', 'Lane does not belong to this stall');
      if (!lane.open) throw new FestiError('BAD_REQUEST', 'Lane is closed');
      const all = await store.listStallTickets(cmd.eventId, cmd.stallId);
      if (all.some((t) => t.status === 'called' && t.laneId === lane.id)) throw new FestiError('LANE_BUSY', 'This lane already has a guest called');
      const next = all.find((t) => t.status === 'waiting');
      if (!next) return null;
      const t = now();
      return transition(next, 'called', { laneId: lane.id, calledAt: t, expiresAt: addSeconds(t, event.callWindowSeconds) });
    }),

    redeem: (cmd) => once<Ticket>(cmd.requestId, async () => {
      const r = await load(cmd.ticketId);
      if (r.stallId !== cmd.stallId) throw new FestiError('WRONG_STALL', 'Ticket belongs to another stall');
      if (r.status !== 'called') throw new FestiError('INVALID_TRANSITION', `Ticket is ${r.status}`);
      if (r.expiresAt && now() >= r.expiresAt) throw new FestiError('EXPIRED', 'Call window has passed');
      if ((await mockHashProof(cmd.proof)) !== r.proofHash) throw new FestiError('INVALID_PROOF', 'Pass does not match');
      return transition(r, 'redeemed', { resolvedAt: now() });
    }),

    expire: (cmd) => once<Ticket>(cmd.requestId, async () => {
      const r = await load(cmd.ticketId);
      if (r.stallId !== cmd.stallId) throw new FestiError('WRONG_STALL', 'Ticket belongs to another stall');
      if (r.status !== 'called' || !r.expiresAt || now() < r.expiresAt) throw new FestiError('INVALID_TRANSITION', 'Ticket cannot expire yet');
      return transition(r, 'expired', { resolvedAt: now() });
    }),

    cancel: (cmd) => once<Ticket>(cmd.requestId, async () => {
      const r = await load(cmd.ticketId);
      if (r.sessionId !== cmd.sessionId) throw new FestiError('FORBIDDEN', 'Not your ticket');
      return transition(r, 'cancelled', { resolvedAt: now() });
    }),

    async queueCounts(eventId) {
      const out: QueueCount[] = [];
      for (const s of event.stalls.filter((x) => x.kind === 'queue')) {
        const all = await store.listStallTickets(eventId, s.id);
        const lanes = openLanes(s.id);
        out.push({
          stallId: s.id,
          waiting: all.filter((t) => t.status === 'waiting').length,
          called: all.filter((t) => t.status === 'called').length,
          servingWorkers: lanes.length,
          serviceSeconds: lanes[0]?.serviceSeconds ?? 0,
          serviceSecondsSource: lanes[0]?.serviceSecondsSource ?? 'assumed',
        });
      }
      return out;
    },
  };
}

export const mockQueueModule: QueueModule = {
  [Symbol.for('festiflow.mock')]: true,
  implementationStatus: 'implemented',
  createQueueEngine: createMockQueueEngine,
  createMemoryQueueStore: createMockMemoryQueueStore,
  createDynamoQueueStore: () => {
    throw new FestiError('NOT_IMPLEMENTED', 'The mock module has no DynamoDB store');
  },
  estimateWaitSeconds: mockEstimateWaitSeconds,
  adviseReturn: mockAdviseReturn,
  hashProof: mockHashProof,
};
