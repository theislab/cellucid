/**
 * The one way a contract test runs a child process and waits for it.
 *
 * A synchronous child holds the test's thread until it ends, so neither
 * node:test nor the runner can stop the file around it: a hung child would
 * hold the run. `runChild` stops it at `CHILD_PROCESS_TIMEOUT_MS`
 * (`scripts/test-stall.mjs`, half the runner's stall bound) and throws,
 * naming the command, so the test that started it fails and says what hung.
 * Any other end (a status, a signal of its own, a command that is not on
 * this machine) is the caller's to read, as `spawnSync` gives it.
 *
 * A file that starts a child process runs in a process of its own
 * (`tests/helpers/process-of-its-own.mjs`).
 */
import { spawnSync } from 'node:child_process';

import { CHILD_PROCESS_TIMEOUT_MS } from '../../scripts/test-stall.mjs';

/**
 * `spawnSync(command, args, options)`, stopped once it has run for
 * `CHILD_PROCESS_TIMEOUT_MS`; that end throws.
 *
 * @param {string} command
 * @param {readonly string[]} args
 * @param {import('node:child_process').SpawnSyncOptions} [options]
 */
export function runChild(command, args, options = {}) {
  const run = spawnSync(command, args, { ...options, timeout: CHILD_PROCESS_TIMEOUT_MS });
  if (/** @type {NodeJS.ErrnoException | undefined} */ (run.error)?.code === 'ETIMEDOUT') {
    const named = [command, ...args].map(part => (part.length > 120 ? `${part.slice(0, 117)}...` : part)).join(' ');
    throw new Error(`${named} did not end within ${Math.round(CHILD_PROCESS_TIMEOUT_MS / 1000)} s and was stopped `
      + `(scripts/test-stall.mjs):\n${String(run.stderr ?? '')}${String(run.stdout ?? '')}`);
  }
  return run;
}
