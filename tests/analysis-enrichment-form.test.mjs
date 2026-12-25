/**
 * Enrichment's form (`ui/analysis-types/enrichment-ui.js`), from the result
 * it reads to its own: a run on the panel's Marker genes with a person's own
 * file of sets, what the Run row says before there is a result to read, how
 * many of the file's genes it says the result has once there is one, what
 * an `analysis.run` of it runs first, and when its result is out of date, by
 * another version of Cellucid too. Then on gene programs, a result of
 * Compute: what stands in the way of reading them and the way out of it, and
 * a program named since, which needs no other run.
 *
 * The result read is a real Marker genes analysis's, its statistics planted;
 * the drawing is recorded instead of made. The numbers themselves are
 * `analysis-enrichment-engine`'s.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { plainSentence } from '../assets/js/app/actions/targets/names.js';
import { byEarlier } from './helpers/earlier-code.mjs';
import { inputsNow } from '../assets/js/app/analysis/shared/held-cells.js';
import { everyCellShown } from './helpers/every-cell-shown.mjs';
import { blockOf } from './helpers/dotplot-blocks.mjs';
import { recordNotices } from './helpers/recorded-notices.mjs';
import { until } from './helpers/until.mjs';
import { heldCells } from './helpers/held-cells.mjs';
import { withFakeDOM } from './helpers/fake-analysis-modal-dom.mjs';
import { runForm, runStages } from './helpers/run-form.mjs';

const { reportActionFailure } = await import('../assets/js/app/actions/control-dispatch.js');
const { installAnalysisActions } = await import('../assets/js/app/analysis/actions.js');
const { analysisActions } = await import('../assets/js/app/actions/definitions/analysis.js');
const { getComputeManager } = await import('../assets/js/app/analysis/operations/compute-manager.js');
const { executeOperation } = await import('../assets/js/app/analysis/operations/operation-handlers.js');
const { analysisRows, rowsOf } = await import('../assets/js/app/analysis/options/analysis-rows.js');
const { ComparisonModule } = await import('../assets/js/app/analysis/comparison-module.js');
const { DEAnalysisUI } = await import('../assets/js/app/analysis/ui/analysis-types/de-analysis-ui.js');
const { DotplotUI } = await import('../assets/js/app/analysis/ui/analysis-types/dotplot-ui.js');
const { EnrichmentUI } = await import('../assets/js/app/analysis/ui/analysis-types/enrichment-ui.js');
const { GenesPanelUI } = await import('../assets/js/app/analysis/ui/analysis-types/genes-panel-ui.js');
const { resultCode } = await import('../assets/js/data/kept/result-code.js');
const { DerivedResultsRegistry } = await import('../assets/js/app/registries/derived-results.js');
const { NO_IDENTITIES } = await import('../assets/js/data/gene-names.js');
const { LIBRARY_REFUSALS, LibraryRefused } = await import('../assets/js/data/library/library-refused.js');
const { openOwnLibraryFile } = await import('../assets/js/data/library/store.js');
const { forgetLibraryFile } = await import('../assets/js/data/kept/library-files.js');
const { makePage } = await import('./history-fake-page.mjs');
const { CATEGORY_LISTING } = await import('./helpers/category-listing.mjs');
const { LIBRARY_CATALOG, librarySite } = await import('./helpers/library-site.mjs');

globalThis.HTMLElement ??= class HTMLElement {};
// Work that runs as long as work in progress waits to be shown publishes its card.
recordNotices();

const GENES = Array.from({ length: 120 }, (_, gene) => `GENE${gene}`);
const GROUPS = ['T cell', 'B cell', 'Platelet'];

/** Gene g scores highest in the T cells the smaller g is, in the B cells the larger; no score but these. */
const scoreOf = (group, gene) => (group === 0 ? 60 - gene : gene - 60) + 0.5;

/** What a Marker genes run says of every gene in every group: the platelets too few to test. */
function markerStatistics(score = scoreOf, genes = GENES) {
  const lane = (ArrayType, value) => GROUPS.map((_, group) => ArrayType.from(genes, (_name, gene) => (group === 2 ? NaN : value(group, gene))));
  const p = (group, gene) => Math.exp(-Math.abs(score(group, gene)) / 2);
  return {
    stats: {
      genes,
      groups: GROUPS.map((groupName, group) => ({
        groupId: `category:"${groupName}"`, groupName, cellCount: [400, 200, 4][group], color: '#336699', tested: group < 2, small: group === 2, smallFate: group === 2 ? 'skipped' : null, reference: false,
      })),
      scoresByGroup: lane(Float64Array, score), log2FoldChangeByGroup: lane(Float32Array, (group, gene) => score(group, gene) / 20),
      pValuesByGroup: lane(Float64Array, p), adjustedPValuesByGroup: lane(Float64Array, p),
      pctInByGroup: lane(Float32Array, () => 50), pctRefByGroup: lane(Float32Array, () => 50), aurocByGroup: lane(Float32Array, () => 0.5),
      genesTestedByGroup: [genes.length, genes.length, 0],
    },
    metadata: {
      groupBy: 'cell_type', matrix: 'X', matrixLabel: 'X', matrixRead: { matrix: 'X', modality: null }, values: null, foldChange: { mode: 'log1p', base: null, by: 'record' }, method: 'wilcox', correction: 'bh',
      grouping: { field: 'cell_type', columns: [{ key: 'cell_type', modality: null }], categories: [...GROUPS] }, groupCategories: [0, 1, 2], donors: null, geneSample: null, unreadGroups: [],
      pConvention: 'exact', groupCount: 3, testedCount: 2, skippedGroups: [{ name: GROUPS[2], cells: 4 }], pooledGroups: [], lowNGroups: [], minCellsPerSide: 10,
    },
  };
}

const placeIn = (genes, gene) => (genes.includes(gene) ? genes.indexOf(gene) : undefined);

function dataLayer(genes) {
  const derivedResults = new DerivedResultsRegistry();
  return {
    ...CATEGORY_LISTING,
    state: { pointCount: 604, ...everyCellShown(604), obsData: { fields: [{ key: 'cell_type', kind: 'category', categories: [...GROUPS] }] }, varData: { fields: genes.map(key => ({ key })) }, getDataMapping: () => ({ expression: 'X', geneNames: 'index' }), getDerivedResults: () => derivedResults },
    getVariableInfo: (type, key) => ({ key }), getAvailableVariables: () => [], getColoringCategoricalField: () => null, getPages: () => [], getPageInfo: () => null, getCellCountForPageId: () => 0,
    getExpressionMatrices: () => ({ choices: [{ value: 'mapped', label: 'Mapped (X)' }], reason: null }),
    resolveExpressionMatrix: () => ({ matrix: 'X', read: null, label: 'Mapped (X)' }),
    matrixHoldsCounts: () => false, expressionTransformOf: () => ({ normalize: false, log1p: false }), testTransformOf: () => ({ normalize: false, log1p: false }),
    geneCellsOf: async () => null, geneCellsNow: () => null, getGeneKeys: async () => genes, getGenePlaces: async () => gene => placeIn(genes, gene), getGeneIdentities: async () => NO_IDENTITIES, computeGeneFamilyCounts: () => ({ mito: 0, ribo: 0, hemo: 0 }),
    holdInputs() { return inputsNow(this); },
  };
}

/** A panel of Marker genes and Enrichment, each drawing noted in `drawn`; `link`: what it is given of the computed data. */
function panel(genes = GENES, link = null) {
  const layer = dataLayer(genes);
  const listeners = new Set();
  const uis = new Map();
  const comparisonModule = {
    dataLayer: layer,
    getUI: id => uis.get(id) ?? null,
    onResultChange: listener => { listeners.add(listener); return () => listeners.delete(listener); },
    // Which result came after which is the module's own to say.
    _cameAt: new WeakMap(), _resultsCame: 0, _resultListeners: { notify: ui => { for (const listener of listeners) listener(ui); } },
    announceResult: ComparisonModule.prototype.announceResult, cameAt: ComparisonModule.prototype.cameAt,
    computedResults: () => link,
  };
  const make = (id, UI) => {
    const ui = new UI({ comparisonModule, dataLayer: layer, multiVariableAnalysis: {} });
    ui.drawn = [];
    ui._showResult = async result => { ui.drawn.push(result); return {}; };
    uis.set(id, ui);
    return ui;
  };
  const markers = make('genesPanel', GenesPanelUI);
  const enrichment = make('enrichment', EnrichmentUI);
  const showMarkers = async (statistics = markerStatistics(), options = {}) => {
    markers._lastResult = { ...statistics, type: 'markers' };
    const ran = { ...markers.getOptions(), cells: 'all', ...options };
    markers._resultInputs = { options: ran, provenance: { code: resultCode('markers'), dataset: null, mapping: null, values: null, genesBy: null, genesReadFor: null, options: ran, arrays: [], cells: null, visible: null, pages: [] } };
    markers.getChanges = async () => [];
    comparisonModule.announceResult(markers);
  };
  return { markers, enrichment, uis, comparisonModule, showMarkers };
}

const text = string => new TextEncoder().encode(string);
/** The newest version of an entry of the tests' library, as an option names it. */
const newestOf = id => (({ version, sha256 }) => ({ version, sha256 }))(LIBRARY_CATALOG.entries.find(entry => entry.id === id).versions[0]);
/** A set among the first genes, one among the last, one spread evenly and one of genes the data lack; none shares a gene. */
const OWN_SETS = [
  ['FIRST', GENES.filter((_, gene) => gene < 40 && gene % 2 === 0)], ['LAST', GENES.filter((_, gene) => gene >= 80 && gene % 2 === 0)], ['EVEN', GENES.filter((_, gene) => gene % 6 === 1)], ['ELSEWHERE', Array.from({ length: 20 }, (_, k) => `OTHER${k}`)],
].map(([name, genes]) => [name, '', ...genes].join('\t')).join('\n');
const ownSets = async (name = 'mine.gmt', sets = OWN_SETS) => (await openOwnLibraryFile(name, text(sets), { kind: 'gene-sets' })).value;

test('a run reads every gene Marker genes tested, shows its first numbers while it refines them, and leaves the result with what it stands on', async () => {
  const { enrichment, showMarkers } = panel();
  await showMarkers();
  enrichment.setOptions({ geneSets: await ownSets() });
  let during = null;
  let pending = null;
  const show = enrichment._showProvisional;
  enrichment._showResult = async ({ raw }) => { pending ??= raw.columns.map(column => column.pending?.includes(1) ?? false); };
  enrichment._showProvisional = async function provisional(result, requestId) {
    await show.call(this, result, requestId);
    // On screen, and nowhere else: what is saved, exported or read by an agent is the result before it.
    during = { viewed: this._viewedResult() === result, kept: this.getLastResult(), saved: this.exportResult(), pending };
  };
  assert.equal(await runForm(enrichment), null);
  assert.deepEqual(during, { viewed: true, kept: null, saved: null, pending: [true, true] });

  const { raw, data } = enrichment.getLastResult();
  assert.equal(enrichment._viewedResult(), enrichment.getLastResult(), 'the run ended: what is shown is what is kept');
  assert.deepEqual(raw.columns.map(({ name }) => name), ['T cell', 'B cell'], 'the groups Marker genes tested');
  const [first, last, even] = [0, 1, 2].map(set => raw.columns.map(column => [Math.sign(column.nes[column.set.indexOf(set)]), column.adjusted[column.set.indexOf(set)] < 0.01]));
  assert.deepEqual([first, last], [[[1, true], [-1, true]], [[-1, true], [1, true]]], 'the first genes are the T cells\', the last the B cells\'');
  assert.ok(even.every(([, held]) => !held));
  assert.ok(raw.columns.every(({ pending, set }) => pending === null && set.length === 3));
  assert.deepEqual([raw.library.record.genes_found, raw.library.record.genes], [60, 80], 'the genes the data lack are counted');
  assert.deepEqual(data.sets.map(({ name }) => name).toSorted(), ['EVEN', 'FIRST', 'LAST']);
  assert.deepEqual(raw.source.notTested, [{ category: 'Platelet', group: null }]);
  assert.deepEqual([raw.library.record.name, raw.library.record.version], ['mine.gmt', undefined], 'a person\'s own file has no version');

  assert.equal(enrichment.describeRun(), "Marker genes of cell_type; mine.gmt; Preranked GSEA, p-values by fgsea's multilevel test: genes ranked by score, score weight 1, sets of 15 to 500 genes, 1,000 first draws, 101 draws a level, seed 0. Adjusted p: Benjamini-Hochberg over the sets of each group");
  const { columns, rows, total, about } = enrichment.describeResult(1);
  assert.equal(total, 6);
  assert.equal(rows.length, 2, 'the strongest set of each group');
  assert.deepEqual(columns.slice(0, 2), ['group', 'set']);
  assert.match(about.read_from, /^Marker genes of cell_type$/);
  assert.match(enrichment.resultCitation(), /fgsea|Fast gene set enrichment/);
});

test('it says the cells of the result it was read from, as they were then, after a session too', async () => {
  const { markers, enrichment, showMarkers } = panel();
  const page = { name: 'Lasso', cells: 200, digest: 'l' };
  await showMarkers(markerStatistics(), { cells: 'page:p9' });
  Object.assign(markers._resultInputs.provenance, { cells: { open: 604, of: 604, digest: 'd', method: null, seed: null }, pages: [page] });
  enrichment.setOptions({ geneSets: await ownSets(), method: 'ora', maxAdjP: null });
  await runForm(enrichment);
  const says = ui => { ui._showCellsOf(ui.resultCells()); return ui._titleOf(ui.getLastResult()); };
  assert.equal(says(enrichment), 'Enrichment: Marker genes of cell_type · mine.gmt in Lasso');
  assert.match(enrichment.describeRun(), /; on the cells of Lasso, 200 of 604 cells$/);
  // Marker genes runs again on every open cell: this one stays what it is of.
  await showMarkers();
  assert.equal(says(enrichment), 'Enrichment: Marker genes of cell_type · mine.gmt in Lasso');
  assert.equal(enrichment.getLastResult().raw.source.scope, 'page:p9', 'and another analysis goes on from those cells');
  const opened = panel().enrichment;
  await opened.importResult(enrichment.exportResult());
  assert.equal(says(opened), 'Enrichment: Marker genes of cell_type · mine.gmt in Lasso');
});

test('another analysis opened from the marker genes or a dot plot is of the cells the result is of, whatever is chosen since', async () => {
  const { markers, comparisonModule, showMarkers } = panel();
  const opened = [];
  comparisonModule.openAnalysis = async (mode, { options }) => { opened.push([mode, options.groupBy, options.cells, options.geneSets.map(({ name }) => name)]); };
  await showMarkers(markerStatistics(), { cells: 'page:p9' });
  let pages = [{ id: 'p9', name: 'Lasso' }];
  markers.dataLayer.getPages = () => pages;
  markers.getMarkerGeneSets = () => [{ name: 'T cell', genes: ['GENE0'] }];
  markers._options = { ...markers.getOptions(), cells: 'visible' };
  await withFakeDOM(async () => {
    markers._resultSay = () => ({ text: '', facts: [] });
    const buttons = markers._renderResultHeader({ ...markers._lastResult, selection: { groups: [] } }).querySelectorAll('button');
    for (const label of ['Score as signature', 'Dot plot']) buttons.find(button => button.textContent === label).dispatchEvent({ type: 'click' });
  });
  const dotplot = Object.assign(Object.create(DotplotUI.prototype), {
    comparisonModule, dataLayer: markers.dataLayer, _options: { cells: 'visible' }, _resultInputs: { options: { cells: 'page:p9' } },
    _lastResult: { summary: { groupBy: 'cell_type', blocks: [blockOf(['GENE0', 'GENE1'])], genes: ['GENE0', 'GENE1'], geneSets: [{ name: 'Mine', start: 0, end: 2 }] } },
  });
  await dotplot.scoreAsSignature();
  // The page is deleted: its cells are no longer there to go on with, and no other ones are taken for them.
  pages = [];
  await assert.rejects(dotplot.scoreAsSignature(), { code: 'analysis-page-gone' });
  assert.deepEqual(opened, [
    ['signature', 'cell_type', 'page:p9', ['T cell']], ['dotplot', 'cell_type', 'page:p9', ['T cell']], ['signature', 'cell_type', 'page:p9', ['Mine']],
  ]);
});

test('p-values refined while the first ones are being drawn wait for that drawing, then are written into it', async () => {
  const { enrichment, showMarkers } = panel();
  await showMarkers();
  enrichment.setOptions({ geneSets: await ownSets() });
  const order = [];
  const show = enrichment._showProvisional;
  enrichment._showProvisional = async function slowly(result, requestId) {
    // A drawing that takes longer than the whole refining does.
    while (result.raw.columns.some(column => column.pending.includes(1))) await new Promise(resolve => setImmediate(resolve));
    await show.call(this, result, requestId);
    order.push('drawn');
  };
  const write = enrichment._writeOn;
  enrichment._writeOn = function noted(shownNow, raw) { order.push('written'); return write.call(this, shownNow, raw); };
  assert.equal(await runForm(enrichment), null);
  assert.equal(order[0], 'drawn');
  assert.ok(!order.slice(1).includes('drawn'));
});

test('the table of the last result is not written by a run of another method', async () => {
  const { enrichment, showMarkers } = panel();
  await showMarkers();
  enrichment.setOptions({ geneSets: await ownSets(), method: 'ora', maxAdjP: null });
  await runForm(enrichment);
  // The expanded view was opened and closed: its table is of this result.
  const written = [];
  enrichment._sets = { sets: enrichment.getLastResult().raw.sets, root: {}, update: raw => written.push(raw.method), destroy() {} };
  enrichment.setOptions({ method: 'gsea' });
  assert.equal(await runForm(enrichment), null);
  assert.equal(enrichment.getLastResult().raw.method, 'gsea');
  assert.deepEqual(written, []);
});

test('the set and the group shown stay chosen by name: sets of another file without that set show them all, and what is asked next is taken', async () => {
  const { enrichment, showMarkers } = panel();
  await showMarkers();
  enrichment.setOptions({ geneSets: await ownSets() });
  await runForm(enrichment);
  enrichment.setView({ set: 'LAST' });
  enrichment.setOptions({ geneSets: await ownSets('other.gmt', OWN_SETS.replace('LAST', 'THIRD')) });
  await runForm(enrichment);
  const shown = [];
  enrichment._modal = { _plotContainer: {} };
  enrichment._renderModalPlot = async () => {};
  enrichment._sets = { show: next => shown.push(next), destroy() {} };
  enrichment.setView({ group: 'B cell' });
  enrichment.setView({ set: 'THIRD' });
  assert.deepEqual(shown, [{ group: 1, set: null }, { group: 1, set: 1 }]);
});

test('a group whose category has no name is called as its field lists it, in the marker genes\' files and in what is read from them, and the files list the groups as the field does', async t => {
  const { markers, enrichment, comparisonModule, showMarkers } = panel();
  const field = comparisonModule.dataLayer.state.obsData.fields[0];
  Object.assign(field, { categories: ['T cell', '', 'Platelet'], _categoryOrder: Object.freeze([2, 1, 0]) });
  const statistics = markerStatistics();
  Object.assign(statistics.stats.groups[1], { groupId: 'category:""', groupName: '' });
  statistics.metadata.grouping.categories = [...field.categories];
  statistics.stats.aurocByGroup = statistics.stats.scoresByGroup;
  await showMarkers(statistics);
  const { execute } = getComputeManager();
  getComputeManager().execute = async (operation, payload) => executeOperation(operation, payload);
  t.after(() => { getComputeManager().execute = execute; });
  const { csv } = await markers.tableFile({ all: true });
  const groups = (await new Response(csv).text()).split('\n').slice(1).filter(line => line !== '').map(line => line.split(',')[0]);
  assert.deepEqual([...new Set(groups)], ['Platelet', '(empty)', 'T cell']);
  enrichment.setOptions({ geneSets: await ownSets() });
  await runForm(enrichment);
  assert.deepEqual(enrichment.getLastResult().data.columns.map(({ name }) => name), ['(empty)', 'T cell']);
  assert.deepEqual(enrichment._getOptionsContext().groupsFor(null, { source: 'markers' }).map(({ name }) => name), ['(empty)', 'T cell']);
});

test('its groups stand in the order their field lists them, in the plot, the file and the table an agent reads; the result keeps its own', async () => {
  const { markers, enrichment, comparisonModule, showMarkers } = panel();
  markers._arraysRead = () => [{ key: 'obs/cell_type', name: 'cell_type', result: null, made: false, digest: 'd', own: null, among: null, code: '' }];
  await showMarkers();
  enrichment.setOptions({ geneSets: await ownSets() });
  await runForm(enrichment);
  const columnsOf = data => new Map(data.columns.map(({ name }, column) => [name, data.sets.map((_, row) => data.effect[row * data.columns.length + column])]));
  const { raw, data } = enrichment.getLastResult();
  const saved = enrichment.exportResult();
  // What the legend's order gives the field (`DataState.setCategoryOrder`).
  comparisonModule.dataLayer.state.obsData.fields[0]._categoryOrder = Object.freeze([1, 0, 2]);
  enrichment.onFieldsChanged();
  await enrichment.whenSettled({});
  const now = enrichment.getLastResult();
  assert.deepEqual(now.data.columns.map(({ name }) => name), ['B cell', 'T cell']);
  for (const [name, effects] of columnsOf(data)) assert.deepEqual(columnsOf(now.data).get(name).toSorted(), effects.toSorted(), name);
  assert.deepEqual(enrichment.describeResult(1).rows.map(([group]) => group), ['B cell', 'T cell']);
  const { csv } = await enrichment.tableFile();
  const groups = (await csv.text()).split('\n').filter(line => line !== '' && !line.startsWith('#')).slice(1).map(line => line.split(',')[0]);
  assert.deepEqual([...new Set(groups)], ['B cell', 'T cell']);
  assert.deepEqual(enrichment._getOptionsContext().groupsFor(null, { source: 'markers' }).map(({ name }) => name), ['B cell', 'T cell']);
  // So do the categories a differential expression was run within, each a column.
  const within = { source: { field: 'cell_type', grouping: null }, columns: [{ name: 'T cell' }, { name: 'B cell' }] };
  assert.deepEqual(enrichment._asListed(within).columns.map(({ name }) => name), ['B cell', 'T cell']);
  assert.equal(now.raw, raw);
  assert.deepEqual(enrichment.exportResult(), saved);
  assert.deepEqual(await enrichment.getChanges(), []);
});

test('its result is out of date once Marker genes says other numbers, or lists other genes where a list was read, and not for how Marker genes is drawn', async () => {
  const { enrichment, showMarkers } = panel();
  await showMarkers();
  enrichment.setOptions({ geneSets: await ownSets() });
  await runForm(enrichment);
  assert.deepEqual(await enrichment.getChanges(), []);
  // The same numbers again (a run answered from memory), and filters a ranking does not read: as it was.
  await showMarkers(markerStatistics(), { maxAdjP: 0.001 });
  assert.deepEqual(await enrichment.getChanges(), []);
  await showMarkers(markerStatistics((group, gene) => -scoreOf(group, gene)));
  assert.deepEqual(await enrichment.getChanges(), ['Marker genes was run again since this result, and says other numbers.']);

  await showMarkers();
  enrichment.setOptions({ method: 'ora', maxAdjP: null });
  await runForm(enrichment);
  assert.deepEqual(await enrichment.getChanges(), []);
  await showMarkers(markerStatistics(), { maxAdjP: 1e-6 });
  assert.deepEqual(await enrichment.getChanges(), ['The genes Marker genes lists changed since this result: its filters are others.']);
});

test('a result read from Marker genes of another version of Cellucid says so, its table too, until both are run', async () => {
  const { markers, enrichment, showMarkers } = panel();
  enrichment.setOptions({ geneSets: await ownSets() });
  await byEarlier(['markers'], async () => {
    await showMarkers();
    await runForm(enrichment);
  });
  await markers._updateStale();
  const made = 'Made with Marker genes of another version of Cellucid';
  assert.deepEqual(await enrichment.getStanding(), { reasons: [`${made}: Run again makes it with this one.`], changes: [], another: true });
  const { csv } = await enrichment.tableFile();
  assert.ok((await csv.text()).split('\n').some(line => line.startsWith('#') && line.includes(`${made}.`)), 'the table says what made it');
  await showMarkers();
  await markers._updateStale();
  await runForm(enrichment);
  assert.deepEqual(await enrichment.getStanding(), { reasons: [], changes: [], another: false });
});

test('a result of a person\'s own sets is saved and put back whole, with the group and the set shown, and its table and figures say what it stands on', async () => {
  const { enrichment, showMarkers } = panel();
  await showMarkers();
  enrichment.setOptions({ geneSets: await ownSets() });
  await runForm(enrichment);
  enrichment.setView({ group: 'B cell', set: 'LAST' });
  const saved = enrichment.exportResult();
  const kept = structuredClone(saved);

  // Another panel on the same data, where Marker genes has no result.
  const { enrichment: opened } = panel();
  opened.setOptions(enrichment.getOptions());
  opened._importViewState(enrichment._exportViewState());
  await opened.importResult(kept);
  assert.deepEqual(opened.exportResult(), saved);
  assert.deepEqual(opened.describeResult(3), enrichment.describeResult(3));
  const drawn = ui => ui._figureOf(ui.getLastResult(), { width: 600, height: 400 });
  const figure = drawn(opened);
  assert.deepEqual(figure, drawn(enrichment));
  assert.deepEqual([figure.plotType, figure.pageData.name, figure.pageData.column], ['running-score', 'LAST', 'B cell']);
  assert.match(figure.pageData.credit, /mine\.gmt/);
  opened.setView({ set: null });
  assert.equal(drawn(opened).plotType, 'enrichment');

  const { csv } = await opened.tableFile();
  const lines = (await csv.text()).split('\n');
  assert.ok(lines.some(line => line.startsWith('#') && line.includes('mine.gmt')), 'whose sets they are travels with the table');
  const table = lines.filter(line => line !== '' && !line.startsWith('#'));
  assert.equal(table.length, 1 + 6, 'every set of every group');
  assert.throws(() => opened.setView({ group: 'Platelet' }), { code: 'enrichment-group-unknown' });
  assert.throws(() => opened.setView({ set: 'ELSEWHERE' }), { code: 'gene-set-unknown' });
});

test('a panel made wider lays its plot out in the next frame, never in the delivery that reported the width', async t => {
  const { enrichment, showMarkers } = panel();
  await showMarkers();
  enrichment.setOptions({ geneSets: await ownSets() });
  await runForm(enrichment);
  const canvas = { font: '', measureText: words => ({ width: 6 * String(words).length }) };
  const element = () => ({ style: {}, setAttribute() {}, appendChild() {}, getContext: () => canvas, getBoundingClientRect: () => ({ height: 9 }) });
  let deliver = null;
  /** @type {Map<number, () => void>} */
  const frames = new Map();
  const standsIn = {
    document: { createElement: element, createElementNS: element, body: element() },
    getComputedStyle: () => ({ paddingLeft: '0px', paddingRight: '0px', borderLeftWidth: '0px', borderRightWidth: '0px' }),
    ResizeObserver: class { constructor(callback) { deliver = callback; } observe() {} disconnect() { deliver = null; } },
    requestAnimationFrame: callback => { frames.set(frames.size + 1, callback); return frames.size; },
    cancelAnimationFrame: id => { frames.delete(id); },
  };
  const before = Object.fromEntries(Object.keys(standsIn).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  Object.assign(globalThis, standsIn);
  t.after(() => { for (const [key, had] of Object.entries(before)) { delete globalThis[key]; if (had !== undefined) Object.defineProperty(globalThis, key, had); } });

  const room = { clientWidth: 240 };
  const host = { parentElement: room, style: {} };
  const result = enrichment.getLastResult();
  enrichment._previewRoom.stand(host, enrichment._previewDrawing(result, {}));
  const { height: bare } = host.style;
  // What is written over the plot is room of its own: the rows keep theirs.
  enrichment._previewRoom.stand(host, enrichment._previewDrawing(result, { title: 'Sets of the first group' }));
  assert.ok(parseFloat(host.style.height) > parseFloat(bare) + 10, `${host.style.height} with a title, ${bare} without`);
  enrichment._previewRoom.stand(host, enrichment._previewDrawing(result, {}));
  assert.equal(host.style.height, bare);
  deliver();
  assert.equal(frames.size, 0, 'it stands as it was drawn');
  room.clientWidth = 560;
  deliver();
  deliver();
  assert.deepEqual([host.style.height, frames.size], [bare, 1]);
  const [layOut] = frames.values();
  frames.clear();
  host.style = {};
  layOut();
  assert.match(host.style.height, /^\d+px$/);
  // The scrollbar this layout brought is laid out for, once: without it again, the panel is as it was.
  room.clientWidth = 545;
  deliver();
  assert.equal(frames.size, 1);
  for (const frame of [...frames.values()]) frame();
  frames.clear();
  room.clientWidth = 560;
  deliver();
  assert.equal(frames.size, 0);
  room.clientWidth = 545;
  // The height the plot took is a change of the panel too, and nothing to lay out.
  const { height } = host.style;
  deliver();
  assert.equal(frames.size, 0, `not ${height} again`);
  // Gone, it lays out nothing more.
  room.clientWidth = 280;
  deliver();
  enrichment._previewRoom.stop();
  assert.deepEqual([deliver, frames.size], [null, 0]);
});

test('it reads the result that came last while the person chose none of the two, and Differential expression opens it on its own', async () => {
  const { enrichment, markers, comparisonModule, showMarkers, uis } = panel();
  const differential = Object.assign(Object.create(DEAnalysisUI.prototype), { comparisonModule, testedGenes: () => shown });
  const result = {};
  let shown = null;
  uis.set('differential', differential);
  const compared = { analysis: 'differential', result, options: {}, matrix: 'X' };
  assert.equal(enrichment.getOptions().source, 'markers', 'without a result');
  shown = compared;
  comparisonModule.announceResult(differential);
  assert.equal(enrichment.getOptions().source, 'differential');
  await showMarkers();
  assert.equal(enrichment.getOptions().source, 'markers', 'the later of the two');
  // Announced again as it is shown or checked again, the earlier one is no later for it.
  comparisonModule.announceResult(differential);
  assert.equal(enrichment.getOptions().source, 'markers');
  // Chosen by the person, it stays.
  enrichment.setOptions({ source: 'differential' });
  await showMarkers(markerStatistics());
  assert.equal(enrichment.getOptions().source, 'differential');
  assert.ok(markers.testedGenes() !== null);

  // What a comparison opens: Enrichment of it, by a gene list where its genes go neither up nor down; the rest is as it was.
  const opened = [];
  comparisonModule.openAnalysis = (mode, preset) => { opened.push([mode, preset]); };
  differential._openEnrichment({ summary: { question: 'groups' }, results: [] });
  differential._openEnrichment({ summary: { question: 'any' }, results: [] });
  assert.deepEqual(opened, [['enrichment', { set: { source: 'differential' } }], ['enrichment', { set: { source: 'differential', method: 'ora' } }]]);
});

test('Run says what has to run first, and is refused by name while that cannot', async () => {
  const { enrichment, markers, uis, showMarkers } = panel();
  enrichment.setOptions({ geneSets: await ownSets() });
  uis.delete('genesPanel');
  assert.equal(enrichment.runBlocker(), 'Run Marker genes first', 'Marker genes was never opened');
  uis.set('genesPanel', markers);
  markers.runBlocker = () => null;
  assert.equal(enrichment.runBlocker(), null);
  assert.deepEqual(enrichment._getRunNotice(enrichment.getOptions()), { text: 'Marker genes will run first', warning: null });
  await assert.rejects(enrichment._runAnalysisImpl(enrichment.getOptions(), 1, { signal: null }, heldCells(6)), { code: 'enrichment-no-source' });
  await showMarkers();
  assert.equal(enrichment._getRunNotice(enrichment.getOptions()), null);
  enrichment.setOptions({ groups: { mode: 'subset', ids: [] } });
  assert.equal(enrichment.runBlocker(), 'Choose at least one group');
});

test('a group Enrichment is set to that the marker genes were not tested of is said and not run on, clusters of another run among them', async () => {
  const { enrichment, markers, showMarkers } = panel();
  enrichment.setOptions({ geneSets: await ownSets() });
  const { state } = enrichment.dataLayer;
  Object.assign(enrichment.dataLayer, { getVariableInfo: (_type, key) => ({ key, _fieldIndex: 0 }) });
  // Marker genes of the clusters of one run of the field, then of another.
  const show = async of => {
    state.obsData = { fields: [{ key: 'cell_type', _groupsOf: of }] };
    await showMarkers(markerStatistics(), { groupBy: 'cell_type' });
    markers._resultInputs.provenance.arrays = [{ key: 'obs/cell_type', digest: of ?? null }];
    enrichment._refreshOptionsContext();
  };
  const only = name => ({ mode: 'subset', ids: [name] });
  await show(undefined);
  assert.throws(() => enrichment.setOptions({ groups: only('Platelet') }), { code: 'no-such-category', message: 'Groups to test: Marker genes has no group "Platelet"; its groups are "T cell" and "B cell".' });
  enrichment.setOptions({ groups: only('B cell') });
  assert.equal(enrichment.runBlocker(), null);
  await showMarkers(markerStatistics(), { groupBy: 'cell_type' });
  markers._lastResult.stats.groups[1].tested = false;
  assert.equal(enrichment.runBlocker(), 'Groups to test: 1 missing. Marker genes has no group "B cell". Choose again.');
  // A new result is drawn before what it was computed on is known: its groups are told by its own list.
  const inputs = markers._resultInputs;
  markers._resultInputs = null;
  assert.equal(enrichment.runBlocker(), 'Groups to test: 1 missing. Marker genes has no group "B cell". Choose again.');
  assert.equal(enrichment._arraysRead(enrichment.getOptions())[0].code, resultCode('markers'));
  markers._resultInputs = inputs;

  await show('first run');
  enrichment.setOptions({ groups: only('B cell') });
  assert.deepEqual([enrichment.exportSettings().groupsOf, enrichment.runBlocker()], [{ groups: 'first run' }, null]);
  await show('second run');
  assert.equal(enrichment.runBlocker(), 'Groups to test: new clusters. Cluster "B cell" of Marker genes is not the cluster this was set up with. Choose again.');
  assert.deepEqual(enrichment.getOptions().groups, only('B cell'));
});

test('a result made again finds its genes by the table of gene names it was made with, or by none where none was needed; a new run by the newest', async t => {
  const site = librarySite(t);
  // The genes of one set by their Ensembl ids, which only the table leads to.
  const ids = ['ENSG00000198851', 'ENSG00000105374'];
  const genes = [...ids, 'GAPDH', ...GENES.slice(3)];
  const { enrichment, showMarkers } = panel(genes);
  await showMarkers(markerStatistics(scoreOf, genes));
  enrichment.setOptions({ geneSets: { entry: 'signals-human', ...newestOf('signals-human') }, minSize: 1 });
  const run = async (how = {}) => {
    assert.equal(await runForm(enrichment, how), null);
    return { found: enrichment.getLastResult().raw.library.record.genes_found, on: enrichment.getResultProvenance(), saved: enrichment.exportResult() };
  };
  const first = await run();
  assert.deepEqual([first.found, first.on.genesBy], [3, newestOf('gene-names-human').sha256]);

  site.release('gene-names-human', table => table.split('\n').filter(row => !row.startsWith(ids[1])).join('\n'));
  const today = await run();
  assert.equal(today.found, 2);
  assert.notEqual(today.on.genesBy, first.on.genesBy);
  const again = await run({ again: first.on });
  assert.deepEqual([again.found, again.on.genesBy], [3, first.on.genesBy], 'a step applied again');
  assert.deepEqual((await run({ again: { ...first.on, genesBy: null } })).found, 1, 'one that needed no table reads none');
  // Of another file than the result's, the table says nothing: this run is a new one.
  const other = { ...first.on, options: { ...first.on.options, geneSets: null } };
  assert.equal((await run({ again: other })).found, 2);
  // One a shared session left out, as opening the file or a press of Run makes it.
  await enrichment.importLeftOutResult({ kind: 'enrichment', leftOut: true, provenance: first.on });
  assert.equal((await run()).found, 3);
  assert.equal((await run()).found, 2, 'then a result is there, and the next run is a new one');
});

test('the Run row says how many of the file\'s genes the result has, as the run counts them, warns where they are few, and holds Run while no run can use the file', async () => {
  const { enrichment, showMarkers } = panel();
  const row = { text: null, detail: null, tone: null };
  enrichment._runRow = { button: { dataset: {}, removeAttribute() {} }, cells: { set() {} }, line: { say: (text, tone, { sentence = null } = {}) => Object.assign(row, { text, detail: sentence, tone }), show() {} } };
  await showMarkers();
  /** The row's question of the file answered: once, and not asked again. */
  const known = async () => {
    await until(() => enrichment._library?.overlap != null && enrichment._library.key === enrichment._libraryKey(enrichment.getOptions()), 'told what is known of the file');
    const answered = enrichment._library;
    enrichment._updateRunRow();
    assert.equal(enrichment._library, answered);
  };
  const lacking = count => Array.from({ length: count }, (_, i) => `NOT_HERE_${i}`);
  for (const [name, genes, text, tone] of [
    ['some.gmt', [...GENES.slice(0, 40), ...lacking(20)], '40/60 genes', 'muted'],
    ['few.gmt', [...GENES.slice(0, 20), ...lacking(40)], '20/60 genes', 'warning'],
    ['none.gmt', lacking(30), '0/30 genes', 'warning'],
    ['all.gmt', GENES.slice(0, 30), '', 'muted'],
  ]) {
    enrichment.setOptions({ geneSets: await ownSets(name, ['SET', '', ...genes].join('\t')) });
    await known();
    assert.deepEqual([row.text, row.tone], [text, tone], name);
    assert.equal(row.detail, tone === 'muted' ? null : enrichment._getRunNotice(enrichment.getOptions()).warning);
  }
  enrichment.setOptions({ geneSets: await ownSets() });
  await known();
  const shownRow = enrichment._runRow;
  enrichment._runRow = null;
  await runForm(enrichment);
  assert.equal(enrichment._library, null, 'the run read the file: what is known before one is asked again');
  enrichment._runRow = shownRow;
  enrichment._updateRunRow();
  await known();
  const { record } = enrichment.getLastResult().raw.library;
  assert.deepEqual(enrichment._library.overlap, { held: record.genes_found, of: record.genes, from: 'mine.gmt' });

  // The file goes from this browser, and is opened again.
  assert.equal(enrichment.runBlocker(), null);
  await forgetLibraryFile(enrichment.getOptions().geneSets.sha256);
  await until(() => enrichment.runBlocker() !== null, 'told that the file is gone');
  assert.deepEqual([row.text, row.tone, enrichment._runRow.button.disabled], ['Cannot run as set', 'warning', true]);
  assert.match(row.detail, /"mine\.gmt" is not in this browser any more/);
  await ownSets();
  await until(() => enrichment.runBlocker() === null, 'told that the file is here');
  assert.equal(enrichment._runRow.button.disabled, false);
  await known();
});

/** What the panel is given of the computed data: gene programs of these results, as `compute/program-reads.js` answers. */
function programsLink() {
  const listeners = new Set();
  const results = [];
  const [made, opened] = [[], []];
  const read = new WeakMap();
  const say = () => { for (const listener of listeners) listener(); };
  return {
    made,
    opened,
    /** Another result, of programs each the scores of a group (`scoreOf`), by these names. */
    add(of, names, { state = 'ready', open = true } = {}) {
      const held = { id: `id of ${of}`, result: `obsm/${of}`, of, programs: names.map((name, at) => ({ id: `Program ${at + 1}`, name })), cells: 604, stability: 0.9, matrix: 'X', modality: open ? null : 'adt', mapped: open, open };
      results.push({ row: { id: held.id, result: held.result, method: 'gene-programs', state, stale: false }, held });
      say();
    },
    /** What a result is now: its row, or what is held of it. */
    set(of, { row = {}, held = {} }) {
      const at = results.findIndex(result => result.held.of === of);
      results[at] = { row: { ...results[at].row, ...row }, held: Object.keys(held).length === 0 ? results[at].held : { ...results[at].held, ...held } };
      say();
    },
    link: {
      value: () => ({ results: [], inputs: {} }), statusOf: () => null, arraysOf: () => [], arraysRead: () => [], partsMissing: () => null,
      subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
      make: async id => { made.push(id); },
      openMethod: id => { opened.push(id); },
      programs: {
        rows: () => results.map(({ row }) => row), made: row => row.state !== 'not-made', held: row => results.find(result => result.row === row)?.held ?? null,
        async scores(held) {
          if (!read.has(held)) read.set(held, { ...held, genes: GENES, scores: held.programs.map((_, at) => Float32Array.from(GENES, (_name, gene) => scoreOf(at, gene))) });
          return read.get(held);
        },
      },
    },
  };
}

test('Run on gene programs says what stands in the way and offers the way out of it, to an agent the action', async () => {
  const { add, set, link, made, opened } = programsLink();
  const { enrichment } = panel(GENES, link);
  enrichment.setOptions({ source: 'programs', geneSets: await ownSets() });
  const way = () => enrichment._programsAsked(enrichment.getOptions()).way;
  assert.match(enrichment.runBlocker(), /^Run Gene programs first\. .*\(compute_gene_programs\)\.$/, 'a run of them takes minutes: it is never started from here');
  way().onClick();
  assert.deepEqual([way().label, opened], ['Open Gene programs', ['gene-programs']]);
  await assert.rejects(enrichment._runAnalysisImpl(enrichment.getOptions(), 1, { signal: null }), { code: 'enrichment-no-source' });

  add('X_cnmf', ['Program 1', 'Program 2'], { state: 'not-made' });
  assert.match(enrichment.runBlocker(), /^Not computed in this browser\. .*\(compute_make\)\.$/);
  way().onClick();
  assert.deepEqual([way().label, made], ['Make', ['id of X_cnmf']]);
  set('X_cnmf', { row: { state: 'ready' } });
  assert.deepEqual([enrichment.runBlocker(), way()], [null, null]);
  add('X_proteins', ['Program 1'], { open: false });
  assert.equal(plainSentence(enrichment.runBlocker()), 'Its genes are not the ones shown. "X_proteins" is of "adt": choose that modality in Data mapping.', 'the newest is read where none is named');
  enrichment.setOptions({ programs: 'obsm/X_cnmf' });
  assert.equal(enrichment.runBlocker(), null);
  enrichment.setOptions({ groups: { mode: 'subset', ids: [] } });
  assert.equal(plainSentence(enrichment.runBlocker()), 'Choose at least one program');
  assert.throws(() => enrichment.setOptions({ groups: { mode: 'subset', ids: ['Program 9'] } }), { code: 'no-such-category', message: 'Groups to test: "X_cnmf" has no program "Program 9"; its programs are "Program 1" and "Program 2".' });
  // Program 2 of another run is another program.
  set('X_cnmf', { held: { numbered: 'one run' } });
  enrichment.setOptions({ groups: { mode: 'subset', ids: ['Program 2'] } });
  assert.equal(enrichment.runBlocker(), null);
  set('X_cnmf', { held: { numbered: 'another run' } });
  assert.equal(plainSentence(enrichment.runBlocker()), 'Groups to test: new programs. Program "Program 2" of "X_cnmf" is not the program this was set up with. Choose again.');
  set('X_cnmf', { row: { result: 'obsm/X_another' } });
  assert.match(plainSentence(enrichment.runBlocker()), /^Programs: no longer here\. There are no gene programs "obsm\/X_cnmf": choose others\.$/);
});

test('the button of the way out is one element while it offers the same, and does at the press what stands in the way by then', async () => {
  await withFakeDOM(async ({ document }) => {
    const { add, set, link, made, opened } = programsLink();
    const { enrichment, uis } = panel(GENES, link);
    const actions = document.createElement('div');
    const beside = document.createElement('div');
    beside.append(actions);
    document.body.append(beside);
    enrichment._runRow = { button: { dataset: {}, removeAttribute() {} }, cells: { set() {} }, line: { say() {}, show() {}, actions } };
    const button = () => beside.children.find(child => child !== actions) ?? null;
    try {
      enrichment.setOptions({ source: 'programs', geneSets: await ownSets() });
      const open = button();
      assert.equal(open.textContent, 'Open Gene programs');
      enrichment._updateRunRow();
      assert.equal(button(), open, 'a press held over a refresh of the row ends on the button it began on');
      open.dispatchEvent({ type: 'click' });
      assert.deepEqual(opened, ['gene-programs']);

      add('X_first', ['Program 1'], { state: 'not-made' });
      const make = button();
      assert.equal(make.textContent, 'Make');
      add('X_second', ['Program 1'], { state: 'not-made' });
      assert.equal(button(), make);
      make.dispatchEvent({ type: 'click' });
      assert.deepEqual(made, ['id of X_second'], 'the newest result, which the words at Run speak of');
      set('X_second', { row: { state: 'ready' } });
      assert.equal(button(), null);

      uis.delete('genesPanel');
      enrichment.setOptions({ source: 'markers' });
      const source = button();
      assert.equal(source.textContent, 'Open Marker genes');
      enrichment._updateRunRow();
      assert.equal(button(), source);
    } finally {
      // What is still asked of the file is answered to no row.
      enrichment._runRow = null;
    }
  });
});

test('a run on gene programs tests each by its scores, is known by the result it read, and calls a program what it is called since without another run', async () => {
  const { add, set, link } = programsLink();
  const { enrichment } = panel(GENES, link);
  add('X_cnmf', ['Program 1', 'Program 2']);
  enrichment.setOptions({ source: 'programs', geneSets: await ownSets() });
  assert.deepEqual([enrichment.getOptions().programs, enrichment.optionsRead().programs], [null, 'obsm/X_cnmf'], 'a step names the programs it read');
  assert.equal(await runForm(enrichment), null);
  const { raw } = enrichment.getLastResult();
  assert.deepEqual([raw.source.analysis, raw.source.of, raw.source.result], ['programs', 'X_cnmf', 'id of X_cnmf']);
  assert.deepEqual(raw.columns.map(column => [column.id, Math.sign(column.nes[column.set.indexOf(0)]), Math.sign(column.nes[column.set.indexOf(1)])]), [['Program 1', 1, -1], ['Program 2', -1, 1]]);
  assert.match(enrichment.describeRun(), /^Gene programs, X_cnmf; mine\.gmt; .*genes ranked by score in the program/);
  assert.equal(enrichment.describeResult(1).about.read_from, 'Gene programs, X_cnmf');
  assert.deepEqual(await enrichment.getChanges(), []);

  const groupsSaid = () => enrichment.describeResult(1).rows.map(row => row[0]);
  assert.deepEqual(groupsSaid(), ['Program 1', 'Program 2']);
  set('X_cnmf', { held: { programs: [{ id: 'Program 1', name: 'Interferon' }, { id: 'Program 2', name: 'Program 2' }] } });
  const drawn = enrichment.drawn.length;
  enrichment.onFieldsChanged();
  await new Promise(resolve => { setTimeout(resolve, 0); });
  assert.deepEqual([groupsSaid(), enrichment.getLastResult().raw.columns.map(({ name }) => name)], [['Interferon', 'Program 2'], ['Program 1', 'Program 2']], 'the result keeps the names of its run');
  assert.ok(enrichment.drawn.length > drawn, 'its plot is drawn by the new name');
  assert.deepEqual(await enrichment.getChanges(), [], 'a name is no other number');

  // What the programs were computed from changed: so is what was read of them out of date.
  set('X_cnmf', { row: { stale: true } });
  assert.deepEqual(await enrichment.getChanges(), ['Gene programs, which it was read from, is out of date.']);
});

/** The analysis actions over a panel (`panel`) with Enrichment open, each analysis shown while it is the open one. */
async function pageOf({ enrichment, markers, comparisonModule }, history = { stepAgain: () => null }) {
  let open = 'enrichment';
  Object.assign(comparisonModule, {
    getAnalysisWindowManager: () => ({ listWindows: () => [] }), getRows: () => rowsOf(analysisRows()), getOpenMode: () => open, openMode: id => { open = id; }, closeOpenMode() {}, isUntouched: () => false,
    locateUI: ui => ({ modeId: ['genesPanel', 'enrichment'].find(id => comparisonModule.getUI(id) === ui), where: 'panel' }),
    getPanelUI: id => comparisonModule.getUI(id), readPanelUI: (id, read) => read(comparisonModule.getUI(id)), listPanelUIs: () => [], setChangeRecorder() {}, setRunRequester() {}, setFigureAdder() {}, setComputedResults() {}, setOpenDatasetDescriber() {}, setHistoryReader() {},
  });
  for (const ui of [markers, enrichment]) ui.isShown = () => open === (ui === markers ? 'genesPanel' : 'enrichment');
  return makePage({
    extra: analysisActions,
    provide: actions => installAnalysisActions({ actions, comparisonModule, dockable: { place() {} }, section: null, describeOpenDataset: () => null, getHistory: () => history }),
  });
}

test('analysis.result gives the sets or the genes named in every group, says which there are not, and is refused where a row is of the other', async () => {
  const panelled = panel();
  const { enrichment, showMarkers } = panelled;
  enrichment.setOptions({ geneSets: await ownSets(), minSize: 5 });
  await showMarkers();
  await runForm(enrichment);
  const { act } = await pageOf(panelled);
  const read = params => act('analysis.result', params);
  const sets = await read({ analysis: 'enrichment', sets: ['last', 'ELSEWHERE', 'NONE SUCH'] });
  const at = name => sets.columns.indexOf(name);
  assert.deepEqual(sets.rows.map(row => [row[at('set')], row[at('group')], row[at('nes')] === null ? null : Math.sign(row[at('nes')]), row[at('not_tested_because')]]), [
    ['LAST', 'T cell', -1, null], ['LAST', 'B cell', 1, null],
    ['ELSEWHERE', 'T cell', null, 'Left out: not 5 to 500 genes here'], ['ELSEWHERE', 'B cell', null, 'Left out: not 5 to 500 genes here'],
  ]);
  assert.deepEqual(sets.about.not_found, ['NONE SUCH']);
  const genes = await read({ analysis: 'markers', genes: ['GENE3', 'gene7'] });
  assert.deepEqual(genes.rows.map(([gene, group]) => [gene, group]), [['GENE3', 'T cell'], ['GENE3', 'B cell'], ['GENE7', 'T cell'], ['GENE7', 'B cell']]);
  assert.equal(genes.about.not_found, undefined);
  await assert.rejects(read({ analysis: 'markers', genes: ['ACTB'] }), { code: 'analysis-rows-named-unknown', message: /has no gene "ACTB"/ });
  await assert.rejects(read({ analysis: 'enrichment', genes: ['GENE3'] }), { code: 'analysis-rows-named-of-other', message: '"genes" names rows of Marker genes, Differential expression, Compare results; the rows of Enrichment are named with "sets".' });
});

test('analysis.run of it runs Marker genes first only where that has no result up to date', async () => {
  const panelled = panel();
  const { enrichment, markers, comparisonModule, showMarkers } = panelled;
  enrichment.setOptions({ geneSets: await ownSets() });
  const ran = [];
  markers.runBlocker = () => null;
  markers.describeResult = () => ({ total: 1 });
  markers.describeRun = () => null;
  Object.assign(markers, runStages(() => ran.push('markers'), showMarkers));
  const take = enrichment.takeRun;
  const runs = [];
  enrichment.takeRun = function noted(how) { ran.push('enrichment'); runs.push(how); return take.call(this, how); };
  const made = () => ({ step: { type: 'analysis.run', params: { analysis: 'enrichment', in: 'panel' } }, shapeOf: () => ({ windows: [], docked: { modes: { enrichment: { result: { provenance: { options: {}, genesBy: 'recorded' } } } } } }) });
  const { dispatcher } = await pageOf(panelled, { stepAgain: ({ replayOf }) => (replayOf === null ? null : made()) });
  const pressed = async () => {
    ran.length = 0;
    await dispatcher.dispatch('analysis.run', { analysis: 'enrichment', in: 'panel' });
    return ran;
  };
  assert.deepEqual(await pressed(), ['markers', 'enrichment'], 'no result yet');
  assert.equal(comparisonModule.getOpenMode(), 'enrichment', 'the analysis asked for is the one shown at the end');
  assert.deepEqual(await pressed(), ['enrichment'], 'its result is read as it is');
  markers.getChanges = async () => ['The open cells changed since this result.'];
  await markers._updateStale();
  assert.deepEqual(await pressed(), ['markers', 'enrichment'], 'its result is out of date');
  await byEarlier(['markers'], () => showMarkers());
  await markers._updateStale();
  assert.deepEqual(await pressed(), ['markers', 'enrichment'], 'another version of Cellucid made its result');
  assert.ok(runs.every(({ again }) => again === null), 'each a new run');
  await dispatcher.dispatch('analysis.run', { analysis: 'enrichment', in: 'panel' }, { origin: 'replay', internal: true, replayOf: { history: 'other', step: 's9' } });
  assert.deepEqual(runs.at(-1).again, { options: {}, genesBy: 'recorded' }, 'a step applied again is given what its result was computed on');
});

test('a run a person pressed that fails is said once, whatever stopped it', async () => {
  const panelled = panel();
  const { enrichment, showMarkers } = panelled;
  await showMarkers();
  enrichment.setOptions({ geneSets: await ownSets() });
  const { dispatcher } = await pageOf(panelled);
  for (const [error, code] of [
    [new Error('The worker stopped'), 'analysis-run-failed'],
    [new LibraryRefused(LIBRARY_REFUSALS.unavailable, 'The file could not be downloaded.'), LIBRARY_REFUSALS.unavailable],
  ]) {
    enrichment._runAnalysisImpl = async () => { throw error; };
    const said = recordNotices();
    const thrown = await dispatcher.dispatch('analysis.run', { analysis: 'enrichment', in: 'panel' }).then(() => null, failure => failure);
    assert.equal(thrown.code, code, 'who asked is told why');
    reportActionFailure(thrown, { failure: 'Enrichment could not run', category: 'analysis' });
    assert.deepEqual(said.filter(([kind]) => kind === 'error' || kind === 'fail').map(([, message]) => message), [enrichment._shownJob.message]);
  }
});
