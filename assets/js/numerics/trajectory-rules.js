/**
 * @fileoverview The rules of a trajectory that are decisions, not sums:
 * which diffusion component a root is found on, which end of a category is
 * its earliest cell, and how much a diffusion component weighs in a
 * pseudotime. Pure functions of a few numbers, which the programs that find
 * a root and a pseudotime read (`programs/root-of-category.js`,
 * `programs/diffusion-pseudotime.js`), so each rule is said once.
 *
 * **The earliest cell of a category** (the cell scanpy's tutorials
 * pick by hand with `np.argmin` or `np.argmax` of the first diffusion
 * component inside it): on the first diffusion component,
 * the end of the category facing away from the other cells of its
 * connected part. With `m_C` the mean of the component over the category's
 * cells and `m_R` over the part's other cells, the earliest cell is the
 * category's cell of smallest value when `m_C ≤ m_R`, else of largest; when
 * every cell of the part is in the category, the end farther from the
 * category's median. The rule reads no sign: an eigenvector's sign is a
 * convention of its solver, and negating the component picks the same
 * cell (but where the two means, or the two ends' distances from the
 * median, are exactly equal).
 *
 * Pure: importable in Node, a worker and the page.
 *
 * @module numerics/trajectory-rules
 */

/**
 * How near 1 an eigenvalue is a connected part's own (its stationary
 * component, which is the same diffusion distance from every cell of the
 * part): scanpy hands its eigenvalues back in float32, whose 1 is told
 * apart from the first diffusion eigenvalue of a real graph at this width.
 */
const STATIONARY_TOLERANCE = 1e-6;

/**
 * The eigenvalue from which scanpy's diffusion pseudotime adds a component
 * unscaled (`_get_dpt_row`: "account for float32 precision"); below it a
 * component is scaled by `λ / (1 − λ)`. Kept for the same pseudotime.
 */
export const UNSCALED_FROM = 0.9994;

/**
 * Whether an eigenvalue is a diffusion component's: a number, not a
 * connected part's own 1.
 *
 * @param {number} value
 * @returns {boolean}
 */
export function isDiffusionEigenvalue(value) {
  return value - value === 0 && Math.abs(value - 1) > STATIONARY_TOLERANCE;
}

/**
 * Whether the earliest cell of a category is its cell of smallest value on
 * the component (module overview). The means are sums over counts, as
 * numpy's `mean` is; the median is the category's, used only when the
 * part holds no other cell.
 *
 * @param {number} categorySum - The component summed over the category's cells of the part
 * @param {number} categoryCount - Those cells (at least one)
 * @param {number} restSum - Summed over the part's other cells
 * @param {number} restCount - Those cells
 * @param {number} smallest - The category's smallest value
 * @param {number} largest - Its largest
 * @param {number} median - Its median (read only when `restCount` is 0)
 * @returns {boolean}
 */
export function earliestIsSmallest(categorySum, categoryCount, restSum, restCount, smallest, largest, median) {
  if (restCount > 0) return categorySum / categoryCount <= restSum / restCount;
  return median - smallest >= largest - median;
}
