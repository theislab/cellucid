/**
 * @fileoverview The numbers of the method `umap`: the programs that lay a
 * neighbor graph out in 2 or 3 dimensions from one of three starts, with
 * which parameters, and what the result holds.
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:umap`): a change here makes every kept result of the method
 * again. Its words are in `../methods/umap.js`. What `resolve`, `chain`,
 * `elements` and `summary` answer is said in `./neighbors.js`.
 *
 * The start (`init_pos`), each a chain of programs that ends in the layout
 * (`umap-layout.js`, which stretches whatever start it is handed to
 * [0, 10] and runs the epochs):
 *
 * - `pca`: the latent's first principal components (`latent-start.js`).
 * - `spectral`: the graph's locality order (`graph-order.js`), the leading
 *   eigenvectors of its normalised adjacency on each connected part
 *   (`graph-eigen.js`, a fixed amount of work: `START_EIGEN`), and each part
 *   laid out by them at its principal components' place and size
 *   (`latent-start.js`, `spectral-start.js`).
 * - `paga`: each cell near its group's place in a PAGA result
 *   (`paga-start.js`). The plan says how large the record it read is
 *   (`shape.result.abstractions.paga`: its groups, its edges, the
 *   dimensions of its places or null) and hands the result's parts: `codes`
 *   (each cell's group, by the record's groups field), `edgeA`, `edgeB`,
 *   `edgeW` (its connectivities as `paga-record.js` answers them) and `pos`
 *   (its places, read only where they are in the layout's dimensions;
 *   otherwise they are laid out here). Which of the two is a function of the
 *   record the recipe names, so the recipe holds neither.
 *
 * @module app/compute/kernels/umap
 */

import { shapeOf } from '../../../numerics/program.js';
import { FORCE_LAYOUT_ITERATIONS } from '../../../numerics/force-layout.js';
import { exampleGraph } from '../../../numerics/programs/graph-input.js';
import { GRAPH_EIGEN } from '../../../numerics/programs/graph-eigen.js';
import { GRAPH_ORDER } from '../../../numerics/programs/graph-order.js';
import { LATENT_COLUMNS } from '../../../numerics/programs/latent-columns.js';
import { LATENT_START } from '../../../numerics/programs/latent-start.js';
import { exampleLatent } from '../../../numerics/programs/neighbor-exact.js';
import { PAGA_START } from '../../../numerics/programs/paga-start.js';
import { PAGA_THRESHOLD } from '../../../numerics/programs/paga.js';
import { SPECTRAL_START } from '../../../numerics/programs/spectral-start.js';
import { UMAP_LAYOUT, umapCurve } from '../../../numerics/programs/umap-layout.js';

/** The starts a layout may take (`init_pos`, scanpy's name), by name. */
export const UMAP_STARTS = Object.freeze({ pca: 'pca', spectral: 'spectral', paga: 'paga' });

/**
 * The spectral start's eigen solve, every recipe alike: a block of 8
 * columns, the trivial one among them, in 2 and 3 dimensions; filters of
 * degree 20; 10 rounds; a connected part of at most 160 rows solved whole.
 * A fixed amount of work at every size, so a share never costs more than a
 * larger share; fewer products make a worse layout than either start
 * (developer doc 40, the trajectory's numerics, has the measurements behind
 * each).
 */
const START_EIGEN = Object.freeze({ block: 8, degree: 20, rounds: 10, smallSegment: 160 });

/** The layout program's own parameters from a recipe's (`resolve`). */
function layoutOf(params, seed) {
  return {
    dim: params.n_components, epochs: params.maxiter, a: params.a, b: params.b,
    alpha: params.alpha, gamma: params.gamma, negatives: params.negative_sample_rate, seed,
  };
}

/** The eigen program's parameters of a spectral start (`START_EIGEN`). */
function eigenOf(params, seed) {
  return {
    normalise: 'symmetric', answer: 'segments', k: params.n_components + 1,
    block: params.start_block, degree: params.start_degree, rounds: params.start_rounds, smallSegment: params.start_small_segment, seed,
  };
}

/** The PAGA start's parameters from a recipe's, and the record's groups. */
function pagaStartOf(params, seed, groups) {
  return { dim: params.n_components, groups, iterations: params.paga_iterations, threshold: params.paga_threshold, seed };
}

/** How large the PAGA record a PAGA start reads is, as the plan says it (`shape.result.abstractions.paga`), checked. */
function pagaShapeOf(shape) {
  const paga = shape.result?.abstractions?.paga;
  if (paga === null || paga === undefined || !Number.isSafeInteger(paga.groups) || !Number.isSafeInteger(paga.edges)) {
    throw new TypeError('A UMAP started from PAGA reads a PAGA record, and the plan says none.');
  }
  return paga;
}

export const UMAP_KERNEL = Object.freeze({
  programs: Object.freeze([LATENT_COLUMNS, LATENT_START, GRAPH_ORDER, GRAPH_EIGEN, SPECTRAL_START, PAGA_START, UMAP_LAYOUT]),

  /**
   * @param {{n_components: number, min_dist: number, spread: number, maxiter: number, alpha: number, gamma: number,
   *   negative_sample_rate: number, random_state: number, init_pos: string}} params - The method's options
   * @param {{cells: number, width?: number}} shape - The cells of the scope, and the columns of the latent a
   *   principal-component start is taken from, as it is handed over
   * @returns {{params: Object, seed: number, columns: {}}}
   */
  resolve(params, shape) {
    const { n_components, min_dist, spread, maxiter, alpha, gamma, negative_sample_rate, random_state, init_pos } = params;
    if (!Object.hasOwn(UMAP_STARTS, init_pos)) throw new TypeError(`A UMAP starts from ${Object.keys(UMAP_STARTS).join(', ')}, not '${String(init_pos)}'.`);
    const { a, b } = umapCurve(spread, min_dist);
    /** @type {Record<string, unknown>} */
    const said = { n_components, min_dist, spread, a, b, init_pos, maxiter, alpha, gamma, negative_sample_rate };
    if (init_pos === UMAP_STARTS.paga) {
      said.paga_iterations = FORCE_LAYOUT_ITERATIONS;
      said.paga_threshold = PAGA_THRESHOLD;
    } else {
      said.dimensions = shape.width;
    }
    if (init_pos === UMAP_STARTS.spectral) {
      said.start_block = START_EIGEN.block;
      said.start_degree = START_EIGEN.degree;
      said.start_rounds = START_EIGEN.rounds;
      said.start_small_segment = START_EIGEN.smallSegment;
    }
    const resolved = { params: said, seed: random_state, columns: {} };
    // The programs' own checks of their parameters and of a run of this size, before anything is read.
    const n = shape.cells;
    shapeOf(UMAP_LAYOUT, layoutOf(said, random_state), { start: n * n_components, indptr: n + 1, indices: 0, data: 0 });
    if (init_pos !== UMAP_STARTS.paga) shapeOf(LATENT_START, { d: shape.width, dim: n_components }, { latent: n * shape.width });
    if (init_pos === UMAP_STARTS.spectral) {
      shapeOf(GRAPH_EIGEN, eigenOf(said, random_state), {
        indptr: n + 1, indices: 0, data: 0, selfWeight: 0, perm: n, inv: n, label: n, segStart: n + 1,
      });
    }
    return resolved;
  },

  /**
   * @param {{params: Object, seed: number}} resolved
   * @param {{cells: number, entriesMost?: number|null, result?: {abstractions?: Record<string, {groups: number, edges: number,
   *   dimensions: number|null}>}}} shape - `entriesMost`: the most entries the graph holds, where it is handed over (a graph
   *   an earlier step of the chain makes says its own); `result`: of a PAGA start, how large the record it reads is
   * @param {{rep?: {width: number|null}}} [fed] - The latent space a step of the run makes, with its columns: one
   *   made wider than the columns the start is taken from is read through a copy of those (`latent-columns`)
   */
  chain(resolved, shape, fed = {}) {
    const { params, seed } = resolved;
    const entries = shape.entriesMost ?? null;
    const n = shape.cells;
    const dim = params.n_components;
    /** @type {Array<{program: Object, params: Object, inputLengths: Record<string, number|null>, links: Record<string, {step: number, output: string}>}>} */
    const steps = [];
    /** @type {Record<string, any>} */
    const takes = {};
    /** @type {Array<{step: number, parts: Record<string, string>, optional: Record<string, string>}>} */
    const graph = [];
    let start;
    if (params.init_pos === UMAP_STARTS.paga) {
      const paga = pagaShapeOf(shape);
      // The record's places where they are in the layout's dimensions; otherwise the start lays the groups out.
      const places = paga.dimensions === dim;
      steps.push({
        program: PAGA_START,
        params: pagaStartOf(params, seed, paga.groups),
        inputLengths: { codes: n, edgeA: paga.edges, edgeB: paga.edges, edgeW: paga.edges, pos: places ? paga.groups * dim : 0 },
        links: {},
      });
      takes.paga = { step: 0, parts: { codes: 'codes', edgeA: 'edgeA', edgeB: 'edgeB', edgeW: 'edgeW', ...(places ? { pos: 'pos' } : {}) }, optional: {} };
      start = { step: 0, output: 'placed' };
    } else {
      const d = params.dimensions;
      const width = fed.rep?.width ?? d;
      const copied = width !== d;
      if (copied) steps.push({ program: LATENT_COLUMNS, params: { width, columns: d }, inputLengths: { from: n * width }, links: {} });
      const latentAt = steps.length;
      steps.push({
        program: LATENT_START,
        params: { d, dim },
        inputLengths: copied ? {} : { latent: n * d },
        links: copied ? { latent: { step: 0, output: 'latent' } } : {},
      });
      takes.rep = copied ? { step: 0, parts: { values: 'from' }, optional: {} } : { step: latentAt, parts: { values: 'latent' }, optional: {} };
      start = { step: latentAt, output: 'start' };
      if (params.init_pos === UMAP_STARTS.spectral) {
        const order = steps.length;
        // The locality order reads which cells are joined, not the weights; each cell's weight to itself is part of
        // the operator, handed apart from its rows by whoever reads a stored graph.
        steps.push({ program: GRAPH_ORDER, params: {}, inputLengths: { indptr: n + 1, indices: entries, selfWeight: n }, links: {} });
        graph.push({ step: order, parts: { indptr: 'indptr', indices: 'indices' }, optional: { diagonal: 'selfWeight' } });
        const eigen = steps.length;
        steps.push({
          program: GRAPH_EIGEN,
          params: eigenOf(params, seed),
          inputLengths: { indptr: n + 1, indices: entries, data: entries, selfWeight: n },
          links: {
            perm: { step: order, output: 'perm' }, inv: { step: order, output: 'inv' }, label: { step: order, output: 'label' }, segStart: { step: order, output: 'segStart' },
          },
        });
        graph.push({ step: eigen, parts: { indptr: 'indptr', indices: 'indices', data: 'data' }, optional: { diagonal: 'selfWeight' } });
        steps.push({
          program: SPECTRAL_START,
          params: { dim },
          inputLengths: {},
          links: {
            vectors: { step: eigen, output: 'vectors' }, label: { step: order, output: 'label' }, segStart: { step: order, output: 'segStart' },
            start: { step: latentAt, output: 'start' },
          },
        });
        start = { step: steps.length - 1, output: 'placed' };
      }
    }
    const layout = steps.length;
    steps.push({
      program: UMAP_LAYOUT,
      params: layoutOf(params, seed),
      inputLengths: { indptr: n + 1, indices: entries, data: entries },
      links: { start },
    });
    graph.push({ step: layout, parts: { indptr: 'indptr', indices: 'indices', data: 'data' }, optional: {} });
    takes.graph = graph.length === 1 ? graph[0] : graph;
    return { steps, takes, gives: { embedding: { step: layout, parts: { values: 'positions' } } } };
  },

  /**
   * The columns of the layout, before it is made: what a later step of the
   * same run reads it with.
   *
   * @param {{params: {n_components: number}}} resolved
   * @returns {{embedding: number}}
   */
  widths(resolved) {
    return { embedding: resolved.params.n_components };
  },

  /**
   * @param {{resolved: {params: Object, seed: number}, shape: {cells: number}, arrays: Record<string, Record<string, any>>}} made
   */
  elements({ resolved, shape, arrays }) {
    // What scanpy records of a UMAP: its curve, and its seed when that is not 0.
    const params = { a: resolved.params.a, b: resolved.params.b };
    if (resolved.seed !== 0) params.random_state = resolved.seed;
    return {
      embedding: { array: { values: arrays.embedding.values, shape: [shape.cells, resolved.params.n_components] } },
      umap: { value: { params } },
    };
  },

  /**
   * @param {{resolved: {params: Object}, summaries: Array<Record<string, number>>}} made
   */
  summary({ resolved, summaries }) {
    const { params } = resolved;
    const layout = summaries[summaries.length - 1];
    const answer = {
      cells: layout.placed,
      epochs: layout.epochs,
      dimensions: params.n_components,
      non_finite: layout.nonFinite,
    };
    if (params.init_pos === UMAP_STARTS.spectral) {
      const eigen = summaries[summaries.length - 3];
      const spectral = summaries[summaries.length - 2];
      return { ...answer, start_parts: spectral.parts, start_kept: spectral.kept, start_residual: eigen.residual, start_products: eigen.products };
    }
    if (params.init_pos === UMAP_STARTS.paga) {
      const paga = summaries[0];
      return { ...answer, start_groups: paga.groups, start_ungrouped: paga.ungrouped, start_laid_out: paga.laidOut === 1 };
    }
    return answer;
  },

  examples: Object.freeze([
    {
      name: 'a graph of 150 cells, the start from a latent of 6 columns, another seed',
      params: { maxiter: 40, random_state: 2 },
      run: rng => {
        const graph = exampleGraph(rng, { n: 150, groups: 3, degree: 5, alone: 2 });
        return {
          shape: { cells: 150, width: 6, entriesMost: graph.indices.length },
          inputs: { graph: { key: 'connectivities', parts: graph }, rep: { key: 'X_latent', parts: { values: exampleLatent(rng, 150, 6) } } },
        };
      },
    },
    {
      name: 'three dimensions of another curve',
      params: { n_components: 3, min_dist: 0.1, spread: 1.5, maxiter: 30 },
      run: rng => {
        const graph = exampleGraph(rng, { n: 90, groups: 4, degree: 6 });
        return {
          shape: { cells: 90, width: 4, entriesMost: graph.indices.length },
          inputs: { graph: { key: 'connectivities', parts: graph }, rep: { key: 'X_latent', parts: { values: exampleLatent(rng, 90, 4) } } },
        };
      },
    },
    {
      name: 'a spectral start of a graph of several parts and cells of no edge, each cell\'s weight to itself handed apart',
      params: { init_pos: 'spectral', maxiter: 30 },
      run: rng => {
        const graph = exampleGraph(rng, { n: 400, groups: 4, degree: 2, alone: 3 });
        const diagonal = Float32Array.from({ length: 400 }, (_, cell) => (cell % 13 === 0 ? 0.5 : 0));
        return {
          shape: { cells: 400, width: 5, entriesMost: graph.indices.length },
          inputs: { graph: { key: 'connectivities', parts: { ...graph, diagonal } }, rep: { key: 'X_latent', parts: { values: exampleLatent(rng, 400, 5) } } },
        };
      },
    },
    {
      name: 'latent rows that are not finite: those cells have no place and move no other',
      params: { n_components: 3, maxiter: 20, random_state: 3 },
      run: rng => exampleUnplaced(rng),
    },
    {
      name: 'latent rows that are not finite, a spectral start: placed by the graph where they are joined to it',
      params: { init_pos: 'spectral', maxiter: 20 },
      run: rng => exampleUnplaced(rng),
    },
    {
      name: 'a spectral start in three dimensions',
      params: { init_pos: 'spectral', n_components: 3, maxiter: 20, random_state: 5 },
      run: rng => {
        const graph = exampleGraph(rng, { n: 300, groups: 3, degree: 6 });
        return {
          shape: { cells: 300, width: 4, entriesMost: graph.indices.length },
          inputs: { graph: { key: 'connectivities', parts: { ...graph, diagonal: new Float32Array(300) } }, rep: { key: 'X_latent', parts: { values: exampleLatent(rng, 300, 4) } } },
        };
      },
    },
    {
      name: 'a PAGA start from the record\'s places, cells of no group',
      params: { init_pos: 'paga', maxiter: 30 },
      run: rng => examplePagaRun(rng, { cells: 240, groups: 5, dim: 2, places: true }),
    },
    {
      name: 'a PAGA start in three dimensions, the places laid out here',
      params: { init_pos: 'paga', n_components: 3, maxiter: 20, random_state: 1 },
      run: rng => examplePagaRun(rng, { cells: 200, groups: 6, dim: 2, places: true }),
    },
    {
      name: 'a PAGA start from a record never laid out',
      params: { init_pos: 'paga', maxiter: 20 },
      run: rng => examplePagaRun(rng, { cells: 160, groups: 4, dim: 2, places: false }),
    },
  ]),
});

/**
 * A run on a latent whose rows 17, 120 and 239 hold a NaN, a −∞ and a +∞,
 * over a graph of 240 cells (two with no edge).
 */
function exampleUnplaced(rng) {
  const graph = exampleGraph(rng, { n: 240, groups: 3, degree: 5, alone: 2 });
  const latent = exampleLatent(rng, 240, 4);
  latent[17 * 4 + 2] = NaN;
  latent[120 * 4] = -Infinity;
  latent[239 * 4 + 1] = Infinity;
  return {
    shape: { cells: 240, width: 4, entriesMost: graph.indices.length },
    inputs: { graph: { key: 'connectivities', parts: { ...graph, diagonal: new Float32Array(240) } }, rep: { key: 'X_latent', parts: { values: latent } } },
  };
}

/**
 * A run of a PAGA start: a graph of `cells` cells in `groups` groups (cell
 * `v` of group `v mod groups`, as `exampleGraph` groups them, a few of none),
 * a record joining each group to the next and the last to none, its places
 * in `dim` dimensions where it has them.
 */
function examplePagaRun(rng, { cells, groups, dim, places }) {
  const graph = exampleGraph(rng, { n: cells, groups, degree: 5 });
  const codes = Int32Array.from({ length: cells }, (_, cell) => (cell % 17 === 3 ? -1 : cell % groups));
  const pairs = groups - 2;
  const record = {
    codes,
    edgeA: Uint32Array.from({ length: pairs }, (_, at) => at),
    edgeB: Uint32Array.from({ length: pairs }, (_, at) => at + 1),
    edgeW: Float32Array.from({ length: pairs }, () => Math.fround(0.05 + rng.unit())),
    ...(places ? { pos: Float64Array.from({ length: groups * dim }, () => rng.unit() * 3) } : {}),
  };
  return {
    shape: { cells, entriesMost: graph.indices.length, result: { roles: ['paga'], abstractions: { paga: { groups, edges: pairs, dimensions: places ? dim : null } } } },
    inputs: { graph: { key: 'connectivities', parts: graph }, paga: { key: 'paga', parts: record } },
  };
}
