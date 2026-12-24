/**
 * @fileoverview The numbers of the method `batch-mixing`: each cell's local
 * inverse Simpson index (LISI; Korsunsky et al. 2019) over a batch field
 * (iLISI) and, where a labeling of cell types is read, over it (cLISI),
 * from one neighbour graph of distances; and, where a second latent space is
 * read to compare with (`compare_to`: the one before an integration), the
 * same indices there.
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
 * `ownNeighbors` of them), made first by the run where there are none of
 * that size and read again where there are.
 *
 * **Compared with another space**, the chain goes on with the chain of the
 * method `neighbors` on that space (`./neighbors.js`), at the options the
 * run's own neighbors are made with, and `lisi` on its distances: the
 * numbers a run of this method on that space alone writes, bit for bit. Those
 * neighbors are read by nothing else, so the chain lets them go and no
 * result holds them. They come after the first index, once the graph it
 * read is let go.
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
 * scib marks −1 counted, as scib counts it; a cell with no LISI left out; no
 * cell's LISI is infinite), selected by the run off the page's thread
 * (`medians`), and its scaled indices scib's: iLISI `(median − 1) /
 * (B − 1)`, cLISI `(C − median) / (C − 1)`, `B` and `C` the categories the
 * cells hold.
 *
 * @module app/compute/kernels/batch-mixing
 */

import { KernelRefusal } from '../../../numerics/refusal.js';
import { shapeOf } from '../../../numerics/program.js';
import { PERPLEXITY_SEARCHES } from '../../../numerics/perplexity.js';
import { LISI } from '../../../numerics/programs/lisi.js';
import { exampleLatent } from '../../../numerics/programs/neighbor-exact.js';
import { exampleGraph } from '../../../numerics/programs/neighbor-weights.js';
import { NEIGHBORS_KERNEL } from './neighbors.js';
import { compares, ownNeighbors, readsLabels } from './facts/batch-mixing.js';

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

/** The space compared with as the kernel of the neighbors reads a shape: its cells and the columns it stores. */
const comparedShape = shape => ({ cells: /** @type {number} */ (shape.cells), width: /** @type {number} */ (shape.width) });

/** The indices of the two spaces: each output's name, and that of the space compared with. */
const BEFORE = Object.freeze({ ilisi: 'ilisi_before', clisi: 'clisi_before' });

export const BATCH_MIXING_KERNEL = Object.freeze({
  programs: Object.freeze([LISI, ...NEIGHBORS_KERNEL.programs]),

  /**
   * @param {{batch_key: string|null, label_key: string|null, perplexity: number, use_rep: string|null, n_pcs: number|null,
   *   random_state: number}} params - The method's options
   * @param {{cells: number, distances: boolean, balanced?: boolean, width?: number,
   *   compared?: {key: string, against: string|null}|null}} shape - The cells of the scope; whether the graph read holds
   *   the neighbors' distances, and whether it was corrected for batches; the latent space compared with, the one
   *   measured (`against`, null where the run makes it) and the columns the first stores (`width`)
   * @returns {{params: Object, seed: number|null, columns: {compared?: [number, number]}}}
   */
  resolve(params, shape) {
    const { batch_key, label_key, perplexity } = params;
    if (typeof shape.distances !== 'boolean') throw new TypeError('Batch mixing reads the distances of its neighbors, and the plan says nothing of them.');
    // Each cell's neighbors hold as many of every batch by the graph's making: an index over them measures nothing.
    if (shape.balanced === true) throw new KernelRefusal('balanced-graph');
    // The weights are of distances: a graph of weights alone has none to read.
    if (!shape.distances) throw new KernelRefusal('no-distances');
    if (shape.cells < 2) throw new KernelRefusal('too-few-cells', { cells: shape.cells });
    // One field over itself is one index twice: the cell types are another field.
    if (typeof label_key === 'string' && label_key === batch_key) throw new KernelRefusal('same-field', { field: batch_key });
    const compared = shape.compared ?? null;
    if (compared !== null && compared.key === compared.against) throw new KernelRefusal('same-space', { space: compared.key });
    /** The neighbors made in the space compared with, as the run's own are made in the one measured. */
    const before = compared === null ? null : NEIGHBORS_KERNEL.resolve({
      n_neighbors: ownNeighbors(perplexity, shape.cells), n_pcs: params.n_pcs ?? null, random_state: params.random_state,
    }, comparedShape(shape));
    const said = {
      batch_key, label_key: typeof label_key === 'string' ? label_key : null, perplexity,
      ...(compared === null ? {} : { use_rep: compared.against }),
      compare_to: compared === null ? false : compared.key,
      perplexity_steps: PERPLEXITY_SEARCHES.harmony.steps,
      perplexity_tolerance: PERPLEXITY_SEARCHES.harmony.tolerance,
      ...before?.params,
    };
    // The program's own check of its parameters, before anything is read.
    shapeOf(LISI, lisiParams(said, shape, typeof label_key === 'string'), { ...lisiLengths(shape, typeof label_key === 'string'), neighborsIndices: 0, neighborsDistances: 0 });
    return { params: said, seed: before?.seed ?? null, columns: before?.columns.rep === undefined ? {} : { compared: before.columns.rep } };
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
   * @param {{params: Object, seed: number|null}} resolved
   * @param {{cells: number, width?: number, entriesMost?: number|null, sized?: {batch: {classes: number, present: number}|null,
   *   labels: {classes: number, present: number}|null}|null}} shape - `width`: the columns the latent space compared
   *   with stores; `entriesMost`: the most entries the neighbors' distances hold, where they are handed over; `sized`:
   *   each labeling's categories (`sizedBy`)
   * @param {{compared?: {width: number|null}}} [fed] - The latent space compared with, where a step of the run makes it
   */
  chain(resolved, shape, fed = {}) {
    const withLabels = readsLabels(resolved.params);
    // Refused once the codes are read, where a labeling holds fewer categories than an index compares.
    if (shape.sized !== null && shape.sized !== undefined) {
      const { batch, labels } = shape.sized;
      if (batch === null || batch.present < CATEGORIES_LEAST) throw new KernelRefusal('one-batch', { present: batch?.present ?? 0, field: resolved.params.batch_key });
      if (withLabels && (labels === null || labels.present < CATEGORIES_LEAST)) throw new KernelRefusal('one-label', { present: labels?.present ?? 0, field: resolved.params.label_key });
    }
    const program = { program: LISI, params: lisiParams(resolved.params, shape, withLabels) };
    const { batch: batchLength, labels: labelsLength, ...graphLengths } = lisiLengths(shape, withLabels);
    const lengths = { batch: batchLength, labels: labelsLength };
    /** The steps on the space compared with: its neighbors, then the index on their distances, after the index of the graph read (step 0). */
    const before = compares(resolved.params) ? NEIGHBORS_KERNEL.chain(resolved, comparedShape(shape), fed.compared === undefined ? {} : { rep: fed.compared }) : null;
    const after = (link, by = 1) => ({ ...link, step: link.step + by });
    const again = before === null ? null : before.steps.length + 1;
    const distances = before === null ? null : after(before.gives.distances);
    return {
      steps: [
        { ...program, inputLengths: { ...graphLengths, ...lengths }, links: {} },
        ...(before === null ? [] : [
          ...before.steps.map(step => ({ ...step, links: Object.fromEntries(Object.entries(step.links).map(([input, link]) => [input, after(link)])) })),
          {
            ...program, inputLengths: lengths,
            links: Object.fromEntries(Object.entries(GRAPH_PARTS).map(([part, input]) => [input, { step: distances.step, output: distances.parts[part] }])),
          },
        ]),
      ],
      takes: {
        graph: { step: 0, parts: GRAPH_PARTS, optional: {} },
        batch: [0, again].filter(step => step !== null).map(step => ({ step, parts: { codes: 'batch' }, optional: {} })),
        // No cell types read: the run hands the labels over empty, as the program takes them.
        labels: [0, again].filter(step => step !== null).map(step => ({ step, parts: { codes: 'labels' }, optional: {} })),
        ...(before === null ? {} : { compared: after(before.takes.rep) }),
      },
      // The indices are read into the page, for the summary's medians, and land from there.
      gives: {},
      reads: Object.fromEntries([['ilisi', 'batchLisi'], ...(withLabels ? [['clisi', 'labelLisi']] : [])]
        .flatMap(([name, output]) => [[name, { step: 0, output }], ...(before === null ? [] : [[BEFORE[name], { step: again, output }]])])),
    };
  },

  /**
   * @param {{read: Record<string, Float32Array>}} made - `read`: each index the chain reads, by its output's role
   */
  elements({ read }) {
    return Object.fromEntries(Object.entries(read).map(([role, values]) => [role, { column: { kind: 'numbers', values } }]));
  },

  /** The indices whose medians over the cells the summary takes. */
  medians: Object.freeze(['ilisi', 'clisi', ...Object.values(BEFORE)]),

  /**
   * @param {{resolved: {params: Object}, shape: {sized: {batch: {present: number}, labels: {present: number}|null}},
   *   medians: Record<string, number>, summaries: Array<Record<string, number>>}} made
   */
  summary({ resolved, shape, medians, summaries }) {
    const [lisi] = summaries;
    const batches = shape.sized.batch.present;
    const labels = readsLabels(resolved.params) ? shape.sized.labels.present : null;
    const scaled = { ilisi: median => (median - 1) / (batches - 1), clisi: median => (labels - median) / (labels - 1) };
    /** An index's median and its scaled one, of the space measured or (`_before`) of the one compared with. */
    const said = (index, ending = '') => ({ [`median_${index}${ending}`]: medians[`${index}${ending}`], [`scaled_${index}${ending}`]: scaled[index](medians[`${index}${ending}`]) });
    const out = {
      cells: lisi.cells,
      cells_lisi: lisi.batchValued,
      batches,
      ...said('ilisi'),
      cells_few_neighbors: lisi.cellsFewNeighbors,
      cells_tied_nearest: lisi.cellsTiedNearest,
      cells_no_entropy: lisi.cellsNoEntropy,
      ...(labels === null ? {} : { labels, ...said('clisi') }),
    };
    if (!compares(resolved.params)) return out;
    const neighbors = NEIGHBORS_KERNEL.summary({ resolved, shape: {}, summaries: summaries.slice(1, -1) });
    return {
      ...out,
      cells_lisi_before: summaries.at(-1).batchValued,
      ...said('ilisi', '_before'),
      ...(labels === null ? {} : said('clisi', '_before')),
      recall_before: neighbors.recall_mean,
      under_bar_before: neighbors.under_bar,
    };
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
    {
      name: 'compared with the first 4 columns of another latent space, over batches and cell types',
      params: { batch_key: 'batch', label_key: 'cell_type', perplexity: 5, n_pcs: 4 },
      run: rng => exampleRun(rng, { n: 400, d: 5, k: 16, batches: 3, labels: 4, compared: 6 }),
    },
  ]),
});

/** By part of a graph read for its distances, the program's input it is. */
const GRAPH_PARTS = Object.freeze({ indptr: 'neighborsIndptr', indices: 'neighborsIndices', data: 'neighborsDistances' });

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
 * them; and, with `compared`, a latent space of so many columns to compare
 * with.
 */
function exampleRun(rng, { n, d, k, batches, labels, compared = null }) {
  const graph = exampleGraph(rng, { n, d, k, duplicates: 3, fewer: 5 });
  const batch = Int32Array.from({ length: n }, (_, cell) => (cell % 17 === 0 ? -1 : rng.below(batches) === 0 ? 0 : cell % batches));
  const types = labels === null ? null : Int32Array.from({ length: n }, (_, cell) => cell % (labels - 1));
  const categories = count => Array.from({ length: count }, (_, at) => `c${at}`);
  const shape = {
    cells: n, distances: true, entriesMost: graph.neighborsIndices.length,
    ...(compared === null ? {} : { width: compared, compared: { key: 'X_before', against: 'X_after' } }),
  };
  const sizes = BATCH_MIXING_KERNEL.sizedBy.sizes(shape, { batch, labels: types });
  let step;
  do step = sizes.next(); while (step.done !== true);
  return {
    shape: { ...shape, sized: step.value },
    inputs: {
      graph: { key: 'batch_mixing_neighbors_distances', parts: { indptr: graph.neighborsIndptr, indices: graph.neighborsIndices, data: graph.neighborsDistances } },
      batch: { key: 'batch', parts: { codes: batch }, answers: { codes: { categories: categories(batches) } } },
      labels: types === null ? { key: null, parts: {} } : { key: 'cell_type', parts: { codes: types }, answers: { codes: { categories: categories(labels) } } },
      ...(compared === null ? {} : { compared: { key: 'X_before', parts: { values: exampleLatent(rng, n, compared) } } }),
    },
  };
}
