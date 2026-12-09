/**
 * Contract: the plot panel (`app/analysis/ui/components/plot-panel.js`), the one
 * preview, expanded view and export of every analysis and of Compute's
 * diagnostics. A destroyed panel draws nothing; a superseded draw is
 * dropped and the plot shown stays until the newest commits; an export
 * holds the plot it exports, so a redraw waits for it; a closing view waits
 * for its running draw before its plot is purged, and its owner hears the
 * close once, as it begins; teardown waits for every close still running;
 * the exports read the open view, else the preview, and a refused export
 * writes nothing.
 *
 * Drawn in the modal's own fake DOM (`helpers/fake-analysis-modal-dom.mjs`),
 * its elements given a box and the two DOM calls a render slot makes that
 * the modal does not (`append`, `remove`).
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { createPlotPanel } from '../assets/js/app/analysis/ui/components/plot-panel.js';
import { PlotRegistry } from '../assets/js/app/analysis/shared/plot-registry-utils.js';
import { deferred, settleMicrotasks, withControlledTimers, withFakeDOM } from './helpers/fake-analysis-modal-dom.mjs';

const PROBE = 'plot-panel-probe';

/** What the probe plot drew, in order; a draw waits on `gates[label]` when there is one. */
const drawn = [];
const gates = new Map();
const started = new Map();

assert.equal(PlotRegistry.register({
  id: PROBE,
  name: 'Panel probe',
  supportedTypes: ['continuous'],
  async render(pageData, options, candidate) {
    const label = options.label;
    started.get(label)?.resolve(candidate);
    await gates.get(label)?.promise;
    candidate.dataset = { label };
    drawn.push(label);
    return candidate;
  }
}), true);

const probe = label => ({ plotType: PROBE, pageData: [{ pageName: 'page', values: [1] }], options: { label } });

function gate(label) {
  const opened = deferred();
  const begun = deferred();
  gates.set(label, opened);
  started.set(label, begun);
  return { open: () => opened.resolve(), started: begun.promise };
}

function notifications() {
  const said = [];
  return {
    said,
    error: (text) => said.push(['error', text]),
    success: (text) => said.push(['success', text]),
    warning: (text) => said.push(['warning', text])
  };
}

/**
 * The images Plotly is asked for (`toImage`), each with the name of the file
 * the app then downloads (the anchor `utils/download.js` clicks).
 */
function imageRecorder(downloads) {
  return async (target, { format, width, height, scale, imageDataOnly }) => {
    downloads.push({ label: target.dataset?.label, format, width, height, scale, imageDataOnly });
    return format === 'svg' ? '<svg xmlns="http://www.w3.org/2000/svg"/>' : 'iVBORw0KGgo=';
  };
}

/** The fake DOM, with a laid-out box on every element and the slot's DOM calls; Plotly's images and the app's downloads recorded. */
async function withPanelDOM(run) {
  drawn.length = 0;
  gates.clear();
  started.clear();
  await withControlledTimers(async ({ runAllTimers }) => {
    await withFakeDOM(async ({ document }) => {
      const element = Object.getPrototypeOf(document.createElement('div'));
      Object.defineProperty(element, 'clientWidth', { configurable: true, get() { return 300; } });
      Object.defineProperty(element, 'clientHeight', { configurable: true, get() { return 180; } });
      element.append = function append(child) { return this.appendChild(child); };
      element.remove = function remove() { this.parentNode?.removeChild(this); };
      document.head = document.createElement('head');
      document.getElementById = () => null;
      const hadObserver = 'MutationObserver' in globalThis;
      const observer = globalThis.MutationObserver;
      globalThis.MutationObserver = class { observe() {} disconnect() {} };
      const downloads = [];
      window.Plotly.toImage = imageRecorder(downloads);
      element.click = function click() {
        if (this.tagName === 'A') downloads.at(-1).file = this.download;
      };
      const host = document.createElement('div');
      document.body.appendChild(host);
      try {
        await run({ document, host, downloads, runAllTimers });
      } finally {
        delete element.append;
        delete element.remove;
        delete element.click;
        delete element.clientWidth;
        delete element.clientHeight;
        if (hadObserver) globalThis.MutationObserver = observer;
        else delete globalThis.MutationObserver;
      }
    });
  });
}

test('a preview keeps the plot shown until the newest draw commits; a superseded draw is dropped; a destroyed panel draws nothing', async () => {
  await withPanelDOM(async ({ host }) => {
    const panel = createPlotPanel({ notifications: notifications(), fileName: 'probe' });
    assert.notEqual(await panel.render({ host, height: 180, minWidth: 260, drawing: probe('first') }), null);
    assert.equal(host.style.height, '180px');
    assert.equal(host.style.minWidth, '260px');

    const slow = gate('slow');
    let current = true;
    const superseded = panel.render({ host, isCurrent: () => current, drawing: probe('slow') });
    await slow.started;
    const newest = panel.render({ host, drawing: probe('newest') });
    current = false;
    slow.open();
    assert.equal(await superseded, null, 'the superseded draw is not committed');
    const committed = await newest;
    assert.equal(committed.dataset.label, 'newest');
    assert.deepEqual(host.children.map(child => child.dataset?.label), ['newest'], 'one plot in the preview');

    await panel.destroy();
    assert.equal(panel.destroy(), panel.destroy(), 'teardown settles once');
    assert.equal(await panel.render({ host, drawing: probe('late') }), null);
    assert.equal(await panel.paint('preview', probe('late')), null);
    assert.equal(drawn.includes('late'), false);
    assert.equal(host.children.length, 0, 'its plot purged and removed');
  });
});

test('a preview drawn in another host takes a new slot, and the previous one is destroyed', async () => {
  await withPanelDOM(async ({ document, host }) => {
    const panel = createPlotPanel({ notifications: notifications(), fileName: 'probe' });
    await panel.render({ host, drawing: probe('a') });
    const other = document.createElement('div');
    document.body.appendChild(other);
    await panel.render({ host: other, drawing: probe('b') });
    assert.equal(host.children.length, 0);
    assert.equal(other.children.length, 1);
    await panel.render({ drawing: probe('c') });
    assert.deepEqual(other.children.map(child => child.dataset?.label), ['c'], 'a draw with no host draws in the latest');
    assert.equal(host.children.length, 0);
    await panel.destroy();
  });
});

test('an export holds the plot it exports: a redraw commits after it, and the file is the plot shown when it began', async () => {
  await withPanelDOM(async ({ host, downloads }) => {
    const said = notifications();
    const panel = createPlotPanel({ notifications: said, fileName: () => 'markers_analysis' });
    await assert.rejects(panel.exportPNG(), /PNG export requires a drawn plot/);
    await panel.render({ host, drawing: probe('shown') });

    const exportGate = deferred();
    const exportStarted = deferred();
    const recorded = imageRecorder(downloads);
    window.Plotly.toImage = async (target, options) => {
      exportStarted.resolve();
      await exportGate.promise;
      return recorded(target, options);
    };
    const exporting = panel.exportSVG();
    await exportStarted.promise;
    const redraw = panel.render({ host, drawing: probe('next') });
    await settleMicrotasks(24);
    assert.equal(host.children.filter(child => child.dataset?.label === 'shown').length, 1, 'the exported plot stays while it is written');
    exportGate.resolve();
    await exporting;
    await redraw;
    assert.deepEqual(downloads, [{ label: 'shown', format: 'svg', width: 1200, height: 800, scale: 1, imageDataOnly: true, file: 'markers_analysis.svg' }]);
    assert.deepEqual(said.said, [['success', 'Plot exported as SVG']]);
    await panel.destroy();
  });
});

test('the expanded view: drawn on Expand, its exports read it, a refused export writes nothing, and its close waits for its running draw', async () => {
  await withPanelDOM(async ({ host, downloads, runAllTimers }) => {
    const said = notifications();
    const closes = [];
    let refuse = false;
    let tables = 0;
    const panel = createPlotPanel({
      notifications: said,
      fileName: 'probe',
      title: () => 'Probe',
      draw: ({ view }) => probe(view),
      side: modal => { modal._statsContent.textContent = 'stats'; },
      table: () => { tables += 1; return null; },
      refuseExport: async () => refuse,
      onClose: modal => closes.push(modal)
    });
    await panel.render({ host });
    const opening = panel.expand();
    await settleMicrotasks();
    runAllTimers();
    assert.equal(await opening, true);
    const modal = panel.modal;
    assert.equal(modal._title.textContent, 'Probe');
    assert.equal(modal._statsContent.textContent, 'stats');
    assert.equal(modal._body.getAttribute('aria-busy'), null, 'not left busy');

    await panel.exportPNG();
    assert.equal(downloads.at(-1).label, 'expanded', 'the open view is exported, not the preview');
    refuse = true;
    await panel.exportPNG();
    await panel.exportCSV();
    assert.equal(downloads.length, 1);
    assert.equal(tables, 0, 'a refused CSV reads no table');
    refuse = false;
    await panel.exportCSV();
    assert.equal(tables, 1);

    // A redraw is running when the view closes: its plot is purged once the draw settles.
    const slow = gate('again');
    const redraw = panel.redrawExpanded({ fill: () => panel.paint('expanded', probe('again')) });
    const candidate = await slow.started;
    const closing = panel.closeExpanded();
    await settleMicrotasks(24);
    assert.equal(panel.modal, null, 'no longer open once its close begins');
    assert.deepEqual(closes, [modal], 'its owner hears it as it begins');
    assert.equal(modal._cleanupDone, false, 'its teardown waits for the draw');
    slow.open();
    await redraw;
    await settleMicrotasks();
    runAllTimers();
    await closing;
    assert.equal(modal._cleanupDone, true);
    assert.equal(candidate.isConnected, false);
    assert.deepEqual(closes, [modal], 'once');

    await panel.exportPNG();
    assert.equal(downloads.at(-1).label, 'preview', 'with no view open, the preview is exported');
    await panel.destroy();
  });
});

test('an expanded view offers only the panes that hold something once a fill has drawn it, whichever fill; one that drew nothing leaves them as they were', async () => {
  await withPanelDOM(async ({ document, host, runAllTimers }) => {
    let notes = [];
    let pick = null;
    let stats = false;
    const panel = createPlotPanel({
      notifications: notifications(),
      fileName: 'probe',
      draw: ({ view }) => probe(view),
      controls: options => { options.replaceChildren?.(); if (pick !== null) options.appendChild(pick); },
      side: modal => {
        for (const content of [modal._statsContent, modal._annotationsContent]) for (const child of [...content.children]) content.removeChild(child);
        if (stats) modal._statsContent.appendChild(document.createElement('table'));
        for (const note of notes) modal._annotationsContent.appendChild(Object.assign(document.createElement('p'), { textContent: note }));
      },
    });
    await panel.render({ host });
    const opening = panel.expand();
    await settleMicrotasks();
    runAllTimers();
    assert.equal(await opening, true);
    const modal = panel.modal;
    const offered = () => ['options', 'stats', 'annotations'].filter(pane => modal._content.getAttribute(`data-${pane}`) !== 'none');
    // Nothing to choose, no numbers and nothing said: no pane is offered beside or under the plot.
    assert.deepEqual(offered(), []);
    // Drawn again with a pick, a table and a note: each is offered.
    pick = document.createElement('select');
    stats = true;
    notes = ['It flags no cell there.'];
    const redrawing = panel.redrawExpanded();
    await settleMicrotasks();
    runAllTimers();
    assert.equal(await redrawing, true);
    assert.deepEqual(offered(), ['options', 'stats', 'annotations']);
    // A custom fill is held to the same rule; one that drew nothing leaves the panes as they were.
    assert.equal(await panel.redrawExpanded({ fill: async view => { view._statsContent.removeChild(view._statsContent.children[0]); return true; } }), true);
    assert.deepEqual(offered(), ['options', 'annotations']);
    assert.equal(await panel.redrawExpanded({ fill: async view => { view._annotationsContent.removeChild(view._annotationsContent.children[0]); return false; } }), false);
    assert.deepEqual(offered(), ['options', 'annotations']);
    // Its close runs on the modal's timers.
    const closing = panel.closeExpanded();
    await settleMicrotasks(24);
    runAllTimers();
    await closing;
    await panel.destroy();
  });
});

test('a view whose draw fails is closed and the failure rejects; one closed while it opens draws nothing', async () => {
  await withPanelDOM(async ({ document, runAllTimers }) => {
    const panel = createPlotPanel({ notifications: notifications(), fileName: 'probe' });
    const failure = new Error('the plot could not be drawn');
    const failing = panel.expand({ fill: async () => { throw failure; } });
    await settleMicrotasks();
    runAllTimers();
    await assert.rejects(failing, error => error === failure);
    assert.equal(panel.modal, null);

    document.onDialogFocusedWhileOpening = dialog => dialog.close();
    let fills = 0;
    const closedWhileOpening = panel.expand({ fill: async () => { fills += 1; return true; } });
    await settleMicrotasks();
    runAllTimers();
    assert.equal(await closedWhileOpening, false);
    assert.equal(fills, 0);
    document.onDialogFocusedWhileOpening = null;
    await panel.destroy();
  });
});

test('teardown waits for a close still running, then the view is gone', async () => {
  await withPanelDOM(async ({ runAllTimers }) => {
    const panel = createPlotPanel({ notifications: notifications(), fileName: 'probe' });
    const opening = panel.expand({ fill: modal => panel.paint('expanded', probe('view')).then(() => modal !== null) });
    await settleMicrotasks();
    runAllTimers();
    await opening;
    const modal = panel.modal;
    const slow = gate('closing-draw');
    const draw = panel.paint('expanded', probe('closing-draw'));
    await slow.started;
    const closing = panel.closeExpanded();
    let destroyed = false;
    const destroying = panel.destroy().then(() => { destroyed = true; });
    await settleMicrotasks(24);
    assert.equal(destroyed, false, 'teardown waits for the close');
    slow.open();
    await draw;
    await settleMicrotasks();
    runAllTimers();
    await closing;
    await destroying;
    assert.equal(modal._cleanupDone, true);
    assert.equal(panel.modal, null);
  });
});
