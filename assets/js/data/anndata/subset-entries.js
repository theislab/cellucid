/**
 * Keeping the entries of a gene-major (CSC) matrix that fall in a cell
 * subset: the kernel of a cell subset read by gene (`matrix-access.js`,
 * `subsetByColumns`). It depends on nothing but the radix order
 * (`utils/radix-order.js`), so it runs where the entries are: on the reader thread, or on a decode worker
 * (`formats/io/decode-pool.js`, `runOnDecodeWorker`) with the run of genes'
 * entries transferred to it, where it keeps a whole run while the reader
 * thread goes on with the next.
 *
 * **How a subset finds an entry's cell** (`SubsetLookup`), by what it is
 * for:
 *
 * - **sorted rows** (`{rows, positions}`, `matrix-access.js` `subsetCells`):
 *   a subset read once (an analysis's cells), walked with the gene's rows,
 *   galloping past the rows the gene skips: a few cells of a gene of many
 *   entries cost the entries, many cells of a sparse gene about its
 *   entries' logarithms;
 * - **a rank bitmap** (`{member, before}`, `rankLookupOf`): a bit a row up
 *   to the subset's last, set for a subset row, and the subset rows before
 *   each 32 of them; a row's position is the subset rows before it, so the
 *   subset is its rows ascending, each at its rank (a matrix pass's rows,
 *   held for many reads: `retainPassRows`). One lookup an entry whatever
 *   the subset, at a quarter of a byte a row, where a table of each row's
 *   position takes 4 bytes a row as fast (measured: developer doc 40, the matrix pass);
 * - **rows below** (`{below}`): rows `[0, below)` at their own position:
 *   every row of a matrix, or its first `below` (a pass of every cell, or
 *   of a priority-ordered file's first cells), no lookup at all.
 *
 * Every form keeps the same entries at the same positions and checks the
 * same: one entry a cell, rows ascending strictly within `nObs`.
 *
 * @module data/anndata/subset-entries
 */

import { sortByKeyWithValues } from '../../utils/radix-order.js';

/**
 * @typedef {{rows: Uint32Array, positions: Int32Array}|{member: Uint32Array, before: Int32Array}|{below: number}} SubsetLookup
 */

/**
 * The rank bitmap of ascending distinct `rows` (`SubsetLookup`): row `r` is
 * a member when bit `r & 31` of `member[r >>> 5]` is set, and its position
 * is `before[r >>> 5]` plus the members below it in that word.
 *
 * @param {ArrayLike<number>} rows - Ascending, distinct
 * @param {(Type: Function, length: number) => any} allocate - Makes each array (the caller's allocator, which counts it)
 * @returns {{member: Uint32Array, before: Int32Array}}
 */
export function rankLookupOf(rows, allocate) {
  const words = rows.length === 0 ? 0 : (rows[rows.length - 1] >>> 5) + 1;
  const member = allocate(Uint32Array, words);
  const before = allocate(Int32Array, words);
  for (let p = 0; p < rows.length; p++) member[rows[p] >>> 5] |= 1 << (rows[p] & 31);
  for (let w = 1; w < words; w++) before[w] = before[w - 1] + bitsSet(member[w - 1]);
  return { member, before };
}

/** The bits set in a 32-bit word. */
function bitsSet(word) {
  let x = word - ((word >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  x = (x + (x >>> 4)) & 0x0f0f0f0f;
  return Math.imul(x, 0x01010101) >>> 24;
}

/**
 * Append the entries `from..to` of one gene that fall in a cell subset to
 * `outPositions`/`outValues` at `at`: each entry whose row is a subset
 * cell's (`subset`, found by its form: the module overview), at that cell's
 * position, with its value as float32, unless that is zero (a stored zero
 * is no entry, as `sparseColumnOf` leaves it out). The rows must ascend
 * strictly within `nObs` (one entry per cell, as scipy and anndata write a
 * canonical matrix); returns the new end, or -1 when they do not (a
 * duplicate coordinate, an unsorted gene), and the gene is then read
 * through `sparseColumnOf`.
 *
 * @param {ArrayLike<number>} rows
 * @param {ArrayLike<number>} values
 * @param {number} from
 * @param {number} to
 * @param {SubsetLookup} subset
 * @param {number} nObs
 * @param {Int32Array} outPositions
 * @param {Float32Array} outValues
 * @param {number} at
 * @param {{rounded: number}|null} [tally] - Counts the kept values a float32 does not hold (whole numbers of a wider type)
 * @returns {number}
 */
export function keepSubsetEntries(rows, values, from, to, subset, nObs, outPositions, outValues, at, tally = null) {
  if ('below' in subset) return keepRowsBelow(rows, values, from, to, subset.below, nObs, outPositions, outValues, at, tally);
  if ('member' in subset) return keepByRank(rows, values, from, to, subset, nObs, outPositions, outValues, at, tally);
  return keepBySortedRows(rows, values, from, to, subset, nObs, outPositions, outValues, at, tally);
}

/** `keepSubsetEntries` of rows `[0, below)`, each at its own position. */
function keepRowsBelow(rows, values, from, to, below, nObs, outPositions, outValues, at, tally) {
  let previous = -1;
  let kept = at;
  for (let entry = from; entry < to; entry++) {
    const row = rows[entry];
    if (!(row > previous && row < nObs)) return -1;
    previous = row;
    if (row >= below) continue;
    const value = values[entry];
    if (value === 0) continue;
    if (tally !== null && Math.fround(value) !== value) tally.rounded++;
    outPositions[kept] = row;
    outValues[kept++] = value;
  }
  return kept;
}

/** `keepSubsetEntries` of the members of a rank bitmap, each at its rank. */
function keepByRank(rows, values, from, to, { member, before }, nObs, outPositions, outValues, at, tally) {
  const words = member.length;
  let previous = -1;
  let kept = at;
  for (let entry = from; entry < to; entry++) {
    const row = rows[entry];
    if (!(row > previous && row < nObs)) return -1;
    previous = row;
    const w = row >>> 5;
    if (w >= words) continue;
    const word = member[w];
    const bit = 1 << (row & 31);
    if ((word & bit) === 0) continue;
    const value = values[entry];
    if (value === 0) continue;
    if (tally !== null && Math.fround(value) !== value) tally.rounded++;
    outPositions[kept] = before[w] + bitsSet(word & (bit - 1));
    outValues[kept++] = value;
  }
  return kept;
}

/** `keepSubsetEntries` of a subset's sorted rows, walked with the gene's, galloping past the rows the gene skips. */
function keepBySortedRows(rows, values, from, to, subset, nObs, outPositions, outValues, at, tally) {
  const cellRows = subset.rows;
  const cells = cellRows.length;
  let previous = -1;
  let kept = at;
  let c = 0;
  for (let entry = from; entry < to; entry++) {
    const row = rows[entry];
    if (!(row > previous && row < nObs)) return -1;
    previous = row;
    if (c < cells && cellRows[c] < row) {
      // Gallop to the first subset row at or past this one.
      let step = 1;
      let low = c;
      while (c + step < cells && cellRows[c + step] < row) {
        low = c + step;
        step *= 2;
      }
      let high = Math.min(cells, c + step);
      while (low < high) {
        const middle = (low + high) >>> 1;
        if (cellRows[middle] < row) low = middle + 1;
        else high = middle;
      }
      c = low;
    }
    if (c < cells && cellRows[c] === row) {
      const value = values[entry];
      if (value !== 0) {
        if (tally !== null && Math.fround(value) !== value) tally.rounded++;
        outPositions[kept] = subset.positions[c];
        outValues[kept++] = value;
      }
      c++;
    }
  }
  return kept;
}

/**
 * Sort entries `from..to` of `positions`/`values` by position (a gene of a
 * subset whose cells were not given ascending).
 *
 * @param {Int32Array} positions
 * @param {Float32Array} values
 * @param {number} from
 * @param {number} to
 */
export function sortSubsetEntries(positions, values, from, to) {
  if (to - from < 2) return;
  // Positions are cells' (never negative): sorted where they are by their unsigned view, equal ones in order.
  sortByKeyWithValues(new Uint32Array(positions.buffer, positions.byteOffset + from * 4, to - from), values.subarray(from, to));
}

/**
 * Keep a run of genes' entries in a cell subset: the genes' entries are
 * `rows`/`values` `[ranges[2k], ranges[2k + 1])` for the run's gene `k`.
 * Each gene's kept entries follow the one before's in `positions`/`values`
 * (`counts[k]` of them), sorted by position unless the cells were given
 * `ascending`. A gene whose rows do not ascend strictly within `nObs` is kept
 * nothing here: it is listed in `refused`, with its entries, for the caller
 * to read through `sparseColumnOf`. With `integers` (the values are whole
 * numbers of a type wider than float32 holds exactly), `rounded` counts the
 * kept values float32 rounds. Where every entry is kept (a pass of every
 * cell of a matrix that stores no zero) the arrays filled are handed back
 * whole, so a decode worker transfers them; else only what was kept, copied.
 *
 * @param {{rows: ArrayLike<number>, values: ArrayLike<number>, ranges: Float64Array, nObs: number, ascending: boolean, integers?: boolean}} run
 * @param {SubsetLookup} subset - The subset's cells (`keepSubsetEntries`)
 * @returns {{positions: Int32Array, values: Float32Array, counts: Float64Array, rounded: number,
 *   refused: Array<{gene: number, rows: ArrayLike<number>, values: ArrayLike<number>}>}}
 */
export function keepSubsetRun({ rows, values, ranges, nObs, ascending, integers = false }, subset) {
  const genes = ranges.length / 2;
  let entries = 0;
  for (let k = 0; k < genes; k++) entries += ranges[2 * k + 1] - ranges[2 * k];
  const positions = new Int32Array(entries);
  const kept = new Float32Array(entries);
  const counts = new Float64Array(genes);
  const refused = [];
  const tally = integers ? { rounded: 0 } : null;
  let at = 0;
  for (let k = 0; k < genes; k++) {
    const from = ranges[2 * k];
    const to = ranges[2 * k + 1];
    const end = keepSubsetEntries(rows, values, from, to, subset, nObs, positions, kept, at, tally);
    if (end < 0) {
      refused.push({ gene: k, rows: rows.slice(from, to), values: values.slice(from, to) });
      continue;
    }
    if (!ascending) sortSubsetEntries(positions, kept, at, end);
    counts[k] = end - at;
    at = end;
  }
  const whole = at === entries;
  return { positions: whole ? positions : positions.slice(0, at), values: whole ? kept : kept.slice(0, at), counts, rounded: tally?.rounded ?? 0, refused };
}
