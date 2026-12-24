/**
 * Two analysis panel behaviours: the preview's Expand button and Detailed's
 * Variable type select.
 *
 * Expand: Correlation's expanded view is not a bare click listener on the
 * preview `<div>` (`tabindex="-1"`, no role, no accessible name), as it would be
 * if DE, Gene Signature and Marker Genes each hand-rolled the same
 * `.analysis-actions` row with a real `.analysis-expand-btn` after calling the
 * shared preview renderer. The affordance belongs to the preview renderer, so
 * every mode gets exactly one real button.
 *
 * Variable type: changing Detailed's type reports `('', '')`, which the panel
 * must not read as "selection cleared" (wiping `dataSource` and rebuilding the
 * variable selector from the now empty config, so that the type the user just
 * chose comes back as "None"). The selector is built once and re-attached, so
 * the control that raises a change is never destroyed by it.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { CorrelationAnalysisUI } from '../assets/js/app/analysis/ui/analysis-types/correlation-analysis-ui.js';
import { DEAnalysisUI } from '../assets/js/app/analysis/ui/analysis-types/de-analysis-ui.js';
import { DetailedAnalysisUI } from '../assets/js/app/analysis/ui/analysis-types/detailed-analysis-ui.js';
import { GeneSignatureUI } from '../assets/js/app/analysis/ui/analysis-types/gene-signature-ui.js';
import { GenesPanelUI } from '../assets/js/app/analysis/ui/analysis-types/genes-panel-ui.js';
import { createPlotRoom, previewRoom } from '../assets/js/app/analysis/ui/components/plot-room.js';
import { PlotRegistry } from '../assets/js/app/analysis/shared/plot-registry-utils.js';
import { createRequestIdTracker } from '../assets/js/app/jobs/cancellable-job.js';
import { noticeCards } from './helpers/recorded-notices.mjs';

// =============================================================================
// Minimal DOM
// =============================================================================

class FakeStyle {
  setProperty(name, value) {
    this[name] = String(value);
  }

  getPropertyValue(name) {
    return this[name] ?? '';
  }
}

class FakeClassList {
  constructor(element) {
    this.element = element;
  }

  _set() {
    return new Set(this.element.className.split(/\s+/).filter(Boolean));
  }

  add(...names) {
    const values = this._set();
    for (const name of names) values.add(name);
    this.element.className = [...values].join(' ');
  }

  remove(...names) {
    const values = this._set();
    for (const name of names) values.delete(name);
    this.element.className = [...values].join(' ');
  }

  contains(name) {
    return this._set().has(name);
  }
}

class FakeElement {
  constructor(tagName = 'div') {
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.className = '';
    this.classList = new FakeClassList(this);
    this.style = new FakeStyle();
    this.attributes = new Map();
    this.listeners = new Map();
    this.dataset = {};
    this.id = '';
    this.title = '';
    this.textContent = '';
    this.type = '';
    this.disabled = false;
    this.tabIndex = -1;
  }

  set innerHTML(value) {
    if (value !== '') throw new Error('Only clearing is supported');
    for (const child of this.children) child.parentNode = null;
    this.children = [];
  }

  get innerHTML() {
    return '';
  }

  prepend(...nodes) {
    for (const node of nodes.reverse()) {
      node.parentNode = this;
      this.children.unshift(node);
    }
  }

  get childElementCount() {
    return this.children.length;
  }

  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  click() {
    for (const listener of this.listeners.get('click') ?? []) {
      listener.call(this, { preventDefault() {}, stopPropagation() {}, target: this });
    }
  }

  remove() {
    if (this.parentNode === null) return;
    this.parentNode.children = this.parentNode.children.filter(c => c !== this);
    this.parentNode = null;
  }

  /** Supports only the single class selectors these tests need. */
  querySelectorAll(selector) {
    const wanted = selector.replace(/^\./, '');
    const found = [];
    for (const child of this.children) {
      if (child.classList.contains(wanted)) found.push(child);
      found.push(...child.querySelectorAll(selector));
    }
    return found;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

async function withFakeDOM(run) {
  const original = {
    document: globalThis.document,
    HTMLElement: globalThis.HTMLElement
  };
  globalThis.HTMLElement = FakeElement;
  globalThis.document = {
    createElement: tagName => new FakeElement(tagName)
  };
  try {
    return await run();
  } finally {
    for (const [name, value] of Object.entries(original)) {
      if (value === undefined) delete globalThis[name];
      else globalThis[name] = value;
    }
  }
}

// =============================================================================
// Expand button
// =============================================================================

const PREVIEW_MODES = [
  {
    label: 'Correlation',
    prototype: CorrelationAnalysisUI.prototype,
    plotType: '__defects-correlation-preview__',
    configure(ui) {
      ui._plotContainerIdBase = 'correlation-preview';
    }
  },
  {
    label: 'Differential Expression',
    prototype: DEAnalysisUI.prototype,
    plotType: '__defects-de-preview__',
    result: {
      full: { genes: [], table: { gene: new Int32Array(0) }, metadata: {}, summary: { question: 'groups', compared: null, within: null, number: null, groupAName: 'A', groupBName: 'B', groupASize: 3, groupBSize: 4, method: 'wilcox', genesTested: 5, lowN: [], minCells: 10, donors: null, replicates: null, foldChange: { mode: 'log1p', base: null, by: 'record' }, values: null } },
    },
    configure(ui) {
      ui._plotContainerIdBase = 'de-preview';
      ui._opened = { group: null, comparison: null };
      ui._swap = null;
    }
  },
  {
    label: 'Gene Signature',
    prototype: GeneSignatureUI.prototype,
    plotType: '__defects-signature-preview__',
    result: { raw: { sets: [], unscored: [], shared: [], groups: [], donors: null } },
    configure(ui) {
      ui._instanceId = 'signature-preview';
    }
  },
  {
    label: 'Marker Genes',
    prototype: GenesPanelUI.prototype,
    plotType: '__defects-genes-panel-preview__',
    result: {
      data: { matrix: { nRows: 1, nCols: 2, genes: ['G'], groupIds: ['a', 'b'], groupNames: ['a', 'b'], values: Float32Array.of(0, 1) }, clustering: null },
      stats: { groups: [] },
      selection: { groups: [], shownGenes: ['G'] },
      metadata: {
        method: 'wilcox', correction: 'bh', geneCount: 1, testedCount: 2, groupBy: 'g',
        donors: null, unreadGroups: [], skippedGroups: [], pooledGroups: [], lowNGroups: [], cached: false, foldChange: { mode: 'log1p', base: null, by: 'record' }, values: null,
      },
    },
    configure(ui) {
      ui._instanceId = 'genes-panel-preview';
      ui._show = 'heatmap';
    }
  }
];

function previewHarness(modeCase) {
  const ui = Object.create(modeCase.prototype);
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
    }
  });
  let modalOpens = 0;
  ui._openExpandedView = async () => {
    modalOpens += 1;
  };
  ui._trackInteractiveTask = task => task;
  modeCase.configure(ui);
  return { ui, modalOpens: () => modalOpens };
}

test('every analysis preview renders one real Expand button', async () => {
  await withFakeDOM(async () => {
    const originalGet = PlotRegistry.get;
    const originalMergeOptions = PlotRegistry.mergeOptions;
    PlotRegistry.get = () => ({ async render() {} });
    PlotRegistry.mergeOptions = (_plotType, options = {}) => structuredClone(options);

    try {
      for (const modeCase of PREVIEW_MODES) {
        const { ui, modalOpens } = previewHarness(modeCase);
        const requestId = ui._startAnalysisRequest();
        await ui._showResult({ plotType: modeCase.plotType, ...(modeCase.result ?? {}) }, requestId);
        ui._finishAnalysisRequest(requestId);

        const buttons = ui._resultContainer.querySelectorAll('.analysis-expand-btn');
        assert.equal(
          buttons.length,
          1,
          `${modeCase.label} must render exactly one Expand button`,
        );
        const [button] = buttons;
        assert.equal(button.tagName, 'BUTTON', modeCase.label);
        assert.equal(button.type, 'button', modeCase.label);
        assert.equal(button.textContent, 'Expand', modeCase.label);
        assert.ok(button.title.length > 0, `${modeCase.label} button has a tooltip`);

        // The preview itself is no longer a mouse-only pseudo control.
        const preview = ui._resultContainer.querySelector('.analysis-preview-container');
        assert.ok(preview, `${modeCase.label} renders a preview container`);
        assert.equal(preview.listeners.get('click'), undefined, modeCase.label);
        assert.equal(preview.style.cursor, undefined, modeCase.label);
        assert.equal(preview.title, '', modeCase.label);

        // The row is laid out by its class, not by an inline style.
        const actions = ui._resultContainer.querySelector('.analysis-actions');
        assert.equal(actions.style.display, undefined, modeCase.label);

        button.click();
        assert.equal(modalOpens(), 1, `${modeCase.label} opens the full view once`);
      }
    } finally {
      PlotRegistry.get = originalGet;
      PlotRegistry.mergeOptions = originalMergeOptions;
    }
  });
});

test('a plot is asked for its room once a drawing and width: before the draw, not again to stand in it', () => {
  const { get, mergeOptions } = PlotRegistry;
  const { getComputedStyle, ResizeObserver } = globalThis;
  const asked = [];
  PlotRegistry.get = () => ({ panelRoom: (_data, { width }) => { asked.push(width); return width < 200 ? null : { height: 2 * width }; } });
  PlotRegistry.mergeOptions = (_plotType, options = {}) => structuredClone(options);
  globalThis.getComputedStyle = () => ({ paddingLeft: '5px', paddingRight: '5px', borderLeftWidth: '0px', borderRightWidth: '0px' });
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  try {
    const host = { parentElement: { clientWidth: 260 }, style: {} };
    const room = createPlotRoom();
    const draw = drawing => {
      const before = previewRoom(host, drawing);
      room.stand(host, drawing);
      return [before?.height ?? null, host.style.height];
    };
    const drawing = { plotType: 'dotplot', pageData: {} };
    assert.deepEqual([draw(drawing), asked], [[500, '500px'], [250]]);
    // Another drawing is asked, and the same one in a panel of another width; one that asks for no room, once as well.
    assert.deepEqual([draw({ ...drawing }), asked], [[500, '500px'], [250, 250]]);
    host.parentElement.clientWidth = 160;
    assert.deepEqual([draw(drawing), asked], [[null, ''], [250, 250, 150]]);
    room.stop();
  } finally {
    Object.assign(PlotRegistry, { get, mergeOptions });
    Object.assign(globalThis, { getComputedStyle, ResizeObserver });
  }
});

test('re-rendering a preview never accumulates Expand buttons', async () => {
  await withFakeDOM(async () => {
    const originalGet = PlotRegistry.get;
    const originalMergeOptions = PlotRegistry.mergeOptions;
    PlotRegistry.get = () => ({ async render() {} });
    PlotRegistry.mergeOptions = (_plotType, options = {}) => structuredClone(options);

    try {
      const { ui } = previewHarness(PREVIEW_MODES[0]);
      for (let run = 0; run < 3; run++) {
        const requestId = ui._startAnalysisRequest();
        await ui._showResult({ plotType: PREVIEW_MODES[0].plotType }, requestId);
        ui._finishAnalysisRequest(requestId);
      }
      assert.equal(
        ui._resultContainer.querySelectorAll('.analysis-expand-btn').length,
        1,
      );
    } finally {
      PlotRegistry.get = originalGet;
      PlotRegistry.mergeOptions = originalMergeOptions;
    }
  });
});

// =============================================================================
// Variable type select
// =============================================================================

function detailedHarness(dataSource) {
  const ui = Object.create(DetailedAnalysisUI.prototype);
  ui._controlsContainer = new FakeElement('div');
  ui._currentConfig = { dataSource: { ...dataSource }, plotOptions: {} };
  ui._savedPlotOptions = new Map();
  ui._idPrefix = 'detailed';
  ui._variableBlock = new FakeElement('div');
  const calls = [];
  ui._variableSelector = {
    _shown: { ...dataSource },
    getSelectedVariable() {
      return { ...this._shown };
    },
    setSelectedVariable(type, variable) {
      calls.push({ type, variable });
      this._shown = { type, variable };
    },
    destroy() {
      calls.push({ destroyed: true });
    }
  };
  return { ui, calls };
}

test('a rebuild re-attaches the live selector instead of replacing it', async () => {
  await withFakeDOM(() => {
    const { ui, calls } = detailedHarness({ type: '', variable: '' });
    const block = ui._variableBlock;
    const selector = ui._variableSelector;

    // The selector reports the state `dataSource` cannot express: a type the
    // user has chosen whose variable is not picked yet.
    selector._shown = { type: '', variable: '' };

    ui._renderVariableSelectors();
    assert.equal(ui._variableSelector, selector, 'the selector survives the rebuild');
    assert.equal(ui._variableBlock, block, 'its DOM block survives too');
    assert.deepEqual(ui._controlsContainer.children, [block]);
    assert.deepEqual(calls, [], 'a matching config must not re-render the selector');

    // A second rebuild is equally inert, and does not duplicate the block.
    ui._controlsContainer.innerHTML = '';
    ui._renderVariableSelectors();
    assert.deepEqual(ui._controlsContainer.children, [block]);
    assert.deepEqual(calls, []);
  });
});

test('clearing a completed selection does not reseed the selector', async () => {
  await withFakeDOM(() => {
    const { ui, calls } = detailedHarness({
      type: 'categorical_obs',
      variable: 'cell_type'
    });
    ui._scheduleUpdate = () => {};
    ui._renderControls = () => ui._renderVariableSelectors();

    // What the selector reports after the user switches the type.
    ui._variableSelector._shown = { type: '', variable: '' };
    ui._handleVariableChange('', '');

    assert.deepEqual(
      ui._currentConfig.dataSource,
      { type: '', variable: '' },
      'the mirror follows the completed selection',
    );
    assert.deepEqual(
      calls,
      [],
      'the selector keeps the type the user just chose',
    );
  });
});

test('a config the panel owns is still pushed into the selector', async () => {
  await withFakeDOM(() => {
    const { ui, calls } = detailedHarness({ type: '', variable: '' });
    // A restored session or a copied window sets the config directly.
    ui._currentConfig.dataSource = {
      type: 'continuous_obs',
      variable: 'score'
    };
    ui._renderVariableSelectors();
    assert.deepEqual(calls, [{ type: 'continuous_obs', variable: 'score' }]);

    // Re-rendering with the same config is then a no-op.
    ui._controlsContainer.innerHTML = '';
    ui._renderVariableSelectors();
    assert.equal(calls.length, 1);
  });
});
