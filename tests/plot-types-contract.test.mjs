/**
 * Contract: what a caller adds to the histogram, scatter plot, bar plot, box
 * plot and gene heatmap (a threshold's reference lines, every point as one
 * image with its name, a continuous color scale, a curve over the points,
 * bars given as they are with a line on a second axis, marked categories, an
 * outlined box, a matrix of its own with its color bar's words, dots on it
 * and each row scaled to its range) draws exactly that, and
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
  categoricalPage, figureJson, figureOf as drawnFigure, heatmapPage, plainFigures, plotTypeOf, scatterFigure as drawnScatter, scatterPage, valuesPage, wave,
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

  assert.throws(() => figureOf(histogram, pages, { referenceLines: [{ x: Number.NaN, label: 'a' }] }), /reference line/);
});

test('a scatter plot with its drawing options off draws as before', async () => {
  assert.deepEqual(figureJson(await scatterFigure([scatterPage(40)], { pointLayer: false, curves: [], referenceLines: [] })), BEFORE.scatter);
  assert.deepEqual(figureJson(await scatterFigure([scatterPage(1200)], { pointLayer: false, curves: [], referenceLines: [] })), BEFORE.scatterDense);
  // Past the density threshold, the density over a sample: a contour of the grid Plotly's histogram2dcontour bins
  // (tests/browser/analysis-scatter-density-identity.spec.mjs draws the two and compares them).
  assert.deepEqual(BEFORE.scatterDense.traces.map(trace => trace.type), ['contour', 'scatter']);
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
  assert.throws(() => figureOf(boxplot, pages, { emphasis: [1] }), /emphasis/);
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
  assert.equal(cells.colorbar.title.text, `connectivity ${HOSTILE_ESCAPED}`);
  assert.deepEqual(cells.z[0], [null, 0.5, Math.fround(0.1)], 'the diagonal is no value');
  assert.deepEqual([dots.type, dots.mode, dots.x, dots.y], ['scatter', 'markers', ['Ductal', HOSTILE_ESCAPED], [HOSTILE_ESCAPED, 'Beta']]);
  assert.equal(dots.hoverinfo, 'skip');
  assert.throws(() => figureOf(geneHeatmap, { matrix }, { marks: [{ row: 3, column: 0 }] }), /mark/);

  // Trends: each row drawn (a gene) from 0 at its least to 1 at its largest; a flat row is 0, a missing value stays missing.
  const trends = { values: Float32Array.of(1, 5, 7, 2, 5, NaN, 3, 5, 9), genes: ['t0', 't1', 't2'], groupNames: ['Ins1', 'Flat', 'Gcg'], nRows: 3, nCols: 3, transform: 'none' };
  const scaled = figureOf(geneHeatmap, { matrix: trends }, { scale: 'row-range' });
  assert.deepEqual(scaled.traces[0].z, [[0, 0.5, 1], [0, 0, 0], [0, null, 1]]);
  assert.throws(() => figureOf(geneHeatmap, { matrix: trends }, { scale: 'columns' }), /scale/);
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
  assert.throws(() => geneHeatmap.buildTraces(page, { ...options, marks: [{ row: 0, column: 0 }] }, null, viewport), /scrolls its rows/);
  assert.throws(() => geneHeatmap.buildTraces({ matrix: { ...matrix, order: Int32Array.of(1, 1) } }, options, null, viewport), /at most once/);
  assert.throws(() => geneHeatmap.buildTraces(page, { ...options, scrollRows: false }, null, viewport), /only when it scrolls/);
});

/** The width of a figure whose plot is `pixels` wide, by its margins. */
function plotWidthFor(layout, pixels) {
  return pixels + layout.margin.l + layout.margin.r;
}

test('a gene heatmap of nothing says the caller\'s words, else the marker panel\'s', async () => {
  const geneHeatmap = await loadPlotType('gene-heatmap');
  const drawn = text => {
    const container = { ownerDocument: { createElement: () => ({}) }, replaceChildren(child) { this.child = child; } };
    return geneHeatmap.render({ matrix: null, ...(text === undefined ? {} : { emptyText: text }) }, geneHeatmap.defaultOptions, container, null).then(() => container.child.textContent);
  };
  assert.equal(await drawn('No group has a cell.'), 'No group has a cell.');
  assert.equal(await drawn(undefined), 'No genes pass the filters.');
});
