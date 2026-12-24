/**
 * Differential expression resolves its two groups (a pass over every cell)
 * to say whether Run can start, and Run's state is asked on every option,
 * highlight and page change, several times each. The answer is kept while the
 * options choosing the groups, the highlights and the fields they read are the
 * same (measured: 37_decisions_analysis.md).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { DEAnalysisUI } from '../assets/js/app/analysis/ui/analysis-types/de-analysis-ui.js';
import { comparisonTitle } from '../assets/js/app/analysis/stats/differential-words.js';
import { createCellIdentity } from '../assets/js/data/cell-identity.js';
import { CATEGORY_LISTING } from './helpers/category-listing.mjs';
import { cellScope } from '../assets/js/app/analysis/shared/run-cells.js';

function makeUi() {
  const ui = Object.create(DEAnalysisUI.prototype);
  const described = {
    codes: Uint8Array.of(0, 1, 2, 0, 1, 2, 0),
    categories: ['a', 'b', 'c'],
    groups: [{ optionId: 'a' }, { optionId: 'b' }, { optionId: 'c' }],
  };
  let codeReads = 0;
  // One highlight page, whose cells the last of the tests' options compare.
  const page = { id: 'page_1', cells: Uint32Array.of(0, 1, 2, 3, 4, 5) };
  // Counts the cell passes: every resolution reads the codes.
  Object.defineProperty(described, 'codes', {
    get() {
      codeReads += 1;
      return Uint8Array.of(0, 1, 2, 0, 1, 2, 0);
    },
  });
  Object.assign(ui, {
    _options: null,
    dataLayer: {
      state: { pointCount: 7 },
      getVariableInfo: (type, key) => (type === 'categorical_obs' ? { key } : null),
      getPages: () => [page],
      getPageCells: ids => ids.map(pageId => ({ pageId, pageName: 'Page 1', cellIndices: page.cells })),
      matrixToRead: () => 'X',
      geneCellsNow: () => null,
    },
    _helperController: () => ({ scopeOf: (chosen, cells, of) => cellScope(chosen, cells, 7, of) }),
    _fields: new Map([['cluster', described]]),
    _fieldFailures: new Map(),
    _resolvedGroups: null,
    _laidOut: null,
    _counted: new Map(),
    _groups: ui._holdGroups(),
  });
  return { ui, page, reads: () => codeReads };
}

const OPTIONS = Object.freeze({
  compare: 'categories',
  field: 'cluster',
  categoriesA: { mode: 'some', ids: ['a'] },
  categoriesB: { mode: 'some', ids: ['b', 'c'] },
  within: 'all',
  withinField: '',
  withinCategories: { mode: 'all', ids: [] },
  pageA: '',
  pageB: '',
  replicates: '',
});

test('the groups are resolved once for the same options, cells and fields', () => {
  const { ui, page, reads } = makeUi();
  const first = ui._resolveGroups(OPTIONS);
  assert.deepEqual([...first.groups[0].cells], [0, 3, 6]);
  assert.deepEqual([...first.groups[1].cells], [1, 2, 4, 5]);
  assert.ok(first.groups[0].cells instanceof Uint32Array);
  const passes = reads();
  // Run's state asked again (another option that does not choose the groups).
  assert.equal(ui._getRunBlocker({ ...OPTIONS, method: 'ttest' }), null);
  assert.equal(ui._resolveGroups({ ...OPTIONS }), first);
  assert.equal(reads(), passes);

  // Other cells of the page they are kept to resolve them again, and another choice of groups.
  const within = { ...OPTIONS, within: 'page:page_1' };
  const kept = ui._resolveGroups(within);
  assert.deepEqual([...kept.groups[1].cells], [1, 2, 4, 5]);
  assert.equal(ui._resolveGroups({ ...within }), kept);
  page.cells = Uint32Array.of(0, 1, 3, 4);
  assert.deepEqual([...ui._resolveGroups(within).groups[1].cells], [1, 4]);
  const swapped = ui._resolveGroups({ ...OPTIONS, categoriesA: OPTIONS.categoriesB, categoriesB: OPTIONS.categoriesA });
  assert.deepEqual([...swapped.groups[0].cells], [1, 2, 4, 5]);
  assert.ok(reads() > passes);
});

test('Within some categories, while cells are hidden, keeps the groups to the cells shown of them, and the result, its title and its file say so', () => {
  const { ui } = makeUi();
  ui._fields.set('stage', { codes: Uint8Array.of(0, 0, 0, 1, 1, 0, 0), categories: ['early', 'late'], groups: [{ optionId: 'early' }, { optionId: 'late' }] });
  const transparency = Uint8Array.of(1, 1, 0, 1, 1, 1, 1);
  const state = {
    pointCount: 7, categoryTransparency: transparency, _transparencyEpoch: 1, cellIdentity: createCellIdentity({ nObs: 7 }),
    getFilteredCount: () => ({ shown: 6, total: 7 }), getHighlightPages: () => [],
  };
  Object.assign(ui.dataLayer, { state, getVisibleCellMask: () => transparency.slice(), getPages: () => [{ id: 'p1', name: 'Page 1' }], getPageInfo: () => ({ name: 'Page 1' }) });
  const early = { ...OPTIONS, within: 'category', withinField: 'stage', withinCategories: { mode: 'subset', ids: ['early'] } };
  const taken = ui._optionsTaken(early);
  assert.equal(taken.within, 'visible:category');
  const cellsOf = options => ui._resolveGroups(options).groups.map(group => [...group.cells]);
  assert.deepEqual(cellsOf(taken), [[0, 6], [1, 5]]);
  assert.deepEqual(cellsOf({ ...early, within: 'all:category' }), [[0, 6], [1, 2, 5]], 'every one of them, asked for in so many words');
  ui._options = early;
  assert.equal(ui.cellsWords(), '4 of 5 shown in early');
  const scopeOf = options => ui._scopeOf(options, ui._cellsNow(options));
  assert.deepEqual(scopeOf(taken), { visible: true, field: 'stage', categories: ['early'] });
  const titleOf = options => comparisonTitle({ question: 'groups', groupAName: 'a', groupBName: 'b', within: scopeOf(options) });
  assert.deepEqual([taken, { ...taken, within: 'all:category' }, { ...taken, within: 'visible:page:p1' }, { ...taken, within: 'all:page:p1' }, { ...taken, within: 'visible' }, { ...taken, within: 'all' }].map(titleOf), [
    'a vs b, within the visible cells of early of stage', 'a vs b, within early of stage', 'a vs b, within the visible cells of Page 1', 'a vs b, within Page 1', 'a vs b, within the visible cells', 'a vs b',
  ]);
  // Each category by itself: only those with a cell shown are tested.
  transparency.set([1, 1, 0, 0, 0, 1, 0]);
  state._transparencyEpoch += 1;
  const each = { ...early, within: 'visible:each', withinCategories: { mode: 'all', ids: [] } };
  const { names, codes } = ui._categoriesTested(each, ui._cellsNow(each));
  assert.deepEqual([names, [...codes].slice(0, 3)], [['early'], [0, 0, 0]]);
});

test('Group B of every category beside Group A\'s is the rest: every other category, its list, its words and a swap', async () => {
  const { ui } = makeUi();
  Object.assign(ui.dataLayer, CATEGORY_LISTING);
  const rest = { ...OPTIONS, categoriesB: { mode: 'all' } };
  const resolved = ui._resolveGroups(rest);
  assert.deepEqual([...resolved.groups[0].cells], [0, 3, 6]);
  assert.deepEqual([...resolved.groups[1].cells], [1, 2, 4, 5], 'b and c: every cell not in a');
  assert.equal(resolved.groups[1].name, 'rest');
  assert.equal(ui._getRunBlocker(rest), null);
  // Group A of every category leaves no rest.
  assert.deepEqual(ui._resolveGroups({ ...rest, categoriesA: { mode: 'all' } }), { reason: 'Choose Group A and Group B' });
  // A swap names the rest's categories in Group A, since every category there would hold Group B's too.
  assert.deepEqual(ui._restNamed(rest), { mode: 'subset', ids: ['b', 'c'] });
  assert.deepEqual(ui._restNamed(OPTIONS), OPTIONS.categoriesB);
  // Group B lists only what Group A has not chosen; the step and the docs call every one of them the rest.
  const { DE_OPTIONS } = await import('../assets/js/app/analysis/options/de-options.js');
  const { describeValue } = await import('../assets/js/app/analysis/options/option-schema.js');
  const entry = DE_OPTIONS.entry('categoriesB');
  assert.equal(describeValue(entry, { mode: 'all' }), 'The rest');
  assert.equal(describeValue(DE_OPTIONS.entry('categoriesA'), { mode: 'all' }), 'All');
  const { getActionCatalog } = await import('../assets/js/app/actions/index.js');
  const set = getActionCatalog().get('analysis.differential.set');
  assert.equal(set.describe({ options: { categoriesB: { mode: 'all' } } }, null), 'Group B: the rest');
  assert.equal(set.sentence({ options: { categoriesB: { mode: 'all' } } }, null), 'Differential expression: Group B set to the rest');
  ui._fields.get('cluster').groups.forEach((group, at) => Object.assign(group, { groupName: group.optionId, count: at + 1, color: null }));
  Object.assign(ui, { _pageChoices: () => [], _highlyVariableAvailable: () => false });
  Object.assign(ui.dataLayer, { getAvailableVariables: () => [], getColoringCategoricalField: () => null, getExpressionMatrices: () => [] });
  const { groupsFor } = ui._getOptionsContext();
  const listed = (key, record) => groupsFor({ key }, { ...OPTIONS, ...record }).map(group => group.id);
  assert.deepEqual(listed('categoriesB', {}), ['b', 'c']);
  assert.deepEqual(listed('categoriesB', { categoriesA: { mode: 'all' } }), ['a', 'b', 'c']);
  assert.deepEqual(listed('categoriesA', {}), ['a', 'b', 'c']);
});

test('a field whose categories could not be read says so, once, until the field changes', () => {
  const ui = Object.create(DEAnalysisUI.prototype);
  const reads = [];
  const notices = [];
  let fail = null;
  Object.assign(ui, {
    // The dataset holds the field asked of.
    dataLayer: { state: { pointCount: 7 }, getVariableInfo: (type, key) => (type === 'categorical_obs' ? { key } : null) },
    _fields: new Map(),
    _fieldFailures: new Map(),
    _pendingFields: new Set(),
    _fieldReads: new Set(),
    _categoryReads: new Map(),
    _groups: ui._holdGroups(),
    _resolvedGroups: null,
    _laidOut: null,
    _isDestroyed: false,
    _notifications: { error: message => notices.push(message) },
    _refreshOptionsContext: () => {},
    _helperController: () => ({
      describeGroups: field => {
        reads.push(field);
        return new Promise((_, reject) => { fail = reject; });
      },
    }),
  });
  assert.equal(ui._getRunBlocker(OPTIONS), 'Reading the field…');
  fail(new Error('the read failed'));
  return new Promise(resolve => setTimeout(resolve, 0)).then(() => {
    for (let redraw = 0; redraw < 5; redraw++) {
      assert.match(ui._getRunBlocker(OPTIONS).asSet, /cluster.*the read failed/, 'the field, and why');
    }
    assert.deepEqual(reads, ['cluster'], 'read once, not on every redraw');
    assert.equal(notices.length, 1);
  });
});

test('one category against another: the form asks for what it lacks, refuses values that are no counts, and says the donors and the time before a run', () => {
  // Eight donors with 12 cells in each group of each category.
  const cells = Array.from({ length: 8 * 4 * 12 }, (_, cell) => ({ donor: Math.floor(cell / 48), group: Math.floor(cell / 12) % 2, type: Math.floor(cell / 24) % 2 }));
  const field = (name, categories, codeOf) => [name, { codes: Uint8Array.from(cells, codeOf), categories, groups: categories.map(optionId => ({ optionId })) }];
  const formOf = (donors, { counts = true } = {}) => {
    const ui = Object.create(DEAnalysisUI.prototype);
    Object.assign(ui, {
      _options: null,
      _fields: new Map([
        field('condition', ['stim', 'ctrl'], ({ group }) => group), field('cell type', ['X', 'Y'], ({ type }) => type),
        field('donor', Array.from({ length: 32 }, (_, donor) => `D${donor}`), donors),
      ]),
      _fieldFailures: new Map(), _resolvedGroups: null, _laidOut: null, _highlightRevision: 0,
      _contextNow: () => ({}), _covariateRefusal: () => null, _getTitle: () => 'Differential expression',
      dataLayer: {
        state: { pointCount: cells.length, varData: { fields: { length: 20_000 } } },
        getVariableInfo: (type, key) => ({ key }), geneCellsNow: () => null, matrixToRead: () => 'X', matrixHoldsCounts: () => counts,
        resolveExpressionMatrix: () => ({ matrix: 'X', read: null, label: 'Mapped (X)' }),
      },
    });
    return ui;
  };
  const asked = {
    ...OPTIONS, field: 'condition', categoriesA: { mode: 'subset', ids: ['stim'] }, categoriesB: { mode: 'subset', ids: ['ctrl'] }, matrix: 'auto', minCellsPerSample: 10,
    within: 'against', withinField: 'cell type', responseIn: 'X', lessThatIn: 'Y', adjustFor: null, paired: true, keepUnpaired: false, sampleTest: 'limma-trend', minChange: 0.5,
  };
  const ui = formOf(({ donor }) => donor);
  /** Why there is no run: of a choice still to be made, or of choices all made (`asSet`). */
  const saidOf = blocker => blocker?.asSet ?? blocker;
  const blocked = changes => saidOf(ui._getRunBlocker({ ...asked, replicates: 'donor', ...changes }));
  assert.match(blocked({ lessThatIn: '' }), /^Choose Response in and Less that in/);
  assert.match(blocked({ lessThatIn: 'X' }), /^Choose two categories\./);
  assert.match(blocked({ compare: 'any' }), /^Compare two groups or a number\./);
  assert.match(blocked({ withinField: 'condition' }), /^Within field must differ from Field/);
  assert.match(blocked({ replicates: '' }), /^Choose Replicates\./);
  assert.equal(blocked({}), null);
  assert.match(formOf(({ donor }) => donor, { counts: false })._getRunBlocker({ ...asked, replicates: 'donor' }).asSet, /^This needs raw counts\./);

  // Its test is that of counts, whatever the options of the others hold.
  const { question, test: by, paired, change } = ui._asked({ ...asked, replicates: 'donor' });
  assert.deepEqual([question, by, paired, change], ['responses', 'quasi-likelihood', false, 0]);
  const noticeOf = form => form._getRunNotice({ ...asked, replicates: 'donor' }).text;
  assert.match(noticeOf(ui), /^8 donors · up to \d+ (s|min)\. 8 donors, each compared with itself\. /);
  // With few donors more of the genes found are wrong than an adjusted p says: by the donors, up to as many as keep it.
  const doubted = [2, 3, 4, 5, 6].map(least => noticeOf(formOf(({ donor }) => (donor < least ? donor : 255))));
  assert.deepEqual(doubted.map(text => /^(\d) donors: 1 in (\d+) genes found may be wrong\. /.exec(text)?.slice(1).map(Number) ?? null), [[2, 3], [3, 5], [4, 12], [5, 12], null]);
  assert.match(doubted[4], /^6 donors · up to /);
  // Each sample a donor of its own: none is compared with itself.
  assert.match(noticeOf(formOf(({ donor, group, type }) => 4 * donor + 2 * group + type)), /^32 samples · up to .*each by itself/);
  // What an agent's card is judged by is of a test of counts alone.
  assert.equal(ui._countsFitMs({ ...asked, within: 'all' }), null);
  assert.ok(ui._countsFitMs({ ...asked, replicates: 'donor' }) > 0);
});
