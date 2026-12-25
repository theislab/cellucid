/**
 * A Playwright reporter that writes what became of each test of a run, as it
 * happens, for the runner that decides what to try again
 * (`scripts/lib/browser-runs.mjs`): one JSON object a line, in the file
 * `CELLUCID_BROWSER_RUN_RECORD` names (`playwright.config.mjs` adds the
 * reporter where it is set). Written line by line, so a run whose process ends
 * before its report still says which tests it had finished and which one it was
 * running.
 *
 * @module scripts/lib/browser-run-record
 */

import { appendFileSync, readFileSync } from 'node:fs';
import { connect } from 'node:net';
import path from 'node:path';

/** Names the file a run writes its record to; set by the runner for each Playwright it starts. */
export const RUN_RECORD_VARIABLE = 'CELLUCID_BROWSER_RUN_RECORD';

/**
 * What became of a test:
 * - `passed`, or `skipped` because the test says so;
 * - `failed`;
 * - `cut`: it was running when the run was ended;
 * - `unrun`: it never ran, because what comes before it in its group failed
 *   (an earlier test of a serial group, a `beforeAll`) or the run ended first.
 */
function stateOf(test) {
  const outcome = test.outcome();
  if (outcome !== 'skipped') return outcome === 'expected' ? 'passed' : 'failed';
  if (test.results.some(result => result.status === 'interrupted')) return 'cut';
  return test.results.length === 0 || test.expectedStatus !== 'skipped' ? 'unrun' : 'skipped';
}

/**
 * The outermost suite around `test` whose tests run in order and depend on
 * each other (`test.describe.serial`, `mode: 'serial'`), or null: such a group
 * is tried again whole, as Playwright's own retries do. The mode is not in the
 * reporter's public types; `tests/browser-second-tries-contract.test.mjs` runs
 * a serial group through it.
 */
function serialGroupOf(test) {
  let group = null;
  for (let suite = test.parent; suite; suite = suite.parent) {
    if (suite._parallelMode === 'serial') group = suite;
  }
  return group;
}

/** The spec file whose loading declared `test`, which a helper module's `test()` call is not in. */
function specOf(test) {
  for (let suite = test.parent; suite; suite = suite.parent) {
    if (suite.type === 'file') return suite.location?.file ?? test.location.file;
  }
  return test.location.file;
}

/** The test's own titles, without its project and its file. */
const titlesOf = test => test.titlePath().slice(3).join(' › ');

/**
 * Whether nothing listens at `address` any more: the connection is refused.
 *
 * @param {URL} address
 * @returns {Promise<boolean>}
 */
function isGone(address) {
  return new Promise(resolve => {
    const socket = connect({ host: address.hostname, port: Number(address.port) });
    socket.on('connect', () => {
      socket.destroy();
      resolve(false);
    });
    socket.on('error', error => resolve(error.code === 'ECONNREFUSED'));
  });
}

export default class BrowserRunRecord {
  #file = process.env[RUN_RECORD_VARIABLE];
  /** Where the run's web server listens, or null for a run without one. */
  #server = null;
  /** The questions asked of it that have no answer yet. */
  #asked = [];

  #write(entry) {
    appendFileSync(this.#file, `${JSON.stringify(entry)}\n`);
  }

  printsToStdio() {
    return false;
  }

  onBegin(config, suite) {
    if (config.webServer) this.#server = new URL(config.webServer.url);
    const groups = new Map();
    this.#write({
      type: 'begin',
      tests: suite.allTests().map(test => {
        const group = serialGroupOf(test);
        if (group !== null && !groups.has(group)) groups.set(group, `serial ${groups.size}`);
        return {
          id: test.id,
          engine: test.parent.project()?.name ?? null,
          file: test.location.file,
          line: test.location.line,
          spec: specOf(test),
          title: titlesOf(test),
          group: group === null ? null : groups.get(group),
        };
      }),
    });
  }

  onTestBegin(test) {
    this.#write({ type: 'running', id: test.id });
  }

  onTestEnd(test, result) {
    this.#write({
      type: 'test',
      id: test.id,
      state: stateOf(test),
      ms: result.duration,
      limitMs: test.timeout,
      error: result.error?.message ?? result.error?.value ?? null,
      evidence: result.attachments.filter(attachment => attachment.path !== undefined).map(attachment => path.resolve(attachment.path)),
    });
    // Asked now, while Playwright, which ends the server with the run, has not.
    if (this.#server !== null && stateOf(test) === 'failed') {
      this.#asked.push(isGone(this.#server).then(gone => {
        if (gone) this.#write({ type: 'unserved', id: test.id });
      }));
    }
  }

  onError(error) {
    this.#write({ type: 'error', message: error.message ?? error.value ?? 'an error without a message' });
  }

  async onEnd(result) {
    await Promise.all(this.#asked);
    this.#write({ type: 'end', status: result.status });
  }
}

/**
 * What the run that wrote `file` came to. A test that was running when the
 * process ended without a report is `cut`, one it never reached `unrun`, and
 * one that failed when the web server had ended `unserved`. `ms` is how long a
 * test took that ended, its hooks and fixtures with it, and `limitMs` how long
 * it might (0: as long as it likes).
 *
 * @param {string} file
 * @returns {{
 *   tests: Map<string, object>,
 *   errors: string[], What went wrong outside the tests
 *   status: string | null,
 * }} `status` is Playwright's (`passed`, `failed`, `timedout`, `interrupted`),
 *   or null for a run that ended before its report
 */
export function readRunRecord(file) {
  const tests = new Map();
  const errors = [];
  let status = null;
  let text = '';
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    // A run that could not start its server or read its config wrote nothing.
    if (error?.code !== 'ENOENT') throw error;
  }
  // The text after the last newline is an entry the process did not finish writing.
  for (const line of text.split('\n').slice(0, -1)) {
    const entry = JSON.parse(line);
    if (entry.type === 'begin') {
      for (const test of entry.tests) tests.set(test.id, { ...test, state: 'unrun', ms: null, limitMs: null, error: null, evidence: [] });
    } else if (entry.type === 'running') {
      tests.get(entry.id).state = 'cut';
    } else if (entry.type === 'test') {
      Object.assign(tests.get(entry.id), { state: entry.state, ms: entry.ms, limitMs: entry.limitMs, error: entry.error, evidence: entry.evidence });
    } else if (entry.type === 'unserved') {
      const test = tests.get(entry.id);
      if (![...tests.values()].some(other => other.state === 'unserved')) errors.push(`the web server had ended when "${test.title}" failed: ${test.error}`);
      test.state = 'unserved';
    } else if (entry.type === 'error') {
      errors.push(entry.message);
    } else {
      status = entry.status;
    }
  }
  return { tests, errors, status };
}
