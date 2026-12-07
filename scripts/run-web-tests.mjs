import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { Worker, setEnvironmentData } from 'node:worker_threads';

import { coreTestFiles } from './test-suites.mjs';
import { TEST_STALL_MS } from './test-stall.mjs';
import { TEST_FILE_REALM, TEST_FILE_THREAD } from './test-thread-preload.cjs';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const testsDirectory = path.join(repositoryRoot, 'tests');

// `--core`: the core contract tests (`scripts/test-suites.mjs`, `npm run
// test:core`). Else the files named on the command line, else every contract
// test.
const named = process.argv.slice(2);
if (named.includes('--core') && named.length > 1) {
  throw new Error('--core runs the core contract tests and takes no file.');
}
const testFiles = named[0] === '--core'
  ? coreTestFiles()
  : named.length > 0
    ? named.map(file => path.resolve(file))
    : readdirSync(testsDirectory, { withFileTypes: true })
      .filter(entry => entry.isFile() && entry.name.endsWith('.test.mjs'))
      .map(entry => path.join(testsDirectory, entry.name))
      .sort();

if (testFiles.length === 0) {
  throw new Error(`No web contract tests found in ${testsDirectory}`);
}

// No contract test reaches the network: every request to a host other than
// this machine is refused, and the test file that made it fails, naming it
// (`network-guard-preload.mjs`). Preloaded, it runs in every test file's
// thread and process.
const NETWORK_GUARD = pathToFileURL(path.join(repositoryRoot, 'scripts', 'network-guard-preload.mjs')).href;
// A file's thread keeps to itself, and what belongs to the whole process
// fails in it (`test-thread-preload.cjs`).
const THREAD_GUARD = path.join(repositoryRoot, 'scripts', 'test-thread-preload.cjs');
const TEST_ARGUMENTS = ['--import', NETWORK_GUARD, '--test-reporter=tap'];

// As many files at once as `node --test` runs by default.
const PARALLEL = Math.max(1, (os.availableParallelism?.() ?? os.cpus().length) - 1);

const RESULT_LINE = /^\s*(?:not )?ok \d+ - (.*?)(?: # .*)?$/;
const COUNT_LINE = /^# (tests|suites|pass|fail|cancelled|skipped|todo) (\d+)$/;
/** Each file's realm in its thread (`TEST_FILE_REALM`): its place in this run. */
let realms = 0;
/** A file's own static import of `tests/helpers/process-of-its-own.mjs`, at the start of a line. */
const OWN_PROCESS_IMPORT = /^import\s+(['"])[^'"\n]*\/process-of-its-own\.mjs\1/m;

/**
 * Whether a test file runs in a process of its own: it says so by importing
 * `tests/helpers/process-of-its-own.mjs` (which lists when a file must).
 * Every other file runs in a worker thread of this process, which costs a
 * small part of a process's start.
 */
function runsInOwnProcess(file) {
  return OWN_PROCESS_IMPORT.test(readFileSync(file, 'utf8'));
}

/** Each running file's way to stop it with what it started (`runFile`). */
const running = new Set();

// Each file's scratch space is a folder of this run's, its `TMPDIR` (`TEMP`
// and `TMP` on Windows): what `os.tmpdir()` answers in its thread or process,
// and where Python, R and the other programs its tests start write their
// temporary files. It is removed once the file has ended, however it ended:
// passed, failed, stopped for a stall (a thread terminated, a process group
// killed, neither able to clean up after itself) or with the run. The run's
// folder goes when the run ends, on a signal too; one a run killed outright
// left (its process gone) goes at the start of the next run. The names stay
// short: a Unix socket's path under them (a Python pool's listener) has about
// 100 bytes on macOS.
const SCRATCH_PREFIX = 'cellucid-t';
const systemScratch = os.tmpdir();
/** Whether a process of that id is running (one of another user's is: it cannot be signalled). */
function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}
/** Remove a scratch folder; one that cannot be removed (a file still held open on Windows) is said, not fatal to the run. */
function removeScratch(folder) {
  try {
    rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
  } catch (error) {
    process.stdout.write(`# the scratch folder ${folder} could not be removed: ${error.message}\n`);
  }
}
for (const entry of readdirSync(systemScratch)) {
  const owner = new RegExp(`^${SCRATCH_PREFIX}(\\d+)$`).exec(entry);
  if (owner !== null && !isRunning(Number(owner[1]))) removeScratch(path.join(systemScratch, entry));
}
const runScratch = path.join(systemScratch, `${SCRATCH_PREFIX}${process.pid}`);
removeScratch(runScratch);
mkdirSync(runScratch);
process.on('exit', () => removeScratch(runScratch));
/** How many files have had a scratch folder: each its own, by its number. */
let scratches = 0;

/** Stop `child` and every process it started (a subprocess one of its tests left running). */
function stopTree(child) {
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      child.kill('SIGKILL');
    }
  }
}

// A file's process leads a process group of its own (`detached`, POSIX), and
// the terminal's Ctrl-C and a CI cancellation signal only this process's
// group: without this, an interrupted run would leave every file it had started
// running, a hung one for ever. Each is stopped with its tree before this
// process ends on the signal; the files' threads end with it. (On Windows the
// files share this console, which delivers Ctrl-C to each of them.)
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.once(signal, () => {
    for (const stop of running) stop();
    process.exit(128 + (os.constants.signals[signal] ?? 0));
  });
}

/**
 * Run one test file, its results read as they come (TAP): `{file, ok,
 * output, counts, stalled, ended}`; `stalled` names the last test it
 * finished when it was stopped for finishing none for `TEST_STALL_MS`, and
 * `ended` says how a file that failed outside its tests ended.
 *
 * A file passes only once node:test has said its summary (`# tests N`): a
 * thread or process that ended with a zero code before it (`process.exit`
 * in a test) left tests unrun.
 *
 * The file is the entry module of its thread or process, not a file handed
 * to `node --test`. `node --test` runs even one file in a second, child
 * process (a second start of Node and of the network guard for every file),
 * and its one way to run in the process it is given,
 * `--test-isolation=none`, passes a file whose module throws after it has
 * registered a test: the error is dropped and the process exits 0. Run as
 * the entry module, such a throw ends the thread or process with an error,
 * as does an error raised after its test has ended. Either fails the file
 * while its TAP counts no failed test, so the summary counts each failed
 * file that counts none as one failure (`tests/web-test-runner-contract.test.mjs`).
 */
function runFile(file) {
  return new Promise(resolve => {
    const inProcess = runsInOwnProcess(file);
    const scratch = path.join(runScratch, String(scratches++));
    mkdirSync(scratch);
    const env = { ...process.env, TMPDIR: scratch, TEMP: scratch, TMP: scratch };
    let output = '';
    let pending = '';
    // A monotonic clock: a wall clock the host steps (NTP on a CI machine
    // that has just booted) would stop a file that is making progress.
    let lastProgress = performance.now();
    let lastTest = null;
    let stalled = null;
    const counts = {};
    const readResults = chunk => {
      output += chunk;
      pending += chunk;
      const lines = pending.split('\n');
      pending = lines.pop();
      for (const line of lines) {
        const result = RESULT_LINE.exec(line);
        if (result) {
          lastProgress = performance.now();
          lastTest = result[1];
        }
        const count = COUNT_LINE.exec(line);
        if (count) counts[count[1]] = Number(count[2]);
      }
    };
    const readOther = chunk => {
      output += chunk;
    };

    let stop;
    let watch;
    const settle = (ok, ended) => {
      running.delete(stop);
      clearInterval(watch);
      removeScratch(scratch);
      const summarized = counts.tests !== undefined;
      resolve({
        file, ok: stalled === null && ok && summarized, output, counts, stalled,
        ended: ended ?? (ok && !summarized ? 'it ended before node:test said its summary, so tests of it did not run' : null),
      });
    };
    if (inProcess) {
      const child = spawn(process.execPath, [...TEST_ARGUMENTS, file], {
        cwd: repositoryRoot,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        // Its own process group, so a stopped file takes the processes its tests started with it.
        detached: process.platform !== 'win32',
      });
      stop = () => stopTree(child);
      // Decoded as streams, so a character split between two chunks (the
      // reporter's "ℹ", any test's name) is never torn into replacement marks.
      child.stdout.setEncoding('utf8').on('data', readResults);
      child.stderr.setEncoding('utf8').on('data', readOther);
      child.on('error', error => {
        output += `\n# the file's process failed: ${error.message}\n`;
      });
      // `close`: after the process has exited and its output has been read to the end.
      child.on('close', (code, signal) => settle(code === 0 && signal === null, signal === null ? null : `its process ended on ${signal}`));
    } else {
      // A thread starts with this process's working directory and a copy of
      // its environment, as a child process would, and with the same heap a
      // process is given (V8 sizes each isolate's heap from the machine's
      // memory alike).
      setEnvironmentData(TEST_FILE_REALM, String(realms++));
      const thread = new Worker(pathToFileURL(file), {
        execArgv: [...TEST_ARGUMENTS, '--require', THREAD_GUARD],
        env,
        workerData: TEST_FILE_THREAD,
        stdout: true,
        stderr: true,
      });
      stop = () => {
        void thread.terminate();
      };
      thread.stdout.setEncoding('utf8').on('data', readResults);
      thread.stderr.setEncoding('utf8').on('data', readOther);
      let failure = null;
      // An error the file did not catch (at import, or after its test ended) ends the thread.
      thread.on('error', error => {
        failure = error;
        output += `\n# the file's thread ended on an error it did not catch: ${error?.stack ?? error}\n`;
      });
      // Settled once the thread has exited and its output has been read to the end.
      let streams = 2;
      let exitCode = null;
      const ended = () => {
        if (exitCode === null || streams > 0) return;
        settle(exitCode === 0 && failure === null, null);
      };
      thread.stdout.on('end', () => { streams -= 1; ended(); });
      thread.stderr.on('end', () => { streams -= 1; ended(); });
      thread.on('exit', code => { exitCode = code; ended(); });
    }
    running.add(stop);
    watch = setInterval(() => {
      const quiet = performance.now() - lastProgress;
      if (quiet <= TEST_STALL_MS) return;
      stalled = { lastTest, seconds: Math.round(quiet / 1000) };
      clearInterval(watch);
      stop();
    }, Math.min(5_000, Math.max(50, Math.floor(TEST_STALL_MS / 4))));
  });
}

const queue = [...testFiles];
const results = [];
await Promise.all(Array.from({ length: Math.min(PARALLEL, queue.length) }, async () => {
  for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
    const result = await runFile(file);
    results.push(result);
    const name = path.relative(repositoryRoot, file);
    process.stdout.write(`# ${result.ok ? 'ok' : 'not ok'} ${name}\n${result.output}`);
    if (result.stalled !== null) {
      process.stdout.write(`# ${name}: no test finished for ${result.stalled.seconds} s, so it was stopped; the last finished: ${result.stalled.lastTest ?? 'none'}\n`);
    } else if (!result.ok && result.ended !== null) {
      process.stdout.write(`# ${name}: ${result.ended}\n`);
    }
  }
}));

const totals = {};
for (const { counts, ok } of results) {
  for (const [key, value] of Object.entries(counts)) totals[key] = (totals[key] ?? 0) + value;
  // A file that failed outside its tests (an error at import or after a test
  // ended, its exit code, a stall, a signal) is a failure the TAP counts miss.
  if (!ok && !(counts.fail > 0)) totals.fail = (totals.fail ?? 0) + 1;
}
const failed = results.filter(result => !result.ok).map(result => path.relative(repositoryRoot, result.file)).sort();
process.stdout.write(`\nℹ files ${results.length}\n`);
for (const key of ['tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo']) {
  process.stdout.write(`ℹ ${key} ${totals[key] ?? 0}\n`);
}
if (failed.length > 0) {
  process.stdout.write(`✖ failing files:\n${failed.map(file => `✖ ${file}`).join('\n')}\n`);
}
process.exitCode = failed.length === 0 ? 0 : 1;
