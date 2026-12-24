/**
 * Contract: the plot panel (`app/analysis/ui/components/plot-panel.js`), the one
 * preview, expanded view and export of every analysis and of Compute's
 * diagnostics. A destroyed panel draws nothing; a superseded draw is
 * dropped and the plot shown stays until the newest commits; an image file is
 * of the plot shown when it was asked for, in the view the person made of it,
 * drawn from its drawing at its printed size and on paper, whatever is drawn
 * meanwhile; a closing view waits
 * for its running draw before its plot is purged, and its owner hears the
 * close once, as it begins; teardown waits for every close still running;
 * the exports read the open view, else the preview, and a refused export
 * writes nothing. What a press did is said on the open view's one line, and
 * in a card only where no view is open.
 *
 * Drawn in the modal's own fake DOM (`helpers/fake-analysis-modal-dom.mjs`),
 * its elements given a box.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { createPlotPanel } from '../assets/js/app/analysis/ui/components/plot-panel.js';
import { notSavedYet } from '../assets/js/app/analysis/ui/components/press-answer.js';
import { GeneUnavailableError } from '../assets/js/app/utils/gene-lookup.js';
import { createPlotFileSize } from '../assets/js/app/analysis/ui/components/export.js';
import { plotFileSize, setPlotFileSize } from '../assets/js/app/analysis/shared/plot-file-size.js';
import { PAPER_PLOT_THEME, getPlotTheme, inThemeOf } from '../assets/js/app/analysis/shared/plot-theme.js';
import { PlotRegistry } from '../assets/js/app/analysis/shared/plot-registry-utils.js';
import { ActionRefused } from '../assets/js/app/actions/dispatcher.js';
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
  exportCSV() { return { rows: [], columns: [] }; },
  leastSize: (_pageData, { width }, { least }) => ({ width: least?.width ?? width, height: least?.height ?? 0 }),
  async render(pageData, options, candidate) {
    const label = options.label;
    started.get(label)?.resolve(candidate);
    await gates.get(label)?.promise;
    candidate.dataset = { label };
    // What Plotly leaves on a drawn plot, with what a person changed on it.
    candidate.layout = inThemeOf(candidate, () => ({ xaxis: {}, paper_bgcolor: getPlotTheme().plotBg }));
    candidate.data = [{}, {}];
    candidate._context = {};
    candidate._fullLayout = { xaxis: {}, _preGUI: {}, _tracePreGUI: {} };
    candidate._fullData = [{ index: 0, uid: 'a' }, { index: 1, uid: 'b' }];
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
 * The images Plotly is asked for (`toImage`), each with the ground its plot was
 * drawn on, what was changed on it after, its text and the name of the file the app then
 * downloads (the anchor `utils/download.js` clicks).
 */
function imageRecorder(downloads) {
  return async (target, { format, width, height }) => {
    downloads.push({ label: target.dataset?.label, format, width, height, ground: target.layout.paper_bgcolor, changed: target.changed ?? [] });
    return `<svg class="main-svg" xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"></svg>`;
  };
}

/** The fake DOM, with a laid-out box on every element; Plotly's images and the app's downloads recorded. */
async function withPanelDOM(run) {
  drawn.length = 0;
  gates.clear();
  started.clear();
  await withControlledTimers(async ({ runAllTimers }) => {
    await withFakeDOM(async ({ document }) => {
      const element = Object.getPrototypeOf(document.createElement('div'));
      Object.defineProperty(element, 'clientWidth', { configurable: true, get() { return 300; } });
      Object.defineProperty(element, 'clientHeight', { configurable: true, get() { return 180; } });
      document.head = document.createElement('head');
      document.getElementById = () => null;
      const hadObserver = 'MutationObserver' in globalThis;
      const observer = globalThis.MutationObserver;
      globalThis.MutationObserver = class { observe() {} disconnect() {} };
      const downloads = [];
      window.Plotly.toImage = imageRecorder(downloads);
      window.Plotly.relayout = async (target, update) => { (target.changed ??= []).push(update); };
      window.Plotly.restyle = async (target, update, traces) => { (target.changed ??= []).push([update, traces]); };
      const { createObjectURL } = URL;
      URL.createObjectURL = blob => { downloads.at(-1).blob = blob; return 'blob:file'; };
      element.click = function click() {
        if (this.tagName === 'A') downloads.at(-1).file = this.download;
      };
      const host = document.createElement('div');
      document.body.appendChild(host);
      try {
        await run({ document, host, downloads, runAllTimers });
      } finally {
        URL.createObjectURL = createObjectURL;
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
    host.style.height = '320px';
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
    assert.deepEqual([host.style.height, host.style.minWidth], ['320px', ''], 'a plot with no size of its own has the host\'s, not the last plot\'s');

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

test('a preview dropped for something else in its place is gone: none to draw again or to export, until the next one', async () => {
  await withPanelDOM(async ({ host }) => {
    const panel = createPlotPanel({ notifications: notifications(), fileName: 'probe' });
    await panel.dropPreview();
    await panel.render({ host, drawing: probe('a') });
    assert.equal(panel.hasPreview, true);
    await panel.dropPreview();
    assert.equal(panel.hasPreview, false);
    assert.equal(host.children.length, 0, 'its plot purged and removed');
    await assert.rejects(panel.withCommittedPlot(() => {}), { code: 'plot-not-drawn' });
    await panel.render({ host, drawing: probe('b') });
    assert.equal(panel.hasPreview, true);
    assert.deepEqual(host.children.map(child => child.dataset?.label), ['b']);
    await panel.destroy();
  });
});

test('an image file is of the plot shown when it was asked for: drawn from its drawing at its printed size, on paper, in the view the person made of it, whatever is drawn meanwhile; one of a result of another version of Cellucid says so', async () => {
  await withPanelDOM(async ({ host, downloads }) => {
    const said = notifications();
    let name = 'cd4_vs_cd8';
    const made = { words: 'Made with Leiden of "another" version', reason: 'Made with Leiden of "another" version: Run again.' };
    let otherVersion = made;
    const panel = createPlotPanel({ notifications: said, fileName: () => name, title: () => 'CD4 T vs <CD8 T>', otherVersion: () => otherVersion });
    const size = plotFileSize();
    await panel.exportPNG();
    assert.deepEqual(said.said.splice(0), [['error', 'PNG not saved. There is no drawn plot']]);
    const shown = await panel.render({ host, drawing: probe('shown') });
    // Zoomed in x, and the second group switched off in the legend: as Plotly's own controls leave them.
    shown.layout.xaxis.range = [-4, 4];
    shown._fullLayout._preGUI = { 'xaxis.range[0]': null, 'xaxis.range[1]': null };
    shown.data[1].visible = 'legendonly';
    shown._fullLayout._tracePreGUI = { b: { visible: null } };

    setPlotFileSize({ width: 89, height: 60, dpi: 600 });
    try {
      const exporting = panel.exportSVG();
      name = 'the next';
      otherVersion = null;
      await panel.render({ host, drawing: probe('next') });
      await exporting;
    } finally {
      setPlotFileSize(size);
    }
    assert.deepEqual(host.children.map(child => child.dataset?.label), ['next']);
    const [{ blob, changed, ...file }] = downloads;
    assert.deepEqual(file, { label: 'shown', format: 'svg', width: 432, height: 292, ground: PAPER_PLOT_THEME.plotBg, file: 'cd4_vs_cd8.svg' });
    assert.deepEqual(changed, [[{ visible: 'legendonly' }, [1]], { 'xaxis.range[0]': -4, 'xaxis.range[1]': 4 }]);
    const svg = await blob.text();
    assert.match(svg, /^<svg [^>]*width="88\.9mm" height="60\.09mm" viewBox="0 0 432 292"><title>CD4 T vs &lt;CD8 T&gt;<\/title><desc>Made with Leiden of &quot;another&quot; version\.<\/desc>/, 'it says its size in mm, what it shows and what made it');
    assert.deepEqual(said.said, [['warning', `SVG saved. ${made.reason}`]]);
    await panel.exportSVG();
    assert.ok(!(await downloads.at(-1).blob.text()).includes('<desc>'));
    assert.deepEqual(said.said.at(-1), ['success', 'SVG saved.'], 'a plot of this version\'s result needs no word');
    await panel.destroy();
  });
});

test('the size a plot\'s files are saved at: a side that is no length is refused on its box, which keeps it until that side is another', async () => {
  await withPanelDOM(async ({ document }) => {
    const element = Object.getPrototypeOf(document.createElement('input'));
    element.setCustomValidity = function setCustomValidity(message) { this.validationMessage = message; };
    const size = plotFileSize();
    const { root, stop } = createPlotFileSize();
    try {
      const [width, height] = root.children.filter(child => child.tagName === 'INPUT');
      const type = (input, text) => {
        input.value = text;
        input.dispatchEvent({ type: 'change' });
      };
      for (const typed of ['wide', '0', '-4', '']) {
        type(width, typed);
        assert.deepEqual([width.value, width.getAttribute('aria-invalid'), plotFileSize()], [typed, 'true', size]);
        assert.match(width.title, new RegExp(`over 0; the files keep ${size.width} mm`));
      }
      // The other side is taken beside it.
      type(height, '80,5');
      assert.deepEqual([width.value, height.value, plotFileSize().height], ['', '80.5', 80.5]);
      setPlotFileSize({ ...size, width: 89 });
      assert.deepEqual([width.value, width.getAttribute('aria-invalid')], ['89', null]);
    } finally {
      stop();
      setPlotFileSize(size);
      delete element.setCustomValidity;
    }
  });
});

test('the expanded view: drawn on Expand, its exports read it and answer on its one line, a refused export writes nothing, and its close waits for its running draw', async () => {
  await withPanelDOM(async ({ document, host, downloads, runAllTimers }) => {
    const said = notifications();
    const closes = [];
    let refused = null;
    let tables = 0;
    let added = null;
    const panel = createPlotPanel({
      notifications: said,
      fileName: 'probe',
      title: () => 'Probe',
      draw: ({ view }) => probe(view),
      side: modal => { modal._statsContent.textContent = 'stats'; },
      table: () => { tables += 1; if (tables === 2) throw new Error('its rows are gone'); return null; },
      whyNotSaved: async () => refused,
      toFigure: async how => added(how),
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

    await panel.exportSVG();
    assert.equal(downloads.at(-1).label, 'expanded', 'the open view is exported, not the preview');
    /** What the view's line says, its tone, and whether it leads on. */
    const answered = () => {
      const [row] = modal._answers.root.children;
      const [line] = row.children;
      return [line.textContent, line.dataset.tone, row.children.at(-1).hidden];
    };
    assert.deepEqual(answered(), ['SVG saved', 'success', true]);
    refused = notSavedYet('SVG', 'It is out of date: Run again to save it.');
    await panel.exportSVG();
    assert.deepEqual(answered(), ['SVG not saved', 'warning', true]);
    await panel.exportCSV();
    assert.equal(downloads.length, 1);
    assert.equal(tables, 0, 'a refused CSV reads no table');
    refused = null;
    await panel.exportCSV();
    assert.equal(tables, 1);
    assert.equal(answered()[0], '', 'there was no table to save');
    await panel.exportCSV();
    assert.deepEqual(answered(), ['CSV not saved', 'danger', true]);

    added = async () => ({ outcome: { letter: 'b', title: 'Probe' } });
    await panel.addToFigure();
    assert.deepEqual(answered(), ['Now panel b', 'success', false], 'and leads to the figure page');
    added = async ({ onFailure }) => { onFailure('There is no plot.', new ActionRefused('There is no plot.', { code: 'analysis-plot-not-drawn' })); return null; };
    await panel.addToFigure();
    assert.deepEqual(answered(), ['Not added', 'warning', true]);

    // A name of the view colors the cells it hides: the view says so.
    const name = document.createElement('button');
    modal._statsContent.append(name);
    await panel.colorMap(name, 'CD3E', async () => ({}));
    assert.deepEqual(answered(), ['Map colored by CD3E', 'success', true]);
    await panel.colorMap(name, 'CD3E', async ({ onFailure }) => { onFailure('CD3E is not a gene in this dataset.', new GeneUnavailableError('CD3E', { kind: 'absent' })); return null; });
    assert.deepEqual(answered(), ['Map not colored', 'warning', true]);
    await panel.colorMap(name, 'CD3E', async () => null);
    assert.equal(answered()[0], '', 'another choice took its place, and the view was not asked for it');
    let supersede = null;
    const older = panel.colorMap(name, 'CD3E', () => new Promise(resolve => { supersede = () => resolve(null); }));
    assert.equal(answered()[0], 'Coloring…');
    await panel.colorMap(name, 'CD4', async () => ({}));
    supersede();
    await older;
    assert.equal(answered()[0], 'Map colored by CD4', 'the newer press has the line');
    // One pressed in the panel stands beside the cells.
    const beside = document.createElement('button');
    host.append(beside);
    await panel.colorMap(beside, 'CD8A', async how => { assert.deepEqual(how, {}, 'its failure has its card'); return {}; });
    assert.equal(answered()[0], 'Map colored by CD4');
    assert.deepEqual(said.said, [], 'no card stands over the view');

    // The plot has the room its type asks of its data and options in the view, and follows a drawing that asks for less.
    const roomFor = async least => {
      await panel.paint('expanded', { ...probe('expanded'), options: { label: 'expanded', least } });
      const { minHeight, minWidth } = modal._plotContainer.style;
      return [minHeight, minWidth];
    };
    assert.deepEqual(await roomFor({ width: 420.2, height: 900.5 }), ['901px', '421px']);
    assert.deepEqual(await roomFor({ width: 300, height: 40 }), ['40px', '']);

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

    await panel.exportSVG();
    assert.equal(downloads.at(-1).label, 'preview', 'with no view open, the preview is exported');
    assert.deepEqual(said.said, [['success', 'SVG saved.']], 'and a card says it');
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
