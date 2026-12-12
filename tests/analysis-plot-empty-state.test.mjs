/**
 * Degenerate analysis data must produce an honest empty state, and a plot is
 * sized by the slot it is drawn in.
 *
 * Every distribution plot type drops pages it cannot draw: a violin needs two
 * finite values, a density curve needs a non-empty kernel estimate. When that
 * leaves no traces at all, the shared render pipeline does not hand Plotly the
 * normal axis layout, which would give a single-cell page bare 0-6 axes around
 * nothing - indistinguishable from a broken plot. It hands it the empty state:
 * no axes, and the message in the theme's text.
 *
 * The figures are drawn through a Plotly stand-in (`helpers/plot-figures.mjs`)
 * that keeps what `newPlot` and `react` are handed.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { figureOf, plotlyCalls, plotTypeOf, scatterFigure, scatterPage, valuesPage, categoricalPage, heatmapPage } from './helpers/plot-figures.mjs';

const ROOT = new URL('../', import.meta.url);
const SLOT = Object.freeze({ clientWidth: 720, clientHeight: 380 });

window.Plotly.react = (container, traces, layout) => {
  plotlyCalls.push({ traces, layout });
  return Promise.resolve(container);
};

const { PlotFactory } = await import('../assets/js/app/analysis/plots/plot-factory.js');
const { getPlotTheme } = await import('../assets/js/app/analysis/shared/plot-theme.js');

/** A page each distribution plot cannot draw: a violin of one cell, a density or a box of no finite value. */
const UNDRAWABLE = {
  violinplot: [valuesPage('One cell', Float64Array.of(3))],
  densityplot: [valuesPage('No value', Float64Array.of(Number.NaN))],
  boxplot: [valuesPage('No value', Float64Array.of(Number.NaN))],
};

function assertEmptyState(layout, label) {
  const theme = getPlotTheme();
  assert.deepEqual(layout.xaxis, { visible: false }, `${label}: no x axis over no data`);
  assert.deepEqual(layout.yaxis, { visible: false }, `${label}: no y axis over no data`);
  assert.equal(layout.annotations?.length, 1, label);
  const [message] = layout.annotations;
  assert.ok(typeof message.text === 'string' && message.text.length > 0, `${label}: a message where the plot would be`);
  assert.equal(message.font.size, theme.fontSize, `${label}: the message in the theme's text size`);
  assert.equal(message.font.family, theme.fontFamily, `${label}: the message in the theme's family`);
}

test('a page no distribution plot can draw is drawn as the empty state, on render and on update', async () => {
  for (const [name, pageData] of Object.entries(UNDRAWABLE)) {
    const definition = await plotTypeOf(ROOT, name);
    const options = { ...definition.defaultOptions };
    plotlyCalls.length = 0;
    const figure = { ...SLOT, data: [] };
    await PlotFactory.render({ definition, pageData, options, container: figure, layoutEngine: null });
    await PlotFactory.update({ definition, figure, pageData, options, layoutEngine: null });
    assert.equal(plotlyCalls.length, 2, name);
    for (const [index, { traces, layout }] of plotlyCalls.entries()) {
      assert.deepEqual(traces, [], name);
      assertEmptyState(layout, `${name} ${index === 0 ? 'render' : 'update'}`);
    }
    // Two cells are a distribution again, with its axes.
    plotlyCalls.length = 0;
    const two = [valuesPage('Cells', Float64Array.from({ length: 40 }, (_, i) => Math.sin(i) + 2))];
    await PlotFactory.render({ definition, pageData: two, options, container: { ...SLOT, data: [] }, layoutEngine: null });
    assert.ok(plotlyCalls[0].traces.length > 0, name);
    assert.notEqual(plotlyCalls[0].layout.xaxis?.visible, false, `${name}: drawn with its axes`);
  }
});

test('no plot type pins a pixel layout height or width: the render slot owns its size', async () => {
  const values = [valuesPage('Cells', Float64Array.from({ length: 200 }, (_, i) => Math.sin(i) * 3 + 5)), valuesPage('Other', Float64Array.from({ length: 50 }, (_, i) => Math.cos(i)))];
  const counted = [categoricalPage('A', ['T', 'B', 'T', 'NK']), categoricalPage('B', ['B', 'B', 'T'])];
  const layouts = {};
  for (const name of ['barplot', 'boxplot', 'densityplot', 'heatmap', 'histogram', 'pieplot', 'violinplot']) {
    layouts[name] = figureOf(await plotTypeOf(ROOT, name), name === 'barplot' || name === 'pieplot' || name === 'heatmap' ? counted : values, {}).layout;
  }
  layouts['gene-heatmap'] = figureOf(await plotTypeOf(ROOT, 'gene-heatmap'), heatmapPage(), {}).layout;
  layouts.scatterplot = (await scatterFigure(await plotTypeOf(ROOT, 'scatterplot'), [scatterPage(40)], {})).layout;
  const volcano = await plotTypeOf(ROOT, 'volcanoplot');
  plotlyCalls.length = 0;
  await volcano.render({
    results: [
      { gene: 'Ins1', log2FoldChange: 2, pValue: 1e-8, adjustedPValue: 1e-6, meanA: 3, meanB: 1 },
      { gene: 'Gcg', log2FoldChange: -1.5, pValue: 0.01, adjustedPValue: 0.04, meanA: 1, meanB: 2.5 },
    ],
  }, { ...volcano.defaultOptions }, { ...SLOT });
  layouts.volcanoplot = plotlyCalls.at(-1).layout;
  assert.equal(Object.keys(layouts).length, 10);
  for (const [name, layout] of Object.entries(layouts)) {
    // A pixel height overflows the sidebar preview and leaves dead space in the overlay.
    assert.equal(layout.height, undefined, `${name} sets no height`);
    assert.equal(layout.width, undefined, `${name} sets no width`);
  }
});
