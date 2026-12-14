/**
 * @fileoverview The options of Gene signature.
 *
 * Context (`GeneSignatureUI._getOptionsContext`):
 *   getGenes()       the dataset's gene names (matching and autocomplete)
 *   getMarkerSets()  one set per group of the last marker genes result, or null
 *   categoricalFields  [{key}] with two or more categories ("Group by")
 *   groupsFor(entry, record)  the categories of `record.groupBy`
 *   pages            [{id, name}] (the "Cells" choice)
 *
 * The cells scored: the highlight pages chosen above the options (Group by
 * empty), or each category of a field (Group by a field: its categories in
 * the chosen cells, "Groups to score" of them), as Marker genes and the dot
 * plot group, so scoring a program per cell type takes one run, not a
 * highlight page per type.
 *
 * Display options (re-drawn without scoring again): plotType, rescale,
 * layout.
 *
 * The scores are Compute's (`signatureComputes`): each set is scored by
 * the method `score-genes` over every open cell, a field of its own named
 * after the set, and the analysis reads those fields. Its scoring options
 * are the method's under the analysis's names, the flavours the method's
 * choices.
 *
 * @module analysis/options/signature-options
 */

import { SCORE_GENES } from '../../compute/methods/score-genes.js';
import { CELL_SCOPE_MEANS, defineOptions } from './option-schema.js';
import { cellScopeChoices } from './marker-options.js';

/** The action each set is scored by. */
const SIGNATURE_SCORE_ACTION = SCORE_GENES.action;

export const SIGNATURE_OPTIONS = defineOptions({
  id: 'signature',
  groups: [
    { id: 'cells', title: 'Groups and cells', tip: 'signature-group-by' },
    { id: 'scoring', title: 'Scoring', tip: 'signature-methods' },
    { id: 'display', title: 'Display', tip: 'analysis-signature' },
  ],
  options: [
    {
      key: 'geneSets', kind: 'gene-sets', label: 'Gene sets', tip: 'analysis-gene-sets', group: 'essentials',
      default: [{ name: 'Set 1', genes: [] }],
      defaultText: 'One empty set',
    },
    {
      key: 'groupBy', kind: 'select', names: 'obs', label: 'Group by', tip: 'signature-group-by', group: 'essentials',
      means: 'empty: the highlight pages chosen; or a categorical field: each of its categories scored and compared, no highlight page needed',
      default: '',
      defaultText: 'Pages (the highlight pages chosen)',
      choices: context => [
        { value: '', label: 'Pages' },
        ...(context?.categoricalFields ?? []).map(field => ({ value: field.key, label: field.key })),
      ],
    },
    {
      key: 'groups', kind: 'groups', label: 'Groups to score', stepLabel: 'Groups', tip: 'signature-group-by', group: 'cells',
      default: { mode: 'all' },
      when: record => record.groupBy !== '',
    },
    {
      key: 'cells', kind: 'select', label: 'Cells', tip: 'signature-group-by', group: 'cells',
      means: CELL_SCOPE_MEANS,
      default: 'all',
      defaultText: 'All cells',
      choices: cellScopeChoices,
      when: record => record.groupBy !== '',
    },
    {
      key: 'method', kind: 'select', label: 'Method', tip: 'signature-methods', group: 'scoring',
      means: 'mean, median or mean_z (each gene z-scored) of the set\'s genes; module: scanpy\'s score_genes (minus binned control genes); ucell: rank-based',
      default: 'mean',
      choices: SCORE_GENES.options.entry('flavor').choices,
    },
    {
      key: 'controlSize', kind: 'number', label: 'Control genes', tip: 'signature-methods', group: 'scoring',
      default: 50, min: 1, integer: true,
      when: record => record.method === 'module',
    },
    {
      key: 'bins', kind: 'number', label: 'Expression bins', tip: 'signature-methods', group: 'scoring',
      default: 25, min: 2, integer: true,
      when: record => record.method === 'module',
    },
    {
      key: 'seed', kind: 'number', label: 'Random seed', tip: 'signature-methods', group: 'scoring',
      default: 0, min: 0, integer: true,
      when: record => record.method === 'module',
    },
    {
      key: 'maxRank', kind: 'number', label: 'Max rank', tip: 'signature-methods', group: 'scoring',
      default: 1500, min: 1, integer: true,
      when: record => record.method === 'ucell',
    },
    {
      key: 'plotType', kind: 'select', label: 'Plot', tip: 'analysis-signature', group: 'display',
      default: 'violinplot',
      choices: [
        { value: 'violinplot', label: 'Violin plot' },
        { value: 'boxplot', label: 'Box plot' },
        { value: 'histogram', label: 'Histogram' },
      ],
    },
    {
      key: 'rescale', kind: 'select', label: 'Rescale', tip: 'analysis-signature', group: 'display',
      default: 'none',
      choices: [
        { value: 'none', label: 'None' },
        { value: 'zscore', label: 'z-score' },
        { value: 'minmax', label: '0–1' },
      ],
    },
    {
      key: 'layout', kind: 'segmented', label: 'Sets', tip: 'analysis-signature', group: 'display',
      default: 'side',
      choices: [
        { value: 'side', label: 'Side by side' },
        { value: 'each', label: 'One at a time' },
      ],
    },
  ],
});

export const SIGNATURE_DISPLAY_KEYS = Object.freeze(['plotType', 'rescale', 'layout']);

/**
 * The steps a run of the analysis takes first (`analysis-modes.js`
 * `computes`): one `compute.score-genes` a set, the set its gene list (its
 * genes as typed: the method matches them to the matrix by the one name
 * rule), the method and its options those of the analysis, over every open
 * cell, under the set's name (a field named after the set, replaced when
 * the set is scored again), not shown. `scored` says which sets are scored:
 * a set of which the dataset holds no gene is named by the result, not
 * scored.
 *
 * @param {Object} options - The analysis's options record
 * @param {(set: {name: string, genes: string[]}) => boolean} [scored]
 * @returns {Array<{type: string, params: Object}>}
 */
export function signatureComputes(options, scored = () => true) {
  const { method } = options;
  return options.geneSets.filter(scored).map(set => ({
    type: SIGNATURE_SCORE_ACTION,
    params: {
      gene_list: { name: set.name, genes: [...set.genes] },
      flavor: method,
      ...(method === 'module' ? { ctrl_size: options.controlSize, n_bins: options.bins, random_state: options.seed } : {}),
      ...(method === 'ucell' ? { max_rank: options.maxRank } : {}),
      cells: 'all',
      key_added: null,
      if_exists: 'replace',
      show: false,
    },
  }));
}
