// OWNER: Codex J. Replace this file with real unit tests for the simulation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REPLAY_SCENARIOS, isFestiError, makeWinterMarketEvent } from '@festiflow/contracts';
import * as sim from '../src/index.ts';

test('placeholder exports fail explicitly until implemented', { skip: sim.implementationStatus !== 'placeholder' }, () => {
  const notImpl = (e: unknown) => isFestiError(e) && e.code === 'NOT_IMPLEMENTED';
  const ev = makeWinterMarketEvent();
  assert.throws(() => sim.comparePlans(ev, REPLAY_SCENARIOS[0]!.request), notImpl);
  assert.throws(() => sim.walkingSeconds(ev, 'z-cocoa', 'z-postcards'), notImpl);
});
