/**
 * @fileoverview The numbers of the method `palantir`: Palantir's pseudotime,
 * fates and entropy from a root (`palantir.core.run_palantir`), by the
 * programs that compute them, with which parameters, and what the result
 * holds.
 *
 * The chain, on Palantir's diffusion maps (`palantir-diffmap`:
 * `DM_EigenVectors`, `DM_EigenValues`, `DM_EigenVectors_multiscaled`):
 *
 * 1. `palantir-cells`: the root (a cell named, or the earliest cell of its
 *    category by `numerics/trajectory-rules.js` on the diffusion map), the root's
 *    connected part of the multiscale space, and each cell's place among the
 *    named terminal categories;
 * 2. `waypoints`: the space scaled to [0, 1] column by column, the start,
 *    the waypoints, and each named category's cell at an end of the space
 *    (Palantir's `find_terminal_states`);
 * 3. the neighbour graph of the scaled space (`knn` neighbours, the cell
 *    itself counted, read through a copy: the search permutes its latent in
 *    place, and the fates read the space after it), weighed by distance;
 * 4. its locality order, the graph laid out in it (a step of its own, so the
 *    graph as it was made is let go before `D` is held) and the shortest
 *    paths from every waypoint (`D`, an output stream, held in the run or kept aside in this browser's storage:
 *    `app/worker-pool/kernel-run.js`);
 * 5. `palantir-order`: the pseudotime; `palantir-fates`: the chain of the
 *    waypoints, its terminal states (named: each category's cell at an end,
 *    else its latest; or found), the fates and the entropy;
 * 6. where the terminal states are found, `codes-at`: the category of each
 *    in the root's field, which names its fate.
 *
 * **A chain in two parts** (`part`): how many waypoints there are is known
 * once they are sampled, and the rows of `D` are one a waypoint. The steps
 * from the neighbour graph on run on a chain of their own, opened once the
 * first two ran, and what they read of those (the scaled space, the
 * waypoints, the named categories and their cells at an end) is handed over at the length it was
 * made (`app/compute/chain.js`). Before the run (its price) both parts are
 * one chain, at the most waypoints a run can have.
 *
 * **The multiscale space's columns** are its result's: known before the run
 * where the diffusion maps are kept or the file's; where a step of the same
 * run makes them, they are known once it ran (the run opens this method's
 * chain after it, `run.js`), and until then the price takes the most there
 * can be, one fewer than the eigenvectors.
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:palantir`). Its words are in `../methods/palantir.js`. What
 * `resolve`, `chain`, `elements` and `summary` answer is said in
 * `./neighbors.js`.
 *
 * @module app/compute/kernels/palantir
 */

import { KernelRefusal } from '../../../numerics/refusal.js';
import { portableColumnNames } from '../../../data/anndata/write/names.js';
import { searchOf, searchRecipe } from './neighbors.js';
import { shapeOf } from '../../../numerics/program.js';
import { CODES_AT } from '../../../numerics/programs/codes-at.js';
import { GRAPH_ORDER } from '../../../numerics/programs/graph-order.js';
import { LATENT_COLUMNS } from '../../../numerics/programs/latent-columns.js';
import { NEIGHBOR_EXACT } from '../../../numerics/programs/neighbor-exact.js';
import { NEIGHBOR_SEARCH } from '../../../numerics/programs/neighbor-search.js';
import { NEIGHBOR_WEIGHTS } from '../../../numerics/programs/neighbor-weights.js';
import { ORDERED_GRAPH } from '../../../numerics/programs/ordered-graph.js';
import { PALANTIR_CELLS, exampleCells } from '../../../numerics/programs/palantir-cells.js';
import { PALANTIR_FATES } from '../../../numerics/programs/palantir-fates.js';
import { PALANTIR_ORDER, examplePlanted } from '../../../numerics/programs/palantir-order.js';
import { SHORTEST_PATHS } from '../../../numerics/programs/shortest-paths.js';
import { WAYPOINTS } from '../../../numerics/programs/waypoints.js';

/** The distance cells are compared by in the space, and how the neighbour graph is weighed: Palantir's. */
const METRIC = 'euclidean';
const WEIGHTS = 'distance';

/** The first step of the chain's second part (module overview): the steps before it make what sizes it. */
const SECOND_PART = 2;

/** The other cells a cell's list holds: `knn` counts the cell itself, as Palantir's neighbors do. */
const listedOf = params => params.knn - 1;

/** The original position of a scope row, by the scope's cells (`shape.originals`; null: every cell of the file, a row its own position). */
const originalOf = (shape, row) => (shape.originals === null || shape.originals === undefined ? row : shape.originals[row]);

/**
 * The eigenvectors of Palantir's diffusion maps where nothing says how many
 * the maps read hold: Palantir's `n_components`. A run's plan always says
 * (`shape.result.widths`); a recipe resolved on a stated shape with no map
 * (the method reference, the registry's checks) does not.
 */
const STATED_COMPONENTS = 10;

/**
 * The columns of the maps read: the eigenvectors' (`components`; where the
 * plan says none, the components asked for the maps made first, else
 * `STATED_COMPONENTS`), and the multiscale space's where they are known
 * (null: a step of the same run makes it, and the space has at most one
 * column fewer than the eigenvectors). A space of no column (maps that hold
 * only each connected part's stationary component: `multiscale-space.js`)
 * orders no cell, and is refused (`no-space`) wherever it becomes known: as
 * the plan reads maps kept or stored, or as the run lays out the chain after
 * the step that made them.
 *
 * @param {{result?: {widths?: {components?: number, multiscaled?: number|null}}}} shape
 * @param {number|null} [asked] - The components of the maps made first (Palantir's `n_components`)
 * @returns {{components: number, multiscaled: number}}
 */
function widthsOf(shape, asked = null) {
  const widths = shape.result?.widths ?? {};
  const components = widths.components ?? asked ?? STATED_COMPONENTS;
  if (widths.multiscaled === 0) throw new KernelRefusal('no-space', { components });
  return { components, multiscaled: Number.isSafeInteger(widths.multiscaled) ? /** @type {number} */ (widths.multiscaled) : Math.max(1, components - 1) };
}

/**
 * The root as the recipe records it: the option's value with the field's
 * stored key and stored category the plan placed it as (`shape.cell`).
 *
 * @param {{field: string, category: string, cell: number|null}|null} root
 * @param {{field: string, category: string}|undefined} placed
 */
function rootRecipe(root, placed) {
  if (root === null) return null;
  return { field: placed?.field ?? root.field, category: placed?.category ?? root.category, cell: root.cell ?? null };
}

/**
 * The terminal categories as the recipe records them: the field's stored
 * key and its stored categories in the order named (`shape.categories`);
 * null where they are found.
 *
 * @param {{field: string, categories: string[]}|null} named
 * @param {{field: string, categories: string[]}|undefined} placed
 */
function terminalRecipe(named, placed) {
  if (named === null) return null;
  return { field: placed?.field ?? named.field, categories: [...(placed?.categories ?? named.categories)] };
}

/** The stored codes of the named categories, as the plan placed them (none: found). */
const namedCodesOf = shape => (shape.categories === undefined || shape.categories === null ? [] : [...shape.categories.codes]);

/** The programs' own parameters from a recipe's and the plan's placing. */
function programParams(resolved, shape, asked = null) {
  const { params, seed } = resolved;
  const { components, multiscaled } = widthsOf(shape, asked);
  const named = namedCodesOf(shape);
  return {
    cells: { category: shape.cell?.code ?? -1, cell: shape.cell?.row ?? -1, width: components, dims: multiscaled, named },
    waypoints: { dims: multiscaled, waypoints: params.num_waypoints, seed, useEarlyCellAsStart: params.use_early_cell_as_start, named: named.length },
    copy: { width: multiscaled, columns: multiscaled },
    search: searchOf({ ...params, dimensions: multiscaled }, listedOf(params), seed),
    weights: { nNeighbors: params.knn, kernel: params.kernel },
    order: { maxIterations: params.max_iterations },
    fates: { dims: multiscaled, knn: params.knn, named: named.length },
  };
}

export const PALANTIR_KERNEL = Object.freeze({
  programs: Object.freeze([PALANTIR_CELLS, WAYPOINTS, LATENT_COLUMNS, NEIGHBOR_SEARCH, NEIGHBOR_EXACT, NEIGHBOR_WEIGHTS, GRAPH_ORDER, ORDERED_GRAPH, SHORTEST_PATHS, PALANTIR_ORDER, PALANTIR_FATES, CODES_AT]),

  /**
   * @param {{root: {field: string, category: string, cell: number|null}|null, terminal_states: {field: string, categories: string[]}|null,
   *   num_waypoints: number, knn: number, max_iterations: number, use_early_cell_as_start: boolean, n_components: number, random_state: number}} params -
   *   The method's options
   * @param {{cells: number, result?: {widths?: Object}, cell?: {field: string, category: string, code: number, row: number},
   *   categories?: {field: string, categories: string[], codes: number[]}|null}} shape - `cell`: the root as the plan placed it;
   *   `categories`: the named terminal categories as it placed them
   * @returns {{params: Object, seed: number, columns: {}}}
   */
  resolve(params, shape) {
    const { num_waypoints, knn, max_iterations, use_early_cell_as_start, random_state } = params;
    const root = rootRecipe(params.root ?? null, shape.cell);
    const terminal = terminalRecipe(params.terminal_states ?? null, shape.categories ?? undefined);
    // The root's category is where the process starts: it is no terminal state of it.
    if (root !== null && terminal !== null && terminal.field === root.field && terminal.categories.includes(root.category)) {
      throw new KernelRefusal('terminal-is-root', { category: root.category, field: root.field });
    }
    const { multiscaled } = widthsOf(shape, params.n_components);
    const search = searchRecipe({ cells: shape.cells, dimensions: multiscaled, k: knn - 1 });
    const resolved = {
      params: {
        root, terminal_states: terminal, num_waypoints, knn, max_iterations, use_early_cell_as_start,
        metric: METRIC, ...search, kernel: WEIGHTS,
      },
      // The seed draws each column's first waypoint, and the approximate search's trees where it runs.
      seed: random_state,
      columns: {},
    };
    // The programs' own check of their parameters and of a run of this size, before anything is read.
    const n = shape.cells;
    const programs = programParams(resolved, shape, params.n_components);
    shapeOf(PALANTIR_CELLS, programs.cells, {
      codes: n, diffmap: n * programs.cells.width, evals: programs.cells.width, ms: n * multiscaled, terminalCodes: programs.cells.named.length > 0 ? n : 0,
    });
    shapeOf(WAYPOINTS, programs.waypoints, { ms: n * multiscaled, early: 1, terminal: programs.cells.named.length > 0 ? n : 0 });
    return resolved;
  },

  /**
   * @param {{params: Object, seed: number}} resolved
   * @param {{cells: number, result?: {widths?: Object}, cell?: Object, categories?: Object|null}} shape
   */
  chain(resolved, shape) {
    const n = shape.cells;
    const programs = programParams(resolved, shape);
    const { components, multiscaled } = widthsOf(shape);
    const named = programs.cells.named.length > 0;
    const found = !named;
    // The steps, by name: their places in the chain.
    const at = { cells: 0, waypoints: 1, copy: 2, search: 3, weights: 4, order: 5, laid: 6, paths: 7, pseudotime: 8, fates: 9, names: 10 };
    const steps = [
      {
        program: PALANTIR_CELLS,
        params: programs.cells,
        inputLengths: { codes: n, diffmap: n * components, evals: components, ms: n * multiscaled, terminalCodes: named ? n : 0 },
        links: {},
      },
      {
        program: WAYPOINTS,
        params: programs.waypoints,
        inputLengths: {},
        links: { ms: { step: at.cells, output: 'kept' }, early: { step: at.cells, output: 'root' }, terminal: { step: at.cells, output: 'terminal' } },
      },
      { program: LATENT_COLUMNS, params: programs.copy, inputLengths: {}, links: { from: { step: at.waypoints, output: 'space' } } },
      { program: programs.search.program, params: programs.search.params, inputLengths: {}, links: { latent: { step: at.copy, output: 'latent' } } },
      {
        program: NEIGHBOR_WEIGHTS,
        params: programs.weights,
        inputLengths: {},
        links: { knnIndices: { step: at.search, output: 'knnIndices' }, knnDistances: { step: at.search, output: 'knnDistances' } },
      },
      // The neighbour graph holds no weight of a cell to itself.
      { program: GRAPH_ORDER, params: {}, inputLengths: { selfWeight: 0 }, links: { indptr: { step: at.weights, output: 'indptr' }, indices: { step: at.weights, output: 'indices' } } },
      // Laid out by a step of its own: the graph as it was made is let go before the rows of distances are held.
      {
        program: ORDERED_GRAPH,
        params: {},
        inputLengths: {},
        links: {
          indptr: { step: at.weights, output: 'indptr' }, indices: { step: at.weights, output: 'indices' }, data: { step: at.weights, output: 'data' },
          perm: { step: at.order, output: 'perm' }, inv: { step: at.order, output: 'inv' },
        },
      },
      {
        program: SHORTEST_PATHS,
        params: {},
        inputLengths: {},
        links: {
          rowStart: { step: at.laid, output: 'rowStart' }, column: { step: at.laid, output: 'column' }, weight: { step: at.laid, output: 'weight' },
          sources: { step: at.waypoints, output: 'waypoints' }, inv: { step: at.order, output: 'inv' },
        },
        streams: { D: { output: true } },
      },
      {
        program: PALANTIR_ORDER,
        params: programs.order,
        inputLengths: {},
        links: { sources: { step: at.waypoints, output: 'waypoints' } },
        streams: { D: { from: { step: at.paths, stream: 'D' } } },
      },
      {
        program: PALANTIR_FATES,
        params: programs.fates,
        inputLengths: {},
        links: {
          space: { step: at.waypoints, output: 'space' }, sources: { step: at.waypoints, output: 'waypoints' },
          pseudotime: { step: at.pseudotime, output: 'pseudotime' }, nearest: { step: at.pseudotime, output: 'nearest' },
          bandwidth: { step: at.pseudotime, output: 'bandwidth' }, terminal: { step: at.cells, output: 'terminal' },
          endCells: { step: at.waypoints, output: 'endCells' },
        },
        streams: { D: { from: { step: at.paths, stream: 'D' } } },
      },
      // Terminal states found are named by their category in the root's field.
      ...(found ? [{ program: CODES_AT, params: {}, inputLengths: { codes: n }, links: { cells: { step: at.fates, output: 'terminals' } } }] : []),
    ];
    return {
      steps,
      part: SECOND_PART,
      takes: {
        root: found ? [{ step: at.cells, parts: { codes: 'codes' }, optional: {} }, { step: at.names, parts: { codes: 'codes' }, optional: {} }] : { step: at.cells, parts: { codes: 'codes' }, optional: {} },
        diffusion: { step: at.cells, parts: { components: 'diffmap', evals: 'evals', multiscaled: 'ms' }, optional: {} },
        terminals: { step: at.cells, parts: { codes: 'terminalCodes' }, optional: {} },
      },
      gives: {
        pseudotime: { step: at.pseudotime, parts: { values: 'pseudotime' } },
        entropy: { step: at.fates, parts: { values: 'entropy' } },
        fates: { step: at.fates, parts: { values: 'fates' } },
      },
      reads: {
        waypoints: { step: at.waypoints, output: 'waypoints' },
        terminals: { step: at.fates, output: 'terminals' },
        ...(found ? { categories: { step: at.names, output: 'at' } } : {}),
      },
    };
  },

  /**
   * @param {{resolved: {params: Object}, shape: {cells: number, originals?: Uint32Array|null}, arrays: Record<string, Record<string, any>>,
   *   summaries: Array<Record<string, number>>, read: {waypoints: Int32Array, terminals: Int32Array, categories?: Int32Array},
   *   filled: Record<string, Record<string, any>>}} made
   */
  elements({ resolved, shape, arrays, read, filled }) {
    const names = fateNames(resolved.params, shape, read, filled);
    const waypoints = new Uint32Array(read.waypoints.length);
    for (let w = 0; w < waypoints.length; w++) waypoints[w] = originalOf(shape, read.waypoints[w]);
    return {
      pseudotime: { column: { kind: 'numbers', values: arrays.pseudotime.values } },
      entropy: { column: { kind: 'numbers', values: arrays.entropy.values } },
      fates: { frame: { values: arrays.fates.values, shape: [shape.cells, names.length], columns: names } },
      waypoints: { cells: waypoints },
    };
  },

  /**
   * @param {{resolved: {params: Object}, shape: {cells: number, originals?: Uint32Array|null}, summaries: Array<Record<string, number>>,
   *   read: {terminals: Int32Array, categories?: Int32Array}, filled: Record<string, Record<string, any>>}} made
   */
  summary({ resolved, shape, summaries, read, filled }) {
    const [cells, waypoints, , search, , , , , order, fates] = summaries;
    return {
      cells: shape.cells,
      root_cell: originalOf(shape, cells.root),
      start_cell: originalOf(shape, waypoints.start),
      waypoints: waypoints.waypoints,
      reached: order.reached,
      unreached: shape.cells - order.reached,
      outside: cells.outside,
      iterations: order.iterations,
      converged: order.converged === 1,
      terminal_states: fates.terminals,
      unreached_terminals: fates.unreachedTerminals,
      latest_terminals: fates.latestTerminals,
      no_fate: fates.noFate,
      renamed_fates: renamedFates(resolved.params, shape, read, filled),
      bandwidth: order.bandwidth,
      recall_mean: search.recallMean,
      recall_p01: search.recallP1,
    };
  },

  examples: Object.freeze([
    {
      name: 'from the earliest cell of a category, the terminal states found, a second part unreached',
      params: { root: { field: 'clusters', category: 'start', cell: null }, terminal_states: null, num_waypoints: 60, knn: 9 },
      run: rng => exampleRun(rng, { n: 900, apart: 60, named: [] }),
    },
    {
      name: 'two terminal categories named, the root a cell named outright',
      params: { root: { field: 'clusters', category: 'start', cell: 3 }, terminal_states: { field: 'clusters', categories: ['c', 'b'] }, num_waypoints: 40, knn: 8, random_state: 2 },
      run: rng => exampleRun(rng, { n: 500, apart: 0, named: [3, 2], row: 3 }),
    },
    {
      name: 'a line that parts in two, the end of each arm a terminal state found, two fates',
      params: { root: { field: 'clusters', category: 'start', cell: null }, terminal_states: null, num_waypoints: 80, knn: 12 },
      run: rng => exampleArms(rng, 800),
    },
  ]),
});

/**
 * What each fate is of, in the fates frame's order: the named categories in
 * their order; else each terminal state found, by its category in the
 * root's field, a state of no category by its cell (`cell_<original
 * position>`).
 *
 * @param {{terminal_states: {categories: string[]}|null}} params
 * @param {{originals?: Uint32Array|null}} shape
 * @param {{terminals: Int32Array, categories?: Int32Array}} read
 * @param {Record<string, Record<string, any>>} filled
 * @returns {string[]}
 */
function fatesOf(params, shape, read, filled) {
  if (params.terminal_states !== null) return [...params.terminal_states.categories];
  const categories = filled.root?.codes?.categories ?? [];
  return Array.from(read.terminals, (cell, k) => {
    const code = read.categories?.[k] ?? -1;
    return code >= 0 ? String(categories[code]) : `cell_${originalOf(shape, cell)}`;
  });
}

/**
 * The names of the fates, the columns of the fates frame: what each is of
 * (`fatesOf`) as a store can name a column (`write/names.js`
 * `portableColumnNames`), so a run whose categories hold `/` or `:` (`NK/T`
 * is `NK_T`) is stored as it ran; two of one name are `Beta`, `Beta_2`, in
 * order.
 *
 * @param {{terminal_states: {categories: string[]}|null}} params
 * @param {{originals?: Uint32Array|null}} shape
 * @param {{terminals: Int32Array, categories?: Int32Array}} read
 * @param {Record<string, Record<string, any>>} filled
 * @returns {string[]}
 */
export function fateNames(params, shape, read, filled) {
  return portableColumnNames(fatesOf(params, shape, read, filled));
}

/** How many fates are named otherwise than what they are of (`fateNames`). */
function renamedFates(params, shape, read, filled) {
  const of = fatesOf(params, shape, read, filled);
  return portableColumnNames(of).filter((name, k) => name !== of[k]).length;
}

/**
 * A run of the method for an example: planted diffusion maps of a line in
 * one part with a second part apart (`palantir-cells.js` `exampleCells`),
 * the root's field's codes (category 0 the line's start), and the named
 * categories' codes where some are named.
 *
 * @param {{below: (n: number) => number, unit: () => number}} rng
 * @param {{n: number, apart: number, named: number[], row?: number}} of
 */
function exampleRun(rng, { n, apart, named, row = -1 }) {
  const width = 5;
  const dims = 3;
  const made = exampleCells(rng, { n, width, dims, apart, alone: 2, terminal: named.length > 0 });
  const cells = made.codes.length;
  const categories = ['start', 'a', 'b', 'c'];
  const answers = { codes: { categories } };
  return {
    shape: {
      cells, originals: null, result: { roles: ['components', 'multiscaled', 'evals'], widths: { components: width, multiscaled: dims } },
      cell: { field: 'clusters', category: 'start', code: 0, row, cells: 1 },
      categories: named.length === 0 ? null : { field: 'clusters', categories: named.map(code => categories[code]), codes: named },
    },
    inputs: {
      root: { key: 'clusters', parts: { codes: made.codes }, answers },
      diffusion: { key: 'DM_EigenVectors', parts: { components: made.diffmap, evals: made.evals, multiscaled: made.ms } },
      terminals: { key: named.length === 0 ? null : 'clusters', parts: { codes: made.terminalCodes }, answers },
    },
  };
}

/**
 * A run of the method on a planted Y (`palantir-order.js` `examplePlanted`):
 * the multiscale space its two columns, the map a stationary column beside
 * them, the codes the stem (category 0, the root's) and the two arms.
 *
 * @param {{below: (n: number) => number, unit: () => number}} rng
 * @param {number} n
 */
function exampleArms(rng, n) {
  const { space, time } = examplePlanted(rng, { n, waypoints: 1 });
  const codes = Int32Array.from({ length: n }, (_, cell) => (time[cell] < 0.4 ? 0 : 1 + (cell % 2)));
  const answers = { codes: { categories: ['start', 'a', 'b'] } };
  return {
    shape: {
      cells: n, originals: null, result: { roles: ['components', 'multiscaled', 'evals'], widths: { components: 3, multiscaled: 2 } },
      cell: { field: 'clusters', category: 'start', code: 0, row: -1, cells: 1 }, categories: null,
    },
    inputs: {
      root: { key: 'clusters', parts: { codes }, answers },
      diffusion: {
        key: 'DM_EigenVectors',
        parts: { components: Float32Array.from({ length: n * 3 }, (_, at) => (at % 3 === 0 ? 0.04 : space[2 * Math.floor(at / 3) + (at % 3) - 1])), evals: Float64Array.of(1, 0.99, 0.97), multiscaled: space },
      },
      terminals: { key: null, parts: { codes: new Int32Array(0) }, answers },
    },
  };
}
