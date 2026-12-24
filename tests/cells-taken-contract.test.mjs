/**
 * Which cells a run is of (`app/analysis/shared/cells-taken.js`), the one
 * rule of Compute and Analysis, of a form, a call and a replay:
 *
 * - every option of cells starts on Automatic: every Compute method's, and
 *   that of every analysis that has one, a new one's with nothing to add;
 * - what is hidden is not computed: Automatic, a highlight page and some
 *   categories are the cells of them the view in focus shows while it hides
 *   any, else every one; it is decided as the run starts, and the step, the
 *   result and what is said of them name the cells taken;
 * - how many cells a run takes is said whenever it is not every cell open and
 *   shown: of the open ones, or of the page or categories it is of;
 * - where genes are read for fewer cells than are open, a run that reads genes
 *   says how many of the ones it takes those are, and the samples and the
 *   groups it would be without, before it is started;
 * - a view that shows no cell runs nothing, and says what to do: the hidden
 *   cells are never taken in their place;
 * - a result says which of the open cells it is of;
 * - an analysis without a Run stays as it was drawn while the view hides or
 *   shows others, and draws the ones shown when it is asked to, or when what
 *   it draws is chosen.
 *
 * Without it a run on part of the cells would look like one on all of them,
 * and one on all of them would hold the cells a person had hidden.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { ActionRefused } from '../assets/js/app/actions/dispatcher.js';
import { pageGroupsOf } from '../assets/js/app/analysis/data/page-groups.js';
import { ANALYSIS_MODES, analysisModeNamed } from '../assets/js/app/analysis/options/analysis-modes.js';
import { scopeOptionOf, takesVisibleCells } from '../assets/js/app/analysis/options/cells-option.js';
import { AUTOMATIC_CELLS, CELL_SCOPE_PATTERN, cellScopeOf, cellScopeParts, pageNamedBy } from '../assets/js/app/analysis/shared/cell-scope.js';
import { cellsCounted, cellsLines, cellsOfResult, cellsTaken, resultCellsApart, visibleTaken } from '../assets/js/app/analysis/shared/cells-taken.js';
import { CorrelationAnalysisUI } from '../assets/js/app/analysis/ui/analysis-types/correlation-analysis-ui.js';
import { FollowingAnalysisUI } from '../assets/js/app/analysis/ui/analysis-types/base/following-analysis.js';
import { DEAnalysisUI } from '../assets/js/app/analysis/ui/analysis-types/de-analysis-ui.js';
import { DotplotUI } from '../assets/js/app/analysis/ui/analysis-types/dotplot-ui.js';
import { GenesPanelUI } from '../assets/js/app/analysis/ui/analysis-types/genes-panel-ui.js';
import { SamplesUI } from '../assets/js/app/analysis/ui/analysis-types/samples-ui.js';
import { createGeneIndex } from '../assets/js/app/analysis/shared/gene-sets.js';
import { indexOf } from '../assets/js/app/compute/computed-value.js';
import { METHODS } from '../assets/js/app/compute/methods/index.js';
import { createCellIdentity } from '../assets/js/data/cell-identity.js';
import { getDataSourceManager } from '../assets/js/data/data-source-manager.js';
import { CATEGORY_LISTING } from './helpers/category-listing.mjs';
import { openFieldsPage } from './helpers/compute-page.mjs';

globalThis.HTMLElement ??= class HTMLElement {};

/**
 * A page of so many open cells, the view in focus showing the first `shown` of them, or those `hides` does not name;
 * `parts` the pages and categories there are, each by its first cell and how many it holds.
 */
function viewOf(shown, { open = 11_769, hides = cell => cell >= shown } = {}) {
  const visible = Uint8Array.from({ length: open }, (_, cell) => (hides(cell) ? 0 : 1));
  return {
    pointCount: open, cellIdentity: createCellIdentity({ nObs: open }), categoryTransparency: visible, _transparencyEpoch: 1,
    getFilteredCount: () => ({ shown: visible.reduce((sum, each) => sum + each, 0), total: open }),
  };
}

/** The cells a choice names: Page 1, of 250 cells from 9,900 on, a page of a long name, and one or two categories of 1,530 from the first. */
function partOf(cells) {
  const { named } = cellScopeParts(cells);
  if (named === null) return undefined;
  if (named === 'page:Page 1') return PARTS.page;
  if (named === 'page:Everything of the first experiment') return PARTS.long;
  if (named.field === 'unread') return null;
  return named.categories?.length === 1 ? PARTS.category : PARTS.categories;
}
const from = (start, n) => Uint32Array.from({ length: n }, (_, at) => start + at);
const PARTS = Object.freeze({
  page: { cells: from(9_900, 250), kind: 'page', name: 'Page 1' },
  long: { cells: from(9_900, 250), kind: 'page', name: 'Everything of the first experiment' },
  category: { cells: from(0, 1_530), kind: 'category', name: 'T cells' },
  categories: { cells: from(0, 1_530), kind: 'categories', name: null },
});

const T_CELLS = Object.freeze({ field: 'cell_type', categories: ['T cells'] });

test('a choice of cells is of the ones the view shows while it hides any, else of every one, and says which once it is taken', () => {
  const taken = shown => [AUTOMATIC_CELLS, 'page:Page 1', T_CELLS, 'category'].map(cells => cellsTaken(cells, viewOf(shown)));
  assert.deepEqual(taken(11_769), ['all', 'all:page:Page 1', { ...T_CELLS, among: 'all' }, 'all:category']);
  assert.deepEqual(taken(10_084), ['visible', 'visible:page:Page 1', { ...T_CELLS, among: 'visible' }, 'visible:category']);
  assert.deepEqual(taken(0), taken(10_084), 'none shown is not every one');
  // What says it already stays as it is, whatever is shown: a repeat takes the same cells of the same part.
  for (const shown of [11_769, 10_084]) {
    const said = ['all', 'visible', ...taken(11_769), ...taken(10_084)];
    assert.deepEqual(said.map(cells => cellsTaken(cells, viewOf(shown))), said);
  }
  assert.equal(cellsTaken(undefined, viewOf(10_084)), undefined, 'an analysis with no such option');
});

test('a choice of cells is told apart into what it names and which of its cells it takes, a page of any name', () => {
  for (const page of ['Page 1', 'all', 'visible:page:x', 'a: b']) {
    for (const among of [null, 'all', 'visible']) {
      const cells = cellScopeOf({ named: `page:${page}`, among });
      assert.deepEqual([cellScopeParts(cells), pageNamedBy(cells)], [{ named: `page:${page}`, among }, page]);
      assert.match(cells, new RegExp(CELL_SCOPE_PATTERN, 'u'));
    }
  }
  assert.deepEqual([AUTOMATIC_CELLS, 'all', 'visible', T_CELLS].map(pageNamedBy), [null, null, null, null]);
  for (const cells of ['all:auto', 'visible:all', 'some:page:x', 'page:']) assert.doesNotMatch(cells, new RegExp(CELL_SCOPE_PATTERN, 'u'));
});

test('the line says how many cells a run takes: of the open ones, or of a page or categories the view hides some of', () => {
  const lines = (cells, shown) => { const view = viewOf(shown); return cellsLines(cellsCounted(cells, view, () => partOf(cells)), view); };
  const said = (cells, shown) => lines(cells, shown)[0] ?? null;
  assert.deepEqual([AUTOMATIC_CELLS, 'all', 'visible'].map(cells => said(cells, 11_769)), [null, null, null], 'nothing hidden, everything taken');
  assert.deepEqual([AUTOMATIC_CELLS, 'visible'].map(cells => said(cells, 10_084)), ['10,084 of 11,769 cells', '10,084 of 11,769 cells']);
  assert.equal(said('all', 10_084), '11,769 of 11,769 cells', 'every cell while some are hidden is said, since they are in it');
  assert.equal(said(AUTOMATIC_CELLS, 0), '0 of 11,769 cells');
  assert.deepEqual(['page:Page 1', 'all:page:Page 1', 'visible:page:Page 1'].map(cells => said(cells, 11_769)), Array(3).fill('250 of 11,769 cells'), 'all of it is shown');
  assert.deepEqual(['page:Page 1', 'visible:page:Page 1'].map(cells => said(cells, 10_084)), Array(2).fill('184 of 250 shown in Page 1'));
  assert.equal(said('all:page:Page 1', 10_084), '250 of 11,769 cells', 'the hidden ones asked for in so many words');
  assert.equal(said(T_CELLS, 1_204), '1,204 of 1,530 shown in T cells');
  assert.equal(said({ ...T_CELLS, categories: ['T cells', 'B cells'] }, 1_204), '1,204 of 1,530 shown in the categories');
  assert.deepEqual(lines('page:Everything of the first experiment', 10_084), ['184 of 250 shown in Everything of the first experiment', '184 of 250 shown in the page', '184 of 250 shown'], 'in fewer words for a panel the name does not fit');
  assert.equal(said('page:Page 1', 9_000), '0 of 250 shown in Page 1');
  // What only the codes of a field tell is not guessed.
  assert.equal(said({ field: 'unread', categories: ['T cells'] }, 10_084), null);
});

test('a result says which of the open cells it is of, and nothing where it is of every one', () => {
  const computedOn = (visible, pages = []) => ({ cells: { open: 11_769 }, visible, pages });
  assert.equal(cellsOfResult('all', computedOn(null)), null);
  assert.equal(cellsOfResult(null, computedOn(null)), null, 'an analysis with no such option');
  assert.deepEqual(cellsOfResult('visible', computedOn({ cells: 10_084 })), { name: 'visible cells', text: '10,084 of 11,769 cells', words: 'the cells the view showed, 10,084 of 11,769 cells' });
  assert.equal(cellsOfResult('visible', computedOn({ cells: 11_769 })), null, 'the view showed them all');
  const page = [{ name: 'Page 1', cells: 250 }];
  assert.deepEqual(cellsOfResult('all:page:p1', computedOn(null, page)), { name: 'Page 1', text: '250 of 11,769 cells', words: 'the cells of Page 1, 250 of 11,769 cells', of: { page: 'Page 1', cells: 250, shown: null, open: 11_769 } });
  assert.deepEqual(cellsOfResult('visible:page:p1', computedOn({ cells: 184 }, page)), { name: 'visible cells of Page 1', text: '184 of 11,769 cells', words: 'the 184 of 250 cells of Page 1 the view showed, 184 of 11,769 cells', of: { page: 'Page 1', cells: 250, shown: 184, open: 11_769 } });
  assert.equal(cellsOfResult('all:category', computedOn(null)).words, 'the cells of the categories chosen');
  assert.equal(cellsOfResult('visible:category', computedOn({ cells: 1_204 })).words, 'the cells the view showed of the categories chosen, 1,204 of 11,769 cells');
  assert.equal(cellsOfResult('visible', computedOn({ cells: 184 }, page), { ofPages: true }).words, 'the 184 of 250 cells of Page 1 the view showed, 184 of 11,769 cells', 'the one page it is of');
  assert.equal(cellsOfResult('visible', computedOn({ cells: 184 }, [...page, { name: 'Page 2', cells: 90 }]), { ofPages: true }).words, 'the cells the view showed of the pages compared, 184 of 11,769 cells');
});

test('a result of a page or of categories is of other cells than are shown while the view shows others of them, and of the same whatever else it hides', () => {
  const made = shown => ({ n: shown, digest: visibleTaken('visible:page:Page 1', viewOf(9_900 + shown), () => PARTS.page).digest });
  const said = (asking, view) => resultCellsApart({ visible: null, every: null, ...asking }, view, () => PARTS.page)?.sentence ?? null;
  const of184 = { made: 'visible:page:Page 1', asked: 'page:Page 1', visible: made(184) };
  assert.equal(said(of184, viewOf(10_084)), null);
  assert.equal(said(of184, viewOf(0, { hides: cell => cell < 5_000 || cell >= 10_084 })), null, 'cells hidden elsewhere are none of it');
  assert.equal(said(of184, viewOf(10_000)), 'It is of the 184 cells of Page 1 the view showed when it ran; the view shows 100 now.');
  assert.equal(said(of184, viewOf(0, { hides: cell => cell < 9_966 })), 'It is of the 184 cells of Page 1 the view showed when it ran; the view shows as many now, not the same ones.');
  assert.equal(said(of184, viewOf(11_769)), 'It is of the 184 cells of Page 1 the view showed when it ran; the view shows every one now.');
  assert.equal(said({ made: 'all:page:Page 1', asked: 'page:Page 1' }, viewOf(10_084)), 'It is of every cell of Page 1; the view shows 184 now.');
  assert.equal(said(of184, viewOf(9_000)), 'It is of the 184 cells of Page 1 the view showed when it ran; the view shows none now.');
  assert.equal(said({ made: 'all:page:Page 1', asked: 'all:page:Page 1' }, viewOf(10_084)), null, 'every cell of it was asked for by name');
});

test('every option of cells starts on Automatic: each Compute method\'s and that of each analysis that has one', () => {
  assert.ok(METHODS.length > 20);
  for (const method of METHODS) assert.equal(method.options.defaults().cells, AUTOMATIC_CELLS, method.id);
  const scoped = [];
  for (const mode of ANALYSIS_MODES) {
    const entry = (mode.options?.entries ?? []).find(each => each.scope === true);
    if (entry === undefined) continue;
    scoped.push(mode.name);
    assert.equal(entry.default, AUTOMATIC_CELLS, mode.name);
    assert.deepEqual(entry.choices({ pages: [] }, {}).slice(0, 3).map(choice => choice.value), [AUTOMATIC_CELLS, 'all', 'visible'], mode.name);
  }
  assert.ok(scoped.includes('markers') && scoped.includes('differential') && scoped.length >= 5, scoped.join(', '));
});

const CELL_TYPE = Object.freeze({ source: 'obs', key: 'cell_type' });

test('a computation left to Automatic is of the cells the view shows, and its step, recipe and price say so', async t => {
  const page = await openFieldsPage(t, { dataset: { graph: true } });
  const { n, compute } = page;
  const recordedCells = () => page.history.snapshot().histories[0].steps.at(-1).params.cells;
  const everyCell = await page.act('compute.leiden', {});
  assert.deepEqual([everyCell.cells, recordedCells()], [n, 'all']);

  await page.act('filter.category.visibility', { field: { source: 'obs', key: 'cell_type' }, categories: ['alpha'], visible: false });
  const { shown } = page.state.getFilteredCount();
  assert.equal(shown, n * 3 / 4, 'a quarter is hidden');
  const { cells } = await compute.priceRun('compute.leiden', { resolution: 2 });
  assert.equal(cells, shown);
  const some = await page.act('compute.leiden', { resolution: 2 });
  assert.deepEqual([some.cells, recordedCells()], [shown, 'visible'], 'the step names the cells, not Automatic');
  assert.equal(indexOf(page.computed.value()).byId.get(some.result).recipe.scope.n, shown);
  // A person's own choice of every cell is not turned.
  assert.equal((await page.act('compute.leiden', { resolution: 3, cells: 'all' })).cells, n);

  await page.act('filter.category.all', { field: { source: 'obs', key: 'cell_type' }, visible: false });
  await assert.rejects(page.act('compute.leiden', { resolution: 4 }), error => error instanceof ActionRefused && error.code === 'compute-no-cells' && error.message === 'The view shows no cell. Show some, or set Cells to All open cells.');
});

test('a computation on a highlight page or on some categories is of the cells shown of them: its step, its result and its code say so, and hiding others later moves none of it', async t => {
  const page = await openFieldsPage(t, { dataset: { graph: true } });
  const { n, compute, state } = page;
  const turn = (visible, ...categories) => page.act('filter.category.visibility', { field: CELL_TYPE, categories, visible });
  const recorded = () => page.history.snapshot().histories[0].steps.at(-1).params.cells;
  const rowOf = ran => compute.results().find(row => row.id === ran.result);
  state.switchToPage(state.createHighlightPage('Half').id);
  state.addHighlightDirect({ type: 'lasso', label: 'half', cellIndices: Uint32Array.from({ length: n / 2 }, (_, cell) => cell) });
  const two = { field: 'cell_type', categories: ['alpha', 'beta'] };

  // Nothing hidden: every cell of each, said so in the step.
  const whole = await page.act('compute.leiden', { cells: 'page:Half', key_added: 'whole' });
  assert.deepEqual([whole.cells, recorded()], [n / 2, 'all:page:Half']);

  await turn(false, 'alpha');
  const codes = state.obsData.fields.find(field => field.key === 'cell_type').codes;
  const shownOfHalf = codes.subarray(0, n / 2).filter(code => state.obsData.fields.find(field => field.key === 'cell_type').categories[code] !== 'alpha').length;
  assert.ok(shownOfHalf > 0 && shownOfHalf < n / 2);
  assert.equal((await compute.priceRun('compute.leiden', { cells: 'page:Half', resolution: 2 })).cells, shownOfHalf);
  const half = await page.act('compute.leiden', { cells: 'page:Half', resolution: 2, key_added: 'half' });
  assert.deepEqual([half.cells, recorded()], [shownOfHalf, 'visible:page:Half']);
  const beta = await page.act('compute.leiden', { cells: two, resolution: 2, key_added: 'two' });
  assert.deepEqual([beta.cells, recorded()], [n / 4, { ...two, among: 'visible' }]);
  // The way out: every cell of the page, asked for in so many words.
  assert.equal((await page.act('compute.leiden', { cells: 'all:page:Half', resolution: 3, key_added: 'every' })).cells, n / 2);
  assert.equal((await page.act('compute.leiden', { cells: { ...two, among: 'all' }, resolution: 3, key_added: 'both' })).cells, n / 2);
  assert.deepEqual([whole, half, beta].map(ran => rowOf(ran).otherCells), [null, null, null]);

  // Shown again: the results are of the cells they ran on, and say so; those of every cell say nothing.
  await turn(true, 'alpha');
  assert.equal(rowOf(half).stale, false);
  assert.equal(rowOf(half).otherCells.sentence, `It is of the ${shownOfHalf} cells of Half the view showed when it ran; the view shows every one now.`);
  assert.equal(rowOf(beta).otherCells.sentence, `It is of the ${n / 4} cells of the categories chosen the view showed when it ran; the view shows every one now.`);
  assert.equal(rowOf(whole).otherCells, null);

  // A page none of whose cells is shown runs nothing, and is not a page of no cell.
  await turn(false, 'alpha', 'beta');
  await assert.rejects(page.act('compute.leiden', { cells: two, resolution: 4 }), error => error.code === 'compute-no-cells' && error.message === 'The view shows no cell of what Cells names. Show some, or set Cells to All open cells.');
  state.createHighlightPage('Empty');
  await assert.rejects(page.act('compute.leiden', { cells: 'page:Empty', resolution: 4 }), error => error.code === 'compute-no-cells' && error.message === 'No open cell is in what Cells names. Choose another, or All open cells.');
});

/** The highlight pages a form is given: two that share 50 cells, and one that holds none. */
const HIGHLIGHTS = Object.freeze({ p1: from(400, 200), p2: from(350, 100), p3: from(0, 0) });

/** An analysis's form on a dataset of `open` cells the view shows the first `shown.n` of (`show` another number); `obs`: its fields of the cells; `layer`: more of its data layer. */
function formOf(AnalysisUI, shown, open = 604, { obs = [], ...layer } = {}) {
  const state = {
    pointCount: open, cellIdentity: createCellIdentity({ nObs: open }), categoryTransparency: new Uint8Array(open), _transparencyEpoch: 1, varData: { fields: [{ key: 'GENE1' }] }, obsData: { fields: obs },
    getDataMapping: () => ({ expression: 'X', geneNames: 'index' }), getFilteredCount: () => ({ shown: shown.n, total: open }),
    getHighlightPages: () => Object.keys(HIGHLIGHTS).map(id => ({ id, name: `Page ${id.slice(1)}` })), getHighlightedCellCountForPage: id => HIGHLIGHTS[id].length,
  };
  const show = n => {
    shown.n = n;
    state.categoryTransparency = Uint8Array.from({ length: open }, (_, cell) => (cell < n ? 1 : 0));
    state._transparencyEpoch += 1;
  };
  show(shown.n);
  const dataLayer = {
    ...CATEGORY_LISTING, state, getVariableInfo: (type, key) => ({ key }), getAvailableVariables: () => [], getColoringCategoricalField: () => null, getPages: () => Object.keys(HIGHLIGHTS).map(id => ({ id, name: `Page ${id.slice(1)}`, highlightedGroups: [] })), getPageInfo: id => (HIGHLIGHTS[id] === undefined ? null : { id, name: `Page ${id.slice(1)}` }),
    getCellCountForPageId: id => HIGHLIGHTS[id].length, getCellIndicesForPage: id => HIGHLIGHTS[id], getVisibleCellMask: () => state.categoryTransparency.slice(),
    getPageCells: ids => ids.map(pageId => ({ pageId, pageName: `Page ${pageId.slice(1)}`, cellIndices: HIGHLIGHTS[pageId] })),
    getExpressionMatrices: () => ({ choices: [{ value: 'mapped', label: 'Mapped (X)' }], reason: null }), resolveExpressionMatrix: () => ({ matrix: 'X', read: null, label: 'Mapped (X)' }),
    geneCellsNow: () => null, matrixHoldsCounts: () => false, expressionTransformOf: () => ({ normalize: false, log1p: false }), testTransformOf: () => ({ normalize: false, log1p: false }), computeGeneFamilyCounts: () => ({ mito: 0, ribo: 0, hemo: 0 }),
    ...layer,
  };
  const form = new AnalysisUI({ comparisonModule: { dataLayer, getUI: () => null, onResultChange: () => () => {}, announceResult: () => {}, computedResults: () => null }, dataLayer, multiVariableAnalysis: {} });
  return { form, show };
}

test('a form of an analysis hands its run the cells Automatic stands for as it starts, says how many, and runs nothing on none', () => {
  const { form, show } = formOf(GenesPanelUI, { n: 604 });
  const schema = analysisModeNamed('markers').options;
  assert.equal(form.getOptions().cells, AUTOMATIC_CELLS, 'the form keeps the choice');
  assert.deepEqual([form._optionsTaken().cells, form.cellsWords()], ['all', null]);
  assert.equal(takesVisibleCells(schema, form._optionsTaken()), false);

  show(500);
  assert.deepEqual([form._optionsTaken().cells, form.cellsWords()], ['visible', '500 of 604 cells']);
  assert.equal(takesVisibleCells(schema, form._optionsTaken()), true);
  assert.equal(form.getOptions().cells, AUTOMATIC_CELLS);

  show(0);
  assert.equal(form.cellsWords(), '0 of 604 cells');
  assert.equal(form.runBlocker(), 'The view shows no cell. Show some, or set Cells to All open cells.');
  form.setOptions({ cells: 'all' });
  assert.notEqual(form.runBlocker(), 'The view shows no cell. Show some, or set Cells to All open cells.');
  assert.equal(scopeOptionOf(schema, form.getOptions()).label, 'Cells');
});

test('where genes are read for the first cells of a file stored by donor, a form says before Run how many of its cells those are, and the samples and groups it would be without', async t => {
  // The page's open dataset, by which what Marker genes keeps is told apart.
  const manager = getDataSourceManager();
  const opened = manager.activeDatasetId;
  manager.activeDatasetId = 'stored-by-donor';
  t.after(() => { manager.activeDatasetId = opened; });

  // Six donors of 100 cells, one after another, three of each condition; T and B cells in turn, but for the last 20 cells, mast cells.
  const open = 600;
  const donor = Array.from({ length: open }, (_, cell) => Math.floor(cell / 100));
  const column = (codes, categories) => ({ kind: 'category', codes: Uint8Array.from(codes), categories, categoryCss: () => '#000000' });
  const fields = {
    donor_id: column(donor, ['D0', 'D1', 'D2', 'D3', 'D4', 'D5']),
    condition: column(donor.map(of => Number(of > 2)), ['well', 'ill']),
    cell_type: column(donor.map((_, cell) => (cell >= 580 ? 2 : cell % 2)), ['T', 'B', 'Mast']),
  };
  const settled = async (AnalysisUI, sample, options) => {
    const { form } = formOf(AnalysisUI, { n: open }, open, {
      obs: Object.entries(fields).map(([key, field]) => ({ key, ...field, loaded: true })), getPages: () => [], deletedGeneKeys: () => [], geneCellsNow: () => sample,
      getExpressionMatrices: () => ({ choices: [{ value: 'mapped', label: 'Mapped (X)', counts: true }], automatic: { counts: { value: 'mapped', name: 'X' }, mapped: { value: 'mapped', name: 'X' } }, reason: null }),
      matrixToRead: () => 'X', matrixHoldsCounts: () => true, getVariableInfo: (type, key) => (type === 'categorical_obs' && fields[key] !== undefined ? { key, categories: fields[key].categories } : null),
      ensureObsFieldLoaded: async name => fields[name], mappedGeneIndex: () => createGeneIndex(['GENE1']),
      getAvailableVariables: type => (type === 'categorical_obs' ? Object.entries(fields).map(([key, { categories }]) => ({ key, categories, categoryCount: categories.length })) : type === 'gene_expression' ? [{ key: 'GENE1' }] : []),
    });
    form.setOptions(options);
    // The form asks for the fields it needs, and says what it finds once they are read.
    let notice = null;
    for (let turn = 0; turn < 5; turn++) {
      const blocker = form.runBlocker();
      notice = blocker === null ? form._getRunNotice(form._optionsTaken()) : { text: blocker, warning: null };
      await new Promise(setImmediate);
    }
    return { cells: form.cellsLines(), text: notice?.text ?? null, warning: notice?.warning ?? null };
  };
  const compared = { compare: 'categories', field: 'condition', categoriesA: { mode: 'subset', ids: ['well'] }, categoriesB: { mode: 'subset', ids: ['ill'] }, replicates: 'donor_id' };
  const asked = [
    [DEAnalysisUI, compared, '3 of 3 vs 2 of 3 samples read', /ill \(D5\)/],
    [SamplesUI, { samples: 'donor_id', cellTypes: '' }, '5 of 6 samples read', /1 \(D5\)/],
    [SamplesUI, { samples: 'donor_id', cellTypes: 'cell_type' }, '3 of 3 types lack samples', /without them/],
    [GenesPanelUI, { groupBy: 'cell_type' }, '2 of 3 groups can be tested', /Mast/],
    [DotplotUI, { groupBy: 'cell_type', geneSets: [{ name: 'Genes', genes: ['GENE1'] }] }, '2 of 3 groups can be drawn', /Mast/],
  ];
  for (const [AnalysisUI, options, text, names] of asked) {
    const said = await settled(AnalysisUI, { cells: 450, of: open }, options);
    assert.equal(said.text, text);
    assert.match(said.warning, names, text);
    assert.match(said.warning, /450 cells that genes are read for.*Read genes for more cells/, text);
    assert.match(said.cells[0], /^Genes read for 450 of 600 cells$/, text);
    // Every cell read: nothing to say of either.
    assert.deepEqual(await settled(AnalysisUI, null, options), { cells: [], text: null, warning: null }, text);
  }
  // Within each category the samples are counted in each: the mast cells, of one donor, cannot be tested with every cell read either, and lack none.
  const each = { ...compared, within: 'each', withinField: 'cell_type', withinCategories: { mode: 'all' } };
  const [byType, whole] = [await settled(DEAnalysisUI, { cells: 450, of: open }, each), await settled(DEAnalysisUI, null, each)];
  assert.deepEqual([byType.text, whole.text, whole.warning], ['2 of 3 categories lack samples', '2 of 3 categories can be tested', null]);
  assert.match(byType.warning, /^In 2 categories, some samples have 10 cells or more open, and fewer among the 450 cells .*Read genes for more cells/);
  // A group with fewer cells read than a test needs is one of the groups asked for too, and in the rest only.
  const thin = await settled(GenesPanelUI, { cells: 585, of: open }, { groupBy: 'cell_type' });
  assert.equal(thin.text, '2 of 3 groups can be tested');
  assert.match(thin.warning, /^1 group read for too few cells: Mast \(5 of 20 cells\)\. A test needs 10, .*Read genes for more cells/);
  // A group left without a second sample cannot be tested, and says what would mend it.
  const few = await settled(DEAnalysisUI, { cells: 350, of: open }, compared);
  assert.match(few.text, /ill.*1.*Genes read for/);
});

test('a form on a page takes the cells of it that are shown, and one that compares pages those of each, unless every cell is asked for', () => {
  const markers = formOf(GenesPanelUI, { n: 604 });
  markers.form.setOptions({ cells: 'page:p1' });
  const told = ({ form }) => [form._optionsTaken().cells, form.cellsWords()];
  assert.deepEqual(told(markers), ['all:page:p1', '200 of 604 cells']);
  markers.show(500);
  assert.deepEqual(told(markers), ['visible:page:p1', '100 of 200 shown in Page 1']);
  assert.equal(markers.form.getOptions().cells, 'page:p1', 'the form keeps the choice');
  markers.show(400);
  assert.equal(markers.form.runBlocker(), 'The view shows no cell of what Cells names. Show some, or set Cells to All open cells.');

  const correlation = formOf(CorrelationAnalysisUI, { n: 604 });
  correlation.form._chosenPages = ['p1', 'p2'];
  const compared = () => pageGroupsOf(correlation.form._cellsNow(correlation.form._optionsTaken()), correlation.form._comparedPages()).groups.map(page => [page.name, page.cellIndices.length]);
  assert.deepEqual([told(correlation), compared()], [['all', '250 of 604 cells'], [['Page 1', 200], ['Page 2', 100]]], 'a cell on both pages is one cell');
  correlation.show(420);
  assert.deepEqual([told(correlation), compared()], [['visible', '70 of 250 shown in the pages'], [['Page 1', 20], ['Page 2', 70]]]);
  correlation.show(400);
  assert.deepEqual([told(correlation), compared()], [['visible', '50 of 250 shown in the pages'], [['Page 2', 50]]], 'a page none of whose cells is shown is left out');
  correlation.form.setOptions({ cells: 'all' });
  assert.deepEqual([told(correlation), compared()], [['all', '250 of 604 cells'], [['Page 1', 200], ['Page 2', 100]]]);
  correlation.form.setOptions({ cells: AUTOMATIC_CELLS });
  correlation.show(300);
  assert.equal(correlation.form.runBlocker(), 'The view shows no cell of the pages chosen. Show some, or set Cells to All open cells.');
});

/** An analysis without a Run, on Page 1 and Page 2 (250 cells together): what each drawing drew, and what its line says. */
class Follower extends FollowingAnalysisUI {
  _chosenPages = ['p1', 'p2'];

  draws = [];

  line = {};

  _analysisName() { return 'quick'; }

  _pagesDrawn() { return this._chosenPages; }

  async _drawNow() {
    const taken = await this._takeCells();
    const none = this._noCellReason(taken);
    if (none !== null) return this._drewNothing(none);
    this.draws.push(pageGroupsOf(taken.held, this._chosenPages).groups.map(page => [page.name, page.cellIndices.length]));
    return this._drew(taken);
  }

  _runAnalysisIfValid() { return this._drawNow(); }

  _showCellsOf(of) { this.line.of = of?.words ?? null; }

  _showOtherCells(apart) { this.line.other = apart?.sentence ?? null; }
}

test('an analysis without a Run stays as drawn while the view hides others, says so, and draws the cells shown when asked or when what it draws is chosen', async () => {
  const { form, show } = formOf(Follower, { n: 604 });
  form._standIn({ closest: () => null, parentElement: null, ownerDocument: { getElementById: () => null, defaultView: null } });
  const hide = n => { show(n); form.onCellVisibilityChanged(); };
  const change = async how => { form._scheduleUpdate(0, how); await form.whenSettled(); };

  await form.drawAgain();
  assert.deepEqual([form.draws, form.line], [[[['Page 1', 200], ['Page 2', 100]]], { of: null, other: null }]);
  hide(420);
  assert.equal(form.draws.length, 1, 'a filter draws nothing');
  assert.deepEqual(form.line, { of: null, other: 'It is of every cell of the pages chosen; the view shows 70 now.' });
  assert.equal(form.resultCells(), null, 'the drawing is of every cell of the pages still');

  await form.drawAgain();
  assert.deepEqual([form.draws.at(-1), form.line.other], [[['Page 1', 20], ['Page 2', 70]], null]);
  assert.equal(form.resultCells().words, 'the cells the view showed of the pages compared, 70 of 604 cells');
  hide(400);
  assert.equal(form.line.other, 'It is of the 70 cells of the pages chosen the view showed when it was drawn; the view shows 50 now.');
  hide(420);
  assert.equal(form.line.other, null, 'the same cells shown again');

  hide(400);
  await change({ sameCells: true });
  assert.deepEqual([form.draws.at(-1), form.line.other === null], [[['Page 1', 20], ['Page 2', 70]], false], 'another look is of the cells of the drawing');
  await change();
  assert.deepEqual([form.draws.at(-1), form.line.other], [[['Page 2', 50]], null]);
});

test('with none of its cells shown it draws nothing and says what to do, and draws once some are', async () => {
  const { form, show } = formOf(Follower, { n: 300 });
  form._standIn({ closest: () => null, parentElement: null, ownerDocument: { getElementById: () => null, defaultView: null } });
  await form.drawAgain();
  assert.deepEqual([form.draws, form._noCells, form.getLastResult()], [[], 'The view shows no cell of the pages chosen. Show some.', null]);
  show(320);
  form.onCellVisibilityChanged();
  await form.whenSettled();
  assert.deepEqual(form.draws, [], 'none of theirs yet');
  show(604);
  form.onCellVisibilityChanged();
  await form.whenSettled();
  assert.deepEqual(form.draws, [[['Page 1', 200], ['Page 2', 100]]]);
});
