/**
 * Box and violin points are drawn as one image per box or violin
 * (assets/js/app/analysis/plots/point-layer.js) from the positions Plotly's own
 * point loop lays out (the vendored bundle's `cellucidPointLayer`). This spec
 * draws each fixture twice in the real engine -- once through the application's
 * definitions, once as the same traces without the point layer, which Plotly
 * draws as one SVG path per point -- and requires every point at the same
 * position (data coordinates compared with `Object.is`, and the SVG path's
 * pixel translation equal to the axis `c2p` of the layer's position), the same
 * hovered point and hover text, an image in each points group instead of
 * paths, and that image in an SVG export. The volcano's genes, a scatter
 * plot that asks for the layer (`pointLayer`, colored on a scale) and the dot
 * plot's dots (each of its own size, outlined) are drawn from their values,
 * which Plotly never holds: each is painted where and in the color Plotly's
 * SVG point of the same value is, at its size, and hovered as Plotly hovers it
 * (`helpers/point-layer-held.mjs`); a reference line's hover answers
 * along its whole length, on a log axis and over a histogram's bars. The dots
 * of a size key are measured beside the plot's own, from the pixels of both. A plot
 * whose point images cannot be drawn (their worker fails) fails its render
 * saying why, leaves no rejection unhandled (Plotly is never handed one), and
 * draws them on its next render.
 */
import { expect, test } from './helpers/test.mjs';
import { openPlotHarness } from './helpers/plot-harness.mjs';

test('the point layer draws every point where Plotly puts it, with the same hover', async ({ page }) => {
  test.setTimeout(240_000);
  await openPlotHarness(page);
  const report = await page.evaluate(async () => {
    const box = (await import('/assets/js/app/analysis/plots/types/boxplot.js')).default;
    const violin = (await import('/assets/js/app/analysis/plots/types/violinplot.js')).default;
    const { createMinimalPlotly, getPlotlyConfig } = await import('/assets/js/app/analysis/plots/plotly-loader.js');
    const Plotly = await createMinimalPlotly();

    let state = 77;
    const random = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    };
    const normal = () => Math.sqrt(-2 * Math.log(Math.max(random(), 1e-12))) * Math.cos(2 * Math.PI * random());
    const fixtures = {
      quantized: Float32Array.from({ length: 6000 }, () => (
        random() < 0.6 ? 0 : Math.fround(Math.round(Math.exp(normal() * 0.6 + 0.5) * 40) / 40)
      )),
      continuous: Float32Array.from({ length: 5000 }, () => Math.fround(normal() * 3 + 1)),
      constant: new Float32Array(300).fill(2),
      // A larger page, mostly zeros.
      large: Float32Array.from({ length: 20000 }, () => (
        random() < 0.7 ? 0 : Math.fround(Math.exp(normal() * 0.8))
      )),
    };
    const variableInfo = { key: 'G', name: 'G', kind: 'continuous' };
    const cases = [
      [box, { showPoints: 'all', jitter: 40 }],
      [box, { showPoints: 'all', jitter: 0 }],
      [box, { showPoints: 'all', jitter: 70, orientation: 'horizontal' }],
      [box, { showPoints: 'all', jitter: 30, notched: true }],
      // Zeros have no pixel on a log axis: Plotly leaves their paths
      // untranslated and never hovers them; the layer draws none of them.
      [box, { showPoints: 'all', jitter: 40, logScale: true }],
      [box, { showPoints: 'outliers' }],
      [violin, { showPoints: 'all' }],
      [violin, { showPoints: 'outliers' }],
    ];
    const host = document.getElementById('plot-host');
    const failures = [];
    const counts = { points: 0, typed: 0, records: 0, hovers: 0 };
    const translateOf = node => (node.getAttribute('transform') ?? 'translate(NaN,NaN)').match(/translate\(([^,]+),([^)]+)\)/).slice(1).map(Number);

    for (const [definition, variant] of cases) {
      for (const [name, values] of Object.entries(fixtures)) {
        const label = `${definition.id} ${name} ${JSON.stringify(variant)}`;
        const options = { ...definition.defaultOptions, ...variant };
        const pageData = [
          { pageId: 'a', pageName: `${name} A`, values, cellCount: values.length, variableInfo },
          { pageId: 'b', pageName: `${name} B`, values: values.map(v => v * 0.5 + 0.25), cellCount: values.length, variableInfo },
        ];
        const divs = [0, 1].map(() => {
          const div = document.createElement('div');
          div.style.cssText = 'width:600px;height:420px;display:inline-block';
          host.appendChild(div);
          return div;
        });
        const [mine, theirs] = divs;
        await definition.render(pageData, options, mine, null);
        // Plotly's own calc over the same values (a plain array: its calc of
        // a notched box concatenates them) and its own SVG points.
        const valueAxis = options.orientation === 'horizontal' ? 'x' : 'y';
        const reference = mine.data.map(({ _cellucidPointLayer, _precomputedBox, ...trace }) => (
          { ...trace, [valueAxis]: Array.from(trace[valueAxis]) }
        ));
        await Plotly.newPlot(theirs, reference, structuredClone(mine.layout), getPlotlyConfig());

        for (let t = 0; t < theirs.calcdata.length; t++) {
          const a = mine.calcdata[t][0];
          const b = theirs.calcdata[t][0];
          const horizontal = options.orientation === 'horizontal';
          const posKey = horizontal ? 'y' : 'x';
          const valKey = horizontal ? 'x' : 'y';
          // The layer's points: typed arrays, or Plotly's records it laid out.
          let positions;
          let drawnValues;
          if (a._cellucidPos) {
            positions = Array.from(a._cellucidPos);
            drawnValues = Array.from(a._cellucidVals);
            counts.typed++;
          } else {
            positions = a.pts2.map(p => p[posKey]);
            drawnValues = a.pts2.map(p => p.v);
            counts.records++;
          }
          const expectedPositions = b.pts2.map(p => p[posKey]);
          const expectedValues = b.pts2.map(p => p[valKey]);
          if (positions.length !== expectedPositions.length) {
            failures.push(`${label} trace ${t}: ${positions.length} vs ${expectedPositions.length} points`);
            continue;
          }
          for (let k = 0; k < positions.length; k++) {
            if (!Object.is(positions[k], expectedPositions[k]) || !Object.is(drawnValues[k], expectedValues[k])) {
              failures.push(`${label} trace ${t} point ${k}: (${positions[k]}, ${drawnValues[k]}) vs (${expectedPositions[k]}, ${expectedValues[k]})`);
              break;
            }
          }
          counts.points += positions.length;
          // Plotly's SVG translation of each point is the axis c2p of the position.
          const xa = theirs._fullLayout.xaxis;
          const ya = theirs._fullLayout.yaxis;
          const paths = [...theirs.querySelectorAll('.trace')[t].querySelectorAll('path.point')];
          for (let k = 0; k < paths.length; k += Math.max(1, Math.floor(paths.length / 200))) {
            const [x, y] = translateOf(paths[k]);
            const px = xa.c2p(horizontal ? drawnValues[k] : positions[k]);
            const py = ya.c2p(horizontal ? positions[k] : drawnValues[k]);
            const placed = Number.isFinite(px) && Number.isFinite(py);
            if (placed ? (x !== px || y !== py) : Number.isFinite(x)) {
              failures.push(`${label} trace ${t} pixel ${k}: (${px}, ${py}) vs (${x}, ${y})`);
              break;
            }
          }
          const group = mine.querySelectorAll('.trace')[t].querySelector('g.points');
          if (group?.querySelector('path.point')) failures.push(`${label} trace ${t} still draws SVG points`);
          const image = group?.querySelector('image.cellucid-points');
          if (positions.length > 0 && !(image?.getAttribute('xlink:href') ?? image?.getAttribute('href') ?? '').startsWith('data:image/png')) {
            failures.push(`${label} trace ${t} has no point image`);
          }

          // Hover on points and between them: the same nearest point and the
          // same label, wherever the cursor is.
          const probes = [];
          for (let q = 0; q < 24 && positions.length > 0; q++) {
            const k = Math.floor(random() * positions.length);
            probes.push([
              xa.c2p(horizontal ? drawnValues[k] : positions[k]) + (random() - 0.5) * 6,
              ya.c2p(horizontal ? positions[k] : drawnValues[k]) + (random() - 0.5) * 6,
            ]);
          }
          for (let q = 0; q < 8; q++) probes.push([random() * xa._length, random() * ya._length]);
          for (const [xpx, ypx] of probes) {
            if (!Number.isFinite(xpx) || !Number.isFinite(ypx)) continue;
            const k = `(${xpx.toFixed(1)}, ${ypx.toFixed(1)})`;
            const read = div => {
              Plotly.Fx.hover(div, { xpx, ypx }, 'xy');
              const data = (div._hoverdata ?? []).map(d => [d.curveNumber, JSON.stringify(d.pointNumber), d[valKey]]);
              const text = [...div.querySelectorAll('.hoverlayer text')].map(node => node.textContent).sort();
              Plotly.Fx.unhover(div);
              return JSON.stringify([data, text]);
            };
            const ha = read(mine);
            const hb = read(theirs);
            counts.hovers++;
            if (ha !== hb) failures.push(`${label} trace ${t} hover at point ${k}: ${ha} vs ${hb}`);
          }
        }
        if (name === 'quantized' && definition === box && variant.jitter === 40) {
          const svg = await Plotly.toImage(mine, { format: 'svg', width: 600, height: 420 });
          if (!decodeURIComponent(svg).includes('data:image/png')) failures.push(`${label} SVG export has no point image`);
        }
        for (const div of divs) { Plotly.purge(div); div.remove(); }
      }
    }
    return { failures, counts };
  });
  expect(report.failures).toEqual([]);
  expect(report.counts.typed, 'typed points are exercised').toBeGreaterThan(0);
  expect(report.counts.records, 'record points are exercised').toBeGreaterThan(0);
  expect(report.counts.points).toBeGreaterThan(100000);
});

test('the volcano paints every gene from its values where and in the color Plotly would, and hovers it as Plotly would, before and after a threshold change', async ({ page }) => {
  test.setTimeout(120_000);
  await openPlotHarness(page);
  const report = await page.evaluate(async () => {
    const volcano = (await import('/assets/js/app/analysis/plots/types/volcanoplot.js')).default;
    const { createMinimalPlotly, getPlotlyConfig } = await import('/assets/js/app/analysis/plots/plotly-loader.js');
    const { heldToPlotly } = await import('/tests/browser/helpers/point-layer-held.mjs');
    const Plotly = await createMinimalPlotly();
    let state = 9;
    const random = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    };
    const results = Array.from({ length: 9000 }, (_, i) => {
      const p = random() < 0.002 ? 0 : Math.pow(random(), 4);
      return {
        gene: `G${i}`,
        log2FoldChange: (random() - 0.5) * 8,
        pValue: p,
        adjustedPValue: Math.min(1, p * 3),
        meanA: random(),
        meanB: random(),
      };
    });
    const host = document.getElementById('plot-host');
    const divs = [0, 1].map(() => {
      const div = document.createElement('div');
      div.style.cssText = 'width:700px;height:520px;display:inline-block';
      host.appendChild(div);
      return div;
    });
    const [mine, theirs] = divs;
    // The genes as Plotly's own trace: every position, and the codes and names it holds at their places (the p = 0
    // genes, which have no finite position there, are the triangles' trace after it in both).
    const reference = () => {
      const { _cellucidPointLayer, _cellucidPoints, ...genes } = mine.data[0];
      return [{ ...genes, x: _cellucidPoints.x, y: _cellucidPoints.y }, ...mine.data.slice(1)];
    };
    const held = label => heldToPlotly({
      Plotly, mine, theirs, random, label,
      // Plotly's trace holds every value in order: a point's place is the value's.
      valueIndexOf: at => at,
      names: (text, i) => text.startsWith(`G${i}log`) || text.includes(` G${i}log`)
    });
    const options = { ...volcano.defaultOptions };
    await volcano.render({ results }, options, mine);
    await Plotly.newPlot(theirs, reference(), structuredClone(mine.layout), getPlotlyConfig());
    const before = await held('render');
    // A threshold change recolors the genes. Resolves once the point image is redrawn: Plotly waits for the layer's
    // raster (`gd._promises`).
    const changed = { ...options, pValueThreshold: 0.001, foldChangeThreshold: 2 };
    await volcano.update(mine, { results }, changed);
    await Plotly.react(theirs, reference(), structuredClone(mine.layout), getPlotlyConfig());
    const after = await held('threshold change');
    const failures = [...before.failures, ...after.failures];
    if (after.href === before.href) failures.push('the point image was not redrawn after the colors changed');
    for (const div of divs) { Plotly.purge(div); div.remove(); }
    return { failures };
  });
  expect(report.failures).toEqual([]);
});

test('the dot plot paints every dot at its own size, in the color and with the outline Plotly would, and hovers it as Plotly would', async ({ page }) => {
  test.setTimeout(120_000);
  await openPlotHarness(page);
  const report = await page.evaluate(async () => {
    const dotplot = (await import('/assets/js/app/analysis/plots/types/dotplot.js')).default;
    const { createMinimalPlotly, getPlotlyConfig } = await import('/assets/js/app/analysis/plots/plotly-loader.js');
    const { heldToPlotly } = await import('/tests/browser/helpers/point-layer-held.mjs');
    const { drawnAlone } = await import('/tests/helpers/dotplot-blocks.mjs');
    const Plotly = await createMinimalPlotly();
    let state = 31;
    const random = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    };
    const genes = Array.from({ length: 14 }, (_, i) => `Gene${i}`);
    const groups = Array.from({ length: 9 }, (_, i) => `Group ${i}`);
    const n = genes.length * groups.length;
    // Fractions from none to all; colors on the scale, a few with none.
    const fraction = Float64Array.from({ length: n }, (_, i) => (i % 17 === 0 ? 0 : random()));
    const color = Float64Array.from({ length: n }, (_, i) => (i % 19 === 0 ? Number.NaN : random() * 3 - 1));
    const data = {
      ...drawnAlone(genes), geneSets: [{ name: 'genes', start: 0, end: genes.length }], groups, cellCounts: groups.map(() => 500),
      measured: new Uint32Array(n).fill(500), color, fraction, mean: Float64Array.from(color, value => value + 2),
      maxDotSize: 'auto', layout: 'dot',
      bins: 0, range: new Float64Array(0), density: new Float64Array(0), swap: false, splits: null, showSingleSetName: true,
    };
    const host = document.getElementById('plot-host');
    const divs = [0, 1].map(() => {
      const div = document.createElement('div');
      div.style.cssText = 'width:760px;height:560px;display:inline-block';
      host.appendChild(div);
      return div;
    });
    const [mine, theirs] = divs;
    await dotplot.render(data, {}, mine);
    // The dots as Plotly's own trace: every position, size, color and text at its place.
    const { _cellucidPointLayer, _cellucidPoints, ...dots } = mine.data[0];
    await Plotly.newPlot(theirs, [{ ...dots, x: Array.from(_cellucidPoints.x), y: Array.from(_cellucidPoints.y) }, ...mine.data.slice(1)],
      structuredClone(mine.layout), getPlotlyConfig());
    const { failures } = await heldToPlotly({
      Plotly, mine, theirs, random, label: 'dot plot',
      valueIndexOf: at => at,
      names: (text, i) => text.includes(genes[Math.floor(i / groups.length)]) && text.includes(groups[i % groups.length]),
    });
    for (const div of divs) { Plotly.purge(div); div.remove(); }
    return { failures };
  });
  expect(report.failures).toEqual([]);
});

/** The boxes both plots of dots are drawn in: the panel at its narrowest and at its usual width, a window, and a figure one column wide. */
const DOT_BOXES = Object.freeze([
  Object.freeze({ name: 'narrow panel', width: 210 }), Object.freeze({ name: 'panel', width: 336 }), Object.freeze({ name: 'window', width: 980, height: 640 }),
  Object.freeze({ name: 'figure', file: Object.freeze({ width: 89, height: 70, dpi: 300 }) }),
]);

for (const type of ['dotplot', 'enrichment']) {
  test(`a dot of the size key of the ${type === 'dotplot' ? 'dot plot' : 'enrichment plot'} is as large as the plot's dot of the same value, and a dot has its color on the color bar, with few groups and many, in the panel, the window and a figure one column wide`, async ({ page }) => {
    test.setTimeout(120_000);
    await openPlotHarness(page);
    for (const groups of [2, 11, 24]) {
      for (const box of DOT_BOXES) {
        const where = `${groups} groups, ${box.name}`;
        const drawn = await page.evaluate(async args => {
          const { drawnDots } = await import('/tests/browser/helpers/drawn-dots.mjs');
          const { drawnAlone } = await import('/tests/helpers/dotplot-blocks.mjs');
          const dots = args.type === 'dotplot';
          const plot = await import(`/assets/js/app/analysis/plots/types/${dots ? 'dotplot' : 'enrichment-plot'}.js`);
          const rows = 6;
          const n = rows * args.groups;
          const names = (what, count) => Array.from({ length: count }, (_, i) => `${what} ${i + 1}`);
          // Each mark one of the values its key may show, every one of them in the plot.
          const steps = dots ? [0.2, 0.4, 0.6, 0.8, 1] : [0.05, 1e-2, 1e-3, 1e-5, 1e-10];
          const values = Float64Array.from({ length: n }, (_, i) => steps[(i * 3) % steps.length]);
          const data = dots ? {
            ...drawnAlone(names('Gene', rows), { map: 'Viridis' }), geneSets: [{ name: 'Set 1', start: 0, end: rows }], groups: names('Group', args.groups),
            cellCounts: Array(args.groups).fill(500), measured: new Uint32Array(n).fill(500), fraction: values,
            // Colors a white page shows, the middle of the scale and its end.
            color: Float64Array.from({ length: n }, (_, i) => i % 2), mean: new Float64Array(n),
            maxDotSize: 'auto', layout: 'dot',
            bins: 0, range: new Float64Array(0), density: new Float64Array(0), swap: false, splits: null, showSingleSetName: false,
          } : {
            layout: 'dots', effectLabel: 'NES', signed: true, credit: '', strengthLabel: 'Adjusted p', strengthShort: 'adj. p', absentText: 'not tested', emptyText: 'No set to show',
            sets: names('Set', rows).map(name => ({ name, label: name })), columns: names('Group', args.groups).map(name => ({ name, color: null })),
            effect: new Float64Array(n).fill(2), strength: values, facts: Array.from({ length: n }, () => []), pending: Array(n).fill(0),
          };
          const drawing = { plotType: args.type, pageData: data, options: {} };
          // Under the smallest dot (a 20% beside 24 groups in a figure one column wide), over the specks of a letter.
          const least = 2;
          // The colors of the values drawn, as the color bar shows them.
          const { PAPER_PLOT_THEME, getPlotTheme, plotColorScale } = await import('/assets/js/app/analysis/shared/plot-theme.js');
          const { bytesOfHex } = await import('/assets/js/utils/hex-color.js');
          const scale = plotColorScale(dots ? 'Viridis' : 'RdBu');
          const onBar = (dots ? [scale[0], scale.at(-1)] : [scale.at(-1)]).map(([, hex]) => Array.from(bytesOfHex(hex)));
          // The gray of a key's dots, on the page and on paper: a round letter is of the text's.
          const keyGray = bytesOfHex((args.box.file === undefined ? getPlotTheme() : PAPER_PLOT_THEME).textMuted);
          if (args.box.file !== undefined) {
            const { plotFileOf } = await import('/assets/js/app/analysis/plots/plot-file.js');
            const file = await plotFileOf(drawing, { format: 'png', size: args.box.file, title: 'Dots', otherVersion: null });
            return { ...await drawnDots(file.image, args.box.file.dpi / 96, least), marks: n, onBar, keyGray };
          }
          const { pictureOfDrawing } = await import('/assets/js/app/analysis/plots/plot-picture.js');
          // The box the panel gives the plot (`ui/components/plot-room.js`).
          let { width, height } = args.box;
          if (height === undefined) {
            const room = plot.default.panelRoom(data, { width });
            height = room.height;
            width = Math.max(width, room.minWidth);
          }
          return { ...await drawnDots(await pictureOfDrawing(drawing, { width, height, scale: 3, format: 'png' }), 3, least), marks: n, onBar, keyGray };
        }, { type, groups, box });
        expect(drawn.colored.length, `dots drawn apart from each other (${where})`).toBe(drawn.marks);
        const alike = (one, other) => one.every((channel, i) => Math.abs(channel - other[i]) <= 4);
        expect(drawn.colored.filter(({ color }) => !drawn.onBar.some(bar => alike(bar, color))), `dots of a color their color bar does not give the value (${where})`).toEqual([]);
        const [key, plot] = [drawn.gray.filter(({ color }) => alike(drawn.keyGray, color)), drawn.colored].map(marks => marks.map(({ diameter }) => diameter));
        expect(key.length, `steps of the key (${where})`).toBeGreaterThanOrEqual(2);
        expect(Math.abs(Math.max(...key) - Math.max(...plot)), `the key's largest dot against the plot's (${where}): ${key.map(size => size.toFixed(1))}`).toBeLessThan(0.7);
        for (const each of key) {
          const nearest = Math.min(...plot.map(size => Math.abs(size - each)));
          expect(nearest, `a key's dot of ${each.toFixed(1)} px has its like in the plot (${where})`).toBeLessThan(0.7);
        }
      }
    }
  });
}

test('the scatter plot, asked, paints every point from its values where and in the color Plotly would, hovers it as Plotly would, and its reference lines hover along their length', async ({ page }) => {
  test.setTimeout(120_000);
  await openPlotHarness(page);
  const report = await page.evaluate(async () => {
    const scatter = (await import('/assets/js/app/analysis/plots/types/scatterplot.js')).default;
    const histogram = (await import('/assets/js/app/analysis/plots/types/histogram.js')).default;
    const { createMinimalPlotly, getPlotlyConfig } = await import('/assets/js/app/analysis/plots/plotly-loader.js');
    const { heldToPlotly, hoverText: hoverAt } = await import('/tests/browser/helpers/point-layer-held.mjs');
    const Plotly = await createMinimalPlotly();
    let state = 21;
    const random = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    };
    const n = 3000;
    // Every cell right of the x line and above the y line: a hover on a line finds the line.
    const xValues = Float64Array.from({ length: n }, () => 150 + random() * 1000);
    const yValues = Float64Array.from(xValues, x => x * (0.4 + random()));
    const colors = Float64Array.from({ length: n }, () => random() * 20);
    // Values Plotly draws no marker for (no number; none on a log axis), and colors that are no number.
    xValues[5] = Number.NaN;
    yValues[6] = 0;
    colors[7] = Number.NaN;
    colors[8] = Number.POSITIVE_INFINITY;
    const pointNames = Array.from({ length: n }, (_, i) => `cell ${i}`);
    const host = document.getElementById('plot-host');
    const divs = [0, 1, 2].map(() => {
      const div = document.createElement('div');
      div.style.cssText = 'width:700px;height:520px;display:inline-block';
      host.appendChild(div);
      return div;
    });
    const [mine, theirs, bins] = divs;
    const failures = [];
    const hoverText = (div, xpx, ypx) => hoverAt(Plotly, div, xpx, ypx);
    await scatter.render(
      [{ pageName: 'Cells', xLabel: 'total_counts', yLabel: 'n_genes_by_counts', xValues, yValues, pointNames }],
      {
        ...scatter.defaultOptions, showTrendline: false, showR2: false, logScaleX: true, logScaleY: true,
        pointLayer: true, colorValues: { values: colors, label: 'pct_counts_mt' },
        referenceLines: [{ axis: 'x', value: 100, label: 'lower' }, { axis: 'y', value: 50, label: 'floor' }]
      },
      mine
    );
    // The cells' trace is the first; the lines' hover points after it are Plotly's own.
    if (mine.querySelector('.colorbar') === null) failures.push('no color bar');
    // The same cells as Plotly's own trace, as the scatter plot hands Plotly a page without the layer (the cells with a
    // pixel on both axes), their color range Plotly's own: one SVG point a cell.
    const { _cellucidPointLayer, _cellucidPoints, ...cells } = mine.data[0];
    const { cmin, cmax, ...marker } = cells.marker;
    const shown = [...xValues.keys()].filter(i => Number.isFinite(xValues[i]) && Number.isFinite(yValues[i]) && xValues[i] > 0 && yValues[i] > 0);
    if (shown.length !== n - 2) failures.push(`${shown.length} cells with a pixel of ${n}`);
    const pick = values => shown.map(i => values[i]);
    await Plotly.newPlot(theirs, [
      { ...cells, x: pick(_cellucidPoints.x), y: pick(_cellucidPoints.y), text: pick(cells.text), marker: { ...marker, color: pick(colors) } },
      ...mine.data.slice(1),
    ], structuredClone(mine.layout), getPlotlyConfig());
    // Each cell by its own place in the page (its name says it).
    const cellsHeld = await heldToPlotly({
      Plotly, mine, theirs, random, label: 'cells',
      valueIndexOf: at => shown[at],
      names: (text, i) => text.includes(`cell ${i}C`)
    });
    failures.push(...cellsHeld.failures);
    // A change of the markers' opacity alone is Plotly's style step, with no new plot: the layer paints anew.
    await Plotly.restyle(mine, { 'marker.opacity': 0.4 }, [0]);
    await Plotly.restyle(theirs, { 'marker.opacity': 0.4 }, [0]);
    const restyled = await heldToPlotly({
      Plotly, mine, theirs, random, label: 'cells restyled',
      valueIndexOf: at => shown[at],
      names: (text, i) => text.includes(`cell ${i}C`)
    });
    failures.push(...restyled.failures);
    if (restyled.href === cellsHeld.href) failures.push('the opacity changed and the image stayed');
    const xa = mine._fullLayout.xaxis;
    const ya = mine._fullLayout.yaxis;
    // Along each line, high and low, the hover names it; on a log axis the line is at its value.
    const lineX = xa.c2p(100);
    const lineY = ya.c2p(50);
    for (const ypx of [5, ya._length / 2, ya._length - 5]) {
      const text = hoverText(mine, lineX, ypx);
      if (!text.includes('lower: 100')) failures.push(`the x line at ${ypx}px: ${text}`);
    }
    if (!hoverText(mine, xa._length - 5, lineY).includes('floor: 50')) failures.push('the y line');
    // A histogram's threshold, over bars whose height Plotly sets.
    const values = Float64Array.from({ length: 4000 }, () => random() * 10);
    await histogram.render(
      [{ pageName: 'Cells', values, variableInfo: { name: 'log1p_total_counts', kind: 'continuous' } }],
      { ...histogram.defaultOptions, referenceLines: [{ x: 7.5, label: 'upper' }] },
      bins
    );
    const binX = bins._fullLayout.xaxis;
    for (const ypx of [5, bins._fullLayout.yaxis._length - 5]) {
      const text = hoverText(bins, binX.c2p(7.5), ypx);
      if (!text.includes('upper: 7.5')) failures.push(`the histogram line at ${ypx}px: ${text}`);
    }
    for (const div of divs) { Plotly.purge(div); div.remove(); }
    return { failures };
  });
  expect(report.failures).toEqual([]);
});

test('a plot whose point images cannot be drawn fails its render saying why, leaves no rejection unhandled, and draws them on its next render', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  // While the page says so, a point raster worker starts from code that throws as it loads: its script fails, as one
  // the browser could not load does.
  await page.addInitScript(() => {
    const Engine = globalThis.Worker;
    globalThis.Worker = class extends Engine {
      constructor(script, options) {
        const failing = globalThis.__rasterFails === true && String(script).includes('point-raster-worker');
        super(failing ? URL.createObjectURL(new Blob(['throw new Error("its code threw")'], { type: 'text/javascript' })) : script, options);
      }
    };
  });
  // Each plot on a page of its own: the raster workers a page starts stay for its next plots.
  const outcome = { seen: {}, unhandled: [] };
  for (const name of ['box', 'scatter']) {
    await openPlotHarness(page);
    const { seen, unhandled } = await page.evaluate(async plot => {
      const unhandled = [];
      window.addEventListener('unhandledrejection', event => unhandled.push(String(event.reason?.message ?? event.reason)));
      const values = Float32Array.from({ length: 4000 }, (_, i) => Math.sin(i) * 3 + 1);
      const box = (await import('/assets/js/app/analysis/plots/types/boxplot.js')).default;
      const scatter = (await import('/assets/js/app/analysis/plots/types/scatterplot.js')).default;
      const render = {
        box: div => box.render(
          [{ pageId: 'a', pageName: 'A', values, cellCount: values.length, variableInfo: { key: 'G', name: 'G', kind: 'continuous' } }],
          { ...box.defaultOptions, showPoints: 'all', jitter: 40 }, div, null
        ),
        scatter: div => scatter.render(
          [{ pageName: 'Cells', xLabel: 'x', yLabel: 'y', xValues: Float64Array.from(values, (_, i) => i), yValues: Float64Array.from(values) }],
          { ...scatter.defaultOptions, showTrendline: false, showR2: false, pointLayer: true }, div
        ),
      }[plot];
      const plotted = async div => {
        try {
          await render(div);
          return { failure: null, images: [...div.querySelectorAll('image.cellucid-points')].map(image => (image.getAttribute('xlink:href') ?? '').slice(0, 15)) };
        } catch (error) {
          return { failure: { code: error.code, cause: error.cause?.code, message: error.message }, images: null };
        }
      };
      const div = document.createElement('div');
      div.style.cssText = 'width:600px;height:420px;display:inline-block';
      document.getElementById('plot-host').appendChild(div);
      globalThis.__rasterFails = true;
      const failed = await plotted(div);
      globalThis.__rasterFails = false;
      // Every promise Plotly made of the failed image has settled by then.
      await new Promise(resolve => setTimeout(resolve, 0));
      const drawn = await plotted(div);
      return { seen: { failed, drawn }, unhandled };
    }, name);
    outcome.seen[name] = seen;
    outcome.unhandled.push(...unhandled);
  }
  for (const name of ['box', 'scatter']) {
    // The render fails, and what the worker said is in its failure.
    expect(outcome.seen[name].failed, name).toEqual({
      failure: { code: 'plot-render-failed', cause: 'worker-failed', message: expect.stringContaining('its code threw') }, images: null,
    });
    expect(outcome.seen[name].drawn, name).toEqual({ failure: null, images: [expect.stringMatching(/^data:image\/png/)] });
  }
  expect(outcome.unhandled).toEqual([]);
  expect(pageErrors).toEqual([]);
});
