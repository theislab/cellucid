/**
 * @fileoverview The options of Compare results: which results of the history
 * are compared, and how: two of their comparisons against each other, or all
 * of them in a heatmap.
 *
 * Context (`CompareResultsUI._getOptionsContext`):
 *   heldResultChoices(entry, record)  the results the history holds, the
 *                     newest first, and what null reads now
 *   heldResultRefusal(value, record)  why a result is none of them, or
 *                     cannot stand beside the others chosen, or null
 *   comparisonChoices(entry, record)  the comparisons of the results
 *                     compared, and which one null reads
 *   comparisonRefusal(value, record)  why a comparison is none of them, or null
 *   turns(record)     whether the second comparison has a direction to turn
 *   heatmapRefusal(record)  why the comparisons have no heatmap in common, or null
 *   ofGenes(record)   whether they are of genes, and not of sets
 *   getGenes(), …     what the editor of genes reads (`gene-set-editor.js`)
 *
 * A run reads the results chosen and matches their genes; every other option
 * says how that is drawn.
 *
 * @module analysis/options/compare-options
 */

import { defineOptions, sameOptionValue } from './option-schema.js';

const isPair = record => record.draw === 'pair';
const isHeatmap = record => record.draw === 'heatmap';

/** The analyses whose results hold comparisons, a column of changes with its adjusted p each, by name (`compare/comparison.js`). */
export const COMPARED_ANALYSES = Object.freeze(['markers', 'differential', 'enrichment']);

export const COMPARE_OPTIONS = defineOptions({
  id: 'compare',
  groups: [
    { id: 'significant', title: 'Significant', tip: 'compare-kinds' },
    { id: 'plot', title: 'Plot', tip: 'compare-plot' },
    { id: 'heatmap', title: 'Heatmap', tip: 'compare-heatmap' },
  ],
  options: [
    {
      key: 'results', kind: 'held-results', label: 'Results', tip: 'compare-of', group: 'essentials',
      means: 'the results compared, each by the step that made it (history_list names the steps): of Marker genes, Differential expression or Enrichment, genes with genes and sets with sets; null: the newest',
      default: null, defaultText: 'The newest result',
    },
    {
      key: 'draw', kind: 'select', label: 'Plot', tip: 'compare-draw', group: 'essentials',
      means: 'pair: two of the comparisons, each gene at its change in both; heatmap: every comparison, a column each, with stars for its own adjusted p',
      default: 'pair',
      choices: [
        { value: 'pair', label: 'Two against each other', stepLabel: 'Pair' },
        { value: 'heatmap', label: 'Heatmap of all', stepLabel: 'Heatmap', unusable: (context, record) => context?.heatmapRefusal?.(record) ?? null },
      ],
    },
    {
      key: 'first', kind: 'held-comparison', of: 'results', label: 'First', tip: 'compare-pair', group: 'essentials',
      means: 'the comparison drawn across: a group, a category or the one comparison of a result compared; null: the first of them',
      default: null, defaultText: 'The first comparison',
      when: isPair,
    },
    {
      key: 'second', kind: 'held-comparison', of: 'results', label: 'Second', tip: 'compare-pair', group: 'essentials',
      means: 'the comparison drawn up, against the first; null: the next of them',
      default: null, defaultText: 'The next comparison',
      when: isPair,
      check: (value, record) => (value !== null && sameOptionValue(value, record.first) ? 'Second must be another comparison than First' : null),
    },
    {
      key: 'turnSecond', kind: 'boolean', label: 'Turn second around', stepLabel: 'Turn second', tip: 'compare-pair', group: 'essentials',
      means: 'true: the second comparison is read the other way round, B against A in place of A against B, so its changes have the other sign',
      default: false,
      when: (record, context) => isPair(record) && (context?.turns?.(record) ?? true),
    },
    {
      key: 'maxAdjP', kind: 'number', label: 'Max adjusted p', stepLabel: 'Max adj. p', tip: 'compare-kinds', group: 'significant',
      means: 'a gene or set is significant in a comparison at an adjusted p of at most this, the comparison\'s own',
      default: 0.05, min: 0, max: 1,
    },
    {
      key: 'minChange', kind: 'number', label: 'Min |change|', tip: 'compare-kinds', group: 'significant',
      means: 'and with a change of at least this size, in the comparison\'s own number (log2 fold change, NES, activity)',
      default: 0, min: 0,
    },
    {
      key: 'labels', kind: 'number', label: 'Strongest to name', stepLabel: 'Names', tip: 'compare-plot', group: 'plot',
      default: 15, min: 0, integer: true,
      when: isPair,
    },
    {
      key: 'labelGenes', kind: 'text', genes: true, label: 'Always name', tip: 'compare-plot', group: 'plot',
      means: 'gene names, separated by commas or spaces: named on the plot wherever they lie, beside the strongest',
      default: '',
      defaultText: 'None',
      when: isPair,
    },
    {
      key: 'changeLimit', kind: 'number', label: 'Axes to ±', tip: 'compare-plot', group: 'plot',
      means: 'the change both axes end at on both sides, points past it drawn as triangles at the end; 0: past every significant one',
      default: 0, min: 0,
      defaultText: '0 (as the significant ones need)',
      when: isPair,
    },
    {
      key: 'geneSets', kind: 'gene-sets', label: 'Genes', tip: 'compare-heatmap', group: 'essentials',
      means: 'the rows of the heatmap; none: the strongest of each comparison',
      default: [{ name: 'Set 1', genes: [] }], defaultText: 'The strongest of each comparison',
      when: (record, context) => isHeatmap(record) && (context?.ofGenes?.(record) ?? true),
    },
    {
      key: 'top', kind: 'number', label: 'Strongest of each', stepLabel: 'Of each', tip: 'compare-heatmap', group: 'heatmap',
      means: 'how many of each comparison\'s significant ones are rows, by adjusted p and then by the size of the change, where none are chosen',
      default: 5, min: 1, integer: true,
      when: record => isHeatmap(record) && record.geneSets.every(set => set.genes.length === 0),
    },
    {
      key: 'rowOrder', kind: 'select', label: 'Order', tip: 'compare-heatmap', group: 'heatmap',
      default: 'auto',
      choices: [
        { value: 'auto', label: 'Automatic', stepLabel: 'Auto' },
        { value: 'shared', label: 'Shared by most first', stepLabel: 'Shared' },
        { value: 'listed', label: 'As chosen' },
        { value: 'tree', label: 'By a tree', stepLabel: 'Tree' },
      ],
      means: 'auto: shared where every comparison is of samples and no genes are chosen, else listed; shared: by the number of comparisons each is significant in; listed: each comparison\'s strongest one after another, or the genes as listed; tree: rows and columns by how alike their changes are',
      when: isHeatmap,
    },
    {
      key: 'colorLimit', kind: 'number', label: 'Colors to ±', tip: 'compare-heatmap', group: 'heatmap',
      means: 'the change the colors end at on both sides; 0: the largest drawn',
      default: 0, min: 0, defaultText: '0 (the largest drawn)',
      when: isHeatmap,
    },
  ],
});

/** The options that say how the comparison is drawn: changing one computes nothing. */
export const COMPARE_DISPLAY_KEYS = Object.freeze(COMPARE_OPTIONS.entries.map(entry => entry.key).filter(key => key !== 'results'));
