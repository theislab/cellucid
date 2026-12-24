/**
 * @fileoverview A comparison: one column of changes with its adjusted p, as
 * Compare results reads it of another analysis's result. Marker genes holds
 * one a group, Differential expression one, or one a category tested by
 * itself and a group compared with the reference (`differential-parts.js`),
 * Enrichment one a group of sets. Each says what it is of: the
 * measure, the direction, the test, the matrix and its values, the samples
 * and the cells, so that two of them can be told apart and told alike
 * (`compared-pair.js`). A table read from elsewhere is one more source once it
 * says the same.
 *
 * The numbers themselves are taken by `comparison-numbers.js`; here is what
 * they are called, from what the result says of itself without its genes
 * (`withoutGenes`). So a comparison kept keeps no sentence of its own: its
 * words are made when they are read, of the names the result says then. A
 * list to choose from needs the names alone (`comparisonsSaid`), of a result
 * whose arrays were not read, each said as it is called now
 * (`shared/result-names.js` `Say`).
 *
 * Pure (importable in Node).
 *
 * @module analysis/compare/comparison
 */

import { expressionMatrixName } from '../../../data/data-mapping.js';
import { describeValues } from '../../../data/expression-words.js';
import { ContractError } from '../../../utils/errors.js';
import { countNoun, formatCount, formatCountOf, formatNames } from '../../../utils/format-units.js';
import { testedAgainst } from '../enrichment/enrichment-library.js';
import { EFFECTS } from '../enrichment/enrichment-table.js';
import { readFromWords } from '../enrichment/enrichment-words.js';
import { contrastWords, partName, sidesOfGroup } from '../enrichment/source-words.js';
import { markerGroupName } from '../genes-panel/expression-matrix-builder.js';
import { ENRICHMENT_OPTIONS } from '../options/enrichment-options.js';
import { CORRECTION_LABELS, TEST_METHOD_LABELS } from '../options/marker-options.js';
import { cellScopeParts, pageNamedBy } from '../shared/cell-scope.js';
import { contrastNow, enrichmentNow } from '../shared/result-names.js';
import { partsOf } from '../stats/differential-parts.js';
import { UNTESTED_REASONS } from '../stats/differential-rows.js';
import { UNTESTED_SENTENCES } from '../stats/differential-run.js';
import { changeWords, contrastTitle, methodName, valuesWords } from '../stats/differential-words.js';
import { overReference } from '../../../words/over-reference.js';
import { markerNumbers, rowNumbers, setNumbers, tableNumbers } from './comparison-numbers.js';

/**
 * @typedef {Object} CellsTaken - Which cells a comparison took, as far as its settings say it (`compared-pair.js` `cellsShared`)
 * @property {Array<{field: string, categories: string[]|null}>} kept - Fields its cells are of some categories of; null: of any of them
 * @property {string[]} pages - The highlight pages it took cells of, by id
 * @property {string|null} visible - The digest of the cells the view showed, where it was of those
 */

/**
 * @typedef {Object} ComparisonSaid - A comparison in words
 * @property {string|null} group - What the result calls it, among several: a group, a category, or both (`partName`); null: the one comparison of the result
 * @property {string|null} called - That, by the names of now
 * @property {string} contrast - What it compared: "stim vs ctrl"; a group of Marker genes, a column of Enrichment
 * @property {string|null} within - The cells it was kept to, in a name: "CD14+ Monocytes"; null: every open one, or as the run says
 * @property {string} name - What it is called by itself (`comparisonName`)
 * @property {string} run - What it is one of: the run, as a list heads it
 * @property {'genes'|'sets'} of
 */

/** @typedef {'pulled'|'far'|null} LowGenes - What the change does to a gene of few counts: pulls it toward 0, or sets it far out where one side has none; null: neither */

/**
 * @typedef {Object} ComparisonFacts
 * @property {string} contrast
 * @property {string|null} within
 * @property {string} name
 * @property {string} run
 * @property {string} up - What a positive change means ("Higher in stim")
 * @property {string} down
 * @property {boolean} directed - A change has a side; false: a gene that differs among several groups
 * @property {string|null} turned - Its `contrast` read the other way; null: `contrast`, said to be turned
 * @property {{id: string, axis: string, short: string, low: LowGenes}} measure - `id`: two are the same number when it is
 * @property {Record<string, string>} told - How it was made, by name: the test, what the model adjusts for, the correction, the
 *   matrix, its values and the library's file. What two comparisons differ in is read off these
 * @property {'cells'|'samples'} observations
 * @property {string} units - The samples or the cells it was of
 * @property {number} cells
 * @property {CellsTaken|null} takes - null: the result does not say
 * @property {import('../stats/differential-parts.js').PartKey} [part] - Of Differential expression: the category it was tested within, and the group compared with the reference
 */

/** @typedef {ComparisonFacts & {group: string|null, of: 'genes'|'sets', untested: Untested}} ComparisonWords - `group` by the names of the result it is read of */

/**
 * Why a gene or set has no number in a comparison.
 * @typedef {Object} Untested
 * @property {string[]} reasons - Sentences, without their end: each by its place, counted from 1, among the codes of a run's genes (`comparison-numbers.js`)
 * @property {string} otherwise - Why one the run was not of has none
 */

const NOT_ASKED = 'Not among the genes this run was asked for';

/** Why a gene a Differential expression was asked for was not tested, in the order of `UNTESTED_REASONS`; a run's own sentence adds the gene's counts. */
const NOT_TESTED = Object.freeze({ reasons: Object.freeze(UNTESTED_REASONS.slice(1).map(reason => UNTESTED_SENTENCES[reason](null))), otherwise: NOT_ASKED });

/** What a comparison is called by itself: the cells it is within come first, as what tells the comparisons of a list apart. @param {{contrast: string, within: string|null}} words */
export const comparisonName = ({ contrast, within }) => (within === null ? contrast : `${within}: ${contrast}`);

const named = (contrast, within) => ({ contrast, within, name: comparisonName({ contrast, within }) });

/** The cells a Differential expression was kept to, in a name. @param {{within: import('../stats/across-samples.js').DifferentialScope|null}} summary */
function scopeName({ within }) {
  if (within === null) return null;
  const { visible, page, categories } = within;
  const of = page ?? (categories === undefined ? null : formatNames(categories));
  return !visible ? of : of === null ? 'Visible cells' : `Visible cells of ${of}`;
}

/**
 * What a run's change does to a gene of few counts. limma-trend reads
 * log-CPM, which hold a prior count of 2; a quasi-likelihood's change holds
 * next to none, and is the one to draw where levels differ. A ratio of cells'
 * means is over almost nothing where one side has no count
 * (37_decisions_analysis.md#analysis-compare-low-genes).
 * @returns {LowGenes}
 */
const lowGenesOf = ({ mode }, replicates) => (mode === 'log1p' ? 'far' : mode === 'log2cpm' && replicates.test === 'limma-trend' ? 'pulled' : null);

/** What a run did not adjust for, or rank by. */
const NOTHING = 'nothing';

/** A matrix by its name in the file, its modality before it. */
const matrixWords = ({ matrix, modality }) => `${modality === null ? '' : `${modality}: `}${expressionMatrixName(matrix)}`;

/** What a run of these settings kept its cells to. @returns {CellsTaken} */
function scopeOf(scope, { withinField, withinCategories }, visible) {
  const { named, among } = cellScopeParts(scope);
  const page = pageNamedBy(scope);
  return {
    kept: named === 'category' ? [{ field: withinField, categories: withinCategories.mode === 'subset' ? withinCategories.ids : null }]
      : named !== null && typeof named === 'object' ? [{ field: named.field, categories: named.categories }] : [],
    pages: page === null ? [] : [page], visible: among === 'visible' ? visible : null,
  };
}

/** The categories two sides hold; null: all of them. */
const bothSides = sides => (sides.some(({ mode }) => mode !== 'subset') ? null : sides.flatMap(({ ids }) => ids));

/** @returns {CellsTaken} */
function cellsOfDifferential({ options, visible }, { category, group }, reference) {
  const scope = scopeOf(options.within, options, visible?.digest ?? null);
  const { compare, field, withinField } = options;
  const compared = compare === 'pages' || compare === 'number' ? []
    : [{ field, categories: group !== null ? [group, reference] : compare === 'any' ? bothSides([options.groups]) : bothSides([options.categoriesA, options.categoriesB]) }];
  const within = category !== null ? [{ field: withinField, categories: [category] }]
    : cellScopeParts(options.within).named === 'against' ? [{ field: withinField, categories: [options.responseIn, options.lessThatIn] }] : [];
  return { ...scope, kept: [...scope.kept, ...compared, ...within], pages: [...scope.pages, ...(compare === 'pages' ? [options.pageA, options.pageB] : [])] };
}

// ===========================================================================
// Marker genes
// ===========================================================================

/** @returns {ComparisonSaid[]} */
const markersSaid = ({ stats, metadata }, say) => stats.groups.filter(({ tested }) => tested).map(group => ({
  group: String(group.groupName), called: say.label(metadata.groupBy, markerGroupName(group)), ...named(say.label(metadata.groupBy, markerGroupName(group)), null),
  run: `Marker genes of ${say.field(metadata.groupBy)}`, of: 'genes',
}));

/** @returns {ComparisonWords[]} */
function markersOf({ stats, metadata }, { options, visible }) {
  const reference = stats.groups.find(group => group.reference === true) ?? null;
  const against = reference === null ? 'the rest' : markerGroupName(reference);
  const all = stats.groups.reduce((sum, { cellCount }) => sum + cellCount, 0);
  const { axis, short } = changeWords({ question: 'groups', foldChange: metadata.foldChange, number: null });
  const scope = scopeOf(options.cells ?? 'all', options, visible?.digest ?? null);
  const untested = { reasons: ['Too few measured cells'], otherwise: 'Not among the genes this run tested' };
  return stats.groups.flatMap(group => {
    if (!group.tested) return [];
    const name = markerGroupName(group);
    const others = reference === null ? all - group.cellCount : reference.cellCount;
    return [{
      group: String(group.groupName), ...named(name, null), run: `Marker genes of ${metadata.groupBy}`, of: /** @type {const} */ ('genes'), ...sidesOfGroup(name), directed: true, turned: `${against} vs ${name}`,
      measure: { id: metadata.foldChange.mode === 'log1p' ? 'log2fc' : 'stored', axis, short, low: lowGenesOf(metadata.foldChange, null) },
      told: {
        test: TEST_METHOD_LABELS[metadata.method], 'adjusted for': NOTHING, correction: CORRECTION_LABELS[metadata.correction],
        matrix: matrixWords(metadata.matrixRead), values: describeValues(metadata.values, { counts: metadata.counts }),
      },
      observations: /** @type {const} */ ('cells'),
      units: `${formatCount(group.cellCount)} against ${formatCountOf(others, 'cell')}`, cells: group.cellCount + others,
      takes: { ...scope, kept: [...scope.kept, { field: metadata.groupBy, categories: reference === null ? null : [name, against] }] },
      untested,
    }];
  });
}

// ===========================================================================
// Differential expression
// ===========================================================================

/** The one comparison of a run. */
const WHOLE = Object.freeze({ category: null, group: null });

/** Of a run of several, those that were tested, in its order; the test of any difference is none beside each group's. */
const partsTested = full => partsOf(full).filter(({ table }) => table !== null);

/** One comparison is one of all that were run; one of several, of its run's. */
const runOfDifferential = ({ summary, reference = null, byCategory = null, results }) => (
  results !== undefined ? 'Differential expression' : contrastWords({ ...summary, reference }, byCategory?.field ?? null).name
);

/** @returns {ComparisonSaid[]} */
function differentialSaid(full, say) {
  const { byCategory, results } = full;
  const summary = contrastNow(full.summary, say);
  const reference = full.reference === undefined ? undefined : say.label(full.summary.compared, full.reference);
  const run = runOfDifferential({ summary, reference, results, ...(byCategory === undefined ? {} : { byCategory: { field: say.field(byCategory.field) } }) });
  if (results !== undefined) return [{ group: null, called: null, ...named(contrastTitle(summary), scopeName(summary)), run, of: 'genes' }];
  return partsTested(full).map(({ category, group }) => {
    const part = { category: category === null ? null : say.label(byCategory.field, category), group: group === null ? null : say.label(full.summary.compared, group) };
    return {
      group: partName({ category, group }), called: partName(part), run, of: 'genes',
      ...named(part.group === null ? contrastTitle(summary) : overReference(part.group, reference), part.category ?? scopeName(summary)),
    };
  });
}

/** What a comparison's samples or cells were, by its question. */
function unitsOf({ question, replicates, ...summary }) {
  const noun = replicates === null ? 'cell' : 'sample';
  const counts = replicates !== null ? replicates.samples
    : question === 'groups' ? [summary.groupASize, summary.groupBSize] : question === 'number' ? [summary.cells] : summary.groups.map(({ cells }) => cells);
  return `${counts.map(count => formatCount(count)).join(question === 'groups' ? ' against ' : ', ')} ${countNoun(counts.at(-1), noun)}`;
}

const cellsCompared = ({ question, ...summary }) => (question === 'groups' ? summary.groupASize + summary.groupBSize
  : question === 'number' ? summary.cells : summary.groups.reduce((sum, { cells }) => sum + cells, 0));

/** @returns {ComparisonFacts} */
function factsOfDifferential(summary, provenance, { run, reference = null }, part) {
  const { question, number, foldChange, replicates, groupAName, groupBName, responses } = summary;
  const { axis, short } = changeWords(summary);
  const { up, down } = contrastWords(summary, null);
  const scale = foldChange.mode === 'log1p' || foldChange.mode === 'log2cpm' ? 'log2fc' : foldChange.mode;
  /** Two groups, the first over the second: one of several over the reference is said so. */
  const ofTwo = (one, other) => (part.group === null ? contrastTitle({ ...summary, groupAName: one, groupBName: other }) : overReference(one, other));
  const turned = question === 'groups' ? ofTwo(groupBName, groupAName)
    : question === 'responses' ? contrastTitle({ ...summary, responses: { ...responses, categories: [...responses.categories].reverse() } }) : null;
  return {
    ...named(question === 'groups' ? ofTwo(groupAName, groupBName) : contrastTitle(summary), part.category ?? scopeName(summary)), run, part, up, down, directed: question !== 'any', turned,
    measure: { id: [scale, ...(question === 'groups' ? [] : [question]), ...(number === null ? [] : [number])].join(' '), axis, short, low: lowGenesOf(foldChange, replicates) },
    told: {
      test: methodName(summary), 'adjusted for': (replicates === null ? [] : replicates.adjusted ?? replicates.asked).join(', ') || NOTHING, correction: CORRECTION_LABELS[summary.correction],
      matrix: matrixWords(summary.matrixRead), values: valuesWords(summary, { fitted: false }),
    },
    observations: replicates === null ? 'cells' : 'samples', units: unitsOf(summary), cells: cellsCompared(summary),
    takes: cellsOfDifferential(provenance, part, reference),
  };
}

/** @returns {ComparisonWords[]} */
function differentialOf(full, provenance) {
  const of = { run: runOfDifferential(full), reference: full.reference };
  const saidOf = (group, summary, part) => ({ group, of: /** @type {const} */ ('genes'), ...factsOfDifferential(summary, provenance, of, part), untested: NOT_TESTED });
  if (full.results !== undefined) return [saidOf(null, full.summary, WHOLE)];
  return partsTested(full).map(({ category, group, summary }) => saidOf(partName({ category, group }), summary, { category, group }));
}

// ===========================================================================
// Enrichment
// ===========================================================================

/** A column by its name; one of a whole comparison as that comparison is named. */
function columnNamed({ name }, { analysis, field, compared }) {
  return analysis === 'differential' && field === null && name === contrastWords(compared, null).name ? named(contrastTitle(compared), scopeName(compared)) : named(name, null);
}

/** @returns {ComparisonSaid[]} */
function enrichmentSaid(enrichment, say) {
  const { columns, source, library } = enrichment;
  const now = enrichmentNow(enrichment, say);
  // Read without its arrays, a result does not say the category or the group several columns share: such a column keeps the name it has.
  const isWhole = part => part === null || ((source.field === null || part.category !== null) && (source.compared.reference === null || part.group !== null));
  const run = `${library.record.name}, ${readFromWords({ source: now.source })}`;
  return columns.map((column, at) => {
    const said = isWhole(column.part) ? now.columns[at] : column;
    return { group: column.id, called: said.id, ...columnNamed(said, now.source), run, of: 'sets' };
  });
}

/** @returns {ComparisonWords[]} */
function enrichmentOf(enrichment) {
  const { method, columns, source, library } = enrichment;
  const { key, label } = EFFECTS[method];
  const test = ENRICHMENT_OPTIONS.entry('method').choices.find(({ value }) => value === method).label;
  const leftOut = `Left out: ${testedAgainst(enrichment).leftOut(enrichment.parameters)} here`;
  return columns.map(column => ({
    group: column.id, ...columnNamed(column, source), run: `${library.record.name}, ${readFromWords(enrichment)}`, of: /** @type {const} */ ('sets'),
    // A list is of one side already, and no list is less than nothing.
    up: column.up, down: column.down, directed: method !== 'ora', turned: null,
    measure: { id: key, axis: label, short: label, low: null },
    told: {
      test, ranked: method === 'gsea' ? enrichment.parameters.rankBy : NOTHING, library: library.record.version === undefined ? library.record.name : `${library.record.name} ${library.record.version}`,
      read: source.of, matrix: matrixWords(source.read), values: source.read.values === null ? 'as stored' : describeValues(source.read.values, {}),
    },
    observations: source.cells ? 'cells' : 'samples', units: formatCountOf(source.read.cells, 'cell'), cells: source.read.cells,
    takes: null,
    untested: { reasons: [leftOut], otherwise: 'Not among the sets this run tested' },
  }));
}

// ===========================================================================

/** A test of a run of several without its genes, and so the comparisons with the reference made in it. */
const bareTest = ({ table, untested: _untested, against, ...test }) => ({
  ...test, ...(table === undefined ? {} : { table: table === null ? null : {}, untested: null }), ...(against === undefined ? {} : { against: against.map(bareTest) }),
});

/** Every array of numbers of a record, empty. */
const emptied = record => Object.fromEntries(Object.entries(record).map(([key, value]) => [key, ArrayBuffer.isView(value) ? /** @type {Float64Array} */ (value).slice(0, 0) : value]));

/** How the result of each of `COMPARED_ANALYSES` is read: `said`, its comparisons by name; `of`, all their words; `numbers`; and `bare`, it without its genes. */
const READERS = Object.freeze({
  markers: Object.freeze({
    said: markersSaid, of: markersOf,
    numbers: ({ stats }) => markerNumbers(stats).filter((_, at) => stats.groups[at].tested),
    bare: ({ stats, metadata }) => ({ stats: { groups: stats.groups, genes: [] }, metadata }),
  }),
  differential: Object.freeze({
    said: differentialSaid, of: differentialOf,
    numbers: full => (full.results !== undefined
      ? [rowNumbers(full.results, ({ error }) => (error === undefined ? 0 : 1 + NOT_TESTED.reasons.findIndex(reason => error.startsWith(reason))))]
      : partsTested(full).map(({ table, untested }) => tableNumbers(full.genes, table, untested))),
    bare: full => (full.results !== undefined ? { ...full, results: [] } : { ...bareTest(full), genes: [], ...(full.categories === undefined ? {} : { categories: full.categories.map(bareTest) }) }),
  }),
  enrichment: Object.freeze({
    said: enrichmentSaid, of: enrichmentOf,
    numbers: ({ method, columns, sets }) => columns.map(column => setNumbers(sets.names, column, EFFECTS[method].key)),
    bare: ({ columns, sets, ...enrichment }) => ({ ...enrichment, genes: [], sets: { ...emptied(sets), names: [], setStart: Int32Array.of(0) }, columns: columns.map(emptied) }),
  }),
});

function readerOf(analysis) {
  const reader = READERS[analysis];
  if (reader === undefined) throw new ContractError('compare-source-unknown', `Compare results reads no result of "${analysis}"`);
  return reader;
}

/** Each name as the result has it. @type {import('../shared/result-names.js').Say} */
const AS_IT_SAYS = Object.freeze({ field: name => name, label: (_field, label) => label, page: name => name, titled: (_field, title) => title });

/**
 * The comparisons a result holds, in words.
 * @param {string} analysis
 * @param {any} result - Its payload, decoded; its arrays may be missing (`analysis-result-codec.js` `decodeResultWords`)
 * @param {import('../shared/result-names.js').Say} [say] - What each name is said as; a comparison's `group` stays the result's own
 * @returns {ComparisonSaid[]}
 */
export const comparisonsSaid = (analysis, result, say = AS_IT_SAYS) => readerOf(analysis).said(result, say);

/**
 * All that is said of the comparisons a result holds.
 * @param {string} analysis
 * @param {any} result - Its payload, decoded, with its genes or without (`withoutGenes`)
 * @param {{options: Record<string, any>, visible: {digest: string}|null}} provenance - What it was computed on
 * @returns {ComparisonWords[]}
 */
export const comparisonsOf = (analysis, result, provenance) => readerOf(analysis).of(result, provenance);

/**
 * Their numbers, one after another as `comparisonsOf` says them.
 * @param {string} analysis
 * @param {any} result - Its payload, decoded
 * @returns {import('./comparison-numbers.js').ComparisonNumbers[]}
 */
export const numbersOf = (analysis, result) => readerOf(analysis).numbers(result);

/**
 * What a result says of itself, as one of its analysis that is of no gene:
 * all `comparisonsOf` reads, and nothing whose size is the genes'.
 * @param {string} analysis
 * @param {any} result - Its payload, decoded
 */
export const withoutGenes = (analysis, result) => readerOf(analysis).bare(result);
