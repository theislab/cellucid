/**
 * @fileoverview The arithmetic of a cell's gene score, one value at a time,
 * the same wherever the values come from (a gene column, a block of a
 * pass) and whoever adds them.
 *
 * A score is made of the values of its genes in one cell, added in an order
 * the recipe fixes (a set's genes in the set's order, a module score's
 * controls in var order), never in the order they were read:
 *
 * - **mean** (`addMeanValue`, `finishMean`): each finite value added into a
 *   single-precision sum, rounded at every addition; the sum divided by the
 *   count of finite values and rounded to float32 (NaN with none). An absent
 *   entry is a zero and adds nothing; a value that is not finite is counted
 *   missing.
 * - **affine mean** (`addAffineValue`, `finishAffine`): each value taken as
 *   `v × scale + offset` (the mean z-score: `scale = 1/σ`, `offset = −μ/σ`;
 *   a module score's means: scale 1, offset 0), the products added in double
 *   precision and the offsets of every gene once (`offsetSum`), the offsets
 *   of the genes a cell has no finite value of taken back; divided by the
 *   count of finite values and rounded to float32.
 * - **module** (`moduleScore`): the set's affine mean less the controls',
 *   each rounded to float32 first; the set's alone with no control.
 * - **median**: of a cell's finite values, an absent entry a zero
 *   (`../order-stats.js` `medianInPlace`): an order statistic, the same in
 *   any order.
 *
 * Every function writes into arrays its caller owns and makes nothing, so a
 * program's unit calls them (`../programs/gene-score.js`).
 *
 * @module numerics/scores/cell-scores
 */

/**
 * Add one gene's value of the cell at `at` to its mean: into the
 * single-precision sum when finite, else counted missing.
 *
 * @param {Float32Array} sums
 * @param {Uint32Array} missing
 * @param {number} at
 * @param {number} value
 */
export function addMeanValue(sums, missing, at, value) {
  if (Number.isFinite(value)) sums[at] += value;
  else missing[at]++;
}

/**
 * The mean of the cell at `at` once all `genes` genes were added: NaN when
 * none had a finite value.
 *
 * @param {Float32Array} sums
 * @param {Uint32Array} missing
 * @param {number} at
 * @param {number} genes
 * @returns {number}
 */
export function finishMean(sums, missing, at, genes) {
  return meanOf(sums[at], genes - missing[at]);
}

/**
 * A mean from its single-precision sum and its count of finite values.
 *
 * @param {number} sum
 * @param {number} count
 * @returns {number}
 */
function meanOf(sum, count) {
  return count === 0 ? NaN : Math.fround(sum / count);
}

/**
 * Add one gene's value of the cell at `at`, taken as `value × scale +
 * offset`: its product into the double-precision sum when finite, else
 * counted missing with its offset (which `finishAffine` takes back).
 *
 * @param {Float64Array} scaled
 * @param {Uint32Array} missing
 * @param {Float64Array} missingOffset
 * @param {number} at
 * @param {number} value
 * @param {number} scale
 * @param {number} offset
 */
export function addAffineValue(scaled, missing, missingOffset, at, value, scale, offset) {
  if (Number.isFinite(value)) {
    scaled[at] += value * scale;
  } else {
    missing[at]++;
    missingOffset[at] += offset;
  }
}

/**
 * The affine mean of the cell at `at` once all `genes` genes were added,
 * `offsetSum` their offsets summed in the genes' order: NaN when none had a
 * finite value.
 *
 * @param {Float64Array} scaled
 * @param {Uint32Array} missing
 * @param {Float64Array} missingOffset
 * @param {number} at
 * @param {number} genes
 * @param {number} offsetSum
 * @returns {number}
 */
export function finishAffine(scaled, missing, missingOffset, at, genes, offsetSum) {
  return affineMeanOf(scaled[at], offsetSum, missingOffset[at], genes - missing[at]);
}

/**
 * An affine mean from its double-precision sum of products, the offsets of
 * every gene and of the genes without a finite value, and the count of
 * finite values.
 *
 * @param {number} scaled
 * @param {number} offsetSum
 * @param {number} missingOffset
 * @param {number} count
 * @returns {number}
 */
export function affineMeanOf(scaled, offsetSum, missingOffset, count) {
  // The single-precision sum of the cell is zero here: its products are in `scaled`.
  return count === 0 ? NaN : Math.fround((0 + scaled + offsetSum - missingOffset) / count);
}

/**
 * A module score: the set's mean less the controls', each a float32 mean;
 * the set's alone when the set has no control.
 *
 * @param {number} own - The set's float32 mean
 * @param {number} control - The controls' float32 mean
 * @param {number} controls - How many controls the set has
 * @returns {number}
 */
export function moduleScore(own, control, controls) {
  return controls === 0 ? own : Math.fround(own - control);
}
