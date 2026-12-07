/**
 * @fileoverview The assignment of largest total weight between the rows and
 * the columns of a matrix, each row to one column at most and each column
 * to one row at most (Kuhn 1955, Munkres 1957): which category of one
 * labeling stands for which of another, so that the cells the matched pairs
 * hold are as many as they can be (`programs/label-agreement.js`).
 *
 * The method is the Hungarian algorithm in its shortest-augmenting-path
 * form with potentials (Jonker & Volgenant 1987; the form Crouse 2016
 * describes and scipy's `linear_sum_assignment` uses): each row of the
 * smaller side is added in turn, by the shortest path of reduced costs
 * from it to a free column, the potentials kept feasible. O(n²·m) for `n`
 * rows of the smaller side and `m` of the larger.
 *
 * Made for one answer in every engine: only `+ −` and comparisons, rows
 * added in ascending order, columns scanned in ascending order, and a
 * column taken only where its reduced cost is strictly smaller than the
 * best so far, so among optimal assignments the one found is the data's
 * alone and ties go to the smaller index. For whole-number weights (cells
 * counted) every potential is a whole number, so the arithmetic is exact
 * while the weights' sum is below 2⁵³, and the assignment found is optimal.
 *
 * Everything lies in one work the caller hands (`assignmentWorkLength`),
 * so an assignment makes nothing and a unit of a program solves one in its
 * scratch.
 *
 * @module numerics/linalg/assignment
 */

/**
 * The values the work of an assignment of a `rows × cols` matrix takes: the
 * potentials of the smaller side's `n` rows and of the larger side's `m`
 * (each with a slot 0 for the path's start), and, for each of the larger
 * side's, the row it holds, the step before it on the path, its least
 * reduced cost and whether the path has reached it.
 *
 * @param {number} rows
 * @param {number} cols
 * @returns {number}
 */
export function assignmentWorkLength(rows, cols) {
  const n = Math.min(rows, cols);
  const m = Math.max(rows, cols);
  return n + 1 + 5 * (m + 1);
}

/**
 * The assignment of largest total weight of the `rows × cols` matrix
 * `weights` (row-major): `matchOfRow[r]` the column row `r` is assigned, or
 * −1 for a row left out (there are more rows than columns). Every row of the
 * smaller side is assigned, whatever its weights; a caller that counts a
 * pair of weight 0 as no match says so itself.
 *
 * @param {ArrayLike<number>} weights - `rows × cols`, row-major
 * @param {number} rows
 * @param {number} cols
 * @param {Int32Array} matchOfRow - At least `rows`
 * @param {Float64Array} work - At least `assignmentWorkLength(rows, cols)`
 * @returns {number} The total weight of the pairs assigned, summed by ascending column of the larger side
 */
export function largestAssignment(weights, rows, cols, matchOfRow, work) {
  for (let row = 0; row < rows; row++) matchOfRow[row] = -1;
  if (rows === 0 || cols === 0) return 0;
  // The path runs from the smaller side: the rows, or the columns with the matrix read transposed.
  const byRows = rows <= cols;
  const n = byRows ? rows : cols;
  const m = byRows ? cols : rows;
  const u = 0;
  const v = n + 1;
  const held = v + m + 1;
  const way = held + m + 1;
  const least = way + m + 1;
  const reached = least + m + 1;
  work.fill(0, 0, reached + m + 1);
  for (let i = 1; i <= n; i++) {
    // Slot 0 of the larger side is the path's start, holding the row being added.
    work[held] = i;
    let j0 = 0;
    for (let j = 0; j <= m; j++) {
      work[least + j] = Infinity;
      work[reached + j] = 0;
    }
    do {
      work[reached + j0] = 1;
      const i0 = work[held + j0] | 0;
      let delta = Infinity;
      let j1 = 0;
      for (let j = 1; j <= m; j++) {
        if (work[reached + j] !== 0) continue;
        // The cost of a pair is its weight negated: the least cost is the largest weight.
        const weight = byRows ? weights[(i0 - 1) * cols + (j - 1)] : weights[(j - 1) * cols + (i0 - 1)];
        const reduced = -weight - work[u + i0] - work[v + j];
        if (reduced < work[least + j]) {
          work[least + j] = reduced;
          work[way + j] = j0;
        }
        if (work[least + j] < delta) {
          delta = work[least + j];
          j1 = j;
        }
      }
      for (let j = 0; j <= m; j++) {
        if (work[reached + j] !== 0) {
          work[u + (work[held + j] | 0)] += delta;
          work[v + j] -= delta;
        } else {
          work[least + j] -= delta;
        }
      }
      j0 = j1;
    } while (work[held + j0] !== 0);
    // Along the path back to its start, each column takes the row the step before it held.
    do {
      const j1 = work[way + j0] | 0;
      work[held + j0] = work[held + j1];
      j0 = j1;
    } while (j0 !== 0);
  }
  let total = 0;
  for (let j = 1; j <= m; j++) {
    const i = work[held + j] | 0;
    if (i === 0) continue;
    const row = byRows ? i - 1 : j - 1;
    const col = byRows ? j - 1 : i - 1;
    matchOfRow[row] = col;
    total += weights[row * cols + col];
  }
  return total;
}
