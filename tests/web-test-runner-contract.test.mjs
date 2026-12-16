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
 */
// It runs the runner as a child process.
import './helpers/process-of-its-own.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { getHeapStatistics } from 'node:v8';

import { runChild } from './helpers/sync-child.mjs';
import { until } from './helpers/until.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
/** The line by which a planted file asks for a process of its own, as a test file of the tree writes it. */
const OWN_PROCESS = `import ${JSON.stringify(pathToFileURL(path.join(ROOT, 'tests', 'helpers', 'process-of-its-own.mjs')).href)};\n`;

/** `run-web-tests.mjs` on `files` with the stall bound `stallMs`, outside this run. */
function runWebTests(files, stallMs, env = {}) {
  // Not a part of this run (`node --test` marks its files' processes).
  const { NODE_TEST_CONTEXT: _part, ...inherited } = process.env;
  // The runner ends by itself, each file finishing or stopped once it has
  // finished no test for `stallMs`; `runChild` bounds it at half of this
  // run's own stall bound all the same, and its SIGTERM has the runner stop
  // its files' process trees before it ends.
  return runChild(process.execPath, [path.join(ROOT, 'scripts', 'run-web-tests.mjs'), ...files], {
    encoding: 'utf8',
    env: { ...inherited, ...env, CELLUCID_TEST_STALL_MS: String(stallMs) },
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
    const runner = spawn(process.execPath, [path.join(ROOT, 'scripts', 'run-web-tests.mjs'), file], { stdio: 'ignore', env: { ...inherited, CELLUCID_TEST_STALL_MS: '300000' } });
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
      'in-a-thread': `${where}test('in a thread, with a process\\'s heap', () => { assert.equal(isMainThread, false); assert.equal(getHeapStatistics().heap_size_limit, Number(process.env.PROCESS_HEAP_LIMIT)); });\n`,
      'in-a-process': `${OWN_PROCESS}${where}test('in a process', () => assert.equal(isMainThread, true));\n`,
      // Each of these catches nothing: the error fails its test.
      'starts-a-child': "import test from 'node:test';\nimport { execFileSync } from 'node:child_process';\ntest('starts a child', () => execFileSync(process.execPath, ['-e', '']));\n",
      'changes-directory': "import test from 'node:test';\ntest('changes directory', () => process.chdir('..'));\n",
      'writes-environment': "import test from 'node:test';\ntest('writes the environment', () => { process.env.CELLUCID_PLANTED = '1'; });\n",
      'listens-for-a-signal': "import test from 'node:test';\ntest('listens for a signal', () => { process.on('SIGTERM', () => {}); });\n",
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
    ]) {
      assert.match(output, new RegExp(`^# not ok .*${name}\\.test\\.mjs$`, 'm'), output);
      assert.match(output, refusal(what), `${name}:\n${output}`);
    }
    assert.match(output, /^# not ok .*asks-the-network\.test\.mjs$/m, output);
    assert.match(output, /\[network guard\] refused https:\/\/example\.invalid\//, output);
    assert.match(output, /ℹ files 8/);
    assert.match(output, /^ℹ fail 5$/m, output);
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
    const run = runWebTests(files, 300_000);
    const output = `${run.stdout}\n${run.stderr}`;
    assert.equal(run.status, 0, output);
    assert.match(output, /ℹ pass 2/, output);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
