/**
 * @fileoverview The options of the Samples analysis.
 *
 * Context (`ui/analysis-types/samples-ui.js`):
 *   categoricalFields  [{key, name, categoryCount, obsm}], as Composition's
 *   colorField         the key of the categorical field the cells are colored by, or null
 *   pages              [{id, name}] the highlight pages
 *   labelingChoices(entry, record), labelingRefusal(key, record)
 *                      the fields a map may be held against, and why one is not
 *   expressionMatrices  as for marker genes
 *
 * One run makes a map of every cell type and one of their shares: which is
 * shown, and the field that colors it, are the result's
 * (`analysis-views.js`), so changing them reads nothing again.
 *
 * @module analysis/options/samples-options
 */

import { defineOptions } from './option-schema.js';
import { cellsOption } from './cells-option.js';
import { captureField } from '../../utils/field-roles.js';
import { defaultCellTypeField, defaultableFields } from './composition-options.js';
import { matrixOption } from './marker-options.js';

const fieldChoices = context => (context?.categoricalFields ?? []).map(field => ({ value: field.key, label: field.name }));

/**
 * The field named most like the samples as they were taken, other than the
 * cell types' (`utils/field-roles.js` `captureField`): the control and the
 * stimulated sample of one donor are two dots. As one, neither the condition
 * nor a sample far from the rest would show.
 */
function defaultTakenSamples(context) {
  const cellTypes = defaultCellTypeField(context);
  return captureField(defaultableFields(context).filter(field => field.key !== cellTypes));
}

export const SAMPLES_OPTIONS = defineOptions({
  id: 'samples',
  groups: [
    { id: 'cells', title: 'Cells', tip: 'samples-cells' },
    { id: 'map', title: 'Map', tip: 'samples-map' },
  ],
  options: [
    {
      key: 'samples', kind: 'select', names: 'obs', label: 'Samples', tip: 'samples-samples', group: 'essentials',
      means: 'the sample or donor field: each of its categories is a dot of the map',
      default: defaultTakenSamples,
      defaultText: 'The field named most like a sample, library, donor, patient or batch, in that order',
      choices: context => [{ value: '', label: 'Choose…' }, ...fieldChoices(context)],
    },
    {
      key: 'cellTypes', kind: 'select', names: 'obs', label: 'Cell types', tip: 'samples-cell-types', group: 'essentials',
      means: 'the field of cell types: a map of the samples by the expression of each, and one by their shares of them (empty: one map, of every cell)',
      default: context => {
        const field = defaultCellTypeField(context);
        return field === defaultTakenSamples(context) ? '' : field;
      },
      defaultText: 'The coloring field when it is not named like a sample, else the best field named like a cell type, annotation, lineage or cluster, else the first not named like a sample',
      choices: (context, record) => [{ value: '', label: 'None (all cells as one)', stepLabel: 'None' }, ...fieldChoices(context).filter(choice => choice.value !== record?.samples)],
    },
    {
      key: 'fields', kind: 'labelings', numbers: true, automatic: 'every', label: 'Fields', tip: 'samples-fields', group: 'essentials',
      means: 'the fields that may explain where the samples lie; null: every field that has one value in all cells of a sample, at least two values over them and, of categories, at most half as many as samples',
      default: null,
    },
    cellsOption({ tip: 'samples-cells', group: 'cells' }),
    {
      key: 'minCellsPerSample', kind: 'number', label: 'Min cells per sample', stepLabel: 'Min cells/sample', tip: 'samples-cells', group: 'cells',
      means: 'a sample with fewer cells of a type is not on that type\'s map',
      default: 10, min: 1, integer: true,
    },
    matrixOption('map', { automatic: () => 'counts' }),
    {
      key: 'topGenes', kind: 'number', label: 'Most variable genes', stepLabel: 'Genes', tip: 'samples-map', group: 'map',
      means: 'how many of the genes that vary most between the samples a map is made of (DESeq2 plotPCA\'s ntop)',
      default: 500, min: 2, integer: true,
    },
    {
      key: 'components', kind: 'number', label: 'Components', tip: 'samples-map', group: 'map',
      default: 5, min: 2, integer: true,
    },
  ],
});
