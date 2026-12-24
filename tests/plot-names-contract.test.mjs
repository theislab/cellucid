/**
 * What a person writes on a plot (`shared/plot-name-options.js`, drawn by
 * `plots/plot-names.js`): every plot type
 * takes a title, and of its axes the names and the ends it says it takes; the
 * plot is laid out in the box its title leaves; an end is the number read on
 * the axis; and an end written after a zoom is where the axis stands. That a
 * written name reaches the plot on the page and in its file is
 * `browser/analysis-plot-label-collisions.spec.mjs`; that it stays through a run is
 * `analysis-form-display-during-run.test.mjs`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import '../assets/js/app/analysis/plots/types/index.js';
import '../assets/js/app/analysis/plots/types/composition-bars.js';
import '../assets/js/app/analysis/plots/types/dotplot.js';
import { boxUnderTitle, nameAxes, roomWithTitle, titleOver } from '../assets/js/app/analysis/plots/plot-names.js';
import { keepView } from '../assets/js/app/analysis/plots/plot-view.js';
import { PlotRegistry, requirePlotOptions } from '../assets/js/app/analysis/shared/plot-registry-utils.js';

// Words are measured in a canvas: here every letter is half its height wide.
const canvas = { font: '', measureText: text => ({ width: text.length * Number.parseInt(canvas.font.split(' ')[1], 10) / 2 }) };
globalThis.document ??= { createElement: () => ({ getContext: () => canvas }) };

/** The options of a plot type a person is offered of these, as its options stand. */
const offered = (id, options = {}) => {
  const { optionSchema, defaultOptions } = PlotRegistry.get(id);
  const stand = { ...defaultOptions, ...options };
  return Object.entries(optionSchema).filter(([, { group, showWhen }]) => group === 'names' && (showWhen?.(stand) ?? true)).map(([option]) => option);
};

test('every plot takes a title, and the names and the ends its axes have', () => {
  for (const { id } of PlotRegistry.getAll()) assert.equal(offered(id)[0], 'title', id);
  assert.deepEqual(offered('pieplot'), ['title'], 'no axis, nothing of one');
  assert.deepEqual(offered('dotplot'), ['title', 'xName', 'yName'], 'its axes are names: they have no ends');
  assert.deepEqual(offered('scatterplot'), ['title', 'xName', 'xFrom', 'xTo', 'yName', 'yFrom', 'yTo']);
  // The numbers of a turned plot stand along the other axis.
  assert.deepEqual(offered('boxplot', { orientation: 'vertical' }), ['title', 'xName', 'yName', 'yFrom', 'yTo']);
  assert.deepEqual(offered('boxplot', { orientation: 'horizontal' }), ['title', 'xName', 'xFrom', 'xTo', 'yName']);
  assert.deepEqual(offered('clones-plot'), ['title', 'xName', 'yName', 'yFrom', 'yTo']);
  assert.deepEqual(offered('clones-plot', { view: 'shared' }), ['title', 'xName', 'yName'], 'groups by groups');
});

test('what an agent writes is what the plot takes, and anything else is refused by its name', () => {
  const write = (plot, option, value) => () => requirePlotOptions(PlotRegistry.get(plot).optionSchema, [{ option, value }], 'The plot');
  for (const value of [0, -2.5, null]) assert.doesNotThrow(write('scatterplot', 'xFrom', value));
  assert.doesNotThrow(write('scatterplot', 'title', ''));
  for (const value of ['5', NaN, Infinity]) assert.throws(write('scatterplot', 'xFrom', value), { code: 'plot-option-type' });
  assert.throws(write('scatterplot', 'title', 5), { code: 'plot-option-type' });
  assert.throws(write('dotplot', 'xFrom', 0), { code: 'plot-option-unknown' });
  for (const value of [[], [['A', 'B'], ['A', 'C']]]) assert.doesNotThrow(write('boxplot', 'bracketPairs', value));
  for (const value of ['A', ['A', 'B'], [['A', 'A']], [['A', 'B', 'C']]]) assert.throws(write('boxplot', 'bracketPairs', value), { code: 'plot-option-type' });
});

test('a plot is laid out in the box its title leaves, which is most of the figure however long the title', () => {
  const figure = { width: 320, height: 240, onPaper: false };
  const written = options => {
    const layout = { margin: { l: 50, r: 10, t: 30, b: 40 } };
    titleOver(layout, options, { clientWidth: figure.width, clientHeight: figure.height, style: { setProperty() {} } });
    return layout;
  };
  assert.equal(boxUnderTitle(figure, { title: '  ' }).height, figure.height);
  assert.deepEqual(written({ title: '  ' }), { margin: { l: 50, r: 10, t: 30, b: 40 } }, 'nothing written, nothing changed');
  for (const title of ['Insulin', 'Insulin and glucagon in the cells of the pancreas at day fifteen, '.repeat(8)]) {
    const { height } = boxUnderTitle(figure, { title });
    const layout = written({ title });
    assert.ok(height < figure.height && height >= figure.height * 0.75, `${height} px left`);
    assert.equal(layout.margin.t - 30, figure.height - height, 'the margins of the box, under the title');
    assert.equal(layout.title.text.endsWith('…'), title !== 'Insulin');
  }
  assert.equal(written({ title: '<b>CD4</b> & CD8' }).title.text, '&lt;b&gt;CD4&lt;/b&gt; &amp; CD8', 'words, not markup');
  // A panel as high as its plot needs is higher by the title.
  const room = roomWithTitle({ title: 'Insulin', xName: 'Gene' }, 320, ({ axisNames }) => ({ height: axisNames.x === 'Gene' ? 200 : 180, minWidth: 90 }));
  assert.ok(room.height > 200 && room.minWidth === 90);
});

test('an end is the number read on the axis, and one left out is the plot\'s own', () => {
  const definition = { axes: { x: 'limits', y: 'name' } };
  const axisWith = (axis, options) => {
    const layout = { xaxis: { ...axis } };
    nameAxes(layout, definition, options);
    return layout.xaxis;
  };
  assert.deepEqual(axisWith({ autorange: true }, { xFrom: 2, xTo: 8 }), { range: [2, 8] });
  assert.deepEqual(axisWith({ type: 'log' }, { xFrom: 1, xTo: 1000 }).range, [0, 3]);
  assert.deepEqual(axisWith({ tickformat: '.0%' }, { xFrom: 0, xTo: 40 }).range, [0, 0.4]);
  assert.deepEqual(axisWith({ type: 'log', tickformat: '~%' }, { xFrom: 1, xTo: 100 }).range, [-2, 0], 'shares on an axis of ratios');
  assert.deepEqual(axisWith({ range: [0, 5] }, { xTo: 8 }).range, [0, 8], 'the plot\'s own start');
  assert.deepEqual(axisWith({}, { xTo: 8 }), { autorangeoptions: { maxallowed: 8 } }, 'to where the marks begin');
  assert.deepEqual(axisWith({ type: 'log' }, { xFrom: 0, xTo: null }), { type: 'log' }, 'a log scale has no zero');
  // An axis of names has no ends, whatever an option left from another turn says.
  const layout = { yaxis: { title: { text: 'Cells', font: { size: 9 } } } };
  nameAxes(layout, definition, { yName: 'Number of <cells>', yFrom: 3, yTo: 9 });
  assert.deepEqual(layout.yaxis, { title: { text: 'Number of &lt;cells&gt;', font: { size: 9 } } });
  // Panels side by side have them all; an axis a line is drawn on, over the plot, has none. A plot that writes the names itself has done so.
  const panels = { xaxis: { range: [0, 5] }, xaxis2: { range: [2, 9] }, xaxis3: { range: [0, 1], overlaying: 'x', visible: false }, yaxis: {} };
  nameAxes(panels, { ...definition, writesAxisNames: data => data === 'panels' }, { xFrom: 1, yName: 'Cells' }, 'panels');
  assert.deepEqual([panels.xaxis.range, panels.xaxis2.range, panels.xaxis3.range, panels.yaxis], [[1, 5], [1, 9], [0, 1], {}]);
});

test('a zoom stays through a plot drawn again, until the ends of its axis are written', () => {
  const zoomed = ends => ({
    layout: { xaxis: { range: [2, 3] }, yaxis: { range: [4, 5] }, ...(ends === null ? {} : { meta: { cellucidEnds: { xaxis: ends } } }) },
    data: [], _fullData: [],
    _fullLayout: { _preGUI: { 'xaxis.range[0]': null, 'xaxis.range[1]': null, 'yaxis.range[0]': null, 'yaxis.range[1]': null } },
  });
  const drawnAgain = (graph, options) => {
    const layout = { xaxis: { range: [0, 10] }, yaxis: { range: [0, 10] } };
    nameAxes(layout, { axes: { x: 'limits', y: 'limits' } }, options);
    keepView(graph, { traces: [], layout });
    return [layout.xaxis.range, layout.yaxis.range];
  };
  assert.deepEqual(drawnAgain(zoomed(null), {}), [[2, 3], [4, 5]]);
  assert.deepEqual(drawnAgain(zoomed(null), { xFrom: 1, xTo: 6 }), [[1, 6], [4, 5]], 'written after the zoom');
  assert.deepEqual(drawnAgain(zoomed([1, 6]), { xFrom: 1, xTo: 6 }), [[2, 3], [4, 5]], 'zoomed after they were written');
  assert.deepEqual(drawnAgain(zoomed([1, 6]), {}), [[0, 10], [4, 5]], 'and taken off again');
});
