/**
 * @fileoverview propeller's test of the shares of cell types (Phipson et al.
 * 2022, Bioinformatics 38:4720): a linear model of each type's transformed
 * share over the samples, its residual variance moderated toward the one the
 * types share (limma's `lmFit`, then `eBayes(robust = TRUE)`, a type that
 * varies far more than the others left out of what they share), and the
 * moderated t of what is compared, or its F of several conditions.
 *
 * What is compared is the design's last columns (`sample-design.js`), so the
 * fields adjusted for, and the donor a pair shares, are terms like any other.
 *
 * A type whose samples taken for alike hold one share is not tested, and of
 * fewer than three that vary each is tested on its own
 * (`limma-robust.js` `testVaryingRows`).
 *
 * Of a number, the line of each type tested is the model's own too
 * (`ShareLine`): at the average of the other terms it passes through the
 * average share at the average number, whose errors do not depend on the
 * slope's, so the interval around it at any number is limma's of that contrast.
 *
 * Pure (importable in Node).
 *
 * @module analysis/stats/share-model
 */

import { LIMMA_ROW, limmaRowAt, limmaWorkLength } from '../../../numerics/linear-models/limma.js';
import { squeezeVarRobustMomentLength, squeezeVarRobustWorkLength, testVaryingRows } from '../../../numerics/linear-models/limma-robust.js';
import { ascendingOrderScratch } from '../../../numerics/numeric-order.js';
import { fQuantile } from '../../../numerics/special.js';

/** What an interval around a line leaves out: it holds the line in 95 of 100 studies. */
const OUTSIDE = 0.05;

/**
 * What the types' variances are moderated by.
 *
 * @typedef {Object} SharedVariance
 * @property {number} types - Those that share it: every type that varies, three at least
 * @property {number|null} priorDf - The degrees of freedom it is worth; null where infinite (the types vary alike, as far as chance tells)
 */

/**
 * @typedef {Object} ShareFit
 * @property {Uint8Array} varies - 1 for each type that varies, and is tested
 * @property {Float64Array} statistic - Each type's moderated t (one column tested) or F (several); NaN of one that does not
 *   vary, or whose samples leave nothing to judge by
 * @property {Float64Array} pValue
 * @property {Float64Array} coefficient - One column: how much the transformed share changes; several: NaN
 * @property {SharedVariance|null} shared - Null: fewer than three types vary, each judged by its own variance
 * @property {ShareLine|null} line - Of one column tested, what each type's line over the number is drawn from; null of several
 */

/**
 * The parts of each type's line, on the transformed shares (NaN of a type
 * without a test): its height at the average number of the samples it was
 * tested over and its slope, how much chance moves each, and how many of them
 * its 95% interval is wide to a side.
 *
 * @typedef {{height: Float64Array, slope: Float64Array, heightError: Float64Array, slopeError: Float64Array, reach: Float64Array}} ShareLine
 */

/**
 * @param {Object} input
 * @param {Float64Array} input.values - Types × samples, type-major: the transformed shares (NaN: not of this type's test)
 * @param {number} input.types
 * @param {number} input.samples
 * @param {Float64Array} input.matrix - Samples × columns, row-major
 * @param {number} input.columns
 * @param {number} input.tested - How many of the last columns are compared
 * @returns {ShareFit}
 */
export function fitShares({ values, types, samples, matrix, columns, tested }) {
  const { order, keys } = ascendingOrderScratch(types);
  const answer = { varies: new Uint8Array(types), statistic: new Float64Array(types), pValue: new Float64Array(types), coefficient: new Float64Array(types) };
  const work = new Float64Array(limmaWorkLength(types, samples, columns));
  const { varying, priorDf } = testVaryingRows(values, types, samples, matrix, columns, tested, answer, {
    work, taken: new Float64Array(types * samples), coefficients: tested > 1 ? new Float64Array(types * tested) : null,
    robust: new Float64Array(squeezeVarRobustWorkLength(types)), moment: new Float64Array(squeezeVarRobustMomentLength(types)),
    order: new Uint32Array(order), keys: new Uint32Array(keys)
  });
  return {
    ...answer, shared: priorDf > 0 ? { types: varying, priorDf: Number.isFinite(priorDf) ? priorDf : null } : null,
    line: tested > 1 ? null : linesOf({ values, types, samples }, answer.varies, varying, work)
  };
}

/**
 * The lines of the types tested, from what their fit left in `work`: limma's
 * rows of the `varying` ones alone, in the types' order.
 *
 * @param {{values: Float64Array, types: number, samples: number}} shares
 * @param {Uint8Array} varies
 * @param {number} varying
 * @param {Float64Array} work
 * @returns {ShareLine}
 */
function linesOf({ values, types, samples }, varies, varying, work) {
  const none = () => new Float64Array(types).fill(NaN);
  const line = { height: none(), slope: none(), heightError: none(), slopeError: none(), reach: none() };
  const [height, slope, unscaled, variance, degrees] = ['Amean', 'coefficient', 'stdevUnscaled', 's2Post', 'dfTotal'].map(row => limmaRowAt(LIMMA_ROW[row], varying));
  for (let type = 0, at = 0; type < types; type++) {
    if (varies[type] === 0) continue;
    let measured = 0;
    for (let k = type * samples; k < (type + 1) * samples; k++) if (Number.isFinite(values[k])) measured++;
    line.height[type] = work[height + at];
    line.slope[type] = work[slope + at];
    line.heightError[type] = Math.sqrt(work[variance + at] / measured);
    line.slopeError[type] = Math.sqrt(work[variance + at]) * work[unscaled + at];
    // The square of a t is an F of one column.
    line.reach[type] = Math.sqrt(fQuantile(OUTSIDE, 1, work[degrees + at], true));
    at++;
  }
  return line;
}
