import { ACTIVE_TICKET_STATUSES, FestiError } from '@festiflow/contracts';
import type { QueueStore, TicketRecord } from '@festiflow/contracts';

const active = (t: TicketRecord) => ACTIVE_TICKET_STATUSES.includes(t.status);
const sessionKey = (t: TicketRecord) => JSON.stringify([t.eventId, t.sessionId]);
const laneKey = (t: TicketRecord) => JSON.stringify([t.eventId, t.stallId, t.laneId]);

export function createMemoryQueueStore(): QueueStore {
  const tickets = new Map<string, TicketRecord>();
  const sessions = new Map<string, string>();
  const lanes = new Map<string, string>();
  const sequences = new Map<string, number>();
  const receipts = new Map<string, unknown>();

  // No await between checking the claims and replacing all three indexes.
  function write(t: TicketRecord, previous?: TicketRecord) {
    const owner = sessions.get(sessionKey(t));
    if (active(t) && owner !== undefined && owner !== t.id) {
      throw new FestiError('ALREADY_ACTIVE', 'This session already has an active pass.');
    }
    const called = t.status === 'called' && t.laneId !== null;
    const occupant = lanes.get(laneKey(t));
    if (called && occupant !== undefined && occupant !== t.id) {
      throw new FestiError('LANE_BUSY', 'This lane already has an outstanding call.');
    }
    if (previous && active(previous)) sessions.delete(sessionKey(previous));
    if (previous?.status === 'called') lanes.delete(laneKey(previous));
    if (active(t)) sessions.set(sessionKey(t), t.id);
    if (called) lanes.set(laneKey(t), t.id);
    tickets.set(t.id, { ...t });
  }

  function read(id: string | undefined) {
    const t = id === undefined ? undefined : tickets.get(id);
    return t ? { ...t } : null;
  }

  return {
    async getTicket(id) { return read(id); },
    async listStallTickets(eventId, stallId) {
      return [...tickets.values()]
        .filter(t => t.eventId === eventId && t.stallId === stallId)
        .sort((a, b) => a.sequence - b.sequence)
        .map(t => ({ ...t }));
    },
    async findActiveTicket(eventId, sessionId) {
      return read(sessions.get(JSON.stringify([eventId, sessionId])));
    },
    async createTicket(t) {
      if (tickets.has(t.id)) throw new FestiError('VERSION_CONFLICT', 'Ticket already exists.');
      write(t);
    },
    async updateTicket(t, expectedVersion) {
      const previous = tickets.get(t.id);
      if (!previous || previous.version !== expectedVersion || t.version !== expectedVersion + 1 ||
          previous.eventId !== t.eventId || previous.sessionId !== t.sessionId ||
          previous.stallId !== t.stallId || previous.sequence !== t.sequence) {
        throw new FestiError('VERSION_CONFLICT', 'Ticket changed. Refresh the pass.');
      }
      write(t, previous);
    },
    async nextSequence(eventId, stallId) {
      const key = JSON.stringify([eventId, stallId]);
      const next = (sequences.get(key) ?? 0) + 1;
      sequences.set(key, next);
      return next;
    },
    async getIdempotent<T>(id: string) {
      return structuredClone(receipts.get(id) ?? null) as T | null;
    },
    async putIdempotent<T>(id: string, value: T) {
      if (!receipts.has(id)) receipts.set(id, structuredClone(value));
      return structuredClone(receipts.get(id)) as T;
    },
  };
}
