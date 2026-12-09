/**
 * @fileoverview The numbers of the method `embedding-density`: the density
 * of cells in an embedding of 2 or 3 dimensions, within each group of a
 * labeling or over every cell (`numerics/programs/embedding-density.js`),
 * with which parameters, and what the result holds.
 *
 * **Sized by what it reads** (`sizedBy`): the grid of each group follows
 * the group's cells (a fixed count of grid points to a kernel width, over
 * its whitened box), so the chain's buffers are known once the embedding's
 * rows and the labeling's codes are. `sizes` makes the groups' frames of
 * them; the plan reads them where their values are in this browser, and
 * otherwise the run reads them when its chain opens (`app/compute/resolve.js`
 * `sizedPlan`). Until then a price takes each group's grid at the spread of
 * a typical embedding (`TYPICAL_SPREAD`).
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:embedding-density`): a change here makes every kept result of
 * the method again. Its words are in `../methods/embedding-density.js`. What
 * `resolve`, `chain`, `elements` and `summary` answer is said in
 * `./neighbors.js`.
 *
 * @module app/compute/kernels/embedding-density
 */

import { shapeOf } from '../../../numerics/program.js';
import { pow } from '../../../numerics/det-math.js';
import { exampleLatent } from '../../../numerics/programs/neighbor-exact.js';
import {
  EMBEDDING_DENSITY, FRAME_PARTS, blocksOf, densityFrameSteps, finished, frameNodesAt, frameStride, frameTapsAt,
} from '../../../numerics/programs/embedding-density.js';

/**
 * Grid points to a kernel width: the error on the [0, 1] scale stays under
 * 0.01 over every cell and 0.015 within a group at any number of cells,
 * where a grid of a fixed size errs more as the cells grow, and a small
 * group whose cells crowd near its densest (a t-SNE's compact cluster)
 * keeps their order, which 4 points to a width swaps (developer doc 40, the
 * embedding density).
 */
const PER_WIDTH = 5;

/**
 * Kernel widths the Gaussian is summed out to on each side: its tail past
 * them moves no density by more than 10⁻⁴ on the [0, 1] scale, a
 * hundredth of the grid's own error, and the work falls as the cut's cube
 * in 3D (developer doc 40, the embedding density).
 */
const CUT = 4;

/**
 * The half-width of a group's whitened cells, in the group's standard
 * deviations, that a price takes where the embedding is not read yet (a
 * result the run makes first); the run sizes its grid from the cells
 * themselves. A whole embedding's cells reach about 2 of them from their
 * mean, a group's 2.4 to 6.8 at the median by cell type (a scattered type
 * further): 5 stands between, so such a price is of the order of the run's
 * grid (developer doc 40, the embedding density).
 */
const TYPICAL_SPREAD = 5;

/**
 * What sizing a run takes a cell on the page before this page measured one
 * of its series (`sizedBy.measured`), by its embedding's dimensions and
 * whether it reads groups: the embedding's rows (and the labeling's codes)
 * read into the page, and the frames made there (developer doc 40, the
 * embedding density; Chromium at Suo).
 */
const SIZING_CELL_NS = Object.freeze({ '2D': 120, '2D by group': 205, '3D': 195, '3D by group': 410 });

/** The groups a run is computed in: the categories of the labeling it reads (`shape.labelings.groups`), else one. */
const groupsOf = (grouped, shape) => (grouped ? Math.max(1, shape.labelings.groups?.categories ?? 1) : 1);

/** The embedding a plan reads (`shape.embeddings`, by its input's role), checked. */
function embeddingOf(shape) {
  const embedding = shape.embeddings?.embedding;
  if (embedding === null || embedding === undefined || typeof embedding.key !== 'string' || (embedding.dims !== 2 && embedding.dims !== 3)) {
    throw new TypeError('The embedding density reads an embedding of 2 or 3 columns, and the plan names none.');
  }
  return embedding;
}

/**
 * The groups' frames a price takes before the embedding is read: each
 * group of an equal share of the cells, its whitened cells `TYPICAL_SPREAD`
 * standard deviations each side of its mean.
 */
function typicalFrames(cells, d, groups) {
  const stride = frameStride(d);
  const frames = new Array(groups * stride).fill(0);
  const share = Math.max(1, Math.round(cells / groups));
  // In kernel widths, a standard deviation is 1 / Scott's factor.
  const nodes = Math.ceil(2 * TYPICAL_SPREAD * pow(share, 1 / (d + 4)) * PER_WIDTH) + 1;
  for (let g = 0; g < groups; g++) {
    frames[g * stride + FRAME_PARTS.cells] = share;
    // Every block of its grid in every numbering: the most a grid of its size costs.
    for (let k = 0; k <= d; k++) frames[g * stride + FRAME_PARTS.blocks + k] = blocksOf(nodes, CUT * PER_WIDTH) ** d;
    // Every node of the grid summing every tap in every pass.
    frames[g * stride + frameTapsAt(d)] = d * nodes ** d * (2 * CUT * PER_WIDTH + 1);
    for (let j = 0; j < d; j++) frames[g * stride + frameNodesAt(d) + j] = nodes;
  }
  return frames;
}

/** The program's parameters from a recipe's and the plan's frames (or a price's). */
function programParams(resolved, shape) {
  const d = resolved.params.dimensions;
  const groups = groupsOf(resolved.params.groupby !== null, shape);
  const frames = shape.sized?.frames ?? typicalFrames(shape.cells, d, groups);
  return { dims: d, groups, frames, perWidth: resolved.params.per_width, cut: resolved.params.cut };
}

/** The program's input lengths: the embedding's rows, and each cell's group where a labeling is read. */
function inputLengthsOf(resolved, shape) {
  return { embedding: shape.cells * resolved.params.dimensions, codes: resolved.params.groupby === null ? 0 : shape.cells };
}

export const EMBEDDING_DENSITY_KERNEL = Object.freeze({
  programs: Object.freeze([EMBEDDING_DENSITY]),

  /**
   * The inputs whose values size the chain (the embedding's rows, the
   * labeling's codes), by role, and the sizes made of them, in steps a
   * page runs one a task (a generator that returns them): the groups'
   * frames (`densityFrameSteps`). `read.groups` is null where no labeling
   * is read.
   */
  sizedBy: Object.freeze({
    roles: Object.freeze(['embedding', 'groups']),
    /**
     * @param {{cells: number, embeddings: {embedding: {dims: number}}, labelings: {groups: {categories: number}|null}}} shape
     * @param {{embedding: Float32Array, groups: Int32Array|null}} read - In the scope's order
     * @returns {Generator<undefined, {frames: number[]}, void>}
     */
    *sizes(shape, read) {
      const { dims } = embeddingOf(shape);
      const grouped = read.groups !== null;
      return { frames: yield* densityFrameSteps(read.embedding, dims, grouped ? read.groups : new Int32Array(0), groupsOf(grouped, shape), PER_WIDTH, CUT) };
    },
    /**
     * How a sizing of `shape` is priced (`price.js` `sizingMs`): the series
     * its time is measured in (the sizings of one dimension, by group or
     * not), and its time a cell before one is measured.
     *
     * @param {{embeddings: {embedding: {dims: number}}, labelings: {groups: Object|null}}} shape
     * @returns {{series: string, cellNs: number}}
     */
    measured(shape) {
      const series = `${embeddingOf(shape).dims}D${shape.labelings.groups === null ? '' : ' by group'}`;
      return { series, cellNs: SIZING_CELL_NS[series] };
    },
  }),

  /**
   * @param {Object} params - The method's options
   * @param {{cells: number, embeddings: {embedding: {key: string, dims: number}}, labelings: {groups: {key: string, categories: number|null}|null}}} shape
   * @returns {{params: Object, seed: null, columns: {}}}
   */
  resolve(params, shape) {
    const { key, dims } = embeddingOf(shape);
    const resolved = {
      params: { basis: key, groupby: params.groupby, dimensions: dims, per_width: PER_WIDTH, cut: CUT },
      seed: null,
      columns: {},
    };
    // The program's own check of its parameters and of a run of this size, before anything is read.
    shapeOf(EMBEDDING_DENSITY, programParams(resolved, shape), inputLengthsOf(resolved, shape));
    return resolved;
  },

  /**
   * @param {{params: Object}} resolved
   * @param {{cells: number, sized?: {frames: number[]}|null, labelings: {groups: {categories: number}|null}}} shape
   */
  chain(resolved, shape) {
    return {
      steps: [{ program: EMBEDDING_DENSITY, params: programParams(resolved, shape), inputLengths: inputLengthsOf(resolved, shape), links: {} }],
      takes: {
        embedding: { step: 0, parts: { values: 'embedding' }, optional: {} },
        // With no labeling the fill hands over no cell (every cell is one group).
        groups: { step: 0, parts: { codes: 'codes' }, optional: {} },
      },
      gives: { density: { step: 0, parts: { values: 'density' } } },
    };
  },

  /**
   * scanpy's record beside the density: the labeling it is grouped by (`covariate`) and the components read,
   * counted from 1, as integers (an `Int32Array`: a typed list keeps its type through the store, a session and the
   * writers, where a list of numbers is float64, and scanpy's `pl.embedding_density` reads integers).
   *
   * @param {{resolved: {params: Object}, arrays: Record<string, Record<string, any>>}} made
   */
  elements({ resolved, arrays }) {
    const { groupby, dimensions } = resolved.params;
    return {
      density: { column: { kind: 'numbers', values: arrays.density.values } },
      params: { value: { covariate: groupby, components: Int32Array.from({ length: dimensions }, (_, axis) => axis + 1) } },
    };
  },

  /**
   * @param {{shape: {cells: number}, summaries: Array<Record<string, number>>}} made
   */
  summary({ shape, summaries }) {
    const [density] = summaries;
    return {
      cells: density.placed,
      without: shape.cells - density.placed,
      groups: density.groups,
      singular: density.singular,
      nodes: density.nodes,
    };
  },

  examples: Object.freeze([
    {
      name: 'every cell together in two dimensions, a cell not finite',
      params: {},
      run: rng => exampleRun(rng, { n: 300, d: 2, groups: null }),
    },
    {
      name: 'by four groups in three dimensions, cells of no group and a group of two cells',
      params: { groupby: 'clusters' },
      run: rng => exampleRun(rng, { n: 280, d: 3, groups: 4 }),
    },
  ]),
});

/**
 * An example run: an embedding of `n` cells (`exampleLatent`), one not
 * finite; with `groups`, each cell in a group by turns, every ninth in
 * none, and the last group of two cells.
 */
function exampleRun(rng, { n, d, groups }) {
  const embedding = exampleLatent(rng, n, d);
  embedding[5 * d] = NaN;
  const codes = groups === null ? new Int32Array(0) : Int32Array.from({ length: n }, (_, cell) => (cell % 9 === 0 ? -1 : cell % (groups - 1)));
  if (groups !== null) {
    codes[1] = groups - 1;
    codes[2] = groups - 1;
  }
  const labeling = groups === null ? null : { key: 'clusters', categories: groups };
  const shape = { cells: n, embeddings: { embedding: { key: d === 2 ? 'X_umap' : 'X_umap_3d', dims: d } }, labelings: { groups: labeling } };
  shape.sized = finished(EMBEDDING_DENSITY_KERNEL.sizedBy.sizes(shape, { embedding, groups: groups === null ? null : codes }));
  const categories = groups === null ? [] : Array.from({ length: groups }, (_, group) => `c${group}`);
  return {
    shape,
    inputs: {
      embedding: { key: shape.embeddings.embedding.key, parts: { values: embedding } },
      groups: groups === null
        ? { key: null, parts: { codes: new Int32Array(0) } }
        : { key: 'clusters', parts: { codes }, answers: { codes: { categories } } },
    },
  };
}
