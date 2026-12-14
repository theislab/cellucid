/**
 * @fileoverview The options of Marker genes, and the test and gene-filter
 * options Differential expression shares with it.
 *
 * Context (`GenesPanelUI._getOptionsContext`):
 *   categoricalFields  [{key, obsm}] with two or more categories, in field
 *                      order (obsm null for a column of `obs`)
 *   groupsFor(entry, record)  the categories of `record.groupBy` in scope:
 *                      [{id, name, count, color}], largest first
 *   groupsKnown(record)  false while those categories are still being read:
 *                      the reference group is then not checked against them
 *                      (a restored session keeps its reference)
 *   minCellsFor(entry, record)  `record.minCells`
 *   pages              [{id, name}] (the "Cells" choice)
 *   geneFamilyCounts   {mito, ribo, hemo}: genes each family matches
 *   hasHighlyVariable  whether the file marks highly variable genes
 *   expressionMatrices {choices: [{value, label}], reason}: the matrices the
 *                      genes can be read from (`DataLayer.getExpressionMatrices`)
 *
 * Display options (re-applied to a result without testing again): direction,
 * maxAdjP, minLog2FC, minPctIn, maxPctRef, rankBy, topN
 * (`genes-panel/marker-selection.js`).
 *
 * @module analysis/options/marker-options
 */

import { CELL_SCOPE_MEANS, defineOptions } from './option-schema.js';
import { defaultCellTypeField } from './composition-options.js';
import { compileGenePattern, GENE_FAMILIES } from '../shared/gene-sets.js';
import { SCANPY_CORRECTIONS, SCANPY_METHODS } from '../shared/rank-genes-groups.js';
import { formatCount } from '../../../utils/format-units.js';


/**
 * "Expression matrix": the mapped matrix, or another of the file
 * (`DataLayer.getExpressionMatrices`, given as `context.expressionMatrices`).
 * Shared by Marker genes, Differential expression and Dot plot.
 */
export function matrixOption(group) {
  return {
    key: 'matrix', kind: 'select', label: 'Expression matrix', stepLabel: 'Matrix', tip: 'analysis-expression-matrix', group,
    means: 'mapped (the Data mapping\'s), X, raw or layer:<name>; the result says when it holds counts',
    default: 'mapped',
    defaultText: 'The mapped matrix',
    choices: context => context?.expressionMatrices?.choices ?? null,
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
export const CORRECTION_LABELS = Object.freeze({
  bh: 'Benjamini–Hochberg',
  bonferroni: 'Bonferroni',
});

/** A test's and a correction's shorter name in a history step's label (`stepLabel`), where its label is too wide. */
const STEP_LABELS = Object.freeze({
  wilcox: 'Wilcoxon',
  ttest: 'Welch t-test',
  ttest_overestim_var: 'Overest. var',
  bh: 'BH',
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
      default: 'exact',
      when: record => record.method === 'wilcox',
      choices: [
        { value: 'exact', label: 'Exact or continuity-corrected (R)', stepLabel: 'Exact (R)' },
        { value: 'normal', label: 'Normal approximation (scanpy)', stepLabel: 'Normal' },
        { value: 'normal_tie', label: 'Normal, tie-corrected', stepLabel: 'Normal, ties' },
      ],
    },
    {
      key: 'correction', kind: 'segmented', label: 'Multiple testing', stepLabel: 'Adjust', tip: 'analysis-multiple-testing', group,
      default: 'bh',
      choices: choicesOf(SCANPY_CORRECTIONS, CORRECTION_LABELS),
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
      choices: context => [
        { value: 'all', label: 'All genes' },
        ...(context?.hasHighlyVariable ? [{ value: ONLY_HIGHLY_VARIABLE, label: 'Highly variable' }] : []),
        { value: 'list', label: 'A gene list' },
      ],
    },
    {
      key: 'onlyGenesList', kind: 'text', label: 'Gene list', tip: 'analysis-gene-filters', group,
      default: '',
      when: record => record.onlyGenes === 'list',
    },
  ];
}

/**
 * Whether an analysis's options read the cells the view in focus shows
 * ("Visible cells" as its Cells, or as the cells a comparison is made
 * within): a change of those cells is a change of its input.
 *
 * @param {{cells?: unknown, within?: unknown}|null|undefined} options
 * @returns {boolean}
 */
export function readsVisibleCells(options) {
  return options?.cells === 'visible' || options?.within === 'visible';
}

/** Choices of "Cells": every cell, the visible ones, or a page's. */
export function cellScopeChoices(context) {
  return [
    { value: 'all', label: 'All cells' },
    { value: 'visible', label: 'Visible cells' },
    ...(context?.pages ?? []).map(page => ({ value: `page:${page.id}`, label: page.name })),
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
      key: 'testGroups', kind: 'groups', label: 'Groups to test', stepLabel: 'Tested', tip: 'analysis-groups-and-cells', group: 'groups',
      default: { mode: 'all' },
    },
    {
      key: 'cells', kind: 'select', label: 'Cells', tip: 'analysis-groups-and-cells', group: 'groups',
      means: CELL_SCOPE_MEANS,
      default: 'all',
      defaultText: 'All cells',
      choices: cellScopeChoices,
    },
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
