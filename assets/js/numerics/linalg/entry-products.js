/**
 * @fileoverview The inner loop of a sparse matrix times a block: an entry `x`
 * adds `x` times one row of `from` to one row of `to`, `width` columns each.
 *
 * Taken one entry at a time, half of a turn of the loop is spent on counting
 * it and on reading and writing the sums. So a kernel lets entries wait and
 * adds them four at a time, in the entries' order:
 *
 * - `gatherFour`: four rows into one row (an answer that sums many entries);
 * - `scatterFour`: four rows each into a row of its own (entries that all
 *   read one row, or one row a group);
 * - `addOne`: one entry, for the fewer than four left at the end.
 *
 * Every sum takes the same terms in the same order as one entry at a time, so
 * it is the same bits. Two entries of a call may share their row of `to` in
 * `scatterFour`: each statement reads what the one before it wrote.
 *
 * The caller keeps the three that wait in numbers of its own, the oldest
 * first; nothing here makes an array.
 *
 * @module numerics/linalg/entry-products
 */

/** `to[t …] += x·from[f …]` over `width` columns. */
export function addOne(to, from, width, x, t, f) {
  for (let j = 0; j < width; j++) to[t + j] += x * from[f + j];
}

/** `to[t …] += x0·from[f0 …] + … + x3·from[f3 …]`, the terms added one after another from the left. */
export function gatherFour(to, from, width, t, x0, f0, x1, f1, x2, f2, x3, f3) {
  for (let j = 0; j < width; j++) to[t + j] = to[t + j] + x0 * from[f0 + j] + x1 * from[f1 + j] + x2 * from[f2 + j] + x3 * from[f3 + j];
}

/** `to[tᵢ …] += xᵢ·from[fᵢ …]` for each of the four, in order. */
export function scatterFour(to, from, width, x0, t0, f0, x1, t1, f1, x2, t2, f2, x3, t3, f3) {
  for (let j = 0; j < width; j++) {
    to[t0 + j] += x0 * from[f0 + j];
    to[t1 + j] += x1 * from[f1 + j];
    to[t2 + j] += x2 * from[f2 + j];
    to[t3 + j] += x3 * from[f3 + j];
  }
}
