#!/usr/bin/env node

/**
 * Say which tests of a part, or of a whole run, are unstable or red, from the
 * records its test runs wrote (`scripts/lib/second-tries.mjs`).
 *
 *   node scripts/report-second-tries.mjs
 *   node scripts/report-second-tries.mjs --whole-run
 *
 * In a part, after its last test step: a table in the job's summary
 * (`$GITHUB_STEP_SUMMARY`), a `::warning` for each unstable test and an
 * `::error` for each red one, and two outputs for the steps after it
 * (`$GITHUB_OUTPUT`): `unstable`, how many unstable tests there are, and
 * `records`, how many records.
 *
 * With `--whole-run`, once the records of every part are downloaded below the
 * same folder: one table of the run, a test in several parts once, and the same
 * in `test-results/whole-run-tests.json` with the files that ran, how long each
 * spec file took, the tests that passed near their limit and on which machines
 * all of it ran. `scripts/list-unstable-tests.py` and
 * `scripts/measure-browser-specs.py` read it over the newest runs, and
 * `scripts/report-run.mjs` beside the run before.
 *
 * It fails on no test: whether a part is red is the test step's to say.
 */

import { appendFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { RECORDS_FOLDER, readRecords } from './lib/second-tries.mjs';
import { wasStarted } from './lib/started.mjs';

const REPOSITORY_ROOT = fileURLToPath(new URL('../', import.meta.url));
/** What became of the tests of a whole run (`joinedRecord`). */
const WHOLE_RUN_FILE = 'test-results/whole-run-tests.json';

/** `text` in a cell of a Markdown table, on one line and as it is. */
function cell(text) {
  return String(text).replace(/\s+/g, ' ').replace(/[&<>]/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[character])
    .replace(/[\\`*_[\]|~]/g, '\\$&');
}

/** @param {string[]} heads @param {string[][]} rows Each cell as Markdown already */
function markdownTable(heads, rows) {
  return [heads, heads.map(() => '---'), ...rows].map(row => `| ${row.join(' | ')} |`).join('\n');
}

/** Where a test is written: `file:line`. */
const placeOf = test => (test.line === null ? test.file : `${test.file}:${test.line}`);

/** The engine and the system a test, or a file of tests, ran in: `webkit, macOS`, or `Node, Linux` for a contract test. */
const whereOf = (record, { engine }) => `${engine ?? 'Node'}, ${record.system}`;

/**
 * The tests of `records` with one outcome, each once, with every place it had
 * that outcome in, in the order they were met.
 *
 * @param {ReturnType<typeof readRecords>} records
 * @param {'unstable' | 'red'} outcome
 */
function testsWithOutcome(records, outcome) {
  const byTest = new Map();
  for (const record of records) {
    for (const test of record.tests) {
      if (test.outcome !== outcome) continue;
      const key = JSON.stringify([test.file, test.spec, test.title]);
      if (!byTest.has(key)) byTest.set(key, { test, met: [] });
      byTest.get(key).met.push({ record, test });
    }
  }
  return [...byTest.values()];
}

/**
 * The records of a run as one: `ran` holds the files that ran by the engine
 * and system they ran in, `tests` each unstable or red test once, `met` naming
 * the parts it was met in, `machines` what each system's parts ran on, `took`
 * how long each spec file took in each part that measured it, and `near` the
 * tests that passed near their limit, each with its part.
 *
 * @param {ReturnType<typeof readRecords>} records
 */
export function joinedRecord(records) {
  /** @type {Record<string, string[]>} */
  const ran = {};
  for (const record of records) {
    for (const one of record.ran) (ran[whereOf(record, one)] ??= []).push(...one.files);
  }
  for (const [where, files] of Object.entries(ran)) ran[where] = [...new Set(files)].sort();
  /** @type {Record<string, string[]>} */
  const machines = {};
  for (const { system, machine } of records) machines[system] = [...new Set([...(machines[system] ?? []), machine])].sort();
  const took = records.flatMap(record => record.ran.filter(one => Object.keys(one.took).length > 0)
    .map(one => ({ part: record.part, where: whereOf(record, one), files: one.took })));
  // The packages' records, which are joined here too, keep no test's time.
  const near = records.flatMap(record => record.ran.flatMap(one => (one.near ?? []).map(test => ({ ...test, part: record.part, where: whereOf(record, one) }))));
  const tests = ['unstable', 'red'].flatMap(outcome => testsWithOutcome(records, outcome).map(({ test, met }) => ({
    outcome,
    file: test.file,
    line: test.line,
    spec: test.spec,
    title: test.title,
    error: test.error,
    met: met.map(one => ({ part: one.record.part, where: whereOf(one.record, one.test), tries: one.test.tries })),
  })));
  return { ran, tests, machines, took, near };
}

/** @param {ReturnType<typeof readRecords>} records */
export function summaryOf(records) {
  const table = found => markdownTable(['Test', 'Where', 'Runs', 'First error'], found.map(({ test, met }) => [
    `${cell(placeOf(test))}<br>${cell(test.title)}`,
    met.map(one => cell(one.record.part ?? whereOf(one.record, one.test))).join('<br>'),
    met.map(one => one.test.tries).join('<br>'),
    `${cell(test.error)}${test.why === null ? '' : `<br>Not tried as often as it may be: ${cell(test.why)}`}`,
  ]));
  const red = testsWithOutcome(records, 'red');
  const unstable = testsWithOutcome(records, 'unstable');
  return [
    ...(red.length === 0 ? [] : [`### Red tests: ${red.length}`, 'Each failed, and passed in none of its runs.', table(red)]),
    ...(unstable.length === 0 ? [] : [
      `### Unstable tests: ${unstable.length}`,
      'Each failed first and passed when it ran again alone. It keeps nothing red, and it is to be worked off: such a failure is often a defect that only a slow moment shows.',
      table(unstable),
    ]),
  ].join('\n\n');
}

/** A line GitHub shows beside the run: its data and its properties escaped as the runner reads them. */
function annotation(level, title, record, test) {
  const data = value => String(value).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  const property = value => data(value).replace(/:/g, '%3A').replace(/,/g, '%2C');
  return `::${level} file=${property(test.file)}${test.line === null ? '' : `,line=${test.line}`},title=${property(title)}::`
    + data(`${test.title} (${whereOf(record, test)}): ${test.error}`);
}

/** @param {ReturnType<typeof readRecords>} records */
export function annotationsOf(records) {
  return records.flatMap(record => record.tests.map(test => (test.outcome === 'red'
    ? annotation('error', 'Red test', record, test)
    : annotation('warning', 'Unstable test', record, test))));
}

function main() {
  const [option, ...more] = process.argv.slice(2);
  if (more.length > 0 || (option !== undefined && option !== '--whole-run')) {
    throw new Error('Usage: node scripts/report-second-tries.mjs [--whole-run]');
  }
  const records = readRecords(path.join(REPOSITORY_ROOT, RECORDS_FOLDER));
  const count = outcome => testsWithOutcome(records, outcome).length;
  if (option === '--whole-run') writeFileSync(path.join(REPOSITORY_ROOT, WHOLE_RUN_FILE), `${JSON.stringify(joinedRecord(records), null, 2)}\n`);
  else for (const line of annotationsOf(records)) console.log(line);
  console.log(`Unstable tests: ${count('unstable')}. Red tests: ${count('red')}. Records of test runs: ${records.length}.`);

  const summary = summaryOf(records);
  if (summary !== '' && process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`);
  else if (summary !== '') console.log(summary);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `unstable=${count('unstable')}\nrecords=${records.length}\n`);
}

if (wasStarted(import.meta)) main();
