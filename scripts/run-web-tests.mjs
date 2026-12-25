import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { Worker, setEnvironmentData } from 'node:worker_threads';

import { filesOfPart } from './lib/contract-parts.mjs';
import { machineContracts } from './lib/machine-contracts.mjs';
import { relativePath } from './lib/relative-path.mjs';
import {
  makeRunScratch, removeScratch as removeScratchFolder, runScratchFolder, scratchEnvironment, sweepEndedRuns,
} from './lib/run-scratch.mjs';
import { CONTRACT_TRIES, RED_FOR_CERTAIN, SECOND_TRIES_VARIABLE, inShort, openRecord, triesAgain } from './lib/second-tries.mjs';
import { durationsFile, longestFirst, readDurations, recordDurations, recordOf } from './lib/test-durations.mjs';
import { SPARE_MB, UNMEASURED_MB, plannedMb, usableMemory, watchGroup, watchThread } from './lib/test-memory.mjs';
import { coreTestFiles } from './test-suites.mjs';
import { TEST_STALL_MS } from './test-stall.mjs';
import { TEST_FILE_REALM, TEST_FILE_THREAD } from './test-thread-preload.cjs';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const testsDirectory = path.join(repositoryRoot, 'tests');

// `--core`: the core contract tests (`scripts/test-suites.mjs`, `npm run
// test:core`). Else the files named on the command line, else every contract
// test, or of them with `--of-the-machine` those that ask something of the
// machine itself (`scripts/lib/machine-contracts.mjs`), and with `--part=k/n`
// one part (`scripts/lib/contract-parts.mjs`).
const named = process.argv.slice(2);
if (named.includes('--core') && named.length > 1) {
  throw new Error('--core runs the core contract tests and takes no file.');
}
const PART = '--part=';
const OF_THE_MACHINE = '--of-the-machine';
const part = named.find(argument => argument.startsWith(PART))?.slice(PART.length) ?? null;
const ofTheMachine = named.includes(OF_THE_MACHINE);
if ((part !== null || ofTheMachine) && named.length > Number(part !== null) + Number(ofTheMachine)) {
  throw new Error(`${PART}k/n runs one part of every contract test, or with ${OF_THE_MACHINE} of those that ask something of the machine, and takes no file.`);
}
const everyTestFile = () => readdirSync(testsDirectory, { withFileTypes: true })
  .filter(entry => entry.isFile() && entry.name.endsWith('.test.mjs'))
  .map(entry => path.join(testsDirectory, entry.name))
  .sort();
function chosenTestFiles() {
  if (named[0] === '--core') return coreTestFiles();
  if (named.length > 0 && part === null && !ofTheMachine) return named.map(file => path.resolve(file));
  const every = everyTestFile();
  const chosen = ofTheMachine ? machineContracts(every) : every;
  const own = part === null ? chosen : filesOfPart(chosen, part);
  if (ofTheMachine) process.stdout.write(`ℹ ${chosen.length} of ${every.length} files ask something of the machine itself${part === null ? '' : `; ${own.length} of them are part ${part}`}\n`);
  return own;
}
const testFiles = chosenTestFiles();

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

// As many files at once as `node --test` runs by default, or as
// `CELLUCID_TEST_FILES_AT_ONCE` says (a test of the runner whose files must
// run side by side asks for two, whatever the CPUs of the machine), and no
// more than the memory this process may use holds (`startFiles`).
const PARALLEL = wholeNumber('CELLUCID_TEST_FILES_AT_ONCE', 'files') ?? Math.max(1, os.availableParallelism() - 1);
// `CELLUCID_TEST_MEMORY_MB` stands in for that memory: a test of the runner
// states it.
const namedMemory = wholeNumber('CELLUCID_TEST_MEMORY_MB', 'MB');
const MEMORY = namedMemory === null ? usableMemory() : { limitMb: namedMemory, freeMb: namedMemory };

/** How many of its slowest files a run names at its end. */
const SLOWEST_SAID = 10;

/** Whether a file that failed runs again (`tryFailedAgain`); read before anything runs, so a wrong value ends the run at once. */
const TRIES_AGAIN = triesAgain(process.env);

/** The setting `name`, a whole number from 1 (of `unit`), or null when it is not set. */
function wholeNumber(name, unit) {
  const value = process.env[name];
  if (value === undefined || value === '') return null;
  const count = Number(value);
  if (!Number.isInteger(count) || count < 1) {
    throw new Error(`${name} must be a whole number of ${unit} from 1, not ${JSON.stringify(value)}.`);
  }
  return count;
}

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
  if (!ownProcess.has(file)) ownProcess.set(file, OWN_PROCESS_IMPORT.test(readFileSync(file, 'utf8')));
  return ownProcess.get(file);
}
/** `runsInOwnProcess` of each file asked about, which is read once. */
const ownProcess = new Map();

/** Each running file's way to stop it with what it started (`runFile`). */
const running = new Set();

// Each file's scratch space is a folder of this run's, its `TMPDIR` (`TEMP`
// and `TMP` on Windows): what `os.tmpdir()` answers in its thread or process,
// and where Python, R and the other programs its tests start write their
// temporary files. It is removed once the file has ended, however it ended:
// passed, failed, stopped for a stall (a thread terminated, a process group
// killed, neither able to clean up after itself) or with the run. The run's
// folder goes when the run ends, on a signal too; one a run killed outright
// left (its owner gone, on this computer and in this process-id namespace)
// goes at the start of the next run (`scripts/lib/run-scratch.mjs`).
const SCRATCH_PREFIX = 'cellucid-t';
const systemScratch = os.tmpdir();
/** Remove a scratch folder; one that cannot be removed is said, not fatal to the run. */
function removeScratch(folder) {
  const error = removeScratchFolder(folder);
  if (error !== null) process.stdout.write(`# the scratch folder ${folder} could not be removed: ${error.message}\n`);
}
for (const { folder, error } of sweepEndedRuns(systemScratch, SCRATCH_PREFIX)) {
  process.stdout.write(`# the scratch folder ${folder} could not be removed: ${error.message}\n`);
}
const runScratch = runScratchFolder(systemScratch, SCRATCH_PREFIX);
makeRunScratch(runScratch);
process.on('exit', () => removeScratch(runScratch));
/** How many files have had a scratch folder: each its own, by its number. */
let scratches = 0;
/**
 * Where Node keeps the compiled code of the modules this run's files load (`NODE_COMPILE_CACHE`): hundreds of files and
 * the workers they start each load the same modules in a thread or process of their own, and all but the first take
 * them compiled. A caller's own setting stands.
 */
const COMPILED = path.join(runScratch, 'compiled');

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
 * Run one test file, `run.memory` watching what it holds
 * (`scripts/lib/test-memory.mjs`), its results read as they come (TAP): `{file, ok,
 * output, counts, stalled, ended, mb}`; `stalled` names the last test it
 * finished when it was stopped for finishing none for `TEST_STALL_MS`,
 * `ended` says how a file that failed outside its tests ended, and `mb` is
 * the most memory a sample saw it hold.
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
function runFile(file, run) {
  return new Promise(resolve => {
    const inProcess = runsInOwnProcess(file);
    const scratch = path.join(runScratch, String(scratches++));
    mkdirSync(scratch);
    // Second tries are this run's: a test that starts a runner of its own says itself whether that one has any.
    const { [SECOND_TRIES_VARIABLE]: _again, ...inherited } = process.env;
    const env = { NODE_COMPILE_CACHE: COMPILED, ...inherited, ...scratchEnvironment(scratch) };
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
      run.memory?.stop();
      removeScratch(scratch);
      const summarized = counts.tests !== undefined;
      resolve({
        file, ok: stalled === null && ok && summarized, output, counts, stalled, mb: run.memory?.mb ?? null,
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
      if (child.pid !== undefined) run.memory = watchGroup(child.pid);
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
      run.memory = watchThread(thread);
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

// The files start longest first, by the times the runner measured when it
// last ran them; those it has not timed start first, as given
// (`scripts/lib/test-durations.mjs`).
const DURATIONS = durationsFile(repositoryRoot);
const { records, error: unreadDurations } = readDurations(DURATIONS);
if (unreadDurations !== null) {
  process.stdout.write(`# the test durations ${DURATIONS} could not be read (${unreadDurations.message}), so the files start as given\n`);
}
const queue = longestFirst(testFiles, repositoryRoot, records);

/** The memory a file held when last measured, in MB, or what an unmeasured one is taken to hold. */
const heldMb = file => measuredMb(file) ?? UNMEASURED_MB[runsInOwnProcess(file) ? 'process' : 'thread'];
/** What the plan keeps for a file beside the others. */
const keptMb = file => (measuredMb(file) === null ? heldMb(file) : plannedMb(heldMb(file)));
function measuredMb(file) {
  return recordOf(records, repositoryRoot, file)?.mb ?? null;
}
/** Megabytes as a reader takes them in: `8 GB`, `7.5 GB`, `600 MB`. */
const sized = mb => (mb >= 1024 ? `${Number((mb / 1024).toFixed(1))} GB` : `${Math.round(mb)} MB`);
const largest = queue.reduce((most, file) => (heldMb(file) > heldMb(most) ? file : most));
if (heldMb(largest) > MEMORY.freeMb) {
  const needs = `${measuredMb(largest) === null ? 'may need' : 'needs'} ${sized(heldMb(largest))}`;
  const refusal = `✖ not enough memory: ${relativePath(repositoryRoot, largest)} ${needs}, `
    + `and these tests may use ${sized(MEMORY.freeMb)} (${sized(MEMORY.limitMb)} less what is in use)\n`;
  await new Promise(resolve => { process.stdout.write(refusal, resolve); });
  process.exit(1);
}

const results = [];
/** When the first file started, on `performance.now()`'s clock. */
const begun = performance.now();
/** Each file's wall time and memory in this run, from its start to its end, however it ended. */
const measured = new Map();

/** The files under way: what the plan keeps for each, in MB, whether it runs in a process of its own, and its watch. */
const underWay = new Set();

/**
 * The memory free for another file, in MB: what is free now, less what the
 * files under way may still take (what the plan keeps for each beyond what it
 * holds) and a spare for what the plan misses. It is read as the files run, so
 * it counts what this process keeps of the files that ended.
 */
function roomMb() {
  let held = 0;
  let heldApart = 0;
  let growth = 0;
  for (const { kept, apart, memory } of underWay) {
    const now = memory?.now ?? 0;
    held += now;
    if (apart) heldApart += now;
    growth += Math.max(0, kept - now);
  }
  const free = namedMemory === null
    ? usableMemory({ held: process.memoryUsage.rss() + heldApart * 1024 * 1024 }).freeMb
    : namedMemory - held;
  return free - growth - SPARE_MB;
}

/**
 * Start every file of `queue`, in its order: the next one whenever a slot is
 * free (`PARALLEL`) and the memory the plan keeps for it is too (`roomMb`);
 * with none under way, whatever it is kept. The order is kept, so a large
 * file waits for room rather than let smaller ones pass it.
 */
function startFiles() {
  return new Promise(resolve => {
    let said = false;
    const next = () => {
      while (queue.length > 0 && underWay.size < PARALLEL) {
        const kept = keptMb(queue[0]);
        if (underWay.size > 0 && kept > roomMb()) {
          if (!said) process.stdout.write(`# ${sized(MEMORY.limitMb)} of memory allows ${underWay.size} test files at once, of up to ${Math.min(PARALLEL, testFiles.length)}\n`);
          said = true;
          break;
        }
        const file = /** @type {string} */ (queue.shift());
        const run = { kept, apart: runsInOwnProcess(file), memory: null };
        underWay.add(run);
        const started = performance.now();
        void runFile(file, run).then(result => {
          measured.set(file, { ms: performance.now() - started, mb: result.mb });
          underWay.delete(run);
          results.push(result);
          tell(result);
          next();
        });
      }
      if (underWay.size === 0) resolve(undefined);
    };
    next();
  });
}

/** Say one file's result as it ends. */
function tell(result) {
  const name = relativePath(repositoryRoot, result.file);
  process.stdout.write(`# ${result.ok ? 'ok' : 'not ok'} ${name}\n${result.output}`);
  if (result.stalled !== null) {
    process.stdout.write(`# ${name}: no test finished for ${result.stalled.seconds} s, so it was stopped; the last finished: ${result.stalled.lastTest ?? 'none'}\n`);
  } else if (!result.ok && result.ended !== null) {
    process.stdout.write(`# ${name}: ${result.ended}\n`);
  }
}

/** The first failure a file's TAP names: its test, its line in the file, what it says; or how the file ended. */
function firstFailure({ file, output, stalled, ended }) {
  if (stalled !== null) {
    return { title: `after "${stalled.lastTest ?? 'its start'}"`, line: null, error: `no test finished for ${stalled.seconds} s` };
  }
  for (const [, title, details] of output.matchAll(/^\s*not ok \d+ - (.*)\n\s*---\n([\s\S]*?)^\s*\.\.\.$/gm)) {
    // A test whose subtests failed says nothing of its own.
    if (details.includes("failureType: 'subtestsFailed'")) continue;
    const line = /^\s*location: '.*:(\d+):\d+'$/m.exec(details);
    // Its text is on the same line, or below it (`|-`) and indented deeper than the key.
    const said = /^(?<indent> *)error: (?:\|-?\n(?<below>(?:\k<indent> +.*\n|[ \t]*\n)*)|(?<inline>.*))/m.exec(details)?.groups;
    return { title, line: line === null ? null : Number(line[1]), error: said?.below ?? said?.inline?.replace(/^(['"])(.*)\1$/, '$2') ?? 'failed' };
  }
  const uncaught = /^# the file's (?:thread|process) .*$/m.exec(output);
  return { title: path.basename(file), line: null, error: uncaught?.[0].slice(2) ?? ended ?? 'it failed outside its tests' };
}

/**
 * Where the workflow asks for it (`scripts/lib/second-tries.mjs`), run each
 * file that failed again, once the others have ended and with none beside it:
 * a file that then passes is unstable, and only one that failed every time
 * fails the run.
 */
async function tryFailedAgain() {
  const record = openRecord(repositoryRoot, 'contract', process.env);
  record.ran(null, results.map(({ file }) => relativePath(repositoryRoot, file)));
  let red = 0;
  for (const [index, first] of results.entries()) {
    if (first.ok) continue;
    const name = relativePath(repositoryRoot, first.file);
    let last = first;
    let tries = 1;
    while (!last.ok && tries < CONTRACT_TRIES && red < RED_FOR_CERTAIN) {
      tries += 1;
      process.stdout.write(`# ${name} failed; it runs again alone, run ${tries} of ${CONTRACT_TRIES}\n`);
      last = await runFile(first.file, { memory: null });
      tell(last);
    }
    results[index] = last;
    if (last.ok) unstable.push(name);
    else red += 1;
    const { title, line, error } = firstFailure(first);
    record.add({
      outcome: last.ok ? 'unstable' : 'red',
      file: name.split(path.sep).join('/'),
      line,
      spec: null,
      title,
      engine: null,
      error: inShort(error),
      tries,
      why: last.ok || tries === CONTRACT_TRIES ? null : `${red - 1} files had failed every time, so the run was red already`,
      evidence: [],
    });
  }
}

/**
 * What the run took: its wall time and processor seconds, and where it ran more files than it names, its slowest ones.
 * A file's seconds are those it took beside the others, so they say which files to look at and not what each costs
 * (`scripts/list-heavy-contract-tests.py` measures that). Nothing fails by them.
 */
function costLines() {
  const seconds = ms => (ms / 1000).toFixed(1);
  const processor = processorSeconds();
  const lines = [`took ${seconds(performance.now() - begun)} s on ${os.availableParallelism()} processors${processor === null ? '' : `, ${processor.toFixed(1)} processor seconds`}`];
  if (measured.size <= SLOWEST_SAID) return lines;
  const slowest = [...measured].sort(([, one], [, other]) => other.ms - one.ms).slice(0, SLOWEST_SAID);
  const whole = [...measured.values()].reduce((sum, { ms }) => sum + ms, 0);
  const share = slowest.reduce((sum, [, { ms }]) => sum + ms, 0) / whole;
  return [...lines, `slowest ${SLOWEST_SAID} of ${measured.size} files, ${Math.round(100 * share)}% of the seconds of all:`, ...slowest.map(([file, { ms }]) => `  ${seconds(ms).padStart(6)} s ${relativePath(repositoryRoot, file)}`)];
}

/**
 * The processor seconds of this process, its files' threads with it, and of every process its files ran in or started;
 * null where the system does not say what a process's children took (Linux says it in `/proc/self/stat`, in hundredths
 * of a second).
 */
function processorSeconds() {
  if (process.platform !== 'linux') return null;
  // After the command's name, which is in parentheses and may hold any character: utime, stime, cutime and cstime are the
  // line's fields 14 to 17, the state after the name its third.
  const fields = readFileSync('/proc/self/stat', 'utf8').split(') ').at(-1).split(' ');
  return fields.slice(11, 15).reduce((sum, ticks) => sum + Number(ticks), 0) / 100;
}

await startFiles();
/** The files that failed and then passed alone. */
const unstable = [];
if (TRIES_AGAIN) await tryFailedAgain();

const unwrittenDurations = recordDurations(DURATIONS, repositoryRoot, measured);
if (unwrittenDurations !== null) {
  process.stdout.write(`# the test durations ${DURATIONS} could not be written: ${unwrittenDurations.message}\n`);
}

const totals = {};
for (const { counts, ok } of results) {
  for (const [key, value] of Object.entries(counts)) totals[key] = (totals[key] ?? 0) + value;
  // A file that failed outside its tests (an error at import or after a test
  // ended, its exit code, a stall, a signal) is a failure the TAP counts miss.
  if (!ok && !(counts.fail > 0)) totals.fail = (totals.fail ?? 0) + 1;
}
const failed = results.filter(result => !result.ok).map(result => relativePath(repositoryRoot, result.file)).sort();
process.stdout.write(`\nℹ files ${results.length}\n`);
for (const key of ['tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo']) {
  process.stdout.write(`ℹ ${key} ${totals[key] ?? 0}\n`);
}
for (const line of costLines()) process.stdout.write(`ℹ ${line}\n`);
if (unstable.length > 0) {
  process.stdout.write(`⚠ unstable files, which failed and then passed alone:\n${unstable.map(file => `⚠ ${file}`).join('\n')}\n`);
}
if (failed.length > 0) {
  process.stdout.write(`✖ failing files:\n${failed.map(file => `✖ ${file}`).join('\n')}\n`);
}
process.exitCode = failed.length === 0 ? 0 : 1;
