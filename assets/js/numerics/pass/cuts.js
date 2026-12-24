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
 * @property {Readonly<{orientation: number, rows: number, genes: number, genesWithEntries: number, entries: number, entriesMost: number, blocks: number,
 *   blockMajors: number, slotEntries: number, blockUnits: number, rowUnit: number, rowUnits: number, grains: number, fractional: number}>} integers -
 *   `rows` pass rows, `genes` selected genes, `genesWithEntries` those that hold an entry (a bound: what the reader
 *   knows of them, every selected gene where it knows nothing), `entries` those a traversal is expected to read (what a
 *   program's work is stated by), `entriesMost` the most it can (the majors' together, or what the selected genes hold
 *   at most where that is known: what a program makes room by),
 *   `blocks` of one traversal, `blockMajors` the most majors (by cells: pass rows) a block covers, `slotEntries`
 *   the most entries a block holds, `blockUnits` the most units a block's call has (by cells: grains; by genes:
 *   gene units), `rowUnit` and `rowUnits` the per-cell units (by cells: grains), `fractional` 1 where the matrix's
 *   counts need not be whole numbers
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
 * @param {number|null} [options.entries] - The entries a traversal is expected to read, where the majors' are bounds
 *   (at most their sum, and that unless said)
 * @param {number|null} [options.selectedMost] - By cells, whose majors hold every gene's entries: the most the selected
 *   genes hold together, where it is known (never what a block is cut by, which holds every gene's until it is filtered)
 * @param {number} [options.genesWithEntries] - The selected genes that hold an entry, as far as the reader knows (at
 *   most `genes`; by genes, unless said, the majors that hold one; by cells, every selected gene)
 * @param {number} [options.slotEntries] - The entries a block is cut to hold (`SLOT_ENTRIES`)
 * @param {number} [options.unitEntries] - The entries a gene unit is cut to hold (`UNIT_ENTRIES`)
 * @param {number} [options.rowUnit] - By genes: pass rows a row unit owns (`rowUnitOf` the cut's entries)
 * @param {boolean} [options.fractional] - Whether the matrix holds counts that need not be whole numbers
 * @returns {PassCut}
 */
export function passPlan({ orientation, rows, genes, majorEntries, entries = null, selectedMost = null, genesWithEntries, slotEntries = SLOT_ENTRIES, unitEntries = UNIT_ENTRIES, rowUnit, fractional = false }) {
  const majors = passMajorsCount(orientation, rows, genes);
  if (majorEntries.length !== majors) {
    throw Object.assign(new RangeError(`A pass is given the entries of each of its majors (${orientation === BY_CELLS ? `by cells: grains of rows, ${formatCountOf(majors, 'grain')}` : `by genes: ${formatCountOf(majors, 'gene')}`}), not of ${formatCountOf(majorEntries.length, 'major')}.`), { code: 'pass-major-entries' });
  }
  const cuts = passCuts(majorEntries, slotEntries);
  const blocks = cuts.length - 1;
  let entriesMost = 0;
  let slot = 1;
  let blockMajors = 1;
  let blockUnits = 1;
  for (let b = 0; b < blocks; b++) {
    let held = 0;
    for (let major = cuts[b]; major < cuts[b + 1]; major++) held += majorEntries[major];
    entriesMost += held;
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
  const integers = { orientation, rows, genes, genesWithEntries: withEntries, ...entriesOf(entries, Math.min(entriesMost, selectedMost ?? Infinity)), blocks, blockMajors, slotEntries: slot, fractional: Number(fractional) };
  if (orientation === BY_CELLS) {
    for (let b = 0; b < blocks; b++) blockUnits = Math.max(blockUnits, cuts[b + 1] - cuts[b]);
    return cutOf(integers, { cuts }, { blockUnits });
  }
  const unitCuts = [0];
  const unitFirst = [0];
  for (let b = 0; b < blocks; b++) {
    const within = passCuts(Array.prototype.slice.call(majorEntries, cuts[b], cuts[b + 1]), unitEntries);
    for (let k = 1; k < within.length; k++) unitCuts.push(cuts[b] + within[k]);
    unitFirst.push(unitCuts.length - 1);
    blockUnits = Math.max(blockUnits, unitFirst[b + 1] - unitFirst[b]);
  }
  return cutOf(integers, { cuts, unitCuts: Int32Array.from(unitCuts), unitFirst: Int32Array.from(unitFirst) }, { blockUnits, rowUnit });
}

/**
 * The most the cut of a pass can be (`passPlan`) where its majors are not
 * known, only what they hold together at most and the most one of them
 * holds: what a price holds a pass to before its majors are read. No run is
 * cut by it.
 *
 * A block ends where the next major would not fit it, so each but the last
 * holds more than `slotEntries` less the largest major, and any two in a row
 * more than a slot: whichever says fewer bounds the blocks. A slot holds a
 * full block or the largest major alone. What the majors together do not say is how
 * many of them one block covers: by genes counted at every gene, a few bytes
 * each; by cells at twice the blocks' even part of the rows.
 *
 * @param {Object} options - As `passPlan`'s, but for the majors
 * @param {number} options.orientation
 * @param {number} options.rows
 * @param {number} options.genes
 * @param {number} options.entriesMost - The entries of a traversal, at most
 * @param {number} options.largestMajor - The entries of one major, at most
 * @param {number|null} [options.entries]
 * @param {number|null} [options.selectedMost]
 * @param {number} [options.genesWithEntries]
 * @param {number} [options.slotEntries]
 * @param {number} [options.unitEntries]
 * @param {number} [options.rowUnit]
 * @param {boolean} [options.fractional]
 * @returns {PassCut}
 */
export function passPlanAtMost({ orientation, rows, genes, entriesMost, largestMajor, entries = null, selectedMost = null, genesWithEntries = genes, slotEntries = SLOT_ENTRIES, unitEntries = UNIT_ENTRIES, rowUnit, fractional = false }) {
  const majors = passMajorsCount(orientation, rows, genes);
  const largest = Math.min(entriesMost, largestMajor);
  const pairs = Math.floor((2 * entriesMost) / slotEntries) + 1;
  const blocks = Math.min(majors, largest <= slotEntries ? Math.min(pairs, Math.floor(entriesMost / (slotEntries - largest + 1)) + 1) : pairs);
  const slot = Math.max(1, Math.ceil(Math.min(entriesMost, Math.max(slotEntries, largest))));
  const byCells = orientation === BY_CELLS;
  const covered = Math.min(majors, 2 * Math.ceil(majors / Math.max(1, Math.ceil(entriesMost / slot))));
  const blockMajors = Math.max(1, byCells ? Math.min(rows, covered * CELL_GRAIN) : genes);
  const cuts = evenCuts(0, majors, blocks);
  const integers = { orientation, rows, genes, genesWithEntries, ...entriesOf(entries, Math.min(entriesMost, selectedMost ?? Infinity)), blocks, blockMajors, slotEntries: slot, fractional: Number(fractional) };
  if (byCells) return cutOf(integers, { cuts }, { blockUnits: Math.max(1, covered) });
  const blockUnits = Math.max(1, Math.min(genes, Math.floor((2 * slot) / unitEntries) + 1));
  const unitCuts = [0];
  const unitFirst = [0];
  for (let b = 0; b < blocks; b++) {
    for (const cut of evenCuts(cuts[b], cuts[b + 1], Math.min(blockUnits, cuts[b + 1] - cuts[b])).subarray(1)) unitCuts.push(cut);
    unitFirst.push(unitCuts.length - 1);
  }
  return cutOf(integers, { cuts, unitCuts: Int32Array.from(unitCuts), unitFirst: Int32Array.from(unitFirst) }, { blockUnits, rowUnit });
}

/** `parts + 1` cuts of `[from, to)` into `parts` parts of one major or more each. */
const evenCuts = (from, to, parts) => Int32Array.from({ length: parts + 1 }, (_, k) => (k === 0 ? from : from + Math.floor(((to - from) * k) / parts)));

/** How many majors a pass of `rows` rows and `genes` genes has, its orientation and counts checked. */
function passMajorsCount(orientation, rows, genes) {
  if (orientation !== BY_CELLS && orientation !== BY_GENES) throw Object.assign(new RangeError(`A pass reads by cells (${BY_CELLS}) or by genes (${BY_GENES}), not ${String(orientation)}.`), { code: 'pass-orientation' });
  for (const [count, what] of /** @type {Array<[number, string]>} */ ([[rows, 'pass rows'], [genes, 'selected genes']])) {
    if (!Number.isSafeInteger(count) || count < 0) throw Object.assign(new RangeError(`A pass's ${what} are a whole number of 0 or more, not ${String(count)}.`), { code: 'pass-count' });
  }
  return orientation === BY_CELLS ? grainsOf(rows) : genes;
}

/** A cut's `entries` and `entriesMost`: the expected are never more than the most, and are the most unless said. */
function entriesOf(entries, entriesMost) {
  const most = Math.ceil(entriesMost);
  return { entries: entries === null ? most : Math.min(most, Math.ceil(entries)), entriesMost: most };
}

/**
 * A cut of its integers and plan arrays, with the units its orientation gives the per-cell state, checked.
 *
 * @param {{orientation: number, rows: number, genes: number, genesWithEntries: number, entries: number, entriesMost: number,
 *   blocks: number, blockMajors: number, slotEntries: number, fractional: number}} integers
 * @param {PassCut['plan']} plan
 * @param {{blockUnits: number, rowUnit?: number}} units
 * @returns {PassCut}
 */
function cutOf(integers, plan, { blockUnits, rowUnit }) {
  const { orientation, rows, genes, genesWithEntries, entriesMost } = integers;
  if (!Number.isSafeInteger(genesWithEntries) || genesWithEntries < 0 || genesWithEntries > genes) {
    throw Object.assign(new RangeError(`A pass's genes that hold an entry are a whole number from 0 to its ${formatCountOf(genes, 'selected gene')}, not ${String(genesWithEntries)}.`), { code: 'pass-gene-count' });
  }
  const grains = grainsOf(rows);
  const unit = orientation === BY_CELLS ? CELL_GRAIN : rowUnit ?? rowUnitOf(entriesMost, rows);
  if (!Number.isSafeInteger(unit) || unit < CELL_GRAIN || unit % CELL_GRAIN !== 0) {
    throw Object.assign(new RangeError(`A row unit is a whole number of grains of ${CELL_GRAIN} rows, not ${String(unit)}.`), { code: 'pass-row-unit' });
  }
  return Object.freeze({
    integers: Object.freeze({ ...integers, blockUnits, rowUnit: unit, rowUnits: Math.max(1, orientation === BY_CELLS ? grains : Math.ceil(rows / unit)), grains }),
    plan: Object.freeze(plan),
  });
}
