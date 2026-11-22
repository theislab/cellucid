/**
 * @fileoverview The UMAP layout: positions in two or three dimensions for
 * the vertices of a neighbour graph (McInnes, Healy & Melville 2018, "UMAP:
 * Uniform Manifold Approximation and Projection for Dimension Reduction").
 *
 * The forces are UMAP's, as umap-learn computes them (BSD-3-Clause; no code
 * of it is used): an edge pulls its two ends together with
 * `−2ab·d^(2b−2) / (1 + a·d^(2b))`, a vertex is pushed from a vertex drawn
 * at random with `2γb / ((0.001 + d²)(1 + a·d^(2b)))`, each step is clipped
 * to 4 in every coordinate, and the step size (the learning rate) starts at
 * `alpha` and falls linearly to 0 over the epochs. How they are scheduled
 * is the app's own, so that the result does not depend on who computes it:
 *
 * - **Snapshots.** An epoch reads every position from the snapshot the
 *   epoch before wrote and writes the other one. A vertex is moved by the
 *   unit that owns its range and by no other, so an epoch is a function of
 *   the snapshot alone. (umap-learn moves both ends of an edge in place, in
 *   the order its threads reach them.)
 * - **A schedule without state.** With `w′ = w / max w`, an entry fires at
 *   epoch n when `⌊n·w′⌋ > ⌊(n − 1)·w′⌋`: about `epochs · w′` times, as
 *   umap-learn's counters do. An entry under `max w / epochs` never fires.
 * - **A firing** gives its vertex the edge's pull twice (umap-learn applies
 *   an edge from each of its ends, moving both) and `negatives` pushes. All
 *   are computed from the position the vertex had before the firing and
 *   applied as their sum.
 * - **Draws by position.** The vertex a push comes from is the next draw
 *   under the key of (seed, vertex, epoch): no generator is shared.
 * - **A power that is the same bits everywhere**: `det-math.js`'s
 *   `tablePow`, written out in the loop, as the draw is (a call there costs
 *   more than its arithmetic; measured: developer doc 40).
 *
 * The start is the latent space's first principal components
 * (`linalg/sym-eigen.js` on its covariance, summed over fixed ranges of rows
 * so the latent is read in place and never copied), each stretched to
 * [0, 10] as umap-learn stretches a start. A row of the latent with a value
 * that is not finite has no place: its position is NaN, and it moves no
 * other vertex.
 *
 * `umapCurve` gives `a` and `b` for a `min_dist` and a `spread`, as
 * umap-learn's `find_ab_params` does.
 *
 * @module numerics/programs/umap-layout
 */

import { formatCountOf } from '../../utils/format-units.js';
import { POW_TABLE, exp, highWord, log } from '../det-math.js';
import { symmetricEigen, symmetricEigenWorkLength } from '../linalg/sym-eigen.js';
import { defineProgram } from '../program.js';
import { key3 } from '../rng.js';
import { exampleGraph, graphBuffers, graphShapeOf } from './graph-input.js';
import { exampleLatent, rowUnitOf, unitRowEnd, unitRowFirst } from './neighbor-exact.js';

const { TWO_POW, INV_C, LOG_INV_C, EXP_PART, LN2_HI, LN2_LO, LN2_64_HI, LN2_64_LO, INV_LN2_64 } = POW_TABLE;

/** The most vertices of an epoch's unit; a smaller graph has smaller units, so a worker's share is still many. */
const VERTEX_UNIT_MOST = 2 ** 12;
const VERTEX_UNIT_LEAST = 2 ** 6;
/** Units an epoch is cut into at least, where the graph has the vertices. */
const VERTEX_UNITS_WANTED = 64;
/** A step moves a vertex at most this far in each coordinate (umap-learn's clip). */
const STEP_MOST = 4;
/** A start spans this much in each dimension (umap-learn's). */
const START_SPAN = 10;
/**
 * Two positions whose squared distance is under this are one place, and
 * exert no force on each other: it is the least squared distance of two
 * float32 positions that differ (a vertex's own running position is a
 * double, which could come nearer).
 */
const D2_LEAST = 2 ** -298;
/**
 * The largest exponent `b` the power in the loop is right for: with squared
 * distances from `D2_LEAST` up, `d2^b` stays within the tables, which hold
 * powers of two down to 2^-1022.
 */
const B_MOST = 3.4;
/** 2^-32: a 32-bit draw times it is a number of [0, 1). */
const TWO_M32 = 2 ** -32;

/** @returns {never} */
function refuse(words) {
  throw new RangeError(`Program 'umap-layout': ${words}`);
}

/**
 * Vertices of a unit of an epoch, for a graph of `n` vertices.
 *
 * @param {number} n
 * @returns {number}
 */
function vertexUnitOf(n) {
  let vertices = VERTEX_UNIT_LEAST;
  while (vertices < VERTEX_UNIT_MOST && vertices * VERTEX_UNITS_WANTED < n) vertices *= 2;
  return vertices;
}

/** The first vertex of unit `u` of an epoch; unit `u + 1`'s is past its last. */
const vertexFirst = (S, u) => Math.min(S.n, u * S.vertexUnit);

/** Points of the curve fit, and steps of it at most (umap-learn fits 300 points; the fit settles in tens of steps). */
const CURVE_POINTS = 300;
const CURVE_STEPS_MOST = 200;

/**
 * The curve `1 / (1 + a·x^(2b))` nearest, in least squares over 300 points
 * of [0, 3·spread], to the membership a layout aims at: 1 up to `minDist`,
 * then `exp(−(x − minDist) / spread)`. umap-learn's `find_ab_params`; the
 * fit is Levenberg and Marquardt's, from a = b = 1.
 *
 * @param {number} spread - Above 0
 * @param {number} minDist - From 0 to under `3 · spread`
 * @returns {{a: number, b: number}}
 */
export function umapCurve(spread, minDist) {
  if (!(spread > 0) || !Number.isFinite(spread) || !(minDist >= 0) || !(minDist < 3 * spread)) {
    throw new RangeError(`A layout's curve needs a spread above 0 and a min_dist from 0 to under three times it, not ${String(spread)} and ${String(minDist)}.`);
  }
  const x = new Float64Array(CURVE_POINTS);
  const lnX = new Float64Array(CURVE_POINTS);
  const y = new Float64Array(CURVE_POINTS);
  for (let i = 0; i < CURVE_POINTS; i++) {
    x[i] = (i * 3 * spread) / (CURVE_POINTS - 1);
    lnX[i] = i === 0 ? 0 : log(x[i]);
    y[i] = x[i] < minDist ? 1 : exp(-(x[i] - minDist) / spread);
  }
  /** The squared error at (a, b), and with `into` the normal equations' terms. */
  const fit = (a, b, into) => {
    let error = 0;
    if (into !== null) into.fill(0);
    for (let i = 1; i < CURVE_POINTS; i++) {
      const power = exp(2 * b * lnX[i]);
      const value = 1 / (1 + a * power);
      const residual = value - y[i];
      error += residual * residual;
      if (into === null) continue;
      const byA = -power * value * value;
      const byB = 2 * a * lnX[i] * byA;
      into[0] += byA * byA;
      into[1] += byA * byB;
      into[2] += byB * byB;
      into[3] += byA * residual;
      into[4] += byB * residual;
    }
    return error;
  };
  let a = 1;
  let b = 1;
  let damping = 1e-3;
  const terms = new Float64Array(5);
  let error = fit(a, b, terms);
  for (let step = 0; step < CURVE_STEPS_MOST; step++) {
    const [aa, ab, bb, ra, rb] = terms;
    const da = aa * (1 + damping);
    const db = bb * (1 + damping);
    const determinant = da * db - ab * ab;
    const nextA = a - (db * ra - ab * rb) / determinant;
    const nextB = b - (da * rb - ab * ra) / determinant;
    const nextError = nextA > 0 && nextB > 0 ? fit(nextA, nextB, null) : Infinity;
    if (!(nextError <= error)) {
      damping *= 10;
      if (damping > 1e12) break;
      continue;
    }
    const moved = Math.abs(nextA - a) + Math.abs(nextB - b);
    a = nextA;
    b = nextB;
    error = fit(a, b, terms);
    damping /= 10;
    if (moved < 1e-13 * (a + b)) break;
  }
  return { a, b };
}

export const UMAP_LAYOUT = defineProgram({
  id: 'umap-layout',
  wasm: false,

  shape(params, lengths) {
    const { d, dim, epochs, a, b, alpha, gamma, negatives, seed } = params;
    for (const [name, value, least] of /** @type {const} */ ([['d', d, 1], ['epochs', epochs, 1], ['negatives', negatives, 0], ['seed', seed, 0]])) {
      if (!Number.isSafeInteger(value) || value < least) refuse(`${name} is ${String(value)}, not a whole number of ${least} or more.`);
    }
    if (dim !== 2 && dim !== 3) refuse(`a layout has 2 or 3 dimensions, not ${String(dim)}.`);
    if (!(a > 0) || !Number.isFinite(a) || !(b > 0) || !(b <= B_MOST)) refuse(`the curve's a is ${String(a)} and b ${String(b)}: a is above 0, b above 0 and at most ${B_MOST}.`);
    if (!(alpha > 0) || !Number.isFinite(alpha)) refuse(`alpha is ${String(alpha)}, not a learning rate above 0.`);
    if (!(gamma >= 0) || !Number.isFinite(gamma)) refuse(`gamma is ${String(gamma)}, not a number of 0 or more.`);
    const { n, entriesMost } = graphShapeOf('umap-layout', lengths);
    if (lengths.latent !== n * d) refuse(`the latent holds ${formatCountOf(lengths.latent, 'value')}, not ${d} for each of the graph's ${formatCountOf(n, 'vertex', 'vertices')}.`);
    const rowUnit = rowUnitOf(n);
    const vertexUnit = vertexUnitOf(n);
    return {
      n, d, dim, epochs, entriesMost,
      rowUnit, rowUnits: Math.ceil(n / rowUnit),
      vertexUnit, vertexUnits: Math.ceil(n / vertexUnit),
      // A range's sums: its rows, their values, and the upper triangle of their products.
      moments: 1 + d + (d * (d + 1)) / 2,
    };
  },

  buffers: S => ({
    latent: { type: 'f32', length: S.n * S.d, role: 'input', row: S.d },
    ...graphBuffers(S),
    moments: { type: 'f64', length: S.rowUnits * S.moments, role: 'state' },
    // The start's solve: the ranges' sums added, and the work of its eigen problem (`symmetricEigenWorkLength`).
    sums: { type: 'f64', length: S.moments, role: 'scratch' },
    eigen: { type: 'f64', length: symmetricEigenWorkLength(S.d), role: 'scratch' },
    // The latent's mean, then one component a dimension.
    basis: { type: 'f64', length: S.d * (1 + S.dim), role: 'state' },
    pos0: { type: 'f32', length: S.n * S.dim, role: 'state' },
    pos1: { type: 'f32', length: S.n * S.dim, role: 'state' },
    // The snapshot the last epoch wrote: epoch e writes pos1 when e is odd.
    positions: { type: 'f32', length: S.n * S.dim, role: 'output', row: S.dim, over: (S.epochs - 1) & 1 ? 'pos1' : 'pos0' },
  }),

  phases: {
    // A range of rows: how many are finite, their sums and the sums of their products.
    moments: {
      units: S => S.rowUnits,
      scratch: [],
      sends: (S, b) => b.moments,
      writes: (S, a, u, P, into) => into.write('moments', u * S.moments, (u + 1) * S.moments),
      run(c, u) {
        const { d } = c.S;
        const { latent, moments } = c.v;
        const from = unitRowFirst(c.S, u);
        const to = unitRowEnd(c.S, u);
        const count = u * c.S.moments;
        const sums = count + 1;
        const products = sums + d;
        for (let i = from; i < to; i++) {
          const row = i * d;
          let finite = 0;
          for (let t = 0; t < d; t++) finite += latent[row + t] - latent[row + t];
          if (finite !== 0) continue;
          moments[count]++;
          let pair = products;
          for (let t = 0; t < d; t++) {
            const value = latent[row + t];
            moments[sums + t] += value;
            for (let other = t; other < d; other++) moments[pair++] += value * latent[row + other];
          }
        }
      },
    },

    // One unit: the ranges' sums added in range order, the covariance, its leading eigenvectors.
    solve: {
      units: () => 1,
      scratch: ['eigen', 'sums'],
      sends: (S, b) => b.basis,
      writes: (S, a, u, P, into) => into.write('basis', 0, S.d * (1 + S.dim)),
      partial: 1,
      run(c) {
        const { d, dim, rowUnits } = c.S;
        const { moments, basis, sums: total, eigen } = c.v;
        total.fill(0);
        for (let u = 0; u < rowUnits; u++) {
          for (let at = 0; at < total.length; at++) total[at] += moments[u * total.length + at];
        }
        const placed = total[0];
        c.part[0] = placed;
        if (placed === 0) return;
        for (let t = 0; t < d; t++) basis[t] = total[1 + t] / placed;
        // The covariance is built where the eigen problem reduces it (its upper triangle, which is all it reads: the
        // first d² of its work), and its vectors are answered over it.
        let pair = 1 + d;
        for (let t = 0; t < d; t++) {
          for (let other = t; other < d; other++) {
            eigen[t * d + other] = placed > 1 ? (total[pair] - placed * basis[t] * basis[other]) / (placed - 1) : 0;
            pair++;
          }
        }
        symmetricEigen(eigen, d, eigen);
        // A latent of fewer dimensions than the layout leaves the layout's last ones flat.
        for (let x = 0; x < Math.min(dim, d) * d; x++) basis[d + x] = eigen[x];
      },
    },

    // A range of rows onto the components, in float32; and the extremes of each dimension.
    project: {
      units: S => S.rowUnits,
      scratch: [],
      sends: (S, b) => b.pos0,
      writes: (S, a, u, P, into) => into.write('pos0', unitRowFirst(S, u) * S.dim, unitRowEnd(S, u) * S.dim),
      partial: 7,
      merged: 7,
      merge(parts, units, out) {
        for (let t = 1; t < 7; t += 2) {
          out[t] = Infinity;
          out[t + 1] = -Infinity;
        }
        for (let u = 0; u < units; u++) {
          if (parts[u * 7] === 0) continue;
          out[0] += parts[u * 7];
          for (let t = 1; t < 7; t += 2) {
            out[t] = Math.min(out[t], parts[u * 7 + t]);
            out[t + 1] = Math.max(out[t + 1], parts[u * 7 + t + 1]);
          }
        }
      },
      run(c, u) {
        const { d, dim } = c.S;
        const { latent, basis, pos0 } = c.v;
        const from = unitRowFirst(c.S, u);
        const to = unitRowEnd(c.S, u);
        const { part } = c;
        for (let t = 1; t < 7; t += 2) {
          part[t] = Infinity;
          part[t + 1] = -Infinity;
        }
        for (let i = from; i < to; i++) {
          const row = i * d;
          let finite = 0;
          for (let t = 0; t < d; t++) finite += latent[row + t] - latent[row + t];
          if (finite !== 0) {
            pos0.fill(NaN, i * dim, (i + 1) * dim);
            continue;
          }
          part[0]++;
          for (let axis = 0; axis < dim; axis++) {
            const component = d * (1 + axis);
            let sum = 0;
            for (let t = 0; t < d; t++) sum += (latent[row + t] - basis[t]) * basis[component + t];
            const value = Math.fround(sum);
            pos0[i * dim + axis] = value;
            if (value < part[1 + 2 * axis]) part[1 + 2 * axis] = value;
            if (value > part[2 + 2 * axis]) part[2 + 2 * axis] = value;
          }
        }
      },
    },

    // Each dimension stretched to [0, START_SPAN], in place: the call's arguments are its least and its span's factor.
    stretch: {
      units: S => S.rowUnits,
      scratch: [],
      sends: (S, b) => b.pos0,
      writes: (S, a, u, P, into) => into.write('pos0', unitRowFirst(S, u) * S.dim, unitRowEnd(S, u) * S.dim),
      run(c, u, a) {
        const { dim } = c.S;
        const { pos0 } = c.v;
        const from = unitRowFirst(c.S, u);
        const to = unitRowEnd(c.S, u);
        for (let i = from; i < to; i++) {
          for (let axis = 0; axis < dim; axis++) pos0[i * dim + axis] = (pos0[i * dim + axis] - a[2 * axis]) * a[2 * axis + 1];
        }
      },
    },

    // The graph's largest weight.
    weightMost: {
      units: S => S.vertexUnits,
      scratch: [],
      sends: () => 0,
      writes: () => {},
      partial: 1,
      merged: 1,
      merge(parts, units, out) {
        for (let u = 0; u < units; u++) out[0] = Math.max(out[0], parts[u]);
      },
      run(c, u) {
        const { indptr, data } = c.v;
        const from = vertexFirst(c.S, u);
        const to = vertexFirst(c.S, u + 1);
        let most = 0;
        for (let e = indptr[from], end = indptr[to]; e < end; e++) {
          if (data[e] > most) most = data[e];
        }
        c.part[0] = most;
      },
    },

    // One epoch of a range of vertices: `a` is the epoch and the graph's largest weight.
    epoch: {
      units: S => S.vertexUnits,
      scratch: [],
      sends: (S, b) => Math.max(b.pos0, b.pos1),
      weight: (S, a, u) => vertexFirst(S, u + 1) - vertexFirst(S, u),
      writes: (S, a, u, P, into) => into.write(a[0] & 1 ? 'pos1' : 'pos0', vertexFirst(S, u) * S.dim, vertexFirst(S, u + 1) * S.dim),
      partial: 1,
      run(c, u, call) {
        // Read by index: an engine compiles this loop far worse when the call's arguments are destructured.
        const epoch = call[0];
        const weightMost = call[1];
        const { n, dim, epochs } = c.S;
        const { a, b, alpha, gamma, negatives, seed } = c.params;
        const { indptr, indices, data } = c.v;
        const before = epoch & 1 ? c.v.pos0 : c.v.pos1;
        const after = epoch & 1 ? c.v.pos1 : c.v.pos0;
        const from = vertexFirst(c.S, u);
        const to = vertexFirst(c.S, u + 1);
        const three = dim === 3;
        // The learning rate of this epoch. Times an `alpha` of 1 it is the same double as without it.
        const rate = alpha * (1 - epoch / epochs);
        const perWeight = weightMost > 0 ? 1 / weightMost : 0;
        const least = 1 / epochs;
        const pull = -2 * a * b;
        const push = 2 * gamma * b;
        const earlier = epoch - 1;
        let fired = 0;
        for (let v = from; v < to; v++) {
          const own = v * dim;
          let x = before[own];
          let y = before[own + 1];
          let z = three ? before[own + 2] : 0;
          const key = key3(seed, v, epoch);
          let drawn = 0;
          for (let e = indptr[v], end = indptr[v + 1]; e < end; e++) {
            const w = data[e] * perWeight;
            if (w < least || Math.floor(epoch * w) <= Math.floor(earlier * w)) continue;
            fired++;
            let sx = 0;
            let sy = 0;
            let sz = 0;
            // Step 0 is the edge's pull, the others the pushes; all from the position before the firing.
            for (let step = 0; step <= negatives; step++) {
              let other = indices[e];
              if (step > 0) {
                // rng.js `below(draw(key, drawn), n)`, written out: the calls cost a quarter of the loop in one engine.
                // Times 2^-32 is the division by 2^32, exactly.
                let h = (key + Math.imul(drawn++, 0x9e3779b9)) | 0;
                h ^= h >>> 16;
                h = Math.imul(h, 0x85ebca6b);
                h ^= h >>> 13;
                h = Math.imul(h, 0xc2b2ae35);
                h ^= h >>> 16;
                other = Math.floor((h >>> 0) * n * TWO_M32);
                if (other === v) continue;
              }
              const there = other * dim;
              const dx = x - before[there];
              const dy = y - before[there + 1];
              const dz = three ? z - before[there + 2] : 0;
              const d2 = dx * dx + dy * dy + dz * dz;
              if (!(d2 >= D2_LEAST)) continue;
              // power = d2^b: det-math.js `tablePow`, for a normal d2.
              const high = highWord(d2);
              const pe = ((high >>> 20) & 0x7ff) - 1023;
              const pj = (high >>> 13) & 127;
              const pt = d2 * TWO_POW[1024 - pe] * INV_C[pj] - 1;
              const pl = pt * (1 + pt * (-0.5 + pt * (0.3333333333333333 - pt * 0.25)));
              const py = b * (pe * LN2_HI + ((pl - LOG_INV_C[pj]) + pe * LN2_LO));
              const pk = Math.floor(py * INV_LN2_64 + 0.5);
              const pr = (py - pk * LN2_64_HI) - pk * LN2_64_LO;
              const pi = pk & 63;
              const power = (1 + pr * (1 + pr * (0.5 + pr * 0.16666666666666666))) * EXP_PART[pi] * TWO_POW[(pk - pi) / 64 + 1024];
              let force;
              let size;
              if (step === 0) {
                force = (pull * power) / (d2 * (a * power + 1));
                size = 2 * rate;
              } else {
                force = push / ((0.001 + d2) * (a * power + 1));
                size = rate;
              }
              const gx = force * dx;
              const gy = force * dy;
              sx += (gx > STEP_MOST ? STEP_MOST : gx < -STEP_MOST ? -STEP_MOST : gx) * size;
              sy += (gy > STEP_MOST ? STEP_MOST : gy < -STEP_MOST ? -STEP_MOST : gy) * size;
              if (three) {
                const gz = force * dz;
                sz += (gz > STEP_MOST ? STEP_MOST : gz < -STEP_MOST ? -STEP_MOST : gz) * size;
              }
            }
            x += sx;
            y += sy;
            z += sz;
          }
          after[own] = x;
          after[own + 1] = y;
          if (three) after[own + 2] = z;
        }
        c.part[0] = fired;
      },
    },
  },

  *plan(S) {
    yield ['moments'];
    const placed = (yield ['solve'])[0];
    const extremes = yield ['project'];
    // A dimension every placed cell has one value in (or no placed cell) is put at 0.
    const stretch = [];
    for (let axis = 0; axis < 3; axis++) {
      const low = extremes[1 + 2 * axis];
      const high = extremes[2 + 2 * axis];
      stretch.push(high > low ? low : 0, high > low ? START_SPAN / (high - low) : 0);
    }
    yield ['stretch', ...stretch];
    const weightMost = (yield ['weightMost'])[0];
    let firings = 0;
    for (let epoch = 1; epoch < S.epochs; epoch++) firings += (yield ['epoch', epoch, weightMost])[0];
    return { summary: { vertices: S.n, placed, nonFinite: S.n - placed, epochs: S.epochs, firings, weightMost } };
  },

  // The start in latent values (each read with its row's others, then once more); the epochs in entries scanned.
  work: S => [
    { phase: 'moments', count: (S.n * S.d * (S.d + 1)) / 2 },
    // The spread's eigenvectors, of a d × d matrix.
    { phase: 'solve', count: S.d * S.d * S.d },
    { phase: 'project', count: S.n * S.d * S.dim },
    { phase: 'stretch', count: S.n * S.dim },
    { phase: 'weightMost', count: S.entriesMost },
    { phase: 'epoch', count: (S.epochs - 1) * S.entriesMost },
  ],

  // One worker's nanoseconds for one count of each phase's work, as one of a gang of every worker the pool runs takes
  // it (the gang's time a count, times its workers), for a price before this machine has run the program: the
  // geometric mean of what Suo and the PBMC, the datasets of workflow 1 at either end of its sizes, measured in
  // Chromium, so the first price of either is off by the same factor at most; a phase only one of them reaches, its
  // own (developer doc 40). The first run's own rates take their place.
  // Handed over, an epoch also costs what its positions take to reach the other workers.
  rates: {
    shared: { moments: 3.2, solve: 98, project: 8.7, stretch: 87, weightMost: 7.4, epoch: 76 },
    handed: { moments: 3.7, solve: 110, project: 11, stretch: 110, weightMost: 10, epoch: 110 },
  },

  examples: [
    {
      name: 'groups in two dimensions, vertices with no edge, spare room after the entries',
      params: { d: 5, dim: 2, epochs: 14, a: 0.5830300205483709, b: 1.334166992455648, alpha: 1, gamma: 1, negatives: 5, seed: 0 },
      inputs: rng => ({ latent: exampleLatent(rng, 420, 5), ...exampleGraph(rng, { n: 420, degree: 5, alone: 6, spare: 11 }) }),
    },
    {
      name: 'three dimensions, a tighter curve, weights that are not of [0, 1], rows that are not finite',
      params: { d: 4, dim: 3, epochs: 9, a: 1.5769434601962196, b: 0.8950608779914887, alpha: 1, gamma: 1, negatives: 3, seed: 7 },
      inputs: rng => {
        const latent = exampleLatent(rng, 300, 4);
        latent[17 * 4 + 2] = NaN;
        latent[299 * 4] = Infinity;
        return { latent, ...exampleGraph(rng, { n: 300, degree: 4, weightMost: 37.5 }) };
      },
    },
    {
      name: 'a latent of fewer dimensions than the layout',
      params: { d: 2, dim: 3, epochs: 6, a: 0.5830300205483709, b: 1.334166992455648, alpha: 1, gamma: 1, negatives: 5, seed: 1 },
      inputs: rng => ({ latent: exampleLatent(rng, 90, 2), ...exampleGraph(rng, { n: 90, degree: 3 }) }),
    },
    {
      name: 'a learning rate that starts under 1',
      params: { d: 5, dim: 2, epochs: 11, a: 0.5830300205483709, b: 1.334166992455648, alpha: 0.25, gamma: 1, negatives: 5, seed: 3 },
      inputs: rng => ({ latent: exampleLatent(rng, 260, 5), ...exampleGraph(rng, { n: 260, degree: 5 }) }),
    },
    {
      name: 'fewer vertices than a unit, one epoch: the start itself',
      params: { d: 3, dim: 2, epochs: 1, a: 0.5830300205483709, b: 1.334166992455648, alpha: 1, gamma: 1, negatives: 5, seed: 0 },
      inputs: rng => ({ latent: exampleLatent(rng, 5, 3), ...exampleGraph(rng, { n: 5, groups: 1, degree: 2 }) }),
    },
    {
      name: 'every cell at one place',
      params: { d: 3, dim: 2, epochs: 4, a: 0.5830300205483709, b: 1.334166992455648, alpha: 1, gamma: 1, negatives: 5, seed: 0 },
      inputs: rng => ({ latent: new Float32Array(12 * 3).fill(2.5), ...exampleGraph(rng, { n: 12, groups: 2, degree: 3 }) }),
    },
    {
      name: 'one vertex',
      params: { d: 3, dim: 2, epochs: 5, a: 0.5830300205483709, b: 1.334166992455648, alpha: 1, gamma: 1, negatives: 5, seed: 0 },
      inputs: rng => ({ latent: exampleLatent(rng, 1, 3), indptr: new Int32Array(2), indices: new Int32Array(0), data: new Float32Array(0) }),
    },
    {
      name: 'no vertex',
      params: { d: 3, dim: 2, epochs: 5, a: 0.5830300205483709, b: 1.334166992455648, alpha: 1, gamma: 1, negatives: 5, seed: 0 },
      inputs: () => ({ latent: new Float32Array(0), indptr: new Int32Array(1), indices: new Int32Array(0), data: new Float32Array(0) }),
    },
  ],
});
