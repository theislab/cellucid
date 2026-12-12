/**
 * @fileoverview How a matrix pass is cut into blocks: the integers and the
 * plan arrays a program reading the matrix as a stream is handed
 * (`numerics/program.js` `StreamRun`).
 *
 * A pass reads **majors**: by cells, grains of pass rows (`grain.js`); by
 * genes, selected genes. A block is a run of whole majors whose entries fit
 * a slot; by genes, a block's genes are cut again into gene units of about
 * `unitEntries` entries (what one unit of a per-gene call walks), and the
 * per-cell state is owned by row units. A cut follows memory, never the
 * data: no float of a program depends on where the blocks or the units
 * end (`grain.js`, the program contract in `engine/README.md`).
 *
 * @module numerics/pass/cuts
 */

import { formatCountOf } from '../../utils/format-units.js';
import { CELL_GRAIN, grainsOf, rowUnitOf } from './grain.js';

/**
 * The entries a slot holds unless the cut says otherwise: 2^21, 16 MiB of
 * minor indices and values: larger slots read no faster and hold more, smaller
 * ones make more calls (measured: developer doc 40, the matrix pass).
 */
export const SLOT_ENTRIES = 2 ** 21;

/** The entries a gene unit of a by-genes block is cut to hold unless said otherwise. */
const UNIT_ENTRIES = 2 ** 15;

/** By cells, or by genes: a cut's `orientation`. */
export const BY_CELLS = 0;
export const BY_GENES = 1;

/**
 * Greedy maximal runs of majors whose entries fit `slotEntries`: block `b`
 * holds majors `[cuts[b], cuts[b + 1])`. A major larger than a slot is a
 * block alone; majors with no entry join the block before them.
 *
 * @param {ArrayLike<number>} majorEntries - Each major's entries, exact or a bound
 * @param {number} slotEntries
 * @returns {Int32Array} `blocks + 1` cuts, from 0 to the majors
 */
export function passCuts(majorEntries, slotEntries) {
  const cuts = [0];
  let held = 0;
  for (let major = 0; major < majorEntries.length; major++) {
    if (major > cuts[cuts.length - 1] && held + majorEntries[major] > slotEntries) {
      cuts.push(major);
      held = 0;
    }
    held += majorEntries[major];
  }
  if (majorEntries.length > 0) cuts.push(majorEntries.length);
  return Int32Array.from(cuts);
}

/**
 * @typedef {Object} PassCut
 * @property {Readonly<{orientation: number, rows: number, genes: number, genesWithEntries: number, entries: number, blocks: number,
 *   blockMajors: number, slotEntries: number, blockUnits: number, rowUnit: number, rowUnits: number, grains: number}>} integers -
 *   `rows` pass rows, `genes` selected genes, `genesWithEntries` those that hold an entry (a bound: what the reader
 *   knows of them, every selected gene where it knows nothing), `entries` the cut's entries (a bound where the majors' are),
 *   `blocks` of one traversal, `blockMajors` the most majors (by cells: pass rows) a block covers, `slotEntries`
 *   the most entries a block holds, `blockUnits` the most units a block's call has (by cells: grains; by genes:
 *   gene units), `rowUnit` and `rowUnits` the per-cell units (by cells: grains)
 * @property {Readonly<{cuts: Int32Array, unitCuts?: Int32Array, unitFirst?: Int32Array}>} plan - `cuts` (by cells in
 *   grains, by genes in genes); by genes, gene unit `k` is genes `[unitCuts[k], unitCuts[k + 1])`, and block
 *   `b`'s units are `unitFirst[b] … unitFirst[b + 1] − 1`
 */

/**
 * The cut of a pass: its integers and plan arrays (`PassCut`).
 *
 * @param {Object} options
 * @param {number} options.orientation - `BY_CELLS` or `BY_GENES`
 * @param {number} options.rows - Pass rows
 * @param {number} options.genes - Selected genes
 * @param {ArrayLike<number>} options.majorEntries - By cells one a grain, by genes one a selected gene: exact or a bound
 * @param {number} [options.genesWithEntries] - The selected genes that hold an entry, as far as the reader knows (at
 *   most `genes`; by genes, unless said, the majors that hold one; by cells, every selected gene)
 * @param {number} [options.slotEntries] - The entries a block is cut to hold (`SLOT_ENTRIES`)
 * @param {number} [options.unitEntries] - The entries a gene unit is cut to hold (`UNIT_ENTRIES`)
 * @param {number} [options.rowUnit] - By genes: pass rows a row unit owns (`rowUnitOf` the cut's entries)
 * @returns {PassCut}
 */
export function passPlan({ orientation, rows, genes, majorEntries, genesWithEntries, slotEntries = SLOT_ENTRIES, unitEntries = UNIT_ENTRIES, rowUnit }) {
  if (orientation !== BY_CELLS && orientation !== BY_GENES) throw new RangeError(`A pass reads by cells (${BY_CELLS}) or by genes (${BY_GENES}), not ${String(orientation)}.`);
  for (const [count, what] of /** @type {Array<[number, string]>} */ ([[rows, 'pass rows'], [genes, 'selected genes']])) {
    if (!Number.isSafeInteger(count) || count < 0) throw new RangeError(`A pass's ${what} are a whole number of 0 or more, not ${String(count)}.`);
  }
  const majors = orientation === BY_CELLS ? grainsOf(rows) : genes;
  if (majorEntries.length !== majors) {
    throw new RangeError(`A pass is given the entries of each of its majors (${orientation === BY_CELLS ? `by cells: grains of rows, ${formatCountOf(majors, 'grain')}` : `by genes: ${formatCountOf(majors, 'gene')}`}), not of ${formatCountOf(majorEntries.length, 'major')}.`);
  }
  const cuts = passCuts(majorEntries, slotEntries);
  const blocks = cuts.length - 1;
  let entries = 0;
  let slot = 1;
  let blockMajors = 1;
  let blockUnits = 1;
  for (let b = 0; b < blocks; b++) {
    let held = 0;
    for (let major = cuts[b]; major < cuts[b + 1]; major++) held += majorEntries[major];
    entries += held;
    slot = Math.max(slot, Math.ceil(held));
    const covered = orientation === BY_CELLS ? Math.min(rows, cuts[b + 1] * CELL_GRAIN) - cuts[b] * CELL_GRAIN : cuts[b + 1] - cuts[b];
    blockMajors = Math.max(blockMajors, covered);
  }
  let withEntries = genesWithEntries;
  if (withEntries === undefined) {
    withEntries = genes;
    if (orientation === BY_GENES) {
      withEntries = 0;
      for (let major = 0; major < majors; major++) if (majorEntries[major] > 0) withEntries++;
    }
  }
  if (!Number.isSafeInteger(withEntries) || withEntries < 0 || withEntries > genes) {
    throw new RangeError(`A pass's genes that hold an entry are a whole number from 0 to its ${formatCountOf(genes, 'selected gene')}, not ${String(withEntries)}.`);
  }
  const integers = { orientation, rows, genes, genesWithEntries: withEntries, entries: Math.ceil(entries), blocks, blockMajors, slotEntries: slot };
  if (orientation === BY_CELLS) {
    for (let b = 0; b < blocks; b++) blockUnits = Math.max(blockUnits, cuts[b + 1] - cuts[b]);
    const grains = grainsOf(rows);
    return Object.freeze({
      integers: Object.freeze({ ...integers, blockUnits, rowUnit: CELL_GRAIN, rowUnits: Math.max(1, grains), grains }),
      plan: Object.freeze({ cuts }),
    });
  }
  const unitCuts = [0];
  const unitFirst = [0];
  for (let b = 0; b < blocks; b++) {
    const within = passCuts(Array.prototype.slice.call(majorEntries, cuts[b], cuts[b + 1]), unitEntries);
    for (let k = 1; k < within.length; k++) unitCuts.push(cuts[b] + within[k]);
    unitFirst.push(unitCuts.length - 1);
    blockUnits = Math.max(blockUnits, unitFirst[b + 1] - unitFirst[b]);
  }
  const unit = rowUnit ?? rowUnitOf(entries, rows);
  if (!Number.isSafeInteger(unit) || unit < CELL_GRAIN || unit % CELL_GRAIN !== 0) {
    throw new RangeError(`A row unit is a whole number of grains of ${CELL_GRAIN} rows, not ${String(unit)}.`);
  }
  return Object.freeze({
    integers: Object.freeze({ ...integers, blockUnits, rowUnit: unit, rowUnits: Math.max(1, Math.ceil(rows / unit)), grains: grainsOf(rows) }),
    plan: Object.freeze({ cuts, unitCuts: Int32Array.from(unitCuts), unitFirst: Int32Array.from(unitFirst) }),
  });
}
