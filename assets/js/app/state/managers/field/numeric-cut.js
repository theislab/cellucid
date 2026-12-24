/**
 * @fileoverview A number of the cells cut into ranges (`field.cut`): the
 * edges between them, what each range is called and the range each cell lies
 * in. The Cut dialog shows what the action will make by these same
 * functions.
 *
 * A value at an edge lies in the lower range (`(a, b]`), as pandas `cut` and
 * `qcut` have it: the edge 0 then parts the cells that do not express a gene
 * from those that do. A missing value lies in no range.
 *
 * The new column keeps the rule it was made by (`cutOf`), also once its
 * categories were merged, deleted or grouped (`cutThrough`), so that cells
 * whose value is known later get their label.
 *
 * @module state/managers/field/numeric-cut
 */

import { finishStepsInSlices } from '../../../analysis/shared/concurrency-utils.js';
import { BOUND_FIGURES, formatSignificant } from '../../../../utils/format-units.js';

/**
 * @typedef {Object} CutRule
 * @property {number[]} edges
 * @property {number} [known] - How many open cells the gene cut was read for, the first ones; none of a numeric column
 * @property {number[]} [labels] - The category each range has become; its own while the categories are as they were cut
 */

/**
 * The rule that made a column of the person's own from numbers, or null.
 *
 * @param {{_operation?: any}|null|undefined} field
 * @returns {CutRule|null}
 */
export const cutOf = field => (field?._operation?.type === 'cut' ? field._operation : field?._operation?.cut ?? null);

/** The operation of a column cut from a gene, once it knows the gene's values on `known` open cells. */
export const withCellsKnown = (operation, known) => (operation.type === 'cut' ? { ...operation, known } : { ...operation, cut: { ...operation.cut, known } });

/**
 * What the operation of a column made from `field` by renumbering its
 * categories keeps of the rule that cut them from numbers, whose source the
 * new column names too (`sourceOfFieldFrom`): nothing where none did.
 *
 * @param {object} field
 * @param {ArrayLike<number>} mapping - The new category of each
 * @returns {{cut?: CutRule}} To join the operation
 */
export function cutThrough(field, mapping) {
  const rule = cutOf(field);
  if (rule === null) return {};
  const { edges, known, labels = Array.from({ length: edges.length + 1 }, (_, range) => range) } = rule;
  return { cut: { edges, ...(known === undefined ? {} : { known }), labels: labels.map(label => mapping[label]) } };
}

/** Cells put in their ranges before the thread may be handed back: well under a millisecond's work. */
const CELLS_A_STEP = 16384;

/**
 * The edges that cut `values` into `parts` ranges of as many cells each
 * (their quantiles, by numpy's linear rule). Equal values stay in one range,
 * so a range can come out with no cell; it is left out with its edge, and
 * there are fewer ranges, down to one (no edge).
 *
 * @param {Float32Array|Float64Array} values - One a cell
 * @param {number} parts - 2 or more
 * @param {AbortSignal|null} [signal]
 * @returns {Promise<number[]>} Ascending
 */
export async function edgesOfParts(values, parts, signal = null) {
  // The selection runs on an analysis worker; its module is read when a cut first needs it.
  const { finiteOf, quantilesOf } = await import('../../../compute/order-statistics.js');
  const finite = finiteOf(values);
  if (finite.length === 0) return [];
  const quantiles = await quantilesOf(finite, Array.from({ length: parts - 1 }, (_, i) => (i + 1) / parts), signal);
  const edges = [...new Set(quantiles)];
  const { counts } = await finishStepsInSlices(cutSteps(values, edges, null, 0), { signal });
  const last = counts.findLastIndex(count => count > 0);
  return edges.filter((_, i) => counts[i] > 0 && i < last);
}

/**
 * What each range is called, lowest first: `≤ 5`, `> 5 to 10`, `> 10`. The
 * edges are written to the figures of a range bound, and to more where two
 * would read the same.
 *
 * @param {ReadonlyArray<number>} edges - Ascending, at least one
 * @returns {string[]} One more than `edges`
 */
export function rangeLabels(edges) {
  let figures = BOUND_FIGURES;
  let texts;
  do texts = edges.map(edge => formatSignificant(edge, figures)); while (new Set(texts).size < edges.length && figures++ < 17);
  return [`≤ ${texts[0]}`, ...texts.slice(1).map((text, i) => `> ${texts[i]} to ${text}`), `> ${texts.at(-1)}`];
}

/**
 * Put each of `values` in its range: a step at a time, so that the page's
 * thread can be handed back between them (`finishStepsInSlices`); a caller
 * that needs the codes at once finishes it whole (`finishSteps`).
 *
 * @template {Uint8Array|Uint16Array|Uint32Array} Codes
 * @param {Float32Array|Float64Array} values
 * @param {ReadonlyArray<number>} edges - Ascending
 * @param {Codes|null} codes - As long as `values`, receives each one's range; null to count only
 * @param {number} missing - The code of a missing value
 * @returns {Generator<void, {counts: number[], missing: number}, void>} The values in each range, and the missing ones
 */
export function* cutSteps(values, edges, codes, missing) {
  // Values held to float32 are cut at the edge as float32 holds it: a value of 0.1 lies at the edge 0.1.
  const at = values instanceof Float32Array ? Float32Array.from(edges) : Float64Array.from(edges);
  const counts = new Array(at.length + 1).fill(0);
  let without = 0;
  for (let start = 0; start < values.length; start += CELLS_A_STEP) {
    if (start > 0) yield;
    const end = Math.min(values.length, start + CELLS_A_STEP);
    for (let i = start; i < end; i++) {
      const value = values[i];
      if (value !== value) {
        without++;
        if (codes !== null) codes[i] = missing;
        continue;
      }
      // The first edge the value does not pass.
      let low = 0;
      let high = at.length;
      while (low < high) {
        const middle = (low + high) >> 1;
        if (value > at[middle]) low = middle + 1;
        else high = middle;
      }
      counts[low]++;
      if (codes !== null) codes[i] = low;
    }
  }
  return { counts, missing: without };
}
