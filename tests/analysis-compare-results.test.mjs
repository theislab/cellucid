/**
 * Compare results' reading of other analyses' results
 * (`analysis/compare/comparison.js`), of two of them against each other
 * (`compared-pair.js`) and of all of them in a heatmap (`compared-heatmap.js`):
 * genes are matched by identifier, one a run did not test is no point and a
 * gray cell, the correlation is of every gene both tested, a star is a test
 * across samples, and what the comparisons differ in and the cells they share
 * are read off what each result says.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { comparisonsOf, comparisonsSaid, numbersOf, withoutGenes } from '../assets/js/app/analysis/compare/comparison.js';
import { comparedResults, joinedResults, kindOf, rowsOf, whyUntested } from '../assets/js/app/analysis/compare/compared-results.js';
import { namesApart, pairWords, resultNames } from '../assets/js/app/analysis/compare/compare-words.js';
import { comparedHeatmap, heatmapRefusal, inOrder, matrixOf } from '../assets/js/app/analysis/compare/compared-heatmap.js';
import { PAIR_KINDS, cellsShared, comparedPair, madeApart, turnedAround } from '../assets/js/app/analysis/compare/compared-pair.js';
import { CompareResultsUI } from '../assets/js/app/analysis/ui/analysis-types/compare-results-ui.js';
import { decodeAnalysisResult } from '../assets/js/app/analysis/shared/analysis-result-codec.js';
import { heldNameKey } from '../assets/js/app/analysis/options/option-schema.js';
import { restoredResultPayload } from '../assets/js/app/analysis/shared/analysis-result-checks.js';
import { NO_IDENTITIES } from '../assets/js/data/gene-names.js';
import { historyOfResults, provenanceOf } from './helpers/held-results.mjs';
import './helpers/plot-figures.mjs';
import { buildComparisonPairFigure } from '../assets/js/app/analysis/plots/types/comparison-pair.js';
import comparisonHeatmap from '../assets/js/app/analysis/plots/types/comparison-heatmap.js';
import { tableOfRows } from '../assets/js/app/analysis/stats/differential-rows.js';
import { textWidth } from '../assets/js/app/analysis/plots/text-measure.js';

// No result container is mounted.
globalThis.HTMLElement ??= class HTMLElement {};

const LOGGED = Object.freeze({ normalize: true, log1p: true, totals: "obs['total_counts'] (over all genes)", field: 'total_counts', target: { rule: 'fixed', sum: 10_000, cells: null } });
const ALL = Object.freeze({ mode: 'all' });
const some = (...ids) => ({ mode: 'subset', ids });

/** Marker genes of `cell_type`, three groups of which one is not tested. */
function markers({ foldChange = { mode: 'log1p', base: null, by: 'record' }, reference = null } = {}) {
  const genes = ['CD3E', 'LYZ', 'NKG7', 'MS4A1'];
  const group = (groupName, cellCount, tested = true) => ({ groupId: `category:"${groupName}"`, groupName, cellCount, tested, reference: groupName === reference });
  return {
    stats: {
      genes, groups: [group('Monocyte', 12), group('T cell', 11), group('NK cell', 4, false)],
      log2FoldChangeByGroup: [Float32Array.of(-2, 3, -1, NaN), Float32Array.of(2.5, -3, 0.5, NaN), Float32Array.of(0, 0, 0, 0)],
      adjustedPValuesByGroup: [Float64Array.of(1e-4, 1e-6, 0.2, NaN), Float64Array.of(1e-5, 1e-6, 0.3, NaN), Float64Array.of(1, 1, 1, 1)],
    },
    metadata: {
      groupBy: 'cell_type', matrix: 'mapped', matrixLabel: 'Mapped (X)', matrixRead: { matrix: 'X', modality: null }, counts: true, values: LOGGED, method: 'wilcox', correction: 'bh', foldChange, donors: null,
      grouping: { field: 'cell_type', columns: [{ key: 'cell_type', modality: null }], categories: ['Monocyte', 'NK cell', 'T cell'] }, groupCategories: [0, 2, 1],
      geneSample: null, unreadGroups: [], skippedGroups: [{ name: 'NK cell', cells: 4 }], lowNGroups: [], pooledGroups: [],
    },
  };
}
const MARKERS_OPTIONS = Object.freeze({ options: { cells: 'all' }, visible: null });

/** Differential expression of `label`, stim against ctrl within one cell type. */
function differential(type, rows, summary = {}) {
  return {
    results: rows.map(([gene, log2FoldChange, adjustedPValue, error]) => ({ gene, log2FoldChange, adjustedPValue, ...(error === undefined ? {} : { error }) })),
    summary: {
      question: 'groups', compared: 'label', sides: [['stim'], ['ctrl']], number: null, responses: null, lowN: [], geneSample: null, within: { visible: false, field: 'cell_type', categories: [type] }, method: 'wilcox', pConvention: 'exact', correction: 'bh',
      foldChange: { mode: 'log1p', base: null, by: 'record' }, matrix: 'mapped', matrixLabel: 'Mapped (X)', matrixRead: { matrix: 'X', modality: null }, counts: true, values: LOGGED, donors: null, replicates: null,
      groupAName: 'stim', groupBName: 'ctrl', groupASize: 30, groupBSize: 20, ...summary,
    },
    metadata: {},
  };
}
const within = (type, options = {}) => ({
  options: { compare: 'categories', field: 'label', categoriesA: some('stim'), categoriesB: some('ctrl'), within: 'category', withinField: 'cell_type', withinCategories: some(type), ...options },
  visible: null,
});
const MONOCYTES = [['ISG15', 6, 1e-9], ['CXCL10', 7, 1e-9], ['CD3E', 0.1, 0.9], ['LYZ', -2, 1e-3], ['IL6', NaN, NaN, 'Too few measured cells'], ['TNF', 1, 0.02]];
const LYMPHOCYTES = [['ISG15', 3, 1e-9], ['CXCL10', 0.2, 0.4], ['CD3E', -1.5, 1e-4], ['LYZ', 1, 1e-3], ['IL6', 2, 1e-3]];
/** A run of one cell type, and its comparison in words. */
const runOf = (type, rows, options, summary) => ({ analysis: 'differential', result: differential(type, rows, summary), provenance: within(type, options) });
const comparisonOf = (...asked) => {
  const { analysis, result, provenance } = runOf(...asked);
  return comparisonsOf(analysis, result, provenance)[0];
};
const MARKERS_RUN = Object.freeze({ analysis: 'markers', result: markers(), provenance: MARKERS_OPTIONS });
const CUTOFFS = Object.freeze({ maxAdjP: 0.05, minChange: 0 });
const joined = (runs, idOf = name => name) => comparedResults(joinedResults('genes', runs.map(({ analysis, result, provenance }, at) => ({
  step: `s${at + 1}`, analysis, label: 'Run', provenance, result: withoutGenes(analysis, result), comparisons: numbersOf(analysis, result),
})), () => idOf), comparisonsOf);
/** Two runs against each other, as the page draws them; `turn`: the first read the other way. */
const pairOf = (first, second, { options = CUTOFFS, idOf = undefined, turn = false } = {}) => {
  const compared = joined([first, second], idOf);
  const [one, two] = compared.comparisons;
  return comparedPair(compared, turn ? turnedAround(one) : one, two, options);
};

test('a result says its comparisons in words as it does with its numbers', () => {
  const said = comparisonsSaid('markers', markers());
  assert.deepEqual(said.map(({ group, name, run, of }) => ({ group, name, run, of })), [
    { group: 'Monocyte', name: 'Monocyte', run: 'Marker genes of cell_type', of: 'genes' },
    { group: 'T cell', name: 'T cell', run: 'Marker genes of cell_type', of: 'genes' },
  ], 'a group that was not tested is no comparison');
  assert.deepEqual(said.map(({ group, called }) => called === group), [true, true], 'nothing is called otherwise since');
  /** The same of all its words: what names it. */
  const inShort = comparison => ({ ...Object.fromEntries(['group', 'contrast', 'within', 'name', 'run', 'of'].map(key => [key, comparison[key]])), called: comparison.group });
  const inWords = comparisons => comparisons.map(inShort);
  assert.deepEqual(inWords(comparisonsOf('markers', markers(), MARKERS_OPTIONS)), said);

  const monocytes = comparisonOf('CD14', MONOCYTES);
  assert.deepEqual(comparisonsSaid('differential', differential('CD14', MONOCYTES)), [inShort(monocytes)]);
  assert.equal(monocytes.name, 'CD14: stim vs ctrl');
  assert.equal(monocytes.units, '30 against 20 cells');
  assert.deepEqual([monocytes.up, monocytes.down], ['Higher in stim', 'Higher in ctrl']);
});

test('the genes both tested are the points, each of one kind, and the correlation is over all of them', () => {
  const pair = pairOf(runOf('CD14', MONOCYTES), runOf('CD4', LYMPHOCYTES));
  assert.deepEqual(pair.names, ['ISG15', 'CXCL10', 'CD3E', 'LYZ']);
  assert.deepEqual(pair.names.map((_, at) => PAIR_KINDS[pair.kind[at]]), ['alike', 'first', 'second', 'opposite']);
  assert.deepEqual(pair.counts, [1, 1, 1, 1, 0]);
  assert.deepEqual(pair.onlyIn, [1, 1], 'IL6 has no change in the first, TNF none in the second');
  // Ranks 3 4 2 1 against 4 2 1 3: 1 − 6·(1 + 4 + 1 + 4) / (4·15).
  assert.ok(Math.abs(pair.correlation - 0) < 1e-12, String(pair.correlation));
  assert.deepEqual([pair.alikeBoth.count, pair.alikeBoth.share], [2, 0.5]);

  const larger = pairOf(runOf('CD14', MONOCYTES), runOf('CD4', LYMPHOCYTES), { options: { maxAdjP: 0.05, minChange: 2 } });
  assert.deepEqual(larger.names.map((_, at) => PAIR_KINDS[larger.kind[at]]), ['alike', 'first', 'neither', 'first'], 'a cutoff changes what is significant');
  assert.equal(larger.correlation, pair.correlation, 'and not how alike the changes are');
});

test('a gene is matched by its identifier, whatever each run calls it', () => {
  const renamed = LYMPHOCYTES.map(([gene, ...rest]) => [gene === 'CD3E' ? 'T marker' : gene, ...rest]);
  const idOf = name => (name === 'T marker' || name === 'CD3E' ? 'ENSG00000198851' : name);
  const pair = pairOf(runOf('CD14', MONOCYTES), runOf('CD4', renamed), { idOf });
  assert.deepEqual(pair.names, ['ISG15', 'CXCL10', 'CD3E', 'LYZ']);
  const compared = joined([runOf('CD14', MONOCYTES), runOf('CD4', renamed)], idOf);
  assert.equal(compared.ids[compared.names.indexOf('CD3E')], 'ENSG00000198851');
  assert.equal(joined([runOf('CD14', MONOCYTES)]).ids, null, 'a name that is the identifier is held once');
});

test('a gene without a number says why, in each comparison that has it or was never asked for it', () => {
  const short = LYMPHOCYTES.filter(([gene]) => gene !== 'CXCL10').reverse();
  const compared = joined([runOf('CD14', MONOCYTES.map(row => (row[0] === 'IL6' ? [...row.slice(0, 3), 'Too few measured cells (A: 1, B: 0)'] : row))), runOf('CD4', short), MARKERS_RUN]);
  const why = (gene, at) => whyUntested(compared.comparisons[at], compared.names.indexOf(gene), rowsOf(compared, compared.comparisons[at]));
  assert.deepEqual(['ISG15', 'IL6', 'NKG7'].map(gene => why(gene, 0)), [null, 'Too few measured cells', 'Not among the genes this run was asked for']);
  assert.deepEqual(['IL6', 'CXCL10', 'MS4A1'].map(gene => why(gene, 1)), [null, 'Not among the genes this run was asked for', 'Not among the genes this run was asked for']);
  assert.deepEqual(['LYZ', 'MS4A1', 'TNF'].map(gene => why(gene, 2)), [null, 'Too few measured cells', 'Not among the genes this run tested']);
  assert.equal(compared.comparisons[0].change.length, MONOCYTES.length);
  assert.equal(compared.comparisons[2].change, MARKERS_RUN.result.stats.log2FoldChangeByGroup[0], 'the numbers stay the arrays of the result they are of');
  assert.throws(() => kindOf([{ of: 'genes' }, { of: 'sets' }]), { code: 'compare-genes-with-sets' });
});

test('a comparison turned around has the other sign, side and name, and back again is itself', () => {
  const [first] = joined([runOf('CD14', MONOCYTES)]).comparisons;
  const turned = turnedAround(first);
  assert.deepEqual([...turned.change.slice(0, 2)], [-6, -7]);
  assert.deepEqual([turned.up, turned.down, turned.name], ['Higher in ctrl', 'Higher in stim', 'CD14: ctrl vs stim']);
  assert.deepEqual(turnedAround(turned), first);
  const pair = pairOf(runOf('CD14', MONOCYTES), runOf('CD4', LYMPHOCYTES), { turn: true });
  assert.deepEqual(pair.counts, [1, 1, 1, 1, 0], 'alike and opposite change places');
  assert.equal(PAIR_KINDS[pair.kind[0]], 'opposite');

  const any = comparisonOf('CD14', MONOCYTES, { compare: 'any', field: 'stage', groups: ALL }, { question: 'any', compared: 'stage', groups: [{ name: 'a', cells: 3 }, { name: 'b', cells: 4 }] });
  assert.equal(any.directed, false);
  assert.throws(() => turnedAround(any), { code: 'compare-not-directed' });
});

test('comparisons beside each other are called by what they differ in, and never two alike', () => {
  const cellsOf = scope => comparisonOf('CD14', MONOCYTES, {}, { within: scope }).within;
  assert.deepEqual([null, { visible: false, page: 'P1' }, { visible: true }, { visible: true, field: 'cell_type', categories: ['CD14'] }].map(cellsOf), [null, 'P1', 'Visible cells', 'Visible cells of CD14']);
  const said = (contrast, cells, step = 's1', run = 'Differential expression') => ({ contrast, within: cells, name: cells === null ? contrast : `${cells}: ${contrast}`, run, step });
  assert.deepEqual(namesApart([said('stim vs ctrl', 'CD14'), said('stim vs ctrl', 'CD4')]), ['CD14', 'CD4']);
  assert.deepEqual(namesApart([said('low vs ctrl', 'CD14'), said('high vs ctrl', 'CD14')]), ['low vs ctrl', 'high vs ctrl']);
  assert.deepEqual(namesApart([said('low vs ctrl', 'CD14'), said('high vs ctrl', null)]), ['CD14: low vs ctrl', 'high vs ctrl']);
  assert.deepEqual(namesApart([said('stim vs ctrl', 'CD14', 's2'), said('stim vs ctrl', 'CD14', 's5')]), ['stim vs ctrl (step 2)', 'stim vs ctrl (step 5)']);
  assert.deepEqual(namesApart([said('stim vs ctrl', 'CD14')]), ['CD14: stim vs ctrl']);
  // A list of results: one of a single comparison by it, one of several by its run.
  const alone = (step, cells) => ({ step, comparisons: [{ group: null, ...said('stim vs ctrl', cells, step) }] });
  const several = { step: 's7', comparisons: ['T cell', 'B cell'].map(group => ({ group, ...said(group, null, 's7', 'Marker genes of cell_type') })) };
  assert.deepEqual(resultNames([several, alone('s5', 'CD14'), alone('s2', 'CD4')]), ['Marker genes of cell_type (step 7)', 'CD14 (step 5)', 'CD4 (step 2)']);
  assert.deepEqual(resultNames([several, alone('s5', 'CD14')])[1], 'CD14: stim vs ctrl (step 5)');
  assert.deepEqual(namesApart([said('T cell', null, 's2', 'Marker genes of louvain'), said('T cell', null, 's3', 'Marker genes of cell_type')]), ['T cell, Marker genes of louvain', 'T cell, Marker genes of cell_type']);
});

test('what two comparisons differ in is said first by the number they show', () => {
  const [monocyte, tCell] = comparisonsOf('markers', markers(), MARKERS_OPTIONS);
  assert.deepEqual(madeApart(monocyte, tCell), []);
  const [stored] = comparisonsOf('markers', markers({ foldChange: { mode: 'stored', base: null, by: 'negative' } }), MARKERS_OPTIONS);
  assert.deepEqual(madeApart(monocyte, stored)[0], { what: 'number', first: 'log2 fold change', second: 'log2 ratio of the means' });
  const other = comparisonOf('CD14', MONOCYTES, {}, { method: 'ttest', matrixRead: { matrix: 'raw', modality: 'rna' } });
  assert.deepEqual(madeApart(comparisonOf('CD14', MONOCYTES), other).map(({ what }) => what), ['test', 'matrix']);
});

test('what the change does to a gene of few counts is said of the runs it is true of', async () => {
  const labelsOf = async (type, rows, summary) => {
    const history = historyOfResults();
    for (const cells of ['CD14', 'CD4']) history.add('differential', differential(cells, rows, summary), within(cells).options);
    const { compared, drawn } = await formOver(history).run();
    return pairWords(compared, drawn).facts.map(({ label }) => label);
  };
  const across = test => ({
    foldChange: { mode: 'log2cpm', base: null, by: null }, method: test,
    replicates: { field: 'donor', asked: [], adjusted: [], paired: true, test, change: 0, sharedDonors: null, samples: [6, 6], samplesOf: [], samplesUnread: [[], []], smallSamples: [0, 0], genesWithUnmeasuredSamples: 0, samplesInBoth: 6,
      model: { counts: true, normFactors: [1, 1], libraries: 'genes kept', libraryField: null, medianLibrarySizes: null, priorTrend: null } },
  });
  assert.ok((await labelsOf('CD14', MONOCYTES, across('limma-trend'))).includes('Low genes'));
  assert.ok(!(await labelsOf('CD14', MONOCYTES, across('quasi-likelihood'))).includes('Low genes'));
  const ofCells = await labelsOf('CD14', MONOCYTES);
  assert.deepEqual(ofCells.filter(label => label === 'Low genes' || label === 'Far points'), []);
  assert.ok((await labelsOf('CD14', [...MONOCYTES, ['HBB', -27, 1e-4]])).includes('Far points'));
});

test('cells two comparisons share are said where their settings tell it', () => {
  const [monocyte, tCell] = comparisonsOf('markers', markers(), MARKERS_OPTIONS);
  assert.deepEqual(cellsShared(monocyte, tCell), { shared: 'yes', categories: [] }, "every group's rest holds the other groups");
  const [againstNK] = comparisonsOf('markers', markers({ reference: 'T cell' }), MARKERS_OPTIONS);
  assert.deepEqual(cellsShared(monocyte, againstNK), { shared: 'yes', categories: ['Monocyte', 'T cell'] });

  const monocytes = comparisonOf('CD14', MONOCYTES);
  assert.deepEqual(cellsShared(monocytes, comparisonOf('CD4', LYMPHOCYTES)), { shared: 'no', categories: [] });
  const dose = (high, options) => comparisonOf('CD14', MONOCYTES, { categoriesA: some(high), ...options });
  assert.deepEqual(cellsShared(dose('low dose'), dose('high dose')), { shared: 'yes', categories: ['ctrl'] }, 'one control for both');
  assert.deepEqual(cellsShared(dose('low dose'), dose('high dose', { categoriesB: some('untreated') })), { shared: 'no', categories: [] });
  assert.equal(cellsShared(monocytes, monocyte).shared, 'maybe', 'the settings do not say which cells of the type were in the label');
  assert.equal(cellsShared(monocytes, comparisonOf('CD14', MONOCYTES, { within: 'visible' })).shared, 'maybe');
  assert.equal(cellsShared(monocytes, { takes: null }).shared, 'maybe');
});

/** What a run across samples says of itself. */
const ACROSS = Object.freeze({
  foldChange: { mode: 'log2cpm', base: null, by: null }, method: 'quasi-likelihood',
  replicates: { field: 'donor', asked: [], adjusted: [], paired: true, test: 'quasi-likelihood', change: 0, sharedDonors: null, samples: [6, 6], samplesOf: [], samplesUnread: [[], []], smallSamples: [0, 0], genesWithUnmeasuredSamples: 0, samplesInBoth: 6,
    model: { counts: true, normFactors: [1, 1], libraries: 'genes kept', libraryField: null, medianLibrarySizes: null, priorTrend: null } },
});
const DRAWN = Object.freeze({ places: null, top: 2, maxAdjP: 0.05, minChange: 0, order: 'listed', limit: 0 });

test('the heatmap has the strongest of each comparison, and says of a gray cell why it was not tested', () => {
  const compared = joined([runOf('CD14', MONOCYTES, {}, ACROSS), runOf('CD4', LYMPHOCYTES, {}, ACROSS)]);
  const named = heatmap => heatmap.places.map(place => compared.names[place]);
  const heatmap = comparedHeatmap(compared, DRAWN);
  assert.deepEqual(named(heatmap), ['CXCL10', 'ISG15', 'CD3E'], 'two of each by adjusted p and then the change, each once');
  assert.deepEqual(heatmap.stars, [['***', ''], ['***', '***'], ['', '***']]);
  assert.deepEqual(heatmap.shared, [1, 2, 1]);
  assert.equal(heatmap.limit, 7);
  const asked = comparedHeatmap(compared, { ...DRAWN, places: ['TNF', 'IL6'].map(gene => compared.names.indexOf(gene)), limit: 3 });
  assert.deepEqual(named(asked), ['TNF', 'IL6']);
  assert.deepEqual(asked.why, [[null, 'Not among the genes this run was asked for'], ['Too few measured cells', null]]);
  assert.deepEqual([...matrixOf(asked).values], [1, 0, 0, 2], 'a tree takes one not tested as no change');
  assert.equal(asked.limit, 3);

  const shared = comparedHeatmap(compared, { ...DRAWN, top: 5, order: 'shared' });
  assert.deepEqual(named(shared), ['ISG15', 'LYZ', 'CXCL10', 'TNF', 'IL6', 'CD3E'], 'of both first, then of the first alone, then of the second');
  const turned = inOrder(shared, [1, 0], [1, 0]);
  assert.deepEqual([named(turned), turned.change[0]], [['LYZ', 'ISG15'], [1, -2]]);
});

test('a heatmap stars no comparison of cells, does not follow a ratio over nothing, and is of one number', () => {
  const far = [...MONOCYTES, ['HBB', -27, 1e-12]];
  const unlike = joined([runOf('CD14', far), runOf('CD4', LYMPHOCYTES, {}, { foldChange: { mode: 'stored', base: null, by: 'negative' } })]);
  const cells = joined([runOf('CD14', far), runOf('CD4', LYMPHOCYTES)]);
  const heatmap = comparedHeatmap(cells, { ...DRAWN, top: 9 });
  assert.ok(heatmap.stars.flat().every(star => star === ''), 'nearly every gene of thousands of cells would have three');
  assert.equal(cells.names[heatmap.places[4]], 'HBB', 'last of its comparison, however small its p');
  assert.equal(heatmap.limit, 7);
  assert.match(heatmapRefusal(unlike.comparisons), /^the numbers differ: log2 fold change, /);
  assert.throws(() => comparedHeatmap(unlike, DRAWN), { code: 'compare-heatmap-numbers' });
  assert.equal(heatmapRefusal([{ name: 'CD14' }, { name: 'CD4' }]), null, 'before a run it is not known');
  const byItself = (runs, places = null) => comparedHeatmap(joined(runs), { ...DRAWN, places, order: 'auto' }).order;
  const samples = ['CD14', 'CD4'].map(type => runOf(type, MONOCYTES, {}, ACROSS));
  assert.deepEqual([byItself(samples), byItself(samples, [1, 0]), byItself([runOf('CD14', MONOCYTES), runOf('CD4', MONOCYTES)])], ['shared', 'listed', 'listed']);
});

// ===========================================================================
// The analysis
// ===========================================================================

/** Compare results over a history, its run and its drawing recorded. */
function formOver(history, { opened = [] } = {}) {
  const dataLayer = { state: null, getGeneIdentities: async () => NO_IDENTITIES, getPages: () => [], getPageInfo: () => null };
  const ui = new CompareResultsUI({ comparisonModule: { history: () => history, openAnalysis: async (id, preset) => { opened.push([id, preset]); } }, dataLayer, multiVariableAnalysis: {} });
  ui._isCurrentAnalysisRequest = () => true;
  const run = async (options = {}) => {
    ui._options = { ...ui._requireOptions(), ...options };
    ui._lastResult = await ui._runAnalysisImpl(ui._options, 1, { step() {}, items() {} }, { inputs: { results: ui._read(ui._options) } });
    ui._resultInputs = { options: structuredClone(ui._options), provenance: provenanceOf('compare', { results: ui._options.results }) };
    return ui._lastResult;
  };
  return { ui, run, blocker: options => ui._getRunBlocker({ ...ui._requireOptions(), ...options }) };
}
/** A history of stim against ctrl in two cell types, each a run by itself. */
function twoRuns() {
  const history = historyOfResults();
  history.add('differential', differential('CD14', MONOCYTES), within('CD14').options);
  history.add('differential', differential('CD4', LYMPHOCYTES), within('CD4').options);
  return history;
}

test('by itself it compares the newest result, with the one before it where that is a single comparison', async () => {
  const history = historyOfResults();
  assert.match(formOver(history).blocker(), /^No result to compare yet\./);
  history.add('differential', differential('CD14', MONOCYTES), within('CD14').options);
  assert.match(formOver(history).blocker(), /^Only one comparison so far\./);
  history.add('markers', markers(), { cells: 'all' });
  const { run, blocker } = formOver(history);
  assert.equal(blocker(), null);
  assert.deepEqual((await run()).compared.comparisons.map(({ step, name }) => [step, name]), [['s2', 'Monocyte'], ['s2', 'T cell']]);
  // The newest is a single one now: the one before it stands beside it, and any others where they are named.
  history.add('differential', differential('CD4', LYMPHOCYTES), within('CD4').options);
  assert.deepEqual((await run()).compared.comparisons.map(({ step }) => step), ['s3', 's2', 's2']);
  const named = ['s1', 's3'].map(step => ({ step, analysis: 'differential' }));
  assert.deepEqual((await run({ results: named })).compared.comparisons.map(({ step }) => step), ['s1', 's3']);
});

test('a comparison keeps what it read, and which two are drawn, turned or not, computes nothing', async () => {
  const history = twoRuns();
  const { ui, run } = formOver(history);
  const { raw, drawn } = await run();
  assert.deepEqual([drawn.first.step, drawn.second.step], ['s2', 's1']);
  // The history goes on without the steps it read.
  history.active.steps.delete('s1');
  const turned = await ui._rebuildForDisplay({ ...ui._options, turnSecond: true, maxAdjP: 1e-3 });
  assert.equal(turned.raw, raw);
  assert.deepEqual([...turned.drawn.pair.y], [...drawn.pair.y].map(value => -value));
  assert.equal(turned.drawn.pair.correlation, -drawn.pair.correlation || 0);
  const swapped = await ui._rebuildForDisplay({ ...ui._options, first: { step: 's1', analysis: 'differential', group: null } });
  assert.deepEqual([swapped.drawn.first.step, swapped.drawn.second.step], ['s1', 's2'], 'the other one stands against it by itself');
  const back = decodeAnalysisResult(ui.exportResult().payload);
  assert.deepEqual(back.sources.map(({ step, comparisons }) => [step, comparisons.length]), [['s2', 1], ['s1', 1]]);
  assert.deepEqual(restoredResultPayload(ui.exportResult(), 'compare').names, raw.names, 'a session holds it whole');
});

test('a group renamed since its run is called by its name now, and found by either', async () => {
  const history = historyOfResults();
  history.add('markers', markers(), { cells: 'all' }, {}, { renamedCategories: [{ source: 'obs', field: 'cell_type', category: 'T', name: 'T cell' }] });
  const { ui, run } = formOver(history);
  for (const group of ['T cell', 'T']) {
    const first = { step: 's1', analysis: 'markers', group };
    const { drawn, raw } = await run({ first });
    assert.deepEqual([drawn.first.name, drawn.first.group, drawn.second.name], ['T', 'T cell', 'Monocyte']);
    assert.deepEqual(raw.sources[0].result.stats.groups.map(({ groupName }) => groupName), ['Monocyte', 'T', 'NK cell']);
    const { choices } = ui._getOptionsContext().comparisonChoices({ key: 'first' }, ui._options);
    assert.deepEqual(choices.map(({ value, label }) => [value, label]), [[heldNameKey({ ...first, group: 'Monocyte' }), 'Monocyte'], [heldNameKey(first), 'T']]);
  }
});

test('it is out of date once a run would read other results, and not because one it read is gone', async () => {
  const history = twoRuns();
  const { ui, run } = formOver(history);
  await run();
  const changes = async options => { ui._options = { ...ui._options, ...options }; return ui.getChanges(); };
  const named = steps => ({ results: steps.map(step => ({ step, analysis: 'differential' })) });
  assert.deepEqual(await changes({}), []);
  assert.deepEqual(await changes(named(['s1', 's2'])), [], 'the same two, by name');
  assert.equal((await changes(named(['s1']))).length, 1);
  history.active.steps.delete('s1');
  assert.deepEqual(await changes({ results: null }), []);
  history.add('markers', markers(), { cells: 'all' });
  assert.deepEqual(await changes({}), ['There is a newer result than those compared.']);
  assert.deepEqual(await changes(named(['s1', 's2'])), [], 'by name it stays, whatever runs after it');
});

test('from the picture to the test: two responses of one contrast in two cell types open Differential expression filled in', async () => {
  const opened = [];
  const { ui, run } = formOver(twoRuns(), { opened });
  await run();
  ui._testDifference();
  const [[id, { options }]] = opened;
  assert.equal(id, 'differential');
  assert.deepEqual([options.within, options.withinField, options.responseIn, options.lessThatIn, options.field], ['against', 'cell_type', 'CD4', 'CD14', 'label']);
  // Of the marker genes of two groups there is no such test, and the words say which one there is.
  const lacking = async fill => {
    const history = historyOfResults();
    fill(history);
    const { drawn: { difference } } = await formOver(history).run();
    assert.equal(difference.options, null);
    return difference.lacking;
  };
  const added = (type, options) => history => history.add('differential', differential(type, MONOCYTES), within(type, options).options);
  const two = (...adds) => history => adds.forEach(add => add(history));
  assert.match(await lacking(history => history.add('markers', markers(), { cells: 'all' })), /two runs of Differential expression/);
  assert.match(await lacking(two(added('CD14'), added('CD4', { within: 'all' }))), /one category with another/);
  assert.match(await lacking(two(added('CD14'), added('CD4', { withinField: 'louvain' }))), /different fields/);
  assert.match(await lacking(two(added('CD14'), added('CD4', { categoriesB: some('other') }))), /different groups/);
});

test('of a run over a reference each group in each category is a comparison, and one group in two categories is what the test asks of', async () => {
  const placeOf = new Map(MONOCYTES.map(([gene], place) => [gene, place]));
  const [changes, ran] = [{ 'CD14 low': 1, 'CD14 high': 2, 'CD4 low': 3, 'CD4 high': 4 }, differential('CD14', []).summary];
  const { groupAName: _a, groupBName: _b, groupASize: _sizeA, groupBSize: _sizeB, sides: _sides, ...about } = { ...ran, ...ACROSS };
  const summary = { ...about, question: 'any', within: null, groups: ['ctrl', 'low', 'high'].map(name => ({ name, cells: 9 })) };
  const test = (part, rows, question) => ({ ...part, refusal: null, table: tableOfRows(rows.map(row => ({ gene: 'ISG15', pValue: 1e-4, adjustedPValue: 1e-4, ...row })), placeOf, question), untested: new Uint8Array(MONOCYTES.length) });
  const history = historyOfResults();
  history.add('differential', {
    byCategory: { field: 'cell_type' }, reference: 'ctrl', genes: [...placeOf.keys()], summary, metadata: {},
    categories: ['CD14', 'CD4'].map(name => ({
      ...test({ name, summary }, [{}], 'any'),
      against: ['low', 'high'].map(group => test({ name: group, summary: { ...ran, ...ACROSS, sides: [[group], ['ctrl']], groupAName: group, within: null } }, [{ log2FoldChange: changes[`${name} ${group}`] }], 'groups')),
    })),
  }, { compare: 'any', field: 'label', groups: ALL, reference: 'ctrl', within: 'each', withinField: 'cell_type', withinCategories: ALL });
  const opened = [];
  const { ui, run } = formOver(history, { opened });
  const { compared, drawn } = await run();
  assert.deepEqual(compared.comparisons.map(({ group, name, change }) => [group, name, change[0]]), [
    ['CD14 · low', 'CD14: low over ctrl', 1], ['CD14 · high', 'CD14: high over ctrl', 2], ['CD4 · low', 'CD4: low over ctrl', 3], ['CD4 · high', 'CD4: high over ctrl', 4],
  ]);
  assert.match(drawn.difference.lacking, /different groups/, 'two groups in one category');
  const named = group => ({ step: 's1', analysis: 'differential', group });
  ui._lastResult = await ui._rebuildForDisplay({ ...ui._options, first: named('CD14 · low'), second: named('CD4 · low') });
  ui._testDifference();
  const [[, { options }]] = opened;
  assert.deepEqual([options.compare, options.categoriesA, options.categoriesB, options.within, options.responseIn, options.lessThatIn], ['categories', some('low'), some('ctrl'), 'against', 'CD14', 'CD4']);
});

test('the file and an agent read every gene of the results, and why one has no number', async () => {
  const { ui, run } = formOver(twoRuns());
  await run();
  const lines = (await (await ui.tableFile()).csv.text()).trim().split('\n').filter(line => !line.startsWith('#')).map(line => line.split(','));
  assert.deepEqual(lines[0], ['gene_id', 'gene', '1_change', '1_adjusted_p', '1_not_tested_because', '2_change', '2_adjusted_p', '2_not_tested_because']);
  const rowOf = gene => lines.find(line => line[1] === gene).slice(2);
  assert.deepEqual(rowOf('IL6'), ['2', '0.001', '', '', '', 'Too few measured cells']);
  assert.deepEqual(rowOf('TNF'), ['', '', 'Not among the genes this run was asked for', '1', '0.02', '']);
  const { names, unmatched } = await ui.placeNames(['IL6', 'NOPE']);
  assert.deepEqual([names, unmatched], [['IL6'], ['NOPE']]);
  assert.deepEqual(ui._namedTable(ui._lastResult, names).rows.map(row => row.slice(2)), [[2, 1e-3, null], [null, null, 'Too few measured cells']]);
});

test('the heatmap has a column for every comparison of the results, in the order asked for, and an agent reads it whole', async () => {
  const history = historyOfResults();
  for (const [type, rows] of [['CD14', MONOCYTES], ['B', LYMPHOCYTES], ['CD16', MONOCYTES]]) history.add('differential', differential(type, rows, ACROSS), within(type).options);
  const results = ['s1', 's2', 's3'].map(step => ({ step, analysis: 'differential' }));
  const { ui, run } = formOver(history);
  const { data, drawn, raw } = await run({ results, draw: 'heatmap' });
  assert.deepEqual(data.columns, ['CD14', 'B', 'CD16']);
  assert.deepEqual(data.breaks, [2, 4], 'a line where fewer comparisons share the genes under it');
  assert.equal(ui._getOutcome().line, '6 genes · 3 comparisons');
  assert.ok(ui._resultSay(ui._lastResult).facts.every(({ label }) => label !== 'No stars'));

  const tree = await ui._rebuildForDisplay({ ...ui._options, rowOrder: 'tree' });
  assert.equal(tree.raw, raw);
  assert.equal(Math.abs(tree.data.columns.indexOf('CD14') - tree.data.columns.indexOf('CD16')), 1, 'the two alike stand together');
  assert.deepEqual(tree.drawn.comparisons.map(({ within: cells }) => cells), tree.data.columns);
  assert.deepEqual([...tree.data.rows].sort(), [...data.rows].sort());

  const chosen = await ui._rebuildForDisplay({ ...ui._options, geneSets: [{ name: 'Interferon', genes: ['TNF', 'ISG15', 'NOPE'] }], rowOrder: 'listed' });
  assert.deepEqual([chosen.data.rows, chosen.drawn.chosen.absent], [['TNF', 'ISG15'], ['NOPE']]);

  const { rows, total } = ui._resultTable(ui._lastResult, 4);
  assert.deepEqual([rows.length, total], [3, 18], 'whole genes: one in its three comparisons');
  assert.match(ui._runWords(ui._lastResult), /^The log2 fold change .*was drawn for 3 comparisons/);
  // Two results may call two genes by one name: a row each, told apart by the identifier.
  ui._lastResult = { raw: { ...raw, names: raw.names.map(name => (name === 'TNF' ? 'ISG15' : name)), ids: raw.names.map(name => `ENS-${name}`) } };
  const twice = await ui._rebuildForDisplay({ ...ui._options, geneSets: [{ name: 'Interferon', genes: ['ISG15', 'IL6'] }] });
  assert.deepEqual(twice.data.rows, ['ISG15 (ENS-ISG15)', 'ISG15 (ENS-TNF)', 'IL6']);

  // Of two numbers there is no heatmap: the choice says so, and a run that asks for one is refused.
  const unlike = historyOfResults();
  for (const mode of ['log1p', 'stored']) unlike.add('differential', differential('CD14', MONOCYTES, { foldChange: { mode, base: null, by: 'set' } }), within('CD14').options);
  const form = formOver(unlike);
  await form.run();
  assert.match(form.ui._getOptionsContext().heatmapRefusal(form.ui._options), /^the numbers differ: /);
  await assert.rejects(form.run({ draw: 'heatmap' }), { code: 'compare-many-numbers' });
  assert.equal(drawn.comparisons.length, 3);
});

// ===========================================================================
// The plot
// ===========================================================================

test('the heatmap is one scale about 0, says what its marks are, and leaves what was not tested off it', () => {
  const compared = joined([runOf('CD14', MONOCYTES, {}, ACROSS), runOf('CD4', LYMPHOCYTES, {}, ACROSS)]);
  const heatmap = comparedHeatmap(compared, { ...DRAWN, top: 5, order: 'shared' });
  const data = { heatmap, rows: heatmap.places.map(place => compared.names[place]), columns: ['CD14', 'CD4 <b>'], axis: 'log2 fold change', short: 'log2FC', trees: { rows: null, columns: null }, breaks: [2], emptyText: 'No gene' };
  const box = { width: 212, height: comparisonHeatmap.panelRoom(data, { width: 212 }).height, onPaper: false };
  const [untested, changes] = comparisonHeatmap.buildTraces(data, {}, null, box);
  assert.deepEqual([changes.zmin, changes.zmax], [-7, 7]);
  const [tnf, il6] = ['TNF', 'IL6'].map(gene => data.rows.indexOf(gene));
  assert.deepEqual([changes.z[tnf], changes.z[il6]], [[1, null], [null, 2]]);
  assert.deepEqual([untested.z[tnf], untested.z[il6]], [[null, 1], [1, null]], 'the gray lies under each cell without a number, and there alone');
  assert.deepEqual([untested.hoverongaps, changes.hoverongaps], [false, false], 'and the pointer reads the trace that has something there');
  assert.deepEqual([untested.text[tnf], changes.text[tnf]], [['', '–'], ['*', '']], 'and each writes the words of its own squares');
  assert.ok(changes.x.every(name => !name.includes('<')));
  const layout = comparisonHeatmap.buildLayout(data, {}, null, box);
  assert.match(layout.annotations[0].text.replaceAll('<br>', ' '), /\* ≤ 0\.05.*not tested/);
  assert.equal(layout.shapes.length, 1);
  const { columns, rows } = comparisonHeatmap.exportCSV(data);
  assert.equal(columns.length, 6);
  assert.deepEqual([rows[tnf].CD14_change, rows[tnf]['CD4 <b>_change']], [1, null]);
  const none = { ...data, heatmap: comparedHeatmap(compared, { ...DRAWN, maxAdjP: 0 }), rows: [], breaks: [] };
  assert.deepEqual(comparisonHeatmap.buildTraces(none, {}, null, { ...box, height: comparisonHeatmap.panelRoom(none, { width: 212 }).height }), [], 'with nothing to draw it is its words');
});

/** The figure of two comparisons with these changes, in a panel. */
function figureOf(points, { sameNumber = true, farthest = [Infinity, Infinity], limit = 0, names = { first: 'CD14', second: 'CD4' }, box = { width: 212, height: 320, onPaper: false } } = {}) {
  const [x, y, kind] = [0, 1, 2].map(at => points.map(point => point[at]));
  const pair = {
    names: points.map((_, at) => `G${at}`), x: Float64Array.from(x), y: Float64Array.from(y), adjustedX: new Float64Array(x.length), adjustedY: new Float64Array(x.length),
    kind: Uint8Array.from(kind), counts: PAIR_KINDS.map((_, place) => kind.filter(each => each === place).length),
  };
  return buildComparisonPairFigure({ pair, names, axes: { x: 'log2 fold change', y: 'log2 fold change' }, short: { x: 'log2FC', y: 'log2FC' }, sameNumber, named: [0], absent: [], limit, farthest }, { pointSize: 6 }, box);
}

test('the axes end past the significant points, or as asked, and a point past them is a triangle with its own numbers', () => {
  const points = [[4, 5, 0], [-2, 3, 1], [9, 1, 4], [27, 1, 2]];
  const pastOf = figure => figure.traces.find(({ name }) => name === 'Past an axis');
  const [near] = [figureOf(points, { farthest: [15, 15] })];
  assert.deepEqual(pastOf(near).text, ['G2', 'G3'], 'one of neither, and one whose change is over nothing');
  assert.deepEqual(near.layout.xaxis.range, near.layout.yaxis.range, 'the same number has one length');
  assert.deepEqual(pastOf(near).customdata.map(([change]) => change), [9, 27]);
  assert.ok(pastOf(near).x.every(value => value < near.layout.xaxis.range[1]));
  assert.deepEqual(pastOf(figureOf(points)).text, [], 'the axes follow every other change');
  assert.deepEqual(pastOf(figureOf(points, { limit: 3 })).text.sort(), ['G0', 'G2', 'G3']);
  assert.equal(near.layout.shapes.length, 1);
  assert.equal(figureOf(points, { sameNumber: false }).layout.shapes, undefined, 'no diagonal between two numbers');
});

test('in a narrow panel the legend stays inside, a long name giving way and never its count, and the points keep most of the room', () => {
  const names = { first: 'Classical monocytes, activated', second: 'CD4' };
  const box = { width: 212, height: 320, onPaper: false };
  const { traces, layout } = figureOf([[4, 5, 0], [-2, 3, 2]], { names, box });
  const entries = traces.filter(({ showlegend }) => showlegend !== false).map(({ name }) => name);
  assert.equal(entries.length, PAIR_KINDS.length);
  assert.match(entries[2], /^Only Classical.*… \(1\)$/);
  const font = { size: layout.legend.font.size, family: layout.legend.font.family };
  assert.ok(entries.every(entry => textWidth(entry, font) + 41 <= box.width), entries.join(' | '));
  assert.ok(box.height - layout.margin.t - layout.margin.b >= 100);
  const wide = figureOf([[4, 5, 0], [-2, 3, 2]], { names, box: { width: 1000, height: 600, onPaper: false } });
  assert.ok(wide.traces.some(({ name }) => name === `Only ${names.first} (1)`), 'whole where there is room');
  assert.ok(wide.layout.margin.t < layout.margin.t, 'and in fewer rows');
  assert.ok(wide.layout.margin.b < layout.margin.b, 'and an axis says what it is in one line');
});
