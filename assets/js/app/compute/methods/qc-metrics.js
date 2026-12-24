/**
 * @fileoverview The method `qc-metrics`: each cell's and each gene's
 * quality numbers, as scanpy's `pp.calculate_qc_metrics`. Its words; its
 * numbers are `../kernels/qc-metrics.js`.
 *
 * @module app/compute/methods/qc-metrics
 */

import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { PLACES } from '../../../words/place-names.js';
import { GENE_FAMILIES, QC_FAMILY_KEYS } from '../../analysis/shared/gene-sets.js';
import { formatCount, formatCountOf } from '../../../utils/format-units.js';
import { cellsWords, defineMethod, matrixWords, pythonLiteral } from './define-method.js';
import { matrixCode } from './lines.js';
import { ESTIMATED_RECORDED, MATRIX_OPTION, nonFiniteSentence } from './shared.js';
import { PERCENT_TOPS, QC_FAMILIES } from '../kernels/facts/qc-metrics.js';

/** A family's name in a sentence ("mitochondrial"), by scanpy's key. */
const familyWords = family => GENE_FAMILIES[QC_FAMILY_KEYS[family]].label.toLowerCase();

/** scanpy's line of the var column a family is: the gene names (of the column `names`, or var_names) matched against Cellucid's pattern. */
const familyLine = (family, data, names) => `${data}.var[${pythonLiteral(family)}] = ${names === null ? `${data}.var_names` : `${data}.var[${pythonLiteral(names)}].astype(str)`}.str.contains(r"${GENE_FAMILIES[QC_FAMILY_KEYS[family]].pattern.source}")`;

export const QC_METRICS_METHOD = defineMethod({
  id: 'qc-metrics',
  version: 2,
  family: 'prepare',
  scanpy: 'pp.calculate_qc_metrics',
  title: 'QC metrics',
  does: 'each cell\'s and each gene\'s counts, genes and shares of gene families, as scanpy\'s calculate_qc_metrics',
  writes: 'obs total_counts, n_genes_by_counts, their log1p, pct_counts_in_top_20_genes, total_counts_mt and pct_counts_mt (and ribo, hb); var n_cells_by_counts, mean_counts, pct_dropout_by_counts, total_counts',
  tip: 'Counts each cell\'s total, its genes and the share its top genes and its mitochondrial, ribosomal and hemoglobin genes take, and each gene\'s cells and mean. These are the numbers poor cells stand out by: color by them, filter on them, or flag outliers with QC flags.',
  options: [
    {
      key: 'qc_vars', kind: 'flags', label: 'Gene families', default: [...QC_FAMILIES], scanpy: 'qc_vars',
      choices: QC_FAMILIES.map(family => ({ value: family, label: GENE_FAMILIES[QC_FAMILY_KEYS[family]].label })),
      help: 'The gene families whose share of each cell\'s counts it writes, found by the gene names the data mapping shows: mitochondrial (MT-), ribosomal (RPS, RPL) and hemoglobin (HB) genes, human or mouse.',
    },
    {
      key: 'percent_top', kind: 'flags', label: 'Top genes', default: ['20'], scanpy: 'percent_top',
      choices: PERCENT_TOPS.map(top => ({ value: top, label: top })),
      help: 'For each number N chosen, the share of each cell\'s counts its N largest genes hold. Single-cell Best Practices flags outliers by the top 20; a number above the genes is every gene, 100%.',
    },
    MATRIX_OPTION,
  ],
  inputs: [
    { role: 'matrix', kind: 'expression', option: 'matrix' },
    { role: 'families', kind: 'families', option: 'qc_vars' },
  ],
  outputs: [
    // Each cell's total of the matrix read: what a median target may be taken over.
    { role: 'total_counts', structure: 'obs.numbers', final: true, cellTotals: true },
    { role: 'log1p_total_counts', structure: 'obs.numbers', final: true },
    { role: 'n_genes_by_counts', structure: 'obs.counts', final: true },
    { role: 'log1p_n_genes_by_counts', structure: 'obs.numbers', final: true },
    { role: 'pct_counts_in_top', structure: 'obs.numbers', final: true, each: 'percent_top' },
    { role: 'total_counts_qc', structure: 'obs.numbers', final: true, each: 'qc_vars' },
    { role: 'log1p_total_counts_qc', structure: 'obs.numbers', final: true, each: 'qc_vars' },
    { role: 'pct_counts_qc', structure: 'obs.numbers', final: true, each: 'qc_vars' },
    { role: 'n_cells_by_counts', structure: 'var.numbers', final: true },
    { role: 'mean_counts', structure: 'var.numbers', final: true },
    { role: 'log1p_mean_counts', structure: 'var.numbers', final: true },
    { role: 'pct_dropout_by_counts', structure: 'var.numbers', final: true },
    { role: 'var_total_counts', structure: 'var.numbers', final: true },
    { role: 'var_log1p_total_counts', structure: 'var.numbers', final: true },
  ],
  name: {
    form: 'set',
    keys: {
      total_counts: 'total_counts',
      log1p_total_counts: 'log1p_total_counts',
      n_genes_by_counts: 'n_genes_by_counts',
      log1p_n_genes_by_counts: 'log1p_n_genes_by_counts',
      pct_counts_in_top: top => `pct_counts_in_top_${top}_genes`,
      total_counts_qc: family => `total_counts_${family}`,
      log1p_total_counts_qc: family => `log1p_total_counts_${family}`,
      pct_counts_qc: family => `pct_counts_${family}`,
      n_cells_by_counts: 'n_cells_by_counts',
      mean_counts: 'mean_counts',
      log1p_mean_counts: 'log1p_mean_counts',
      pct_dropout_by_counts: 'pct_dropout_by_counts',
      var_total_counts: 'total_counts',
      var_log1p_total_counts: 'log1p_total_counts',
    },
  },
  recorded: ESTIMATED_RECORDED,
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'genes', label: 'Genes', type: 'integer' },
    { key: 'median_total', label: 'Median total counts', type: 'number', unit: 'counts', cellValue: true },
    { key: 'median_genes', label: 'Median genes', type: 'number', cellValue: true },
    { key: 'zero_cells', label: 'Cells with no counts', type: 'integer' },
    ...QC_FAMILIES.map(family => ({
      key: `${family}_genes`, label: `${GENE_FAMILIES[QC_FAMILY_KEYS[family]].label} genes`, type: 'integer', when: params => params.qc_vars.includes(family),
    })),
    { key: 'counts', label: 'Read counts', type: 'boolean' },
    { key: 'non_finite', label: 'Values left out', type: 'integer' },
  ],
  notes: summary => [
    ...QC_FAMILIES.filter(family => summary[`${family}_genes`] === 0).map(family => `No gene name matches the ${familyWords(family)} pattern (${GENE_FAMILIES[QC_FAMILY_KEYS[family]].pattern.source}): its share is 0 in every cell. The gene names may be ids; choose the gene names in ${PLACES.dataMapping.name}.`),
    summary.counts === false ? 'The matrix holds values that are not counts: the totals and shares are of its values as stored.' : null,
    summary.zero_cells > 0 ? `${formatCountOf(summary.zero_cells, 'cell')} ${summary.zero_cells === 1 ? 'has' : 'have'} no counts: ${summary.zero_cells === 1 ? 'its' : 'their'} shares are no number.` : null,
    summary.non_finite > 0 ? nonFiniteSentence(summary.non_finite) : null,
  ].filter(sentence => sentence !== null),
  diagnostics: [
    { id: 'distributions', title: 'Counts and genes per cell', plot: 'histogram', reads: { elements: ['log1p_total_counts', 'log1p_n_genes_by_counts'] } },
    {
      id: 'counts-genes', title: 'Total counts against genes', plot: 'scatterplot', when: params => !params.qc_vars.includes('mt'),
      reads: { elements: ['total_counts', 'n_genes_by_counts'] }, axes: { x: 'total_counts', y: 'n_genes_by_counts' },
    },
    // Best Practices' look at quality: the same points colored by the mitochondrial share, where it was asked.
    {
      id: 'counts-genes-mt', title: 'Total counts against genes', plot: 'scatterplot', when: params => params.qc_vars.includes('mt'),
      reads: { elements: ['total_counts', 'n_genes_by_counts', 'pct_counts_qc.mt'] }, axes: { x: 'total_counts', y: 'n_genes_by_counts', color: 'pct_counts_qc.mt' },
    },
  ],
  describe: () => 'Computed QC metrics',
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    // The median is one cell's total (`cellValue`): said where the outcome holds it.
    const median = typeof outcome?.median_total === 'number' ? `, median ${formatCount(Math.round(outcome.median_total))} counts` : '';
    const made = typeof outcome?.cells === 'number' ? `: ${formatCountOf(outcome.cells, 'cell')}${median}` : '';
    return `Computed QC metrics${matrixWords(params.matrix, quote)}${cellsWords(params.cells, quote)}${made}`;
  },
  code: (params, read = {}) => {
    const { before, data, layer } = matrixCode(params, read);
    const names = read.families?.key ?? null;
    const args = [data, `qc_vars=${JSON.stringify(params.qc_vars)}`, `percent_top=[${params.percent_top.join(', ')}]`, 'log1p=True', 'inplace=True', ...layer];
    return [...before, ...params.qc_vars.map(family => familyLine(family, data, names)), `sc.pp.calculate_qc_metrics(${args.join(', ')})`].join('\n');
  },
  cite: [
    { text: 'McCarthy, D. J., Campbell, K. R., Lun, A. T. L. & Wills, Q. F. Scater: pre-processing, quality control, normalization and visualization of single-cell RNA-seq data in R. Bioinformatics 33, 1179-1186 (2017).', doi: '10.1093/bioinformatics/btw777' },
    { text: 'Heumos, L. et al. Best practices for single-cell analysis across modalities. Nat. Rev. Genet. 24, 550-572 (2023).', doi: '10.1038/s41576-023-00586-w' },
  ],
  differsFromReference: [
    'The gene families are Cellucid\'s patterns of the gene names (human and mouse; a ribosomal gene is any name that starts with RPS or RPL, as scanpy\'s tutorial and Seurat count them), not var columns a person writes first.',
    'A number of top genes above the genes is computed (100%), where scanpy raises.',
    'n_genes_by_counts and n_cells_by_counts are int32 and total_counts float32 on every matrix, where scanpy follows the matrix\'s type.',
    'A value of the matrix that is not a number is left out of every sum and counted, where scanpy\'s sums become not a number.',
    'A cell outside the cells it is computed on has no value.',
    'A file that already stores any key of the set gets the whole set numbered (total_counts_2).',
    'The result is the same in every browser and on any number of cores.',
  ],
});
