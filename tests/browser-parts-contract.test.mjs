/**
 * How the browser suite is dealt out to CI's parts (`--shard=k/n` of
 * `scripts/run-browser-shard-bounded.mjs`): every spec file in exactly one
 * part, the parts about as long as each other by the seconds the files were
 * measured to take (`scripts/lib/browser-parts.mjs`), and none with more than
 * one hosted machine can hold.
 *
 * The seconds here are made up. The recorded ones
 * (`scripts/browser-spec-seconds.json`) change with every refresh, and a new
 * spec has none until the next, so nothing here depends on them. That the
 * workflow runs enough parts for the specs of the tree, whatever they weigh,
 * is held by `browser-listings-contract.test.mjs`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { dealFiles, secondsOn } from '../scripts/lib/browser-parts.mjs';
import {
  MAX_BROWSER_PROCESSES_PER_SHARD,
  MAX_FILES_PER_BROWSER_PROCESS,
  MAX_TESTS_PER_BROWSER_PROCESS,
  planBrowserParts,
} from '../scripts/run-browser-shard-bounded.mjs';

const everything = () => true;
const named = count => Array.from({ length: count }, (_, at) => ({ file: `spec-${String(at).padStart(3, '0')}` }));
const spec = (file, more = {}) => ({ file, hostTerminal: false, intensive: false, tests: 1, ...more });

test('every file is in one part, in the order it was listed, and no part is longer than the mean by a whole file', () => {
  const files = named(200);
  // From a second to five minutes, many short and few long, as spec files are.
  const secondsOf = file => 1 + Math.round(300 * ((Number(file.slice(5)) * 37 % 200) / 200) ** 4);
  const longest = Math.max(...files.map(({ file }) => secondsOf(file)));
  for (const count of [1, 2, 7, 17]) {
    const parts = dealFiles(files, count, secondsOf, everything);
    assert.equal(parts.length, count);
    assert.deepEqual(parts.flatMap(part => part.files).sort((a, b) => (a.file < b.file ? -1 : 1)), files);
    for (const part of parts) {
      assert.deepEqual(part.files, files.filter(file => part.files.includes(file)));
      assert.equal(part.seconds, part.files.reduce((sum, { file }) => sum + secondsOf(file), 0));
    }
    const mean = parts.reduce((sum, part) => sum + part.seconds, 0) / count;
    assert.ok(Math.max(...parts.map(part => part.seconds)) < mean + longest);
  }
});

test('the seconds are those of the system, engine and set that runs the file; a file never measured there weighs the median', () => {
  const measured = {
    cells: ['Linux chromium', 'macOS firefox', 'Windows firefox', 'Linux chromium packages'],
    seconds: { a: [10, 100, null], b: [20, 900, null, 400], c: [60, null, null], skipped: [0, 0, null, 80] },
  };
  const onLinux = secondsOn('Linux', 'chromium', '', measured);
  assert.deepEqual(['a', 'b', 'c', 'new'].map(onLinux), [10, 20, 60, 15]);
  const onMac = secondsOn('macOS', 'firefox', 'mac-night', measured);
  assert.deepEqual(['a', 'b', 'c', 'new'].map(onMac), [100, 900, 100, 100]);
  // Where the real packages are, a spec that needs them does not skip.
  assert.deepEqual(['b', 'skipped', 'a'].map(secondsOn('Linux', 'chromium', 'packages', measured)), [400, 80, 240]);
  // A file that took no time still has to be opened: it cannot be dealt out for nothing.
  assert.ok(onLinux('skipped') > 0);
  // An engine or a system nothing was measured on: every file weighs the same.
  for (const nowhere of [secondsOn('Windows', 'firefox', '', measured), secondsOn('Windows', 'webkit', '', measured)]) {
    assert.ok(nowhere('a') > 0);
    assert.equal(nowhere('a'), nowhere('new'));
  }
});

test('a part holds no more than its machine\'s browser processes do, however short its files are', () => {
  const perPart = MAX_FILES_PER_BROWSER_PROCESS * (MAX_BROWSER_PROCESSES_PER_SHARD - 1);
  // One long file, and more short ones than a part may hold: by time alone they would all be in the other part.
  const inventory = [spec('long'), ...named(perPart + 5).map(({ file }) => spec(file))];
  const secondsOf = file => (file === 'long' ? 10_000 : 1);
  const run = { project: 'chromium', environment: { RUNNER_OS: 'Linux' }, secondsOf };
  const parts = planBrowserParts(inventory, { ...run, count: 2 });
  assert.equal(parts.reduce((sum, part) => sum + part.inventory.length, 0), inventory.length);
  for (const part of parts) {
    assert.ok(part.inventory.length <= perPart);
    assert.deepEqual(part.batches.flatMap(batch => batch.files), part.inventory.map(item => item.file));
    for (const batch of part.batches) assert.ok(batch.files.length <= MAX_FILES_PER_BROWSER_PROCESS && batch.testCount <= MAX_TESTS_PER_BROWSER_PROCESS);
  }
  assert.throws(() => planBrowserParts(inventory, { ...run, count: 1 }), { code: 'parts-too-few' });
  // A file no process can hold is the file's own fault, not the count's.
  assert.throws(() => planBrowserParts([spec('huge', { tests: MAX_TESTS_PER_BROWSER_PROCESS + 1 })], { ...run, count: 9 }), { code: 'shard-file-too-many-tests' });
});

test('files that wear a machine\'s GPU service out are a part apart where they do, whatever they weigh', () => {
  const wearing = { hostTerminal: true, intensive: true };
  const inventory = [spec('first', wearing), spec('second', wearing), spec('long')];
  const secondsOf = file => (file === 'long' ? 100 : 1);
  const holding = os => planBrowserParts(inventory, { project: 'firefox', count: 2, environment: { RUNNER_OS: os }, secondsOf })
    .map(part => part.inventory.map(item => item.file));
  assert.deepEqual(holding('macOS'), [['second', 'long'], ['first']].map(files => inventory.map(item => item.file).filter(file => files.includes(file))));
  assert.deepEqual(holding('Linux'), [['long'], ['first', 'second']]);
});
