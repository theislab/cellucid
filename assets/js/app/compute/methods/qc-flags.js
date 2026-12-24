/**
 * @fileoverview The method `qc-flags`: outlier flags from the QC metrics,
 * by median absolute deviations, as single-cell Best Practices flags them.
 * Its words; its numbers are `../kernels/qc-flags.js`.
 *
 * @module app/compute/methods/qc-flags
 */

import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { countNoun, formatCount, formatCountOf, formatPercent, formatSignificant } from '../../../utils/format-units.js';
import { cellsWords, defineMethod, pythonLiteral } from './define-method.js';
import { cellsCode, firstCode } from './lines.js';
import { flagsMitochondria, metricsRead } from '../kernels/facts/qc-flags.js';

/** Best Practices' rule, said as the paper's code says it. */
const REFERENCE = Object.freeze({ paper: '10.1038/s41576-023-00586-w', words: 'Single-cell best practices, quality control', call: 'is_outlier' });

/** scanpy's keys of the metrics a run reads, by the role of a QC metrics result. */
const METRIC_KEYS = Object.freeze({
  total_counts: 'total_counts', log1p_total_counts: 'log1p_total_counts', log1p_n_genes_by_counts: 'log1p_n_genes_by_counts',
  'pct_counts_in_top.20': 'pct_counts_in_top_20_genes', 'total_counts_qc.mt': 'total_counts_mt', 'pct_counts_qc.mt': 'pct_counts_mt',
});

/**
 * Best Practices' rule as a function of one metric: outside a number of
 * median absolute deviations of the median, of every cell or of the groups
 * of a field each on its own. A metric with no deviation flags no cell.
 *
 * @param {string} data
 * @param {string|null} groups - The obs key of the groups, or null
 */
function outlierCode(data, groups) {
  const by = groups === null ? '' : `.groupby(${data}.obs[${pythonLiteral(groups)}], observed=True)`;
  const median = groups === null ? '.median()' : `${by}.transform("median")`;
  return [
    'def is_outlier(x, nmads, below=True):',
    `    middle = x${median}`,
    `    spread = (x - middle).abs()${median}`,
    '    return (spread > 0) & ((x > middle + nmads * spread) | (below & (x < middle - nmads * spread)))',
  ];
}

/** The field the groups are read from: left to Automatic, the sample field by its name, else every cell together. */
const SAMPLES = Object.freeze({
  key: 'groupby', kind: 'labeling', automatic: 'sample', label: 'Samples', default: null, scanpy: null, when: params => params.per_sample === true,
  defaultText: 'The sample field, else every cell together',
  means: 'A categorical obs key (null: the sample field by its name, before the donor; else every cell together).',
  help: 'The categorical field whose groups are thresholded each on their own. Left to Automatic, the field the data names as its sample, by its name, and the donor where it names none: two samples of one donor were captured apart. With neither, every cell together.',
});

/**
 * Why Per sample is off for the data: Samples left to Automatic and no field named as a sample, so a run takes every
 * cell together, as with the switch off (the kernel records `per_sample: false`).
 *
 * @param {{labelingChoices?: (entry: object, record: object) => {reads?: string|null}}} context - The form's
 * @param {{groupby: string|null}} record
 * @returns {string|null}
 */
function perSampleOff(context, record) {
  if (record.groupby !== null || typeof context?.labelingChoices !== 'function') return null;
  return context.labelingChoices(SAMPLES, record).reads === null ? 'no sample field' : null;
}

export const QC_FLAGS_METHOD = defineMethod({
  id: 'qc-flags',
  family: 'prepare',
  scanpy: null,
  reference: () => ({ ...REFERENCE }),
  title: 'QC flags',
  does: 'flags for cleaning low-quality cells, by median absolute deviations of QC metrics',
  writes: 'obs outlier and mt_outlier, uns outlier_thresholds',
  tip: 'Flags cells whose total counts, genes or top-gene share lie more than 5 median absolute deviations from the median, and cells whose mitochondrial share is high, as Single-cell Best Practices does, per sample when the data has one. A flag removes nothing: filter on it, or compare the flagged cells.',
  options: [
    {
      key: 'nmads', kind: 'number', above: 0, label: 'Deviations', default: 5, scanpy: null,
      help: 'How many median absolute deviations from the median a cell\'s log1p total counts, log1p genes or top 20 share may lie, on either side, before it is flagged as an outlier. Best Practices takes 5, which flags only clear outliers.',
    },
    {
      key: 'mt_nmads', kind: 'number', above: 0, nullable: true, label: 'Mitochondrial deviations', default: 3, scanpy: null,
      help: 'How many median absolute deviations above the median a cell\'s mitochondrial fraction (as a logit) may lie before it is flagged in mt_outlier, together with the share below. Left blank, no mitochondrial flag is written.',
    },
    {
      key: 'mt_percent', kind: 'number', min: 0, label: 'Mitochondrial share above', default: 8, scanpy: null, when: flagsMitochondria,
      help: 'The mitochondrial share, in percent, a cell must also be above to be flagged in mt_outlier: Best Practices flags only cells beyond both the deviations and this cut-off, since the share differs between cell types.',
    },
    {
      key: 'per_sample', kind: 'boolean', label: 'Per sample', default: true, scanpy: null, off: perSampleOff,
      help: 'Take the medians and deviations within each sample, so a sample sequenced deeper is not flagged as a whole. Off, every cell is held to one set of thresholds.',
    },
    SAMPLES,
    {
      key: 'metrics', kind: 'result', label: 'QC metrics', default: null, advanced: true, scanpy: null,
      defaultText: 'The newest QC metrics, else the file\'s own, else computed first',
      means: 'A computed QC metrics result as obs/<key> (null: the newest one holding what is read, else the file\'s own columns, else one computed first).',
      help: 'The QC metrics the flags are taken from. Left to Automatic, the newest QC metrics computed that hold the top 20 share and the mitochondrial counts; else the columns the file stores under scanpy\'s names; else QC metrics are computed first.',
    },
  ],
  inputs: [
    {
      role: 'metrics', kind: 'result', option: 'metrics', of: 'qc-metrics', reads: metricsRead,
      makes: { method: 'qc-metrics', output: 'total_counts', pass: ['cells'] },
    },
    { role: 'groups', kind: 'labeling', option: 'groupby' },
  ],
  outputs: [
    { role: 'outlier', structure: 'obs.flags', final: true, marksOut: 'outliers' },
    { role: 'mt_outlier', structure: 'obs.flags', final: true, marksOut: 'mt_outliers', when: flagsMitochondria, writtenWhen: 'with the mitochondrial deviations given' },
    { role: 'thresholds', structure: 'uns.record', final: true },
  ],
  name: { form: 'set', keys: { outlier: 'outlier', mt_outlier: 'mt_outlier', thresholds: 'outlier_thresholds' } },
  refusals: {
    'no-metric': ({ cells }) => `None of the cells here (${formatCountOf(cells, 'cell')}) has a value of every QC metric read, so none can be flagged: compute QC metrics on these cells, or choose others (Cells).`,
  },
  recorded: {},
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'outliers', label: 'Outliers', type: 'integer' },
    { key: 'mt_outliers', label: 'Mitochondrial outliers', type: 'integer' },
    { key: 'flagged_either', label: 'With either flag', type: 'integer' },
    { key: 'flagged_by_total_counts', label: 'Flagged by total counts', type: 'integer' },
    { key: 'flagged_by_genes', label: 'Flagged by genes', type: 'integer' },
    { key: 'flagged_by_top_20', label: 'Flagged by top 20 share', type: 'integer' },
    { key: 'groups', label: 'Groups', type: 'integer' },
    { key: 'no_deviation', label: 'Metrics with no deviation', type: 'integer' },
  ],
  // The two flags are two fields, and a cell to leave out may hold only the second: said while it does.
  notes: summary => [
    summary.flagged_either > summary.outliers ? `Two flags: outlier is by total counts, genes and top 20 share alone, mt_outlier by the mitochondrial share. ${formatCountOf(summary.flagged_either, 'cell')} ${countNoun(summary.flagged_either, 'has', 'have')} one or both: to leave them all out, hide the cells that are true in either field.` : null,
    summary.no_deviation > 0 ? `${formatCountOf(summary.no_deviation, 'metric')} of a group ${countNoun(summary.no_deviation, 'has', 'have')} a median absolute deviation of 0, and flag no cell there.` : null,
    summary.groups > 1 ? `Thresholds per group: ${formatCountOf(summary.groups, 'group')}, each held to its own medians.` : null,
  ].filter(sentence => sentence !== null),
  diagnostics: [
    { id: 'thresholds', title: 'Thresholds per sample', plot: 'histogram', reads: { elements: ['outlier', 'thresholds'], inputs: ['metrics', 'groups'] } },
  ],
  describe: () => 'Flagged QC outliers',
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const made = typeof outcome?.outliers === 'number'
      ? `: ${formatCountOf(outcome.outliers, 'outlier')} of ${formatCountOf(outcome.cells, 'cell')}${flagsMitochondria(params) ? `, ${formatCount(outcome.mt_outliers)} mitochondrial` : ''}`
      : '';
    // The rule, as a methods section states it: the mitochondrial flag needs both its deviations and its share.
    const mitochondrial = flagsMitochondria(params)
      ? `; mitochondrial where both above ${formatSignificant(params.mt_nmads)} deviations and above ${formatPercent(params.mt_percent, { figures: 3 })}` : '';
    const samples = outcome?.groups > 1 ? `, each of ${formatCountOf(outcome.groups, 'sample')}${typeof params.groupby === 'string' ? ` of ${quote.bare(params.groupby)}` : ''} on its own` : '';
    return `Flagged QC outliers (beyond ${formatSignificant(params.nmads)} median absolute deviations${mitochondrial}${samples})${cellsWords(params.cells, quote)}${made}`;
  },
  code: (params, read = {}) => {
    const { before, data } = cellsCode(params.cells);
    const keys = { ...METRIC_KEYS, ...read.metrics?.keys };
    const metric = role => `${data}.obs[${pythonLiteral(keys[role])}]`;
    const groups = params.per_sample ? read.groups?.key ?? params.groupby ?? 'sample' : null;
    const lines = [
      ...firstCode('sc.pp.calculate_qc_metrics', `obs[${pythonLiteral(keys.log1p_total_counts)}]`, read.metrics),
      ...before,
      ...(groups === null ? [] : [`# per ${pythonLiteral(groups)}, each group on its own`]),
      ...outlierCode(data, groups),
      `${data}.obs["outlier"] = ${['log1p_total_counts', 'log1p_n_genes_by_counts', 'pct_counts_in_top.20'].map(role => `is_outlier(${metric(role)}, ${params.nmads})`).join(' | ')}`,
    ];
    if (flagsMitochondria(params)) {
      lines.push(
        `fraction = (${metric('total_counts_qc.mt')} + 1) / (${metric('total_counts')} + 2)`,
        `${data}.obs["mt_outlier"] = is_outlier(np.log(fraction) - np.log1p(-fraction), ${params.mt_nmads}, below=False) & (${metric('pct_counts_qc.mt')} > ${params.mt_percent})`,
      );
    }
    return lines.join('\n');
  },
  cite: [
    { text: 'Germain, P.-L., Sonrel, A. & Robinson, M. D. pipeComp, a general framework for the evaluation of computational pipelines, reveals performant single cell RNA-seq preprocessing tools. Genome Biol. 21, 227 (2020).', doi: '10.1186/s13059-020-02136-7' },
    { text: 'Heumos, L. et al. Best practices for single-cell analysis across modalities. Nat. Rev. Genet. 24, 550-572 (2023).', doi: '10.1038/s41576-023-00586-w' },
  ],
  differsFromReference: [
    'scanpy has no outlier flags: this is Single-cell Best Practices\' rule as its quality control chapter stood when it was read (its notebook of 2026-09-29).',
    'The medians and deviations are over the values that are numbers, where Best Practices\' code gives no number and flags nothing.',
    'A metric whose median absolute deviation is 0 flags nothing.',
    'The thresholds are taken per sample when the data has a sample field, where Best Practices takes them over every cell.',
    'The medians, deviations, thresholds and the logit are float64, where Best Practices computes on float32 columns, so a cell within float32 rounding of a cut can differ.',
    'A cell outside the cells it is computed on, or the QC metrics were computed on, has no flag.',
  ],
});
