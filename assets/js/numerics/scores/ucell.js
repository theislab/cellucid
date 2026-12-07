/**
 * @fileoverview UCell scores (Andreatta & Carmona 2021) of a cell from its
 * set genes' values and one pass over every gene.
 *
 * In each cell every gene is ranked by its value, highest first, ties given
 * their average rank (`rank = greater + (equal + 1) / 2`, `equal` counting
 * the gene itself). As the UCell package scores (`u_stat`, R/HelperFunctions.R,
 * Bioconductor UCell 2.x), `maxRank` is at most the dataset's genes, a set
 * gene ranked at or past it counts as `maxRank`, and a set of S genes scores
 * `1 − (Σ rank − S(S+1)/2) / (S · maxRank − S(S+1)/2)`: 1 when its genes are
 * the cell's top S, 0 when none is within `maxRank`. (The 2021 paper's form,
 * `maxRank + 1` over `S · maxRank`, gave a cell with no set gene in range
 * (S − 1) / (2 · maxRank) instead of 0.) A set gene without a value (NaN)
 * leaves the cell unscored.
 *
 * A cell holds its set genes' values sorted (`ucellSortCell`) and two
 * difference arrays over the S + 1 gaps between them. Every gene's stored
 * entry in the cell then costs one binary search (`ucellAddEntry`): an entry
 * `v` with `a` set values below it and `b` at or below it is greater than the
 * set values `0 … a−1` and equal to `a … b−1`. Genes not stored in a cell
 * are zeros, added in one step at the end (`ucellCellScore`). A rank sum is
 * a sum of halves far below 2^53, exact in any order.
 *
 * The functions work in arrays their caller holds and make nothing (a
 * program's unit calls them, `../programs/gene-score.js`).
 *
 * @module numerics/scores/ucell
 */

import { orderByKey } from '../order-stats.js';

/**
 * Whether a set of `size` genes has room within `maxRank` (`S · maxRank −
 * S(S+1)/2` positive): the rank cap must exceed half of one more than the
 * set's genes.
 *
 * @param {number} rankCap - `min(maxRank, genes)`
 * @param {number} size
 * @returns {boolean}
 */
export const ucellRankFits = (rankCap, size) => rankCap > (size + 1) / 2;

/**
 * Sort one cell's set values: `sorted[to + k]` the k-th smallest of
 * `values[from … from + S)` (a value that is not a number after every
 * number, equal values by their set slot), `slotOf[to + s]` where set slot
 * `s` landed.
 *
 * @param {ArrayLike<number>} values - The cell's set values at `from`, by slot
 * @param {number} from
 * @param {number} S
 * @param {Int32Array} order - Scratch, at least `S` long
 * @param {Float32Array} sorted
 * @param {Int32Array|Uint16Array} slotOf
 * @param {number} to - Where the cell's sorted values and slots start
 */
export function ucellSortCell(values, from, S, order, sorted, slotOf, to) {
  for (let s = 0; s < S; s++) order[s] = from + s;
  orderByKey(order, 0, S, values);
  for (let k = 0; k < S; k++) {
    sorted[to + k] = values[order[k]];
    slotOf[to + order[k] - from] = k;
  }
}

/** How many of the S ascending values at `base` are below `v` (`strict`) or at most `v`. */
function bound(sorted, base, S, v, strict) {
  let lo = 0;
  let hi = S;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const u = sorted[base + mid];
    if (strict ? u < v : u <= v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Count one stored entry `v` of the cell whose sorted set values are at
 * `base` and whose difference arrays start at `row` (S + 1 a cell). The
 * caller counts the entry as stored; a value that is not finite counts no
 * rank.
 *
 * @param {Float32Array} sorted
 * @param {number} base
 * @param {number} S
 * @param {number} v
 * @param {Int32Array} greaterDiff
 * @param {Int32Array} equalDiff
 * @param {number} row
 */
export function ucellAddEntry(sorted, base, S, v, greaterDiff, equalDiff, row) {
  if (!Number.isFinite(v)) return;
  const a = bound(sorted, base, S, v, true);
  const b = a === S || sorted[base + a] !== v ? a : bound(sorted, base, S, v, false);
  if (a > 0) {
    greaterDiff[row]++;
    greaterDiff[row + a]--;
  }
  if (b > a) {
    equalDiff[row + a]++;
    equalDiff[row + b]--;
  }
}

/**
 * The ranks of one cell's sorted set values, once every gene's entries were
 * counted: `greater[k]`, `equal[k]` of the k-th smallest, the genes not
 * stored in the cell counted as zeros.
 *
 * @param {Float32Array} sorted
 * @param {number} base
 * @param {number} S
 * @param {Int32Array} greaterDiff
 * @param {Int32Array} equalDiff
 * @param {number} row
 * @param {number} zeros - Genes not stored in the cell
 * @param {Float64Array} greater - Scratch, at least `S` long
 * @param {Float64Array} equal - Scratch, at least `S` long
 */
export function ucellCellRanks(sorted, base, S, greaterDiff, equalDiff, row, zeros, greater, equal) {
  const a0 = bound(sorted, base, S, 0, true);
  const b0 = bound(sorted, base, S, 0, false);
  let runningGreater = 0;
  let runningEqual = 0;
  for (let k = 0; k < S; k++) {
    runningGreater += greaterDiff[row + k] + (k < a0 ? zeros : 0);
    runningEqual += equalDiff[row + k];
    greater[k] = runningGreater;
    equal[k] = runningEqual + (k >= a0 && k < b0 ? zeros : 0);
  }
}

/**
 * One set's UCell score in a cell whose ranks `ucellCellRanks` gave: NaN
 * when a member has no value.
 *
 * @param {ArrayLike<number>} members - The set's slots (indices into the cell's set values)
 * @param {number} from - The set's first member in `members`
 * @param {number} to - Past its last
 * @param {Float32Array} sorted
 * @param {number} base
 * @param {Int32Array|Uint16Array} slotOf
 * @param {Float64Array} greater
 * @param {Float64Array} equal
 * @param {number} maxRank - The rank cap, at most the genes
 * @returns {number}
 */
export function ucellSetScore(members, from, to, sorted, base, slotOf, greater, equal, maxRank) {
  let rankSum = 0;
  for (let m = from; m < to; m++) {
    const k = slotOf[base + members[m]];
    if (!Number.isFinite(sorted[base + k])) return NaN;
    const rank = greater[k] + (equal[k] + 1) / 2;
    rankSum += rank >= maxRank ? maxRank : rank;
  }
  const size = to - from;
  const fewest = (size * (size + 1)) / 2;
  return 1 - (rankSum - fewest) / (size * maxRank - fewest);
}
