/**
 * @fileoverview Palantir's pseudotime (Setty et al. 2019, "Characterization
 * of cell fate probabilities in single-cell data with Palantir",
 * Supplementary Note 1, eqs. 10–13): each cell's distance from the start,
 * refined by the perspectives of the waypoints, from the shortest paths of
 * every waypoint to every cell (`D`, `shortest-paths.js`; its rows are the
 * waypoints, the start first, `waypoints.js`).
 *
 * The details the paper leaves open are taken as Palantir 1.4.6 settles them
 * (`palantir.core._compute_pseudotime`, read as a reference; GPL, and
 * nothing of it is copied):
 *
 * - **The weights.** A waypoint `w` weighs on cell `i` by a Gaussian of
 *   their distance, normalised over the waypoints:
 *   `W_wi = exp(−D_wi² / 2h²) / Σ_w′ exp(−D_w′i² / 2h²)`, with the bandwidth
 *   `h = 1.06 · sd(D) · N^(−1/5)` (Silverman's rule: `sd` the standard
 *   deviation of every entry of `D`, `N` how many there are). Each cell's
 *   weights are computed with its nearest waypoint's exponent factored out
 *   (`m_i`, its least distance to a waypoint), so a cell far from every
 *   waypoint still has weights: the softmax Palantir takes.
 * - **The perspective** of waypoint `w` on cell `i` is `τ_w + D_wi` where
 *   the cell is not before it (`τ_i ≥ τ_w`), else `τ_w − D_wi`; the start's
 *   is always `0 + D_si`. The start's own `τ` is held at 0 in every
 *   perspective; every other waypoint's `τ_w` is its cell's `τ`.
 * - **The refinement.** `τ⁽⁰⁾` is the start's row of `D`; then
 *   `τ⁽ᵗ⁺¹⁾_i = Σ_w W_wi · perspective`, every cell at once, until the
 *   Pearson correlation of two successive pseudotimes over the cells passes
 *   0.9999, or `maxIterations − 1` refinements are made.
 * - **The pseudotime** is the last `τ` less its least value, over its range.
 *
 * Where Cellucid says more: a cell no path from the start reaches (`D` at
 * infinity) has no pseudotime (NaN) and is in no sum; a waypoint at infinity
 * from a cell does not weigh on it; the standard deviation and `N` are of the
 * finite entries; a bandwidth of 0 (every distance one value) weighs a cell
 * by its nearest waypoints alone, the Gaussian's limit; one cell's pseudotime
 * is 0.
 *
 * **`D` is a stream** (`engine/README.md`, "An output stream"), held in the
 * arena or spilled and read back, a block of waypoint rows a call. A cell's
 * new `τ` needs its whole column, so each refinement is one traversal of
 * `D`: the first finds each cell's nearest waypoint, its `τ⁽⁰⁾` and the
 * moments of `D`, each later one makes a refinement. A unit is a range of
 * cells, and owns its cells' sums, which it adds to row by row in ascending
 * row of `D`, so a sum is the same however `D` is cut into blocks and
 * whichever worker runs the unit; the sums over cells are folded in unit
 * order. Developer doc 40, the trajectory's numerics, has why the iteration runs on every cell (the
 * paper's own stopping rule, Palantir's) rather than on the waypoints
 * alone.
 *
 * Inputs: `sources` (i32: the cell of each row of `D`, the start first),
 * the stream `D` (`DHead`, `DRows`: f32, a row of `n` a waypoint). Outputs:
 * `pseudotime` (f32, n), `nearest` (f64, n: each cell's least distance to a
 * waypoint, Infinity where none reaches it), `bandwidth` (f64, 1). Summary:
 * `cells`, `reached`, `iterations` (refinements made), `converged` (1 where
 * the correlation passed the bar), `correlation` (the last one), `bandwidth`.
 *
 * @module numerics/programs/palantir-order
 */

import { formatCountOf } from '../../utils/format-units.js';
import { expOfNonPositive, pow } from '../det-math.js';
import { rowsInput } from '../engine/handoff.js';
import { defineProgram } from '../program.js';

/** Cells a unit holds the sums of: a cut of the data, not of the workers. */
const CELLS_A_UNIT = 2048;

/** The Pearson correlation of two successive pseudotimes past which the refinement ends (Palantir's). */
const CONVERGED_ABOVE = 0.9999;

/** Silverman's rule of thumb: the bandwidth is this times the standard deviation times `N^(−1/5)`. */
const SILVERMAN = 1.06;

/** The sums `acc` holds a cell: its weights', and its weighted perspectives'. */
const ACC = 2;

/** The moments `moments` holds a cell: its finite distances' count, sum and sum of squares. */
const MOMENTS = 3;

/** The first cell of unit `u`. @param {number} u */
const cellFirst = u => u * CELLS_A_UNIT;

/** Past the last cell of unit `u`. @param {{n: number}} S @param {number} u */
const cellEnd = (S, u) => Math.min(S.n, (u + 1) * CELLS_A_UNIT);

/**
 * Where unit `u`'s first cell's `width` elements are in the worker's owned buffer `name`, which holds from element
 * `c.from[name]` on (its own units' parts, or 0 where it is whole: `../program.js` `ownedOf`).
 *
 * @param {import('../program.js').UnitContext} c
 * @param {string} name
 * @param {number} u
 * @param {number} width
 */
const ownAt = (c, name, u, width) => u * CELLS_A_UNIT * width - c.from[name];

/** @returns {never} */
function refuse(code, words) {
  throw Object.assign(new RangeError(`Program 'palantir-order': ${words}`), { code });
}

/**
 * The bandwidth of Palantir's weights from the moments of the finite
 * entries of `D` (module overview): `1.06 · sd · count^(−1/5)`, the
 * standard deviation of the population; 0 where there is no entry.
 *
 * @param {number} count
 * @param {number} sum
 * @param {number} sumSquares
 * @returns {number}
 */
function palantirBandwidth(count, sum, sumSquares) {
  if (count === 0) return 0;
  const mean = sum / count;
  const variance = Math.max(0, (sumSquares - sum * mean) / count);
  return SILVERMAN * Math.sqrt(variance) * pow(count, -0.2);
}

/**
 * Cell `i`'s weight from a waypoint at distance `d`, unnormalised, its
 * nearest waypoint at distance `m`: `exp((m² − d²) · h)`, with
 * `h = 1/(2 · bandwidth²)`; 1 at the nearest, and where the bandwidth is 0
 * (`h` infinite) 0 at any other distance.
 *
 * @param {number} d
 * @param {number} m
 * @param {number} h
 */
export const palantirWeight = (d, m, h) => expOfNonPositive(d === m ? 0 : (m * m - d * d) * h);

export const PALANTIR_ORDER = defineProgram({
  id: 'palantir-order',
  wasm: false,
  streams: { D: { traversals: (S, params) => params.maxIterations, fewest: (S, params) => (params.maxIterations > 1 ? 2 : 1) } },

  shape(params, lengths, { D }) {
    const { maxIterations } = params;
    if (!Number.isSafeInteger(maxIterations) || maxIterations < 1) refuse('palantir-order-max-iterations', `maxIterations is 1 or more, not ${String(maxIterations)}.`);
    if (lengths.sources !== D.rows) refuse('palantir-order-sources-length', `sources names ${formatCountOf(lengths.sources ?? 0, 'waypoint')}, and D holds ${formatCountOf(D.rows, 'row')}: one a waypoint.`);
    if (D.rows === 0) refuse('palantir-order-no-row', 'D holds no row: the start is its first.');
    const n = D.row;
    return { n, rows: D.rows, blocks: D.blocks, blockRows: D.blockRows, units: Math.ceil(n / CELLS_A_UNIT) };
  },

  buffers: S => ({
    sources: { type: 'i32', length: S.rows, role: 'input' },
    DHead: { type: 'i32', length: 4, role: 'stream', stream: 'D' },
    DRows: { type: 'f32', length: S.blockRows * S.n, role: 'stream', stream: 'D' },
    // A unit's cells': the least distance to a waypoint, the moments of their distances, the refinement's two sums.
    near: { type: 'f64', length: S.units * CELLS_A_UNIT, role: 'state', owned: { by: S.units, row: CELLS_A_UNIT } },
    moments: { type: 'f64', length: S.units * CELLS_A_UNIT * MOMENTS, role: 'state', owned: { by: S.units, row: CELLS_A_UNIT * MOMENTS } },
    acc: { type: 'f64', length: S.units * CELLS_A_UNIT * ACC, role: 'state', owned: { by: S.units, row: CELLS_A_UNIT * ACC } },
    // The pseudotime before and after a refinement, every cell's, each refinement writing the other.
    tau0: { type: 'f64', length: S.n, role: 'state' },
    tau1: { type: 'f64', length: S.n, role: 'state' },
    pseudotime: { type: 'f32', length: S.n, role: 'output' },
    nearest: { type: 'f64', length: S.n, role: 'output' },
    bandwidth: { type: 'f64', length: 1, role: 'output' },
  }),

  phases: {
    // Block a[0] of the first traversal: each cell's nearest waypoint and its distances' moments; the start's row, τ⁽⁰⁾.
    scan: {
      stream: 'D',
      reads: (S, a, u, P, into) => into.minors(cellFirst(u), cellEnd(S, u)),
      owns: ['near', 'moments'],
      units: S => S.units,
      scratch: [],
      sends: (S, b) => b.tau0,
      writes: (S, a, u, P, into) => {
        into.write('near', u * CELLS_A_UNIT, (u + 1) * CELLS_A_UNIT);
        into.write('moments', u * CELLS_A_UNIT * MOMENTS, (u + 1) * CELLS_A_UNIT * MOMENTS);
        if (a[0] === 0) into.write('tau0', cellFirst(u), cellEnd(S, u));
      },
      run(c, u, a) {
        const { DHead, DRows, near, moments, tau0 } = c.v;
        const first = cellFirst(u);
        const end = cellEnd(c.S, u);
        const own = ownAt(c, 'near', u, 1);
        const ownMoments = ownAt(c, 'moments', u, MOMENTS);
        if (a[0] === 0) {
          for (let i = first; i < end; i++) {
            near[own + i - first] = Infinity;
            const at = ownMoments + (i - first) * MOMENTS;
            moments[at] = 0;
            moments[at + 1] = 0;
            moments[at + 2] = 0;
          }
        }
        const top = DHead[0];
        for (let r = top, stop = DHead[1]; r < stop; r++) {
          const row = (r - top) * c.row.DRows - c.from.DRows;
          for (let i = first; i < end; i++) {
            const d = DRows[row + i];
            if (r === 0) tau0[i] = d < Infinity ? d : NaN;
            if (!(d < Infinity)) continue;
            const mine = own + i - first;
            if (d < near[mine]) near[mine] = d;
            const at = ownMoments + (i - first) * MOMENTS;
            moments[at]++;
            moments[at + 1] += d;
            moments[at + 2] += d * d;
          }
        }
      },
    },

    // The moments of D, a unit's cells in order: their count, sum and sum of squares.
    moments: {
      owns: ['moments'],
      units: S => S.units,
      scratch: [],
      sends: () => 0,
      writes: () => {},
      partial: MOMENTS,
      run(c, u) {
        const { moments } = c.v;
        const own = ownAt(c, 'moments', u, MOMENTS);
        for (let i = cellFirst(u), end = cellEnd(c.S, u); i < end; i++) {
          const at = own + (i - cellFirst(u)) * MOMENTS;
          c.part[0] += moments[at];
          c.part[1] += moments[at + 1];
          c.part[2] += moments[at + 2];
        }
      },
    },

    // Block a[0] of a refinement's traversal: each reached cell's weights and weighted perspectives, added row by row;
    // a[1] is the bandwidth, a[2] which τ is the one refined (0: tau0).
    update: {
      stream: 'D',
      reads: (S, a, u, P, into) => into.minors(cellFirst(u), cellEnd(S, u)),
      owns: ['acc', 'near'],
      units: S => S.units,
      scratch: [],
      sends: () => 0,
      writes: (S, a, u, P, into) => into.write('acc', u * CELLS_A_UNIT * ACC, (u + 1) * CELLS_A_UNIT * ACC),
      run(c, u, a) {
        const { blocks } = c.S;
        const { DHead, DRows, sources, near, acc } = c.v;
        const tau = a[2] === 0 ? c.v.tau0 : c.v.tau1;
        const h = 0.5 / (a[1] * a[1]);
        const first = cellFirst(u);
        const end = cellEnd(c.S, u);
        const own = ownAt(c, 'near', u, 1);
        const ownAcc = ownAt(c, 'acc', u, ACC);
        if (a[0] % blocks === 0) acc.fill(0, ownAcc, ownAcc + (end - first) * ACC);
        const top = DHead[0];
        for (let r = top, stop = DHead[1]; r < stop; r++) {
          const row = (r - top) * c.row.DRows - c.from.DRows;
          // The start's perspective is from 0, and adds its distance to every cell.
          const start = r === 0;
          const tw = start ? 0 : tau[sources[r]];
          for (let i = first; i < end; i++) {
            const d = DRows[row + i];
            const ti = tau[i];
            if (!(d < Infinity) || !(ti - ti === 0)) continue;
            const e = palantirWeight(d, near[own + i - first], h);
            if (e === 0) continue;
            const at = ownAcc + (i - first) * ACC;
            acc[at] += e;
            acc[at + 1] += e * (!start && ti < tw ? tw - d : tw + d);
          }
        }
      },
    },

    // The refined τ of a unit's cells, into the other τ (a[0] the one refined); answers the cells refined, and the
    // sums of their τ before and after.
    step: {
      owns: ['acc'],
      units: S => S.units,
      scratch: [],
      sends: (S, b) => b.tau0,
      writes: (S, a, u, P, into) => into.write(a[0] === 0 ? 'tau1' : 'tau0', cellFirst(u), cellEnd(S, u)),
      partial: 3,
      run(c, u, a) {
        const { acc } = c.v;
        const before = a[0] === 0 ? c.v.tau0 : c.v.tau1;
        const after = a[0] === 0 ? c.v.tau1 : c.v.tau0;
        const first = cellFirst(u);
        const own = ownAt(c, 'acc', u, ACC);
        for (let i = first, end = cellEnd(c.S, u); i < end; i++) {
          const at = own + (i - first) * ACC;
          const weight = acc[at];
          const value = weight > 0 ? acc[at + 1] / weight : NaN;
          after[i] = value;
          if (!(value - value === 0)) continue;
          c.part[0]++;
          c.part[1] += before[i];
          c.part[2] += value;
        }
      },
    },

    // The Pearson correlation's sums about the means (a[1] before, a[2] after; a[0] the τ refined).
    correlate: {
      units: S => S.units,
      scratch: [],
      sends: () => 0,
      writes: () => {},
      partial: 3,
      run(c, u, a) {
        const before = a[0] === 0 ? c.v.tau0 : c.v.tau1;
        const after = a[0] === 0 ? c.v.tau1 : c.v.tau0;
        // Read once a unit: a call's arguments are a frozen array, which JavaScriptCore reads far slower than a local.
        const meanBefore = a[1];
        const meanAfter = a[2];
        for (let i = cellFirst(u), end = cellEnd(c.S, u); i < end; i++) {
          const y = after[i];
          if (!(y - y === 0)) continue;
          const dx = before[i] - meanBefore;
          const dy = y - meanAfter;
          c.part[0] += dx * dy;
          c.part[1] += dx * dx;
          c.part[2] += dy * dy;
        }
      },
    },

    // The reached cells of τ a[0], and its least and largest value.
    range: {
      units: S => S.units,
      scratch: [],
      sends: () => 0,
      writes: () => {},
      partial: 3,
      merged: 3,
      merge(parts, units, out) {
        out[1] = Infinity;
        out[2] = -Infinity;
        for (let u = 0; u < units; u++) {
          out[0] += parts[3 * u];
          if (parts[3 * u + 1] < out[1]) out[1] = parts[3 * u + 1];
          if (parts[3 * u + 2] > out[2]) out[2] = parts[3 * u + 2];
        }
      },
      run(c, u, a) {
        const tau = a[0] === 0 ? c.v.tau0 : c.v.tau1;
        c.part[1] = Infinity;
        c.part[2] = -Infinity;
        for (let i = cellFirst(u), end = cellEnd(c.S, u); i < end; i++) {
          const value = tau[i];
          if (!(value - value === 0)) continue;
          c.part[0]++;
          if (value < c.part[1]) c.part[1] = value;
          if (value > c.part[2]) c.part[2] = value;
        }
      },
    },

    // The outputs: τ a[0] less a[1] over a[2], each cell's nearest waypoint, and the bandwidth (a[3]).
    finish: {
      owns: ['near'],
      units: S => S.units,
      scratch: [],
      sends: (S, b) => b.pseudotime + b.nearest + b.bandwidth,
      writes: (S, a, u, P, into) => {
        into.write('pseudotime', cellFirst(u), cellEnd(S, u));
        into.write('nearest', cellFirst(u), cellEnd(S, u));
        if (u === 0) into.write('bandwidth', 0, 1);
      },
      run(c, u, a) {
        const { near, pseudotime, nearest, bandwidth } = c.v;
        const tau = a[0] === 0 ? c.v.tau0 : c.v.tau1;
        const least = a[1];
        const span = a[2];
        const first = cellFirst(u);
        const own = ownAt(c, 'near', u, 1);
        for (let i = first, end = cellEnd(c.S, u); i < end; i++) {
          const value = tau[i];
          pseudotime[i] = value - value === 0 ? Math.fround(span > 0 ? (value - least) / span : 0) : NaN;
          nearest[i] = near[own + i - first];
        }
        if (u === 0) bandwidth[0] = a[3];
      },
    },
  },

  *plan(S, params) {
    const { blocks } = S;
    for (let b = 0; b < blocks; b++) yield ['scan', b];
    const moments = yield ['moments'];
    const bandwidth = palantirBandwidth(moments[0], moments[1], moments[2]);
    let refined = 0;
    let iterations = 0;
    let converged = 0;
    let correlation = NaN;
    for (let t = 1; t < params.maxIterations; t++) {
      yield ['round', t];
      for (let b = 0; b < blocks; b++) yield ['update', t * blocks + b, bandwidth, refined];
      // A call's answer is the plan's until its next call: what the plan keeps of it is read now.
      const sums = yield ['step', refined];
      const cells = sums[0];
      const meanBefore = sums[1] / cells;
      const meanAfter = sums[2] / cells;
      const about = yield ['correlate', refined, meanBefore, meanAfter];
      correlation = about[0] / Math.sqrt(about[1] * about[2]);
      refined = 1 - refined;
      iterations++;
      if (correlation > CONVERGED_ABOVE) {
        converged = 1;
        break;
      }
    }
    const range = yield ['range', refined];
    const reached = range[0];
    yield ['finish', refined, range[1], range[2] - range[1], bandwidth];
    return { summary: { cells: S.n, reached, iterations, converged, correlation, bandwidth } };
  },

  // In entries of D and cells: the first traversal and each refinement's read every entry once, the folds over the
  // cells one a cell. The refinements stop where the pseudotime stops changing, so their work is the most
  // (`maxIterations − 1`, `atMost`); handed a run's summary (`done`), the work of the refinements it made.
  work(S, params, done) {
    const refinements = done === undefined ? Math.max(0, params.maxIterations - 1) : done.iterations;
    const decided = done === undefined ? { atMost: true } : {};
    return [
      { phase: 'scan', count: S.rows * S.n, calls: S.blocks },
      { phase: 'moments', count: S.n, calls: 1 },
      { phase: 'update', count: refinements * S.rows * S.n, calls: refinements * S.blocks, ...decided },
      { phase: 'step', count: refinements * S.n, calls: refinements, ...decided },
      { phase: 'correlate', count: refinements * S.n, calls: refinements, ...decided },
      { phase: 'range', count: S.n, calls: 1 },
      { phase: 'finish', count: S.n, calls: 1 },
    ];
  },

  // One worker's nanoseconds for one count of each phase's work, as one of a gang of the pool, for a price before this
  // machine has run the program: what 120,000 cells and 1,198 waypoints measured through the page's pool; the scan's,
  // what a sample of 3,696 cells and one of 561,947 measured; the refinements', the update's from both and the step's
  // and the correlation's from the larger, each at the refinements its run made, handed over in the same proportion
  // to the shared ones as before (developer doc 40, the trajectory's numerics). Handed over, every member is delivered each block of D whole.
  // The first run's own rates take their place.
  rates: {
    shared: { scan: 7, moments: 27.8, update: 13.3, step: 27.7, correlate: 54.6, range: 2.7, finish: 11.8 },
    handed: { scan: 7.9, moments: 42.5, update: 30, step: 34, correlate: 121, range: 17.1, finish: 20.7 },
  },

  rounds: { word: 'refinement', most: (S, params) => Math.max(0, params.maxIterations - 1), atMost: true },

  examples: [
    {
      name: 'a planted Y over two units, D cut seven rows a block',
      params: { maxIterations: 25 },
      inputs: rng => withD(examplePlanted(rng, { n: 3000, waypoints: 40 }), 7),
    },
    {
      name: 'a part the start does not reach, one refinement at most, one row a block',
      params: { maxIterations: 2 },
      inputs: rng => withD(examplePlanted(rng, { n: 400, waypoints: 12, apart: 60 }), 1),
    },
    {
      name: 'every distance 0: a bandwidth of 0, the nearest waypoints alone',
      params: { maxIterations: 4 },
      inputs: () => withD({ sources: Int32Array.of(0, 2), values: new Float32Array(8), n: 4 }, 2),
    },
    {
      name: 'one cell, the start, and no refinement',
      params: { maxIterations: 1 },
      inputs: () => withD({ sources: Int32Array.of(0), values: Float32Array.of(0), n: 1 }, 1),
    },
  ],
});

/**
 * An example's inputs: its waypoints, and `D` as a stream `blockRows` rows a
 * block (any other cut the comparison asks for).
 *
 * @param {{sources: Int32Array, values: Float32Array, n: number}} distances
 * @param {number} blockRows
 */
const withD = ({ sources, values, n }, blockRows) => ({
  sources,
  D: rowsInput(values, { rows: sources.length, row: n, blockRows }, { head: 'DHead', rows: 'DRows' }),
});

/**
 * A planted Y for an example: `n` cells on a stem and two arms in the plane
 * (`space`, two columns), each cell's arc length from the stem's start its
 * `time` (in [0, 1]), with a little noise; `waypoints` of them (the stem's
 * first cell the start, the rest drawn), `D` the Euclidean distance from
 * each waypoint to every cell; and `apart` cells of a second part, far
 * away, at infinity from the Y's waypoints, with one waypoint of their own
 * and no time.
 *
 * @param {{below: (n: number) => number, unit: () => number}} rng
 * @param {{n: number, waypoints: number, apart?: number}} of
 * @returns {{sources: Int32Array, values: Float32Array, n: number, space: Float32Array, time: Float64Array}}
 */
export function examplePlanted(rng, { n, waypoints, apart = 0 }) {
  const total = n + apart;
  const space = new Float32Array(2 * total);
  const time = new Float64Array(total).fill(NaN);
  for (let i = 0; i < n; i++) {
    const t = i / Math.max(1, n - 1);
    const arm = i % 2 === 0 ? 1 : -1;
    time[i] = t;
    space[2 * i] = Math.fround((t < 0.4 ? t : 0.4 + (t - 0.4) * 0.8) + 0.004 * rng.unit());
    space[2 * i + 1] = Math.fround((t < 0.4 ? 0 : arm * (t - 0.4) * 0.6) + 0.004 * rng.unit());
  }
  for (let i = n; i < total; i++) {
    space[2 * i] = Math.fround(5 + rng.unit());
    space[2 * i + 1] = Math.fround(5 + rng.unit());
  }
  const rows = [0];
  while (rows.length < Math.min(waypoints, n)) {
    const cell = 1 + rng.below(n - 1);
    if (!rows.includes(cell)) rows.push(cell);
  }
  if (apart > 0) rows.push(n + rng.below(apart));
  const values = new Float32Array(rows.length * total);
  rows.forEach((w, r) => {
    for (let i = 0; i < total; i++) {
      const dx = space[2 * i] - space[2 * w];
      const dy = space[2 * i + 1] - space[2 * w + 1];
      values[r * total + i] = (w < n) === (i < n) ? Math.fround(Math.sqrt(dx * dx + dy * dy)) : Infinity;
    }
  });
  return { sources: Int32Array.from(rows), values, n: total, space, time };
}
