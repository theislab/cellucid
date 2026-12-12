/**
 * A plot's picture is the plot panel's image of the same drawing at the same
 * size (`analysis/plots/plot-picture.js` `pictureOfDrawing`), for every plot
 * type: the panel draws the drawing in a box of its export's size and
 * downloads its PNG and SVG (`plot-panel.js` `exportPNG`, `exportSVG`); the
 * picture draws it off the page at that size.
 *
 * - The picture's PNG holds the panel's PNG's pixels, every one, in each
 *   engine, and is its bytes in Chromium: Firefox writes a chunk of its own
 *   into every PNG a canvas encodes, other bytes each time, so its two
 *   images of one plot are compared by their pixels. Each is a PNG of the
 *   size asked for with more than a background in it; a heatmap, with its
 *   values or without, has its cells in the middle of its plot and names
 *   its pages and categories on its axes.
 * - The panel's downloads are what Plotly writes of the committed plot
 *   (`Plotly.toImage` at 1200 × 800, what its own `downloadImage` saved):
 *   the PNG its pixels in each engine and its bytes in Chromium, the SVG an
 *   SVG document of that size; each named for the panel's file.
 * - An agent's read of a plot (`analysis.picture`) is that picture of the
 *   plot where it names it: an analysis's in the panel and in a window,
 *   folded or not, one picture; a computed result's diagnostic. Under names
 *   and summaries only a diagnostic of every cell is refused and one of
 *   genes is sent; the export of a diagnostic downloads its image.
 * - At Suo (the alone set, every engine): a picture of each plot type, drawn
 *   of Suo's own fields at a picture's default size, holds the page's thread
 *   no longer than the frame rule's 50 ms at a time, but the composition bars
 *   (`NOT_HELD_AT_SUO`) and, in WebKit, the bar plot and the heatmap
 *   (`NOT_HELD_AT_SUO_IN`). The thread's holds are timed by a message the page
 *   answers at each turn of its event loop, the same in every engine
 *   (`watchFrames`' `held`); Chromium's main-thread frames are said beside
 *   them, with the script that held each. Its holds are of Suo's size on this
 *   machine, so it is in the alone set only (`BROWSER_ALONE_TAG`), and it
 *   skips where the datasets repository is not beside the checkout.
 */
import { readFile } from 'node:fs/promises';

import { expect, test } from './helpers/test.mjs';
import { openPlotHarness } from './helpers/plot-harness.mjs';
import { decodePng } from './helpers/png-pixels.mjs';
import { skipWithoutSample } from './helpers/datasets-host.mjs';
import { watchFrames } from './helpers/compute-run-measure.mjs';
import { openSuo, serveSuo, stopServing } from './helpers/suo-sample.mjs';
import { BROWSER_ALONE_TAG, SUO_TAG } from '../../scripts/test-suites.mjs';
import { PREPARE_CELLS, PREPARE_FIXTURE, openRows } from './helpers/compute-rows.mjs';
import { idle } from './helpers/compute-workflow.mjs';

/** The panel's export size (`plot-panel.js`), at which both are drawn. */
const WIDTH = 1200;
const HEIGHT = 800;

const PLOT_TYPES = Object.freeze([
  'barplot', 'boxplot', 'composition-bars', 'densityplot', 'dotplot', 'gene-heatmap',
  'heatmap', 'histogram', 'pieplot', 'scatterplot', 'violinplot', 'volcanoplot',
]);

/**
 * Each plot type with its default options, and the category heatmap without
 * its values (a cell then holds no text: its colour alone says it).
 */
const CASES = Object.freeze([
  ...PLOT_TYPES.map(type => ({ name: type, type, options: {} })),
  { name: 'heatmap without its values', type: 'heatmap', options: { showValues: false } },
]);
/** The plots whose marks fill their whole plot area: the middle of it is a mark, not the background. */
const FILLED = new Set(['heatmap', 'gene-heatmap']);

test('every plot type that can be drawn has a drawing here', async ({ page }) => {
  await openPlotHarness(page);
  const types = await page.evaluate(async () => (await (await import('/assets/js/app/analysis/plots/plot-picture.js')).plotTypes()).map(type => type.id).sort());
  expect(types).toEqual([...PLOT_TYPES].sort());
});

/**
 * Draw `type`'s drawing in a plot panel in `#plot-host` at the export size,
 * kept on `window.__picturePanel` for the exports. Answers the notices the
 * panel published.
 */
function drawInPanel(page, { type, options }) {
  return page.evaluate(async ({ type: plotType, options: plotOptions, width, height }) => {
    const [{ createPlotPanel }, { plotTypeOf }, { getPlotTheme }] = await Promise.all([
      import('/assets/js/app/analysis/ui/components/plot-panel.js'),
      import('/assets/js/app/analysis/plots/plot-picture.js'),
      import('/assets/js/app/analysis/shared/plot-theme.js'),
    ]);
    await plotTypeOf(plotType);
    // The plots' font loaded, as the app's own text has loaded it before any plot is drawn: this page has no text,
    // and a plot laid out while it loads measures its names in another font than the next one.
    await document.fonts.load(`10px ${getPlotTheme().fontFamily}`);
    const wave = (n, scale, shift) => Float64Array.from({ length: n }, (_, i) => Math.sin(i * 0.37) * scale + Math.cos(i * 0.11) + shift);
    const labels = (n, names) => Array.from({ length: n }, (_, i) => names[(i * 7 + (i % 3)) % names.length]);
    const continuous = (pageName, values) => ({ pageId: pageName, pageName, values, variableInfo: { name: 'log1p_total_counts', kind: 'continuous' } });
    const categorical = (pageName, values) => ({ pageId: pageName, pageName, values, cellCount: values.length, variableInfo: { name: 'cell_type', kind: 'category' } });
    const types = ['T cells', 'B cells', 'NK cells', 'Monocytes', 'Dendritic cells'];
    const valuesPages = () => [continuous('Selected', wave(400, 2, 5)), continuous('Rest', wave(300, 1.2, 3))];
    const categoryPages = () => [categorical('Selected', labels(300, types)), categorical('Rest', labels(200, types.slice(1)))];
    const dotplot = () => {
      const groups = 12;
      const genes = 8;
      const n = groups * genes;
      return {
        genes: Array.from({ length: genes }, (_, i) => `GENE${i}`),
        geneSets: [{ name: 'genes', start: 0, end: genes }],
        groups: Array.from({ length: groups }, (_, i) => `${types[i % types.length]} ${Math.floor(i / types.length) + 1}`),
        cellCounts: Array.from({ length: groups }, (_, i) => 100 + i * 37),
        measured: Uint32Array.from({ length: n }, (_, i) => 100 + (i % groups) * 37),
        color: Float64Array.from({ length: n }, (_, i) => (Math.sin(i) + 1) / 2),
        fraction: Float64Array.from({ length: n }, (_, i) => (Math.cos(i * 0.7) + 1) / 2),
        mean: Float64Array.from({ length: n }, (_, i) => (Math.sin(i * 0.3) + 1) * 1.5),
        colorLabel: 'Mean expression', colorMap: 'Reds', maxDotSize: 'auto', cellSizePx: 40, layout: 'dot',
        bins: 0, range: new Float64Array(0), density: new Float64Array(0), swap: false, showSingleSetName: true,
      };
    };
    const volcano = () => ({
      results: Array.from({ length: 260 }, (_, i) => {
        const direction = i % 3 === 0 ? 1 : i % 3 === 1 ? -1 : 0;
        const pValue = direction === 0 ? 0.2 + (i % 40) * 0.01 : 1e-8 * (i + 1);
        return { gene: `G${i}`, log2FoldChange: direction * (1.5 + (i % 7) * 0.4) + (direction === 0 ? (i % 5) * 0.1 - 0.2 : 0), pValue, adjustedPValue: Math.min(1, pValue * 10) };
      }),
    });
    const composition = () => {
      const bars = [{ label: 's1', group: 'ctrl' }, { label: 's2', group: 'ctrl' }, { label: 's3', group: 'treated' }, { label: 's4', group: 'treated' }];
      const shares = [[0.5, 0.3, 0.2], [0.4, 0.4, 0.2], [0.2, 0.3, 0.5], [0.1, 0.5, 0.4]];
      return {
        bars: {
          types: types.slice(0, 3), typeColors: ['#1f77b4', '#ff7f0e', '#2ca02c'], bars,
          values: Float64Array.from({ length: 3 * bars.length }, (_, k) => shares[k % bars.length][Math.floor(k / bars.length)]),
          proportions: true,
        },
        strips: null,
      };
    };
    const pageDataOf = {
      barplot: categoryPages, pieplot: categoryPages, heatmap: categoryPages,
      boxplot: valuesPages, violinplot: valuesPages, histogram: valuesPages, densityplot: valuesPages,
      scatterplot: () => [{ pageId: 'genes', pageName: 'Selected', xLabel: 'means', yLabel: 'dispersions_norm', xValues: wave(300, 1, 2), yValues: Float64Array.from({ length: 300 }, (_, i) => Math.cos(i)) }],
      'gene-heatmap': () => ({
        matrix: {
          values: Float32Array.from({ length: 12 }, (_, i) => Math.sin(i) * 2), genes: ['Ins1', 'Gcg', 'Sst', 'Ghrl'], groupNames: ['Alpha', 'Beta', 'Delta'],
          nRows: 4, nCols: 3, transform: 'zscore',
        },
        clustering: null,
      }),
      dotplot, volcanoplot: volcano, 'composition-bars': composition,
    };
    const drawing = { plotType, pageData: pageDataOf[plotType](), options: plotOptions };
    window.__pictureDrawing = drawing;
    const notices = [];
    window.__pictureNotices = notices;
    const host = document.getElementById('plot-host');
    host.style.width = `${width}px`;
    host.style.height = `${height}px`;
    const panel = createPlotPanel({
      notifications: {
        error: message => notices.push(`error: ${message}`),
        success: message => notices.push(`success: ${message}`),
      },
      fileName: `picture_${plotType}`,
    });
    window.__picturePanel = panel;
    const committed = await panel.render({ host, drawing });
    if (committed === null) throw new Error(`The panel did not draw the ${plotType}`);
    const graph = committed.querySelector('.js-plotly-plot') ?? committed;
    const { l, t, w, h } = graph._fullLayout._size;
    return { notices, middle: [Math.round(l + w / 2), Math.round(t + h / 2)], traces: graph._fullData.map(trace => trace.type) };
  }, { type, options, width: WIDTH, height: HEIGHT });
}

/** The picture of the panel's drawing at the export size, and Plotly's own PNG of the panel's committed plot. */
function pictureAndPlotlyImage(page) {
  return page.evaluate(async ({ width, height }) => {
    const base64 = blob => new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).slice(String(reader.result).indexOf(',') + 1));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    const { pictureOfDrawing } = await import('/assets/js/app/analysis/plots/plot-picture.js');
    const picture = await pictureOfDrawing(window.__pictureDrawing, { width, height });
    const plotly = await window.__picturePanel.withCommittedPlot(candidate => window.Plotly.toImage(candidate, { format: 'png', width, height }));
    return {
      picture: await base64(picture),
      pictureType: picture.type,
      plotly: plotly.slice(plotly.indexOf(',') + 1),
      // The picture's host and graph are gone with it: only the panel's graph is left.
      graphs: document.querySelectorAll('.js-plotly-plot').length,
      hosts: document.body.children.length,
    };
  }, { width: WIDTH, height: HEIGHT });
}

async function downloaded(page, format) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.evaluate(name => window.__picturePanel[name](), format === 'png' ? 'exportPNG' : 'exportSVG'),
  ]);
  return { name: download.suggestedFilename(), bytes: await readFile(await download.path()) };
}

/**
 * A PNG's size, whether any pixel differs from its first (more than a
 * background), and whether the pixel at `middle` does.
 */
function pngFacts(bytes, middle) {
  const { width, height, pixels } = decodePng(bytes);
  const stride = pixels.length / (width * height);
  const at = (middle[1] * width + middle[0]) * stride;
  const markedAtMiddle = Array.from({ length: stride }, (_, channel) => pixels[at + channel] !== pixels[channel]).includes(true);
  let drawn = false;
  for (let at = stride; at < pixels.length && !drawn; at += stride) {
    for (let channel = 0; channel < stride; channel++) {
      if (pixels[at + channel] !== pixels[channel]) {
        drawn = true;
        break;
      }
    }
  }
  return { width, height, drawn, markedAtMiddle };
}

/** Whether two PNGs hold the same pixels, every one. */
function samePixels(a, b) {
  const x = decodePng(a);
  const y = decodePng(b);
  return x.width === y.width && x.height === y.height && x.pixels.equals(y.pixels);
}

for (const { name, type, options } of CASES) {
  test(`a picture of a ${name} is the panel's PNG of it, and the panel's PNG and SVG are Plotly's own`, async ({ page, browserName }, testInfo) => {
    await openPlotHarness(page);
    const errors = [];
    page.on('pageerror', error => errors.push(error.stack || error.message));
    const drawn = await drawInPanel(page, { type, options });
    expect(drawn.notices).toEqual([]);
    const png = await downloaded(page, 'png');
    const svg = await downloaded(page, 'svg');
    const hostsBefore = await page.evaluate(() => document.body.children.length);
    const { picture, pictureType, plotly, graphs, hosts } = await pictureAndPlotlyImage(page);
    expect(graphs, 'the picture leaves no graph behind').toBe(1);
    expect(hosts, 'the picture leaves no host behind').toBe(hostsBefore);
    expect(pictureType).toBe('image/png');

    expect(png.name).toBe(`picture_${type}.png`);
    expect(svg.name).toBe(`picture_${type}.svg`);
    const pictureBytes = Buffer.from(picture, 'base64');
    const plotlyBytes = Buffer.from(plotly, 'base64');
    for (const [source, bytes] of Object.entries({ picture: pictureBytes, panel: png.bytes, plotly: plotlyBytes })) {
      const facts = pngFacts(bytes, drawn.middle);
      expect({ width: facts.width, height: facts.height, drawn: facts.drawn }, `the ${source}'s PNG`).toEqual({ width: WIDTH, height: HEIGHT, drawn: true });
      if (FILLED.has(type)) expect(facts.markedAtMiddle, `the ${source}'s PNG has its marks in the middle of its plot`).toBe(true);
    }
    if (!samePixels(pictureBytes, png.bytes) || !samePixels(png.bytes, plotlyBytes)) {
      for (const [source, body] of Object.entries({ picture: pictureBytes, panel: png.bytes, plotly: plotlyBytes })) {
        await testInfo.attach(`${source}.png`, { body, contentType: 'image/png' });
      }
    }
    expect(samePixels(pictureBytes, png.bytes), 'the picture holds the panel\'s PNG\'s pixels').toBe(true);
    expect(samePixels(png.bytes, plotlyBytes), 'the panel\'s PNG holds Plotly\'s own pixels').toBe(true);
    if (browserName === 'chromium') {
      expect(pictureBytes.equals(png.bytes), 'the picture is the panel\'s PNG, byte for byte').toBe(true);
      expect(png.bytes.equals(plotlyBytes), 'the panel\'s PNG is Plotly\'s own, byte for byte').toBe(true);
    }

    const svgText = svg.bytes.toString('utf8');
    const root = svgText.match(/^<svg\b[^>]*>/);
    expect(root, 'the SVG download is an SVG document').not.toBeNull();
    expect(root[0]).toContain(`width="${WIDTH}"`);
    expect(root[0]).toContain(`height="${HEIGHT}"`);
    expect(svgText).toContain('class="main-svg"');
    if (type === 'heatmap') {
      const ticks = [...svgText.matchAll(/class="(?:x|y)tick"><text[^>]*>([^<]*)</g)].map(match => match[1]).sort();
      expect(ticks, 'the heatmap names its pages and categories').toEqual(['B cells', 'Dendritic cells', 'Monocytes', 'NK cells', 'Rest', 'Selected', 'T cells']);
    }

    // Each download says it succeeded, once (its kind, not its words).
    expect(await page.evaluate(() => window.__pictureNotices.map(notice => notice.split(':')[0]))).toEqual(['success', 'success']);
    await page.evaluate(() => window.__picturePanel.destroy());
    expect(errors).toEqual([]);
  });
}

/**
 * Dispatch an action as an agent's tool call does (`meta`: the data guard's switch, as `tool-call.js` hands it):
 * its outcome, or `{refused: code, message}`.
 */
const asAgent = (page, type, params, meta = {}) => page.evaluate(async ([actionType, actionParams, actionMeta]) => {
  try {
    return (await window._cellucidActions.dispatch(actionType, actionParams, actionMeta)).outcome ?? {};
  } catch (error) {
    if (error?.name === 'ActionRefused') return { refused: error.code, message: error.message };
    throw error;
  }
}, [type, params, meta]);

test('an agent\'s picture of a plot: an analysis\'s in the panel and in a window, folded or not, alike; a diagnostic of every cell refused under names and summaries only, one of genes sent; a diagnostic\'s image exported', async ({ page }) => {
  test.setTimeout(240_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.stack || error.message));
  await openRows(page, 'analysis-picture', { file: PREPARE_FIXTURE, cells: PREPARE_CELLS });

  // Marker genes of the file's samples, run in the panel.
  expect(await asAgent(page, 'analysis.open', { analysis: 'markers' })).not.toHaveProperty('refused');
  expect(await asAgent(page, 'analysis.markers.set', { options: { groupBy: 'sample' } })).not.toHaveProperty('refused');
  expect(await asAgent(page, 'analysis.run', { analysis: 'markers' })).not.toHaveProperty('refused');
  const inPanel = await asAgent(page, 'analysis.picture', { analysis: 'markers' });
  expect(inPanel).not.toHaveProperty('refused');
  expect([inPanel.width, inPanel.height, inPanel.of.kind, inPanel.of.analysis, inPanel.of.in, inPanel.stale]).toEqual([800, 600, 'analysis', 'markers', 'panel', false]);
  const panelPng = Buffer.from(inPanel.png, 'base64');
  expect(pngFacts(panelPng, [400, 300])).toMatchObject({ width: 800, height: 600, drawn: true });

  // The same analysis copied into a window (a copy starts without a result: it runs its own), then folded: the one
  // drawing, the one picture.
  expect(await asAgent(page, 'analysis.open', { analysis: 'markers', window: true })).toEqual({ window: 1 });
  expect((await asAgent(page, 'analysis.picture', { analysis: 'markers', in: 1 })).refused).toBe('no-result');
  expect(await asAgent(page, 'analysis.run', { analysis: 'markers', in: 1 })).not.toHaveProperty('refused');
  const inWindow = await asAgent(page, 'analysis.picture', { analysis: 'markers', in: 1 });
  expect(inWindow.of.in).toBe(1);
  expect(samePixels(Buffer.from(inWindow.png, 'base64'), panelPng), 'the window\'s picture is the panel\'s').toBe(true);
  expect(await asAgent(page, 'analysis.window.collapse', { window: 1, collapsed: true })).not.toHaveProperty('refused');
  const folded = await asAgent(page, 'analysis.picture', { analysis: 'markers', in: 1 });
  expect(samePixels(Buffer.from(folded.png, 'base64'), panelPng), 'a folded window\'s picture is the same').toBe(true);
  expect(await asAgent(page, 'analysis.window.close', { window: 1 })).not.toHaveProperty('refused');

  // A computed result's diagnostics: counts per cell (a mark a cell), the genes' dispersions (a mark a gene).
  expect(await asAgent(page, 'compute.qc-metrics', {})).not.toHaveProperty('refused');
  expect(await asAgent(page, 'compute.highly-variable-genes', { flavor: 'seurat' })).not.toHaveProperty('refused');
  await idle(page);
  const { results } = await asAgent(page, 'compute.list', {});
  const named = method => results.find(row => row.method === method).result;
  const perCell = await asAgent(page, 'analysis.picture', { result: named('qc-metrics'), diagnostic: 'distributions' });
  expect([perCell.of.kind, perCell.of.diagnostic, perCell.marks]).toEqual(['diagnostic', 'distributions', 'cells']);
  expect(pngFacts(Buffer.from(perCell.png, 'base64'), [400, 300])).toMatchObject({ width: 800, height: 600, drawn: true });
  const refused = await asAgent(page, 'analysis.picture', { result: named('qc-metrics'), diagnostic: 'distributions' }, { summariesOnly: true });
  expect(refused.refused).toBe('summaries-only');
  const perGene = await asAgent(page, 'analysis.picture', { result: named('highly-variable-genes') }, { summariesOnly: true });
  expect(perGene).not.toHaveProperty('refused');
  expect(perGene.marks).toBe('groups');

  // The diagnostic's image, written as its Computed details' PNG button writes it.
  const [download, exported] = await Promise.all([
    page.waitForEvent('download'),
    asAgent(page, 'analysis.export', { result: named('qc-metrics'), diagnostic: 'distributions', format: 'png' }),
  ]);
  expect(download.suggestedFilename()).toBe(exported.file);
  const file = await readFile(await download.path());
  expect(pngFacts(file, [600, 400])).toMatchObject({ width: WIDTH, height: HEIGHT, drawn: true });
  expect(errors).toEqual([]);
});

// Every plot draws a modebar, a picture's included. A style sheet added to or taken from a page restyles the whole
// page in WebKit, so a modebar's colours are one sheet a set of colours, added once and kept (the vendored Plotly's
// header; developer doc 40, a plot's picture: the plots at Suo's scale).
test('a plot\'s modebar keeps its colours, and drawing, updating and purging plots of those colours adds or takes no style sheet', async ({ page }) => {
  await openPlotHarness(page);
  const seen = await page.evaluate(async () => {
    const { loadPlotly, getPlotlyConfig } = await import('/assets/js/app/analysis/plots/plotly-loader.js');
    const Plotly = await loadPlotly();
    const sheets = () => [...document.styleSheets].map(sheet => sheet.ownerNode?.id || sheet.href || sheet.ownerNode?.textContent.slice(0, 60));
    const colours = (color, activecolor, bgcolor) => ({ modebar: { color, activecolor, bgcolor } });
    const draw = async modebar => {
      const host = document.createElement('div');
      host.style.cssText = 'width: 400px; height: 300px;';
      document.body.append(host);
      await Plotly.newPlot(host, [{ type: 'bar', x: ['a', 'b'], y: [1, 2] }], modebar, getPlotlyConfig());
      return host;
    };
    const painted = host => ({
      icon: getComputedStyle(host.querySelector('.modebar-btn:not(.active) .icon path')).fill,
      active: getComputedStyle(host.querySelector('.modebar-btn.active .icon path')).fill,
      group: getComputedStyle(host.querySelector('.modebar-group')).backgroundColor,
    });
    const red = colours('rgb(255, 0, 0)', 'rgb(0, 0, 255)', 'rgb(255, 255, 0)');
    const first = await draw(red);
    const once = sheets();
    const second = await draw(red);
    const afterSecond = sheets();
    await Plotly.relayout(second, { dragmode: 'pan' });
    const afterUpdate = sheets();
    const paintedRed = [painted(first), painted(second)];
    Plotly.purge(first);
    first.remove();
    const afterPurge = sheets();
    const green = await draw(colours('rgb(0, 128, 0)', 'rgb(0, 0, 255)', 'rgb(255, 255, 0)'));
    return { once, afterSecond, afterUpdate, afterPurge, paintedRed, paintedGreen: painted(green), added: sheets().length - afterPurge.length };
  });
  expect(seen.afterSecond, 'a second plot of the same colours adds no style sheet').toEqual(seen.once);
  expect(seen.afterUpdate, 'an update adds or takes none').toEqual(seen.once);
  expect(seen.afterPurge, 'a purge takes none').toEqual(seen.once);
  const red = { icon: 'rgb(255, 0, 0)', active: 'rgb(0, 0, 255)', group: 'rgb(255, 255, 0)' };
  expect(seen.paintedRed).toEqual([red, red]);
  expect(seen.paintedGreen).toEqual({ ...red, icon: 'rgb(0, 128, 0)' });
  expect(seen.added, 'another set of colours adds one sheet').toBe(1);
});

/** The longest a frame of the page may hold its thread while a picture is drawn: the frame rule's budget. */
const FRAME_BUDGET_MS = 50;
/** A picture's default size (an agent's read asks for none). */
const PICTURE = Object.freeze({ width: 800, height: 600 });
/**
 * The one plot type not held to the budget at Suo: its 69 × 25 bars and 69-entry legend are one Plotly draw that
 * lays each legend entry out on its own (a measured row, developer doc 40, a plot's picture: the plots at Suo's scale).
 */
const NOT_HELD_AT_SUO = Object.freeze(['composition-bars']);
/**
 * Not held in WebKit only: the bar plot, the page's first Plotly draw, which pays Plotly's one-time setup in one task,
 * and the heatmap, whose margins are settled by a Plotly pass that draws it twice in one task (measured rows,
 * developer doc 40, a plot's picture: the plots at Suo's scale).
 */
const NOT_HELD_AT_SUO_IN = Object.freeze({ webkit: Object.freeze(['barplot', 'heatmap']) });

test.describe('at Suo', () => {
  skipWithoutSample(test, 'suo');

  // A picture is drawn by script and a 2D canvas, so what it costs a person is the time it holds the page's thread,
  // whatever draws WebGL.
  test('a picture of each plot type drawn of Suo holds the page\'s thread no longer than the frame rule\'s budget', { tag: [BROWSER_ALONE_TAG, SUO_TAG] }, async ({ page, context, browserName }, testInfo) => {
    test.setTimeout(12 * 60_000);
    const server = await serveSuo();
    try {
      // Opened from its sources, not as a deployed bundle: the pictures are drawn by the page's own modules,
      // imported by path, which a bundled page does not share.
      await openSuo(page, server, { context, isolated: true });
      // The drawings, each of Suo's size: its cells' total counts and genes (cell-level plots, over every cell in
      // two pages), its 69 cell types by its samples (composition, the bars), its cell types by its first 40
      // genes (the dot plot's 2,760 dots, the gene heatmap's cells) and every gene (the volcano).
      const types = await page.evaluate(async () => {
        const state = window._cellucidState;
        const fieldOf = async key => state.ensureFieldLoaded(state.obsData.fields.findIndex(field => field.key === key), { silent: true });
        const [cellType, sample, totals, genesOf] = await Promise.all(['cell_type', 'sample_ID', 'total_counts', 'n_genes'].map(fieldOf));
        const cells = cellType.codes.length;
        const half = Math.floor(cells / 2);
        const names = cellType.categories.map(String);
        const labels = Array.from(cellType.codes, code => names[code]);
        const continuous = (pageName, values) => ({ pageId: pageName, pageName, values, variableInfo: { name: 'total_counts', kind: 'continuous' } });
        const categorical = (pageName, values) => ({ pageId: pageName, pageName, values, cellCount: values.length, variableInfo: { name: 'cell_type', kind: 'category' } });
        const valuesPages = [continuous('First half', Float64Array.from(totals.values.subarray(0, half))), continuous('Second half', Float64Array.from(totals.values.subarray(half)))];
        const categoryPages = [categorical('First half', labels.slice(0, half)), categorical('Second half', labels.slice(half))];
        const geneNames = state.varData.fields.map(field => String(field.key));
        const shown = geneNames.slice(0, 40);
        const n = names.length * shown.length;
        const wave = (count, k) => Float64Array.from({ length: count }, (_, i) => (Math.sin(i * k) + 1) / 2);
        const samples = sample.categories.map(String);
        const counts = new Float64Array(names.length * samples.length);
        const typeCounts = new Array(names.length).fill(0);
        for (let cell = 0; cell < cells; cell++) {
          counts[cellType.codes[cell] * samples.length + sample.codes[cell]]++;
          typeCounts[cellType.codes[cell]]++;
        }
        for (let bar = 0; bar < samples.length; bar++) {
          let total = 0;
          for (let type = 0; type < names.length; type++) total += counts[type * samples.length + bar];
          for (let type = 0; type < names.length; type++) counts[type * samples.length + bar] /= total || 1;
        }
        const pages = {
          barplot: categoryPages, pieplot: categoryPages, heatmap: categoryPages,
          boxplot: valuesPages, violinplot: valuesPages, histogram: valuesPages, densityplot: valuesPages,
          scatterplot: [{ pageId: 'cells', pageName: 'Every cell', xLabel: 'total_counts', yLabel: 'n_genes', xValues: Float64Array.from(totals.values), yValues: Float64Array.from(genesOf.values) }],
          dotplot: {
            genes: shown, geneSets: [{ name: 'genes', start: 0, end: shown.length }], groups: names,
            cellCounts: typeCounts,
            measured: Uint32Array.from({ length: n }, () => cells), color: wave(n, 0.7), fraction: wave(n, 0.3), mean: wave(n, 1.1),
            colorLabel: 'Mean expression', colorMap: 'Reds', maxDotSize: 'auto', cellSizePx: Math.min(800 * 0.8 / shown.length, 600 * 0.8 / names.length), layout: 'dot',
            bins: 0, range: new Float64Array(0), density: new Float64Array(0), swap: false, showSingleSetName: true,
          },
          'gene-heatmap': { matrix: { values: Float32Array.from(wave(n, 0.9), value => value * 4 - 2), genes: shown, groupNames: names, nRows: shown.length, nCols: names.length, transform: 'zscore' }, clustering: null },
          volcanoplot: { results: geneNames.map((gene, i) => ({ gene, log2FoldChange: Math.sin(i * 0.37) * 4, pValue: 10 ** -(1 + (i % 97) / 6), adjustedPValue: Math.min(1, 10 ** -((i % 97) / 6)) })) },
          'composition-bars': {
            bars: { types: names, typeColors: names.map((_, i) => `hsl(${(i * 137) % 360} 60% 50%)`), bars: samples.map(label => ({ label, group: '' })), values: counts, proportions: true },
            strips: null,
          },
        };
        const { plotTypes } = await import('/assets/js/app/analysis/plots/plot-picture.js');
        // Plotly evaluated before: its evaluation is one task of the page whenever it first loads, the analysis
        // panel's at its next idle moment (`plotly-loader.js` `prefetchPlotly`), not a picture's.
        await (await import('/assets/js/app/analysis/plots/plotly-loader.js')).loadPlotly();
        const ids = (await plotTypes()).map(type => type.id);
        window.__suoDrawings = Object.fromEntries(Object.entries(pages).map(([plotType, pageData]) => [plotType, { plotType, pageData, options: {} }]));
        return ids.sort();
      });
      expect(types).toEqual([...PLOT_TYPES].sort());
      const measured = [];
      for (const type of types) {
        const doing = `picture of the ${type}`;
        const { answer, ms, longFrames, held } = await watchFrames(page, doing, () => page.evaluate(async ({ plotType, size }) => {
          const { pictureOfDrawing } = await import('/assets/js/app/analysis/plots/plot-picture.js');
          const picture = await pictureOfDrawing(window.__suoDrawings[plotType], size);
          return { bytes: picture.size, type: picture.type };
        }, { plotType: type, size: PICTURE }), { held: true });
        expect(answer.type).toBe('image/png');
        measured.push({ type, ms: Math.round(ms), bytes: answer.bytes, heldMs: Math.round(held[doing]), longFrames });
      }
      testInfo.annotations.push({ type: 'picture frames at Suo', description: JSON.stringify(measured) });
      console.log(`Pictures at Suo, ${browserName}, ${PICTURE.width} × ${PICTURE.height}:\n${measured.map(row => `  ${row.type}: ${row.ms} ms, ${row.bytes} bytes; the thread held at most ${row.heldMs} ms; main-thread frames over ${FRAME_BUDGET_MS} ms: ${row.longFrames === null ? 'not said by this engine' : JSON.stringify(row.longFrames)}`).join('\n')}`);
      const notHeld = [...NOT_HELD_AT_SUO, ...(NOT_HELD_AT_SUO_IN[browserName] ?? [])];
      expect(measured.filter(row => row.heldMs > FRAME_BUDGET_MS && !notHeld.includes(row.type)).map(({ type, heldMs }) => ({ type, heldMs })), 'no picture holds the page\'s thread over the budget').toEqual([]);
    } finally {
      await stopServing(server);
    }
  });
});
