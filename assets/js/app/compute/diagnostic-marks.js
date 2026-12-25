/**
 * @fileoverview What is known of a computed result's diagnostics before one
 * is drawn: which a result draws, what one mark of each plot stands for, and
 * what its files are called. The agents' data guard and Compute's actions read
 * it as the page starts; what draws them (`diagnostics.js`, with the analyses'
 * operations) is loaded once the first view stands.
 *
 * @module app/compute/diagnostic-marks
 */

/**
 * What one mark of each diagnostic's plot stands for, by the diagnostic's id
 * (`marks`, as a plot type says it, `analysis/plots/plot-picture.js`):
 * `'cells'` when the plot holds a value of each cell (a point a cell, a
 * histogram or a box of the cells' values) or a count of the cells in bins
 * of their values small enough to hold one cell (a bin of the cells' places,
 * whose edges are their extremes), `'groups'` when every mark is a summary
 * (a gene, a component, a group, an iteration, a neighbourhood). `rows:
 * 'cells'` where its table is a row a mark of such a plot (a bin of the
 * cells' places), not a summary of groups. The agents' data guard reads
 * both; the drift test holds `marks` to what the builder draws.
 *
 * @type {Readonly<Record<string, {marks: 'cells'|'groups', rows?: 'cells'}>>}
 */
export const DIAGNOSTIC_MARKS = Object.freeze({
  distributions: { marks: 'cells' },
  'counts-genes': { marks: 'cells' },
  'counts-genes-mt': { marks: 'cells' },
  thresholds: { marks: 'cells' },
  dispersions: { marks: 'groups' },
  variances: { marks: 'groups' },
  residuals: { marks: 'groups' },
  deviance: { marks: 'groups' },
  variance: { marks: 'groups' },
  eigenvalues: { marks: 'groups' },
  'by-iteration': { marks: 'groups' },
  'by-group': { marks: 'cells' },
  'before-after': { marks: 'cells' },
  'moved-by-batch': { marks: 'groups' },
  'cells-by-hashtag': { marks: 'groups' },
  connectivity: { marks: 'groups' },
  fates: { marks: 'groups' },
  trends: { marks: 'groups' },
  'phase-portrait': { marks: 'cells' },
  ladder: { marks: 'groups' },
  programs: { marks: 'groups' },
  dendrogram: { marks: 'groups' },
  'type-pairs': { marks: 'groups' },
  'type-changes': { marks: 'groups' },
  'type-curves': { marks: 'groups' },
  'gene-ranking': { marks: 'groups' },
  'niche-composition': { marks: 'groups' },
  'score-distribution': { marks: 'cells' },
  neighborhoods: { marks: 'groups' },
  confidence: { marks: 'cells' },
  'voted-confidence': { marks: 'cells' },
  clusters: { marks: 'groups' },
  reasons: { marks: 'groups' },
  'ambient-genes': { marks: 'groups' },
  'perturbation-strength': { marks: 'groups' },
  'perturbed-cells': { marks: 'groups' },
  placement: { marks: 'cells', rows: 'cells' },
});

/**
 * The diagnostics a result of `method` with these params draws (those whose `when` holds).
 *
 * @param {{diagnostics: ReadonlyArray<import('./diagnostics.js').DiagnosticEntry>}} method
 * @param {Object} params - The recipe's
 * @returns {import('./diagnostics.js').DiagnosticEntry[]}
 */
export function diagnosticsOf(method, params) {
  return method.diagnostics.filter(diagnostic => diagnostic.when === null || diagnostic.when(params) === true);
}

/**
 * The name a result's diagnostic's files are written under (its PNG, SVG, PDF and
 * CSV, from its Computed details or an agent's export), without extension:
 * the result's name and the diagnostic's id, safe as a file name.
 * @param {string} result - The result's name (`results.js` `resultName`)
 * @param {string} id - The diagnostic's id
 */
export const diagnosticFileName = (result, id) => `${result.replace(/[^A-Za-z0-9._-]+/g, '_')}_${id}`;
