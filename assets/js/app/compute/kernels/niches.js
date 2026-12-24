/**
 * @fileoverview The numbers of the method `niches`: what the surroundings of
 * each cell of a tissue are made of (`numerics/programs/tissue-composition.js`),
 * and the cells whose surroundings are alike in one group
 * (`numerics/programs/kmeans.js`), and what the result holds.
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:niches`): a change here makes every kept result of the method
 * again. Its words are in `../methods/niches.js`. What `resolve`, `chain`,
 * `elements` and `summary` answer is said in `./neighbors.js`.
 *
 * The record says what each niche is made of: the mean shares of its cells
 * (niches by types), the types by name, and the cells of each niche and of
 * each type. The niches are numbered by their size, as Leiden's clusters.
 *
 * @module app/compute/kernels/niches
 */

import { shapeOf } from '../../../numerics/program.js';
import { KMEANS, ROUNDS_MOST } from '../../../numerics/programs/kmeans.js';
import { SECTION_GRID } from '../../../numerics/programs/section-grid.js';
import { TISSUE_COMPOSITION } from '../../../numerics/programs/tissue-composition.js';
import { exampleTypedRun, sectionParams, tissueSteps } from './tissue.js';

/** The types a run counts: the field's categories. A labeling a step of the run makes has as many as `kernels/paga.js` takes, for the price alone. */
const typesOf = ({ cells, labelings: { groupby } }) => groupby.categories ?? Math.max(1, Math.round(Math.sqrt(cells)));

/** The programs' own params of a recipe. */
const compositionOf = ({ n_neighs }, shape) => ({ types: typesOf(shape), k: n_neighs });
const groupingOf = ({ n_niches, n_init }, seed, types) => ({ d: types, clusters: n_niches, starts: n_init, rounds: ROUNDS_MOST, seed });

export const NICHES_KERNEL = Object.freeze({
  programs: Object.freeze([SECTION_GRID, TISSUE_COMPOSITION, KMEANS]),

  /**
   * @param {{n_neighs: number, n_niches: number, n_init: number, random_state: number}} params - The method's options
   * @param {{cells: number, embeddings: {places: {key: string, dims: number, micrometers?: number|null, spot?: number|null}},
   *   labelings: {groupby: {key: string, categories: number|null}, sections: import('./tissue.js').Labeling, within: import('./tissue.js').Labeling}}} shape
   * @returns {{params: Object, seed: number, columns: {}}}
   */
  resolve({ n_neighs, n_niches, n_init, random_state }, shape) {
    const { key, dims, micrometers = null } = shape.embeddings.places;
    const params = { groupby: shape.labelings.groupby.key, basis: key, ...sectionParams(shape), n_neighs, n_niches, n_init, dimensions: dims, micrometers };
    // The programs' own check of their parameters and of a run of this size, before anything is read.
    const { searching } = tissueSteps(shape, dims);
    const laid = shape.labelings.sections === null ? 0 : shape.cells * dims;
    shapeOf(TISSUE_COMPOSITION, { ...searching.params, ...compositionOf(params, shape) }, { ...searching.inputLengths, laid, labels: shape.cells });
    shapeOf(KMEANS, groupingOf(params, random_state, typesOf(shape)), { points: shape.cells * typesOf(shape) });
    return { params, seed: random_state, columns: {} };
  },

  /**
   * @param {{params: Object, seed: number}} resolved
   * @param {{cells: number, labelings: Object}} shape
   */
  chain({ params, seed }, shape) {
    const { steps, searching, takes } = tissueSteps(shape, params.dimensions);
    const composed = steps.length;
    const grouped = composed + 1;
    return {
      steps: [
        ...steps,
        {
          program: TISSUE_COMPOSITION, params: { ...searching.params, ...compositionOf(params, shape) },
          inputLengths: { ...searching.inputLengths, labels: shape.cells }, links: searching.links,
        },
        { program: KMEANS, params: groupingOf(params, seed, typesOf(shape)), inputLengths: {}, links: { points: { step: composed, output: 'shares' } } },
      ],
      takes: { ...takes([composed]), groupby: { step: composed, parts: { codes: 'labels' }, optional: {} } },
      gives: { space: { step: composed, parts: { values: 'shares' } }, labels: { step: grouped, parts: { codes: 'labels' } } },
      reads: { typeCells: { step: composed, output: 'typeCells' }, means: { step: grouped, output: 'means' }, sizes: { step: grouped, output: 'sizes' } },
    };
  },

  /**
   * The columns of the shares, before they are made: one a type.
   *
   * @param {Object} _resolved
   * @param {Object} shape
   * @returns {{space: number}}
   */
  widths(_resolved, shape) {
    return { space: typesOf(shape) };
  },

  /**
   * @param {{resolved: {params: Object, seed: number}, shape: {cells: number}, arrays: Record<string, Record<string, any>>,
   *   summaries: Array<Record<string, number>>, read: Record<string, Float64Array>, filled: Record<string, Record<string, any>>}} made
   */
  elements({ resolved, shape, arrays, summaries, read, filled }) {
    const { params, seed } = resolved;
    const niches = summaries.at(-1).clusters;
    const types = read.typeCells.length;
    return {
      labels: { column: { kind: 'categorical', codes: arrays.labels.codes, categories: Array.from({ length: niches }, (_, niche) => String(niche)), ordered: false } },
      space: { array: { values: arrays.space.values, shape: [shape.cells, types] } },
      niches: {
        value: {
          params: { cluster_key: params.groupby, n_neighs: params.n_neighs, n_clusters: params.n_niches, n_init: params.n_init, random_state: seed },
          types: filled.groupby.codes.categories.map(String),
          composition: { $array: read.means.slice(0, niches * types), shape: [niches, types] },
          cells: { $array: Int32Array.from(read.sizes.subarray(0, niches)), shape: [niches] },
          type_cells: { $array: Int32Array.from(read.typeCells), shape: [types] },
        },
      },
    };
  },

  /**
   * @param {{resolved: {params: Object}, shape: Object, summaries: Array<Record<string, number>>, read: {sizes: Float64Array}}} made
   */
  summary({ resolved, shape, summaries, read }) {
    const [{ placed, sections, fewer, reach }, { clusters, inertia, spread, settled }] = summaries.slice(-2);
    const { micrometers } = resolved.params;
    return {
      cells: placed,
      niches: clusters,
      sections,
      ...(micrometers === null ? { reach } : { reach_um: reach * micrometers }),
      explained: spread > 0 ? 1 - inertia / spread : 1,
      largest: read.sizes[0],
      smallest: read.sizes[clusters - 1],
      without: shape.cells - placed,
      fewer,
      settled: settled === 1,
      spots: (shape.embeddings.places.spot ?? null) !== null,
    };
  },

  examples: Object.freeze([
    {
      name: 'six niches of five cell types in sections counted within donors, a cell in seventeen of no type',
      params: { n_neighs: 12, n_niches: 6, n_init: 3 },
      run: rng => exampleTypedRun(rng, { n: 700, sections: 3, donors: 2, types: 5 }),
    },
    {
      name: 'one section of spots with no field, more niches asked for than there are different surroundings',
      params: { section_key: false, n_neighs: 2, n_niches: 12, n_init: 1, random_state: 5 },
      run: rng => exampleTypedRun(rng, { n: 200, sections: 0, types: 2, micrometers: 0.5, spot: 55 }),
    },
  ]),
});
