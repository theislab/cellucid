/**
 * @fileoverview The correction of a batch of p-values for multiple testing:
 * Benjamini-Hochberg, Bonferroni and Holm over the tests that were made, a
 * test that was not (NaN) out of the family and of its count.
 *
 * Pure (importable in Node and in a worker). The code fingerprints of the
 * analyses that correct p-values cover this module
 * (`scripts/kept-code-fingerprints.mjs`).
 *
 * @module analysis/stats/corrected-p-values
 */

import { benjaminiHochbergAscending } from '../../../numerics/multiple-testing.js';
import { ascendingOrder } from '../../../numerics/numeric-order.js';
import { requireNumericArrayLike, requireProbability } from './test-values.js';

/**
 * The Benjamini-Hochberg correction of one family, every wrapper's below: they
 * differ only in input validation, in what they do with non-finite p-values,
 * and in the shape they return.
 *
 * `family` holds the family's p-values, already known to be finite and in
 * [0, 1], and `indices` the position each came from, ascending. They are
 * ranked by ascending p-value and then ascending index, by the linear-time
 * stable order of the p-values (`ascendingOrder`), with no record or
 * comparator per p-value — marker discovery corrects one family of every gene
 * per group — and adjusted by the app's one step-up
 * (`numerics/multiple-testing.js`). `assign(index, adjustedPValue)` is called
 * once per member.
 *
 * @param {{family: Float64Array, indices: Uint32Array}} members
 * @param {(index: number, adjustedPValue: number) => void} assign
 */
function benjaminiHochbergStepUp({ family, indices }, assign) {
  const m = family.length;
  const order = ascendingOrder(family);
  const ranked = new Float64Array(m);
  for (let rank = 0; rank < m; rank++) ranked[rank] = family[order[rank]];
  benjaminiHochbergAscending(ranked, m, ranked);
  for (let rank = 0; rank < m; rank++) assign(indices[order[rank]], ranked[rank]);
}

/**
 * Select the members of the correcting family from a batch of p-values.
 *
 * A gene that never reached a test carries `NaN`. It is not a member of the
 * family being corrected, so it is left out of the family and therefore out
 * of the denominator `m`. A finite p-value outside [0, 1] is a genuinely broken
 * probability and still throws, so a defect can never be quietly reclassified as
 * "untestable".
 *
 * @param {number[]|Float64Array} pValues
 * @returns {{family: Float64Array, indices: Uint32Array}}
 */
function benjaminiHochbergFamily(pValues) {
  let count = 0;
  for (let index = 0; index < pValues.length; index++) {
    const pValue = pValues[index];
    if (!Number.isFinite(pValue)) continue;
    requireProbability(pValue, `Benjamini-Hochberg p-value ${index + 1}`);
    count++;
  }
  const family = new Float64Array(count);
  const indices = new Uint32Array(count);
  let member = 0;
  for (let index = 0; index < pValues.length; index++) {
    const pValue = pValues[index];
    if (!Number.isFinite(pValue)) continue;
    // +0 for a p-value of -0, so the order sees one zero.
    family[member] = pValue + 0;
    indices[member++] = index;
  }
  return { family, indices };
}

/**
 * Benjamini-Hochberg adjusted p-values in a dense Float64 lane.
 *
 * Every correction over genes takes it: marker discovery (one lane per group,
 * one slot per gene in the panel) and differential expression. The container is
 * a `Float64Array` so that finite extreme tails (p ~ 1e-300) stay
 * distinguishable and no per-gene wrapper object survives the call.
 *
 * A group that held fewer cells with a measured value than the test needs
 * produces no p-value for that gene. Those slots are `NaN` on the way in and
 * stay `NaN` on the way out: an untested gene is not a gene with p = 1, it is
 * not in the family, and it must not inflate `m`. `testedCount` is exactly the
 * denominator the correction used and `untestableCount` is the remainder, so
 * the reported FDR can be reconstructed from what the panel shows.
 *
 * @param {number[]|Float64Array} pValues
 * @returns {{ adjustedPValues: Float64Array, testedCount: number, untestableCount: number }}
 */
export function benjaminiHochbergAdjusted(pValues) {
  requireNumericArrayLike(pValues, 'Benjamini-Hochberg p-values');

  const total = pValues.length;
  const adjustedPValues = new Float64Array(total);
  adjustedPValues.fill(NaN);
  const members = benjaminiHochbergFamily(pValues);

  const testedCount = members.family.length;
  benjaminiHochbergStepUp(members, (index, adjusted) => {
    adjustedPValues[index] = adjusted;
  });

  return {
    adjustedPValues,
    testedCount,
    untestableCount: total - testedCount
  };
}

/**
 * Bonferroni over the testable subset: `min(1, p × m)`, `m` the number of
 * finite p-values (an untested gene, NaN, is not in the family and stays
 * NaN). Same shape as {@link benjaminiHochbergAdjusted}.
 *
 * @param {ArrayLike<number>} pValues
 * @returns {{ adjustedPValues: Float64Array, testedCount: number, untestableCount: number }}
 */
export function bonferroniAdjusted(pValues) {
  requireNumericArrayLike(pValues, 'Bonferroni p-values');
  const total = pValues.length;
  let testedCount = 0;
  for (let i = 0; i < total; i++) {
    if (Number.isFinite(pValues[i])) testedCount++;
  }
  const adjustedPValues = new Float64Array(total);
  for (let i = 0; i < total; i++) {
    const p = pValues[i];
    adjustedPValues[i] = Number.isFinite(p) ? Math.min(1, p * testedCount) : NaN;
  }
  return { adjustedPValues, testedCount, untestableCount: total - testedCount };
}

/**
 * Holm over the testable subset, as R's `p.adjust(method = "holm")`: the
 * smallest p-value times the number of tests, the next times one fewer, and
 * none below the one before it. Same shape as {@link benjaminiHochbergAdjusted}.
 *
 * @param {ArrayLike<number>} pValues
 * @returns {{ adjustedPValues: Float64Array, testedCount: number, untestableCount: number }}
 */
export function holmAdjusted(pValues) {
  requireNumericArrayLike(pValues, 'Holm p-values');
  const tested = [...pValues.keys()].filter(index => Number.isFinite(pValues[index])).sort((a, b) => pValues[a] - pValues[b] || a - b);
  const adjustedPValues = new Float64Array(pValues.length).fill(NaN);
  let least = 0;
  tested.forEach((index, rank) => {
    requireProbability(pValues[index], `Holm p-value ${index + 1}`);
    least = Math.min(1, Math.max(least, pValues[index] * (tested.length - rank)));
    adjustedPValues[index] = least;
  });
  return { adjustedPValues, testedCount: tested.length, untestableCount: pValues.length - tested.length };
}
