/**
 * How long each contract test file took and the most memory it was seen to
 * hold when the runner last ran it, so the next run starts the longest first
 * and as many at once as its memory allows (`scripts/run-web-tests.mjs`,
 * `test-memory.mjs`).
 *
 * Files run as many at once as there are cores but one, each taken from the
 * queue when a slot frees. A long file taken late runs on alone after every
 * other file has ended, and the run waits for it; started first, it runs
 * beside the short ones. The order comes from the runner's own measurements,
 * never from a list kept by hand: each run writes the wall time and memory of
 * every file it ran into a table outside the tree (`node_modules/.cache`, or
 * the file `CELLUCID_TEST_DURATIONS` names), and the next run reads it. A file the
 * table does not hold (a new file, a fresh checkout, CI) may be long, so it
 * starts before every timed one, in the order it was given. The order decides
 * only when a file starts: which files run, and what each one asserts, is the
 * same in any order.
 *
 * Two runs of one checkout at once each merge their files into the table as it
 * is when they end and replace it whole (written beside it, then renamed), so a
 * reader never sees half a table; the later run's entry of a file both ran is
 * kept, with the memory last measured where that run measured none. An entry
 * whose file is gone is dropped, so a renamed or deleted test
 * leaves nothing behind. A table that cannot be read or written costs only the
 * order: the run says so and goes on.
 *
 * @module scripts/lib/test-durations
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import path from 'node:path';

import { relativePath } from './relative-path.mjs';

/** The table's shape; a table of another version is read as empty. */
const VERSION = 2;

/**
 * What the table holds of a file: its wall time, and the most memory a sample
 * of it saw (`test-memory.mjs`), null when none was taken.
 *
 * @typedef {{ms: number, mb: number|null}} FileRecord
 */

/**
 * Where the table of a checkout is: `CELLUCID_TEST_DURATIONS`, else in the
 * checkout's `node_modules/.cache` (made by every tool's run, removed by
 * `npm ci`, never committed).
 *
 * @param {string} root - The checkout
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string}
 */
export function durationsFile(root, env = process.env) {
  const named = env.CELLUCID_TEST_DURATIONS;
  return named ? path.resolve(named) : path.join(root, 'node_modules', '.cache', 'cellucid', 'test-durations.json');
}

/** A file's key in the table: its path from the checkout, with forward slashes on every system. */
function keyOf(root, file) {
  return relativePath(root, file);
}

/** A file's record in the table, or undefined for a file it does not hold. */
export const recordOf = (records, root, file) => records.get(keyOf(root, file));

/**
 * The table: each file's record by its key. Empty when there is none yet;
 * `error` says why one that exists could not be read.
 *
 * @param {string} table - The table's file
 * @returns {{records: Map<string, FileRecord>, error: Error|null}}
 */
export function readDurations(table) {
  const records = new Map();
  if (!existsSync(table)) return { records, error: null };
  try {
    const parsed = JSON.parse(readFileSync(table, 'utf8'));
    if (parsed?.version !== VERSION || typeof parsed.files !== 'object' || parsed.files === null) {
      return { records, error: new Error(`it is not a table of version ${VERSION}`) };
    }
    const known = value => Number.isFinite(value) && value >= 0;
    for (const [key, { ms, mb }] of Object.entries(parsed.files)) {
      if (known(ms)) records.set(key, { ms, mb: known(mb) ? mb : null });
    }
    return { records, error: null };
  } catch (error) {
    return { records: new Map(), error };
  }
}

/**
 * `files` in the order to start them: those the table does not hold first, as
 * given; then the timed ones, longest first (equal times as given).
 *
 * @param {string[]} files - Absolute paths
 * @param {string} root - The checkout
 * @param {Map<string, FileRecord>} records - `readDurations`
 * @returns {string[]}
 */
export function longestFirst(files, root, records) {
  const untimed = files.filter(file => !records.has(keyOf(root, file)));
  const timed = files
    .filter(file => records.has(keyOf(root, file)))
    .map((file, index) => ({ file, index, ms: /** @type {FileRecord} */ (records.get(keyOf(root, file))).ms }))
    .sort((a, b) => b.ms - a.ms || a.index - b.index)
    .map(({ file }) => file);
  return [...untimed, ...timed];
}

/**
 * Merge this run's files into the table and replace it whole. Returns the
 * error that kept it from being written, or null.
 *
 * @param {string} table - The table's file
 * @param {string} root - The checkout
 * @param {Map<string, FileRecord>} measured - Each file this run ran (absolute path)
 * @returns {Error|null}
 */
export function recordDurations(table, root, measured) {
  const { records } = readDurations(table);
  for (const [file, { ms, mb }] of measured) {
    const key = keyOf(root, file);
    records.set(key, { ms: Math.round(ms), mb: mb ?? records.get(key)?.mb ?? null });
  }
  const files = Object.fromEntries([...records]
    .filter(([key]) => existsSync(path.resolve(root, key)))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  // Named by host and process: a table on a shared disk is written by runs on several machines.
  const written = `${table}.${hostname()}.${process.pid}.tmp`;
  try {
    mkdirSync(path.dirname(table), { recursive: true });
    writeFileSync(written, `${JSON.stringify({ version: VERSION, files }, null, 1)}\n`);
    renameSync(written, table);
    return null;
  } catch (error) {
    rmSync(written, { force: true });
    return error;
  }
}
