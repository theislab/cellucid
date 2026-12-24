/**
 * @fileoverview What the program `../programs/qc-flags.js` and the page's
 * start both read: the start holds it without the program.
 *
 * @module numerics/facts/qc-flags
 */

/**
 * The buffer each metric's values are in, by the metric's name, in the order
 * the thresholds hold them: the three of `outlier` (inputs), then the
 * mitochondrial one (`logit`, made here).
 */
export const QC_FLAG_METRIC_BUFFERS = Object.freeze({
  log1p_total_counts: 'logTotal',
  log1p_n_genes_by_counts: 'logGenes',
  pct_counts_in_top_20_genes: 'top20',
  logit_mt_fraction: 'logit',
});

/** The metrics in the order the thresholds hold them. */
export const QC_FLAG_METRICS = Object.freeze(Object.keys(QC_FLAG_METRIC_BUFFERS));
