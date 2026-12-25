#!/usr/bin/env node

/**
 * Say in a workflow run's summary which of its parts are not green, how long
 * the run took and what it waited for, which tests failed on macOS or Windows
 * alone, and what is new since the run before of its kind (a night's the night
 * before, Sunday's the Sunday before, a push's the push before): the parts, the
 * red and unstable tests, and the machines, whose image and Node GitHub changes
 * by itself. A red run whose failures are all the last one's says so itself,
 * and one that came with a new image is told apart from a defect of the commit.
 *
 * A night that took longer than it is planned to (`scripts/lib/night.mjs`) says
 * so, and what ended last. Sunday's says which of its failures no push and no
 * other night would have shown, for the lists of what those ask
 * (`scripts/lib/system-specs.mjs`) are short of them.
 *
 *   node scripts/report-run.mjs
 *
 * The last job of `.github/workflows/test.yml` runs it, when every other has
 * ended. It asks GitHub through `gh` (reading only) for the parts of this run
 * and of the run before it; the tests and the machines are those of the two
 * runs' joined records (`test-results/whole-run-tests.json`,
 * `scripts/report-second-tries.mjs`; the artifact `whole-run-tests`). A part that
 * ran out of time or never reached its tests is in no record, and is here. It
 * fails on no part and no test: whether the run is red is the parts' to say.
 */

import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { NIGHTS } from './lib/night.mjs';
import { wasStarted } from './lib/started.mjs';
import { specsOfSet } from './test-suites.mjs';

const RECORD = 'whole-run-tests';
const RECORD_FILE = fileURLToPath(new URL(`../test-results/${RECORD}.json`, import.meta.url));

/** What stands in for a system in the tests on Linux: it learns what a test showed there alone, and shows it before the next push. */
const STAND_INS = {
  macOS: 'the contract suite as macOS runs it (`scripts/other-system-preload.cjs`) or WebKit as a Mac draws it (`tests/browser/helpers/mac-webkit.mjs`)',
  Windows: 'the contract suite as Windows runs it (`scripts/other-system-preload.cjs`)',
};

/** The sets a push and a night together ask of a system in an engine (`.github/workflows/test.yml`). The rest of the specs are asked there on Sundays. */
const ASKED = {
  macOS: engine => (engine === 'webkit' ? 'mac+mac-night' : 'mac-night'),
  Windows: () => 'windows+windows-night',
};

/** How a part that is not green ended, in words. */
const ENDINGS = { failure: 'failed', timed_out: 'ran out of time', cancelled: 'was stopped', startup_failure: 'did not start' };

/** `text` in a cell of a Markdown table: on one line, and as it is. */
const cell = text => String(text).replace(/\s+/g, ' ').replace(/[&<>]/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[character])
  .replace(/[\\`*_[\]|~]/g, '\\$&');

/** Whether the part `job` ended, and not well. One that is running (this script's own) or was not asked to run says nothing. */
const isRed = job => Object.hasOwn(ENDINGS, job.conclusion ?? '');

/** The name a test is told by over two runs: its file, its spec and its title, never its line, which an edit moves. */
const keyOf = test => JSON.stringify([test.file, test.spec, test.title]);
const placeOf = test => `${cell(test.line === null ? test.file : `${test.file}:${test.line}`)} ${cell(test.title)}`;

/**
 * What became of the tests of `outcome` since the run before: a line, and
 * below it the tests that are new.
 */
function sinceTheRunBefore(outcome, now, before) {
  const of = tests => new Map(tests.filter(test => test.outcome === outcome).map(test => [keyOf(test), test]));
  const [here, then] = [of(now), of(before)];
  const fresh = [...here].filter(([key]) => !then.has(key)).map(([, test]) => test);
  const gone = [...then.keys()].filter(key => !here.has(key)).length;
  const name = outcome === 'red' ? 'Red tests' : 'Unstable tests';
  return [
    `${name}: ${here.size}, of which ${here.size - fresh.length} the run before too and ${fresh.length} not; ${gone} of the run before did not come back.`,
    ...fresh.map(test => `- ${placeOf(test)}`),
  ].join('\n');
}

/** What of the systems both runs name ran on another image or Node than before: a red test there may be the machine's. */
function changedMachines(now, before = {}) {
  const both = Object.keys(now).filter(system => Object.hasOwn(before, system));
  if (both.length === 0) return [];
  const changed = both.filter(system => now[system].join() !== before[system].join());
  return [changed.length === 0 ? 'The machines are those of the run before.'
    : ['The machines changed since the run before:', ...changed.map(system => `- ${system}: ${cell(now[system].join('; '))} (before: ${cell(before[system].join('; '))})`)].join('\n')];
}

/**
 * The tests that failed on one of the systems with a stand-in, and in the same engine passed on Linux in the same run.
 * A night leaves Chromium on Linux to the push of its commit, which has asked every spec there.
 */
function onOneSystemAlone({ tests, ran }, kind) {
  const onLinux = (engine, file) => (kind === 'night' && engine === 'chromium') || ran[`${engine}, Linux`]?.includes(file);
  const found = tests.flatMap(test => {
    const places = [...new Set(test.met.map(one => one.where))].map(where => where.split(', '));
    const [[, system]] = places;
    const alone = Object.hasOwn(STAND_INS, system) && places.every(([engine, there]) => there === system && onLinux(engine, test.spec ?? test.file));
    return alone ? [{ test, system }] : [];
  });
  return Object.keys(STAND_INS).flatMap(system => {
    const there = found.filter(one => one.system === system);
    return there.length === 0 ? [] : [[
      `### Failed on ${system} and passed on Linux: ${there.length}`,
      `Mend the cause, then teach it to what stands in for ${system}, so that the next one is seen before a push: ${STAND_INS[system]}. A browser spec that neither a push nor a night runs there goes into its group (\`scripts/lib/system-specs.mjs\`).`,
      there.map(({ test }) => `- ${placeOf(test)}`).join('\n'),
    ].join('\n\n')];
  });
}

/** The browser tests that failed on macOS or Windows alone, of specs that no push and no other night asks there. */
function onSundaysAlone({ tests }) {
  const missing = tests.flatMap(test => {
    const places = [...new Set(test.met.map(one => one.where))];
    const unasked = places.every(where => {
      const [engine, system] = where.split(', ');
      const file = path.posix.basename(test.spec ?? test.file);
      return file.endsWith('.spec.mjs') && Object.hasOwn(ASKED, system) && !specsOfSet(ASKED[system](engine), engine).includes(`**/${file}`);
    });
    return unasked ? [`- ${placeOf(test)} (${places.join('; ')})`] : [];
  });
  return missing.length === 0 ? [] : [[
    `### Asked there on Sundays alone: ${missing.length}`,
    'No push and no other night would have shown these. Where the system decides what failed, give the spec its row in `scripts/lib/system-specs.mjs`, and each night asks it. Where it does not, mend it, and teach the cause to the tests on Linux.',
    missing.join('\n'),
  ].join('\n\n')];
}

const minutes = milliseconds => `${Math.round(milliseconds / 60_000)} minutes`;

/** How long the run took so far, with the part that took longest and the one that waited longest for a machine. */
function lengthOf(jobs) {
  const parts = jobs.filter(job => job.completed_at).map(job => {
    const [asked, started, ended] = [job.created_at, job.started_at, job.completed_at].map(Date.parse);
    return { name: cell(job.name), waited: started - asked, took: ended - started, asked, ended };
  });
  if (parts.length === 0) return [];
  const longest = parts.reduce((most, part) => (part.took > most.took ? part : most));
  const waited = parts.reduce((most, part) => (part.waited > most.waited ? part : most));
  return [`The run took ${minutes(Math.max(...parts.map(part => part.ended)) - Math.min(...parts.map(part => part.asked)))}. The longest part, ${longest.name}: ${minutes(longest.took)}. The longest wait for a machine, ${waited.name}: ${minutes(waited.waited)}.`];
}

/** What a night of the kind `kind` that took longer than it is planned to says of it, or null. Its minutes are counted from its first part's start: it waits behind a push. */
export function longNight(jobs, kind) {
  const parts = jobs.filter(job => job.completed_at && job.conclusion !== 'skipped');
  const planned = Object.hasOwn(NIGHTS, kind) ? NIGHTS[kind].minutes : undefined;
  if (planned === undefined || parts.length === 0) return null;
  const last = parts.reduce((latest, job) => (Date.parse(job.completed_at) > Date.parse(latest.completed_at) ? job : latest));
  const took = Date.parse(last.completed_at) - Math.min(...parts.map(job => Date.parse(job.started_at)));
  return took <= planned * 60_000 ? null
    : `The night took ${minutes(took)}, and is planned to take ${planned} at most. The part that ended last: ${last.name}. Take from its job what no system decides, or give it a machine of a job that ends early (scripts/lib/night.mjs says what holds).`;
}

/**
 * The summary of a run, as Markdown.
 *
 * @typedef {{ran: Record<string, string[]>, tests: ReadonlyArray<object>, machines: Record<string, string[]>}} Joined
 *
 * @param {object} run
 * @param {ReadonlyArray<{name: string, conclusion: string|null, html_url: string, created_at?: string, started_at?: string, completed_at?: string|null,
 *   steps?: ReadonlyArray<{name: string, conclusion: string|null}>}>} run.jobs
 * @param {Joined|null} run.record - The run's joined record, null where there is none
 * @param {string} [run.kind] - What the run asks (`needs.kind.outputs.run` of the workflow)
 * @param {{url: string, jobs: ReadonlyArray<object>, record: Joined|null}|null} [before] - The run before it of the same kind
 */
export function runSummary({ jobs, record, kind = '' }, before = null) {
  const ended = jobs.filter(job => job.conclusion !== null && job.conclusion !== 'skipped');
  const red = ended.filter(isRed);
  const then = new Map((before?.jobs ?? []).map(job => [job.name, job]));
  const ofThen = job => (then.has(job.name) ? (isRed(then.get(job.name)) ? 'red too' : 'green') : 'no such part');
  const rows = red.map(job => {
    const step = (job.steps ?? []).find(isRed);
    return [`[${cell(job.name)}](${job.html_url})`, ENDINGS[job.conclusion], step === undefined ? '—' : cell(step.name), ...(before === null ? [] : [ofThen(job)])];
  });
  const heads = ['Part', 'How it ended', 'At the step', ...(before === null ? [] : ['The run before'])];
  return [
    `### ${red.length === 0 ? `Every part is green: ${ended.length}` : `Parts that are not green: ${red.length} of ${ended.length}`}`,
    ...(red.length === 0 ? [] : [[heads, heads.map(() => '---'), ...rows].map(row => `| ${row.join(' | ')} |`).join('\n')]),
    ...lengthOf(ended),
    ...[longNight(ended, kind)].filter(Boolean).map(cell),
    ...(record === null ? [] : onOneSystemAlone(record, kind)),
    ...(record === null || kind !== 'whole' ? [] : onSundaysAlone(record)),
    ...(before === null ? [] : [
      `### Beside [the run before](${before.url})`,
      ...(record === null || before.record === null
        ? [`${record === null ? 'This run' : 'That run'} left no record of its red and unstable tests, so only the parts are compared.`]
        : [...['red', 'unstable'].map(outcome => sinceTheRunBefore(outcome, record.tests, before.record.tests)), ...changedMachines(record.machines, before.record.machines)]),
    ]),
  ].join('\n\n');
}

/** GitHub answers 502 to some questions for minutes at a time: how long to wait before each time it is asked again. */
const WAITS_MS = [2_000, 5_000, 10_000, 20_000];

function gh(...args) {
  for (const wait of WAITS_MS) {
    try {
      return askOnce(args);
    } catch {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait);
    }
  }
  return askOnce(args);
}

const askOnce = args => execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'] });
const jobsOf = (repository, run) => JSON.parse(gh('api', '--paginate', '--slurp', `repos/${repository}/actions/runs/${run}/jobs?per_page=100`)).flatMap(page => page.jobs);

const recordIn = file => JSON.parse(readFileSync(file, 'utf8'));

/** The joined record run `run` left, or null when it left none or it has expired. */
function recordOf(repository, run) {
  const { artifacts } = JSON.parse(gh('api', `repos/${repository}/actions/runs/${run}/artifacts?name=${RECORD}`));
  if (artifacts.every(artifact => artifact.expired)) return null;
  const folder = mkdtempSync(path.join(tmpdir(), 'cellucid-run-'));
  try {
    gh('run', 'download', String(run), '--repo', repository, '--name', RECORD, '--dir', folder);
    return recordIn(path.join(folder, `${RECORD}.json`));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/**
 * The newest run of `event` on `branch` before run `run` that no newer push ended, or null when there is none. Sunday's
 * whole matrix and the other nights are one event, told apart by the titles the workflow gives them. A night in which
 * the first job alone ran asked nothing (`scripts/what-a-night-asks.py`), and is passed over.
 */
function runBefore(repository, run, event, branch) {
  const title = event === 'schedule' ? JSON.parse(gh('api', `repos/${repository}/actions/runs/${run}`)).display_title : null;
  const { workflow_runs: runs } = JSON.parse(gh('api', `repos/${repository}/actions/workflows/test.yml/runs?event=${event}&branch=${encodeURIComponent(branch)}&status=completed&per_page=100`));
  for (const before of runs.filter(one => one.id < run && one.conclusion !== 'cancelled' && (title === null || one.display_title === title))) {
    const jobs = jobsOf(repository, before.id);
    if (jobs.filter(job => job.conclusion !== 'skipped').length > 1) return { url: before.html_url, jobs, record: recordOf(repository, before.id) };
  }
  return null;
}

function main() {
  const { GITHUB_REPOSITORY: repository, GITHUB_RUN_ID: run, GITHUB_EVENT_NAME: event, GITHUB_REF_NAME: branch, GITHUB_STEP_SUMMARY: summary, CELLUCID_RUN_KIND: kind } = process.env;
  if (!repository || !run) throw new Error('GITHUB_REPOSITORY and GITHUB_RUN_ID name the run: this runs in the last job of test.yml.');
  const jobs = jobsOf(repository, run);
  const long = longNight(jobs, kind);
  if (long !== null) console.log(`::warning title=A long night::${long}`);
  const text = runSummary(
    { jobs, record: existsSync(RECORD_FILE) ? recordIn(RECORD_FILE) : null, kind },
    event === 'schedule' || event === 'push' ? runBefore(repository, Number(run), event, branch) : null,
  );
  if (summary) appendFileSync(summary, `${text}\n`);
  else console.log(text);
}

if (wasStarted(import.meta)) main();
