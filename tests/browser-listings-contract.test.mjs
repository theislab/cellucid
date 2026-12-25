/**
 * What Playwright lists of the browser specs, held to the tree, to the test
 * sets and to the workflow (`helpers/browser-listing.mjs`). Every test that
 * needs a listing is in this file: a listing is a Playwright process, and the
 * first one compiles every spec for those after it.
 *
 * - **Every browser spec file holds tests.** Playwright says nothing about a
 *   spec file that holds none (an edit that cuts a file to its imports goes
 *   unnoticed: its tests gone and the run still green), so the spec files
 *   under `tests/browser/` are compared with the files it lists tests of: in
 *   a plain run with the live agent specs (`CELLUCID_LIVE_AGENTS=1`; listed
 *   as in CI, where they read no key) and in the alone set. A test a helper
 *   declares for a spec file is that file's, as Playwright holds it. Each spec
 *   file also ends as a whole file does (a newline).
 * - **Each set** (`scripts/test-suites.mjs`) is what a run of it holds, by the
 *   tags the specs declare.
 * - **The parts of the workflow** (`scripts/run-browser-shard-bounded.mjs`)
 *   hold every spec of what they deal out, none is empty, and the longest is
 *   planned at no more than half of the job's own limit. A suite that grows
 *   says so here, with the number of parts that would do, weeks before a part
 *   on GitHub runs out of time.
 * - **A night** (`scripts/lib/night.mjs`) is planned to end in time on the
 *   machines each of its jobs may hold, so the suite that grows says too when
 *   a night asks more than fits in it.
 */
// It lists the specs with Playwright, in child processes.
import './helpers/process-of-its-own.mjs';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { NIGHTS, endOf, plannedMinutes } from '../scripts/lib/night.mjs';
import { relativePath } from '../scripts/lib/relative-path.mjs';
import {
  HOST_GPU_TERMINAL_REPORT_TAG,
  PROCESS_INTENSIVE_REPORT_TAG,
  parseBoundedShardArguments,
  planBrowserParts,
} from '../scripts/run-browser-shard-bounded.mjs';
import { BROWSER_ALONE_TAG, BROWSER_ENGINES, smokeSpecs } from '../scripts/test-suites.mjs';
import { listedBrowserTests } from './helpers/browser-listing.mjs';
import { atOnce, expand, matrixCells, readWorkflow, runsIn, runsOf } from './helpers/workflow.mjs';

const BROWSER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'browser');

const isAlone = run => run.tags.includes(BROWSER_ALONE_TAG);
const named = run => `${run.project} ${run.file} › ${run.title}`;

/** Every spec file under `directory`, by its path from the specs' folder. */
function specFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) return specFiles(full);
    return entry.name.endsWith('.spec.mjs') ? [relativePath(BROWSER, full)] : [];
  });
}

test('every browser spec file holds tests Playwright lists, and ends with a newline', async () => {
  const files = specFiles(BROWSER).sort();
  assert.ok(files.length > 50, 'the browser specs are found');
  const listed = [...await listedBrowserTests('', { CELLUCID_LIVE_AGENTS: '1', CI: '1' }), ...await listedBrowserTests('alone')];
  const holding = new Set(listed.map(run => run.file));
  assert.deepEqual(files.filter(file => !holding.has(file)), [], 'spec files that hold no test');
  assert.deepEqual(files.filter(file => !readFileSync(path.join(BROWSER, file), 'utf8').endsWith('\n')), [], 'spec files that do not end with a newline (cut?)');
});

test('each engine is a project; a plain run holds no test tagged alone, the smoke set an engine\'s smoke specs, and the alone set only those tests, in every engine', async () => {
  const [every, smoke, alone] = await Promise.all(['', 'smoke', 'alone'].map(set => listedBrowserTests(set)));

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

/** The spec files Playwright lists for `project`, as the runner takes them. */
function inventoryOf(listed, project) {
  const files = new Map();
  for (const { project: owner, file: name, tags } of listed) {
    if (owner !== project) continue;
    const file = `tests/browser/${name}`;
    const item = files.get(file) ?? { file, hostTerminal: false, intensive: false, tests: 0 };
    item.tests += 1;
    item.hostTerminal ||= tags.includes(`@${HOST_GPU_TERMINAL_REPORT_TAG}`);
    item.intensive ||= item.hostTerminal || tags.includes(`@${PROCESS_INTENSIVE_REPORT_TAG}`);
    files.set(file, item);
  }
  return [...files.values()];
}

/** The `count` parts the runner makes of `inventory`, or null where they do not hold it. */
function planned(inventory, count, { project, os, set }) {
  try {
    return planBrowserParts(inventory, { project, count, environment: { RUNNER_OS: os, CELLUCID_BROWSER_SET: set } });
  } catch (error) {
    if (error.code === 'parts-too-few') return null;
    throw error;
  }
}

/** The parts of `run` (`runsOf`) that go through the bounded runner, in their job's order: which specs each selects, its engine, system and share, and its own limit. */
function boundedParts(workflow, run) {
  return Object.entries(workflow.jobs).flatMap(([id, job]) => matrixCells(id, job, run).flatMap(cell => job.steps.flatMap(step => {
    const [, given] = String(step.run ?? '').split('npm run test:browser:bounded --');
    if (given === undefined || !runsIn(step, { ...cell, status: 'success' })) return [];
    const { project, shard, globalTimeoutMs } = parseBoundedShardArguments(expand(given, cell).trim().split(/\s+/));
    const setTo = name => expand(step.env?.[name] ?? job.env?.[name] ?? workflow.env?.[name] ?? '', cell);
    const [share, count] = shard.split('/').map(Number);
    return [{ id, selection: { set: setTo('CELLUCID_BROWSER_SET'), walk: setTo('CELLUCID_CONTROL_WALK') }, project, os: cell.runner.os, share, count, limitS: globalTimeoutMs / 1000 }];
  })));
}
/** The spec files of a part's selection, as the runner deals them out. */
const inventoryFor = async ({ selection, project }) => inventoryOf(await listedBrowserTests(selection.set, selection.walk === '' ? {} : { CELLUCID_CONTROL_WALK: selection.walk }), project);

test('the workflow runs enough parts for the specs of the tree, with time to spare, and none without a file', async () => {
  const workflow = readWorkflow('test.yml');
  // Each way a job runs the bounded runner: the specs it selects, the engine, the system and the number of parts.
  const ways = new Map(runsOf(workflow).flatMap(run => boundedParts(workflow, run))
    .map(({ share: _share, ...way }) => [JSON.stringify([way.selection, way.project, way.os, way.count]), way]));
  assert.ok(ways.size > 0, 'the workflow runs the browser suite through the bounded runner');

  const { seconds } = JSON.parse(readFileSync(path.join(BROWSER, '../../scripts/browser-spec-seconds.json'), 'utf8'));
  for (const { id, selection, project, os, count, limitS } of ways.values()) {
    const what = `${id}, ${project} on ${os}`;
    const inventory = await inventoryFor({ selection, project });
    // Under other names than the runner's, every file would weigh the median, and what is held here would be a plan no part runs.
    assert.ok(inventory.some(({ file }) => Object.hasOwn(seconds, file)), `${what}: its files are named as the measured seconds name them`);
    assert.ok(limitS > 0, `${what}: its command bounds the part with --global-timeout`);
    const way = { project, os, set: selection.set };
    const parts = planned(inventory, count, way);
    // One hosted machine is half as fast as the next: a part planned at half of its limit may need all of it.
    const longest = parts === null ? null : Math.max(...parts.map(part => part.seconds));
    if (longest === null || longest > limitS / 2) {
      const more = Array.from({ length: inventory.length - count }, (_, at) => count + 1 + at)
        .find(number => planned(inventory, number, way)?.every(part => part.seconds <= limitS / 2));
      assert.fail(`${what}: ${longest === null ? `${count} parts do not hold its ${inventory.length} spec files`
        : `the longest of ${count} parts is planned at ${Math.ceil(longest / 60)} minutes, over half of its limit of ${limitS / 60}, and one machine is half as fast as the next`}. ${
        more === undefined ? 'More parts do not help, a file is too long by itself: split it' : `Run ${more} parts in .github/workflows/test.yml`} (its minutes: npm run test:browser:bounded -- --plan; measured again by python3 scripts/measure-browser-specs.py).`);
    }
    assert.deepEqual(parts.flatMap(part => part.inventory.map(item => item.file)).sort(), inventory.map(item => item.file).sort(), what);
    assert.deepEqual(parts.flatMap((part, at) => (part.batches.length === 0 ? [`${at + 1}/${count}`] : [])), [], `${what}: parts without a file, which the runner refuses: run fewer`);
  }
});

test('a night is planned to end in time, each of its jobs on the machines it may hold', async () => {
  const workflow = readWorkflow('test.yml');
  for (const [run, most] of ['night', 'night-and-push'].map(one => [one, NIGHTS[one].minutes])) {
    const minutes = {};
    for (const { id, selection, project, os, share, count } of boundedParts(workflow, run)) {
      const parts = planned(await inventoryFor({ selection, project }), count, { project, os, set: selection.set });
      (minutes[id] ??= []).push(plannedMinutes(parts[share - 1].seconds));
    }
    // What runs outside the bounded runner has no kept seconds: the contracts, and the tests on Suo. A night's own
    // summary says when those, or anything else, made it late (`scripts/report-run.mjs`).
    const ends = Object.entries(minutes).map(([id, parts]) => {
      const machines = atOnce(workflow.jobs[id], run);
      return { id, end: Math.ceil(endOf(parts, machines)), said: `${id}: ${parts.length} parts, ${Math.round(parts.reduce((sum, one) => sum + one, 0))} minutes, ${machines} at once` };
    }).sort((one, other) => other.end - one.end);
    assert.ok(ends.length > 1, `${run}: its browser parts are planned`);
    const late = ends.filter(({ end }) => end > most);
    assert.deepEqual(late, [], `${run}: ${late.map(({ said, end }) => `${said}, ends after ${end}`).join('; ')}; it is to end within ${most}. Take specs from it that no system decides (scripts/lib/system-specs.mjs), make its long ones faster, or give it a machine of a job that ends early: ${ends.at(-1).said}, ends after ${ends.at(-1).end}`);
  }
});
