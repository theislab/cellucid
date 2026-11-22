/**
 * Prefetch on intent: an option kept under the pointer or active for the dwell
 * is loaded once, sweeping past options starts nothing, moving on cancels the
 * load in flight, and a failed prefetch stays silent (choosing the option
 * loads and reports it). The dwell is the subject, so it runs on the test's
 * virtual clock (`t.mock.timers`).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createIntentPrefetcher } from '../assets/js/app/utils/intent-prefetch.js';
import { settle } from './helpers/virtual-time.mjs';

test('only an option that stays intended is prefetched, and moving on cancels it', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const calls = [];
  const prefetcher = createIntentPrefetcher((key, signal) => {
    calls.push({ key, signal });
    return new Promise(() => {});
  }, 20);
  prefetcher.intend('a');
  prefetcher.intend('b');
  prefetcher.intend('b');
  t.mock.timers.tick(19);
  await settle();
  assert.deepEqual(calls, [], 'nothing before the dwell');
  t.mock.timers.tick(1);
  await settle();
  assert.deepEqual(calls.map(call => call.key), ['b']);
  assert.equal(prefetcher.current(), 'b');
  prefetcher.intend('c');
  assert.equal(calls[0].signal.aborted, true);
  t.mock.timers.tick(20);
  await settle();
  assert.deepEqual(calls.map(call => call.key), ['b', 'c']);
  prefetcher.cancel();
  assert.equal(calls[1].signal.aborted, true);
  assert.equal(prefetcher.current(), undefined);
});

test('a failing prefetch raises nothing', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let failed = false;
  const prefetcher = createIntentPrefetcher(async () => { failed = true; throw new Error('offline'); }, 5);
  let unhandled = null;
  const onUnhandled = reason => { unhandled = reason; };
  process.on('unhandledRejection', onUnhandled);
  try {
    prefetcher.intend('x');
    t.mock.timers.tick(5);
    // Idle: the prefetch has run and failed, and a rejection nobody handles is reported by now.
    await settle();
    assert.equal(failed, true, 'the prefetch ran and failed');
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
  assert.equal(unhandled, null);
});
