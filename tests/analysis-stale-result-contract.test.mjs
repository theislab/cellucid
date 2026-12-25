/**
 * A stale analysis result is never passed on as current
 * (`analysis-types/base/form-based-analysis.js`):
 *
 * - another set of open cells (Apply in place, a progressive opening's step,
 *   each replacing `state.cellIdentity`) makes the shown result stale, and
 *   its chip says the open cells changed, with both counts;
 * - what an analysis keeps of the data (Differential expression's field
 *   codes and groups, Marker genes' groups, Composition's and Dot plot's
 *   category counts) is read again on the new cells, and a description
 *   still being read for the earlier cells is dropped when it arrives;
 * - staleness is by provenance (`shared/result-provenance.js`): a result
 *   records what it was computed on, and is stale exactly when that differs
 *   from the page now;
 * - a stale result is saved (a session, the history) with that provenance,
 *   so it is stale again where it is restored, never current; it is not
 *   exported (CSV, PNG, SVG, GMT refuse with a warning saying why) and not
 *   published to the derived results a notebook reads (withdrawn while
 *   stale, published again once current, also when the analysis is hidden);
 * - a result of genes read while parts of the matrix were missing is one of
 *   that reading: current while they are, out of date once they are there;
 * - a result says the code of Cellucid's behind its numbers, its own and
 *   that of the computed results it read (`data/kept/result-code.js`): one of
 *   another version is out of date, says which method and what makes it with
 *   this one, and its files are written as it was made, saying so;
 * - a computed matrix it read, its own choice or the mapped one, is an
 *   array it read as any other: one made again makes the result stale;
 * - nor is a choice of the form: "Only genes in: Highly variable" follows
 *   the mapped column when another selection replaces it under its key, and
 *   one chosen by name or restored while that column is read is not taken for
 *   a choice the file does not offer.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { EARLIER, byEarlier } from './helpers/earlier-code.mjs';

const { openComputePage, openFieldsPage } = await import('./helpers/compute-page.mjs');
const { CATEGORY_LISTING } = await import('./helpers/category-listing.mjs');
const { arraysOfOptions } = await import('../assets/js/app/actions/definitions/analysis.js');
const { analysisModeNamed } = await import('../assets/js/app/analysis/options/analysis-modes.js');
const { MARKER_OPTIONS, ONLY_HIGHLY_VARIABLE } = await import('../assets/js/app/analysis/options/marker-options.js');
const { choicesOf, reconcileChoices } = await import('../assets/js/app/analysis/options/option-schema.js');
const { namesShown } = await import('../assets/js/app/analysis/options/followed-names.js');
const { columnNow } = await import('../assets/js/app/compute/own-fields.js');
const { arraysShown } = await import('../assets/js/app/compute/results.js');
const { partsMissingCode, resultCode } = await import('../assets/js/data/kept/result-code.js');
const { EMPTY_COMPUTED } = await import('../assets/js/app/compute/computed-value.js');
const { DEAnalysisUI } = await import('../assets/js/app/analysis/ui/analysis-types/de-analysis-ui.js');
const { GenesPanelUI } = await import('../assets/js/app/analysis/ui/analysis-types/genes-panel-ui.js');
const { CompositionUI } = await import('../assets/js/app/analysis/ui/analysis-types/composition-ui.js');
const { createCellIdentity } = await import('../assets/js/data/cell-identity.js');
const { staleReasons } = await import('../assets/js/app/analysis/shared/result-provenance.js');

// No DOM here: the result container is absent, so nothing is drawn.
globalThis.HTMLElement ??= class HTMLElement {};

const OPTIONS = Object.freeze({
  compare: 'categories', field: 'cluster', pageA: '', pageB: '',
  categoriesA: { mode: 'some', ids: ['a'] }, categoriesB: { mode: 'some', ids: ['b'] },
  within: 'all', withinField: '', withinCategories: { mode: 'all', ids: [] },
});

/**
 * A UI of `Class` showing a result computed on the cells open now, on a
 * page whose computed data is `computed` (none: a page that reads none) and
 * whose fields are those of the state `fields`.
 */
async function shownResult(Class, { computed = null, options = OPTIONS, fields = null, summary = {} } = {}) {
  const ui = Object.create(Class.prototype);
  const published = [];
  const warnings = [];
  const state = {
    categoryTransparency: new Uint8Array(4).fill(1),
    _transparencyEpoch: 1,
    cellIdentity: createCellIdentity({ nObs: 10, kept: Uint32Array.of(1, 3, 5, 7) }),
    ...(fields === null ? {} : { get obsData() { return fields.obsData; }, getRenameRegistry: () => fields.getRenameRegistry() }),
  };
  const result = { full: { results: [], summary, metadata: {} }, data: {} };
  const link = computed === null ? null : { codeOfMatrix: matrix => computed.codeInFile(matrix), partsMissing: () => computed.partsMissing(), arraysRead: (analysis, chosen) => arraysShown(computed, arraysOfOptions(analysisModeNamed(analysis), chosen), name => columnNow(state, name)) };
  Object.assign(ui, {
    comparisonModule: { computedResults: () => link },
    // The dataset holds every field an option names.
    dataLayer: { ...CATEGORY_LISTING, state, getVariableInfo: (type, key) => (type === 'categorical_obs' ? { key } : null), getAvailableVariables: () => [], matrixHoldsCounts: () => true, matrixToRead: () => 'mapped' },
    _options: options,
    _pageNames: namesShown(state),
    _lastResult: result,
    _leftOutResult: null,
    _exportedResult: null,
    _opened: { group: null, comparison: null },
    _provisional: null,
    _modal: null,
    _drawnLooks: new Map(),
    _chosenPages: [],
    _highlightRevision: 0,
    _seenVisibleRevision: null,
    _staleCheck: 0,
    _missedInputChange: false,
    _publishedStale: false,
    _cellsSeen: state.cellIdentity,
    _fields: new Map(),
    _fieldFailures: new Map(),
    _pendingFields: new Set(),
    _fieldReads: new Set(),
    _categoryReads: new Map(),
    _groups: ui._holdGroups(),
    _resolvedGroups: null,
    _laidOut: null,
    _counted: new Map(),
    _fieldGroups: { groups: () => [], reset() {} },
    _swap: null,
    _resultContainer: null,
    _runRow: null,
    _notifications: { warning: (text, options) => warnings.push({ text, options }), error() {}, success() {} },
    _refreshOptionsContext: () => {},
    _updatePageSelectorCounts: () => {},
    _publishDerivedResults: value => published.push(value),
    _exportResult: () => ({ kind: 'test', version: 2, payload: {} }),
    tableFile: () => { throw new Error('a stale result reached the CSV writer'); },
  });
  ui._plotPanel = ui._createPlotPanel();
  ui._resultInputs = { options, provenance: await ui._currentProvenance(options, null) };
  return { ui, state, published, warnings, result };
}

/**
 * Apply in place: the open cells are replaced, and every analysis hears a
 * highlight change; resolves once the staleness it set off is applied.
 */
async function resize(state, kept, ui, { hidden = false } = {}) {
  state.cellIdentity = createCellIdentity({ nObs: 10, kept: Uint32Array.from(kept) });
  if (hidden) ui.noteHiddenChange('highlight');
  else ui.onHighlightChanged();
  await ui._updateStale();
}

/** Whether the shown result is stale, and why in one line. */
async function staleness(ui) {
  const reasons = await ui.getChanges();
  return { stale: reasons.length > 0, reason: ui._staleReasonOf(reasons) };
}

test('another set of open cells makes the result stale, and says so with both counts', async () => {
  const { ui, state } = await shownResult(DEAnalysisUI);
  assert.equal((await staleness(ui)).stale, false);
  assert.notEqual(ui.exportResult(), null, 'a current result is saved');
  await resize(state, [1, 3], ui);
  assert.deepEqual(await ui.getChanges(), ['The open cells changed since this result (4 cells then, 2 cells now).']);
  assert.deepEqual(await staleness(ui), { stale: true, reason: 'The open cells changed since this result (4 cells then, 2 cells now).' });
  // The same count, other cells (another seed): still stale.
  const other = await shownResult(DEAnalysisUI);
  other.state.cellIdentity = createCellIdentity({ nObs: 10, kept: Uint32Array.of(0, 2, 4, 6) });
  assert.deepEqual(await staleness(other.ui), { stale: true, reason: 'The open cells changed since this result.' });
});

test('a stale result is saved with what it was computed on, never exported or published as current', async () => {
  const { ui, state, published, warnings, result } = await shownResult(DEAnalysisUI);
  const computedOn = structuredClone(ui.getResultProvenance());
  await resize(state, [1, 3, 5, 7, 9], ui);
  const saved = ui.exportResult();
  assert.deepEqual(saved.provenance, computedOn, 'saved with the cells it was computed on, so it is stale where it is restored');
  assert.deepEqual(
    staleReasons(saved.provenance, await ui._currentProvenance(ui._options, null)),
    ['The open cells changed since this result (4 cells then, 5 cells now).'],
  );
  assert.deepEqual(published, [null], 'withdrawn from the derived results');
  // The expanded view's buttons (its plot panel) refuse it the same way.
  assert.equal(await ui._plotPanel.exportPNG(), undefined);
  assert.equal(await ui._plotPanel.exportSVG(), undefined);
  assert.equal(await ui._plotPanel.exportCSV(), undefined);
  assert.deepEqual(warnings.map(w => w.text), [
    'PNG not saved. The open cells changed since this result (4 cells then, 5 cells now). Run it again to save it.',
    'SVG not saved. The open cells changed since this result (4 cells then, 5 cells now). Run it again to save it.',
    'CSV not saved. The open cells changed since this result (4 cells then, 5 cells now). Run it again to save it.',
  ]);
  // Withdrawn once, not again on every check.
  ui.onHighlightChanged();
  await ui._updateStale();
  assert.deepEqual(published, [null]);
  // A run on the cells open now publishes again.
  ui._resultInputs = { ...ui._resultInputs, provenance: await ui._currentProvenance(OPTIONS, null) };
  await ui._publishAnalysisResult.call(
    Object.assign(Object.create(Object.getPrototypeOf(ui)), ui, { _publishDerivedResultsSafely: value => published.push(value) }),
    result
  );
  assert.equal(published.at(-1), result);
});

test('a hidden analysis withdraws a result made stale at once', async () => {
  const { ui, state, published } = await shownResult(GenesPanelUI);
  await resize(state, [1, 3], ui, { hidden: true });
  assert.deepEqual(published, [null]);
  assert.equal((await staleness(ui)).stale, true);
  assert.notEqual(ui.exportResult().provenance.cells.digest, state.cellIdentity.digest, 'saved as computed: stale');
});

test('a result stale by its settings is withdrawn, and published again when they are set back', async () => {
  const { ui, published, result } = await shownResult(DEAnalysisUI);
  ui._options = { ...OPTIONS, field: 'other' };
  await ui._updateStale();
  assert.deepEqual(published, [null]);
  ui._options = OPTIONS;
  await ui._updateStale();
  assert.deepEqual(published, [null, result]);
  assert.notEqual(ui.exportResult(), null);
});

test('a run no longer shown is held against the page by its own settings and pages, also one of the rest of a page', async () => {
  const { ui, state } = await shownResult(DEAnalysisUI);
  const page = (id, name, ...cells) => ({ id, name, highlightedGroups: [{ enabled: true, cellIndices: Uint32Array.from(cells) }] });
  const pages = [page('p1', 'Tumor', 0, 1), page('p2', 'Rim', 2)];
  Object.assign(state, { getHighlightPages: () => pages, getHighlightedCellCountForPage: () => 1, getFilteredCount: () => ({ shown: 4, total: 4 }) });
  const ran = options => ui._currentProvenance(ui._optionsTaken({ ...OPTIONS, ...options }), null);
  const [ofTwo, ofOne] = [await ran({ compare: 'pages', pageA: 'p1', pageB: 'restof__p1' }), await ran({ within: 'page:p2' })];
  assert.deepEqual([ofTwo, ofOne].map(recorded => recorded.pages.map(({ name }) => name)), [['Tumor', 'Rest of Tumor'], ['Rim']]);
  // The form has other settings and no pages by now.
  assert.deepEqual([await ui.changesSince(ofTwo), await ui.changesSince(ofOne)], [[], []]);
  pages[0] = page('p1', 'Tumor', 0, 3);
  assert.deepEqual(await ui.changesSince(ofTwo), ['The cells of Tumor changed since this result.', 'The cells of Rest of Tumor changed since this result.']);
  assert.deepEqual(await ui.changesSince(ofOne), []);
});

test('the files beside the plot\'s own are not written of a stale result either', async () => {
  const markers = await shownResult(GenesPanelUI);
  await resize(markers.state, [1], markers.ui, { hidden: true });
  const { line, tone } = await markers.ui._saveFile('GMT', () => { throw new Error('a stale result reached the writer'); });
  assert.deepEqual([line, tone], ['GMT not saved', 'warning']);
});

test('another set of open cells drops what the analyses kept of the earlier cells', async () => {
  const de = await shownResult(DEAnalysisUI);
  let reads = 0;
  const gates = [];
  de.ui._helper = { describeGroups: () => { reads++; return new Promise(resolve => gates.push(resolve)); } };
  de.ui._fields.set('cluster', { codes: new Uint8Array(4), categories: ['a', 'b'], groups: [] });
  de.ui._resolvedGroups = { key: 'k', resolved: {} };
  await resize(de.state, [1, 3, 5, 7, 9], de.ui, { hidden: true });
  de.ui.onShown();
  assert.equal(de.ui._fields.size, 0, 'the earlier cells\' codes are gone');
  assert.equal(de.ui._resolvedGroups, null);
  // Asked again: read on the cells open now. A read that started for the
  // earlier cells and ends after the change is dropped.
  assert.deepEqual(de.ui._groupsOfField('cluster'), []);
  assert.equal(reads, 1);
  await resize(de.state, [1, 3], de.ui, { hidden: true });
  de.ui.onShown();
  gates[0]({ codes: new Uint8Array(5), groups: [{ optionId: 'a' }] });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(de.ui._fields.has('cluster'), false, 'described for cells no longer open');
  de.ui._groupsOfField('cluster');
  assert.equal(reads, 2);

  const markers = await shownResult(GenesPanelUI);
  markers.ui._groupState = { key: 'cluster|all|', described: { codes: new Uint8Array(4), groups: [] }, pending: null };
  await resize(markers.state, [1, 3, 5], markers.ui, { hidden: true });
  markers.ui.onShown();
  assert.deepEqual(markers.ui._groupState, { key: null, described: null, pending: null });

  const composition = await shownResult(CompositionUI);
  let resets = 0;
  composition.ui._fieldGroups = { groups: () => [], reset: () => { resets++; } };
  await resize(composition.state, [1], composition.ui, { hidden: true });
  composition.ui.onShown();
  composition.ui.onShown();
  assert.equal(resets, 1, 'once for each new set of open cells');
});

test('the "Highly variable" choice follows the mapped column when another selection replaces it under its key', async () => {
  const ui = Object.create(GenesPanelUI.prototype);
  // The gene loader as `data-loaders.js` makes it: the column read once, read again after it is forgotten.
  let marks = ['CD3E', 'NKG7'];
  let read = null;
  const loader = {
    highlyVariableGenes: () => (read ??= Promise.resolve(marks)),
    forgetHighlyVariableGenes: () => { read = null; },
  };
  let refreshed = 0;
  Object.assign(ui, {
    dataLayer: { state: { varFieldLoader: loader } },
    _isDestroyed: false,
    _highlyVariable: { loader: null, marked: false, read: null },
    _refreshOptionsContext: () => { refreshed++; },
    _notifications: { error: () => { throw new Error('no read fails here'); } },
  });
  const settle = () => new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(ui._highlyVariableAvailable(), null, 'not known while the column is read');
  // An action that chooses it is checked once that is known.
  Object.assign(ui, { _groups: { readNamed: async () => {} }, _requireOptions: () => ({}) });
  await ui.readCategoriesNamed({ onlyGenes: ONLY_HIGHLY_VARIABLE });
  assert.equal(ui._highlyVariableAvailable(), true);
  assert.equal(refreshed, 1);
  // A selection by cut-offs that marks no gene takes the key: the state says the column changed.
  marks = [];
  loader.forgetHighlyVariableGenes();
  ui._highlyVariableChanged();
  await settle();
  assert.equal(ui._highlyVariableAvailable(), false);
  assert.equal(refreshed, 2);
});

test('a "Highly variable" a session restores stays while the column is read, and goes where it marks no gene', () => {
  const offers = hasHighlyVariable => ({ categoricalFields: [], pages: [], geneFamilyCounts: {}, groupsFor: () => [], groupsKnown: () => true, minCellsFor: () => null, hasHighlyVariable });
  const all = MARKER_OPTIONS.defaults(offers(false));
  const restored = { ...all, onlyGenes: ONLY_HIGHLY_VARIABLE };
  const held = known => reconcileChoices(MARKER_OPTIONS, restored, offers(known)).onlyGenes;
  assert.deepEqual([held(null), held(true), held(false)], [ONLY_HIGHLY_VARIABLE, ONLY_HIGHLY_VARIABLE, 'all']);
  const offered = (known, record) => choicesOf(MARKER_OPTIONS.entry('onlyGenes'), offers(known), record).some(({ value }) => value === ONLY_HIGHLY_VARIABLE);
  assert.deepEqual([offered(null, all), offered(true, all), offered(false, all)], [false, true, false], 'offered once it is known');
});

test('a result read of a computed matrix is stale once another is under its name, whether the form or the data mapping chose it', async () => {
  const held = { digest: 'first' };
  const computed = {
    value: () => ({ results: [{ id: 'r', method: 'decontx', recipe: { inputs: [] }, code: 'c', elements: [{ slot: 'layers', key: 'corrected', modality: null, digest: held.digest }] }], inputs: {} }),
    statusOf: () => null, codeInFile: () => '',
  };
  for (const [matrix, mapping] of [['layer:corrected', { expression: 'X', modality: null }], ['mapped', { expression: 'layer:corrected', modality: null }]]) {
    const read = () => arraysShown(computed, arraysOfOptions(analysisModeNamed('dotplot'), { matrix }, domain => (domain === 'mapping' ? mapping : undefined)));
    held.digest = 'first';
    const first = read();
    assert.deepEqual(first.map(array => array.key), ['layers/corrected'], matrix);
    assert.deepEqual(read(), first);
    held.digest = 'second';
    assert.notDeepEqual(read(), first, `${matrix}: another one under its name`);
  }
  // `X` and `raw`, which no result writes, are none.
  assert.deepEqual(arraysOfOptions(analysisModeNamed('dotplot'), { matrix: 'raw' }), []);
});

test('a result of another version of its method is saved and shown as it was made, says so, and a run makes it with this one', async () => {
  const { ui, published, warnings } = await byEarlier(['differential'], () => shownResult(DEAnalysisUI));
  const reason = 'Made with Differential expression of another version of Cellucid: Run again makes it with this one.';
  assert.deepEqual(await ui.getStanding(), { reasons: [reason], changes: [], another: true });
  await ui._updateStale();
  assert.equal(ui.runGivesAnother(), true, 'what reads it runs it first');
  assert.deepEqual(published, [null], 'withdrawn from the derived results');
  assert.equal(ui.exportResult().provenance.code, `differential:${EARLIER}`, 'saved with the code it was made by');
  // Its table is written as it was made, and the person is told.
  const written = [];
  globalThis.URL.createObjectURL = blob => (written.push(blob), 'blob:');
  globalThis.document = { createElement: () => ({ style: {}, click() {}, remove() {} }), body: { appendChild() {}, append() {}, removeChild() {} } };
  ui.tableFile = async () => ({ name: 'differential_expression', csv: 'gene\nPdx1' });
  try {
    await ui._plotPanel.exportCSV();
  } finally {
    delete globalThis.document;
  }
  assert.equal(await written[0].text(), 'gene\nPdx1');
  assert.deepEqual(warnings.map(warning => warning.text), [`CSV saved. ${reason}`]);
  // Run now, it is of today's code.
  ui._resultInputs = { ...ui._resultInputs, provenance: await ui._currentProvenance(OPTIONS, null) };
  assert.deepEqual(await ui.getStanding(), { reasons: [], changes: [], another: false });
});

test('a result of genes read with parts of the matrix missing says so while they are, and is out of date once the matrix is read otherwise', async () => {
  let mark = 'aaaaaaaaaaaaaaaa';
  const computed = { value: () => EMPTY_COMPUTED, statusOf: () => null, partsMissing: () => mark, codeInFile: ({ slot }) => (slot === 'X' && mark !== null ? partsMissingCode(mark) : '') };
  const { ui } = await shownResult(DEAnalysisUI, { computed });
  const said = [];
  ui._showPartsMissing = missing => said.push(missing);
  await ui._updateStale();
  assert.deepEqual([await ui.getStanding(), said], [{ reasons: [], changes: [], another: false }, [true]]);
  assert.equal(ui.exportResult().provenance.code, [partsMissingCode(mark), resultCode('differential')].sort().join(' '), 'saved as one of that reading');
  // The parts are there; or some are still missing, in a reading of its own.
  for (const now of [null, 'bbbbbbbbbbbbbbbb']) {
    mark = now;
    const { reasons, changes, another } = await ui.getStanding();
    assert.deepEqual([reasons.length, changes, another], [1, [], true]);
  }
  mark = null;
  ui._resultInputs = { ...ui._resultInputs, provenance: await ui._currentProvenance(OPTIONS, null) };
  await ui._updateStale();
  assert.deepEqual([await ui.getStanding(), said.at(-1)], [{ reasons: [], changes: [], another: false }, false]);
});

test('a result by clusters of another version names them, and is run again once they are; clusters made again with other values change what it read', async t => {
  const page = await openComputePage(t);
  await byEarlier(['leiden'], () => page.act('compute.leiden', {}));
  const options = { ...OPTIONS, field: 'leiden' };
  const { ui } = await shownResult(DEAnalysisUI, { computed: page.computed, options });
  const element = page.computed.value().results.at(-1).elements[0];
  assert.deepEqual(ui.getResultProvenance().arrays, [{ key: 'obs/leiden', digest: element.digest, among: null }]);
  assert.equal(ui.getResultProvenance().code, [resultCode('differential'), `leiden:${EARLIER}`, resultCode('neighbors')].sort().join(' '));
  const made = 'Made with Leiden of another version of Cellucid: ';
  assert.deepEqual(await ui.getStanding(), { reasons: [`${made}run "obs/leiden" again first, then this.`], changes: [], another: false }, 'a run now would read them as they are');
  await page.act('compute.leiden', {});
  await page.compute.queue.whenIdle();
  assert.deepEqual(await ui.getStanding(), { reasons: [`${made}Run again makes it with this one.`], changes: [], another: true });

  // The same clusters, but not the ones it read.
  const other = ui._resultInputs.provenance.arrays[0];
  other.digest = other.digest.replace(/.$/, last => (last === '0' ? '1' : '0'));
  const changed = 'This result read other values of obs/leiden than are there now.';
  assert.deepEqual((await ui.getStanding()).changes, [changed]);
  assert.notEqual(await ui._whyNotSaved('CSV'), null, 'no file says which clusters those were');
  // A run of now is of the clusters here, by today's code.
  ui._resultInputs = { ...ui._resultInputs, provenance: await ui._currentProvenance(options, null) };
  assert.deepEqual(await ui.getStanding(), { reasons: [], changes: [], another: false });
});

test('a new name for the field or a category a result read leaves it current; what is there under the field since does not', async t => {
  const page = await openFieldsPage(t, { dataset: { n: 240, graph: true } });
  await page.act('compute.leiden', {});
  await page.act('field.duplicate', { field: { source: 'obs', key: 'leiden' }, name: 'mine' });
  for (const field of ['leiden', 'mine']) {
    const some = (...ids) => ({ mode: 'subset', ids });
    const options = { ...OPTIONS, field, categoriesA: some('0'), categoriesB: some('1'), withinCategories: some() };
    const summary = {
      question: 'groups', compared: field, number: null, within: null, groupAName: '0', groupBName: '1', sides: [['0'], ['1']], lowN: [], geneSample: null, replicates: null,
    };
    const { ui } = await shownResult(DEAnalysisUI, { computed: page.computed, options, fields: page.state, summary });
    Object.assign(ui, { _onOpenCellsChanged() {}, _redrawForDisplay: async () => {} });
    const compared = () => [ui._lastResult.full.summary.compared, ui._lastResult.full.summary.groupAName];
    const saved = ui.exportResult();
    await page.act('category.rename', { field: { source: 'obs', key: field }, category: '0', name: 'B cells' });
    ui.onFieldsChanged();
    await page.act('field.rename', { field: { source: 'obs', key: field }, name: `${field} named` });
    ui.onFieldsChanged();
    assert.deepEqual([ui._options.field, ui._options.categoriesA.ids], [`${field} named`, ['B cells']]);
    assert.deepEqual(await ui.getChanges(), [], field);
    assert.deepEqual(compared(), [`${field} named`, 'B cells'], 'the result says them so too');
    const { provenance } = ui.exportResult();
    assert.deepEqual([provenance.options.field, provenance.options.categoriesA.ids], [`${field} named`, ['B cells']], 'a state saved now says it by the names of now');
    assert.deepEqual(provenance.arrays, [{ ...saved.provenance.arrays[0], key: `obs/${field} named`, among: field === 'mine' ? ['B cells', '1'] : null }]);
    ui._options = { ...ui._options, categoriesA: some('2') };
    assert.deepEqual(await ui.getChanges(), ['The settings changed since this result.'], 'another choice is another one');
    ui._options = { ...ui._options, categoriesA: some('B cells') };
    if (field === 'mine') continue;
    await page.act('compute.leiden', { key_added: 'leiden', resolution: 4 });
    assert.deepEqual(await ui.getChanges(), [`This result read other values of obs/${field} named than are there now.`]);
    await page.act('category.rename', { field: { source: 'obs', key: `${field} named` }, category: '0', name: 'Other cells' });
    ui.onFieldsChanged();
    assert.deepEqual(compared(), [`${field} named`, 'B cells'], 'a name given to the clusters made since is none of its');
  }
});

test('clusters first made by the run that reads them are named by the values it read', async t => {
  const before = await openComputePage(t);
  await before.act('compute.leiden', {});
  const [graph, clusters] = before.computed.value().results;
  // A session that carries recipes only, whose clusters came out different there.
  const page = await openComputePage(t);
  const saved = { ...clusters, elements: clusters.elements.map(element => ({ ...element, digest: `${element.digest.slice(0, -1)}${element.digest.endsWith('0') ? '1' : '0'}` })) };
  await page.computed.arrive({ ...before.computed.value(), results: [graph, saved] });
  const options = { ...OPTIONS, field: 'leiden' };
  const { ui } = await shownResult(DEAnalysisUI, { computed: page.computed, options });
  const readFrom = ui._arraysRead(options);
  const { provenance } = ui._resultInputs;
  assert.deepEqual([readFrom[0].made, provenance.arrays[0].digest], [false, saved.elements[0].digest]);
  await page.computed.make(clusters.id);
  await page.compute.queue.whenIdle();
  ui._nameArraysMade(provenance, readFrom, options);
  assert.equal(provenance.arrays[0].digest, clusters.elements[0].digest);
  assert.deepEqual(await ui.getStanding(), { reasons: [], changes: [], another: false });
});
