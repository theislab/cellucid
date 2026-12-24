/**
 * @fileoverview The numbers of the method `tissue-neighbors`: which cells
 * lie beside which in a tissue (`numerics/programs/tissue-neighbors.js`),
 * within each section, by which rule, and what the result holds.
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:tissue-neighbors`): a change here makes every kept result of the
 * method again. Its words are in `../methods/tissue-neighbors.js`. What
 * `resolve`, `chain`, `elements` and `summary` answer is said in
 * `./neighbors.js`.
 *
 * Within a distance, and over several rings of a grid, how many neighbors
 * there are is known once they are counted, so those run in two parts
 * (`../chain.js`, `second`, `least`).
 *
 * @module app/compute/kernels/tissue-neighbors
 */

import { shapeOf } from '../../../numerics/program.js';
import { SECTION_GRID } from '../../../numerics/programs/section-grid.js';
import { TISSUE_NEIGHBORS } from '../../../numerics/programs/tissue-neighbors.js';
import { exampleTissueRun, sectionParams, tissueSteps } from './tissue.js';

/** What squidpy records of each rule as the kind of its coordinates. */
const COORD_TYPE = Object.freeze({ nearest: 'generic', radius: 'generic', grid: 'grid' });

/**
 * A distance of a recipe in the units of the coordinates: in micrometers where their scale is known.
 *
 * @param {{radius?: number, micrometers?: number|null}} params
 */
const unitsOf = ({ radius, micrometers }) => (micrometers === null || micrometers === undefined ? radius : radius / micrometers);

/** Whether how many neighbors a recipe finds is known only once they are counted. */
const isCounted = ({ rule, n_rings }) => rule === 'radius' || (rule === 'grid' && n_rings > 1);

/**
 * The program's own params of a recipe.
 *
 * @param {{rule: string, n_neighs?: number, radius?: number, micrometers?: number|null, n_rings?: number}} params
 */
function ruleParams(params) {
  const { rule, n_neighs, n_rings } = params;
  if (rule === 'radius') return { rule: 'within', radius: unitsOf(params) };
  return rule === 'grid' ? { rule, k: n_neighs, rings: n_rings } : { rule, k: n_neighs };
}

export const TISSUE_NEIGHBORS_KERNEL = Object.freeze({
  programs: Object.freeze([SECTION_GRID, TISSUE_NEIGHBORS]),

  /**
   * @param {{rule: 'auto'|'nearest'|'radius'|'grid', n_neighs: number, radius: number, n_rings: number}} params - The method's options
   * @param {{cells: number, embeddings: {places: {key: string, dims: number, micrometers?: number|null, spot?: number|null}}, labelings: Object}} shape
   * @returns {{params: Object, seed: null, columns: {}}}
   */
  resolve(params, shape) {
    const { key, dims, micrometers = null, spot = null } = shape.embeddings.places;
    const rule = params.rule === 'auto' ? (spot === null ? 'nearest' : 'grid') : params.rule;
    const resolved = {
      params: {
        // How long a unit is changes a distance in micrometers, asked or answered.
        basis: key, ...sectionParams(shape), rule, dimensions: dims, micrometers,
        // Only what its rule reads: a setting of another rule makes no other result.
        ...(rule === 'radius' ? { radius: params.radius } : { n_neighs: params.n_neighs }),
        // The grid the file names is read at its first ring; more are a person's to ask.
        ...(rule === 'grid' ? { n_rings: params.rule === 'grid' ? params.n_rings : 1 } : {}),
      },
      seed: null,
      columns: {},
    };
    // The program's own check of its parameters and of a run of this size, before anything is read.
    const { searching } = tissueSteps(shape, dims);
    shapeOf(TISSUE_NEIGHBORS, { ...searching.params, ...ruleParams(resolved.params) }, { ...searching.inputLengths, laid: shape.labelings.sections === null ? 0 : shape.cells * dims });
    return resolved;
  },

  /**
   * @param {{params: Object}} resolved
   * @param {{cells: number, labelings: Object}} shape
   */
  chain({ params }, shape) {
    const { steps, searching, takes } = tissueSteps(shape, params.dimensions);
    const at = steps.length;
    const search = { program: TISSUE_NEIGHBORS, params: { ...searching.params, ...ruleParams(params) }, inputLengths: searching.inputLengths, links: searching.links };
    const last = isCounted(params) ? at + 1 : at;
    return {
      steps: [...steps, search, ...(last > at ? [{ ...search, params: { ...search.params, entries: shape.cells, widest: 1 } }] : [])],
      ...(last > at ? {
        part: last,
        second: { least: true, inputs: [], make: ({ counted }) => ({ params: { [last]: { ...search.params, entries: counted[0], widest: counted[1] } } }) },
      } : {}),
      takes: takes(last > at ? [at, last] : [at]),
      gives: {
        connectivities: { step: last, parts: { indptr: 'indptr', indices: 'indices', data: 'ones' } },
        distances: { step: last, parts: { indptr: 'indptr', indices: 'indices', data: 'distances' } },
      },
      ...(last > at ? { reads: { counted: { step: at, output: 'counted' } } } : {}),
    };
  },

  /**
   * The two graphs, and squidpy's record of them: where they are and how
   * they were made.
   *
   * @param {{resolved: {params: Object}, shape: {cells: number}, keys: Record<string, string>, arrays: Record<string, Record<string, any>>}} made
   */
  elements({ resolved, shape, keys, arrays }) {
    const { rule, n_neighs, n_rings, basis, section_key, within_key } = resolved.params;
    const square = [shape.cells, shape.cells];
    return {
      connectivities: { sparse: { format: 'csr', shape: square, ...arrays.connectivities } },
      distances: { sparse: { format: 'csr', shape: square, ...arrays.distances } },
      neighbors: {
        value: {
          connectivities_key: keys.connectivities,
          distances_key: keys.distances,
          params: {
            coord_type: COORD_TYPE[rule],
            ...(rule === 'radius' ? { radius: unitsOf(resolved.params) } : { n_neighbors: n_neighs }),
            ...(rule === 'grid' ? { n_rings } : {}),
            spatial_key: basis,
            ...(section_key === false ? {} : { library_key: section_key }),
            ...(within_key === null ? {} : { within_key }),
          },
        },
      },
    };
  },

  /**
   * @param {{resolved: {params: Object}, shape: {cells: number, embeddings: {places: {micrometers?: number|null, spot?: number|null}}}, summaries: Array<Record<string, number>>}} made
   */
  summary({ resolved, shape, summaries }) {
    const { placed, sections, entries, alone, neighbors, distance } = summaries.at(-1);
    const { rule, micrometers } = resolved.params;
    return {
      cells: placed,
      sections,
      edges: entries,
      neighbors_median: neighbors,
      ...(rule === 'radius' ? {} : micrometers === null ? { distance } : { distance_um: distance * micrometers }),
      alone,
      without: shape.cells - placed,
      spots: (shape.embeddings.places.spot ?? null) !== null,
    };
  },

  examples: Object.freeze([
    {
      name: 'the 6 nearest in sections named once each',
      params: { section_key: 'section' },
      run: rng => exampleTissueRun(rng, { n: 600, sections: 6 }),
    },
    {
      name: 'the 4 nearest in slices counted within each donor, in three dimensions',
      params: { section_key: 'section', within_key: 'donor', n_neighs: 4, rule: 'nearest' },
      run: rng => exampleTissueRun(rng, { n: 500, dims: 3, sections: 3, donors: 4 }),
    },
    {
      name: 'within a distance in micrometers, one section',
      params: { section_key: false, rule: 'radius', radius: 60 },
      run: rng => exampleTissueRun(rng, { n: 400, sections: 0, micrometers: 0.5 }),
    },
    {
      name: 'two rings of the spots of a grid',
      params: { section_key: 'section', rule: 'grid', n_rings: 2 },
      run: rng => exampleTissueRun(rng, { n: 300, sections: 2, spot: 55 }),
    },
  ]),
});
