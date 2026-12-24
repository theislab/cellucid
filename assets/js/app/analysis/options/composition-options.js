/**
 * @fileoverview The options of the Composition analysis.
 *
 * Context (`ui/analysis-types/composition-ui.js`):
 *   categoricalFields  [{key, name, categoryCount, obsm}] (categoryCount
 *                      null until the field is read; obsm null for a
 *                      column of `obs`)
 *   numbers            [{key}] the numbers of the cells, of which a sample's
 *                      can be followed
 *   writesNumbers(key) whether a categorical field's categories are numbers
 *                      ("0", "7", "28"); null until they are read
 *   colorField         the key of the categorical field the cells are
 *                      colored by, or null
 *   pages              [{id, name}] the highlight pages
 *   groupsFor(entry, record)  the categories an option names some of: the
 *                      cell types, or for `reference` the conditions; []
 *                      while they are being read
 *   referenceOfTwo(record)  the condition two are compared by where none is
 *                      chosen (`reference-option.js`)
 *
 * @module analysis/options/composition-options
 */

import { defineOptions } from './option-schema.js';
import { cellsOption } from './cells-option.js';
import { REFERENCE_DEFAULT, referenceChoices } from './reference-option.js';
import { sampleFieldRank } from '../../../utils/field-names.js';
import { identityField, sampleField } from '../../utils/field-roles.js';

/**
 * The multiple-testing corrections as a form's two buttons, narrow enough for
 * the narrowest sidebar; a result names them whole (`marker-options.js`
 * `CORRECTION_LABELS`).
 */
export const CORRECTION_CHOICES = Object.freeze([
  { value: 'bh', label: 'BH' },
  { value: 'bonferroni', label: 'Bonferroni' },
]);

/**
 * The categorical fields a default may take: the columns of `obs`, as a
 * dataset's launch defaults name them. A column of an `obsm` frame is
 * offered, and taken when chosen by hand.
 */
export function defaultableFields(context) {
  return (context?.categoricalFields ?? []).filter(field => (field.obsm ?? null) === null);
}

function fieldChoices(context) {
  return (context?.categoricalFields ?? []).map(field => ({ value: field.key, label: field.name }));
}

/** None, or any field the other roles do not hold. */
function noneOrFieldExcept(...taken) {
  return (context, record) => [
    { value: '', label: 'None' },
    ...fieldChoices(context).filter(choice => !taken.some(key => record?.[key] === choice.value))
  ];
}

/** The same, then the numbers: the two under a heading each where there are both. */
function noneOrFieldOrNumber(...taken) {
  return (context, record) => {
    const [none, ...fields] = noneOrFieldExcept(...taken)(context, record);
    const numbers = (context?.numbers ?? []).map(({ key }) => ({ value: key, label: key, group: 'Numbers' }));
    return numbers.length === 0 ? [none, ...fields] : [none, ...fields.map(field => ({ ...field, group: 'Categories' })), ...numbers];
  };
}

/**
 * The field of cell types: the coloring field when it is categorical and not
 * named like a sample; else, among the columns of `obs` ({@link defaultableFields}),
 * the best-ranked identity name (cell type, annotation, lineage, cluster:
 * `utils/field-roles.js`); else the first not named like a sample, an id or
 * a quality flag; with two or more categories where there is one.
 */
export function defaultCellTypeField(context) {
  const fields = context?.categoricalFields ?? [];
  if (fields.length === 0) return '';
  // The coloring field, unless it reads as samples (a view colored by donor).
  if (
    context.colorField &&
    sampleFieldRank(context.colorField) === null &&
    fields.some(field => field.key === context.colorField)
  ) {
    return context.colorField;
  }
  return identityField(defaultableFields(context));
}

/**
 * The best-ranked field named like a donor, patient, sample, library or
 * batch (`utils/field-names.js` `sampleFieldRank`) that is not the cell
 * types' field; else none.
 */
export function defaultSampleField(context) {
  return sampleField(defaultableFields(context), defaultCellTypeField(context));
}

/** Whether samples are compared, those of several conditions or along a number: only then is there a test across samples. */
const acrossSamples = record => record.samples !== '' && record.condition !== '';

/**
 * Whether Condition is followed as a number of the samples: a number of the
 * cells' fields, or a field whose categories write numbers, chosen to be read
 * so (`compareAs`).
 *
 * @param {Object} record
 * @param {Object} [context]
 * @returns {boolean}
 */
export function followsNumber(record, context) {
  if (record.condition === '') return false;
  if (context?.numbers?.some(({ key }) => key === record.condition)) return true;
  return record.compareAs === 'number' && context?.writesNumbers?.(record.condition) !== false;
}

/** Whether Condition's categories can be read as numbers: asked where they write them, and while a choice of it waits for them. */
const readAsNumbers = (record, context) => record.condition !== '' && !(context?.numbers ?? []).some(({ key }) => key === record.condition) &&
  (context?.writesNumbers === undefined || (context.writesNumbers(record.condition) ?? record.compareAs === 'number'));

export const compositionOptions = defineOptions({
  id: 'composition',
  groups: [
    { id: 'cells', title: 'Cells', tip: 'composition-cells' },
    { id: 'test', title: 'Test', tip: 'composition-test' },
    { id: 'display', title: 'Display', tip: 'composition-display' }
  ],
  options: [
    {
      key: 'cellTypes',
      kind: 'select', names: 'obs',
      label: 'Cell types',
      tip: 'composition-cell-types',
      group: 'essentials',
      default: defaultCellTypeField,
      defaultText: 'The coloring field when it is not named like a sample, else the best field named like a cell type, annotation, lineage or cluster, else the first not named like a sample',
      choices: fieldChoices,
      check: value => (value === '' ? 'Choose the field that holds the cell types' : null)
    },
    {
      key: 'samples',
      kind: 'select', names: 'obs',
      label: 'Samples',
      tip: 'composition-samples',
      group: 'essentials',
      means: 'a sample or donor field: the replicate the tests run across (empty: none)',
      default: defaultSampleField,
      defaultText: 'The other field named most like a donor, patient, sample, library or batch, in that order; else None',
      choices: noneOrFieldExcept('cellTypes')
    },
    {
      key: 'condition',
      kind: 'select', names: 'obs',
      label: 'Condition',
      tip: 'composition-condition',
      group: 'essentials',
      means: 'a categorical field whose groups are compared, or a number of the samples (age, dose, days), along which each cell type\'s share is followed: its change for one more of the number, steady over all of it (empty: no test)',
      default: '',
      defaultText: 'None',
      choices: noneOrFieldOrNumber('cellTypes', 'samples')
    },
    {
      // Days or doses kept as text: groups to compare, or one number to follow.
      key: 'compareAs',
      kind: 'segmented',
      label: 'Compare as',
      stepLabel: 'As',
      tip: 'composition-compare-as',
      group: 'essentials',
      means: 'of a Condition whose categories write numbers (days 0, 7, 28): groups compares them, number follows the number',
      default: 'groups',
      choices: [
        { value: 'groups', label: 'Groups' },
        { value: 'number', label: 'A number' }
      ],
      when: readAsNumbers
    },
    {
      key: 'reference',
      kind: 'select', categoryOf: 'condition',
      label: 'Reference',
      tip: 'composition-reference',
      group: 'essentials',
      means: 'a category of Condition (healthy, untreated) every other one is compared with by itself, in one model of them all, its p-values corrected within that comparison; a change above 0 is more in the other (empty: of two, the one named like a control, else the first listed; of more, only whether any differs)',
      default: '',
      defaultText: REFERENCE_DEFAULT,
      when: (record, context) => record.condition !== '' && !followsNumber(record, context),
      choices: referenceChoices
    },
    {
      key: 'adjustFor', kind: 'labelings', numbers: true, automatic: 'none',
      label: 'Adjust for',
      tip: 'composition-adjust-for',
      group: 'essentials',
      means: 'fields of the samples (sex, site, batch, age) taken out of the comparison as terms of the linear model (logit, clr); none may tell the conditions apart by itself',
      default: null,
      when: acrossSamples
    },
    cellsOption({ tip: 'composition-cells', group: 'cells' }),
    {
      key: 'onlyTypes',
      kind: 'groups',
      categoryOf: 'cellTypes',
      label: 'Only these cell types',
      stepLabel: 'Only types',
      tip: 'composition-only-types',
      group: 'cells',
      default: { mode: 'all' }
    },
    {
      key: 'method',
      kind: 'select',
      label: 'Test',
      tip: 'composition-test',
      group: 'test',
      means: 'logit: propeller, a linear model of logit proportions across samples, variances shared between the cell types (moderated t, of a number too, or F of more than two conditions); clr: the same of centered log-ratios; rank: Wilcoxon or Kruskal–Wallis of the proportions, which adjusts for nothing',
      default: 'logit',
      choices: [
        { value: 'logit', label: 'Logit proportions (propeller)', stepLabel: 'Propeller' },
        {
          value: 'rank', label: 'Ranks of proportions', stepLabel: 'Ranks',
          unusable: (context, record) => (followsNumber(record, context) ? 'ranks follow no number' : (record.adjustFor ?? []).length === 0 ? null : 'ranks adjust for nothing')
        },
        { value: 'clr', label: 'Centered log-ratio', stepLabel: 'CLR' }
      ],
      when: acrossSamples
    },
    {
      // The same donors in several conditions (two organs of one fetus), or
      // seen several times along a number (days): each compared with itself
      // (`stats/composition-tests.js`).
      key: 'paired',
      kind: 'boolean',
      label: 'Pair samples',
      stepLabel: 'Paired',
      tip: 'composition-paired',
      group: 'test',
      means: 'true (at least 3 samples with cells in both conditions, or in two or more of several): each is compared with itself, the others are left out; each cell type is tested over the samples holding its cells, not in fewer than 3 (test: too few pairs); logit and clr: the sample is a term of the model, of any number of conditions; rank: Wilcoxon signed-rank, of two. Along a number measured several times in each sample (days, in Samples the donor): a sample\'s cells at each value are one observation, and the number is followed within each. The result\'s about says how many samples could be paired',
      default: false,
      when: acrossSamples
    },
    {
      key: 'correction',
      kind: 'segmented',
      label: 'Multiple testing',
      stepLabel: 'Adjust',
      tip: 'composition-correction',
      group: 'test',
      default: 'bh',
      choices: CORRECTION_CHOICES,
      when: record => record.condition !== ''
    },
    {
      key: 'barsBy',
      kind: 'segmented',
      label: 'Bars per',
      tip: 'composition-display',
      group: 'display',
      default: 'sample',
      choices: [
        { value: 'sample', label: 'Sample' },
        { value: 'condition', label: 'Condition' }
      ],
      when: (record, context) => acrossSamples(record) && !followsNumber(record, context)
    },
    {
      key: 'order',
      kind: 'select',
      label: 'Cell type order',
      stepLabel: 'Order',
      tip: 'composition-display',
      group: 'display',
      default: 'field',
      choices: [
        { value: 'field', label: 'As in the legend' },
        { value: 'abundance', label: 'Most abundant first', stepLabel: 'Abundance' },
        {
          value: 'change', label: 'Largest change first', stepLabel: 'Most changed',
          // The change is a test's: without one the types would stand as in the legend.
          unusable: (_context, record) => (record.samples !== '' && record.condition !== '' ? null : 'needs samples and a condition')
        }
      ]
    },
    {
      key: 'values',
      kind: 'segmented',
      label: 'Show',
      tip: 'composition-display',
      group: 'display',
      default: 'proportion',
      choices: [
        { value: 'proportion', label: 'Proportions' },
        { value: 'count', label: 'Cell counts' }
      ]
    }
  ]
});

/** Options that change only how a result is drawn, never what is computed. */
export const COMPOSITION_DISPLAY_OPTIONS = Object.freeze(['barsBy', 'order', 'values']);
