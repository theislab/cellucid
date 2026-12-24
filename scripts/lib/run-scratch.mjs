/**
 * A test run's scratch space: a folder of the system's temporary folder,
 * `<prefix>` and five random letters or digits, made only when no folder has
 * that name, handed to what the run starts as its `TMPDIR` (`TEMP` and `TMP`
 * on Windows), and removed when the run ends. Its file `owner` names the
 * process that owns the run, `<host>.<namespace>.<pid>`, as cellucid-python's
 * `_owners.py` names the owner of what a process keeps on disk: a process id
 * names one process only on its computer, and there in its process-id
 * namespace (a container's own, on Linux), and a temporary folder may be
 * shared by several (containers of one host). A run killed outright cannot
 * remove its own; the next run of the same kind removes every folder of its
 * prefix whose owner is of this computer and namespace and has ended. A
 * folder of another computer or container, or one that names no owner, is
 * left alone: whether its process still runs cannot be asked from here.
 * `npm test` (`scripts/run-web-tests.mjs`) and the browser runs
 * (`tests/browser/helpers/run-results.mjs`) each keep their scratch this way.
 *
 * The owner is in a file, not in the name, which stays short: a Unix socket's
 * path under it (a Python pool's listener) has about 100 bytes on macOS, whose
 * limit is 104.
 *
 * @module scripts/lib/run-scratch
 */
import { randomInt } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** The file of a run's scratch folder that names its owner. */
export const OWNER_FILE = 'owner';

/**
 * Whether a process of that id is running on this machine (one of another
 * user's is: it cannot be signalled).
 *
 * @param {number} pid
 * @returns {boolean}
 */
export function isRunning(pid) {
  if (!(pid > 0)) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // No such process, or an id no process can have (Node refuses one beyond 32 bits).
    return error.code === 'EPERM';
  }
}

/**
 * This process's process-id namespace, which numbers its processes (a
 * container's own): the number of `/proc/self/ns/pid` on Linux, empty elsewhere.
 *
 * @returns {string}
 */
function namespace() {
  if (process.platform !== 'linux') return '';
  try {
    return /^pid:\[([0-9]+)\]$/.exec(readlinkSync('/proc/self/ns/pid'))?.[1] ?? '';
  } catch {
    return '';
  }
}

/**
 * Where a process id names one process: `<computer>.<namespace>`.
 *
 * @returns {string}
 */
function machine() {
  return `${os.hostname()}.${namespace()}`;
}

/**
 * This process as the folders it owns name it: `<computer>.<namespace>.<process id>`.
 *
 * @returns {string}
 */
export function ownerTag() {
  return `${machine()}.${process.pid}`;
}

/**
 * Whether `tag` (`ownerTag()`) names a process of this computer and
 * namespace, which can be asked from here whether it runs.
 *
 * @param {string} tag
 * @returns {boolean}
 */
export function ownerHere(tag) {
  const at = tag.lastIndexOf('.');
  return at >= 0 && tag.slice(0, at) === machine() && /^[0-9]+$/.test(tag.slice(at + 1));
}

/**
 * Whether the process `tag` names is known to have ended: false for one that
 * runs, one of another computer or namespace, and a text that names none.
 *
 * @param {string} tag
 * @returns {boolean}
 */
export function ownerGone(tag) {
  return ownerHere(tag) && !isRunning(Number(tag.slice(tag.lastIndexOf('.') + 1)));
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
 * Remove the scratch folders of `prefix` in `root` whose owner has ended.
 * Returns those that could not be removed.
 *
 * @param {string} root - The system's temporary folder
 * @param {string} prefix - Letters, digits and dashes
 * @returns {{folder: string, error: Error}[]}
 */
export function sweepEndedRuns(root, prefix) {
  const named = new RegExp(`^${prefix}[0-9a-z]{5}$`);
  const failed = [];
  for (const entry of readdirSync(root)) {
    if (!named.test(entry)) continue;
    const folder = path.join(root, entry);
    let owner;
    try {
      owner = readFileSync(path.join(folder, OWNER_FILE), 'utf8');
    } catch {
      continue;
    }
    if (!ownerGone(owner)) continue;
    const error = removeScratch(folder);
    if (error !== null) failed.push({ folder, error });
  }
  return failed;
}

/**
 * A name for a run's scratch folder, not made yet (`makeRunScratch`).
 *
 * @param {string} root - The system's temporary folder
 * @param {string} prefix
 * @returns {string}
 */
export function runScratchFolder(root, prefix) {
  return path.join(root, `${prefix}${randomInt(36 ** 5).toString(36).padStart(5, '0')}`);
}

/**
 * Make the scratch folder `folder`, owned by this process. It fails when a
 * folder of that name is there: another run's.
 *
 * @param {string} folder
 * @returns {void}
 */
export function makeRunScratch(folder) {
  mkdirSync(folder);
  writeFileSync(path.join(folder, OWNER_FILE), ownerTag());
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
