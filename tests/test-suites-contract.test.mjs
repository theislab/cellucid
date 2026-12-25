/**
 * The test sets (`scripts/test-suites.mjs`) name files that exist, each
 * once, and `npm run test:core` runs the core one: a renamed or deleted test
 * cannot leave a set silently shorter. What a run of each browser set holds is
 * read from Playwright's own listings (`browser-listings-contract.test.mjs`).
 *
 * And a test that compares a time with a price or a budget is tagged alone,
 * so no other run holds it, CI's included: the comparisons are found in the
 * tests' source (`helpers/measured-times.mjs`), and one outside the alone set
 * must be listed in `ALLOWED_TIMES`, with why no machine's speed decides it.
 */
// It runs the runner as a child process.
import './helpers/process-of-its-own.mjs';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  BROWSER_ENGINES,
  BROWSER_FILE_SETS,
  BROWSER_SMOKE,
  CORE_CONTRACT_TESTS,
  PACKAGES_SET,
  browserSetsOf,
  coreTestFiles,
  smokeSpecs,
  specsOfSet,
} from '../scripts/test-suites.mjs';
import { findTimeComparisons } from './helpers/measured-times.mjs';
import { runChild } from './helpers/sync-child.mjs';
import { expand, matrixCells, readWorkflow, runsOf } from './helpers/workflow.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** Comparisons with a time that no machine's speed decides, by file and trimmed line. */
const ALLOWED_TIMES = Object.freeze([
  {
    file: 'data-link-providers-contract.test.mjs',
    line: "assert.ok(performance.now() - started < 15_000, 'ended as stalled within the link\\'s patience');",
    reason: 'The whole file runs on virtual time (`onVirtualTimeEach`): the clock moves by the timers that ran out, not by the machine.',
  },
]);

test('every core contract test exists and is listed once, and every layer has one', () => {
  const names = CORE_CONTRACT_TESTS.flatMap(({ files }) => files);
  assert.deepEqual(names.filter((name, index) => names.indexOf(name) !== index), [], 'listed twice');
  assert.deepEqual(names.filter(name => !existsSync(path.join(ROOT, 'tests', `${name}.test.mjs`))), [], 'not in tests/');
  assert.deepEqual(CORE_CONTRACT_TESTS.filter(({ files }) => files.length === 0).map(({ layer }) => layer), [], 'a layer with no test');
  assert.deepEqual(coreTestFiles(), names.map(name => path.join(ROOT, 'tests', `${name}.test.mjs`)));
});

test('every smoke spec exists, and an engine runs none twice', () => {
  assert.deepEqual(Object.keys(BROWSER_SMOKE).sort(), ['every', ...BROWSER_ENGINES].sort());
  for (const engine of BROWSER_ENGINES) {
    const names = [...BROWSER_SMOKE.every, ...BROWSER_SMOKE[engine]];
    assert.deepEqual(names.filter((name, index) => names.indexOf(name) !== index), [], `${engine}: listed twice`);
    assert.deepEqual(names.filter(name => !existsSync(path.join(ROOT, 'tests', 'browser', `${name}.spec.mjs`))), [], `${engine}: not in tests/browser/`);
    assert.deepEqual(smokeSpecs(engine), names.map(name => `**/${name}.spec.mjs`));
  }
  assert.throws(() => smokeSpecs('edge'), { code: 'browser-engine-unknown' });
});

test('the workflow runs every set of spec files, a value may join them, and a name no set has is refused', () => {
  const workflow = readWorkflow('test.yml');
  const asked = new Set();
  for (const run of runsOf(workflow)) {
    for (const [id, job] of Object.entries(workflow.jobs)) {
      for (const cell of matrixCells(id, job, run)) {
        for (const { env } of [job, ...job.steps]) for (const set of browserSetsOf(expand(env?.CELLUCID_BROWSER_SET ?? '', cell))) asked.add(set);
      }
    }
  }
  assert.deepEqual([...asked].sort(), [...BROWSER_FILE_SETS].sort());

  for (const engine of BROWSER_ENGINES) {
    const [push, night, both] = ['mac', 'mac-night', 'mac+mac-night'].map(value => specsOfSet(value, engine));
    assert.deepEqual([...both].sort(), [...new Set([...push, ...night])].sort(), engine);
    assert.equal(new Set(both).size, both.length, `${engine}: a spec of both is run once`);
    assert.deepEqual(specsOfSet('smoke', engine), smokeSpecs(engine));
  }
  assert.deepEqual(browserSetsOf(''), []);
  for (const value of ['every', 'mac+', 'mac+mac', 'alone+mac', `mac+${PACKAGES_SET}`]) assert.throws(() => browserSetsOf(value), { code: 'browser-set-unknown' }, value);
});

/** Each `.mjs` file of `folder` of the tests, named from there, with its source. */
const sourcesOf = folder => readdirSync(path.join(ROOT, 'tests', folder))
  .filter(name => name.endsWith('.mjs'))
  .map(name => ({ file: path.posix.join(folder, name), source: readFileSync(path.join(ROOT, 'tests', folder, name), 'utf8') }));

test('no test compares a measured time but those tagged alone', () => {
  const found = (source, options = { byName: true, tag: 'BROWSER_ALONE_TAG' }) => findTimeComparisons([{ file: 'x.mjs', source }], options).map(({ line }) => line);
  // What it finds: a time by its name or by the clock's difference, bounded from above, straight or through a helper.
  assert.deepEqual(found('expect(run.heldMs).toBeLessThanOrEqual(50);'), [1]);
  assert.deepEqual(found('expect.soft(limit).toBeGreaterThan(elapsed);'), [1]);
  assert.deepEqual(found('expect(tasks.filter(task => task.ms > 50)).toEqual([]);'), [1]);
  assert.deepEqual(found('expect(summary.longTasks).toEqual([]);'), [1]);
  assert.deepEqual(found("test('a', async () => {\n  const spent = performance.now() - from;\n  assert.ok(spent < 200);\n});", {}), [3]);
  assert.deepEqual(found("function quick(run) {\n  expect(run.ms).toBeLessThan(9);\n}\ntest('a', () => {\n  quick(run);\n});"), [5]);
  // What it leaves: a test tagged alone, a floor under a time, a count, and a contract test's stated price.
  assert.deepEqual(found("test('a', { tag: BROWSER_ALONE_TAG }, () => {\n  expect(run.heldMs).toBeLessThan(50);\n});"), []);
  assert.deepEqual(found('expect(run.ms).toBeGreaterThan(0);\nexpect(waitedMs).toBeGreaterThanOrEqual(2_900);\nexpect(run.tasks).toBeLessThan(5);'), []);
  assert.deepEqual(found('assert.ok(price.ms < other.ms);', {}), []);

  const comparisons = [
    ...findTimeComparisons([...sourcesOf('browser'), ...sourcesOf('browser/helpers')], {
      byName: true,
      tag: 'BROWSER_ALONE_TAG',
      // It holds a run's time to its price and hands back whether it held.
      comparers: ['compute-run-measure.mjs#timeHeldToPrice'],
    }),
    ...findTimeComparisons([...sourcesOf(''), ...sourcesOf('helpers')]),
  ];
  const seen = new Set();
  const unlisted = comparisons.filter(({ file, text }) => {
    const allowed = ALLOWED_TIMES.find(entry => entry.file === file && entry.line === text);
    if (allowed !== undefined) seen.add(allowed);
    return allowed === undefined;
  });
  assert.deepEqual(unlisted.map(({ file, line, text }) => `${file}:${line}: ${text}`), [],
    'count the work (calls, tasks handed to a worker, draws), or tag the test BROWSER_ALONE_TAG and keep one of the behaviour without the clock');
  for (const entry of ALLOWED_TIMES) {
    assert.ok(entry.reason.length > 40, `${entry.file}: say why`);
    assert.ok(seen.has(entry), `${entry.file}: "${entry.line}" is listed and no longer there`);
  }
});

test('npm run test:core runs the core list, and --core takes no file beside it', () => {
  const scripts = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).scripts;
  assert.equal(scripts['test:core'], 'node scripts/run-web-tests.mjs --core');
  assert.equal(scripts['test:browser:smoke'], 'node scripts/run-browser-smoke.mjs');
  // Not a part of this run (`node --test` marks its files' processes).
  const { NODE_TEST_CONTEXT: _part, ...env } = process.env;
  const refused = runChild(process.execPath, [path.join(ROOT, 'scripts', 'run-web-tests.mjs'), '--core', 'tests/debounce-contract.test.mjs'], { encoding: 'utf8', env });
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /--core runs the core contract tests and takes no file/);
});
