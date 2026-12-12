/**
 * @fileoverview A cell's Gaussian precision at a perplexity: the search two
 * programs share, t-SNE's affinities (`programs/neighbor-weights.js`, its
 * `perplexity` kernel) and the local inverse Simpson index
 * (`programs/lisi.js`).
 *
 * A cell's neighbours, at costs `c_j`, are weighed `p_j = exp(−β c_j) /
 * Σ exp(−β c_k)`, and the search finds the precision `β` at which the
 * entropy of `p` (natural log) is `log(perplexity)`. The entropy falls as
 * `β` rises, so a bracket the steps have made always holds the answer. Each
 * caller says what a cost is: t-SNE weighs the squared distance (`exp(−β
 * d²)`, van der Maaten & Hinton 2008), the LISI the plain one (`exp(−β d)`,
 * Korsunsky et al. 2019's harmony), and handing the squaring search `√d`
 * would weigh the plain distance alike: one search, the cost its argument.
 *
 * How it steps is a row of `PERPLEXITY_SEARCHES`, each a reference's own:
 *
 * - **`openTSNE`** (openTSNE's Gaussian perplexity search, BSD-3-Clause; no
 *   code of it is used): from `β = 1` at most 200 evaluations of the
 *   entropy, ending at the first within 1e-8 of the target. Each step takes
 *   Newton's step on the entropy, whose slope in `β` is `−Var(x)/β` (`x = β
 *   c` under `p`), where it lands inside the bracket, and else the
 *   bisection's step; Newton's steps reach the answer in a quarter of the
 *   bisection's (developer doc 40, t-SNE).
 * - **`harmony`** (harmony's LISI as scib's `compute_simpson` computes it,
 *   MIT; harmonypy, GPL, only run as a black box to compare): from `β = 1`
 *   at most 51 evaluations (the first and 50 more), ending at the first
 *   within 1e-5 of the target, by the bisection's step alone.
 *
 * The bisection's step: `β` doubled while the entropy is over the target and
 * no `β` under it has been seen, halved while under it and none over it has
 * been, and otherwise moved to the middle of it and the nearer end of the
 * bracket. `p` is that of the last `β` evaluated.
 *
 * The exponent is taken past the nearest neighbour's cost, `exp(−β (c −
 * c₀))`, which divides out of every `p` and keeps the nearest at 1 where
 * `exp(−β c)` would underflow to a sum of 0; the entropy is the same
 * function of `β` either way. A cell whose neighbours are all at one cost
 * has `p = 1 / count` at any `β` and takes no step. A cell whose entropy
 * cannot reach the target runs its steps out, and is told by the side it
 * ended on: below the target at every `β` (a perplexity at or above the
 * neighbours its row holds, `β` going to 0, `p` as near uniform as it makes
 * it), or above it at every `β` (more neighbours tied at the nearest cost
 * than the perplexity, or a perplexity under 1, `β` going to ∞, `p` as
 * concentrated on the nearest as it makes it).
 *
 * The functions make nothing (a program's unit calls them: engine rule 9):
 * a row is read in place, and what a search finds beside its `β` is left in
 * a `found` of `PERPLEXITY_FOUND_LENGTH` float64 values the caller hands.
 *
 * @module numerics/perplexity
 */

import { expOfNonPositive, log } from './det-math.js';

/**
 * The searches, by the reference each follows (the module overview):
 * `steps` evaluations of a cell's entropy at most, ending at the first
 * within `tolerance` of `log(perplexity)`, and whether a step is Newton's
 * where it lands inside the bracket (`newton`) or always the bisection's. A
 * method records the search's `steps` and `tolerance` in its recipe.
 */
export const PERPLEXITY_SEARCHES = Object.freeze({
  openTSNE: Object.freeze({ steps: 200, tolerance: 1e-8, newton: true }),
  harmony: Object.freeze({ steps: 51, tolerance: 1e-5, newton: false }),
});

/**
 * Where `perplexityPrecision` leaves what it found beside `β`, in the
 * `found` it is handed: the sum of the row's `exp(−β (c − c₀))` at that `β`
 * (what each weight is divided by), the nearest cost `c₀`, the entropy of
 * `p` there, the evaluations taken, and the side a cell that missed the
 * target ended on (`PERPLEXITY_SIDE`).
 */
export const PERPLEXITY_FOUND = Object.freeze({ sum: 0, nearest: 1, entropy: 2, steps: 3, side: 4 });

/** The float64 values a `found` holds. */
export const PERPLEXITY_FOUND_LENGTH = 5;

/**
 * The side a search ended on: within the tolerance, or with no step to take
 * (`reached`); its evaluations run out under the target's entropy (`below`)
 * or over it (`above`).
 */
export const PERPLEXITY_SIDE = Object.freeze({ reached: 0, below: -1, above: 1 });

/** Entry `e` of a row's values as the search's cost: the value, or its square (an exact product in float64 of a float32). */
const costOf = (values, e, squared) => (squared ? values[e] * values[e] : values[e]);

/**
 * The precision `β` of the row of entries `[first, end)` of `values` at the
 * target entropy `target` (`log(perplexity)`), by `search` (a row of
 * `PERPLEXITY_SEARCHES`): the costs are the values themselves, or with
 * `squared` their squares. The row holds one entry or more, each finite and
 * not negative. Leaves the sum, the nearest cost, the entropy, the steps and
 * the side in `found` (`PERPLEXITY_FOUND`); a neighbour's weight is then
 * `exp(−β (c − nearest)) / sum`.
 *
 * @param {Float32Array|Float64Array} values
 * @param {number} first
 * @param {number} end
 * @param {boolean} squared
 * @param {number} target
 * @param {{steps: number, tolerance: number, newton: boolean}} search
 * @param {Float64Array} found
 * @returns {number} β
 */
export function perplexityPrecision(values, first, end, squared, target, search, found) {
  let nearest = Infinity;
  let farthest = 0;
  for (let e = first; e < end; e++) {
    const cost = costOf(values, e, squared);
    if (cost < nearest) nearest = cost;
    if (cost > farthest) farthest = cost;
  }
  found[PERPLEXITY_FOUND.nearest] = nearest;
  found[PERPLEXITY_FOUND.side] = PERPLEXITY_SIDE.reached;
  let beta = 1;
  // Neighbours all at one cost are weighed alike at any precision: each `exp(−β · 0)` is 1.
  if (!(farthest > nearest)) {
    found[PERPLEXITY_FOUND.sum] = end - first;
    found[PERPLEXITY_FOUND.entropy] = log(end - first);
    found[PERPLEXITY_FOUND.steps] = 0;
    return beta;
  }
  const { steps: most, tolerance, newton: takesNewton } = search;
  let low = 0;
  let high = Infinity;
  for (let step = 1; ; step++) {
    let sum = 0;
    let spread = 0;
    let square = 0;
    for (let e = first; e < end; e++) {
      const x = beta * (costOf(values, e, squared) - nearest);
      const w = expOfNonPositive(-x);
      sum += w;
      spread += x * w;
      square += x * x * w;
    }
    const mean = spread / sum;
    const entropy = log(sum) + mean;
    const gap = entropy - target;
    const reached = Math.abs(gap) <= tolerance;
    if (reached || step === most) {
      found[PERPLEXITY_FOUND.sum] = sum;
      found[PERPLEXITY_FOUND.entropy] = entropy;
      found[PERPLEXITY_FOUND.steps] = step;
      if (!reached) found[PERPLEXITY_FOUND.side] = gap < 0 ? PERPLEXITY_SIDE.below : PERPLEXITY_SIDE.above;
      return beta;
    }
    if (gap > 0) low = beta;
    else high = beta;
    // Newton's step on the entropy, whose slope in β is −Var(x)/β (x = β(c − c₀) under p), where it lands inside the
    // bracket; else the bracket's own step.
    const stepped = takesNewton ? beta + (gap * beta) / (square / sum - mean * mean) : NaN;
    if (stepped > low && stepped < high) beta = stepped;
    else if (gap > 0) beta = high === Infinity ? 2 * beta : (beta + high) / 2;
    else beta = (beta + low) / 2;
  }
}

/** Swap entries `left` and `right` of a row's columns and values. */
function swapEntries(column, values, left, right) {
  const j = column[left];
  column[left] = column[right];
  column[right] = j;
  const value = values[left];
  values[left] = values[right];
  values[right] = value;
}

/**
 * The entries `[first, first + count)` of `column`, with their values, put
 * in ascending column order: a heap sort, in place, so a row of any length
 * needs nothing beside it. A row that ascends already is left as it is. The
 * columns of a row are distinct. Both callers read a row this way before
 * they search it, so a cell's weights are computed in one order, its
 * neighbours', whatever order the row was stored in (a run's rows nearest
 * first, a stored graph's as stored).
 *
 * @param {Int32Array} column
 * @param {Float32Array} values
 * @param {number} first
 * @param {number} count
 */
export function sortByColumn(column, values, first, count) {
  let ascends = true;
  for (let at = first + 1; ascends && at < first + count; at++) ascends = column[at - 1] < column[at];
  if (ascends) return;
  for (let root = (count >> 1) - 1; root >= 0; root--) siftDown(column, values, first, root, count);
  for (let last = count - 1; last > 0; last--) {
    swapEntries(column, values, first, first + last);
    siftDown(column, values, first, 0, last);
  }
}

/** The heap of `sortByColumn` below `root`, of `size` entries from `first`, made a heap again. */
function siftDown(column, values, first, root, size) {
  for (;;) {
    let child = 2 * root + 1;
    if (child >= size) return;
    if (child + 1 < size && column[first + child + 1] > column[first + child]) child++;
    if (column[first + root] > column[first + child]) return;
    swapEntries(column, values, first + root, first + child);
    root = child;
  }
}
