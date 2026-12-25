/**
 * What a run says of its unstable and red tests: each part in its job's
 * summary, as annotations and as outputs for the steps after it, the whole run
 * in one table (`scripts/report-second-tries.mjs`), and the newest runs in one
 * list (`scripts/list-unstable-tests.py`), which reads what the whole run left.
 */
// It runs Python on the list.
import './helpers/process-of-its-own.mjs';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { inShort, openRecord, readRecords, triesAgain } from '../scripts/lib/second-tries.mjs';
import { annotationsOf, joinedRecord, summaryOf } from '../scripts/report-second-tries.mjs';
import { SPEC, near, partRecord, tried } from './helpers/part-records.mjs';
import { runChild } from './helpers/sync-child.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));

const part = (name, ...tests) => partRecord(name, { tests });

test('only "1" asks for second tries, and unset or empty for none', () => {
  assert.equal(triesAgain({ CELLUCID_SECOND_TRIES: '1' }), true);
  assert.equal(triesAgain({ CELLUCID_SECOND_TRIES: '' }), false);
  assert.equal(triesAgain({ CI: 'true' }), false);
  assert.throws(() => triesAgain({ CELLUCID_SECOND_TRIES: 'yes' }), { code: 'second-tries-switch' });
});

test('a record is on disk from the run\'s start and after each test, and every record below the folder is read', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'records-'));
  assert.deepEqual(readRecords(path.join(root, 'test-results')), []);
  const record = openRecord(root, 'browser', { CELLUCID_CI_PART: 'ubuntu-latest / webkit / shard 1/2', ImageOS: 'ubuntu26', ImageVersion: '20261214.1.0' });
  const read = () => readRecords(path.join(root, 'test-results'));
  assert.deepEqual(read().map(one => [one.kind, one.part, one.tests]), [['browser', 'ubuntu-latest / webkit / shard 1/2', []]]);
  assert.equal(read()[0].machine, `image ubuntu26 20261214.1.0, Node ${process.versions.node}`);
  record.ran('webkit', ['tests/browser/b.spec.mjs', 'tests/browser/a.spec.mjs', 'tests/browser/b.spec.mjs'], { 'tests/browser/a.spec.mjs': { seconds: 12, tests: 3 } });
  assert.deepEqual(read()[0].ran, [{ engine: 'webkit', files: ['tests/browser/a.spec.mjs', 'tests/browser/b.spec.mjs'], took: { 'tests/browser/a.spec.mjs': { seconds: 12, tests: 3 } }, near: [] }]);
  record.add(tried('unstable', 'is late'));
  assert.deepEqual(read()[0].tests.map(one => one.title), ['is late']);
});

test('an error is said by its first lines, on one line and without the terminal\'s colors', () => {
  assert.equal(inShort('\u001b[31mError: no\u001b[39m\n\n  at a\n  b\n  c\n  d'), 'Error: no | at a | b | c');
  assert.equal(inShort('x'.repeat(400)).length, 300);
});

test('a part\'s report escapes what a test says, for the summary and for the annotations', () => {
  const record = part('p', tried('unstable', 'a | b <c> `d`', { error: 'expected 50%\nof it' }), tried('red', 'fails', { tries: 1, why: 'no time' }));
  const [warning, error] = annotationsOf([record]);
  assert.equal(warning, '::warning file=tests/browser/a.spec.mjs,line=7,title=Unstable test::a | b <c> `d` (webkit, macOS): expected 50%25%0Aof it');
  assert.match(error, /^::error file=.*title=Red test::fails/);
  const row = summaryOf([record]).split('\n').find(line => line.includes('expected 50%'));
  assert.ok(row.includes('a \\| b &lt;c&gt; \\`d\\`'), row);
  assert.match(summaryOf([record]), /Not tried as often as it may be: no time/);
  assert.equal(summaryOf([part('p')]), '', 'nothing to say of a part where nothing failed');
});

test('a run\'s table holds a test once, with every part it was met in, and its record the files that ran, their seconds and the machines', () => {
  const records = [part('one', tried('unstable', 'is late')), part('two', tried('unstable', 'is late', { tries: 3 }), tried('red', 'fails'))];
  const contracts = partRecord('three', { kind: 'contract', system: 'Linux', engine: null, files: ['tests/b.test.mjs'] });
  const newer = partRecord('four', { image: '2', took: { [SPEC]: { seconds: 12, tests: 3 } } });
  const joined = joinedRecord([...records, contracts, newer]);
  assert.deepEqual(joined.ran, { 'webkit, macOS': [SPEC], 'Node, Linux': ['tests/b.test.mjs'] });
  assert.deepEqual(joined.machines, { macOS: [records[0].machine, newer.machine], Linux: [contracts.machine] });
  assert.notEqual(newer.machine, records[0].machine);
  assert.deepEqual(joined.took, [{ part: 'four', where: 'webkit, macOS', files: { [SPEC]: { seconds: 12, tests: 3 } } }]);
  assert.deepEqual(joinedRecord(records).tests.map(({ outcome, title, met }) => [outcome, title, met]), [
    ['unstable', 'is late', [{ part: 'one', where: 'webkit, macOS', tries: 2 }, { part: 'two', where: 'webkit, macOS', tries: 3 }]],
    ['red', 'fails', [{ part: 'two', where: 'webkit, macOS', tries: 2 }]],
  ]);
  assert.match(summaryOf(records), /Unstable tests: 1/);
});

// `gh` is a shell script here, which Windows does not start.
const PYTHON = process.platform === 'win32' ? undefined
  : ['python3', 'python'].find(name => runChild(name, ['-c', 'import sys; sys.exit(sys.version_info < (3, 9))']).status === 0);
const NO_PYTHON = { skip: PYTHON === undefined && 'no Python 3.9 or later beside a POSIX shell' };

/**
 * Run the list, or another script that reads the runs, over `records`, the
 * joined record of each run on GitHub (the newest first, null for a run that
 * left none), through a `gh` that answers from files. Run 1 is the oldest.
 * `endings` are the runs' conclusions where they are not all a success, and
 * `nights` the records of the nightlies, older than all of them.
 */
const NOTHING_ASKED = Symbol('a night whose first job alone ran');
function listOver(records, { endings = [], nights = [], byHand = [] } = {}) {
  const folder = mkdtempSync(path.join(tmpdir(), 'gh-'));
  const answers = path.join(folder, 'answers');
  mkdirSync(answers);
  const answer = (name, value) => writeFileSync(path.join(answers, name), JSON.stringify(value));
  const runs = records.map((record, index) => ({ record, id: records.length - index, day: `2027-01-0${records.length - index}`, conclusion: endings[index] ?? 'success' }));
  const nightly = nights.map((record, index) => ({ record, id: 101 + index, day: `2026-12-${20 - index}`, conclusion: 'success' }));
  const asked = byHand.map((record, index) => ({ record, id: 201 + index, day: `2026-12-${20 - index}`, conclusion: 'success' }));
  const listed = (some, event) => ({ workflow_runs: some.map(({ id, day, conclusion }) => ({ id, event, conclusion, created_at: `${day}T10:00:00Z`, html_url: `https://github.test/runs/${id}`, head_sha: `sha-${id}` })) });
  answer('runs', listed(runs, 'push'));
  answer('nights', listed(nightly, 'schedule'));
  answer('by-hand', listed(asked, 'workflow_dispatch'));
  for (const { record, id } of [...runs, ...nightly, ...asked]) {
    const left = record !== null && record !== NOTHING_ASKED;
    answer(`artifacts-${id}`, { artifacts: left ? [{ expired: false }] : [] });
    if (left) answer(`record-${id}`, record);
    answer(`first-jobs-${id}`, { jobs: ['success', record === NOTHING_ASKED ? 'skipped' : 'success'].map(conclusion => ({ conclusion })) });
    answer(`jobs-${id}`, [{ jobs: [{ name: 'one', html_url: `https://github.test/runs/${id}/job/9` }] }]);
  }
  const bin = path.join(folder, 'gh');
  const answersBy = script => {
    writeFileSync(bin, `#!/bin/sh\n${script}`);
    chmodSync(bin, 0o755);
  };
  const answering = `cd ${JSON.stringify(answers)} || exit 1
case "$*" in
  *workflows/test.yml/runs*event=schedule*) cat nights ;;
  *workflows/test.yml/runs*event=workflow_dispatch*) cat by-hand ;;
  *workflows/test.yml/runs*) cat runs ;;
  *runs/*/artifacts*) id=\${2#*runs/}; cat "artifacts-\${id%%/*}" ;;
  *runs/*/jobs?per_page=30) id=\${2#*runs/}; cat "first-jobs-\${id%%/*}" ;;
  *runs/*/jobs*) id=\${4#*runs/}; cat "jobs-\${id%%/*}" ;;
  "run download "*) cp "record-$3" "$9/whole-run-tests.json" ;;
  *) echo "unexpected: $*" >&2; exit 1 ;;
esac
`;
  answersBy(answering);
  const run = (script, ...arguments_) => runChild(PYTHON, [script, ...arguments_], {
    encoding: 'utf8', env: { ...process.env, PATH: `${folder}${path.delimiter}${process.env.PATH}`, PYTHONDONTWRITEBYTECODE: '1' },
  });
  return { folder, answering, answersBy, run, list: (...arguments_) => run(path.join(ROOT, 'scripts/list-unstable-tests.py'), ...arguments_) };
}

test('the list over runs: what the newest run left red first, then the test seen last, how often in how many runs, its job\'s link; a run without a record is counted; GitHub unread is said', NO_PYTHON, () => {
  const { folder, answering, answersBy, list } = listOver([
    joinedRecord([part('one', tried('unstable', 'is late')), part('two', tried('unstable', 'is late', { engine: 'firefox' }), tried('red', 'was late'))]),
    null,
    joinedRecord([part('one', tried('unstable', 'is late'), tried('unstable', 'was late'))]),
  ]);

  const rows = list('--json');
  assert.equal(rows.status, 0, rows.stderr);
  assert.deepEqual(JSON.parse(rows.stdout).map(({ title, runs, times, red, where, link, lastSeen, treatAsRed }) => ({ title, runs, times, red, where, link, lastSeen, treatAsRed })), [
    { title: 'was late', runs: 1, times: 1, red: 1, where: ['webkit, macOS'], link: 'https://github.test/runs/3', lastSeen: '2027-01-03T10:00:00Z', treatAsRed: [{ where: 'webkit, macOS', failed: 2, runs: 2, red: true, commit: 'sha-3' }] },
    { title: 'is late', runs: 2, times: 3, red: 0, where: ['webkit, macOS', 'firefox, macOS'], link: 'https://github.test/runs/3/job/9', lastSeen: '2027-01-03T10:00:00Z', treatAsRed: [] },
  ]);
  const table = list();
  assert.match(table.stdout, /in 2 of 2 runs, 3 times/);
  assert.match(table.stdout, /2 unstable tests in 2 runs\. 1 more run left no record\.\n$/);

  // The packages' runs leave the same, and every question is then asked of that repository, whose tests may be another workflow's.
  for (const [name, workflow] of [['cellucid-python', 'test.yml'], ['cellucid-r', 'R-CMD-check.yaml']]) {
    answersBy(`case "$*" in *theislab/${name}*) ;; *) echo "HTTP 404: another repository: $*" >&2; exit 1 ;; esac\n${answering.replaceAll('test.yml', workflow)}`);
    assert.equal(list('--repository', name).stdout, table.stdout);
  }
  assert.match(list().stderr, /another repository/);

  answersBy('echo "HTTP 401: Bad credentials" >&2\nexit 1\n');
  const file = path.join(folder, 'rows.json');
  const unread = list('--json', file);
  assert.equal(unread.status, 1);
  assert.match(unread.stderr, /could not be read: HTTP 401/);
  assert.equal(existsSync(file), false, 'nothing found is told apart from nothing read');
});

test('a test that failed first in three of the last five runs of its file, in one engine and system, is listed first, as one to treat as red', NO_PYTHON, () => {
  const run = (...tests) => joinedRecord([part('one', ...tests)]);
  const often = tried('unstable', 'fails in every batch');
  const { folder, list } = listOver([
    run(tried('unstable', 'fails now and then')),
    // Its file did not run there: neither a good run of it nor a bad one.
    joinedRecord([partRecord('one', { engine: 'chromium', tests: [tried('unstable', 'fails in two engines')] })]),
    run(often, tried('unstable', 'fails in two engines', { engine: 'firefox' })),
    run(tried('red', 'fails in every batch'), tried('unstable', 'fails in two engines')),
    run(often),
    // Longer ago than the last five runs of the file.
    run(tried('unstable', 'fails now and then')),
    run(tried('unstable', 'fails now and then'), tried('unstable', 'fails in two engines', { engine: 'firefox' })),
  ]);
  const file = path.join(folder, 'rows.json');
  const said = list('--json', file);
  assert.equal(said.status, 0, said.stderr);
  const rows = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual(rows.map(row => [row.title, row.treatAsRed]), [
    ['fails in every batch', [{ where: 'webkit, macOS', failed: 3, runs: 5, red: false, commit: 'sha-5' }]],
    ['fails now and then', []],
    ['fails in two engines', []],
  ]);
  assert.deepEqual([rows[0].file, rows[0].spec, rows[0].line], ['tests/browser/a.spec.mjs', null, 7]);
  assert.match(said.stdout, /^Treat as red: 1 test\.[^|]*\n\n\|[^U]*\| Unstable \|/, said.stdout);
  assert.match(said.stdout, /webkit, macOS \(failed first in 3 of its last 5 runs\)/);
  assert.ok(said.stdout.indexOf('fails in every batch') < said.stdout.indexOf('Unstable: 2 tests.'), said.stdout);

  // Red in the newest run of its file: the next push would meet it again. One that has passed since is not listed.
  const red = listOver([
    joinedRecord([partRecord('one', { engine: 'chromium' })]),
    run(tried('red', 'fails')),
    run(tried('red', 'failed once')),
  ]);
  assert.match(red.list('--json', file).stdout, /^Treat as red: 1 test\.[^U]*\| Unstable \|[^!]*webkit, macOS \(red in its newest run\) \| red in 1 \|[^!]*\n\nNo unstable test in 3 runs\.\n$/);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).map(row => [row.title, row.treatAsRed]), [['fails', [{ where: 'webkit, macOS', failed: 1, runs: 2, red: true, commit: 'sha-2' }]]]);

  const none = listOver([run()]);
  assert.equal(none.list('--json', file).stdout, 'No unstable test in 1 run.\n');
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), []);
});

test('the list ends with the tests that passed near their limit in the newest run of their file, for each engine and system apart, the nearest first', NO_PYTHON, () => {
  const slow = (engine, near, more = {}) => partRecord('one', { engine, near, ...more });
  const { folder, list } = listOver([
    // Its file ran in Firefox alone since: what WebKit took there is as it was.
    joinedRecord([slow('firefox', [near('is slow', 61)])]),
    joinedRecord([slow('firefox', [near('was slower', 88)]), slow('webkit', [near('is slowest', 28, 30, { file: 'tests/browser/a-body.mjs', spec: SPEC })])]),
  ]);
  const file = path.join(folder, 'rows.json');
  const said = list('--json', file);
  assert.equal(said.status, 0, said.stderr);
  const rows = said.stdout.split('\n').filter(line => line.startsWith('| tests/')).map(line => line.split(' | ').map(cell => cell.replace(/^\| | \|$/g, '')));
  assert.deepEqual(rows, [
    ['tests/browser/a-body.mjs:7 is slowest', 'webkit, macOS', '28 of 30 s', 'https://github.test/runs/1/job/9'],
    [`${SPEC}:7 is slow`, 'firefox, macOS', '61 of 90 s', 'https://github.test/runs/2/job/9'],
  ]);
  assert.match(said.stdout, /^Near their limit: 2 tests\.[^!]*\n\nNo unstable test in 2 runs\.\n$/);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), [], 'a test that passed is no unstable one, and holds no push');
});

test('the list passes over a run a newer push ended, reads the nights of a week behind any number of pushes, and asks GitHub again when it has no answer', NO_PYTHON, () => {
  const nightly = () => joinedRecord([partRecord('Chromium on a Mac', { engine: 'chromium', tests: [tried('unstable', 'is late at night', { engine: 'chromium' })] })]);
  // Six nights ago the whole matrix ran, and with it what no other night asks there.
  const sunday = joinedRecord([partRecord('Chromium on Windows', { system: 'Windows', engine: 'chromium', tests: [tried('red', 'is red on Sundays', { engine: 'chromium' })] })]);
  // The nights of a commit whose night had ended asked nothing, and take no place of one that did.
  const { folder, answering, answersBy, list } = listOver([null, joinedRecord([part('one', tried('unstable', 'is late'))])], {
    endings: ['cancelled'], nights: [NOTHING_ASKED, NOTHING_ASKED, nightly(), nightly(), NOTHING_ASKED, nightly(), null, null, null, sunday],
  });
  // As GitHub answers for minutes at a time.
  const asked = path.join(folder, 'asked');
  answersBy(`[ -e ${JSON.stringify(asked)} ] || { : > ${JSON.stringify(asked)}; echo "gh: Server Error (HTTP 502)" >&2; exit 1; }\n${answering}`);
  const said = list('--runs', '1', '--json', path.join(folder, 'rows.json'));
  assert.equal(said.status, 0, said.stderr);
  assert.deepEqual(JSON.parse(readFileSync(path.join(folder, 'rows.json'), 'utf8')).map(row => [row.title, row.treatAsRed.map(one => `${one.where}: ${one.failed} of ${one.runs}`)]), [
    ['is late at night', ['chromium, macOS: 3 of 3']],
    ['is red on Sundays', ['chromium, Windows: 1 of 1']],
    ['is late', []],
  ]);
  assert.match(said.stdout, /2 unstable tests in 5 runs\. 3 more runs left no record\.\n$/);
});

test('the seconds of the specs are the median of the nights, the runs by hand and the pushes with as many tests as the newest, and as they are where no run measured any', NO_PYTHON, () => {
  // The list of the tree itself, for what the script reads and writes is that file and no other.
  const text = readFileSync(path.join(ROOT, 'scripts/browser-spec-seconds.json'), 'utf8');
  const before = JSON.parse(text);
  const onTheMac = file => before.seconds[file][before.cells.indexOf('macOS webkit')];
  const [changed, grown, same, gone] = Object.keys(before.seconds).filter(file => onTheMac(file) >= 10);
  const fresh = 'tests/browser/not-measured-yet.spec.mjs';

  const night = (seconds, { grownTests = 1, name = 'macos-latest / webkit / shard 1/17', ...where } = {}) => partRecord(name, {
    files: Object.keys(seconds), took: Object.fromEntries(Object.entries(seconds).map(([file, took]) => [file, { seconds: took, tests: file === grown ? grownTests : 1 }])), ...where,
  });
  const measure = (nights, { byHand, pushes = [] } = {}) => {
    const { folder, run } = listOver(pushes, { nights, byHand });
    for (const file of ['scripts/measure-browser-specs.py', 'scripts/lib/github_runs.py', 'scripts/browser-spec-seconds.json']) {
      mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
      writeFileSync(path.join(folder, file), readFileSync(path.join(ROOT, file)));
    }
    mkdirSync(path.join(folder, 'tests/browser'), { recursive: true });
    for (const file of [...Object.keys(before.seconds), fresh]) if (file !== gone) writeFileSync(path.join(folder, file), '');
    const said = run(path.join(folder, 'scripts/measure-browser-specs.py'));
    return { said, written: readFileSync(path.join(folder, 'scripts/browser-spec-seconds.json'), 'utf8') };
  };

  const [was, wasGrown, near] = [changed, grown, same].map(onTheMac);
  const withPackages = tests => ({ system: 'Linux', engine: 'chromium', name: `ubuntu-latest / chromium / viewer against the Python and R packages (${tests} 1/3)` });
  const { said, written } = measure([
    joinedRecord([night({ [changed]: 9 * was, [grown]: 8 * wasGrown, [fresh]: 5, [same]: near + 1 }, { grownTests: 4 }), night({ [same]: 7000 }, withPackages('specs')), night({ [same]: 9000 }, withPackages('suo')), night({ [same]: 8000 }, { engine: 'firefox', name: 'macos-latest / firefox / smoke+mac-night set 1/4' })]),
    joinedRecord([night({ [changed]: 10 * was, [grown]: wasGrown, [fresh]: 7, [same]: near + 1 }), night({ [same]: 9000 }, { name: 'macos-latest / webkit / smoke specs, served the other way' })]),
    null,
    // What a push is asked, a night leaves out.
  ], {
    byHand: [joinedRecord([night({ [changed]: 40 * was, [grown]: wasGrown, [fresh]: 6, [same]: 9 * near })])],
    pushes: [joinedRecord([night({ [same]: 6000 }, { system: 'Linux', engine: 'chromium', name: 'ubuntu-latest / chromium / shard 1/17' })])],
  });
  assert.equal(said.status, 0, said.stderr);
  const after = JSON.parse(written);
  assert.deepEqual(Object.keys(after), Object.keys(before));
  // Every row as it was, but for what the runs measured.
  const expected = Object.fromEntries(Object.entries({ ...before.seconds, [fresh]: [] }).map(([file, row]) => [file, after.cells.map(cell => row[before.cells.indexOf(cell)] ?? null)]));
  const set = (file, cell, seconds) => { expected[file][after.cells.indexOf(cell)] = seconds; };
  delete expected[gone];
  set(changed, 'macOS webkit', 10 * was);
  set(grown, 'macOS webkit', 8 * wasGrown);
  set(fresh, 'macOS webkit', 6);
  set(same, 'macOS webkit', near + 1);
  set(same, 'Linux chromium packages', 7000);
  set(same, 'macOS firefox', 8000);
  set(same, 'Linux chromium', 6000);
  assert.deepEqual(after.seconds, expected);

  const unmeasured = measure([null, null]);
  assert.equal(unmeasured.said.status, 1);
  assert.match(unmeasured.said.stderr, /stays as it is/);
  assert.equal(unmeasured.written, text);
});
