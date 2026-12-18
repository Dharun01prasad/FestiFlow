/**
 * Frozen fixtures for ff-contract-v1. Tests across all packages assert against
 * these. Do not edit values in place; add a new fixture instead.
 */
import type { CompareRequest, Comparison, FestiEvent, Plan, SimulationConfig, Snapshot, TicketRecord } from './types.ts';

export const DEMO_EVENT_ID = 'winter-market-2026';
/** Distinct event for automated end-to-end clients. Never mix with the demo event. */
export const E2E_EVENT_ID = 'winter-market-e2e';

export const STALL = { cocoa: 'cocoa', photos: 'photos', postcards: 'postcards' } as const;
export const ZONE = {
  entrance: 'z-entrance',
  plaza: 'z-plaza',
  stage: 'z-stage',
  cocoa: 'z-cocoa',
  photos: 'z-photos',
  postcards: 'z-postcards',
} as const;
export const LANE = { cocoa1: 'cocoa-1', cocoa2: 'cocoa-2', photos1: 'photos-1', photos2: 'photos-2' } as const;

/** A 60 m x 40 m outdoor market: stage, two staffed queues, one sheltered activity. */
export function makeWinterMarketEvent(eventId: string = DEMO_EVENT_ID): FestiEvent {
  const rect = (x0: number, y0: number, x1: number, y1: number): Array<[number, number]> => [
    [x0, y0], [x1, y0], [x1, y1], [x0, y1],
  ];
  return {
    id: eventId,
    name: 'Winter Market 2026',
    timezone: 'Asia/Kolkata',
    startsAt: '2026-12-19T17:00:00.000Z',
    endsAt: '2026-12-19T21:00:00.000Z',
    version: 1,
    callWindowSeconds: 120,
    returnBufferSeconds: 60,
    trainedWorkers: 4,
    zones: [
      { id: ZONE.entrance, eventId, name: 'Entrance', kind: 'entrance', sheltered: false, polygon: rect(0, 15, 5, 25) },
      { id: ZONE.plaza, eventId, name: 'Market plaza', kind: 'path', sheltered: false, polygon: rect(5, 10, 60, 25) },
      { id: ZONE.stage, eventId, name: 'Carol stage', kind: 'stage', sheltered: false, polygon: rect(40, 25, 60, 40) },
      { id: ZONE.cocoa, eventId, name: 'Cocoa queue', kind: 'queue', sheltered: false, polygon: rect(10, 0, 22, 10) },
      { id: ZONE.photos, eventId, name: 'Photo queue', kind: 'queue', sheltered: false, polygon: rect(40, 0, 52, 10) },
      { id: ZONE.postcards, eventId, name: 'Postcard table (indoors)', kind: 'activity', sheltered: true, polygon: rect(10, 28, 22, 40) },
    ],
    stalls: [
      { id: STALL.cocoa, eventId, name: 'Hot cocoa', ticketPrefix: 'C', kind: 'queue', zoneId: ZONE.cocoa, laneIds: [LANE.cocoa1, LANE.cocoa2] },
      { id: STALL.photos, eventId, name: 'Santa photos', ticketPrefix: 'P', kind: 'queue', zoneId: ZONE.photos, laneIds: [LANE.photos1, LANE.photos2] },
      { id: STALL.postcards, eventId, name: 'Postcard table', ticketPrefix: 'X', kind: 'activity', zoneId: ZONE.postcards, laneIds: [] },
    ],
    lanes: [
      { id: LANE.cocoa1, eventId, stallId: STALL.cocoa, name: 'Cocoa counter 1', open: true, serviceSeconds: 180, serviceSecondsSource: 'assumed' },
      { id: LANE.cocoa2, eventId, stallId: STALL.cocoa, name: 'Cocoa counter 2', open: false, serviceSeconds: 180, serviceSecondsSource: 'assumed' },
      { id: LANE.photos1, eventId, stallId: STALL.photos, name: 'Photo booth 1', open: true, serviceSeconds: 120, serviceSecondsSource: 'assumed' },
      { id: LANE.photos2, eventId, stallId: STALL.photos, name: 'Photo booth 2', open: false, serviceSeconds: 120, serviceSecondsSource: 'assumed' },
    ],
    walkingTimes: [
      { fromZoneId: ZONE.cocoa, toZoneId: ZONE.postcards, seconds: 120 },
      { fromZoneId: ZONE.postcards, toZoneId: ZONE.cocoa, seconds: 120 },
      { fromZoneId: ZONE.photos, toZoneId: ZONE.postcards, seconds: 180 },
      { fromZoneId: ZONE.postcards, toZoneId: ZONE.photos, seconds: 180 },
      { fromZoneId: ZONE.stage, toZoneId: ZONE.cocoa, seconds: 90 },
      { fromZoneId: ZONE.cocoa, toZoneId: ZONE.stage, seconds: 90 },
      { fromZoneId: ZONE.stage, toZoneId: ZONE.photos, seconds: 60 },
      { fromZoneId: ZONE.photos, toZoneId: ZONE.stage, seconds: 60 },
      { fromZoneId: ZONE.entrance, toZoneId: ZONE.cocoa, seconds: 60 },
      { fromZoneId: ZONE.cocoa, toZoneId: ZONE.entrance, seconds: 60 },
      { fromZoneId: ZONE.entrance, toZoneId: ZONE.stage, seconds: 150 },
      { fromZoneId: ZONE.stage, toZoneId: ZONE.entrance, seconds: 150 },
    ],
  };
}

// ---------------------------------------------------------------- queue scenario

/**
 * Cocoa has one open lane at 180 s per guest. At 18:00:00 C22 has just been
 * redeemed (in service until 18:03), C23 and C24 are waiting.
 *
 * Expected, using the cocoa -> postcards walk of 120 s each way and 60 s buffer:
 * - 18:00:00 C24 ahead = 2, ETA 360 s, advice 'roam' (needs 120 + 120 + 60 = 300).
 * - 18:03:00 C22 finished, C24 ahead = 1, ETA 180 s, advice 'return-now' (needs 120 + 60 = 180).
 * - 18:06:00 C24 called, expiresAt 18:08:00, advice 'go-to-counter'.
 * - 18:08:00 redeem fails EXPIRED; expire succeeds; the lane may call once more.
 *
 * "Ahead" counts tickets at the same stall with a lower sequence that are
 * waiting or called, plus tickets redeemed less than serviceSeconds ago (in service).
 */
export const QUEUE_SCENARIO = {
  eventId: DEMO_EVENT_ID,
  stallId: STALL.cocoa,
  laneId: LANE.cocoa1,
  activityStallId: STALL.postcards,
  serviceSeconds: 180,
  times: {
    start: '2026-12-19T18:00:00.000Z',
    returnNow: '2026-12-19T18:03:00.000Z',
    called: '2026-12-19T18:06:00.000Z',
    invalid: '2026-12-19T18:08:00.000Z',
  },
  expected: {
    atStart: { number: 'C24', ahead: 2, etaSeconds: 360, advice: 'roam', requiredSeconds: 300 },
    atReturnNow: { number: 'C24', ahead: 1, etaSeconds: 180, advice: 'return-now', requiredSeconds: 180 },
    atCalled: { status: 'called', calledAt: '2026-12-19T18:06:00.000Z', expiresAt: '2026-12-19T18:08:00.000Z', advice: 'go-to-counter' },
  },
} as const;

/**
 * Seed records for the queue scenario at 18:00:00. Ticket sequences 1-21 are
 * already resolved and omitted, so C22 is sequence 22. proofHash values are
 * SHA-256 of the literal proofs in QUEUE_SCENARIO_PROOFS.
 */
export const QUEUE_SCENARIO_PROOFS = { C22: 'proof-c22', C23: 'proof-c23', C24: 'proof-c24' } as const;

export function makeQueueScenarioRecords(proofHashes: { C22: string; C23: string; C24: string }): TicketRecord[] {
  const base = { eventId: DEMO_EVENT_ID, stallId: STALL.cocoa, expiresAt: null, resolvedAt: null } as const;
  return [
    { ...base, id: 't-c22', number: 'C22', sequence: 22, sessionId: 's-guest-22', proofHash: proofHashes.C22, status: 'redeemed', laneId: LANE.cocoa1, joinedAt: '2026-12-19T17:40:00.000Z', calledAt: '2026-12-19T17:59:00.000Z', expiresAt: '2026-12-19T18:01:00.000Z', resolvedAt: '2026-12-19T18:00:00.000Z', version: 3 },
    { ...base, id: 't-c23', number: 'C23', sequence: 23, sessionId: 's-guest-23', proofHash: proofHashes.C23, status: 'waiting', laneId: null, joinedAt: '2026-12-19T17:45:00.000Z', calledAt: null, version: 1 },
    { ...base, id: 't-c24', number: 'C24', sequence: 24, sessionId: 's-guest-24', proofHash: proofHashes.C24, status: 'waiting', laneId: null, joinedAt: '2026-12-19T17:50:00.000Z', calledAt: null, version: 1 },
  ];
}

// ---------------------------------------------------------------- replay scenarios

/** 2 + 2 is the baseline staffing. */
export const PLAN_2_2: Plan = { id: 'plan-2-2', label: '2 cocoa + 2 photos', workers: { [STALL.cocoa]: 2, [STALL.photos]: 2 } };
export const PLAN_3_1: Plan = { id: 'plan-3-1', label: '3 cocoa + 1 photos', workers: { [STALL.cocoa]: 3, [STALL.photos]: 1 } };

function replaySnapshot(cocoa: number, photos: number, version: number): Snapshot {
  return {
    eventId: DEMO_EVENT_ID,
    version,
    source: 'rehearsal',
    seed: 2026,
    sampledAt: '2026-12-19T19:30:00.000Z',
    queues: [
      { stallId: STALL.cocoa, waiting: cocoa, called: 0, servingWorkers: 2, serviceSeconds: 60, serviceSecondsSource: 'assumed' },
      { stallId: STALL.photos, waiting: photos, called: 0, servingWorkers: 2, serviceSeconds: 60, serviceSecondsSource: 'assumed' },
    ],
    zones: [],
  };
}

function request(snapshot: Snapshot): CompareRequest {
  return { eventId: DEMO_EVENT_ID, snapshot, baselinePlanId: PLAN_2_2.id, plans: [PLAN_2_2, PLAN_3_1] };
}

/** Comparison without the free-text assumptions, for exact equality in conformance. */
export type ComparisonCore = Omit<Comparison, 'assumptions'>;

/**
 * Carol concert ends: 80 simultaneous visitors, no travel, no later arrivals,
 * 60 s per guest per worker, 4 trained workers.
 */
export const REPLAY_SCENARIOS: ReadonlyArray<{ name: string; request: CompareRequest; expected: ComparisonCore }> = [
  {
    name: '60 cocoa / 20 photos: 3+1 wins (30 min -> 20 min), photos rise 10 -> 20 min',
    request: request(replaySnapshot(60, 20, 101)),
    expected: {
      eventId: DEMO_EVENT_ID, version: 101, source: 'rehearsal', seed: 2026, sampledAt: '2026-12-19T19:30:00.000Z',
      baselinePlanId: PLAN_2_2.id, recommendedPlanId: PLAN_3_1.id, tie: false,
      results: [
        {
          planId: PLAN_2_2.id, clearSeconds: 1800, benefitSeconds: 0, downsides: [],
          stalls: [
            { stallId: STALL.cocoa, demand: 60, workers: 2, serviceSeconds: 60, clearSeconds: 1800 },
            { stallId: STALL.photos, demand: 20, workers: 2, serviceSeconds: 60, clearSeconds: 600 },
          ],
        },
        {
          planId: PLAN_3_1.id, clearSeconds: 1200, benefitSeconds: 600,
          downsides: [{ stallId: STALL.photos, baselineSeconds: 600, planSeconds: 1200 }],
          stalls: [
            { stallId: STALL.cocoa, demand: 60, workers: 3, serviceSeconds: 60, clearSeconds: 1200 },
            { stallId: STALL.photos, demand: 20, workers: 1, serviceSeconds: 60, clearSeconds: 1200 },
          ],
        },
      ],
    },
  },
  {
    name: '40 cocoa / 40 photos: reverses, keep 2+2 (20 min vs 40 min)',
    request: request(replaySnapshot(40, 40, 102)),
    expected: {
      eventId: DEMO_EVENT_ID, version: 102, source: 'rehearsal', seed: 2026, sampledAt: '2026-12-19T19:30:00.000Z',
      baselinePlanId: PLAN_2_2.id, recommendedPlanId: PLAN_2_2.id, tie: false,
      results: [
        {
          planId: PLAN_2_2.id, clearSeconds: 1200, benefitSeconds: 0, downsides: [],
          stalls: [
            { stallId: STALL.cocoa, demand: 40, workers: 2, serviceSeconds: 60, clearSeconds: 1200 },
            { stallId: STALL.photos, demand: 40, workers: 2, serviceSeconds: 60, clearSeconds: 1200 },
          ],
        },
        {
          planId: PLAN_3_1.id, clearSeconds: 2400, benefitSeconds: -1200,
          downsides: [{ stallId: STALL.photos, baselineSeconds: 1200, planSeconds: 2400 }],
          stalls: [
            { stallId: STALL.cocoa, demand: 40, workers: 3, serviceSeconds: 60, clearSeconds: 840 },
            { stallId: STALL.photos, demand: 40, workers: 1, serviceSeconds: 60, clearSeconds: 2400 },
          ],
        },
      ],
    },
  },
  {
    name: '40 cocoa / 20 photos: tie at 20 min keeps the baseline',
    request: request(replaySnapshot(40, 20, 103)),
    expected: {
      eventId: DEMO_EVENT_ID, version: 103, source: 'rehearsal', seed: 2026, sampledAt: '2026-12-19T19:30:00.000Z',
      baselinePlanId: PLAN_2_2.id, recommendedPlanId: PLAN_2_2.id, tie: true,
      results: [
        {
          planId: PLAN_2_2.id, clearSeconds: 1200, benefitSeconds: 0, downsides: [],
          stalls: [
            { stallId: STALL.cocoa, demand: 40, workers: 2, serviceSeconds: 60, clearSeconds: 1200 },
            { stallId: STALL.photos, demand: 20, workers: 2, serviceSeconds: 60, clearSeconds: 600 },
          ],
        },
        {
          planId: PLAN_3_1.id, clearSeconds: 1200, benefitSeconds: 0,
          downsides: [{ stallId: STALL.photos, baselineSeconds: 600, planSeconds: 1200 }],
          stalls: [
            { stallId: STALL.cocoa, demand: 40, workers: 3, serviceSeconds: 60, clearSeconds: 840 },
            { stallId: STALL.photos, demand: 20, workers: 1, serviceSeconds: 60, clearSeconds: 1200 },
          ],
        },
      ],
    },
  },
];

/**
 * Surge rehearsal parameters for the 1,000-agent replay.
 * Frames are emitted at t = 0, tickSeconds, ..., durationSeconds inclusive (361 frames).
 */
export const SURGE_CONFIG: SimulationConfig = {
  seed: 2026,
  visitorCount: 1000,
  durationSeconds: 1800,
  tickSeconds: 5,
  startAt: '2026-12-19T19:30:00.000Z',
  plan: PLAN_2_2,
  serviceSeconds: { [STALL.cocoa]: 60, [STALL.photos]: 60 },
};

/**
 * Known-answer vector for PROOF_FORMAT (QueueEngineDeps.proofSecret). Computed with
 * Node's createHmac; the conformance suite re-derives it independently.
 */
export const PROOF_VECTOR = {
  proofSecret: 'festiflow-test-secret-not-for-production',
  ticketId: 't-c25',
  sessionId: 's-a',
  requestId: 'req-join-1',
} as const;

/** Venue bounds in metres, for render scaling and simulation sanity checks. */
export const VENUE_BOUNDS = { width: 60, height: 40 } as const;
