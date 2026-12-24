/**
 * @fileoverview The t-SNE layout in two dimensions, by FIt-SNE: van der
 * Maaten & Hinton 2008 ("Visualizing Data using t-SNE"), van der Maaten 2014
 * ("Accelerating t-SNE using Tree-Based Algorithms", the attraction over the
 * rows of a sparse P), Linderman, Rachh, Hoskins, Steinerberger & Kluger
 * 2019 ("Fast interpolation-based t-SNE for improved visualization of
 * single-cell RNA-seq data", the repulsion). The optimiser is openTSNE's
 * (Poličar, Stražar & Zupan 2024; BSD-3-Clause, read, no code of it used),
 * as Kobak & Berens 2019 ("The art of using t-SNE for single-cell
 * transcriptomics") recommend it.
 *
 * **The gradient** of `KL(P ‖ Q)` at point i, without FIt-SNE's factor 4
 * (openTSNE's; the learning rate absorbs it), with `w_ij = 1 / (1 + |y_i −
 * y_j|²)` and `Z = Σ_{k≠l} w_kl`:
 * `g_i = α Σ_j p_ij w_ij (y_i − y_j) − (1/Z) Σ_j w_ij² (y_i − y_j)`, α the
 * exaggeration of the iteration. The attraction runs over P's rows. The
 * repulsion and Z come from four potentials a point,
 * `φ_f(y_i) = Σ_j K(y_i, y_j) c_f(y_j)` with the squared Cauchy kernel
 * `K = w²` and the charges `c = (1, y₁, y₂, |y|²)`:
 * `Σ_j w_ij² (y_i − y_j) = y_i φ_0 − (φ_1, φ_2)`, and
 * `Z = Σ_i [(1 + |y_i|²) φ_0 − 2 y_i · (φ_1, φ_2) + φ_3] − n`.
 *
 * **The potentials by interpolation.** The layout's box (one least and one
 * greatest value over both axes: a square, as FIt-SNE's) is cut into B × B
 * boxes, B the least length of 2·3·5 at or above both `boxesLeast` and the
 * span over `boxWidth` (openTSNE's rule, 50 and 1, each box at most a unit
 * wide, rounded up so the grid's FFT length is exact), with 3 nodes a box an
 * axis at a third of a box apart, centred in it: an equispaced grid of
 * M = 3B nodes an axis. Each point spreads its charges onto its box's 3 × 3
 * nodes by Lagrange's polynomials on them, the grid's charges are convolved
 * with K at the nodes' offsets (`grid-convolution.js`, the FFT, exact
 * linear convolution), and each point reads its potentials back from the
 * same nodes with the same weights.
 *
 * **The optimiser**, openTSNE's `gradient_descent`: the early iterations
 * (`exaggerated`) with α `earlyExaggeration`, the rest with `exaggeration`;
 * the learning rate `learningRate`, or with `'auto'` the placed cells over α
 * in each phase (Belkina et al. 2019); gains rising by 0.2 where the step
 * keeps its direction (the sign of the update differs from the gradient's)
 * and otherwise falling to `0.8 · gain + 0.01`; the update
 * `momentum · update − rate · gain · g`, clipped to a norm of 5 a point;
 * then the layout moved to mean 0. Gains and the update carry across the two
 * phases, as openTSNE's optimizer keeps them.
 *
 * **What the result does not depend on.** Each iteration reads one snapshot
 * and writes the other (`here`, `next`); every sum over points is a unit's
 * partial merged in unit order; the spreading is a counting sort of the
 * points by their box's row (`bin`, `scatter`: the points of each range of
 * box rows, ascending), so each node is summed over its points in one order;
 * the logarithms are det-math's. So the bytes are the same on any gang, over
 * either transport, in every engine.
 *
 * **The order.** P comes in a locality order of its graph (`graph-order.js`,
 * laid out by `ordered-graph.js`), so a row's neighbours lie near it in
 * memory: the attraction reads them several times faster than in a file's
 * order (developer doc 40, the numeric library). `perm` and `inv` are that order: the start is
 * read through `perm` and the positions written through `inv`, in the
 * cells' own order.
 *
 * **The start** (`start`, in the cells' order) is moved to mean 0 and scaled
 * so its first axis has the standard deviation `startStd` (openTSNE's
 * `rescale`, 10⁻⁴ for its PCA start). A row that is not finite has no place:
 * its positions are NaN throughout, it moves no other cell, and P's entries
 * to it are left out of the gradient and the divergence.
 *
 * **The divergence** `KL(P ‖ Q) = Σ p log p + Σ p log(1 + d²) + (Σ p) log Z`
 * over P's entries between placed cells, every `klEvery` iterations on the
 * layout as it stands and once on the last, with the interpolated Z: the
 * estimate openTSNE reports (developer doc 40, t-SNE, says where its iterations
 * differ by one). It is the output `kl` (iteration, value) and the latest
 * travels in each `step` call's arguments, which a run's progress carries.
 *
 * **The grid's buffers** are made for `boxesMost` boxes an axis; the grid an
 * iteration uses follows the layout. An iteration that needs more refuses
 * the run (`tsne-grid`, with the boxes it needs): no byte depends on
 * `boxesMost`, so a run made with room for those boxes gives the same bytes
 * and goes on. Its caller chooses it; developer doc 40, t-SNE, has what a bound
 * costs. The run is priced at the grid it is expected to reach
 * (`boxesPriced`, at most `boxesMost`, `pricedGrids`), its memory at the
 * buffers'; no byte depends on either.
 *
 * @module numerics/programs/tsne-layout
 */

import { formatCountOf } from '../../utils/format-units.js';
import { log, log1p } from '../det-math.js';
import { fftLengthAtLeast } from '../fft.js';
import { defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';
import { rowPlaced } from '../space-tree.js';
import { exampleGraph, exampleOrder, graphByRows, graphShapeOf } from './graph-input.js';
import { exampleLatent } from './neighbor-exact.js';
import {
  convolutionBuffers, convolutionCall, convolutionKernel, convolutionOfGrid, convolutionShapeOf, convolutionWork, convolve,
} from './grid-convolution.js';

/** The convolution's calls and rates on a plane, the only grid the layout runs on. */
const PLANE = convolutionOfGrid(2);
/** The fields of the grid: the charges 1, y₁, y₂ and |y|². */
const FIELDS = 4;
/** Interpolation nodes a box an axis: Lagrange's polynomials of degree 2, as FIt-SNE's default. */
const NODES = 3;
/** A gain rises by this where the step keeps its direction, and otherwise falls to `GAIN_KEEP · gain + GAIN_LEAST` (openTSNE's). */
const GAIN_RISE = 0.2;
const GAIN_KEEP = 0.8;
const GAIN_LEAST = 0.01;
/** A point's update is clipped to this norm (openTSNE's `max_step_norm`). */
const STEP_MOST = 5;

/** The most points of a unit of the per-point phases; a smaller layout has smaller units, so a worker's share is still many. */
const POINT_UNIT_MOST = 2 ** 12;
const POINT_UNIT_LEAST = 2 ** 6;
/** Units the per-point phases are cut into at least, where the layout has the points. */
const POINT_UNITS_WANTED = 64;
/** Ranges of points the counting sort counts and moves by; ranges of box rows it sorts into; the rows' bins it counts. */
const BUCKET_UNITS = 16;
const SPREAD_UNITS = 32;
const BINS = 1024;
/** Ranges of the kernel's rows its values are written in. */
const KERNEL_UNITS = 16;

/** Where `scatter`'s arguments begin: the grid (least, box width, boxes), the first bin of each spread unit, then where each range's points of each spread unit go. */
const SCATTER_BINS = 3;
const SCATTER_BEGINS = SCATTER_BINS + SPREAD_UNITS + 1;
/** Where `spread`'s arguments begin: the grid, the first box row of each spread unit, then where each unit's points begin in the order. */
const SPREAD_ROWS = 3;
const SPREAD_ORDER = SPREAD_ROWS + SPREAD_UNITS + 1;
/** `step`'s arguments by place: what a run's progress reads (the iteration and the latest divergence, 0 before the first). */
const STEP = Object.freeze({ iteration: 0, z: 1, exaggeration: 2, rate: 3, momentum: 4, evaluate: 5, kl: 6 });

/** @returns {never} */
function refuse(code, words) {
  throw Object.assign(new RangeError(`Program 'tsne-layout': ${words}`), { code });
}

/** Points of a unit of the per-point phases, for a layout of `n` points (as the UMAP layout cuts its vertices). */
function pointUnitOf(n) {
  let points = POINT_UNIT_LEAST;
  while (points < POINT_UNIT_MOST && points * POINT_UNITS_WANTED < n) points *= 2;
  return points;
}

/** The first point of unit `u` of the per-point phases; unit `u + 1`'s is past its last. */
const pointFirst = (S, u) => Math.min(S.n, u * S.pointUnit);
/** The first point of range `u` of the counting sort's. */
const bucketFirst = (S, u) => Math.min(S.n, u * S.bucketUnit);
/** The first row of the kernel's range `u`, of `m` rows. */
const kernelRowFirst = (m, u) => Math.floor((u * m) / KERNEL_UNITS);
/** The first box row of bin `bin`, of `boxes` rows: bin `q` holds the rows `b` with `⌊b · BINS / boxes⌋ = q`. */
const binRowFirst = (bin, boxes) => Math.ceil((bin * boxes) / BINS);

/** A number's sign, 0 its own (numpy's `sign`). */
const signOf = v => (v > 0 ? 1 : v < 0 ? -1 : 0);

/** The box of a coordinate on the grid of least `lo`, box width `width` and `boxes` boxes: the far face is the last box's. */
function boxOf(x, lo, width, boxes) {
  const box = Math.floor((x - lo) / width);
  return box < boxes ? box : boxes - 1;
}

/**
 * The grid of a layout whose values lie in `[lo, hi]`: the boxes an axis
 * (`boxesLeast` and the span over `boxWidth` at least, a length of 2·3·5) and
 * a box's width. A layout at one place (or no span) takes boxes of
 * `boxWidth`.
 *
 * @returns {{boxes: number, width: number}}
 */
function gridOf(lo, hi, params) {
  const span = hi - lo;
  const boxes = fftLengthAtLeast(Math.max(params.boxesLeast, Math.ceil(span / params.boxWidth)));
  return { boxes, width: span > 0 ? span / boxes : params.boxWidth };
}

/**
 * Lagrange's weights of the three nodes of a box at `t` of its width (the
 * nodes at 1/6, 1/2 and 5/6) into `into[at …]`.
 */
function lagrangeInto(t, into, at) {
  const a = t - 1 / 6;
  const b = t - 0.5;
  const c = t - 5 / 6;
  into[at] = 4.5 * b * c;
  into[at + 1] = -9 * a * c;
  into[at + 2] = 4.5 * a * b;
}

/**
 * The bins cut into spread units, from each range of points' count of each
 * bin (the merge of `bin`): the points of each range in each spread unit
 * (`BUCKET_UNITS × SPREAD_UNITS`), then each spread unit's first bin; the
 * bins in order, each spread unit about an equal share of the points.
 */
function cutBins(parts, units, out) {
  let total = 0;
  for (let i = 0; i < units * BINS; i++) total += parts[i];
  let before = 0;
  let open = 0;
  for (let bin = 0; bin < BINS; bin++) {
    const unit = total === 0 ? 0 : Math.min(SPREAD_UNITS - 1, Math.floor((before * SPREAD_UNITS) / total));
    while (open < unit) out[BUCKET_UNITS * SPREAD_UNITS + ++open] = bin;
    for (let range = 0; range < units; range++) {
      const count = parts[range * BINS + bin];
      out[range * SPREAD_UNITS + unit] += count;
      before += count;
    }
  }
  while (open < SPREAD_UNITS) out[BUCKET_UNITS * SPREAD_UNITS + ++open] = BINS;
}

/** The least and greatest of every unit's (least, greatest, …) partial of `width` numbers, the rest summed. */
function mergeExtremes(width) {
  return (parts, units, out) => {
    out[0] = Infinity;
    out[1] = -Infinity;
    for (let u = 0; u < units; u++) {
      const at = u * width;
      if (parts[at] < out[0]) out[0] = parts[at];
      if (parts[at + 1] > out[1]) out[1] = parts[at + 1];
      for (let k = 2; k < width; k++) out[k] += parts[at + k];
    }
  };
}

/**
 * The divergence's terms of rows `[from, to)` of the layout `y`: the sum of
 * `p log(1 + d²)` over P's entries between placed points.
 */
function divergenceOf(c, y, from, to) {
  const { indptr, indices, data } = c.v;
  const base = c.from.indices;
  let sum = 0;
  for (let i = from; i < to; i++) {
    const y1 = y[2 * i];
    const y2 = y[2 * i + 1];
    if (!(y1 - y1 === 0 && y2 - y2 === 0)) continue;
    for (let e = indptr[i] - base, end = indptr[i + 1] - base; e < end; e++) {
      const j = indices[e];
      const d1 = y1 - y[2 * j];
      const d2 = y2 - y[2 * j + 1];
      const d = d1 * d1 + d2 * d2;
      // A point with no place is NaN, which no comparison holds.
      if (d >= 0) sum += data[e] * log1p(d);
    }
  }
  return sum;
}

export const TSNE_LAYOUT = defineProgram({
  id: 'tsne-layout',
  wasm: false,

  shape(params, lengths) {
    const { iterations, exaggerated, earlyExaggeration, exaggeration, learningRate, momentum, startStd, boxesLeast, boxWidth, boxesMost, klEvery } = params;
    const { boxesPriced = boxesMost } = params;
    for (const [name, value, least] of /** @type {const} */ ([['iterations', iterations, 0], ['exaggerated', exaggerated, 0], ['boxesLeast', boxesLeast, 1], ['klEvery', klEvery, 1]])) {
      if (!Number.isSafeInteger(value) || value < least) refuse('tsne-layout-count', `${name} is ${String(value)}, not a whole number of ${least} or more.`);
    }
    if (exaggerated > iterations) refuse('tsne-layout-exaggerated', `exaggerated is ${exaggerated}, more than the ${iterations} iterations.`);
    for (const [name, value] of /** @type {const} */ ([['earlyExaggeration', earlyExaggeration], ['exaggeration', exaggeration], ['startStd', startStd], ['boxWidth', boxWidth]])) {
      if (!(value > 0) || !Number.isFinite(value)) refuse('tsne-layout-positive', `${name} is ${String(value)}, not a number above 0.`);
    }
    if (learningRate !== 'auto' && (!(learningRate > 0) || !Number.isFinite(learningRate))) refuse('tsne-layout-learning-rate', `learningRate is ${String(learningRate)}, not 'auto' or a number above 0.`);
    if (!(momentum >= 0) || !(momentum < 1)) refuse('tsne-layout-momentum', `momentum is ${String(momentum)}, not a number of 0 or more and under 1.`);
    const fewest = fftLengthAtLeast(boxesLeast);
    if (!Number.isSafeInteger(boxesMost) || boxesMost < fewest) refuse('tsne-layout-boxes-most', `boxesMost is ${String(boxesMost)}, not a whole number of ${fewest} or more (the grid's fewest boxes).`);
    if (!Number.isSafeInteger(boxesPriced) || boxesPriced < fewest || boxesPriced > boxesMost) refuse('tsne-layout-boxes-priced', `boxesPriced is ${String(boxesPriced)}, not a whole number from ${fewest} to boxesMost (${boxesMost}).`);
    const { n, entriesMost } = graphShapeOf('tsne-layout', lengths);
    if (lengths.start !== n * 2) refuse('tsne-layout-start-length', `the start holds ${formatCountOf(lengths.start ?? 0, 'value')}, not 2 for each of the graph's ${formatCountOf(n, 'vertex', 'vertices')}.`);
    if (lengths.perm !== n || lengths.inv !== n) refuse('tsne-layout-order-length', `the order holds ${formatCountOf(lengths.perm ?? 0, 'place')} and its inverse ${formatCountOf(lengths.inv ?? 0, 'place')}, not one a vertex (${n}).`);
    const most = NODES * boxesMost;
    const pointUnit = pointUnitOf(n);
    const pointUnits = Math.ceil(n / pointUnit);
    return {
      n, entriesMost, iterations, boxesMost, exaggerated, fewest, boxesPriced,
      pointUnit, pointUnits,
      bucketUnit: Math.max(1, Math.ceil(n / BUCKET_UNITS)),
      evaluations: Math.floor(iterations / klEvery) + (iterations % klEvery === 0 ? 0 : 1) + (iterations === 0 ? 1 : 0),
      ...convolutionShapeOf('tsne-layout', { dims: 2, fields: FIELDS, signal: [most, most], radius: [most - 1, most - 1] }),
    };
  },

  buffers: S => ({
    // P, read by rows: each worker on handed-over buffers holds its own points' entries.
    ...graphByRows(S),
    start: { type: 'f32', length: S.n * 2, role: 'input', row: 2 },
    perm: { type: 'i32', length: S.n, role: 'input' },
    inv: { type: 'i32', length: S.n, role: 'input' },
    // The layout an iteration reads (mean 0), and the one its step writes; in the order of P.
    here: { type: 'f64', length: S.n * 2, role: 'state' },
    next: { type: 'f64', length: S.n * 2, role: 'state' },
    // Each point's update, gains and potentials, held by the unit that moves it: a worker holds its own units' from
    // element `c.from[name]` on (`../program.js` `ownedOf`).
    update: { type: 'f64', length: S.pointUnits * S.pointUnit * 2, role: 'state', owned: { by: S.pointUnits, row: S.pointUnit * 2 } },
    gains: { type: 'f64', length: S.pointUnits * S.pointUnit * 2, role: 'state', owned: { by: S.pointUnits, row: S.pointUnit * 2 } },
    phi: { type: 'f64', length: S.pointUnits * S.pointUnit * FIELDS, role: 'state', owned: { by: S.pointUnits, row: S.pointUnit * FIELDS } },
    // The placed points of each spread unit, ascending.
    order: { type: 'i32', length: S.n, role: 'state' },
    ...convolutionBuffers(S),
    binUnit: { type: 'i32', length: BINS + SPREAD_UNITS, role: 'scratch' },
    lagrange: { type: 'f64', length: 2 * NODES, role: 'scratch' },
    positions: { type: 'f32', length: S.n * 2, role: 'output', row: 2 },
    kl: { type: 'f64', length: S.evaluations * 2, role: 'output', row: 2 },
  }),

  phases: {
    ...PLANE.phases,

    // A range of the start, read in the order: a[0] 0, its placed rows and their sums; 1, the squares about a[1], a[2].
    moments: {
      units: S => S.pointUnits,
      scratch: [],
      sends: () => 0,
      writes: () => {},
      partial: 3,
      run(c, u, a) {
        const { start, perm } = c.v;
        const { part } = c;
        const squares = a[0] === 1;
        for (let p = pointFirst(c.S, u), to = pointFirst(c.S, u + 1); p < to; p++) {
          const i = perm[p];
          if (!rowPlaced(start, i, 2)) continue;
          if (squares) {
            const d1 = start[2 * i] - a[1];
            const d2 = start[2 * i + 1] - a[2];
            part[0] += d1 * d1;
            part[1] += d2 * d2;
          } else {
            part[0]++;
            part[1] += start[2 * i];
            part[2] += start[2 * i + 1];
          }
        }
      },
    },

    // The start in the order, about its mean (a[0], a[1]) times a[2]; gains of 1; the extremes, and P's entropy and
    // sum over entries between placed points.
    place: {
      owns: ['gains'],
      units: S => S.pointUnits,
      rows: (S, u) => [pointFirst(S, u), pointFirst(S, u + 1)],
      scratch: [],
      sends: (S, bytes) => bytes.here,
      writes: (S, a, u, P, into) => {
        into.write('here', pointFirst(S, u) * 2, pointFirst(S, u + 1) * 2);
        into.write('gains', u * S.pointUnit * 2, (u + 1) * S.pointUnit * 2);
      },
      partial: 4,
      merged: 4,
      merge: mergeExtremes(4),
      run(c, u, a) {
        const { start, perm, here, gains, indptr, indices, data } = c.v;
        const { part } = c;
        const held = c.from.gains;
        part[0] = Infinity;
        part[1] = -Infinity;
        for (let p = pointFirst(c.S, u), to = pointFirst(c.S, u + 1); p < to; p++) {
          gains[2 * p - held] = 1;
          gains[2 * p + 1 - held] = 1;
          const i = perm[p];
          if (!rowPlaced(start, i, 2)) {
            here[2 * p] = NaN;
            here[2 * p + 1] = NaN;
            continue;
          }
          for (let axis = 0; axis < 2; axis++) {
            const value = (start[2 * i + axis] - a[axis]) * a[2];
            here[2 * p + axis] = value;
            if (value < part[0]) part[0] = value;
            if (value > part[1]) part[1] = value;
          }
          for (let e = indptr[p] - c.from.indices, end = indptr[p + 1] - c.from.indices; e < end; e++) {
            const pe = data[e];
            if (pe > 0 && rowPlaced(start, perm[indices[e]], 2)) {
              part[2] += pe * log(pe);
              part[3] += pe;
            }
          }
        }
      },
    },

    // A range of points' box rows, counted by their bins: a = the grid (least, box width, boxes).
    bin: {
      units: () => BUCKET_UNITS,
      scratch: [],
      sends: () => 0,
      writes: () => {},
      partial: BINS,
      merged: BUCKET_UNITS * SPREAD_UNITS + SPREAD_UNITS + 1,
      merge: cutBins,
      run(c, u, a) {
        const { here } = c.v;
        const { part } = c;
        const boxes = a[2];
        for (let p = bucketFirst(c.S, u), to = bucketFirst(c.S, u + 1); p < to; p++) {
          const x = here[2 * p];
          if (x - x !== 0) continue;
          part[Math.floor((boxOf(x, a[0], a[1], boxes) * BINS) / boxes)]++;
        }
      },
    },

    // A range of points, each placed one to its spread unit, ascending (`cutBins`' cut in the arguments).
    scatter: {
      units: () => BUCKET_UNITS,
      scratch: ['binUnit'],
      sends: (S, bytes) => bytes.order,
      writes(S, a, u, P, into) {
        for (let unit = 0; unit < SPREAD_UNITS; unit++) {
          const at = SCATTER_BEGINS + unit * BUCKET_UNITS + u;
          if (a[at] < a[at + 1]) into.write('order', a[at], a[at + 1]);
        }
      },
      run(c, u, a) {
        const { here, order, binUnit } = c.v;
        const boxes = a[2];
        for (let unit = 0; unit < SPREAD_UNITS; unit++) {
          for (let bin = a[SCATTER_BINS + unit]; bin < a[SCATTER_BINS + unit + 1]; bin++) binUnit[bin] = unit;
          binUnit[BINS + unit] = a[SCATTER_BEGINS + unit * BUCKET_UNITS + u];
        }
        for (let p = bucketFirst(c.S, u), to = bucketFirst(c.S, u + 1); p < to; p++) {
          const x = here[2 * p];
          if (x - x !== 0) continue;
          const bin = Math.floor((boxOf(x, a[0], a[1], boxes) * BINS) / boxes);
          order[binUnit[BINS + binUnit[bin]]++] = p;
        }
      },
    },

    // The kernel `1 / (1 + h²|o|²)²` at the nodes' offsets o of the first quadrant, a range of rows: a = (nodes M, h).
    kernelValues: {
      units: () => KERNEL_UNITS,
      scratch: [],
      sends: (S, bytes) => bytes.convKernel,
      writes: (S, a, u, P, into) => into.write('convKernel', kernelRowFirst(a[0], u) * a[0], kernelRowFirst(a[0], u + 1) * a[0]),
      run(c, u, a) {
        const { convKernel } = c.v;
        const m = a[0];
        const h2 = a[1] * a[1];
        for (let o0 = kernelRowFirst(m, u), to = kernelRowFirst(m, u + 1); o0 < to; o0++) {
          for (let o1 = 0; o1 < m; o1++) {
            const q = 1 + h2 * (o0 * o0 + o1 * o1);
            convKernel[o0 * m + o1] = 1 / (q * q);
          }
        }
      },
    },

    // A spread unit's box rows of the grid's four fields: zero, then each of its points' charges onto its box's nodes.
    spread: {
      units: () => SPREAD_UNITS,
      scratch: ['lagrange'],
      sends: (S, bytes) => bytes.convSignal,
      writes(S, a, u, P, into) {
        const m = NODES * a[2];
        const from = NODES * a[SPREAD_ROWS + u] * m;
        const to = NODES * a[SPREAD_ROWS + u + 1] * m;
        if (from === to) return;
        for (let f = 0; f < FIELDS; f++) into.write('convSignal', f * m * m + from, f * m * m + to);
      },
      run(c, u, a) {
        const { here, order, convSignal: grid, lagrange } = c.v;
        const lo = a[0];
        const width = a[1];
        const boxes = a[2];
        const m = NODES * boxes;
        const plane = m * m;
        const from = NODES * a[SPREAD_ROWS + u] * m;
        const to = NODES * a[SPREAD_ROWS + u + 1] * m;
        for (let f = 0; f < FIELDS; f++) grid.fill(0, f * plane + from, f * plane + to);
        for (let at = a[SPREAD_ORDER + u], end = a[SPREAD_ORDER + u + 1]; at < end; at++) {
          const p = order[at];
          const x = here[2 * p];
          const y = here[2 * p + 1];
          const b0 = boxOf(x, lo, width, boxes);
          const b1 = boxOf(y, lo, width, boxes);
          lagrangeInto((x - lo) / width - b0, lagrange, 0);
          lagrangeInto((y - lo) / width - b1, lagrange, NODES);
          const squared = x * x + y * y;
          for (let k = 0; k < NODES; k++) {
            const row = (NODES * b0 + k) * m + NODES * b1;
            for (let l = 0; l < NODES; l++) {
              const weight = lagrange[k] * lagrange[NODES + l];
              const node = row + l;
              grid[node] += weight;
              grid[plane + node] += weight * x;
              grid[2 * plane + node] += weight * y;
              grid[3 * plane + node] += weight * squared;
            }
          }
        }
      },
    },

    // A unit's points' potentials read back from the convolved grid, and their part of Z: a = the grid.
    potentials: {
      owns: ['phi'],
      units: S => S.pointUnits,
      scratch: ['lagrange'],
      sends: () => 0,
      writes: (S, a, u, P, into) => into.write('phi', u * S.pointUnit * FIELDS, (u + 1) * S.pointUnit * FIELDS),
      partial: 1,
      run(c, u, a) {
        const { here, phi, convSignal: grid, lagrange } = c.v;
        const lo = a[0];
        const width = a[1];
        const boxes = a[2];
        const m = NODES * boxes;
        const plane = m * m;
        const held = c.from.phi;
        let z = 0;
        for (let p = pointFirst(c.S, u), to = pointFirst(c.S, u + 1); p < to; p++) {
          const x = here[2 * p];
          const y = here[2 * p + 1];
          if (x - x !== 0) continue;
          const b0 = boxOf(x, lo, width, boxes);
          const b1 = boxOf(y, lo, width, boxes);
          lagrangeInto((x - lo) / width - b0, lagrange, 0);
          lagrangeInto((y - lo) / width - b1, lagrange, NODES);
          let f0 = 0;
          let f1 = 0;
          let f2 = 0;
          let f3 = 0;
          for (let k = 0; k < NODES; k++) {
            const row = (NODES * b0 + k) * m + NODES * b1;
            for (let l = 0; l < NODES; l++) {
              const weight = lagrange[k] * lagrange[NODES + l];
              const node = row + l;
              f0 += weight * grid[node];
              f1 += weight * grid[plane + node];
              f2 += weight * grid[2 * plane + node];
              f3 += weight * grid[3 * plane + node];
            }
          }
          const at = FIELDS * p - held;
          phi[at] = f0;
          phi[at + 1] = f1;
          phi[at + 2] = f2;
          phi[at + 3] = f3;
          z += (1 + x * x + y * y) * f0 - 2 * (x * f1 + y * f2) + f3;
        }
        c.part[0] = z;
      },
    },

    // One iteration of a unit's points: the gradient, gains, update and step into `next`; the sums of `next` for its
    // mean, and with a[evaluate] the divergence's terms. a: `STEP`.
    step: {
      owns: ['update', 'gains', 'phi'],
      units: S => S.pointUnits,
      rows: (S, u) => [pointFirst(S, u), pointFirst(S, u + 1)],
      scratch: [],
      sends: (S, bytes) => bytes.next,
      writes: (S, a, u, P, into) => {
        into.write('next', pointFirst(S, u) * 2, pointFirst(S, u + 1) * 2);
        into.write('update', u * S.pointUnit * 2, (u + 1) * S.pointUnit * 2);
        into.write('gains', u * S.pointUnit * 2, (u + 1) * S.pointUnit * 2);
      },
      partial: 3,
      run(c, u, a) {
        const { here, next, update, gains, phi, indptr, indices, data } = c.v;
        const perZ = a[STEP.z] > 0 ? 1 / a[STEP.z] : 0;
        const alpha = a[STEP.exaggeration];
        const rate = a[STEP.rate];
        const momentum = a[STEP.momentum];
        const from = pointFirst(c.S, u);
        const to = pointFirst(c.S, u + 1);
        const heldPhi = c.from.phi;
        const heldUpdate = c.from.update;
        const heldGains = c.from.gains;
        let sum1 = 0;
        let sum2 = 0;
        for (let p = from; p < to; p++) {
          const y1 = here[2 * p];
          const y2 = here[2 * p + 1];
          if (y1 - y1 !== 0) {
            next[2 * p] = NaN;
            next[2 * p + 1] = NaN;
            continue;
          }
          let a1 = 0;
          let a2 = 0;
          for (let e = indptr[p] - c.from.indices, end = indptr[p + 1] - c.from.indices; e < end; e++) {
            const j = indices[e];
            const d1 = y1 - here[2 * j];
            const d2 = y2 - here[2 * j + 1];
            const w = data[e] / (1 + d1 * d1 + d2 * d2);
            // A point with no place is NaN, and moves no other.
            if (w >= 0) {
              a1 += w * d1;
              a2 += w * d2;
            }
          }
          const f = FIELDS * p - heldPhi;
          const g1 = alpha * a1 - (y1 * phi[f] - phi[f + 1]) * perZ;
          const g2 = alpha * a2 - (y2 * phi[f] - phi[f + 2]) * perZ;
          const at = 2 * p - heldUpdate;
          const k = 2 * p - heldGains;
          let u1 = update[at];
          let u2 = update[at + 1];
          // A gain rises where the update and the gradient differ in sign (0 a sign of its own), as numpy's sign says.
          const k1 = signOf(u1) !== signOf(g1) ? gains[k] + GAIN_RISE : gains[k] * GAIN_KEEP + GAIN_LEAST;
          const k2 = signOf(u2) !== signOf(g2) ? gains[k + 1] + GAIN_RISE : gains[k + 1] * GAIN_KEEP + GAIN_LEAST;
          u1 = momentum * u1 - rate * k1 * g1;
          u2 = momentum * u2 - rate * k2 * g2;
          const norm = Math.sqrt(u1 * u1 + u2 * u2);
          if (norm > STEP_MOST) {
            u1 = (u1 / norm) * STEP_MOST;
            u2 = (u2 / norm) * STEP_MOST;
          }
          gains[k] = k1;
          gains[k + 1] = k2;
          update[at] = u1;
          update[at + 1] = u2;
          next[2 * p] = y1 + u1;
          next[2 * p + 1] = y2 + u2;
          sum1 += y1 + u1;
          sum2 += y2 + u2;
        }
        c.part[0] = sum1;
        c.part[1] = sum2;
        if (a[STEP.evaluate] === 1) c.part[2] = divergenceOf(c, here, from, to);
      },
    },

    // A range of `next` about its mean (a[0], a[1]) into `here`, and its extremes.
    center: {
      units: S => S.pointUnits,
      scratch: [],
      sends: (S, bytes) => bytes.here,
      writes: (S, a, u, P, into) => into.write('here', pointFirst(S, u) * 2, pointFirst(S, u + 1) * 2),
      partial: 2,
      merged: 2,
      merge: mergeExtremes(2),
      run(c, u, a) {
        const { here, next } = c.v;
        const { part } = c;
        part[0] = Infinity;
        part[1] = -Infinity;
        for (let p = pointFirst(c.S, u), to = pointFirst(c.S, u + 1); p < to; p++) {
          for (let axis = 0; axis < 2; axis++) {
            const value = next[2 * p + axis] - a[axis];
            here[2 * p + axis] = value;
            if (value < part[0]) part[0] = value;
            if (value > part[1]) part[1] = value;
          }
        }
      },
    },

    // The divergence's terms of a range of the last layout.
    divergence: {
      units: S => S.pointUnits,
      rows: (S, u) => [pointFirst(S, u), pointFirst(S, u + 1)],
      scratch: [],
      sends: () => 0,
      writes: () => {},
      partial: 1,
      run(c, u) {
        c.part[0] = divergenceOf(c, c.v.here, pointFirst(c.S, u), pointFirst(c.S, u + 1));
      },
    },

    // A range of the cells' positions, each read from its place in the order.
    answer: {
      units: S => S.pointUnits,
      scratch: [],
      sends: (S, bytes) => bytes.positions,
      writes: (S, a, u, P, into) => into.write('positions', pointFirst(S, u) * 2, pointFirst(S, u + 1) * 2),
      run(c, u) {
        const { here, inv, positions } = c.v;
        for (let i = pointFirst(c.S, u), to = pointFirst(c.S, u + 1); i < to; i++) {
          positions[2 * i] = here[2 * inv[i]];
          positions[2 * i + 1] = here[2 * inv[i] + 1];
        }
      },
    },

    // The divergence by iteration: a holds (iteration, value) pairs.
    history: {
      units: () => 1,
      scratch: [],
      sends: (S, bytes) => bytes.kl,
      writes: (S, a, u, P, into) => into.write('kl', 0, a.length),
      run(c, u, a) {
        const { kl } = c.v;
        for (let k = 0; k < a.length; k++) kl[k] = a[k];
      },
    },
  },

  *plan(S, params) {
    const first = yield ['moments', 0];
    const placed = first[0];
    if (placed < 2) throw new KernelRefusal('too-few-placed', { cells: S.n });
    const mean1 = first[1] / placed;
    const mean2 = first[2] / placed;
    const spread = yield ['moments', 1, mean1, mean2];
    // openTSNE's rescale: the first axis's standard deviation; a start flat in it, the second's; flat in both, as it is.
    const std = Math.sqrt(spread[0] / placed) || Math.sqrt(spread[1] / placed);
    const placedAt = yield ['place', mean1, mean2, std > 0 ? params.startStd / std : 1];
    let lo = placedAt[0];
    let hi = placedAt[1];
    const entropy = placedAt[2];
    const mass = placedAt[3];
    // No entry of P joins two placed points: nothing holds any near another, and there is no divergence to lower.
    if (mass === 0) throw new KernelRefusal('no-neighbors', { cells: S.n });
    const history = [];
    let previous = null;
    let latest = 0;
    let boxes = 0;
    let boxesWidest = 0;
    let z = 0;

    // The repulsion's potentials and Z of the layout in `here` (the grid's calls), refused where the grid outgrows its buffers.
    function* repulsion(iteration) {
      const grid = gridOf(lo, hi, params);
      if (grid.boxes > S.boxesMost) throw new KernelRefusal('tsne-grid', { boxes: grid.boxes, boxesMost: S.boxesMost, iteration });
      boxes = grid.boxes;
      boxesWidest = Math.max(boxesWidest, boxes);
      const m = NODES * boxes;
      const cut = yield ['bin', lo, grid.width, boxes];
      const scatter = ['scatter', lo, grid.width, boxes];
      const spreadCall = ['spread', lo, grid.width, boxes];
      for (let unit = 0; unit <= SPREAD_UNITS; unit++) {
        scatter.push(cut[BUCKET_UNITS * SPREAD_UNITS + unit]);
        spreadCall.push(Math.min(boxes, binRowFirst(cut[BUCKET_UNITS * SPREAD_UNITS + unit], boxes)));
      }
      let begins = 0;
      scatter.push(begins);
      for (let unit = 0; unit < SPREAD_UNITS; unit++) {
        spreadCall.push(begins);
        for (let range = 0; range < BUCKET_UNITS; range++) {
          begins += cut[range * SPREAD_UNITS + unit];
          scatter.push(begins);
        }
      }
      spreadCall.push(begins);
      yield scatter;
      const g = convolutionCall(S, [m, m], [m - 1, m - 1]);
      yield ['kernelValues', m, grid.width / NODES];
      yield* convolutionKernel(S, g, previous);
      previous = g;
      yield spreadCall;
      yield* convolve(S, g);
      const gathered = yield ['potentials', lo, grid.width, boxes];
      // Every point's potentials hold its own kernel of 1: Z is the rest.
      z = gathered[0] - placed;
    }
    // The divergence from P's entropy, the terms of the layout and Z.
    const divergence = terms => entropy + terms + mass * log(z);

    for (let iteration = 0; iteration < S.iterations; iteration++) {
      yield ['round', iteration + 1];
      yield* repulsion(iteration);
      const alpha = iteration < params.exaggerated ? params.earlyExaggeration : params.exaggeration;
      const rate = params.learningRate === 'auto' ? placed / alpha : params.learningRate;
      const evaluate = iteration > 0 && iteration % params.klEvery === 0 ? 1 : 0;
      const stepped = yield ['step', iteration, z, alpha, rate, params.momentum, evaluate, latest];
      if (evaluate === 1) {
        latest = divergence(stepped[2]);
        history.push(iteration, latest);
      }
      const centred = yield ['center', stepped[0] / placed, stepped[1] / placed];
      lo = centred[0];
      hi = centred[1];
    }
    yield* repulsion(S.iterations);
    latest = divergence((yield ['divergence'])[0]);
    history.push(S.iterations, latest);
    yield ['answer'];
    yield ['history', ...history];
    return {
      summary: { cells: S.n, placed, nonFinite: S.n - placed, iterations: S.iterations, kl: latest, boxes, boxesWidest },
      lengths: { kl: history.length },
    };
  },

  // The start in its values; P's entries where a call walks them; the per-point phases in points; the kernel in its
  // values and the convolution at the grid each iteration is priced at (`pricedGrids`).
  work: S => {
    const grids = S.iterations + 1;
    const priced = pricedGrids(S);
    let kernelValues = 0;
    /** By phase, the convolution's counts and calls over the grids of every size priced (one call a pass a grid). @type {Map<string, {count: number, calls: number}>} */
    const convolution = new Map();
    for (const [boxes, count] of priced) {
      const m = NODES * boxes;
      kernelValues += count * m * m;
      // A grid's tables are made once, where the run's grid first takes its size.
      for (const { phase, count: each, calls } of convolutionWork({ ...S, convM0: m, convM1: m, convR0: m - 1, convR1: m - 1 }, count, count, 1)) {
        const sum = convolution.get(phase) ?? { count: 0, calls: 0 };
        convolution.set(phase, { count: sum.count + each, calls: sum.calls + calls });
      }
    }
    return [
      { phase: 'moments', count: 2 * S.n, calls: 2 },
      { phase: 'place', count: S.entriesMost, calls: 1 },
      { phase: 'bin', count: grids * S.n, calls: grids },
      { phase: 'scatter', count: grids * S.n, calls: grids },
      { phase: 'kernelValues', count: kernelValues, calls: grids },
      { phase: 'spread', count: grids * S.n, calls: grids },
      { phase: 'potentials', count: grids * S.n, calls: grids },
      { phase: 'step', count: S.iterations * S.entriesMost, calls: S.iterations },
      { phase: 'center', count: S.iterations * S.n, calls: S.iterations },
      { phase: 'divergence', count: S.entriesMost, calls: 1 },
      { phase: 'answer', count: S.n, calls: 1 },
      { phase: 'history', count: 1, calls: 1 },
      ...[...convolution].map(([phase, { count, calls }]) => ({ phase, count, calls })),
    ];
  },

  // One worker's nanoseconds for one count of each phase's work, as one of a gang of every worker the pool runs takes
  // it, for a price before this machine has run the program: what Suo's run took in the page (shared on 8 workers,
  // handed over on 2), the engine's parts a run and a call taken out, so a small layout's calls are the engine's
  // parts and not its rates (developer doc 40, t-SNE). The convolution's are its own. The first run's own rates take
  // their place.
  rates: {
    shared: {
      ...PLANE.rates.shared, moments: 60, place: 33, bin: 14, scatter: 16, kernelValues: 1, spread: 47, potentials: 39, step: 3.4, center: 16,
      divergence: 46, answer: 24, history: 1000,
    },
    handed: {
      ...PLANE.rates.handed, moments: 100, place: 29, bin: 12, scatter: 16, kernelValues: 1, spread: 42, potentials: 35, step: 3.3, center: 18,
      divergence: 47, answer: 11, history: 1000,
    },
  },

  rounds: { word: 'iteration', most: S => S.iterations },

  examples: [
    {
      name: 'groups in a locality order, exaggerated then not, the divergence every few iterations, a grid that grows',
      params: exampleParams({ iterations: 8, exaggerated: 3, klEvery: 3, startStd: 1, boxesMost: 8 }),
      inputs: rng => exampleInputs(rng, { n: 150, groups: 4, degree: 6 }),
    },
    {
      name: 'rows of the start that are not finite, cells with no entry, a learning rate given, momentum 0',
      params: exampleParams({ iterations: 6, exaggerated: 2, learningRate: 40, momentum: 0, klEvery: 3 }),
      inputs: rng => {
        const made = exampleInputs(rng, { n: 120, groups: 3, degree: 5, alone: 4 });
        made.start[17 * 2] = NaN;
        made.start[40 * 2 + 1] = Infinity;
        made.start[119 * 2] = -Infinity;
        return made;
      },
    },
    {
      name: 'a start flat in its first axis, no early exaggeration',
      params: exampleParams({ iterations: 4, exaggerated: 0, klEvery: 2 }),
      inputs: rng => {
        const made = exampleInputs(rng, { n: 60, groups: 2, degree: 4 });
        for (let i = 0; i < 60; i++) made.start[2 * i] = 3;
        return made;
      },
    },
    {
      name: 'every cell at one place',
      params: exampleParams({ iterations: 4, exaggerated: 2, klEvery: 2 }),
      inputs: rng => ({ ...exampleInputs(rng, { n: 12, groups: 2, degree: 3 }), start: new Float32Array(24).fill(2.5) }),
    },
    {
      name: 'fewer cells than a unit, no iteration: the start itself',
      params: exampleParams({ iterations: 0, exaggerated: 0, klEvery: 5 }),
      inputs: rng => exampleInputs(rng, { n: 5, groups: 1, degree: 2 }),
    },
  ],
});

/**
 * The grids a run is priced at, as `[boxes, grids]`: the fewest through the
 * exaggerated iterations (where the layout stays within them), then growing
 * as the root of the iterations after them up to `boxesPriced` at the last
 * (a layout's span grows so: developer doc 40, t-SNE), and the final divergence's
 * at that. The buffers are made for `boxesMost`; what a run costs follows
 * the grid it reaches, which the caller prices by `boxesPriced`.
 *
 * @param {{iterations: number, exaggerated: number, fewest: number, boxesPriced: number}} S
 * @returns {Map<number, number>}
 */
function pricedGrids({ iterations, exaggerated, fewest, boxesPriced }) {
  const grids = new Map();
  const add = boxes => grids.set(boxes, (grids.get(boxes) ?? 0) + 1);
  const after = iterations - exaggerated;
  for (let iteration = 0; iteration <= iterations; iteration++) {
    const grown = iteration <= exaggerated || after === 0 ? 0 : Math.sqrt((iteration - exaggerated) / after);
    add(fftLengthAtLeast(Math.max(fewest, Math.ceil(fewest + (boxesPriced - fewest) * grown))));
  }
  return grids;
}

/**
 * An example's parameters: the method's but for the grid (a few boxes, so a
 * run under the write guard stays small) and what `given` sets.
 */
function exampleParams(given) {
  return {
    earlyExaggeration: 12, exaggeration: 1, learningRate: 'auto', momentum: 0.8, startStd: 1e-4,
    boxesLeast: 4, boxWidth: 1, boxesMost: 4, ...given,
  };
}

/**
 * An example's inputs: P a symmetric graph whose weights sum to 1 (float32),
 * laid out in a shuffled order, and a start of the cells in their own order.
 */
function exampleInputs(rng, { n, groups, degree, alone = 0 }) {
  const graph = exampleGraph(rng, { n, groups, degree, alone });
  let total = 0;
  for (let e = 0; e < graph.indptr[n]; e++) total += graph.data[e];
  const { perm, inv } = exampleOrder(rng, n);
  const indptr = new Int32Array(n + 1);
  const indices = new Int32Array(graph.indptr[n]);
  const data = new Float32Array(graph.indptr[n]);
  for (let p = 0; p < n; p++) {
    const i = perm[p];
    indptr[p + 1] = indptr[p] + graph.indptr[i + 1] - graph.indptr[i];
    let at = indptr[p];
    for (let e = graph.indptr[i]; e < graph.indptr[i + 1]; e++) {
      indices[at] = inv[graph.indices[e]];
      data[at++] = Math.fround(graph.data[e] / total);
    }
  }
  // Groups apart in the start, so the layout has a span that grows past the fewest boxes.
  const start = exampleLatent(rng, n, 2);
  for (let i = 0; i < n; i++) start[2 * i] += 4 * (i % groups);
  return { start, indptr, indices, data, perm, inv };
}
