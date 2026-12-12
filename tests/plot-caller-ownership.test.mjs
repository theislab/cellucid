import assert from 'node:assert/strict';
import test from 'node:test';

import { PlotRegistry } from '../assets/js/app/analysis/shared/plot-registry-utils.js';
import { receiveNotices } from '../assets/js/utils/notices.js';
import { CorrelationAnalysisUI } from '../assets/js/app/analysis/ui/analysis-types/correlation-analysis-ui.js';
import { DEAnalysisUI } from '../assets/js/app/analysis/ui/analysis-types/de-analysis-ui.js';
import { DetailedAnalysisUI } from '../assets/js/app/analysis/ui/analysis-types/detailed-analysis-ui.js';
import { GeneSignatureUI } from '../assets/js/app/analysis/ui/analysis-types/gene-signature-ui.js';
import { GenesPanelUI } from '../assets/js/app/analysis/ui/analysis-types/genes-panel-ui.js';

/** The page's notice cards, stood in for: what the analyses tell the person, in order. */
const noticesShown = [];
receiveNotices(() => ({
  success: (message, options) => { noticesShown.push(['success', message, options.category]); return `notice-${noticesShown.length}`; },
  error: (message, options) => { noticesShown.push(['error', message, options.category]); return `notice-${noticesShown.length}`; },
}));

function deferred() {
  let reject;
  let resolve;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    reject = rejectPromise;
    resolve = resolvePromise;
  });
  return { promise, reject, resolve };
}

async function waitFor(predicate, label) {
  for (let attempt = 0; attempt < 80; attempt++) {
    if (predicate()) return;
    await Promise.resolve();
  }
  throw new Error(`Timed out waiting for ${label}`);
}

class FakeClassList {
  constructor(element) {
    this.element = element;
  }

  _values() {
    return new Set(this.element.className.split(/\s+/).filter(Boolean));
  }

  _write(values) {
    this.element.className = [...values].join(' ');
  }

  add(...names) {
    const values = this._values();
    for (const name of names) values.add(name);
    this._write(values);
  }

  remove(...names) {
    const values = this._values();
    for (const name of names) values.delete(name);
    this._write(values);
  }

  contains(name) {
    return this._values().has(name);
  }
}

class FakeStyle {
  constructor() {
    this.cssText = '';
  }

  setProperty(name, value) {
    this[name] = String(value);
  }

  getPropertyValue(name) {
    return this[name] ?? '';
  }

  removeProperty(name) {
    delete this[name];
  }
}

class FakeElement {
  constructor(tagName, ownerDocument) {
    this.tagName = String(tagName).toUpperCase();
    this.ownerDocument = ownerDocument;
    this.nodeType = 1;
    this.children = [];
    this.parentNode = null;
    this.isConnected = false;
    this.className = '';
    this.classList = new FakeClassList(this);
    this.style = new FakeStyle();
    this.dataset = {};
    this.attributes = new Map();
    this.listeners = new Map();
    this.id = '';
    this.textContent = '';
    this.title = '';
    this._innerHTML = '';
    this._plotListeners = new Map();
    this.offsetHeight = 100;
    this.offsetWidth = 200;
  }

  set innerHTML(value) {
    for (const child of this.children) {
      child.parentNode = null;
      child._setConnected(false);
    }
    this.children = [];
    this._innerHTML = String(value);
  }

  get innerHTML() {
    return this._innerHTML;
  }

  _setConnected(value) {
    this.isConnected = value;
    for (const child of this.children) child._setConnected(value);
  }

  appendChild(child) {
    if (child.parentNode) child.parentNode.removeChild(child);
    this._innerHTML = '';
    this.children.push(child);
    child.parentNode = this;
    child._setConnected(this.isConnected);
    return child;
  }

  append(child) {
    return this.appendChild(child);
  }

  removeChild(child) {
    const index = this.children.indexOf(child);
    if (index < 0) throw new Error('FakeElement child was not found');
    this.children.splice(index, 1);
    child.parentNode = null;
    child._setConnected(false);
    return child;
  }

  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }

  // An anchor's click starts a download in a browser; here it downloads nothing.
  click() {}

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  removeAttribute(name) {
    this.attributes.delete(name);
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

  addEventListener(type, listener) {
    const listeners = this.listeners.get(type) ?? [];
    listeners.push(listener);
    this.listeners.set(type, listeners);
  }

  removeEventListener(type, listener) {
    const listeners = this.listeners.get(type) ?? [];
    this.listeners.set(
      type,
      listeners.filter(candidate => candidate !== listener),
    );
  }

  on(type, listener) {
    this._plotListeners.set(type, listener);
  }

  removeListener(type, listener) {
    if (this._plotListeners.get(type) === listener) {
      this._plotListeners.delete(type);
    }
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  querySelectorAll(selector) {
    const matches = [];
    const visit = element => {
      if (matchesSelector(element, selector)) matches.push(element);
      for (const child of element.children) visit(child);
    };
    for (const child of this.children) visit(child);
    return matches;
  }

  getBoundingClientRect() {
    return {
      left: 0,
      top: 0,
      right: 640,
      bottom: 480,
      width: 640,
      height: 480,
    };
  }

  // The plot slot measures the layout box, not the transformed visual box.
  get clientWidth() {
    return 640;
  }

  get clientHeight() {
    return 480;
  }

  focus() {}
}

function matchesSelector(element, selector) {
  if (selector.startsWith('.')) {
    return element.classList.contains(selector.slice(1));
  }
  if (selector.startsWith('#')) return element.id === selector.slice(1);
  return element.tagName.toLowerCase() === selector.toLowerCase();
}

async function withFakeDOM(run) {
  const originals = {
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
    document: globalThis.document,
    getComputedStyle: globalThis.getComputedStyle,
    HTMLElement: globalThis.HTMLElement,
    Image: globalThis.Image,
    MutationObserver: globalThis.MutationObserver,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    ResizeObserver: globalThis.ResizeObserver,
    window: globalThis.window,
  };
  const purgeCounts = new Map();
  const imageCalls = [];
  const documentListeners = new Map();
  const document = {
    body: null,
    head: null,
    documentElement: null,
    createElement(tagName) {
      // A PNG is drawn from the plot's SVG on a canvas (`plotly-loader.js` `imageOf`).
      if (tagName === 'canvas') {
        return { width: 0, height: 0, getContext: () => ({ drawImage() {} }), toBlob: done => done(new Blob([Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)], { type: 'image/png' })) };
      }
      return new FakeElement(tagName, document);
    },
    createDocumentFragment() {
      return new FakeElement('fragment', document);
    },
    getElementById(id) {
      for (const root of [document.head, document.body]) {
        if (root.id === id) return root;
        const found = root.querySelector(`#${id}`);
        if (found) return found;
      }
      return null;
    },
    addEventListener(type, listener) {
      const listeners = documentListeners.get(type) ?? [];
      listeners.push(listener);
      documentListeners.set(type, listeners);
    },
    removeEventListener(type, listener) {
      const listeners = documentListeners.get(type) ?? [];
      documentListeners.set(
        type,
        listeners.filter(candidate => candidate !== listener),
      );
    },
  };
  document.head = new FakeElement('head', document);
  document.body = new FakeElement('body', document);
  document.documentElement = new FakeElement('html', document);
  document.head._setConnected(true);
  document.body._setConnected(true);
  document.documentElement._setConnected(true);

  class FakeMutationObserver {
    observe() {}
    disconnect() {}
  }

  class FakeResizeObserver {
    constructor(callback) {
      this.callback = callback;
    }

    observe() {}
    disconnect() {}
  }

  const Plotly = {
    purge(container) {
      purgeCounts.set(container, (purgeCounts.get(container) ?? 0) + 1);
    },
    async toImage(container, options) {
      imageCalls.push({ container, options });
      return options.format === 'svg' ? '<svg xmlns="http://www.w3.org/2000/svg"/>' : 'iVBORw0KGgo=';
    },
  };

  globalThis.document = document;
  globalThis.getComputedStyle = () => {
    const tokens = new Map([
      ['--font-sans', 'Inter, system-ui, sans-serif'],
      ['--text-sm', '11px'],
      ['--text-md', '12px'],
      ['--color-surface-elevated', '#ffffff'],
      ['--color-text-primary', '#111827'],
      ['--color-text-secondary', '#374151'],
      ['--color-text-tertiary', '#6b7280'],
      ['--color-accent', '#1ed8ff'],
      ['--color-danger', '#dc2626'],
      ['--color-success', '#16a34a'],
      ['--color-info', '#3b82f6'],
      ['--color-warning', '#eab308'],
      ['--color-border-light', '#e5e7eb'],
      ['--color-surface-tertiary', '#f3f4f6'],
      ['--color-surface-inverse', '#111827'],
      ['--color-text-inverse', '#ffffff'],
    ]);
    return {
      getPropertyValue(name) {
        return tokens.get(name) ?? '';
      },
    };
  };
  globalThis.HTMLElement = FakeElement;
  // An image that loads as soon as its source is set: the plot's SVG, which a PNG is drawn from.
  globalThis.Image = class {
    set src(url) {
      this.url = url;
      queueMicrotask(() => this.onload?.());
    }

    get src() {
      return this.url;
    }
  };
  globalThis.MutationObserver = FakeMutationObserver;
  globalThis.ResizeObserver = FakeResizeObserver;
  globalThis.requestAnimationFrame = callback => {
    callback(0);
    return 1;
  };
  globalThis.cancelAnimationFrame = () => {};
  globalThis.window = {
    Plotly,
    addEventListener() {},
    removeEventListener() {},
  };

  try {
    return await run({
      document,
      imageCalls,
      Plotly,
      purgeCounts,
    });
  } finally {
    for (const [name, value] of Object.entries(originals)) {
      if (value === undefined) delete globalThis[name];
      else globalThis[name] = value;
    }
  }
}

async function withPlotDefinition(plotDef, run) {
  const originalGet = PlotRegistry.get;
  const originalMergeOptions = PlotRegistry.mergeOptions;
  PlotRegistry.get = () => plotDef;
  PlotRegistry.mergeOptions = (_plotType, options = {}) => structuredClone(options);
  try {
    return await run();
  } finally {
    PlotRegistry.get = originalGet;
    PlotRegistry.mergeOptions = originalMergeOptions;
  }
}

/**
 * `modal` as the open expanded view of `ui`'s plot panel, wired as
 * `PlotPanel.expand` wires the view it makes: its close retires the view's
 * plot first.
 */
/**
 * Open `modal` as the panel's expanded view, without drawing it. A view holds its content box and the three panes
 * the panel offers only while they hold something (`modal.js` `offerPanes`); a part the case leaves out is an empty
 * one, as a view just made has.
 */
function openView(ui, modal) {
  for (const part of ['_content', '_optionsContent', '_statsContent', '_annotationsContent']) {
    modal[part] ??= document.createElement('div');
  }
  const panel = ui._plotPanel;
  panel._modal = modal;
  modal._beforeClose = () => panel._retireExpanded(modal);
  modal._onClose = () => panel._release(modal);
  panel._onOpen?.(modal);
}

/** `host` as the panel's drawn preview, as its first `render` leaves it. */
function previewIn(ui, host) {
  const panel = ui._plotPanel;
  panel._previewSlot = panel._slot(host, 'analysis-preview-plot');
  panel._previewHost = host;
}

function attachRoot(document, className = '') {
  const root = document.createElement('div');
  root.className = className;
  document.body.appendChild(root);
  return root;
}

function analysisResult(owner) {
  return {
    owner,
    plotType: '__transaction-probe__',
    data: { owner },
    options: { owner },
    title: owner,
    // What a gene signature result carries beside its plot data.
    raw: { sets: [], unscored: [], method: 'mean' },
  };
}

for (const previewCase of [
  {
    label: 'Correlation',
    create() {
      const ui = new CorrelationAnalysisUI({
        comparisonModule: {},
        dataLayer: {},
        multiVariableAnalysis: {},
      });
      ui._plotContainerIdBase = 'correlation-transaction-preview';
      return ui;
    },
  },
  {
    label: 'Gene Signature',
    create() {
      return new GeneSignatureUI({
        comparisonModule: {},
        dataLayer: {},
        multiVariableAnalysis: {},
        instanceId: 'signature-transaction',
      });
    },
  },
]) {
  test(`${previewCase.label} keeps the committed preview until the newest candidate commits`, { concurrency: false }, async () => {
    await withFakeDOM(async ({ document }) => {
      const newerGate = deferred();
      const newerStarted = deferred();
      const candidates = new Map();
      const plotDef = {
        async render(data, _options, candidate) {
          candidate.dataset.owner = data.owner;
          candidates.set(data.owner, candidate);
          if (data.owner === 'newer') {
            newerStarted.resolve();
            await newerGate.promise;
          }
          return candidate;
        },
      };

      await withPlotDefinition(plotDef, async () => {
        const ui = previewCase.create();
        ui._resultContainer = attachRoot(document, 'analysis-result');
        ui._container = ui._resultContainer;

        const committedRequest = ui._startAnalysisRequest();
        await ui._showResult(analysisResult('committed'), committedRequest);
        ui._finishAnalysisRequest(committedRequest);
        const committed = candidates.get('committed');

        const newerRequest = ui._startAnalysisRequest();
        const newerRender = ui._showResult(
          analysisResult('newer'),
          newerRequest,
        );
        await newerStarted.promise;
        const committedStayedVisible = (
          committed.isConnected &&
          ui._resultContainer.querySelector('.analysis-preview-plot') === committed
        );

        const newestRequest = ui._startAnalysisRequest();
        const newestRender = ui._showResult(
          analysisResult('newest'),
          newestRequest,
        );
        newerGate.resolve();
        await Promise.all([newerRender, newestRender]);
        ui._finishAnalysisRequest(newestRequest);

        assert.equal(
          committedStayedVisible,
          true,
          'a pending renderer must not clear the last committed preview',
        );
        assert.equal(
          ui._resultContainer.querySelector('.analysis-preview-plot'),
          candidates.get('newest'),
          'a stale completion must not replace the newest committed candidate',
        );
        await ui.destroy();
      });
    });
  });
}

test('DE form invalidation does not purge or detach its running preview candidate', { concurrency: false }, async () => {
  await withFakeDOM(async ({ document, purgeCounts }) => {
    const renderGate = deferred();
    const renderStarted = deferred();
    let candidate = null;
    const plotDef = {
      async render(_data, _options, plotCandidate) {
        candidate = plotCandidate;
        renderStarted.resolve();
        await renderGate.promise;
      },
    };

    await withPlotDefinition(plotDef, async () => {
      const ui = new DEAnalysisUI({
        comparisonModule: {},
        dataLayer: {},
        multiVariableAnalysis: {},
      });
      ui._resultContainer = attachRoot(document, 'analysis-result');
      ui._container = ui._resultContainer;
      const requestId = ui._startAnalysisRequest();
      const rendering = ui._showResult(analysisResult('running'), requestId);
      await renderStarted.promise;

      void ui._discardFormResult();
      const remainedConnected = candidate.isConnected;
      const purgeCountDuringRender = purgeCounts.get(candidate) ?? 0;

      renderGate.resolve();
      await rendering;

      assert.equal(remainedConnected, true);
      assert.equal(
        purgeCountDuringRender,
        0,
        'invalidation may mark a renderer stale but cannot purge it mid-call',
      );
      assert.equal(
        purgeCounts.get(candidate),
        1,
        'the stale candidate must be retired exactly once after settlement',
      );
      await ui.destroy();
    });
  });
});

test('Genes modal close waits for its running child candidate to settle', { concurrency: false }, async () => {
  await withFakeDOM(async ({ document, purgeCounts }) => {
    const renderGate = deferred();
    const renderStarted = deferred();
    const plotDef = {
      async render(_data, _options, candidate) {
        renderStarted.resolve(candidate);
        await renderGate.promise;
      },
    };

    await withPlotDefinition(plotDef, async () => {
      const ui = new GenesPanelUI({
        comparisonModule: {},
        dataLayer: {},
        multiVariableAnalysis: {},
      });
      ui._setupHoverContext = () => {};
      ui._resultContainer = attachRoot(document, 'analysis-result');
      ui._container = ui._resultContainer;
      ui._lastResult = analysisResult('modal-running');

      const modal = document.createElement('div');
      modal._cleanupDone = false;
      modal._cleanupFns = [];
      // Never opened through `openModal`, so no app dialog.
      modal._appDialog = null;
      modal._plotContainer = document.createElement('div');
      modal.appendChild(modal._plotContainer);
      document.body.appendChild(modal);
      openView(ui, modal);

      const rendering = ui._renderModalPlot(modal._plotContainer);
      const candidate = await renderStarted.promise;
      const closeTask = ui._discardFormResult();
      const closeIsAwaitable = typeof closeTask?.then === 'function';
      const cleanupStartedDuringRender = modal._cleanupDone;
      const parentPurgeDuringRender =
        purgeCounts.get(modal._plotContainer) ?? 0;

      renderGate.resolve();
      await rendering;
      await Promise.resolve(closeTask);

      assert.equal(closeIsAwaitable, true);
      assert.equal(
        cleanupStartedDuringRender,
        false,
        'modal teardown cannot begin while Plotly still owns its child',
      );
      assert.equal(parentPurgeDuringRender, 0);
      assert.equal(modal._cleanupDone, true);
      await ui.destroy();
    });
  });
});

test('form plot-option bursts keep one modal render running and coalesce the pending payload to newest', { concurrency: false }, async () => {
  await withFakeDOM(async ({ document }) => {
    const renderGate = deferred();
    const started = [];
    const plotDef = {
      defaultOptions: {},
      optionSchema: {},
      async render(_data, options, candidate) {
        started.push(`${candidate.parentNode.id}:${options.mode}`);
        await renderGate.promise;
        candidate.dataset.owner = options.mode;
      },
      async update() {
        throw new Error(
          'isolated option candidates must receive a complete render'
        );
      },
    };

    await withPlotDefinition(plotDef, async () => {
      const ui = new DEAnalysisUI({
        comparisonModule: {},
        dataLayer: {},
        multiVariableAnalysis: {},
      });
      ui._isDestroyed = false;
      ui._lastResult = {
        plotType: '__transaction-probe__',
        data: { exact: true },
        options: {},
      };
      const preview = attachRoot(document, 'analysis-preview-plot-host');
      preview.id = 'option-preview';
      previewIn(ui, preview);
      const modalPlot = attachRoot(document, 'analysis-modal-plot');
      modalPlot.id = 'option-modal';
      const modal = {
        _plotContainer: modalPlot,
        _optionsContent: document.createElement('div'),
        _statsContent: document.createElement('div'),
        _annotationsContent: document.createElement('div'),
      };
      openView(ui, modal);
      ui._renderModalStats = () => {};
      ui._renderModalAnnotations = () => {};

      const first = ui._handlePlotOptionChange('mode', 'first');
      await waitFor(
        () => started.includes('option-modal:first'),
        'first modal option render',
      );
      const second = ui._handlePlotOptionChange('mode', 'second');
      const third = ui._handlePlotOptionChange('mode', 'third');
      for (let turn = 0; turn < 12; turn++) await Promise.resolve();
      const startedWhileFirstWasRunning = [...started];

      renderGate.resolve();
      await Promise.allSettled([first, second, third]);

      assert.deepEqual(
        startedWhileFirstWasRunning,
        ['option-modal:first'],
        'second and third option payloads must not overlap the running renderer',
      );
      assert.deepEqual(started, [
        'option-modal:first',
        'option-modal:third',
        'option-preview:third',
      ]);
      assert.equal(
        modalPlot.querySelector('.analysis-modal-plot-candidate')?.dataset.owner,
        'third',
      );
      assert.equal(
        preview.querySelector('.analysis-preview-plot')?.dataset.owner,
        'third',
      );
      await ui._plotPanel.invalidate('preview');
      await ui._plotPanel._retireExpanded(modal);
      modalPlot.remove();
    });
  });
});

test('Detailed exports lease the exact committed modal child across replacement', { concurrency: false }, async () => {
  await withFakeDOM(async ({ document, Plotly }) => {
    const replacementGate = deferred();
    const replacementStarted = deferred();
    const exportGate = deferred();
    const exportStarted = deferred();
    let renderCount = 0;
    let exportTarget = null;
    // A plot type with nothing to tune: its view offers no options column.
    const plotDef = {
      optionSchema: {},
      defaultOptions: {},
      async render(_data, _options, candidate) {
        renderCount += 1;
        candidate.dataset.owner = `render-${renderCount}`;
        if (renderCount === 2) {
          replacementStarted.resolve();
          await replacementGate.promise;
        }
      },
    };
    Plotly.toImage = async target => {
      exportTarget = target;
      exportStarted.resolve();
      await exportGate.promise;
      return 'iVBORw0KGgo=';
    };

    await withPlotDefinition(plotDef, async () => {
      const ui = new DetailedAnalysisUI({
        comparisonModule: {},
        dataLayer: {},
      });
      ui._notifications = {
        error() {},
        success() {},
      };
      const modalPlot = attachRoot(document, 'analysis-modal-plot');
      openView(ui, { _plotContainer: modalPlot });
      ui._currentPageData = [{ pageId: 'page-A', pageName: 'A', values: [1, 2, 3], variableInfo: { name: 'score', kind: 'continuous' } }];
      ui._currentConfig = {
        dataSource: {
          type: 'continuous_obs',
          variable: 'score',
        },
        pages: ['page-A'],
        plotType: '__transaction-probe__',
        plotOptions: {},
      };
      ui._committedView = Object.freeze({
        config: structuredClone(ui._currentConfig),
        pageData: ui._currentPageData,
        layoutEngine: {},
      });
      const requestId = ui._startAnalysisRequest();
      await ui._updateModal(requestId);
      const committedChild = modalPlot.children[0];

      const exporting = ui._plotPanel.exportPNG();
      await exportStarted.promise;
      const replacement = ui._updateModal(requestId);
      for (let turn = 0; turn < 12; turn++) await Promise.resolve();
      const replacementStartedBeforeExportSettled =
        renderCount > 1;
      const committedStayedConnectedDuringExport =
        committedChild.isConnected;

      exportGate.resolve();
      await exporting;
      await replacementStarted.promise;
      replacementGate.resolve();
      await replacement;

      assert.equal(
        exportTarget,
        committedChild,
        'Plotly export must receive the committed child, not its mutable host',
      );
      assert.equal(replacementStartedBeforeExportSettled, false);
      assert.equal(committedStayedConnectedDuringExport, true);
      assert.deepEqual(noticesShown.at(-1), ['success', 'Plot exported as PNG', 'download']);
      ui._finishAnalysisRequest(requestId);
    });
  });
});

test('Detailed invalid and failed reruns retire preview and modal scientific state together', { concurrency: false }, async () => {
  await withFakeDOM(async ({ document }) => {
    const createOwner = () => {
      const ui = new DetailedAnalysisUI({
        comparisonModule: {},
        dataLayer: {},
      });
      // Its row is open: a rerun starts only where the analysis can draw.
      ui.isShown = () => true;
      ui._previewContainer = attachRoot(
        document,
        'analysis-preview-container',
      );
      ui._actionsContainer = attachRoot(document, 'analysis-actions');
      ui._actionsContainer.hidden = false;
      ui._currentPageData = [{ pageId: 'stale-page' }];
      ui._committedView = Object.freeze({
        config: {},
        pageData: ui._currentPageData,
        layoutEngine: { owner: 'stale-layout' },
      });
      const stats = document.createElement('div');
      stats.innerHTML = 'stale stats';
      const annotations = document.createElement('div');
      annotations.innerHTML = 'stale annotations';
      const invalidations = { modal: 0, preview: 0 };
      openView(ui, {
        _annotationsContent: annotations,
        _statsContent: stats,
      });
      ui._plotPanel._previewSlot = {
        invalidate() {
          invalidations.preview += 1;
          return Promise.resolve();
        },
      };
      ui._plotPanel._expandedSlot = {
        invalidate() {
          invalidations.modal += 1;
          return Promise.resolve();
        },
      };
      ui._notifications = { error() {} };
      return { annotations, invalidations, stats, ui };
    };

    const invalid = createOwner();
    invalid.ui._currentConfig = {
      dataSource: { type: '', variable: '' },
      pages: [],
      plotOptions: {},
      plotType: '',
    };
    invalid.ui._selectedPages = [];
    await invalid.ui._runAnalysisIfValid();

    assert.deepEqual(invalid.invalidations, { modal: 1, preview: 1 });
    assert.equal(invalid.ui._currentPageData, null);
    assert.equal(invalid.ui._committedView, null);
    assert.equal(invalid.stats.innerHTML, '');
    assert.equal(invalid.annotations.innerHTML, '');

    const failed = createOwner();
    failed.ui._canRunAnalysis = () => true;
    const failure = new Error('replacement failed');
    failed.ui._runAnalysis = async () => {
      throw failure;
    };
    const originalError = console.error;
    console.error = () => {};
    try {
      await failed.ui._runAnalysisIfValid();
    } finally {
      console.error = originalError;
    }

    assert.deepEqual(failed.invalidations, { modal: 1, preview: 1 });
    assert.equal(failed.ui._currentPageData, null);
    assert.equal(failed.ui._committedView, null);
    assert.equal(failed.stats.innerHTML, '');
    assert.equal(failed.annotations.innerHTML, '');
    // Why it failed is the run's job's to say, once.
    assert.equal(failed.ui._shownJob.state, 'failed');
    assert.equal(failed.ui._shownJob.message, 'replacement failed');
  });
});

test('Detailed stale failure is a cancel once a newer request starts', { concurrency: false }, async () => {
  await withFakeDOM(async ({ document }) => {
    const gate = deferred();
    const started = deferred();
    const ui = new DetailedAnalysisUI({
      comparisonModule: {},
      dataLayer: {},
    });
    // Its row is open: a run starts only where the analysis can draw.
    ui.isShown = () => true;
    ui._previewContainer = attachRoot(
      document,
      'analysis-preview-container',
    );
    ui._actionsContainer = attachRoot(document, 'analysis-actions');
    ui._modal = null;
    let notifications = 0;
    ui._notifications = {
      error() {
        notifications += 1;
      },
    };
    ui._canRunAnalysis = () => true;
    ui._runAnalysis = () => {
      started.resolve();
      return gate.promise;
    };

    const staleRun = ui._runAnalysisIfValid();
    await started.promise;
    const staleJob = ui._shownJob;

    const currentRequest = ui._startAnalysisRequest();
    const currentData = [{ pageId: 'current-page' }];
    ui._currentPageData = currentData;
    gate.reject(new Error('stale request failed'));
    await staleRun;

    assert.equal(staleJob.state, 'cancelled', 'a superseded run never fails');
    assert.equal(
      ui._previewContainer.querySelector('.status-line'),
      null,
    );
    assert.equal(ui._currentPageData, currentData);
    assert.equal(notifications, 0);
    ui._finishAnalysisRequest(currentRequest);
  });
});

for (const [label, UIClass] of [
  ['Correlation', CorrelationAnalysisUI],
  ['Gene Signature', GeneSignatureUI],
]) {
  test(`${label} stale failure is a cancel once a newer request starts`, { concurrency: false }, async () => {
    await withFakeDOM(async ({ document }) => {
      const gate = deferred();
      const started = deferred();
      const ui = new UIClass({
        comparisonModule: {},
        dataLayer: {},
        multiVariableAnalysis: {},
      });
      ui._resultContainer = attachRoot(document, 'analysis-result');
      let notifications = 0;
      ui._notifications = {
        error() {
          notifications += 1;
        },
      };
      ui._requireOptions = () => ({});
      ui._getRunBlocker = () => null;
      ui._runAnalysisImpl = () => {
        started.resolve();
        return gate.promise;
      };

      const staleRun = ui._runForm();
      await started.promise;
      const staleJob = ui._shownJob;
      const currentRequest = ui._startAnalysisRequest();
      gate.reject(new Error('stale request failed'));
      await staleRun;

      assert.equal(staleJob.state, 'cancelled', 'a superseded run never fails');
      assert.equal(ui._resultContainer.querySelector('.status-line'), null);
      assert.equal(notifications, 0);
      ui._finishAnalysisRequest(currentRequest);
    });
  });
}
