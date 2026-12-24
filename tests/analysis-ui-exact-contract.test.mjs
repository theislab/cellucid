import assert from 'node:assert/strict';
import { defineOptions } from '../assets/js/app/analysis/options/option-schema.js';
import test from 'node:test';

import { AnalysisUIManager } from '../assets/js/app/analysis/ui/analysis-ui-manager.js';
import { AnalysisWindowManager } from '../assets/js/app/analysis/ui/analysis-window-manager.js';
import { BaseAnalysisUI } from '../assets/js/app/analysis/ui/base-analysis-ui.js';
import { PlotRegistry } from '../assets/js/app/analysis/shared/plot-registry-utils.js';
import { runRefusal } from '../assets/js/app/analysis/shared/run-refusals.js';
import { PageSelectorComponent } from '../assets/js/app/analysis/ui/shared/page-selector.js';
import {
  setDockableAccordions,
} from '../assets/js/app/dockable-accordions-registry.js';
import scatterPlotDefinition from '../assets/js/app/analysis/plots/types/scatterplot.js';
import volcanoPlotDefinition from '../assets/js/app/analysis/plots/types/volcanoplot.js';
import { CorrelationAnalysisUI } from '../assets/js/app/analysis/ui/analysis-types/correlation-analysis-ui.js';
import { createPlotRoom } from '../assets/js/app/analysis/ui/components/plot-room.js';
import { FormBasedAnalysisUI } from '../assets/js/app/analysis/ui/analysis-types/base/form-based-analysis.js';
import { GeneSignatureUI } from '../assets/js/app/analysis/ui/analysis-types/gene-signature-ui.js';
import { GenesPanelUI } from '../assets/js/app/analysis/ui/analysis-types/genes-panel-ui.js';
import { DEAnalysisUI } from '../assets/js/app/analysis/ui/analysis-types/de-analysis-ui.js';
import { createRequestIdTracker } from '../assets/js/app/jobs/cancellable-job.js';
import { MultiVariableAnalysis } from '../assets/js/app/analysis/stats/multi-variable-analysis.js';
import { createAnalysisDomain } from '../assets/js/app/state/domains/analysis.js';
import { ComparisonModule } from '../assets/js/app/analysis/comparison-module.js';
import { toCSVCell } from '../assets/js/app/analysis/operations/csv-export.js';
import { noticeCards } from './helpers/recorded-notices.mjs';
import { heldCells, pagesCompared } from './helpers/held-cells.mjs';
import { slotOf } from './helpers/plot-figures.mjs';

function deferred() {
  let reject;
  let resolve;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    reject = rejectPromise;
    resolve = resolvePromise;
  });
  return { promise, reject, resolve };
}

function instrumentRejectionObservers(task) {
  let count = 0;
  const originalThen = task.then.bind(task);
  const originalCatch = task.catch.bind(task);
  task.then = (onFulfilled, onRejected) => {
    if (typeof onRejected === 'function') count++;
    return originalThen(onFulfilled, onRejected);
  };
  task.catch = onRejected => {
    if (typeof onRejected === 'function') count++;
    return originalCatch(onRejected);
  };
  return () => count;
}

function baseSettingsHarness() {
  const ui = Object.create(BaseAnalysisUI.prototype);
  ui.dataLayer = {
    getPages() {
      return [{ id: 'page-a', name: 'Page A' }];
    },
    getCellCountForPageId() {
      return 1;
    },
  };
  ui._pageSelector = null;
  ui.offersPages = () => true;
  ui._chosenPages = ['page-a'];
  ui._currentConfig = {
    dataSource: {
      type: 'continuous_obs',
      variable: 'score',
    },
    plotType: 'boxplot',
    plotOptions: {},
  };
  ui._renderControls = () => {};
  ui._scheduleUpdate = () => {};
  return ui;
}

test('BaseAnalysisUI settings are exact, cloneable, and internally consistent', () => {
  const ui = baseSettingsHarness();
  ui._currentConfig.plotOptions.formatter = () => 'not cloneable';

  assert.throws(
    () => ui.exportSettings(),
    { name: 'DataCloneError' },
    'uncloneable settings must not be serialized through a lossy alternate format',
  );

  delete ui._currentConfig.plotOptions.formatter;
  const originalConfig = structuredClone(ui._currentConfig);

  assert.throws(
    () => ui.importSettings({ selectedPages: ['page-b'], config: structuredClone(ui._currentConfig) }),
    { code: 'analysis-page-missing' },
  );
  assert.deepEqual(ui.chosenPages(), ['page-a']);
  assert.deepEqual(ui._currentConfig, originalConfig);

  assert.throws(
    () => ui.importSettings(null),
    { code: 'record-type' },
  );
});

test('FormBasedAnalysisUI imports one complete exact settings schema', () => {
  const ui = Object.create(FormBasedAnalysisUI.prototype);
  ui._getTitle = () => 'Form';
  ui._getOptionsSchema = () => defineOptions({
    id: 'exact',
    groups: [],
    options: [{ key: 'size', kind: 'number', label: 'Size', tip: 'analysis-signature', group: 'essentials', default: 1 }],
  });
  ui._getOptionsContext = () => ({});
  ui.dataLayer = { getPages: () => [{ id: 'page-a' }], getCellCountForPageId: () => 3 };
  ui._choosePages = () => {
    throw new Error('invalid settings must be rejected before mutation');
  };
  const view = {};

  assert.throws(() => ui.importSettings(null), { code: 'record-type' });
  assert.throws(
    () => ui.importSettings({ options: { size: 1 }, view, formControls: {} }),
    { code: 'record-keys' },
  );
  assert.throws(
    () => ui.importSettings({ options: { size: 1 } }),
    { code: 'record-keys' },
  );
  assert.throws(
    () => ui.importSettings({ selectedPages: ['page-a'], options: { size: 1 }, view }),
    { code: 'record-keys' },
    'an analysis that compares no pages holds none',
  );
  assert.throws(
    () => ui.importSettings({ options: { size: 1, batchSize: 100 }, view }),
    { code: 'options-refused' },
    'an option this version does not have is refused, never ignored',
  );
  assert.throws(
    () => ui.importSettings({ options: { size: 'big' }, view }),
    { code: 'options-refused' },
  );
});

test('what a result shows cannot be chosen before there is one: one refusal, whichever analysis and part of its view', () => {
  for (const [prototype, view] of [
    [GeneSignatureUI.prototype, { set: 'B' }],
    [GenesPanelUI.prototype, { group: 'NK cell' }],
    [DEAnalysisUI.prototype, { plot: [{ option: 'labelTopN', value: 5 }] }],
  ]) {
    const ui = Object.create(prototype);
    ui._lastResult = null;
    assert.throws(() => ui.prepareView(view), { code: 'analysis-no-result' }, JSON.stringify(view));
  }
});

test('PageSelectorComponent shows a choice and tells a person\'s own: pages, or null for the active one; the rest of a page has that page\'s color', async () => {
  await withFakeDOM(() => {
    const told = [];
    const colors = { 'page-a': '#112233', 'page-b': '#445566' };
    const dataLayer = {
      getPages: () => [{ id: 'page-a', name: 'Page A' }, { id: 'page-b', name: 'Page B' }],
      getActiveHighlightPageId: () => 'page-b',
      getPageColor: id => colors[id],
    };
    const made = options => new PageSelectorComponent({
      dataLayer, container: new FakeElement('div'), getCellCountForPageId: () => 3, onSelectionChange: pageIds => told.push(pageIds), ...options,
    });
    const following = made({ supportsDynamicMode: true });
    assert.equal(following.getChoice(), null);
    following._handlePageClick('page-a');
    following._handlePageClick('page-b');
    following._handlePageClick('page-a');
    following._handlePageClick('page-b');
    assert.deepEqual(told.splice(0), [['page-a'], ['page-a', 'page-b'], ['page-b'], null], 'the last page let go: it follows the active one again');
    following.showChoice(['page-a']);
    assert.deepEqual([following.getChoice(), told], [['page-a'], []], 'a choice made elsewhere is shown, and is no person\'s');
    following._followActivePage();
    assert.deepEqual([following.getChoice(), told.splice(0)], [null, [null]]);
    assert.throws(() => following.showChoice(['missing-page']), { code: 'page-selector-page-missing' });

    const container = new FakeElement('div');
    const comparing = made({ includeDerivedPages: true, initialSelection: ['page-a'], container });
    const pickers = [];
    const visit = element => {
      if (element.className === 'color-swatch-input') pickers.push(element.attributes.get('aria-label'));
      for (const child of element.children ?? []) visit(child);
    };
    visit(container);
    assert.deepEqual(pickers, ['Highlight color for Page A', 'Highlight color for Page B'], 'the color of a page is chosen on its own chip, by name');
    assert.throws(() => comparing.showChoice(null), { code: 'page-selector-no-dynamic' });
    comparing._handlePageClick('restof__page-a');
    assert.deepEqual(told, [['page-a', 'restof__page-a']]);
    const rest = comparing.getPageColors().get('restof__page-a');
    colors['page-a'] = '#ff8800';
    assert.equal(comparing.getPageColors().get('page-a'), '#ff8800');
    assert.notEqual(comparing.getPageColors().get('restof__page-a'), rest, 'a page recolored since recolors its rest');
  });
});

test('PageSelectorComponent disables zero-cell pages and defaults to a non-empty derived page', async () => {
  await withFakeDOM(() => {
    const container = new FakeElement('div');
    const selector = new PageSelectorComponent({
      dataLayer: {
        getPages() {
          return [{ id: 'page_1', name: 'Page 1' }];
        },
        getPageColor() {
          return '#336699';
        },
      },
      container,
      includeDerivedPages: true,
      getCellCountForPageId(pageId) {
        return pageId === 'page_1' ? 0 : 561_947;
      },
    });

    assert.deepEqual(
      selector.getSelectedPages(),
      ['restof__page_1'],
      'fresh analysis must select the non-empty Rest page when every base page is empty',
    );

    const tabs = [];
    const visit = element => {
      if (element.dataset?.pageId) tabs.push(element);
      for (const child of element.children ?? []) visit(child);
    };
    visit(container);
    const emptyTab = tabs.find(tab => tab.dataset.pageId === 'page_1');
    const restTab = tabs.find(tab => tab.dataset.pageId === 'restof__page_1');
    // Availability and selection are carried by ARIA, which the shared chip
    // style reads: no parallel class records them.
    assert.equal(emptyTab.attributes.get('aria-disabled'), 'true');
    assert.equal(emptyTab.attributes.get('aria-pressed'), 'false');
    assert.equal(restTab.attributes.get('aria-pressed'), 'true');

    assert.throws(
      () => selector.showChoice(['page_1']),
      { code: 'page-selector-page-empty' },
    );
  });
});

test('DE never offers a zero-cell page as a group', () => {
  const ui = Object.create(DEAnalysisUI.prototype);
  ui.dataLayer = {
    getPages: () => [{ id: 'page_1', name: 'Page 1' }],
    getCellCountForPageId: pageId => (pageId === 'page_1' ? 0 : 561_947),
  };
  // Page 1 holds no cell: only the rest of it can be compared.
  assert.deepEqual(ui._pageChoices().map(page => page.id), ['restof__page_1']);
});

test('AnalysisUIManager accepts only factories that return a fully initialized UI', () => {
  const container = {
    classList: { add() {} },
    setAttribute() {},
    remove() {},
  };
  let initCalls = 0;
  const manager = new AnalysisUIManager({
    containerMap: { exact: container },
    dataLayer: {},
    comparisonModule: { multiVariableAnalysis: {} },
  });
  manager.register({
    id: 'exact',
    name: 'Exact',
    factory() {
      return {
        _container: null,
        init(receivedContainer) {
          initCalls += 1;
          this._container = receivedContainer;
        },
      };
    },
  });
  manager.initContainers();

  assert.throws(
    () => manager.getUI('exact'),
    { code: 'analysis-factory-ui' },
  );
  assert.equal(initCalls, 0, 'the manager must not probe or repair factory initialization');
});

/** The panel with analyses that compare pages: Detailed, whose pages the others share, and two others. */
function panelOfPages(counts) {
  const drawn = [];
  const dataLayer = { getPages: () => Object.keys(counts).map(id => ({ id, name: id })), getCellCountForPageId: id => counts[id] ?? 9 };
  const containerOf = () => ({ innerHTML: '', classList: { add() {}, remove() {} }, setAttribute() {}, remove() {} });
  const ids = ['detailed', 'form', 'other'];
  const manager = new AnalysisUIManager({ containerMap: Object.fromEntries(ids.map(id => [id, containerOf()])), dataLayer, comparisonModule: { multiVariableAnalysis: {} } });
  for (const id of ids) {
    manager.register({
      id, name: id,
      factory({ container, sharedPages }) {
        const ui = Object.create(BaseAnalysisUI.prototype);
        Object.assign(ui, {
          dataLayer, _chosenPages: null, _sharedPages: sharedPages, _openedWith: null,
          _currentConfig: { dataSource: { type: '', variable: '' }, plotType: '', plotOptions: {} },
          offersPages: () => true,
          _renderControls() {
            const shown = this.getSelectedPages();
            this._pageSelector = { getSelectedPages: () => shown };
            drawn.push(id);
          },
          _scheduleUpdate() {},
          onHighlightChanged() {},
          noteHiddenChange() {},
          getFolds() { return this._folds ?? null; },
          setFolds(folds) { this._folds = folds; },
          async destroy() { drawn.push(`${id} unmade`); },
        });
        ui._standIn(container);
        return ui;
      },
    });
  }
  manager.initContainers();
  const compared = () => Object.fromEntries(ids.map(id => [id, manager.getUI(id).getSelectedPages()]));
  const held = () => Object.fromEntries(ids.map(id => [id, manager.getUI(id).exportSettings().selectedPages]));
  return { manager, drawn, compared, held };
}

test('the pages an analysis compares are those chosen in it, else those chosen in Detailed, else every page with cells; its settings hold the choice alone', () => {
  const counts = { page_1: 3, page_2: 0 };
  const { manager, drawn, compared, held } = panelOfPages(counts);
  const none = { detailed: null, form: null, other: null };
  const all = pages => ({ detailed: pages, form: pages, other: pages });
  manager.switchToMode('form');
  assert.deepEqual([compared(), held()], [all(['page_1']), none]);

  // The pages that come and go are compared, and are nothing of any settings; the shown one is drawn again where it compares others.
  drawn.length = 0;
  counts.page_2 = 4;
  manager.onHighlightChanged();
  assert.deepEqual([compared(), held(), drawn.splice(0)], [all(['page_1', 'page_2']), none, ['form']]);
  counts.page_2 = 5;
  manager.onHighlightChanged();
  assert.deepEqual(drawn.splice(0), [], 'other cells of the same pages');
  manager.onPagesChanged();
  assert.deepEqual(drawn.splice(0), ['form'], 'a page renamed or recolored is drawn so');
  Object.assign(counts, { page_1: 0, page_2: 0 });
  manager.onHighlightChanged();
  assert.deepEqual([compared(), held()], [all(['restof__page_1']), none], 'no page holds a cell: the rest of the first');
  Object.assign(counts, { page_1: 3, page_2: 5, page_3: 2 });
  manager.onPagesChanged();
  assert.deepEqual([compared(), held()], [all(['page_1', 'page_2', 'page_3']), none]);

  // Chosen in Detailed, the others compare them, and only Detailed holds them; one chosen in another is its own.
  manager.getUI('detailed').onPageSelectionChange(['page_1', 'page_3']);
  manager.getUI('other').onPageSelectionChange(['page_2', 'restof__page_3']);
  assert.deepEqual(compared(), { detailed: ['page_1', 'page_3'], form: ['page_1', 'page_3'], other: ['page_2', 'restof__page_3'] });
  assert.deepEqual(held(), { detailed: ['page_1', 'page_3'], form: null, other: ['page_2', 'restof__page_3'] });
  assert.deepEqual([manager.getUI('form').exportSettingsApart().selectedPages, manager.getUI('other').exportSettingsApart().selectedPages],
    [['page_1', 'page_3'], ['page_2', 'restof__page_3']], 'a copy in a window, which shares none, compares the same');
  // A page made since is in no choice made before it.
  counts.page_4 = 6;
  manager.onPagesChanged();
  assert.deepEqual(compared().form, ['page_1', 'page_3']);

  // A chosen page that lost its cells, or is gone, is chosen no more; with the last one there is no choice, never one of none.
  counts.page_3 = 0;
  manager.onHighlightChanged();
  assert.deepEqual(held(), { detailed: ['page_1'], form: null, other: ['page_2', 'restof__page_3'] });
  delete counts.page_1;
  delete counts.page_2;
  delete counts.page_3;
  manager.onPagesChanged();
  assert.deepEqual([compared(), held()], [all(['page_4']), none]);
  // None chosen on purpose stays none.
  manager.getUI('detailed').onPageSelectionChange([]);
  manager.onHighlightChanged();
  assert.deepEqual([compared(), held().detailed], [all([]), []]);
  assert.throws(() => manager.getUI('form').onPageSelectionChange(['page_1']), { code: 'analysis-page-missing' });
  counts.page_4 = 0;
  assert.throws(() => manager.getUI('form').onPageSelectionChange(['page_4']), { code: 'analysis-page-empty' });
});

test('an analysis only opened holds nothing chosen: what the data or the panel moves in it is no choice, a choice of a person is, and put back it is as it opens', async () => {
  const counts = { page_1: 3, page_2: 3, page_3: 3 };
  const { manager, drawn } = panelOfPages(counts);
  const ids = ['form', 'other', 'detailed'];

  // Looking at each: nothing chosen in any, whatever the pages do meanwhile.
  for (const id of ids) manager.switchToMode(id);
  assert.deepEqual(ids.map(id => manager.isAsOpened(id)), [true, true, true]);
  counts.page_4 = 3;
  manager.onPagesChanged();
  assert.deepEqual(ids.map(id => manager.isAsOpened(id)), [true, true, true], 'a page made is no choice');

  // Pages chosen in one stay its own when it is opened again, and Detailed's are no choice of those that share them.
  manager.switchToMode('form');
  manager.getUI('form').onPageSelectionChange(['page_2']);
  manager.switchToMode('detailed');
  drawn.length = 0;
  manager.getUI('detailed').onPageSelectionChange(['page_1']);
  assert.deepEqual(drawn, ['detailed'], 'one that is not shown draws nothing');
  assert.deepEqual(ids.map(id => manager.isAsOpened(id)), [false, true, false]);
  const held = structuredClone(manager.getUI('form').exportSettings());
  manager.switchToMode('form');
  assert.deepEqual(manager.getUI('form').exportSettings(), held, 'opened again, it is as it was left');
  // Its page removed, it compares the shared ones again.
  delete counts.page_2;
  manager.switchToMode('other');
  manager.onPagesChanged();
  assert.deepEqual(manager.getUI('form').getSelectedPages(), ['page_1']);

  // Opening its options is no choice, and they stay open when it is put back.
  const opened = { more: true, groups: [] };
  manager.getUI('other').setFolds(opened);
  assert.equal(manager.isAsOpened('other'), true);
  assert.deepEqual(manager.exportFolds(), { other: opened }, 'a form folded whole is left out');

  // Put back as it opens, shown or not; the one shown is drawn again in its place, and what Detailed shared goes with it.
  await manager.resetMode('detailed');
  assert.equal(manager.isInitialized('detailed'), false);
  assert.deepEqual(manager.getUI('other').getSelectedPages(), ['page_1', 'page_3', 'page_4']);
  manager.getUI('other').onPageSelectionChange(['page_3']);
  drawn.length = 0;
  await manager.resetMode('other');
  assert.deepEqual([manager.isInitialized('other'), manager.isAsOpened('other'), drawn.includes('other'), drawn.includes('other unmade')], [true, true, true, true]);
  assert.deepEqual(manager.getUI('other').getFolds(), opened);
  // The panels' layout puts them back, in a mode made since too.
  manager.applyFolds({ detailed: opened });
  assert.deepEqual([manager.getUI('other').getFolds(), manager.getUI('detailed').getFolds()], [null, opened]);
});

test('an analysis put back opens with what it had opened with, and as it opens here where that is no longer offered', async () => {
  let [colored, offered] = ['leiden', ['leiden', 'phase']];
  const container = { innerHTML: '', classList: { add() {}, remove() {} }, setAttribute() {}, remove() {} };
  const manager = new AnalysisUIManager({ containerMap: { genesPanel: container }, dataLayer: { getPages: () => [] }, comparisonModule: { multiVariableAnalysis: {} } });
  manager.register({
    id: 'genesPanel', name: 'Marker genes',
    factory({ container: place }) {
      const ui = Object.create(BaseAnalysisUI.prototype);
      Object.assign(ui, {
        options: { groupBy: colored, method: 'wilcox' }, result: null, _openedWith: null,
        _heldSettings() { return { options: this.options }; },
        exportResult() { return this.result; },
        setOptions(options) {
          if (!offered.includes(options.groupBy ?? this.options.groupBy)) throw Object.assign(new RangeError('no such field'), { code: 'option-value' });
          this.options = { ...this.options, ...options };
        },
        followPages() {},
        showPages() {},
        async destroy() {},
      });
      ui._standIn(place);
      return ui;
    },
  });
  manager.initContainers();
  const form = () => manager.getUI('genesPanel').options;

  form();
  colored = 'phase';
  assert.equal(manager.isUntouched('genesPanel'), true);
  manager.getUI('genesPanel').setOptions({ method: 't-test' });
  assert.equal(manager.isUntouched('genesPanel'), false);
  await manager.resetMode('genesPanel');
  assert.deepEqual([form(), manager.isUntouched('genesPanel')], [{ groupBy: 'leiden', method: 'wilcox' }, true]);

  // One that shows a result is not untouched, whatever its options.
  manager.getUI('genesPanel').result = { kind: 'markers' };
  assert.equal(manager.isUntouched('genesPanel'), false);

  // Set to what a recorded step says it had opened with, it is as it opened.
  await manager.resetMode('genesPanel');
  manager.openAs('genesPanel', { groupBy: 'phase' });
  assert.deepEqual([form(), manager.isUntouched('genesPanel')], [{ groupBy: 'phase', method: 'wilcox' }, true]);
  assert.throws(() => manager.openAs('genesPanel', { groupBy: 'louvain' }), { code: 'option-value' });

  await manager.resetMode('genesPanel');
  offered = ['leiden'];
  colored = 'leiden';
  assert.deepEqual([form(), manager.isUntouched('genesPanel')], [{ groupBy: 'leiden', method: 'wilcox' }, true]);
});

test('a run its data refuse says so in its card alone; the console has a fault of the app\'s own', t => {
  const logged = t.mock.method(console, 'error', () => {});
  const ended = [];
  const ui = Object.create(BaseAnalysisUI.prototype);
  const job = { title: 'Samples', running: true, cancel() { ended.push('canceled'); }, fail(error) { ended.push(error.code ?? error.message); } };
  assert.equal(ui._failAnalysisJob(job, runRefusal('analysis-no-genes-to-test')), true);
  assert.equal(logged.mock.callCount(), 0);
  assert.equal(ui._failAnalysisJob(job, new TypeError('a fault')), true);
  assert.equal(logged.mock.callCount(), 1);
  assert.deepEqual(ended, ['analysis-no-genes-to-test', 'a fault']);
});

test('an analysis let go empties its container only while it stands there', async () => {
  // As each kind of analysis is made in its row: one that draws as its data comes, and one with a form.
  const drawn = Kind => class extends Kind {
    _render() { this._container.innerHTML = 'drawn'; }
  };
  for (const Kind of [BaseAnalysisUI, FormBasedAnalysisUI].map(drawn)) {
    const container = { innerHTML: '' };
    const made = () => {
      const ui = new Kind({ comparisonModule: {}, dataLayer: { getPages: () => [] } });
      if (ui instanceof FormBasedAnalysisUI) ui.init(container);
      else {
        ui._standIn(container);
        ui._render();
      }
      return ui;
    };
    const first = made();
    const second = made();
    await first.destroy();
    assert.equal(container.innerHTML, 'drawn', 'the analysis made in its place stands');
    await second.destroy();
    assert.equal(container.innerHTML, '');
  }
});

class FakeClassList {
  constructor() {
    this.values = new Set();
  }

  add(...values) {
    for (const value of values) this.values.add(value);
  }

  remove(...values) {
    for (const value of values) this.values.delete(value);
  }

  contains(value) {
    return this.values.has(value);
  }
}

class FakeStyle {
  constructor() {
    this.values = new Map();
  }

  setProperty(name, value) {
    this.values.set(name, String(value));
  }

  getPropertyValue(name) {
    return this.values.get(name) ?? '';
  }

  removeProperty(name) {
    this.values.delete(name);
  }
}

class FakeElement {
  constructor(tagName = 'div') {
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.className = '';
    this.classList = new FakeClassList();
    this.dataset = {};
    this.style = new FakeStyle();
    this.attributes = new Map();
    this.listeners = new Map();
    this.open = false;
    this.removed = false;
  }

  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  insertBefore(node, next) {
    this.appendChild(node);
    if (next !== null) this.children.splice(this.children.indexOf(next), 0, this.children.pop());
    return node;
  }

  append(...nodes) {
    for (const node of nodes) this.appendChild(node);
  }

  prepend(...nodes) {
    for (const node of nodes.reverse()) {
      node.parentNode = this;
      this.children.unshift(node);
    }
  }

  replaceChildren(...nodes) {
    this.children = [];
    this.append(...nodes);
  }

  get ownerDocument() {
    return globalThis.document;
  }

  get childElementCount() {
    return this.children.length;
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  addEventListener(type, listener) {
    if (typeof listener !== 'function') {
      throw new TypeError(`Event listener for "${type}" must be a function`);
    }
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  click() {
    const event = {
      preventDefault() {},
      stopPropagation() {},
      target: this,
      currentTarget: this,
    };
    for (const listener of this.listeners.get('click') ?? []) {
      listener.call(this, event);
    }
  }

  /** The first element inside of the class asked for (`.name`); null for any other selector. */
  querySelector(selector) {
    for (const child of this.children) {
      if (selector === `.${child.className}`) return child;
      const inside = child.querySelector?.(selector) ?? null;
      if (inside !== null) return inside;
    }
    return null;
  }

  querySelectorAll() {
    return [];
  }

  getBoundingClientRect() {
    return {
      left: 40,
      top: 50,
      right: 360,
      bottom: 290,
      width: 320,
      height: 240,
    };
  }

  contains(node) {
    if (node === null || node === undefined) return false;
    if (node === this) return true;
    return this.children.some(
      child => typeof child?.contains === 'function' && child.contains(node)
    );
  }

  remove() {
    this.removed = true;
    if (this.parentNode) {
      this.parentNode.children = this.parentNode.children.filter(child => child !== this);
      this.parentNode = null;
    }
  }
}

async function withFakeDOM(run) {
  const original = {
    document: globalThis.document,
    window: globalThis.window,
    HTMLElement: globalThis.HTMLElement,
    getComputedStyle: globalThis.getComputedStyle,
  };
  const body = new FakeElement('body');
  globalThis.HTMLElement = FakeElement;
  globalThis.window = {
    innerWidth: 1440,
    innerHeight: 900,
  };
  globalThis.getComputedStyle = element => ({
    getPropertyValue(name) {
      return element.style.getPropertyValue(name);
    },
  });
  globalThis.document = {
    body,
    createElement(tagName) {
      return new FakeElement(tagName);
    },
    createTextNode(text) {
      return { nodeType: 3, textContent: String(text) };
    },
    getElementById() {
      return null;
    },
  };

  try {
    return await run({ body });
  } finally {
    setDockableAccordions(null);
    for (const [name, value] of Object.entries(original)) {
      if (value === undefined) delete globalThis[name];
      else globalThis[name] = value;
    }
  }
}

test('Form plot-option events observe and drain work while direct callers retain the exact render task', { concurrency: false }, async () => {
  await withFakeDOM(async () => {
    const directRender = deferred();
    const eventRender = deferred();
    const rejectionObserverCount = instrumentRejectionObservers(
      eventRender.promise,
    );
    const ui = new FormBasedAnalysisUI({
      comparisonModule: {},
      dataLayer: {},
    });
    ui._lastResult = {
      data: {},
      options: { enabled: false },
      plotType: 'probe',
    };
    let rerenderCalls = 0;
    ui._rerenderAfterOptionChange = () => {
      rerenderCalls++;
      return rerenderCalls === 1
        ? directRender.promise
        : eventRender.promise;
    };

    const directTask = ui._handlePlotOptionChange('enabled', false);
    assert.equal(
      directTask,
      directRender.promise,
      'the callable owner must preserve its exact render task',
    );
    directRender.resolve();
    await directTask;

    const plotDefinition = {
      defaultOptions: { enabled: false },
      optionSchema: {
        enabled: {
          label: 'Enabled',
          type: 'checkbox',
        },
      },
    };
    const originalGet = PlotRegistry.get;
    const originalGetVisibleOptions = PlotRegistry.getVisibleOptions;
    PlotRegistry.get = () => plotDefinition;
    PlotRegistry.getVisibleOptions = () => plotDefinition.optionSchema;
    try {
      const optionsContainer = new FakeElement('div');
      ui._renderModalOptions(optionsContainer);
      // row > label.checkbox-inline > input: the option text labels the
      // checkbox it wraps.
      const checkbox = optionsContainer.children[0]?.children[0]?.children[0] ?? null;
      assert.equal(
        checkbox?.tagName,
        'INPUT',
        'the real options renderer must wire its checkbox',
      );
      checkbox.checked = true;
      for (const listener of checkbox.listeners.get('change') ?? []) {
        listener.call(checkbox, { target: checkbox });
      }
      await Promise.resolve();

      const observedBeforeDestroy = rejectionObserverCount() > 0;
      let destroySettled = false;
      const destroying = ui.destroy();
      void destroying.then(
        () => {
          destroySettled = true;
        },
        () => {
          destroySettled = true;
        },
      );
      for (let turn = 0; turn < 12; turn++) await Promise.resolve();
      const settledBeforeEventRender = destroySettled;

      eventRender.resolve();
      await destroying;

      assert.deepEqual({
        observedBeforeDestroy,
        rerenderCalls,
        settledBeforeEventRender,
      }, {
        observedBeforeDestroy: true,
        rerenderCalls: 2,
        settledBeforeEventRender: false,
      });
    } finally {
      PlotRegistry.get = originalGet;
      PlotRegistry.getVisibleOptions = originalGetVisibleOptions;
    }
  });
});

test('Form preview expand events observe failures and destruction drains the active modal-open task', { concurrency: false }, async () => {
  await withFakeDOM(async () => {
    const openTask = deferred();
    const rejectionObserverCount = instrumentRejectionObservers(
      openTask.promise,
    );
    const ui = new FormBasedAnalysisUI({
      comparisonModule: {},
      dataLayer: {},
    });
    ui._resultContainer = new FakeElement('div');
    let openCalls = 0;
    ui._openExpandedView = () => {
      openCalls++;
      return openTask.promise;
    };

    ui._previewHostFor('event-owner-preview');
    // The full-view control is a real button; the preview itself carries no
    // click listener.
    const expandButton = ui._renderPreviewExpandAction();
    expandButton.click();
    await Promise.resolve();

    const observedBeforeDestroy = rejectionObserverCount() > 0;
    let destroySettled = false;
    const destroying = ui.destroy();
    void destroying.then(
      () => {
        destroySettled = true;
      },
      () => {
        destroySettled = true;
      },
    );
    for (let turn = 0; turn < 12; turn++) await Promise.resolve();
    const settledBeforeOpenTask = destroySettled;

    openTask.resolve();
    await destroying;

    assert.deepEqual({
      observedBeforeDestroy,
      openCalls,
      settledBeforeOpenTask,
    }, {
      observedBeforeDestroy: true,
      openCalls: 1,
      settledBeforeOpenTask: false,
    });
  });
});

function createWindowManagerHarness() {
  const pages = [{ id: 'page-a', name: 'Page A' }];
  const comparisonModule = {
    dataLayer: {
      getPages() {
        return pages;
      },
      getCellCountForPageId() {
        return 1;
      },
    },
    multiVariableAnalysis: {},
  };
  const settings = {
    selectedPages: ['page-a'],
    config: {
      dataSource: {
        type: 'continuous_obs',
        variable: 'score',
      },
      plotType: 'boxplot',
      plotOptions: {},
    },
  };
  const originUi = {
    getFolds: () => null,
    setFolds() {},
    exportSettingsApart() {
      return structuredClone(settings);
    },
  };
  const uiManager = {
    getUI(modeId) {
      assert.equal(modeId, 'exact');
      return originUi;
    },
    getTypeInfo(modeId) {
      assert.equal(modeId, 'exact');
      return {
        id: 'exact',
        name: 'Exact',
        factory(options) {
          return {
            _container: options.container,
            importedSettings: null,
            importSettings(receivedSettings) {
              this.importedSettings = receivedSettings;
            },
            getFolds: () => null,
            setFolds() {},
            exportSettings() {
              return structuredClone(this.importedSettings);
            },
            exportResult() {
              return null;
            },
            async importResult() {},
            followPages() {},
            showPages() {},
            onHighlightChanged() {},
            destroy() {},
          };
        },
      };
    },
  };
  const sidebar = new FakeElement('aside');
  return {
    manager: new AnalysisWindowManager({
      comparisonModule,
      uiManager,
      sidebar,
    }),
    settings,
  };
}

test('AnalysisWindowManager requires the exact settings export API', async () => {
  await withFakeDOM(() => {
    const { manager } = createWindowManagerHarness();
    const details = new FakeElement('details');
    const frame = new FakeElement('div');
    frame.appendChild(details);
    manager._windows.set('window-a', {
      id: 'window-a',
      modeId: 'exact',
      details,
      frame,
      ui: {},
      headerTitle: 'Exact',
      floatConstraints: {
        minWidth: 180,
        maxWidth: 600,
        minHeight: 0,
        maxHeight: 800,
      },
    });

    assert.throws(
      () => manager.exportSessionWindows(),
      { code: 'analysis-window-export-settings' },
    );
  });
});

test('AnalysisWindowManager propagates dockable registration failure and rolls back', async () => {
  await withFakeDOM(() => {
    const injected = new Error('injected dockable registration failure');
    const floatingRoot = new FakeElement('div');
    let floatCalls = 0;
    setDockableAccordions({
      floatingRoot,
      register() {
        throw injected;
      },
      float() {
        floatCalls += 1;
      },
      place() {},
      unregister() {},
      panelFrame() {
        return null;
      },
    });
    const { manager } = createWindowManagerHarness();

    assert.throws(
      () => manager.copyFromEmbedded('exact'),
      error => error === injected,
    );
    assert.equal(floatCalls, 0);
    assert.equal(manager.getWindowCount(), 0);
    assert.equal(floatingRoot.children.length, 0);
  });
});

test('a window follows the pages before it hears of their cells, and is drawn again of the pages there are', () => {
  const heard = [];
  const manager = Object.create(AnalysisWindowManager.prototype);
  manager._windows = new Map([['analysis-window-1', {
    id: 'analysis-window-1',
    ui: {
      followPages: how => heard.push(['follow', how]),
      showPages: () => heard.push('show'),
      onHighlightChanged: () => heard.push('cells'),
    },
  }]]);
  manager.onHighlightChanged();
  assert.deepEqual(heard.splice(0), [['follow', { shown: true }], 'cells']);
  manager.onPagesChanged();
  assert.deepEqual(heard, [['follow', { shown: false }], 'show']);
});

test('the analysis domain restore is terminal on an invalid value and on window manager failures', async () => {
  const NOTHING_DOCKED = { modes: {} };
  function analysisOver(manager) {
    const refs = {
      comparisonModule: {
        exportSessionState: () => structuredClone(NOTHING_DOCKED),
        async importSessionState() {
          throw new Error('the docked panel is unchanged');
        },
      },
      analysisWindowManager: {
        exportSessionWindows: () => [],
        exportWindowPlaces: () => [],
        ...manager,
      },
    };
    return createAnalysisDomain({ analysis: () => refs, analysisArrived: async () => refs });
  }

  let closeCalls = 0;
  await assert.rejects(
    analysisOver({ closeAll() { closeCalls += 1; } }).restore({ docked: NOTHING_DOCKED }),
    { code: 'analyses-to-restore' },
  );
  await assert.rejects(
    analysisOver({ closeAll() { closeCalls += 1; } }).restore({ windows: [], sizes: null, docked: NOTHING_DOCKED }),
    { code: 'analyses-to-restore' },
    'the sizes remembered per analysis are the layout\'s now: a value holding them is refused, not migrated',
  );
  assert.equal(closeCalls, 0);

  const closeError = new Error('close failed');
  let restoreCalls = 0;
  await assert.rejects(
    analysisOver({
      closeAll() {
        throw closeError;
      },
      createFromSessionDescriptor() {
        restoreCalls += 1;
      },
    }).restore({ windows: [{}], docked: NOTHING_DOCKED }),
    error => error === closeError,
  );
  assert.equal(restoreCalls, 0);

  const restoreError = new Error('restore failed');
  restoreCalls = 0;
  await assert.rejects(
    analysisOver({
      closeAll() {},
      createFromSessionDescriptor() {
        restoreCalls += 1;
        throw restoreError;
      },
    }).restore({ windows: [{ modeId: 'first' }, { modeId: 'second' }], docked: NOTHING_DOCKED }),
    error => error === restoreError,
  );
  assert.equal(restoreCalls, 1, 'restore must stop at the first failed descriptor');
});

test('correlation UI awaits each selected variable readiness before one compute execution', async () => {
  const gates = new Map();
  const requestOrder = [];
  for (const key of ['age', 'n_genes']) {
    let resolve;
    const promise = new Promise(resolvePromise => {
      resolve = resolvePromise;
    });
    gates.set(key, { promise, resolve });
  }

  let computeCalls = 0;
  let computeRequestOrder = null;
  const ui = Object.create(CorrelationAnalysisUI.prototype);
  ui._chosenPages = ['page-a'];
  ui._isCurrentAnalysisRequest = () => true;
  ui._registerAnalysisInvalidationCleanup = () => {};
  ui._pageSelector = {
    getCustomColors() {
      return new Map();
    },
  };
  ui.dataLayer = {
    getPageCells: () => [{ pageId: 'page-a', pageName: 'Page A', cellIndices: Uint32Array.of(0, 1, 2) }],
    async getDataForPages(request) {
      requestOrder.push(request.variableKey);
      await gates.get(request.variableKey).promise;
      return [{
        pageId: 'page-a',
        pageName: 'Page A',
        values: [1, 2, 3],
        cellIndices: [0, 1, 2],
      }];
    },
  };
  ui.multiVariableAnalysis = {
    async correlationAnalysis({ pages }) {
      assert.deepEqual(pages.groups.map(page => [page.id, page.name, [...page.cellIndices]]), [['page-a', 'Page page-a', [0, 1, 2]]]);
      computeCalls += 1;
      computeRequestOrder = [...requestOrder];
      return [{
        pageId: 'page-a',
        pageName: 'Page A',
        xValues: [1, 2, 3],
        yValues: [2, 3, 4],
      }];
    },
  };

  const analysisPromise = ui._runAnalysisImpl({
    variableX: { type: 'continuous_obs', key: 'age' },
    variableY: { type: 'continuous_obs', key: 'n_genes' },
    cells: 'all',
    method: 'pearson',
    colorBy: '',
  }, 1, null, heldCells(3, { pages: { 'page-a': [0, 1, 2] } }));
  try {
    await Promise.resolve();
    assert.deepEqual(requestOrder, ['age']);
    assert.equal(computeCalls, 0);

    gates.get('age').resolve();
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(requestOrder, ['age', 'n_genes']);
    assert.equal(computeCalls, 0);

    gates.get('n_genes').resolve();
    const result = await analysisPromise;
    assert.equal(computeCalls, 1);
    assert.deepEqual(computeRequestOrder, ['age', 'n_genes']);
    assert.equal(result.data.length, 1);
  } finally {
    gates.get('age').resolve();
    gates.get('n_genes').resolve();
    await analysisPromise.catch(() => {});
  }
});

test('analysis previews invoke their required full-view modal owner', async () => {
  await withFakeDOM(async () => {
    const originalGet = PlotRegistry.get;
    const originalMergeOptions = PlotRegistry.mergeOptions;
    PlotRegistry.get = () => ({
      async render() {},
    });
    PlotRegistry.mergeOptions = (_plotType, options = {}) => (
      structuredClone(options)
    );
    const cases = [
      {
        label: 'Correlation',
        prototype: CorrelationAnalysisUI.prototype,
        result: { plotType: '__missing-correlation-preview-plot__' },
        clickClass: 'analysis-expand-btn',
        configure(ui) {
          ui._plotContainerIdBase = 'correlation-preview';
        },
      },
      {
        label: 'Gene Signature',
        prototype: GeneSignatureUI.prototype,
        result: { plotType: '__missing-signature-preview-plot__', raw: { sets: [], unscored: [], shared: [], groups: [], donors: null } },
        clickClass: 'analysis-expand-btn',
        configure(ui) {
          ui._instanceId = 'signature-preview';
        },
      },
      {
        label: 'Differential Expression',
        prototype: DEAnalysisUI.prototype,
        result: {
          plotType: '__missing-de-preview-plot__',
          full: { genes: [], table: { gene: new Int32Array(0) }, metadata: {}, summary: { question: 'groups', compared: null, within: null, number: null, groupAName: 'A', groupBName: 'B', groupASize: 3, groupBSize: 4, method: 'wilcox', genesTested: 5, lowN: [], minCells: 10, donors: null, replicates: null, foldChange: { mode: 'log1p', base: null, by: 'record' }, values: null } },
        },
        clickClass: 'analysis-expand-btn',
        configure(ui) {
          ui._plotContainerIdBase = 'de-preview';
          ui._opened = { group: null, comparison: null };
          ui._swap = null;
        },
      },
    ];

    try {
      for (const modalCase of cases) {
        let modalOpenCalls = 0;
        const ui = Object.create(modalCase.prototype);
        // A form whose controls are not drawn has no Run row.
        ui._runRow = null;
        ui._resultContainer = new FakeElement('div');
        ui._analysisRequestTracker = createRequestIdTracker();
        ui._activeAnalysisRequestId = null;
        ui._analysisInvalidationOwner = null;
        ui._isDestroyed = false;
        ui._isLoading = false;
        ui._notifications = noticeCards();
        ui._plotPanel = ui._createPlotPanel();
        ui._previewRoom = createPlotRoom();
        // The panel's slots draw a stand-in plot into their host.
        ui._plotPanel._slot = (host, candidateClassName) => ({
          async render() {
            const candidate = new FakeElement('div');
            candidate.className = candidateClassName;
            host.appendChild(candidate);
            return candidate;
          },
        });
        ui._openExpandedView = async () => {
          modalOpenCalls += 1;
        };
        modalCase.configure(ui);

        const requestId = ui._startAnalysisRequest();
        await ui._showResult(modalCase.result, requestId);
        ui._finishAnalysisRequest(requestId);

        let clickTarget = null;
        const visit = element => {
          if (
            element.className
              .split(/\s+/)
              .includes(modalCase.clickClass)
          ) {
            clickTarget = element;
          }
          for (const child of element.children ?? []) visit(child);
        };
        visit(ui._resultContainer);
        assert.ok(
          clickTarget,
          `${modalCase.label} must render its full-view control`,
        );
        clickTarget.click();
        assert.equal(
          modalOpenCalls,
          1,
          `${modalCase.label} full-view control must invoke the modal owner exactly once`,
        );
      }
    } finally {
      PlotRegistry.get = originalGet;
      PlotRegistry.mergeOptions = originalMergeOptions;
    }
  });
});

test('correlation computation rejects insufficient ready data instead of completing with an error sentinel', async () => {
  const analysis = Object.create(MultiVariableAnalysis.prototype);
  analysis.dataLayer = {
    async getDataForPages({ variableKey }) {
      return [{
        pageId: 'page-a',
        pageName: 'Page A',
        values: variableKey === 'age' ? [1, 2] : [3, 4],
        cellIndices: [0, 1],
      }];
    },
  };
  analysis._getComputeManager = async () => ({
    execute() {
      throw new Error('compute must not run for insufficient data');
    },
  });

  await assert.rejects(
    analysis.correlationAnalysis({
      varX: { type: 'continuous_obs', key: 'age' },
      varY: { type: 'continuous_obs', key: 'n_genes' },
      pages: pagesCompared('page-a'),
      method: 'pearson',
      colorBy: null,
    }),
    error => error.code === 'correlation-too-few-cells' && error.message.includes('Page A') && !error.message.includes('page-a'),
  );
});

test('2D correlation and volcano plots preselect the cross-browser SVG scatter renderer', async () => {
  const original = {
    document: globalThis.document,
    window: globalThis.window,
    MutationObserver: globalThis.MutationObserver,
  };
  const captured = [];
  globalThis.document = {
    body: {},
    head: {
      appendChild() {},
    },
    getElementById() {
      return null;
    },
    createElement(tagName) {
      if (tagName === 'canvas') {
        return {
          getContext(contextName) {
            // The statistics boxes measure their text (`plots/text-measure.js`).
            if (contextName === '2d') {
              return { font: '', measureText: text => ({ width: text.length * 6 }) };
            }
            assert.equal(contextName, 'webgl2');
            return {
              getExtension() {
                return null;
              },
            };
          },
        };
      }
      return {};
    },
  };
  globalThis.MutationObserver = class {
    observe() {}
  };
  globalThis.window = {
    Plotly: {
      async newPlot(_container, traces) {
        captured.push(...traces);
        return { data: traces };
      },
    },
  };

  try {
    const pointCount = 1_001;
    const xValues = Float32Array.from(
      { length: pointCount },
      (_, index) => index,
    );
    const yValues = Float32Array.from(
      { length: pointCount },
      (_, index) => index * 2,
    );
    const drawScatter = () => scatterPlotDefinition.render(
      [{
        pageId: 'page-a',
        pageName: 'Page A',
        xVariable: 'age',
        yVariable: 'n_genes',
        xLabel: 'age',
        yLabel: 'n_genes',
        xValues,
        yValues,
        r: 1,
        rSquared: 1,
        pValue: 0,
        slope: 2,
        intercept: 0,
      }],
      {
        showTrendline: true,
        showR2: true,
        showConfidenceInterval: true,
        pointSize: 5,
        pointOpacity: 0.6,
        showDensity: true,
        logScaleX: false,
        logScaleY: false,
        showGrid: true,
        legendPosition: 'right',
      },
      slotOf(720, 380),
      null,
    );
    await drawScatter();

    assert.ok(
      captured.some(trace => trace.type === 'contour'),
      'the density asked for is drawn',
    );
    const cartesianTraces = captured.filter(trace =>
      trace.mode === 'markers' || trace.mode === 'lines'
    );
    assert.ok(cartesianTraces.length > 0);
    assert.ok(
      cartesianTraces.every(trace => trace.type === 'scatter'),
      'markers, trend lines, and confidence bands must use one SVG trace type',
    );
    assert.equal(
      captured.some(trace => trace.type === 'scattergl'),
      false,
      'correlation rendering must not allocate a second browser WebGL context',
    );

    // A draw Plotly fails is the plot's own failure, with its cause: not one of a plot asked for before it is drawn.
    const refused = new Error('no room');
    const { newPlot } = globalThis.window.Plotly;
    globalThis.window.Plotly.newPlot = async () => { throw refused; };
    await assert.rejects(drawScatter(), { code: 'plot-render-failed', cause: refused });
    globalThis.window.Plotly.newPlot = newPlot;

    captured.length = 0;
    await volcanoPlotDefinition.render(
      {
        results: [
          {
            gene: 'GeneA',
            log2FoldChange: 2,
            pValue: 0.001,
            adjustedPValue: 0.003,
          },
          {
            gene: 'GeneB',
            log2FoldChange: -2,
            pValue: 0.002,
            adjustedPValue: 0.004,
          },
          {
            gene: 'GeneC',
            log2FoldChange: 0.1,
            pValue: 0.5,
            adjustedPValue: 0.7,
          },
        ],
      },
      {
        pValueThreshold: 0.05,
        foldChangeThreshold: 1,
        useAdjustedPValue: true,
        labelTopN: 0,
        pointSize: 6,
        showThresholdLines: true,
        colorScheme: 'default',
        highlightGenes: [],
        xLimit: 0,
        legendPosition: 'right',
      },
      slotOf(720, 520),
    );
    assert.equal(captured.length, 5);
    assert.ok(
      captured.every(trace => trace.type === 'scatter'),
      'volcano genes and legend traces must use one SVG trace type',
    );
  } finally {
    for (const [name, value] of Object.entries(original)) {
      if (value === undefined) delete globalThis[name];
      else globalThis[name] = value;
    }
  }
});

test('volcano plots and exports preserve p=0 as exact +infinity significance', async () => {
  const originalWindow = globalThis.window;
  /** @type {Array<{traces: Object[], layout: Object}>} */
  const figures = [];
  globalThis.window = {
    Plotly: {
      async newPlot(container, traces, layout) {
        figures.push({ traces, layout });
        container.data = traces;
        container.layout = layout;
        return container;
      },
    },
  };

  const results = [
    {
      gene: 'RAW_ZERO',
      log2FoldChange: 2,
      pValue: 0,
      adjustedPValue: 0.5,
      meanA: 3,
      meanB: 1,
    },
    {
      gene: 'ADJUSTED_ZERO',
      log2FoldChange: -2,
      pValue: 0.25,
      adjustedPValue: 0,
      meanA: 1,
      meanB: 3,
    },
    {
      gene: 'ADJUSTED_MISSING',
      log2FoldChange: 3,
      pValue: 0.001,
      meanA: 4,
      meanB: 1,
    },
    {
      gene: 'FINITE',
      log2FoldChange: 1.5,
      pValue: 1e-12,
      adjustedPValue: 1e-10,
      meanA: 2.5,
      meanB: 1,
    },
  ];
  const container = slotOf(720, 520);
  const options = {
    pValueThreshold: 0.05,
    foldChangeThreshold: 1,
    useAdjustedPValue: false,
    labelTopN: 2,
    pointSize: 6,
    showThresholdLines: true,
    colorScheme: 'default',
    highlightGenes: [],
    xLimit: 0,
    legendPosition: 'auto',
  };

  try {
    await volcanoPlotDefinition.render({ results }, options, container);
    const rawFigure = figures.at(-1);
    assert.equal(rawFigure.traces.length, 5);

    const rawGenes = rawFigure.traces[0];
    const rawInfinityBoundary = rawFigure.traces[4];
    assert.deepEqual(Array.from(rawGenes.customdata), [[2, 0], [-2, 0.25], [3, 0.001], [1.5, 1e-12]]);
    // The genes' markers are drawn from their values (point-layer.js); Plotly holds the ends of each axis.
    assert.equal(Number.isNaN(rawGenes._cellucidPoints.y[0]), true);
    assert.equal(Array.from(rawGenes._cellucidPoints.y).includes(300), false);
    const shownY = Array.from(rawGenes._cellucidPoints.y).filter(Number.isFinite);
    assert.deepEqual(Array.from(rawGenes.y), [Math.min(...shownY), Math.max(...shownY)]);
    assert.deepEqual(rawInfinityBoundary.text, ['RAW_ZERO']);
    assert.deepEqual(rawInfinityBoundary.customdata, [[2, 0]]);
    assert.match(rawInfinityBoundary.name, /p\s*=\s*0.*\+∞/u);
    assert.match(rawInfinityBoundary.hovertemplate, /p:\s*0.*\+∞/u);
    assert.ok(
      rawFigure.layout.yaxis.ticktext.includes('+∞'),
      'the finite display boundary must be labeled as mathematical +infinity',
    );

    await volcanoPlotDefinition.render(
      { results },
      { ...options, useAdjustedPValue: true },
      container,
    );
    const adjustedFigure = figures.at(-1);
    const adjustedGenes = adjustedFigure.traces[0];
    const adjustedInfinityBoundary = adjustedFigure.traces[4];
    assert.equal(adjustedGenes.customdata[0][1], 0.5);
    assert.equal(adjustedGenes.customdata[1][1], 0);
    assert.equal(Number.isNaN(adjustedGenes.customdata[2][1]), true);
    assert.equal(
      Number.isNaN(adjustedGenes._cellucidPoints.y[2]),
      true,
      'missing adjusted p-values must not be replaced with raw p-values',
    );
    assert.deepEqual(adjustedInfinityBoundary.text, ['ADJUSTED_ZERO']);

    const rawExport = volcanoPlotDefinition.exportCSV(
      { results },
      { ...options, useAdjustedPValue: false },
    );
    const rawZeroRow = rawExport.rows.find(row => row.gene === 'RAW_ZERO');
    assert.equal(rawZeroRow.pValue, 0);
    assert.equal(rawZeroRow.adjustedPValue, 0.5);
    assert.equal(rawZeroRow.negLog10P, Infinity);
    assert.match(rawExport.columns.map(column => toCSVCell(rawZeroRow[column])).join(','), /RAW_ZERO,2,0,0\.5,Inf(?:,|$)/);

    const adjustedExport = volcanoPlotDefinition.exportCSV(
      { results },
      { ...options, useAdjustedPValue: true },
    );
    const adjustedZeroRow = adjustedExport.rows.find(row => row.gene === 'ADJUSTED_ZERO');
    const adjustedMissingRow = adjustedExport.rows.find(row => row.gene === 'ADJUSTED_MISSING');
    assert.equal(adjustedZeroRow.pValue, 0.25);
    assert.equal(adjustedZeroRow.adjustedPValue, 0);
    assert.equal(adjustedZeroRow.negLog10P, Infinity);
    assert.equal(adjustedMissingRow.negLog10P, '');
    assert.equal(adjustedMissingRow.significant, 'no');
    assert.deepEqual(
      volcanoPlotDefinition.getSummary(
        { results },
        { ...options, useAdjustedPValue: true },
      ),
      {
        total: 4,
        upregulated: 1,
        downregulated: 1,
        // ADJUSTED_MISSING has no adjusted p-value: it was never tested, so it
        // is reported as untestable instead of being asserted "not significant".
        notSignificant: 1,
        untestable: 1,
        significantTotal: 2,
      },
    );
    assert.equal(
      adjustedExport.metadata.notSignificant,
      1,
      'exported metadata must not claim an untested gene is not significant',
    );
    assert.equal(adjustedExport.metadata.untestable, 1);

  } finally {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  }
});
