import { createManualClock, E2E_EVENT_ID, isFestiError, LANE, makeWinterMarketEvent, QUEUE_SCENARIO, STALL } from '@festiflow/contracts';
import { createDynamoQueueStore, createQueueEngine } from '../src/index.ts';

const [endpoint, tableName, requestId] = process.argv.slice(2);
if (!endpoint || !/^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/.test(endpoint) ||
    !tableName?.startsWith('queue-test-') || !requestId || !process.send) throw new Error('Invalid local test setup.');

const eventId = E2E_EVENT_ID;
const stallId = STALL.cocoa;
const engine = createQueueEngine({
  clock: createManualClock(QUEUE_SCENARIO.times.start), event: makeWinterMarketEvent(eventId),
  store: createDynamoQueueStore({ endpoint, tableName }), proofSecret: 'process-fixture',
});
// Reproduce a lost join response independently. No proof travels over IPC.
const { proof, pass } = await engine.join({ eventId, stallId, requestId: 'join', sessionId: 'guest' });
const current = await engine.getPass(eventId, 'guest');
if (current?.ticket.laneId !== LANE.cocoa1) throw new Error('Expected a called pass.');
process.once('message', async () => {
  try {
    const result = await engine.redeem({ ticketId: pass.ticket.id, proof, stallId, requestId });
    process.send!(result.status);
  } catch (error) {
    process.send!(isFestiError(error) ? error.code : 'unexpected');
  } finally {
    process.disconnect();
  }
});
process.send('ready');
