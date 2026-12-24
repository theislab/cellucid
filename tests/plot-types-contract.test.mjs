/**
 * Contract: what a caller adds to the histogram, scatter plot, bar plot, box
 * plot and gene heatmap (a threshold's reference lines, every point as one
 * image with its name, a continuous color scale, a curve over the points,
 * bars given as they are with a line on a second axis, marked categories, an
 * outlined box, samples over a number with a test's line, a matrix of its own
 * with its color bar's words, dots on it and each row scaled to its range) draws exactly that, and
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

import { colorOf } from '../assets/js/app/exports/figure/pdf/svg-values.js';
import { formatCount } from '../assets/js/utils/format-units.js';
import {
  categoricalPage, figureJson, figureOf as drawnFigure, heatmapPage, measuredTexts, plainFigures, plotTypeOf, scatterFigure as drawnScatter, scatterPage, valuesPage, wave,
} from './helpers/plot-figures.mjs';

const ROOT = new URL('../', import.meta.url);
const loadPlotType = name => plotTypeOf(ROOT, name);
const { imageOf } = await import('../assets/js/app/analysis/plots/plotly-loader.js');
const { POINT_LAYER } = await import('../assets/js/app/analysis/plots/point-layer.js');
const { withAlpha } = await import('../assets/js/app/analysis/shared/color-utils.js');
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
  const pages = [valuesPage('Cells', Float64Array.from({ length: 200 }, (_, i) => wave(i) * 3 + 5))];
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

  assert.throws(() => figureOf(histogram, pages, { referenceLines: [{ x: Number.NaN, label: 'a' }] }), { code: 'reference-line' });
});

test('a scatter plot with its drawing options off draws as before', async () => {
  assert.deepEqual(figureJson(await scatterFigure([scatterPage(40)], { pointLayer: false, curves: [], referenceLines: [] })), BEFORE.scatter);
  assert.deepEqual(figureJson(await scatterFigure([scatterPage(1200)], { showDensity: true, pointLayer: false, curves: [], referenceLines: [] })), BEFORE.scatterDense);
  // The density, when asked for, over a sample: a contour of the grid Plotly's histogram2dcontour bins
  // (tests/browser/analysis-scatter-density-identity.spec.mjs draws the two and compares them).
  assert.deepEqual(BEFORE.scatterDense.traces.map(trace => trace.type), ['contour', 'scatter']);
});

test('a correlation draws every pair, a density only when asked, and names the pairs it tested', async () => {
  const boxOf = figure => figure.layout.annotations.map(note => note.text).join('|');
  const tested = { slope: 1, intercept: 0, r: 0.5, rSquared: 0.25, pValue: 0.2 };
  const typesOf = figure => figure.traces.map(trace => trace.type);
  // Few or many, on or off: the switch decides the density, never the number of cells.
  for (const cells of [12, 1200]) {
    const page = scatterPage(cells, { ...tested, n: cells });
    const points = await scatterFigure([page], { showR2: true });
    assert.deepEqual(typesOf(points), ['scatter'], `${cells} cells: their points alone`);
    assert.equal((points.traces[0]._cellucidPoints?.x ?? points.traces[0].x).length, cells, `${cells} cells: every one of them`);
    const density = await scatterFigure([page], { showR2: true, showDensity: true });
    assert.deepEqual(typesOf(density), ['contour', 'scatter'], `${cells} cells: the density asked for`);
    assert.match(boxOf(points), new RegExp(`n = ${formatCount(cells)}(<|$)`));
  }
  for (const [method, name] of [['pearson', 'Pearson'], ['spearman', 'Spearman']]) {
    assert.match(boxOf(await scatterFigure([scatterPage(12, { ...tested, n: 12, method })], { showR2: true })), new RegExp(`${name} r = 0\\.500`));
  }
  // Two pages or many, a box each or one for all: a page's color is on what marks it, never on the words, which it need not be readable as.
  for (const pages of [2, 9]) {
    const { layout: { annotations } } = await scatterFigure(
      Array.from({ length: pages }, (_, i) => ({ ...scatterPage(12, { ...tested, n: 12 }), pageId: `p${i}`, pageName: `Page ${i + 1}` })), { showR2: true });
    const colored = annotations.flatMap(({ text }) => [...text.matchAll(/<span style="color:([^"]+)">([^<]*)<\/span>/g)]);
    const colors = pages === 2 ? annotations.map(({ bordercolor }) => bordercolor) : colored.map(([, color]) => color);
    assert.equal(new Set(colors).size, pages, 'each page is marked in its own color');
    assert.deepEqual(colored.map(([, , marked]) => marked), pages === 2 ? [] : Array(pages).fill('■'));
    for (const { font } of annotations) assert.equal(colors.includes(font.color), false);
  }
  // The box says the pairs tested; those of them without a pixel, or left out of a density's sample, beside them.
  const values = scatterPage(1200, { ...tested, n: 1200 });
  assert.match(boxOf(await scatterFigure([values], { showR2: true, showDensity: true })), /n = 1,200, 600 drawn/);
  values.xValues = Float64Array.from(values.xValues, (x, i) => (i < 200 ? 0 : x));
  assert.match(boxOf(await scatterFigure([values], { showR2: true, logScaleX: true })), /n = 1,200, [\d,]+ drawn/);

  // Colored by a category: an image a category past the few points drawn as paths, the same legend.
  const categoryKey = [{ value: 'T', name: 'T', color: '#ff0000' }, { value: 'NK', name: 'NK', color: '#00ff00' }];
  const colored = cells => scatterPage(cells, { colorValues: Array.from({ length: cells }, (_, i) => (i % 3 === 0 ? 'NK' : 'T')), colorVariable: 'cell_type', categoryKey });
  for (const [cells, asImage] of [[30, false], [1200, true]]) {
    const { traces, layout } = await scatterFigure([colored(cells)], {});
    assert.ok(layout.showlegend && layout.legend.x > 1, 'one page, its categories listed beside the cells');
    assert.deepEqual(traces.map(trace => [trace.name, trace.marker.color, (trace._cellucidPoints ?? trace).x.length]), [['T', '#ff0000', cells * 2 / 3], ['NK', '#00ff00', cells / 3]]);
    for (const trace of traces) assert.equal(trace._cellucidPointLayer === POINT_LAYER, asImage);
  }
  // A list that would take more than half of the plot gives way to the cells, the statistics shown or not.
  const wide = [{ value: 'T', name: 'a cell type of many words '.repeat(4), color: '#ff0000' }, categoryKey[1]];
  for (const showR2 of [true, false]) {
    assert.equal((await scatterFigure([{ ...colored(30), ...tested, categoryKey: wide }], { showR2 })).layout.showlegend, false);
  }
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
  assert.equal(points.marker.opacity, 1, 'opaque, as the color bar is');
  assert.equal(points.marker.colorbar.title.text, `pct_counts_<br>mt ${HOSTILE_ESCAPED}`, 'as text, on lines the bar has room for');
  const fate = await scatterFigure([scatterPage(n)], { pointLayer: true, colorValues: { values, label: 'velocity_fate[Beta cells]' } });
  assert.equal(fate.traces[0].marker.colorbar.title.text, 'velocity_<br>fate[Beta<br>cells]');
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
  await assert.rejects(scatterFigure([scatterPage(n)], { colorValues: { values: values.subarray(1), label: 'a' } }), { code: 'scatter-color-values-pages' });
  await assert.rejects(scatterFigure([scatterPage(n), scatterPage(n)], { colorValues: { values, label: 'a' } }), { code: 'scatter-color-values-pages' });
  await assert.rejects(scatterFigure([scatterPage(n)], { curves: [{ x: [1], y: [], name: 'a' }] }), { code: 'scatter-curve' });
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
  assert.deepEqual(given.layout.shapes.map(shape => [shape.x0, shape.yref, shape.line.dash]), [[3, 'paper', 'dash'], [9, 'paper', 'dash']], 'at their bars');
  assert.deepEqual(given.layout.annotations.map(note => [note.x, note.text]), [[3, 'elbow'], [9, `n_pcs ${HOSTILE_ESCAPED}`]]);
  // Sorted by height, the line follows its bars.
  const byHeight = figureOf(barplot, [{ ...scree[0], heights: [...ratios].reverse() }], { sortBy: 'count' });
  assert.deepEqual(byHeight.traces[0].x, [...components].reverse());
  assert.deepEqual(byHeight.traces[1].y, [...cumulative].reverse());
  // Its CSV is the bars given.
  const csv = barplot.exportCSV(scree, { sortBy: 'none' });
  assert.deepEqual(csv.columns, ['category', 'PCA_variance_ratio']);
  assert.deepEqual(csv.rows[1], { category: 'PC2', PCA_variance_ratio: ratios[1] });

  assert.throws(() => figureOf(barplot, [scree[0], counted[0]], {}), { code: 'bar-plot-bars-some-pages' });
  assert.throws(() => figureOf(barplot, [{ ...scree[0], heights: ratios.slice(1) }], {}), { code: 'bar-plot-bars' });
  assert.throws(() => figureOf(barplot, scree, { markers: [{ category: 'PC1' }] }), { code: 'bar-plot-marker' });
});

test('the genes that differ in each comparison: names, numbers and "not tested" are in the layout\'s color, which another theme and a file on paper repaint', async () => {
  const type = await loadPlotType('differential-counts');
  const summary = { question: 'groups', groupAName: 'Old', groupBName: 'Young', foldChange: { mode: 'log2cpm', base: null }, replicates: null };
  const row = (name, more) => ({ name, category: name, comparison: null, refused: null, tested: 900, up: 12, down: 5, strongest: 'SOX9', ...more });
  const data = { summary, rows: [row('T cell'), row('B cell', { up: 0, down: 0, strongest: null }), row('Mast', { refused: 'too few samples', tested: 0, up: 0, down: 0, strongest: null })] };
  for (const width of [240, 700]) {
    const texts = type.buildTraces(data, {}, null, { width, height: 200 }).filter(trace => trace.text !== undefined);
    assert.deepEqual(texts.flatMap(trace => trace.text).map(text => text.trim()).filter(text => ['12', '5', 'none', 'not tested'].includes(text)), ['12', '5', 'none', 'not tested']);
    for (const trace of texts) assert.equal(trace.textfont.color, undefined, `${trace.text.join()} at ${width} px`);
  }
});

test('samples over a number: a point each at its number, the test\'s line with its interval, a donor\'s points joined; every cell type its own scale, and the file has what is drawn', async () => {
  const bars = await loadPlotType('composition-bars');
  const point = (sample, at, value, more = {}) => ({ sample, at, value, cells: 100, fit: { line: value, low: value / 2, high: value * 2 }, ...more });
  const line = { at: [0, 28], line: [0.1, 0.2], low: [0.05, 0.1], high: [0.2, 0.4] };
  const panel = (name, points, fitted = line) => ({ name, note: 'p 0.01', color: '#112233', points, line: fitted });
  const along = {
    number: 'day', value: { title: 'Share of cells', format: '.1%', share: true }, line: 'at the average sex',
    panels: [panel(HOSTILE, [point('S1', 0, 0.1), point('S2', 28, 0.2)])], leftOut: [{ sample: 'S3', why: 'no value of day' }],
  };
  const drawn = (data, width) => { const viewport = { width, height: 260 }; return { traces: bars.buildTraces({ along: data }, { view: 'strips' }, null, viewport), layout: bars.buildLayout({ along: data }, { view: 'strips' }, null, viewport) }; };
  const one = drawn(along, 320);
  assert.deepEqual(one.traces.map(({ mode, fill = null }) => [mode, fill]), [['lines', 'toself'], ['lines', null], ['markers', null]], 'the interval, the line, the points over them');
  const [interval, fitted, points] = one.traces;
  assert.deepEqual([interval.x, interval.y], [[0, 28, 28, 0], [0.2, 0.4, 0.1, 0.05]]);
  assert.deepEqual([fitted.x, fitted.y, points.x, points.y], [[0, 28], [0.1, 0.2], [0, 28], [0.1, 0.2]]);
  // Pointed at, a sample says its name and its cells, and the line what it stands at.
  assert.deepEqual(points.customdata[0].slice(0, 2), ['<b>S1</b>', '100 cells']);
  assert.match(fitted.hovertemplate, /at the average sex/);
  assert.ok(![...one.traces.flatMap(({ name = '', hovertemplate = '' }) => [name, hovertemplate]), ...one.layout.annotations.map(({ text }) => text)].some(text => text.includes(HOSTILE)), 'names are written, not read as marks');
  assert.ok(one.layout.annotations.some(({ text }) => text === 'day (1 sample left out)'));
  assert.equal(one.layout.yaxis.range[0], 0, 'a share is seen from 0');

  // The same donors at each day: joined in the order of the days, a break between two donors.
  const donors = { ...along, line: '', panels: [panel('T', [point('D1 · 28', 28, 0.3, { donor: 'D1' }), point('D1 · 0', 0, 0.1, { donor: 'D1' }), point('D2 · 0', 0, 0.2, { donor: 'D2' }), point('D2 · 28', 28, 0.4, { donor: 'D2' })]), panel('B', [point('D1 · 0', 0, 0.001, { donor: 'D1' }), point('D2 · 28', 28, 0.002, { donor: 'D2' })], null)] };
  const two = drawn(donors, 640);
  assert.deepEqual([two.traces[1].x, two.traces[1].y], [[0, 28, null, 0, 28, null], [0.1, 0.3, null, 0.2, 0.4, null]]);
  assert.deepEqual([two.traces.at(-1).xaxis, two.traces.at(-1).yaxis], ['x2', 'y2']);
  assert.ok(two.layout.yaxis2.range[1] < 0.5 * two.layout.yaxis.range[1], 'a rare type\'s change is seen on a scale of its own');
  assert.deepEqual([two.layout.xaxis.range, two.layout.yaxis.domain], [two.layout.xaxis2.range, two.layout.yaxis2.domain], 'side by side, over the same days');
  // Under each other where the width holds one, and as high as that takes, on a page and in a file.
  const narrow = drawn(donors, 240);
  assert.ok(narrow.layout.yaxis2.domain[1] < narrow.layout.yaxis.domain[0]);
  assert.ok(bars.leastSize({ along: donors }, { width: 240, height: 100 }, { view: 'strips' }).height > bars.leastSize({ along: donors }, { width: 640, height: 100 }, { view: 'strips' }).height);

  const file = bars.exportCSV({ along }, { view: 'strips' });
  assert.deepEqual(file.columns, ['cell_type', 'sample', 'day', 'proportion', 'cells', 'line', 'line_low', 'line_high', 'left_out']);
  assert.deepEqual(file.rows.map(({ sample, day, left_out: why }) => [sample, day, why]), [['S1', 0, ''], ['S2', 28, ''], ['S3', '', 'no value of day']]);
  assert.deepEqual(bars.exportCSV({ along: donors }, { view: 'strips' }).columns.slice(0, 4), ['cell_type', 'sample', 'donor', 'day']);
  // A field named as another column of the file has.
  assert.ok(bars.exportCSV({ along: { ...along, number: 'cells' } }, { view: 'strips' }).columns.includes('cells_followed'));
});

test('a box plot outlines the boxes it is asked to in the text\'s ink, and draws the others as before', async () => {
  const boxplot = await loadPlotType('boxplot');
  const pages = [valuesPage(HOSTILE, Float64Array.from({ length: 60 }, (_, i) => Math.sin(i))), valuesPage('Beta', Float64Array.from({ length: 40 }, (_, i) => i / 7))];
  const plain = figureOf(boxplot, pages, {});
  assert.deepEqual(figureJson(figureOf(boxplot, pages, { emphasis: [] })), figureJson(plain), 'none asked draws as before');
  const outlined = figureOf(boxplot, pages, { emphasis: [HOSTILE] });
  // The page is named as given; its box is drawn heavier in the ink, the other one as it was.
  assert.equal(outlined.traces[0].line.width, 3);
  assert.notEqual(outlined.traces[0].line.color, plain.traces[0].line.color);
  assert.deepEqual({ ...outlined.traces[0], line: plain.traces[0].line }, plain.traces[0]);
  assert.deepEqual(outlined.traces[1], plain.traces[1]);
  assert.deepEqual(outlined.layout, plain.layout);
  assert.throws(() => figureOf(boxplot, pages, { emphasis: [1] }), { code: 'box-plot-emphasis' });
});

test('a group is drawn in its color whichever way the color is written, and filled with it seen through: the median is read over the fill', async () => {
  /** Every color a trace is drawn in, by where it stands. */
  const colorsOf = (part, at = '') => Object.entries(part ?? {}).flatMap(([key, value]) => (
    typeof value === 'string' && /color$/.test(key) ? [[`${at}${key}`, value]] : value !== null && typeof value === 'object' && !ArrayBuffer.isView(value) ? colorsOf(value, `${at}${key}.`) : []
  ));
  const values = Float64Array.from({ length: 40 }, (_, i) => wave(i));
  // A page's color is hex text, a category's as its field gives it (`fieldCategoryCss`), a style sheet's has spaces.
  const forms = ['#ff9900', '#F90', 'rgb(255,153,0)', 'rgb(255, 153, 0)'];
  for (const [name, filled] of [['boxplot', 1], ['violinplot', 1], ['densityplot', 1], ['histogram', 0], ['scatterplot', 1]]) {
    const definition = await loadPlotType(name);
    const drawn = [];
    for (const pageColor of forms) {
      const { traces } = name === 'scatterplot'
        ? await scatterFigure([{ ...scatterPage(40, { slope: 1, intercept: 0, r: 0.5, rSquared: 0.25, pValue: 0.2, n: 40 }), pageColor }], { showTrendline: true, showConfidenceInterval: true })
        : figureOf(definition, [{ ...valuesPage('T', values), pageColor }], {});
      // As a file reads them (`colorOf`), which stops at one that is no color.
      drawn.push(traces.flatMap(trace => colorsOf(trace).map(([at, color]) => [at, colorOf(color)])));
    }
    const fills = drawn[0].filter(([at]) => at === 'fillcolor');
    assert.ok(fills.length >= filled && fills.every(([, { rgb, alpha }]) => rgb.join() === '255,153,0' && alpha > 0 && alpha < 0.5), `${name}: ${JSON.stringify(fills)}`);
    forms.forEach((form, i) => assert.deepEqual(drawn[i], drawn[0], `${name} of ${form}`));
  }
  assert.throws(() => withAlpha('rgb(255,153,0)25', 0.5), { code: 'plot-color-form' });
});

test('a violin of two series is one violin of two halves; of more, violins side by side; the axis keeps the names\' order and the legend names the series alone', async () => {
  const violin = await loadPlotType('violinplot');
  const some = (offset, n) => Float64Array.from({ length: n }, (_, i) => offset + Math.sin(i));
  const page = (pageName, series, pageColor, values) => ({ ...valuesPage(pageName, values), series, pageColor });
  // The first name has no cell of the first series: the series keep their places all the same.
  const split = [
    page('T', 'F', '#111111', new Float64Array(0)), page('T', 'M', '#222222', some(1, 30)),
    page(HOSTILE, 'F', '#111111', some(2, 300)), page(HOSTILE, 'M', '#222222', some(3, 20)),
  ];
  const two = figureOf(violin, split, {});
  assert.deepEqual(two.traces.map(trace => [trace.x0, trace.name, trace.side, trace.showlegend, trace.line.color]), [
    [HOSTILE_ESCAPED, 'F', 'negative', true, '#111111'], ['T', 'M', 'positive', true, '#222222'], [HOSTILE_ESCAPED, 'M', 'positive', false, '#222222'],
  ]);
  assert.equal(new Set(two.traces.map(trace => trace.scalegroup)).size, 3, 'each as wide as the others, however few its cells');
  assert.deepEqual([two.layout.violinmode, two.layout.showlegend, two.layout.xaxis.categoryarray], ['overlay', true, ['T', HOSTILE_ESCAPED]]);
  assert.deepEqual(two.layout.xaxis.range, [-0.5, 1.5], 'the outer halves are drawn whole');
  // Plotly spreads a point by its jitter about `pointpos`, of a half's width: none crosses the middle, whichever are shown.
  for (const showPoints of ['all', 'outliers']) {
    for (const { side, pointpos, jitter } of figureOf(violin, split, { showPoints }).traces) {
      const [inner, outer] = [pointpos - jitter, pointpos + jitter].map(at => (side === 'negative' ? -at : at)).sort((a, b) => a - b);
      assert.ok(inner > 0 && outer < 1, `the points of the ${side} half stand from ${inner} to ${outer}`);
    }
  }
  const three = figureOf(violin, [...split, page('T', 'X', '#333333', some(0, 9))], {});
  assert.deepEqual([three.layout.violinmode, three.traces.map(trace => trace.offsetgroup), new Set(three.traces.map(trace => trace.side)).size], ['group', ['F', 'M', 'M', 'X'], 1]);
  // Without series the axis names every violin: a legend would say each name again.
  assert.equal(figureOf(violin, split.slice(1, 3).map(({ series: _series, ...each }) => each), {}).layout.showlegend, false);
  // Where every page is a curve of its own, a page in series says both and has a color of its own.
  const density = await loadPlotType('densityplot');
  const curves = figureOf(density, split.slice(2), {}).traces;
  assert.deepEqual(curves.map(trace => trace.name), [`${HOSTILE_ESCAPED}, F`, `${HOSTILE_ESCAPED}, M`]);
  assert.equal(new Set(curves.map(trace => trace.line.color)).size, 2);
});

test('a gene heatmap of a matrix of its own: the color bar says what it is, dots mark places, each row may be scaled to its range', async () => {
  const geneHeatmap = await loadPlotType('gene-heatmap');
  const page = heatmapPage();
  const plain = figureOf(geneHeatmap, page, {});
  assert.deepEqual(figureJson(figureOf(geneHeatmap, page, { marks: [], scale: 'none' })), figureJson(plain), 'nothing asked draws as before');

  // A connectivity matrix: groups by groups, its own words on the color bar, the tree's edges dotted.
  const groups = ['Ductal', HOSTILE, 'Beta'];
  const matrix = { values: Float32Array.of(NaN, 0.5, 0.1, 0.5, NaN, 0.9, 0.1, 0.9, NaN), genes: groups, groupNames: groups, nRows: 3, nCols: 3, transform: 'none' };
  const marked = figureOf(geneHeatmap, { matrix, valueLabel: `connectivity ${HOSTILE}` }, { marks: [{ row: 1, column: 0 }, { row: 2, column: 1 }] });
  const [cells, dots] = marked.traces;
  assert.equal(cells.colorbar.title.text.replaceAll('<br>', ' '), `connectivity ${HOSTILE_ESCAPED}`);
  assert.deepEqual(cells.z[0], [null, 0.5, Math.fround(0.1)], 'the diagonal is no value');
  // Pointed at, a square says its value, one that has none in words, and what the data knows of it.
  assert.deepEqual([cells.hovertext[0], cells.hovertemplate], [['Value: none', 'Value: 0.50', 'Value: 0.10'], '<b>%{x}</b><br>Group: %{y}<br>%{hovertext}<extra></extra>']);
  assert.deepEqual([plain.traces[0].hovertext, plain.traces[0].hovertemplate], [undefined, '<b>%{x}</b><br>Group: %{y}<br>Value: %{z:.2f}<extra></extra>']);
  // A group is put into words when the pointer first reaches it.
  const asked = [];
  const facts = (gene, group) => { asked.push(group); return [`${groups[gene]} in ${groups[group]}`]; };
  const known = figureOf(geneHeatmap, { matrix, facts }, {}).traces[0].hovertext;
  assert.deepEqual([known.length, asked], [3, []]);
  assert.equal(known[2][1], `Value: 0.90<br>${HOSTILE_ESCAPED} in Beta`);
  assert.equal(known[2][2], `Value: none<br>Beta in Beta`);
  assert.deepEqual(asked, [2, 2, 2]);
  // Nor does an image, which Plotly draws from a copy of all it is given, ask for any.
  const shown = { data: figureOf(geneHeatmap, { matrix, facts }, {}).traces, layout: {}, _context: {} };
  globalThis.window.Plotly.toImage = async copied => `<svg>${JSON.stringify(copied.data)}</svg>`;
  const image = await (await imageOf(shown, { format: 'svg', width: 300, height: 200 })).text();
  assert.deepEqual([asked, image.includes('"z"'), 'hovertext' in shown.data[0]], [[2, 2, 2], true, true], 'the plot shown keeps its words');
  assert.deepEqual([dots.type, dots.mode, dots.x, dots.y], ['scatter', 'markers', ['Ductal', HOSTILE_ESCAPED], [HOSTILE_ESCAPED, 'Beta']]);
  assert.equal(dots.hoverinfo, 'skip');
  assert.throws(() => figureOf(geneHeatmap, { matrix }, { marks: [{ row: 3, column: 0 }] }), { code: 'heatmap-mark' });

  // Trends: each row drawn (a gene) from 0 at its least to 1 at its largest; a flat row is 0, a missing value stays missing.
  const trends = { values: Float32Array.of(1, 5, 7, 2, 5, NaN, 3, 5, 9), genes: ['t0', 't1', 't2'], groupNames: ['Ins1', 'Flat', 'Gcg'], nRows: 3, nCols: 3, transform: 'none' };
  const scaled = figureOf(geneHeatmap, { matrix: trends }, { scale: 'row-range' });
  assert.deepEqual(scaled.traces[0].z, [[0, 0.5, 1], [0, 0, 0], [0, null, 1]]);
  assert.throws(() => figureOf(geneHeatmap, { matrix: trends }, { scale: 'columns' }), { code: 'heatmap-scale' });

  // The marker panel's z-scores, as it draws them by default: a group's high expression red, low blue, and the
  // scale's neutral middle at z = 0 although the values reach further up than down. Sequential scales run light to dark.
  const zscores = { values: Float32Array.of(-0.8, 2.3, 0.4, -0.5, 1.1, -0.2), genes: ['Ins1', 'Gcg', 'Sst'], groupNames: ['Alpha', 'Beta'], nRows: 3, nCols: 2, transform: 'zscore' };
  const [markers] = figureOf(geneHeatmap, { matrix: zscores, clustering: null }, {}).traces;
  const drawn = markers.z.flat().filter(Number.isFinite);
  const colorOf = value => colorAtValue(markers, drawn, value);
  assert.ok(isRed(colorOf(2.3)), `the highest z-score is red, not ${colorOf(2.3)}`);
  assert.ok(isBlue(colorOf(-0.8)), `the lowest z-score is blue, not ${colorOf(-0.8)}`);
  assert.deepEqual(rgbOf(colorOf(0)), rgbOf(markers.colorscale[Math.floor(markers.colorscale.length / 2)][1]), 'z = 0 is the neutral middle');
  // Its bar names both ends and 0, the range even about 0 as drawn; a short bar's own ticks can leave "0" alone.
  assert.deepEqual(markers.colorbar.ticktext, ['−2.3', '0', '2.3']);
  assert.ok(isBlue(colorOf(markers.colorbar.tickvals[0])) && isRed(colorOf(markers.colorbar.tickvals[2])), 'the bar\'s low end blue, its high end red');
  // A 0 closer to an end than their two numbers are wide is left out (a sequential scale's range is not even about 0).
  const barOf = (low, high, colorscale) => figureOf(geneHeatmap, { matrix: { ...zscores, values: Float32Array.of(low, 1, 1, 1, 1, high) }, clustering: null }, { colorscale }).traces[0].colorbar.ticktext;
  assert.deepEqual(barOf(-0.25, 4.75, 'Viridis'), ['−0.25', '4.8']);
  assert.deepEqual(barOf(-1, 4, 'Viridis'), ['−1', '0', '4']);
  assert.deepEqual(barOf(-0.25, 4.75, 'RdBu'), ['−4.8', '0', '4.8']);
  const fixed = figureOf(geneHeatmap, { matrix: zscores, clustering: null }, { rangeMode: 'zscore' }).traces[0];
  assert.deepEqual(fixed.colorbar.ticktext, ['−3', '0', '3']);
  // An end with values past it, drawn in its color, says so.
  const past = (low, high) => figureOf(geneHeatmap, { matrix: { ...zscores, values: Float32Array.of(low, 1, 1, 1, 1, high) }, clustering: null }, { rangeMode: 'zscore' }).traces[0].colorbar.ticktext;
  assert.deepEqual([past(-1, 5.2), past(-3.5, 3)], [['−3', '0', '≥ 3'], ['≤ −3', '0', '3']]);
  const heatmap = await loadPlotType('heatmap');
  for (const colorscale of ['Blues', 'Reds', 'Greens', 'YlOrRd', 'Viridis']) {
    for (const [type, cells] of [['gene-heatmap', figureOf(geneHeatmap, { matrix: zscores, clustering: null }, { colorscale }).traces[0]],
      ['heatmap', figureOf(heatmap, [categoricalPage('A', ['a', 'a', 'b']), categoricalPage('B', ['b', 'b', 'b', 'a'])], { colorscale }).traces[0]]]) {
      const values = cells.z.flat().filter(Number.isFinite);
      const [least, most] = [Math.min(...values), Math.max(...values)].map(value => luminanceOf(colorAtValue(cells, values, value)));
      assert.ok(colorscale === 'Viridis' ? most > least : most < least, `${type} ${colorscale}: the highest value is the ${colorscale === 'Viridis' ? 'brightest' : 'darkest'}`);
    }
  }
});

/** The color Plotly gives `value` on a heatmap trace: its domain (centered on `zmid`), its stops, reversed or not. */
function colorAtValue(trace, values, value) {
  let low = trace.zauto === false ? trace.zmin : Math.min(...values);
  let high = trace.zauto === false ? trace.zmax : Math.max(...values);
  if (trace.zauto !== false && trace.zmid !== undefined) {
    const reach = Math.max(trace.zmid - low, high - trace.zmid);
    [low, high] = [trace.zmid - reach, trace.zmid + reach];
  }
  assert.ok(Array.isArray(trace.colorscale), 'a heatmap is handed its stops, not a Plotly name');
  const t = Math.min(1, Math.max(0, (value - low) / (high - low)));
  const at = trace.reversescale === true ? 1 - t : t;
  let stop = 1;
  while (stop < trace.colorscale.length - 1 && trace.colorscale[stop][0] < at) stop += 1;
  const [t0, c0] = trace.colorscale[stop - 1];
  const [t1, c1] = trace.colorscale[stop];
  const f = t1 > t0 ? (at - t0) / (t1 - t0) : 0;
  const [from, to] = [rgbOf(c0), rgbOf(c1)];
  return `rgb(${from.map((channel, i) => Math.round(channel + (to[i] - channel) * f)).join(',')})`;
}
function rgbOf(color) {
  const hex = /^#([0-9a-f]{6})$/i.exec(color);
  if (hex !== null) return [0, 2, 4].map(at => Number.parseInt(hex[1].slice(at, at + 2), 16));
  return color.match(/\d+/g).map(Number);
}
const isRed = color => { const [r, , b] = rgbOf(color); return r > b + 60; };
const isBlue = color => { const [r, , b] = rgbOf(color); return b > r + 60; };
const luminanceOf = color => { const [r, g, b] = rgbOf(color); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };

test('a plot of many names measures each text once while it is laid out, whatever sizes and places it tries', async () => {
  const [dotplot, geneHeatmap] = [await loadPlotType('dotplot'), await loadPlotType('gene-heatmap')];
  const groups = Array.from({ length: 60 }, (_, at) => `Haematopoietic lineage, type ${at} of the first trimester`);
  const genes = ['CD3D', 'CD19', 'HBB'];
  const each = genes.length * groups.length;
  const values = Float64Array.from({ length: each }, (_, at) => (at % 10) / 10);
  const dots = {
    layout: 'dot', swap: false, genes, keys: genes, geneSets: [{ name: 'Mine', set: 'Mine', start: 0, end: genes.length }], groups, splits: null,
    fraction: values, color: values, mean: values, measured: new Uint32Array(each).fill(9), cellCounts: groups.map(() => 9),
    parts: [{ start: 0, end: genes.length, scale: 0, fields: false, modality: null, counted: 'above', values: '', cutoff: 0 }],
    scales: [{ map: 'Viridis', label: 'Mean expression' }], sizeLabel: 'Cells above 0 (%)', maxDotSize: 'auto',
  };
  const matrix = { values: Float32Array.from(values), genes: groups, groupNames: genes, nRows: groups.length, nCols: genes.length, transform: 'zscore' };
  for (const [definition, data] of [[dotplot, dots], [geneHeatmap, { matrix }]]) {
    // A font may arrive once the thread is free: each layout measures anew.
    const layOut = async () => {
      await Promise.resolve();
      measuredTexts.length = 0;
      const { height = 300 } = definition.panelRoom?.(data, { width: 260 }) ?? {};
      return figureOf(definition, data, {}, { width: 260, height, onPaper: false }).layout;
    };
    const first = await layOut();
    const [measured, distinct] = [measuredTexts.length, new Set(measuredTexts).size];
    assert.ok(distinct >= groups.length, definition.id);
    assert.equal(measured, distinct, definition.id);
    assert.deepEqual(await layOut(), first, definition.id);
    assert.equal(measuredTexts.length, measured, definition.id);
  }
});

test('a gene heatmap that scrolls its rows draws a window of them at the resolution its plot has room for, every row reached, and says which it shows', async () => {
  const geneHeatmap = await loadPlotType('gene-heatmap');
  const rowWindow = await import('../assets/js/app/analysis/plots/row-window.js');
  // 1,000 genes over 6 bins, a missing value now and then; drawn in an order of their own, gene 3 not among them.
  const genes = 1000;
  const bins = 6;
  const values = Float32Array.from({ length: genes * bins }, (_, at) => (at % 97 === 5 ? NaN : Math.sin(at * 0.37) * (1 + (at % 7))));
  const order = Int32Array.from({ length: genes }, (_, at) => (at * 7) % genes).filter(row => row !== 3);
  const names = Array.from({ length: genes }, (_, gene) => (gene === 0 ? `G${HOSTILE}` : `Gene${gene}`));
  const matrix = { values, genes: names, groupNames: Array.from({ length: bins }, (_, bin) => `t${bin}`), nRows: genes, nCols: bins, transform: 'none', order };
  const page = { matrix, valueLabel: 'trend', rowOrderLabel: 'by strength' };
  const options = { ...geneHeatmap.defaultOptions, colorscale: 'Viridis', reverseColorscale: false, rangeMode: 'fixed', zmin: 0, zmax: 1, scale: 'row-range', scrollRows: true };
  const viewport = { width: 400, height: 320 };
  const drawn = (window, size = viewport) => {
    const asked = window === undefined ? options : { ...options, rowWindow: window };
    return { traces: geneHeatmap.buildTraces(page, asked, null, size), layout: geneHeatmap.buildLayout(page, asked, null, size) };
  };
  // A row as drawn: scaled to its own range over its finite values.
  const scaled = row => {
    const own = Array.from(values.subarray(row * bins, row * bins + bins));
    const finite = own.filter(Number.isFinite);
    const least = Math.min(...finite);
    const span = Math.max(...finite) - least || 1;
    return own.map(value => (Number.isFinite(value) ? (value - least) / span : null));
  };
  const plotHeight = layout => viewport.height - layout.margin.t - layout.margin.b;

  // Opened: the first rows of the order, each tall enough for its name, named on the row axis.
  const first = drawn();
  const [cells] = first.traces;
  const rows = Math.floor(plotHeight(first.layout) / rowWindow.READABLE_ROW_PX);
  assert.deepEqual(first.layout.yaxis.range, [rows, 0], 'the first rows, top down');
  assert.deepEqual(cells.y, Array.from({ length: rows + 1 }, (_, at) => at), 'a band a row');
  assert.deepEqual(cells.x, Array.from({ length: bins + 1 }, (_, at) => at), 'a column a bin');
  for (let band = 0; band < rows; band++) {
    assert.deepEqual(cells.z[band].map(value => (value === null ? null : Number(value.toFixed(12)))), scaled(order[band]).map(value => (value === null ? null : Number(value.toFixed(12)))), `band ${band}`);
  }
  // Gene 0, first in the order, has a name Plotly would read as markup: drawn as its text.
  assert.deepEqual(first.layout.yaxis.ticktext.slice(0, 2), [`G${HOSTILE_ESCAPED}`, names[order[1]]]);
  assert.equal(cells.text[0][0], `G${HOSTILE_ESCAPED}`, 'the hover names the band\'s gene');
  assert.equal(first.layout.annotations[0].text, `Genes 1–${rows} of 999`);
  assert.equal(first.layout.yaxis.title.text, 'by strength');
  assert.ok(first.layout.shapes[0].y1 === 1 && first.layout.shapes[0].y0 < 1, 'the window\'s bar at the top of the whole');
  assert.deepEqual([cells.colorbar.y, cells.colorbar.yanchor, cells.colorbar.yref], [0, 'top', undefined], 'the color bar placed under the plot by pixels, at any size');
  assert.ok(cells.colorbar.ypad > 0);

  // Every row in view: bands of whole runs, each the mean of its rows' finite values, named by ranks.
  const all = drawn({ top: 0, span: 999 });
  const height = plotHeight(all.layout);
  const per = rowWindow.rowsPerBand({ top: 0, span: 999 }, 999, height);
  assert.ok(per > 1 && per < rowWindow.LEVEL_BLOCK_ROWS);
  const [overview] = all.traces;
  assert.ok(overview.z.length <= height, 'no more bands than pixel rows');
  // Evenly spaced edges (Plotly draws them as one image), the last band reaching past the last row with those there are.
  const steps = overview.y.slice(1).map((edge, at) => edge - overview.y[at]);
  assert.ok(steps.every(step => step === per) && overview.y.at(-1) >= 999 && overview.y.at(-2) < 999, 'evenly to the last row');
  const meanOf = (start, end, column) => {
    const held = [];
    for (let position = start; position < Math.min(end, order.length); position++) {
      const value = scaled(order[position])[column];
      if (value !== null) held.push(value);
    }
    return held.length === 0 ? null : held.reduce((sum, value) => sum + value, 0) / held.length;
  };
  for (const band of [0, 7, overview.z.length - 1]) {
    for (let column = 0; column < bins; column++) assert.ok(Math.abs(overview.z[band][column] - meanOf(overview.y[band], overview.y[band + 1], column)) < 1e-12, `band ${band} column ${column}`);
  }
  assert.equal(overview.text[0][0], `genes 1–${per} (mean)`);
  assert.equal(all.layout.annotations[0].text, `Genes 1–999 of 999 · ${per} a row`);
  assert.ok(all.layout.yaxis.ticktext.every(text => /^[\d,]+$/.test(text)), 'ranks where rows have no room for names');
  assert.equal(all.layout.shapes, undefined, 'no bar where the whole is in view');

  // Zoomed out on a short plot: bands of whole blocks. Without levels the rows are summed; with them the blocks: the same means.
  const short = { width: 400, height: 140 };
  const blocked = drawn({ top: 0, span: 999 }, short);
  const shortHeight = short.height - blocked.layout.margin.t - blocked.layout.margin.b;
  assert.ok(rowWindow.needsLevels({ top: 0, span: 999 }, 999, shortHeight));
  assert.ok(blocked.traces[0].y.every(edge => edge % rowWindow.LEVEL_BLOCK_ROWS === 0 || edge === 999), 'bands on block edges');
  assert.ok(blocked.traces[0].z.length <= shortHeight, 'no more bands than pixel rows');
  const levels = await rowWindow.ensureLevels(matrix, 'row-range');
  assert.equal(rowWindow.levelsOf(matrix, 'row-range'), levels, 'built once');
  const fromLevels = drawn({ top: 0, span: 999 }, short).traces[0];
  assert.deepEqual(fromLevels.y, blocked.traces[0].y);
  fromLevels.z.forEach((line, band) => line.forEach((value, column) => assert.ok(Math.abs(value - blocked.traces[0].z[band][column]) < 1e-6, `block band ${band} column ${column}`)));

  // Scrolled: band edges stay on multiples of the band's length, so each band holds the same rows as it moves.
  const scrolled = drawn({ top: 333.4, span: 600 }).traces[0];
  const length = scrolled.y[1] - scrolled.y[0];
  assert.ok(scrolled.y.slice(0, -1).every(edge => edge % length === 0) && scrolled.y[0] <= 333 && scrolled.y.at(-1) >= 933);
  // Held inside the rows: past the last, the window ends on it.
  assert.deepEqual(drawn({ top: 5000, span: 10 }).layout.yaxis.range, [999, 989]);
  // Fewer pixel columns than bins: the bins grouped, the hover naming each group's first and last.
  const narrow = drawn(undefined, { width: plotWidthFor(first.layout, 3), height: 320 }).traces[0];
  assert.ok(narrow.x.length - 1 <= 3);
  assert.equal(narrow.customdata[0][0], 't0–t1');

  // Many bins on a large plot: bands longer than a pixel row, so a draw holds no more cells than a frame draws.
  const wide = { matrix: { ...matrix, values: Float32Array.from({ length: genes * 600 }, (_, at) => Math.cos(at)), groupNames: Array.from({ length: 600 }, (_, bin) => `b${bin}`), nCols: 600 }, valueLabel: 'trend' };
  const large = geneHeatmap.buildTraces(wide, { ...options, rowWindow: { top: 0, span: 999 } }, null, { width: 1100, height: 700 })[0];
  assert.equal(large.x.length - 1, 600, 'every bin its own column where the plot has room');
  assert.ok(large.z.length * large.z[0].length <= 150_000 && large.z.length < 700 - 94, `${large.z.length} bands`);
  assert.ok(large.y.at(-1) >= 999 && large.y.at(-2) < 999);

  // Its CSV is every row drawn, in order.
  const csv = geneHeatmap.exportCSV(page, options);
  assert.deepEqual(csv.rows.map(row => row.gene), [...order].map(row => names[row]));

  // What it refuses: marks, dendrograms or values beside it; an order that repeats a row; an order on a heatmap that does not scroll.
  assert.throws(() => geneHeatmap.buildTraces(page, { ...options, marks: [{ row: 0, column: 0 }] }, null, viewport), { code: 'heatmap-scroll-overlays' });
  assert.throws(() => geneHeatmap.buildTraces({ matrix: { ...matrix, order: Int32Array.of(1, 1) } }, options, null, viewport), { code: 'heatmap-row-order-twice' });
  assert.throws(() => geneHeatmap.buildTraces(page, { ...options, scrollRows: false }, null, viewport), { code: 'heatmap-row-order-without-scroll' });
});

/** The width of a figure whose plot is `pixels` wide, by its margins. */
function plotWidthFor(layout, pixels) {
  return pixels + layout.margin.l + layout.margin.r;
}

test('a gene heatmap draws the tree of each axis it clustered and makes room for that tree alone', async () => {
  const geneHeatmap = await loadPlotType('gene-heatmap');
  const matrix = { values: Float32Array.of(-0.8, 2.3, 0.4, -0.5, 1.1, -0.2), genes: ['Ins1', 'Gcg', 'Sst'], groupNames: ['Alpha', 'Beta'], nRows: 3, nCols: 2, transform: 'zscore' };
  const leaf = id => ({ isLeaf: true, id });
  const genes = { rowDendrogram: { height: 2, left: { height: 1, left: leaf(0), right: leaf(1) }, right: leaf(2) }, rowOrder: [0, 1, 2] };
  const groups = { colDendrogram: { height: 1, left: leaf(0), right: leaf(1) }, colOrder: [0, 1] };
  const none = { rowDendrogram: null, rowOrder: [0, 1, 2], colDendrogram: null, colOrder: [0, 1] };
  // The marker panel clusters one axis or both; the axis it left has no tree (null), and both trees are asked for by default.
  for (const [what, clustering, rows, cols] of [
    ['genes only', { ...none, ...genes }, true, false],
    ['groups only', { ...none, ...groups }, false, true],
    ['both', { ...none, ...genes, ...groups }, true, true],
    ['neither', none, false, false],
  ]) {
    const figure = figureOf(geneHeatmap, { matrix, clustering }, {});
    const trees = figure.traces.filter(trace => trace.mode === 'lines').map(trace => trace.xaxis);
    assert.deepEqual(trees, [...(rows ? ['x2'] : []), ...(cols ? ['x3'] : [])], `${what}: the trees drawn`);
    assert.equal(figure.layout.xaxis2 !== undefined, rows, `${what}: room above for the genes' tree`);
    assert.equal(figure.layout.yaxis3 !== undefined, cols, `${what}: room beside for the groups' tree`);
  }
  // A tree turned off is not drawn, nor room made for it.
  const off = figureOf(geneHeatmap, { matrix, clustering: { ...genes, ...groups } }, { showRowDendrogram: false });
  assert.deepEqual(off.traces.filter(trace => trace.mode === 'lines').map(trace => trace.xaxis), ['x3']);
  assert.equal(off.layout.xaxis2, undefined);
});

test('a gene heatmap of nothing says the caller\'s words, else the marker panel\'s', async () => {
  const geneHeatmap = await loadPlotType('gene-heatmap');
  const drawn = text => {
    const container = { ownerDocument: { createElement: () => ({}) }, replaceChildren(child) { this.child = child; } };
    return geneHeatmap.render({ matrix: null, ...(text === undefined ? {} : { emptyText: text }) }, geneHeatmap.defaultOptions, container, null).then(() => container.child.textContent);
  };
  assert.equal(await drawn('No group has a cell.'), 'No group has a cell.');
  assert.equal(await drawn(undefined), 'No genes pass the filters.');
});

test('a plot colored by a category draws each in the color and under the name its field\'s legend gives it, a chosen palette\'s included, the cells without one as Missing in their gray: the scatter plot\'s traces and the pie\'s slices', async () => {
  const { createDataLayer } = await import('../assets/js/app/analysis/data/data-layer.js');
  const { categoryPaletteColor } = await import('../assets/js/data/palettes.js');
  const { getPlotTheme } = await import('../assets/js/app/analysis/shared/plot-theme.js');
  // A field drawn in Okabe–Ito (the legend's Palette menu writes a category's colors), one category named "Unknown",
  // one with no name; its legend lists them in this order, neither sorted nor as the cells first meet them.
  const categories = ['T', 'Unknown', '', 'NK', 'B'];
  const rgb = categories.map((_, index) => categoryPaletteColor('okabe-ito', index).map(channel => Math.round(channel * 255)));
  const field = { key: 'cell_type', kind: 'category', categories, _categoryColors: Uint8Array.from(rgb.flat()) };
  const css = index => `rgb(${rgb[index].join(',')})`;
  const dataLayer = createDataLayer({ obsData: { fields: [{ key: 'n_counts', kind: 'continuous' }, field] } }, { enableNotifications: false, enableVersionTracking: false });
  const values = ['NK', null, 'T', 'Unknown', 'NK', '', 'T', null];
  const key = dataLayer.categoryKeyOf('cell_type', values);
  assert.deepEqual(key, [
    { value: 'T', name: 'T', color: css(0) },
    { value: 'Unknown', name: 'Unknown', color: css(1) },
    { value: '', name: '(empty)', color: css(2) },
    { value: 'NK', name: 'NK', color: css(3) },
    { value: null, name: 'Missing', color: 'rgb(211,211,211)' },
  ]);
  assert.throws(() => dataLayer.categoryKeyOf('cell_type', ['Monocyte']), { code: 'analysis-color-category' });
  assert.throws(() => dataLayer.categoryKeyOf('n_counts', ['1']), { code: 'analysis-color-field-kind' });

  // The scatter plot: a trace a category, in the legend's order, color and name; Missing apart from "Unknown".
  const n = values.length;
  const page = scatterPage(n, { colorValues: values, colorVariable: 'cell_type', categoryKey: key });
  const { traces } = await scatterFigure([page], { pointLayer: false, curves: [], referenceLines: [] });
  const byCategory = traces.filter(trace => trace.legendgroup !== undefined);
  assert.deepEqual(byCategory.map(trace => [trace.name, trace.marker.color, trace.x.length]), [
    ['T', css(0), 2], ['Unknown', css(1), 1], ['(empty)', css(2), 1], ['NK', css(3), 2], ['Missing', 'rgb(211,211,211)', 2],
  ]);
  assert.match(byCategory[2].hovertemplate, /cell_type: \(empty\)<extra>/);
  // A page colored by a category without its key is refused, never drawn in a palette of the plot's own.
  await assert.rejects(scatterFigure([{ ...page, categoryKey: undefined }], {}), { code: 'category-key-missing' });
  await assert.rejects(scatterFigure([{ ...page, categoryKey: key.slice(1) }], {}), { code: 'category-key-unknown' });

  // The pie: each slice in its category's color and name; the categories past the most it shows are "Other", muted.
  const pieplot = await loadPlotType('pieplot');
  const cells = ['NK', 'NK', 'NK', 'T', 'T', 'Unknown', ''];
  const pies = figureOf(pieplot, [{ pageId: 'A', pageName: 'A', values: cells, categoryKey: dataLayer.categoryKeyOf('cell_type', cells) }], { maxCategories: 3 }).traces;
  assert.deepEqual(pies[0].labels, ['NK', 'T', 'Other']);
  assert.deepEqual(pies[0].marker.colors, [css(3), css(0), getPlotTheme().textMuted]);
  assert.throws(() => figureOf(pieplot, [{ pageId: 'A', pageName: 'A', values: cells }], {}), { code: 'category-key-missing' });

  // Two pages: the same slices in the same order in both pies, whichever is larger in each, so one legend names
  // them and "Other" is the same categories; a page weighs the same whatever its cells.
  const few = ['T', 'T', 'T', 'Unknown'];
  const categoryKey = dataLayer.categoryKeyOf('cell_type', [...cells, ...few]);
  const two = [{ pageId: 'A', pageName: 'A', values: cells, categoryKey }, { pageId: 'B', pageName: 'B', values: few, categoryKey }];
  const pair = figureOf(pieplot, two, { maxCategories: 3 }).traces;
  assert.deepEqual(pair.map(pie => [pie.labels, pie.values, pie.showlegend, pie.title.text]), [
    [['T', 'NK', 'Other'], [2, 3, 2], true, '<b>A</b>'], [['T', 'NK', 'Other'], [3, 0, 1], true, '<b>B</b>'],
  ]);
  // Unsorted: the legend's order.
  assert.deepEqual(figureOf(pieplot, two, { sortByValue: false }).traces[1].labels, ['T', 'Unknown', '(empty)', 'NK']);
  assert.deepEqual(pieplot.exportCSV(two, { ...pieplot.defaultOptions, maxCategories: 3 }).rows.map(row => Object.values(row)), [
    ['A', 'T', 2, '28.57'], ['A', 'NK', 3, '42.86'], ['A', 'Other', 2, '28.57'],
    ['B', 'T', 3, '75.00'], ['B', 'NK', 0, '0.00'], ['B', 'Other', 1, '25.00'],
  ]);
});

test('bars that lie are named beside them, whole where there is room and cut in the middle where there is not', async () => {
  const barplot = await loadPlotType('barplot');
  const categories = ['ENSMUSG00000070570', 'ENSMUSG00000023868', HOSTILE, 'Sst'];
  const pages = [{ pageName: 'Genes', categories, heights: [4, 3, 2, 1], heightsLabel: 'score' }];
  const named = (width, height) => {
    const { traces, layout } = figureOf(barplot, pages, { sortBy: 'none', orientation: 'horizontal' }, { width, height });
    assert.deepEqual(layout.yaxis.tickvals.filter(value => !traces[0].y.includes(value)), [], 'a tick stands at a bar of the trace');
    return { shown: layout.yaxis.ticktext, left: layout.margin.l };
  };
  // 6 px a letter: 108 for an identifier.
  const wide = named(700, 320);
  assert.deepEqual(wide.shown, ['ENSMUSG00000070570', 'ENSMUSG00000023868', HOSTILE_ESCAPED, 'Sst']);
  const narrow = named(200, 320);
  assert.deepEqual(narrow.shown, ['ENSMUSG00…70570', 'ENSMUSG00…23868', HOSTILE_ESCAPED, 'Sst']);
  assert.ok(wide.left >= 108 && narrow.left <= 100, `${wide.left} and ${narrow.left} px`);
  assert.deepEqual(named(700, 110).shown, ['ENSMUSG00000070570', 'Sst'], 'the first and the last where there is no room for more');
});

test('a line plot names each curve where it runs clear of the others, as many as have room, and breaks where a value is none', async () => {
  const linePlot = await loadPlotType('line-plot');
  const x = Float64Array.of(10, 20, 30, 40);
  const curve = (name, y) => ({ name, color: 'rgb(1,2,3)', y: Float64Array.from(y), said: y.map(value => `${value} ${name}`) });
  const data = { x, curves: [curve(HOSTILE, [8, 4, 2, 1]), curve('apart', [0.1, 0.2, 0.5, 1]), curve('short', [NaN, 1.5, NaN, 0])], xLabel: 'distance', yLabel: HOSTILE };
  const viewport = { width: 700, height: 400 };
  const { traces, layout } = figureOf(linePlot, data, { log: true, referenceLines: [{ axis: 'y', value: 1, label: 'chance' }] }, viewport);
  // The first curve is drawn last, over the others; then the hover of the line at 1.
  assert.deepEqual(traces.map(({ name }) => name), ['short', 'apart', HOSTILE_ESCAPED, undefined]);
  assert.deepEqual(traces[0].y, [null, 1.5, null, null], 'no value, and none a logarithm holds, break the line');
  assert.equal(traces[2].text[0], `8 ${HOSTILE_ESCAPED}`);
  const named = layout.annotations.map(({ text, x: at }) => [/^<span style="color:rgb\(1,2,3\)"><b>— <\/b><\/span>(.*)$/.exec(text)[1], at]);
  assert.deepEqual(named.sort(), [[HOSTILE_ESCAPED, 10], ['apart', 10], ['short', 20]].sort());
  assert.ok(Math.abs(layout.annotations.find(({ text }) => text.endsWith('apart')).y - Math.log10(0.1)) < 1e-12, 'on a logarithmic axis a place is its logarithm');
  assert.equal(layout.yaxis.title.text, HOSTILE_ESCAPED);
  assert.deepEqual([layout.yaxis.ticktext[0], layout.yaxis.ticktext.at(-1), layout.yaxis.type], ['0.08', '10', 'log']);
  assert.deepEqual(layout.shapes.map(({ y0, y1 }) => [y0, y1]), [[1, 1]]);

  // Few curves are all named, one that starts steep and lowest too, each name clear of every curve and of the others.
  const far = Float64Array.from({ length: 20 }, (_, i) => 13.5 * (i + 1));
  const toOne = (from, by) => Array.from(far, (_, i) => 1 + (from - 1) * by ** i);
  const four = { ...data, x: far, curves: [curve('T cell', toOne(1.8, 0.85)), curve('Macrophage', toOne(0.85, 0.5).map((value, i) => value + 0.2 * Math.sin(i / 6))), curve('Fibroblast', [0.36, 0.53, 0.44, 0.45, 0.53, ...toOne(0.6, 0.8).slice(0, 15)]), curve('Epithelial', toOne(0.83, 1.02))] };
  const size = { width: 610, height: 200 };
  const drawn = figureOf(linePlot, four, { log: true, referenceLines: [{ axis: 'y', value: 1, label: 'chance' }] }, size).layout;
  assert.deepEqual(drawn.annotations.map(({ text }) => text.replace(/<[^>]*>|— /g, '')).sort(), ['Epithelial', 'Fibroblast', 'Macrophage', 'T cell']);
  const [wide, high] = [size.width - drawn.margin.l - drawn.margin.r, size.height - drawn.margin.t - drawn.margin.b];
  const right = value => (value / drawn.xaxis.range[1]) * wide;
  const below = value => (1 - (value - drawn.yaxis.range[0]) / (drawn.yaxis.range[1] - drawn.yaxis.range[0])) * high;
  const boxes = drawn.annotations.map(({ x: at, y, ax, ay, text }) => ({ x: right(at) + ax, y: below(y) + ay, half: text.replace(/<[^>]*>/g, '').length * 3 }));
  for (const [index, box] of boxes.entries()) {
    // The line that leads to it crosses no other curve.
    const { x: at, y: from } = drawn.annotations[index];
    for (const { y } of four.curves) assert.ok((below(Math.log10(y[far.indexOf(at)])) - below(from)) * (below(Math.log10(y[far.indexOf(at)])) - box.y) > -1e-6, `line of name ${index}`);
    for (const { y } of four.curves) for (let i = 0; i < far.length; i++) assert.ok(Math.abs(right(far[i]) - box.x) > box.half || Math.abs(below(Math.log10(y[i])) - box.y) > 5, `name ${index} at place ${i}`);
    for (const other of boxes.slice(index + 1)) assert.ok(Math.abs(other.x - box.x) >= other.half + box.half || Math.abs(other.y - box.y) >= 10, 'two names');
  }

  // In a bundle that leaves a curve no room of its own, it is named past the others.
  const bundle = { ...four, curves: [['above', 0.02], ['between', 0], ['below', -0.02]].map(([name, by]) => curve(name, toOne(2, 0.85).map(value => value + by))) };
  assert.equal(figureOf(linePlot, bundle, { log: true }, size).layout.annotations.length, 3);

  // Of more curves than eight colors tell apart, those with a name stand out.
  const many = { ...data, curves: Array.from({ length: 12 }, (_, type) => curve(`t${type}`, [12 - type, 6, 3, 1])) };
  const small = figureOf(linePlot, many, { log: true }, { width: 260, height: 180 });
  const said = small.layout.annotations.map(({ text }) => /t\d+$/.exec(text)[0]);
  assert.ok(said.length >= 2 && said.length <= 5, `${said.length} names`);
  assert.deepEqual(small.traces.filter(({ opacity }) => opacity === 1).map(({ name }) => name).sort(), [...said].sort());
  assert.deepEqual(figureOf(linePlot, { ...data, curves: [curve('none', [NaN, NaN, NaN, NaN])] }, { log: true }, viewport).traces, []);
});
