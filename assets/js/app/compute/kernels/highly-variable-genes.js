/**
 * @fileoverview The numbers of the method `highly-variable-genes` ("Gene
 * selection"): the genes that vary most, in five flavours, from the matrix
 * read as a stream (`numerics/programs/hvg-pass.js`) and the flavour's
 * rule (`numerics/programs/hvg-select.js`), with each cell's total over
 * every gene first where the values are normalised by it
 * (`numerics/programs/matrix-totals.js`).
 *
 * Everything that decides a value a result of this method keeps is here or
 * in the programs it imports: this module and what it imports are the
 * method's code fingerprint (kind `compute:highly-variable-genes`). Its
 * words are `../methods/highly-variable-genes.js`.
 *
 * What each flavour reads, sums, writes and ranks by is its row of
 * `numerics/programs/hvg-flavors.js`; this module reads the rows and names
 * no flavour.
 *
 * - `resolve(params, shape)`: the flavour (`flavorOf`: Automatic is the
 *   binomial deviance on counts, else seurat, which also selects by
 *   cut-offs), the values it reads (counts as they are for a flavour that
 *   models them; normalised to the target, or log-normalised, for one that
 *   does not; values that are not counts, read back through `expm1` where
 *   the row says so and they are not known not to be log1p, else as
 *   stored), the target and the cells' totals source of normalised values,
 *   the base of the log1p read back, that a model of each cell's total
 *   reads it over the genes kept (`totals`), the options the flavour reads
 *   (the others are dropped).
 * - `chain(resolved, shape)`: a `matrix-totals` step where normalised counts
 *   have no stored total, then `hvg-pass` over every gene, then
 *   `hvg-select`. Least cells of a gene (`min_cells`) reaches both: the
 *   genes in fewer cells are left out, and the others modelled, fitted,
 *   binned and ranked among themselves.
 * - `elements`: `highly_variable` and the flavour's statistics under
 *   scanpy's names, and the record scanpy writes (`uns['hvg']`).
 * - `summary`: the genes, the candidates, the genes selected and asked, the
 *   ties at the cut, the cells, the batches used and left out (a batch of
 *   fewer than two cells: a scope of one cell is one such batch), whether
 *   the values were counts, the values left out because they are not finite
 *   (of values read as no counts), of values read back through `expm1` how
 *   many are below 0 (which the log1p of a count never is), and what the
 *   flavour's row adds.
 * - `ended`: a matrix read as counts that held a value that is not one.
 *
 * @module app/compute/kernels/highly-variable-genes
 */

import { exampleCounts } from '../../../numerics/pass/blocks.js';
import { MATRIX_TOTALS } from '../../../numerics/programs/matrix-totals.js';
import { HVG_PASS } from '../../../numerics/programs/hvg-pass.js';
import { HVG_SELECT, SELECT_COLUMNS } from '../../../numerics/programs/hvg-select.js';
import { CUTOFF_OPTIONS, USUAL_GENES, flavorOf, flavorRow } from '../../../numerics/programs/hvg-flavors.js';
import { totalsMade, totalsRecipe, totalsStep } from './cell-totals.js';
import { targetSumOf } from './facts/cell-totals.js';
import { estimatedOf, notCountsOf } from './counts.js';
import { KernelRefusal } from '../../../numerics/refusal.js';

/** The batches a recipe reads: its batch field's categories (the plan reads them before it sizes a run), else one. */
const batchesOf = (resolved, shape) => (resolved.params.batch_key === null ? 1 : Math.max(1, shape.labelings.batches.categories));

/** Whether a recipe reads its values as counts: a flavour that models them, or one that normalises them. */
const readsCounts = params => flavorRow(params.flavor).needsCounts || targetSumOf(params) !== undefined;

/** The values the pass reads for a recipe (`hvg-pass.js` `values`). */
function valuesOf(params) {
  const row = flavorRow(params.flavor);
  if (row.needsCounts) return 'raw';
  if (targetSumOf(params) !== undefined) return /** @type {string} */ (row.normalised);
  return params.log_base !== undefined ? 'expm1' : 'stored';
}

/** What a flavour's summary answers beyond every flavour's numbers, from the pass's and the selection's summaries. */
const FLAVOR_SUMMARY = Object.freeze({
  clipped: (pass, select) => pass.clippedGenes,
  merged_bins: (pass, select) => select.merged,
  distinct_totals: (pass, select) => pass.distinctMost,
});

export const HIGHLY_VARIABLE_GENES_KERNEL = Object.freeze({
  programs: Object.freeze([MATRIX_TOTALS, HVG_PASS, HVG_SELECT]),

  /**
   * @param {Object} params - The method's options
   * @param {{cells: number, target_sum: number, totals: {source: string, key?: string}, log1p?: {base: number|null}|false|null,
   *   expression: {genes: number, holdsCounts: boolean|null}}} shape - The scope's cells, the target and the cells'
   *   totals source of the Expression values, how the matrix's values are written (log1p in a base; false: not log1p;
   *   null: not known), the reader's facts of the matrix
   * @returns {{params: Object, seed: null, columns: {}}}
   */
  resolve(params, shape) {
    const { holdsCounts } = shape.expression;
    const flavor = flavorOf(params.flavor, { holdsCounts, nTop: params.n_top_genes });
    const row = flavorRow(flavor);
    if (row.needsCounts && holdsCounts === false) throw new KernelRefusal('needs-counts', { flavor });
    // Left blank, a flavour that selects by cut-offs does (scanpy's None); a flavour that only ranks takes the usual number.
    const nTop = params.n_top_genes === null && !row.cutoffs ? USUAL_GENES : params.n_top_genes;
    // What every flavour reads, then what its row reads.
    const said = { flavor, n_top_genes: nTop, min_cells: params.min_cells, batch_key: params.batch_key };
    for (const key of row.options) said[key] = params[key];
    if (nTop === null) for (const key of CUTOFF_OPTIONS) said[key] = params[key];
    if (row.needsCounts) {
      // A model of each cell's total reads it over the genes Least cells keeps, which the pass finds and sums.
      if (row.modelsTotals) said.totals = { source: 'kept' };
    } else if (holdsCounts === true) {
      // Normalised to the Expression values target, by the cells' totals its one rule finds.
      Object.assign(said, totalsRecipe(shape));
    } else if (row.log1pBack && shape.log1p !== false) {
      // Read at counts' scale: scanpy takes any matrix for log1p values, natural ones unless the file records a base.
      // Values known not to be log1p are on that scale as stored, and their genes are those of the same values logged.
      said.log_base = shape.log1p?.base ?? null;
    }
    if (readsCounts(said)) Object.assign(said, estimatedOf(shape.expression));
    return { params: said, seed: null, columns: {} };
  },

  /**
   * @param {{params: Object}} resolved
   * @param {{cells: number, labelings: {batches: {categories: number}|null}}} shape
   */
  chain(resolved, shape) {
    const { params } = resolved;
    const { flavor } = params;
    const n = shape.cells;
    const B = batchesOf(resolved, shape);
    const batched = params.batch_key !== null;
    const summed = totalsMade(params.totals);
    const steps = [];
    if (summed) steps.push(totalsStep(params.totals));
    const pass = steps.length;
    const passParams = {
      flavor, values: valuesOf(params), batches: B, targetSum: targetSumOf(params) ?? null, logBase: params.log_base ?? null,
      minCells: params.min_cells, span: params.span ?? null, theta: params.theta ?? null, clip: params.clip ?? null, estimated: params.estimated === true,
    };
    const stored = params.totals?.source === 'stored';
    steps.push({
      program: HVG_PASS,
      params: passParams,
      inputLengths: { ...(summed ? {} : { totals: stored ? n : 0 }), batchOf: batched ? n : 0 },
      links: summed ? { totals: { step: 0, output: 'total' } } : {},
      streams: { X: { matrix: 'matrix', order: 'scopeRow' } },
    });
    const select = steps.length;
    const selectParams = {
      flavor, batches: B, batched, nTop: params.n_top_genes ?? 0, minCells: params.min_cells, nBins: params.n_bins ?? null,
      minMean: params.min_mean ?? null, maxMean: params.max_mean ?? null, minDisp: params.min_disp ?? null, maxDisp: params.max_disp ?? null,
    };
    const link = output => ({ step: pass, output });
    steps.push({
      program: HVG_SELECT,
      params: selectParams,
      inputLengths: {},
      links: { moments: link('moments'), global: link('global'), batchStat: link('batchStat'), cells: link('cells') },
    });
    return {
      steps,
      takes: {
        ...(stored ? { matrix: { step: pass, parts: { totals: 'totals' }, optional: {} } } : {}),
        // With no batch field the fill hands over no cell (every cell is one batch).
        batches: { step: pass, parts: { codes: 'batchOf' }, optional: {} },
      },
      // The selection's positions too: a later step of the run that computes over the selected genes reads them.
      gives: { highly_variable: { step: select, parts: { ...SELECT_COLUMNS, positions: 'positions' } } },
    };
  },

  /**
   * The most genes the selection marks: the genes asked, or every gene of the axis read when cut-offs choose them.
   *
   * @param {{params: Object}} resolved
   * @param {{expression?: {genes: number}}} shape
   */
  marked(resolved, shape) {
    const genes = shape.expression.genes;
    return { highly_variable: resolved.params.n_top_genes === null ? genes : Math.min(resolved.params.n_top_genes, genes) };
  },

  /** Whether they are nearly the genes that hold the most entries (`hvg-flavors.js` `fullest`). */
  marksFullest: resolved => flavorRow(resolved.params.flavor).fullest === true,

  /**
   * @param {{resolved: {params: Object}, inputs: Record<string, {key: string|null}>, arrays: Record<string, Record<string, any>>}} made
   */
  elements({ resolved, inputs, arrays }) {
    const { params } = resolved;
    const columns = arrays.highly_variable;
    const out = {};
    // Each output this recipe writes is the column of its role (a flavour's other columns hold no gene).
    for (const role of Object.keys(SELECT_COLUMNS)) {
      if (columns[role] === undefined || columns[role].length === 0) continue;
      out[role] = { column: { kind: role === 'highly_variable' || role === 'intersection' ? 'booleans' : 'numbers', values: columns[role] } };
    }
    const record = { flavor: params.flavor };
    // scanpy's Pearson residuals record the matrix they read: the bare layer name (the matrix's key), or adata.X.
    if (params.flavor === 'pearson_residuals') record.computed_on = inputs.matrix?.key ?? 'adata.X';
    out.record = { value: record };
    return out;
  },

  /**
   * @param {{resolved: {params: Object}, summaries: Array<Record<string, number>>, filled: Record<string, Record<string, any>>}} made
   */
  summary({ resolved, summaries, filled }) {
    const select = summaries[summaries.length - 1];
    const pass = summaries[summaries.length - 2];
    const { params } = resolved;
    // A run that reads the values as counts ends at a value that is not finite (`ended`); one that reads them as
    // stored leaves it out of its gene's numbers, and counts it.
    const out = {
      genes: select.genes,
      candidates: select.candidates,
      selected: select.selected,
      asked: select.asked,
      tied: select.tied,
      cells: pass.cells,
      counts: notCountsOf(pass, filled.matrix?.matrix, true, params.estimated) === null,
      non_finite: pass.nonFinite,
      batches: select.batches,
      batches_left_out: select.leftOut,
    };
    if (params.log_base !== undefined) out.negative = pass.negative;
    if (flavorRow(params.flavor).needsCounts && params.estimated === true) out.estimated = true;
    if (params.batch_key !== null) out.cells_no_batch = select.noBatch;
    for (const key of flavorRow(params.flavor).summary) out[key] = FLAVOR_SUMMARY[key](pass, select);
    return out;
  },

  /**
   * The values it read as counts that are not counts (`counts.js`), or null.
   *
   * @param {{resolved: {params: Object}, summaries: Array<Record<string, number>>, filled: Record<string, Record<string, any>>}} made
   */
  ended({ resolved, summaries, filled }) {
    // A pass that read its values as stored computes from them: a missing value is left out of its gene's numbers and
    // counted in the summary.
    return readsCounts(resolved.params) ? notCountsOf(summaries[totalsMade(resolved.params.totals) ? 1 : 0], filled.matrix?.matrix, true, resolved.params.estimated) : null;
  },

  examples: Object.freeze([
    {
      name: 'the binomial deviance, 20 genes',
      params: { n_top_genes: 20, min_cells: 0 },
      run: rng => exampleRun(exampleCounts(rng, { rows: 180, genes: 60, density: 0.3, dropGenes: [8] }), null),
    },
    {
      name: 'seurat_v3 in three batches, 15 genes in 3 cells or more',
      params: { flavor: 'seurat_v3', n_top_genes: 15, min_cells: 3, batch_key: 'sample' },
      run: rng => exampleRun(exampleCounts(rng, { rows: 210, genes: 50, density: 0.35 }), 3),
    },
    {
      name: 'seurat by its cut-offs, on counts normalised to the target',
      params: { flavor: 'seurat', n_top_genes: null, max_mean: 20, min_cells: 0, n_bins: 10 },
      run: rng => exampleRun(exampleCounts(rng, { rows: 150, genes: 40, density: 0.4, dropRows: [3] }), null),
    },
  ]),
});

/**
 * An example's shape and inputs on `matrix`, its cells in `batches` batches
 * by turns (null: every cell one batch).
 *
 * @param {import('../../../numerics/pass/blocks.js').InMemoryMatrix} matrix
 * @param {number|null} batches
 */
function exampleRun(matrix, batches) {
  const categories = batches === null ? [] : Array.from({ length: batches }, (_, batch) => `b${batch}`);
  return {
    shape: {
      cells: matrix.rows, target_sum: 1e4, totals: { source: 'summed' }, log1p: null, labelings: { batches: batches === null ? null : { categories: batches } },
      expression: { genes: matrix.genes, selected: matrix.genes, entries: matrix.byRows.indices.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' },
    },
    inputs: {
      matrix: { key: null, slot: 'X', parts: { matrix } },
      batches: batches === null
        ? { key: null, parts: { codes: new Int32Array(0) } }
        : { key: 'sample', parts: { codes: Int32Array.from({ length: matrix.rows }, (_, cell) => cell % batches) }, answers: { codes: { categories } } },
    },
  };
}
