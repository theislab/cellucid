/**
 * Plotly calls on one plot run one at a time, in the order asked
 * (`assets/js/app/analysis/plots/plot-calls.js`).
 *
 * A Plotly call goes on across tasks (a draw's sliced steps, the images it
 * waits for, a resize's 100 ms), and a call that starts on a plot while
 * another is under way draws from a mix of the two. Here Plotly is a
 * stand-in whose calls end only when the test ends them, so a call that
 * overlaps another on the same plot is seen. The case is the one a person
 * meets: a plot's host resized, and the plot drawn again (a scrolled
 * heatmap's key) while its slot lays it out at the new size.
 *
 * What a person does on a plot makes Plotly call itself; those calls come
 * through the same order by the plot's config (`cellucidOnPlot`). The
 * functions the bundle's patch puts in Plotly for it run here as it carries
 * them (`scripts/plotly-patches/gui-calls.mjs`);
 * `tests/browser/analysis-plot-surface-parity.spec.mjs` makes the gestures.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { deferred, settleMicrotasks } from './helpers/fake-analysis-modal-dom.mjs';
import { GUI_CALL, PRESS } from '../scripts/plotly-patches/gui-calls.mjs';
import './helpers/plot-figures.mjs';
import { until } from './helpers/until.mjs';

/** Every Plotly call the stand-in was handed, in order: its name, its plot, what it drew, and its end. */
const calls = [];
/** How many calls were under way at once on each plot, at most. */
const mostAtOnce = new Map();
const underWay = new Map();

function plotlyCall(name, gd, drew) {
  const end = deferred();
  const entry = { name, gd, drew, end: () => end.resolve(), fail: error => end.reject(error) };
  calls.push(entry);
  underWay.set(gd, (underWay.get(gd) ?? 0) + 1);
  mostAtOnce.set(gd, Math.max(mostAtOnce.get(gd) ?? 0, underWay.get(gd)));
  const done = () => underWay.set(gd, underWay.get(gd) - 1);
  return end.promise.then(() => { done(); return gd; }, error => { done(); throw error; });
}

window.Plotly = {
  newPlot(gd, traces, layout) {
    gd._fullLayout = {};
    gd.data = traces;
    gd.layout = layout;
    return plotlyCall('newPlot', gd, traces[0]?.name);
  },
  react(gd, traces, layout) {
    gd.data = traces;
    gd.layout = layout;
    return plotlyCall('react', gd, traces[0]?.name);
  },
  purge(gd) {
    delete gd._fullLayout;
  },
  Plots: { resize: gd => plotlyCall('resize', gd) },
};

// What the slot observes and schedules with: a resize observer the test reports through, and frames as tasks.
const observers = [];
globalThis.ResizeObserver = class {
  constructor(callback) {
    this.callback = callback;
    observers.push(this);
  }
  observe() {}
  disconnect() {}
};
globalThis.requestAnimationFrame = callback => setTimeout(() => callback(0), 0);
globalThis.cancelAnimationFrame = handle => clearTimeout(handle);

const { onPlot } = await import('../assets/js/app/analysis/plots/plot-calls.js');
const { PlotFactory } = await import('../assets/js/app/analysis/plots/plot-factory.js');
const { PlotlyRenderSlot } = await import('../assets/js/app/analysis/shared/plotly-render-slot.js');

/** A plot type of the factory that draws one trace named by the window it is asked for. */
const windowPlot = Object.freeze({
  id: 'window-plot',
  name: 'Window plot',
  fitTickLabels: () => false,
  buildTraces: (pageData, options) => [{ type: 'bar', x: [0], y: [1], name: options.window }],
  buildLayout: () => ({ margin: { l: 10, r: 10, t: 10, b: 10 } }),
});

/** A slot's host of a size the test sets, holding the candidates the slot makes. */
function slotHost(width, height) {
  const host = {
    clientWidth: width,
    clientHeight: height,
    style: {},
    children: [],
    append(child) { host.children.push(child); },
    ownerDocument: { createElement: () => ({ style: { setProperty() {} }, className: '', remove() {} }) },
  };
  return host;
}

const pending = (name, plots = null) => calls.filter(call => call.name === name && !call.ended && (plots === null || plots.includes(call.gd)));
const endCall = call => { call.ended = true; call.end(); };

test('a plot drawn again while its slot lays it out at a new size waits for that resize, and ends as the draw asked last draws it', async () => {
  const host = slotHost(400, 300);
  const slot = new PlotlyRenderSlot({ host, candidateClassName: 'window-plot' });
  const rendering = slot.render({
    render: candidate => PlotFactory.render({ definition: windowPlot, pageData: [], options: { window: 'first' }, container: candidate, layoutEngine: null }),
  });
  await until(() => pending('newPlot').length === 1, 'the first draw');
  const [drawn] = pending('newPlot');
  const plot = drawn.gd;

  // Another window is asked while the first draw is under way: it is drawn after it, and a resize lays it out.
  const early = PlotFactory.update({ definition: windowPlot, figure: plot, pageData: [], options: { window: 'early' }, layoutEngine: null });
  await settleMicrotasks(20);
  assert.deepEqual(pending('react'), [], 'no draw starts on the plot while its first draw is under way');
  endCall(drawn);
  await rendering;
  await until(() => pending('react').length === 1, 'the draw asked during the first');
  endCall(pending('react')[0]);
  await early;
  const resize = async width => {
    host.clientWidth = width;
    for (const observer of observers) observer.callback([]);
    await until(() => pending('resize').length === 1, 'the slot\'s resize');
  };
  await resize(460);
  endCall(pending('resize')[0]);
  await until(() => pending('react').length === 1, 'the slot\'s layout at the new size');
  assert.equal(pending('react')[0].drew, 'early', 'a resize lays out the window asked last, not the first draw\'s');
  endCall(pending('react')[0]);
  await until(() => underWay.get(plot) === 0, 'the layout ended');

  // The host is resized again: the slot resizes the plot, a call that ends only when the test ends it.
  await resize(520);

  // A key asks for another window meanwhile: its draw waits for the resize under way.
  const keyed = PlotFactory.update({ definition: windowPlot, figure: plot, pageData: [], options: { window: 'second' }, layoutEngine: null });
  await settleMicrotasks(20);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(pending('react'), [], 'no draw starts on the plot while its resize is under way');

  // The resize ends: the key's draw, then the slot's layout at the new size, which is of the window asked last.
  endCall(pending('resize')[0]);
  await until(() => pending('react').length === 1, 'the key\'s draw');
  const [keyDraw] = pending('react');
  assert.equal(keyDraw.drew, 'second');
  await settleMicrotasks(20);
  assert.equal(pending('react').length, 1, 'the slot\'s layout waits for the key\'s draw');
  endCall(keyDraw);
  await keyed;
  await until(() => pending('react').length === 1, 'the slot\'s layout at the new size');
  const [laidOut] = pending('react');
  assert.equal(laidOut.drew, 'second', 'a resize lays out the window asked last');
  endCall(laidOut);
  await until(() => underWay.get(plot) === 0, 'every call on the plot ended');

  assert.deepEqual(calls.filter(call => call.gd === plot).map(call => `${call.name} ${call.drew ?? ''}`.trim()),
    ['newPlot first', 'react early', 'resize', 'react early', 'resize', 'react second', 'react second']);
  assert.equal(mostAtOnce.get(plot), 1, 'one call on the plot at a time');
  await slot.destroy();
});

test('calls on two plots run side by side, and a call that fails fails its caller only: the next on its plot runs', async () => {
  const one = {};
  const two = {};
  const first = onPlot(one, () => window.Plotly.react(one, [{ name: 'a' }], {}));
  const beside = onPlot(two, () => window.Plotly.react(two, [{ name: 'b' }], {}));
  const after = onPlot(one, () => window.Plotly.react(one, [{ name: 'c' }], {}));
  await settleMicrotasks();
  assert.deepEqual(pending('react', [one, two]).map(call => call.drew), ['a', 'b'], 'two plots draw at once; the second call on one waits');
  const failure = new Error('the draw failed');
  const [a, b] = pending('react', [one, two]);
  a.ended = true;
  a.fail(failure);
  await assert.rejects(first, error => error === failure);
  await until(() => pending('react', [one, two]).some(call => call.drew === 'c'), 'the next call on the plot');
  for (const call of pending('react', [one, two])) endCall(call);
  assert.equal(await after, one);
  assert.equal(await beside, two);
  assert.equal(b.ended, true);
});

/** Plotly's GUI relayout and a mode bar press, as the bundle has them, over a relayout that ends when the test ends it. */
function patchedPlotly() {
  const asked = [];
  const relayout = (gd, zoom) => {
    const end = deferred();
    gd.zoom = zoom;
    asked.push({ zoom, editing: gd._fullLayout._guiEditing, end: () => end.resolve() });
    return end.promise;
  };
  const [gui, press] = new Function(`${GUI_CALL}${PRESS}return[$,cellucidPress]`)();
  return { asked, guiRelayout: gui(relayout), press };
}

test('a person\'s zoom waits for the draw under way, starts at once on a plot at rest, and does nothing on a plot purged meanwhile', async () => {
  const { asked, guiRelayout } = patchedPlotly();
  const plot = { _fullLayout: {}, _context: { cellucidOnPlot: onPlot } };
  const draw = deferred();
  const drawing = onPlot(plot, () => draw.promise);
  const zoomed = guiRelayout(plot, 2);
  await settleMicrotasks(20);
  assert.deepEqual(asked, [], 'no relayout starts while the plot is drawn');
  draw.resolve();
  await drawing;
  await settleMicrotasks(20);
  assert.deepEqual(asked.map(({ zoom, editing }) => [zoom, editing]), [[2, true]], 'the zoom, a person\'s edit');
  assert.equal(plot._fullLayout._guiEditing, false);
  asked[0].end();
  await zoomed;
  await settleMicrotasks(20);

  const again = guiRelayout(plot, 3);
  assert.equal(asked.length, 2, 'at rest, it starts in the task that asked');
  const late = guiRelayout(plot, 4);
  // The plot is purged while the last zoom waits.
  delete plot._fullLayout;
  delete plot._context;
  asked[1].end();
  await again;
  await late;
  assert.equal(asked.length, 2);
});

test('a press of the mode bar is one call: it reads the plot as the press before it left it, and ends with what it started', async () => {
  const { asked, guiRelayout, press } = patchedPlotly();
  const plot = { _fullLayout: {}, zoom: 1, _context: { cellucidOnPlot: onPlot } };
  const draw = deferred();
  const drawing = onPlot(plot, () => draw.promise);
  const zoomIn = () => { guiRelayout(plot, plot.zoom * 2); };
  const presses = [press(plot, zoomIn), press(plot, zoomIn)];
  const download = deferred();
  const downloading = press(plot, () => download.promise);
  let after = false;
  const last = onPlot(plot, () => { after = true; });
  await settleMicrotasks(20);
  assert.deepEqual(asked, []);
  draw.resolve();
  await drawing;
  await settleMicrotasks(20);
  assert.deepEqual(asked.map(({ zoom }) => zoom), [2], 'the second press waits for the first one\'s relayout');
  asked[0].end();
  await presses[0];
  await settleMicrotasks(20);
  assert.deepEqual(asked.map(({ zoom }) => zoom), [2, 4]);
  asked[1].end();
  await presses[1];
  await settleMicrotasks(20);
  assert.equal(after, false, 'a download under way holds the next call');
  download.resolve();
  await downloading;
  await last;
  assert.equal(after, true);
  assert.equal(Object.hasOwn(plot, '_cellucidPress'), false);
});
