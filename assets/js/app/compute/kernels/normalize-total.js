/**
 * @fileoverview The numbers of the method `normalize-total`: each cell's
 * size factor, as scanpy's `pp.normalize_total(key_added=…)` keeps it in
 * `obs`: the cell's total over the target every cell is normalized to.
 *
 * This module and what it imports are the method's code fingerprint (kind
 * `compute:normalize-total`): a change here makes every kept result of the
 * method again. Its words are `../methods/normalize-total.js`. What
 * `resolve`, `chain`, `elements` and `summary` answer is said in
 * `./neighbors.js`.
 *
 * - **The recipe** holds the target (`target_sum`, the Expression values
 *   target: 10,000 or a median of the cells' totals, the one setting the
 *   values shown and every method that normalizes share), and whether the
 *   highly expressed genes are left out of the totals, with the share that
 *   marks one (`max_fraction`).
 * - **The chain**: each cell's total over every gene of the matrix read
 *   (`numerics/programs/matrix-totals.js`, summed as scanpy sums it, never
 *   a stored column of totals); where highly expressed genes are left out,
 *   the genes over the share in some cell marked and each cell's total over
 *   the others (`highly-expressed.js`, two more traversals); then each
 *   total over the target (`size-factors.js`).
 * - **What it writes**: `obs['<key>']`, each cell's factor (float32).
 * - **The summary**: the cells, those whose total is 0 (a factor of 0), the
 *   genes left out where asked, and whether every value read was a count.
 *
 * @module app/compute/kernels/normalize-total
 */

import { exampleCounts } from '../../../numerics/pass/blocks.js';
import { HIGHLY_EXPRESSED } from '../../../numerics/programs/highly-expressed.js';
import { MATRIX_TOTALS } from '../../../numerics/programs/matrix-totals.js';
import { SIZE_FACTORS } from '../../../numerics/programs/size-factors.js';
import { estimatedOf, notCountsOf } from './counts.js';

/** The matrix read as a stream, in scope order. */
const MATRIX_STREAM = Object.freeze({ X: Object.freeze({ matrix: 'matrix', order: 'scopeRow' }) });

export const NORMALIZE_TOTAL_KERNEL = Object.freeze({
  programs: Object.freeze([MATRIX_TOTALS, HIGHLY_EXPRESSED, SIZE_FACTORS]),

  /**
   * @param {{exclude_highly_expressed: boolean, max_fraction: number}} params - The method's options
   * @param {{cells: number, target_sum: number, expression: {estimated: boolean}}} shape - The scope's cells, the Expression values
   *   target and the reader's facts of the matrix
   * @returns {{params: {values: string, target_sum: number, exclude_highly_expressed: boolean, max_fraction?: number}, seed: null, columns: {}}}
   */
  resolve(params, shape) {
    // The totals are of the matrix's values as stored: the target divides them, it normalizes no value.
    const said = { values: 'stored', target_sum: shape.target_sum, exclude_highly_expressed: params.exclude_highly_expressed };
    // The share marks genes only where they are left out: a recipe that keeps every gene holds none.
    if (params.exclude_highly_expressed) said.max_fraction = params.max_fraction;
    Object.assign(said, estimatedOf(shape.expression));
    return { params: said, seed: null, columns: {} };
  },

  /**
   * @param {{params: {target_sum: number, exclude_highly_expressed: boolean, max_fraction?: number}}} resolved
   */
  chain(resolved) {
    const { target_sum: targetSum, exclude_highly_expressed: exclude, max_fraction: maxFraction } = resolved.params;
    const steps = [];
    steps.push({ program: MATRIX_TOTALS, params: {}, inputLengths: { genes: 0 }, links: {}, streams: MATRIX_STREAM });
    if (exclude) steps.push({ program: HIGHLY_EXPRESSED, params: { maxFraction }, inputLengths: {}, links: { total: { step: 0, output: 'total' } }, streams: MATRIX_STREAM });
    const totals = exclude ? { step: 1, output: 'kept' } : { step: 0, output: 'total' };
    steps.push({ program: SIZE_FACTORS, params: { targetSum }, inputLengths: {}, links: { total: totals }, streams: {} });
    return {
      steps,
      takes: {},
      gives: { size_factor: { step: steps.length - 1, parts: { values: 'factor' } } },
    };
  },

  /**
   * @param {{arrays: Record<string, Record<string, any>>}} made
   */
  elements({ arrays }) {
    return { size_factor: { column: { kind: 'numbers', values: arrays.size_factor.values } } };
  },

  /**
   * @param {{resolved: {params: {exclude_highly_expressed: boolean, estimated?: true}}, summaries: Array<Record<string, number>>,
   *   filled: Record<string, Record<string, any>>}} made
   */
  summary({ resolved, summaries, filled }) {
    const totals = summaries[0];
    const factors = summaries[summaries.length - 1];
    return {
      cells: factors.cells,
      zero_cells: factors.zero,
      ...(resolved.params.exclude_highly_expressed ? { excluded_genes: summaries[1].excluded } : {}),
      counts: notCountsOf(totals, filled.matrix?.matrix, true, resolved.params.estimated) === null,
    };
  },

  examples: Object.freeze([
    {
      name: 'every gene, a cell of no counts',
      params: {},
      run: rng => exampleRun(exampleCounts(rng, { rows: 140, genes: 40, density: 0.3, dropRows: [17] }), 1e4),
    },
    {
      name: 'the highly expressed genes left out, a median target',
      params: { exclude_highly_expressed: true, max_fraction: 0.3 },
      run: rng => exampleRun(exampleCounts(rng, { rows: 120, genes: 30, density: 0.35, dropGenes: [4] }), 2471.5),
    },
  ]),
});

/** An example's shape on `matrix` with the Expression values target `target_sum`, beside its input. */
function exampleRun(matrix, target_sum) {
  return {
    shape: {
      cells: matrix.rows, target_sum, totals: { source: 'summed' },
      expression: { genes: matrix.genes, selected: matrix.genes, entries: matrix.byRows.indices.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
    },
    inputs: { matrix: { key: null, parts: { matrix } } },
  };
}
