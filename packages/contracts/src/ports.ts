/**
 * Stable public interfaces implemented by the worker packages.
 *
 * - @festiflow/queue      (Codex D) implements QueueModule.
 * - @festiflow/simulation (Codex J) implements SimulationModule.
 *
 * The API and UI depend only on these interfaces. Mocks live in @festiflow/mocks.
 */
import type {
  CompareRequest,
  Comparison,
  FestiEvent,
  IsoUtc,
  JoinResult,
  Pass,
  QueueCount,
  ReturnAdvice,
  Seconds,
  SimulationConfig,
  SimulationFrame,
  SimulationRun,
  Snapshot,
  Ticket,
  TicketRecord,
} from './types.ts';

export interface Clock {
  now(): Date;
}

export type ImplementationStatus = 'placeholder' | 'implemented';

// ================================================================ queue

/**
 * Persistence port. Implementations: in-memory (tests), DynamoDB (AWS and
 * DynamoDB Local). All writes are conditional so concurrent processes are safe.
 */
export interface QueueStore {
  getTicket(ticketId: string): Promise<TicketRecord | null>;
  /** All tickets for a stall, any status, ordered by sequence ascending. */
  listStallTickets(eventId: string, stallId: string): Promise<TicketRecord[]>;
  /** The session's waiting or called ticket for the event, if any. */
  findActiveTicket(eventId: string, sessionId: string): Promise<TicketRecord | null>;
  /**
   * Insert a new ticket. Must fail with ALREADY_ACTIVE if the session already
   * holds an active ticket for the event (enforced atomically).
   */
  createTicket(record: TicketRecord): Promise<void>;
  /**
   * Replace a ticket only if the stored version equals expectedVersion.
   * Otherwise throw FestiError('VERSION_CONFLICT'). record.version must be expectedVersion + 1.
   * Releasing the active-session claim when the ticket resolves is the store's job.
   */
  updateTicket(record: TicketRecord, expectedVersion: number): Promise<void>;
  /** Atomically allocate the next ticket sequence for a stall, starting at 1. */
  nextSequence(eventId: string, stallId: string): Promise<number>;
  /** Idempotency: stored result for a request id, or null. */
  getIdempotent<T>(requestId: string): Promise<T | null>;
  /** Store a result once; if one exists already, return the existing one. */
  putIdempotent<T>(requestId: string, result: T): Promise<T>;
}

export interface JoinCommand { requestId: string; eventId: string; stallId: string; sessionId: string }
export interface CallNextCommand { requestId: string; eventId: string; stallId: string; laneId: string }
/**
 * expectedVersion (additive, rev 1.1): the ticket version the client last saw (if-match-version).
 * Engines replay an identical request's receipt first, then compare expectedVersion with the
 * record they conditionally write; a mismatch is VERSION_CONFLICT. Optional: absent means no check.
 */
export interface RedeemCommand { requestId: string; ticketId: string; stallId: string; proof: string; expectedVersion?: number }
export interface ExpireCommand { requestId: string; ticketId: string; stallId: string; expectedVersion?: number }
export interface CancelCommand { requestId: string; ticketId: string; sessionId: string; expectedVersion?: number }

/**
 * Ticket lifecycle. Waiting -> Called -> Redeemed; Waiting|Called -> Cancelled; Called -> Expired.
 * - One active ticket per event and session (ALREADY_ACTIVE).
 * - One outstanding call per lane (LANE_BUSY while that lane has a called ticket).
 * - Two simultaneous redeems: exactly one succeeds, the other gets INVALID_TRANSITION.
 * - Retrying the identical requestId returns the same result.
 * - Wrong stall: WRONG_STALL. Wrong proof: INVALID_PROOF. Redeem after expiresAt: EXPIRED.
 * - Expiry is allowed at or after expiresAt (earlier: INVALID_TRANSITION); afterwards the lane may call the next guest.
 * - Cancel by a session that does not own the ticket: FORBIDDEN.
 * - callNext picks the waiting ticket with the lowest sequence at the stall; null when none.
 *   The lane must exist at the stall and be open (otherwise WRONG_STALL / BAD_REQUEST).
 * - getPass: "ahead" = same-stall tickets with lower sequence that are waiting or called, plus
 *   tickets redeemed less than serviceSeconds ago (in service). ETA uses estimateWaitSeconds with
 *   the stall's open lanes, the first open lane's serviceSeconds and the elapsed service time of
 *   the most recent in-service ticket. Advice uses the event's single activity stall and walking
 *   times between the two stalls' zones. A resolved ticket is not returned (null).
 * - Pass and Ticket never expose sessionId or proofHash.
 */
export interface QueueEngine {
  join(cmd: JoinCommand): Promise<JoinResult>;
  getPass(eventId: string, sessionId: string): Promise<Pass | null>;
  callNext(cmd: CallNextCommand): Promise<Ticket | null>;
  redeem(cmd: RedeemCommand): Promise<Ticket>;
  expire(cmd: ExpireCommand): Promise<Ticket>;
  cancel(cmd: CancelCommand): Promise<Ticket>;
  queueCounts(eventId: string): Promise<QueueCount[]>;
}

export interface QueueEngineDeps {
  event: FestiEvent;
  store: QueueStore;
  clock: Clock;
  /** Random id source; injectable for deterministic tests. */
  newId?: () => string;
  /** Random proof source; injectable for deterministic tests. */
  newProof?: () => string;
  /**
   * Additive in contract rev 1.1. Stable server-only secret (never sent to clients or logged).
   * When set (and newProof is not), proofs are derived so a join retried in another process
   * reproduces the same proof:
   *   PROOF_FORMAT: HMAC-SHA256(key = proofSecret, message = `${ticketId}|${sessionId}|${requestId}`),
   *   take the first 10 bytes (80 bits), encode as 16 Crockford base32 characters
   *   (alphabet CROCKFORD_ALPHABET, most-significant bit first). Known-answer inputs: PROOF_VECTOR in fixtures.
   */
  proofSecret?: string;
}

/** Crockford base32 alphabet used for human-typable pass proofs (no I, L, O, U). */
export const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Encode bytes as Crockford base32, MSB first, no padding. Pure; usable in browser and Node. */
export function crockfordEncode(bytes: Uint8Array): string {
  let out = '';
  let buffer = 0;
  let bits = 0;
  for (const b of bytes) {
    buffer = (buffer << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += CROCKFORD_ALPHABET[(buffer >>> (bits - 5)) & 31];
      bits -= 5;
    }
    buffer &= (1 << bits) - 1;
  }
  if (bits > 0) out += CROCKFORD_ALPHABET[(buffer << (5 - bits)) & 31];
  return out;
}

export interface EtaInput {
  /** Guests ahead including those in service. */
  ahead: number;
  openLanes: number;
  serviceSeconds: Seconds;
  /** Seconds already spent serving the guest currently at the counter, if known. */
  elapsedInServiceSeconds?: Seconds;
}

export interface AdviceInput {
  ticket: Ticket;
  /** From estimateWaitSeconds. Null when unknown. */
  secondsAvailable: Seconds | null;
  /** Walking seconds stall -> activity (one way). */
  toActivitySeconds: Seconds;
  /** Walking seconds activity -> stall (one way). */
  fromActivitySeconds: Seconds;
  bufferSeconds: Seconds;
  activityStallId: string;
  now: IsoUtc;
}

export interface DynamoQueueStoreOptions {
  tableName: string;
  /** e.g. http://localhost:8000 for DynamoDB Local. Omit for AWS. */
  endpoint?: string;
  region?: string;
}

export interface QueueModule {
  readonly implementationStatus: ImplementationStatus;
  createQueueEngine(deps: QueueEngineDeps): QueueEngine;
  createMemoryQueueStore(): QueueStore;
  createDynamoQueueStore(options: DynamoQueueStoreOptions): QueueStore;
  /** ceil(ahead / openLanes) * serviceSeconds, minus elapsed service. Null if no open lane. */
  estimateWaitSeconds(input: EtaInput): Seconds | null;
  adviseReturn(input: AdviceInput): ReturnAdvice;
  /** SHA-256 hex of the proof, used for TicketRecord.proofHash. */
  hashProof(proof: string): Promise<string>;
}

// ================================================================ simulation

export interface SimulationModule {
  readonly implementationStatus: ImplementationStatus;
  /**
   * Pure, deterministic staffing comparison. Same function serves live
   * snapshots and synthetic snapshots. No arrivals, no travel, demand = waiting + called.
   * Per stall: ceil(demand / workers) * serviceSeconds (0 if no demand, null if demand and no
   * workers). Plan clearSeconds = max (null if any null). Recommendation (clarified rev 1.1):
   * among plans with the fastest finite clearSeconds, keep the baseline if it is one of them,
   * otherwise recommend the first in request order; tie = more than one plan shares that time.
   * Never recommend a plan that is slower than another plan. results follow request.plans order, stalls follow
   * snapshot.queues order. Envelope copied from the snapshot. BAD_REQUEST if a plan's workers
   * exceed event.trainedWorkers or the request's eventId differs from the snapshot's.
   */
  comparePlans(event: FestiEvent, request: CompareRequest): Comparison;
  /**
   * Deterministic seeded run of config.visitorCount agents over the venue.
   * Frames at t = 0, tickSeconds, ..., durationSeconds inclusive. Agents stay within
   * VENUE_BOUNDS. Frame i's snapshot has version i + 1.
   */
  simulate(event: FestiEvent, config: SimulationConfig): SimulationRun;
  /**
   * Aggregate a frame into a rehearsal snapshot (no individual positions).
   * queues: one per queue stall in event order; waiting = agents 'queueing' with that
   * targetStallId; called = 0; servingWorkers = plan.workers[stall] ?? 0; serviceSeconds from
   * config.serviceSeconds, source 'assumed'. zones: every event zone in event order, including
   * zeros, basis 'synthetic'. sampledAt = startAt + tSeconds. source 'rehearsal', seed = config.seed.
   */
  snapshotFromFrame(event: FestiEvent, config: SimulationConfig, frame: Pick<SimulationFrame, 'tSeconds' | 'agents'>, version: number): Snapshot;
  /** Shortest walking path over the venue graph between two zones; seconds. */
  walkingSeconds(event: FestiEvent, fromZoneId: string, toZoneId: string): Seconds | null;
}
