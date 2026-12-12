/**
 * A test run's scratch space: a folder of the system's temporary folder named
 * by its prefix and the id of the process that owns the run
 * (`<prefix><pid>`), handed to what the run starts as its `TMPDIR` (`TEMP`
 * and `TMP` on Windows), and removed when the run ends. A run killed outright
 * cannot remove its own; the next run of the same kind removes every folder
 * of its prefix whose owner is no longer running, and leaves a running run's
 * alone. `npm test` (`scripts/run-web-tests.mjs`) and the browser runs
 * (`tests/browser/helpers/run-results.mjs`) each keep their scratch this way.
 *
 * The names stay short: a Unix socket's path under them (a Python pool's
 * listener) has about 100 bytes on macOS.
 *
 * @module scripts/lib/run-scratch
 */
import { readdirSync, rmSync } from 'node:fs';
import path from 'node:path';

/**
 * Whether a process of that id is running (one of another user's is: it
 * cannot be signalled).
 *
 * @param {number} pid
 * @returns {boolean}
 */
export function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

/**
 * Remove a scratch folder. One that cannot be removed (a file still held open
 * on Windows) is not fatal to the run: the error is returned for the run to
 * say.
 *
 * @param {string} folder
 * @returns {Error|null}
 */
export function removeScratch(folder) {
  try {
    rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
    return null;
  } catch (error) {
    return error;
  }
}

/**
 * Remove the scratch folders of `prefix` in `root` whose owning process has
 * ended. Returns those that could not be removed.
 *
 * @param {string} root - The system's temporary folder
 * @param {string} prefix - Letters, digits and dashes
 * @returns {{folder: string, error: Error}[]}
 */
export function sweepEndedRuns(root, prefix) {
  const owned = new RegExp(`^${prefix}(\\d+)$`);
  const failed = [];
  for (const entry of readdirSync(root)) {
    const owner = owned.exec(entry);
    if (owner === null || isRunning(Number(owner[1]))) continue;
    const folder = path.join(root, entry);
    const error = removeScratch(folder);
    if (error !== null) failed.push({ folder, error });
  }
  return failed;
}

/**
 * The scratch folder of the run owned by `pid`.
 *
 * @param {string} root - The system's temporary folder
 * @param {string} prefix
 * @param {number} pid
 * @returns {string}
 */
export function runScratchFolder(root, prefix, pid) {
  return path.join(root, `${prefix}${pid}`);
}

/**
 * The environment that makes `folder` the scratch space of the processes
 * started with it: every platform's name for the temporary folder.
 *
 * @param {string} folder
 * @returns {{TMPDIR: string, TEMP: string, TMP: string}}
 */
export function scratchEnvironment(folder) {
  return { TMPDIR: folder, TEMP: folder, TMP: folder };
}
