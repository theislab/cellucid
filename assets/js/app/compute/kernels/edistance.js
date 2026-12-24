/**
 * @fileoverview The numbers of the method `edistance`: how far the cells of
 * each perturbation lie from the control's in a latent space, as the energy
 * distance, and the E-test of it (Peidli et al. 2024), as pertpy's
 * `Distance('edistance')` and `DistanceTest` give them.
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:edistance`): a change here makes every kept result of the method
 * again. Its words are in `../methods/edistance.js`. What `resolve`,
 * `chain`, `elements` and `summary` answer is said in `./neighbors.js`.
 *
 * The chain is one program (`pair-distances`): the rows of the control and
 * of each perturbation, every pair the distances need, and the
 * permutations, which are drawn of the control's cells alone and compared
 * with every perturbation at once.
 *
 * **Sized by the field's codes** (`sizedBy`): the cells of each perturbation
 * are counted before the run (`./screen.js`). A price laid out before the
 * codes are read takes perturbations of one size, as many as the field's
 * categories.
 *
 * @module app/compute/kernels/edistance
 */

import { KernelRefusal } from '../../../numerics/refusal.js';
import { PAIR_DISTANCES, REFERENCE_LEAST } from '../../../numerics/programs/pair-distances.js';
import { exampleLatent } from '../../../numerics/programs/neighbor-exact.js';
import { controlOf, requirePerturbation, screenGroups, screenIn } from './screen.js';
import { DIFFERS_UNDER } from './facts/edistance.js';

/** What sizing takes a cell before this page measured one: its code counted. */
const SIZING_CELL_NS = 3;

export const EDISTANCE_KERNEL = Object.freeze({
  programs: Object.freeze([PAIR_DISTANCES]),

  /**
   * @param {{control: {field: string, categories: string[]}|null, n_pcs: number|null, permutations: number, random_state: number}} params -
   *   The method's options
   * @param {{cells: number, width: number, categories: {field: string, categories: string[]}|null}} shape - The cells of
   *   the scope, the columns the latent stores, and the control named or found
   * @returns {{params: Object, seed: number, columns: {rep?: [number, number]}}}
   */
  resolve(params, shape) {
    const { n_pcs = null, permutations, random_state } = params;
    const control = controlOf(shape);
    if (n_pcs !== null && n_pcs > shape.width) throw new KernelRefusal('too-few-columns', { columns: shape.width, asked: n_pcs });
    const dimensions = n_pcs ?? shape.width;
    return {
      params: { control, permutations, dimensions },
      seed: random_state,
      columns: dimensions < shape.width ? { rep: /** @type {[number, number]} */ ([0, dimensions]) } : {},
    };
  },

  sizedBy: Object.freeze({
    roles: Object.freeze(['control']),
    /**
     * @param {{categories: {codes: number[]}|null}} shape
     * @param {{control: Int32Array|null}} read - In the scope's order
     * @param {{control: ReadonlyArray<string>|null}} names
     * @returns {Generator<undefined, import('./screen.js').Screen|null, void>} Null for no control, which `resolve` refuses
     */
    *sizes({ categories }, { control: codes }, { control: names }) {
      return categories === null ? null : yield* screenIn(codes, names, categories.codes);
    },
    /** One series: a field's codes counted. */
    measured: () => ({ series: 'screen', cellNs: SIZING_CELL_NS }),
  }),

  /**
   * @param {{params: Object, seed: number}} resolved
   * @param {{cells: number, categories: {all: string[], codes: number[]}, sized?: import('./screen.js').Screen|null}} shape
   * @param {{rep?: {width: number|null}}} [fed] - The latent space a step of the run makes, with its columns
   */
  chain({ params, seed }, shape, fed = {}) {
    const { cells, sized = null } = shape;
    const { control, permutations, dimensions: d } = params;
    if (sized !== null) {
      requirePerturbation(control, sized);
      if (sized.control < REFERENCE_LEAST) throw new KernelRefusal('reference-too-few', { cells: sized.control, least: REFERENCE_LEAST });
    }
    // The reader hands over the columns compared; a latent made in the run is read at its own width.
    const width = fed.rep === undefined ? d : fed.rep.width ?? d;
    return {
      steps: [{
        program: PAIR_DISTANCES,
        params: { d, width, ...screenGroups(shape), permutations, seed, level: DIFFERS_UNDER },
        inputLengths: { latent: cells * width, codes: cells },
        links: {},
      }],
      takes: { rep: { step: 0, parts: { values: 'latent' }, optional: {} }, control: { step: 0, parts: { codes: 'codes' }, optional: {} } },
      gives: { distances: { step: 0, parts: { group: 'group', cells: 'cells', distance: 'distance', pValue: 'pValue', adjusted: 'adjusted' } } },
    };
  },

  /**
   * @param {{resolved: {params: Object, seed: number}, inputs: {rep: {key: string}}, arrays: Record<string, Record<string, any>>}} made
   */
  elements({ resolved: { params, seed }, inputs, arrays }) {
    const { group, cells, distance, pValue, adjusted } = arrays.distances;
    return {
      distances: {
        table: {
          columns: [
            { name: 'perturbation', kind: 'labels', codes: group },
            { name: 'cells', kind: 'numbers', values: cells },
            { name: 'distance', kind: 'numbers', values: distance },
            { name: 'pvalue', kind: 'numbers', values: pValue },
            { name: 'pvalue_adj', kind: 'numbers', values: adjusted },
          ],
        },
      },
      record: {
        value: {
          params: {
            metric: 'edistance', groupby: params.control.field, control: params.control.categories, obsm_key: inputs.rep.key, n_pcs: params.dimensions,
            n_perms: params.permutations, correction: 'fdr_bh', random_state: seed,
          },
        },
      },
    };
  },

  /**
   * @param {{resolved: {params: {permutations: number}}, shape: {sized: import('./screen.js').Screen}, summaries: Array<Record<string, number>>}} made
   */
  summary({ resolved, shape, summaries }) {
    const [measured] = summaries;
    const { targets, without } = shape.sized;
    return {
      cells: measured.reference + measured.compared,
      control_cells: measured.reference,
      perturbations: targets.length,
      differ: measured.under,
      without,
      non_finite: measured.nonFinite,
      permutations_drawn: resolved.params.permutations,
    };
  },

  examples: Object.freeze([
    {
      name: 'six perturbations of many sizes and a category no cell holds, two categories one control, cells of no category',
      params: { permutations: 100 },
      run: rng => exampleRun(rng, { cells: 900, width: 6, categories: 9 }),
    },
    {
      name: 'the first 3 of 6 columns, another seed',
      params: { permutations: 40, n_pcs: 3, random_state: 7 },
      run: rng => exampleRun(rng, { cells: 300, width: 6, categories: 5 }),
    },
  ]),
});

/**
 * An example's shape and inputs: a latent, and a field whose first and
 * fourth categories are the control, the others drawn unevenly, the last
 * held by none.
 */
function exampleRun(rng, { cells, width, categories }) {
  const values = exampleLatent(rng, cells, width);
  const names = Array.from({ length: categories }, (_, at) => `target ${at}`);
  const codes = Int32Array.from({ length: cells }, () => {
    const drawn = rng.below(10);
    if (drawn < 3) return drawn === 0 ? 3 : 0;
    return drawn === 3 ? -1 : Math.min(rng.below(categories - 1), rng.below(categories - 1));
  });
  // One perturbation lies apart.
  for (let cell = 0; cell < cells; cell++) if (codes[cell] === 1) values[cell * width] += 5;
  const shape = {
    cells, width,
    categories: { field: 'target', categories: [names[0], names[3]], codes: [0, 3], cells: [0, 3].map(code => codes.filter(each => each === code).length), all: names },
  };
  const sizes = screenIn(codes, names, [0, 3]);
  let step;
  do step = sizes.next(); while (step.done !== true);
  return {
    shape: { ...shape, sized: step.value },
    inputs: { rep: { key: 'X_latent', parts: { values } }, control: { key: 'target', parts: { codes }, answers: { codes: { categories: names } } } },
  };
}
