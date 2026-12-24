/**
 * @fileoverview The options of the Dot plot analysis.
 *
 * Context (`ui/analysis-types/dotplot-ui.js`):
 *   categoricalFields  [{key, name, categoryCount, obsm}] (obsm null for a
 *                      column of `obs`)
 *   colorField         the categorical field the cells are colored by, or null
 *   pages              [{id, name}] the highlight pages
 *   groupsFor(entry, record)  the groups of the chosen field
 *   getGenes(), getMarkerSets()  for the gene-set editor
 *   numericFields()    the keys of the numeric columns of the cells
 *   expressionMatrices the matrices the genes of the mapped modality can be read from (as for marker genes)
 *   measuresProteins   whether the dataset measured proteins or hashtags, whose
 *                      cutoff and colors are their own
 *
 * @module analysis/options/dotplot-options
 */

import { defineOptions } from './option-schema.js';
import { defaultCellTypeField } from './composition-options.js';
import { cellsOption } from './cells-option.js';
import { matrixOption } from './marker-options.js';
import { VARIABLE_TYPE_LABELS } from '../../../words/data-names.js';

/** Whether an option of the proteins' block applies: the data measured some, or it is set. */
const ofProteins = isSet => (record, context) => isSet(record) || context?.measuresProteins === true;

function fieldChoices(context) {
  return (context?.categoricalFields ?? []).map(field => ({ value: field.key, label: field.name }));
}

export const dotplotOptions = defineOptions({
  id: 'dotplot',
  groups: [
    { id: 'groups', title: 'Groups and cells', tip: 'dotplot-groups' },
    { id: 'values', title: 'Values', tip: 'dotplot-values' },
    { id: 'layout', title: 'Layout', tip: 'dotplot-layout' }
  ],
  options: [
    {
      key: 'groupBy',
      kind: 'select', names: 'obs',
      label: 'Group by',
      tip: 'dotplot-group-by',
      group: 'essentials',
      default: defaultCellTypeField,
      defaultText: 'The coloring field when it is not named like a sample, else the best field named like a cell type, annotation, lineage or cluster, else the first not named like a sample',
      choices: fieldChoices,
      check: value => (value === '' ? 'Choose the field to group the cells by' : null)
    },
    {
      key: 'splitBy',
      kind: 'select', names: 'obs',
      label: 'Split by',
      tip: 'dotplot-group-by',
      group: 'essentials',
      means: 'a second categorical field: a row for each of its categories in each group, the groups bracketed; empty: none',
      default: '',
      defaultText: 'None',
      choices: (context, record) => [{ value: '', label: 'None' }, ...fieldChoices(context).filter(choice => choice.value !== record?.groupBy)],
      when: record => record.groupBy !== ''
    },
    {
      key: 'geneSets',
      kind: 'gene-sets',
      namedAfter: 'groupBy',
      label: 'Genes',
      tip: 'dotplot-genes',
      group: 'essentials',
      means: 'a protein is prot:CD3, or CD3 where no gene has the name',
      default: [{ name: 'Set 1', genes: [] }],
      defaultText: 'One empty set',
      // A dataset without genes has numeric fields to draw.
      when: (record, context) => record.geneSets.some(set => set.genes.length > 0) || context?.getGenes?.().length !== 0
    },
    {
      key: 'fields',
      kind: 'fields',
      label: VARIABLE_TYPE_LABELS.continuous_obs,
      stepLabel: 'Fields',
      tip: 'dotplot-fields',
      group: 'essentials',
      means: 'QC metrics, scores, activities (collectri_ulm[Neurog3]), drawn after the genes or alone',
      default: [],
      when: (record, context) => record.fields.length > 0 || (context?.numericFields?.().length ?? 0) > 0
    },
    {
      key: 'groups',
      kind: 'groups',
      categoryOf: 'groupBy',
      label: 'Groups to show',
      stepLabel: 'Groups',
      tip: 'dotplot-groups',
      group: 'groups',
      default: { mode: 'all' }
    },
    cellsOption({ tip: 'dotplot-groups', group: 'groups' }),
    matrixOption('values'),
    {
      key: 'scale',
      kind: 'select',
      label: 'Color',
      tip: 'dotplot-values',
      group: 'values',
      means: 'auto: the mean; scaled as var once what is drawn has more than one unit (fields beside genes, fields of their own units)',
      default: 'auto',
      choices: [
        { value: 'auto', label: 'Automatic', stepLabel: 'Auto' },
        { value: 'none', label: 'Mean' },
        { value: 'var', label: 'Mean, scaled 0–1 per gene', stepLabel: 'Scaled 0–1' },
        { value: 'z', label: 'Mean, z-score per gene', stepLabel: 'Z-score' }
      ]
    },
    {
      key: 'cutoff',
      kind: 'number',
      label: 'Expressed above',
      tip: 'dotplot-values',
      group: 'values',
      default: 0
    },
    {
      key: 'proteinCutoff',
      kind: 'number',
      nullable: true,
      label: 'Protein above',
      tip: 'dotplot-proteins',
      group: 'values',
      means: 'null: ln 2 of CLR, 3.5 of dsb, else 0',
      default: null,
      defaultText: 'Automatic',
      when: ofProteins(record => record.proteinCutoff !== null)
    },
    {
      key: 'meanOnlyExpressing',
      kind: 'boolean',
      label: 'Mean of expressing cells only',
      stepLabel: 'Expressing only',
      tip: 'dotplot-values',
      group: 'values',
      default: false
    },
    {
      key: 'plot',
      kind: 'select',
      label: 'Plot',
      tip: 'dotplot-layout',
      group: 'layout',
      default: 'dot',
      choices: [
        { value: 'dot', label: 'Dot plot' },
        { value: 'matrix', label: 'Matrix plot' },
        { value: 'violin', label: 'Stacked violin' }
      ]
    },
    {
      key: 'swapAxes',
      kind: 'boolean',
      label: 'Genes down, groups across',
      stepLabel: 'Swap axes',
      tip: 'dotplot-layout',
      group: 'layout',
      default: false
    },
    {
      key: 'groupOrder',
      kind: 'select',
      label: 'Group order',
      stepLabel: 'Order',
      tip: 'dotplot-layout',
      group: 'layout',
      default: 'field',
      choices: [
        { value: 'field', label: 'As in the legend' },
        { value: 'size', label: 'Largest first' },
        { value: 'dendrogram', label: 'Dendrogram' }
      ]
    },
    {
      key: 'colorMap',
      kind: 'select',
      label: 'Color map',
      tip: 'dotplot-layout',
      group: 'layout',
      default: 'Reds',
      choices: [
        { value: 'Reds', label: 'Reds' },
        { value: 'Viridis', label: 'Viridis' },
        { value: 'Blues', label: 'Blues' }
      ]
    },
    {
      key: 'proteinColorMap',
      kind: 'select',
      label: 'Protein color map',
      stepLabel: 'Protein colors',
      tip: 'dotplot-proteins',
      group: 'layout',
      default: 'Blues',
      choices: [
        { value: 'Reds', label: 'Reds' },
        { value: 'Viridis', label: 'Viridis' },
        { value: 'Blues', label: 'Blues' }
      ],
      when: ofProteins(record => record.proteinColorMap !== 'Blues')
    },
    {
      key: 'maxDotSize',
      kind: 'select',
      label: 'Largest dot',
      tip: 'dotplot-layout',
      group: 'layout',
      default: 'auto',
      choices: [
        { value: 'auto', label: 'Automatic', stepLabel: 'Auto' },
        { value: '12', label: '12 px' },
        { value: '18', label: '18 px' },
        { value: '24', label: '24 px' },
        { value: '32', label: '32 px' }
      ],
      when: record => record.plot === 'dot'
    }
  ]
});

/** Options that change only how a result is drawn, never what is computed. */
export const DOTPLOT_DISPLAY_OPTIONS = Object.freeze([
  'scale', 'meanOnlyExpressing', 'plot', 'swapAxes', 'groupOrder', 'colorMap', 'proteinColorMap', 'maxDotSize'
]);
