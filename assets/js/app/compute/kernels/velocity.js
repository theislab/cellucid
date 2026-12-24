/**
 * @fileoverview The numbers of the method `velocity`: RNA velocity of the
 * cells from their spliced and unspliced counts (La Manno et al. 2018;
 * Bergen et al. 2020), drawn as arrows on one layout or two.
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:velocity`): a change here makes every kept result of the method
 * again. Its words are in `../methods/velocity.js`. What `resolve`,
 * `chain`, `elements` and `summary` answer is said in `./neighbors.js`.
 *
 * The chain:
 *
 * - each cell's total of each layer (`velocity-layers.js`);
 * - the cells in the order of a curve through the layout
 *   (`embedding-order.js`), and in it the graph, whose neighbors the
 *   moments are means over, and the nearest cells, the graph's distances
 *   (`ordered-graph.js`); a graph that holds no distances is read for both;
 * - the rows of each layer and each gene's degradation ratio
 *   (`velocity-layers.js`);
 * - each cell's velocity over the genes that follow the model, where it
 *   points among the cells about it, and how sure that is
 *   (`velocity-arrows.js`).
 *
 * @module app/compute/kernels/velocity
 */

import { KernelRefusal } from '../../../numerics/refusal.js';
import { shapeOf } from '../../../numerics/program.js';
import { EMBEDDING_ORDER, exampleLayout } from '../../../numerics/programs/embedding-order.js';
import { ORDERED_GRAPH } from '../../../numerics/programs/ordered-graph.js';
import { VELOCITY_ARROWS } from '../../../numerics/programs/velocity-arrows.js';
import { LAYERS, RATIO_PROGRAMS, STOCHASTIC, exampleCounts, layerLengths, ratioSteps, ratioSummary, refuseRatios, requireGenes, totalSteps } from './velocity-layers.js';

/** How steeply a larger cosine pulls more: scVelo's `scale`. */
const PULL_SCALE = 10;

/** The percentiles a gene's line is fitted beyond, as scVelo records them. */
const PERCENTILES = Object.freeze([5, 95]);

/** The steps of the chain, in order; the first two and the two of rows are the spliced layer's, then the unspliced's. */
const TOTALS = Object.freeze([0, 1]);
const ORDER = 2;
const JOINED = 3;
const NEAREST = 4;
const ROWS = Object.freeze([5, 6]);
const RATIOS = 7;
const ARROWS = 8;

/** Where the chain holds the steps every velocity shares (`velocity-layers.js`). */
const AT = Object.freeze({ totals: TOTALS, order: ORDER, joined: JOINED, rows: ROWS, ratios: RATIOS });

/** A layout of a tissue's coordinates: a cell's place there does not follow its expression. */
const TISSUE = /(^|[^a-z])spatial($|[^a-z])/i;

/** The layout an input of the plan read, checked; null where none is. */
function layoutOf(shape, role) {
  const embedding = shape.embeddings?.[role] ?? null;
  if (embedding === null) return null;
  if (typeof embedding.key !== 'string' || (embedding.dims !== 2 && embedding.dims !== 3)) throw new TypeError(`Velocity is drawn on an embedding of 2 or 3 columns (${role}), and the plan names one of another shape.`);
  if (TISSUE.test(embedding.key)) throw new KernelRefusal('tissue', { basis: embedding.key });
  return embedding;
}

/** The arrows' parameters at a recipe's. */
const arrowsOf = params => ({ dims: params.dimensions, dims2: params.dimensions2 ?? 0, root: params.mode === STOCHASTIC ? 1 : 0, scale: PULL_SCALE });

export const VELOCITY_KERNEL = Object.freeze({
  programs: Object.freeze([...RATIO_PROGRAMS, EMBEDDING_ORDER, ORDERED_GRAPH, VELOCITY_ARROWS]),

  /**
   * @param {{mode: string, min_r2: number, graph?: string|null}} params - The method's options
   * @param {{cells: number, genesSelected: number, distances: boolean, expression: {genes: number},
   *   embeddings: {embedding: {key: string, dims: number}, embedding2?: {key: string, dims: number}|null}}} shape - The
   *   cells of the scope, the genes selected and those of the axis, whether the graph holds distances, and the layouts
   *   drawn on
   * @returns {{params: Object, seed: null, columns: {}}}
   */
  resolve(params, shape) {
    const embedding = layoutOf(shape, 'embedding');
    const embedding2 = layoutOf(shape, 'embedding2');
    if (embedding === null) throw new TypeError('Velocity is drawn on an embedding, and the plan names none.');
    if (embedding2 !== null && embedding2.key === embedding.key) throw new KernelRefusal('same-layout', { basis: embedding.key });
    if (typeof shape.distances !== 'boolean') throw new TypeError('Velocity reads the distances of the graph, and the plan says nothing of them.');
    requireGenes(shape);
    /** @type {Record<string, any>} */
    const said = {
      mode: params.mode,
      basis: embedding.key, dimensions: embedding.dims,
      ...(embedding2 === null ? { basis2: false } : { basis2: embedding2.key, dimensions2: embedding2.dims }),
      min_r2: params.min_r2,
      // The graph as asked: its two inputs, the nearest cells and the rows, are said in its one row.
      graph: params.graph ?? null, about: shape.distances ? 'distances' : 'graph',
    };
    // The arrows' own check of their parameters, before anything is read.
    const n = shape.cells;
    shapeOf(VELOCITY_ARROWS, arrowsOf(said), {
      rowStart: n + 1, column: 0, nearStart: n + 1, nearColumn: 0, ...layerLengths(n), gamma: shape.genesSelected, velocityGenes: shape.genesSelected, perm: n,
      embedding: n * said.dimensions, embedding2: n * (said.dimensions2 ?? 0),
    });
    return { params: said, seed: null, columns: {} };
  },

  /**
   * @param {{params: Object}} resolved
   * @param {{cells: number, genesSelected: number, expression: {genes: number}, entriesMost?: number|null}} shape -
   *   `entriesMost`: the most entries the graph and its distances hold, where they are handed over
   */
  chain(resolved, shape) {
    const { params } = resolved;
    const n = shape.cells;
    const entries = shape.entriesMost ?? null;
    const dims2 = params.dimensions2 ?? 0;
    const ordered = { perm: { step: ORDER, output: 'perm' }, inv: { step: ORDER, output: 'inv' } };
    // Which cells are joined is read, not how strongly: no cell has an edge to itself.
    const graph = { program: ORDERED_GRAPH, params: {}, inputLengths: { indptr: n + 1, indices: entries, data: entries, selfWeight: 0 }, links: ordered };
    const { steps, layers } = ratioSteps(params, shape, AT);
    const joined = { rowStart: { step: JOINED, output: 'rowStart' }, column: { step: JOINED, output: 'column' } };
    const graphParts = { indptr: 'indptr', indices: 'indices', data: 'data' };
    return {
      steps: [
        ...totalSteps(),
        { program: EMBEDDING_ORDER, params: { dims: params.dimensions }, inputLengths: { embedding: n * params.dimensions }, links: {} },
        graph,
        graph,
        ...steps,
        {
          program: VELOCITY_ARROWS, params: arrowsOf(params), inputLengths: { embedding: n * params.dimensions, embedding2: n * dims2 },
          links: {
            ...joined, nearStart: { step: NEAREST, output: 'rowStart' }, nearColumn: { step: NEAREST, output: 'column' }, ...layers,
            gamma: { step: RATIOS, output: 'gamma' }, velocityGenes: { step: RATIOS, output: 'velocityGenes' }, perm: ordered.perm,
          },
        },
      ],
      takes: {
        genes: { step: RATIOS, parts: { positions: 'genes' }, optional: {} },
        embedding: [{ step: ORDER, parts: { values: 'embedding' }, optional: {} }, { step: ARROWS, parts: { values: 'embedding' }, optional: {} }],
        ...(dims2 > 0 ? { embedding2: { step: ARROWS, parts: { values: 'embedding2' }, optional: {} } } : {}),
        graph: { step: JOINED, parts: graphParts, optional: {} },
        distances: { step: NEAREST, parts: graphParts, optional: {} },
      },
      gives: {
        arrows: { step: ARROWS, parts: { values: 'arrows' } },
        ...(dims2 > 0 ? { arrows2: { step: ARROWS, parts: { values: 'arrows2' } } } : {}),
        confidence: { step: ARROWS, parts: { values: 'confidence' } },
        length: { step: ARROWS, parts: { values: 'length' } },
        ...Object.fromEntries(LAYERS.map(({ counts }, at) => [counts, { step: TOTALS[at], parts: { values: 'total' } }])),
      },
      reads: { gamma: { step: RATIOS, output: 'axisGamma' }, r2: { step: RATIOS, output: 'axisR2' }, genes: { step: RATIOS, output: 'axisVelocity' } },
    };
  },

  /**
   * The columns of the arrows, before they are made.
   *
   * @param {{params: Object}} resolved
   */
  widths: ({ params }) => ({ arrows: params.dimensions, ...(params.basis2 === false ? {} : { arrows2: params.dimensions2 }) }),

  /**
   * @param {{resolved: {params: Object}, shape: {cells: number}, arrays: Record<string, Record<string, any>>, read: Record<string, any>}} made
   */
  elements({ resolved, shape, arrays, read }) {
    const { dimensions, dimensions2 } = resolved.params;
    const numbers = values => ({ column: { kind: 'numbers', values } });
    return {
      arrows: { array: { values: arrays.arrows.values, shape: [shape.cells, dimensions] } },
      ...(arrays.arrows2 === undefined ? {} : { arrows2: { array: { values: arrays.arrows2.values, shape: [shape.cells, dimensions2] } } }),
      confidence: numbers(arrays.confidence.values),
      length: numbers(arrays.length.values),
      ...Object.fromEntries(LAYERS.map(({ counts }) => [counts, numbers(arrays[counts].values)])),
      genes: { column: { kind: 'booleans', values: read.genes } },
      gamma: numbers(read.gamma),
      r2: numbers(read.r2),
      // What scVelo records of a velocity, which its own drawing reads.
      record: {
        value: {
          mode: resolved.params.mode, fit_offset: false, perc: Int32Array.from(PERCENTILES), mode_neighbors: resolved.params.about === 'distances' ? 'distances' : 'connectivities',
          embeddings: [resolved.params.basis, resolved.params.basis2].filter(key => typeof key === 'string').map(key => key.replace(/^(?:[^:]*:)?(?:X_)?/, '')),
        },
      },
    };
  },

  /**
   * @param {{shape: {cells: number, genesSelected: number}, summaries: Array<Record<string, number>>}} made
   */
  summary({ shape, summaries }) {
    const { median, still } = summaries[ARROWS];
    return {
      cells: shape.cells,
      ...ratioSummary(shape, summaries, AT),
      confidence: median,
      still,
    };
  },

  /**
   * What a run read that says no direction, refused before the arrows are
   * made (`refuseRatios`).
   *
   * @param {{summaries: Array<Record<string, number>>}} made
   */
  ended({ summaries }) {
    refuseRatios(summaries, AT);
    return null;
  },

  examples: Object.freeze([
    {
      name: 'the stochastic model over a selection of genes, a graph with distances, cells of no position and of no neighbor',
      params: {},
      run: rng => exampleRun(rng, { cells: 260, genes: 34, dims: [2], alone: 3, distances: true }),
    },
    {
      name: 'the steady state on two layouts, a graph with no distances',
      params: { mode: 'steady_state', basis2: null },
      run: rng => exampleRun(rng, { cells: 150, genes: 22, dims: [2, 3], alone: 0, distances: false }),
    },
  ]),
});

/** An example's shape and inputs: the counts and the graph (`exampleCounts`), its distances or the graph itself, and layouts of its own. */
function exampleRun(rng, { cells, genes, dims, alone, distances }) {
  const { shape, inputs } = exampleCounts(rng, { cells, genes, alone });
  const [embedding, embedding2] = dims.map((width, at) => exampleLayout(rng, cells, width, at === 0 ? [7] : []));
  const { indptr, indices, data } = inputs.graph.parts;
  return {
    shape: {
      ...shape, distances,
      embeddings: { embedding: { key: 'X_umap', dims: dims[0] }, embedding2: embedding2 === undefined ? null : { key: 'X_umap_3d', dims: dims[1] } },
    },
    inputs: {
      ...inputs,
      embedding: { key: 'X_umap', parts: { values: embedding } },
      embedding2: embedding2 === undefined ? { key: null, parts: { values: new Float32Array(0) } } : { key: 'X_umap_3d', parts: { values: embedding2 } },
      distances: { key: distances ? 'distances' : 'connectivities', parts: { indptr, indices, data: distances ? data.map(weight => 1 - weight / 2) : data } },
    },
  };
}
