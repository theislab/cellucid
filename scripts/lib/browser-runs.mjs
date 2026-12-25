/**
 * The Playwright processes one part of the browser suite starts, and which of
 * its tests it runs again (`scripts/lib/second-tries.mjs` says why).
 *
 * Without second tries a process's exit code is its answer. With them, each
 * test that failed runs again alone, up to `BROWSER_TRIES` times in all, and
 * each try is a Playwright of its own: a fresh browser, a fresh web server, a
 * free pair of ports. Playwright's own `retries` gives less than that. Its
 * second try may share the browser of the tests before it, and it always
 * shares the web server and the runner, so a server or a runner that has died
 * fails every try. Here a crash of any of them is one more failure to try
 * again.
 *
 * What a try holds:
 * - a test alone; a serial group whole, since its tests need each other;
 * - a test that never ran because something before it failed (a `beforeAll`)
 *   runs for its first time alone, and is unstable only if it fails then;
 * - of a run that broke outside its tests (its process ended without a report,
 *   its server did not start or ended before the tests did, a worker failed to
 *   end) every test it did not finish, together. A test that failed when the
 *   server had ended is one of them: that failure says nothing of the test, and
 *   a server's end is noted once, as the run's.
 *
 * No try writes a missing snapshot (`--update-snapshots=none`): the second
 * would pass against what the first one wrote.
 *
 * All tries come out of the part's one time limit. A test the limit leaves no
 * time for is red, and the part says that this is why.
 *
 * @module scripts/lib/browser-runs
 */

import { spawn } from 'node:child_process';
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { RUN_RECORD_VARIABLE, readRunRecord } from './browser-run-record.mjs';
import { relativePath } from './relative-path.mjs';
import { removeScratch } from './run-scratch.mjs';
import { BROWSER_TRIES, NEAR_ITS_LIMIT, RED_FOR_CERTAIN, inShort, openRecord, triesAgain } from './second-tries.mjs';

const SIGNALS = Object.freeze(['SIGINT', 'SIGTERM', 'SIGHUP']);

/** Run Node on `arguments_`, its output this process's; a signal sent to this process is said to `onSignal` and handed on. */
function runNode(arguments_, options, onSignal) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, arguments_, { ...options, stdio: 'inherit' });
    const handOn = signal => {
      onSignal(signal);
      child.kill(signal);
    };
    for (const signal of SIGNALS) process.on(signal, handOn);
    const settle = result => {
      for (const signal of SIGNALS) process.off(signal, handOn);
      resolve(result);
    };
    child.on('error', error => settle({ status: null, termination: error.message }));
    child.on('close', (status, signal) => settle({ status, termination: signal ?? status }));
  });
}

/**
 * How many seconds a spec file's `tests` took together, or null where one of
 * them says nothing of that: it never ended, or it failed, and may have waited
 * out its whole limit first.
 */
function whatItTook(tests) {
  if (!tests.every(test => test.first === null && (test.state === 'passed' || test.state === 'skipped'))) return null;
  return { seconds: Math.round(tests.reduce((sum, test) => sum + (test.ms ?? 0), 0) / 1000), tests: tests.length };
}

/** Whether `test` passed at once and near its limit. A test without a limit (0) is never near it. */
const isNearItsLimit = test => test.first === null && test.state === 'passed' && test.limitMs > 0 && test.ms > test.limitMs * NEAR_ITS_LIMIT;

/**
 * @typedef {object} Selection - What one Playwright process runs
 * @property {string} name - What a failure of the whole process is called
 * @property {string[]} arguments - Playwright's, after `test`, without a time limit
 * @property {Record<string, string | undefined>} environment
 */

/**
 * @param {object} options
 * @param {string} options.root - The repository, Playwright's working directory
 * @param {string} options.playwright - Playwright's command line module
 * @param {Record<string, string | undefined>} options.environment - The part's
 * @param {number | null} options.timeLimitMs - The part's whole time, or null
 * @param {(environment: Record<string, string | undefined>) => Record<string, string | undefined>} options.onFreePorts -
 *   The environment with a pair of ports nothing holds, asked for each try
 */
export function openBrowserRuns({ root: typed, playwright, environment, timeLimitMs, onFreePorts }) {
  // Playwright names a file by its real path, so names from the root are short only from the root's own real path.
  const root = realpathSync(typed);
  // Monotonic: a stepped wall clock is no time of the part's.
  const endsAt = timeLimitMs === null ? null : performance.now() + timeLimitMs;
  const again = triesAgain(environment);
  const record = again ? openRecord(root, 'browser', environment) : null;
  /** What makes the part red, a line each. */
  const failures = [];
  /** What failed or never ran, waiting to be tried alone. */
  let waiting = [];
  let redForCertain = 0;
  /** The signal that stopped this part, after which nothing starts any more. */
  let stoppedBy = null;

  // Playwright reads a limit of 0 as none.
  const remainingMs = () => (endsAt === null ? null : Math.max(0, Math.floor(endsAt - performance.now())));
  const isOver = () => remainingMs() === 0;
  /** Why nothing may start any more, or null. */
  const endedBecause = () => {
    if (stoppedBy !== null) return `the part was stopped by ${stoppedBy}`;
    return isOver() ? `the part's ${timeLimitMs} ms were over` : null;
  };

  /** One Playwright process on `selection`, or on the tests `ids` of it. */
  async function play(selection, ids = null) {
    const limit = remainingMs();
    const scratch = mkdtempSync(path.join(tmpdir(), 'cellucid-run-'));
    try {
      const only = path.join(scratch, 'tests.json');
      const written = path.join(scratch, 'run.jsonl');
      if (ids !== null) writeFileSync(only, JSON.stringify({ status: 'failed', failedTests: ids }));
      const result = await runNode([
        playwright, 'test',
        ...(limit === null ? [] : [`--global-timeout=${Math.max(1, limit)}`]),
        ...(again ? ['--update-snapshots=none'] : []),
        ...(ids === null ? [] : ['--last-failed', `--last-failed-file=${only}`]),
        ...selection.arguments,
      ], {
        cwd: root,
        env: again ? { ...selection.environment, [RUN_RECORD_VARIABLE]: written } : selection.environment,
      }, signal => { stoppedBy = signal; });
      return { ...result, ...(again ? readRunRecord(written) : { tests: new Map(), errors: [], status: null }), exit: result.status };
    } finally {
      removeScratch(scratch);
    }
  }

  const relative = file => relativePath(root, file);

  /** Where a test is, as the record says it. */
  const named = test => ({ file: relative(test.file), line: test.line, spec: test.spec === test.file ? null : relative(test.spec), title: test.title });

  /** Put a test's outcome in the record. */
  function note(outcome, test, first, tries, why = null) {
    record.add({
      outcome,
      ...named(test),
      engine: test.engine,
      error: inShort(first.error ?? why),
      tries,
      why,
      evidence: first.evidence.map(relative),
    });
  }

  const say = line => console.log(`[second tries] ${line}`);
  const called = test => `[${test.engine}] ${relative(test.spec)} › ${test.title}`;

  /**
   * Run `selection` until a run of it ends with a report and no error outside
   * its tests, and keep what each test came to; `why` says what kept it from
   * that, or is null. A run that broke is followed by one of the tests it did
   * not finish, a serial group whole (all of them, when it finished every one
   * or never said which it holds).
   */
  async function runWhole(selection) {
    const tests = new Map();
    const broke = [];
    let ids = null;
    for (let tries = 1; ; tries += 1) {
      const run = await play(tries === 1 ? selection : { ...selection, environment: onFreePorts(selection.environment) }, ids);
      for (const [id, test] of run.tests) {
        const before = tests.get(id);
        // Cut by the time limit or by a signal to the part, a test has not failed; cut because Playwright ended, it has.
        const failed = test.state === 'failed' || (test.state === 'cut' && run.status !== 'timedout' && stoppedBy === null);
        const unserved = test.state === 'unserved';
        tests.set(id, {
          ...test,
          state: failed ? 'failed' : unserved ? 'unrun' : test.state,
          runs: (before?.runs ?? 0) + (test.state === 'unrun' || unserved ? 0 : 1),
          first: before?.first ?? (failed ? { error: test.error ?? 'the run ended while this test was running', evidence: test.evidence } : null),
        });
      }
      const reported = run.status === 'passed' || run.status === 'failed';
      const explained = run.exit === 0 || [...run.tests.values()].some(test => test.state === 'failed');
      if (reported && run.errors.length === 0 && explained) return { tests, broke, why: null };
      if (run.status === 'timedout') return { tests, broke, why: `the part's ${timeLimitMs} ms were over` };
      if (stoppedBy !== null) return { tests, broke, why: endedBecause() };
      broke.push(run.errors[0] ?? (reported ? 'the run failed and named no test' : `the run ended without a report (${run.termination})`));
      if (tries === BROWSER_TRIES) return { tests, broke, why: `it broke ${tries} times: ${inShort(broke.at(-1))}` };
      if (isOver()) return { tests, broke, why: endedBecause() };
      const unrun = [...tests.values()].filter(test => test.state === 'unrun');
      const groups = new Set(unrun.map(test => test.group).filter(group => group !== null));
      const unfinished = [...tests.values()].filter(test => test.state === 'unrun' || groups.has(test.group)).map(test => test.id);
      ids = unfinished.length > 0 ? unfinished : null;
      say(`${selection.name}: ${inShort(broke.at(-1))}. ${ids === null ? 'It' : `Its ${ids.length} unfinished tests`} will run again.`);
    }
  }

  /**
   * Run `selection` for the first time. Returns whether everything in it
   * passed; what did not waits for `tryAgain`.
   *
   * @param {Selection} selection
   * @returns {Promise<boolean>}
   */
  async function run(selection) {
    if (endedBecause() !== null) {
      failures.push(`${selection.name} (not run: ${endedBecause()})`);
      return false;
    }
    if (!again) {
      const { exit, termination } = await play(selection);
      if (exit !== 0) failures.push(`${selection.name} (${termination})`);
      return exit === 0;
    }

    const { tests, broke, why } = await runWhole(selection);
    const whole = why === null;
    const all = [...tests.values()];
    const ran = all.filter(test => test.runs > 0);
    for (const engine of new Set(ran.map(test => test.engine))) {
      const files = [...new Set(ran.filter(test => test.engine === engine).map(test => test.spec))];
      record.ran(engine, files.map(relative), Object.fromEntries(files.flatMap(file => {
        const took = whatItTook(all.filter(test => test.engine === engine && test.spec === file));
        return took === null ? [] : [[relative(file), took]];
      })), ran.filter(test => test.engine === engine && isNearItsLimit(test)).map(test => ({ ...named(test), seconds: Math.round(test.ms / 1000), limit: Math.round(test.limitMs / 1000) })));
    }
    if (broke.length > 0) {
      const outside = { file: path.join(root, 'playwright.config.mjs'), spec: path.join(root, 'playwright.config.mjs'), line: null, engine: all[0]?.engine ?? null, title: `the run itself, outside its tests: ${selection.name}` };
      note(whole ? 'unstable' : 'red', outside, { error: broke[0], evidence: [] }, broke.length + (whole ? 1 : 0));
    }
    if (!whole) {
      const left = all.filter(test => test.state === 'cut' || test.state === 'unrun');
      failures.push(`${selection.name} (${why}; ${left.length} tests cut or not run)`);
      for (const test of left.filter(candidate => candidate.state === 'cut')) note('red', test, { error: null, evidence: test.evidence }, test.runs, why);
    }

    const units = new Map();
    for (const test of all) {
      // A failure is answered by a pass alone, never by a test that then skips itself.
      const waits = test.state === 'failed' || (test.state === 'skipped' && test.first !== null) || (whole && test.state === 'unrun');
      if (!waits) {
        // It failed in a run that broke, and passed in the one after it.
        if (test.first !== null && test.state === 'passed') note('unstable', test, test.first, test.runs);
        continue;
      }
      const key = test.group ?? test.id;
      if (units.has(key)) continue;
      units.set(key, { selection, tests: test.group === null ? [test] : all.filter(other => other.group === test.group) });
    }
    waiting.push(...units.values());
    return whole && units.size === 0;
  }

  /** Why nothing is tried again any more, or null. */
  function closedBecause() {
    if (endedBecause() !== null) return endedBecause();
    if (redForCertain >= RED_FOR_CERTAIN) return `${redForCertain} tests had failed every time, so the part was red already`;
    return null;
  }

  /** Try one test, or one serial group, until it passes or has run `BROWSER_TRIES` times. */
  async function tryUnit({ selection, tests }) {
    let current = new Map(tests.map(test => [test.id, test]));
    const ids = [...current.keys()];
    const names = tests.length === 1 ? called(tests[0]) : `${called(tests[0])} and the ${tests.length - 1} other tests of its serial group`;
    let runs = Math.max(...tests.map(test => test.runs));
    let why = null;
    let passed = false;
    while (!passed && runs < BROWSER_TRIES) {
      why = closedBecause();
      if (why !== null) break;
      runs += 1;
      say(`${names}: alone, run ${runs} of ${BROWSER_TRIES}.`);
      const result = await play({ ...selection, environment: onFreePorts(selection.environment) }, ids);
      current = new Map(tests.map(test => {
        const before = current.get(test.id);
        const now = result.tests.get(test.id);
        const failed = now === undefined || ['failed', 'cut', 'unserved'].includes(now.state);
        return [test.id, {
          ...before,
          state: now?.state ?? 'unrun',
          runs: before.runs + (now === undefined || now.state === 'unrun' ? 0 : 1),
          first: before.first ?? (failed ? { error: now?.error ?? result.errors[0] ?? `the run ended without a report (${result.termination})`, evidence: now?.evidence ?? [] } : null),
        }];
      }));
      passed = result.exit === 0 && [...current.values()].every(test => test.state === 'passed' || (test.state === 'skipped' && test.first === null));
      if (!passed && (result.status === 'timedout' || stoppedBy !== null)) {
        why = stoppedBy === null ? `the part's ${timeLimitMs} ms ended its last try` : endedBecause();
        break;
      }
    }

    const failedOnce = [...current.values()].filter(test => test.first !== null);
    if (passed) {
      for (const test of failedOnce) {
        note('unstable', test, test.first, test.runs);
        say(`${called(test)} is unstable: it failed first (${inShort(test.first.error)}) and passed on run ${test.runs}.`);
      }
      return;
    }
    if (why === null) redForCertain += 1;
    for (const test of failedOnce) note('red', test, test.first, test.runs, why);
    if (failedOnce.length === 0) note('red', tests[0], { error: null, evidence: [] }, 0, why);
    failures.push(`${names} (${why === null ? `it passed in none of its ${runs} runs` : `not tried ${BROWSER_TRIES} times: ${why}`})`);
  }

  return {
    run,
    timeIsOver: () => endedBecause() !== null,

    /** Try what has failed so far again, each alone. */
    async tryAgain() {
      const units = waiting;
      waiting = [];
      for (const unit of units) await tryUnit(unit);
    },

    /** What makes the part red, a line each; none when it is green. */
    failures: () => [...failures],
  };
}
