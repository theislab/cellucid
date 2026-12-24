/**
 * The computed results kept in this browser, for whoever does not write
 * them: the place they have in the storage (`room.js` `registerKeptPlace`:
 * which results are there by name, and which were laid out by other code),
 * their listing and their removal for the Stored dialog. The page loads
 * this module for its idle collection and its dialog; the reader worker,
 * which writes the results (`computed-store.js`), loads it with its store.
 *
 * @module data/kept/computed-results
 */

import { KEPT_CODE_FINGERPRINTS } from '../anndata/transcode/kept-code-fingerprints.js';
import { keptCatalog } from './catalog.js';
import { COMPUTED_DIRECTORY, directoryPath } from './computed-format.js';
import { heldLocks, storageRoot, whileUnheld } from './locks.js';
import { otherCodeOf } from './result-code.js';
import { markedPaths, registerKeptPlace, removeOnceFree, writtenByOtherCode } from './room.js';

/** The fingerprint of the code that lays a result out and names it (`computed-format.js`, the store writer). */
export const RESULT_FORMAT = KEPT_CODE_FINGERPRINTS.computed;

/**
 * Whether other code laid a result out: its bytes are then never read. Which code its values are of is another
 * question, which its record answers (`code`, `result-code.js`): those of a method mended since are kept for as long
 * as a state names the result, shown as what they are, and answer no run.
 */
const staleResult = record => record.format !== RESULT_FORMAT;

registerKeptPlace(COMPUTED_DIRECTORY, {
  /**
   * Every result there is by name: the files of each dataset's folder, and
   * the results kept without a file (their records say so). A folder left
   * empty that nobody writes in is removed on the way.
   */
  async paths(environment) {
    const found = [];
    const root = await storageRoot(environment);
    let parent = null;
    try {
      parent = root === null ? null : await root.getDirectoryHandle(COMPUTED_DIRECTORY);
    } catch {
      parent = null;
    }
    if (parent !== null) {
      for await (const [directory, folder] of parent.entries()) {
        if (folder.kind !== 'directory') continue;
        let files = 0;
        for await (const [name] of folder.entries()) {
          files++;
          found.push(`${directoryPath(directory)}/${name}`);
        }
        if (files === 0) await whileUnheld(environment.navigator?.locks, directoryPath(directory), () => parent.removeEntry(directory).catch(() => {}));
      }
    }
    for (const record of /** @type {any[]} */ (await keptCatalog(environment).list())) if (record.kind === 'computed' && record.inline === true) found.push(record.path);
    return found;
  },
  stale: staleResult,
  // A result's bytes without its record say nothing of what they are: removed, never adopted.
  adopt: null,
});

/**
 * @typedef {Object} KeptResult - One computed result kept for later visits, as the Stored dialog lists it
 * @property {string} id - `result:` and its path (what `removeComputedResults` takes)
 * @property {string} item - The kept item it is part of (`computed:<file>`: a dataset's computed data)
 * @property {string} method
 * @property {boolean} otherVersion - Whether a method behind its values is another now (`result-code.js` `otherCodeOf`)
 * @property {string[]} keys - Each element as its slot and key (`obs leiden`)
 * @property {number} bytes
 * @property {number} used
 * @property {boolean} held - Whether an open tab uses it (a removal waits for that tab)
 * @property {boolean} leaving - Whether it was removed while a tab uses it: it goes once that tab lets it go
 * @property {number} histories - The kept histories that refer to it
 * @property {number} tabs - The open tabs that refer to it
 */

/** The id of a kept result's row, apart from kept items' ids. */
export const RESULT_ID = 'result:';

/**
 * Every computed result kept for later visits, most recently used first:
 * one kept by two codes twice. Results laid out by other code, and those
 * kept for one tab, are not listed. Empty where nothing is kept; never
 * throws.
 *
 * @param {Object} [environment]
 * @returns {Promise<KeptResult[]>}
 */
export async function listComputedResults(environment = globalThis) {
  try {
    const catalog = keptCatalog(environment);
    if (!(await catalog.lasts())) return [];
    const [records, holders, held, marked] = await Promise.all([
      catalog.list(), catalog.holders(), heldLocks(environment?.navigator?.locks), markedPaths(environment, COMPUTED_DIRECTORY),
    ]);
    const results = [];
    for (const record of /** @type {Array<import('./computed-format.js').ResultRecord & {path: string}>} */ (/** @type {unknown} */ (records))) {
      if (record.kind !== 'computed' || record.persist !== true || writtenByOtherCode(/** @type {any} */ (record))) continue;
      const referring = holders.filter(holder => holder.fileKey === record.fileKey && holder.ids.includes(record.id));
      results.push({
        id: `${RESULT_ID}${record.path}`,
        item: record.item,
        method: record.method,
        otherVersion: otherCodeOf(record.code).length > 0,
        keys: record.elements.map(element => `${element.slot} ${element.key}`),
        bytes: record.bytes,
        used: record.used,
        held: held.has(record.path),
        leaving: marked.has(record.path),
        histories: referring.filter(holder => holder.kind === 'history').length,
        tabs: referring.filter(holder => holder.kind === 'tab').length,
      });
    }
    return results.sort((a, b) => b.used - a.used || (a.id < b.id ? -1 : 1));
  } catch {
    return [];
  }
}

/**
 * Remove kept results (`ids`: `listComputedResults`'s). One a tab uses stays
 * until that tab lets it go (`room.js` `removeOnceFree`). A removed result is
 * made again when it is next needed. Never throws.
 *
 * @param {Iterable<string>} ids
 * @param {Object} [environment]
 * @returns {Promise<{removed: number, held: number}>}
 */
export async function removeComputedResults(ids, environment = globalThis) {
  let removed = 0;
  let stayed = 0;
  for (const id of ids) {
    if (!id.startsWith(RESULT_ID)) continue;
    if (await removeOnceFree(environment, id.slice(RESULT_ID.length))) removed++;
    else stayed++;
  }
  return { removed, held: stayed };
}
