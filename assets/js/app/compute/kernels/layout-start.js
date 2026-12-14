/**
 * @fileoverview Where a layout of a neighbor graph starts (`init_pos`,
 * scanpy's name), for every method that lays one out (`umap`,
 * `draw-graph`): the programs of each start, what a recipe records of it,
 * their checks, their steps and what a summary says of it; and a
 * layout's chain, the start's steps followed by the layout's own
 * (`layoutChain`). A layout that offers no choice of start (`tsne`) takes
 * the `pca` start's steps and check alone (`latentStartSteps`,
 * `checkLatentStart`).
 *
 * - `pca`: the latent's first principal components, in the latent's own
 *   units (`latent-start.js`). A latent of fewer columns than the layout's
 *   dimensions has too few, and the start is refused before anything is
 *   read (`latent-too-narrow`), as umap-learn's and scanpy's PCA start
 *   refuses it; one whose cells spread along fewer directions (its rank:
 *   spatial coordinates stored as x, y and 0) is refused once its
 *   covariance is solved (`latent-rank`), where the start would put every
 *   cell in one plane.
 * - `spectral`: the graph's locality order (`graph-order.js`), the graph
 *   laid out in it (`ordered-graph.js`), the leading
 *   eigenvectors of its normalised adjacency on each connected part, one an
 *   axis of the layout whatever the latent's width (`graph-eigen.js`, a
 *   fixed amount of work: `START_EIGEN`), and each part laid out by them at
 *   the place and size its principal components give it, of as many as the
 *   latent has up to the layout's dimensions (`latent-start.js`, which
 *   answers the latent's rank, and `spectral-start.js`, which places a part
 *   along an axis the latent lacks, by its columns or by its rank, about its
 *   centre).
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
 * A recipe of a start holds `n_components` (the layout's dimensions) and
 * `init_pos`, with what `startRecipe` adds; the seed is the method's.
 *
 * This module is in the code fingerprint of each method that imports it
 * (`compute:umap`, `compute:draw-graph`, `compute:tsne`): a change here
 * makes the kept results of each again.
 *
 * @module app/compute/kernels/layout-start
 */

import { shapeOf } from '../../../numerics/program.js';
import { FORCE_LAYOUT_ITERATIONS } from '../../../numerics/force-layout.js';
import { exampleGraph } from '../../../numerics/programs/graph-input.js';
import { GRAPH_EIGEN } from '../../../numerics/programs/graph-eigen.js';
import { GRAPH_ORDER } from '../../../numerics/programs/graph-order.js';
import { LATENT_COLUMNS } from '../../../numerics/programs/latent-columns.js';
import { LATENT_START } from '../../../numerics/programs/latent-start.js';
import { exampleLatent } from '../../../numerics/programs/neighbor-exact.js';
import { ORDERED_GRAPH } from '../../../numerics/programs/ordered-graph.js';
import { PAGA_START } from '../../../numerics/programs/paga-start.js';
import { PAGA_THRESHOLD } from '../../../numerics/programs/paga.js';
import { SPECTRAL_START } from '../../../numerics/programs/spectral-start.js';
import { SMALL_SEGMENT } from './eigen-recipe.js';

/** The starts a layout may take (`init_pos`, scanpy's name), by name. */
export const LAYOUT_STARTS = Object.freeze({ pca: 'pca', spectral: 'spectral', paga: 'paga' });

/** The programs of a start from the latent's principal components (`latentStartSteps`). */
export const LATENT_START_PROGRAMS = Object.freeze([LATENT_COLUMNS, LATENT_START]);

/** The programs the starts run, each method's kernel lists them before its layout's. */
export const START_PROGRAMS = Object.freeze([...LATENT_START_PROGRAMS, GRAPH_ORDER, ORDERED_GRAPH, GRAPH_EIGEN, SPECTRAL_START, PAGA_START]);

/**
 * The spectral start's eigen solve, every recipe alike: a block of 8
 * columns, the trivial one among them, in 2 and 3 dimensions; filters of
 * degree 20; 10 rounds; a connected part of few rows solved whole, as in
 * every method's solve (`SMALL_SEGMENT`).
 * A fixed amount of work at every size, so a share never costs more than a
 * larger share; fewer products make a worse layout than either start
 * (developer doc 40, the trajectory's numerics, has the measurements behind
 * each).
 */
const START_EIGEN = Object.freeze({ block: 8, degree: 20, rounds: 10, smallSegment: SMALL_SEGMENT });

/**
 * A start's name, checked: one of `LAYOUT_STARTS`.
 *
 * @param {string} initPos
 * @param {string} title - The method in words, as its refusal says it
 */
export function requireStart(initPos, title) {
  if (!Object.hasOwn(LAYOUT_STARTS, initPos)) throw new TypeError(`A ${title} starts from ${Object.keys(LAYOUT_STARTS).join(', ')}, not '${String(initPos)}'.`);
}

/** The eigen program's parameters of a spectral start (`START_EIGEN`). */
function eigenOf(params, seed) {
  return {
    normalise: 'symmetric', answer: 'segments', k: params.n_components + 1,
    block: params.start_block, degree: params.start_degree, rounds: params.start_rounds, smallSegment: params.start_small_segment, seed,
  };
}

/**
 * The principal components a start of a recipe takes of its latent: one a
 * dimension of the layout for a PCA start (a latent of fewer columns, or of
 * a lower rank, is refused by `latent-start.js`), and as many as the latent
 * has columns up to that for a spectral start, whose eigenvectors give every
 * axis its rank leaves out.
 *
 * @param {{init_pos: string, n_components: number}} params
 * @param {number} width - The latent's columns the start is taken from
 */
function componentsOf(params, width) {
  return params.init_pos === LAYOUT_STARTS.spectral ? Math.min(width, params.n_components) : params.n_components;
}

/**
 * The fewest of its `components` a start needs the latent's cells to spread
 * along (`latent-start.js` `least`): every one for a start of them alone,
 * none for a spectral start, which places the axes the latent lacks.
 *
 * @param {{init_pos: string}} params
 * @param {number} components
 */
function leastOf(params, components) {
  return params.init_pos === LAYOUT_STARTS.spectral ? 0 : components;
}

/** The PAGA start's parameters from a recipe's, and the record's groups. */
function pagaStartOf(params, seed, groups) {
  return { dim: params.n_components, groups, iterations: params.paga_iterations, threshold: params.paga_threshold, seed };
}

/** How large the PAGA record a PAGA start reads is, as the plan says it (`shape.result.abstractions.paga`), checked. */
function pagaShapeOf(shape) {
  const paga = shape.result?.abstractions?.paga;
  if (paga === null || paga === undefined || !Number.isSafeInteger(paga.groups) || !Number.isSafeInteger(paga.edges)) {
    throw new TypeError('A layout started from PAGA reads a PAGA record, and the plan says none.');
  }
  return paga;
}

/**
 * What a recipe records of its start (`init_pos`): the PAGA start's layout,
 * or the columns of the latent a principal-component start is taken from,
 * with a spectral start's eigen solve (`START_EIGEN`).
 *
 * @param {string} initPos
 * @param {{width?: number}} shape - As `resolve` takes it
 * @returns {Record<string, unknown>}
 */
export function startRecipe(initPos, shape) {
  if (initPos === LAYOUT_STARTS.paga) return { paga_iterations: FORCE_LAYOUT_ITERATIONS, paga_threshold: PAGA_THRESHOLD };
  if (initPos !== LAYOUT_STARTS.spectral) return { dimensions: shape.width };
  return {
    dimensions: shape.width,
    start_block: START_EIGEN.block, start_degree: START_EIGEN.degree, start_rounds: START_EIGEN.rounds, start_small_segment: START_EIGEN.smallSegment,
  };
}

/**
 * The check of a start from the latent's first `components` principal
 * components, before anything is read: a latent of fewer columns is
 * refused here (`latent-too-narrow`, which each method words), as
 * scikit-learn's PCA refuses it.
 *
 * @param {{cells: number, width?: number}} shape - As `resolve` takes it: the cells, and the latent's columns
 * @param {number} components
 */
export function checkLatentStart(shape, components, least = components) {
  shapeOf(LATENT_START, { d: shape.width, dim: components, least }, { latent: shape.cells * shape.width });
}

/**
 * The steps of a start from the latent's first `components` principal
 * components (`latent-start.js`), the chain's first: a copy of the
 * latent's first `columns` columns where a step of the run makes one wider
 * (`fed.rep.width`), then the components. `rep` is how the chain takes the
 * latent, `start` the engine output the components are, which the layout
 * (or a spectral start) reads, and `rank` the one of the latent's rank.
 *
 * @param {number} cells
 * @param {number} columns - The latent's columns the start is taken from (a recipe's `dimensions`)
 * @param {number} components
 * @param {{rep?: {width: number|null}}} fed - As `chain` takes it
 * @param {number} [least] - The components the cells must spread along (`leastOf`): all of them unless said
 * @returns {{steps: Array<{program: Object, params: Object, inputLengths: Record<string, number|null>, links: Record<string, {step: number, output: string}>}>,
 *   rep: {step: number, parts: Record<string, string>, optional: Record<string, string>}, start: {step: number, output: string},
 *   rank: {step: number, output: string}}}
 */
export function latentStartSteps(cells, columns, components, fed, least = components) {
  const width = fed.rep?.width ?? columns;
  const copied = width !== columns;
  /** @type {Array<{program: Object, params: Object, inputLengths: Record<string, number|null>, links: Record<string, {step: number, output: string}>}>} */
  const steps = [];
  if (copied) steps.push({ program: LATENT_COLUMNS, params: { width, columns }, inputLengths: { from: cells * width }, links: {} });
  const at = steps.length;
  steps.push({
    program: LATENT_START,
    params: { d: columns, dim: components, least },
    inputLengths: copied ? {} : { latent: cells * columns },
    links: copied ? { latent: { step: 0, output: 'latent' } } : {},
  });
  const rep = copied ? { step: 0, parts: { values: 'from' }, optional: {} } : { step: at, parts: { values: 'latent' }, optional: {} };
  return { steps, rep, start: { step: at, output: 'start' }, rank: { step: at, output: 'rank' } };
}

/**
 * The start's programs' own checks of their parameters and of a run of this
 * size, before anything is read: a principal-component start of more
 * dimensions than the latent has columns is refused here
 * (`latent-too-narrow`, which each method words; one of more than its rank
 * is refused by the run, `latent-rank`).
 *
 * @param {Object} params - A resolved recipe's `params`
 * @param {number} seed
 * @param {{cells: number, width?: number}} shape - As `resolve` takes it
 */
export function checkStart(params, seed, shape) {
  const n = shape.cells;
  if (params.init_pos === LAYOUT_STARTS.paga) return;
  const components = componentsOf(params, shape.width);
  checkLatentStart(shape, components, leastOf(params, components));
  if (params.init_pos === LAYOUT_STARTS.spectral) {
    shapeOf(GRAPH_EIGEN, eigenOf(params, seed), {
      rowStart: n + 1, column: 0, weight: 0, rowSelf: 0, perm: n, inv: n, label: n, segStart: n + 1,
    });
  }
}

/**
 * What a summary says of the start, from the summaries of its steps
 * (`startChain`'s, in order).
 *
 * @param {Object} params - A resolved recipe's `params`
 * @param {Array<Record<string, number>>} started
 * @returns {Record<string, number|boolean>}
 */
export function startSummary(params, started) {
  if (params.init_pos === LAYOUT_STARTS.spectral) {
    const [eigen, spectral] = started.slice(-2);
    return { start_parts: spectral.parts, start_kept: spectral.kept, start_residual: eigen.residual, start_products: eigen.products };
  }
  if (params.init_pos === LAYOUT_STARTS.paga) {
    const [paga] = started;
    return { start_groups: paga.groups, start_ungrouped: paga.ungrouped, start_laid_out: paga.laidOut === 1 };
  }
  return {};
}

/**
 * The steps of a start (`init_pos`) of a recipe, the inputs they take and
 * the engine output the layout starts from (`start`): the chain's first
 * steps, which the layout's step follows (`layoutChain`). `graph` lists the
 * steps that take the neighbor graph.
 *
 * @param {Object} params - A resolved recipe's `params`
 * @param {number} seed
 * @param {{cells: number, entriesMost?: number|null, result?: Object}} shape - As `chain` takes it
 * @param {{rep?: {width: number|null}}} fed - As `chain` takes it
 * @returns {{steps: Array<{program: Object, params: Object, inputLengths: Record<string, number|null>, links: Record<string, {step: number, output: string}>}>,
 *   takes: Record<string, any>, graph: Array<{step: number, parts: Record<string, string>, optional: Record<string, string>}>, start: {step: number, output: string}}}
 */
function startChain(params, seed, shape, fed) {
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
  if (params.init_pos === LAYOUT_STARTS.paga) {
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
    const components = componentsOf(params, params.dimensions);
    const latent = latentStartSteps(n, params.dimensions, components, fed, leastOf(params, components));
    steps.push(...latent.steps);
    takes.rep = latent.rep;
    start = latent.start;
    if (params.init_pos === LAYOUT_STARTS.spectral) {
      const order = steps.length;
      // The locality order reads which cells are joined, not the weights; each cell's weight to itself is part of
      // the operator, handed apart from its rows by whoever reads a stored graph.
      steps.push({ program: GRAPH_ORDER, params: {}, inputLengths: { indptr: n + 1, indices: entries, selfWeight: n }, links: {} });
      graph.push({ step: order, parts: { indptr: 'indptr', indices: 'indices' }, optional: { diagonal: 'selfWeight' } });
      // The graph laid out in the order, which the eigenpairs read: the graph as read is let go once it is.
      const ordered = steps.length;
      steps.push({
        program: ORDERED_GRAPH,
        params: {},
        inputLengths: { indptr: n + 1, indices: entries, data: entries, selfWeight: n },
        links: { perm: { step: order, output: 'perm' }, inv: { step: order, output: 'inv' } },
      });
      graph.push({ step: ordered, parts: { indptr: 'indptr', indices: 'indices', data: 'data' }, optional: { diagonal: 'selfWeight' } });
      const eigen = steps.length;
      steps.push({
        program: GRAPH_EIGEN,
        params: eigenOf(params, seed),
        inputLengths: {},
        links: {
          rowStart: { step: ordered, output: 'rowStart' }, column: { step: ordered, output: 'column' }, weight: { step: ordered, output: 'weight' }, rowSelf: { step: ordered, output: 'rowSelf' },
          perm: { step: order, output: 'perm' }, inv: { step: order, output: 'inv' }, label: { step: order, output: 'label' }, segStart: { step: order, output: 'segStart' },
        },
      });
      steps.push({
        program: SPECTRAL_START,
        params: { dim, components },
        inputLengths: {},
        links: {
          vectors: { step: eigen, output: 'vectors' }, label: { step: order, output: 'label' }, segStart: { step: order, output: 'segStart' },
          start: latent.start, rank: latent.rank,
        },
      });
      start = { step: steps.length - 1, output: 'placed' };
    }
  }
  return { steps, takes, graph, start };
}

/**
 * A layout's chain: its start's steps (`startChain`), then the layout's
 * program, which reads the start and the neighbor graph, as the last step.
 *
 * @param {Object} params - A resolved recipe's `params`
 * @param {number} seed
 * @param {{cells: number, entriesMost?: number|null, result?: Object}} shape - As `chain` takes it
 * @param {{rep?: {width: number|null}}} fed - As `chain` takes it
 * @param {{program: Object, params: Object}} layout - The layout's program and its parameters
 * @returns {{steps: Array<Object>, takes: Record<string, any>, layout: number}} `layout`: the layout's step
 */
export function layoutChain(params, seed, shape, fed, layout) {
  const entries = shape.entriesMost ?? null;
  const n = shape.cells;
  const { steps, takes, graph, start } = startChain(params, seed, shape, fed);
  const at = steps.length;
  steps.push({ program: layout.program, params: layout.params, inputLengths: { indptr: n + 1, indices: entries, data: entries }, links: { start } });
  graph.push({ step: at, parts: { indptr: 'indptr', indices: 'indices', data: 'data' }, optional: {} });
  takes.graph = graph.length === 1 ? graph[0] : graph;
  return { steps, takes, layout: at };
}

/**
 * The inputs of an example run whose latent rows 17, 120 and 239 hold a
 * NaN, a −∞ and a +∞, over a graph of 240 cells (two with no edge).
 *
 * @param {Object} rng - A stream of `numerics/rng.js`
 */
export function exampleUnplaced(rng) {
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
 * The inputs of an example run of a PAGA start: a graph of `cells` cells
 * in `groups` groups (cell `v` of group `v mod groups`, as `exampleGraph`
 * groups them, a few of none), a record joining each group to the next and
 * the last to none, its places in `dim` dimensions where it has them.
 *
 * @param {Object} rng - A stream of `numerics/rng.js`
 * @param {{cells: number, groups: number, dim: number, places: boolean}} of
 */
export function examplePagaRun(rng, { cells, groups, dim, places }) {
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
