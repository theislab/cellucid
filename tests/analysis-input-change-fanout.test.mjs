/**
 * What an analysis reads changes outside it in two ways: highlights (its
 * pages) and filters (its "Visible cells"). Every built analysis hears both:
 * - the shown mode at once; a mode not shown records the change and catches
 *   up when shown (a mode that did not hear them would keep a result never
 *   marked stale, its groups cached against the old highlights);
 * - a filter change reads the groups again for an analysis scoped to
 *   "Visible cells" only, and marks no result stale: it keeps the cells it
 *   ran on, and is said to be of others once the view shows others.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { AnalysisUIManager } from '../assets/js/app/analysis/ui/analysis-ui-manager.js';
import { BaseAnalysisUI } from '../assets/js/app/analysis/ui/base-analysis-ui.js';
import { createCellIdentity } from '../assets/js/data/cell-identity.js';
import { DEAnalysisUI } from '../assets/js/app/analysis/ui/analysis-types/de-analysis-ui.js';

function managerWith(uis, active) {
  const manager = Object.create(AnalysisUIManager.prototype);
  manager._uis = new Map(Object.entries(uis).map(([id, ui]) => [id, { ui, initialized: true }]));
  manager._activeMode = active;
  manager._currentPages = [];
  // The highlight pages, as the manager asks which of them an analysis can still be given.
  manager.dataLayer = { getPages: () => [], getCellCountForPageId: () => 0 };
  return manager;
}

function recorder() {
  const calls = [];
  return {
    calls,
    onHighlightChanged: () => calls.push('highlight'),
    onCellVisibilityChanged: () => calls.push('cell-visibility'),
    noteHiddenChange: kind => calls.push(`hidden:${kind}`),
  };
}

test('the shown mode is brought up to date; every other built mode records the change', () => {
  const shown = recorder();
  const hidden = recorder();
  const manager = managerWith({ de: shown, markers: hidden, unbuilt: null }, 'de');
  manager.onHighlightChanged();
  manager.onCellVisibilityChanged();
  assert.deepEqual(shown.calls, ['highlight', 'cell-visibility']);
  assert.deepEqual(hidden.calls, ['hidden:highlight', 'hidden:cell-visibility']);
});

test('the shown analysis lets go of a page of its own that a cleared highlight emptied', () => {
  // Every page with cells is compared until some are chosen; a person chose page_2 alone.
  for (const chosen of [null, ['page_2']]) {
    const cells = { page_1: 3, page_2: 481 };
    const dataLayer = {
      getPages: () => Object.keys(cells).map(id => ({ id, name: id })),
      getCellCountForPageId: id => cells[id] ?? 0,
    };
    const shown = Object.create(BaseAnalysisUI.prototype);
    const drawn = [];
    let offered = null;
    Object.assign(shown, {
      dataLayer, _chosenPages: chosen, _highlightGate: null, offersPages: () => true,
      _currentConfig: { dataSource: { type: 'gene_expression', variable: 'Gcg' }, plotType: 'violinplot', plotOptions: {} },
      _pageSelector: { getSelectedPages: () => offered, updateCounts() {} },
      _renderControls: () => { offered = shown.getSelectedPages(); drawn.push(offered); }, _scheduleUpdate: () => {},
    });
    offered = shown.getSelectedPages();
    const manager = managerWith({ detailed: shown }, 'detailed');
    manager.dataLayer = dataLayer;
    manager.onHighlightChanged();
    assert.deepEqual([shown.exportSettings().selectedPages, drawn], [chosen, []], 'a page with cells stays, and nothing is drawn again');
    cells.page_2 = 0;
    manager.onHighlightChanged();
    // The history and a session write the analyses down: with an emptied page they could not.
    assert.equal(shown.exportSettings().selectedPages, null, 'with its last page the choice goes, and the default stands again');
    assert.deepEqual(drawn, [shown.getSelectedPages()]);
    assert.equal(drawn[0].includes('page_2'), false);
  }
});

async function deUi(options) {
  const ui = Object.create(DEAnalysisUI.prototype);
  let refreshes = 0;
  // One highlight page: a change of its cells is a change of input for a result that compares it.
  const page = { id: 'page_1', name: 'Page 1', highlightedGroups: [{ id: 'g1', enabled: true, cellIndices: Uint32Array.of(0, 1) }] };
  const state = {
    categoryTransparency: Uint8Array.from([1, 1, 0, 1, 1, 1, 0, 1, 1]),
    _transparencyEpoch: 1,
    pointCount: 9,
    cellIdentity: createCellIdentity({ nObs: 9 }),
    getFilteredCount: () => ({ shown: state.categoryTransparency.reduce((sum, shown) => sum + shown, 0), total: 9 }),
    getHighlightPages: () => [page],
    getHighlightedCellCountForPage: () => page.highlightedGroups[0].cellIndices.length,
  };
  Object.assign(ui, {
    dataLayer: { state, matrixHoldsCounts: () => true, matrixToRead: () => 'mapped' },
    _options: options,
    _lastResult: {},
    _chosenPages: ['page_1'],
    _highlightRevision: 0,
    _seenVisibleRevision: null,
    _cellsTakenSeen: options.within,
    _missedInputChange: false,
    _publishedStale: false,
    _cellsSeen: state.cellIdentity,
    _refreshOptionsContext: () => { refreshes += 1; },
    _updateStale: () => {},
    _updatePageSelectorCounts: () => {},
  });
  ui._resultInputs = { options, provenance: await ui._currentProvenance(options, null) };
  ui._seenVisibleRevision = ui._visibleCellsRevision();
  return { ui, state, page, refreshes: () => refreshes };
}

const DE_OPTIONS = Object.freeze({
  compare: 'categories', field: 'cluster', pageA: '', pageB: '',
  categoriesA: { mode: 'some', ids: ['a'] }, categoriesB: { mode: 'some', ids: ['b'] },
  within: 'all', withinField: '', withinCategories: { mode: 'all', ids: [] },
});

/** A visibility pass: the transparency written again, `changed` cells flipped. */
function visibilityPass(state, changed = []) {
  state.categoryTransparency = Uint8Array.from(state.categoryTransparency);
  for (const cell of changed) state.categoryTransparency[cell] ^= 1;
  state._transparencyEpoch += 1;
}

/** Whether the shown result is stale. */
async function isStale(ui) {
  return (await ui.getStanding()).reasons.length > 0;
}

test('a change of the visible cells makes no result stale; one of them, or of every cell with the form on Automatic, is said to be of other cells until they are shown again', async () => {
  const visible = await deUi({ ...DE_OPTIONS, within: 'visible' });
  // A recolor runs a visibility pass that shows the same cells.
  visibilityPass(visible.state);
  visible.ui.onCellVisibilityChanged();
  assert.equal(await isStale(visible.ui), false);
  assert.equal(visible.refreshes(), 0, 'the groups are not read again');
  assert.equal(visible.ui.otherCells(), null);
  // A filter hides a cell.
  visibilityPass(visible.state, [4]);
  visible.ui.onCellVisibilityChanged();
  assert.equal(await isStale(visible.ui), false);
  assert.equal(visible.refreshes(), 1, 'the groups are read again');
  assert.equal(visible.ui.otherCells().sentence, 'It is of the 7 of 9 cells the view showed when it ran; the view shows 6 now.');
  // Another cell in its place: as many, and not the same ones.
  visibilityPass(visible.state, [2]);
  assert.equal(visible.ui.otherCells().sentence, 'It is of the 7 of 9 cells the view showed when it ran; the view shows as many now, not the same ones.');
  visibilityPass(visible.state, [2, 4]);
  assert.equal(visible.ui.otherCells(), null, 'shown as they were');

  const all = await deUi({ ...DE_OPTIONS });
  visibilityPass(all.state, [4]);
  all.ui.onCellVisibilityChanged();
  assert.equal(await isStale(all.ui), false);
  assert.equal(all.refreshes(), 0);
  assert.equal(all.ui.otherCells(), null, 'every cell was asked for by name');
  all.ui._options = { ...DE_OPTIONS, within: 'auto' };
  assert.equal(all.ui.otherCells().sentence, 'It is of every open cell; the view shows 6 now.');
});

test('a mode not shown catches up when shown, and its result is stale meanwhile', async () => {
  const { ui, page, refreshes } = await deUi({ ...DE_OPTIONS, compare: 'pages', pageA: 'page_1', pageB: 'restof__page_1' });
  const categories = await deUi({ ...DE_OPTIONS });
  // A highlight change that leaves the result's page as it was is no change of its input.
  ui.noteHiddenChange('highlight');
  assert.equal(await isStale(ui), false);
  // Its page's cells change.
  for (const changed of [page, categories.page]) changed.highlightedGroups = [{ id: 'g1', enabled: true, cellIndices: Uint32Array.of(0, 1, 2) }];
  ui.noteHiddenChange('highlight');
  assert.deepEqual(await ui.getChanges(), ['The cells of Page 1 changed since this result.', 'The cells of Rest of Page 1 changed since this result.']);
  // A result of a field's categories reads no page, whichever are chosen in the panel.
  categories.ui.noteHiddenChange('highlight');
  assert.equal(await isStale(categories.ui), false);
  assert.equal(refreshes(), 0, 'nothing is redrawn while hidden');
  ui.onShown();
  ui.onShown();
  assert.equal(refreshes(), 1);
});
