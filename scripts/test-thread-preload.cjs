/**
 * Preloaded by `run-web-tests.mjs` into each worker thread it runs a test
 * file in, and so into every worker that file starts (a thread's workers
 * take its options; a `--require` preload, unlike an `--import` one, runs in
 * a worker started from code, `eval: true`, too). The file's thread shares one process with the runner
 * and with the other files' threads, where a process of its own would share
 * nothing; this keeps each file to itself.
 *
 * What the threads of a process share, each file has its own of: a
 * `BroadcastChannel` reaches only the channels of its own file (and of the
 * workers it started), and a Web Lock (`navigator.locks`) is held and
 * queried among them only. The names a file uses are unchanged to it.
 *
 * What belongs to the whole process fails at once in a file's thread, with
 * an error that names the way to ask for a process of its own
 * (`tests/helpers/process-of-its-own.mjs`), instead of doing what it would
 * not do in a process:
 *
 * - starting a child process (`node:child_process`): a stalled thread is
 *   stopped by the runner, and its children would run on, where a process's
 *   whole group is stopped with it;
 * - changing the working directory (Node refuses it in a thread);
 * - changing the environment (a thread's is its own copy, so a change
 *   reaches no native code: a new `TZ` changes no date);
 * - listening for a signal (no signal reaches a thread);
 * - reading the process's resident memory (`process.memoryUsage().rss`,
 *   `process.memoryUsage.rss()`): it counts the runner and every file's
 *   thread under way beside this one, so a figure or a memory guard read
 *   from it follows how many files run at once. The thread's own heap,
 *   external and ArrayBuffer bytes stay readable.
 *
 * A worker a test starts is held to the first rule, not to the second: it is
 * the file's own.
 */
'use strict';

const { syncBuiltinESMExports } = require('node:module');
const { getEnvironmentData, isMainThread, workerData } = require('node:worker_threads');

/** The `workerData` the runner gives a test file's thread. */
const TEST_FILE_THREAD = 'cellucid:test-file-thread';
/**
 * The environment data (`setEnvironmentData`) that names a file's realm: set
 * by the runner for the file's thread, and copied into each worker it starts.
 */
const TEST_FILE_REALM = 'cellucid:test-file-realm';
module.exports = { TEST_FILE_THREAD, TEST_FILE_REALM };

const realm = isMainThread ? undefined : getEnvironmentData(TEST_FILE_REALM);

if (realm !== undefined) {
  const prefix = `${realm}\u0000`;

  const threads = require('node:worker_threads');
  const Channel = threads.BroadcastChannel;
  /** A channel of this file's realm, by the name the file gave it. */
  class BroadcastChannel extends Channel {
    #name;
    constructor(name) {
      super(`${prefix}${String(name)}`);
      this.#name = String(name);
    }

    get name() {
      return this.#name;
    }
  }
  globalThis.BroadcastChannel = BroadcastChannel;
  threads.BroadcastChannel = BroadcastChannel;

  const manager = globalThis.navigator.locks;
  const ownOf = held => held.filter(lock => lock.name.startsWith(prefix)).map(lock => ({ ...lock, name: lock.name.slice(prefix.length) }));
  Object.defineProperty(globalThis.navigator, 'locks', {
    configurable: true,
    enumerable: true,
    value: Object.freeze({
      /** `navigator.locks.request(name, [options], callback)`, among this realm's locks; the lock is named as asked. */
      request(name, ...rest) {
        const callback = rest.pop();
        return manager.request(`${prefix}${String(name)}`, ...rest,
          lock => callback(lock === null ? null : Object.freeze({ name: String(name), mode: lock.mode })));
      },
      async query() {
        const { held, pending } = await manager.query();
        return { held: ownOf(held), pending: ownOf(pending) };
      },
    }),
  });
  syncBuiltinESMExports();
}

if (!isMainThread && workerData === TEST_FILE_THREAD) {
  const refuse = what => {
    throw new Error(`${what} belongs to the whole process, and this test file runs in a worker thread of the runner's: `
      + "a file that needs it imports './helpers/process-of-its-own.mjs' (scripts/test-thread-preload.cjs).");
  };

  const childProcess = require('node:child_process');
  for (const name of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) {
    childProcess[name] = () => refuse(`A child process (${name})`);
  }
  // The named imports of `node:child_process` (static and dynamic) read the patched functions.
  syncBuiltinESMExports();

  process.chdir = () => refuse('The working directory');
  for (const method of ['on', 'once', 'addListener', 'prependListener', 'prependOnceListener']) {
    const listen = process[method];
    process[method] = function listenUnlessSignal(event, ...rest) {
      if (typeof event === 'string' && event.startsWith('SIG')) refuse(`A ${event} handler`);
      return listen.call(this, event, ...rest);
    };
  }
  const memoryUsage = process.memoryUsage;
  const residentMemory = () => refuse('The resident memory (process.memoryUsage().rss)');
  /** This thread's `process.memoryUsage()`, its process-wide `rss` refused when read. */
  function memoryUsageOfThisThread() {
    const own = memoryUsage.call(process);
    return Object.defineProperty(own, 'rss', { enumerable: true, get: residentMemory });
  }
  memoryUsageOfThisThread.rss = residentMemory;
  process.memoryUsage = memoryUsageOfThisThread;
  // A write that changes nothing (a library's delete of a name that is not set) is no change.
  process.env = new Proxy(process.env, {
    set(env, name, value) {
      if (env[name] !== String(value)) refuse(`The environment (${String(name)})`);
      return true;
    },
    defineProperty: (_env, name) => refuse(`The environment (${String(name)})`),
    deleteProperty(env, name) {
      if (Object.hasOwn(env, name)) refuse(`The environment (${String(name)})`);
      return true;
    },
  });
}
