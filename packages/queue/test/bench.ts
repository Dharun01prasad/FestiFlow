// Local, synthetic work only. Emit a single aggregate JSON report.
import assert from 'node:assert/strict';
import { cpus } from 'node:os';
import { performance } from 'node:perf_hooks';
import {
  createManualClock, E2E_EVENT_ID, LANE, makeWinterMarketEvent, QUEUE_SCENARIO, STALL,
} from '@festiflow/contracts';
import type { QueueStore } from '@festiflow/contracts';
import { createMemoryQueueStore, createQueueEngine, queueSnapshot } from '../src/index.ts';

const eventId = E2E_EVENT_ID;
const stallId = STALL.cocoa;
const seed = 2026;
const guests = 80;
const concurrency = 4;
const lanes = [LANE.cocoa1, LANE.cocoa2];
const round = (value: number) => Number(value.toFixed(3));

function meter() {
  const samples: number[] = [];
  let elapsed = 0;
  return {
    async batch<T>(jobs: (() => Promise<T>)[]) {
      if (!jobs.length) return [];
      const start = performance.now();
      const values = await Promise.all(jobs.map(async job => {
        const before = performance.now();
        const value = await job();
        samples.push(performance.now() - before);
        return value;
      }));
      elapsed += performance.now() - start;
      return values;
    },
    report() {
      samples.sort((a, b) => a - b);
      const n = samples.length;
      const percentile = (p: number) => round(samples[Math.ceil(n * p) - 1]!);
      return { n, p50Ms: percentile(0.5), p95Ms: percentile(0.95), opsPerSecond: round(n * 1000 / elapsed) };
    },
  };
}

// Choose exactly one no-show in each block of five, independent of scheduling.
function noShows() {
  let state = seed;
  const skipped = new Set<number>();
  for (let i = 0; i < guests; i += 5) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    skipped.add(i + 1 + Math.floor(state / 2 ** 32 * 5));
  }
  return skipped;
}

async function workload(store: QueueStore) {
  const event = makeWinterMarketEvent(eventId);
  event.lanes.find(l => l.id === LANE.cocoa2)!.open = true;
  const clock = createManualClock(QUEUE_SCENARIO.times.start);
  const engine = createQueueEngine({ event, store, clock, proofSecret: 'isolated-benchmark-fixture' });
  const latency = { join: meter(), getPass: meter(), callNext: meter(), redeem: meter() };
  const actions = { accepted: 0, rejected: 0, duplicate: 0, expired: 0, handovers: 0, duplicateHandovers: 0 };
  const proofs = new Map<string, string>();
  const delivered = new Set<string>();
  const skip = noShows();
  const start = performance.now();
  for (let i = 0; i < guests; i += concurrency) {
    const commands = Array.from({ length: concurrency }, (_, j) => ({
      eventId, stallId, sessionId: 'guest-' + (i + j), requestId: 'join-' + (i + j),
    }));
    const joined = await latency.join.batch(commands.map(cmd => () => engine.join(cmd)));
    for (const r of joined) {
      proofs.set(r.pass.ticket.id, r.proof);
      actions.accepted++;
    }
    const passes = await latency.getPass.batch(commands.map(cmd => () => engine.getPass(eventId, cmd.sessionId)));
    passes.forEach((p, j) => assert.equal(p?.ticket.id, joined[j]!.pass.ticket.id));
  }
  for (let i = 0; i < guests; i += lanes.length) {
    const calls = await latency.callNext.batch(lanes.map(laneId => () =>
      engine.callNext({ eventId, stallId, laneId, requestId: 'call-' + i + '-' + laneId })));
    assert.deepEqual(calls.map(t => t?.sequence).sort((a, b) => a! - b!), [i + 1, i + 2]);
    actions.accepted += calls.length;
    const serving = calls.filter(t => !skip.has(t!.sequence)).map(t => ({
      stallId, ticketId: t!.id, requestId: 'redeem-' + t!.sequence, proof: proofs.get(t!.id)!,
    }));
    const results = await latency.redeem.batch(serving.map(cmd => () => engine.redeem(cmd)));
    for (const [j, result] of results.entries()) {
      assert.equal(result.status, 'redeemed');
      actions.accepted++;
      actions.handovers++;
      if (delivered.has(result.id)) actions.duplicateHandovers++;
      delivered.add(result.id);
      const cmd = serving[j]!;
      assert.deepEqual(await engine.redeem(cmd), result);
      actions.duplicate++;
      await assert.rejects(engine.redeem({ ...cmd, requestId: cmd.requestId + '-again' }), { code: 'INVALID_TRANSITION' });
      actions.rejected++;
    }
    clock.advanceSeconds(event.callWindowSeconds);
    for (const t of calls) {
      if (!skip.has(t!.sequence)) continue;
      const expired = await engine.expire({ ticketId: t!.id, stallId, requestId: 'expire-' + t!.sequence });
      assert.equal(expired.status, 'expired');
      actions.expired++;
    }
  }
  const durationMs = round(performance.now() - start);
  const rows = await store.listStallTickets(eventId, stallId);
  assert.equal(rows.length, guests);
  assert.equal(rows.filter(t => t.status === 'redeemed').length, actions.handovers);
  assert.equal(rows.filter(t => t.status === 'expired').length, actions.expired);
  assert.equal(actions.expired + delivered.size, guests);
  assert.equal(actions.duplicateHandovers, 0);
  return {
    actions, durationMs,
    latency: Object.fromEntries(Object.entries(latency).map(([op, m]) => [op, m.report()])),
  };
}

async function history(store: QueueStore) {
  const event = makeWinterMarketEvent(eventId);
  const clock = createManualClock(QUEUE_SCENARIO.times.start);
  const engine = createQueueEngine({ event, clock, store, proofSecret: 'isolated-history-fixture' });
  const count = 1000;
  for (let i = 0; i < count; i += concurrency) {
    await Promise.all(Array.from({ length: concurrency }, async () => {
      const sequence = await store.nextSequence(eventId, stallId);
      await store.createTicket({
        id: 'history-' + sequence, sessionId: 'past-' + sequence, proofHash: '0'.repeat(64),
        eventId, stallId, sequence, number: 'C' + sequence, laneId: null, status: 'cancelled',
        joinedAt: event.startsAt, resolvedAt: event.startsAt, expiresAt: null, calledAt: null, version: 2,
      });
    }));
  }
  const before = await queueSnapshot(engine, eventId, 1, clock);
  assert.equal(before.queues[0]?.waiting, 0);
  const joined = await engine.join({ eventId, stallId, sessionId: 'live-fixture', requestId: 'extra' });
  assert.equal(joined.pass.ticket.sequence, count + 1);
  const start = performance.now();
  const all = await store.listStallTickets(eventId, stallId);
  const middle = performance.now();
  const after = await queueSnapshot(engine, eventId, 2, clock);
  const done = performance.now();
  assert.equal(all.length, count + 1);
  assert.ok(all.every((t, i) => t.sequence === i + 1));
  assert.equal(after.queues[0]?.waiting, 1);
  const listMs = round(middle - start);
  const snapshotMs = round(done - middle);
  const withinDeadline = listMs < 10000 && snapshotMs < 10000;
  if (!withinDeadline) process.exitCode = 1;
  return { resolved: count, waiting: 1, listMs, snapshotMs, withinDeadline };
}

const stores = [{
  kind: 'memory', ...await workload(createMemoryQueueStore()), history: await history(createMemoryQueueStore()),
}];
if (process.env.FESTIFLOW_DYNAMODB_ENDPOINT) {
  const { freshTable, cleanup } = await import('./local-tables.ts');
  try {
    stores.push({
      kind: 'dynamodb-local', ...await workload((await freshTable()).connect()),
      history: await history((await freshTable()).connect()),
    });
  } finally {
    await cleanup();
  }
}
console.log(JSON.stringify({ node: process.version, cpuCount: cpus().length, seed, guests, concurrency, stores }));
