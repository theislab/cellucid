/**
 * @fileoverview The numbers of the method `qc-metrics`: each cell's and
 * each gene's quality numbers, as scanpy's `pp.calculate_qc_metrics`
 * defines them, in one read of the matrix
 * (`numerics/programs/qc-pass.js`).
 *
 * Everything that decides a value a result of this method keeps is here or
 * in the program it imports: this module and what it imports are the
 * method's code fingerprint (kind `compute:qc-metrics`). Its words are
 * `../methods/qc-metrics.js`.
 *
 * - `resolve(params, shape)`: the gene families and the shares asked, each
 *   in the order of its choices (the order they are given in changes no
 *   result).
 * - `chain(resolved, shape)`: one step of `qc-pass` over every gene of the
 *   matrix, the families' bits a gene from the `families` input.
 * - `elements`: every column the recipe writes, on the cells and on the
 *   genes. Everything is given under the output `total_counts`, by role:
 *   a later step of the run (QC flags) reads the columns it needs where
 *   they lie.
 * - `summary`: the cells and genes read, the medians of the totals and of
 *   the genes, the cells with no count, the genes of each family asked,
 *   whether every value was a count, and the values left out.
 *
 * @module app/compute/kernels/qc-metrics
 */

import { exampleCounts } from '../../../numerics/pass/blocks.js';
import { QC_PASS } from '../../../numerics/programs/qc-pass.js';

/** The gene families a QC can count, by scanpy's names, in the order of the method's choices. */
export const QC_FAMILIES = Object.freeze(['mt', 'ribo', 'hb']);

/** The shares of the largest values a QC can write, in the order of the method's choices. */
export const PERCENT_TOPS = Object.freeze(['20', '50', '100', '200', '500']);

/** Each output read from the program as one column of it, by role (the roles written for each value aside). */
const COLUMNS = Object.freeze({
  total_counts: 'totalCounts',
  log1p_total_counts: 'logTotalCounts',
  n_genes_by_counts: 'genesByCounts',
  log1p_n_genes_by_counts: 'logGenesByCounts',
  n_cells_by_counts: 'cellsByCounts',
  mean_counts: 'meanCounts',
  log1p_mean_counts: 'logMeanCounts',
  pct_dropout_by_counts: 'pctDropout',
  var_total_counts: 'geneTotal',
  var_log1p_total_counts: 'logGeneTotal',
});

/** The program's column of each role a recipe writes, the roles written for each value with that value. */
function columnsOf(params) {
  const out = { ...COLUMNS };
  params.percent_top.forEach((top, at) => { out[`pct_counts_in_top.${top}`] = `pctTop${at}`; });
  params.qc_vars.forEach((family, at) => {
    out[`total_counts_qc.${family}`] = `familyTotal${at}`;
    out[`log1p_total_counts_qc.${family}`] = `logFamilyTotal${at}`;
    out[`pct_counts_qc.${family}`] = `pctFamily${at}`;
  });
  return out;
}

export const QC_METRICS_KERNEL = Object.freeze({
  programs: Object.freeze([QC_PASS]),

  /**
   * @param {{qc_vars: string[], percent_top: string[]}} params - The method's options
   * @param {{cells: number}} shape - The scope's cells
   * @returns {{params: {qc_vars: string[], percent_top: string[]}, seed: null, columns: {}}}
   */
  resolve(params, shape) {
    return {
      params: {
        qc_vars: QC_FAMILIES.filter(family => params.qc_vars.includes(family)),
        percent_top: PERCENT_TOPS.filter(top => params.percent_top.includes(top)),
      },
      seed: null,
      columns: {},
    };
  },

  /**
   * @param {{params: {qc_vars: string[], percent_top: string[]}}} resolved
   * @param {{expression: {genes: number}}} shape
   */
  chain(resolved, shape) {
    const families = resolved.params.qc_vars.length;
    return {
      steps: [{
        program: QC_PASS,
        params: { tops: resolved.params.percent_top.map(Number), families },
        inputLengths: { families: families > 0 ? shape.expression.genes : 0 },
        links: {},
        streams: { X: { matrix: 'matrix', order: 'scopeRow' } },
      }],
      // With no family asked the gene names are not read: the input holds no gene.
      takes: families > 0 ? { families: { step: 0, parts: { bits: 'families' }, optional: {} } } : {},
      gives: { total_counts: { step: 0, parts: columnsOf(resolved.params) } },
    };
  },

  /**
   * @param {{resolved: {params: Object}, arrays: Record<string, Record<string, any>>}} made
   */
  elements({ resolved, arrays }) {
    const out = {};
    for (const role of Object.keys(columnsOf(resolved.params))) out[role] = { column: { kind: 'numbers', values: arrays.total_counts[role] } };
    return out;
  },

  /**
   * @param {{resolved: {params: Object}, summaries: Array<Record<string, number>>, filled: Record<string, Record<string, any>>}} made
   */
  summary({ resolved, summaries, filled }) {
    const [pass] = summaries;
    const rounded = filled.matrix?.matrix?.rounded ?? 0;
    const out = {
      cells: pass.cells,
      genes: pass.genes,
      median_total: pass.medianTotal,
      median_genes: pass.medianGenes,
      zero_cells: pass.zeroCells,
      counts: pass.nonFinite + pass.negative + pass.nonInteger + rounded === 0,
      non_finite: pass.nonFinite,
    };
    resolved.params.qc_vars.forEach((family, at) => { out[`${family}_genes`] = pass[`familyGenes${at}`]; });
    return out;
  },

  examples: Object.freeze([
    {
      name: 'two gene families and the top 20, a cell of no count',
      params: { qc_vars: ['mt', 'ribo'] },
      run: rng => {
        const matrix = exampleCounts(rng, { rows: 160, genes: 48, density: 0.3, dropRows: [11] });
        // Family k is bit k of a gene: every tenth gene mitochondrial, every seventh from the fourth ribosomal.
        const bits = Uint8Array.from({ length: matrix.genes }, (_, gene) => (gene % 10 === 0 ? 1 : 0) | (gene % 7 === 3 ? 2 : 0));
        return exampleRun(matrix, 2, { matrix: { key: null, parts: { matrix } }, families: { key: null, parts: { bits } } });
      },
    },
    {
      name: 'no family, the top 20 and 50',
      params: { qc_vars: [], percent_top: ['20', '50'] },
      run: rng => {
        const matrix = exampleCounts(rng, { rows: 130, genes: 60, density: 0.4, dropGenes: [5] });
        return exampleRun(matrix, 0, { matrix: { key: null, parts: { matrix } }, families: { key: null, parts: {} } });
      },
    },
  ]),
});

/** An example's shape on `matrix` with `families` gene families asked, beside its `inputs`. */
function exampleRun(matrix, families, inputs) {
  return {
    shape: { cells: matrix.rows, families, expression: { genes: matrix.genes, selected: matrix.genes, entries: matrix.byRows.indices.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' } },
    inputs,
  };
}
