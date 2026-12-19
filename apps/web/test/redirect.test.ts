import { test } from 'node:test';
import assert from 'node:assert/strict';
import { afterAuth } from '../src/lib/redirect.ts';

test('next is kept only inside the signed-in role\'s app', () => {
  // The reported bug: visitor sign-in link carries next=/passes, user switches to organiser or vendor.
  assert.equal(afterAuth('organiser', '/passes'), '/organiser');
  assert.equal(afterAuth('vendor', '/passes'), '/vendor');
  assert.equal(afterAuth('visitor', '/passes'), '/passes');
  assert.equal(afterAuth('visitor', '/join/ev-1?stall=cocoa'), '/join/ev-1?stall=cocoa');
  assert.equal(afterAuth('visitor', '/organiser'), '/passes');
  assert.equal(afterAuth('organiser', '/organiser/events/ev-1?tab=codes'), '/organiser/events/ev-1?tab=codes');
  assert.equal(afterAuth('vendor', '/organiser'), '/vendor');
  assert.equal(afterAuth('organiser', '/organiserx'), '/organiser');
});

test('no next, or an off-site next, goes home', () => {
  assert.equal(afterAuth('organiser', null), '/organiser');
  assert.equal(afterAuth('visitor', '//evil.example/passes'), '/passes');
  assert.equal(afterAuth('vendor', 'https://evil.example/vendor'), '/vendor');
  assert.equal(afterAuth('vendor', '/\\evil.example'), '/vendor');
});
