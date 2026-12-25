/**
 * How long a contract test may go without progress before it is taken as
 * hung, said once for the runner and for the tests' own child processes.
 *
 * node:test waits forever for a test that never settles (a promise nobody
 * resolves once an earlier step failed). `scripts/run-web-tests.mjs` stops a
 * file, and fails it naming the last test it finished, only when it has
 * finished no test for `TEST_STALL_MS`: a machine slower than expected is not
 * a hang. A bound on a file's whole time (`--test-timeout`) would fail files
 * on a runner several times slower than its peers while every one of them was
 * making progress (measured: 38_decisions_testing_and_hosted_runners/measurements.md). The
 * longest contract tests take about two minutes on a runner of the usual speed.
 * `CELLUCID_TEST_STALL_MS` sets the bound (`tests/web-test-runner-contract.test.mjs`).
 *
 * A synchronous child process a test starts (`tests/helpers/sync-child.mjs`)
 * holds its thread until it ends, so nothing can stop the file around it: it
 * is stopped by itself at `CHILD_PROCESS_TIMEOUT_MS`, half the stall bound, so
 * the test that started it fails naming the command before the runner would
 * stop the file. A child that takes a minute of one processor (the type check)
 * is started without holding the thread, and has the whole stall bound.
 */

const stall = Number(process.env.CELLUCID_TEST_STALL_MS ?? 300_000);
if (!Number.isFinite(stall) || stall <= 0) {
  throw new Error('CELLUCID_TEST_STALL_MS must be a positive number of milliseconds.');
}

/** A file that finishes no test for this long is stopped and fails. */
export const TEST_STALL_MS = stall;

/** A test's synchronous child process that has not ended in this long is stopped, and its test fails naming it. */
export const CHILD_PROCESS_TIMEOUT_MS = Math.ceil(stall / 2);
