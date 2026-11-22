/**
 * Contract: what a caller adds to the histogram, scatter plot and bar plot
 * (a threshold's reference lines, every point as one image with its name, a
 * continuous color scale, a curve over the points, bars given as they are
 * with a line on a second axis, marked categories) draws exactly that, and
 * a plot without them draws the traces and layout it drew before they were
 * added: `tests/fixtures/plot-figures.json`, written from `main`'s plot types
 * by `scripts/generate-plot-figures.mjs`, so every analysis that draws these
 * types keeps its pictures.
 *
 * The scatter plot is drawn through a Plotly stand-in that keeps the traces
 * and layout handed to `newPlot` (`tests/helpers/plot-figures.mjs`).
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  categoricalPage, figureJson, figureOf as drawnFigure, plainFigures, plotTypeOf, scatterFigure as drawnScatter, scatterPage, valuesPage,
} from './helpers/plot-figures.mjs';

const ROOT = new URL('../', import.meta.url);
const loadPlotType = name => plotTypeOf(ROOT, name);
const { POINT_LAYER } = await import('../assets/js/app/analysis/plots/point-layer.js');
const BEFORE = JSON.parse(readFileSync(new URL('./fixtures/plot-figures.json', import.meta.url), 'utf8')).figures;

const HOSTILE = '<b>x</b>';
const HOSTILE_ESCAPED = '&lt;b&gt;x&lt;/b&gt;';

const figureOf = drawnFigure;
const scatterFigure = async (pageData, options) => drawnScatter(await loadPlotType('scatterplot'), pageData, options);

test('a plot without the drawing options draws the traces and layout it drew before they were added', async () => {
  const now = await plainFigures(ROOT);
  for (const name of Object.keys(BEFORE)) assert.deepEqual(now[name], BEFORE[name], name);
  assert.deepEqual(Object.keys(now).sort(), Object.keys(BEFORE).sort());
});

test('a histogram with reference lines draws a dashed line and its hover at each over the bars it drew without', async () => {
  const histogram = await loadPlotType('histogram');
  const pages = [valuesPage('Cells', Float64Array.from({ length: 200 }, (_, i) => Math.sin(i) * 3 + 5))];
  const plain = figureOf(histogram, pages, {});
  assert.deepEqual(figureJson(figureOf(histogram, pages, { referenceLines: [] })), BEFORE.histogram, 'no lines asked draws as before');
  assert.equal(plain.layout.shapes, undefined);
  assert.equal(plain.layout.yaxis2, undefined);
  assert.deepEqual(plain.traces.map(trace => trace.type), ['histogram']);

  const lined = figureOf(histogram, pages, { referenceLines: [{ x: 2.5, label: `lower ${HOSTILE}` }, { x: 7.5, label: 'upper' }] });
  assert.deepEqual(lined.traces[0], plain.traces[0], 'the bars are the same');
  assert.deepEqual(lined.layout.shapes.map(shape => [shape.x0, shape.x1, shape.yref, shape.line.dash]), [
    [2.5, 2.5, 'paper', 'dash'], [7.5, 7.5, 'paper', 'dash']
  ]);
  const hovers = lined.traces.slice(1);
  assert.equal(hovers.length, 2);
  for (const [i, x] of [2.5, 7.5].entries()) {
    assert.ok(hovers[i].x.every(value => value === x), 'the hover points lie on the line');
    assert.equal(hovers[i].yaxis, 'y2');
    assert.equal(hovers[i].marker.opacity, 0);
  }
  assert.equal(hovers[0].hovertemplate, `lower ${HOSTILE_ESCAPED}: %{x}<extra></extra>`);
  assert.deepEqual(lined.layout.yaxis2, { overlaying: 'y', range: [0, 1], visible: false, fixedrange: true });

  assert.throws(() => figureOf(histogram, pages, { referenceLines: [{ x: Number.NaN, label: 'a' }] }), /reference line/);
});

test('a scatter plot with its drawing options off draws as before', async () => {
  assert.deepEqual(figureJson(await scatterFigure([scatterPage(40)], { pointLayer: false, curves: [], referenceLines: [] })), BEFORE.scatter);
  assert.deepEqual(figureJson(await scatterFigure([scatterPage(1200)], { pointLayer: false, curves: [], referenceLines: [] })), BEFORE.scatterDense);
  // Past the density threshold, density contours over a sample, as always.
  assert.deepEqual(BEFORE.scatterDense.traces.map(trace => trace.type), ['histogram2dcontour', 'scatter']);
});

test('the point layer is handed every value of a large page as it is, Plotly only the range of each axis and each point\'s name', async () => {
  const n = 5000;
  const names = Array.from({ length: n }, (_, i) => (i === 3 ? HOSTILE : `G${i}`));
  const page = scatterPage(n, { pointNames: names });
  // A value with no pixel on its axis: not a number, and not above 0 on a log axis.
  page.xValues[10] = Number.NaN;
  page.yValues[20] = -1;
  const { traces } = await scatterFigure([page], { pointLayer: true, logScaleY: true });
  assert.equal(traces.length, 1, 'no density contours over a sample');
  const [points] = traces;
  assert.equal(points._cellucidPointLayer, POINT_LAYER);
  assert.equal(points._cellucidPoints.x, page.xValues, 'the values themselves, not a copy');
  assert.equal(points._cellucidPoints.y, page.yValues);
  // Plotly holds the range of the points it would draw, for its autorange: the two ends of each axis.
  const drawn = [...page.xValues.keys()].filter(i => Number.isFinite(page.xValues[i]) && page.yValues[i] > 0);
  assert.deepEqual(points.x, [Math.min(...drawn.map(i => page.xValues[i])), Math.max(...drawn.map(i => page.xValues[i]))]);
  assert.deepEqual(points.y, [Math.min(...drawn.map(i => page.yValues[i])), Math.max(...drawn.map(i => page.yValues[i]))]);
  // Each point's name, at its own place, made safe for the hover box.
  assert.equal(points.text.length, n);
  assert.equal(points.text[3], HOSTILE_ESCAPED);
  assert.equal(points.text[21], 'G21');
  assert.match(points.hovertemplate, /^<b>%\{text\}<\/b><br>/);
  // What the layer draws: circles of one size without an outline.
  assert.equal(typeof points.marker.size, 'number');
  assert.equal(points.marker.line.width, 0);
  // A page with no point that has a pixel draws no trace.
  const none = await scatterFigure([scatterPage(3, { yValues: Float64Array.of(0, -1, Number.NaN) })], { pointLayer: true, logScaleY: true });
  assert.deepEqual(none.traces, []);
});

test('colorValues colors one page by a continuous value with its color bar; curves and reference lines draw over it', async () => {
  const n = 300;
  const values = Float64Array.from({ length: n }, (_, i) => i / 10);
  const curve = { x: [1, 1.5, 2], y: [0, 0.5, 1], name: `LOESS ${HOSTILE}` };
  const { traces, layout } = await scatterFigure([scatterPage(n)], {
    pointLayer: true,
    colorValues: { values, label: `pct_counts_mt ${HOSTILE}` },
    curves: [curve],
    referenceLines: [{ axis: 'x', value: 1.25, label: 'mean cut-off' }, { axis: 'y', value: 0.5, label: 'dispersion cut-off' }]
  });
  const [points, line, xLine, yLine] = traces;
  // The values themselves color the points (a hovered point says its own); their range is the color bar's.
  assert.equal(points.marker.color, values);
  assert.deepEqual([points.marker.cmin, points.marker.cmax], [0, (n - 1) / 10]);
  assert.equal(points.marker.showscale, true);
  assert.equal(points.marker.colorbar.title.text, `pct_counts_mt ${HOSTILE_ESCAPED}`);
  assert.match(points.hovertemplate, /%\{marker\.color:\.2f\}/);
  assert.deepEqual([line.mode, line.x, line.y, line.name], ['lines', curve.x, curve.y, `LOESS ${HOSTILE_ESCAPED}`]);
  assert.equal(xLine.yaxis, 'y2');
  assert.ok(xLine.x.every(x => x === 1.25));
  assert.equal(yLine.xaxis, 'x2');
  assert.ok(yLine.y.every(y => y === 0.5));
  assert.deepEqual(layout.shapes.map(shape => [shape.xref, shape.yref, shape.x0, shape.y0]), [['x', 'paper', 1.25, 0], ['paper', 'y', 0, 0.5]]);
  assert.equal(layout.xaxis2.overlaying, 'x');
  assert.equal(layout.yaxis2.overlaying, 'y');

  // A color for each point of one page, nothing else.
  await assert.rejects(scatterFigure([scatterPage(n)], { colorValues: { values: values.subarray(1), label: 'a' } }), /one value a point/);
  await assert.rejects(scatterFigure([scatterPage(n), scatterPage(n)], { colorValues: { values, label: 'a' } }), /one-page plot/);
  await assert.rejects(scatterFigure([scatterPage(n)], { curves: [{ x: [1], y: [], name: 'a' }] }), /curve/);
  // One color value for every point: Plotly widens it by a half each way, as it would itself.
  const flat = await scatterFigure([scatterPage(n)], { pointLayer: true, colorValues: { values: new Float64Array(n).fill(3), label: 'a' } });
  assert.deepEqual([flat.traces[0].marker.cmin, flat.traces[0].marker.cmax], [2.5, 3.5]);
});

test('a bar plot of counted values with no markers draws as before; bars given are drawn as given, with their line and markers', async () => {
  const barplot = await loadPlotType('barplot');
  const counted = [categoricalPage('A', ['T', 'B', 'T', 'NK']), categoricalPage('B', ['B', 'B', 'T'])];
  const plain = figureOf(barplot, counted, {});
  assert.deepEqual(figureJson(figureOf(barplot, counted, { markers: [] })), BEFORE.barplot);
  assert.deepEqual(plain.traces.map(trace => trace.type), ['bar', 'bar']);
  assert.equal(plain.layout.yaxis2, undefined);
  assert.equal(plain.layout.shapes, undefined);

  const components = Array.from({ length: 12 }, (_, i) => `PC${i + 1}`);
  const ratios = components.map((_, i) => 0.3 / (i + 1));
  let total = 0;
  const cumulative = ratios.map(ratio => (total += ratio));
  const scree = [{
    pageId: 'pca', pageName: 'PCA', categories: components, heights: ratios, heightsLabel: 'variance_ratio',
    line: { values: cumulative, name: 'cumulative' }
  }];
  const given = figureOf(barplot, scree, { sortBy: 'none', markers: [{ category: 'PC4', label: 'elbow' }, { category: 'PC10', label: `n_pcs ${HOSTILE}` }] });
  const [bars, line] = given.traces;
  assert.deepEqual(bars.x, components, 'in the order given, PC10 after PC9');
  assert.deepEqual(bars.y, ratios);
  assert.deepEqual([line.type, line.yaxis, line.x, line.y], ['scatter', 'y2', components, cumulative]);
  assert.equal(given.layout.yaxis.title, 'variance_ratio');
  assert.equal(given.layout.yaxis2.overlaying, 'y');
  assert.equal(given.layout.yaxis2.title.text, 'cumulative');
  assert.equal(given.layout.yaxis2.automargin, true, 'the plot keeps room for the line\'s axis at every width');
  assert.deepEqual(given.layout.shapes.map(shape => [shape.x0, shape.yref, shape.line.dash]), [['PC4', 'paper', 'dash'], ['PC10', 'paper', 'dash']]);
  assert.deepEqual(given.layout.annotations.map(note => [note.x, note.text]), [['PC4', 'elbow'], ['PC10', `n_pcs ${HOSTILE_ESCAPED}`]]);
  // Sorted by height, the line follows its bars.
  const byHeight = figureOf(barplot, [{ ...scree[0], heights: [...ratios].reverse() }], { sortBy: 'count' });
  assert.deepEqual(byHeight.traces[0].x, [...components].reverse());
  assert.deepEqual(byHeight.traces[1].y, [...cumulative].reverse());
  // Its CSV is the bars given.
  const csv = barplot.exportCSV(scree, { sortBy: 'none' });
  assert.deepEqual(csv.columns, ['category', 'PCA_variance_ratio']);
  assert.deepEqual(csv.rows[1], { category: 'PC2', PCA_variance_ratio: ratios[1] });

  assert.throws(() => figureOf(barplot, [scree[0], counted[0]], {}), /Every bar plot page gives its bars/);
  assert.throws(() => figureOf(barplot, [{ ...scree[0], heights: ratios.slice(1) }], {}), /same length/);
  assert.throws(() => figureOf(barplot, scree, { markers: [{ category: 'PC1' }] }), /marker/);
});
