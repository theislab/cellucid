/**
 * @fileoverview The options of the Clones analysis.
 *
 * Context (`ui/analysis-types/clones-ui.js`):
 *   categoricalFields  [{key, name, categoryCount, obsm}], as Composition's
 *   colorField         the key of the categorical field the cells are colored by, or null
 *   pages              [{id, name}] the highlight pages
 *   groupsFor(entry, record)  the conditions `reference` names one of; [] while they are read
 *   labelingChoices(entry, record), labelingRefusal(key, record)
 *                      the fields a comparison may adjust for, and why one cannot be
 *
 * Which of a result's numbers its plot shows is the plot's own option
 * (`plots/types/clones-plot.js`), so changing it computes nothing.
 *
 * @module analysis/options/clones-options
 */

import { defineOptions } from './option-schema.js';
import { cellsOption } from './cells-option.js';
import { defaultCellTypeField, defaultableFields } from './composition-options.js';
import { captureField, clonesField, isNeverFirstColoring } from '../../utils/field-roles.js';

const fieldChoices = context => (context?.categoricalFields ?? []).map(field => ({ value: field.key, label: field.name }));

/** None, or any field the other roles do not hold. */
const noneOrFieldExcept = (...taken) => (context, record) => [
  { value: '', label: 'None' }, ...fieldChoices(context).filter(choice => !taken.some(key => record?.[key] === choice.value)),
];

const defaultClones = context => clonesField(defaultableFields(context));

/** The cells' captures: what a clone's size is counted in. */
const defaultSamples = context => captureField(defaultableFields(context).filter(({ key }) => key !== defaultClones(context)));

/** The cell types; none where nothing but the samples or an id is left. */
function defaultGroups(context) {
  const colored = context?.colorField ?? null;
  const field = defaultCellTypeField({ ...context, colorField: colored === null || isNeverFirstColoring(colored) ? null : colored });
  return field === defaultClones(context) || field === defaultSamples(context) || isNeverFirstColoring(field) ? '' : field;
}

const compares = record => record.condition !== '';

export const CLONES_OPTIONS = defineOptions({
  id: 'clones',
  groups: [
    { id: 'cells', title: 'Cells', tip: 'clones-cells' },
    { id: 'test', title: 'Test', tip: 'clones-test' },
  ],
  options: [
    {
      key: 'clones', kind: 'select', names: 'obs', label: 'Clones', tip: 'clones-clones', group: 'essentials',
      means: 'the field that says which clone each T or B cell is of; a cell with no value has none',
      default: defaultClones,
      defaultText: 'The field named clone, clone_id, clonotype_id, clonotype or as scRepertoire names it (CTstrict), in that order',
      choices: context => [{ value: '', label: 'Choose…' }, ...fieldChoices(context)],
    },
    {
      key: 'groups', kind: 'select', names: 'obs', label: 'Groups', tip: 'clones-groups', group: 'essentials',
      means: 'the groups of cells (cell types, tissues) whose expansion is told apart and whose clones are compared (empty: every cell as one)',
      default: defaultGroups,
      defaultText: 'The coloring field when it is not named like a sample or a clone, else the best field named like a cell type, annotation, lineage or cluster',
      choices: (context, record) => [{ value: '', label: 'None (all cells as one)', stepLabel: 'None' }, ...noneOrFieldExcept('clones', 'samples')(context, record).slice(1)],
    },
    {
      key: 'samples', kind: 'select', names: 'obs', label: 'Samples', tip: 'clones-samples', group: 'essentials',
      means: 'the field a clone\'s size is counted within and the replicate the test runs across: the sample; the donor, where clones are followed over a donor\'s samples (Groups: tissue) or each donor is compared with itself (empty: every cell as one sample, no test)',
      default: defaultSamples,
      defaultText: 'The field named most like a sample, library, donor or batch, in that order; else None',
      choices: noneOrFieldExcept('clones', 'groups'),
    },
    {
      key: 'condition', kind: 'select', names: 'obs', label: 'Condition', tip: 'clones-condition', group: 'essentials',
      means: 'a field whose groups of samples are compared (empty: no test)',
      default: '', defaultText: 'None',
      choices: noneOrFieldExcept('clones', 'groups', 'samples'),
    },
    {
      key: 'reference', kind: 'select', categoryOf: 'condition', label: 'Reference', tip: 'clones-reference', group: 'essentials',
      means: 'a category of Condition (healthy, untreated) every other one is compared with by itself; of two, it says which is over which (empty: of more than two, only whether any differs)',
      default: '', defaultText: 'None',
      when: compares,
      choices: (context, record) => {
        const groups = context?.groupsFor?.({ key: 'reference' }, record) ?? [];
        return groups.length === 0 && (record?.reference ?? '') !== '' ? null : [{ value: '', label: 'None' }, ...groups.map(({ id, name }) => ({ value: id, label: name }))];
      },
    },
    {
      key: 'adjustFor', kind: 'labelings', numbers: true, automatic: 'none', label: 'Adjust for', tip: 'clones-adjust-for', group: 'essentials',
      means: 'fields of the samples (sex, site, batch, age) taken out of the comparison as terms of the linear model; none may tell the conditions apart by itself',
      default: null,
      when: compares,
    },
    cellsOption({ tip: 'clones-cells', group: 'cells' }),
    {
      key: 'expandedFrom', kind: 'number', label: 'Expanded from', tip: 'clones-expanded', group: 'cells',
      means: 'a clone is expanded when it has so many cells or more in one sample',
      default: 2, min: 2, integer: true,
    },
    {
      key: 'minCells', kind: 'number', label: 'Min cells per sample', stepLabel: 'Min cells/sample', tip: 'clones-min-cells', group: 'cells',
      means: 'a sample with fewer cells of a group that have a clone is left out of that group: fewer say too little of how its clones are',
      default: 100, min: 2, integer: true,
    },
    {
      key: 'paired', kind: 'boolean', label: 'Pair samples', stepLabel: 'Paired', tip: 'clones-paired', group: 'test',
      means: 'true (at least 3 samples with enough cells in several conditions): each is compared with itself, the others are left out',
      default: false,
      when: compares,
    },
    {
      key: 'correction', kind: 'segmented', label: 'Multiple testing', stepLabel: 'Adjust', tip: 'clones-test', group: 'test',
      means: 'over the groups tested, for each of the two numbers by itself',
      default: 'bh',
      choices: [{ value: 'bh', label: 'BH' }, { value: 'bonferroni', label: 'Bonferroni' }],
      when: compares,
    },
  ],
});
