/**
 * A scatter plot draws a page of many points as its density, a `contour` of
 * the grid Plotly's `histogram2dcontour` would bin of the page's pairs, made
 * beforehand on an analysis worker or in slices
 * (assets/js/app/analysis/plots/plotly-density-bins.js). This spec draws each
 * fixture twice in the real engine: through the application's scatter plot,
 * and as Plotly's own `histogram2dcontour` of every pair in its place (the
 * plot's other traces and its layout as they are). On linear axes it requires
 * the same grid (every count, every grid position, compared with `Object.is`),
 * the same contour levels and axis ranges, and the same image, pixel for
 * pixel: for whole counts, values on the bins' edges, a constant axis, values
 * that are no number, two pages, and a page large enough to be made on a
 * worker. On log axes the density is that of the values' logarithms, so its
 * reference is Plotly's `histogram2dcontour` of the logarithms on linear axes:
 * the same counts and levels, and each bin's centre the value whose logarithm
 * is Plotly's centre.
 */
import { expect, test } from './helpers/test.mjs';
import { openPlotHarness } from './helpers/plot-harness.mjs';

test('a scatter plot\'s density is the contour Plotly bins of every pair, grid and pixels', async ({ page }) => {
  test.setTimeout(240_000);
  await openPlotHarness(page);
  const report = await page.evaluate(async () => {
    const scatter = (await import('/assets/js/app/analysis/plots/types/scatterplot.js')).default;
    const { createMinimalPlotly, getPlotlyConfig } = await import('/assets/js/app/analysis/plots/plot-base.js');
    const { getComputeManager } = await import('/assets/js/app/analysis/operations/compute-manager.js');
    const { getPlotTheme } = await import('/assets/js/app/analysis/shared/plot-theme.js');
    const Plotly = await createMinimalPlotly();
    await document.fonts.load(`10px ${getPlotTheme().fontFamily}`);
    let state = 99;
    const random = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    };
    const normal = () => Math.sqrt(-2 * Math.log(Math.max(random(), 1e-12))) * Math.cos(2 * Math.PI * random());
    const correlated = (n, xOf, noise) => {
      const x = Float64Array.from({ length: n }, xOf);
      return { x, y: Float64Array.from(x, value => value * 0.6 + noise()) };
    };
    const page = (pageName, { x, y }) => ({ pageName, xLabel: 'total_counts', yLabel: 'n_genes', xValues: x, yValues: y, slope: 0.6, intercept: 0.1, r: 0.8, rSquared: 0.64, pValue: 1e-6 });
    const counts = correlated(20_000, () => Math.round(500 + random() * random() * 20_000), () => Math.round(normal() * 300));
    const gaps = correlated(3_000, () => normal() * 2, () => normal());
    const gapX = Array.from(gaps.x);
    const gapY = Array.from(gaps.y);
    gapX[3] = Number.NaN;
    gapX[4] = null;
    gapY[5] = Number.POSITIVE_INFINITY;
    gapX[6] = '7';
    const fixtures = [
      { name: 'normal', pages: [page('Cells', correlated(6_000, () => normal() * 3 + 10, () => normal()))] },
      { name: 'whole counts', pages: [page('Cells', counts)] },
      { name: 'whole counts on log axes', pages: [page('Cells', counts)], options: { logScaleX: true, logScaleY: true } },
      { name: 'log axes', pages: [page('Cells', correlated(8_000, () => Math.exp(normal() + 3), () => Math.abs(normal()) * 4))], options: { logScaleX: true, logScaleY: true } },
      { name: 'values on the edges', pages: [page('Cells', correlated(5_000, () => Math.round(normal() * 8) / 4, () => Math.round(normal() * 4) / 4))] },
      { name: 'a constant axis', pages: [page('Cells', { x: new Float64Array(2_000).fill(5), y: Float64Array.from({ length: 2_000 }, normal) })] },
      { name: 'values that are no number', pages: [page('Cells', { x: gapX, y: gapY })] },
      { name: 'two pages, the band shown', pages: [page('First', correlated(4_000, normal, normal)), page('Second', correlated(2_500, () => normal() + 2, normal))], options: { showConfidenceInterval: true } },
      { name: 'made on a worker', pages: [page('Cells', correlated(260_000, () => normal() * 5 + 20, () => normal() * 2))], worker: true },
    ];
    const host = document.getElementById('plot-host');
    host.style.width = '1400px';
    const box = () => {
      const div = document.createElement('div');
      div.style.cssText = 'width:640px;height:480px;display:inline-block';
      host.appendChild(div);
      return div;
    };
    const pixelsOf = async div => {
      const url = await Plotly.toImage(div, { format: 'png', width: 640, height: 480 });
      const image = new Image();
      image.src = url;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const context = canvas.getContext('2d');
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, canvas.width, canvas.height).data;
    };
    const manager = getComputeManager();
    const execute = manager.execute.bind(manager);
    let dispatched = 0;
    manager.execute = (operation, ...rest) => {
      if (operation === 'COMPUTE_SCATTER_DENSITY') dispatched++;
      return execute(operation, ...rest);
    };
    const failures = [];
    const drawn = [];
    for (const fixture of fixtures) {
      const options = { ...scatter.defaultOptions, ...fixture.options };
      const before = dispatched;
      // What the plot hands Plotly, before Plotly reads it.
      let handed = null;
      const newPlot = Plotly.newPlot;
      Plotly.newPlot = (div, data, layout, config) => {
        handed = { data: structuredClone(data), layout: structuredClone(layout), config };
        return newPlot.call(Plotly, div, data, layout, config);
      };
      const mine = box();
      try {
        await scatter.render(fixture.pages, options, mine, null);
      } finally {
        Plotly.newPlot = newPlot;
      }
      if (fixture.worker && dispatched === before) failures.push(`${fixture.name}: not made on a worker`);
      if (!fixture.worker && dispatched !== before) failures.push(`${fixture.name}: made on a worker`);
      // Plotly's own histogram2dcontour of every pair in place of each contour (on log axes, of their logarithms
      // on linear axes, alone).
      const logAxes = options.logScaleX || options.logScaleY;
      let densities = 0;
      const pages = [...fixture.pages];
      const theirData = handed.data.map(trace => {
        if (trace.type !== 'contour') return trace;
        densities++;
        const { pageName, xValues, yValues } = pages.find(pd => trace.name === pd.pageName);
        const x = [];
        const y = [];
        for (let i = 0; i < Math.min(xValues.length, yValues.length); i++) {
          const a = xValues[i];
          const b = yValues[i];
          if (typeof a !== 'number' || !Number.isFinite(a) || typeof b !== 'number' || !Number.isFinite(b)) continue;
          if ((options.logScaleX && a <= 0) || (options.logScaleY && b <= 0)) continue;
          x.push(a);
          y.push(b);
        }
        const { z, x0, dx, y0, dy, connectgaps, ...rest } = trace;
        const log = values => values.map(value => Math.log(value) / Math.LN10);
        return {
          ...rest, name: pageName, type: 'histogram2dcontour',
          x: options.logScaleX ? log(x) : x,
          y: options.logScaleY ? log(y) : y,
        };
      }).filter(trace => !logAxes || trace.type === 'histogram2dcontour');
      if (densities !== fixture.pages.length) failures.push(`${fixture.name}: ${densities} densities for ${fixture.pages.length} pages`);
      const theirs = box();
      const theirLayout = logAxes
        ? { ...handed.layout, xaxis: { ...handed.layout.xaxis, type: 'linear' }, yaxis: { ...handed.layout.yaxis, type: 'linear' } }
        : handed.layout;
      await Plotly.newPlot(theirs, theirData, theirLayout, getPlotlyConfig());
      for (let t = 0; t < theirs.calcdata.length; t++) {
        if (theirs._fullData[t].type !== 'histogram2dcontour') continue;
        const mineAt = mine._fullData.findIndex(trace => trace.type === 'contour' && trace.name === theirs._fullData[t].name);
        const a = mine.calcdata[mineAt][0];
        const b = theirs.calcdata[t][0];
        const label = `${fixture.name} trace ${t}`;
        if (mineAt === -1) failures.push(`${label}: not drawn as a contour`);
        if (a.z.length !== b.z.length) failures.push(`${label}: ${a.z.length} rows, Plotly's ${b.z.length}`);
        for (let row = 0; row < b.z.length; row++) {
          if (a.z[row]?.length !== b.z[row].length) failures.push(`${label}: row ${row} of ${a.z[row]?.length}, Plotly's ${b.z[row].length}`);
          for (let column = 0; column < b.z[row].length; column++) {
            if (!Object.is(a.z[row][column], b.z[row][column])) failures.push(`${label}: z[${row}][${column}] ${a.z[row][column]}, Plotly's ${b.z[row][column]}`);
          }
        }
        for (const axis of ['x', 'y']) {
          const placed = (axis === 'x' ? options.logScaleX : options.logScaleY) ? b[axis].map(v => Math.pow(10, v)) : b[axis];
          if (a[axis].length !== placed.length || a[axis].some((v, i) => !Object.is(v, placed[i]))) {
            failures.push(`${label}: ${axis} ${JSON.stringify(a[axis].slice(0, 4))}…, Plotly's ${JSON.stringify(b[axis].slice(0, 4))}…`);
          }
        }
        for (const key of ['start', 'end', 'size']) {
          if (!Object.is(mine._fullData[mineAt].contours[key], theirs._fullData[t].contours[key])) {
            failures.push(`${label}: contours.${key} ${mine._fullData[mineAt].contours[key]}, Plotly's ${theirs._fullData[t].contours[key]}`);
          }
        }
        drawn.push({ name: fixture.name, rows: b.z.length, columns: b.z[0]?.length ?? 0 });
      }
      if (!logAxes) {
        for (const axis of ['xaxis', 'yaxis']) {
          const a = mine._fullLayout[axis].range;
          const b = theirs._fullLayout[axis].range;
          if (!a.every((v, i) => Object.is(v, b[i]))) failures.push(`${fixture.name}: ${axis} range ${a}, Plotly's ${b}`);
        }
        const [mineImage, theirImage] = await Promise.all([pixelsOf(mine), pixelsOf(theirs)]);
        if (mineImage.length !== theirImage.length || mineImage.some((v, i) => v !== theirImage[i])) {
          failures.push(`${fixture.name}: the images differ`);
        }
      }
      Plotly.purge(mine);
      Plotly.purge(theirs);
      mine.remove();
      theirs.remove();
    }
    manager.execute = execute;
    return { failures, drawn };
  });
  expect(report.failures).toEqual([]);
  // Every fixture but the constant axis draws a density of several bins.
  expect(report.drawn.filter(row => row.rows > 2 && row.columns > 2).map(row => row.name)).toEqual(expect.arrayContaining([
    'normal', 'whole counts', 'whole counts on log axes', 'log axes', 'values on the edges', 'values that are no number',
    'two pages, the band shown', 'made on a worker',
  ]));
});
