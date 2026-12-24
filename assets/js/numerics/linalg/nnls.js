/**
 * @fileoverview Least squares with no coefficient below 0, solved exactly:
 * the `x ≥ 0` of the least `‖A·x − y‖²`, from the normal equations' matrix
 * `G = Aᵀ·A` and `b = Aᵀ·y`, by the active set of Lawson and Hanson (1974)
 * in the form of Bro and de Jong (1997), which needs neither `A` nor `y`.
 *
 * A coefficient enters the set of those above 0 one at a time, the one
 * whose slope is steepest (equal slopes: the first); the set's own least
 * squares are solved by a Cholesky factor, and a coefficient it would take
 * below 0 leaves at 0 on the way there. It ends where no slope is left, so
 * the answer is the least squares' own, not one an iteration stopped near.
 * A column that is a combination of those already in the set brings
 * nothing and stays at 0.
 *
 * The matrix is small (a program's a side). Nothing is made: the caller
 * hands the room (`nnlsWorkLength`), so a unit of a program may solve a
 * million of them. The arithmetic is `+ − × ÷` and `Math.sqrt`: the same
 * bits everywhere.
 *
 * @module numerics/linalg/nnls
 */

/** A slope counts as none under this share of the largest `|b|`: what rounding leaves of one at the answer. */
const SLOPE_LEAST = 1e-12;

/** A column is a combination of the set's where its own part is under this share of its length squared. */
const PIVOT_LEAST = 1e-12;

/** Times the columns, the most steps a solve takes: exact arithmetic ends in far fewer, and rounding could turn between two equal sets. */
const STEPS = 12;

/** The float64 room a solve of `n` coefficients needs: the factor, two vectors, the slopes, the set and what stands outside it. */
export const nnlsWorkLength = n => n * n + 5 * n;

/**
 * Extend the factor by the set's member `m` (column `j`): `L·Lᵀ` is then
 * the set's part of `G`. Answers false, leaving the factor as it was, where
 * the column is a combination of those before it.
 */
function addToFactor(G, g, n, work, set, m, j) {
  for (let r = 0; r < m; r++) {
    let sum = G[g + j * n + work[set + r]];
    for (let q = 0; q < r; q++) sum -= work[m * n + q] * work[r * n + q];
    work[m * n + r] = sum / work[r * n + r];
  }
  const own = G[g + j * n + j];
  let left = own;
  for (let q = 0; q < m; q++) left -= work[m * n + q] * work[m * n + q];
  if (!(left > own * PIVOT_LEAST)) return false;
  work[m * n + m] = Math.sqrt(left);
  return true;
}

/** Solve the set's own least squares into `work[out …]`, by its order. */
function solveSet(work, n, m, set, b, at, out) {
  for (let r = 0; r < m; r++) {
    let sum = b[at + work[set + r]];
    for (let q = 0; q < r; q++) sum -= work[r * n + q] * work[out + q];
    work[out + r] = sum / work[r * n + r];
  }
  for (let r = m - 1; r >= 0; r--) {
    let sum = work[out + r];
    for (let q = r + 1; q < m; q++) sum -= work[q * n + r] * work[out + q];
    work[out + r] = sum / work[r * n + r];
  }
}

/**
 * The least squares of one `y`: `x[to … to + n)` from `b[at … at + n)`.
 *
 * @param {ArrayLike<number>} G - `n × n`, symmetric, from `g`
 * @param {number} g
 * @param {number} n
 * @param {ArrayLike<number>} b
 * @param {number} at
 * @param {{[index: number]: number}} x - Where the coefficients go
 * @param {number} to
 * @param {Float64Array} work - `nnlsWorkLength(n)` or longer
 */
export function nnlsInto(G, g, n, b, at, x, to, work) {
  const set = n * n;
  const solved = set + n;
  const slope = solved + n;
  const value = slope + n;
  // 0 outside the set, 1 in it, 2 outside it for this set (a combination of its columns, or one that brings nothing).
  const place = value + n;
  let most = 0;
  for (let j = 0; j < n; j++) {
    work[value + j] = 0;
    work[place + j] = 0;
    work[slope + j] = b[at + j];
    most = Math.max(most, Math.abs(b[at + j]));
  }
  let m = 0;
  for (let step = 0; step < STEPS * n; step++) {
    let enters = -1;
    for (let j = 0; j < n; j++) {
      if (work[place + j] === 0 && work[slope + j] > most * SLOPE_LEAST && (enters < 0 || work[slope + j] > work[slope + enters])) enters = j;
    }
    if (enters < 0) break;
    if (!addToFactor(G, g, n, work, set, m, enters)) {
      work[place + enters] = 2;
      continue;
    }
    work[set + m] = enters;
    m++;
    solveSet(work, n, m, set, b, at, solved);
    if (!(work[solved + m - 1] > 0)) {
      // Its slope was rounding's: the set stands as it was.
      m--;
      work[place + enters] = 2;
      continue;
    }
    work[place + enters] = 1;
    // Go from the values held towards the set's own, and drop what reaches 0 first, until none would pass it.
    for (;;) {
      let share = 1;
      let first = -1;
      for (let r = 0; r < m; r++) {
        if (work[solved + r] > 0) continue;
        const held = work[value + work[set + r]];
        const reach = held / (held - work[solved + r]);
        if (first < 0 || reach < share) {
          share = reach;
          first = r;
        }
      }
      if (first < 0) break;
      let kept = 0;
      const members = m;
      m = 0;
      for (let r = 0; r < members; r++) {
        const j = work[set + r];
        const held = work[value + j] + share * (work[solved + r] - work[value + j]);
        if (r === first || !(held > 0) || !addToFactor(G, g, n, work, set, m, j)) {
          work[value + j] = 0;
          work[place + j] = 0;
          continue;
        }
        work[value + j] = held;
        work[set + kept] = j;
        kept++;
        m = kept;
      }
      solveSet(work, n, m, set, b, at, solved);
    }
    for (let r = 0; r < m; r++) work[value + work[set + r]] = work[solved + r];
    for (let j = 0; j < n; j++) {
      if (work[place + j] === 2) work[place + j] = 0;
      let left = b[at + j];
      for (let r = 0; r < m; r++) left -= G[g + j * n + work[set + r]] * work[value + work[set + r]];
      work[slope + j] = left;
    }
  }
  for (let j = 0; j < n; j++) x[to + j] = work[value + j];
}
