/**
 * @fileoverview Harmony: a latent space corrected for batches, so that the
 * cells of one type lie together whatever batch they are of (Korsunsky et
 * al. 2019, doi 10.1038/s41592-019-0619-0; the changes of Patikas et al.
 * 2026, doi 10.64898/2026.03.16.711825). `scripts/lib/harmony_statement.py`
 * says the same steps in float64 numpy, with the same draws; it is held to
 * harmonypy, and this program to it.
 *
 * `x` is a cell's row of the latent, `K` the clusters, `d` the components.
 *
 * - **Directions.** Clusters are of the rows scaled to length 1. A cell at
 *   the origin keeps the direction 0.
 * - **The start.** `K` distinct cells are drawn; each draws one cell, with a
 *   probability proportional to its cosine distance from it (itself, where
 *   no cell is at a distance); ten steps of k-means follow, a cluster left
 *   empty taking a cell of a cluster that has two or more. The centres are
 *   scaled to length 1.
 * - **Shares.** `dist = 2(1 − centre · direction)`; a cell's share of a
 *   cluster is `exp(−dist / sigma)` over their sum.
 * - **Rounds**, `ROUNDS` an iteration. The cells are cut at random into
 *   `BLOCKS` blocks. One block after another is taken out of `O` (the shares
 *   summed by cluster and batch) and `E` (a cluster's sum times the batch's
 *   portion of the cells); its shares become `exp(−dist / sigma)` times, for
 *   each batch field, `((2E + 1) / (O + E + 1)) ^ theta` of the cell's
 *   batch, over their sum; and it is put back.
 * - **The correction.** In each cluster the original rows are regressed on an
 *   intercept and one column a batch, weighted by the shares, with a ridge
 *   penalty a batch (`EXPECTED_SHARE · E`, or the number given) and none on
 *   the intercept. A batch is in it where more than `SHARE_LEAST` of its
 *   cells' shares are the cluster's, a field where two of its batches are (one
 *   alone would repeat the intercept), and a cell where one of its batches is.
 *   The intercept, scaled to length 1, is the new centre; a cluster with no
 *   batch in it keeps its centre and corrects nothing. A cell's corrected row
 *   is its original row less the share-weighted sum of its batches'
 *   coefficients.
 * - **The stop.** The shares are made again from the corrected rows'
 *   directions and the rounds and the correction repeated, until the objective
 *   falls by less than `epsilon` of itself in an iteration and does not rise,
 *   `iterations` times at most.
 *
 * **What is held.** One float32 a cell and cluster (`near`):
 * `exp((dist of the nearest cluster − dist) / sigma)`, made once an
 * iteration. A cell's share is that times the penalty of its block and
 * batches over their sum, and both are kept (`history`, one table a block;
 * `inverse`, one number a cell), so the shares themselves are never stored:
 * whoever needs a cell's (what it leaves `O` with, the sums of the
 * correction, the corrected row) makes the same doubles again. The corrected
 * rows are made where they are read, and stored only as the answer. A cell's
 * values live with the row unit that owns them, and every sum over cells is a
 * fold through those units (in the rounds, of what each unit's cells change
 * `O` by: `change`), so on handed-over buffers no worker holds another's
 * cells.
 *
 * **Several fields.** The batches a cell has, one a field, are one
 * combination; combinations are numbered by their first cell. Every sum over
 * cells is by combination, and a batch's is the sum of its combinations', so
 * what fields share is counted exactly.
 *
 * **The bits.** A draw is a function of the seed and of what it is drawn for
 * (`rng.js`), the blocks are cut inside each row unit (a twentieth of its
 * cells each, a cut of the data and not of the workers), and every sum is in
 * one order. A row of the latent with a value that is not finite is left out
 * of everything, and its corrected row is NaN.
 *
 * Inputs: `latent` (f32, `n` rows of `d`); `batches` (i32, `n` rows of one
 * code a batch field: every cell has a batch in each). Parameters: `d`;
 * `clusters`; `levels` (how many batches each field has); `theta` (one number
 * a field, 0 or more); `sigma`; `fixed` (the ridge penalty, or null for the
 * estimate); `iterations`; `epsilon`; `seed`; optional `combinations` (how
 * many combinations of the fields the cells have, at most: what the tables
 * are sized by; unless said, every one there could be, or one a cell).
 *
 * Outputs: `corrected` (f32, `n` rows of `d`); `objective` (f64, at the start
 * and after each iteration); by batch, field after field, `batchCells` (i32,
 * the cells it has) and `moved` (f64, the mean distance they were moved, NaN
 * for a batch of no cell). Summary: `cells`, `placed` (the cells corrected),
 * `nonFinite`, `batches` (those with a cell), `batchesOfOne`, `combinations`,
 * `clusters`, `iterations`, `settled` (1 where the objective stopped the
 * run), `moved` (over every cell placed) and `spread` (the root mean square
 * distance of the cells from their mean, what `moved` is a share of).
 *
 * Refuses, with the facts a sentence needs (`refusal.js`): `latent-not-finite`
 * (no cell has a finite row), `one-batch-left` (no field has two among the
 * `cells` whose row is finite), `clusters-past-cells`.
 *
 * @module numerics/programs/harmony
 */

import { formatCountOf } from '../../utils/format-units.js';
import { exp, expOfNonPositive, log } from '../det-math.js';
import { luFactor, luSolve, luWorkLength } from '../linalg/lu.js';
import { AGAIN, defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';
import { below, draw, fmix32, key3 } from '../rng.js';
import { exampleLatent, rowUnitOf, unitRowEnd, unitRowFirst } from './neighbor-exact.js';

/** The blocks a round cuts the cells into, and the rounds of an iteration. */
export const BLOCKS = 20;
export const ROUNDS = 4;
/** The estimated ridge penalty of a batch in a cluster, as a share of the cells expected of it there. */
export const EXPECTED_SHARE = 0.2;
/** A batch is in a cluster's correction where more than this of its cells' shares are the cluster's. */
export const SHARE_LEAST = 1e-5;
/** The k-means steps of the start. */
const START_STEPS = 10;
/** What the objective is scaled to: this many over the cells. */
const OBJECTIVE_SCALE = 2000;

/** The blocks of an iteration's rounds, one after another. */
const MOVES = ROUNDS * BLOCKS;
/** The first block of the last round: from it on, the shares an iteration ends with are made. */
const LAST_ROUND = MOVES - BLOCKS;
/**
 * The penalties kept: one table a block of the round under way and one a
 * block of the round before, whose shares the cells not yet reached still
 * have, then the table of a cell in no round yet, all ones.
 */
const FRESH = 2 * BLOCKS;
const TABLES = FRESH + 1;

/** What the start's draws are for (a round's are for its number, 0 or more). */
const DRAW_CELLS = -1;
const DRAW_RACE = -2;
const DRAW_REFILL = -3;

/** The clusters of a tile: every table is cut in tiles of as many, so the loops over a cell's shares run whole ones. */
const TILE = 8;
/** The sums a unit of `O`'s fold makes at the least: a smaller one costs less than the message that hands it on. */
const FOLD_SUMS = 1 << 16;
/** Clusters whose products are summed side by side. */
const LANE = 4;
/** Rows of one step of a long unit: some milliseconds at a hundred clusters of fifty components. */
const STEP_ROWS = 512;
/** Rows of one step of the count of the combinations. */
const JOIN_ROWS = 1 << 16;
/** Two distances of directions differ where they differ by more than this: under it, by rounding alone. */
const DISTANCE_LEAST = 1e-12;
/** The largest cosine distance, and what rounding may add to it. */
const DISTANCE_MOST = 2 + 1e-9;
/** The furthest a penalty's logarithm goes either way: a cell's nearest cluster then keeps a share a double holds, and their sum stays one. */
const PENALTY_LOG_MOST = 600;

/** What an exponential counts for in the products an iteration's start is stated in, and a penalty in the sums of `O`'s fold. */
const EXP_PRODUCTS = 8;
const PENALTY_SUMS = 16;

/** @returns {never} */
function refuse(code, words) {
  throw Object.assign(new RangeError(`Program 'harmony': ${words}`), { code });
}

const isCount = value => Number.isSafeInteger(value) && value >= 1;
const isNumber = value => typeof value === 'number' && value - value === 0;

/** The table that keeps the penalties of block `s` of an iteration's: its round's, or the round before's until then. */
const tableOf = s => (Math.floor(s / BLOCKS) % 2) * BLOCKS + (s % BLOCKS);

/** Where block `q` of `m` cells begins. */
const blockFirst = (q, m) => Math.floor((q * m) / BLOCKS);

/** The first tile of part `t` of the fold of `O`. */
const partFirst = (S, t) => Math.floor((t * S.tiles) / S.parts);

/** Whether combination `g` is the batches of cell `i`. */
function hasBatches(c, g, i) {
  const { fields } = c.S;
  const { batches, combinationColumn } = c.v;
  const { levels } = c.params;
  for (let f = 0, first = 0; f < fields; first += levels[f], f++) if (combinationColumn[g * fields + f] !== first + batches[i * fields + f]) return false;
  return true;
}

/** Row `i` of the latent, `d` values, as doubles. */
function rowInto(latent, i, d, out) {
  for (let j = 0, at = i * d; j < d; j++) out[j] = latent[at + j];
}

/** The `d` values of `row` from `at` scaled to length 1; a row of zeros as it is. */
function scaleRow(row, at, d) {
  let square = 0;
  for (let j = at; j < at + d; j++) square += row[j] * row[j];
  if (square === 0) return;
  const length = Math.sqrt(square);
  for (let j = at; j < at + d; j++) row[j] /= length;
}

/** The products of `row` with each of the `lanes · LANE` centres, `LANE` of them side by side. */
function productsInto(centres, lanes, d, row, out) {
  for (let lane = 0, k0 = 0; lane < lanes; lane++, k0 += LANE * d) {
    const k1 = k0 + d;
    const k2 = k1 + d;
    const k3 = k2 + d;
    let a = 0;
    let b = 0;
    let e = 0;
    let f = 0;
    for (let j = 0; j < d; j++) {
      const x = row[j];
      a += x * centres[k0 + j];
      b += x * centres[k1 + j];
      e += x * centres[k2 + j];
      f += x * centres[k3 + j];
    }
    out[lane * LANE] = a;
    out[lane * LANE + 1] = b;
    out[lane * LANE + 2] = e;
    out[lane * LANE + 3] = f;
  }
}

/**
 * Row `i` corrected, into `out`: its original values less, for each cluster,
 * its share of what the cluster moves its combination of batches by.
 *
 * @param {import('../program.js').UnitContext} c
 * @param {number} i
 * @param {Float64Array} out
 */
function correctedInto(c, i, out) {
  const { d, lanes, wide, tableLength } = c.S;
  const { latent, near, inverse, slot, combination, history, shift } = c.v;
  rowInto(latent, i, d, out);
  const g = combination[i];
  const over = inverse[i - c.from.inverse];
  const table = slot[i - c.from.slot] * tableLength + g * TILE;
  const shares = i * wide - c.from.near;
  for (let lane = 0, move = g * wide * d; lane < lanes; lane++, move += LANE * d) {
    const k = lane * LANE;
    const w = table + (k >> 3) * c.S.combinations * TILE + (k & 7);
    const r0 = near[shares + k] * history[w] * over;
    const r1 = near[shares + k + 1] * history[w + 1] * over;
    const r2 = near[shares + k + 2] * history[w + 2] * over;
    const r3 = near[shares + k + 3] * history[w + 3] * over;
    if (r0 + r1 + r2 + r3 === 0) continue;
    const m1 = move + d;
    const m2 = m1 + d;
    const m3 = m2 + d;
    for (let j = 0; j < d; j++) out[j] -= r0 * shift[move + j] + r1 * shift[m1 + j] + r2 * shift[m2 + j] + r3 * shift[m3 + j];
  }
}

/**
 * The penalties of the tile of `table` at `at`, from its `O` by combination:
 * into `level`, by batch and cluster, `theta · log((2E + 1) / (O + E + 1))`.
 * Answers `−Σ O` times those, the tile's part of the objective's diversity.
 *
 * @param {import('../program.js').UnitContext} c
 * @param {number} at
 * @param {number} used - The combinations
 * @returns {number}
 */
function penaltiesInto(c, at, used) {
  const { fields, columns } = c.S;
  const { table, combinationColumn, batchSizes, level, whole } = c.v;
  const { levels, theta } = c.params;
  level.fill(0, 0, columns * TILE);
  whole.fill(0, 0, TILE);
  for (let g = 0; g < used; g++) {
    for (let j = 0; j < TILE; j++) whole[j] += table[at + g * TILE + j];
    for (let f = 0; f < fields; f++) {
      const column = combinationColumn[g * fields + f] * TILE;
      for (let j = 0; j < TILE; j++) level[column + j] += table[at + g * TILE + j];
    }
  }
  const placed = batchSizes[columns];
  let diversity = 0;
  for (let f = 0, column = 0; f < fields; f++) {
    for (const end = column + levels[f]; column < end; column++) {
      const portion = batchSizes[column] / placed;
      for (let j = 0; j < TILE; j++) {
        const observed = level[column * TILE + j];
        const expected = whole[j] * portion;
        const pull = theta[f] * log((2 * expected + 1) / (observed + expected + 1));
        level[column * TILE + j] = pull;
        diversity -= observed * pull;
      }
    }
  }
  return diversity;
}

/**
 * What the shares of a combination's cells are multiplied by, and its
 * logarithm, after the `O` of the tile of `table` at `at`: the penalties of
 * its batches (`penaltiesInto`'s `level`), multiplied.
 *
 * @param {import('../program.js').UnitContext} c
 * @param {number} at
 * @param {number} used - The combinations
 */
function weightsInto(c, at, used) {
  const { fields, combinations } = c.S;
  const { table, combinationColumn, level } = c.v;
  const weights = at + combinations * TILE;
  const logs = weights + combinations * TILE;
  for (let g = 0; g < used; g++) {
    for (let j = 0; j < TILE; j++) {
      let pull = 0;
      for (let f = 0; f < fields; f++) pull += level[combinationColumn[g * fields + f] * TILE + j];
      pull = Math.max(-PENALTY_LOG_MOST, Math.min(PENALTY_LOG_MOST, pull));
      table[weights + g * TILE + j] = exp(pull);
      table[logs + g * TILE + j] = pull;
    }
  }
}

/**
 * Cluster `k`'s regression of the original rows on an intercept and one
 * column a batch: its new centre into `centres`, and what it moves a cell of
 * each combination by into `shift` (its batches' coefficients added; zeros
 * where the cluster corrects nothing).
 *
 * The normal equations are added up from the cluster's sums by combination.
 * No cell has two batches of one field, so the block of the field of the
 * most batches is diagonal: it is eliminated first, and what is left has the
 * order of the other fields' batches and the intercept.
 *
 * @param {import('../program.js').UnitContext} c
 * @param {number} k
 * @param {number} used - The combinations
 */
function solveCluster(c, k, used) {
  const { d, fields, columns, combinations, wide, largest } = c.S;
  const { levels, fixed } = c.params;
  const { sums, centres, shift, combinationColumn, batchSizes, observed, place, diagonal, coupling, system, left, right } = c.v;
  const width = 1 + d;
  const base = k * combinations * width;
  const placed = batchSizes[columns];
  let whole = 0;
  observed.fill(0, 0, columns);
  for (let g = 0; g < used; g++) {
    const share = sums[base + g * width];
    whole += share;
    for (let f = 0; f < fields; f++) observed[combinationColumn[g * fields + f]] += share;
  }
  // Each batch's place: in the diagonal block for the largest field's, after the intercept for the others'.
  let order = 1;
  let inside = 0;
  for (let f = 0, first = 0; f < fields; first += levels[f], f++) {
    let kept = 0;
    for (let level = first; level < first + levels[f]; level++) if (observed[level] > SHARE_LEAST * batchSizes[level]) kept++;
    for (let level = first; level < first + levels[f]; level++) {
      place[level] = -1;
      if (kept < 2 || !(observed[level] > SHARE_LEAST * batchSizes[level])) continue;
      place[level] = f === largest ? level - first : order++;
      inside++;
    }
  }
  for (let g = 0; g < combinations; g++) for (let j = 0, at = (g * wide + k) * d; j < d; j++) shift[at + j] = 0;
  if (inside === 0) return;

  let largestFirst = 0;
  for (let f = 0; f < largest; f++) largestFirst += levels[f];
  const across = levels[largest];
  diagonal.fill(0, 0, across);
  right.fill(0, 0, across * d);
  coupling.fill(0, 0, order * across);
  system.fill(0, 0, order * order);
  left.fill(0, 0, order * d);
  for (let g = 0; g < used; g++) {
    const from = base + g * width;
    const share = sums[from];
    const own = place[combinationColumn[g * fields + largest]];
    let counted = own >= 0;
    for (let f = 0; f < fields; f++) if (f !== largest && place[combinationColumn[g * fields + f]] >= 0) counted = true;
    if (!counted) continue;
    // The row of the intercept, then of each other field's batch in the system.
    for (let f = -1; f < fields; f++) {
      if (f === largest) continue;
      const row = f < 0 ? 0 : place[combinationColumn[g * fields + f]];
      if (row < 0) continue;
      system[row * order] += share;
      if (row > 0) for (let h = 0; h < fields; h++) {
        const column = h === largest ? -1 : place[combinationColumn[g * fields + h]];
        if (column < 0) continue;
        system[row * order + column] += share;
        if (h === f) system[column] += share;
      }
      if (own >= 0) coupling[row * across + own] += share;
      for (let j = 0; j < d; j++) left[row * d + j] += sums[from + 1 + j];
    }
    if (own < 0) continue;
    diagonal[own] += share;
    for (let j = 0; j < d; j++) right[own * d + j] += sums[from + 1 + j];
  }
  for (let column = 0; column < columns; column++) {
    const at = place[column];
    if (at < 0) continue;
    const ridge = fixed === null ? (EXPECTED_SHARE * whole * batchSizes[column]) / placed : fixed;
    if (column >= largestFirst && column < largestFirst + across) diagonal[at] += ridge;
    else system[at * order + at] += ridge;
  }
  // The largest field's block eliminated, the rest solved, and that block's coefficients from it.
  for (let level = 0; level < across; level++) {
    if (diagonal[level] === 0) continue;
    for (let row = 0; row < order; row++) {
      const factor = coupling[row * across + level] / diagonal[level];
      if (factor === 0) continue;
      for (let column = 0; column < order; column++) system[row * order + column] -= factor * coupling[column * across + level];
      for (let j = 0; j < d; j++) left[row * d + j] -= factor * right[level * d + j];
    }
  }
  const work = /** @type {Float64Array} */ (system);
  luFactor(work, order);
  luSolve(work, order, /** @type {Float64Array} */ (left), d);
  for (let level = 0; level < across; level++) {
    if (diagonal[level] === 0) continue;
    for (let row = 0; row < order; row++) {
      const entry = coupling[row * across + level];
      if (entry === 0) continue;
      for (let j = 0; j < d; j++) right[level * d + j] -= entry * left[row * d + j];
    }
    for (let j = 0; j < d; j++) right[level * d + j] /= diagonal[level];
  }
  for (let j = 0; j < d; j++) centres[k * d + j] = left[j];
  scaleRow(centres, k * d, d);
  for (let g = 0; g < used; g++) {
    const to = (g * wide + k) * d;
    for (let f = 0; f < fields; f++) {
      const at = place[combinationColumn[g * fields + f]];
      if (at < 0) continue;
      const from = f === largest ? right : left;
      for (let j = 0; j < d; j++) shift[to + j] += from[at * d + j];
    }
  }
}

/**
 * An example's cells: around a few centres, each batch of each field moved a
 * little; the batch `single` of the first field with one cell; `copies` of
 * the first cell, `blank` rows with a value that is not finite, and with them
 * a cell at the origin.
 *
 * @param {{unit: () => number, below: (n: number) => number}} rng
 * @param {{n: number, d: number, levels: number[], single?: number, copies?: number, blank?: number}} shape
 * @returns {{latent: Float32Array, batches: Int32Array}}
 */
function exampleInputs(rng, { n, d, levels, single = -1, copies = 0, blank = 0 }) {
  const latent = exampleLatent(rng, n, d);
  const batches = new Int32Array(n * levels.length);
  for (let f = 0; f < levels.length; f++) {
    const moves = Float32Array.from({ length: levels[f] * d }, () => rng.unit() * 3);
    for (let i = 0; i < n; i++) {
      let code = rng.below(levels[f]);
      if (f === 0 && code === single) code = 0;
      batches[i * levels.length + f] = code;
      for (let j = 0; j < d; j++) latent[i * d + j] += moves[code * d + j];
    }
  }
  if (single >= 0) batches[(n >> 1) * levels.length] = single;
  for (let at = 1; at <= copies; at++) latent.copyWithin(at * d, 0, d);
  if (blank > 0) latent.fill(0, (n - 1) * d, n * d);
  for (let at = 0; at < blank; at++) latent[(n - 2 - at) * d + (at % d)] = at === 0 ? NaN : Infinity;
  return { latent, batches };
}

export const HARMONY = defineProgram({
  id: 'harmony',
  wasm: false,

  shape(params, lengths) {
    const { d, clusters, levels, theta, sigma, fixed, iterations, epsilon, seed } = params;
    if (!isCount(d)) refuse('harmony-d', `d is ${String(d)}, not a whole number of 1 or more.`);
    if (!isCount(clusters)) refuse('harmony-clusters', `clusters is ${String(clusters)}, not a whole number of 1 or more.`);
    if (!isCount(iterations)) refuse('harmony-iterations', `iterations is the most there may be, a whole number of 1 or more, not ${String(iterations)}.`);
    if (!Array.isArray(levels) || levels.length === 0 || !levels.every(isCount)) refuse('harmony-levels', `levels is how many categories each batch field has, not ${JSON.stringify(levels)}.`);
    if (!Array.isArray(theta) || theta.length !== levels.length || !theta.every(value => isNumber(value) && value >= 0)) refuse('harmony-theta', `theta is one number of 0 or more for each of the ${formatCountOf(levels.length, 'batch field')}, not ${JSON.stringify(theta)}.`);
    if (!(isNumber(sigma) && sigma > 0)) refuse('harmony-sigma', `sigma is a number above 0, not ${String(sigma)}.`);
    if (fixed !== null && !(isNumber(fixed) && fixed > 0)) refuse('harmony-fixed', `fixed is a ridge penalty above 0, or null for the estimate, not ${String(fixed)}.`);
    if (!(isNumber(epsilon) && epsilon >= 0)) refuse('harmony-epsilon', `epsilon is a share of 0 or more, not ${String(epsilon)}.`);
    if (!Number.isSafeInteger(seed)) refuse('harmony-seed', `seed is a whole number, not ${String(seed)}.`);
    if (!Number.isSafeInteger(lengths.latent) || lengths.latent % d !== 0) refuse('harmony-latent-length', `the latent holds ${formatCountOf(lengths.latent ?? 0, 'value')}, not whole rows of ${d}.`);
    const n = lengths.latent / d;
    const fields = levels.length;
    if (lengths.batches !== n * fields) refuse('harmony-batches-length', `the batch fields hold ${formatCountOf(lengths.batches ?? 0, 'code')}, not one a cell (${formatCountOf(n, 'cell')}) and field (${fields}).`);
    let columns = 0;
    let largest = 0;
    let could = 1;
    for (let f = 0; f < fields; f++) {
      columns += levels[f];
      if (levels[f] > levels[largest]) largest = f;
      could = Math.min(Math.max(1, n), could * levels[f]);
    }
    const { combinations = could } = params;
    if (!isCount(combinations)) refuse('harmony-combinations', `combinations is the most the cells have, a whole number of 1 or more, not ${String(combinations)}.`);
    const rowUnit = rowUnitOf(n);
    const tiles = Math.ceil(clusters / TILE);
    const kept = Math.min(combinations, could);
    // The hash of the combinations: a power of two, at most half full.
    let seats = 2;
    while (seats < 2 * kept) seats *= 2;
    return {
      n, d, clusters, fields, columns, iterations, tiles, seats,
      combinations: kept,
      rowUnit, rowUnits: Math.ceil(n / rowUnit),
      // The clusters whole tiles hold, those past the last all zeros; and the lanes of them.
      wide: tiles * TILE, lanes: (tiles * TILE) / LANE,
      // A number for each combination and cluster; and a tile of the rounds' table: its O, its penalties and their
      // logarithms. The parts O's fold is cut in.
      tableLength: tiles * kept * TILE,
      tileLength: 3 * kept * TILE,
      parts: Math.max(1, Math.min(tiles, Math.floor((Math.ceil(n / rowUnit) * tiles * kept * TILE) / FOLD_SUMS))),
      // The field of the most batches, whose block of the regression is diagonal and eliminated first; and what is
      // left of a system: the intercept and the other fields' batches.
      largest, largestLevels: levels[largest], order: 1 + columns - levels[largest],
    };
  },

  buffers: S => {
    const byRows = row => ({ by: S.rowUnits, row: S.rowUnit * row });
    const owned = row => ({ length: S.rowUnits * S.rowUnit * row, role: 'state', owned: byRows(row) });
    return {
      latent: { type: 'f32', length: S.n * S.d, role: 'input', row: S.d },
      batches: { type: 'i32', length: S.n * S.fields, role: 'input', row: S.fields },
      finite: { type: 'u8', length: S.n, role: 'state' },
      // Each cell's combination (−1 for a cell left out), and each combination's batches, as columns of all fields'.
      combination: { type: 'i32', length: S.n, role: 'state' },
      combinationColumn: { type: 'i32', length: S.combinations * S.fields, role: 'state' },
      // The start: the cells drawn, the race each runs (its least value and that cell), each cell's nearest centre,
      // and each centre's cells and the sum of their directions.
      provisional: { type: 'i32', length: S.clusters, role: 'state' },
      raced: { type: 'f64', length: 2 * S.clusters, role: 'state' },
      nearest: { type: 'i32', length: S.n, role: 'state' },
      gathered: { type: 'f64', length: S.wide * (1 + S.d), role: 'state' },
      centres: { type: 'f64', length: S.wide * S.d, role: 'state' },
      // By cell, with its row unit: its table of `near`, one over the sum its shares are divided by, the table of
      // penalties they were made with, and the cells of each block of each round, ascending.
      near: { type: 'f32', ...owned(S.wide) },
      inverse: { type: 'f64', ...owned(1) },
      slot: { type: 'u8', ...owned(1) },
      order: { type: 'i32', ...owned(ROUNDS) },
      // How many cells of each row unit are placed.
      dealt: { type: 'i32', length: S.rowUnits, role: 'state', owned: { by: S.rowUnits, row: 1 } },
      // What a unit's cells of the blocks at hand change O by.
      change: { type: 'f64', length: S.rowUnits * S.tableLength, role: 'state', owned: { by: S.rowUnits, row: S.tableLength } },
      table: { type: 'f64', length: S.tiles * S.tileLength, role: 'state' },
      history: { type: 'f64', length: TABLES * S.tableLength, role: 'state' },
      // By cluster and combination, the shares and the share-weighted original rows summed; and what each cluster
      // moves a cell of each combination by.
      sums: { type: 'f64', length: S.wide * S.combinations * (1 + S.d), role: 'state' },
      shift: { type: 'f64', length: S.combinations * S.wide * S.d, role: 'state' },
      distances: { type: 'f64', length: S.rowUnits * S.columns, role: 'state' },
      corrected: { type: 'f32', length: S.n * S.d, role: 'output', row: S.d },
      objective: { type: 'f64', length: S.iterations + 1, role: 'output' },
      batchSizes: { type: 'i32', length: S.columns + 1, role: 'state' },
      batchCells: { type: 'i32', length: S.columns, role: 'output' },
      moved: { type: 'f64', length: S.columns, role: 'output' },
      // Scratch: a row; its products with the centres; the hash of the combinations.
      row: { type: 'f64', length: S.d, role: 'scratch' },
      products: { type: 'f64', length: S.wide, role: 'scratch' },
      seat: { type: 'i32', length: S.seats, role: 'scratch' },
      // A unit's cells and their shuffled places; each one's block; where each block's next goes.
      hand: { type: 'i32', length: S.rowUnit, role: 'scratch' },
      shuffled: { type: 'i32', length: S.rowUnit, role: 'scratch' },
      blockOf: { type: 'u8', length: S.rowUnit, role: 'scratch' },
      heads: { type: 'i32', length: BLOCKS, role: 'scratch' },
      // A k-means step's counts, and the cells it gave to empty clusters.
      counts: { type: 'f64', length: S.clusters, role: 'scratch' },
      given: { type: 'i32', length: S.clusters, role: 'scratch' },
      // A tile's sums by batch and cluster, then their penalties; and its clusters' sums.
      level: { type: 'f64', length: S.columns * TILE, role: 'scratch' },
      whole: { type: 'f64', length: TILE, role: 'scratch' },
      // One cluster's regression: each batch's observed cells and its place in the system (−1 where it is not in it);
      // the largest field's diagonal; the other rows' entries in its columns; the system left, with its pivots; every
      // right-hand side, then the coefficients.
      observed: { type: 'f64', length: S.columns, role: 'scratch' },
      place: { type: 'i32', length: S.columns, role: 'scratch' },
      diagonal: { type: 'f64', length: S.largestLevels, role: 'scratch' },
      coupling: { type: 'f64', length: S.order * S.largestLevels, role: 'scratch' },
      system: { type: 'f64', length: luWorkLength(S.order), role: 'scratch' },
      left: { type: 'f64', length: S.order * S.d, role: 'scratch' },
      right: { type: 'f64', length: S.largestLevels * S.d, role: 'scratch' },
    };
  },

  phases: {
    // A range of rows: whether each is finite. Answers how many are, and their squared lengths summed.
    finite: {
      units: S => S.rowUnits,
      scratch: [],
      partial: 2,
      sends: (S, b) => b.finite,
      writes: (S, a, u, P, into) => into.write('finite', unitRowFirst(S, u), unitRowEnd(S, u)),
      run(c, u) {
        const { d } = c.S;
        const { latent, finite } = c.v;
        for (let i = unitRowFirst(c.S, u), end = unitRowEnd(c.S, u); i < end; i++) {
          let square = 0;
          for (let at = i * d; at < (i + 1) * d; at++) square += latent[at] * latent[at];
          finite[i] = square - square === 0 ? 1 : 0;
          if (finite[i] === 0) continue;
          c.part[0]++;
          c.part[1] += square;
        }
      },
    },

    // One unit: each cell's combination, numbered by first cell; each batch's cells; and the table of ones. Answers
    // the combinations, the cells of one more than the tables hold, the codes that are none of their field's batches,
    // the fields of two batches or more, the batches with a cell and those of a single one.
    join: {
      units: () => 1,
      scratch: ['seat'],
      partial: 6,
      sends: (S, b) => b.combination + b.combinationColumn + b.batchSizes + 8 * S.tableLength,
      writes(S, a, u, P, into) {
        into.write('combination', 0, S.n);
        into.write('combinationColumn', 0, S.combinations * S.fields);
        into.write('batchSizes', 0, S.columns + 1);
        into.write('history', FRESH * S.tableLength, TABLES * S.tableLength);
      },
      run(c) {
        const { n, fields, columns, seats, combinations, tableLength } = c.S;
        const { batches, finite, combination, combinationColumn, batchSizes, history, seat } = c.v;
        const { levels } = c.params;
        const { part } = c;
        if (c.step === 0) {
          history.fill(1, FRESH * tableLength, TABLES * tableLength);
          seat.fill(-1, 0, seats);
        }
        const from = c.step * JOIN_ROWS;
        const end = Math.min(n, from + JOIN_ROWS);
        for (let i = from; i < end; i++) {
          combination[i] = -1;
          if (finite[i] === 0) continue;
          let hash = 0;
          let known = true;
          for (let f = 0; f < fields; f++) {
            const code = batches[i * fields + f];
            hash = fmix32(hash ^ code);
            if (code >= 0 && code < levels[f]) continue;
            known = false;
            part[2]++;
          }
          if (!known) continue;
          // Linear probing: the seats are at most half taken, so a free one ends every search.
          let at = hash & (seats - 1);
          while (seat[at] >= 0 && !hasBatches(c, seat[at], i)) at = (at + 1) & (seats - 1);
          if (seat[at] < 0) {
            if (part[0] === combinations) {
              part[1]++;
              continue;
            }
            for (let f = 0, first = 0; f < fields; first += levels[f], f++) combinationColumn[part[0] * fields + f] = first + batches[i * fields + f];
            seat[at] = part[0]++;
          }
          combination[i] = seat[at];
          for (let f = 0; f < fields; f++) batchSizes[combinationColumn[seat[at] * fields + f]]++;
          // Past the batches, every cell placed.
          batchSizes[columns]++;
        }
        if (end < n) return AGAIN;
        for (let f = 0, column = 0; f < fields; f++) {
          let held = 0;
          for (const last = column + levels[f]; column < last; column++) {
            if (batchSizes[column] > 0) held++;
            if (batchSizes[column] === 1) part[5]++;
          }
          if (held > 1) part[3]++;
          part[4] += held;
        }
        return undefined;
      },
    },

    // One unit: as many distinct cells as there are clusters.
    draw: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.provisional,
      writes: (S, a, u, P, into) => into.write('provisional', 0, S.clusters),
      run(c) {
        const { n, clusters } = c.S;
        const { finite, provisional } = c.v;
        const key = key3(c.params.seed, DRAW_CELLS, 0);
        for (let k = 0, drawn = 0; k < clusters; drawn++) {
          const i = below(draw(key, drawn), n);
          let taken = finite[i] === 0;
          for (let other = 0; other < k && !taken; other++) taken = provisional[other] === i;
          if (!taken) provisional[k++] = i;
        }
      },
    },

    // Each drawn cell's race, through the row units: every cell has the time −log(U) over its cosine distance from it,
    // and the first one there is drawn.
    race: {
      units: S => S.rowUnits,
      folds: 'raced',
      tiles: S => S.clusters,
      tile: (S, a, k, P, into) => into.tile(2 * k, 2 * k + 2),
      scratch: ['row'],
      sends: (S, b) => 2 * b.raced,
      run(c, u, a, k) {
        const { d } = c.S;
        const { latent, finite, provisional, raced, row } = c.v;
        if (u === 0) {
          raced[2 * k] = Infinity;
          raced[2 * k + 1] = provisional[k];
        }
        rowInto(latent, provisional[k], d, row);
        scaleRow(row, 0, d);
        const key = key3(c.params.seed, DRAW_RACE, k);
        let least = raced[2 * k];
        for (let i = unitRowFirst(c.S, u), end = unitRowEnd(c.S, u); i < end; i++) {
          if (finite[i] === 0) continue;
          const chance = (draw(key, i) + 0.5) / 4294967296;
          // −log(U) is 1 − U or more, so few cells need their distance.
          if (1 - chance >= least * DISTANCE_MOST) continue;
          let product = 0;
          let square = 0;
          for (let j = 0, at = i * d; j < d; j++) {
            const x = latent[at + j];
            product += x * row[j];
            square += x * x;
          }
          const distance = square > 0 ? 1 - product / Math.sqrt(square) : 1;
          if (!(distance > DISTANCE_LEAST)) continue;
          const time = -log(chance) / distance;
          if (time < least) {
            least = time;
            raced[2 * k] = time;
            raced[2 * k + 1] = i;
          }
        }
      },
    },

    // One unit: the directions of the cells the races drew, the first centres.
    start: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.centres,
      writes: (S, a, u, P, into) => into.write('centres', 0, S.clusters * S.d),
      run(c) {
        const { d, clusters } = c.S;
        const { latent, raced, centres } = c.v;
        for (let k = 0; k < clusters; k++) {
          for (let j = 0, at = raced[2 * k + 1] * d; j < d; j++) centres[k * d + j] = latent[at + j];
          scaleRow(centres, k * d, d);
        }
      },
    },

    // A range of rows: each cell's nearest centre, −1 for a cell left out.
    nearest: {
      units: S => S.rowUnits,
      scratch: ['row', 'products', 'counts'],
      sends: (S, b) => b.nearest,
      writes: (S, a, u, P, into) => into.write('nearest', unitRowFirst(S, u), unitRowEnd(S, u)),
      run(c, u) {
        const { d, clusters, lanes } = c.S;
        const { latent, finite, centres, nearest, row, products, counts } = c.v;
        const from = unitRowFirst(c.S, u) + c.step * STEP_ROWS;
        const end = Math.min(unitRowEnd(c.S, u), from + STEP_ROWS);
        // The centres' squared lengths: a mean of directions is shorter than one.
        for (let k = 0; k < clusters; k++) {
          let square = 0;
          for (let at = k * d; at < (k + 1) * d; at++) square += centres[at] * centres[at];
          counts[k] = square;
        }
        for (let i = from; i < end; i++) {
          nearest[i] = -1;
          if (finite[i] === 0) continue;
          rowInto(latent, i, d, row);
          scaleRow(row, 0, d);
          productsInto(centres, lanes, d, row, products);
          let least = Infinity;
          let at = -1;
          for (let k = 0; k < clusters; k++) {
            const distance = counts[k] - 2 * products[k];
            if (distance < least - DISTANCE_LEAST) {
              least = distance;
              at = k;
            }
          }
          nearest[i] = at;
        }
        return end < unitRowEnd(c.S, u) ? AGAIN : undefined;
      },
    },

    // Each centre's cells and the sum of their directions, through the row units.
    total: {
      units: S => S.rowUnits,
      folds: 'gathered',
      tiles: S => S.tiles,
      tile: (S, a, t, P, into) => into.tile(t * TILE * (1 + S.d), (t + 1) * TILE * (1 + S.d)),
      scratch: [],
      sends: (S, b) => 2 * b.gathered,
      run(c, u, a, t) {
        const { d } = c.S;
        const { latent, nearest, gathered } = c.v;
        const width = 1 + d;
        if (u === 0) gathered.fill(0, t * TILE * width, (t + 1) * TILE * width);
        for (let i = unitRowFirst(c.S, u), end = unitRowEnd(c.S, u); i < end; i++) {
          if (nearest[i] >> 3 !== t) continue;
          const at = nearest[i] * width;
          gathered[at]++;
          let square = 0;
          for (let j = i * d; j < (i + 1) * d; j++) square += latent[j] * latent[j];
          if (square === 0) continue;
          const length = Math.sqrt(square);
          for (let j = 0, x = i * d; j < d; j++) gathered[at + 1 + j] += latent[x + j] / length;
        }
      },
    },

    // One unit: the centres after k-means step a[0], an empty cluster given a cell drawn among those of clusters that
    // have two or more; after the last step, scaled to length 1.
    centre: {
      units: () => 1,
      scratch: ['row', 'counts', 'given'],
      sends: (S, b) => b.centres,
      writes: (S, a, u, P, into) => into.write('centres', 0, S.clusters * S.d),
      run(c, u, a) {
        const { n, d, clusters } = c.S;
        const { latent, finite, nearest, gathered, centres, row, counts, given } = c.v;
        for (let k = 0; k < clusters; k++) {
          const at = k * (1 + d);
          counts[k] = gathered[at];
          for (let j = 0; j < d; j++) centres[k * d + j] = gathered[at + 1 + j];
        }
        const key = key3(c.params.seed, DRAW_REFILL, a[0]);
        let drawn = 0;
        let gave = 0;
        for (let k = 0; k < clusters; k++) {
          if (gathered[k * (1 + d)] > 0) continue;
          for (;;) {
            const i = below(draw(key, drawn++), n);
            if (finite[i] === 0 || !(counts[nearest[i]] > 1)) continue;
            let taken = false;
            for (let other = 0; other < gave && !taken; other++) taken = given[other] === i;
            if (taken) continue;
            given[gave++] = i;
            rowInto(latent, i, d, row);
            scaleRow(row, 0, d);
            const from = nearest[i];
            counts[from]--;
            counts[k] = 1;
            for (let j = 0; j < d; j++) {
              centres[from * d + j] -= row[j];
              centres[k * d + j] = row[j];
            }
            break;
          }
        }
        for (let k = 0; k < clusters; k++) {
          for (let j = 0; j < d; j++) centres[k * d + j] /= counts[k];
          if (a[0] === START_STEPS - 1) scaleRow(centres, k * d, d);
        }
      },
    },

    // Row unit u's cells dealt into the blocks of iteration a[0]'s rounds: shuffled (Fisher and Yates, from the end), a
    // block a twentieth of the places, and each block's cells ascending.
    deal: {
      owns: ['order', 'dealt'],
      units: S => S.rowUnits,
      scratch: ['hand', 'shuffled', 'blockOf', 'heads'],
      sends: () => 0,
      writes(S, a, u, P, into) {
        into.write('order', u * S.rowUnit * ROUNDS, (u + 1) * S.rowUnit * ROUNDS);
        into.write('dealt', u, u + 1);
      },
      run(c, u, a) {
        const { rowUnit } = c.S;
        const { finite, order, dealt, hand, shuffled, blockOf, heads } = c.v;
        let m = 0;
        for (let i = unitRowFirst(c.S, u), end = unitRowEnd(c.S, u); i < end; i++) if (finite[i] === 1) hand[m++] = i;
        dealt[u - c.from.dealt] = m;
        for (let round = 0; round < ROUNDS; round++) {
          const key = key3(c.params.seed, a[0] * ROUNDS + round, u);
          for (let p = 0; p < m; p++) shuffled[p] = p;
          for (let p = m - 1; p > 0; p--) {
            const other = below(draw(key, p), p + 1);
            const kept = shuffled[p];
            shuffled[p] = shuffled[other];
            shuffled[other] = kept;
          }
          for (let q = 0; q < BLOCKS; q++) {
            heads[q] = blockFirst(q, m);
            for (let p = heads[q], end = blockFirst(q + 1, m); p < end; p++) blockOf[shuffled[p]] = q;
          }
          const base = (u * ROUNDS + round) * rowUnit - c.from.order;
          for (let p = 0; p < m; p++) order[base + heads[blockOf[p]]++] = hand[p];
        }
      },
    },

    // Row unit u's cells, at the start of iteration a[0]: each one's direction (after the first iteration its corrected
    // row's), `near` from its products with the centres, and its shares with no penalty, which `change` adds up.
    // Answers their distances from their nearest centre, summed, and the logarithms of their `inverse`.
    assign: {
      owns: ['near', 'inverse', 'slot', 'change'],
      units: S => S.rowUnits,
      scratch: ['row', 'products'],
      partial: 2,
      sends: () => 0,
      writes(S, a, u, P, into) {
        into.write('near', u * S.rowUnit * S.wide, (u + 1) * S.rowUnit * S.wide);
        into.write('inverse', u * S.rowUnit, (u + 1) * S.rowUnit);
        into.write('slot', u * S.rowUnit, (u + 1) * S.rowUnit);
        into.write('change', u * S.tableLength, (u + 1) * S.tableLength);
      },
      run(c, u, a) {
        const { d, clusters, tiles, lanes, combinations, wide, tableLength } = c.S;
        const { latent, finite, combination, centres, near, inverse, slot, change, row, products } = c.v;
        const from = unitRowFirst(c.S, u) + c.step * STEP_ROWS;
        const end = Math.min(unitRowEnd(c.S, u), from + STEP_ROWS);
        const steep = 2 / c.params.sigma;
        const own = u * tableLength - c.from.change;
        if (c.step === 0) change.fill(0, own, own + tableLength);
        for (let i = from; i < end; i++) {
          if (finite[i] === 0) continue;
          if (a[0] === 0) rowInto(latent, i, d, row);
          else correctedInto(c, i, row);
          scaleRow(row, 0, d);
          productsInto(centres, lanes, d, row, products);
          let most = -Infinity;
          for (let k = 0; k < clusters; k++) if (products[k] > most) most = products[k];
          const at = i * wide - c.from.near;
          let sum = 0;
          for (let k = 0; k < clusters; k++) {
            const value = Math.fround(expOfNonPositive((products[k] - most) * steep));
            near[at + k] = value;
            sum += value;
          }
          const over = 1 / sum;
          inverse[i - c.from.inverse] = over;
          slot[i - c.from.slot] = FRESH;
          c.part[0] += 2 * (1 - most);
          c.part[1] += log(over);
          for (let t = 0, x = at, y = own + combination[i] * TILE; t < tiles; t++, x += TILE, y += combinations * TILE) {
            for (let j = 0; j < TILE; j++) change[y + j] += near[x + j] * over;
          }
        }
        return end < unitRowEnd(c.S, u) ? AGAIN : undefined;
      },
    },

    // Row unit u's cells of block a[0] of the iteration's take new shares, under the penalties the rounds' table holds,
    // and its cells of the next block go out of O with the shares they have: `change` adds up both. Block −1 has no
    // cells, and nothing follows the last. The first unit keeps the penalties, for whoever makes these shares again.
    // In the last round, answers what the new shares add to the objective beside the distances: the logarithms of
    // their penalties, by share, and of their cells' `inverse`.
    share: {
      owns: ['near', 'inverse', 'slot', 'order', 'dealt', 'change'],
      units: S => S.rowUnits,
      scratch: ['products'],
      partial: 1,
      sends: S => 8 * S.tableLength,
      writes(S, a, u, P, into) {
        into.write('inverse', u * S.rowUnit, (u + 1) * S.rowUnit);
        into.write('slot', u * S.rowUnit, (u + 1) * S.rowUnit);
        into.write('change', u * S.tableLength, (u + 1) * S.tableLength);
        if (u === 0 && a[0] >= 0) into.write('history', tableOf(a[0]) * S.tableLength, (tableOf(a[0]) + 1) * S.tableLength);
      },
      run(c, u, a) {
        const { rowUnit, tiles, combinations, wide, tableLength, tileLength } = c.S;
        const { combination, near, inverse, slot, order, dealt, table, history, change, products } = c.v;
        const s = a[0] | 0;
        const apart = combinations * TILE;
        const own = u * tableLength - c.from.change;
        const fromNear = c.from.near;
        const fromInverse = c.from.inverse;
        const fromSlot = c.from.slot;
        const m = dealt[u - c.from.dealt];
        const base = u * ROUNDS * rowUnit - c.from.order;
        const kept = s < 0 ? -1 : tableOf(s);
        change.fill(0, own, own + tableLength);
        if (s >= 0) {
          if (u === 0) {
            for (let t = 0; t < tiles; t++) {
              const from = t * tileLength + apart;
              const to = kept * tableLength + t * apart;
              for (let at = 0; at < apart; at++) history[to + at] = table[from + at];
            }
          }
          const round = base + Math.floor(s / BLOCKS) * rowUnit;
          for (let p = round + blockFirst(s % BLOCKS, m), end = round + blockFirst((s % BLOCKS) + 1, m); p < end; p++) {
            const i = order[p];
            const g = combination[i] * TILE;
            let e = 0;
            let f = 0;
            let h = 0;
            let l = 0;
            for (let t = 0, k = 0, x = i * wide - fromNear, w = apart + g; t < tiles; t++, k += TILE, x += TILE, w += tileLength) {
              for (let j = 0; j < TILE; j += LANE) {
                const r0 = near[x + j] * table[w + j];
                const r1 = near[x + j + 1] * table[w + j + 1];
                const r2 = near[x + j + 2] * table[w + j + 2];
                const r3 = near[x + j + 3] * table[w + j + 3];
                products[k + j] = r0;
                products[k + j + 1] = r1;
                products[k + j + 2] = r2;
                products[k + j + 3] = r3;
                e += r0;
                f += r1;
                h += r2;
                l += r3;
              }
            }
            const over = 1 / (e + f + (h + l));
            inverse[i - fromInverse] = over;
            slot[i - fromSlot] = kept;
            for (let t = 0, k = 0, y = own + g; t < tiles; t++, k += TILE, y += apart) {
              for (let j = 0; j < TILE; j++) change[y + j] += products[k + j] * over;
            }
            if (s >= LAST_ROUND) c.part[0] += log(over);
          }
          if (s >= LAST_ROUND) {
            for (let t = 0; t < tiles; t++) {
              const logs = t * tileLength + 2 * apart;
              for (let at = 0; at < apart; at++) c.part[0] += change[own + t * apart + at] * table[logs + at];
            }
          }
        }
        if (s + 1 === MOVES) return;
        const round = base + Math.floor((s + 1) / BLOCKS) * rowUnit;
        for (let p = round + blockFirst((s + 1) % BLOCKS, m), end = round + blockFirst(((s + 1) % BLOCKS) + 1, m); p < end; p++) {
          const i = order[p];
          const g = combination[i] * TILE;
          const over = inverse[i - fromInverse];
          // A round's first block has cells of the one before it, which this call took in: their penalties are only now
          // being kept, and are still the table's.
          const just = slot[i - fromSlot] === kept;
          const penalties = just ? table : history;
          const next = just ? tileLength : apart;
          for (let t = 0, x = i * wide - fromNear, w = (just ? apart : slot[i - fromSlot] * tableLength) + g, y = own + g; t < tiles; t++, x += TILE, w += next, y += apart) {
            for (let j = 0; j < TILE; j++) change[y + j] -= near[x + j] * penalties[w + j] * over;
          }
        }
      },
    },

    // Part t of O, through the row units: what each one's cells change it by, added to it (a[0] is 1: to nothing, an
    // iteration's first); then, where a[1] is 1, the penalties it makes (over a[2] combinations).
    move: {
      owns: ['change'],
      units: S => S.rowUnits,
      folds: 'table',
      tiles: S => S.parts,
      tile: (S, a, t, P, into) => into.tile(partFirst(S, t) * S.tileLength, partFirst(S, t + 1) * S.tileLength),
      scratch: ['level', 'whole'],
      sends: (S, b) => 2 * b.table,
      run(c, u, a, t) {
        const { rowUnits, combinations, tableLength, tileLength } = c.S;
        const { change, table } = c.v;
        const apart = combinations * TILE;
        const used = a[2] | 0;
        for (let tile = partFirst(c.S, t), end = partFirst(c.S, t + 1); tile < end; tile++) {
          const into = tile * tileLength;
          const from = u * tableLength + tile * apart - c.from.change;
          if (u === 0 && a[0] === 1) table.fill(0, into, into + apart);
          for (let at = 0; at < used * TILE; at++) table[into + at] += change[from + at];
          if (u < rowUnits - 1 || a[1] === 0) continue;
          penaltiesInto(c, into, used);
          weightsInto(c, into, used);
        }
      },
    },

    // One unit: the objective's diversity, from O (over a[0] combinations).
    diversity: {
      units: () => 1,
      scratch: ['level', 'whole'],
      partial: 1,
      sends: () => 0,
      writes: () => {},
      run(c, u, a) {
        for (let t = 0; t < c.S.tiles; t++) c.part[0] += penaltiesInto(c, t * c.S.tileLength, a[0] | 0);
      },
    },

    // One unit: the objective a[1] after iteration a[0] (0: at the start).
    record: {
      units: () => 1,
      scratch: [],
      sends: () => 8,
      writes: (S, a, u, P, into) => into.write('objective', a[0], a[0] + 1),
      run(c, u, a) {
        c.v.objective[a[0]] = a[1];
      },
    },

    // Tile t of the correction's sums, through the row units: by cluster and combination, the cells' shares and the
    // share-weighted original rows.
    sums: {
      owns: ['near', 'inverse', 'slot'],
      units: S => S.rowUnits,
      folds: 'sums',
      tiles: S => S.tiles,
      tile: (S, a, t, P, into) => into.tile(t * TILE * S.combinations * (1 + S.d), (t + 1) * TILE * S.combinations * (1 + S.d)),
      scratch: [],
      sends: (S, b) => 2 * b.sums,
      run(c, u, a, t) {
        const { d, combinations, wide, tableLength } = c.S;
        const { latent, finite, combination, near, inverse, slot, history, sums } = c.v;
        const width = 1 + d;
        const apart = combinations * width;
        if (u === 0) sums.fill(0, t * TILE * apart, (t + 1) * TILE * apart);
        for (let i = unitRowFirst(c.S, u), end = unitRowEnd(c.S, u); i < end; i++) {
          if (finite[i] === 0) continue;
          const g = combination[i];
          const over = inverse[i - c.from.inverse];
          const at = i * wide + t * TILE - c.from.near;
          const w = slot[i - c.from.slot] * tableLength + (t * combinations + g) * TILE;
          const x = i * d;
          for (let lane = 0; lane < TILE; lane += LANE) {
            const r0 = near[at + lane] * history[w + lane] * over;
            const r1 = near[at + lane + 1] * history[w + lane + 1] * over;
            const r2 = near[at + lane + 2] * history[w + lane + 2] * over;
            const r3 = near[at + lane + 3] * history[w + lane + 3] * over;
            if (r0 + r1 + r2 + r3 === 0) continue;
            const s0 = (t * TILE + lane) * apart + g * width;
            const s1 = s0 + apart;
            const s2 = s1 + apart;
            const s3 = s2 + apart;
            sums[s0] += r0;
            sums[s1] += r1;
            sums[s2] += r2;
            sums[s3] += r3;
            for (let j = 0; j < d; j++) {
              const value = latent[x + j];
              sums[s0 + 1 + j] += r0 * value;
              sums[s1 + 1 + j] += r1 * value;
              sums[s2 + 1 + j] += r2 * value;
              sums[s3 + 1 + j] += r3 * value;
            }
          }
        }
      },
    },

    // Cluster k's regression, from its sums by combination (a[0] of them): its new centre, and what it moves a cell of
    // each combination by.
    solve: {
      units: S => S.clusters,
      scratch: ['observed', 'place', 'diagonal', 'coupling', 'system', 'left', 'right'],
      sends: (S, b) => b.centres + b.shift,
      writes(S, a, k, P, into) {
        into.write('centres', k * S.d, (k + 1) * S.d);
        for (let g = 0; g < S.combinations; g++) into.write('shift', (g * S.wide + k) * S.d, (g * S.wide + k + 1) * S.d);
      },
      run(c, k, a) {
        solveCluster(c, k, a[0] | 0);
      },
    },

    // Row unit u's corrected rows, and how far they moved, summed by batch. A cell left out is NaN.
    correct: {
      owns: ['near', 'inverse', 'slot'],
      units: S => S.rowUnits,
      scratch: ['row'],
      sends: (S, b) => b.corrected + b.distances,
      writes(S, a, u, P, into) {
        into.write('corrected', unitRowFirst(S, u) * S.d, unitRowEnd(S, u) * S.d);
        into.write('distances', u * S.columns, (u + 1) * S.columns);
      },
      run(c, u) {
        const { d, fields, columns } = c.S;
        const { latent, finite, combination, combinationColumn, corrected, distances, row } = c.v;
        const from = unitRowFirst(c.S, u) + c.step * STEP_ROWS;
        const end = Math.min(unitRowEnd(c.S, u), from + STEP_ROWS);
        for (let i = from; i < end; i++) {
          if (finite[i] === 0) {
            corrected.fill(NaN, i * d, (i + 1) * d);
            continue;
          }
          correctedInto(c, i, row);
          let square = 0;
          for (let j = 0, at = i * d; j < d; j++) {
            const by = row[j] - latent[at + j];
            square += by * by;
            corrected[at + j] = row[j];
          }
          const distance = Math.sqrt(square);
          for (let f = 0; f < fields; f++) distances[u * columns + combinationColumn[combination[i] * fields + f]] += distance;
        }
        return end < unitRowEnd(c.S, u) ? AGAIN : undefined;
      },
    },

    // One unit: each batch's cells and how far they moved on average. Answers that over every cell, and the
    // cells' spread about their mean, from their squared lengths' sum a[1] and the sums of the correction over a[0]
    // combinations (a cell's shares add up to one, so every cluster's sums add up to the rows').
    measure: {
      units: () => 1,
      scratch: ['row'],
      partial: 2,
      sends: (S, b) => b.batchCells + b.moved,
      writes(S, a, u, P, into) {
        into.write('batchCells', 0, S.columns);
        into.write('moved', 0, S.columns);
      },
      run(c, u, a) {
        const { d, clusters, columns, combinations, rowUnits } = c.S;
        const { batchSizes, distances, sums, batchCells, moved, row } = c.v;
        const placed = batchSizes[columns];
        let every = 0;
        for (let column = 0; column < columns; column++) {
          let distance = 0;
          for (let unit = 0; unit < rowUnits; unit++) distance += distances[unit * columns + column];
          batchCells[column] = batchSizes[column];
          moved[column] = batchSizes[column] > 0 ? distance / batchSizes[column] : NaN;
          // Every cell has one batch of the first field.
          if (column < c.params.levels[0]) every += distance;
        }
        c.part[0] = every / placed;
        row.fill(0, 0, d);
        for (let k = 0; k < clusters; k++) {
          for (let g = 0; g < a[0]; g++) for (let j = 0, at = (k * combinations + g) * (1 + d) + 1; j < d; j++) row[j] += sums[at + j];
        }
        let mean = 0;
        for (let j = 0; j < d; j++) mean += (row[j] / placed) * (row[j] / placed);
        c.part[1] = Math.sqrt(Math.max(0, a[1] / placed - mean));
      },
    },
  },

  *plan(S, params) {
    const { sigma, epsilon } = params;
    const [placed, square] = yield ['finite'];
    if (placed === 0) throw new KernelRefusal('latent-not-finite', { cells: S.n });
    const [used, past, outside, varied, batches, batchesOfOne] = yield ['join'];
    if (outside > 0) refuse('harmony-code-outside', `${formatCountOf(outside, 'code')} of the cells ${outside === 1 ? 'is' : 'are'} none of their batch field's.`);
    if (past > 0) refuse('harmony-combinations-past', `the cells have more combinations of the batch fields than the ${S.combinations} said.`);
    if (varied === 0) throw new KernelRefusal('one-batch-left', { cells: placed });
    if (S.clusters > placed) throw new KernelRefusal('clusters-past-cells', { clusters: S.clusters, cells: placed });

    yield ['draw'];
    yield ['race'];
    yield ['start'];
    for (let step = 0; step < START_STEPS; step++) {
      yield ['nearest', step];
      yield ['total', step];
      yield ['centre', step];
    }

    let iterations = 0;
    let settled = false;
    let before = 0;
    while (iterations < S.iterations && !settled) {
      yield ['round', iterations + 1];
      yield ['deal', iterations];
      const [distance, alone] = yield ['assign', iterations];
      const objective = (entropy, diversity) => ((distance + sigma * (entropy + diversity)) * OBJECTIVE_SCALE) / placed;
      yield ['move', 1, 0, used];
      if (iterations === 0) {
        before = objective(alone, (yield ['diversity', used])[0]);
        yield ['record', 0, before];
      }
      yield ['share', -1];
      yield ['move', 0, 1, used];
      let entropy = 0;
      for (let s = 0; s < MOVES; s++) {
        entropy += (yield ['share', s])[0];
        yield ['move', 0, s + 1 < MOVES ? 1 : 0, used];
      }
      const now = objective(entropy, (yield ['diversity', used])[0]);
      yield ['sums'];
      yield ['solve', used];
      iterations++;
      yield ['record', iterations, now];
      const fall = now === before ? 0 : (before - now) / Math.abs(before);
      settled = fall >= 0 && fall < epsilon;
      before = now;
    }
    yield ['correct'];
    const [moved, spread] = yield ['measure', used, square];
    return {
      summary: {
        cells: S.n, placed, nonFinite: S.n - placed, batches, batchesOfOne, combinations: used, clusters: S.clusters,
        iterations, settled: settled ? 1 : 0, moved, spread,
      },
      lengths: { objective: iterations + 1 },
    };
  },

  // In products of a cell's value and a cluster's, where a phase makes them; the rounds in cells times clusters, and the
  // sums and penalties of their tables. The iterations are the most (`atMost`) until a run's summary says them.
  work(S, params, done) {
    const iterations = done === undefined ? S.iterations : done.iterations;
    const decided = done === undefined ? { atMost: true } : {};
    const used = done === undefined ? S.combinations : done.combinations;
    const shares = S.n * S.wide;
    const penalties = PENALTY_SUMS * S.wide * (used + S.columns);
    return [
      { phase: 'finite', count: S.n * S.d, calls: 1 },
      { phase: 'join', count: S.n * S.fields, calls: 1 },
      { phase: 'draw', count: S.clusters, calls: 1 },
      { phase: 'race', count: S.n * S.clusters, calls: 1 },
      { phase: 'start', count: S.clusters * S.d, calls: 1 },
      { phase: 'nearest', count: START_STEPS * shares * S.d, calls: START_STEPS },
      { phase: 'total', count: START_STEPS * S.n * (S.d + S.tiles), calls: START_STEPS },
      { phase: 'centre', count: START_STEPS * S.clusters * S.d, calls: START_STEPS },
      { phase: 'deal', count: iterations * ROUNDS * S.n, calls: iterations, ...decided },
      // Every iteration but the first makes the corrected rows too.
      { phase: 'assign', count: shares * (iterations * (S.d + EXP_PRODUCTS) + (iterations - 1) * S.d), calls: iterations, ...decided },
      { phase: 'share', count: iterations * (ROUNDS * shares + (MOVES + 1) * S.rowUnits * S.tableLength), calls: iterations * (MOVES + 1), ...decided },
      { phase: 'move', count: iterations * ((MOVES + 2) * S.rowUnits * S.wide * used + MOVES * penalties), calls: iterations * (MOVES + 2), ...decided },
      { phase: 'diversity', count: (iterations + 1) * penalties, calls: iterations + 1, ...decided },
      { phase: 'record', count: iterations + 1, calls: iterations + 1, ...decided },
      { phase: 'sums', count: iterations * shares * (1 + S.d), calls: iterations, ...decided },
      { phase: 'solve', count: iterations * S.clusters * ((used * S.fields + S.columns) * S.d + S.order * S.order * (S.order + S.d)), calls: iterations, ...decided },
      { phase: 'correct', count: shares * S.d, calls: 1 },
      { phase: 'measure', count: S.clusters * used * S.d + S.rowUnits * S.columns, calls: 1 },
    ];
  },

  // One worker's nanoseconds for one count of each phase's work, as one of a gang takes it, for a price before this
  // machine has run the program: on 8 workers sharing memory the geometric mean of 100,000 and of 1,000,000 cells of
  // fifty components in a hundred clusters, twelve batches of one field, and on 4 handed over of 100,000, in Node; a
  // phase of one unit, that unit's. A run's own rates take their place.
  rates: {
    shared: { finite: 3.6, join: 31, draw: 2600, race: 9.4, start: 46, nearest: 0.57, total: 6.2, centre: 20, deal: 24, assign: 0.63, share: 12.5, move: 1, diversity: 1.6, record: 100, sums: 0.73, solve: 28, correct: 0.57, measure: 26 },
    handed: { finite: 1.3, join: 35, draw: 2200, race: 3.6, start: 28, nearest: 0.51, total: 6.9, centre: 15, deal: 6.8, assign: 0.6, share: 12, move: 1.8, diversity: 1.6, record: 100, sums: 0.77, solve: 24, correct: 0.54, measure: 27 },
  },

  rounds: { word: 'iteration', most: S => S.iterations, atMost: true },

  examples: [
    {
      name: 'one batch field, a batch of one cell, copies of a cell, a cell at the origin, rows that are not finite',
      params: { d: 5, clusters: 10, levels: [4], theta: [2], sigma: 0.1, fixed: null, iterations: 3, epsilon: 0.01, seed: 0 },
      inputs: rng => exampleInputs(rng, { n: 600, d: 5, levels: [4], single: 3, copies: 9, blank: 3 }),
    },
    {
      name: 'three fields, one of them of a single batch, a fixed penalty, more combinations than cells of some',
      params: { d: 3, clusters: 5, levels: [3, 1, 4], theta: [1, 2, 0.5], sigma: 0.2, fixed: 1, iterations: 2, epsilon: 0, seed: 7 },
      inputs: rng => exampleInputs(rng, { n: 300, d: 3, levels: [3, 1, 4] }),
    },
    {
      name: 'as many clusters as cells, most of them empty at first',
      params: { d: 2, clusters: 12, levels: [2], theta: [2], sigma: 0.1, fixed: null, iterations: 2, epsilon: 0.01, seed: 3, combinations: 2 },
      inputs: rng => exampleInputs(rng, { n: 14, d: 2, levels: [2], copies: 11, blank: 2 }),
    },
    {
      name: 'one cluster',
      params: { d: 4, clusters: 1, levels: [2], theta: [2], sigma: 0.1, fixed: null, iterations: 2, epsilon: 0.01, seed: 1 },
      inputs: rng => exampleInputs(rng, { n: 40, d: 4, levels: [2] }),
    },
  ],
});
