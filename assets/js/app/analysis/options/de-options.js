/**
 * @fileoverview The options of Differential expression.
 *
 * Context (`DEAnalysisUI._getOptionsContext`):
 *   pages              [{id, name}] (pages and their "rest of" pages)
 *   categoricalFields  [{key, categoryCount, obsm}] with two or more
 *                      categories, or named by an option now (obsm null for
 *                      a column of `obs`)
 *   numberFields       [{key}] the numeric columns of `obs`, and the
 *                      categorical ones whose categories are all numbers
 *   labelingChoices(entry, record), labelingRefusal(key, record)
 *                      the fields Adjust for takes, and why one is not
 *   groupsFor(entry, record)  the categories of the field the option reads
 *                      (`field` for A, B, Groups and Reference,
 *                      `withinField` for Within and the two responses):
 *                      [{id, name, count, color}]
 *   referenceOfTwo(record)  the group two are compared by where none is
 *                      chosen (`reference-option.js`)
 *   geneFamilyCounts, hasHighlyVariable, expressionMatrices  as for marker genes
 *
 * Compare asks one of three questions: two groups (pages, or categories of a
 * field), what several groups do (whether any of them differs, and with a
 * Reference how each other one differs from it), or how a gene changes with
 * a number. Replicates: '' (cells are the observations, two groups only) or
 * a categorical sample field: each sample's cells of a group one observation
 * of a linear model (`stats/across-samples.js`), which can be adjusted for
 * fields of the samples, paired, and made of each category of a field alone,
 * or of one category's response less another's; of counts, fit as log-CPM
 * (limma-trend) or as counts (edgeR's quasi-likelihood).
 *
 * Display options (the volcano re-drawn, nothing tested again): maxAdjP,
 * minLog2FC, minPct, labels, labelGenes, foldChangeLimit; and forecast,
 * which draws what more donors would find in its place
 * (`stats/donor-forecast.js`), of forecastChange at forecastP.
 *
 * @module analysis/options/de-options
 */

import { CELL_SCOPE_MEANS, defineOptions } from './option-schema.js';
import { cellScopeParts } from '../shared/cell-scope.js';
import { defaultCellTypeField, defaultableFields } from './composition-options.js';
import { cellScopeChoices, cellsOption } from './cells-option.js';
import { geneFilterOptions, matrixOption, testOptions } from './marker-options.js';
import { identityField, referenceAmong } from '../../utils/field-roles.js';
import { REFERENCE_DEFAULT, referenceChoices } from './reference-option.js';
import { createRestOfPageId, isRestOfPageId } from '../shared/page-derivation-utils.js';
import { PAGES } from '../../../words/data-names.js';

/** The pages a group may be; "Choose…" first while it is none (its page was deleted). */
const pageChoices = key => (context, record) => [
  ...(record?.[key] === '' ? [{ value: '', label: 'Choose…' }] : []),
  ...(context?.pages ?? []).map(page => ({ value: page.id, label: page.name })),
];
/** The categories one of the two responses may be in; null while they are not known, as `referenceGroup` of marker genes. */
const responseChoices = key => (context, record) => (context?.groupsKnown?.(record) === false ? null : [
  { value: '', label: 'Choose…' },
  ...(context?.groupsFor?.({ key }, record) ?? []).map(group => ({ value: group.id, label: group.name })),
]);
/**
 * Group A and Group B, its reference: of two highlight pages or more holding cells, the one named like a control, else
 * the first, and in Group A the first of the others; of one, it and the rest of it; of none, what there is.
 */
function firstPages(context) {
  const pages = context?.pages ?? [];
  const own = pages.filter(({ id }) => !isRestOfPageId(id));
  if (own.length > 1) {
    const reference = own[referenceAmong(own.map(({ name }) => name))];
    return [own.find(page => page !== reference).id, reference.id];
  }
  const [{ id: first } = pages[0] ?? { id: '' }] = own;
  const rest = createRestOfPageId(first);
  return [first, pages.some(({ id }) => id === rest) ? rest : first];
}
const fieldChoices = context => (context?.categoricalFields ?? []).map(field => ({ value: field.key, label: field.key }));
/** Whether each category of a field is tested by itself. */
export const withinEach = record => cellScopeParts(record.within).named === 'each';
/** Whether the groups are kept to the categories of a field, together or each by itself. */
export const withinCategories = record => withinEach(record) || cellScopeParts(record.within).named === 'category';
/** Whether the comparison is between Group A and Group B. */
const twoGroups = record => record.compare === 'pages' || record.compare === 'categories';
/** Whether what the comparison finds in one category of a field is compared with what it finds in another. */
export const twoResponses = record => cellScopeParts(record.within).named === 'against';
/** Whether each sample is an observation, not each cell. */
const acrossSamples = record => record.replicates !== '';
/** The matrix: left to Automatic, the counts across samples. */
const MATRIX = matrixOption('test', { automatic: record => (acrossSamples(record) ? 'counts' : 'mapped') });
/** Whether the matrix a run reads holds counts, as its choice says; null where the context names no matrices. */
const readsCounts = (context, record) => (MATRIX.choices(context, record) ?? [])
  .find(choice => choice.value === record.matrix || choice.aliases?.includes(record.matrix))?.counts ?? null;
/** Whether several groups are each compared with one of them. */
const withReference = record => record.compare === 'any' && (record.reference ?? '') !== '';
/** Whether a comparison is of two groups: Group A with Group B, or each of several with the reference. */
const comparesTwo = record => (twoGroups(record) && !twoResponses(record)) || withReference(record);
/** Whether the person says what of a sample with cells in several of the groups, or at several values of the number: two responses take each donor as its samples tell. */
const pairable = record => acrossSamples(record) && !twoResponses(record);
/** Whether the samples' counts are summed; true too where the context does not say what the matrix holds. */
const sumsCounts = (context, record) => acrossSamples(record) && readsCounts(context, record) !== false;
/** Whether a run can say what more donors would find (`donor-forecast.js` `forecastsDonors`). */
const forecastsDonors = (context, record) => twoGroups(record) && !twoResponses(record) && sumsCounts(context, record) && record.sampleTest === 'limma-trend' && record.minChange === 0;

export const DE_OPTIONS = defineOptions({
  id: 'differential',
  groups: [
    { id: 'cells', title: 'Cells', tip: 'analysis-groups-and-cells' },
    { id: 'test', title: 'Test', tip: 'analysis-test-options' },
    { id: 'filters', title: 'Filters', tip: 'analysis-filters' },
    { id: 'labels', title: 'Volcano plot', tip: 'analysis-volcano-plot' },
    { id: 'donors', title: 'Enough donors?', tip: 'analysis-enough-donors' },
  ],
  options: [
    {
      key: 'compare', kind: 'select', label: 'Compare', tip: 'analysis-compare', group: 'essentials',
      // Pages compare two choices of `pages` (those holding cells): with
      // fewer, nothing could run, so the form opens on Categories.
      default: context => ((context?.pages?.length ?? 0) >= 2 ? 'pages' : 'categories'),
      defaultText: 'Pages when two pages hold cells, else Categories',
      means: 'pages or categories: Group A against Group B; any: several categories of Field: which genes differ among them, and with Reference how each differs from that one; number: how each gene changes for one more of Number (age, dose, days). any and number are tested across samples: name Replicates',
      choices: [
        { value: 'pages', label: PAGES },
        { value: 'categories', label: 'Categories' },
        { value: 'any', label: 'Several groups' },
        { value: 'number', label: 'A number' },
      ],
    },
    {
      key: 'pageA', kind: 'select', label: 'Group A', tip: 'analysis-differential', group: 'essentials',
      default: context => firstPages(context)[0],
      defaultText: 'The first page that is not Group B, or the only one',
      when: record => record.compare === 'pages',
      choices: pageChoices('pageA'),
      pages: true,
    },
    {
      key: 'pageB', kind: 'select', label: 'Group B', tip: 'analysis-differential', group: 'essentials',
      default: context => firstPages(context)[1],
      defaultText: 'The page named like a control, else the first, or the rest of the only one',
      when: record => record.compare === 'pages',
      choices: pageChoices('pageB'),
      pages: true,
    },
    {
      key: 'field', kind: 'select', names: 'obs', label: 'Field', tip: 'analysis-differential', group: 'essentials',
      default: defaultCellTypeField,
      defaultText: 'The coloring field when it is not named like a sample, else the best field named like a cell type, annotation, lineage or cluster, else the first not named like a sample',
      when: record => record.compare === 'categories' || record.compare === 'any',
      choices: fieldChoices,
    },
    {
      key: 'categoriesA', kind: 'groups', categoryOf: 'field', alone: true, label: 'Group A', tip: 'analysis-differential', group: 'essentials',
      default: { mode: 'subset', ids: [] },
      defaultText: 'None',
      when: record => record.compare === 'categories',
    },
    {
      // Every category beside Group A's is the rest of the cells: its list leaves A's categories out.
      key: 'categoriesB', kind: 'groups', categoryOf: 'field', without: 'categoriesA', alone: true, label: 'Group B', tip: 'analysis-differential', group: 'essentials',
      default: { mode: 'subset', ids: [] },
      defaultText: 'None',
      allLabel: 'The rest',
      means: 'the reference; of mode all the rest, every category not in Group A (one group against the rest)',
      when: record => record.compare === 'categories',
      check(value, { categoriesA: a }) {
        const both = value.mode === 'subset' && a?.mode === 'subset' ? value.ids.filter(id => a.ids.includes(id)) : [];
        return both.length === 0 ? null : `Group B cannot hold what Group A does: ${both.map(id => `"${id}"`).join(', ')}`;
      },
    },
    {
      key: 'groups', kind: 'groups', categoryOf: 'field', alone: true, label: 'Groups', tip: 'analysis-compare', group: 'essentials',
      default: { mode: 'all' },
      when: record => record.compare === 'any',
    },
    {
      key: 'reference', kind: 'select', categoryOf: 'field', label: 'Reference', tip: 'analysis-reference', group: 'essentials',
      means: 'a category of Field (healthy, untreated) every other one of Groups is compared with by itself, in one model of them all, its p-values corrected within that comparison; it takes part whether Groups holds it or not (empty: of two groups, the one named like a control, else the first listed; of more, only whether any differs)',
      default: '',
      defaultText: REFERENCE_DEFAULT,
      when: record => record.compare === 'any',
      choices: referenceChoices,
    },
    {
      key: 'number', kind: 'select', names: 'obs', label: 'Number', tip: 'analysis-compare', group: 'essentials',
      default: '',
      defaultText: 'None chosen',
      means: 'a number of the samples: the same in every cell of one (age, dose), or, with paired, one that changes within each (days since, of donors sampled several times), followed there',
      when: record => record.compare === 'number',
      choices: context => [
        { value: '', label: 'Choose…' },
        ...(context?.numberFields ?? []).map(field => ({ value: field.key, label: field.key })),
      ],
    },
    {
      key: 'replicates', kind: 'select', names: 'obs', label: 'Replicates', tip: 'analysis-replicates', group: 'essentials',
      means: 'empty: each cell an observation; or a sample or donor field: pseudobulk, each sample\'s cells of a group one observation (counts: its raw summed counts, TMM-normalized log-CPM; otherwise its mean), tested across samples as Test says (the test to trust when groups come from different donors)',
      default: '',
      defaultText: 'None (cells)',
      choices: context => [{ value: '', label: 'None (cells)' }, ...fieldChoices(context)],
    },
    {
      key: 'adjustFor', kind: 'labelings', numbers: true, automatic: 'none', label: 'Adjust for', tip: 'analysis-adjust-for', group: 'essentials',
      means: 'fields of the samples (sex, site, batch, age) taken out of the comparison as terms of the linear model; none may tell the groups apart by itself',
      default: null,
      when: acrossSamples,
    },
    cellsOption({
      key: 'within', label: 'Within', tip: 'analysis-groups-and-cells', group: 'cells',
      means: `${CELL_SCOPE_MEANS}, category (the cells of Within categories of Within field), each (every one of those categories tested by itself, in one run: needs Replicates) or against (which genes change more, or otherwise, in one category than in another, the test of the difference: Response in less Less that in; two groups or a number; needs Replicates and raw counts, and is edgeR's quasi-likelihood whatever Test says), of each too only the visible cells while the view hides cells (a step: visible:category, all:each)`,
      choices: context => [...cellScopeChoices(context), { value: 'category', label: 'Categories of a field', stepLabel: 'Categories' }, { value: 'each', label: 'Each category of a field', stepLabel: 'Each category' }, { value: 'against', label: 'One category against another', stepLabel: 'One against another' }],
    }),
    {
      key: 'withinField', kind: 'select', names: 'obs', label: 'Within field', tip: 'analysis-groups-and-cells', group: 'cells',
      // Whatever the view is colored by: often what is compared, which cannot be the field the cells are kept to.
      default: context => identityField(defaultableFields(context)),
      defaultText: 'The best field named like a cell type, annotation, lineage or cluster, else the first not named like a sample',
      when: record => withinCategories(record) || twoResponses(record),
      choices: fieldChoices,
    },
    {
      key: 'responseIn', kind: 'select', categoryOf: 'withinField', label: 'Response in', tip: 'analysis-responses', group: 'cells',
      means: 'a category of Within field, by name: the comparison\'s change in it, less that in Less that in, is what is tested',
      default: '',
      defaultText: 'None chosen',
      when: twoResponses,
      choices: responseChoices('responseIn'),
    },
    {
      key: 'lessThatIn', kind: 'select', categoryOf: 'withinField', label: 'Less that in', tip: 'analysis-responses', group: 'cells',
      means: 'a category of Within field, by name: the one Response in is read against',
      default: '',
      defaultText: 'None chosen',
      when: twoResponses,
      choices: responseChoices('lessThatIn'),
    },
    {
      key: 'withinCategories', kind: 'groups', categoryOf: 'withinField', alone: true, label: 'Within categories', stepLabel: 'Within', tip: 'analysis-groups-and-cells', group: 'cells',
      default: { mode: 'all' },
      when: withinCategories,
    },
    {
      key: 'minCells', kind: 'number', label: 'Min cells per group', stepLabel: 'Min cells', tip: 'analysis-small-groups', group: 'cells',
      default: 10, min: 2, integer: true,
    },
    {
      key: 'sampleTest', kind: 'select', label: 'Test', tip: 'analysis-sample-test', group: 'test',
      means: 'limma-trend: a linear model of the samples\' log-CPM (seconds). quasi-likelihood: edgeR\'s model of the counts themselves (estimateDisp, glmQLFit, glmQLFTest), which holds when the groups\' samples are of very different depth, and takes many times longer',
      default: 'limma-trend',
      // Two responses are compared by the quasi-likelihood alone (`stats/quasi-likelihood.js`).
      when: (record, context) => sumsCounts(context, record) && !twoResponses(record),
      choices: [
        { value: 'limma-trend', label: 'limma-trend' },
        { value: 'quasi-likelihood', label: 'edgeR quasi-likelihood', stepLabel: 'Quasi-likelihood' },
      ],
    },
    {
      // A sample with fewer of a group's cells is left out of that side: its
      // mean is mostly noise, and every sample weighs the same.
      key: 'minCellsPerSample', kind: 'number', label: 'Min cells per sample', stepLabel: 'Min cells/sample', tip: 'analysis-replicates', group: 'test',
      default: 10, min: 1, integer: true,
      when: acrossSamples,
    },
    {
      // On counts, the genes edgeR's filterByExpr keeps, as the edgeR and
      // limma guides filter before the fit (`stats/pseudobulk.js`).
      key: 'filterByExpression', kind: 'boolean', label: 'Filter by expression', stepLabel: 'Expression filter', tip: 'analysis-filter-by-expression', group: 'test',
      means: 'true: on a matrix of counts, only the genes edgeR filterByExpr keeps are tested (a CPM of 10 / the median library size × 10⁶ or more in the smallest group\'s worth of samples, 15 counts in all), the rest untested; the result\'s about says how many were kept. false: every gene with a count is tested',
      default: true,
      when: acrossSamples,
      // Any other matrix has no counts to filter by: every gene is fit.
      off: (context, record) => (readsCounts(context, record) === false ? 'needs counts' : null),
    },
    {
      // The same donors in both groups (two organs of one fetus), or at
      // several values of the number (days): the donor blocked in the linear
      // model, its own level taken out (`stats/pseudobulk.js`).
      key: 'paired', kind: 'boolean', label: 'Pair samples', stepLabel: 'Paired', tip: 'analysis-paired', group: 'test',
      means: 'true: the sample (donor) is a blocking factor, limma ~ donor + group over the samples with cells in both groups (of any difference: in several), samples in one group only left out unless kept (keepUnpaired); of a number, ~ donor + number, each sample\'s cells at one value an observation, the change taken alike in every donor; the result\'s about says how many samples are paired',
      default: false,
      when: pairable,
    },
    {
      // Donors in one group, or with one value, beside those in several: one correlation in place of a level for each donor.
      key: 'keepUnpaired', kind: 'boolean', label: 'Keep unpaired samples', stepLabel: 'Kept unpaired', tip: 'analysis-paired', group: 'test',
      means: 'of paired samples: true: samples with cells in one group only (or one value of the number) take part too, and the samples of a donor share one correlation, estimated over every gene (limma duplicateCorrelation, then lmFit with block and correlation), in place of a level of its own. false: they are left out',
      default: false,
      when: (record, context) => pairable(record) && record.paired && !(sumsCounts(context, record) && record.sampleTest === 'quasi-likelihood'),
    },
    {
      // limma's treat: a gene is found when its change is beyond this, not when it is merely not nothing.
      key: 'minChange', kind: 'number', label: 'Smallest change tested', stepLabel: 'Smallest change', tip: 'analysis-smallest-change', group: 'test',
      means: 'a log2 fold change (counts): a gene is tested for changing by more than this, limma\'s treat, instead of for any change; of several groups, in each one\'s comparison with the Reference. 0: any change',
      default: 0, min: 0,
      when: (record, context) => sumsCounts(context, record) && record.sampleTest === 'limma-trend' && (record.compare !== 'any' || withReference(record)) && !twoResponses(record),
    },
    // The method and p-value convention are of tests between cells: samples have
    // Test in their place.
    // Of counts, any difference or a number, its change is the model's own,
    // whatever Fold change from says.
    ...testOptions('test').map(entry => {
      if (entry.key === 'matrix') return MATRIX;
      if (entry.key === 'foldChange') return { ...entry, when: (record, context) => !acrossSamples(record) || (comparesTwo(record) && readsCounts(context, record) !== true) };
      return entry.key === 'method' || entry.key === 'pConvention'
        ? { ...entry, when: (record, context) => !acrossSamples(record) && (entry.when === undefined || entry.when(record, context)) }
        : entry;
    }),
    {
      key: 'maxAdjP', kind: 'number', label: 'Max adjusted p', stepLabel: 'Max adj. p', tip: 'analysis-filters', group: 'filters',
      default: 0.05, min: 0, max: 1,
    },
    {
      key: 'minLog2FC', kind: 'number', label: 'Min |log2FC|', tip: 'analysis-filters', group: 'filters',
      default: 1, min: 0,
      // A change for one more of a number is as small as its unit: no cutoff of a fold change fits it.
      when: record => record.compare !== 'number',
    },
    {
      key: 'minPct', kind: 'number', label: 'Min % expressing in any group', stepLabel: 'Min %', tip: 'analysis-filters', group: 'filters',
      default: 0, min: 0, max: 100,
    },
    ...geneFilterOptions('filters'),
    {
      key: 'labels', kind: 'number', label: 'Strongest genes to name', stepLabel: 'Names', tip: 'analysis-volcano-plot', group: 'labels',
      default: 15, min: 0, integer: true,
    },
    {
      key: 'labelGenes', kind: 'text', genes: true, label: 'Always name', tip: 'analysis-volcano-plot', group: 'labels',
      means: 'gene names, separated by commas or spaces: named on the plot whatever their p and fold change, beside the strongest',
      default: '',
      defaultText: 'None',
    },
    {
      key: 'foldChangeLimit', kind: 'number', label: 'Fold change axis to ±', tip: 'analysis-volcano-plot', group: 'labels',
      means: 'the log2 fold change the plot\'s x axis ends at on both sides, genes past it drawn at its ends; 0: past every gene that passes the filters',
      default: 0, min: 0,
      defaultText: '0 (as the genes past the filters need)',
    },
    {
      key: 'forecast', kind: 'boolean', label: 'Plot for more donors', stepLabel: 'Forecast', tip: 'analysis-enough-donors', group: 'donors',
      means: 'true: in the volcano\'s place, the share of the genes tested in which a change of forecastChange would be found at p below forecastP, by the samples a group, from what this comparison learned of the genes; the result\'s about says it (enough_donors) either way',
      default: false,
      when: (record, context) => forecastsDonors(context, record),
    },
    {
      key: 'forecastChange', kind: 'number', label: 'Fold change to find', stepLabel: 'To find', tip: 'analysis-enough-donors', group: 'donors',
      means: 'a fold change, up or down: 2 is twice or half',
      default: 2, above: 1,
      when: (record, context) => forecastsDonors(context, record),
    },
    {
      key: 'forecastP', kind: 'number', label: 'Found at p below', stepLabel: 'Found at p', tip: 'analysis-enough-donors', group: 'donors',
      means: 'the p-value, before multiple testing, a gene is found below; 0.001 is near what an adjusted p of 0.05 asks when some hundreds of genes differ',
      default: 0.001, above: 0, max: 1,
      when: (record, context) => forecastsDonors(context, record),
    },
  ],
});

/** Options that re-draw a DE result without testing again. */
export const DE_DISPLAY_KEYS = Object.freeze(['maxAdjP', 'minLog2FC', 'minPct', 'labels', 'labelGenes', 'foldChangeLimit', 'forecast', 'forecastChange', 'forecastP']);
