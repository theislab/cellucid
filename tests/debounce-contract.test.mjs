/**
 * The one debounce (`utils/debounce.js`): a debounce written by hand
 * (`clearTimeout(t); t = setTimeout(...)`) has its own idea of cancel and
 * flush. `tests/one-implementation-contract.test.mjs` finds a new
 * copy. And the one coalescing timer (`utils/at-most-every.js`), for what
 * changes without a pause.
 *
 * Its wait is the subject, so the timers run on the test's virtual clock
 * (`t.mock.timers`): each case moves time itself, and a run lands at the
 * millisecond the debounce named however busy the machine is.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { atMostEvery } from '../assets/js/utils/at-most-every.js';
import { debounce } from '../assets/js/utils/debounce.js';

test('runs once the calls stop, with the last call\'s arguments', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const runs = [];
  const settle = debounce((...args) => runs.push(args), 20);
  settle(1);
  settle(2, 'b');
  assert.equal(settle.pending, true);
  t.mock.timers.tick(5);
  settle(3, 'c');
  t.mock.timers.tick(19);
  assert.deepEqual(runs, [], 'each call pushes the run back');
  t.mock.timers.tick(1);
  assert.deepEqual(runs, [[3, 'c']]);
  assert.equal(settle.pending, false);
});

test('cancel drops the run waiting; flush runs it now; both say whether one was waiting', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const runs = [];
  const settle = debounce(value => runs.push(value), 15);
  assert.equal(settle.cancel(), false);
  assert.equal(settle.flush(), false);
  settle('dropped');
  assert.equal(settle.cancel(), true);
  settle('now');
  assert.equal(settle.flush(), true);
  assert.deepEqual(runs, ['now']);
  t.mock.timers.tick(30);
  assert.deepEqual(runs, ['now'], 'a flushed run does not run again');
});

test('the wait may be a function of the call (a wait the caller measures or names)', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const runs = [];
  const settle = debounce((label, _waitMs) => runs.push(label), (_label, waitMs) => waitMs);
  settle('long', 200);
  settle('short', 5);
  t.mock.timers.tick(4);
  assert.deepEqual(runs, [], 'the last call\'s wait, not the first\'s');
  t.mock.timers.tick(1);
  assert.deepEqual(runs, ['short']);
  t.mock.timers.tick(200);
  assert.deepEqual(runs, ['short']);
});

test('a run may schedule the next one', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const runs = [];
  const settle = debounce(n => {
    runs.push(n);
    if (n < 3) settle(n + 1);
  }, 1);
  settle(1);
  for (let ms = 0; ms < 3; ms++) t.mock.timers.tick(1);
  assert.deepEqual(runs, [1, 2, 3]);
  assert.equal(settle.pending, false);
});

test('refuses what is not a function or a wait', () => {
  assert.throws(() => debounce(null, 10), TypeError);
  assert.throws(() => debounce(() => {}, -1), TypeError);
  assert.throws(() => debounce(() => {}, Number.NaN), TypeError);
  assert.throws(() => debounce(() => {}, Infinity), TypeError);
});

test('a canceled or replaced timer\'s callback, called after all, runs nothing', () => {
  const callbacks = [];
  const prior = { set: globalThis.setTimeout, clear: globalThis.clearTimeout };
  globalThis.setTimeout = callback => callbacks.push(callback);
  globalThis.clearTimeout = () => {};
  try {
    const runs = [];
    const settle = debounce(value => runs.push(value), 10);
    settle('first');
    settle('second');
    settle.cancel();
    for (const callback of callbacks) callback();
    assert.deepEqual(runs, []);
    settle('third');
    callbacks.at(0)();
    callbacks.at(-1)();
    assert.deepEqual(runs, ['third']);
  } finally {
    globalThis.setTimeout = prior.set;
    globalThis.clearTimeout = prior.clear;
  }
});

test('asked without a pause, it runs soon after the first ask, then once an interval, and once after the last', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = 5000;
  t.mock.method(performance, 'now', () => now);
  const pass = ms => { now += ms; t.mock.timers.tick(ms); };
  const runs = [];
  let changes = 0;
  const tell = atMostEvery(() => runs.push(changes), 100);
  for (let at = 0; at < 350; at += 1) {
    changes += 1;
    tell();
    assert.equal(at > 0 || runs.length === 0, true, 'never within the ask');
    pass(1);
  }
  assert.deepEqual(runs, [1, 101, 201, 301], 'a debounce would not have run yet');
  pass(100);
  assert.deepEqual(runs.at(-1), 350, 'the last change is told');
  pass(1000);
  assert.equal(runs.length, 5, 'and nothing after it');
  // Told before a word that must not arrive ahead of it, or dropped.
  assert.equal(tell.flush(), false);
  changes = 400;
  tell();
  assert.equal(tell.flush(), true);
  assert.equal(runs.at(-1), 400);
  tell();
  assert.equal(tell.cancel(), true);
  pass(1000);
  assert.equal(runs.length, 6);
  // A clock that reads less than at the last run makes no wait longer than the interval.
  now = 0;
  tell();
  pass(100);
  assert.equal(runs.length, 7);
});
