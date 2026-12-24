/**
 * @fileoverview The options of the Genome heatmap: which copy number result
 * of Compute it draws, and which of its groups and chromosomes.
 *
 * Context (`GenomeHeatmapUI._getOptionsContext`):
 *   resultChoices(entry, record)  the copy number results, and what null
 *                     reads now
 *   resultRefusal(name)  why a name is none of them, or null
 *   ranBy             the field the result was run by, null before one is read
 *   categoricalFields  the fields the rows may be of instead
 *   groupsFor(entry, record)  the groups (`rows`) or the chromosomes
 *                     (`chromosomes`) of what is shown
 *
 * Every option says how a finished table is drawn: none computes anything,
 * so the page has no Run.
 *
 * @module analysis/options/genome-heatmap-options
 */

import { defineOptions } from './option-schema.js';

export const GENOME_HEATMAP_OPTIONS = defineOptions({
  id: 'genomeHeatmap',
  groups: [
    { id: 'display', title: 'Display', tip: 'genome-heatmap-colors' },
  ],
  options: [
    {
      key: 'result', kind: 'result', label: 'Of', tip: 'genome-heatmap-of', group: 'essentials',
      means: 'the copy number result shown, as compute_list names it (compute_copy_number makes one, a row for each group of its groupby); null: the newest',
      default: null, defaultText: 'The newest Copy number result',
    },
    {
      key: 'by', kind: 'select', names: 'obs', label: 'Rows by', tip: 'genome-heatmap-by', group: 'essentials',
      means: 'the categorical field whose groups are the rows; empty: the one the result was run by, whose every window is drawn; another: its groups\' means on each chromosome arm, without a new run',
      default: '', defaultText: 'The field of the run',
      choices: context => [{ value: '', label: context?.ranBy == null ? 'The field of the run' : `As run: ${context.ranBy}` }, ...(context?.categoricalFields ?? []).map(({ key }) => ({ value: key, label: key }))],
    },
    {
      key: 'rows', kind: 'groups', categoryOf: 'by', label: 'Groups', tip: 'genome-heatmap-rows', group: 'essentials',
      means: 'the groups of cells drawn, a row each',
      allLabel: 'All', default: { mode: 'all' },
    },
    {
      key: 'chromosomes', kind: 'groups', label: 'Chromosomes', tip: 'genome-heatmap-rows', group: 'essentials',
      means: 'the chromosomes drawn, by the names of the gene positions (1, X)',
      allLabel: 'All', default: { mode: 'all' },
    },
    {
      key: 'order', kind: 'segmented', label: 'Order rows by', stepLabel: 'Order', tip: 'genome-heatmap-rows', group: 'display',
      means: 'field: the groups in the order of their field; change: the ones furthest from the normal cells first. The normal cells stand last in either',
      default: 'field',
      choices: [
        { value: 'field', label: 'Field' },
        { value: 'change', label: 'Change' },
      ],
    },
    {
      key: 'limit', kind: 'number', nullable: true, label: 'Color limit', tip: 'genome-heatmap-colors', group: 'display',
      means: 'the change from the normal cells, a natural log fold change, that has the darkest color, a gain and a loss alike; null: the one that 99% of what is drawn lies within',
      default: null, above: 0, defaultText: '99% within',
    },
  ],
});
