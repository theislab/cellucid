/**
 * @fileoverview The Benjamini-Hochberg step-up: p-values of one family
 * adjusted so that those under a level are a set with that false discovery
 * rate. Once for the analyses' families of genes
 * (`app/analysis/stats/statistical-tests.js`) and for a kernel's family of a
 * row (`programs/ulm.js`): arrays the caller hands, nothing made.
 *
 * @module numerics/multiple-testing
 */

/**
 * The adjusted p-values of a family in ascending order, each at its rank.
 *
 * The least so far is carried unclamped and only what is written is clamped
 * to 1, so a saturated large rank never drags a smaller rank up: the values
 * of R's `p.adjust(method = "BH")`, ties included (equal p-values have one
 * adjusted value, because `p · m / k` falls as `k` grows).
 *
 * @param {ArrayLike<number>} ascending - The family's p-values in [0, 1], ascending, from element 0
 * @param {number} m - How many there are
 * @param {Float64Array} adjusted - Receives them; `ascending` itself, to write over it
 */
export function benjaminiHochbergAscending(ascending, m, adjusted) {
  let least = Infinity;
  for (let rank = m - 1; rank >= 0; rank--) {
    // The largest is its own: p · m / m is not p in every double.
    const raw = rank === m - 1 ? ascending[rank] : ascending[rank] * m / (rank + 1);
    if (raw < least) least = raw;
    adjusted[rank] = Math.min(least, 1);
  }
}
