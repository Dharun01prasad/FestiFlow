// KvStore semantics. Memory always; DynamoDB Local when FESTIFLOW_DYNAMODB_ENDPOINT and FESTIFLOW_APP_TABLE are set.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDynamoKv, createMemoryKv } from '../src/kv.ts';
import type { KvStore } from '../src/kv.ts';

function suite(label: string, make: (now: () => number) => KvStore) {
  test(`[${label}] get/put/list/delete with TTL`, async () => {
    let now = Date.now();
    const kv = make(() => now);
    const pk = `test#${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    assert.equal(await kv.get(pk, 'a'), null);
    await kv.put(pk, 'a', { n: 1 });
    await kv.put(pk, 'b', { n: 2 }, 60);
    assert.deepEqual(await kv.get(pk, 'a'), { n: 1 });
    assert.deepEqual((await kv.list<{ n: number }>(pk)).map((i) => i.value.n).sort(), [1, 2]);
    now += 61_000;
    assert.equal(await kv.get(pk, 'b'), null, 'expired items are hidden');
    assert.deepEqual((await kv.list(pk)).map((i) => i.sk), ['a']);
    await kv.delete(pk, 'a');
    assert.equal(await kv.get(pk, 'a'), null);
  });

  test(`[${label}] putIfAbsent claims once; an expired item counts as absent`, async () => {
    let now = Date.now();
    const kv = make(() => now);
    const pk = `claim#${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    assert.equal(await kv.putIfAbsent(pk, 'x', { owner: 1 }), true);
    assert.equal(await kv.putIfAbsent(pk, 'x', { owner: 2 }), false);
    assert.deepEqual(await kv.get(pk, 'x'), { owner: 1 }, 'the first claim wins');
    assert.equal(await kv.putIfAbsent(pk, 'y', { owner: 1 }, 30), true);
    now += 31_000;
    assert.equal(await kv.putIfAbsent(pk, 'y', { owner: 2 }, 30), true, 'expired claim can be retaken');
    assert.deepEqual(await kv.get(pk, 'y'), { owner: 2 });
  });
}

suite('memory kv', (now) => createMemoryKv(now));
const endpoint = process.env.FESTIFLOW_DYNAMODB_ENDPOINT;
const table = process.env.FESTIFLOW_APP_TABLE;
if (endpoint && table) suite('dynamodb-local kv', (now) => createDynamoKv({ tableName: table, endpoint }, now));
else test('dynamodb-local kv', { skip: 'FESTIFLOW_DYNAMODB_ENDPOINT / FESTIFLOW_APP_TABLE not set' }, () => {});
