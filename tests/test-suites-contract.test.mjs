/**
 * The test sets (`scripts/test-suites.mjs`) name files that exist, each
 * once, and are what `npm run test:core`, `npm run test:browser:smoke` and
 * `CELLUCID_BROWSER_SET=alone` run: a renamed or deleted test cannot leave a
 * set silently shorter, and a test that compares a time with a price or a
 * budget (tagged alone) is in no other run, CI's included. The browser sets
 * are read from Playwright's own listings of the configuration, by the tags
 * the specs declare.
 */
// It runs Playwright's listings and the runner as child processes.
import './helpers/process-of-its-own.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  BROWSER_ALONE_TAG,
  BROWSER_ENGINES,
  BROWSER_SMOKE,
  CORE_CONTRACT_TESTS,
  coreTestFiles,
  smokeSpecs,
} from '../scripts/test-suites.mjs';
import { runChild } from './helpers/sync-child.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PLAYWRIGHT = createRequire(import.meta.url).resolve('@playwright/test/cli');

/**
 * Every test Playwright lists under `CELLUCID_BROWSER_SET=set` (unset when
 * empty), as `{project, file, title, tags}`, its tags as the specs declare
 * them (with their `@`).
 */
function listed(set) {
  const { CELLUCID_BROWSER_SET: _set, CELLUCID_CONTROL_WALK: _walk, NODE_TEST_CONTEXT: _part, ...env } = process.env;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [PLAYWRIGHT, 'test', '--list', '--reporter=json'], {
      cwd: ROOT,
      env: { ...env, FORCE_COLOR: '0', ...(set === '' ? {} : { CELLUCID_BROWSER_SET: set }) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', code => {
      if (code !== 0) {
        reject(new Error(`playwright --list (CELLUCID_BROWSER_SET=${set}) exited ${code}: ${stderr}${stdout.slice(-4000)}`));
        return;
      }
      const tests = [];
      const walk = (suite, file) => {
        for (const spec of suite.specs ?? []) {
          for (const run of spec.tests) tests.push({ project: run.projectName, file, title: spec.title, tags: spec.tags.map(tag => `@${tag}`) });
        }
        for (const child of suite.suites ?? []) walk(child, file);
      };
      for (const suite of JSON.parse(stdout).suites) walk(suite, suite.file);
      resolve(tests);
    });
  });
}

const isAlone = run => run.tags.includes(BROWSER_ALONE_TAG);
const named = run => `${run.project} ${run.file} › ${run.title}`;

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
  assert.throws(() => smokeSpecs('edge'), /not an engine/);
});

// Three listings of every spec, each a Playwright process: seconds each, more on a machine at work.
test('each engine is a project; a plain run holds no test tagged alone, the smoke set an engine\'s smoke specs, and the alone set only those tests, in every engine', { timeout: 300_000 }, async () => {
  const [every, smoke, alone] = await Promise.all(['', 'smoke', 'alone'].map(listed));

  // A plain run, as every CI job but the smoke job's makes one (the browser shards, the control walk's shares and
  // the viewer job's named files are each a part of it): every engine, and no test that compares a time.
  assert.deepEqual([...new Set(every.map(run => run.project))].sort(), [...BROWSER_ENGINES].sort());
  assert.deepEqual(every.filter(isAlone).map(named), [], 'a plain run holds a test tagged alone');

  // The smoke set: each engine's smoke specs, every one of them, and no test tagged alone.
  assert.deepEqual(smoke.filter(isAlone).map(named), [], 'the smoke set holds a test tagged alone');
  for (const engine of BROWSER_ENGINES) {
    const files = [...new Set(smoke.filter(run => run.project === engine).map(run => run.file))].sort();
    assert.deepEqual(files, smokeSpecs(engine).map(pattern => pattern.replace('**/', '')).sort(), `${engine}'s smoke set`);
  }

  // The alone set: only tests tagged alone, the same in every engine, and each one a test no plain run holds.
  assert.ok(alone.length > 0, 'the alone set lists the tests tagged alone');
  assert.deepEqual(alone.filter(run => !isAlone(run)).map(named), [], 'the alone set holds a test not tagged alone');
  const ofEngine = (runs, engine) => runs.filter(run => run.project === engine).map(run => `${run.file} › ${run.title}`).sort();
  for (const engine of BROWSER_ENGINES) assert.deepEqual(ofEngine(alone, engine), ofEngine(alone, BROWSER_ENGINES[0]), `${engine}'s alone set`);
  const plain = new Set(every.map(named));
  assert.deepEqual(alone.map(named).filter(name => plain.has(name)), [], 'a test of the alone set is in a plain run too');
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
