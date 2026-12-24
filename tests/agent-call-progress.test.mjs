/**
 * What the caller of a long call hears while it runs
 * (`app/agent/bridge/call-progress.js`), and the one line a running job says
 * (`app/jobs/job-parts.js` `jobWords`).
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { AGAIN_AFTER_MS, LOOK_EVERY_MS, followCall } from '../assets/js/app/agent/bridge/call-progress.js';
import { jobLine, jobWords } from '../assets/js/app/jobs/job-parts.js';

/** A call followed on a clock of the test's: `look()` moves it on to the next look. */
function followed() {
  let at = 0;
  let due = null;
  const page = { jobs: [{ id: 'old', words: 'Saving a file: 10%' }], waits: null, held: false, told: [] };
  const stop = followCall({
    title: 'Find marker genes', work: () => page.jobs, waitsFor: () => page.waits, held: () => page.held,
    tell: message => page.told.push(message), now: () => at,
    timers: { setTimeout: (run, ms) => { due = { run, at: at + ms }; return due; }, clearTimeout: timer => { if (due === timer) due = null; } },
  });
  return Object.assign(page, {
    stop,
    look(times = 1) { for (let n = 0; n < times; n += 1) { at = due.at; due.run(); } },
    ended: () => due === null,
  });
}

test('a call says what it waits for, then what its own jobs say, each once; nothing while the person is asked, and nothing once it ended', () => {
  const page = followed();
  page.look();
  assert.deepEqual(page.told, [], 'the job of before the call is not its own');
  page.waits = 'Find marker genes waits for Compute a PCA';
  page.look(2);
  page.waits = null;
  page.jobs = [...page.jobs, { id: 'a', words: 'Marker genes: 10%' }, { id: 'b', words: 'Reading cells: Waiting' }];
  page.look(2);
  page.held = true;
  page.jobs = [{ id: 'a', words: 'Marker genes: 20%' }];
  page.look();
  page.held = false;
  page.look();
  assert.deepEqual(page.told, ['Find marker genes waits for Compute a PCA', 'Marker genes: 10%; Reading cells: Waiting', 'Marker genes: 20%']);
  page.stop();
  assert.equal(page.ended(), true);
});

test('a call without news says now and then that it goes on, and for how long', () => {
  const page = followed();
  const looks = AGAIN_AFTER_MS / LOOK_EVERY_MS;
  page.look(looks);
  assert.equal(page.told.length, 1);
  assert.ok(page.told[0].startsWith('Find marker genes ('));
  page.jobs = [{ id: 'a', words: 'Marker genes: Working…' }];
  page.look(1 + looks);
  assert.equal(page.told.length, 3);
  assert.equal(page.told[1], 'Marker genes: Working…');
  assert.ok(page.told[2].startsWith('Marker genes: Working… ('));
  page.stop();
});

test('a running job in one line: its step, how far it is, and why it stands still', () => {
  assert.equal(jobWords({ title: 'Marker genes' }), `Marker genes: ${jobLine({})}`);
  assert.equal(jobWords({ title: 'Marker genes', step: 'Reading genes' }), 'Marker genes: Reading genes');
  assert.equal(jobWords({ title: 'Marker genes', step: 'Reading genes', share: 34, notes: '20,000 genes' }), 'Marker genes: Reading genes, 34%');
  assert.equal(jobWords({ title: 'Reading cells', state: 'Waiting', notes: 'The host is limiting its readers' }),
    'Reading cells: Waiting, The host is limiting its readers');
});
