/**
 * @fileoverview The options of Marker genes, and the test and gene-filter
 * options Differential expression shares with it.
 *
 * Context (`GenesPanelUI._getOptionsContext`):
 *   categoricalFields  [{key, obsm}] with two or more categories, or named
 *                      by an option now, in field order (obsm null for a
 *                      column of `obs`)
 *   groupsFor(entry, record)  the categories of `record.groupBy` in scope:
 *                      [{id, name, count, color}], as its legend lists them
 *   groupsKnown(record)  false while those categories are still being read:
 *                      the reference group is then not checked against them
 *                      (a restored session keeps its reference)
 *   minCellsFor(entry, record)  `record.minCells`
 *   pages              [{id, name}] (the "Cells" choice)
 *   geneFamilyCounts   {mito, ribo, hemo}: genes each family matches
 *   hasHighlyVariable  whether the file marks highly variable genes; null
 *                      while they are being read: the choice of them is
 *                      then kept where it is held, and not offered
 *   expressionMatrices {choices: [{value, label, counts}], reason}: the matrices the
 *                      genes can be read from (`DataLayer.getExpressionMatrices`)
 *
 * Display options (re-applied to a result without testing again): direction,
 * maxAdjP, minLog2FC, minPctIn, maxPctRef, rankBy, topN
 * (`genes-panel/marker-selection.js`).
 *
 * @module analysis/options/marker-options
 */

import { defineOptions } from './option-schema.js';
import { cellsOption } from './cells-option.js';
import { CORRECTION_CHOICES, defaultCellTypeField } from './composition-options.js';
import { compileGenePattern, GENE_FAMILIES } from '../shared/gene-sets.js';
import { DEFAULT_P_CONVENTION, SCANPY_METHODS } from '../shared/scanpy-names.js';
import { formatCount } from '../../../utils/format-units.js';


/**
 * "Expression matrix": the mapped matrix, or another of the file
 * (`DataLayer.getExpressionMatrices`, given as `context.expressionMatrices`).
 * Shared by Marker genes, Dot plot, Differential expression and Samples.
 *
 * Where samples are the observations each one's cells are summed, which only
 * counts can be: such an analysis leaves the matrix to Automatic, and says of
 * a record whether that is the file's counts, as for a method of Compute
 * (`compute/methods/shared.js` `MATRIX_OPTION`), or the mapped matrix
 * (`automatic`; `DataLayer.matrixToRead`).
 *
 * @param {string} group
 * @param {{automatic?: ((record: Object) => 'counts'|'mapped')|null}} [how]
 */
export function matrixOption(group, { automatic = null } = {}) {
  const option = { key: 'matrix', kind: 'select', label: 'Expression matrix', stepLabel: 'Matrix', tip: 'analysis-expression-matrix', group };
  const matrices = context => context?.expressionMatrices?.choices ?? null;
  if (automatic === null) {
    return {
      ...option,
      means: 'mapped (the Data mapping\'s), X, raw or layer:<name>; the result says when it holds counts',
      default: 'mapped',
      defaultText: 'The mapped matrix',
      choices: matrices,
    };
  }
  return {
    ...option,
    means: 'auto: where each sample is an observation, the counts (a layer named counts, else raw, else X, when they hold whole numbers), else the mapped matrix; or mapped (the Data mapping\'s), X, raw or layer:<name>. The result says which it read, and when it holds counts',
    default: 'auto',
    defaultText: 'Automatic: the counts of the file where each sample is an observation, else the mapped matrix',
    choices(context, record) {
      const listed = matrices(context);
      if (listed === null) return null;
      const { value: read, name } = context.expressionMatrices.automatic[automatic(record)];
      return [{ value: 'auto', label: name === null ? 'Automatic' : `Automatic: ${name}`, counts: listed.find(({ value }) => value === read).counts }, ...listed];
    },
  };
}

/**
 * What the form calls each test and correction, and what a result says it
 * was tested with (its Statistics, and what an agent reads of it). The
 * values are the rows of scanpy's names (`SCANPY_METHODS`,
 * `SCANPY_CORRECTIONS`), so a test the form offers is one a saved AnnData
 * can name.
 */
export const TEST_METHOD_LABELS = Object.freeze({
  wilcox: 'Wilcoxon rank-sum',
  ttest: 't-test (Welch)',
  ttest_overestim_var: 't-test, overestimated variance',
});
/** How a Wilcoxon p-value is computed (`shared/scanpy-names.js`), as the form and a result name it. */
export const P_CONVENTION_LABELS = Object.freeze({
  exact: 'Exact',
  normal: 'Normal (scanpy)',
  normal_tie: 'Normal, tie-corrected',
});
export const CORRECTION_LABELS = Object.freeze({
  bh: 'Benjamini-Hochberg',
  bonferroni: 'Bonferroni',
});

/** A test's and a correction's shorter name in a history step's label (`stepLabel`), where its label is too wide. */
const STEP_LABELS = Object.freeze({
  wilcox: 'Wilcoxon',
  ttest: 'Welch t-test',
  ttest_overestim_var: 'Overest. var',
  normal: 'Normal',
  normal_tie: 'Normal, ties',
});

/** One choice for each row of a scanpy table, with the form's label (and a step's, `STEP_LABELS`). */
const choicesOf = (table, labels) => Object.keys(table).map(value => ({
  value, label: labels[value], ...(Object.hasOwn(STEP_LABELS, value) ? { stepLabel: STEP_LABELS[value] } : {}),
}));

/** Test options shared with Differential expression. */
export function testOptions(group) {
  return [
    {
      key: 'method', kind: 'select', label: 'Method', tip: 'analysis-test-options', group,
      default: 'wilcox',
      choices: choicesOf(SCANPY_METHODS, TEST_METHOD_LABELS),
    },
    {
      key: 'pConvention', kind: 'select', label: 'Wilcoxon p-values', stepLabel: 'P-values', tip: 'analysis-wilcoxon-p', group,
      default: DEFAULT_P_CONVENTION,
      when: record => record.method === 'wilcox',
      choices: choicesOf(P_CONVENTION_LABELS, P_CONVENTION_LABELS),
    },
    {
      key: 'correction', kind: 'segmented', label: 'Multiple testing', stepLabel: 'Adjust', tip: 'analysis-multiple-testing', group,
      default: 'bh',
      choices: CORRECTION_CHOICES,
    },
    matrixOption(group),
    {
      key: 'foldChange', kind: 'select', label: 'Fold change from', stepLabel: 'FC', tip: 'analysis-fold-change', group,
      default: 'auto',
      choices: [
        { value: 'auto', label: 'Automatic' },
        { value: 'log1p', label: 'Undo log1p (scanpy)', stepLabel: 'Undo log1p' },
        { value: 'stored', label: 'As stored' },
      ],
    },
  ];
}

/** Gene-filter options (which genes are tested) shared with DE. */
/** The "Only genes in" choice that reads the genes the data mapping's highly variable column marks. */
export const ONLY_HIGHLY_VARIABLE = 'hvg';

export function geneFilterOptions(group) {
  return [
    {
      key: 'excludeGenes', kind: 'flags', label: 'Exclude genes', stepLabel: 'Exclude', tip: 'analysis-gene-filters', group,
      // `means` says where gene names go: a name sent here is no choice of this list.
      means: 'gene families by name: mito (MT-), ribo (RPS, RPL), hemo (hemoglobins); genes by name go in excludePattern',
      default: [],
      choices: context => Object.entries(GENE_FAMILIES).map(([value, family]) => ({
        value,
        label: `${family.label} (${formatCount(context?.geneFamilyCounts?.[value] ?? 0)})`,
      })),
    },
    {
      key: 'excludePattern', kind: 'text', label: 'Exclude pattern', stepLabel: 'Pattern', tip: 'analysis-gene-filters', group,
      means: 'a regular expression of the gene names to leave out, for example ^(GSC|CRABP1)$',
      default: '',
      check: value => compileGenePattern(value).error,
    },
    {
      key: 'onlyGenes', kind: 'select', label: 'Only genes in', stepLabel: 'Only genes', tip: 'analysis-gene-filters', group,
      default: 'all',
      defaultText: 'All genes',
      choices: (context, record) => [
        { value: 'all', label: 'All genes' },
        ...((context?.hasHighlyVariable ?? record?.onlyGenes === ONLY_HIGHLY_VARIABLE) ? [{ value: ONLY_HIGHLY_VARIABLE, label: 'Highly variable' }] : []),
        { value: 'list', label: 'A gene list' },
      ],
    },
    {
      key: 'onlyGenesList', kind: 'gene-sets', single: true, required: true, label: 'Gene list', tip: 'analysis-gene-filters', group,
      default: null,
      defaultText: 'None chosen yet',
      when: record => record.onlyGenes === 'list',
    },
  ];
}

export const MARKER_OPTIONS = defineOptions({
  id: 'genesPanel',
  groups: [
    { id: 'groups', title: 'Groups and cells', tip: 'analysis-groups-and-cells' },
    { id: 'test', title: 'Test', tip: 'analysis-test-options' },
    { id: 'filters', title: 'Filters', tip: 'analysis-filters' },
    { id: 'ranking', title: 'Ranking', tip: 'analysis-ranking' },
  ],
  options: [
    {
      key: 'groupBy', kind: 'select', names: 'obs', label: 'Group by', tip: 'marker-genes-group-by', group: 'essentials',
      default: defaultCellTypeField,
      defaultText: 'The coloring field when it is not named like a sample, else the best field named like a cell type, annotation, lineage or cluster, else the first not named like a sample',
      choices: context => (context?.categoricalFields ?? []).map(field => ({ value: field.key, label: field.key })),
    },
    {
      key: 'compareAgainst', kind: 'segmented', label: 'Compare against', stepLabel: 'Against', tip: 'marker-genes-reference', group: 'essentials',
      default: 'rest',
      choices: [
        { value: 'rest', label: 'Rest' },
        { value: 'group', label: 'Group' },
      ],
    },
    {
      key: 'referenceGroup', kind: 'select', categoryOf: 'groupBy', label: 'Reference group', stepLabel: 'Reference', tip: 'marker-genes-reference', group: 'essentials',
      means: 'a category of Group by, by name (empty: the largest)',
      default: '',
      defaultText: 'The largest group',
      when: record => record.compareAgainst === 'group',
      choices: (context, record) => (context?.groupsKnown?.(record) === false ? null : [
        { value: '', label: 'Largest group' },
        ...(context?.groupsFor?.(null, record) ?? []).map(group => ({ value: group.id, label: group.name })),
      ]),
    },
    {
      key: 'testGroups', kind: 'groups', categoryOf: 'groupBy', label: 'Groups to test', stepLabel: 'Tested', tip: 'analysis-groups-and-cells', group: 'groups',
      default: { mode: 'all' },
    },
    cellsOption({ tip: 'analysis-groups-and-cells', group: 'groups' }),
    {
      key: 'restIncludes', kind: 'segmented', label: 'Rest includes', stepLabel: 'Rest', tip: 'analysis-groups-and-cells', group: 'groups',
      default: 'all',
      when: record => record.compareAgainst === 'rest' && record.testGroups.mode === 'subset',
      choices: [
        { value: 'all', label: 'All other cells', stepLabel: 'All others' },
        { value: 'selected', label: 'Selected groups only', stepLabel: 'Selected only' },
      ],
    },
    {
      key: 'minCells', kind: 'number', label: 'Min cells per group', stepLabel: 'Min cells', tip: 'analysis-small-groups', group: 'groups',
      default: 10, min: 2, integer: true,
    },
    {
      key: 'smallGroups', kind: 'select', label: 'Small groups', tip: 'analysis-small-groups', group: 'groups',
      default: 'skip',
      choices: [
        { value: 'skip', label: 'Skip and list', stepLabel: 'Skip' },
        { value: 'pool', label: 'Pool into one group', stepLabel: 'Pool' },
        { value: 'test', label: 'Test anyway, flagged', stepLabel: 'Test' },
      ],
    },
    ...testOptions('test'),
    {
      key: 'direction', kind: 'segmented', label: 'Direction', tip: 'analysis-filters', group: 'filters',
      default: 'up',
      choices: [
        { value: 'up', label: 'Up' },
        { value: 'down', label: 'Down' },
        { value: 'both', label: 'Both' },
      ],
    },
    {
      key: 'maxAdjP', kind: 'number', label: 'Max adjusted p', stepLabel: 'Max adj. p', tip: 'analysis-filters', group: 'filters',
      default: 0.05, min: 0, max: 1,
    },
    {
      key: 'minLog2FC', kind: 'number', label: 'Min |log2FC|', tip: 'analysis-filters', group: 'filters',
      default: 0, min: 0,
    },
    {
      key: 'minPctIn', kind: 'number', label: 'Min % expressing in group', stepLabel: 'Min % in group', tip: 'analysis-filters', group: 'filters',
      default: 0, min: 0, max: 100,
    },
    {
      key: 'maxPctRef', kind: 'number', label: 'Max % in reference', stepLabel: 'Max % in ref', tip: 'analysis-filters', group: 'filters',
      default: 100, min: 0, max: 100,
    },
    ...geneFilterOptions('filters'),
    {
      key: 'rankBy', kind: 'select', label: 'Rank by', tip: 'analysis-ranking', group: 'ranking',
      default: 'score',
      choices: [
        { value: 'score', label: 'Score (z or t)', stepLabel: 'Score' },
        { value: 'padj', label: 'Adjusted p' },
        { value: 'log2fc', label: 'log2 fold change', stepLabel: 'Log2FC' },
        { value: 'auroc', label: 'AUROC' },
        { value: 'pct_diff', label: '% in group − % in reference', stepLabel: '% difference' },
      ],
    },
    {
      key: 'topN', kind: 'number', label: 'Top genes per group', stepLabel: 'Top genes', tip: 'analysis-ranking', group: 'ranking',
      default: 10, min: 1, integer: true,
    },
  ],
});
