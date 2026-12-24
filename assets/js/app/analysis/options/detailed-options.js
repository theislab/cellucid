/**
 * @fileoverview The options of Detailed: which cells its plot compares.
 *
 * Context (`DetailedAnalysisUI._optionsContext`):
 *   categoricalFields  [{key}] the categorical fields of the cells
 *   groupsFor(entry, record)  the categories of `record.groupBy`
 *   pages            [{id, name}] (the "Cells" choice)
 *   splits           whether the variable is a number: its plots split a group
 *                    (violin, box, histogram), and a sample has a mean of it
 *
 * The highlight pages chosen (Group by empty), or each category of a field,
 * split by a second one when it is chosen, as scanpy's and Seurat's violins
 * are drawn. Detailed has no Run: a choice here draws its plot again. Its
 * "Cells" is every analysis's (`cells-option.js`), and is asked where the
 * groups are a field's: a page is its own cells.
 *
 * @module analysis/options/detailed-options
 */

import { cellsOption } from './cells-option.js';
import { samplesOption } from './samples-option.js';
import { defineOptions } from './option-schema.js';
import { PAGES } from '../../../words/data-names.js';

const fieldChoices = context => (context?.categoricalFields ?? []).map(field => ({ value: field.key, label: field.key }));

export const DETAILED_OPTIONS = defineOptions({
  id: 'detailed',
  groups: [],
  options: [
    {
      key: 'groupBy', kind: 'select', names: 'obs', label: 'Group by', tip: 'detailed-groups', group: 'essentials',
      means: 'empty: the highlight pages chosen; or a categorical field: its categories compared, no highlight page needed (the field that is plotted: how many cells each of its categories has, one bar each)',
      default: '',
      defaultText: 'Pages (the highlight pages chosen)',
      choices: context => [{ value: '', label: PAGES }, ...fieldChoices(context)],
    },
    {
      key: 'splitBy', kind: 'select', names: 'obs', label: 'Split by', tip: 'detailed-groups', group: 'essentials',
      means: 'a second categorical field: each group drawn once for each of its categories, side by side; empty: none',
      default: '',
      defaultText: 'None',
      choices: (context, record) => [{ value: '', label: 'None' }, ...fieldChoices(context).filter(choice => choice.value !== record?.groupBy)],
      when: (record, context) => record.groupBy !== '' && context?.splits !== false,
    },
    {
      key: 'groups', kind: 'groups', categoryOf: 'groupBy', label: 'Groups to show', stepLabel: 'Groups', tip: 'detailed-groups', group: 'essentials',
      default: { mode: 'all' },
      when: record => record.groupBy !== '',
    },
    samplesOption({ group: 'essentials', taken: ({ groupBy = '', splitBy = '' }) => [groupBy, splitBy], when: (_record, context) => context?.splits !== false }),
    cellsOption({ tip: 'detailed-groups', group: 'essentials', when: record => record.groupBy !== '' }),
  ],
});
