/**
 * An analysis option whose choices are the highlight pages (Differential
 * expression's Group A and Group B) is named by the page's name in the
 * actions, as every action names pages: an agent that reads `pageA:
 * "restof__page_1"` is not refused "Group A has no choice "PreEndo Arx+"" for
 * the page's name and left to guess "page_2". The record keeps the id; the
 * set, the get and a person's recorded change speak names.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createActionCatalog } from '../assets/js/app/actions/catalog.js';
import { createActionDispatcher } from '../assets/js/app/actions/dispatcher.js';
import { ACTION_DEFINITIONS } from '../assets/js/app/actions/definitions/index.js';
import { installAnalysisActions } from '../assets/js/app/analysis/actions.js';
import { DE_OPTIONS } from '../assets/js/app/analysis/options/de-options.js';
import { optionParamSchema } from '../assets/js/app/actions/definitions/analysis.js';
import { DEAnalysisUI } from '../assets/js/app/analysis/ui/analysis-types/de-analysis-ui.js';
import { heldCells } from './helpers/held-cells.mjs';
import { runStages } from './helpers/run-form.mjs';

const PAGES = [{ id: 'page_1', name: 'Page 1' }, { id: 'page_2', name: 'PreEndo Arx+' }, { id: 'page_3', name: 'PreEndo Arx-' }];

function panel() {
  let options = { compare: 'pages', pageA: 'restof__page_1', pageB: 'restof__page_1', field: 'clusters' };
  const given = [];
  const ui = {
    isShown: () => true,
    describeRun: () => '"A" (20 cells) against "B" (30 cells)',
    describeResult: () => null,
    cellsWords: () => null,
    getOptions: () => ({ ...options }),
    // The real form's rule for these two (`DE_OPTIONS`' `when`).
    getOptionsNotRead: () => ['pageA', 'field'].filter(key => !DE_OPTIONS.isVisible(key, options, {})),
    getPlotOptions: () => [],
    withFeaturesNamed: async options => ({ options, said: [] }),
    readCategoriesNamed: async () => {},
    setOptions: next => { given.push(next); options = { ...options, ...next }; return Object.keys(next); },
    whenSettled: async () => {},
    pagesCompared: () => [],
    getLastResult: () => null,
    getResultProvenance: () => null,
    isRunning: () => false,
    ...runStages(() => {}),
  };
  let recorder = null;
  const comparisonModule = {
    dataLayer: { getPages: () => PAGES, getAvailableVariables: () => [] },
    getAnalysisWindowManager: () => ({ listWindows: () => [] }),
    getPanelUI: () => ui,
    readPanelUI: (_id, read) => read(ui),
    listPanelUIs: () => [],
    getOpenMode: () => 'differential',
    openMode() {},
    closeOpenMode() {},
    isUntouched: () => false,
    locateUI: () => ({ modeId: 'differential', where: 'panel' }),
    setChangeRecorder(fn) { recorder = fn; },
    setRunRequester() {},
    setFigureAdder() {},
    setComputedResults() {},
    setOpenDatasetDescriber() {},
    setHistoryReader() {},
  };
  const dispatcher = createActionDispatcher({ catalog: createActionCatalog(ACTION_DEFINITIONS) });
  const observed = [];
  // The person's changes the analyses report, as recorded.
  const actions = Object.create(dispatcher, {
    recordObserved: { value: async (type, params, _meta, outcome) => { observed.push({ type, params, ...(outcome === null ? {} : { outcome }) }); return null; } },
  });
  const remove = installAnalysisActions({ actions, comparisonModule, dockable: { place() {} }, section: null, describeOpenDataset: () => null });
  return { actions, given, remove, observed, personChange: (detail, kind = 'set') => recorder(ui, kind, detail) };
}

test('Group A and Group B are given by page name, kept as the page\'s id, and read back by name', async () => {
  const { actions, given, remove } = panel();
  try {
    const read = await actions.dispatch('analysis.differential.get', {});
    assert.equal(read.outcome.options.pageA, 'Rest of Page 1');
    await actions.dispatch('analysis.differential.set', { options: { pageA: 'PreEndo Arx+', pageB: 'preendo arx-' } }, { origin: 'agent', agent: 'Claude' });
    assert.deepEqual(given.at(-1), { pageA: 'page_2', pageB: 'page_3' });
    const after = await actions.dispatch('analysis.differential.get', {});
    assert.deepEqual([after.outcome.options.pageA, after.outcome.options.pageB], ['PreEndo Arx+', 'PreEndo Arx-']);
    await assert.rejects(actions.dispatch('analysis.differential.set', { options: { pageA: 'page_2' } }), error => error.code === 'no-such-page'
      && ['page_2', 'Page 1', 'Rest of Page 1', 'PreEndo Arx+'].every(name => error.message.includes(`"${name}"`)));
  } finally {
    remove();
  }
});

test('a page that cells are kept to is named the same way, with which of its cells are asked for', async () => {
  const { actions, given, remove } = panel();
  try {
    for (const [asked, kept] of [['page:PreEndo Arx+', 'page:page_2'], ['all:page:PreEndo Arx-', 'all:page:page_3'], ['visible:page:PreEndo Arx+', 'visible:page:page_2'], ['visible', 'visible']]) {
      await actions.dispatch('analysis.differential.set', { options: { within: asked } }, { origin: 'agent', agent: 'Claude' });
      assert.deepEqual(given.at(-1), { within: kept });
      assert.equal((await actions.dispatch('analysis.differential.get', {})).outcome.options.within, asked);
    }
  } finally {
    remove();
  }
});

test('an option the others put out of use is said to be, as it is set and as it is read: its value is not what a run does', async () => {
  const { actions, remove } = panel();
  try {
    const set = options => actions.dispatch('analysis.differential.set', { options }, { origin: 'agent', agent: 'Claude' });
    assert.deepEqual((await actions.dispatch('analysis.differential.get', {})).outcome.not_read, ['field']);
    assert.deepEqual((await set({ field: 'cell_type' })).outcome, { changed: 'field', not_read: 'field' });
    // Read again with the option that asks for it; one not given now is not said.
    assert.deepEqual((await set({ compare: 'categories', field: 'clusters' })).outcome, { changed: 'compare, field' });
    assert.deepEqual((await actions.dispatch('analysis.differential.get', {})).outcome.not_read, ['pageA']);
  } finally {
    remove();
  }
});

test('a person\'s choice of Group A is recorded by the page\'s name', () => {
  const { observed, remove, personChange } = panel();
  try {
    personChange({ options: { pageA: 'page_3' } });
    assert.deepEqual(observed.at(-1), { type: 'analysis.differential.set', params: { in: 'panel', options: { pageA: 'PreEndo Arx-' } } });
  } finally {
    remove();
  }
});

test('a Run is recorded with what it ran on, which its sentence says', async () => {
  const { actions, remove } = panel();
  try {
    const params = { analysis: 'differential', in: 'panel' };
    const { outcome } = await actions.dispatch('analysis.run', params);
    assert.equal(outcome.ran, '"A" (20 cells) against "B" (30 cells)');
    const run = createActionCatalog(ACTION_DEFINITIONS).get('analysis.run');
    assert.equal(run.sentence(params, outcome), 'Ran Differential expression ("A" (20 cells) against "B" (30 cells))');
    assert.equal(run.describe(params, outcome), 'Ran Diff. expression', 'the history\'s row stays short');
  } finally {
    remove();
  }
});

test('the tool says a page option takes a page by its name', () => {
  const entry = DE_OPTIONS.entries.find(each => each.key === 'pageA');
  assert.equal(entry.pages, true);
  assert.deepEqual(optionParamSchema(entry), { type: 'string', description: 'Group A: a highlight page by its name, or "Rest of <page>"' });
});

test('with fewer than two pages holding cells the form opens on Categories, and Pages says the way out', () => {
  const compare = DE_OPTIONS.entries.find(each => each.key === 'compare');
  // Nothing highlighted: Page 1 holds no cell, its rest every cell.
  const ui = Object.create(DEAnalysisUI.prototype);
  ui.dataLayer = {
    getPages: () => [{ id: 'page_1', name: 'Page 1', highlightedGroups: [] }],
    getCellCountForPageId: id => (id === 'restof__page_1' ? 3696 : 0),
  };
  const pages = ui._pageChoices();
  assert.deepEqual(pages.map(page => page.name), ['Rest of Page 1']);
  assert.equal(compare.default({ pages }), 'categories');
  // Run says the way out: highlight cells, or the other choice of Compare.
  const { reason } = ui._resolveGroupsNow({ compare: 'pages', pageA: 'restof__page_1', pageB: 'restof__page_1', within: 'all' }, heldCells(3696));
  assert.ok(reason.includes(compare.choices.find(choice => choice.value === 'categories').label), reason);

  // The page that holds no cell is no choice, which is said with the pages' names: their ids are the record's alone.
  ui._getOptionsContext = () => ({ pages });
  const context = ui._contextNow();
  assert.deepEqual(DE_OPTIONS.validate({ ...DE_OPTIONS.defaults(context), compare: 'pages', pageA: 'page_1' }, context, ['pageA']).errors,
    ['Group A has no choice "Page 1"; its choices are "Rest of Page 1"']);
  // So is a page that names the cells of another option.
  const [within] = DE_OPTIONS.validate({ ...DE_OPTIONS.defaults(context), within: 'page:page_1' }, context, ['within']).errors;
  assert.ok(within.includes('"page:Page 1"') && within.includes('"page:Rest of Page 1"') && !within.includes('page_1'), within);

  // A highlight makes a second page: the form opens on Pages.
  ui.dataLayer.getCellCountForPageId = id => (id === 'restof__page_1' ? 3354 : 342);
  assert.equal(compare.default({ pages: ui._pageChoices() }), 'pages');
});

test('Group A and Group B follow the pages until a person or a run took them; a page that is gone leaves its group to be chosen', () => {
  const cells = new Map([['page_1', 0]]);
  const ui = new DEAnalysisUI({
    comparisonModule: {},
    dataLayer: {
      state: null,
      getPages: () => [...cells.keys()].map(id => ({ id, name: id })),
      getCellCountForPageId: id => (id.startsWith('restof__') ? 100 - cells.get(id.slice('restof__'.length)) : cells.get(id)),
    },
  });
  // No form is mounted in Node: drawing it follows the pages first.
  Object.assign(ui, { _renderControls: () => ui._followPages(), _updateStale() {}, _contextNow: () => ({ pages: ui._pageChoices() }) });
  const held = () => { const { pageA, pageB } = ui.exportSettings().options; return [pageA, pageB]; };
  const highlight = (page, count) => {
    if (count === null) cells.delete(page);
    else cells.set(page, count);
    ui._refreshOptionsContext();
    return [ui._options.pageA, ui._options.pageB];
  };
  // Opened with nothing highlighted: only the empty page's rest can be compared.
  ui._requireOptions();
  assert.deepEqual([ui._options.pageA, ui._options.pageB], ['restof__page_1', 'restof__page_1']);
  assert.deepEqual(highlight('page_1', 10), ['page_1', 'restof__page_1'], 'the page and the rest of it');
  assert.deepEqual(highlight('page_2', 20), ['page_2', 'page_1'], 'two pages: the second over the first, the reference');
  assert.deepEqual(held(), [null, null], 'the settings hold no choice, whatever the pages');
  // Put back as they were held, they follow on: an undone highlight leaves no choice behind.
  const following = ui.exportSettings();
  assert.deepEqual(highlight('page_2', null), ['page_1', 'restof__page_1']);
  ui.importSettings(following);
  assert.deepEqual(highlight('page_2', 20), ['page_2', 'page_1']);

  // A run answered with them: a third page changes neither, nor does the first one going move them on.
  ui._holdWhatRan();
  assert.deepEqual(held(), ['page_2', 'page_1']);
  assert.deepEqual(highlight('page_3', 5), ['page_2', 'page_1']);
  assert.deepEqual(highlight('page_1', null), ['page_2', ''], 'no other page takes its place');
  assert.equal(ui._resolveGroupsNow({ ...ui._options, compare: 'pages', within: 'all' }, heldCells(100)).reason, 'Choose two pages');
  const pageB = DE_OPTIONS.entry('pageB');
  assert.deepEqual(pageB.choices(ui._contextNow(), ui._options)[0], { value: '', label: 'Choose…' });
  assert.ok(pageB.choices(ui._contextNow(), { ...ui._options, pageB: 'page_3' }).every(({ value }) => value !== ''), 'offered only while nothing is chosen');
  assert.deepEqual(highlight('page_4', 5), ['page_2', ''], 'and it waits for the person');

  // Chosen before any run: kept too, the other one following on, but never to the page chosen.
  ui.importSettings(following);
  assert.deepEqual(highlight('page_0', 5), ['page_3', 'page_2']);
  ui.setOptions({ pageB: 'page_3' });
  assert.deepEqual(held(), [null, 'page_3']);
  assert.deepEqual(highlight('page_1', null), ['page_2', 'page_3']);
});

test('the rest that is one category is called by its name', () => {
  const ui = Object.create(DEAnalysisUI.prototype);
  ui.dataLayer = { state: { pointCount: 6 }, getPages: () => [] };
  const field = (...names) => {
    const codes = Uint8Array.from({ length: 6 }, (_, cell) => cell % names.length);
    return { codes, categories: names, groups: names.map(name => ({ optionId: name, groupName: name })) };
  };
  const names = described => {
    ui._fieldNamed = () => described;
    const { groups } = ui._resolveGroupsNow(ui._optionsTaken({
      compare: 'categories', field: 'disease', within: 'all',
      categoriesA: { mode: 'subset', ids: ['disease'] }, categoriesB: { mode: 'all' },
    }), heldCells(6));
    return groups.map(({ name }) => name);
  };
  assert.deepEqual(names(field('disease', 'control')), ['disease', 'control']);
  assert.deepEqual(names(field('disease', 'control', 'unknown')), ['disease', 'rest']);
});
