/**
 * FestiFlow shared contract, version 1 (tag ff-contract-v1).
 *
 * Conventions
 * - Timestamps are ISO 8601 UTC strings ending in "Z".
 * - Durations are whole or fractional seconds.
 * - Every aggregate carries eventId, a monotonic version, source, seed and sampledAt.
 * - Coordinates are venue metres on a flat local plane. They never describe a
 *   real guest: device location is reduced to a zone id on the device.
 *
 * This file is owned by the lead. Changes after ff-contract-v1 require a
 * versioned replacement (CONTRACT_VERSION bump) announced in AGENTS.md.
 */

export const CONTRACT_VERSION = 1 as const;

export type IsoUtc = string;
export type Seconds = number;

/** "live" = real guests and staff. "rehearsal" = seeded synthetic visitors or replay. */
export type DataSource = 'live' | 'rehearsal';

export interface Envelope {
  eventId: string;
  /** Monotonic per eventId. Larger is newer. */
  version: number;
  source: DataSource;
  /** Seed of the synthetic run. Always null for live data. */
  seed: number | null;
  sampledAt: IsoUtc;
}

// ---------------------------------------------------------------- venue

export type ZoneKind = 'entrance' | 'stage' | 'queue' | 'activity' | 'path';

export interface Zone {
  id: string;
  eventId: string;
  name: string;
  kind: ZoneKind;
  /** Indoors or under cover. */
  sheltered: boolean;
  /** Closed polygon in venue metres, [x, y] pairs. */
  polygon: Array<[number, number]>;
}

export type StallKind = 'queue' | 'activity';

export interface Stall {
  id: string;
  eventId: string;
  name: string;
  /** Short ticket prefix, e.g. "C" for cocoa. */
  ticketPrefix: string;
  kind: StallKind;
  zoneId: string;
  laneIds: string[];
}

/** A service point at a stall staffed by one or more trained workers. */
export interface Lane {
  id: string;
  eventId: string;
  stallId: string;
  name: string;
  open: boolean;
  /** Seconds to serve one guest by one worker. */
  serviceSeconds: Seconds;
  serviceSecondsSource: 'observed' | 'assumed';
}

/** Editable walking time between two zones, one direction. */
export interface WalkingTime {
  fromZoneId: string;
  toZoneId: string;
  seconds: Seconds;
}

export interface FestiEvent {
  id: string;
  name: string;
  timezone: string;
  startsAt: IsoUtc;
  endsAt: IsoUtc;
  version: number;
  zones: Zone[];
  stalls: Stall[];
  lanes: Lane[];
  walkingTimes: WalkingTime[];
  /** How long a called guest has to redeem before expiry. Spec: 120. */
  callWindowSeconds: Seconds;
  /** Safety margin added to return trips. Spec: 60. */
  returnBufferSeconds: Seconds;
  /** Trained workers available to distribute between queue stalls. */
  trainedWorkers: number;
  /**
   * Additive (rev 1.1). Where venue metre (0,0) sits on Earth, so a guest device can map its
   * own location to a zone locally. Absent when the organiser has not configured it; the
   * app then disables location features and every queue function still works.
   */
  geo?: VenueGeoAnchor;
}

export interface VenueGeoAnchor {
  originLat: number;
  originLng: number;
  /** Clockwise rotation of the venue x-axis from east, degrees. */
  rotationDeg: number;
}

// ---------------------------------------------------------------- tickets

export type TicketStatus = 'waiting' | 'called' | 'redeemed' | 'cancelled' | 'expired';

/** Allowed transitions. Anything else is INVALID_TRANSITION. */
export const TICKET_TRANSITIONS: Readonly<Record<TicketStatus, readonly TicketStatus[]>> = {
  waiting: ['called', 'cancelled'],
  called: ['redeemed', 'cancelled', 'expired'],
  redeemed: [],
  cancelled: [],
  expired: [],
};

export const ACTIVE_TICKET_STATUSES: readonly TicketStatus[] = ['waiting', 'called'];

export interface Ticket {
  id: string;
  eventId: string;
  stallId: string;
  /** Lane that called the guest. Null until called. */
  laneId: string | null;
  /** Human-readable number, e.g. "C24". */
  number: string;
  /** Position in the stall's sequence. Lower joined earlier. */
  sequence: number;
  status: TicketStatus;
  joinedAt: IsoUtc;
  calledAt: IsoUtc | null;
  /** calledAt + callWindowSeconds. Null until called. */
  expiresAt: IsoUtc | null;
  /** When the ticket reached redeemed, cancelled or expired. */
  resolvedAt: IsoUtc | null;
  version: number;
}

/**
 * Server-side ticket record. sessionId and proofHash never leave the server.
 * The guest receives the raw proof exactly once, inside JoinResult.
 */
export interface TicketRecord extends Ticket {
  sessionId: string;
  proofHash: string;
}

export type AdviceKind =
  /** Enough time for a round trip to the activity plus buffer. */
  | 'roam'
  /** Not enough for a round trip; stay near the stall. */
  | 'stay'
  /** If away, head back now. */
  | 'return-now'
  /** Ticket is called: go to the counter before expiresAt. */
  | 'go-to-counter'
  /** No reliable estimate (e.g. two failed polls, lane closed, ticket resolved). */
  | 'unavailable';

export interface ReturnAdvice {
  kind: AdviceKind;
  /** Estimated seconds until this ticket is called. Null when unknown. */
  secondsAvailable: Seconds | null;
  /** Round trip + buffer for 'roam', one-way + buffer for 'return-now'. */
  requiredSeconds: Seconds | null;
  activityStallId: string | null;
  reason: string;
}

/** What the guest sees. Never includes proof or session id. */
export interface Pass {
  ticket: Ticket;
  /** Guests ahead, including those in service. 0 when called. */
  ahead: number;
  etaSeconds: Seconds | null;
  advice: ReturnAdvice;
  serverTime: IsoUtc;
}

export interface JoinResult {
  pass: Pass;
  /** One-time redemption proof. Returned only to the joining session, only once. */
  proof: string;
}

// ---------------------------------------------------------------- aggregates

export interface QueueCount {
  stallId: string;
  waiting: number;
  called: number;
  servingWorkers: number;
  serviceSeconds: Seconds;
  serviceSecondsSource: 'observed' | 'assumed';
}

/** Coarse zone count. Opt-in observations and synthetic visitors are never mixed. */
export interface ZoneCount {
  zoneId: string;
  count: number;
  basis: 'opt-in-observations' | 'synthetic';
}

export interface Snapshot extends Envelope {
  queues: QueueCount[];
  zones: ZoneCount[];
}

// ---------------------------------------------------------------- staffing

export interface Plan {
  id: string;
  label: string;
  /** Workers per queue stall id. Sum must not exceed event.trainedWorkers. */
  workers: Record<string, number>;
}

export interface CompareRequest {
  eventId: string;
  snapshot: Snapshot;
  baselinePlanId: string;
  plans: Plan[];
}

export interface StallClearance {
  stallId: string;
  demand: number;
  workers: number;
  serviceSeconds: Seconds;
  /** ceil(demand / workers) * serviceSeconds. 0 when demand is 0. Null when demand > 0 and workers = 0. */
  clearSeconds: Seconds | null;
}

export interface StallDownside {
  stallId: string;
  baselineSeconds: Seconds | null;
  planSeconds: Seconds | null;
}

export interface PlanResult {
  planId: string;
  /** Max over stalls. Null if any stall never clears. */
  clearSeconds: Seconds | null;
  stalls: StallClearance[];
  /** baseline.clearSeconds - plan.clearSeconds. Positive is better. Null if either is null. */
  benefitSeconds: Seconds | null;
  /** Stalls that clear later than under the baseline. */
  downsides: StallDownside[];
}

export interface Comparison extends Envelope {
  baselinePlanId: string;
  /** Strictly best plan; the baseline on ties. */
  recommendedPlanId: string;
  tie: boolean;
  results: PlanResult[];
  /** Human-readable statement of assumptions (service times, no arrivals, no travel). */
  assumptions: string[];
}

// ---------------------------------------------------------------- observations

/**
 * Opt-in coarse location. The device maps its own reading to a zone and
 * discards the coordinates; inaccurate or outside readings are dropped on
 * device. The server keeps observations for at most OBSERVATION_TTL_SECONDS.
 */
export interface Observation {
  eventId: string;
  zoneId: string;
  observedAt: IsoUtc;
}

export const OBSERVATION_TTL_SECONDS = 60;
export const MAX_OBSERVATION_ACCURACY_METRES = 50;

// ---------------------------------------------------------------- simulation

export type AgentActivity = 'arriving' | 'walking' | 'queueing' | 'served' | 'browsing' | 'leaving';

export interface AgentState {
  id: number;
  x: number;
  y: number;
  zoneId: string | null;
  activity: AgentActivity;
  targetStallId: string | null;
}

export interface SimulationConfig {
  seed: number;
  visitorCount: number;
  durationSeconds: Seconds;
  tickSeconds: Seconds;
  /** Simulated wall-clock origin, used for sampledAt. */
  startAt: IsoUtc;
  plan: Plan;
  /** Seconds per guest per worker, by queue stall id. Reported as 'assumed' in snapshots. */
  serviceSeconds: Record<string, Seconds>;
}

export interface SimulationFrame {
  tSeconds: Seconds;
  agents: AgentState[];
  /** Aggregate snapshot, source "rehearsal", carrying the run seed. */
  snapshot: Snapshot;
}

export interface SimulationRun {
  config: SimulationConfig;
  eventId: string;
  frames: SimulationFrame[];
}

// ---------------------------------------------------------------- sessions

export type Role = 'guest' | 'vendor' | 'organiser';

/** Server-bound identity. Browsers never send their role; the server derives it. */
export interface SessionPrincipal {
  sessionId: string;
  role: Role;
  /** Guests from a join link and vendors: their event. Organisers and visitors with an account: null. */
  eventId: string | null;
  /** Set for vendors: the only stall they may act on. */
  stallId: string | null;
  /** Signed-in account (rev 2.0). Absent for anonymous guests and legacy staff codes. */
  userId?: string;
  /** The organiser's or vendor's organisation. */
  orgId?: string;
  /** Display name of the account. */
  name?: string;
  /** Created by the simulation. */
  demo?: boolean;
}
