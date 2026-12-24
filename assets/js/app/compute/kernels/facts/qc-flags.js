/**
 * @fileoverview What the kernel `../qc-flags.js` and the method's form and
 * words both read of a recipe. It imports no program, so the page's start
 * holds it without the engine; it is this method's alone, so a change of it
 * makes no other method's kept results again.
 *
 * @module app/compute/kernels/facts/qc-flags
 */

import { QC_FLAG_METRICS, QC_FLAG_METRIC_BUFFERS } from '../../../../numerics/facts/qc-flags.js';

/** The roles of a QC metrics result the three metrics are read from, as the program's inputs take them. */
export const METRIC_INPUTS = Object.freeze({
  total_counts: 'total',
  log1p_total_counts: 'logTotal',
  log1p_n_genes_by_counts: 'logGenes',
  'pct_counts_in_top.20': 'top20',
});

/**
 * The role of a QC metrics result each metric of the thresholds record is
 * the values of, by the metric's name: the metrics read as stored. The logit
 * of the mitochondrial share is computed by the program and is of no role.
 */
export const THRESHOLD_ROLES = Object.freeze(Object.fromEntries(QC_FLAG_METRICS.flatMap(metric => {
  const role = Object.keys(METRIC_INPUTS).find(each => METRIC_INPUTS[each] === QC_FLAG_METRIC_BUFFERS[metric]);
  return role === undefined ? [] : [[metric, role]];
})));

/** The roles the mitochondrial flag reads besides. */
export const MT_INPUTS = Object.freeze({ 'total_counts_qc.mt': 'totalMt', 'pct_counts_qc.mt': 'pctMt' });

/** Whether a recipe flags the mitochondrial fraction. */
export const flagsMitochondria = params => params.mt_nmads !== null && params.mt_nmads !== undefined;

/**
 * The roles of a QC metrics result a run reads: the three metrics and the
 * total, and the mitochondrial counts and share when it flags them.
 *
 * @param {{mt_nmads: number|null}} params
 * @returns {{required: string[], optional: string[]}}
 */
export function metricsRead(params) {
  return { required: [...Object.keys(METRIC_INPUTS), ...(flagsMitochondria(params) ? Object.keys(MT_INPUTS) : [])], optional: [] };
}
