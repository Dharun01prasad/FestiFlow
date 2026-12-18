import { randomUUID, timingSafeEqual } from 'node:crypto';
import { ACTIVE_TICKET_STATUSES, FestiError, addSeconds, secondsBetween } from '@festiflow/contracts';
import type {
  Pass, QueueEngine, QueueEngineDeps, QueueStore, Stall, Ticket, TicketRecord,
} from '@festiflow/contracts';
import { adviseReturn, estimateWaitSeconds } from './advice.ts';
import { hashProof, isTransactional, issueProof, request, serial } from './requests.ts';

function publicTicket({ sessionId, proofHash, ...ticket }: TicketRecord): Ticket {
  return ticket;
}

// Only used for injected fixture generators (which may produce a sequence of values).
const fixtureProofs = new WeakMap<QueueStore, Map<string, string>>();

export function createQueueEngine(deps: QueueEngineDeps): QueueEngine {
  const { event, clock, store, newId = randomUUID, newProof } = deps;
  if (isTransactional(store) && (!deps.proofSecret?.trim() || newProof)) {
    throw new FestiError('INTERNAL', 'Persistent queues require a stable server proofSecret and no newProof override.');
  }

  function checkEvent(id: string) {
    if (id !== event.id) throw new FestiError('NOT_FOUND', 'Unknown event.');
  }

  function queue(id: string): Stall {
    const stall = event.stalls.find(s => s.id === id && s.eventId === event.id);
    if (!stall) throw new FestiError('NOT_FOUND', 'Unknown stall.');
    if (stall.kind !== 'queue') throw new FestiError('BAD_REQUEST', 'This stall has no queue.');
    return stall;
  }

  function lanesFor(stall: Stall) {
    return event.lanes.filter(l => l.eventId === event.id && l.stallId === stall.id && stall.laneIds.includes(l.id));
  }

  async function find(tx: QueueStore, id: string): Promise<TicketRecord> {
    const t = await tx.getTicket(id);
    if (!t || t.eventId !== event.id) throw new FestiError('NOT_FOUND', 'Unknown ticket.');
    return t;
  }

  function pass(t: TicketRecord, tickets: TicketRecord[], now: string): Pass {
    const stall = queue(t.stallId);
    const open = lanesFor(stall).filter(l => l.open);
    const serviceSeconds = open[0]?.serviceSeconds ?? 0;
    let ahead = 0;
    let elapsed: number | undefined;
    if (t.status === 'waiting') {
      for (const other of tickets) {
        if (other.sequence >= t.sequence) continue;
        if (other.status === 'waiting' || other.status === 'called') ahead++;
        if (other.status === 'redeemed' && other.resolvedAt) {
          const age = secondsBetween(other.resolvedAt, now);
          if (age >= 0 && age < serviceSeconds) {
            ahead++;
            elapsed = Math.min(elapsed ?? age, age);
          }
        }
      }
    }
    const ticket = publicTicket(t);
    const etaSeconds = t.status === 'called' ? 0 : estimateWaitSeconds({
      ahead, openLanes: open.length, serviceSeconds, elapsedInServiceSeconds: elapsed,
    });
    const activity = event.stalls.find(s => s.kind === 'activity');
    const walk = (from: string, to: string) =>
      event.walkingTimes.find(w => w.fromZoneId === from && w.toZoneId === to)?.seconds;
    const there = activity && walk(stall.zoneId, activity.zoneId);
    const back = activity && walk(activity.zoneId, stall.zoneId);
    const advice = adviseReturn({
      ticket, now, secondsAvailable: there === undefined || back === undefined ? null : etaSeconds,
      toActivitySeconds: there ?? 0, fromActivitySeconds: back ?? 0,
      bufferSeconds: event.returnBufferSeconds, activityStallId: activity?.id ?? '',
    });
    return { ticket, ahead, etaSeconds, advice, serverTime: now };
  }

  async function transition(tx: QueueStore, t: TicketRecord, change: Partial<Ticket>): Promise<Ticket> {
    const next = { ...t, ...change, version: t.version + 1 };
    await tx.updateTicket(next, t.version);
    return publicTicket(next);
  }

  function checkVersion(t: TicketRecord, expected?: number) {
    if (expected !== undefined && expected !== t.version) {
      throw new FestiError('VERSION_CONFLICT', 'Ticket changed. Refresh the pass.');
    }
  }

  function checkCalled(t: TicketRecord) {
    if (t.status !== 'called' || !t.expiresAt) {
      throw new FestiError('INVALID_TRANSITION', 'This ticket has no outstanding call.');
    }
    return Date.parse(t.expiresAt);
  }

  function proofFor(id: string, sessionId: string, requestId: string) {
    if (!newProof) return issueProof(id, sessionId, requestId, deps.proofSecret);
    const fixtures = fixtureProofs.get(store) ?? new Map<string, string>();
    fixtureProofs.set(store, fixtures);
    if (!fixtures.has(id)) fixtures.set(id, newProof());
    return fixtures.get(id)!;
  }

  return {
    async join(command) {
      const { sessionId, requestId } = command;
      const joined = await request(store, event.id, 'join', command, async (cmd, tx) => {
        checkEvent(cmd.eventId);
        const stall = queue(cmd.stallId);
        if (await tx.findActiveTicket(event.id, sessionId)) {
          throw new FestiError('ALREADY_ACTIVE', 'Restore your current pass before joining another queue.');
        }
        const id = newId();
        const proofHash = await hashProof(proofFor(id, sessionId, requestId));
        const sequence = await tx.nextSequence(event.id, stall.id);
        const tickets = await tx.listStallTickets(event.id, stall.id);
        const joinedAt = clock.now().toISOString();
        const t: TicketRecord = {
          id, sessionId, eventId: event.id, stallId: stall.id, laneId: null, proofHash,
          sequence, number: stall.ticketPrefix + sequence, status: 'waiting',
          joinedAt, calledAt: null, expiresAt: null, resolvedAt: null, version: 1,
        };
        const result = pass(t, tickets, joinedAt);
        await tx.createTicket(t);
        return { pass: result, proofHash };
      });
      const proof = proofFor(joined.pass.ticket.id, sessionId, requestId);
      if (await hashProof(proof) !== joined.proofHash) {
        throw new FestiError('INTERNAL', 'Cannot reproduce the original pass. Check server proof configuration.');
      }
      return { pass: joined.pass, proof };
    },

    getPass(eventId, sessionId) {
      return serial(store, async () => {
        checkEvent(eventId);
        const t = await store.findActiveTicket(eventId, sessionId);
        if (!t) return null;
        const tickets = await store.listStallTickets(eventId, t.stallId);
        // The claim and the stall query are separate reads. A concurrent call
        // or resolution may already be visible in the newer ordered copy.
        const current = tickets.find(row => row.id === t.id);
        if (!current || !ACTIVE_TICKET_STATUSES.includes(current.status)) return null;
        return pass(current, tickets, clock.now().toISOString());
      });
    },

    callNext(command) {
      return request(store, event.id, 'call', command, async (cmd, tx) => {
        checkEvent(cmd.eventId);
        const stall = queue(cmd.stallId);
        const lane = lanesFor(stall).find(l => l.id === cmd.laneId);
        if (!lane) throw new FestiError('WRONG_STALL', 'Lane does not belong to this stall.');
        if (!lane.open) throw new FestiError('BAD_REQUEST', 'Lane is closed.');
        const tickets = await tx.listStallTickets(event.id, stall.id);
        if (tickets.some(t => t.status === 'called' && t.laneId === lane.id)) {
          throw new FestiError('LANE_BUSY', 'Resolve the outstanding call first.');
        }
        const next = tickets.find(t => t.status === 'waiting');
        if (!next) return null;
        const calledAt = clock.now().toISOString();
        return transition(tx, next, {
          status: 'called', laneId: lane.id, calledAt, expiresAt: addSeconds(calledAt, event.callWindowSeconds),
        });
      });
    },

    redeem(command) {
      return request(store, event.id, 'redeem', command, async (cmd, tx) => {
        const t = await find(tx, cmd.ticketId);
        if (t.stallId !== cmd.stallId) throw new FestiError('WRONG_STALL', 'Pass belongs to another stall.');
        checkVersion(t, cmd.expectedVersion);
        const deadline = checkCalled(t);
        const supplied = Buffer.from(await hashProof(cmd.proof), 'hex');
        const expected = Buffer.from(t.proofHash, 'hex');
        const now = clock.now();
        if (now.getTime() >= deadline) throw new FestiError('EXPIRED', 'The call window has closed.');
        if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) {
          throw new FestiError('INVALID_PROOF', 'Invalid redemption proof.');
        }
        return transition(tx, t, { status: 'redeemed', resolvedAt: now.toISOString() });
      });
    },

    expire(command) {
      return request(store, event.id, 'expire', command, async (cmd, tx) => {
        const t = await find(tx, cmd.ticketId);
        if (t.stallId !== cmd.stallId) throw new FestiError('WRONG_STALL', 'Pass belongs to another stall.');
        checkVersion(t, cmd.expectedVersion);
        const deadline = checkCalled(t);
        const now = clock.now();
        if (now.getTime() < deadline) throw new FestiError('INVALID_TRANSITION', 'Call window is still open.');
        return transition(tx, t, { status: 'expired', resolvedAt: now.toISOString() });
      });
    },

    cancel(command) {
      return request(store, event.id, 'cancel', command, async (cmd, tx) => {
        const t = await find(tx, cmd.ticketId);
        if (t.sessionId !== cmd.sessionId) throw new FestiError('FORBIDDEN', 'This pass belongs to another session.');
        checkVersion(t, cmd.expectedVersion);
        if (t.status !== 'waiting' && t.status !== 'called') {
          throw new FestiError('INVALID_TRANSITION', 'Ticket already resolved.');
        }
        return transition(tx, t, { status: 'cancelled', resolvedAt: clock.now().toISOString() });
      });
    },

    queueCounts(eventId) {
      return serial(store, async () => {
        checkEvent(eventId);
        return Promise.all(event.stalls.filter(s => s.kind === 'queue').map(async stall => {
          const lanes = lanesFor(stall);
          const open = lanes.filter(l => l.open);
          const reference = open[0] ?? lanes[0];
          const tickets = await store.listStallTickets(eventId, stall.id);
          return {
            stallId: stall.id,
            waiting: tickets.filter(t => t.status === 'waiting').length,
            called: tickets.filter(t => t.status === 'called').length,
            servingWorkers: open.length,
            serviceSeconds: reference?.serviceSeconds ?? 0,
            serviceSecondsSource: reference?.serviceSecondsSource ?? 'assumed',
          };
        }));
      });
    },
  };
}
