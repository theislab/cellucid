/**
 * A plot is drawn once, in margins known before the draw. The composition
 * bars, whose draw is heavy, give a light figure of the same axes
 * (`marginFigure`), from which `PlotFactory.settleMargins` reads the margins
 * Plotly's automatic margins come to (assets/js/app/analysis/plots/plot-factory.js):
 * those of Plotly's own draw of the same figure after its passes, but for the
 * top, which holds the plot's toolbar over the legend too (`legend-room.js`).
 * A plot of rows and columns says its margins itself
 * (assets/js/app/analysis/plots/grid-frame.js), and Plotly moves none of
 * them, for the color bar either.
 */
import { expect, test } from './helpers/test.mjs';
import { openPlotHarness } from './helpers/plot-harness.mjs';

test('the composition bars draw once, in the margins Plotly\'s own draw of them comes to', async ({ page }) => {
  test.setTimeout(120_000);
  await openPlotHarness(page);
  const report = await page.evaluate(async () => {
    const { createMinimalPlotly, getPlotlyConfig } = await import('/assets/js/app/analysis/plots/plotly-loader.js');
    const Plotly = await createMinimalPlotly();
    const composition = (await import('/assets/js/app/analysis/plots/types/composition-bars.js')).default;
    const { PlotFactory } = await import('/assets/js/app/analysis/plots/plot-factory.js');
    const types = Array.from({ length: 30 }, (_, i) => `Cell type number ${i}`);
    const samples = Array.from({ length: 14 }, (_, i) => `donor_${i}_sample`);
    const values = Float64Array.from({ length: types.length * samples.length }, (_, k) => ((k * 7919) % 97 + 1) / (97 * types.length));
    const compositionOf = groupOf => ({
      bars: { types, typeColors: types.map((_, i) => `hsl(${(i * 137) % 360} 60% 50%)`), bars: samples.map((label, i) => ({ label, group: groupOf(i) })), values, among: '', proportions: true },
      strips: null,
    });
    const cases = [
      ['composition bars', composition, compositionOf(() => '')],
      // A long name under one bar at each end runs past the axis: labels push every margin out.
      ['composition bars under conditions', composition, compositionOf(i => (i === 0 ? 'The first condition of three' : i < samples.length - 1 ? 'Second' : 'The last condition of three'))],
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
      const [ours, own] = [mine._fullLayout._size, theirs._fullLayout._size];
      for (const side of ['l', 'r', 'b', 'w']) {
        if (ours[side] !== own[side]) failures.push(`${name}: ${side} ${ours[side]}, Plotly's own ${own[side]}`);
      }
      if (ours.t < own.t) failures.push(`${name}: t ${ours.t}, less than Plotly's own ${own.t}`);
      for (const div of [mine, theirs]) { Plotly.purge(div); div.remove(); }
    }
    return failures;
  });
  expect(report).toEqual([]);
});

test('the composition bars draw once at every width, where a last label asks for more room the less it has', async ({ page }) => {
  test.setTimeout(180_000);
  await openPlotHarness(page);
  const report = await page.evaluate(async () => {
    const { createMinimalPlotly } = await import('/assets/js/app/analysis/plots/plotly-loader.js');
    const Plotly = await createMinimalPlotly();
    const composition = (await import('/assets/js/app/analysis/plots/types/composition-bars.js')).default;
    // Donors under nine organs, as the fetal immune atlas (Suo) has them: the last organ is one bar wide, its name wider.
    const organs = { Bone_marrow: 8, Gut: 5, Kidney: 4, Liver: 14, Mesenteric_lymph_node: 2, Skin: 13, Spleen: 10, Thymus: 13, Yolk_sac: 3 };
    const bars = Object.entries(organs).flatMap(([group, donors]) => Array.from({ length: donors }, (_, i) => ({ label: `F${20 + i}_Suo_et_al`, group })));
    const types = ['B cell', 'T cell', 'Myeloid'];
    const data = {
      bars: { types, typeColors: ['#4477aa', '#ee6677', '#228833'], bars, values: new Float64Array(types.length * bars.length).fill(1 / types.length), proportions: true },
      strips: null,
    };
    const host = document.getElementById('plot-host');
    const again = [];
    let short = 0;
    for (let width = 160; width <= 320; width++) {
      const div = document.createElement('div');
      div.style.cssText = `width:${width}px;height:260px`;
      host.appendChild(div);
      await composition.render(data, { ...composition.defaultOptions }, div, null);
      if ('_redrawFromAutoMarginCount' in div._fullLayout) again.push(width);
      // The room its last label asks for is there: the plot is not left in the smaller of the two.
      short = Math.max(short, div._fullLayout._pushmargin['x.automargin'].r.size - div._fullLayout._size.r);
      Plotly.purge(div);
      div.remove();
    }
    return { again, short: short > 1 };
  });
  expect(report).toEqual({ again: [], short: false });
});

test('both heatmaps draw once, in the margins of their frame, with the color bar beside the plot and under it', async ({ page }) => {
  test.setTimeout(120_000);
  await openPlotHarness(page);
  const report = await page.evaluate(async () => {
    const { createMinimalPlotly } = await import('/assets/js/app/analysis/plots/plotly-loader.js');
    const Plotly = await createMinimalPlotly();
    const heatmap = (await import('/assets/js/app/analysis/plots/types/heatmap.js')).default;
    const geneHeatmap = (await import('/assets/js/app/analysis/plots/types/gene-heatmap.js')).default;
    const { around, glyphCells } = await import('/tests/browser/helpers/drawn-text.mjs');
    const labels = Array.from({ length: 6000 }, (_, i) => `Cell type number ${(i * 31) % 30}`);
    const page = (name, values) => ({ pageId: name, pageName: name, values, variableInfo: { name: 'cell_type', kind: 'category' } });
    const genes = Array.from({ length: 40 }, (_, i) => (i === 7 ? 'ENSG00000235902.1' : `GENE${i}`));
    const groupNames = Array.from({ length: 9 }, (_, i) => `Group of cells ${i}`);
    const cases = [
      ['categories', heatmap, [page('First half', labels.slice(0, 3000)), page('Second half', labels.slice(3000))]],
      ['genes', geneHeatmap, { matrix: { values: Float32Array.from({ length: 360 }, (_, k) => ((k * 37) % 61) / 10 - 3), genes, groupNames, nRows: 40, nCols: 9, transform: 'zscore' } }],
    ];
    const host = document.getElementById('plot-host');
    const failures = [];
    const drawn = [];
    for (const [name, type, data] of cases) {
      for (const [width, height] of [[212, 264], [420, 340], [900, 420]]) {
        const div = document.createElement('div');
        div.style.cssText = `width:${width}px;height:${height}px`;
        host.appendChild(div);
        await type.render(data, { ...type.defaultOptions }, div, null);
        const { margin, _size: size } = div._fullLayout;
        const at = `${name} in ${width} by ${height}`;
        if ('_redrawFromAutoMarginCount' in div._fullLayout) failures.push(`${at}: drawn again for its margins`);
        for (const side of ['l', 'r', 't', 'b']) if (Math.abs(size[side] - margin[side]) > 0.5) failures.push(`${at}: ${side} ${size[side]}, its frame's ${margin[side]}`);
        // The color bar with its title and numbers ends in the box, each text by its letters.
        const box = div.getBoundingClientRect();
        const words = [...div.querySelectorAll('g.colorbar text')].map(part => [part.textContent, around(glyphCells(part))]);
        const parts = [...words.map(([, letters]) => letters), ...[...div.querySelectorAll('g.colorbar .cbfill')].map(part => part.getBoundingClientRect())];
        if (parts.length < 3) failures.push(`${at}: ${parts.length} parts of a color bar`);
        for (const part of parts) if (part.bottom > box.bottom || part.right > box.right || part.left < box.left) failures.push(`${at}: a part of the color bar ends ${Math.round(part.bottom - box.bottom)} px under and ${Math.round(part.right - box.right)} right of the box`);
        for (const [i, [a, one]] of words.entries()) for (const [b, other] of words.slice(i + 1)) if (one.left < other.right && other.left < one.right && one.top < other.bottom && other.top < one.bottom) failures.push(`${at}: "${a}" on "${b}"`);
        drawn.push(div._fullData[0].colorbar.orientation);
        Plotly.purge(div);
        div.remove();
      }
    }
    return { failures, drawn: [...new Set(drawn)].sort() };
  });
  expect(report).toEqual({ failures: [], drawn: ['h', 'v'] });
});
