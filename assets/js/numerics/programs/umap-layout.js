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
 *   an edge from each of its ends, moving both; once in a transform, below)
 *   and `negatives` pushes. All are computed from the position the vertex
 *   had before the firing and applied as their sum.
 * - **Draws by position.** The vertex a push comes from is the next draw
 *   under the key of (seed, vertex, epoch): no generator is shared.
 * - **A power that is the same bits everywhere**: `det-math.js`'s
 *   `tablePow`, written out in the loop, as the draw is (a call there costs
 *   more than its arithmetic; measured: developer doc 40, the numeric library).
 *
 * The start is handed over (`start`: `latent-start.js`, `spectral-start.js`
 * or `paga-start.js` makes it), each of its dimensions stretched to [0, 10]
 * as umap-learn stretches every start. A row of the start with a value
 * that is not finite has no place, whichever program made the start: its
 * position is NaN throughout, and it moves no other vertex.
 *
 * **The transform** (`mode: 'transform'`) places new vertices onto an
 * embedding that is already made, as umap-learn's `UMAP.transform` does
 * (scanpy's `tl.ingest` calls it). The first `fixed` vertices are the
 * embedding's, and `start` holds their positions alone, kept as they are:
 * no stretch, or the new vertices would be placed on another scale than
 * the one the curve `a`, `b` was fitted to. Their rows of the graph are
 * empty; each later row holds a new vertex's entries to the fixed vertices
 * (its neighbours among them and their weights). A new vertex starts at the
 * weighted mean of its neighbours' positions, or at the position of one
 * whose weight is 1 (a neighbour at distance 0), as umap-learn's
 * `init_graph_transform` starts it; a neighbour that has no place adds
 * nothing, and a vertex with no neighbour that has one has no place. An
 * entry to another new vertex counts for nothing, here and after. Then
 * the epochs move the new vertices only: an edge's other end does not move,
 * so a firing gives its vertex the edge's pull once, and the pushes come
 * from fixed vertices alone. umap-learn's transform starts its learning
 * rate at a quarter of a layout's (`TRANSFORM_ALPHA`, which the caller
 * hands over as `alpha`), for `TRANSFORM_EPOCHS` epochs.
 *
 * `umapCurve` gives `a` and `b` for a `min_dist` and a `spread`, as
 * umap-learn's `find_ab_params` does.
 *
 * @module numerics/programs/umap-layout
 */

import { formatCountOf } from '../../utils/format-units.js';
import { POW_TABLE, exp, highWord, log } from '../det-math.js';
import { defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';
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

/** Whether the epochs compute the forces of the curve `a`, `b`. @param {{a: number, b: number}} curve */
export const curveComputed = ({ a, b }) => a > 0 && Number.isFinite(a) && b > 0 && b <= B_MOST;
/** 2^-32: a 32-bit draw times it is a number of [0, 1). */
const TWO_M32 = 2 ** -32;

/** What the program does with its start: lay every vertex out, or place new vertices onto fixed ones. */
const MODES = Object.freeze(['layout', 'transform']);

/**
 * The learning rate a transform's epochs start at: umap-learn's transform
 * starts at a quarter of the model's (`initial_alpha / 4`), and scanpy's
 * `tl.ingest` keeps umap-learn's default rate of 1.
 */
export const TRANSFORM_ALPHA = 0.25;

/** @returns {never} */
function refuse(code, words) {
  throw Object.assign(new RangeError(`Program 'umap-layout': ${words}`), { code });
}

/**
 * Whether row `i` of the start (`dim` values) is finite throughout: the one
 * test of which rows have a place, so the extremes are taken over those rows
 * alone and every other row is NaN throughout, which the epochs pass over (a
 * NaN distance is no force). A row holding an infinity kept as it is would
 * reach its neighbours through infinite distances, as NaN of whatever bits
 * each engine's arithmetic makes.
 */
function rowFinite(start, i, dim) {
  let finite = 0;
  for (let axis = 0; axis < dim; axis++) finite += start[i * dim + axis] - start[i * dim + axis];
  return finite === 0;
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

/** The first vertex of unit `u` of an epoch; unit `u + 1`'s is past its last. The units cover the vertices that move. */
const vertexFirst = (S, u) => Math.min(S.n, S.first + u * S.vertexUnit);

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
    throw Object.assign(new RangeError(`A layout's curve needs a spread above 0 and a min_dist from 0 to under three times it, not ${String(spread)} and ${String(minDist)}.`), { code: 'umap-layout-curve-spread' });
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

/** Of a transform's example: one entry in this many is too faint to fire in any run of a few epochs. */
const EXAMPLE_FAINT_EVERY = 7;

/**
 * A transform's inputs for an example: `fixed` vertices placed in groups
 * (`exampleLatent`), then `moved` new vertices, each near a fixed one and
 * joined to its `k` nearest fixed vertices, nearest first, with the weight
 * `exp(−d / σ)` of its distance (σ the row's mean distance), one entry in
 * `EXAMPLE_FAINT_EVERY` (never a row's nearest) made too faint to fire. The
 * first `exact` new vertices lie at a fixed vertex (a weight of 1); the
 * last `alone` have no entry. `spare` more elements follow the entries,
 * holding values no graph has: a program that read them would show it. The
 * arithmetic is `det-math.js`'s, so every engine draws the same bytes.
 *
 * @param {{unit: () => number, below: (n: number) => number}} rng
 * @param {{fixed: number, moved: number, dim: number, k: number, exact?: number, alone?: number, spare?: number}} of
 * @returns {{start: Float32Array, indptr: Int32Array, indices: Int32Array, data: Float32Array}}
 */
export function exampleTransform(rng, { fixed, moved, dim, k, exact = 0, alone = 0, spare = 0 }) {
  const start = exampleLatent(rng, fixed, dim);
  const n = fixed + moved;
  const joined = Math.min(k, fixed);
  const indptr = new Int32Array(n + 1);
  const indices = new Int32Array(moved * joined + spare).fill(-7);
  const data = new Float32Array(moved * joined + spare).fill(NaN);
  const distances = new Float64Array(fixed);
  const order = Int32Array.from({ length: fixed }, (_, j) => j);
  const point = new Float64Array(dim);
  let entries = 0;
  for (let q = 0; q < moved; q++) {
    if (q < moved - alone) {
      const near = rng.below(fixed);
      for (let axis = 0; axis < dim; axis++) point[axis] = start[near * dim + axis] + (q < exact ? 0 : rng.unit() - 0.5);
      for (let j = 0; j < fixed; j++) {
        let d2 = 0;
        for (let axis = 0; axis < dim; axis++) {
          const delta = point[axis] - start[j * dim + axis];
          d2 += delta * delta;
        }
        distances[j] = Math.sqrt(d2);
      }
      order.sort((left, right) => distances[left] - distances[right] || left - right);
      let mean = 0;
      for (let t = 0; t < joined; t++) mean += distances[order[t]] / joined;
      for (let t = 0; t < joined; t++, entries++) {
        indices[entries] = order[t];
        const weight = mean > 0 ? exp(-distances[order[t]] / mean) : 1;
        data[entries] = Math.fround(t > 0 && entries % EXAMPLE_FAINT_EVERY === 0 ? weight * 1e-4 : weight);
      }
    }
    indptr[fixed + q + 1] = entries;
  }
  return { start, indptr, indices, data };
}

export const UMAP_LAYOUT = defineProgram({
  id: 'umap-layout',
  wasm: false,

  shape(params, lengths) {
    const { dim, epochs, a, b, alpha, gamma, negatives, seed, mode = 'layout', fixed = 0 } = params;
    for (const [name, value, least] of /** @type {const} */ ([['epochs', epochs, 1], ['negatives', negatives, 0], ['seed', seed, 0]])) {
      if (!Number.isSafeInteger(value) || value < least) refuse('umap-layout-count', `${name} is ${String(value)}, not a whole number of ${least} or more.`);
    }
    if (dim !== 2 && dim !== 3) refuse('umap-layout-dimensions', `a layout has 2 or 3 dimensions, not ${String(dim)}.`);
    if (!curveComputed({ a, b })) refuse('umap-layout-curve', `the curve's a is ${String(a)} and b ${String(b)}: a is above 0, b above 0 and at most ${B_MOST}.`);
    if (!(alpha > 0) || !Number.isFinite(alpha)) refuse('umap-layout-alpha', `alpha is ${String(alpha)}, not a learning rate above 0.`);
    if (!(gamma >= 0) || !Number.isFinite(gamma)) refuse('umap-layout-gamma', `gamma is ${String(gamma)}, not a number of 0 or more.`);
    if (!MODES.includes(mode)) refuse('umap-layout-mode', `mode is ${String(mode)}, not one of ${MODES.join(' and ')}.`);
    const { n, entriesMost } = graphShapeOf('umap-layout', lengths);
    const transform = mode === 'transform';
    if (transform) {
      if (!Number.isSafeInteger(fixed) || fixed < 1 || fixed > n) {
        refuse('umap-layout-transform-fixed', `a transform places vertices onto fixed ones: fixed is ${String(fixed)}, not a whole number from 1 to the graph's ${formatCountOf(n, 'vertex', 'vertices')}.`);
      }
    } else if (fixed !== 0) {
      refuse('umap-layout-layout-fixed', `a layout moves every vertex: fixed is ${String(fixed)}, and only a transform holds vertices fixed.`);
    }
    // A layout's start places every vertex; a transform's, the fixed ones alone.
    const started = transform ? fixed : n;
    if (lengths.start !== started * dim) {
      refuse('umap-layout-start-length', `the start holds ${formatCountOf(lengths.start ?? 0, 'value')}, not ${dim} for each of the ${transform ? 'fixed' : 'graph\'s'} ${formatCountOf(started, 'vertex', 'vertices')}.`);
    }
    const rowUnit = rowUnitOf(n);
    // The epochs' units cover the vertices that move: a transform's after its fixed ones.
    const first = transform ? fixed : 0;
    const vertexUnit = vertexUnitOf(n - first);
    return {
      n, dim, epochs, entriesMost,
      transform: transform ? 1 : 0, fixed, first,
      // The vertices a push is drawn from, and how many times the rate a firing's pull moves its vertex by: both of an
      // edge's ends move in a layout (umap-learn applies the edge from each), and only the new one in a transform.
      pushFrom: transform ? fixed : n, pulls: transform ? 1 : 2,
      rowUnit, rowUnits: Math.ceil(n / rowUnit),
      vertexUnit, vertexUnits: Math.ceil((n - first) / vertexUnit),
    };
  },

  buffers: S => ({
    start: { type: 'f32', length: (S.transform ? S.fixed : S.n) * S.dim, role: 'input', row: S.dim },
    ...graphBuffers(S),
    pos0: { type: 'f32', length: S.n * S.dim, role: 'state' },
    pos1: { type: 'f32', length: S.n * S.dim, role: 'state' },
    // The snapshot the last epoch wrote: epoch e writes pos1 when e is odd.
    positions: { type: 'f32', length: S.n * S.dim, role: 'output', row: S.dim, over: (S.epochs - 1) & 1 ? 'pos1' : 'pos0' },
  }),

  phases: {
    // A range of rows of the start: how many are finite, and the extremes of each dimension over them.
    extent: {
      units: S => S.rowUnits,
      scratch: [],
      sends: () => 0,
      writes: () => {},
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
        const { dim } = c.S;
        const { start } = c.v;
        const { part } = c;
        for (let t = 1; t < 7; t += 2) {
          part[t] = Infinity;
          part[t + 1] = -Infinity;
        }
        for (let i = unitRowFirst(c.S, u), to = unitRowEnd(c.S, u); i < to; i++) {
          const row = i * dim;
          if (!rowFinite(start, i, dim)) continue;
          part[0]++;
          for (let axis = 0; axis < dim; axis++) {
            const value = start[row + axis];
            if (value < part[1 + 2 * axis]) part[1 + 2 * axis] = value;
            if (value > part[2 + 2 * axis]) part[2 + 2 * axis] = value;
          }
        }
      },
    },

    // The start, each dimension stretched to [0, START_SPAN]: the call's arguments are each one's least and its span's
    // factor. A row that is not finite throughout is NaN throughout (`rowFinite`).
    stretch: {
      units: S => S.rowUnits,
      scratch: [],
      sends: (S, b) => b.pos0,
      writes: (S, a, u, P, into) => into.write('pos0', unitRowFirst(S, u) * S.dim, unitRowEnd(S, u) * S.dim),
      run(c, u, a) {
        const { dim } = c.S;
        const { start, pos0 } = c.v;
        const from = unitRowFirst(c.S, u);
        const to = unitRowEnd(c.S, u);
        for (let i = from; i < to; i++) {
          if (!rowFinite(start, i, dim)) {
            pos0.fill(NaN, i * dim, (i + 1) * dim);
            continue;
          }
          for (let axis = 0; axis < dim; axis++) pos0[i * dim + axis] = (start[i * dim + axis] - a[2 * axis]) * a[2 * axis + 1];
        }
      },
    },

    // A transform's start, a range of rows: a fixed row as the start holds it, in both snapshots (no epoch writes it); a
    // new row at the position of its first neighbour of weight 1, else at its neighbours' mean weighted by their
    // weights, over the neighbours that have a place and a weight above 0 (none: NaN throughout). Answers the new rows
    // placed and the fixed rows placed.
    transformStart: {
      units: S => S.rowUnits,
      scratch: [],
      sends: S => (S.n + S.fixed) * S.dim * 4,
      writes: (S, a, u, P, into) => {
        const from = unitRowFirst(S, u);
        into.write('pos0', from * S.dim, unitRowEnd(S, u) * S.dim);
        if (from < S.fixed) into.write('pos1', from * S.dim, Math.min(unitRowEnd(S, u), S.fixed) * S.dim);
      },
      partial: 2,
      run(c, u) {
        const { dim, fixed } = c.S;
        const { start, indptr, indices, data, pos0, pos1 } = c.v;
        const three = dim === 3;
        const from = unitRowFirst(c.S, u);
        const to = unitRowEnd(c.S, u);
        let placed = 0;
        let fixedPlaced = 0;
        for (let i = from; i < to; i++) {
          const own = i * dim;
          if (i < fixed) {
            if (!rowFinite(start, i, dim)) {
              pos0.fill(NaN, own, own + dim);
              pos1.fill(NaN, own, own + dim);
              continue;
            }
            fixedPlaced++;
            for (let axis = 0; axis < dim; axis++) pos1[own + axis] = pos0[own + axis] = start[own + axis];
            continue;
          }
          let weights = 0;
          let x = 0;
          let y = 0;
          let z = 0;
          let at = -1;
          for (let e = indptr[i], end = indptr[i + 1]; e < end; e++) {
            const j = indices[e];
            const w = data[e];
            if (!(w > 0) || !(j >= 0 && j < fixed) || !rowFinite(start, j, dim)) continue;
            if (w === 1) {
              at = j;
              break;
            }
            weights += w;
            x += w * start[j * dim];
            y += w * start[j * dim + 1];
            if (three) z += w * start[j * dim + 2];
          }
          if (at >= 0) {
            for (let axis = 0; axis < dim; axis++) pos0[own + axis] = start[at * dim + axis];
          } else if (weights > 0) {
            pos0[own] = x / weights;
            pos0[own + 1] = y / weights;
            if (three) pos0[own + 2] = z / weights;
          } else {
            pos0.fill(NaN, own, own + dim);
            continue;
          }
          placed++;
        }
        c.part[0] = placed;
        c.part[1] = fixedPlaced;
      },
    },

    // The graph's largest weight, over the entries that can fire (an entry to a vertex pushes cannot come from, a
    // transform's new vertex, counts for nothing).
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
        const { indptr, indices, data } = c.v;
        const { pushFrom } = c.S;
        const from = vertexFirst(c.S, u);
        const to = vertexFirst(c.S, u + 1);
        let most = 0;
        for (let e = indptr[from], end = indptr[to]; e < end; e++) {
          if (data[e] > most && indices[e] >>> 0 < pushFrom) most = data[e];
        }
        c.part[0] = most;
      },
    },

    // One epoch of a range of vertices: `a` is the epoch and the graph's largest weight.
    epoch: {
      units: S => S.vertexUnits,
      scratch: [],
      sends: S => (S.n - S.first) * S.dim * 4,
      weight: (S, a, u) => vertexFirst(S, u + 1) - vertexFirst(S, u),
      writes: (S, a, u, P, into) => into.write(a[0] & 1 ? 'pos1' : 'pos0', vertexFirst(S, u) * S.dim, vertexFirst(S, u + 1) * S.dim),
      partial: 1,
      run(c, u, call) {
        // Read by index: an engine compiles this loop far worse when the call's arguments are destructured.
        const epoch = call[0];
        const weightMost = call[1];
        const { dim, epochs, pushFrom, pulls } = c.S;
        const { a, b, alpha, gamma, negatives, seed } = c.params;
        const { indptr, indices, data } = c.v;
        const before = epoch & 1 ? c.v.pos0 : c.v.pos1;
        const after = epoch & 1 ? c.v.pos1 : c.v.pos0;
        const from = vertexFirst(c.S, u);
        const to = vertexFirst(c.S, u + 1);
        const three = dim === 3;
        // The learning rate of this epoch. Times an `alpha` of 1 it is the same double as without it.
        const rate = alpha * (1 - epoch / epochs);
        const pullSize = pulls * rate;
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
            if (w < least || Math.floor(epoch * w) <= Math.floor(earlier * w) || indices[e] >>> 0 >= pushFrom) continue;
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
                other = Math.floor((h >>> 0) * pushFrom * TWO_M32);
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
                size = pullSize;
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
    // A layout's vertices placed, or a transform's new vertices placed and its fixed ones that have a place.
    let placed;
    let fixedPlaced = 0;
    if (S.transform) {
      const started = yield ['transformStart'];
      placed = started[0];
      fixedPlaced = started[1];
    } else {
      const extremes = yield ['extent'];
      placed = extremes[0];
      if (placed < 2) throw new KernelRefusal('too-few-placed', { cells: S.n });
      // A dimension every placed cell has one value in is put at 0.
      const stretch = [];
      for (let axis = 0; axis < 3; axis++) {
        const low = extremes[1 + 2 * axis];
        const high = extremes[2 + 2 * axis];
        stretch.push(high > low ? low : 0, high > low ? START_SPAN / (high - low) : 0);
      }
      // Two vertices at one place have no direction to move apart in: they would stay there.
      if (stretch.every(value => value === 0)) throw new KernelRefusal('start-at-one-place', { cells: placed });
      yield ['stretch', ...stretch];
    }
    const weightMost = (yield ['weightMost'])[0];
    if (weightMost === 0 && !S.transform) throw new KernelRefusal('no-neighbors', { cells: S.n });
    let firings = 0;
    // Epoch 0 moves nothing (no edge is due before 1), so the first call is the second epoch a person set.
    for (let epoch = 1; epoch < S.epochs; epoch++) {
      yield ['round', epoch + 1];
      firings += (yield ['epoch', epoch, weightMost])[0];
    }
    if (!S.transform) return { summary: { vertices: S.n, placed, nonFinite: S.n - placed, epochs: S.epochs, firings, weightMost } };
    // A transform's counts are of the vertices it places; the fixed ones are counted apart.
    const moved = S.n - S.fixed;
    return {
      summary: { vertices: moved, placed, nonFinite: moved - placed, fixed: S.fixed, fixedNonFinite: S.fixed - fixedPlaced, epochs: S.epochs, firings, weightMost },
    };
  },

  // The start in its values (a transform's: its rows' values and its entries'); the epochs in entries scanned.
  work: S => [
    ...(S.transform
      ? [{ phase: 'transformStart', count: S.n * S.dim + S.entriesMost, calls: 1 }]
      : [{ phase: 'extent', count: S.n * S.dim, calls: 1 }, { phase: 'stretch', count: S.n * S.dim, calls: 1 }]),
    { phase: 'weightMost', count: S.entriesMost, calls: 1 },
    { phase: 'epoch', count: (S.epochs - 1) * S.entriesMost, calls: Math.max(0, S.epochs - 1) },
  ],

  // One worker's nanoseconds for one count of each phase's work, as one of a gang of every worker the pool runs takes
  // it (the gang's time a count, times its workers), for a price before this machine has run the program: the
  // geometric mean of what Suo and the PBMC, the datasets of workflow 1 at either end of its sizes, measured in
  // Chromium, so the first price of either is off by the same factor at most; a phase only one of them reaches, its
  // own; the extent, one more read of what the stretch reads, the stretch's; an epoch, the middle between a laptop and
  // a server whose workers share their cores, which differ by more than two datasets on one machine do (developer doc
  // 40, the numeric library). The first run's own rates take their place. Handed over, an epoch also costs what its
  // positions take to reach the other workers. A transform's start: its own run at Suo's size (developer doc 40,
  // reference mapping).
  rates: {
    shared: { extent: 87, stretch: 87, transformStart: 33, weightMost: 9.7, epoch: 120 },
    handed: { extent: 110, stretch: 110, transformStart: 61, weightMost: 13, epoch: 200 },
  },

  // The first call is the second epoch, and every one goes over every edge.
  rounds: { word: 'epoch', most: S => S.epochs, behind: (S, params, epoch) => (epoch - 2) / (S.epochs - 1) },

  examples: [
    {
      name: 'groups in two dimensions, vertices with no edge, spare room after the entries',
      params: { dim: 2, epochs: 14, a: 0.5830300205483709, b: 1.334166992455648, alpha: 1, gamma: 1, negatives: 5, seed: 0 },
      inputs: rng => ({ start: exampleLatent(rng, 420, 2), ...exampleGraph(rng, { n: 420, degree: 5, alone: 6, spare: 11 }) }),
    },
    {
      name: 'three dimensions, a tighter curve, weights that are not of [0, 1], rows that are not finite',
      params: { dim: 3, epochs: 9, a: 1.5769434601962196, b: 0.8950608779914887, alpha: 1, gamma: 1, negatives: 3, seed: 7 },
      inputs: rng => {
        const start = exampleLatent(rng, 300, 3);
        start[17 * 3 + 2] = NaN;
        start[299 * 3] = Infinity;
        return { start, ...exampleGraph(rng, { n: 300, degree: 4, weightMost: 37.5 }) };
      },
    },
    {
      name: 'a start flat in its last dimension',
      params: { dim: 3, epochs: 6, a: 0.5830300205483709, b: 1.334166992455648, alpha: 1, gamma: 1, negatives: 5, seed: 1 },
      inputs: rng => {
        const start = exampleLatent(rng, 90, 3);
        for (let i = 0; i < 90; i++) start[3 * i + 2] = 0;
        return { start, ...exampleGraph(rng, { n: 90, degree: 3 }) };
      },
    },
    {
      name: 'a learning rate that starts under 1',
      params: { dim: 2, epochs: 11, a: 0.5830300205483709, b: 1.334166992455648, alpha: 0.25, gamma: 1, negatives: 5, seed: 3 },
      inputs: rng => ({ start: exampleLatent(rng, 260, 2), ...exampleGraph(rng, { n: 260, degree: 5 }) }),
    },
    {
      name: 'fewer vertices than a unit, one epoch: the start itself',
      params: { dim: 2, epochs: 1, a: 0.5830300205483709, b: 1.334166992455648, alpha: 1, gamma: 1, negatives: 5, seed: 0 },
      inputs: rng => ({ start: exampleLatent(rng, 5, 2), ...exampleGraph(rng, { n: 5, groups: 1, degree: 2 }) }),
    },
    {
      name: 'a transform in two dimensions: new vertices onto fixed ones, one at a fixed vertex, one joined to none, spare room after the entries',
      params: { mode: 'transform', fixed: 300, dim: 2, epochs: 12, a: 0.5830300205483709, b: 1.334166992455648, alpha: TRANSFORM_ALPHA, gamma: 1, negatives: 5, seed: 0 },
      inputs: rng => exampleTransform(rng, { fixed: 300, moved: 170, dim: 2, k: 10, exact: 1, alone: 1, spare: 9 }),
    },
    {
      name: 'a transform in three dimensions, fixed vertices that have no place, a new vertex whose every neighbour has none',
      params: { mode: 'transform', fixed: 220, dim: 3, epochs: 9, a: 1.5769434601962196, b: 0.8950608779914887, alpha: TRANSFORM_ALPHA, gamma: 1, negatives: 3, seed: 7 },
      inputs: rng => {
        const inputs = exampleTransform(rng, { fixed: 220, moved: 95, dim: 3, k: 6 });
        // Every neighbour of the first new vertex, and one more fixed vertex, have no place.
        for (let e = inputs.indptr[220]; e < inputs.indptr[221]; e++) inputs.start[inputs.indices[e] * 3 + 1] = NaN;
        inputs.start[3 * 219] = Infinity;
        return inputs;
      },
    },
    {
      name: 'a transform with no new vertex: the fixed vertices as they are',
      params: { mode: 'transform', fixed: 40, dim: 2, epochs: 5, a: 0.5830300205483709, b: 1.334166992455648, alpha: TRANSFORM_ALPHA, gamma: 1, negatives: 5, seed: 0 },
      inputs: rng => exampleTransform(rng, { fixed: 40, moved: 0, dim: 2, k: 5 }),
    },
  ],
});
