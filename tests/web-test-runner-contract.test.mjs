/**
 * `npm test` (`scripts/run-web-tests.mjs`) fails a test file that hangs, by
 * name and with the last test it finished, and never one that is slow but
 * finishing tests: the bound is on progress (`CELLUCID_TEST_STALL_MS`), not on
 * a file's whole time, which would fail files on a runner several times
 * slower than its peers. A file that fails outside its tests (an error at
 * import after it has registered a test, or one raised after its test has
 * ended) fails too, and counts as a failure in the summary.
 *
 * A file that ends before node:test says its summary (`process.exit` in a
 * test) left tests unrun, and fails.
 *
 * Each file's scratch space (`os.tmpdir()`, `TMPDIR`) is a folder of the
 * run's, gone once the file has ended, whether it passed, failed, ended early
 * or was stopped; the run's folder goes when the run is interrupted, and one
 * a run killed outright left goes at the start of the next run.
 *
 * A file runs in a worker thread of the runner's process, unless it imports
 * `tests/helpers/process-of-its-own.mjs`: then in a process of its own, and a
 * stalled one is stopped with the processes it started. Each holds every
 * rule above. A thread has a process's heap; files in threads at once share
 * no broadcast channel and no Web Lock, while a file's own workers share
 * its; and in a thread what belongs to the whole process fails the file at
 * once, as a request the network guard refused does.
 *
 * The runner times every file it runs and starts the next run's files
 * longest first, those it has not timed before them
 * (`scripts/lib/test-durations.mjs`); a table it cannot read costs only the
 * order. It also keeps the most memory it saw each file hold, and starts no
 * more files at once than the memory it may use holds, saying so, or none
 * when one cannot fit (`scripts/lib/test-memory.mjs`).
 *
 * At its end it says what the run took and names its slowest files; what a
 * file costs alone, `scripts/list-heavy-contract-tests.py` measures, of the
 * files a push changes. Neither fails anything by time.
 *
 * Where the workflow asks for second tries (`CELLUCID_SECOND_TRIES=1`), a file
 * that failed runs once more, alone: it is unstable when it then passes, and
 * the run fails only for one that failed both times. Unasked, a failure is a
 * failure.
 */
// It runs the runner as a child process.
import './helpers/process-of-its-own.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { getHeapStatistics } from 'node:v8';
import { Worker } from 'node:worker_threads';

import { filesOfPart } from '../scripts/lib/contract-parts.mjs';
import { askedOfTheMachine, machineContracts } from '../scripts/lib/machine-contracts.mjs';
import { relativePath } from '../scripts/lib/relative-path.mjs';
import { RECORDS_FOLDER } from '../scripts/lib/second-tries.mjs';
import { durationsFile, longestFirst, readDurations, recordDurations } from '../scripts/lib/test-durations.mjs';
import { SPARE_MB, plannedMb, usableMemory, watchGroup, watchThread } from '../scripts/lib/test-memory.mjs';
import { runChild } from './helpers/sync-child.mjs';
import { until } from './helpers/until.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
/** The line by which a planted file asks for a process of its own, as a test file of the tree writes it. */
const OWN_PROCESS = `import ${JSON.stringify(pathToFileURL(path.join(ROOT, 'tests', 'helpers', 'process-of-its-own.mjs')).href)};\n`;

/**
 * `run-web-tests.mjs` on `files` with the stall bound `stallMs`, outside this run, its test durations in this file's
 * scratch space unless `env` names a table, and with memory for every planted file at once unless `env` says less:
 * beside the rest of `npm test`, what is free here is not the subject.
 */
function runWebTests(files, stallMs, env = {}) {
  // Not a part of this run (`node --test` marks its files' processes).
  const { NODE_TEST_CONTEXT: _part, ...inherited } = process.env;
  // The runner ends by itself, each file finishing or stopped once it has
  // finished no test for `stallMs`; `runChild` bounds it at half of this
  // run's own stall bound all the same, and its SIGTERM has the runner stop
  // its files' process trees before it ends.
  return runChild(process.execPath, [path.join(ROOT, 'scripts', 'run-web-tests.mjs'), ...files], {
    encoding: 'utf8',
    env: {
      ...inherited, CELLUCID_TEST_DURATIONS: path.join(tmpdir(), 'test-durations.json'), CELLUCID_TEST_MEMORY_MB: '65536', ...env,
      CELLUCID_TEST_STALL_MS: String(stallMs),
    },
  });
}

/**
 * The first line of a planted file: it makes a folder in its scratch space and writes its path to `note`, so the test
 * can look for it after the file has ended.
 */
const scratchNoted = note => "import { mkdtempSync as makeScratch, writeFileSync as noteScratch } from 'node:fs';\n"
  + "import { tmpdir as scratchSpace } from 'node:os';\n"
  + `noteScratch(${JSON.stringify(note)}, makeScratch(scratchSpace() + '/planted-'));\n`;

/** Whether a process of that id is running. */
function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code === 'ESRCH') return false;
    throw error;
  }
}

test('a slow file that keeps finishing tests passes; a hung one is stopped and named; one failing in a test, at import or after its test ended fails and is counted; in a thread and in a process of its own', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'cellucid-web-test-runner-'));
  try {
    // The stall clock of a file starts when its thread or process is started,
    // so the time to start one (a Node process, the network guard, the test
    // module) counts toward its first test. That time is this machine's, now,
    // under this run's load, never assumed: measured here on a file of one
    // empty test in a process, the slower of the two, and the bound set well
    // above it.
    const trivial = path.join(dir, 'trivial.test.mjs');
    writeFileSync(trivial, `${OWN_PROCESS}import test from 'node:test';\ntest('starts', () => {});\n`);
    const begun = performance.now();
    const warm = runWebTests([trivial], 300_000);
    const startMs = performance.now() - begun;
    assert.equal(warm.status, 0, `${warm.stdout}\n${warm.stderr}`);
    const stallMs = Math.max(8_000, Math.ceil(6 * startMs));
    const stepMs = Math.ceil(stallMs / 4);

    const pidFile = path.join(dir, 'child.pid');
    const planted = {
      // Six tests of a quarter of the bound each: one and a half bounds in all,
      // finishing one every quarter of it.
      slow: `import test from 'node:test';\nfor (let i = 0; i < 6; i++) test(\`step \${i}\`, () => new Promise(resolve => setTimeout(resolve, ${stepMs})));\n`,
      // Hung with the event loop still busy (a timer), as a real hang is: a
      // promise pending on an empty loop is canceled by Node itself
      // ("Promise resolution is still pending but the event loop has already
      // resolved"), not hung.
      hung: "import test from 'node:test';\ntest('finishes', () => {});\ntest('never settles', () => new Promise(() => { setInterval(() => {}, 1000); }));\n",
      failing: "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('fails', () => assert.equal(1, 2));\n",
      // Each test of these two passes; the file fails outside them, so its TAP
      // counts no failed test.
      'late-error': "import test from 'node:test';\ntest('ends, then throws', () => { setTimeout(() => { throw new Error('after the test'); }, 10); });\ntest('outlives the throw', () => new Promise(resolve => setTimeout(resolve, 100)));\n",
      'import-error': "import test from 'node:test';\ntest('registered first', () => {});\nawait new Promise(resolve => setTimeout(resolve, 10));\nthrow new Error('at import');\n",
      // Ends with a zero code before its second test: no failed test, and no summary.
      'ends-early': "import test from 'node:test';\ntest('ends the process', () => process.exit(0));\ntest('never runs', () => {});\n",
    };
    const files = [];
    const notes = [];
    for (const [name, source] of Object.entries(planted)) {
      for (const where of ['thread', 'process']) {
        const file = path.join(dir, `${name}-${where}.test.mjs`);
        const note = path.join(dir, `${name}-${where}.scratch`);
        notes.push(note);
        writeFileSync(file, `${where === 'process' ? OWN_PROCESS : ''}${scratchNoted(note)}${source}`);
        files.push(file);
      }
    }
    // Hung in a process of its own, with a child process it started still running.
    const hungWithChild = path.join(dir, 'hung-with-child-process.test.mjs');
    writeFileSync(hungWithChild, `${OWN_PROCESS}import test from 'node:test';\nimport { spawn } from 'node:child_process';\nimport { writeFileSync } from 'node:fs';\n`
      + `test('starts a child', () => { const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }); writeFileSync(${JSON.stringify(pidFile)}, String(child.pid)); });\n`
      + "test('never settles', () => new Promise(() => { setInterval(() => {}, 1000); }));\n");
    files.push(hungWithChild);

    const run = runWebTests(files, stallMs);
    const output = `${run.stdout}\n${run.stderr}`;
    assert.equal(run.signal, null, `the runner ended by itself (bound ${stallMs} ms, a start took ${Math.round(startMs)} ms):\n${output}`);
    assert.equal(run.status, 1, output);
    for (const where of ['thread', 'process']) {
      assert.match(output, new RegExp(`^# ok .*slow-${where}\\.test\\.mjs$`, 'm'), output);
      assert.match(output, new RegExp(`hung-${where}\\.test\\.mjs: no test finished for \\d+ s, so it was stopped; the last finished: finishes`), output);
      for (const name of ['failing', 'late-error', 'import-error', 'ends-early']) {
        assert.match(output, new RegExp(`^# not ok .*${name}-${where}\\.test\\.mjs$`, 'm'), output);
      }
      assert.match(output, new RegExp(`ends-early-${where}\\.test\\.mjs: it ended before node:test said its summary, so tests of it did not run`), output);
    }
    assert.match(output, /hung-with-child-process\.test\.mjs: no test finished for \d+ s, so it was stopped; the last finished: starts a child/, output);
    assert.equal(isRunning(Number(readFileSync(pidFile, 'utf8'))), false, 'a stopped file\'s child process is stopped with it');
    const failingFiles = ['ends-early', 'failing', 'hung', 'import-error', 'late-error'].flatMap(name => [`${name}-process`, `${name}-thread`]);
    failingFiles.splice(6, 0, 'hung-with-child-process');
    assert.match(output, new RegExp(`✖ failing files:\\n${failingFiles.map(name => `✖ .*${name}\\.test\\.mjs\\n`).join('')}`), output);
    assert.match(output, /ℹ files 13/);
    // One failed test in each of two files, and one failure for each of the nine files that failed outside a test.
    assert.match(output, /^ℹ fail 11$/m, output);
    // What the run took, and its ten slowest files: the three that were stopped after a bound without progress among them.
    assert.match(output, process.platform === 'linux' ? /^ℹ took \d+\.\d s on \d+ processors, \d+\.\d processor seconds$/m : /^ℹ took \d+\.\d s on \d+ processors$/m, output);
    const slowest = output.slice(output.indexOf('ℹ slowest 10 of 13 files'));
    assert.equal([...slowest.matchAll(/^ℹ +\d+\.\d s .*\.test\.mjs$/gm)].length, 10, output);
    for (const name of ['hung-thread', 'hung-process', 'hung-with-child-process']) assert.match(slowest, new RegExp(`^ℹ +\\d+\\.\\d s .*${name}\\.test\\.mjs$`, 'm'), output);
    // What each file wrote in its scratch space went with it, however it ended.
    for (const note of notes) {
      const made = readFileSync(note, 'utf8');
      assert.notEqual(path.dirname(made), tmpdir(), `${note}: written in a scratch space of the file's own`);
      assert.equal(existsSync(made), false, `${note}: ${made} is gone`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an interrupted run removes its files\' scratch space; one killed outright is cleaned up by the next run', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'cellucid-web-test-scratch-'));
  /** The runner on a file that makes a folder in its scratch space, names it in `note`, then waits for ever. */
  const runWaiting = note => {
    const file = path.join(dir, `${path.basename(note, '.scratch')}.test.mjs`);
    writeFileSync(file, `${scratchNoted(note)}import test from 'node:test';\ntest('waits', () => new Promise(() => { setInterval(() => {}, 1000); }));\n`);
    const { NODE_TEST_CONTEXT: _part, ...inherited } = process.env;
    const runner = spawn(process.execPath, [path.join(ROOT, 'scripts', 'run-web-tests.mjs'), file], {
      stdio: 'ignore',
      env: { ...inherited, CELLUCID_TEST_DURATIONS: path.join(dir, 'test-durations.json'), CELLUCID_TEST_STALL_MS: '300000' },
    });
    const ended = new Promise(resolve => { runner.on('exit', (code, signal) => resolve({ code, signal })); });
    return { runner, ended };
  };
  /** The folder of the run a file's scratch folder belongs to. */
  const runFolderOf = made => path.dirname(path.dirname(made));
  try {
    // Interrupted (SIGTERM, as a stopped job or Ctrl-C ends it): the runner stops its files and removes the run's folder.
    // Windows has no signal one process can send another: there `kill()` ends the runner outright whatever it names (as
    // SIGKILL does), which is the case below, so an interruption is sent only where signals exist.
    if (process.platform !== 'win32') {
      const interrupted = path.join(dir, 'interrupted.scratch');
      const first = runWaiting(interrupted);
      try {
        await until(() => existsSync(interrupted) && readFileSync(interrupted, 'utf8') !== '', 'the file\'s folder made');
        const made = readFileSync(interrupted, 'utf8');
        assert.equal(existsSync(made), true);
        first.runner.kill('SIGTERM');
        assert.notEqual((await first.ended).code, 0);
        assert.equal(existsSync(runFolderOf(made)), false, `${runFolderOf(made)} is gone with the run`);
      } finally {
        first.runner.kill('SIGKILL');
      }
    }
    // Killed outright: nothing of it can clean up, so its folder stays until the next run starts.
    const killed = path.join(dir, 'killed.scratch');
    const second = runWaiting(killed);
    try {
      await until(() => existsSync(killed) && readFileSync(killed, 'utf8') !== '', 'the file\'s folder made');
    } finally {
      second.runner.kill('SIGKILL');
    }
    await second.ended;
    const left = runFolderOf(readFileSync(killed, 'utf8'));
    assert.equal(existsSync(left), true, 'a run killed outright leaves its folder');
    const trivial = path.join(dir, 'trivial.test.mjs');
    writeFileSync(trivial, "import test from 'node:test';\ntest('starts', () => {});\n");
    const next = runWebTests([trivial], 300_000);
    assert.equal(next.status, 0, `${next.stdout}\n${next.stderr}`);
    assert.equal(existsSync(left), false, `${left} is removed by the next run`);
    assert.deepEqual(readdirSync(tmpdir()).filter(name => name === path.basename(left)), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a file runs in a process of its own only when it imports the helper that asks for one; in a thread, it has a process\'s heap, and what is the process\'s fails it at once', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'cellucid-web-test-threads-'));
  try {
    const where = "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { isMainThread } from 'node:worker_threads';\nimport { getHeapStatistics } from 'node:v8';\n";
    const planted = {
      'in-a-thread': `${where}test('in a thread, with a process\\'s heap', () => { assert.equal(isMainThread, false); assert.equal(getHeapStatistics().heap_size_limit, Number(process.env.PROCESS_HEAP_LIMIT)); assert.ok(process.memoryUsage().heapUsed > 0); });\n`,
      'in-a-process': `${OWN_PROCESS}${where}test('in a process', () => assert.equal(isMainThread, true));\n`,
      // Each of these catches nothing: the error fails its test.
      'starts-a-child': "import test from 'node:test';\nimport { execFileSync } from 'node:child_process';\ntest('starts a child', () => execFileSync(process.execPath, ['-e', '']));\n",
      'changes-directory': "import test from 'node:test';\ntest('changes directory', () => process.chdir('..'));\n",
      'writes-environment': "import test from 'node:test';\ntest('writes the environment', () => { process.env.CELLUCID_PLANTED = '1'; });\n",
      'listens-for-a-signal': "import test from 'node:test';\ntest('listens for a signal', () => { process.on('SIGTERM', () => {}); });\n",
      'reads-resident-memory': "import test from 'node:test';\ntest('reads the resident memory', () => process.memoryUsage().rss);\n",
      // A write that changes nothing changes nothing, as a library's delete of a name that is not set.
      'leaves-environment': "import test from 'node:test';\ntest('deletes what is not set', () => { delete process.env.CELLUCID_NEVER_SET; });\n",
      // A refusal the code caught fails the file all the same, when its thread exits.
      'asks-the-network': "import test from 'node:test';\ntest('asks the network and catches the refusal', async () => { await fetch('https://example.invalid/').catch(() => {}); });\n",
    };
    const files = Object.entries(planted).map(([name, source]) => {
      const file = path.join(dir, `${name}.test.mjs`);
      writeFileSync(file, source);
      return file;
    });
    // This file runs in a process of its own: its heap is a process's.
    const run = runWebTests(files, 300_000, { PROCESS_HEAP_LIMIT: String(getHeapStatistics().heap_size_limit) });
    const output = `${run.stdout}\n${run.stderr}`;
    assert.equal(run.signal, null, output);
    assert.match(output, /^# ok .*in-a-thread\.test\.mjs$/m, output);
    assert.match(output, /^# ok .*in-a-process\.test\.mjs$/m, output);
    assert.match(output, /^# ok .*leaves-environment\.test\.mjs$/m, output);
    const refusal = what => new RegExp(`${what} belongs to the whole process, and this test file runs in a worker thread of the runner's: `
      + "a file that needs it imports './helpers/process-of-its-own\\.mjs'");
    for (const [name, what] of [
      ['starts-a-child', 'A child process \\(execFileSync\\)'], ['changes-directory', 'The working directory'],
      ['writes-environment', 'The environment \\(CELLUCID_PLANTED\\)'], ['listens-for-a-signal', 'A SIGTERM handler'],
      ['reads-resident-memory', 'The resident memory \\(process\\.memoryUsage\\(\\)\\.rss\\)'],
    ]) {
      assert.match(output, new RegExp(`^# not ok .*${name}\\.test\\.mjs$`, 'm'), output);
      assert.match(output, refusal(what), `${name}:\n${output}`);
    }
    assert.match(output, /^# not ok .*asks-the-network\.test\.mjs$/m, output);
    assert.match(output, /\[network guard\] refused https:\/\/example\.invalid\//, output);
    assert.match(output, /ℹ files 9/);
    assert.match(output, /^ℹ fail 6$/m, output);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('files in threads at once share no broadcast channel and no Web Lock; a file\'s own workers share its', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'cellucid-web-test-realms-'));
  try {
    const marker = name => JSON.stringify(path.join(dir, name));
    const until = JSON.stringify(pathToFileURL(path.join(ROOT, 'tests', 'helpers', 'until.mjs')).href);
    const head = `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { existsSync, writeFileSync } from 'node:fs';\nimport { Worker } from 'node:worker_threads';\nimport { until } from ${until};\n`;
    // The first holds the lock and has posted on the channel until the second
    // is done; its own worker hears it, and it hears its worker.
    const holder = `${head}test('holds the lock and posts', async () => {
  await navigator.locks.request('one lock', { ifAvailable: true }, async lock => {
    assert.equal(lock?.name, 'one lock');
    const channel = new BroadcastChannel('one channel');
    const heard = [];
    channel.onmessage = event => heard.push(event.data);
    const worker = new Worker("const channel = new BroadcastChannel('one channel'); channel.onmessage = event => { channel.postMessage('worker heard ' + event.data); channel.close(); };", { eval: true });
    await until(async () => (await navigator.locks.query()).held.some(held => held.name === 'one lock'), 'the lock listed as held');
    await until(() => { channel.postMessage('from the holder'); return heard.length > 0; }, 'its worker\\'s answer');
    assert.deepEqual(heard, ['worker heard from the holder']);
    writeFileSync(${marker('posted')}, '');
    await until(() => existsSync(${marker('done')}), 'the other file done');
    channel.close();
    await worker.terminate();
  });
});\n`;
    // The second, once the first holds the lock and has posted, finds the lock
    // free and hears nothing but its own: a message on a channel is delivered
    // in the order it was posted, so its own echo comes after anything posted
    // before it.
    const other = `${head}test('finds the lock free and hears nothing of the other file', async () => {
  await until(() => existsSync(${marker('posted')}), 'the other file holding its lock');
  const listening = new BroadcastChannel('one channel');
  const heard = [];
  listening.onmessage = event => heard.push(event.data);
  const speaking = new BroadcastChannel('one channel');
  await navigator.locks.request('one lock', { ifAvailable: true }, async lock => {
    assert.equal(lock?.name, 'one lock', 'the lock another file holds is not this file\\'s');
    assert.deepEqual((await navigator.locks.query()).held.map(held => held.name), ['one lock']);
  });
  speaking.postMessage('own');
  await until(() => heard.includes('own'), 'its own message');
  assert.deepEqual(heard, ['own']);
  listening.close();
  speaking.close();
  writeFileSync(${marker('done')}, '');
});\n`;
    const files = [['holder', holder], ['other', other]].map(([name, source]) => {
      const file = path.join(dir, `${name}.test.mjs`);
      writeFileSync(file, source);
      return file;
    });
    // Side by side whatever this machine's CPUs: on two, the runner runs one
    // file at a time, and the first would wait for the second without end.
    const run = runWebTests(files, 300_000, { CELLUCID_TEST_FILES_AT_ONCE: '2' });
    const output = `${run.stdout}\n${run.stderr}`;
    assert.equal(run.status, 0, output);
    assert.match(output, /ℹ pass 2/, output);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the runner times each file it runs, and starts the next run\'s files longest first, the untimed before them', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'cellucid-web-test-durations-'));
  try {
    const table = path.join(dir, 'durations', 'test-durations.json');
    assert.equal(durationsFile(ROOT, { CELLUCID_TEST_DURATIONS: table }), table);
    assert.equal(durationsFile(ROOT, {}), path.join(ROOT, 'node_modules', '.cache', 'cellucid', 'test-durations.json'));
    const files = Object.fromEntries(['first', 'second', 'new', 'medium'].map(name => [name, path.join(dir, `${name}.test.mjs`)]));
    for (const [name, file] of Object.entries(files)) writeFileSync(file, `import test from 'node:test';\ntest('${name}', () => {});\n`);
    const given = [files.first, files.second, files.new, files.medium];
    const key = file => relativePath(ROOT, file);

    // No table yet: every file starts as given, and the run writes one with the time of each file it ran, from its
    // start to its end: at least the time node:test says the file's own tests took.
    assert.deepEqual(longestFirst(given, ROOT, readDurations(table).records), given);
    const first = runWebTests([files.first, files.second], 300_000, { CELLUCID_TEST_DURATIONS: table });
    assert.equal(first.status, 0, `${first.stdout}\n${first.stderr}`);
    const timed = readDurations(table);
    assert.equal(timed.error, null);
    assert.deepEqual([...timed.records.keys()].sort(), [key(files.first), key(files.second)].sort());
    for (const file of [files.first, files.second]) {
      const own = new RegExp(`^# ok ${relativePath(ROOT, file).replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')}\n[\\s\\S]*?^# duration_ms ([\\d.]+)$`, 'm').exec(first.stdout);
      assert.ok(own !== null, first.stdout);
      assert.ok(timed.records.get(key(file)).ms >= Math.floor(Number(own[1])), `${file}: its wall time`);
    }
    // Then the untimed files first, as given, and the timed ones longest first.
    const ms = file => timed.records.get(key(file)).ms;
    const longer = ms(files.first) >= ms(files.second) ? files.first : files.second;
    const shorter = longer === files.first ? files.second : files.first;
    assert.deepEqual(longestFirst(given, ROOT, timed.records), [files.new, files.medium, longer, shorter]);
    const took = ms => ({ ms, mb: null });
    const equal = new Map([[key(files.second), took(5)], [key(files.first), took(5)], [key(files.medium), took(9)]]);
    assert.deepEqual(longestFirst(given, ROOT, equal), [files.new, files.medium, files.first, files.second], 'equal times as given');

    // A run merges its files into the table and keeps the others; an entry whose file is gone is dropped, and a run
    // that measured no memory of a file keeps what was last measured.
    assert.equal(recordDurations(table, ROOT, new Map([[files.medium, { ms: 50, mb: 70 }], [path.join(dir, 'gone.test.mjs'), took(9)]])), null);
    assert.equal(recordDurations(table, ROOT, new Map([[files.medium, took(60)]])), null);
    const merged = readDurations(table).records;
    assert.deepEqual([...merged.keys()].sort(), [key(files.first), key(files.second), key(files.medium)].sort());
    assert.deepEqual(merged.get(key(files.medium)), { ms: 60, mb: 70 });
    assert.deepEqual(merged.get(key(files.second)), timed.records.get(key(files.second)));
    assert.deepEqual(readdirSync(path.dirname(table)), ['test-durations.json'], 'written whole: nothing is left beside it');

    // A table that cannot be read costs only the order: the run starts its files as given, passes, and writes it anew.
    writeFileSync(table, '{"version": 2, "files": ');
    assert.notEqual(readDurations(table).error, null);
    assert.deepEqual(readDurations(table).records, new Map());
    const unread = runWebTests([files.new], 300_000, { CELLUCID_TEST_DURATIONS: table });
    assert.equal(unread.status, 0, `${unread.stdout}\n${unread.stderr}`);
    assert.deepEqual([...readDurations(table).records.keys()], [key(files.new)]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('what a file holds is measured as it runs, its thread\'s heap and array buffers, or the processes of its group', async () => {
  const hold = 'const held = new Uint8Array(100 * 2 ** 20).fill(1); setInterval(() => held.length, 1000);';
  const thread = new Worker(hold, { eval: true });
  const watched = watchThread(thread);
  try {
    await until(() => watched.mb >= 100, 'the thread\'s 100 MB measured');
  } finally {
    watched.stop();
    await thread.terminate();
  }
  assert.ok(watched.mb < 300, `${watched.mb} MB`);

  if (process.platform === 'win32') return; // No `ps`, nor process groups: such a file stays unmeasured.
  // The group's leader holds nothing: the process it starts does.
  const leader = spawn(process.execPath, ['-e', `require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(hold)}], { stdio: 'ignore' }); setInterval(() => {}, 1000);`], { detached: true, stdio: 'ignore' });
  const group = watchGroup(leader.pid);
  try {
    await until(() => group.mb >= 100, 'the group\'s 100 MB measured', { boundMs: 120_000 });
  } finally {
    group.stop();
    process.kill(-leader.pid, 'SIGKILL');
  }
});

test('the runner starts as many files at once as fit in its memory, saying so, and refuses when one cannot fit', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'cellucid-web-test-memory-'));
  try {
    const table = path.join(dir, 'test-durations.json');
    const log = path.join(dir, 'log');
    const files = ['one', 'two', 'three'].map(name => path.join(dir, `${name}.test.mjs`));
    for (const file of files) {
      writeFileSync(file, "import { appendFileSync } from 'node:fs';\nimport test from 'node:test';\n"
        + `appendFileSync(${JSON.stringify(log)}, '+');\ntest('ends', () => {});\nprocess.on('exit', () => appendFileSync(${JSON.stringify(log)}, '-'));\n`);
    }
    const held = mb => new Map(files.map(file => [file, { ms: 1, mb }]));
    const env = { CELLUCID_TEST_DURATIONS: table, CELLUCID_TEST_FILES_AT_ONCE: '3' };
    const run = (mb, memory) => {
      writeFileSync(log, '');
      if (mb === null) rmSync(table, { force: true });
      else assert.equal(recordDurations(table, ROOT, held(mb)), null);
      const { status, stdout, stderr } = runWebTests(files, 300_000, { ...env, CELLUCID_TEST_MEMORY_MB: String(memory) });
      return { status, output: `${stdout}\n${stderr}`, log: readFileSync(log, 'utf8') };
    };

    // Room for all three, then for two, as the plan keeps for each: never three at once, and said.
    const all = run(300, Math.ceil(3 * plannedMb(300)) + SPARE_MB);
    assert.equal(all.status, 0, all.output);
    assert.doesNotMatch(all.output, /of memory allows/);
    const two = run(300, Math.ceil(2 * plannedMb(300)) + SPARE_MB);
    assert.equal(two.status, 0, two.output);
    assert.match(two.output, /^# [\d.]+ (?:GB|MB) of memory allows 2 test files at once, of up to 3$/m);
    assert.equal(two.log.length, 6, two.log);
    let underWay = 0;
    for (const event of two.log) {
      underWay += event === '+' ? 1 : -1;
      assert.ok(underWay <= 2, `${two.log}: three files at once`);
    }

    // Less than one file holds, by its measure or, not measured, by what it may hold: refused, and none started.
    for (const [mb, says] of [[300, /needs 300 MB/], [null, /may need \d+ MB/]]) {
      const refused = run(mb, 200);
      assert.equal(refused.status, 1, refused.output);
      assert.match(refused.output, /^✖ not enough memory: .*\.test\.mjs .*, and these tests may use 200 MB/m);
      assert.match(refused.output, says);
      assert.equal(refused.log, '', 'a refused run starts no file');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the memory a run may use is the tightest limit on its process, less what is in use under it and not its page cache', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'cellucid-cgroup-'));
  try {
    const GB = 2 ** 30;
    const plant = (folder, files) => {
      mkdirSync(path.join(dir, folder), { recursive: true });
      for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, folder, name), `${text}\n`);
    };
    // A Slurm job on cgroup v2: the limit stands on the job, above the process's own cgroup.
    plant('job/step/task', { 'memory.max': 'max', 'memory.current': 1 * GB, 'memory.stat': 'anon 0' });
    plant('job/step', { 'memory.max': 'max' });
    plant('job', { 'memory.max': 8 * GB, 'memory.current': 3 * GB, 'memory.stat': `anon ${GB / 2}\nactive_file ${GB}\ninactive_file ${GB}` });
    const job = usableMemory({ cgroups: '0::/job/step/task\n', root: dir, machine: 64 * GB, held: GB / 4 });
    assert.deepEqual(job, { limitMb: 8 * 1024, freeMb: 7 * 1024 });
    // The machine's own memory where it is tighter, and where no cgroup bounds the process.
    const machine = { limitMb: 4 * 1024, freeMb: 3.75 * 1024 };
    assert.deepEqual(usableMemory({ cgroups: '0::/job/step/task\n', root: dir, machine: 4 * GB, held: GB / 4 }), machine);
    assert.deepEqual(usableMemory({ cgroups: '', root: dir, machine: 4 * GB, held: GB / 4 }), machine);
    // cgroup v1: the memory controller's own tree, `total_` lines, and near 2^63 for no limit.
    plant('memory/box', { 'memory.limit_in_bytes': 2 * GB, 'memory.usage_in_bytes': GB, 'memory.stat': `total_active_file ${GB / 2}\ntotal_inactive_file 0\nactive_file 0` });
    plant('memory', { 'memory.limit_in_bytes': '9223372036854771712' });
    assert.deepEqual(usableMemory({ cgroups: '5:memory:/box\n1:cpu:/elsewhere\n', root: dir, machine: 64 * GB, held: 0 }), { limitMb: 2048, freeMb: 1536 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('asked for second tries, a file that fails once is unstable and the run passes; one that fails twice fails it; no file\'s own runs are asked for them', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'cellucid-web-test-runner-tries-'));
  const planted = (name, source) => {
    const file = path.join(dir, `${name}.test.mjs`);
    writeFileSync(file, `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { existsSync, writeFileSync } from 'node:fs';\n${source}`);
    return file;
  };
  const mark = path.join(dir, 'ran-once');
  const once = planted('once', `test('holds', async t => { await t.test('from its second run on', () => { const ran = existsSync(${JSON.stringify(mark)}); writeFileSync(${JSON.stringify(mark)}, ''); assert.equal(ran, true, 'only the first run fails'); }); });\n`);
  const always = planted('always', "test('never holds', () => assert.deepEqual([1], [2]));\n");
  const unasked = planted('unasked', "test('is not asked', () => assert.equal(process.env.CELLUCID_SECOND_TRIES, undefined));\n");
  // The run's record is written in this checkout, as every run's is: told apart by its part, and removed.
  const folder = path.join(ROOT, RECORDS_FOLDER);
  const recordOfPart = part => {
    const found = readdirSync(folder).map(name => path.join(folder, name)).find(file => JSON.parse(readFileSync(file, 'utf8')).part === part);
    const record = JSON.parse(readFileSync(found, 'utf8'));
    rmSync(found);
    return record;
  };
  const again = part => ({ CELLUCID_SECOND_TRIES: '1', CELLUCID_CI_PART: part });

  const green = runWebTests([once, unasked], 300_000, again(`${dir} green`));
  assert.equal(green.status, 0, `${green.stdout}\n${green.stderr}`);
  assert.match(green.stdout, /⚠ unstable files, which failed and then passed alone:\n⚠ .*once\.test\.mjs/);
  assert.match(green.stdout, /^ℹ fail 0$/m);
  const { ran, tests: [unstable] } = recordOfPart(`${dir} green`);
  assert.deepEqual([unstable.outcome, unstable.title, unstable.tries, unstable.line], ['unstable', 'from its second run on', 2, 4]);
  assert.match(unstable.error, /^only the first run fails/);
  assert.deepEqual(ran.map(({ engine, files }) => [engine, files.length, files.includes(unstable.file)]), [[null, 2, true]], 'the files that ran, a good one too');

  const red = runWebTests([always], 300_000, again(`${dir} red`));
  assert.equal(red.status, 1, `${red.stdout}\n${red.stderr}`);
  assert.match(red.stdout, /✖ failing files:\n✖ .*always\.test\.mjs/);
  const { tests: [failed] } = recordOfPart(`${dir} red`);
  assert.deepEqual([failed.outcome, failed.title, failed.tries, failed.why], ['red', 'never holds', 2, null]);
  assert.match(failed.error, /strictly deep-equal/);

  rmSync(mark);
  const strict = runWebTests([once], 300_000, { CELLUCID_SECOND_TRIES: '' });
  assert.equal(strict.status, 1, 'unasked, the first failure is red');
});

test('the parts of the suite hold every contract test once and come out alike, and --part takes no file beside it', () => {
  const files = readdirSync(path.join(ROOT, 'tests')).filter(name => name.endsWith('.test.mjs')).sort();
  for (const n of [1, 2, 3, 7]) {
    const parts = Array.from({ length: n }, (_, at) => filesOfPart(files, `${at + 1}/${n}`));
    assert.deepEqual(parts.flat().sort(), files, `${n} parts hold every file once`);
    assert.ok(Math.max(...parts.map(part => part.length)) - Math.min(...parts.map(part => part.length)) <= 1);
    // The numbered shares of one long test, neighbors in the list, go to different machines.
    if (n === 3) for (const part of parts) assert.ok(!part.some((name, at) => files.indexOf(part[at + 1]) === files.indexOf(name) + 1));
  }
  for (const wrong of ['', '0/3', '4/3', '1', '1/0', 'a/b', '1/3/3']) assert.throws(() => filesOfPart(files, wrong), { code: 'test-part-form' }, wrong);
  const refused = runWebTests(['--part=1/3', 'tests/debounce-contract.test.mjs'], 60_000);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /--part=k\/n runs one part of every contract test.* and takes no file/);
});

test('the files that ask something of the machine are told by what they import, and are some of the suite and not all', () => {
  // One file of each kind, as test files are written, and what each asks.
  const planted = [
    [['process'], "import { spawn } from 'node:child_process';"],
    [['process'], "import { runChild } from './helpers/sync-child.mjs';"],
    [['port'], "import http from 'node:http';"],
    [['port'], "test('a', async () => {\n  const { createServer } = await import('node:net');\n});"],
    [['files'], "import {\n  mkdtempSync,\n  readFileSync as read,\n} from 'node:fs';"],
    [['files'], "import { readFile, readdir } from 'node:fs/promises';"],
    [['files'], "import fs from 'node:fs';\nfs.promises.writeFile('a', '');"],
    [['clock'], 'const from = performance.now();'],
    [['clock', 'process', 'files'], "import { fork } from 'node:child_process';\nimport { statSync } from 'node:fs';\nconst at = Date.now();"],
    [[], "import { readFileSync, existsSync as there } from 'node:fs';\nimport { readFile } from 'node:fs/promises';"],
    [[], "import fs from 'node:fs';\nfs.readFileSync('a');"],
    [[], "/** It says `Date.now()`. */\n// import { spawn } from 'node:child_process';\nimport test from 'node:test';\nclock.rename('a');"],
  ];
  for (const [asked, source] of planted) assert.deepEqual(askedOfTheMachine(source).sort(), asked.sort(), source);

  const every = readdirSync(path.join(ROOT, 'tests')).filter(name => name.endsWith('.test.mjs')).sort().map(name => path.join(ROOT, 'tests', name));
  const chosen = machineContracts(every);
  // It chooses this file, which starts processes, and a comparison of numbers not; and never none of the suite, nor
  // more than a third: a push's Macs run it beside their specs.
  assert.ok(chosen.includes(fileURLToPath(import.meta.url)));
  assert.ok(!chosen.includes(path.join(ROOT, 'tests', 'debounce-contract.test.mjs')));
  assert.ok(chosen.length > 50 && chosen.length < every.length / 3, `${chosen.length} of ${every.length}`);

  // The runner says how many it chose, and runs its part of them.
  const parts = chosen.length;
  const last = runWebTests(['--of-the-machine', `--part=${parts}/${parts}`], 300_000);
  assert.match(last.stdout, new RegExp(`^ℹ ${parts} of ${every.length} files ask something of the machine itself; 1 of them are part ${parts}/${parts}$`, 'm'), last.stderr);
  assert.match(last.stdout, new RegExp(`^# ok tests/${path.basename(chosen.at(-1)).replaceAll('.', '\\.')}$`, 'm'));
  const refused = runWebTests(['--of-the-machine', 'tests/debounce-contract.test.mjs'], 60_000);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /--of-the-machine of those that ask something of the machine, and takes no file/);
});

/** A Python 3 that can say what a process took with all it started, or undefined (Windows has no such call). */
const PYTHON = process.platform === 'win32' ? undefined : ['python3', 'python'].find(name => runChild(name, ['-c', 'import os, sys; sys.exit(sys.version_info < (3, 9) or not hasattr(os, "wait4"))']).status === 0);

test('the files a push changes are priced alone in processor seconds, all they start counted, and named over the bound; one that failed is said', { skip: PYTHON === undefined && 'no Python that says what a process took' }, () => {
  const repository = mkdtempSync(path.join(tmpdir(), 'cellucid-heavy-'));
  const put = (name, source) => {
    mkdirSync(path.dirname(path.join(repository, name)), { recursive: true });
    writeFileSync(path.join(repository, name), source);
  };
  const git = (...arguments_) => {
    const done = runChild('git', ['-C', repository, '-c', 'user.name=t', '-c', 'user.email=t@example.org', '-c', 'commit.gpgsign=false', ...arguments_], { encoding: 'utf8' });
    assert.equal(done.status, 0, done.stderr);
  };
  try {
    put('scripts/list-heavy-contract-tests.py', readFileSync(path.join(ROOT, 'scripts', 'list-heavy-contract-tests.py'), 'utf8'));
    put('scripts/network-guard-preload.mjs', '');
    put('tests/helpers/spin.mjs', 'export const seconds = 0;\n');
    // Its seconds are those of a process it starts.
    put('tests/imports-changed.test.mjs', "import { spawnSync } from 'node:child_process';\nimport test from 'node:test';\nimport { seconds } from './helpers/spin.mjs';\n"
      + "test('spins', () => { spawnSync(process.execPath, ['-e', `while (process.cpuUsage().user < ${seconds * 1e6});`]); });\n");
    put('tests/as-it-was.test.mjs', "import test from 'node:test';\ntest('passes', () => {});\n");
    git('init', '--quiet');
    git('add', '.');
    git('commit', '--quiet', '-m', 'as it was');
    put('tests/helpers/spin.mjs', 'export const seconds = 1;\n');
    put('tests/new.test.mjs', "import test from 'node:test';\ntest('fails', () => { throw new Error('planted'); });\n");
    const list = (...arguments_) => runChild(PYTHON, [path.join(repository, 'scripts', 'list-heavy-contract-tests.py'), '--since', 'HEAD', ...arguments_], { encoding: 'utf8' });

    const every = list('--over', '0');
    assert.equal(every.status, 0, every.stderr);
    const named = Object.fromEntries([...every.stdout.matchAll(/^ +([\d.]+) {2}(.*)$/gm)].map(([, seconds, file]) => [file, Number(seconds)]));
    assert.deepEqual(Object.keys(named).sort(), ['tests/imports-changed.test.mjs', 'tests/new.test.mjs  (it failed)'], every.stdout);
    assert.ok(named['tests/imports-changed.test.mjs'] >= 1, 'a process the file started spun for a processor second');
    assert.match(every.stdout, /^2 of 2 contract test files took more than 0 processor seconds, of \d+ together\.$/m);
    // Under the bound a file is not named, but for one that failed; whatever it finds, the list fails nothing.
    const none = list('--over', '1e6');
    assert.deepEqual([none.status, none.stdout.replace(/^ +[\d.]+/gm, 'N').replace(/of \d+ together/, 'of N together')], [0, 'N  tests/new.test.mjs  (it failed)\n0 of 2 contract test files took more than 1e+06 processor seconds, of N together.\n']);
  } finally {
    rmSync(repository, { recursive: true, force: true });
  }
});
