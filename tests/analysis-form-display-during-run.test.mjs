/**
 * A display option changed while a form analysis runs never supersedes the
 * run: the run completes, and its result is drawn with the latest display
 * options. A display redraw is render only (`_redrawForDisplay`), never an
 * analysis request (`ui/analysis-types/base/form-based-analysis.js`). A
 * result made anew, by a run or a redraw, is drawn with the plot options set
 * on the one before it. What lands while a button of the panel is pressed is
 * drawn once the press has ended, or the press would do nothing
 * (`ui/core/press-hold.js`). A run whose panel has no place for its plot (a
 * closed row, a folded window) is done all the same, and its plot is drawn
 * when it has one.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { FormBasedAnalysisUI } from '../assets/js/app/analysis/ui/analysis-types/base/form-based-analysis.js';
import '../assets/js/app/analysis/plots/types/composition-bars.js';
import { defineOptions } from '../assets/js/app/analysis/options/option-schema.js';
import { pressUnderWay } from '../assets/js/app/ui/core/press-hold.js';
import { runForm } from './helpers/run-form.mjs';

// No result container is mounted: staleness has nothing to dim.
globalThis.HTMLElement ??= class HTMLElement {};
// The panels keep their width.
globalThis.ResizeObserver ??= class { observe() {} disconnect() {} };
globalThis.getComputedStyle ??= () => ({ paddingLeft: '0px', paddingRight: '0px', borderLeftWidth: '0px', borderRightWidth: '0px' });

const SCHEMA = defineOptions({
  id: 'probe',
  groups: [{ id: 'display', title: 'Display' }],
  options: [
    { key: 'size', kind: 'number', label: 'Size', tip: 'analysis-signature', group: 'essentials', default: 1 },
    { key: 'scale', kind: 'number', label: 'Scale', tip: 'analysis-signature', group: 'display', default: 1 },
  ],
});

/** What a preview is drawn in. */
const hostInPanel = () => ({ style: {}, parentElement: { clientWidth: 224 } });

function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}

class ProbeUI extends FormBasedAnalysisUI {
  constructor() {
    super({ dataLayer: { state: { pointCount: 3 }, getPages: () => [] }, comparisonModule: null });
    this.gate = deferred();
    this.shown = [];
    this.jobs = [];
  }
  _getTitle() { return 'Probe'; }
  _getOptionsSchema() { return SCHEMA; }
  // Its schema is no analysis's: a result is named as one.
  _analysisName() { return 'markers'; }
  _isDisplayOption(key) { return key === 'scale'; }
  _startAnalysisJob() {
    const job = {
      outcome: null,
      running: true,
      signal: new AbortController().signal,
      step() {},
      subscribe() { return () => {}; },
      succeed() { this.outcome = 'succeeded'; this.running = false; },
      cancel() { this.outcome = 'cancelled'; this.running = false; },
    };
    this.jobs.push(job);
    return job;
  }
  _failAnalysisJob(job, error) { job.outcome = `failed: ${error.message}`; }
  _claimBusy() { return () => {}; }
  async _runAnalysisImpl(options) {
    await this.gate.promise;
    return { data: { size: options.size }, scale: options.scale };
  }
  _rebuildForDisplay(options) {
    return { data: this._lastResult.data, scale: options.scale };
  }
  async _showResult(result) {
    this.shown.push(result.scale);
  }
  async _publishAnalysisResult(result) {
    this._lastResult = result;
  }
}

test('a display option changed mid-run is applied when the run publishes, and the run completes', async () => {
  const ui = new ProbeUI();
  const run = runForm(ui);
  await Promise.resolve();
  // The user changes a display option while the run computes.
  ui._options = { ...ui._requireOptions(), scale: 3 };
  ui._lastResult = { data: { size: 0 }, scale: 1 };
  ui._resultInputs = { options: { size: 0, scale: 1 }, provenance: await ui._currentProvenance({ size: 0, scale: 1 }, null) };
  ui._handleOptionsChanged('scale');
  ui.gate.resolve();
  await run;
  assert.equal(ui.jobs.length, 1);
  assert.equal(ui.jobs[0].outcome, 'succeeded', 'the run is not superseded');
  assert.deepEqual(ui.shown, [1, 3], 'the run draws its result, then the latest display options');
  assert.equal(ui._lastResult.scale, 3);
  assert.equal(ui._resultInputs.options.scale, 3);
});

test('a display redraw after a run starts no analysis request', async () => {
  const ui = new ProbeUI();
  ui.gate.resolve();
  await runForm(ui);
  const intent = ui._activeAnalysisRequestId;
  ui._options = { ...ui._options, scale: 5 };
  ui._handleOptionsChanged('scale');
  await Promise.all([...ui._interactiveTasks]);
  assert.equal(ui._activeAnalysisRequestId, intent);
  assert.deepEqual(ui.shown, [1, 5]);
  assert.equal(ui.jobs.length, 1, 'no second job');
});

test('a result, one not settled yet and a redraw that land while a button of the panel is pressed are drawn once the press has ended', async () => {
  const view = Object.assign(new EventTarget(), { setTimeout });
  const button = { closest: () => null };
  const panel = { contains: node => node === button, ownerDocument: { defaultView: view } };
  const send = type => view.dispatchEvent(Object.defineProperties(new Event(type), {
    target: { value: button }, button: { value: 0 }, isPrimary: { value: true }, pointerId: { value: 1 },
  }));
  // Presses are followed from the first who asks: on the page, long before a run.
  pressUnderWay(panel);
  class SettlingUI extends ProbeUI {
    async _runAnalysisImpl(options, requestId) {
      await this._showProvisional({ data: { size: 0 }, scale: 0 }, requestId);
      this.shown.push('settling');
      return super._runAnalysisImpl(options);
    }
  }
  const ui = new SettlingUI();
  ui._container = panel;
  ui.gate.resolve();
  /** What is shown at the end of a press during which `land` lands its draw, and once it is drawn. */
  const pressed = async land => {
    send('pointerdown');
    const landing = land();
    for (let turn = 0; turn < 20; turn++) await new Promise(resolve => setImmediate(resolve));
    const during = [...ui.shown];
    send('click');
    await landing;
    return [during, [...ui.shown]];
  };
  assert.deepEqual(await pressed(() => runForm(ui)), [[], [0, 'settling', 1]]);
  const shown = [...ui.shown];
  assert.deepEqual(await pressed(() => {
    ui._options = { ...ui._options, scale: 5 };
    ui._handleOptionsChanged('scale');
    return Promise.all([...ui._interactiveTasks]);
  }), [shown, [...shown, 5]]);
  // Pressed between the first of a run's two draws and the second.
  ui.gate = deferred();
  const run = runForm(ui);
  for (let turn = 0; turn < 20; turn++) await new Promise(resolve => setImmediate(resolve));
  const settling = [...shown, 5, 0, 'settling'];
  assert.deepEqual(ui.shown, settling);
  assert.deepEqual(await pressed(() => {
    ui.gate.resolve();
    return run;
  }), [settling, [...settling, 5]]);
});

test('a plot keeps the look it was given through a run and a redraw, and what the form decides is the new result\'s', async () => {
  class PlottedUI extends ProbeUI {
    async _runAnalysisImpl(options) {
      return { plotType: this.plot ?? 'composition-bars', data: { size: options.size }, scale: options.scale, options: { cutoff: options.size } };
    }
    _rebuildForDisplay(options) { return { ...this._lastResult, options: { cutoff: options.size }, scale: options.scale }; }
    async _showResult(result) {
      this.shown.push(structuredClone(result.options));
      const chosen = this.chosenWhileDrawn;
      this.chosenWhileDrawn = undefined;
      if (chosen !== undefined) await this._applyPlotOptionChange('view', chosen);
    }
  }
  const ui = new PlottedUI();
  assert.deepEqual(ui.getPlotOptions(), [], 'no result, no plot');
  await runForm(ui);
  // How it can be drawn is read with the options (`analysis.<name>.get`): a caller who sees no window has no other list.
  assert.deepEqual(ui.getPlotOptions().find(({ option }) => option === 'view'), {
    option: 'view', value: 'bars', choices: [{ value: 'bars', label: 'Stacked bars' }, { value: 'strips', label: 'Per sample' }],
  });
  // The bars of a composition shown as one strip a sample, as the options column or an agent sets it.
  ui._lastResult.options = { ...ui._lastResult.options, view: 'strips' };
  ui._options = { ...ui._requireOptions(), size: 7 };
  await runForm(ui);
  ui._options = { ...ui._options, scale: 5 };
  ui._handleOptionsChanged('scale');
  await Promise.all([...ui._interactiveTasks]);
  assert.deepEqual(ui.shown, [{ cutoff: 1 }, { cutoff: 7, view: 'strips' }, { cutoff: 7, view: 'strips' }]);
  assert.equal(ui.getPlotOptions().find(({ option }) => option === 'view').value, 'strips');
  // Chosen while a redraw is drawn, or a run's result: the last word all the same, drawn and published.
  ui.shown = [];
  ui.chosenWhileDrawn = 'bars';
  ui._options = { ...ui._options, scale: 6 };
  ui._handleOptionsChanged('scale');
  await Promise.all([...ui._interactiveTasks]);
  assert.deepEqual([ui.shown, ui.getLastResult().options], [[{ cutoff: 7, view: 'strips' }, { cutoff: 7, view: 'bars' }], { cutoff: 7, view: 'bars' }]);
  ui.shown = [];
  ui.chosenWhileDrawn = 'strips';
  await runForm(ui);
  assert.deepEqual([ui.shown, ui.getLastResult().options], [[{ cutoff: 7, view: 'bars' }, { cutoff: 7, view: 'strips' }], { cutoff: 7, view: 'strips' }]);
  // Another plot offers other options: it starts with its own.
  ui.plot = 'another';
  await runForm(ui);
  assert.deepEqual(ui.shown.at(-1), { cutoff: 7 });
});

test('what is written on a plot stays while its results are of the same thing, and goes when one is of another', async () => {
  class PlottedUI extends ProbeUI {
    async _runAnalysisImpl(options) {
      return { plotType: 'composition-bars', title: this.title ?? 'Cell types by sex', data: { size: options.size }, options: {} };
    }
    async _showResult(result) { this.shown.push(structuredClone(result.options)); }
  }
  const ui = new PlottedUI();
  ui.gate.resolve();
  await runForm(ui);
  const written = { title: 'Figure 2', yName: 'Share of cells', yTo: 40 };
  ui._lastResult.options = { ...ui._lastResult.options, ...written, view: 'strips' };
  ui._options = { ...ui._requireOptions(), size: 7 };
  await runForm(ui);
  assert.deepEqual(ui.shown.at(-1), { ...written, view: 'strips' }, 'another number of the same comparison');
  ui.title = 'Cell types by age';
  await runForm(ui);
  assert.deepEqual(ui.shown.at(-1), { view: 'strips' }, 'its look alone');
});

test('a plot drawn again for a changed option answers the pointer as it did', async () => {
  const presses = () => {};
  class PlottedUI extends ProbeUI {
    _marksOf(result, plotType) { return result === this._lastResult && plotType === 'composition-bars' ? presses : null; }
  }
  const ui = new PlottedUI();
  const painted = [];
  ui._previewPlotHost = hostInPanel();
  ui._plotPanel = { hasPreview: true, paint: async (which, { options, onRendered }) => { painted.push([which, options.view, onRendered]); return {}; } };
  ui._lastResult = { plotType: 'composition-bars', data: { size: 1 }, options: {} };
  await ui._rerenderAfterOptionChange(ui._optionRenderRevision, { view: 'strips' });
  assert.deepEqual(painted, [['preview', 'strips', presses]]);
  assert.equal(ui.getLastResult().options.view, 'strips');
});

/** The panel in a closed row until `open()`: a plot waits for its place, as `PlotRenderSlot` does. */
class ClosedUI extends ProbeUI {
  constructor() {
    super();
    this.place = deferred();
    this.failure = null;
    this.busy = 0;
    this._resultContainer = { classList: { add() {}, remove() {}, toggle() {} } };
    let asked = 0;
    const draw = async ({ isCurrent, onWaiting = () => {}, drawing }) => {
      const mine = ++asked;
      if (this.place !== null) {
        onWaiting();
        await this.place.promise;
      }
      if (mine !== asked || !isCurrent()) return null;
      if (this.failure !== null) throw this.failure;
      this.shown.push(drawing.pageData.size);
      this.look = drawing.options.view;
      return {};
    };
    this._plotPanel = { hasPreview: true, render: draw, paint: (_view, drawing, { isCurrent }) => draw({ drawing, isCurrent }) };
  }
  open() {
    this.place.resolve();
    this.place = null;
    return nextTurn();
  }
  _claimBusy() {
    this.busy += 1;
    return () => { this.busy -= 1; };
  }
  _previewHostFor() { return (this._previewPlotHost ??= hostInPanel()); }
  async _runAnalysisImpl(options) { return { plotType: 'composition-bars', data: { size: options.size }, options: {} }; }
  _rebuildForDisplay(options) { return { ...this._lastResult, scale: options.scale }; }
  _showResult(result, requestId) { return this._renderPreviewPlot({ result, requestId, containerId: 'probe' }); }
  run(size) {
    this._options = { ...this._requireOptions(), size };
    return runForm(this);
  }
}

const nextTurn = () => new Promise(resolve => { setImmediate(resolve); });

test('a run whose panel is closed is done: its result is kept and its job ended, and the plot is drawn when the panel opens', async () => {
  const ui = new ClosedUI();
  await ui.run(4);
  assert.equal(ui.jobs[0].outcome, 'succeeded');
  assert.deepEqual([ui.getLastResult().data.size, ui.isLoading(), ui.busy, ui.shown], [4, false, 0, []], 'nothing is under way, and nothing drawn yet');
  await ui.open();
  assert.deepEqual(ui.shown, [4], 'drawn once');
});

test('a result still to be drawn outlives a run that is canceled, and gives way to the next result', async () => {
  const ui = new ClosedUI();
  await ui.run(4);
  const compute = ui._runAnalysisImpl;
  const gate = deferred();
  ui._runAnalysisImpl = async options => { await gate.promise; return compute(options); };
  const canceled = ui.run(5);
  await nextTurn();
  ui._invalidateAnalysisRequest();
  gate.resolve();
  await canceled;
  await ui.open();
  assert.deepEqual(ui.shown, [4], 'the result kept is the one drawn');

  ui.place = deferred();
  await ui.run(6);
  ui._options = { ...ui._options, scale: 2 };
  ui._handleOptionsChanged('scale');
  await Promise.all([...ui._interactiveTasks]);
  assert.equal(ui.getLastResult().scale, 2, 'a display option is applied without a place too');
  await ui.open();
  assert.deepEqual(ui.shown, [4, 6]);
});

test('a look chosen while a plot waits for its panel is what it is drawn with', async () => {
  class SlowUI extends ClosedUI {
    // A preview asks its room, or how its groups lie, before it is drawn.
    async _showResult(result, requestId) {
      await nextTurn();
      return super._showResult(result, requestId);
    }
  }
  const ui = new SlowUI();
  await ui.run(4);
  const chosen = ui._applyPlotOptionChange('view', 'strips');
  await nextTurn();
  await nextTurn();
  await ui.open();
  await chosen;
  assert.deepEqual([ui.look, ui.getLastResult().options.view], ['strips', 'strips']);
});

test('a plot that fails once its panel opens is said, and its result leaves the panel', async () => {
  const ui = new ClosedUI();
  const said = [];
  ui._notifications = { error: (message, { title }) => said.push([message, title]) };
  ui._publishDerivedResultsSafely = () => {};
  ui._hideResult = () => {};
  await ui.run(4);
  ui.failure = new Error('No room for the plot');
  await ui.open();
  assert.equal(ui.getLastResult(), null);
  assert.equal(said.length, 1);
});
