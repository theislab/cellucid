/**
 * A contract test file that imports this module, by a static import of its
 * own (`import './helpers/process-of-its-own.mjs';`), runs in a Node process
 * of its own; every other file runs in a worker thread of the runner's
 * process (`scripts/run-web-tests.mjs` reads the import from the file).
 *
 * A file needs a process when it does what belongs to the whole process,
 * which a thread cannot own and the runner could not stop with it:
 *
 * - it starts a child process: a thread that is stopped leaves its children
 *   running, where a process's group is stopped with it;
 * - it changes the working directory, the environment or a signal handler;
 * - it reads the process's resident memory (`process.memoryUsage().rss`): in
 *   a thread that counts every file the runner runs beside it;
 * - it needs what only a process does: a failed allocation (a typed array
 *   longer than the machine can hold) throws a `RangeError` in a process and
 *   in a browser's threads, and ends a Node worker thread as out of memory.
 *
 * The file says why beside its import. In a thread of the runner, each of
 * the first three fails at once and names this module
 * (`scripts/test-thread-preload.cjs`); and this module fails when a file that
 * declares it is run in a thread all the same.
 */
import { isMainThread } from 'node:worker_threads';

if (!isMainThread) {
  throw new Error('This test file runs in a process of its own (it imports tests/helpers/process-of-its-own.mjs), '
    + 'and it was started in a worker thread.');
}
