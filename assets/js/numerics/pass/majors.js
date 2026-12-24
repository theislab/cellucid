/**
 * @fileoverview What the majors of a matrix pass hold, or the most they can
 * (`PassMajors`): what the reader says of a pass (`matrix-pass.js`), what a
 * price is worked out from before the pass's own majors are read, and what
 * a cut is made of either way (`passCutOf`). A price and the run it is of
 * so cut a pass by one rule: by the same counts where they are known, and
 * where they are not by a bound no cut of the pass goes past, never by the
 * entries spread evenly over the majors (a cut of real majors leaves part
 * of each slot empty, one of even ones next to none).
 *
 * @module numerics/pass/majors
 */

import { BY_CELLS, BY_GENES, passPlan, passPlanAtMost } from './cuts.js';
import { grainsOf } from './grain.js';

/**
 * @typedef {Object} PassMajors
 * @property {number} rows - The pass rows they are of
 * @property {Float64Array|null} majorEntries - Each major's entries (by cells one a grain, by genes one a selected
 *   gene): exact, or the most it can hold; null where no one knows them without a read, or which genes a pass will read
 * @property {number} entriesMost - The entries of all of them, at most
 * @property {number} largestMajor - The most one of them holds
 * @property {Float64Array|null} [geneMost] - By cells, whose majors hold every gene's entries: the most each selected
 *   gene holds over the pass rows, or null: no one knows it without a read
 */

/** Standard deviations a major's entries in a share of the cells drawn at random are counted above their mean at (`majorsAt`). */
const SHARE_DEVIATIONS = 4;

/**
 * Majors whose entries are `majorEntries`.
 *
 * @param {number} rows
 * @param {Float64Array} majorEntries
 * @param {Float64Array|null} [geneMost]
 * @returns {PassMajors}
 */
export function majorsOf(rows, majorEntries, geneMost = null) {
  let entriesMost = 0;
  let largestMajor = 0;
  for (let major = 0; major < majorEntries.length; major++) {
    entriesMost += majorEntries[major];
    if (majorEntries[major] > largestMajor) largestMajor = majorEntries[major];
  }
  return { rows, majorEntries, entriesMost, largestMajor, geneMost };
}

/** The `selected` largest of `entries`, ascending (all of them where there are no more). */
const largestOf = (entries, selected) => (selected >= entries.length ? entries : entries.slice().sort().subarray(entries.length - selected));

/**
 * The majors of a pass over `selected` of the genes `majors` are of, before
 * anyone knows which (a selection the run makes first): at most what the
 * genes that hold the most hold.
 *
 * @param {PassMajors} majors - Of every gene of the matrix
 * @param {number} selected
 * @param {number} orientation
 * @returns {PassMajors}
 */
export function majorsOfMost(majors, selected, orientation) {
  const { rows, majorEntries, geneMost = null } = majors;
  if (orientation === BY_CELLS) return geneMost === null ? majors : { ...majors, geneMost: largestOf(geneMost, selected) };
  if (majorEntries === null || selected >= majorEntries.length) return majors;
  const { entriesMost, largestMajor } = majorsOf(rows, largestOf(majorEntries, selected));
  return { rows, majorEntries: null, entriesMost, largestMajor };
}

/**
 * The share of a matrix's entries that the `share` of its genes holding the
 * most of them hold, where no one has counted each gene's: a few genes are
 * found in most cells and most genes in few (measured: developer doc 40,
 * prices).
 */
export const fullestShare = share => Math.cbrt(Math.min(1, share));

/**
 * The majors of the same pass over `rows` cells, fewer or more than
 * `majors.rows`, which cells no one has said: by cells the first grains, as
 * the pass has them; by genes, and of each gene by cells (`geneMost`), its
 * share of its entries as a share of the cells drawn at random holds them
 * (`SHARE_DEVIATIONS` above its mean, at most one a row). More cells than
 * they are of hold their entries at the same rate, in majors no one knows.
 *
 * @param {PassMajors} majors
 * @param {number} rows
 * @param {number} orientation
 * @returns {PassMajors}
 */
export function majorsAt(majors, rows, orientation) {
  if (rows === majors.rows) return majors;
  const share = majors.rows === 0 ? 0 : rows / majors.rows;
  const { majorEntries } = majors;
  const drawn = entries => {
    const mean = entries * share;
    return Math.min(rows, entries * Math.max(1, share), Math.ceil(mean + SHARE_DEVIATIONS * Math.sqrt(mean)));
  };
  const geneMost = majors.geneMost?.map(drawn) ?? null;
  if (rows > majors.rows || majorEntries === null) {
    const entriesMost = Math.ceil(majors.entriesMost * share);
    const largestMajor = orientation === BY_GENES ? Math.min(rows, Math.ceil(majors.largestMajor * Math.max(1, share))) : majors.largestMajor;
    return { rows, majorEntries: null, entriesMost, largestMajor: Math.min(entriesMost, largestMajor), geneMost };
  }
  if (orientation === BY_CELLS) return majorsOf(rows, majorEntries.slice(0, grainsOf(rows)), geneMost);
  return majorsOf(rows, majorEntries.map(drawn));
}

/**
 * The cut of a pass from its majors (`cuts.js`): `passPlan`'s where they
 * are known, else the most any cut of them can be (`passPlanAtMost`).
 *
 * @param {Omit<Parameters<typeof passPlan>[0], 'majorEntries'|'selectedMost'> & {majors: PassMajors}} options
 * @returns {import('./cuts.js').PassCut}
 */
export function passCutOf({ majors, ...pass }) {
  const selectedMost = majors.geneMost?.reduce((sum, entries) => sum + entries, 0) ?? null;
  if (majors.majorEntries === null) return passPlanAtMost({ ...pass, selectedMost, entriesMost: majors.entriesMost, largestMajor: majors.largestMajor });
  return passPlan({ ...pass, selectedMost, majorEntries: majors.majorEntries });
}
