/**
 * The profile folder of a browser that keeps what its pages store on the disk
 * (`test.mjs` `persistentStorage`), the length of the paths it makes there, and
 * the HTTP cache it does not keep there.
 *
 * Windows opens no path of 260 characters, and Chromium makes long ones: a
 * file a page puts in a cache lies 133 characters below the profile, in two
 * folders named by hashes and under a third hash. Where it cannot make that
 * file `Cache.put` fails with "Entry already exists", and a service worker
 * keeps nothing, without a word. So the folder has a short name in the run's
 * scratch folder (`run-results.mjs`), as Playwright's own profiles have.
 *
 * Linux and macOS open such paths. A test there is held to the names a hosted
 * Windows machine would have given the same files (`expectPathsFitWindows`).
 *
 * The test server answers `no-store`, and Chromium makes, writes, renames and
 * removes a file of its HTTP cache for each such answer all the same: one for
 * every module of a page that runs its sources. They wait in one line for the
 * disk, and a request for an address asked for a moment before waits until that
 * address's file has had its turn: of two workers started together, the second
 * waits for the modules both import, and on a slow disk the first picture with
 * it (developer docs 38, `testing-lasting-window-no-http-cache`). So Chromium is
 * given a cache folder it cannot write to (`cacheNothing`) and has no HTTP cache;
 * what the page itself stores lies beside it, on the disk.
 *
 * @module tests/browser/helpers/browser-profile
 */
import { mkdir, mkdtemp, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { relativePath } from '../../../scripts/lib/relative-path.mjs';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
/** The most characters of a path Windows opens. */
const LONGEST_ON_WINDOWS = 259;
/** Where a hosted Windows machine has the checkout, and a run's scratch folder. */
const WINDOWS_ROOT = 'D:\\a\\cellucid\\cellucid';
const WINDOWS_SCRATCH = 'C:\\Users\\runneradmin\\AppData\\Local\\Temp\\cellucid-p00000';

/**
 * A new, empty profile folder. Its name is ASCII and tells nothing of the
 * test: WebKit on Linux refuses a non-ASCII argument ("Cannot parse
 * arguments: Invalid byte sequence in conversion input"), and a test's title
 * may hold a "…".
 *
 * @returns {Promise<string>}
 */
export function makeProfile() {
  return mkdtemp(path.join(os.tmpdir(), 'b-'));
}

/** The folder of a profile that stands where the HTTP cache would. */
const NO_CACHE = 'no-cache';
/** Whether a folder can be closed to this user: Windows has no such mode for one, and root writes anywhere. */
const FOLDERS_CLOSE = process.platform !== 'win32' && process.getuid?.() !== 0;

/**
 * The switch that leaves Chromium without an HTTP cache: its folder is one of
 * `profile` that nobody may write to. Where no folder can be closed the cache
 * is made there, as without the switch.
 *
 * @param {string} profile
 * @returns {Promise<string>}
 */
export async function cacheNothing(profile) {
  const folder = path.join(profile, NO_CACHE);
  await mkdir(folder, { mode: 0o555 });
  return `--disk-cache-dir=${folder}`;
}

/**
 * Fail when Chromium kept an HTTP cache in `profile` after all: the switch no
 * longer holds it, and a slow disk holds up a worker's start again.
 *
 * @param {string} profile
 * @returns {Promise<void>}
 */
export async function expectNothingCached(profile) {
  if (!FOLDERS_CLOSE) return;
  const cached = (await filesBelow(profile)).filter(file => relativePath(profile, file).split('/').includes('Cache_Data'));
  if (cached.length === 0) return;
  throw new Error(`The browser kept ${cached.length} files of an HTTP cache in its profile, as ${relativePath(profile, cached[0])}: \`cacheNothing\` no longer keeps it from that, and on a slow disk a worker's start waits for them.`);
}

/** `file` by the name it would have on a hosted Windows machine: its own where it is neither in the scratch folder nor in the checkout. */
function nameOnWindows(file) {
  for (const [here, there] of [[os.tmpdir(), WINDOWS_SCRATCH], [ROOT, WINDOWS_ROOT]]) {
    const below = relativePath(here, file);
    if (below.split('/')[0] !== '..' && !path.isAbsolute(below)) return [there, ...below.split('/')].join('\\');
  }
  return file;
}

/** Every file below `folder`; what the browser removes meanwhile is left out. */
async function filesBelow(folder) {
  const entries = await readdir(folder, { withFileTypes: true }).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return [];
  });
  const files = await Promise.all(entries.map(entry => {
    const at = path.join(folder, entry.name);
    return entry.isDirectory() ? filesBelow(at) : [at];
  }));
  return files.flat();
}

/**
 * Fail when Windows could not have opened a file the browser made in
 * `profile`: the test would fail there, or pass with nothing kept.
 *
 * @param {string} profile
 * @returns {Promise<void>}
 */
export async function expectPathsFitWindows(profile) {
  const tooLong = (await filesBelow(profile)).map(nameOnWindows).filter(name => name.length > LONGEST_ON_WINDOWS);
  if (tooLong.length === 0) return;
  throw new Error(`On a hosted Windows machine the browser could not have made ${tooLong.length} of its files: a path has at most ${LONGEST_ON_WINDOWS} characters there, and this one ${tooLong[0].length}: ${tooLong[0]}`);
}
