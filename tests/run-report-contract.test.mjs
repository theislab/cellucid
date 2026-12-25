/**
 * The last job of the test workflow says which parts are not green, how long
 * the run took, which tests failed on one system alone, and what is new since
 * the run before (`scripts/report-run.mjs`): a part that ran out of time leaves
 * no record of a test, a red run that repeats the last one reads as that and
 * not as a new defect, and one that came with new machines says so.
 */
// It runs the script, with a `gh` of its own, as a child process.
import './helpers/process-of-its-own.mjs';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { NIGHTS } from '../scripts/lib/night.mjs';
import { longNight, runSummary } from '../scripts/report-run.mjs';
import { joinedRecord } from '../scripts/report-second-tries.mjs';
import { specsOfSet } from '../scripts/test-suites.mjs';
import { SPEC, partRecord, tried } from './helpers/part-records.mjs';
import { runChild } from './helpers/sync-child.mjs';

const job = (name, conclusion, steps = []) => ({ name, conclusion, html_url: `https://github.com/a/b/job/${encodeURIComponent(name)}`, steps });
/** A test that failed in each of the parts `parts`. */
const found = (outcome, title, { line = 3, parts = ['chromium, Linux'] } = {}) => ({ parts, test: tried(outcome, title, { line }) });
/** The joined record of a run whose spec ran in the parts of `images`, each by its engine and system, on that image. */
const RAN = { 'chromium, Linux': '1', 'webkit, Linux': '1' };
const joined = (all, images = RAN) => joinedRecord([...new Set([...Object.keys(images), ...all.flatMap(one => one.parts)])].map(name => {
  const [engine, system] = name.split(', ');
  return partRecord(name, { engine, system, image: images[name], tests: all.filter(one => one.parts.includes(name)).map(one => ({ ...one.test, engine })) });
}));
/** The cells of the rows of the first table of `text`, below its heads. */
const rowsOf = text => text.split('\n').filter(line => line.startsWith('| ')).slice(2).map(line => line.slice(2, -2).split(' | '));

test('a run names each part that is not green, how it ended and at which step, and counts no part that did not run', () => {
  const text = runSummary({
    jobs: [
      job('one', 'success'),
      job('two|a', 'failure', [{ name: 'Check out', conclusion: 'success' }, { name: 'Run it', conclusion: 'failure' }]),
      job('three', 'timed_out'),
      job('left out', 'skipped'),
      job('this one', null),
    ],
    record: null,
  });
  assert.match(text, /not green: 2 of 3/);
  const rows = rowsOf(text);
  assert.equal(rows.length, 2);
  assert.ok(rows[0][0].includes('two\\') && rows[0].at(-1).includes('Run it'), 'the part, its name as it is, and its step');
  assert.ok(rows[1][0].startsWith('[three](https://github.com/'));
  assert.notEqual(rows[0].at(-2), rows[1][1], 'a part out of time ended otherwise than one that failed');
  assert.match(runSummary({ jobs: [job('one', 'success')], record: joined([]) }), /green: 1$/);
});

test('a run says how long it took, which part took longest and which waited longest for a machine', () => {
  const at = minute => new Date(Date.UTC(2027, 0, 1, 10, minute)).toISOString();
  const part = (name, asked, started, ended) => ({ ...job(name, 'success'), created_at: at(asked), started_at: at(started), completed_at: ended === null ? null : at(ended) });
  const text = runSummary({ jobs: [part('Linux', 0, 1, 18), part('a Mac', 0, 12, 32), part('the next Mac', 2, 20, 30), part('this one', 32, 33, null)], record: null });
  assert.match(text, /took 32 minutes\. The longest part, a Mac: 20 minutes\..*machine, the next Mac: 18 minutes\./);
});

test('a test that failed on macOS or Windows and passed on Linux in the same engine is named beside what stands in for that system', () => {
  const inARun = (kind, more = []) => runSummary({
    kind,
    jobs: [job('one', 'failure')],
    record: joined([
      ...more,
      found('red', 'the Mac alone', { parts: ['webkit, macOS'] }),
      found('unstable', 'Windows alone', { parts: ['chromium, Windows'] }),
      found('red', 'Linux too', { parts: ['webkit, macOS', 'webkit, Linux'] }),
      found('red', 'an engine Linux did not run', { parts: ['firefox, macOS'] }),
      found('red', 'both of them', { parts: ['webkit, macOS', 'chromium, Windows'] }),
    ]),
  });
  // A spec no Linux part of the run held: at night, the push of the commit has asked Chromium there, and no other engine.
  const elsewhere = ['chromium', 'firefox'].map(engine => ({ parts: [`${engine}, macOS`], test: { ...tried('red', `not on Linux in ${engine}`), file: 'tests/browser/b.spec.mjs', spec: null } }));
  assert.ok(!inARun('push', elsewhere).includes('- tests/browser/b.spec.mjs'));
  const atNight = inARun('night', elsewhere).split('\n').filter(line => line.startsWith('- tests/browser/b.spec.mjs'));
  assert.deepEqual(atNight, ['- tests/browser/b.spec.mjs:7 not on Linux in chromium']);
  const [, mac, windows] = inARun('push').split(/### Failed on /);
  assert.deepEqual([mac, windows].map(part => part.split('\n').filter(line => line.startsWith('- '))), [[`- ${SPEC}:3 the Mac alone`], [`- ${SPEC}:3 Windows alone`]]);
  // Each names a file of the repository to teach.
  for (const part of [mac, windows]) {
    const files = [...part.matchAll(/`((?:scripts|tests)\/[^`]+)`/g)].map(([, file]) => file);
    assert.ok(files.length > 1);
    for (const file of files) assert.ok(existsSync(new URL(`../${file}`, import.meta.url)), file);
  }
});

test('a night that took longer than it is planned to says so, and what ended last; a push that did says nothing', () => {
  const at = minute => new Date(Date.UTC(2027, 0, 1, 3, minute)).toISOString();
  const part = (name, started, ended) => ({ ...job(name, 'success'), created_at: at(0), started_at: at(started), completed_at: ended === null ? null : at(ended) });
  // It waited behind a push for its first machine: that is not the night's length.
  const ends = minute => [part('one', 40, 50), part('a long one', 60, 40 + minute), part('this one', 200, null)];
  for (const [kind, most] of ['night', 'night-and-push'].map(one => [one, NIGHTS[one].minutes])) {
    assert.equal(longNight(ends(most), kind), null, kind);
    const said = longNight(ends(most + 1), kind);
    assert.match(said, new RegExp(`${most + 1} minutes.*\\b${most}\\b.*a long one`), kind);
    assert.ok(runSummary({ jobs: ends(most + 1), record: null, kind }).includes(`${most + 1} minutes, and is planned`), kind);
  }
  for (const kind of ['push', 'pull_request', 'whole', '']) assert.equal(longNight(ends(1000), kind), null, kind);
});

test('Sunday\'s run names the failures no push and no other night would have shown there', () => {
  const file = name => `tests/browser/${name}.spec.mjs`;
  // What every night asks of a Mac, what a push asks there in one engine, and what nobody asks there but on Sunday.
  const [atNight] = specsOfSet('mac-night', 'chromium').filter(one => !specsOfSet('mac', 'webkit').includes(one)).map(one => path.basename(one, '.spec.mjs'));
  const [aPush, another] = specsOfSet('mac', 'webkit').filter(one => !specsOfSet('mac-night', 'firefox').includes(one)).map(one => path.basename(one, '.spec.mjs'));
  const inPart = (where, name) => ({ parts: [where], test: { ...tried('red', name), file: file(name) } });
  const all = [
    inPart('chromium, macOS', atNight), inPart('webkit, macOS', aPush), inPart('firefox, macOS', another), inPart('chromium, Windows', 'nobody-asks-this'),
    { parts: ['chromium, Windows', 'chromium, Linux'], test: { ...tried('red', 'Linux too'), file: file('nobody-asks-this') } },
    inPart('Node, macOS', 'a contract'),
  ];
  all.at(-1).test.file = 'tests/a.test.mjs';
  const record = joined(all);
  const named = kind => (runSummary({ jobs: [job('one', 'failure')], record, kind }).split('### Asked there on Sundays alone')[1] ?? '').split('\n').filter(line => line.startsWith('- '));
  assert.deepEqual(named('whole'), [`- ${file(another)}:7 ${another} (firefox, macOS)`, `- ${file('nobody-asks-this')}:7 nobody-asks-this (chromium, Windows)`]);
  assert.deepEqual(named('night'), []);
});

test('a run says of each red part, each red or unstable test and each system\'s machine whether the run before had it', () => {
  const before = {
    url: 'https://github.com/a/b/runs/1',
    jobs: [job('one', 'failure'), job('two', 'success')],
    // The same test, a line further down since.
    record: joined([found('red', 'stays'), found('red', 'gone'), found('unstable', 'shaky')], { ...RAN, 'webkit, macOS': '1' }),
  };
  const jobs = [job('one', 'failure'), job('two', 'failure'), job('three', 'cancelled')];
  // GitHub renews an image while a run lasts: two parts of one system may have two of them.
  const images = { ...RAN, 'webkit, macOS': '1', 'chromium, macOS': '2', 'chromium, Windows': '1' };
  const text = runSummary({ jobs, record: joined([found('red', 'stays', { line: 9 }), found('red', 'fresh'), found('unstable', 'shaky')], images) }, before);
  assert.deepEqual(rowsOf(text).map(row => row.at(-1)), ['red too', 'green', 'no such part']);
  assert.ok(text.includes(before.url));
  assert.match(text, /Red tests: 2, of which 1 the run before too and 1 not; 1 of/);
  assert.match(text, /Unstable tests: 1, of which 1 the run before too and 0 not; 0 of/);
  const [fresh, machine, ...others] = text.split('\n').filter(line => line.startsWith('- '));
  assert.deepEqual([fresh, others], [`- ${SPEC}:3 fresh`, []]);
  const [now, then] = machine.split(' (before: ');
  assert.match(now, /^- macOS: .*macos 1.*; .*macos 2/);
  assert.match(then, /macos 1/);
  assert.doesNotMatch(then, /macos 2/);

  // A run without a record has its parts compared, and its tests called neither new nor gone.
  for (const [record, then] of [[null, before], [joined([]), { ...before, record: null }]]) {
    const parts = runSummary({ jobs, record }, then);
    assert.equal(rowsOf(parts).length, 3);
    assert.doesNotMatch(parts, /of which/);
  }
});

test('a night is compared with the one before it that asked something', { skip: process.platform === 'win32' && '`gh` is a shell script here, which Windows does not start' }, t => {
  const folder = mkdtempSync(path.join(tmpdir(), 'cellucid-report-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const answer = (name, value) => writeFileSync(path.join(folder, name), JSON.stringify(value));
  const jobs = { 9: ['success', 'failure'], 8: ['success', 'skipped'], 7: ['success', 'failure'], 6: ['success', 'success'] };
  for (const [id, ended] of Object.entries(jobs)) answer(`jobs-${id}`, [{ jobs: ended.map((conclusion, at) => job(['first', 'a part'][at], conclusion)) }]);
  answer('run', { display_title: 'Nightly' });
  // The newest did nothing, for a night of its commit had ended; Sunday's is of another kind.
  answer('runs', { workflow_runs: [[8, 'Nightly'], [6, 'Weekly'], [7, 'Nightly']].map(([id, display_title]) => ({ id, display_title, conclusion: 'success', html_url: `https://github.test/runs/${id}` })) });
  answer('artifacts', { artifacts: [] });
  writeFileSync(path.join(folder, 'gh'), `#!/bin/sh
cd ${JSON.stringify(folder)} || exit 1
case "$*" in
  *test.yml/runs*) cat runs ;;
  */jobs*) id=\${4#*runs/}; cat "jobs-\${id%%/*}" ;;
  */artifacts*) cat artifacts ;;
  *runs/9) cat run ;;
  *) echo "unexpected: $*" >&2; exit 1 ;;
esac
`);
  chmodSync(path.join(folder, 'gh'), 0o755);
  const said = runChild(process.execPath, [fileURLToPath(new URL('../scripts/report-run.mjs', import.meta.url))], {
    encoding: 'utf8',
    env: {
      ...process.env, PATH: `${folder}${path.delimiter}${process.env.PATH}`, GITHUB_REPOSITORY: 'a/b', GITHUB_RUN_ID: '9', GITHUB_EVENT_NAME: 'schedule', GITHUB_REF_NAME: 'main', CELLUCID_RUN_KIND: 'night',
      GITHUB_STEP_SUMMARY: '',
    },
  });
  assert.equal(said.status, 0, said.stderr);
  assert.match(said.stdout, /https:\/\/github\.test\/runs\/7/);
  assert.deepEqual(rowsOf(said.stdout).map(row => row.at(-1)), ['red too']);
});
