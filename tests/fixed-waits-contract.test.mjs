/**
 * Tests wait for the state they name, never for a fixed time.
 *
 * A test that pauses a set time for work it cannot see (a redraw, a read, a
 * notification, a toggle event, a worker's answer) passes where that work is
 * quick and fails where it is not: a hosted runner draws a frame of software
 * GL in seconds, and a loaded machine runs a contract test's promises late.
 * Such a test fails from run to run and teaches nothing but to re-run it,
 * which slows every change and every upgrade. So a test waits for what
 * proves the work happened: in a browser spec a locator's state,
 * `expect.poll` on the state the product publishes, an event or a promise
 * the product exposes; in a contract test the event or promise the code
 * gives, the state it changes asked again (`helpers/until.mjs`), or the
 * process gone idle (`helpers/virtual-time.mjs` `settle`). Where a test
 * checks that something does *not* happen, it first waits for what ends the
 * work that could do it, then asserts. Where time itself is the subject of
 * a contract test (a debounce, a grace, a link's round trip, a measured
 * rate), it runs on a virtual clock (`virtualTime()`, `onTimers`, `onClock`,
 * or the runner's `t.mock.timers`), so the time is what the test sets.
 *
 * `findFixedWaits` (`tests/helpers/fixed-waits.mjs`) finds every
 * `page.waitForTimeout(…)` and every promise a timer resolves under
 * `tests/` (contract tests, browser specs, their helpers, and the page code
 * specs carry). Each one must be listed below, by file and source line:
 *
 * - `ALLOWED_FIXED_WAITS`, with its kind and the reason, when its length is
 *   not standing in for a state:
 *   - `time`: time is the subject and no virtual clock can carry it (an
 *     observation window that proves nothing is drawn, a debounce or
 *     auto-hide countdown in a page, a press held past a threshold, a
 *     simulated slow link, a page timer ordered after the product's own by
 *     its deadline, a child process whose own timing is what is tested);
 *   - `poll`: the interval of a loop that asks the product's state again
 *     until it holds and fails at its deadline, so the interval sets only
 *     how soon the loop notices, never what it concludes;
 *   - `deadline`: a bound on waiting for an event, whose expiry fails the
 *     test.
 * - `PENDING_RACE_FIXES`, with the fix, while a race-covering sleep awaits
 *   its replacement by a wait on the product's state. This list only
 *   shrinks: a new sleep is never added to it, and the `todo` test below
 *   reports it until it is empty.
 *
 * No test gives up on a condition after a number of turns of the event loop
 * (`findCountedWaits`): `helpers/until.mjs` waits for it. The loops that run
 * a page's own tasks, whose number says that they go on for ever, are listed
 * (`RUNS_TASKS`).
 *
 * No contract test has a time limit of its own (`findTestLimits`,
 * `tests/helpers/test-limits.mjs`): one of five seconds, meant for a promise
 * nobody settles, fails a test whose machine stood still for five. Such a
 * promise is found without it: the runner stops a file that finishes no test
 * and names the last one it finished (`scripts/test-stall.mjs`).
 *
 * A test that shows that nothing holds a thing asks the collector until it
 * is gone (`helpers/collect-garbage.mjs` `letGo`): V8's own work holds things
 * for a while.
 *
 * A core contract file (`scripts/test-suites.mjs`) waits on no real timer
 * at all: none of its waits may be listed.
 *
 * A wait the scan does not count: a timer of no delay (a turn of the event
 * loop, an ordering step) and, outside the contract tests, a timer that rejects
 * (a deadline that fails).
 * `npm run test:browser:repeat` runs specs many times in every engine to
 * show a race before CI does (`scripts/run-browser-specs-repeat.mjs`).
 */

import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { relativePath } from '../scripts/lib/relative-path.mjs';
import { coreTestFiles } from '../scripts/test-suites.mjs';
import { findCountedWaits, findFixedWaits } from './helpers/fixed-waits.mjs';
import { findTestLimits } from './helpers/test-limits.mjs';

const REPOSITORY_ROOT = fileURLToPath(new URL('../', import.meta.url));
const TESTS = path.join(REPOSITORY_ROOT, 'tests');
// Data, not tests; and this file, whose cases quote the forms the scan finds.
const NOT_SCANNED = new Set([path.join(TESTS, 'fixtures'), fileURLToPath(import.meta.url)]);
const KINDS = new Set(['time', 'poll', 'deadline']);

/**
 * Fixed waits whose length is the point. `source` is the trimmed line the
 * wait starts on; `count` is how many waits in the file have that line.
 */
const ALLOWED_FIXED_WAITS = Object.freeze([
  {
    file: 'tests/browser/host-pace.spec.mjs',
    source: 'await new Promise(resolve => setTimeout(resolve, 1000));',
    count: 1,
    kind: 'time',
    reason: 'The routed host fails a request as late as a host across a network answers anything: one that failed at once is a request lost on this side of the link (`hosts.js` `lostOnThisSide`), which teaches no pace, so how late it fails is what the case is about.',
  },
  {
    file: 'tests/browser/helpers/control-walk.mjs',
    source: 'new Promise(resolve => { bound = setTimeout(() => resolve(null), quiet); }),',
    count: 1,
    kind: 'time',
    reason: 'A walk that has already stalled reads the page once to say whether the page itself stood still; the read is given as long as the stall lasted, so a page that never answers cannot hold back the report of the stall.',
  },
  {
    file: 'tests/browser/analysis-no-long-tasks.spec.mjs',
    source: 'const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));',
    count: 1,
    kind: 'time',
    reason: 'The unattached page\'s `sleep` is the 50 ms interval of `until`, which throws at its deadline, and the quiet window over which no draw call may be made (as `sceneQuietness` counts them).',
  },
  {
    file: 'tests/browser/cell-info.spec.mjs',
    source: 'await page.waitForTimeout(100);',
    count: 1,
    kind: 'time',
    reason: 'A release more than 50 ms after the last move hands the camera no inertia; the pause is that input.',
  },
  {
    file: 'tests/browser/cell-info.spec.mjs',
    source: 'milliseconds => new Promise(resolve => setTimeout(() => requestAnimationFrame(() => resolve()), milliseconds)),',
    count: 1,
    kind: 'time',
    reason: '`outlastCardTimer`: a page timer of the card\'s own delay (its rest, a held press), armed after the card\'s, runs after it by deadline order however late a runner fires timers; the frame after it follows the lookup the card\'s timer asked for.',
  },
  {
    file: 'tests/browser/community-annotation-startup-lifecycle.spec.mjs',
    source: 'await page.waitForTimeout(3_000);',
    count: 1,
    kind: 'time',
    reason: 'No role check on a timer of its own (the transport\'s retries are the one policy): the absence of requests past the host\'s named reset is the subject.',
  },
  {
    file: 'tests/browser/community-annotation-startup-lifecycle.spec.mjs',
    source: 'await page.waitForTimeout(400);',
    count: 1,
    kind: 'time',
    reason: 'A role check asked for during a held Pull must not run beside it: after its continuations settle, a window in which a request it wrongly issued would have reached the route.',
  },
  {
    file: 'tests/browser/select-bar.spec.mjs',
    source: 'await page.waitForTimeout(800);',
    count: 1,
    kind: 'time',
    reason: '`nextPress`: past the double-tap time (Chromium counts taps 400 ms apart, a desktop double click 500 ms), so a tap on what took a primary button\'s place is a new press, not the double tap `press-guard.js` drops: time is the subject.',
  },
  {
    file: 'tests/browser/data-source-failure-modes.spec.mjs',
    source: 'await page.waitForTimeout(3_000);',
    count: 1,
    kind: 'time',
    reason: 'No background retry behind a shown notice: the absence of requests over a window is the subject.',
  },
  {
    file: 'tests/browser/compute-gestures.spec.mjs',
    source: 'await new Promise(resolve => setTimeout(resolve, 500));',
    count: 1,
    kind: 'time',
    reason: 'A slow read (the field the Scrub\'s let-go recolors by, half a second late) is the subject: the history\'s idle, asked as the slider is let go, must wait for the step that read precedes.',
  },
  {
    file: 'tests/browser/compute-rows.spec.mjs',
    source: 'await new Promise(resolve => setTimeout(resolve, 2 * PRICE_AFTER_MS));',
    count: 1,
    kind: 'time',
    reason: 'A page timer ordered after the product\'s own by its deadline: a row\'s price waits `PRICE_AFTER_MS` for its form to rest, so a price a gone drawing armed when its run ended is due before this timer, and the walk then waits for no price to be out before it runs the next method.',
  },
  {
    file: 'tests/browser/gene-sample.spec.mjs',
    source: 'await new Promise(resolve => setTimeout(resolve, Math.max(0, at - performance.now())));',
    count: 1,
    kind: 'time',
    reason: 'A simulated link of set latency and bandwidth.',
  },
  {
    file: 'tests/browser/helpers/frame-scheduling.mjs',
    source: 'await new Promise(resolve => setTimeout(resolve, duration));',
    count: 1,
    kind: 'time',
    reason: '`countDrawsDuring` counts draw calls over an observation window; `sceneQuietness` uses it only once the frame loop reports itself settled.',
  },
  {
    file: 'tests/browser/helpers/stood-still.mjs',
    source: 'const aMoment = () => new Promise(resolve => { setTimeout(resolve, BETWEEN_LOOKS_MS); });',
    count: 1,
    kind: 'time',
    reason: 'What each process of the browser used of a processor between two looks a second apart is what is said.',
  },
  {
    file: 'tests/browser/helpers/unattached-webkit.mjs',
    source: 'timer = setTimeout(() => resolve(`reported nothing within ${timeoutMs} ms`), timeoutMs);',
    count: 1,
    kind: 'deadline',
    reason: 'Bounds the wait for the unattached WebKit page\'s report; its expiry is a failure that names the timeout.',
  },
  {
    file: 'tests/browser/idle-frame-scheduling.spec.mjs',
    source: 'await page.waitForTimeout(250);',
    count: 6,
    kind: 'time',
    reason: 'An observation window after page-wide input in which the viewer must issue no draw call.',
  },
  {
    file: 'tests/browser/held-machine.spec.mjs',
    source: 'if (lateMs > 0) await new Promise(resolve => setTimeout(resolve, lateMs));',
    count: 1,
    kind: 'time',
    reason: 'A host answering late (each answer 370 ms late, as a loaded runner answers itself) is the subject: no plan may follow it.',
  },
  {
    file: 'tests/browser/kept-parts.spec.mjs',
    source: 'await new Promise(resolve => setTimeout(resolve, 1000));',
    count: 1,
    kind: 'time',
    reason: 'A slow host (each answer a second late) is the subject.',
  },
  {
    file: 'tests/browser/notebook-widget-jupyterlab.spec.mjs',
    source: 'await new Promise(resolve => setTimeout(resolve, 250));',
    count: 1,
    kind: 'poll',
    reason: 'The interval between probes of the JupyterLab server the spec starts, which throws at its 90 s deadline.',
  },
  {
    file: 'tests/browser/reduced-motion-camera-path.spec.mjs',
    source: 'await page.waitForTimeout(SAMPLE_INTERVAL_MS);',
    count: 2,
    kind: 'time',
    reason: 'Samples the canvas over a window of wall-clock time to prove reduced motion keeps every sample identical.',
  },
  {
    file: 'tests/browser/renderer-smoke.spec.mjs',
    source: 'await new Promise(resolve => setTimeout(resolve, 40));',
    count: 1,
    kind: 'time',
    reason: 'Procedural smoke time advances with the clock while it animates; the pause is that time.',
  },
  {
    file: 'tests/browser/session-restore-gene-sample.spec.mjs',
    source: 'await new Promise(resolve => setTimeout(resolve, Math.max(0, at - performance.now())));',
    count: 1,
    kind: 'time',
    reason: 'A simulated link of set latency and bandwidth.',
  },
  {
    file: 'tests/browser/studio-background.spec.mjs',
    source: 'await page.waitForTimeout(100);',
    count: 1,
    kind: 'time',
    reason: 'A short press fires the shot; the press length is the input.',
  },
  {
    file: 'tests/browser/style-gate.spec.mjs',
    source: 'await new Promise(resolve => setTimeout(resolve, HELD_MS));',
    count: 1,
    kind: 'time',
    reason: 'A slow link (the stylesheet 2.5 s behind the document) is the subject: nothing of the page may be parsed or started before it arrives.',
  },
  {
    file: 'tests/browser/ui-keyboard-lifecycle.spec.mjs',
    source: 'milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)),',
    count: 1,
    kind: 'time',
    reason: '`outlastPageTimers`: a page timer of the product\'s delay, armed after the product\'s own, runs after it by deadline order however late a runner fires timers.',
  },
  {
    file: 'tests/helpers/until.mjs',
    source: 'await new Promise(resolve => setTimeout(resolve, 1));',
    count: 1,
    kind: 'poll',
    reason: '`until` asks its condition again a millisecond later and fails at its bound; the timer also keeps the event loop alive while a message on an unreferenced port is on its way.',
  },
  {
    file: 'tests/formats-decode-pool.test.mjs',
    source: 'await new Promise(resolve => setTimeout(resolve, EXPLORE_AFTER_IDLE_MS));',
    count: 1,
    kind: 'time',
    reason: 'The pool measures its decoders again only after a second with no read, timed by `performance.now` and its own timer, which take no clock of the test\'s: a second passing with no measuring message is the subject. Its own timer is armed first, so it runs first by deadline order.',
  },
  {
    file: 'tests/numerics-neighbors.test.mjs',
    source: 'for (let waited = 0; waited < 5000 && names.some(name => !%IsTurboFanFunction(kernels[name])); waited += 10) await new Promise(done => setTimeout(done, 10));',
    count: 1,
    kind: 'poll',
    reason: 'A child run with V8\'s natives asks again every 10 ms whether each kernel is optimised, which V8 does on threads of its own, and stops at 5 s; the case then fails naming the kernels left unoptimised.',
  },
  {
    file: 'tests/web-test-runner-contract.test.mjs',
    source: "slow: `import test from 'node:test';\\nfor (let i = 0; i < 6; i++) test(\\`step \\${i}\\`, () => new Promise(resolve => setTimeout(resolve, ${stepMs})));\\n`,",
    count: 1,
    kind: 'time',
    reason: 'A test file the runner runs in a thread and in a process of its own, whose slow steps are the subject: the runner must wait for a file that finishes tests slowly.',
  },
  {
    file: 'tests/web-test-runner-contract.test.mjs',
    source: "'late-error': \"import test from 'node:test';\\ntest('ends, then throws', () => { setTimeout(() => { throw new Error('after the test'); }, 10); });\\ntest('outlives the throw', () => new Promise(resolve => setTimeout(resolve, 100)));\\n\",",
    count: 1,
    kind: 'time',
    reason: 'A test file the runner runs in a thread and in a process of its own: a test outlives an error thrown after the one before it ended, which the runner must count as a failure.',
  },
  {
    file: 'tests/web-test-runner-contract.test.mjs',
    source: "'import-error': \"import test from 'node:test';\\ntest('registered first', () => {});\\nawait new Promise(resolve => setTimeout(resolve, 10));\\nthrow new Error('at import');\\n\",",
    count: 1,
    kind: 'time',
    reason: 'A test file the runner runs in a thread and in a process of its own, which throws at import once a test is registered: the runner must count it as a failure.',
  },
]);

/**
 * Race-covering sleeps waiting for a wait on the product's state. Only
 * removed from, never added to; the `todo` test reports it while it holds
 * anything.
 */
const PENDING_RACE_FIXES = Object.freeze([
]);

async function testFiles(directory = TESTS) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const location = path.join(directory, entry.name);
    if (NOT_SCANNED.has(location)) continue;
    if (entry.isDirectory()) files.push(...await testFiles(location));
    else if (entry.isFile() && entry.name.endsWith('.mjs')) files.push(location);
  }
  return files.sort();
}

/** Every fixed wait under `tests/`, grouped by file and source line (scanned once for the file's cases). */
let scanned = null;
function fixedWaitGroups() {
  scanned ??= scanFixedWaits();
  return scanned;
}

async function scanFixedWaits() {
  const groups = new Map();
  for (const location of await testFiles()) {
    const file = relativePath(REPOSITORY_ROOT, location);
    for (const wait of findFixedWaits(await readFile(location, 'utf8'))) {
      const key = `${file}\n${wait.source}`;
      const group = groups.get(key) ?? { file, source: wait.source, lines: [] };
      group.lines.push(wait.line);
      groups.set(key, group);
    }
  }
  return groups;
}

const listed = [...ALLOWED_FIXED_WAITS, ...PENDING_RACE_FIXES];
const keyOf = entry => `${entry.file}\n${entry.source}`;

test('every fixed wait in a test is listed with its reason or its pending fix', async () => {
  const groups = await fixedWaitGroups();
  const entries = new Map(listed.map(entry => [keyOf(entry), entry]));
  const unlisted = [];
  for (const [key, group] of groups) {
    const entry = entries.get(key);
    if (entry === undefined || entry.count < group.lines.length) {
      unlisted.push(`${group.lines.map(line => `${group.file}:${line}`).join(', ')}: ${group.source}`);
    }
  }
  assert.deepEqual(
    unlisted,
    [],
    'A test waits a fixed time. Wait for the state instead (a locator, `expect.poll` ' +
      'on what the page publishes, an event, a promise, `until`, the process idle); ' +
      'where time is the subject of a contract test, run it on a virtual clock; ' +
      'list it in ALLOWED_FIXED_WAITS only when no virtual clock can carry it.',
  );
});

test('a core contract file waits on no real timer', async () => {
  const waiting = [];
  for (const location of coreTestFiles()) {
    const file = relativePath(REPOSITORY_ROOT, location);
    for (const wait of findFixedWaits(await readFile(location, 'utf8'))) waiting.push(`${file}:${wait.line}: ${wait.source}`);
  }
  assert.deepEqual(waiting, [], 'The core tier holds no file that waits on a real timer (`scripts/test-suites.mjs`): wait for the event, or run the time on a virtual clock.');
});

/** The files whose counted turns run the tasks they count, on a clock of the test's: the bound finds tasks that never end. */
const RUNS_TASKS = Object.freeze(['tests/helpers/viewer-in-node.mjs']);

test('no test gives up on a condition after a number of turns of the event loop', async () => {
  const counted = [];
  const running = new Set();
  for (const location of await testFiles()) {
    const file = relativePath(REPOSITORY_ROOT, location);
    for (const wait of findCountedWaits(await readFile(location, 'utf8'))) {
      if (RUNS_TASKS.includes(file)) running.add(file);
      else counted.push(`${file}:${wait.line}: ${wait.source}`);
    }
  }
  assert.deepEqual(counted, [], 'How many turns pass while a thread hashes or reads depends on the machine: wait with `until`.');
  assert.deepEqual([...running], RUNS_TASKS, 'every listed file still runs a page\'s tasks');
});

test('no contract test has a time limit of its own', async () => {
  const limited = [];
  for (const location of await testFiles()) {
    if (path.dirname(location) !== TESTS) continue;
    const source = await readFile(location, 'utf8');
    if (!/\btimeout\b|setTimeout/.test(source)) continue;
    for (const [line, text] of findTestLimits(source)) limited.push(`${relativePath(REPOSITORY_ROOT, location)}:${line}: ${text}`);
  }
  assert.deepEqual(limited, [], 'Leave the time to the runner: it stops a file that finishes no test.');
});

test('a test asks the collector through the one helper, which asks until a thing is gone', async () => {
  const own = [];
  for (const location of await testFiles()) {
    const file = relativePath(REPOSITORY_ROOT, location);
    if (/setFlagsFromString\([^)]*expose[-_]gc/.test(await readFile(location, 'utf8'))) own.push(file);
  }
  assert.deepEqual(own, ['tests/helpers/collect-garbage.mjs'], 'One look after one collection fails now and then: a compile of V8\'s beside the thread holds what it saw. Ask with `letGo` (`helpers/collect-garbage.mjs`).');
});

test('every listed fixed wait is still in its file, as many times as listed', async () => {
  const groups = await fixedWaitGroups();
  const stale = listed
    .filter(entry => groups.get(keyOf(entry))?.lines.length !== entry.count)
    .map(entry => `${entry.file}: ${entry.source} (listed ${entry.count}, found ${groups.get(keyOf(entry))?.lines.length ?? 0})`);
  assert.deepEqual(stale, [], 'Update or remove the entries of waits that changed or went away.');
});

test('each listed wait is listed once, with a kind and a reason or a fix', () => {
  const keys = listed.map(keyOf);
  assert.equal(new Set(keys).size, keys.length, 'A wait is listed twice.');
  for (const entry of listed) {
    assert.ok(Number.isSafeInteger(entry.count) && entry.count > 0, `${entry.file}: count`);
    assert.ok(entry.source.length > 0, `${entry.file}: source`);
  }
  for (const entry of ALLOWED_FIXED_WAITS) {
    assert.ok(KINDS.has(entry.kind), `${entry.file}: kind ${entry.kind}`);
    assert.ok(entry.reason.trim().length > 0, `${entry.file}: reason`);
  }
  for (const entry of PENDING_RACE_FIXES) {
    assert.ok(entry.fix.trim().length > 0, `${entry.file}: fix`);
  }
});

test(
  'no race-covering sleep is pending a fix',
  { todo: PENDING_RACE_FIXES.length > 0 && `${PENDING_RACE_FIXES.length} sleeps await a wait on the product's state` },
  () => {
    assert.equal(
      PENDING_RACE_FIXES.length,
      0,
      'Replace each pending sleep with a wait on the product\'s state, then remove its entry.',
    );
  },
);

test('the scan finds every form of fixed wait and nothing else', () => {
  const found = source => findFixedWaits(source).map(wait => wait.line);
  assert.deepEqual(found('await page.waitForTimeout(500);'), [1]);
  assert.deepEqual(found('await frame.waitForTimeout(\n  delay,\n);'), [1]);
  assert.deepEqual(found('await new Promise(resolve => setTimeout(resolve, 300));'), [1]);
  assert.deepEqual(found('await new Promise(r => window.setTimeout(r, 300));'), [1]);
  assert.deepEqual(found('await new Promise((done, fail) => setTimeout(() => done(1), 300));'), [1]);
  assert.deepEqual(found('await new Promise(function (resolve) { setTimeout(resolve, 300); });'), [1]);
  // A sleep helper the page code of a template literal defines.
  assert.deepEqual(found('const page = `\nconst sleep = ms => new Promise(resolve => setTimeout(resolve, ms));\n`;'), [2]);
  // A timer that resolves the promise it sits in, over several lines.
  assert.deepEqual(found('new Promise(resolve => {\n  const timer = setTimeout(() => {\n    resolve(true);\n  }, 3000);\n});'), [2]);
  // A turn of the event loop, not a length of time.
  assert.deepEqual(found('await new Promise(resolve => setTimeout(resolve, 0));'), []);
  assert.deepEqual(found('await new Promise(resolve => setTimeout(resolve));'), []);
  assert.deepEqual(found('new Promise(resolve => setTimeout(() => requestAnimationFrame(resolve), 0));'), []);
  // A deadline that fails the wait, the test budget, a replaced page timer,
  // and a timer that runs the page's own code.
  assert.deepEqual(found('new Promise((resolve, reject) => { setTimeout(() => reject(new Error(\'late\')), 5000); });'), []);
  assert.deepEqual(found('test.setTimeout(240_000);'), []);
  assert.deepEqual(found('window.setTimeout = (handler, ms) => realSetTimeout(handler, ms);'), []);
  assert.deepEqual(found('setTimeout(() => title.focus(), blurAfterMs);'), []);
  // Comment lines are not code.
  assert.deepEqual(found('// await page.waitForTimeout(500);\n/*\n * page.waitForTimeout(1)\n */'), []);
});

test('the scan finds a condition asked a number of turns, and not turns that ask nothing', () => {
  const found = source => findCountedWaits(source).map(wait => wait.line);
  const turn = 'await new Promise(resolve => setImmediate(resolve));';
  assert.deepEqual(found(`for (let i = 0; i < 200; i++) {\n  if (done()) return;\n  ${turn}\n}`), [1]);
  assert.deepEqual(found('for (let i = 0; i < 1_000; i++) {\n  if (done()) break;\n  await new Promise(resolve => setTimeout(resolve, 0));\n}'), [1]);
  assert.deepEqual(found(`for (let i = 0; i < 20 && !done(); i++) ${turn}`), [1]);
  assert.deepEqual(found(`for (let i = 0; !done(); i++) {\n  assert.ok(i < 1000, 'done');\n  ${turn}\n}`), [1]);
  // A turn under a name of the file's.
  for (const named of ['async function next() {\n  await new Promise(resolve => setImmediate(resolve));\n}', 'const next = () => new Promise(resolve => setTimeout(resolve, 0));']) {
    const loop = `${named}\nfor (let i = 0; i < 50; i++) {\n  if (done()) return;\n  await next();\n}`;
    assert.deepEqual(found(loop), [named.split('\n').length + 1], named);
    assert.deepEqual(found(`${named}\nfor (let i = 0; i < 5; i++) await next();`), []);
  }
  assert.deepEqual(found(`for (let i = 0; i < 5; i++) ${turn}`), [], 'what is queued runs');
  assert.deepEqual(found(`while (!done()) ${turn}`), [], 'no number: the runner\'s own bound ends it');
  assert.deepEqual(found(`for (let i = 0; i < cells.length; i++) {\n  if (stopped) return;\n  ${turn}\n}`), []);
});

test('the scan finds the limit a test gives itself, wherever it is written, and no other timeout', () => {
  const found = source => findTestLimits(source);
  assert.deepEqual(found("test('a', { timeout: 5000 }, async () => {});"), [[1, 'timeout: 5000']]);
  assert.deepEqual(found("test.skip('a', { timeout }, () => {});\nt.test('b', { 'timeout': 1 }, () => {});"), [[1, 'timeout'], [2, "'timeout': 1"]]);
  assert.deepEqual(found("before(() => {}, { timeout: 1 });\nt.after(() => {}, { timeout: 2 });"), [[1, 'timeout: 1'], [2, 'timeout: 2']]);
  // Kept in a constant, spread, or frozen: said where it is written, once.
  assert.deepEqual(found("const BOUNDED = Object.freeze({ timeout: 3 });\ntest('a', BOUNDED, () => {});\ntest('b', { ...BOUNDED, skip: true }, () => {});"), [[1, 'timeout: 3']]);
  // A timer that fails the promise it stands in, and not one that ends something else.
  assert.deepEqual(found("await new Promise((resolve, reject) => {\n  child.once('exit', resolve);\n  setTimeout(() => reject(new Error('late')), 20_000).unref();\n});"), [[3, 'setTimeout(…, 20_000)']]);
  assert.deepEqual(found("Promise.race([asked, new Promise((_, lost) => { setTimeout(lost, 5, 'late'); })]);"), [[1, 'setTimeout(…, 5)']]);
  assert.deepEqual(found("new Promise((resolve, reject) => { run().catch(reject); setTimeout(() => stop.abort(), 5); });\nsetTimeout(() => reject(), 5);"), []);
  assert.deepEqual(found("new Promise((resolve, reject) => setTimeout(() => reject(error), 0));"), []);
  // What the code under test is given, and what a planted file says, are no limits of the test.
  assert.deepEqual(found("test('a', { skip: false }, () => run({ timeout: 5 }));\nconst planted = `test('b', { timeout: 5 }, () => {});`;"), []);
});
