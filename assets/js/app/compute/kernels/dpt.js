/**
 * @fileoverview The numbers of the method `dpt`: the programs that find a
 * diffusion pseudotime from a root (the graph's connected parts, then the
 * root and each cell's diffusion distance from it on a diffusion map), with
 * which parameters, and what the result holds.
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:dpt`): a change here makes every kept result of the method
 * again. Its words are in `../methods/dpt.js`. What `resolve`, `chain`,
 * `elements` and `summary` answer is said in `./neighbors.js`.
 *
 * - **The root** is the method's option of kind `cell`, placed by the plan
 *   (`resolve.js`: `shape.cell`): the field's stored key and the stored
 *   category the legend's label names (so the recipe holds what the
 *   numbers depend on, whatever the category is shown as), its code in the
 *   labeling the run is handed, and the scope row of a cell named outright
 *   (−1 for the earliest cell of the category, which the program finds on
 *   the map: `numerics/trajectory-rules.js`). The recipe records
 *   `{field, category, cell}`; the cell the earliest rule found is the
 *   result's (its summary's `root_cell` and `uns['iroot']`), so a replay
 *   elsewhere reads the rule, not the cell.
 * - **The diffusion map** is a result read element by element
 *   (`components`, `evals`): every component of it is handed over, so the
 *   root is found on the map whatever `n_dcs` is, and the first `n_dcs` are
 *   the pseudotime's. A run that makes the map links both where they lie
 *   (`chain.js` `madePart`).
 * - **The graph** is read for its connected parts alone: a cell of another
 *   part than the root's is unreached.
 * - **What it writes** is scanpy's `obs['dpt_pseudotime']` and
 *   `uns['iroot']`, the root as its original position (the computed store
 *   keeps a cell so; each writer places it on the object it writes).
 *
 * @module app/compute/kernels/dpt
 */

import { KernelRefusal } from '../../../numerics/refusal.js';
import { shapeOf } from '../../../numerics/program.js';
import { DIFFUSION_PSEUDOTIME } from '../../../numerics/programs/diffusion-pseudotime.js';
import { GRAPH_ORDER } from '../../../numerics/programs/graph-order.js';
import { exampleGraph } from '../../../numerics/programs/graph-input.js';

/**
 * The components a map read holds: as a step of the same run makes it
 * (`fed`), else as the plan read it (`shape.result.widths`), else, where
 * nothing says (a recipe resolved before any map is known), the components
 * the pseudotime reads.
 *
 * @param {{params: {n_dcs: number}}} resolved
 * @param {{result?: {widths?: {components?: number}}}} shape
 * @param {{diffmap?: {width: number|null}}} [fed]
 */
const widthOf = (resolved, shape, fed = {}) => fed.diffmap?.width ?? shape.result?.widths?.components ?? resolved.params.n_dcs;

/**
 * The root as the recipe records it: the option's value with the field's
 * stored key and the stored category the plan placed it as (`shape.cell`);
 * null while none is chosen (a recipe of the defaults).
 *
 * @param {{field: string, category: string, cell: number|null}|null} root
 * @param {{field: string, category: string}|undefined} placed
 */
function rootRecipe(root, placed) {
  if (root === null) return null;
  return { field: placed?.field ?? root.field, category: placed?.category ?? root.category, cell: root.cell ?? null };
}

/** The original position of a scope row, by the scope's cells (`shape.originals`; null: every cell of the file, a row its own position). */
const originalOf = (shape, row) => (shape.originals === null || shape.originals === undefined ? row : shape.originals[row]);

/** The program's own parameters from a recipe's and the plan's placing of the root. */
function programParams(resolved, shape, fed = {}) {
  const placed = shape.cell;
  return { category: placed?.code ?? -1, cell: placed?.row ?? -1, width: widthOf(resolved, shape, fed), dcs: resolved.params.n_dcs };
}

export const DPT_KERNEL = Object.freeze({
  programs: Object.freeze([GRAPH_ORDER, DIFFUSION_PSEUDOTIME]),

  /**
   * @param {{n_dcs: number, root: {field: string, category: string, cell: number|null}|null}} params - The method's options
   * @param {{cells: number, result?: {widths?: {components?: number}}, cell?: {field: string, category: string, code: number, row: number}}} shape -
   *   `result.widths.components`: the components of the map read; `cell`: the root as the plan placed it
   * @returns {{params: Object, seed: null, columns: {}}}
   */
  resolve(params, shape) {
    const { n_dcs } = params;
    const components = shape.result?.widths?.components;
    // scanpy refuses more components than the map holds.
    if (components !== undefined && n_dcs > components) throw new KernelRefusal('too-few-components', { components, asked: n_dcs });
    const resolved = { params: { n_dcs, root: rootRecipe(params.root ?? null, shape.cell) }, seed: null, columns: {} };
    // The program's own check of its parameters and of a run of this size, before anything is read.
    const width = widthOf(resolved, shape);
    shapeOf(DIFFUSION_PSEUDOTIME, programParams(resolved, shape), { codes: shape.cells, label: shape.cells, diffmap: shape.cells * width, evals: width });
    return resolved;
  },

  /**
   * @param {{params: Object}} resolved
   * @param {{cells: number, entriesMost?: number|null}} shape - `entriesMost`: the most entries the graph holds, where
   *   it is handed over (a graph an earlier step of the chain makes says its own)
   * @param {{diffmap?: {width: number|null}}} [fed] - The map, where a step of the run makes it, with its components
   */
  chain(resolved, shape, fed = {}) {
    const n = shape.cells;
    const entries = shape.entriesMost ?? null;
    const params = programParams(resolved, shape, fed);
    return {
      steps: [
        // The connected parts read which cells are joined, not the weights.
        { program: GRAPH_ORDER, params: {}, inputLengths: { indptr: n + 1, indices: entries, selfWeight: n }, links: {} },
        {
          program: DIFFUSION_PSEUDOTIME,
          params,
          inputLengths: { codes: n, diffmap: n * params.width, evals: params.width },
          links: { label: { step: 0, output: 'label' } },
        },
      ],
      takes: {
        graph: { step: 0, parts: { indptr: 'indptr', indices: 'indices' }, optional: { diagonal: 'selfWeight' } },
        root: { step: 1, parts: { codes: 'codes' }, optional: {} },
        diffmap: { step: 1, parts: { components: 'diffmap', evals: 'evals' }, optional: {} },
      },
      gives: { pseudotime: { step: 1, parts: { values: 'pseudotime' } } },
    };
  },

  /**
   * @param {{shape: {originals?: Uint32Array|null}, arrays: Record<string, Record<string, any>>, summaries: Array<Record<string, number>>}} made
   */
  elements({ shape, arrays, summaries }) {
    return {
      pseudotime: { column: { kind: 'numbers', values: arrays.pseudotime.values } },
      iroot: { cell: originalOf(shape, summaries[1].root) },
    };
  },

  /**
   * @param {{shape: {cells: number, originals?: Uint32Array|null}, summaries: Array<Record<string, number>>}} made
   */
  summary({ shape, summaries }) {
    const pseudotime = summaries[1];
    return {
      cells: shape.cells,
      root_cell: originalOf(shape, pseudotime.root),
      reached: pseudotime.reached,
      unreached: pseudotime.unreached,
    };
  },

  examples: Object.freeze([
    {
      name: 'from the earliest cell of a category, on a map of a graph whose parts the pseudotime follows',
      params: { root: { field: 'clusters', category: 'start', cell: null }, n_dcs: 4 },
      run: rng => exampleRun(rng, { n: 700, width: 6, row: -1 }),
    },
    {
      name: 'from a cell named outright',
      params: { root: { field: 'clusters', category: 'start', cell: 12 } },
      run: rng => exampleRun(rng, { n: 300, width: 12, row: 12 }),
    },
  ]),
});

/**
 * A run of the method for an example: a graph of planted groups (its
 * connected parts), a labeling whose category 0 is the root's, and a map
 * whose first component follows the cells' place.
 *
 * @param {{below: (n: number) => number, unit: () => number}} rng
 * @param {{n: number, width: number, row: number}} of
 */
function exampleRun(rng, { n, width, row }) {
  const graph = exampleGraph(rng, { n, groups: 2, degree: 6, alone: 2 });
  const codes = Int32Array.from({ length: n }, (_, cell) => (cell % 5 === 0 ? 0 : 1 + (cell % 3)));
  const diffmap = Float32Array.from({ length: n * width }, (_, at) => (at % width === 0 ? 0.03 : at % width === 1 ? Math.floor(at / width) / n - 0.5 : rng.unit() - 0.5));
  const evals = Float64Array.from({ length: width }, (_, j) => (j === 0 ? 1 : 1 - 0.02 * j));
  return {
    shape: { cells: n, entriesMost: graph.indices.length, result: { roles: ['components', 'evals'], widths: { components: width } }, cell: { field: 'clusters', category: 'start', code: 0, row }, originals: null },
    inputs: {
      graph: { key: 'connectivities', parts: { ...graph, diagonal: new Float32Array(n) } },
      root: { key: 'clusters', parts: { codes }, answers: { codes: { categories: ['start', 'a', 'b', 'c'] } } },
      diffmap: { key: 'X_diffmap', parts: { components: diffmap, evals } },
    },
  };
}
