/**
 * A night of the test workflow asks nothing of a commit whose night has ended,
 * and leaves out what the push of its commit was asked only where that push was
 * answered in every part (`scripts/what-a-night-asks.py`): a run that still goes
 * on, one a newer push ended, a part that never got a machine or lost it, no run
 * at all, and a GitHub that does not say each leave the asking to the night.
 */
// It runs the script, with a `gh` of its own, as child processes.
import './helpers/process-of-its-own.mjs';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';

import { runChild } from './helpers/sync-child.mjs';

const SCRIPT = fileURLToPath(new URL('../scripts/what-a-night-asks.py', import.meta.url));
const FOLDER = mkdtempSync(path.join(tmpdir(), 'cellucid-night-'));
after(() => rmSync(FOLDER, { recursive: true, force: true }));
// `gh` is a shell script here, which Windows does not start.
const PYTHON = process.platform === 'win32' ? undefined
  : ['python3', 'python'].find(name => runChild(name, ['-c', 'import sys; sys.exit(sys.version_info < (3, 9))']).status === 0);

const COMMIT = 'c'.repeat(40);
/** A run of `event`, as GitHub lists it, whose parts ended as each page of `pages` says. */
const run = (event, conclusion, pages = [], status = 'completed') => ({ event, conclusion, status, pages });
/** A part as GitHub gives it: one that `lost` its machine is a failure in which no step failed. */
const partOf = ended => ({ conclusion: ended === 'lost' ? 'failure' : ended, steps: [{ conclusion: 'success' }, { conclusion: ended === 'lost' ? null : ended }] });
/** The first job, which runs in every night. */
const FIRST = 'success';

/** What the script prints where GitHub lists `runs` of `COMMIT`, the newest first, and what it says of it on the run's page. */
function asks(runs, gh = '', event = 'schedule') {
  const answer = (name, value) => writeFileSync(path.join(FOLDER, name), JSON.stringify(value));
  answer('runs', { workflow_runs: runs.map(({ event, conclusion, status }, id) => ({ id, event, conclusion, status, created_at: '2027-01-02T03:17:00Z' })) });
  runs.forEach(({ pages }, id) => pages.forEach((page, at) => answer(`jobs-${id}-${at + 1}`, { total_count: pages.flat().length, jobs: page.map(partOf) })));
  writeFileSync(path.join(FOLDER, 'gh'), `#!/bin/sh
cd ${JSON.stringify(FOLDER)} || exit 1
${gh}
case "$*" in
  *"test.yml/runs?head_sha=${COMMIT}&"*) cat runs ;;
  *"/jobs?filter=latest&"*) id=\${2#*runs/}; cat "jobs-\${id%%/*}-\${2##*page=}" ;;
  *) echo "unexpected: $*" >&2; exit 1 ;;
esac
`);
  chmodSync(path.join(FOLDER, 'gh'), 0o755);
  const page = path.join(FOLDER, 'summary');
  writeFileSync(page, '');
  const said = runChild(PYTHON, [SCRIPT, COMMIT], {
    encoding: 'utf8', env: { ...process.env, PATH: `${FOLDER}${path.delimiter}${process.env.PATH}`, PYTHONDONTWRITEBYTECODE: '1', GITHUB_STEP_SUMMARY: page, GITHUB_EVENT_NAME: event },
  });
  assert.equal(said.status, 0, said.stderr);
  // One line for the step's outputs, and one for a person on the run's page.
  assert.match(said.stdout, /^run=[a-z-]+\n$/);
  assert.match(readFileSync(page, 'utf8'), said.stdout === 'run=nothing\n' ? /^Nothing new since 2027-01-02: [^\n]+\.\n$/ : /^[^\n]+\.\n$/, 'GitHub calls that run a success: its page says at once that it is none');
  assert.ok(said.stderr.endsWith(readFileSync(page, 'utf8')));
  return said.stdout.trim().slice(4);
}

const NO_PYTHON = { skip: PYTHON === undefined && 'no Python 3.9 or later beside a POSIX shell' };

test('a night leaves out what a push of the same commit was asked and answered, and asks it itself where none was', NO_PYTHON, () => {
  assert.equal(asks([run('push', 'success', [[FIRST, 'success', 'skipped']])]), 'night');
  assert.equal(asks([run('push', 'failure', [[FIRST, 'failure', 'skipped']])]), 'night', 'a red part is the push\'s to say');
  assert.equal(asks([run('push', 'cancelled'), run('push', 'success', [[FIRST, 'success']])]), 'night', 'an older run of the commit answered');

  assert.equal(asks([]), 'night-and-push', 'no push');
  assert.equal(asks([run('push', null, [], 'in_progress')]), 'night-and-push', 'it still goes on');
  assert.equal(asks([run('push', 'cancelled')]), 'night-and-push', 'a newer push ended it');
  assert.equal(asks([run('push', 'failure', [Array(100).fill('success'), ['success', 'cancelled']])]), 'night-and-push', 'a part was stopped, on the second page');
  assert.equal(asks([run('push', 'failure', [[FIRST, 'failure', 'timed_out']])]), 'night-and-push', 'a part ran out of time');
  assert.equal(asks([run('push', 'failure', [[FIRST, 'success', 'lost']])]), 'night-and-push', 'GitHub lost the machine of a part');
  assert.equal(asks([run('pull_request', 'success', [[FIRST, 'success']])]), 'night-and-push', 'a pull request is tested merged with main');
  assert.equal(asks([], 'echo "HTTP 401: Bad credentials" >&2; exit 1'), 'night-and-push', 'GitHub does not say');
});

test('a night asks nothing of a commit whose night has ended, green or red, or that a run by hand answered', NO_PYTHON, () => {
  const push = run('push', 'success', [[FIRST, 'success']]);
  const empty = run('schedule', 'success', [[FIRST, 'skipped', 'skipped']]);
  const thisOne = run('schedule', null, [], 'in_progress');
  for (const event of ['schedule', 'workflow_dispatch']) {
    for (const conclusion of ['success', 'failure']) assert.equal(asks([thisOne, run(event, conclusion, [[FIRST, 'success', conclusion]]), push]), 'nothing', `${event}: ${conclusion}`);
    // Without an answer in some part it did not end, and tonight's runs as any other.
    for (const ended of ['cancelled', 'timed_out', 'lost']) assert.equal(asks([thisOne, run(event, 'failure', [[FIRST, 'success', ended]]), push]), 'night', `${event}: ${ended}`);
    assert.equal(asks([thisOne, run(event, 'cancelled', [[FIRST, 'cancelled']])]), 'night-and-push', `${event}: cancelled, and no push`);
  }
  // Whoever starts one by hand wants its answer. It leaves out what the push was asked, as a night does.
  assert.equal(asks([run('schedule', 'success', [[FIRST, 'success']]), push], '', 'workflow_dispatch'), 'night');
  assert.equal(asks([run('schedule', 'success', [[FIRST, 'success']])], '', 'workflow_dispatch'), 'night-and-push');
  // A night that asked nothing is no night that ended: what counts is the one it went by.
  assert.equal(asks([thisOne, empty, empty, push]), 'night');
  assert.equal(asks([thisOne, empty, empty, run('schedule', 'failure', [[FIRST, 'failure']]), push]), 'nothing');
  assert.equal(asks([thisOne, run('schedule', 'success', [[FIRST, 'success']])], 'case "$*" in */jobs*) echo "HTTP 403: rate limit" >&2; exit 1 ;; esac'), 'night-and-push', 'GitHub does not say');
});
