/**
 * @fileoverview The numbers of the method `batch-mixing`: each cell's local
 * inverse Simpson index (LISI; Korsunsky et al. 2019) over a batch field
 * (iLISI) and, where a labeling of cell types is read, over it (cLISI),
 * from one neighbour graph of distances.
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:batch-mixing`): a change here makes every kept result of the
 * method again. Its words are in `../methods/batch-mixing.js`. What
 * `resolve`, `chain`, `elements` and `summary` answer is said in
 * `./neighbors.js`.
 *
 * The chain is one program, `lisi` (`numerics/programs/lisi.js`: scib's
 * arithmetic, harmony's search of each cell's precision on the plain
 * distances), on the distances of neighbors of its own (`batch_mixing_neighbors`,
 * ⌊3 × perplexity⌋ + 1 of them, t-SNE's rule `perplexityNeighbors`), made
 * first by the run where there are none of that size and read again where
 * there are.
 *
 * **Sized by its labelings' codes** (`sizedBy`): the program's scratch holds
 * a mass a category of each labeling, and scib's scaled indices divide by
 * the categories a labeling holds among the cells, both values of the
 * codes. `sizes` counts each labeling's cells by category on the page: its
 * categories up to its largest code (`classes`) and those holding a cell
 * (`present`). A price laid out before the codes are read takes one
 * category each, which moves no time and a few bytes.
 *
 * The summary's medians are numpy's `nanmedian` over the cells (a cell
 * scib marks −1 counted, as scib counts it; a cell with no LISI left out),
 * and its scaled indices scib's: iLISI `(median − 1) / (B − 1)`, cLISI
 * `(C − median) / (C − 1)`, `B` and `C` the categories the cells hold.
 *
 * @module app/compute/kernels/batch-mixing
 */

import { KernelRefusal } from '../../../numerics/refusal.js';
import { shapeOf } from '../../../numerics/program.js';
import { medianInPlace } from '../../../numerics/order-stats.js';
import { PERPLEXITY_SEARCHES } from '../../../numerics/perplexity.js';
import { LISI } from '../../../numerics/programs/lisi.js';
import { exampleGraph } from '../../../numerics/programs/neighbor-weights.js';

/** The fewest categories among the cells a labeling's index compares: with one, every cell's LISI is 1. */
const CATEGORIES_LEAST = 2;

/** What sizing takes a cell before this page measured one: two labelings' codes read and counted (developer doc 40, batch mixing). */
const SIZING_CELL_NS = 6;

/** The cells a step of the sizing counts before the page draws. */
const SIZING_CELLS = 1 << 18;

/**
 * Each labeling's categories, of its codes: up to its largest code, and
 * those holding a cell; null for no labeling read.
 *
 * @param {Int32Array|null} codes
 * @returns {Generator<undefined, {classes: number, present: number}|null, void>}
 */
function* categoriesOfCodes(codes) {
  if (codes === null) return null;
  const held = [];
  for (let from = 0; from < codes.length; from += SIZING_CELLS) {
    const to = Math.min(codes.length, from + SIZING_CELLS);
    for (let cell = from; cell < to; cell++) {
      const code = codes[cell];
      if (code < 0) continue;
      while (held.length <= code) held.push(0);
      held[code] = 1;
    }
    if (to < codes.length) yield;
  }
  return { classes: held.length, present: held.reduce((sum, one) => sum + one, 0) };
}

/** A labeling's categories as the plan sized them (`shape.sized`), or one, for a price laid out before they are read. */
const classesOf = (shape, role) => shape.sized?.[role]?.classes ?? 1;

/** Whether a recipe reads cell types beside its batch field. */
export const readsLabels = params => typeof params.label_key === 'string';

/**
 * numpy's `nanmedian` of a LISI column: over its cells with a value, −1
 * among them; NaN where none has one.
 *
 * @param {Float32Array} values
 */
function medianOf(values) {
  const held = new Float64Array(values.length);
  let count = 0;
  for (let cell = 0; cell < values.length; cell++) if (values[cell] === values[cell]) held[count++] = values[cell];
  return count === 0 ? NaN : medianInPlace(held, count);
}

export const BATCH_MIXING_KERNEL = Object.freeze({
  programs: Object.freeze([LISI]),

  /**
   * @param {{batch_key: string|null, label_key: string|null, perplexity: number}} params - The method's options
   * @param {{cells: number, distances: boolean}} shape - The cells of the scope, and whether the graph read holds the
   *   neighbors' distances
   * @returns {{params: Object, seed: null, columns: {}}}
   */
  resolve(params, shape) {
    const { batch_key, label_key, perplexity } = params;
    if (typeof shape.distances !== 'boolean') throw new TypeError('Batch mixing reads the distances of its neighbors, and the plan says nothing of them.');
    // The weights are of distances: a graph of weights alone has none to read.
    if (!shape.distances) throw new KernelRefusal('no-distances');
    if (shape.cells < 2) throw new KernelRefusal('too-few-cells', { cells: shape.cells });
    // One field over itself is one index twice: the cell types are another field.
    if (typeof label_key === 'string' && label_key === batch_key) throw new KernelRefusal('same-field', { field: batch_key });
    const said = {
      batch_key, label_key: typeof label_key === 'string' ? label_key : null, perplexity,
      perplexity_steps: PERPLEXITY_SEARCHES.harmony.steps,
      perplexity_tolerance: PERPLEXITY_SEARCHES.harmony.tolerance,
    };
    // The program's own check of its parameters, before anything is read.
    shapeOf(LISI, lisiParams(said, shape, typeof label_key === 'string'), { ...lisiLengths(shape, typeof label_key === 'string'), neighborsIndices: 0, neighborsDistances: 0 });
    return { params: said, seed: null, columns: {} };
  },

  /**
   * Each labeling's categories, read of its codes on the page in steps a
   * task: what the program's scratch holds and the scaled indices divide by.
   */
  sizedBy: Object.freeze({
    roles: Object.freeze(['batch', 'labels']),
    /**
     * @param {{cells: number}} shape
     * @param {{batch: Int32Array|null, labels: Int32Array|null}} read - In the scope's order
     * @returns {Generator<undefined, {batch: {classes: number, present: number}|null, labels: {classes: number, present: number}|null}, void>}
     */
    *sizes(shape, read) {
      const batch = yield* categoriesOfCodes(read.batch);
      const labels = yield* categoriesOfCodes(read.labels);
      return { batch, labels };
    },
    /** One series: the codes of both labelings read and counted. */
    measured: () => ({ series: 'labelings', cellNs: SIZING_CELL_NS }),
  }),

  /**
   * @param {{params: Object}} resolved
   * @param {{cells: number, entriesMost?: number|null, sized?: {batch: {classes: number, present: number}|null,
   *   labels: {classes: number, present: number}|null}|null}} shape - `entriesMost`: the most entries the neighbors'
   *   distances hold, where they are handed over; `sized`: each labeling's categories (`sizedBy`)
   */
  chain(resolved, shape) {
    const withLabels = readsLabels(resolved.params);
    // Refused once the codes are read, where a labeling holds fewer categories than an index compares.
    if (shape.sized !== null && shape.sized !== undefined) {
      const { batch, labels } = shape.sized;
      if (batch === null || batch.present < CATEGORIES_LEAST) throw new KernelRefusal('one-batch', { present: batch?.present ?? 0, field: resolved.params.batch_key });
      if (withLabels && (labels === null || labels.present < CATEGORIES_LEAST)) throw new KernelRefusal('one-label', { present: labels?.present ?? 0, field: resolved.params.label_key });
    }
    return {
      steps: [{ program: LISI, params: lisiParams(resolved.params, shape, withLabels), inputLengths: lisiLengths(shape, withLabels), links: {} }],
      takes: {
        graph: { step: 0, parts: { indptr: 'neighborsIndptr', indices: 'neighborsIndices', data: 'neighborsDistances' }, optional: {} },
        batch: { step: 0, parts: { codes: 'batch' }, optional: {} },
        // No cell types read: the run hands the labels over empty, as the program takes them.
        labels: { step: 0, parts: { codes: 'labels' }, optional: {} },
      },
      // The indices are read into the page, for the summary's medians, and land from there.
      gives: {},
      reads: {
        ilisi: { step: 0, output: 'batchLisi' },
        ...(withLabels ? { clisi: { step: 0, output: 'labelLisi' } } : {}),
      },
    };
  },

  /**
   * @param {{resolved: {params: Object}, read: {ilisi: Float32Array, clisi?: Float32Array}}} made
   */
  elements({ resolved, read }) {
    return {
      ilisi: { column: { kind: 'numbers', values: read.ilisi } },
      ...(readsLabels(resolved.params) ? { clisi: { column: { kind: 'numbers', values: read.clisi } } } : {}),
    };
  },

  /**
   * @param {{resolved: {params: Object}, shape: {sized: {batch: {present: number}, labels: {present: number}|null}},
   *   read: {ilisi: Float32Array, clisi?: Float32Array}, summaries: Array<Record<string, number>>}} made
   */
  summary({ resolved, shape, read, summaries }) {
    const lisi = summaries[summaries.length - 1];
    const batches = shape.sized.batch.present;
    const ilisi = medianOf(read.ilisi);
    const out = {
      cells: lisi.cells,
      cells_lisi: lisi.batchValued,
      batches,
      median_ilisi: ilisi,
      scaled_ilisi: (ilisi - 1) / (batches - 1),
      cells_few_neighbors: lisi.cellsFewNeighbors,
      cells_tied_nearest: lisi.cellsTiedNearest,
      cells_no_entropy: lisi.cellsNoEntropy,
    };
    if (!readsLabels(resolved.params)) return out;
    const labels = shape.sized.labels.present;
    const clisi = medianOf(read.clisi);
    return { ...out, labels, median_clisi: clisi, scaled_clisi: (labels - clisi) / (labels - 1) };
  },

  examples: Object.freeze([
    {
      name: 'three batches mixed unevenly and four cell types, cells of no batch, a type held by no cell',
      params: { batch_key: 'batch', label_key: 'cell_type', perplexity: 5 },
      run: rng => exampleRun(rng, { n: 900, d: 5, k: 16, batches: 3, labels: 5 }),
    },
    {
      name: 'two batches, no cell types, a perplexity over what a row holds',
      params: { batch_key: 'batch', perplexity: 10 },
      run: rng => exampleRun(rng, { n: 300, d: 3, k: 12, batches: 2, labels: null }),
    },
  ]),
});

/** The program's params of a recipe on a shape: each labeling's categories as sized, the labels' null where none is read. */
function lisiParams(params, shape, withLabels) {
  return { perplexity: params.perplexity, batchClasses: classesOf(shape, 'batch'), labelClasses: withLabels ? classesOf(shape, 'labels') : null };
}

/** The program's input lengths on a shape: the graph's entries where they are handed over, else known once made. */
function lisiLengths(shape, withLabels) {
  const n = shape.cells;
  const entries = shape.entriesMost ?? null;
  return { neighborsIndptr: n + 1, neighborsIndices: entries, neighborsDistances: entries, batch: n, labels: withLabels ? n : 0 };
}

/**
 * An example's shape and inputs: `neighbor-weights.js`' example graph of
 * distances, its cells' batches drawn unevenly by the first coordinate
 * (every 17th cell of none) and, unless `labels` is null, a labeling by the
 * cell's place (its last category held by no cell); sized as a plan sizes
 * them.
 */
function exampleRun(rng, { n, d, k, batches, labels }) {
  const graph = exampleGraph(rng, { n, d, k, duplicates: 3, fewer: 5 });
  const batch = Int32Array.from({ length: n }, (_, cell) => (cell % 17 === 0 ? -1 : rng.below(batches) === 0 ? 0 : cell % batches));
  const types = labels === null ? null : Int32Array.from({ length: n }, (_, cell) => cell % (labels - 1));
  const categories = count => Array.from({ length: count }, (_, at) => `c${at}`);
  const shape = { cells: n, distances: true, entriesMost: graph.neighborsIndices.length };
  const sizes = BATCH_MIXING_KERNEL.sizedBy.sizes(shape, { batch, labels: types });
  let step;
  do step = sizes.next(); while (step.done !== true);
  return {
    shape: { ...shape, sized: step.value },
    inputs: {
      graph: { key: 'batch_mixing_neighbors_distances', parts: { indptr: graph.neighborsIndptr, indices: graph.neighborsIndices, data: graph.neighborsDistances } },
      batch: { key: 'batch', parts: { codes: batch }, answers: { codes: { categories: categories(batches) } } },
      labels: types === null ? { key: null, parts: {} } : { key: 'cell_type', parts: { codes: types }, answers: { codes: { categories: categories(labels) } } },
    },
  };
}
