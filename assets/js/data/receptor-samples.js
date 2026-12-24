/**
 * @fileoverview Which sample a table of receptors is of, by its barcodes.
 *
 * Cell Ranger writes a table a sample, with barcodes as they were read
 * (`AAACCTGAGGTAGCCA-1`); a dataset of several samples has them with
 * something before or behind (`RT2_AAACCTGAGGTAGCCA-1`), and some barcodes
 * are in several samples. A table names a good share of the cells of its own
 * sample, and by chance one in a hundred of any other's, however many cells
 * are open. So its sample is the one of which it names a far larger share
 * than of the next. Where it names several alike, by names as written that
 * are one cell's each, it is a table of them all; else nothing says whose a
 * row is, and a person must.
 *
 * Pure.
 *
 * @module data/receptor-samples
 */

import { allocateTypedArray } from '../utils/large-arrays.js';
import { withoutEnding } from './cells-table.js';

/** How a cell's name is read, the nearest to what is written first: as it is, then its barcode with the number of its capture and without. */
const READINGS = Object.freeze([
  name => name,
  name => /[ACGTN]{14,}(?:-\d+)?/.exec(name)?.[0] ?? name,
  name => /[ACGTN]{14,}/.exec(name)?.[0] ?? withoutEnding(name),
]);

/** How many times larger a share of its own sample a table names than of the next, so that chance is no answer. */
const CLEARLY = 3;

/**
 * Whose the rows of a table are.
 *
 * @typedef {object} RowsOfSample
 * @property {number|null} sample - The sample; null: of whichever, each name being one cell's
 * @property {number} found - The cells the table has rows of
 * @property {Int32Array} cellOf - The cell of each row; -1: none, or several have the name
 */

/**
 * @typedef {object} TableOfSample
 * @property {number} named - The cells the table names
 * @property {number|null|undefined} sample - The sample its rows are of, null for the whole dataset; undefined: a person must say
 * @property {number[]} samples - The samples any of its cells is in, the largest share first
 * @property {(sample: number|null) => RowsOfSample} rowsOf
 */

/**
 * The open cells' names in each way of reading them, for tables to be found in.
 *
 * @param {ReadonlyArray<string>} cellNames
 * @param {ArrayLike<number>|null} sampleOf - Each cell's sample, -1 for none; null: the cells are of one
 * @returns {(rowNames: ReadonlyArray<string>) => TableOfSample}
 */
export function tablesOfSamples(cellNames, sampleOf) {
  /** The cells of each name, as a chain: the last, and before each the one before it. */
  const read = READINGS.map(() => /** @type {{last: Map<string, number>, before: Int32Array}|null} */ (null));
  const cellsBy = at => {
    if (read[at] === null) {
      const last = new Map();
      const before = allocateTypedArray(Int32Array, cellNames.length, 'the cells of each barcode');
      cellNames.forEach((name, cell) => {
        const key = READINGS[at](name);
        before[cell] = last.get(key) ?? -1;
        last.set(key, cell);
      });
      read[at] = { last, before };
    }
    return read[at];
  };
  const sample = cell => (sampleOf === null ? 0 : sampleOf[cell]);
  const cellsOf = new Map();
  for (let cell = 0; cell < cellNames.length; cell++) if (sample(cell) >= 0) cellsOf.set(sample(cell), (cellsOf.get(sample(cell)) ?? 0) + 1);

  return function tableOfSample(rowNames) {
    const names = [...new Set(rowNames)];
    /** What the table has in one reading: the share of each sample's cells, and whether any name is several cells'. */
    const inReading = at => {
      const { last, before } = cellsBy(at);
      const count = new Map();
      let found = 0;
      let isShared = false;
      for (const name of names) {
        const cell = last.get(READINGS[at](name));
        if (cell === undefined) continue;
        found += 1;
        if (before[cell] >= 0) isShared = true;
        for (let each = cell; each >= 0; each = before[each]) if (sample(each) >= 0) count.set(sample(each), (count.get(sample(each)) ?? 0) + 1);
      }
      return { at, found, isShared, shares: [...count].map(([of, cells]) => ({ of, share: cells / cellsOf.get(of) })).sort((left, right) => right.share - left.share) };
    };
    let best = inReading(0);
    // Another reading is looked at only while the names as written leave some of the table's cells out.
    for (let at = 1; at < READINGS.length && best.found < names.length; at++) {
      const next = inReading(at);
      if (next.found > best.found) best = next;
    }
    const samples = best.shares.map(({ of }) => of);
    const isOne = best.shares.length < 2 || best.shares[0].share >= CLEARLY * best.shares[1].share;
    const told = best.shares.length === 0 || sampleOf === null ? null : isOne ? samples[0] : best.isShared || best.at > 0 ? undefined : null;
    return {
      named: names.length,
      sample: told,
      samples,
      rowsOf(of) {
        const { last, before } = cellsBy(best.at);
        const places = new Map();
        for (const name of names) {
          let cell = -1;
          let several = false;
          for (let each = last.get(READINGS[best.at](name)) ?? -1; each >= 0; each = before[each]) {
            if (of !== null && sample(each) !== of) continue;
            several ||= cell >= 0;
            cell = each;
          }
          places.set(name, several ? -1 : cell);
        }
        const cellOf = Int32Array.from(rowNames, name => places.get(name));
        return { sample: of, found: new Set(cellOf.filter(cell => cell >= 0)).size, cellOf };
      },
    };
  };
}
