/**
 * @fileoverview The numbers of the method `velocity-fates`: where a walk
 * along the cells' RNA velocity ends (CellRank; Lange et al. 2022): from
 * every cell, the chance that it arrives in each of the terminal states
 * named before any other.
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:velocity-fates`): a change here makes every kept result of the
 * method again. Its words are in `../methods/velocity-fates.js`. What
 * `resolve`, `chain`, `elements` and `summary` answer is said in
 * `./neighbors.js`.
 *
 * The chain:
 *
 * - each cell's total of each layer (`velocity-layers.js`);
 * - the graph in its locality order (`graph-order.js`, `ordered-graph.js`);
 * - the rows of each layer and each gene's degradation ratio
 *   (`velocity-layers.js`);
 * - the chance of each cell's neighbors: along its velocity, and for a share
 *   by the graph's own weights (`velocity-walk.js`);
 * - the cells that stand for each terminal state, those nearest the middle
 *   of its category in the latent space the graph was made from
 *   (`middle-cells.js`);
 * - where the walk ends (`absorption.js`).
 *
 * @module app/compute/kernels/velocity-fates
 */

import { portableColumnNames } from '../../../data/anndata/write/names.js';
import { chosenNames, chosenRecipe } from './labeling.js';
import { KernelRefusal } from '../../../numerics/refusal.js';
import { shapeOf } from '../../../numerics/program.js';
import { ABSORPTION } from '../../../numerics/programs/absorption.js';
import { GRAPH_ORDER } from '../../../numerics/programs/graph-order.js';
import { MIDDLE_CELLS } from '../../../numerics/programs/middle-cells.js';
import { ORDERED_GRAPH } from '../../../numerics/programs/ordered-graph.js';
import { VELOCITY_WALK } from '../../../numerics/programs/velocity-walk.js';
import { RATIO_PROGRAMS, exampleCounts, exampleGroups, layerLengths, ratioSteps, ratioSummary, refuseRatios, requireGenes, totalSteps } from './velocity-layers.js';

/** What the walk's end is held to: the share of its beginning a residual is left at, and the steps taken at most. */
const LEAST = 1e-9;
const STEPS_MOST = 3000;

/** The residual at which the fates hold to four places, a cell's fate being off by up to some hundred times it: over it, a run says that they had not settled. */
const SETTLED = 1e-7;

/** The fewest terminal states that say a fate: every walk that ends arrives in the one. */
const ENDS_LEAST = 2;

/** The steps of the chain, in order; the first two and the two of rows are the spliced layer's, then the unspliced's. */
const TOTALS = Object.freeze([0, 1]);
const ORDER = 2;
const JOINED = 3;
const ROWS = Object.freeze([4, 5]);
const RATIOS = 6;
const WALK = 7;
const ENDS = 8;
const ARRIVED = 9;

/** Where the chain holds the steps every velocity shares (`velocity-layers.js`). */
const AT = Object.freeze({ totals: TOTALS, order: ORDER, joined: JOINED, rows: ROWS, ratios: RATIOS });

/** The programs' own parameters of a recipe, whose terminal states the plan placed as `codes`. */
const programsOf = (params, codes) => ({
  walk: { alike: params.connectivity_weight },
  ends: { width: params.dimensions, count: params.n_cells, named: [...codes] },
  arrived: { ends: codes.length, least: LEAST, most: STEPS_MOST },
});

/** The columns of the fates: the terminal states as a store can name a column, in the order named. */
const fateNames = params => portableColumnNames(chosenNames(params.terminal_states));

export const VELOCITY_FATES_KERNEL = Object.freeze({
  programs: Object.freeze([...RATIO_PROGRAMS, GRAPH_ORDER, ORDERED_GRAPH, VELOCITY_WALK, MIDDLE_CELLS, ABSORPTION]),

  /**
   * @param {{terminal_states: {field: string, categories: string[]}|null, mode: string, min_r2: number, n_cells: number,
   *   connectivity_weight: number}} params - The method's options
   * @param {{cells: number, genesSelected: number, expression: {genes: number}, width: number,
   *   categories: {field: string, categories: string[], codes: number[]}|null}} shape - The cells of the scope, the genes
   *   selected and those of the axis, the latent's columns, and the terminal states as the plan placed them
   * @returns {{params: Object, seed: null, columns: {}}}
   */
  resolve(params, shape) {
    const named = params.terminal_states ?? null;
    if (named !== null && named.categories.length < ENDS_LEAST) throw new KernelRefusal('one-end', { category: named.categories[0] });
    requireGenes(shape);
    const said = {
      terminal_states: chosenRecipe(named, shape.categories),
      mode: params.mode, min_r2: params.min_r2, n_cells: params.n_cells, connectivity_weight: params.connectivity_weight,
      dimensions: shape.width,
    };
    // The walk's own check of its parameters, before anything is read.
    const n = shape.cells;
    shapeOf(VELOCITY_WALK, programsOf(said, []).walk, {
      rowStart: n + 1, column: 0, strength: 0, ...layerLengths(n), gamma: shape.genesSelected, velocityGenes: shape.genesSelected,
    });
    return { params: said, seed: null, columns: {} };
  },

  /**
   * @param {{params: Object}} resolved
   * @param {{cells: number, genesSelected: number, expression: {genes: number}, categories: {codes: number[]}|null, entriesMost?: number|null}} shape -
   *   `entriesMost`: the most entries the graph holds, where it is handed over
   */
  chain(resolved, shape) {
    const { params } = resolved;
    if (shape.categories === null || shape.categories === undefined) throw new KernelRefusal('needs-ends');
    const n = shape.cells;
    const entries = shape.entriesMost ?? null;
    const programs = programsOf(params, shape.categories.codes);
    const perm = { step: ORDER, output: 'perm' };
    const { steps, layers } = ratioSteps(params, shape, AT);
    const joined = { rowStart: { step: JOINED, output: 'rowStart' }, column: { step: JOINED, output: 'column' } };
    return {
      steps: [
        ...totalSteps(),
        // No cell has an edge to itself.
        { program: GRAPH_ORDER, params: {}, inputLengths: { indptr: n + 1, indices: entries, selfWeight: 0 }, links: {} },
        {
          program: ORDERED_GRAPH, params: {}, inputLengths: { indptr: n + 1, indices: entries, data: entries, selfWeight: 0 },
          links: { perm, inv: { step: ORDER, output: 'inv' } },
        },
        ...steps,
        {
          program: VELOCITY_WALK, params: programs.walk, inputLengths: {},
          links: {
            ...joined, strength: { step: JOINED, output: 'weight' }, ...layers,
            gamma: { step: RATIOS, output: 'gamma' }, velocityGenes: { step: RATIOS, output: 'velocityGenes' },
          },
        },
        { program: MIDDLE_CELLS, params: programs.ends, inputLengths: { space: n * params.dimensions, codes: n }, links: {} },
        {
          program: ABSORPTION, params: programs.arrived, inputLengths: {},
          links: { ...joined, weight: { step: WALK, output: 'weight' }, perm, endCells: { step: ENDS, output: 'endCells' } },
        },
      ],
      takes: {
        genes: { step: RATIOS, parts: { positions: 'genes' }, optional: {} },
        graph: [
          { step: ORDER, parts: { indptr: 'indptr', indices: 'indices' }, optional: {} },
          { step: JOINED, parts: { indptr: 'indptr', indices: 'indices', data: 'data' }, optional: {} },
        ],
        rep: { step: ENDS, parts: { values: 'space' }, optional: {} },
        terminals: { step: ENDS, parts: { codes: 'codes' }, optional: {} },
      },
      gives: { fates: { step: ARRIVED, parts: { values: 'fates' } } },
      reads: {},
    };
  },

  /**
   * @param {{resolved: {params: Object}, shape: {cells: number}, arrays: Record<string, Record<string, any>>}} made
   */
  elements({ resolved, shape, arrays }) {
    const columns = fateNames(resolved.params);
    return { fates: { frame: { values: arrays.fates.values, shape: [shape.cells, columns.length], columns } } };
  },

  /**
   * @param {{resolved: {params: Object}, shape: {cells: number, genesSelected: number}, summaries: Array<Record<string, number>>}} made
   */
  summary({ resolved, shape, summaries }) {
    const categories = chosenNames(resolved.params.terminal_states);
    const { still } = summaries[WALK];
    const { cells, fewest } = summaries[ENDS];
    const { residual, unreached } = summaries[ARRIVED];
    return {
      cells: shape.cells,
      terminal_states: categories.length,
      end_cells: cells,
      end_cells_fewest: fewest,
      ...ratioSummary(shape, summaries, AT),
      still,
      unreached,
      settled: residual <= SETTLED,
      renamed_fates: fateNames(resolved.params).filter((name, at) => name !== categories[at]).length,
    };
  },

  /**
   * What a run read that says no fate, refused before the walk is made: no
   * direction (`refuseRatios`), or a terminal state none of whose cells has
   * a place in the latent space.
   *
   * @param {{resolved: {params: Object}, summaries: Array<Record<string, number>>}} made
   */
  ended({ resolved, summaries }) {
    refuseRatios(summaries, AT);
    const { fewest = 1, least = 0 } = summaries[ENDS] ?? {};
    if (fewest === 0) throw new KernelRefusal('end-unplaced', { category: resolved.params.terminal_states.categories[least] });
    return null;
  },

  examples: Object.freeze([
    {
      name: 'the stochastic model to three ends, one of them of cells with no neighbor beside it',
      params: { terminal_states: { field: 'clusters', categories: ['g7', 'g0', 'g3'] }, n_cells: 6 },
      run: rng => exampleRun(rng, { cells: 260, genes: 34, alone: 3, named: [7, 0, 3] }),
    },
    {
      name: 'the steady state to two ends of fewer cells than asked for, the walk along the velocity alone',
      params: { terminal_states: { field: 'clusters', categories: ['g0', 'g7'] }, mode: 'steady_state', connectivity_weight: 0, n_cells: 30 },
      run: rng => exampleRun(rng, { cells: 150, genes: 22, alone: 0, named: [0, 7] }),
    },
  ]),
});

/** An example's shape and inputs: the counts and the graph (`exampleCounts`), a latent space its groups lie apart in, and the groups named. */
function exampleRun(rng, { cells, genes, alone, named }) {
  const width = 3;
  const codes = exampleGroups(cells);
  const { shape, inputs } = exampleCounts(rng, { cells, genes, alone });
  const values = Float32Array.from({ length: cells * width }, (_, at) => (at % width === 0 ? codes[Math.floor(at / width)] : 0) + rng.unit());
  const categories = Array.from({ length: Math.max(...codes) + 1 }, (_, code) => `g${code}`);
  return {
    shape: { ...shape, width, categories: { field: 'clusters', categories: named.map(code => categories[code]), codes: named } },
    inputs: {
      ...inputs,
      rep: { key: 'X_latent', parts: { values } },
      terminals: { key: 'clusters', parts: { codes }, answers: { codes: { categories } } },
    },
  };
}
