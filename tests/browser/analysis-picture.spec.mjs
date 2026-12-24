/**
 * A plot's picture is Plotly's image of the same drawing in the plot panel
 * at the same size (`analysis/plots/plot-picture.js` `pictureOfDrawing`), and
 * a plot's file is its picture as a figure's panel (`plot-file.js`), for
 * every plot type.
 *
 * - The picture's PNG holds the pixels of Plotly's own image of the panel's
 *   plot, every one, in each engine, and is its bytes in Chromium: Firefox
 *   writes a chunk of its own into every PNG a canvas encodes, other bytes
 *   each time, so its two images of one plot are compared by their pixels.
 *   Each is a PNG of the size asked for with more than a background in it; a
 *   heatmap, with its values or without, has its cells in the middle of its
 *   plot.
 * - The panel's downloads (`plot-panel.js` `exportPNG`, `exportSVG`,
 *   `exportPDF`) are at
 *   the printed size set, whatever the size of the window: the PNG its pixels
 *   at its resolution, which it says (`pHYs`), the SVG in millimetres; on
 *   white paper in the dark theme too, in a figure's font; in the view the
 *   person zoomed to; each named for the panel's file. A heatmap's SVG names
 *   its pages and categories on its axes. Of a result another version of
 *   Cellucid computed, both say so. The files saved from the light theme and
 *   from the dark one are the same bytes, but for the chunk Firefox adds to
 *   a PNG.
 * - The pointer on a heatmap's square without a number (a gene not tested, or
 *   not measured) reads why, or nothing.
 * - An agent's read of a plot (`analysis.picture`) is that picture of the
 *   plot where it names it: an analysis's in the panel and in a window,
 *   folded or not, one picture; a computed result's diagnostic. Under names
 *   and summaries only a diagnostic of every cell is refused and one of
 *   genes is sent; the export of a diagnostic downloads its image.
 * - At Suo (the alone set, every engine): a picture of each plot type, drawn
 *   of Suo's own fields at a picture's default size, holds the page's thread
 *   no longer than the frame rule's 50 ms at a time, but the composition bars
 *   outside Chromium and, in WebKit, the bar plot and the heatmap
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
import { CASES, HEIGHT, PLOT_TYPES, WIDTH, drawInPanel, setTheme } from './helpers/plot-drawings.mjs';
import { decodePng } from './helpers/png-pixels.mjs';
import { expectPdfOfSvg } from './helpers/figure-files.mjs';
import { skipWithoutSample, stopServing } from './helpers/datasets-host.mjs';
import { watchFrames } from './helpers/compute-run-measure.mjs';
import { openSuo, serveSuo } from './helpers/suo-sample.mjs';
import { BROWSER_ALONE_TAG, SUO_TAG } from '../../scripts/test-suites.mjs';
import { PREPARE_CELLS, PREPARE_FIXTURE, openRows } from './helpers/compute-rows.mjs';
import { idle } from './helpers/compute-workflow.mjs';

/** The plots whose marks fill their whole plot area: the middle of it is a mark, not the background. */
const FILLED = new Set(['comparison-heatmap', 'heatmap', 'gene-heatmap']);
/** The drawings asked for at 40 mm, which their names or their panels need more than. */
const TALLER = new Set(['composition along a number', 'differential-counts', 'enrichment', 'samples-map']);

test('every plot type that can be drawn has a drawing here', async ({ page }) => {
  await openPlotHarness(page);
  const types = await page.evaluate(async () => (await (await import('/assets/js/app/analysis/plots/plot-picture.js')).plotTypes()).map(type => type.id).sort());
  expect(types).toEqual([...PLOT_TYPES].sort());
});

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
    page.evaluate(name => window.__picturePanel[name](), `export${format.toUpperCase()}`)
      .then(async () => expect(await page.evaluate(() => window.__pictureNotices.filter(notice => notice.startsWith('error')))).toEqual([])),
  ]);
  return { name: download.suggestedFilename(), bytes: await readFile(await download.path()) };
}

/**
 * A PNG's size, whether any pixel differs from its first (more than a
 * background), whether the pixel at `middle` does, and the opacity of its
 * page (its first pixel, a corner outside the plot: 255 is opaque).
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
  return { width, height, drawn, markedAtMiddle, page: stride === 4 ? pixels[3] : 255 };
}

/** Whether two PNGs hold the same pixels, every one. */
function samePixels(a, b) {
  const x = decodePng(a);
  const y = decodePng(b);
  return x.width === y.width && x.height === y.height && x.pixels.equals(y.pixels);
}

/** The resolution a PNG says (`pHYs`), in dots per inch; null when it says none. */
function dpiOf(bytes) {
  const at = bytes.indexOf('pHYs', 0, 'latin1');
  return at < 0 ? null : Math.round(bytes.readUInt32BE(at + 4) * 0.0254);
}

for (const { name, type, data, options } of CASES) {
  test(`a picture of a ${name} is Plotly's own image of the panel's plot, and the panel's PNG, SVG and PDF are it on paper at the printed size`, async ({ page, browserName }, testInfo) => {
    await openPlotHarness(page);
    const errors = [];
    page.on('pageerror', error => errors.push(error.stack || error.message));
    const drawn = await drawInPanel(page, { type, data, options });
    expect(drawn.notices).toEqual([]);
    const hostsBefore = await page.evaluate(() => document.body.children.length);
    const { picture, pictureType, plotly, graphs, hosts } = await pictureAndPlotlyImage(page);
    expect(graphs, 'the picture leaves no graph behind').toBe(1);
    expect(hosts, 'the picture leaves no host behind').toBe(hostsBefore);
    expect(pictureType).toBe('image/png');
    const images = { picture: Buffer.from(picture, 'base64'), plotly: Buffer.from(plotly, 'base64') };
    for (const [source, bytes] of Object.entries(images)) {
      const facts = pngFacts(bytes, drawn.middle);
      expect({ width: facts.width, height: facts.height, drawn: facts.drawn }, `the ${source}'s PNG`).toEqual({ width: WIDTH, height: HEIGHT, drawn: true });
      // Its text is in the theme's colors, so its page is the theme's, opaque, wherever the file is opened.
      expect(facts.page, `the ${source}'s PNG has an opaque page`).toBe(255);
      if (FILLED.has(type)) expect(facts.markedAtMiddle, `the ${source}'s PNG has its marks in the middle of its plot`).toBe(true);
    }
    if (!samePixels(images.picture, images.plotly)) {
      for (const [source, body] of Object.entries(images)) await testInfo.attach(`${source}.png`, { body, contentType: 'image/png' });
    }
    expect(samePixels(images.picture, images.plotly), 'the picture holds Plotly\'s own pixels').toBe(true);
    if (browserName === 'chromium') expect(images.picture.equals(images.plotly), 'the picture is Plotly\'s own image, byte for byte').toBe(true);

    // The files: 89 × 60 mm, whatever the window's size and the app's theme.
    const asked = TALLER.has(name) ? 40 : 60;
    await page.evaluate(async height => {
      const { setPlotFileSize } = await import('/assets/js/app/analysis/shared/plot-file-size.js');
      setPlotFileSize({ width: 89, height, dpi: 300 });
    }, asked);
    const light = { png: await downloaded(page, 'png'), svg: await downloaded(page, 'svg'), pdf: await downloaded(page, 'pdf') };
    await setTheme(page, 'dark');
    const png = await downloaded(page, 'png');
    const svg = await downloaded(page, 'svg');
    const pdf = await downloaded(page, 'pdf');
    expect(svg.bytes.toString('utf8'), 'the SVG saved from the dark theme is the one saved from the light').toBe(light.svg.bytes.toString('utf8'));
    expect(pdf.bytes.equals(light.pdf.bytes), 'and so is the PDF').toBe(true);
    expect(browserName === 'firefox' ? samePixels(png.bytes, light.png.bytes) : png.bytes.equals(light.png.bytes), 'and the PNG').toBe(true);
    await testInfo.attach('file.png', { body: png.bytes, contentType: 'image/png' });
    expect(png.name).toBe(`picture_${type}.png`);
    expect(svg.name).toBe(`picture_${type}.svg`);
    expect(pdf.name).toBe(`picture_${type}.pdf`);
    const { width, height, pixels } = decodePng(png.bytes);
    expect({ width, dpi: dpiOf(png.bytes) }).toEqual({ width: 1050, dpi: 300 });
    // As high as asked; higher where its names or its panels would otherwise stand on one another, and it says so.
    if (TALLER.has(name)) expect(height).toBeGreaterThan(asked / 25.4 * 300 + 1);
    else expect(Math.abs(height - 709.5)).toBeLessThanOrEqual(0.5);
    const notes = await page.evaluate(() => window.__pictureNotices.filter(notice => notice.includes(' mm: ')).length);
    expect(notes).toBe(TALLER.has(name) ? 6 : 0);
    expect([...pixels.subarray(0, 3)], 'its paper is white').toEqual([255, 255, 255]);
    const svgText = svg.bytes.toString('utf8');
    expect(svgText.match(/^<svg\b[^>]*>/)?.[0], 'the SVG download is an SVG document of its printed size')
      .toMatch(TALLER.has(name) ? / width="88\.9mm" .*viewBox="0 0 432 \d+"/ : / width="88\.9mm" height="60\.09mm" .*viewBox="0 0 432 292"/);
    // Printed at that size: 432 px across 88.9 mm are 7/12 pt each.
    const points = [...svgText.matchAll(/font-size: ?([\d.]+)px/g)].map(match => Number(match[1]) * 7 / 12);
    expect(points.length, 'the file has its text as text').toBeGreaterThan(0);
    expect(Math.min(...points), 'the smallest text of the file, in points').toBeGreaterThanOrEqual(5);
    expect(Math.max(...points), 'the largest text of the file, in points').toBeLessThanOrEqual(7);
    const layer = /<image[^>]*class="cellucid-points"[^>]*>/.exec(svgText)?.[0];
    if (layer !== undefined) {
      const across = Number(/ width="([\d.]+)"/.exec(layer)[1]);
      const image = decodePng(Buffer.from(/base64,([^"]+)/.exec(layer)[1], 'base64'));
      expect(Math.abs(image.width - across * 7 / 12 * 300 / 72), 'its points are drawn at the file\'s resolution').toBeLessThanOrEqual(1);
    }
    expect(svgText, 'its lines are as wide as the drawing says, at any size').not.toContain('non-scaling-stroke');
    const { marks } = await expectPdfOfSvg(page, { svg: svgText, pdf: pdf.bytes, name: `plot ${name}` });
    if (type === 'densityplot') {
      const curves = marks.filter(({ stroke, dash, points }) => stroke !== null && dash.length === 0 && points.length > 100).map(({ stroke }) => stroke);
      expect(marks.filter(({ dash }) => dash.length > 0).map(({ stroke }) => stroke), 'each page\'s mean is a dashed line of its curve\'s color').toEqual(curves);
      expect(new Set(curves).size).toBe(2);
    }
    expect(svgText).toContain('class="main-svg"');
    expect(svgText, 'its text is in a figure\'s font').not.toMatch(/font-family: (?!Arial)/);
    if (type === 'heatmap') {
      const ticks = [...svgText.matchAll(/class="(?:x|y)tick"><text[^>]*>([^<]*)</g)].map(match => match[1]).sort();
      expect(ticks, 'the heatmap names its pages and categories').toEqual(['B cells', 'Dendritic cells', 'Monocytes', 'NK cells', 'Rest', 'Selected', 'T cells']);
    }

    // Each download says it succeeded, once (its kind, not its words).
    expect(await page.evaluate(() => window.__pictureNotices.map(notice => notice.split(':')[0]))).toEqual(Array(6).fill('success'));
    await page.evaluate(() => window.__picturePanel.destroy());
    expect(errors).toEqual([]);
  });
}

test('a volcano zoomed by a person is saved as it is zoomed, and one put back whole is saved whole', async ({ page }) => {
  await openPlotHarness(page);
  await drawInPanel(page, { type: 'volcanoplot', data: 'volcanoplot', options: {} });
  const xTicks = async () => [...(await downloaded(page, 'svg')).bytes.toString('utf8').matchAll(/class="xtick"><text[^>]*>([^<]*)</g)].map(match => match[1]);
  const whole = await xTicks();
  // A drag over the middle of the plot zooms to it; a double-click puts the plot back.
  const plot = await page.locator('#plot-host .nsewdrag').first().boundingBox();
  const middle = { x: plot.x + plot.width / 2, y: plot.y + plot.height / 2 };
  await page.mouse.move(middle.x - 60, middle.y - 80);
  await page.mouse.down();
  await page.mouse.move(middle.x + 60, middle.y + 80, { steps: 5 });
  await page.mouse.up();
  await expect.poll(xTicks).not.toEqual(whole);
  await page.mouse.dblclick(middle.x, middle.y);
  await expect.poll(xTicks).toEqual(whole);
});

test('the pointer on a square of a heatmap that has no number reads why, or that it has none, and never 0', async ({ page }) => {
  await openPlotHarness(page);
  /** What the plot says of the square at a place of its axes. */
  const saidAt = async (column, row) => {
    const at = await page.evaluate(([across, down]) => {
      const graph = document.querySelector('#plot-host .js-plotly-plot') ?? document.querySelector('#plot-host > *');
      const { left, top } = graph.getBoundingClientRect();
      const { xaxis, yaxis } = graph._fullLayout;
      return { x: left + xaxis._offset + xaxis.c2p(across), y: top + yaxis._offset + yaxis.c2p(down) };
    }, [column, row]);
    await page.mouse.move(at.x - 4, at.y - 4);
    await page.mouse.move(at.x, at.y, { steps: 3 });
    return page.locator('#plot-host .hoverlayer');
  };
  await drawInPanel(page, { type: 'comparison-heatmap', data: 'comparison-heatmap', options: {} });
  await expect(await saidAt(0, 0)).toContainText('log2FC: 3.00');
  await expect(await saidAt(1, 3)).toContainText('Not tested');
  await expect(await saidAt(1, 3)).toContainText('Too few measured cells');
  await expect(await saidAt(1, 3)).not.toContainText('log2FC');

  await page.evaluate(() => { window.__picturePanel.destroy(); document.getElementById('plot-host').replaceChildren(); });
  await drawInPanel(page, { type: 'gene-heatmap', data: 'genes not measured everywhere', options: {} });
  await expect(await saidAt(1, 0)).toContainText('Value: ');
  await expect(await saidAt(0, 0)).toContainText('Value: none');
});

test('a plot of a result another version of Cellucid computed says so in its PNG and in its SVG', async ({ page }) => {
  await openPlotHarness(page);
  await drawInPanel(page, { type: 'volcanoplot', data: 'volcanoplot', options: {} });
  const words = 'Made with Leiden of another version of Cellucid';
  await page.evaluate(said => { window.__pictureOtherVersion = { words: said, reason: `${said}: Run again.` }; }, words);
  for (const format of ['png', 'svg']) expect((await downloaded(page, format)).bytes.includes(`${words}.`), format).toBe(true);
  // One answer a file: saved, and why it is not to be trusted as it is.
  expect(await page.evaluate(() => window.__pictureNotices.map(notice => notice.split(':')[0]))).toEqual(['warning', 'warning']);
});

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
  expect((await asAgent(page, 'analysis.picture', { analysis: 'markers', in: 1 })).refused).toBe('analysis-no-result');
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
  expect(refused.refused).toBe('picture-summaries-only');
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
  // Its printed size until a person or an agent says another: 183 x 122 mm at 300 dpi.
  expect(pngFacts(file, [1081, 720])).toMatchObject({ width: 2161, height: 1441, drawn: true });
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
 * The plot types not held to the budget at Suo, by engine (measured rows, developer doc 40, a plot's picture: the
 * plots at Suo's scale). The composition bars, outside Chromium: Plotly draws and styles their 68 × 25 bars in one
 * step of its draw. In WebKit, the bar plot, the page's first Plotly draw, whose first axes take one step, and the
 * heatmap, whose margins are settled by a redraw whose start lays the page out.
 */
const NOT_HELD_AT_SUO_IN = Object.freeze({
  firefox: Object.freeze(['composition-bars']),
  webkit: Object.freeze(['barplot', 'composition-bars', 'heatmap']),
});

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
      // two pages), its 68 cell types by its samples (composition, the bars; clones, a point each), its cell types by its first 40
      // genes (the dot plot's 2,720 dots, the gene heatmap's cells), by 60 gene sets (the enrichment's 4,080
      // dots) and by 1,760 windows of a genome, and every gene (the volcano, the running score of a set of 150).
      const types = await page.evaluate(async () => {
        const state = window._cellucidState;
        const fieldOf = async key => state.ensureFieldLoaded(state.obsData.fields.findIndex(field => field.key === key), { silent: true });
        const [cellType, sample, totals, genesOf] = await Promise.all(['cell_type', 'sample_ID', 'total_counts', 'n_genes'].map(fieldOf));
        const cells = cellType.codes.length;
        const half = Math.floor(cells / 2);
        const names = cellType.categories.map(String);
        const labels = Array.from(cellType.codes, code => names[code]);
        // The legend's colors of the cell types, which a categorical page carries (`DataLayer.categoryKeyOf`).
        const { fieldCategoryCss } = await import('/assets/js/app/utils/category-state.js');
        const categoryKey = names.map((name, index) => ({ value: name, name, color: fieldCategoryCss(cellType, index) }));
        const continuous = (pageName, values) => ({ pageId: pageName, pageName, values, variableInfo: { name: 'total_counts', kind: 'continuous' } });
        const categorical = (pageName, values) => ({ pageId: pageName, pageName, values, cellCount: values.length, variableInfo: { name: 'cell_type', kind: 'category' }, categoryKey });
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
        const sets = Array.from({ length: 60 }, (_, i) => `REGULATION OF PATHWAY ${i + 1}`);
        const cellsOfSets = sets.length * names.length;
        const { enrichmentScore, runningSum } = await import('/assets/js/numerics/enrichment/enrichment-score.js');
        const ranked = Float64Array.from(geneNames, (_, i) => 8 - (16 * i) / geneNames.length);
        const places = Int32Array.from({ length: 150 }, (_, i) => i + Math.floor((geneNames.length - 150) * (i / 150) ** 2));
        const weights = ranked.map(Math.abs);
        const es = enrichmentScore(places, places.length, weights);
        const { at, sum } = runningSum(places, weights);
        const pages = {
          barplot: categoryPages, pieplot: categoryPages, heatmap: categoryPages,
          boxplot: valuesPages, violinplot: valuesPages, histogram: valuesPages, densityplot: valuesPages,
          scatterplot: [{ pageId: 'cells', pageName: 'Every cell', xLabel: 'total_counts', yLabel: 'n_genes', xValues: Float64Array.from(totals.values), yValues: Float64Array.from(genesOf.values) }],
          dotplot: {
            ...(await import('/tests/helpers/dotplot-blocks.mjs')).drawnAlone(shown), geneSets: [{ name: 'genes', start: 0, end: shown.length }], groups: names,
            cellCounts: typeCounts,
            measured: Uint32Array.from({ length: n }, () => cells), color: wave(n, 0.7), fraction: wave(n, 0.3), mean: wave(n, 1.1),
            maxDotSize: 'auto', layout: 'dot',
            bins: 0, range: new Float64Array(0), density: new Float64Array(0), swap: false, splits: null, showSingleSetName: true,
          },
          'gene-heatmap': { matrix: { values: Float32Array.from(wave(n, 0.9), value => value * 4 - 2), genes: shown, groupNames: names, nRows: shown.length, nCols: names.length, transform: 'zscore' }, clustering: null },
          'genome-heatmap': (await import('/tests/helpers/made-genome.mjs')).madeGenome(names, 40),
          volcanoplot: { results: geneNames.map((gene, i) => ({ gene, log2FoldChange: Math.sin(i * 0.37) * 4, pValue: 10 ** -(1 + (i % 97) / 6), adjustedPValue: Math.min(1, 10 ** -((i % 97) / 6)) })) },
          'differential-counts': {
            summary: { question: 'groups', number: null, foldChange: { mode: 'log2cpm', base: null } },
            rows: names.map((name, i) => ({ name, refused: null, tested: geneNames.length, up: (i * 37) % 900, down: (i * 53) % 700, strongest: geneNames[i] })),
          },
          enrichment: {
            layout: 'dots', effectLabel: 'NES', signed: true, strengthLabel: 'Adjusted p', strengthShort: 'adj. p', absentText: 'not tested', emptyText: 'No set to show', sets: sets.map((label, set) => ({ set, name: label, label })),
            columns: names.map(name => ({ name, up: 'Higher', down: 'Lower' })),
            effect: Float64Array.from({ length: cellsOfSets }, (_, i) => Math.sin(i * 1.7) * 2.4),
            strength: Float64Array.from({ length: cellsOfSets }, (_, i) => 10 ** -((i * 7) % 12)),
            facts: Array.from({ length: cellsOfSets }, () => ['100 genes']), pending: new Uint8Array(cellsOfSets),
          },
          'running-score': {
            name: sets[0], column: names[0], up: 'Higher', down: 'Lower', valueLabel: 'z-score', nes: 2.1, adjusted: 3e-7, pending: false,
            es, edge: sum.indexOf(es) >> 1, at, sum, places, genes: Array.from(places, place => geneNames[place]), values: ranked,
          },
          lineplot: {
            x: Float64Array.from({ length: 20 }, (_, at) => (at + 1) * 10), xLabel: 'within this distance (units)', yLabel: 'pairs seen over chance',
            curves: names.map((name, i) => ({ name, color: categoryKey[i].color, y: Float64Array.from({ length: 20 }, (_, at) => 1 + (i - 34) * 0.02 / (at + 1)), said: Array(20).fill('') })),
          },
          'donor-forecast': {
            asked: { change: 2, threshold: 0.001 },
            forecast: {
              paired: false, samples: [samples.length, samples.length], genes: geneNames.length, today: 0.2, at: samples.length, twice: { donors: 2 * samples.length, share: 0.4 },
              curve: { donors: Array.from({ length: 40 }, (_, i) => 3 + 2 * i), share: Array.from({ length: 40 }, (_, i) => 1 - Math.exp(-i / 30)) },
            },
          },
          'clones-plot': {
            groups: names, conditions: ['Samples'], conditionColors: ['#444444'],
            points: {
              group: Int32Array.from(counts, (_, i) => Math.floor(i / samples.length)), condition: new Int32Array(counts.length), cells: Uint32Array.from(counts, () => 500),
              label: Array.from(counts, (_, i) => samples[i % samples.length]), same: Float64Array.from(counts, (_, i) => 10 ** (-2 + Math.sin(i * 1.7))), none: new Array(counts.length).fill(false),
              expanded: Float64Array.from(counts, (_, i) => 0.5 + 0.4 * Math.sin(i * 1.7)),
            },
            marks: { same: { significance: names.map(() => ''), against: null }, expanded: { significance: names.map(() => ''), against: null } }, expandedFrom: 2, readAt: 500, reference: null, shared: null,
          },
          'samples-map': {
            name: names[0], components: [0.5, 0.2, 0.1, 0.05, 0.02],
            points: { names: samples, x: samples.map((_, i) => Math.sin(i * 1.3) * 9), y: samples.map((_, i) => Math.cos(i * 2.1) * 6), far: samples.map((_, i) => i === 0), hover: samples },
            color: { field: 'sample_ID', values: null, categories: samples, colors: samples.map((_, i) => `hsl(${(i * 137) % 360} 60% 50%)`), ofPoints: samples.map((_, i) => i) },
            rows: state.obsData.fields.map(({ key }, at) => ({ name: key, title: key, told: Array.from({ length: 5 }, (_, component) => Math.abs(Math.sin(at + component))) })),
            alike: Float64Array.from({ length: state.obsData.fields.length ** 2 }, (_, i) => Math.abs(Math.cos(i))),
          },
          'composition-bars': {
            bars: { types: names, typeColors: names.map((_, i) => `hsl(${(i * 137) % 360} 60% 50%)`), bars: samples.map(label => ({ label, group: '' })), values: counts, among: '', proportions: true },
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
      const notHeld = NOT_HELD_AT_SUO_IN[browserName] ?? [];
      expect(measured.filter(row => row.heldMs > FRAME_BUDGET_MS && !notHeld.includes(row.type)).map(({ type, heldMs }) => ({ type, heldMs })), 'no picture holds the page\'s thread over the budget').toEqual([]);
    } finally {
      await stopServing(server);
    }
  });
});
