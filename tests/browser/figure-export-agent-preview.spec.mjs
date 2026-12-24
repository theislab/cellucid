/**
 * An agent's figure, checked before it is written.
 *
 * `view.picture` with `source: "export"` is the figure Export would write now,
 * with every Figure export setting, every view as panels: the same renderer and
 * the same size as the download, nothing written. Without it an agent preparing
 * a paper's figure can only take plain pictures of single views and cannot check
 * the export settings.
 *
 * A size an agent sets is a size its control holds: a base font size of 28 does
 * not leave the panel invalid because the control's own max (24) is below what
 * the reader and `figure-export.set` allow (1–500), and Export does not refuse
 * with "Value must be less than or equal to 24" when what refused is another
 * control. There is one range per text size, and a refusal names the control that
 * refused.
 *
 * An SVG is full vector until another strategy is chosen, so Export never
 * refuses one for want of a choice.
 *
 * The figure's width is set in millimetres and filled exactly, its text in
 * points; the picture says the printed size, and a PNG at D dpi is the width in
 * inches times D.
 */
import { readFileSync } from 'node:fs';

import { expect, test } from './helpers/test.mjs';
import { ENCODED_SAMPLE_CATALOG_URL } from './helpers/origins.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { openCollapsedPanels } from './helpers/panels.mjs';
import { loadSyntheticDataset } from './helpers/synthetic-dataset.mjs';
import { keepCanvasInMemory } from './helpers/canvas-in-memory.mjs';
import { waitForHistory } from './helpers/state-history.mjs';
import { decodePng } from './helpers/png-pixels.mjs';
import { pageRenderer, untilSamePixels } from './helpers/settled-frame.mjs';
import { notificationsMark, notificationsShown } from './helpers/what-pages-said.mjs';
import { LOD_LADDER_FIRST_COUNT } from '../../assets/js/rendering/high-perf/draw-order.js';

const DATASET_URL =
  `/?sampleCatalog=${ENCODED_SAMPLE_CATALOG_URL}&dataset=current-ui&acceptance=figure-export-agent-preview`;

function observeProductErrors(page) {
  const errors = [];
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  return errors;
}

function dispatch(page, type, params = {}) {
  return page.evaluate(async ([actionType, actionParams]) => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    try {
      const { outcome } = await getActions().dispatch(actionType, actionParams);
      return { outcome };
    } catch (error) {
      return { refused: error.message, code: error.code ?? null };
    }
  }, [type, params]);
}

/** The Figure export section and its Framing group open, as a person opens them. */
async function openFigureExport(page) {
  if ((await page.locator('#figure-export-section').getAttribute('open')) === null) {
    await page.locator('#figure-export-section > summary').click();
  }
  await expect(page.locator('#figure-export-section')).toHaveAttribute('open', '');
}

async function openFraming(page) {
  await openFigureExport(page);
  const framing = page.getByRole('button', { name: /^Framing\b/ });
  if ((await framing.getAttribute('aria-expanded')) !== 'true') await framing.click();
  await expect(framing).toHaveAttribute('aria-expanded', 'true');
}

async function openThreeNamedViews(page) {
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await openCollapsedPanels(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await waitForHistory(page);
  expect((await dispatch(page, 'view.keep', { name: 'Cell types' })).refused).toBeUndefined();
  expect((await dispatch(page, 'view.keep', { name: 'Neurog3 (endocrine progenitor), the switch into the lineage' })).refused).toBeUndefined();
  await expect(page.locator('.view-title-chip')).toHaveCount(3);
}

test('an "export" picture is the figure Export writes: its settings, every view, the same size; nothing written', async ({ page }) => {
  const errors = observeProductErrors(page);
  const downloads = [];
  page.on('download', download => downloads.push(download));
  await openThreeNamedViews(page);

  expect((await dispatch(page, 'figure-export.set', {
    export_all_views: true, background: 'white', reference_grid: false, include_axes: false, include_legend: true,
    auto_text_size: false, font_sizes: { base: 21, legend: 16.5, ticks: 12, axis_label: 15, title: 22.5, centroid_label: 13.5 },
    title_follows_dataset: false, title: 'Figure 2', width: 423, download: 'png', dpi: 300,
  })).refused).toBeUndefined();
  // A width that is no preset's is a custom width.
  expect((await dispatch(page, 'figure-export.get')).outcome.size_preset).toBe('custom');
  // A size an agent sets is a size its control holds: nothing in the panel is left invalid.
  expect(await page.locator('#figure-export-section :invalid').count()).toBe(0);

  // A picture is drawn by the download's renderer, and is neither downloaded nor announced.
  const beforePictures = await notificationsMark(page);
  const { outcome: picture } = await dispatch(page, 'view.picture', { source: 'export', width: 5000, height: 5000 });
  expect(picture.view).toBeNull();
  expect(picture.plot).toBeNull();
  // Its printed size: exactly the 423 mm asked (1599 figure pixels, 1/96 inch).
  expect(picture.notes[0]).toMatch(/^The figure is 423 × \d+ mm as printed .*a PNG at 300 dpi is 4997 × \d+ px/);
  const size = /^The picture is the figure at 96 dpi \((\d+) × (\d+) px\)/.exec(picture.notes[2]);
  expect(size).not.toBeNull();
  expect(Number(size[1])).toBe(1599);
  expect(picture.notes[3]).toMatch(/^Its 3 views stand as on the screen, /);
  // Never enlarged: a box larger than the figure returns the figure as drawn.
  expect([picture.width, picture.height]).toEqual([Number(size[1]), Number(size[2])]);
  const decoded = decodePng(Buffer.from(picture.png, 'base64'));
  expect([decoded.width, decoded.height]).toEqual([picture.width, picture.height]);
  // The white background asked for, at the corner (the viewer's is not white).
  expect([...decoded.pixels.subarray(0, 3)]).toEqual([255, 255, 255]);
  expect(downloads).toHaveLength(0);

  // Scaled down into a smaller box, its shape kept.
  const { outcome: small } = await dispatch(page, 'view.picture', { source: 'export', width: 800, height: 800 });
  expect(small.width).toBeLessThanOrEqual(800);
  expect(small.height).toBeLessThanOrEqual(800);
  expect(small.width / small.height).toBeCloseTo(picture.width / picture.height, 1);
  expect(small.notes[2]).toMatch(/shown at \d+% \(\d+ × \d+\)\.$/);
  expect(await notificationsShown(page, { since: beforePictures })).toEqual([]);

  // The download at 300 dpi is the same figure: 300 / 96 times its pixels, 423 mm wide.
  const downloaded = page.waitForEvent('download');
  expect((await dispatch(page, 'figure.export')).refused).toBeUndefined();
  const file = await downloaded;
  // The download is announced: the same render, then the file and its card.
  await expect.poll(async () => (await notificationsShown(page, { since: beforePictures })).length).toBeGreaterThan(0);
  const written = decodePng(readFileSync(await file.path()));
  expect(Math.abs(written.width - picture.width * 300 / 96)).toBeLessThanOrEqual(2);
  expect(Math.abs(written.height - picture.height * 300 / 96)).toBeLessThanOrEqual(2);

  // The one format asked for is written instead, and the panel keeps its choice.
  const vector = page.waitForEvent('download');
  const { outcome: svg } = await dispatch(page, 'figure.export', { format: 'svg' });
  expect(svg).toEqual({ files: [{ format: 'svg', file: expect.stringMatching(/\.svg$/), dpi: null }], zip: false });
  expect(readFileSync(await (await vector).path(), 'utf8')).toMatch(/^(<\?xml[^>]*>\s*)?<svg [^>]*width="423(\.\d+)?mm"/);
  expect((await dispatch(page, 'figure-export.get')).outcome.download).toBe('png');

  // A view named with "export" is refused with what to do.
  expect((await dispatch(page, 'view.picture', { source: 'export', view: 'View 2' })).code).toBe('picture-export-source');
  expect(errors).toEqual([]);
});

test('each panel of a figure of every view names the groups its own view shows, whichever view is focused', async ({ page }) => {
  const errors = observeProductErrors(page);
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await openCollapsedPanels(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await waitForHistory(page);
  const cellType = { source: 'obs', key: 'cell_type' };
  const act = async (type, params) => {
    const { outcome, refused } = await dispatch(page, type, params);
    expect(refused).toBeUndefined();
    return outcome;
  };
  const types = (await act('field.categories', { field: cellType })).categories.map(({ label }) => label);
  await act('field.group', { field: cellType, groups: [{ label: 'Every type', categories: types }], name: 'together' });
  await act('color.by', { field: cellType });
  await page.locator('#toggle-centroid-labels').check();
  await act('view.keep', { name: 'Together' });
  await act('color.by', { field: { source: 'obs', key: 'together' } });
  await page.locator('#toggle-centroid-labels').check();
  await act('figure-export.set', { export_all_views: true, download: 'svg' });

  /** The names written over the cells, panel by panel (a legend's names have no halo). */
  const namesOver = async () => {
    const downloaded = page.waitForEvent('download');
    await act('figure.export', {});
    const svg = readFileSync(await (await downloaded).path(), 'utf8');
    return [...svg.matchAll(/<text[^>]* stroke-linejoin="round" fill="none">([^<]*)<\/text>/g)].map(match => match[1]);
  };
  const expected = [...types].sort().concat('Every type');
  const sorted = names => names.slice(0, -1).sort().concat(names.at(-1));
  expect(sorted(await namesOver()), 'the kept view focused').toEqual(expected);
  await act('view.focus', { view: 'View 1' });
  expect(sorted(await namesOver()), 'the first view focused').toEqual(expected);
  expect(errors).toEqual([]);
});

test('Export refused names the control that refused, not another one', async ({ page }) => {
  const errors = observeProductErrors(page);
  await openThreeNamedViews(page);
  expect((await dispatch(page, 'figure-export.set', {
    auto_text_size: false, font_sizes: { base: 21, legend: 16.5, ticks: 12, axis_label: 15, title: 22.5, centroid_label: 13.5 },
    download: 'svg',
  })).refused).toBeUndefined();
  // An SVG asks no strategy first: full vector.
  await expect(page.getByLabel('Vector point strategy')).toHaveValue('full-vector');
  expect((await dispatch(page, 'figure-export.get')).outcome.svg_strategy).toBe('full-vector');
  // The person half-way through typing a width: that box refuses, and the refusal says so.
  await openFraming(page);
  await page.locator('#figure-export-width').fill('5');
  expect(await dispatch(page, 'figure.export')).toEqual({
    code: 'figure-settings-form',
    refused: 'The figure export settings are not valid: Figure width (mm) must be at least 10; figure_export_set changes them.',
  });
  // The fonts are not the cause: their controls hold 21 pt.
  await expect(page.locator('#figure-export-font-size')).toHaveValue('21');
  expect(await page.locator('#figure-export-font-size').evaluate(input => input.validity.valid)).toBe(true);
  // With a width the export can use, it is written as a full-vector SVG, its size in millimetres.
  await page.locator('#figure-export-width').fill('160');
  const downloaded = page.waitForEvent('download');
  expect((await dispatch(page, 'figure.export')).refused).toBeUndefined();
  const svgFile = await downloaded;
  expect(svgFile.suggestedFilename()).toMatch(/\.svg$/);
  // Its size in millimetres, the viewBox in figure pixels (1/96 inch): at least the 160 mm asked
  // (text this large, 21 pt, makes it wider, as the export picture would say).
  const root = /^<svg[^>]* width="([\d.]+)mm" height="([\d.]+)mm" viewBox="0 0 (\d+) (\d+)"/.exec(readFileSync(await svgFile.path(), 'utf8'));
  expect(root).not.toBeNull();
  expect(Math.abs(Number(root[1]) - Number(root[3]) * 25.4 / 96)).toBeLessThan(0.001);
  expect(Math.abs(Number(root[2]) - Number(root[4]) * 25.4 / 96)).toBeLessThan(0.001);
  expect(Number(root[3])).toBeGreaterThanOrEqual(605);
  expect(errors).toEqual([]);
});

test('Fit the cells frames every cell drawn: a narrow pane gives a plot of the cells\' shape, said and offered by the preview', async ({ page }) => {
  const errors = observeProductErrors(page);
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await openCollapsedPanels(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await waitForHistory(page);
  // A tall, narrow pane (as with the chat open): the figure keeps it, a tall figure with
  // the (about square) cells in a band, far (1.5 times or more) from their shape.
  await page.setViewportSize({ width: 800, height: 1300 });
  await openFraming(page);
  expect((await dispatch(page, 'figure-export.set', {
    size_preset: 'double-column', preview: { enabled: true, colorblind_mode: 'none' },
  })).refused).toBeUndefined();
  const before = (await dispatch(page, 'view.picture', { source: 'export', width: 1200, height: 1200 })).outcome.plot;
  expect(before.width / before.height).toBeLessThan(1);

  // The preview says so in one line and offers the framing.
  const note = page.locator('.figure-export-shape-note');
  await expect(note).toBeVisible();
  await expect(note).toContainText('Plot narrower than the cells:');
  await note.getByRole('button', { name: 'Fit the cells' }).click();
  await expect(note).toBeHidden();
  const fitted = (await dispatch(page, 'figure-export.get')).outcome;
  expect(fitted.frame.lock_aspect).toBe(false);
  expect(fitted.preview.enabled).toBe(true);
  const after = (await dispatch(page, 'view.picture', { source: 'export', width: 1200, height: 1200 })).outcome.plot;
  // The cells' shape (the fixture's are about square): the same width, a shorter figure.
  expect(after.width / after.height).toBeGreaterThan(1.15 * (before.width / before.height));
  expect(after.height).toBeLessThan(before.height);

  // An agent's one value does the same: frame "cells" makes the frame the button made.
  expect((await dispatch(page, 'figure-export.set', { frame: null })).refused).toBeUndefined();
  await expect(note).toBeVisible();
  expect((await dispatch(page, 'figure-export.set', { frame: 'cells' })).refused).toBeUndefined();
  expect((await dispatch(page, 'figure-export.get')).outcome.frame).toEqual(fitted.frame);
  await expect(note).toBeHidden();

  // The button says that it works until the frame stands, and the press is one step.
  expect((await dispatch(page, 'figure-export.set', { frame: null })).refused).toBeUndefined();
  await expect(note).toBeVisible();
  const steps = async () => (await dispatch(page, 'history.get')).outcome.steps;
  const recorded = (await steps()).length;
  const said = await note.getByRole('button', { name: 'Fit the cells' }).evaluate(async (button) => {
    const says = () => [button.textContent, button.getAttribute('aria-busy')];
    const pressed = new Promise((resolve) => {
      new MutationObserver((_, watch) => { if (!button.hasAttribute('aria-busy')) { watch.disconnect(); resolve(says()); } }).observe(button, { attributes: true });
    });
    button.click();
    return [says(), await pressed];
  });
  expect(said).toEqual([['Fitting…', 'true'], ['Fit the cells', null]]);
  await expect.poll(async () => (await steps()).length).toBe(recorded + 1);
  expect((await dispatch(page, 'figure-export.get')).outcome.frame).toEqual(fitted.frame);
  expect(errors).toEqual([]);
});

test('a figure is the same one at every level of detail: every cell and the edges between them; only the screen\'s picture says cells are left out', async ({ page }) => {
  const errors = observeProductErrors(page);
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await openCollapsedPanels(page);
  // The fixture's few cells are one level: enough of them for a level that leaves some out.
  await loadSyntheticDataset(page, { pointCount: 20_000, pattern: 'clusters' });
  await openFigureExport(page);
  await page.evaluate(async () => {
    const { edgePayloadOf } = await import('/tests/browser/helpers/viewer-payloads.mjs');
    const viewer = window._cellucidViewer;
    const cells = viewer.getPointCount();
    const sources = Uint32Array.from({ length: cells - 1 }, (_value, cell) => cell);
    const destinations = Uint32Array.from({ length: cells - 1 }, (_value, cell) => cell + 1);
    viewer.setupEdgesV2(edgePayloadOf(sources, destinations, new Float32Array(cells - 1).fill(1), cells));
    viewer.setShowConnectivity(true);
  });
  const lod = page.locator('#hp-lod-enabled');
  const cellsOnScreen = () => page.evaluate(() => window._cellucidViewer.getPresentedViewState('live').lodMembership?.admittedCount ?? 20_000);
  const picture = async source => {
    const { outcome } = await dispatch(page, 'view.picture', { source, width: 1200, height: 1200 });
    return { png: outcome.png, detail: outcome.notes.filter(line => /Level of detail/.test(line)) };
  };
  // The finest level draws every cell, in the order of the levels, which the pane takes once its tree is built.
  const force = level => page.locator('#hp-lod-force').evaluate((slider, at) => {
    slider.dispatchEvent(new Event('focus'));
    slider.value = at === 'finest' ? slider.max : '0';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
  }, level);
  const figureAt = async level => {
    await force(level);
    // An earlier level is drawn until the one asked for lands.
    await expect.poll(cellsOnScreen).toBe(level === 'finest' ? 20_000 : LOD_LADDER_FIRST_COUNT);
    const { png, detail } = await picture('export');
    expect(detail).toEqual([]);
    return decodePng(Buffer.from(png, 'base64'));
  };
  await lod.check();
  // At the coarsest first, which waits for the tree.
  const { width } = await figureAt('coarsest');
  const { verdict } = await untilSamePixels({
    draw: async () => [(await figureAt('finest')).pixels, (await figureAt('coarsest')).pixels],
    width,
    timeout: test.info().config.metadata.expectTimeoutMs,
    renderer: await pageRenderer(page),
    label: 'the figure at the finest and at the coarsest level',
  });
  expect(verdict).toBeNull();
  const drawn = LOD_LADDER_FIRST_COUNT.toLocaleString('en-US');
  expect((await picture('screen')).detail).toEqual([
    `Level of detail is on: the screen draws ${drawn} of the 20,000 cells. A figure (source "figure") draws every cell.`,
  ]);
  expect(errors).toEqual([]);
});

test('the preview mutes the cells outside a selection by the opacity its box holds, a comma read as a point', async ({ page }) => {
  const errors = observeProductErrors(page);
  await keepCanvasInMemory(page, 'canvas.figure-export-preview');
  await page.goto(DATASET_URL, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await openCollapsedPanels(page);
  await expect(page.locator('#dataset-name')).toHaveText('Current UI fixture');
  await waitForHistory(page);
  expect((await dispatch(page, 'highlight.category', { field: { source: 'obs', key: 'cell_type' }, categories: ['alpha'] })).refused).toBeUndefined();
  await openFraming(page);
  await page.getByLabel('Show preview').check();
  // Its sample of the cells is read: what it draws from here on.
  await expect(page.locator('.figure-export-preview-status')).toHaveText(/^Preview sample: 120 cells/);
  const canvas = page.locator('canvas.figure-export-preview');
  /** The preview's pixels, as one string. */
  const drawn = () => canvas.evaluate(element => {
    const { data } = element.getContext('2d').getImageData(0, 0, element.width, element.height);
    let hash = 0;
    for (let index = 0; index < data.length; index += 1) hash = (Math.imul(hash, 31) + data[index]) | 0;
    return `${element.width}x${element.height}:${hash}`;
  });
  // Each picture the preview draws starts by clearing its canvas: counted, so a read follows the draw it waits for.
  await canvas.evaluate(element => {
    const context = element.getContext('2d');
    const clear = context.clearRect;
    window.__previewDraws = 0;
    context.clearRect = function clearRect(...args) {
      window.__previewDraws += 1;
      return clear.apply(this, args);
    };
  });
  const draws = () => page.evaluate(() => window.__previewDraws);
  /** What the preview draws once `act` has asked it to draw again. */
  const redrawn = async act => {
    const before = await draws();
    await act();
    await expect.poll(draws).toBeGreaterThan(before);
    return drawn();
  };
  // The emphasis and its opacity are under Labels and annotations; the
  // preview draws on whichever section is open.
  const labels = page.getByRole('button', { name: /^Labels and annotations\b/ });
  await labels.click();
  await expect(labels).toHaveAttribute('aria-expanded', 'true');
  await redrawn(() => page.locator('#figure-export-selection-emphasis').check());
  const box = page.locator('#figure-export-muted-opacity');
  const at = alpha => redrawn(() => box.fill(alpha));
  const atDefault = await at('0.15');
  const atHalf = await at('0.5');
  expect(atHalf, 'the muted cells drawn at 0.5, not 0.15').not.toBe(atDefault);
  expect(await at('0.9')).not.toBe(atHalf);
  expect(await at('0,5'), '0,5 is 0.5').toBe(atHalf);
  expect(await at('0.15')).toBe(atDefault);
  // The highlighted cells are drawn in the highlight's color, as the file's disc covers them and its legend says
  // (the legend off, so its swatch is not counted).
  const legend = page.locator('#figure-export-legend');
  await redrawn(() => legend.uncheck());
  const highlightPixels = await canvas.evaluate(async element => {
    const { HIGHLIGHT_RGB } = await import('/assets/js/app/ui/modules/figure-export/utils/highlight-legend.js');
    const { data } = element.getContext('2d').getImageData(0, 0, element.width, element.height);
    let count = 0;
    for (let index = 0; index < data.length; index += 4) {
      if (data[index] === HIGHLIGHT_RGB[0] && data[index + 1] === HIGHLIGHT_RGB[1] && data[index + 2] === HIGHLIGHT_RGB[2]) count += 1;
    }
    return count;
  });
  expect(highlightPixels, 'the preview draws the highlighted cells in the highlight color').toBeGreaterThan(0);
  await redrawn(() => legend.check());

  // The file's legend says what it draws: every other cell's gray and the highlighted cells, and no category,
  // since every highlighted cell is drawn under the highlight's disc.
  expect((await dispatch(page, 'color.by', { field: { source: 'obs', key: 'cell_type' } })).refused).toBeUndefined();
  const categories = await page.evaluate(() => window._cellucidState.getActiveField().categories.map(String));
  expect(categories.length).toBeGreaterThan(1);
  expect(categories).toContain('alpha');
  const download = page.getByRole('button', { name: /^Download\b/ });
  if ((await download.getAttribute('aria-expanded')) !== 'true') await download.click();
  await expect(download).toHaveAttribute('aria-expanded', 'true');
  await page.getByLabel('Download format').selectOption('svg');
  const downloaded = page.waitForEvent('download');
  expect((await dispatch(page, 'figure.export')).refused).toBeUndefined();
  const svg = readFileSync(await (await downloaded).path(), 'utf8');
  const texts = [...svg.matchAll(/<text\b[^>]*>([^<]*)<\/text>/g)].map(match => match[1]);
  expect(texts).toContain('Other cells');
  expect(texts.some(text => text.startsWith('Highlighted: '))).toBe(true);
  expect(texts.filter(text => categories.includes(text)), 'no category whose color the figure does not show').toEqual([]);
  expect(errors).toEqual([]);
});
