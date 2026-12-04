/**
 * @fileoverview The numbers of the method `tsne`: the programs that lay a
 * latent space's cells out in two dimensions by t-SNE, with which
 * parameters, and what the result holds.
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:tsne`): a change here makes every kept result of the method
 * again. Its words are in `../methods/tsne.js`. What `resolve`, `chain`,
 * `elements` and `summary` answer is said in `./neighbors.js`.
 *
 * The chain, from t-SNE's own neighbors (a neighbors result of ⌊3 ×
 * perplexity⌋ + 1 neighbors, made first by the run where it is not here:
 * `perplexityNeighbors`):
 *
 * - the start: the latent's first two principal components
 *   (`latent-start.js`), of the latent the neighbors were made from;
 * - the affinities P: openTSNE's perplexity kernel on the neighbors'
 *   distances (`neighbor-weights.js` `NEIGHBOR_GRAPH_WEIGHTS`), at the
 *   perplexity openTSNE takes on these cells (`perplexityOn`);
 * - P in the graph's locality order (`graph-order.js`, `ordered-graph.js`):
 *   the attraction reads a row's neighbours near it in memory, and P in the
 *   file's order is let go before the layout runs;
 * - the layout (`tsne-layout.js`, FIt-SNE with openTSNE's optimiser);
 * - how faithful it is: each cell's 15 nearest in the layout
 *   (`latent-columns.js` then a neighbor search of the layout's rows, which
 *   permutes what it reads) against its 15 nearest in the latent, its
 *   neighbors' distances (`kept-share.js`).
 *
 * **The grid's room.** The layout's buffers hold a grid of `boxesMost`
 * boxes an axis, and the grid an iteration uses follows the layout's span,
 * known only as it runs. The room is a rule of the cells and the
 * iterations (`gridRoom`), with a margin over the spans measured; no byte
 * depends on it, so it is in no recipe. A layout that outgrows it is
 * refused by its program (`tsne-grid`) and made again with room for twice
 * the boxes it needed (`roomFor`, which the run calls): the same bytes, and
 * the summary says how many times.
 *
 * @module app/compute/kernels/tsne
 */

import { KernelRefusal } from '../../../numerics/refusal.js';
import { shapeOf } from '../../../numerics/program.js';
import { pow } from '../../../numerics/det-math.js';
import { fftLengthAtLeast } from '../../../numerics/fft.js';
import { GRAPH_ORDER } from '../../../numerics/programs/graph-order.js';
import { KEPT_SHARE } from '../../../numerics/programs/kept-share.js';
import { LATENT_COLUMNS } from '../../../numerics/programs/latent-columns.js';
import { LATENT_START } from '../../../numerics/programs/latent-start.js';
import { NEIGHBOR_EXACT, exampleLatent } from '../../../numerics/programs/neighbor-exact.js';
import { NEIGHBOR_SEARCH } from '../../../numerics/programs/neighbor-search.js';
import { NEIGHBOR_GRAPH_WEIGHTS, PERPLEXITY_BISECTION } from '../../../numerics/programs/neighbor-weights.js';
import { ORDERED_GRAPH } from '../../../numerics/programs/ordered-graph.js';
import { TSNE_LAYOUT } from '../../../numerics/programs/tsne-layout.js';
import { searchOf, searchRecipe } from './neighbors.js';

/** The dimensions of a t-SNE: two (FIt-SNE's grid in three is about 50 times the work, and neither openTSNE nor FIt-SNE offers it). */
const DIMENSIONS = 2;

/**
 * openTSNE's optimiser and grid, every recipe alike (Kobak & Berens 2019):
 * momentum 0.8 in both phases; the start scaled to a standard deviation of
 * 10⁻⁴; at least 50 boxes an axis, none wider than a unit of the layout;
 * the divergence estimated every 50 iterations.
 */
const TSNE_FIXED = Object.freeze({ momentum: 0.8, startStd: 1e-4, boxesLeast: 50, boxWidth: 1, klEvery: 50 });

/** The neighbors a cell's kept share counts, in the latent and in the layout. */
export const KEPT_NEIGHBORS = 15;

/** The prefix of what the recipe records of the search of the layout's nearest cells (`searchRecipe`'s keys). */
const KEPT_PREFIX = 'kept_';

/**
 * The perplexity t-SNE's affinities are computed at on `cells` cells,
 * openTSNE's rule (`check_perplexity` over `k = min(cells − 1, ⌊3p⌋)`
 * neighbours): the one asked, unless it is more than the neighbours read,
 * then a third of them. At 30 that is every scope of 31 cells or more; 25
 * cells take 8. 0 where no neighbour is read (a perplexity under a third).
 *
 * @param {number} perplexity
 * @param {number} cells
 */
export function perplexityOn(perplexity, cells) {
  const read = perplexityNeighbors(perplexity, cells) - 1;
  return perplexity > read ? read / 3 : perplexity;
}

/**
 * The neighbors (`n_neighbors`, the cell counted) read at `perplexity` on
 * `cells` cells: ⌊3 · perplexity⌋ + 1, at most the cells (openTSNE's `k`,
 * and the cell); from the perplexity asked.
 *
 * @param {number} perplexity
 * @param {number} cells
 */
export const perplexityNeighbors = (perplexity, cells) => Math.min(cells, Math.floor(3 * perplexity) + 1);

/**
 * The grid's room, a rule of the cells and the iterations after the
 * exaggerated ones: a layout's span at their end grows about as the cells
 * to the power 0.11 and as the root of those iterations, here with half as
 * much again; never under the grid's fewest boxes. Developer doc 40 has the
 * spans it is fitted to and how often a layout outgrows it.
 *
 * @param {number} cells
 * @param {number} iterations - The iterations after the exaggerated ones
 * @returns {number} Boxes an axis, a length the grid's FFT takes
 */
export function gridRoom(cells, iterations) {
  return fftLengthAtLeast(Math.max(TSNE_FIXED.boxesLeast, Math.ceil(GRID_SPAN.margin * gridSpan(cells, iterations))));
}

/** The rule's terms (`gridRoom`): a span and the cells and iterations it was reached at, how it grows, and the margin over it. */
const GRID_SPAN = Object.freeze({ boxes: 125, cells: 3696, iterations: 500, cellsPower: 0.11, margin: 1.5 });

/** The span the rule expects a layout to reach, in boxes (`gridRoom` without its margin). */
// The app's own `pow` (det-math): the room decides how many times a layout is made again, which its summary keeps.
const gridSpan = (cells, iterations) => GRID_SPAN.boxes * pow(Math.max(1, cells) / GRID_SPAN.cells, GRID_SPAN.cellsPower) * Math.sqrt(Math.max(1, iterations) / GRID_SPAN.iterations);

/**
 * The grid a run is priced at the end of (`tsne-layout.js` `boxesPriced`): the span the rule expects, within the
 * room's; a layout made again with more room is priced at the grid it needed.
 */
const boxesPricedOf = (params, shape, boxesMost) => Math.min(boxesMost, shape.room === undefined
  ? fftLengthAtLeast(Math.max(TSNE_FIXED.boxesLeast, Math.ceil(gridSpan(shape.cells, params.n_iter))))
  : fftLengthAtLeast(Math.ceil(boxesMost / 2)));

/** The layout program's parameters from a recipe's, with the grid's room and the grid it is priced at. */
function layoutOf(params, boxesMost, boxesPriced) {
  return {
    iterations: params.early_exaggeration_iter + params.n_iter,
    exaggerated: params.early_exaggeration_iter,
    earlyExaggeration: params.early_exaggeration,
    exaggeration: params.exaggeration,
    learningRate: params.learning_rate ?? 'auto',
    momentum: params.momentum,
    startStd: params.start_std,
    boxesLeast: params.boxes_least,
    boxWidth: params.box_width,
    klEvery: params.kl_every,
    boxesMost,
    boxesPriced,
  };
}

/** The room a chain lays the grid out with: the run's, where it made the layout again (`roomFor`), else the rule's. */
const boxesMostOf = (params, shape) => shape.room?.boxes ?? gridRoom(shape.cells, params.n_iter);

/** The layout program's parameters at a shape: its room (`boxesMostOf`) and the grid it is priced at. */
function layoutAt(params, shape) {
  const boxesMost = boxesMostOf(params, shape);
  return layoutOf(params, boxesMost, boxesPricedOf(params, shape, boxesMost));
}

/** The search of the layout's nearest cells: its program and parameters, from what the recipe records of it. */
function keptSearchOf(params, seed) {
  const recorded = Object.fromEntries(Object.entries(params).filter(([key]) => key.startsWith(KEPT_PREFIX) && key !== 'kept_neighbors')
    .map(([key, value]) => [key.slice(KEPT_PREFIX.length), value]));
  return searchOf({ ...recorded, dimensions: DIMENSIONS }, params.kept_neighbors, seed);
}

/** The iterations at which the divergence is estimated: every `kl_every`, and the last. */
export function divergenceIterations(params) {
  const iterations = params.early_exaggeration_iter + params.n_iter;
  const at = [];
  for (let iteration = params.kl_every; iteration < iterations; iteration += params.kl_every) at.push(iteration);
  at.push(iterations);
  return at;
}

export const TSNE_KERNEL = Object.freeze({
  programs: Object.freeze([LATENT_COLUMNS, LATENT_START, NEIGHBOR_GRAPH_WEIGHTS, GRAPH_ORDER, ORDERED_GRAPH, TSNE_LAYOUT, NEIGHBOR_SEARCH, NEIGHBOR_EXACT, KEPT_SHARE]),

  /**
   * @param {{perplexity: number, early_exaggeration: number, exaggeration: number, learning_rate: number|null,
   *   early_exaggeration_iter: number, n_iter: number, random_state: number}} params - The method's options
   * @param {{cells: number, width: number, distances: boolean}} shape - The cells of the scope, the columns of the
   *   latent the start is taken from, and whether the graph read holds the neighbors' distances
   * @returns {{params: Object, seed: number|null, columns: {}}}
   */
  resolve(params, shape) {
    const { perplexity, early_exaggeration, exaggeration, learning_rate, early_exaggeration_iter, n_iter, random_state } = params;
    if (typeof shape.distances !== 'boolean') throw new TypeError('t-SNE reads the distances of its neighbors, and the plan says nothing of them.');
    // The affinities are of distances: a graph of weights alone has none to read.
    if (!shape.distances) throw new KernelRefusal('no-distances');
    const cells = shape.cells;
    // One cell has no other to be near: no perplexity is over 0.
    if (cells < 2) throw new KernelRefusal('too-few-cells', { cells });
    // A perplexity under a third reads no neighbour (openTSNE's ⌊3p⌋): there is nothing to hold a cell near.
    if (perplexityOn(perplexity, cells) === 0) throw new KernelRefusal('no-neighbors-read', { perplexity });
    const search = searchRecipe({ cells, dimensions: DIMENSIONS, k: KEPT_NEIGHBORS });
    const said = {
      perplexity,
      perplexity_used: perplexityOn(perplexity, cells),
      early_exaggeration, early_exaggeration_iter, exaggeration, n_iter, learning_rate,
      momentum: TSNE_FIXED.momentum,
      start_std: TSNE_FIXED.startStd,
      boxes_least: TSNE_FIXED.boxesLeast,
      box_width: TSNE_FIXED.boxWidth,
      kl_every: TSNE_FIXED.klEvery,
      perplexity_steps: PERPLEXITY_BISECTION.steps,
      perplexity_tolerance: PERPLEXITY_BISECTION.tolerance,
      dimensions: shape.width,
      kept_neighbors: KEPT_NEIGHBORS,
      ...Object.fromEntries(Object.entries(search).map(([key, value]) => [`${KEPT_PREFIX}${key}`, value])),
    };
    // Only the search of the layout's nearest cells draws: an exact one draws nothing.
    const resolved = { params: said, seed: search.exact ? null : random_state, columns: {} };
    // The programs' own checks of their parameters and of a run of this size, before anything is read.
    shapeOf(LATENT_START, { d: shape.width, dim: DIMENSIONS }, { latent: cells * shape.width });
    shapeOf(NEIGHBOR_GRAPH_WEIGHTS, { kernel: 'perplexity', perplexity: said.perplexity_used }, { neighborsIndptr: cells + 1, neighborsIndices: 0, neighborsDistances: 0 });
    shapeOf(TSNE_LAYOUT, layoutAt(said, shape), { indptr: cells + 1, indices: 0, data: 0, perm: cells, inv: cells, start: cells * DIMENSIONS });
    const kept = keptSearchOf(said, resolved.seed);
    shapeOf(kept.program, kept.params, { latent: cells * DIMENSIONS });
    shapeOf(KEPT_SHARE, { k: KEPT_NEIGHBORS, dim: DIMENSIONS }, { indptr: cells + 1, indices: 0, data: 0, near: cells * KEPT_NEIGHBORS, positions: cells * DIMENSIONS });
    return resolved;
  },

  /**
   * @param {{params: Object, seed: number|null}} resolved
   * @param {{cells: number, entriesMost?: number|null, room?: {boxes: number}}} shape - `entriesMost`: the most entries
   *   the neighbors' distances hold, where they are handed over; `room`: the grid's room of a layout made again
   *   (`roomFor`)
   * @param {{rep?: {width: number|null}}} [fed] - The latent a step of the run makes: one made wider than the start's
   *   columns is read through a copy of those
   */
  chain(resolved, shape, fed = {}) {
    const { params, seed } = resolved;
    const n = shape.cells;
    const entries = shape.entriesMost ?? null;
    const d = params.dimensions;
    const width = fed.rep?.width ?? d;
    /** @type {Array<{program: Object, params: Object, inputLengths: Record<string, number|null>, links: Record<string, {step: number, output: string}>}>} */
    const steps = [];
    const copied = width !== d;
    if (copied) steps.push({ program: LATENT_COLUMNS, params: { width, columns: d }, inputLengths: { from: n * width }, links: {} });
    const start = steps.length;
    steps.push({ program: LATENT_START, params: { d, dim: DIMENSIONS }, inputLengths: copied ? {} : { latent: n * d }, links: copied ? { latent: { step: 0, output: 'latent' } } : {} });
    const weights = steps.length;
    steps.push({
      program: NEIGHBOR_GRAPH_WEIGHTS,
      params: { kernel: 'perplexity', perplexity: params.perplexity_used },
      inputLengths: { neighborsIndptr: n + 1, neighborsIndices: entries, neighborsDistances: entries },
      links: {},
    });
    const P = output => ({ step: weights, output });
    const order = steps.length;
    // The locality order reads which cells are joined: P has no weight of a cell to itself.
    steps.push({ program: GRAPH_ORDER, params: {}, inputLengths: { selfWeight: 0 }, links: { indptr: P('indptr'), indices: P('indices') } });
    const ordered = steps.length;
    steps.push({
      program: ORDERED_GRAPH, params: {}, inputLengths: {},
      links: { indptr: P('indptr'), indices: P('indices'), data: P('data'), perm: { step: order, output: 'perm' }, inv: { step: order, output: 'inv' } },
    });
    const layout = steps.length;
    steps.push({
      program: TSNE_LAYOUT,
      params: layoutAt(params, shape),
      inputLengths: {},
      links: {
        indptr: { step: ordered, output: 'rowStart' }, indices: { step: ordered, output: 'column' }, data: { step: ordered, output: 'weight' },
        perm: { step: order, output: 'perm' }, inv: { step: order, output: 'inv' }, start: { step: start, output: 'start' },
      },
    });
    // The search permutes the rows it reads: it reads a copy of the layout, which is given as it was made.
    const copy = steps.length;
    steps.push({ program: LATENT_COLUMNS, params: { width: DIMENSIONS, columns: DIMENSIONS }, inputLengths: {}, links: { from: { step: layout, output: 'positions' } } });
    const kept = keptSearchOf(params, seed);
    const near = steps.length;
    steps.push({ program: kept.program, params: kept.params, inputLengths: {}, links: { latent: { step: copy, output: 'latent' } } });
    const share = steps.length;
    steps.push({
      program: KEPT_SHARE,
      params: { k: KEPT_NEIGHBORS, dim: DIMENSIONS },
      inputLengths: { indptr: n + 1, indices: entries, data: entries },
      links: { near: { step: near, output: 'knnIndices' }, positions: { step: layout, output: 'positions' } },
    });
    return {
      steps,
      takes: {
        rep: copied ? { step: 0, parts: { values: 'from' }, optional: {} } : { step: start, parts: { values: 'latent' }, optional: {} },
        graph: [
          { step: weights, parts: { indptr: 'neighborsIndptr', indices: 'neighborsIndices', data: 'neighborsDistances' }, optional: {} },
          { step: share, parts: { indptr: 'indptr', indices: 'indices', data: 'data' }, optional: {} },
        ],
      },
      gives: { embedding: { step: layout, parts: { values: 'positions' } } },
      reads: { kl: { step: layout, output: 'kl' } },
    };
  },

  /**
   * The columns of the layout, before it is made: what a later step of the
   * same run reads it with.
   *
   * @returns {{embedding: number}}
   */
  widths() {
    return { embedding: DIMENSIONS };
  },

  /**
   * A layout that outgrew the grid's room is made again with room for twice
   * the boxes it needed (no byte depends on the room); any other refusal is
   * the run's to say. Its bytes are the same up to the iteration refused,
   * which then fits: each time it is made again it is refused, if at all,
   * at a later iteration, so it ends. One refused no later than before is
   * the run's to say too.
   *
   * @param {KernelRefusal} refusal
   * @param {{room?: {boxes: number, remade: number, iteration: number}}} shape
   * @returns {Object|null} The shape to lay its chain out again with
   */
  roomFor(refusal, shape) {
    if (refusal.code !== 'tsne-grid') return null;
    const boxes = Number(refusal.facts.boxes);
    const iteration = Number(refusal.facts.iteration);
    if (!Number.isSafeInteger(boxes) || !Number.isSafeInteger(iteration) || iteration <= (shape.room?.iteration ?? -1)) return null;
    return { ...shape, room: { boxes: fftLengthAtLeast(2 * boxes), remade: (shape.room?.remade ?? 0) + 1, iteration } };
  },

  /**
   * @param {{resolved: {params: Object, seed: number|null}, shape: {cells: number}, inputs: {rep: {key: string}},
   *   arrays: Record<string, Record<string, any>>}} made
   */
  elements({ resolved, shape, inputs, arrays }) {
    const { params } = resolved;
    // What scanpy records of a t-SNE: the parameters it was asked for (the learning rate as the rule that set it), the
    // distance, and the latent space it was computed in.
    const record = {
      perplexity: params.perplexity, early_exaggeration: params.early_exaggeration, learning_rate: params.learning_rate ?? 'auto', metric: 'euclidean',
      use_rep: inputs.rep.key,
    };
    return {
      embedding: { array: { values: arrays.embedding.values, shape: [shape.cells, DIMENSIONS] } },
      tsne: { value: { params: record } },
    };
  },

  /**
   * @param {{resolved: {params: Object}, shape: {room?: {remade: number}}, summaries: Array<Record<string, number>>, read: {kl: Float64Array}}} made
   */
  summary({ resolved, shape, summaries, read }) {
    const { params } = resolved;
    const [weights, , , layout, , , kept] = summaries.slice(-7);
    // The estimate at each iteration it was made; none where no two cells are placed, which is a divergence of 0.
    const estimated = new Map();
    for (let at = 0; at + 1 < read.kl.length; at += 2) estimated.set(read.kl[at], read.kl[at + 1]);
    const iterations = divergenceIterations(params);
    return {
      cells: layout.placed,
      non_finite: layout.nonFinite,
      iterations: layout.iterations,
      perplexity: params.perplexity_used,
      perplexity_lowered: params.perplexity_used < params.perplexity,
      kl: layout.kl,
      kl_iterations: iterations,
      kl_by_iteration: iterations.map(iteration => estimated.get(iteration) ?? 0),
      kept_share: kept.listed > 0 ? kept.kept / kept.listed : null,
      cells_few_neighbors: weights.cellsFewNeighbors,
      cells_tied_nearest: weights.cellsTiedNearest,
      grid_boxes: layout.boxesWidest,
      grid_remade: shape.room?.remade ?? 0,
    };
  },

  examples: Object.freeze([
    {
      name: 'four groups of a latent of 6 columns, their 30 nearest by distance, a few iterations',
      params: { perplexity: 9, early_exaggeration_iter: 4, n_iter: 6 },
      run: rng => exampleRun(rng, { cells: 240, width: 6, k: 30 }),
    },
    {
      name: 'a perplexity its cells cannot hold, a learning rate given, no exaggeration after the early iterations',
      params: { perplexity: 30, learning_rate: 20, exaggeration: 1.5, early_exaggeration_iter: 2, n_iter: 5 },
      run: rng => exampleRun(rng, { cells: 40, width: 4, k: 39 }),
    },
    {
      name: 'latent rows that are not finite: those cells have no place and count in no share',
      params: { perplexity: 5, early_exaggeration_iter: 3, n_iter: 3 },
      run: rng => {
        const made = exampleRun(rng, { cells: 150, width: 5, k: 16 });
        const latent = made.inputs.rep.parts.values;
        latent[17 * 5 + 2] = NaN;
        latent[90 * 5] = -Infinity;
        return made;
      },
    },
  ]),
});

/**
 * A run on a latent of `cells` cells in four groups: the start's latent,
 * and each cell's `k` nearest others by Euclidean distance (ties to the
 * smaller cell) as a neighbors result's distances hold them.
 */
function exampleRun(rng, { cells, width, k }) {
  const latent = exampleLatent(rng, cells, width);
  for (let i = 0; i < cells; i++) latent[i * width] += 3 * (i % 4);
  const indptr = new Int32Array(cells + 1);
  const indices = new Int32Array(cells * k);
  const data = new Float32Array(cells * k);
  const order = Array.from({ length: cells }, (_, j) => j);
  for (let i = 0; i < cells; i++) {
    const distance = order.map(j => {
      let sum = 0;
      for (let t = 0; t < width; t++) {
        const difference = latent[i * width + t] - latent[j * width + t];
        sum += difference * difference;
      }
      return Math.sqrt(sum);
    });
    const nearest = order.filter(j => j !== i).sort((a, b) => distance[a] - distance[b] || a - b).slice(0, k);
    nearest.forEach((j, at) => {
      indices[i * k + at] = j;
      data[i * k + at] = distance[j];
    });
    indptr[i + 1] = (i + 1) * k;
  }
  return {
    shape: { cells, width, entriesMost: cells * k, distances: true },
    inputs: { graph: { key: 'tsne_neighbors_distances', parts: { indptr, indices, data } }, rep: { key: 'X_latent', parts: { values: latent } } },
  };
}
