/**
 * A plot type whose draw is heavy gives a light figure of the same axes
 * (`marginFigure`), from which `PlotFactory.settleMargins` reads the margins
 * Plotly's automatic margins come to before the plot is drawn
 * (assets/js/app/analysis/plots/plot-factory.js). The composition bars and
 * the category heatmap then draw once: no second pass of Plotly's automatic
 * margins, and the margins Plotly's own draw of the same figure comes to
 * after its passes, so the same plot area.
 */
import { expect, test } from './helpers/test.mjs';
import { openPlotHarness } from './helpers/plot-harness.mjs';

test('the composition bars and the heatmap draw once, in the margins Plotly\'s own draw of them comes to', async ({ page }) => {
  test.setTimeout(120_000);
  await openPlotHarness(page);
  const report = await page.evaluate(async () => {
    const { createMinimalPlotly, getPlotlyConfig } = await import('/assets/js/app/analysis/plots/plot-base.js');
    const { getPlotTheme } = await import('/assets/js/app/analysis/shared/plot-theme.js');
    const Plotly = await createMinimalPlotly();
    await document.fonts.load(`10px ${getPlotTheme().fontFamily}`);
    const composition = (await import('/assets/js/app/analysis/plots/types/composition-bars.js')).default;
    const heatmap = (await import('/assets/js/app/analysis/plots/types/heatmap.js')).default;
    const { PlotFactory } = await import('/assets/js/app/analysis/plots/plot-factory.js');
    const types = Array.from({ length: 30 }, (_, i) => `Cell type number ${i}`);
    const samples = Array.from({ length: 14 }, (_, i) => `donor_${i}_sample`);
    const values = Float64Array.from({ length: types.length * samples.length }, (_, k) => ((k * 7919) % 97 + 1) / (97 * types.length));
    const labels = Array.from({ length: 6000 }, (_, i) => types[(i * 31) % types.length]);
    const cases = [
      ['composition bars', composition, {
        bars: { types, typeColors: types.map((_, i) => `hsl(${(i * 137) % 360} 60% 50%)`), bars: samples.map(label => ({ label, group: '' })), values, proportions: true },
        strips: null,
      }],
      ['heatmap', heatmap, [
        { pageId: 'a', pageName: 'First half', values: labels.slice(0, 3000), variableInfo: { name: 'cell_type', kind: 'category' } },
        { pageId: 'b', pageName: 'Second half', values: labels.slice(3000), variableInfo: { name: 'cell_type', kind: 'category' } },
      ]],
    ];
    const host = document.getElementById('plot-host');
    const box = () => {
      const div = document.createElement('div');
      div.style.cssText = 'width:900px;height:640px';
      host.appendChild(div);
      return div;
    };
    const failures = [];
    for (const [name, definition, data] of cases) {
      const options = { ...definition.defaultOptions };
      // What the type hands Plotly, and the margins its layout had before they were settled.
      let handed = null;
      let unsettled = null;
      const settleMargins = PlotFactory.settleMargins;
      PlotFactory.settleMargins = (P, def, traces, layout, ...rest) => {
        unsettled = { ...layout.margin };
        return settleMargins.call(PlotFactory, P, def, traces, layout, ...rest);
      };
      const newPlot = Plotly.newPlot;
      Plotly.newPlot = (div, traces, layout, config) => {
        if (div.isConnected && host.contains(div)) handed = { traces: structuredClone(traces), layout: structuredClone(layout) };
        return newPlot.call(Plotly, div, traces, layout, config);
      };
      const mine = box();
      try {
        await definition.render(data, options, mine, null);
      } finally {
        Plotly.newPlot = newPlot;
        PlotFactory.settleMargins = settleMargins;
      }
      // Plotly keeps this key once it has drawn a plot again for its margins.
      if ('_redrawFromAutoMarginCount' in mine._fullLayout) failures.push(`${name}: drawn again for its margins`);
      // Plotly's own draw of the same figure in the margins the type started from: its passes, its margins.
      const theirs = box();
      await Plotly.newPlot(theirs, handed.traces, { ...handed.layout, margin: unsettled }, getPlotlyConfig());
      if (!('_redrawFromAutoMarginCount' in theirs._fullLayout)) failures.push(`${name}: Plotly's own draw needed no second pass, so this compares nothing`);
      for (const side of ['l', 'r', 't', 'b', 'w', 'h']) {
        if (mine._fullLayout._size[side] !== theirs._fullLayout._size[side]) {
          failures.push(`${name}: ${side} ${mine._fullLayout._size[side]}, Plotly's own ${theirs._fullLayout._size[side]}`);
        }
      }
      for (const div of [mine, theirs]) { Plotly.purge(div); div.remove(); }
    }
    return failures;
  });
  expect(report).toEqual([]);
});
