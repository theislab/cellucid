/**
 * The prefix of a priority-ordered file an opening reads: the store rows
 * the first cells of an opening lie in (`prefixEndRow`), the prefix a
 * gene-major matrix is opened as (`openPrefixOf`), and the prefix counts an
 * opening reads as it opens (`startPrefixReads`). What the counts are and
 * how they are verified is `priority-layout.js`'s; when they are read is the
 * reader's (`reader.js`).
 *
 * @module data/anndata/prefix-reads
 */

import { child } from './elements.js';
import { readPrefixCounts } from './priority-layout.js';
import { PREFIX_COUNTS_KEY } from './reserved-names.js';
import { SharedWorks } from '../../utils/abort.js';

/**
 * One past the highest store row of the first `count` cells of an opening
 * (`fileRows` in open order; null: cell `i` is row `i`): the prefix of
 * store rows that holds them.
 *
 * @param {ArrayLike<number>|null} fileRows
 * @param {number} count
 * @returns {number}
 */
export function prefixEndRow(fileRows, count) {
  if (fileRows === null) return count;
  let highest = -1;
  for (let i = 0; i < count; i++) if (fileRows[i] > highest) highest = fileRows[i];
  return highest + 1;
}

/**
 * The prefix a gene-major matrix is opened as, or null: the dataset's own
 * `X` takes the opening's prefix `k`; a modality's, its kept rows' count `m`
 * when they are its first `m` rows (as a priority-ordered file stores a
 * modality: by its cells' priority).
 */
export function openPrefixOf(prefix, keptRows, isModality) {
  if (prefix === null) return null;
  if (!isModality) return prefix;
  const m = keptRows.length;
  return m > 0 && keptRows[m - 1] === m - 1 ? m : null;
}

/**
 * @typedef {Object} PrefixReads
 * @property {(key: string) => boolean} has - Whether the matrix at `key` has counts to read
 * @property {(key: string, options?: {signal?: AbortSignal|null, activity?: Object|null}) => Promise<{counts: Float64Array, levelRows: number}|null>} read -
 *   The counts of the matrix at `key` (null without), waited for on `options.signal`
 */

/** An opening with no prefix counts (every cell, or a file in its own order). */
export const NO_PREFIX_READS = Object.freeze({ has: () => false, read: () => Promise.resolve(null) });

/**
 * The prefix counts an opening of the first `k` rows of a priority-ordered
 * file reads (`priority-layout.js`), started as it opens and awaited by the
 * first gene: for the dataset's `X` and each modality's, the column of the
 * smallest level holding `k` and the rows below that level (a modality's:
 * its rows of the cells below it, from its cell map's first rows). Keyed by
 * the matrix's path (`X`, `mod/<name>/X`); a matrix without counts has none.
 *
 * They are the opening's for every read of its genes (`SharedWorks`): begun
 * as it opens on a signal of their own, which neither the opening's signal
 * nor a cancelled gene read reaches while another waits (the store's close
 * stops them); a read that fails or that every waiter left is read again by
 * the next that asks.
 *
 * @param {Object} full - The store as stored
 * @param {Object} resolution - The opening's cells (`resolveCellSubset`)
 * @param {{activity?: Object|null}} [options] - What the reads made now are counted under
 * @returns {PrefixReads}
 */
export function startPrefixReads(full, resolution, { activity = null } = {}) {
  const { prefix: k, levels } = resolution;
  if (k === null || k === undefined || !Array.isArray(levels)) return NO_PREFIX_READS;
  const level = levels.findIndex(size => size >= k);
  if (level < 0) return NO_PREFIX_READS;
  const levelCells = levels[level];
  /** @type {Map<string, (options: Object) => Promise<{counts: Float64Array, levelRows: number}|null>>} */
  const starts = new Map();
  const add = (key, group, rowsBelow) => {
    const table = child(child(group, 'varm'), PREFIX_COUNTS_KEY);
    if (table === null) return;
    starts.set(key, async options => {
      const levelRows = await rowsBelow(options);
      const counts = await readPrefixCounts(group, level, table.shape?.[0], options, { levelRows });
      return counts === null ? null : { counts, levelRows };
    });
  };
  add('X', full, () => Promise.resolve(levelCells));
  for (const modality of Array.isArray(full.modalities) ? full.modalities : []) {
    const group = full.get(`mod/${modality.name}`);
    add(`mod/${modality.name}/X`, group, modality.obsmap === null
      ? () => Promise.resolve(levelCells)
      : options => modality.obsmap.read([[0, levelCells]], options).then(map => {
        let rows = 0;
        for (let i = 0; i < map.length; i++) if (Number(map[i]) > 0) rows++;
        return rows;
      }));
  }
  const works = new SharedWorks({ keep: true });
  for (const [key, start] of starts) works.work(key, start, { activity });
  return Object.freeze({
    has: key => starts.has(key),
    read: (key, options = {}) => {
      const start = starts.get(key);
      return start === undefined ? Promise.resolve(null) : works.run(key, start, options);
    },
  });
}
