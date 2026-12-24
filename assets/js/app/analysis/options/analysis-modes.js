/**
 * @fileoverview Every analysis the Analysis panel offers, once: its id (the
 * panel's mode), the name actions and tools call it by, its title (and
 * `stepName`, the shorter name a history step's label gives one whose title
 * is too wide for the history's narrowest row), the section of the panel's accordion its row stands in, the tip its (i) opens
 * (`ui/components/info-tips.js`), its options schema (null for the
 * analyses without a Run button, which follow their pages and say what
 * their settings name of the data in `follows`, and which cells they draw
 * in `cells`, instead), when it compares the highlight pages chosen in it
 * (`pages`: `options => boolean`; an analysis without it compares none, and
 * one that names some in its options holds those there), and for an
 * analysis that keeps a result, which keys of the result it saves hold what
 * it computed (`computed`; null: every key). The other keys hold how the
 * result is drawn, which a display option changes with no run: a history
 * step that ran the analysis is compared by the computed keys alone
 * (`app/state/domains/analysis.js` `analysisPart`). An analysis whose
 * numbers are Compute's says which steps a run takes first (`computes`:
 * `(options, scored) => [{type, params}]`, Gene signature's scores):
 * `analysis.run` requires them (`analysis/actions.js`), each a step of its
 * own, and the analysis reads what they made. An analysis that reads the
 * result of another one, the panel's, says which its options name (`takes`:
 * `options => 'markers' | 'differential' | null`, Enrichment's; null: a result
 * of Compute, which one of its options names and a run does not make):
 * `analysis.run` runs that one first, a step of its own, when the panel holds no result of it
 * that is up to date, and results made again are made in that order
 * (`session/recompute-results.js`). An analysis that only shows what a
 * Compute method kept names the method (`shows`: Communication, a
 * Ligand-receptor table): it has options and no Run (`runsItself`), reads the
 * kept result when it is opened, set or told of another, and keeps none of
 * its own: its settings say what it shows. An analysis whose result has a row
 * for each of many genes or sets in every group says which (`named`: 'genes' or
 * 'sets'): `analysis.result` gives the rows of those somebody names, in every
 * group at once (`_namedTable` of its form). An analysis with options says in which
 * values a run of them reads its genes (`values`: `options => 'test' |
 * 'stored' | 'shown' | null`): counts normalized and log1p whatever is shown
 * (`DataLayer.testTransformOf`), as stored, as Data mapping › Expression
 * values shows them, or null for a run that reads no gene. One whose options
 * choose genes one by one names them (`chosen`: `options => string[]`,
 * Correlation's axes): each may be a feature of another modality
 * (`prot:CD3`), in its own modality's values. The form's values
 * line and its result's provenance (`form-based-analysis.js` `_valuesRead`)
 * and what makes the run's step out of date (`app/state/domains/expression.js`)
 * are read from it. An analysis with options also says what it draws, in the
 * words people ask for a plot by (`draws`): its `set` action says it to an
 * agent, whose search for "a box plot" reads what the actions say. The accordion's
 * rows (`analysis-rows.js`), the analysis actions
 * (`app/actions/definitions/analysis.js`) and the panel's UIs
 * (`ui/analysis-types/factories.js` holds each one's factory) are derived
 * from this list and the schemas, so a new option needs no action code and a
 * new analysis is one entry here and one factory. A section's rows stand in
 * the order of its entries here.
 *
 * Pure (no DOM): importable in Node, where the action catalog is built.
 *
 * @module analysis/options/analysis-modes
 */

import { COPY_NUMBER_METHOD } from '../../compute/genome-table.js';
import { INTERACTIONS_METHOD } from '../../compute/interactions.js';
import { AUTOMATIC_CELLS } from '../shared/cell-scope.js';
import { scopeOptionOf } from './cells-option.js';
import { COMMUNICATION_OPTIONS } from './communication-options.js';
import { GENOME_HEATMAP_OPTIONS } from './genome-heatmap-options.js';
import { COMPARE_OPTIONS } from './compare-options.js';
import { compositionOptions } from './composition-options.js';
import { CLONES_OPTIONS } from './clones-options.js';
import { CORRELATION_OPTIONS, correlationGenes, correlationValues } from './correlation-options.js';
import { DE_OPTIONS } from './de-options.js';
import { DETAILED_OPTIONS } from './detailed-options.js';
import { dotplotOptions } from './dotplot-options.js';
import { ENRICHMENT_OPTIONS, enrichmentTakes } from './enrichment-options.js';
import { MARKER_OPTIONS } from './marker-options.js';
import { SAMPLES_OPTIONS } from './samples-options.js';
import { SIGNATURE_OPTIONS, signatureComputes } from './signature-options.js';

/**
 * What the settings of an analysis without options name of the data, said
 * once. Such an analysis follows its settings: it computes when it is
 * opened, given pages or set, with no Run. Each entry is one parameter of
 * its `set` action:
 *
 *   key    the parameter (`analysis.quick.set`'s `categorical`)
 *   kind   'fields' (columns of the cells of `type`, by key), 'variable'
 *          (one column or gene, `{type, key}` of one of `types`, or null) or
 *          'options' (some options of the schema `schema`, by key)
 *   words  what the parameter says to an agent
 *   held   `(settings) => value`: the parameter's value as the analysis's
 *          settings record holds it (what a history step and a session
 *          keep of the analysis)
 *
 * The parameter's schema, which says what its value names
 * (`actions/definitions/analysis.js` `followedParamSchema`), the check of a
 * name against the dataset (`analysis/actions.js`) and the stored arrays a
 * step of the analysis names (`arraysFollowed`: its `set`, and the steps
 * that make it compute on the settings it has) are all read from here.
 */
const QUICK_FOLLOWS = Object.freeze([
  {
    key: 'categorical', kind: 'fields', type: 'categorical_obs',
    words: 'Categorical columns of the cells, by name (their composition).',
    held: settings => settings.selectedCategoricalObsKeys,
  },
  {
    key: 'continuous', kind: 'fields', type: 'continuous_obs',
    words: 'Continuous columns of the cells, by name (their statistics).',
    held: settings => settings.selectedContinuousObsKeys,
  },
].map(entry => Object.freeze(entry)));

const DETAILED_FOLLOWS = Object.freeze([
  {
    key: 'variable', kind: 'variable', types: Object.freeze(['categorical_obs', 'continuous_obs', 'gene_expression']),
    words: 'What to plot: a column of the cells (categorical_obs, continuous_obs) or a gene (gene_expression; a feature of a modality not mapped as <modality>:<feature>) by name, or null for nothing.',
    held: settings => {
      const { type, variable } = settings.config.dataSource;
      return variable ? { type, key: variable } : null;
    },
  },
  {
    key: 'options', kind: 'options', schema: DETAILED_OPTIONS,
    words: 'Which cells to compare (only the options given): the highlight pages chosen, or the categories of a field.',
    held: settings => settings.options,
  },
].map(entry => Object.freeze(entry)));

/**
 * The cells an analysis without a Run draws, as its settings choose them
 * (`shared/cell-scope.js`), null settings: as it opens. Quick is of its
 * pages, and so is Detailed while pages are what it compares: those of
 * their cells the view shows while it hides any (Automatic).
 */
const quickCells = () => AUTOMATIC_CELLS;
const detailedCells = settings => settings?.options?.[scopeOptionOf(DETAILED_OPTIONS, settings.options)?.key] ?? AUTOMATIC_CELLS;

/** Whether the pages chosen are what is compared: while Group by names no field. */
const comparesPages = options => (options?.groupBy ?? '') === '';

export const ANALYSIS_MODES = Object.freeze([
  { id: 'genesPanel', name: 'markers', title: 'Marker genes', section: 'genes', tip: 'analysis-marker-genes',
    draws: 'the genes that mark each group of a field, as a list or a heatmap',
    options: MARKER_OPTIONS, values: () => 'test', computed: ['stats'], named: 'genes' },
  { id: 'differential', name: 'differential', title: 'Differential expression', stepName: 'Diff. expression', section: 'genes', tip: 'analysis-differential',
    draws: 'a volcano plot of the genes that change between two groups of cells or two conditions; run in each category of a field, bars of how many change in each',
    options: DE_OPTIONS, values: options => (options?.replicates ? 'stored' : 'test'), computed: null, named: 'genes' },
  { id: 'enrichment', name: 'enrichment', title: 'Enrichment', section: 'genes', tip: 'analysis-enrichment',
    draws: 'the pathways or other gene sets strongest in each group, as dots or bars, and the running score of one',
    options: ENRICHMENT_OPTIONS, values: () => null, computed: null, takes: enrichmentTakes, named: 'sets' },
  { id: 'compare', name: 'compare', title: 'Compare results', section: 'genes', tip: 'analysis-compare-results',
    draws: 'two results of the history against each other, a dot a gene or gene set, or a heatmap of several',
    options: COMPARE_OPTIONS, values: () => null, computed: null, named: 'genes' },
  { id: 'dotplot', name: 'dotplot', title: 'Dot plot', section: 'genes', tip: 'analysis-dotplot',
    draws: 'a dot plot of the genes and proteins chosen, by group (mean expression, and the share of the cells that express them), a matrix plot or stacked violins (a violin plot of one gene: analysis_detailed_set)',
    options: dotplotOptions, values: options => (options?.geneSets?.every(set => set.genes.length === 0) ? null : 'test'), computed: ['summary'] },
  { id: 'signature', name: 'signature', title: 'Gene signature', section: 'genes', tip: 'analysis-signature',
    draws: 'a violin plot, a box plot or a histogram of a gene set\'s score in groups of cells',
    options: SIGNATURE_OPTIONS, pages: comparesPages, values: options => (options?.method === 'ucell' ? 'stored' : 'test'), computed: null, computes: signatureComputes },
  { id: 'samples', name: 'samples', title: 'Samples', section: 'cells', tip: 'analysis-samples',
    draws: 'a map with a dot for each sample or donor, by cell type, and what explains where they lie',
    options: SAMPLES_OPTIONS, values: () => 'stored', computed: null },
  { id: 'composition', name: 'composition', title: 'Composition', section: 'cells', tip: 'analysis-composition',
    draws: 'the share or the number of each cell type by sample or condition: stacked bars or, with analysis_view_set (view "strips"), a box plot with one dot per sample',
    options: compositionOptions, values: () => null, computed: ['composition'] },
  { id: 'clones', name: 'clones', title: 'Clones', section: 'cells', tip: 'analysis-clones', options: CLONES_OPTIONS, values: () => null, computed: null, draws: 'how expanded the clones of T or B cells (TCR, BCR) are, a point for each sample in each group, or a heatmap of how alike the clones of the groups are' },
  { id: 'communication', name: 'communication', title: 'Communication', section: 'cells', tip: 'analysis-communication',
    draws: 'the ligand-receptor interactions between cell types, as dots, or a matrix that counts them for each two types',
    options: COMMUNICATION_OPTIONS, values: () => null, computed: null, shows: INTERACTIONS_METHOD },
  { id: 'genomeHeatmap', name: 'genome-heatmap', title: 'Genome heatmap', section: 'cells', tip: 'analysis-genome-heatmap',
    draws: 'a heatmap of copy number along the genome, the gains and losses of each group of cells by chromosome',
    options: GENOME_HEATMAP_OPTIONS, values: () => null, computed: null, shows: COPY_NUMBER_METHOD },
  { id: 'simple', name: 'quick', title: 'Quick', section: 'explore', tip: 'analysis-quick', options: null, pages: () => true, follows: QUICK_FOLLOWS, cells: quickCells },
  { id: 'detailed', name: 'detailed', title: 'Detailed', section: 'explore', tip: 'analysis-detailed', options: null, pages: comparesPages, follows: DETAILED_FOLLOWS, cells: detailedCells },
  { id: 'correlation', name: 'correlation', title: 'Correlation', section: 'explore', tip: 'analysis-correlation',
    draws: 'a scatter plot of two genes or numbers of the cells against each other',
    options: CORRELATION_OPTIONS, pages: () => true, values: correlationValues, chosen: correlationGenes, computed: ['pages', 'metadata'] },
].map(mode => Object.freeze(mode)));

/** Whether an analysis has a Run of its own: options, and numbers it works out from them. */
export const runsItself = mode => mode.options !== null && mode.shows === undefined;

/** The analysis that draws what the Compute method of this id keeps (`shows`), or null. */
export const analysisShowing = method => ANALYSIS_MODES.find(mode => mode.shows !== undefined && mode.shows === method) ?? null;

/**
 * The highlight pages a record of an analysis's settings has it compare:
 * those chosen in it, or null where none are (it compares the ones it opens
 * with). Undefined where it compares none: a choice its settings hold is then
 * read by nothing, and is there for when it compares pages again.
 *
 * @param {typeof ANALYSIS_MODES[number]|undefined} mode
 * @param {{selectedPages?: string[]|null, options?: Object}|null|undefined} settings
 * @returns {string[]|null|undefined}
 */
export function pagesChosen(mode, settings) {
  return mode?.pages?.(settings?.options) === true ? settings?.selectedPages ?? null : undefined;
}

/** The analysis an action names (`markers`), or undefined. */
export function analysisModeNamed(name) {
  return ANALYSIS_MODES.find(mode => mode.name === name);
}

/** The analysis of an options schema, or undefined. */
export function analysisModeOfOptions(options) {
  return ANALYSIS_MODES.find(mode => mode.options === options);
}

/** The analysis of a panel mode id (`genesPanel`), or undefined. */
export function analysisModeOfId(id) {
  return ANALYSIS_MODES.find(mode => mode.id === id);
}
