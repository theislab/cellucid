/**
 * @fileoverview The numbers of the method `score-genes`: each cell's score
 * for a gene list, from the matrix read as a stream
 * (`numerics/programs/gene-score.js`), as scanpy's `tl.score_genes` (the
 * module score: the list's mean less that of control genes drawn from the
 * same expression bins) or as the Gene signature analysis's other flavours
 * (the mean, the median or the mean z-score of the list's genes, UCell's
 * rank score), with each cell's total first where the values are normalised
 * by totals summed over the matrix (`numerics/programs/matrix-totals.js`).
 * What the two score kernels say alike is `./scores.js`.
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:score-genes`): a change here makes every kept result of the
 * method again. Its words are in `../methods/score-genes.js`. What
 * `resolve`, `chain`, `elements` and `summary` answer is said in
 * `./neighbors.js`.
 *
 * - **The recipe** holds the list as found (`gene_list`: `{name, genes}`,
 *   the genes the matrix holds in the list's order), the genes it named
 *   that the matrix does not (`gene_list_missing`), the flavour, the values
 *   read, and each flavour's own parameters (the module score's control
 *   size and bins, its seed; UCell's rank cutoff). A list of which the
 *   matrix holds no gene is refused, and a UCell cutoff that leaves the
 *   list no room under it.
 * - **What it writes**: `obs['<score_name>']`, each cell's score (float32;
 *   NaN where a cell has no finite value of a gene it is scored by), and
 *   `uns['<score_name>']`, its record: the parameters, the genes scored, the
 *   control genes (module), the genes missing and those left out as
 *   constant (mean z-score), by name.
 *
 * @module app/compute/kernels/score-genes
 */

import { exampleCounts } from '../../../numerics/pass/blocks.js';
import { GENE_SCORE } from '../../../numerics/programs/gene-score.js';
import { MATRIX_TOTALS } from '../../../numerics/programs/matrix-totals.js';
import { KernelRefusal } from '../../../numerics/refusal.js';
import { ucellRankFits } from '../../../numerics/scores/ucell.js';
import {
  STORED, TOTALS_STEP, heldEntriesOf, listPart, listRecipe, listRecord, missingKey, recordParams, scoreStep, scoreValues, storedTotals, summedTotals,
} from './scores.js';

/** The option that names the list, and the input that reads it. */
const LIST_OPTION = 'gene_list';
const LIST_ROLE = 'genes';

/** The params of a recipe that are the flavour's own, by flavour. */
const FLAVOR_PARAMS = Object.freeze({
  module: Object.freeze(['ctrl_size', 'n_bins']),
  mean: Object.freeze([]),
  median: Object.freeze([]),
  mean_z: Object.freeze([]),
  ucell: Object.freeze(['max_rank']),
});

export const SCORE_GENES_KERNEL = Object.freeze({
  programs: Object.freeze([MATRIX_TOTALS, GENE_SCORE]),

  /**
   * @param {{gene_list: {name: string, genes: string[]}|null, flavor: string, ctrl_size: number, n_bins: number,
   *   max_rank: number, values: string, random_state: number}} params - The method's options
   * @param {{cells: number, expression: {genes: number, entries: number, holdsCounts: boolean|null}, transform?: {normalize: boolean, log1p: boolean},
   *   target_sum?: number, totals?: {source: string, key?: string}, geneLists?: Record<string, {genes: string[], missing: string[], entries: number}>}} shape -
   *   The scope's cells, the reader's facts of the matrix, the switches and target of Expression values with where the
   *   cells' totals come from, and the list as the plan placed it
   * @returns {{params: Object, seed: number|null, columns: {}}}
   */
  resolve(params, shape) {
    const { list, missing } = listRecipe(params, LIST_OPTION, shape.geneLists?.[LIST_ROLE]);
    if (list === null || list.genes.length === 0) {
      throw new KernelRefusal('no-genes', { set: list?.name ?? null, asked: (params[LIST_OPTION]?.genes.length ?? 0) });
    }
    const { flavor } = params;
    // UCell's rank cutoff (at most the matrix's genes) must leave the list room under it: refused before a run, as its
    // program refuses it.
    const rankCap = Math.min(params.max_rank, shape.expression.genes);
    if (flavor === 'ucell' && !ucellRankFits(rankCap, list.genes.length)) throw new KernelRefusal('max-rank', { maxRank: rankCap, genes: list.genes.length });
    // UCell ranks a cell's values, which no transform reorders.
    const values = flavor === 'ucell' ? { values: STORED } : scoreValues(params.values, shape);
    const said = { [LIST_OPTION]: list, [missingKey(LIST_OPTION)]: missing, flavor, ...values };
    for (const key of FLAVOR_PARAMS[flavor]) said[key] = params[key];
    // Only the module score draws: its seed is the recipe's.
    return { params: said, seed: flavor === 'module' ? params.random_state : null, columns: {} };
  },

  /**
   * @param {{params: Object, seed: number|null}} resolved
   * @param {{cells: number, expression: {entries: number}, geneLists?: Record<string, {entries: number, of?: number}>}} shape
   */
  chain(resolved, shape) {
    const { params } = resolved;
    const steps = [];
    if (summedTotals(params)) steps.push(TOTALS_STEP);
    const at = steps.length;
    const list = { role: LIST_ROLE, genes: params[LIST_OPTION].genes.length, entries: heldEntriesOf(shape, LIST_ROLE) };
    steps.push(scoreStep(params, {
      flavor: params.flavor, ctrlSize: params.ctrl_size, nBins: params.n_bins, seed: resolved.seed ?? 0, maxRank: params.max_rank,
    }, list, { cells: shape.cells, totals: at === 0 ? null : { step: 0, output: 'total' } }));
    return {
      steps,
      takes: {
        [LIST_ROLE]: { step: at, parts: { [listPart(params.flavor)]: 'setGenes' }, optional: {} },
        // A stored total is read from the cells' obs field the recipe names, beside the matrix.
        ...(storedTotals(params) ? { matrix: { step: at, parts: { totals: 'totals' }, optional: {} } } : {}),
      },
      gives: { score: { step: at, parts: { values: 'score' } } },
      reads: { controls: { step: at, output: 'controls' }, constant: { step: at, output: 'constant' } },
    };
  },

  /**
   * The score, and the record of what it scored by: its genes by name, the controls named by the gene names its list's
   * fill answered.
   *
   * @param {{resolved: {params: Object, seed: number|null}, arrays: Record<string, Record<string, any>>, read: Record<string, any>,
   *   filled: Record<string, Record<string, any>>}} made
   */
  elements({ resolved, arrays, read, filled }) {
    return {
      score: { column: { kind: 'numbers', values: arrays.score.values } },
      record: {
        value: {
          params: recordParams(resolved.params, resolved.seed),
          ...listRecord(resolved.params[LIST_OPTION], resolved.params[missingKey(LIST_OPTION)], { controls: read.controls, constant: read.constant },
            filled[LIST_ROLE]?.listed?.names ?? null),
        },
      },
    };
  },

  /**
   * @param {{resolved: {params: Object}, summaries: Array<Record<string, number>>}} made
   */
  summary({ resolved, summaries }) {
    const score = summaries[summaries.length - 1];
    const { flavor } = resolved.params;
    return {
      cells: score.cells,
      genes: score.genes,
      missing: resolved.params[missingKey(LIST_OPTION)].length,
      ...(flavor === 'module' ? { controls: score.controls } : {}),
      ...(flavor === 'mean_z' ? { constant: score.constant } : {}),
      unscored: score.unscored,
    };
  },

  examples: Object.freeze([
    {
      name: 'a module score of a list out of var order, a gene missing, log-normalised by totals summed from the matrix',
      params: { gene_list: exampleList([17, 3, 25, 8], ['NOPE1']), flavor: 'module', ctrl_size: 3, n_bins: 4, random_state: 7, values: 'normalized_log1p' },
      run: rng => exampleRun(rng, { rows: 150, genes: 32, density: 0.3, list: [17, 3, 25, 8], missing: ['NOPE1'] }),
    },
    {
      name: 'the mean of a list read alone, as stored',
      params: { gene_list: exampleList([9, 2, 14, 0]), flavor: 'mean', values: 'stored' },
      run: rng => exampleRun(rng, { rows: 90, genes: 20, density: 0.4, list: [9, 2, 14, 0] }),
    },
    {
      name: 'the median of a list read alone, normalised by stored totals',
      params: { gene_list: exampleList([12, 5, 1]), flavor: 'median', values: 'normalized' },
      run: rng => exampleRun(rng, { rows: 80, genes: 16, density: 0.5, list: [12, 5, 1], totals: true }),
    },
    {
      name: 'the mean z-score of a list with a gene no cell holds',
      params: { gene_list: exampleList([13, 4, 7]), flavor: 'mean_z', values: 'log1p' },
      run: rng => exampleRun(rng, { rows: 100, genes: 18, density: 0.35, list: [13, 4, 7], dropGenes: [7] }),
    },
    {
      name: 'UCell of a list among every gene, its values read as stored',
      params: { gene_list: exampleList([11, 2, 6]), flavor: 'ucell', max_rank: 9, values: 'normalized_log1p' },
      run: rng => exampleRun(rng, { rows: 70, genes: 14, density: 0.45, list: [11, 2, 6] }),
    },
  ]),
});

/** An example's gene names: `G<var position>`. */
function exampleName(gene) {
  return `G${gene}`;
}

/** An example's list: its genes by var position, in its order, and names the matrix does not hold after them. */
function exampleList(list, missing = []) {
  return { name: 'Example genes', genes: [...list.map(exampleName), ...missing] };
}

/**
 * An example's shape and inputs: a matrix of counts, a list of genes by var
 * position (in its order, `exampleList`), with names the matrix does not
 * hold, and the cells' stored totals where asked. The list's input hands
 * its `positions` (ascending: a stream of the list's genes alone), its
 * `order` and its `listed`, and answers the axis's names beside `listed`.
 *
 * @param {{unit: () => number, below: (n: number) => number}} rng
 * @param {{rows: number, genes: number, density: number, list: number[], missing?: string[], totals?: boolean, dropGenes?: number[]}} of
 */
function exampleRun(rng, { rows, genes, density, list, missing = [], totals = false, dropGenes = [] }) {
  const matrix = exampleCounts(rng, { rows, genes, density, dropGenes });
  const names = Array.from({ length: genes }, (_, gene) => exampleName(gene));
  const positions = Int32Array.from(list).sort();
  const order = Int32Array.from(list, gene => positions.indexOf(gene));
  const stored = Float64Array.from({ length: rows }, (_, row) => 1 + matrix.byRows.indptr[row + 1] - matrix.byRows.indptr[row]);
  let entries = 0;
  for (let e = 0; e < matrix.byRows.indices.length; e++) if (list.includes(matrix.byRows.indices[e])) entries++;
  return {
    shape: {
      cells: rows, target_sum: 1e4, totals: totals ? { source: 'stored', key: 'total_counts' } : { source: 'summed' }, transform: { normalize: true, log1p: true },
      expression: { genes, selected: genes, entries: matrix.byRows.indices.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
      geneLists: { [LIST_ROLE]: { genes: list.map(gene => names[gene]), missing, entries } },
    },
    inputs: {
      matrix: { key: null, parts: totals ? { matrix, totals: stored } : { matrix } },
      [LIST_ROLE]: {
        key: null, parts: { positions, order, listed: Int32Array.from(list) }, answers: { listed: { names } },
      },
    },
  };
}
