/**
 * Where the workflow asks for second tries (`CELLUCID_SECOND_TRIES=1`), a
 * browser test that failed runs again alone, in a Playwright of its own
 * (`scripts/lib/browser-runs.mjs`): one that passes then is unstable and
 * leaves its part green, one that fails every time is red. Whatever fails a
 * test the first time counts the same: an assertion, a hang its time limit
 * ends, its process killed, the web server gone, the whole Playwright gone.
 * Unasked, the first failure is red and nothing runs again.
 *
 * It runs small suites of its own, whose tests open no browser: what a try
 * holds, and what it is made of, is the subject. Each planted test notes that
 * it ran, so the runs are counted by what the tests saw, not by what the
 * runner says of itself.
 */
// It runs Playwright as a child process, several times.
import './helpers/process-of-its-own.mjs';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { RECORDS_FOLDER, readRecords } from '../scripts/lib/second-tries.mjs';
import { takeTimeLimit } from '../scripts/run-browser-tests.mjs';
import { runChild } from './helpers/sync-child.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const urlOf = file => JSON.stringify(pathToFileURL(path.join(ROOT, file)).href);
const PLAYWRIGHT = fileURLToPath(import.meta.resolve('@playwright/test'));
/** As Windows on Linux (`scripts/other-system-preload.cjs`) the planted suites cannot run; on Windows itself they do. */
const PLANTED_SUITES = { skip: process.platform === 'win32' && process.env.CELLUCID_STAND_IN !== undefined && "Playwright runs on this system and reads the test's Windows paths as they are" };

/**
 * What every planted spec starts with: `ran(name)` notes a run and says which
 * one it is; `endPlaywright(id)` ends the whole Playwright from its test `id`,
 * once the record says that this test has begun: a test runs on while the
 * process that writes the record is held up.
 */
const PLANTED = `
import { appendFileSync, readFileSync } from 'node:fs';
import { expect, test } from ${JSON.stringify(pathToFileURL(PLAYWRIGHT.replace(/\.js$/, '.mjs')).href)};
import { RUN_RECORD_VARIABLE, readRunRecord } from ${urlOf('scripts/lib/browser-run-record.mjs')};
const notes = process.env.PLANTED_NOTES;
const ran = name => {
  appendFileSync(notes, name + '\\n');
  return readFileSync(notes, 'utf8').split('\\n').filter(line => line === name).length;
};
const endPlaywright = async id => {
  await expect(() => expect(readRunRecord(process.env[RUN_RECORD_VARIABLE]).tests.get(id).state).toBe('cut')).toPass();
  process.kill(process.ppid, 'SIGKILL');
  await new Promise(() => {});
};
`;

/** A web server that notes its start as a test does its run, and ends when it is asked to, or once nobody has asked it anything for a while. */
const SERVER = `
import { appendFileSync } from 'node:fs';
import { createServer } from 'node:http';
appendFileSync(process.env.PLANTED_NOTES, 'server\\n');
const idle = setTimeout(() => process.exit(), 60_000);
createServer((request, response) => {
  idle.refresh();
  response.end('here');
  if (request.url === '/end') response.on('close', () => process.exit(1));
}).listen(Number(process.env.CELLUCID_BROWSER_TEST_PORT), '127.0.0.1');
`;

/**
 * Run the planted `specs` (their text by name) as a part of the suite does,
 * and say what it came to: `failures` as the part prints them, `runs` how
 * often each test ran, `tests` what the record holds of them, by title.
 * `standIn` is the text of a module to run in Playwright's place.
 */
function runPart(specs, { again = '1', timeLimitMs = null, server = false, standIn = null } = {}) {
  const folder = mkdtempSync(path.join(tmpdir(), 'second-tries-'));
  const notes = path.join(folder, 'notes.txt');
  writeFileSync(notes, '');
  for (const [name, text] of Object.entries(specs)) writeFileSync(path.join(folder, `${name}.spec.mjs`), PLANTED + text);
  writeFileSync(path.join(folder, 'server.mjs'), SERVER);
  if (standIn !== null) writeFileSync(path.join(folder, 'stand-in.mjs'), standIn);
  writeFileSync(path.join(folder, 'playwright.config.mjs'), `
import { RUN_RECORD_VARIABLE } from ${urlOf('scripts/lib/browser-run-record.mjs')};
import { runOutputDir } from ${urlOf('tests/browser/helpers/run-results.mjs')};
const port = process.env.CELLUCID_BROWSER_TEST_PORT;
export default {
  testDir: '.', workers: 1, retries: 0,
  // As the suite's own: a planted test that a slow moment holds up is not a test that failed.
  timeout: 90_000,
  // Kept as the suite's own runs keep it: a try in the port slot of the one before leaves its evidence.
  outputDir: runOutputDir(port),
  globalSetup: ${JSON.stringify(path.join(ROOT, 'tests/browser/helpers/run-results.mjs'))},
  projects: [{ name: 'planted' }],
  reporter: [['line'], ...(process.env[RUN_RECORD_VARIABLE] ? [[${JSON.stringify(path.join(ROOT, 'scripts/lib/browser-run-record.mjs'))}]] : [])],
  ${server ? "webServer: { command: 'node server.mjs', url: 'http://127.0.0.1:' + port + '/', reuseExistingServer: false }," : ''}
};
`);
  writeFileSync(path.join(folder, 'part.mjs'), `
import { writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { BROWSER_TEST_PORT_VARIABLE } from ${urlOf('scripts/browser-test-ports.mjs')};
import { openBrowserRuns } from ${urlOf('scripts/lib/browser-runs.mjs')};
import { PLAYWRIGHT_CLI, onFreeBrowserPorts } from ${urlOf('scripts/run-browser-shard-bounded.mjs')};
import { listenForBrowsers } from ${urlOf('tests/browser/helpers/free-port.mjs')};
process.env.PLANTED_PART = String(process.pid);
// The pair of ports claimed for this run, or else the pair that ends with a port the system gives. The suite's default is
// every other run's too, and a neighbour's server there would answer for a planted one that has ended.
if (!process.env[BROWSER_TEST_PORT_VARIABLE]) {
  const holder = createServer();
  process.env[BROWSER_TEST_PORT_VARIABLE] = String(await listenForBrowsers(holder) - 1);
  await new Promise(resolve => holder.close(resolve));
}
const runs = openBrowserRuns({
  root: ${JSON.stringify(folder)}, playwright: ${standIn === null ? 'PLAYWRIGHT_CLI' : JSON.stringify(path.join(folder, 'stand-in.mjs'))}, environment: process.env,
  timeLimitMs: ${timeLimitMs}, onFreePorts: onFreeBrowserPorts,
});
await runs.run({ name: 'planted', arguments: [], environment: onFreeBrowserPorts(process.env) });
await runs.tryAgain();
writeFileSync('failures.json', JSON.stringify(runs.failures()));
`);
  const { NODE_TEST_CONTEXT: _part, ...inherited } = process.env;
  const run = runChild(process.execPath, ['part.mjs'], {
    cwd: folder,
    encoding: 'utf8',
    env: { ...inherited, CELLUCID_SECOND_TRIES: again, PLANTED_NOTES: notes, NO_COLOR: '1' },
  });
  const output = `${run.stdout}\n${run.stderr}`;
  assert.ok(existsSync(path.join(folder, 'failures.json')), output);
  const runs = {};
  for (const name of readFileSync(notes, 'utf8').split('\n').filter(Boolean)) runs[name] = (runs[name] ?? 0) + 1;
  const records = readRecords(path.join(folder, RECORDS_FOLDER));
  return {
    folder,
    output,
    runs,
    failures: JSON.parse(readFileSync(path.join(folder, 'failures.json'), 'utf8')),
    records,
    tests: Object.fromEntries(records.flatMap(record => record.tests).map(tried => [tried.title, tried])),
  };
}

test('a test that fails once is unstable, whatever failed it, and its part is green', PLANTED_SUITES, () => {
  const part = runPart({
    alone: `
test('fails once', async ({}, info) => {
  const first = ran('fails once') === 1;
  await info.attach('trace', { path: import.meta.filename });
  expect(first, 'only the first run fails').toBe(false);
});
test('hangs once', async () => { if (ran('hangs once') === 1) { test.setTimeout(1_000); await new Promise(() => {}); } });
test('is killed once', () => { if (ran('is killed once') === 1) process.kill(process.pid, 'SIGKILL'); });
test('passes', () => { ran('passes'); });
`,
    // Nothing of it failed, so how long it took is what it takes.
    steady: `
test('takes a second', async () => { ran('steady'); const began = performance.now(); while (performance.now() - began <= 1_000) await new Promise(setImmediate); });
test.skip('is skipped', () => {});
`,
    // The second needs what the first one left, in the same process.
    serial: `
test.describe.serial('in order', () => {
  let left = null;
  test('leaves something', () => { ran('leaves'); left = 'something'; });
  test('needs it, and fails once', () => { const run = ran('needs'); expect(left).toBe('something'); expect(run).toBe(2); });
  test('comes last', () => { ran('last'); expect(left).toBe('something'); });
});
`,
    // Neither test of the group ran: the one that never had its turn is no failure of its own.
    prepared: `
test.describe('prepared', () => {
  test.beforeAll(() => { expect(ran('prepares')).toBeGreaterThan(1); });
  test('is the first', () => { ran('first of prepared'); });
  test('is the second', () => { ran('second of prepared'); });
});
`,
  });
  assert.deepEqual(part.failures, [], part.output);
  assert.deepEqual(part.runs, {
    'fails once': 2, 'hangs once': 2, 'is killed once': 2, passes: 1,
    leaves: 2, needs: 2, last: 1,
    prepares: 3, steady: 1, 'first of prepared': 1, 'second of prepared': 1,
  }, part.output);
  assert.deepEqual(part.records.map(record => record.ran), [[{
    engine: 'planted', files: ['alone.spec.mjs', 'prepared.spec.mjs', 'serial.spec.mjs', 'steady.spec.mjs'],
    took: { 'steady.spec.mjs': { seconds: part.records[0].ran[0].took['steady.spec.mjs']?.seconds, tests: 2 } },
    near: [],
  }]]);
  assert.ok(part.records[0].ran[0].took['steady.spec.mjs'].seconds >= 1);
  assert.deepEqual(Object.keys(part.tests).sort(), [
    'fails once', 'hangs once', 'in order › needs it, and fails once', 'is killed once', 'prepared › is the first',
  ]);
  for (const [title, tried] of Object.entries(part.tests)) {
    assert.equal(tried.outcome, 'unstable', title);
    assert.equal(tried.tries, 2, title);
    assert.equal(tried.engine, 'planted', title);
    assert.ok(Number.isInteger(tried.line), title);
  }
  const { file, error, evidence } = part.tests['fails once'];
  assert.equal(file, 'alone.spec.mjs');
  assert.match(error, /only the first run fails/);
  // The evidence is the first run's, which failed.
  assert.ok(evidence.length > 0);
  for (const left of evidence) assert.ok(existsSync(path.join(part.folder, left)), left);
  assert.match(part.tests['hangs once'].error, /timeout/i);
  assert.match(part.tests['is killed once'].error, /worker process exited unexpectedly/);
});

test('a test that passes near its limit is named with its time and its limit; one that has none, that failed first or that is well within it is not', () => {
  // How long a test takes is the machine's to say, so the reporter is told it here, as Playwright tells it.
  const part = runPart({}, { standIn: `
import path from 'node:path';
import BrowserRunRecord from ${urlOf('scripts/lib/browser-run-record.mjs')};
const file = path.resolve('a.spec.mjs');
const suite = { type: 'file', location: { file }, project: () => ({ name: 'planted' }) };
const planted = (title, timeout, duration, state = 'expected') => ({
  id: title, title, timeout, duration, location: { file, line: 3 }, parent: suite, results: [{ status: 'passed' }], expectedStatus: 'passed',
  outcome: () => state, titlePath: () => ['', 'planted', 'a.spec.mjs', title],
});
const again = process.argv.includes('--last-failed');
const tests = again ? [planted('fails first', 90_000, 80_000)]
  : [planted('is near', 90_000, 61_000), planted('is within', 90_000, 59_000), planted('has no limit', 0, 500_000), planted('fails first', 90_000, 89_000, 'unexpected')];
const reporter = new BrowserRunRecord();
reporter.onBegin({ webServer: null }, { allTests: () => tests });
for (const one of tests) {
  reporter.onTestBegin(one);
  reporter.onTestEnd(one, { duration: one.duration, attachments: [], ...(one.outcome() === 'unexpected' ? { error: { message: 'wrong' } } : {}) });
}
const failed = tests.some(one => one.outcome() === 'unexpected');
await reporter.onEnd({ status: failed ? 'failed' : 'passed' });
process.exitCode = failed ? 1 : 0;
` });
  assert.deepEqual(part.failures, [], part.output);
  assert.deepEqual(part.records.flatMap(record => record.ran.map(one => one.near)), [[{ file: 'a.spec.mjs', line: 3, spec: null, title: 'is near', seconds: 61, limit: 90 }]]);
  assert.deepEqual(Object.values(part.tests).map(({ title, outcome }) => [title, outcome]), [['fails first', 'unstable']]);
});

test('a test that fails every time is red after three runs; once three are, the rest are not tried; a snapshot is not made by the first run for the second', PLANTED_SUITES, () => {
  const always = name => `test('${name}', () => { ran('${name}'); expect(1, '${name}').toBe(2); });\n`;
  const part = runPart({
    always: `test('fails once', () => { expect(ran('fails once')).toBe(2); });
test('has no snapshot', () => { ran('has no snapshot'); expect('text').toMatchSnapshot('missing.txt'); });
${['b', 'c', 'd'].map(always).join('')}`,
  });
  assert.deepEqual(part.runs, { 'fails once': 2, 'has no snapshot': 3, b: 3, c: 3, d: 1 }, part.output);
  assert.equal(part.failures.length, 4, part.output);
  assert.equal(part.tests['fails once'].outcome, 'unstable');
  assert.deepEqual(['has no snapshot', 'b', 'c', 'd'].map(title => [part.tests[title].outcome, part.tests[title].tries, part.tests[title].why === null]), [
    ['red', 3, true], ['red', 3, true], ['red', 3, true], ['red', 1, false],
  ]);
});

test('a web server that ends takes no test with it: those it failed run again together on one new server, and only what fails there runs alone', PLANTED_SUITES, () => {
  const asks = `const ask = async route => (await fetch('http://127.0.0.1:' + process.env.CELLUCID_BROWSER_TEST_PORT + route)).text();
const gone = () => expect(async () => expect(await ask('/').catch(() => 'gone')).toBe('gone')).toPass();
`;
  const part = runPart({
    served: `${asks}
test('fails first', () => { expect(ran('fails first')).toBe(2); });
test('ends the server once', async () => { expect(await ask(ran('ends') === 1 ? '/end' : '/')).toBe('here'); });
test('is served', async () => { if (ran('served') === 1) await gone(); expect(await ask('/')).toBe('here'); });
test('is served, and fails once', async () => { const run = ran('served, fails'); expect(await ask('/')).toBe('here'); expect(run).toBe(3); });
test.describe.serial('in order', () => {
  let left = null;
  test('leaves something', () => { ran('leaves'); left = 'something'; });
  test('needs it, and the server', async () => { ran('needs'); expect(await ask('/')).toBe('here'); expect(left).toBe('something'); });
});
`,
  }, { server: true });
  assert.deepEqual(part.failures, [], part.output);
  // One server for the first run, one for all that the server failed, one for each test that runs alone.
  assert.deepEqual(part.runs, { server: 4, 'fails first': 2, ends: 1, served: 2, 'served, fails': 3, leaves: 2, needs: 2 }, part.output);
  // The server's end is the run's, said once and with the first test it failed; what it failed is not unstable for that.
  assert.deepEqual(Object.entries(part.tests).map(([title, tried]) => [title, tried.outcome, tried.tries]).sort(), [
    ['fails first', 'unstable', 2], ['is served, and fails once', 'unstable', 2], ['the run itself, outside its tests: planted', 'unstable', 2],
  ]);
  assert.match(part.tests['the run itself, outside its tests: planted'].error, /server had ended when "is served" failed/);

  const ends = runPart({
    ends: `${asks}
test('ends the server', async () => { ran('ends'); await ask('/end'); await gone(); expect(await ask('/')).toBe('here'); });
`,
  }, { server: true });
  assert.deepEqual(ends.runs, { server: 3, ends: 3 }, ends.output);
  assert.equal(ends.failures.length, 1, ends.output);
  assert.deepEqual(Object.values(ends.tests).map(({ title, outcome, tries }) => [title, outcome, tries]), [['the run itself, outside its tests: planted', 'red', 3]]);
  assert.match(ends.tests['the run itself, outside its tests: planted'].error, /"ends the server" failed/);
});

test('a Playwright that ends without a report: the test it was running failed, and those it never reached run', PLANTED_SUITES, () => {
  const part = runPart({
    ended: `
test('passes first', () => { ran('passes first'); });
test('ends Playwright once', async ({}, info) => { if (ran('ends') === 1) await endPlaywright(info.testId); });
test('comes after', () => { ran('after'); });
`,
  });
  assert.deepEqual(part.failures, [], part.output);
  assert.deepEqual(part.runs, { 'passes first': 1, ends: 2, after: 1 }, part.output);
  assert.equal(part.tests['ends Playwright once'].outcome, 'unstable');
  assert.equal(part.tests['the run itself, outside its tests: planted'].outcome, 'unstable');
});

test('a failure is answered by a pass alone: a test that skips itself afterwards is red, tried alone or after a run that broke', PLANTED_SUITES, () => {
  // A test may skip itself for what it finds (no GPU, no sample): that says nothing of why it failed.
  const failsThenSkips = name => `test('${name}', () => { test.skip(ran('${name}') > 1, 'it finds nothing to test'); expect(1, '${name}').toBe(2); });\n`;
  const alone = runPart({ alone: `${failsThenSkips('fails, then skips')}test('skips itself', () => { ran('skips'); test.skip(true, 'never here'); });\n` });
  assert.deepEqual(alone.runs, { 'fails, then skips': 3, skips: 1 }, alone.output);
  assert.equal(alone.failures.length, 1, alone.output);
  assert.deepEqual(Object.entries(alone.tests).map(([title, tried]) => [title, tried.outcome, tried.tries]), [['fails, then skips', 'red', 3]]);

  // Playwright ends when every test has had its turn, so the whole file runs again, and there the test skips itself.
  const broken = runPart({
    broken: `${failsThenSkips('fails, then skips')}
test('ends Playwright once', async ({}, info) => { if (ran('ends') === 1) await endPlaywright(info.testId); });
`,
  });
  assert.deepEqual(broken.runs, { 'fails, then skips': 3, ends: 2 }, broken.output);
  assert.equal(broken.failures.length, 1, broken.output);
  assert.equal(broken.tests['fails, then skips'].outcome, 'red');
  assert.match(broken.tests['fails, then skips'].error, /fails, then skips/);
  assert.equal(broken.tests['ends Playwright once'].outcome, 'unstable');
});

test('a part whose time is over says so, of the test it cut and of those it never ran', PLANTED_SUITES, () => {
  const part = runPart({
    slow: `
test('outlives the part', async () => { test.setTimeout(0); ran('outlives'); await new Promise(() => {}); });
test('comes after', () => { ran('after'); });
`,
  }, { timeLimitMs: 20_000 });
  assert.deepEqual(part.runs, { outlives: 1 }, part.output);
  assert.deepEqual(part.failures, ["planted (the part's 20000 ms were over; 2 tests cut or not run)"]);
  assert.equal(part.tests['outlives the part'].outcome, 'red');
  assert.match(part.tests['outlives the part'].why, /20000 ms were over/);
});

// Windows has no signals: Node's `process.kill` ends the process there at once, so no part can be told to stop.
const SIGNALLED = { skip: PLANTED_SUITES.skip || (process.platform === 'win32' && 'Windows ends a process that is sent SIGINT at once') };
test('a part that is stopped starts nothing more', SIGNALLED, () => {
  const part = runPart({
    stopped: `
test('fails first', () => { expect(ran('fails first')).toBe(2); });
test('stops the part', async () => { ran('stops'); process.kill(Number(process.env.PLANTED_PART), 'SIGINT'); await new Promise(() => {}); });
test('comes after', () => { ran('after'); });
`,
  });
  assert.deepEqual(part.runs, { 'fails first': 1, stops: 1 }, part.output);
  assert.equal(part.failures.length, 2, part.output);
  for (const failure of part.failures) assert.match(failure, /the part was stopped by SIGINT/);
});

test('unasked, the first failure is red: nothing runs again and no record is written', PLANTED_SUITES, () => {
  const part = runPart({ once: "test('fails once', () => { expect(ran('fails once')).toBe(2); });\n" }, { again: '' });
  assert.deepEqual(part.runs, { 'fails once': 1 }, part.output);
  assert.deepEqual(part.failures, ['planted (1)']);
  assert.deepEqual(part.records, []);
});

test('the time limit is taken out of Playwright\'s arguments in either form, and everything else goes on as it is', () => {
  assert.deepEqual(takeTimeLimit(['--project=webkit', '--global-timeout=300', '--grep', '@suo', 'a.spec.mjs']), {
    rest: ['--project=webkit', '--grep', '@suo', 'a.spec.mjs'], timeLimitMs: 300,
  });
  assert.deepEqual(takeTimeLimit(['--global-timeout', '300', '--headed']), { rest: ['--headed'], timeLimitMs: 300 });
  assert.deepEqual(takeTimeLimit(['--headed']), { rest: ['--headed'], timeLimitMs: null });
  assert.equal(takeTimeLimit(['--global-timeout=0']).timeLimitMs, null);
  for (const wrong of [['--global-timeout=5m'], ['--global-timeout']]) assert.throws(() => takeTimeLimit(wrong), { code: 'browser-time-limit-form' });
});
