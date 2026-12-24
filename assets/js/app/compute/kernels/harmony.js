/**
 * @fileoverview The numbers of the method `harmony`: a latent space
 * corrected for batches by Harmony (Korsunsky et al. 2019, as harmonypy 2
 * computes it), and how far each batch moved.
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:harmony`): a change here makes every kept result of the method
 * again. Its words are in `../methods/harmony.js`. What `resolve`, `chain`,
 * `elements` and `summary` answer is said in `./neighbors.js`.
 *
 * The chain is one program (`numerics/programs/harmony.js`), which reads its
 * latent space and leaves it as it is, so one an earlier step of the run
 * makes (PCA's scores) is linked to it at its own width.
 *
 * **Sized by the batch fields' codes** (`sizedBy`): the program's tables have
 * a row a combination of the fields' batches the cells have, which are far
 * fewer than there could be where the fields are nested (donors within
 * conditions); and what leaves nothing to correct is refused before the run,
 * by the fields' names (`batches.js`). A price laid out before the codes are
 * read takes every category as a batch, and as many combinations as the
 * largest field has: the fewest there are.
 *
 * @module app/compute/kernels/harmony
 */

import { KernelRefusal } from '../../../numerics/refusal.js';
import { BLOCKS, EXPECTED_SHARE, HARMONY, ROUNDS, SHARE_LEAST } from '../../../numerics/programs/harmony.js';
import { exampleLatent } from '../../../numerics/programs/neighbor-exact.js';
import { roundHalfEven } from '../../../numerics/scores/controls.js';
import { batchesIn, crossed, requireBatchOfEveryCell, requireTwoBatches } from './batches.js';

/** The clusters when none are asked for: one for every so many cells, up to a most (harmonypy's). */
const CELLS_A_CLUSTER = 30;
const CLUSTERS_MOST = 100;

/** harmonypy's protection of small batches (`tau`), which is off there and not offered here: recorded, so a recipe says so. */
const PROTECTION = 0;

/** What sizing takes a cell and field before this page measured one: its codes counted and placed; and each field after the first crossed with those before it. */
const SIZING_CELL_NS = Object.freeze({ field: 10, crossed: 40 });

/** The cells a step of the sizing places before the page draws. */
const SIZING_CELLS = 1 << 18;

/** The batches of a field whose categories a price does not know: the fewest there are to correct. */
const BATCHES_UNSIZED = 2;

/**
 * What the batch fields' codes say of the cells before the chain.
 *
 * @typedef {Object} SizedBatches
 * @property {ReadonlyArray<import('./batches.js').BatchesHeld>} held - By field, its batches
 * @property {Int32Array} codes - A cell's batch in each field, by its place among those held, cell after cell (empty
 *   where a cell has none in some field: that is refused)
 * @property {number} combinations - The combinations of the fields' batches the cells have
 */

/** Harmony's own number of clusters for `cells` cells, at least one. */
const clustersFor = cells => Math.max(1, Math.min(CLUSTERS_MOST, roundHalfEven(cells / CELLS_A_CLUSTER)));

/**
 * How many batches each field has, and their combinations: as sized, or as a price takes them before that.
 *
 * @param {{batch_key: string[]}} params
 * @param {{labelings?: Record<string, {categories: number|null}>, sized?: SizedBatches|null}} shape
 * @returns {{levels: number[], combinations: number}}
 */
function levelsOf(params, { labelings, sized }) {
  if (sized !== null && sized !== undefined) return { levels: sized.held.map(({ batches }) => batches.length), combinations: sized.combinations };
  const levels = params.batch_key.map((_, at) => Math.max(BATCHES_UNSIZED, labelings?.[`batch.${at}`]?.categories ?? BATCHES_UNSIZED));
  return { levels, combinations: Math.max(...levels) };
}

export const HARMONY_KERNEL = Object.freeze({
  programs: Object.freeze([HARMONY]),

  /**
   * @param {{batch_key: string[]|null, theta: number, nclust: number|null, sigma: number, lamb: number|null, max_iter_harmony: number,
   *   epsilon_harmony: number, random_state: number}} params - The method's options
   * @param {{cells: number, width: number}} shape - The cells of the scope, and the columns the latent stores
   * @returns {{params: Object, seed: number, columns: {}}}
   */
  resolve(params, shape) {
    const { batch_key, theta, nclust, sigma, lamb, max_iter_harmony, epsilon_harmony, random_state } = params;
    if (nclust !== null && nclust > shape.cells) throw new KernelRefusal('clusters-past-cells', { clusters: nclust, cells: shape.cells });
    return {
      params: {
        batch_key, theta, nclust: nclust ?? clustersFor(shape.cells), sigma, lamb, max_iter_harmony, epsilon_harmony, dimensions: shape.width,
        // What harmonypy has an argument for and this method fixes, at harmonypy's own values and under its names.
        ...(lamb === null ? { alpha: EXPECTED_SHARE } : {}), tau: PROTECTION, block_size: 1 / BLOCKS, max_iter_kmeans: ROUNDS, batch_prop_cutoff: SHARE_LEAST,
      },
      seed: random_state,
      columns: {},
    };
  },

  /** Each field's batches with their cells, the cells' codes side by side, and the combinations they have. */
  sizedBy: Object.freeze({
    roles: Object.freeze(['batch']),
    /**
     * @param {{cells: number}} shape
     * @param {{batch: Int32Array[]}} read - By field, in the scope's order
     * @param {{batch: string[][]}} names - By field, its categories
     * @returns {Generator<undefined, SizedBatches, void>}
     */
    *sizes({ cells }, { batch: fields }, { batch: names }) {
      const held = [];
      for (let f = 0; f < fields.length; f++) held.push(yield* batchesIn(fields[f], names[f]));
      if (held.some(({ without }) => without > 0)) return { held, codes: new Int32Array(0), combinations: 0 };
      const F = fields.length;
      const codes = new Int32Array(cells * F);
      for (let f = 0; f < F; f++) {
        const place = new Int32Array(names[f].length);
        held[f].batches.forEach(({ code }, at) => { place[code] = at; });
        for (let from = 0; from < cells; from += SIZING_CELLS) {
          yield;
          const to = Math.min(cells, from + SIZING_CELLS);
          for (let cell = from; cell < to; cell++) codes[cell * F + f] = place[fields[f][cell]];
        }
      }
      let combinations = held[0].batches.length;
      const of = F === 1 ? null : Int32Array.from(fields[0]);
      for (let f = 1; f < F; f++) combinations = (yield* crossed(of, fields[f], names[f].length)).length;
      return { held, codes, combinations };
    },
    /** A series a number of fields: each after the first is crossed in a pass of its own. */
    measured: ({ labelings }) => {
      const fields = Math.max(1, Object.keys(labelings ?? {}).length);
      return { series: `${fields} fields`, cellNs: fields * SIZING_CELL_NS.field + (fields - 1) * SIZING_CELL_NS.crossed };
    },
  }),

  /**
   * @param {{params: Object, seed: number}} resolved
   * @param {{cells: number, labelings?: Record<string, {categories: number|null}>, sized?: SizedBatches|null}} shape
   * @param {{rep?: {width: number|null}}} [fed] - The latent space a step of the run makes, with its columns
   */
  chain({ params, seed }, shape, fed = {}) {
    const { cells, sized = null } = shape;
    const fields = params.batch_key;
    if (sized !== null) {
      fields.forEach((field, at) => requireBatchOfEveryCell(field, sized.held[at]));
      requireTwoBatches(fields.map((field, at) => ({ field, held: sized.held[at] })));
    }
    const { levels, combinations } = levelsOf(params, shape);
    const d = fed.rep?.width ?? params.dimensions;
    return {
      steps: [{
        program: HARMONY,
        params: {
          d, clusters: params.nclust, levels, theta: levels.map(() => params.theta), sigma: params.sigma, fixed: params.lamb,
          iterations: params.max_iter_harmony, epsilon: params.epsilon_harmony, seed, combinations,
        },
        inputLengths: { latent: cells * d, batches: cells * levels.length },
        links: {},
      }],
      // A cell's batch in each field, one after another.
      given: [{ step: 0, input: 'batches', ofCells: sized?.codes ?? null, each: levels.length }],
      takes: { rep: { step: 0, parts: { values: 'latent' }, optional: {} } },
      gives: { latent: { step: 0, parts: { values: 'corrected' } } },
      reads: { objective: { step: 0, output: 'objective' }, batchCells: { step: 0, output: 'batchCells' }, moved: { step: 0, output: 'moved' } },
    };
  },

  /**
   * The columns of the corrected latent space, before it is made: what a
   * later step of the same run reads it with.
   *
   * @param {{params: {dimensions: number}}} resolved
   * @returns {{latent: number}}
   */
  widths(resolved) {
    return { latent: resolved.params.dimensions };
  },

  /**
   * @param {{resolved: {params: Object, seed: number}, shape: {cells: number, sized: SizedBatches}, inputs: {rep: {key: string}},
   *   summaries: Array<Record<string, number>>, arrays: Record<string, Record<string, any>>,
   *   read: {objective: Float64Array, batchCells: Int32Array, moved: Float64Array}}} made
   */
  elements({ resolved, shape, inputs, summaries, arrays, read }) {
    const { batch_key, dimensions, lamb, ...params } = resolved.params;
    const [run] = summaries;
    // A batch of no cell with a finite latent row was not corrected, and is left out.
    const batches = shape.sized.held.flatMap(({ batches: ofField }, at) => ofField.map(({ name }) => ({ field: batch_key[at], name })))
      .map((batch, at) => ({ ...batch, cells: read.batchCells[at], moved: shareOf(read.moved[at], run.spread) }))
      .filter(({ cells }) => cells > 0);
    return {
      latent: { array: { values: arrays.latent.values, shape: [shape.cells, dimensions] } },
      record: {
        value: {
          params: { batch_key, use_rep: inputs.rep.key, ...(lamb === null ? {} : { lamb }), ...params, random_state: resolved.seed },
          batches: {
            ...(batch_key.length > 1 ? { field: batches.map(({ field }) => field) } : {}),
            name: batches.map(({ name }) => name),
            cells: Int32Array.from(batches, ({ cells }) => cells),
            // The mean distance its cells moved, as a share of the spread of the latent space.
            moved: Float64Array.from(batches, ({ moved }) => moved),
          },
          // At the start, then after each iteration, on harmonypy's scale.
          objective: Float64Array.from(read.objective),
          settled: run.settled === 1,
        },
      },
    };
  },

  /**
   * @param {{resolved: {params: Object}, shape: {sized: SizedBatches}, summaries: Array<Record<string, number>>, read: {objective: Float64Array}}} made
   */
  summary({ resolved, shape, summaries, read }) {
    const [run] = summaries;
    return {
      cells: run.placed,
      columns: resolved.params.dimensions,
      // Of several fields, the combinations its cells have: ten donors on two chemistries are ten batches where each is on one.
      batches: run.combinations,
      fields_of_one: shape.sized.held.filter(({ batches }) => batches.length === 1).length,
      clusters: run.clusters,
      iterations: run.iterations,
      settled: run.settled === 1,
      moved: shareOf(run.moved, run.spread),
      batches_of_one: run.batchesOfOne,
      non_finite: run.nonFinite,
      // What the stop is decided by (`epsilon_harmony`), in percent.
      improvement_by_iteration: Array.from({ length: run.iterations }, (_, at) => improvementOf(read.objective[at], read.objective[at + 1])),
    };
  },

  examples: Object.freeze([
    {
      name: 'two fields, one nested in the other with a category of no cell, a batch of one cell, rows that are not finite',
      params: { batch_key: ['donor', 'condition'], nclust: 9, max_iter_harmony: 3 },
      run: rng => exampleRun(rng, { cells: 500, width: 6, blank: 4, conditions: true }),
    },
    {
      name: 'one field, its usual clusters, a fixed penalty, every iteration asked for',
      params: { batch_key: ['donor'], theta: 1, lamb: 1, max_iter_harmony: 2, epsilon_harmony: 0, random_state: 5 },
      run: rng => exampleRun(rng, { cells: 400, width: 4, blank: 0, conditions: false }),
    },
  ]),
});

/** A distance as a share of the spread of the latent space; none moves where every cell is at one point. */
const shareOf = (distance, spread) => (spread > 0 ? distance / spread : 0);

/** What an iteration improved the objective by, in percent of what it was; nothing where that is 0, which is a share of nothing. */
const improvementOf = (before, now) => (before === 0 ? 0 : (100 * (before - now)) / Math.abs(before));

/** An example's shape and inputs: a latent, its cells of five donors (the last of one cell, with a category of none after), each of one condition; sized as a plan sizes them. */
function exampleRun(rng, { cells, width, blank, conditions }) {
  const values = exampleLatent(rng, cells, width);
  const donor = Int32Array.from({ length: cells }, () => rng.below(4));
  donor[cells - 1] = 4;
  for (let at = 0; at < blank; at++) values[(at * 11 + 3) * width] = NaN;
  // Each donor's cells lie off the others', as batches do.
  for (let at = 0; at < values.length; at++) values[at] += donor[Math.floor(at / width)] * 0.25;
  const fields = [
    { key: 'donor', codes: donor, categories: ['d1', 'd2', 'd3', 'd4', 'd5', 'none'] },
    ...(conditions ? [{ key: 'condition', codes: donor.map(code => code % 2), categories: ['control', 'treated'] }] : []),
  ];
  const labelings = Object.fromEntries(fields.map(({ key, categories }, at) => [`batch.${at}`, { key, categories: categories.length }]));
  const shape = { cells, width, labelings };
  const sizes = HARMONY_KERNEL.sizedBy.sizes(shape, { batch: fields.map(({ codes }) => codes) }, { batch: fields.map(({ categories }) => categories) });
  let step;
  do step = sizes.next(); while (step.done !== true);
  return {
    shape: { ...shape, sized: step.value },
    inputs: {
      rep: { key: 'X_latent', parts: { values } },
      ...Object.fromEntries(fields.map(({ key, codes, categories }, at) => [`batch.${at}`, { key, parts: { codes }, answers: { codes: { categories } } }])),
    },
  };
}
