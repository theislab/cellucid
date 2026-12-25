/**
 * Gray for zero (the legend's switch, `DataState.setContinuousZeroGray`):
 * on by default for a gene (`_zeroGrayOn`), which opens on a log scale where it
 * is shown as counts (`_logScaleOn`, with the legend's
 * "raw counts" line and its one-click Normalize + log); on, its zeros are the
 * no-value gray drawn beneath the expressing cells (`BENEATH_ALPHA_BYTE`);
 * off, a gene's 0 is drawn in the color scale's lowest color, opaque, like any
 * value. The switch is
 * offered for a gene with no negative value only, sits above Log color
 * scale, and is saved in the session and restored. While the zeros are gray
 * the color scale starts where it stands out from what the cells are drawn
 * on: the cells, the legend's bar and a figure on a paper of its own, as saved
 * and in its preview, agree on it, on a light ground and a dark one (the last test). The Session panel's
 * Subsampling and Data mapping sections start collapsed, with a summary,
 * and stay as this viewer left them across a reload. The color rules are
 * held by `tests/legend-continuous-filter-independence.test.mjs`; this is
 * the app, in each engine.
 */

import { readFile } from 'node:fs/promises';
import { expect, test } from './helpers/test.mjs';
import { serveSyntheticCatalog } from './helpers/anndata-zarr-zip.mjs';
import { appUrl } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { waitForDatasetReady } from './helpers/dataset-ready.mjs';
import { keepCanvasInMemory } from './helpers/canvas-in-memory.mjs';
import { openPhoneSheet } from './helpers/panels.mjs';
import { clickSaveSession, clickLoadSession } from './helpers/session-buttons.mjs';
import { pressAcross } from './helpers/press-across.mjs';

const DATASET = 'zero-gray';
const ROOT = appUrl('/tests/browser/fixtures/generated-zero-gray/');
const CELLS = 60;
const GENES = Object.freeze(['COUNTS', 'SCALED']);
/** Dense, cells x genes: counts with zeros on every third cell; scaled values with negatives. */
const X = Float32Array.from({ length: CELLS * GENES.length }, (_, index) => {
  const cell = Math.floor(index / GENES.length);
  return index % GENES.length === 0 ? (cell % 3 === 0 ? 0 : 1 + (cell % 7)) : (cell % 5) - 2;
});

async function chooseGene(page, name) {
  const search = page.locator('#gene-expression-search');
  await search.click();
  await search.fill(name);
  await search.press('Enter');
  await expect.poll(() => page.evaluate(gene => {
    const state = window._cellucidState;
    const field = state.varData?.fields?.[state.activeVarFieldIndex];
    return state.activeFieldSource === 'var' && field?.key === gene && field.loaded === true;
  }, name)).toBe(true);
}

/** The alpha byte (the layer) of each zero cell of the live view's colors. */
function zeroLayers(page) {
  return page.evaluate(cells => {
    const colors = window._cellucidState.colorsArray;
    const layers = new Set();
    for (let cell = 0; cell < cells; cell += 3) layers.add(colors[cell * 4 + 3]);
    return [...layers];
  }, CELLS);
}

/** Open the fixture, its phone sheet up on a narrow window; the errors the page says. */
async function openFixture(page) {
  const errors = [];
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
  page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
  await serveSyntheticCatalog(page, ROOT, {
    id: DATASET,
    name: 'Zero gray fixture',
    cells: CELLS,
    genes: [...GENES],
    X,
    obsm: { X_umap: { data: Float32Array.from({ length: CELLS * 2 }, (_, index) => Math.cos(index * 0.37) * 4), columns: 2 } },
  });
  await page.goto(`/?sampleCatalog=${encodeURIComponent(ROOT)}&dataset=${DATASET}`, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await waitForDatasetReady(page, CELLS);
  await openPhoneSheet(page);
  return errors;
}

test('the Session panel: Stored above Subsampling and Data mapping, collapsed with a summary, kept as this viewer left them', async ({ page }) => {
  const errors = await openFixture(page);
  // The order of the panel's blocks.
  const ids = await page.evaluate(() => [...document.querySelectorAll('#session-section > .accordion-content > [id]')].map(node => node.id));
  // (Save… and Open… of the history are the State panel's: `session-state-controls`.)
  expect(ids).toEqual(['dataset-facts', 'linked-session', 'open-data-controls', 'kept-stores-line', 'reading-section', 'data-mapping-controls']);
  // Collapsed, each says what it holds.
  for (const toggle of ['#reading-toggle', '#data-mapping-toggle']) await expect(page.locator(toggle)).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#subsample-slider')).toBeHidden();
  await expect(page.locator('#reading-summary')).toHaveText('100% cells');
  await expect(page.locator('#data-mapping-summary')).toHaveText(/^1 embedding · /);
  // Opened, its summary is the content's to say.
  await page.locator('#reading-toggle').click();
  await expect(page.locator('#subsample-slider')).toBeVisible();
  await expect(page.locator('#reading-summary')).toBeHidden();
  // Kept across a reload in this browser (never in the address).
  expect(page.url()).not.toContain('reading');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await waitForDatasetReady(page, CELLS);
  await openPhoneSheet(page);
  await expect(page.locator('#reading-toggle')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#data-mapping-toggle')).toHaveAttribute('aria-expanded', 'false');
  // A way to the data mapping (the outlier filter's Choose latent space, the gene names' choice) opens it.
  await page.evaluate(async () => {
    const { expandSessionSection } = await import('/assets/js/app/ui/modules/session-sections.js');
    expandSessionSection(document, 'dataMapping');
  });
  await expect(page.locator('#data-mapping-toggle')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#data-mapping-disclosure')).toBeVisible();
  expect(errors).toEqual([]);
});

test('gray for zero: on by default, zeros gray beneath, off colors them, offered where no value is negative, saved in the session', async ({ page }, testInfo) => {
  const errors = await openFixture(page);
  await chooseGene(page, 'COUNTS');
  const zeroSwitch = page.locator('#legend .legend-zero-gray-switch');
  await expect(zeroSwitch).toBeVisible();
  await expect(zeroSwitch).toHaveAttribute('aria-checked', 'true');
  await expect.poll(() => zeroLayers(page)).toEqual([254]);
  // Above Log color scale and Rescale to range, in that order.
  const order = await page.locator('#legend .switch .switch-label').allTextContents();
  expect(order.slice(0, 3)).toEqual(['Gray for zero', 'Log color scale', 'Rescale to range']);
  // No sentence about gray under the color bar.
  await expect(page.locator('#legend')).not.toContainText('not expressed');
  // Off: the zeros are colored, opaque.
  await zeroSwitch.click();
  await expect(zeroSwitch).toHaveAttribute('aria-checked', 'false');
  await expect.poll(() => zeroLayers(page)).toEqual([255]);
  // On a log scale 0 has no logarithm: gray either way, the switch has nothing to change.
  await page.locator('#legend .switch', { hasText: 'Log color scale' }).click();
  await expect(zeroSwitch).toBeDisabled();
  await page.locator('#legend .switch', { hasText: 'Log color scale' }).click();
  await expect(zeroSwitch).toBeEnabled();

  // Scaled data (negative values): 0 is a value, no switch.
  await chooseGene(page, 'SCALED');
  await expect(zeroSwitch).toBeHidden();

  // Back to the counts: the switch is the gene's own, still off; saved and restored.
  await chooseGene(page, 'COUNTS');
  await expect(zeroSwitch).toHaveAttribute('aria-checked', 'false');
  const downloadPromise = page.waitForEvent('download');
  await clickSaveSession(page);
  const sessionPath = testInfo.outputPath('zero-gray.cellucid-session');
  await (await downloadPromise).saveAs(sessionPath);
  const bytes = await readFile(sessionPath);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await waitForDatasetReady(page, CELLS);
  await openPhoneSheet(page);
  const chooserPromise = page.waitForEvent('filechooser');
  await clickLoadSession(page);
  await (await chooserPromise).setFiles({ name: 'zero-gray.cellucid-session', mimeType: 'application/octet-stream', buffer: bytes });
  await expect.poll(() => page.evaluate(() => {
    const state = window._cellucidState;
    return state.activeFieldSource === 'var' ? state.varData.fields[state.activeVarFieldIndex]?._zeroGray ?? null : null;
  }), { timeout: 60_000 }).toBe(false);
  await expect(page.locator('#legend .legend-zero-gray-switch')).toHaveAttribute('aria-checked', 'false');
  await expect.poll(() => zeroLayers(page)).toEqual([255]);
  expect(errors).toEqual([]);
});

test('a gene of counts opens on a log scale with its zeros gray, its legend says raw counts, and Normalize + log is one click when the file names the cells\' totals', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
  page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
  const root = appUrl('/tests/browser/fixtures/generated-zero-gray-counts/');
  const genes = ['COUNTS', 'OTHER'];
  // Counts (whole, non-negative): zeros on every third cell of COUNTS; each cell's total named by the file's obs.
  const counts = Float32Array.from({ length: CELLS * genes.length }, (_, index) => {
    const cell = Math.floor(index / genes.length);
    return index % genes.length === 0 ? (cell % 3 === 0 ? 0 : 1 + (cell % 7)) : 1 + (cell % 4);
  });
  const totals = Float32Array.from({ length: CELLS }, (_, cell) => counts[cell * 2] + counts[cell * 2 + 1]);
  await serveSyntheticCatalog(page, root, {
    id: 'zero-gray-counts',
    name: 'Zero gray counts fixture',
    cells: CELLS,
    genes,
    X: counts,
    obs: { total_counts: totals },
    obsm: { X_umap: { data: Float32Array.from({ length: CELLS * 2 }, (_, index) => Math.cos(index * 0.37) * 4), columns: 2 } },
  });
  await page.goto(`/?sampleCatalog=${encodeURIComponent(root)}&dataset=zero-gray-counts`, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await waitForDatasetReady(page, CELLS);
  await openPhoneSheet(page);
  await chooseGene(page, 'COUNTS');
  const zeroSwitch = page.locator('#legend .legend-zero-gray-switch');
  await expect(zeroSwitch).toHaveAttribute('aria-checked', 'true');
  await expect.poll(() => zeroLayers(page)).toEqual([254]);
  const logSwitch = page.getByRole('switch', { name: 'Log color scale' });
  await expect(logSwitch).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#legend .legend-values-note')).toHaveText('Values: raw counts');
  const normalize = page.locator('#legend .legend-normalize-log');
  await expect(normalize).toBeVisible();
  await normalize.click();
  await expect(page.locator('#legend .legend-values-note')).toHaveText('Values: log1p(norm.)');
  await expect(normalize).toBeHidden();
  // Normalized and logged, the scale is linear and the zeros are still zeros: gray beneath.
  await expect(logSwitch).toHaveAttribute('aria-checked', 'false');
  await expect(zeroSwitch).toHaveAttribute('aria-checked', 'true');
  await expect.poll(() => zeroLayers(page)).toEqual([254]);
  // Shown raw again elsewhere (an undo, an agent) during a press on the legend: its range follows, and the press acts.
  const palettes = page.locator('#legend .colorbar-gradient');
  await pressAcross(page, palettes, async () => {
    await page.evaluate(async () => {
      const { getActions } = await import('/assets/js/app/actions/index.js');
      await getActions().dispatch('expression.transform.set', { normalize: false, log1p: false });
    });
    await expect(page.locator('#legend .legend-values-note')).toHaveText('Values: raw counts');
    await expect(page.locator('#legend').getByRole('textbox', { name: 'Maximum', exact: true })).toHaveValue('7');
  });
  await expect(palettes).toHaveAttribute('aria-expanded', 'true');
  expect(errors).toEqual([]);
});

test('with gray for zero the scale starts where it stands out from the ground: the cells, the legend, a figure and its preview say one color', async ({ page }) => {
  await keepCanvasInMemory(page, 'canvas.figure-export-preview');
  const root = appUrl('/tests/browser/fixtures/generated-zero-gray-ground/');
  await serveSyntheticCatalog(page, root, {
    id: 'zero-gray-ground',
    name: 'Zero gray ground fixture',
    cells: CELLS,
    genes: ['COUNTS', 'OTHER'],
    // A third of the cells 0, a third hardly any, a third the most: a row each, no cell on another.
    X: Float32Array.from({ length: CELLS * 2 }, (_, index) => (index % 2 === 0 ? [0, 1, 1000][(index / 2) % 3] : 1)),
    obsm: { X_umap: { data: Float32Array.from({ length: CELLS * 2 }, (_, index) => (index % 2 === 0 ? Math.floor(index / 6) : (index >> 1) % 3 * 6)), columns: 2 } },
  });
  await page.goto(`/?sampleCatalog=${encodeURIComponent(root)}&dataset=zero-gray-ground`, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await waitForDatasetReady(page, CELLS);
  await openPhoneSheet(page);
  await chooseGene(page, 'COUNTS');
  await expect(page.locator('#legend .legend-zero-gray-switch')).toHaveAttribute('aria-checked', 'true');
  const dispatch = (type, params) => page.evaluate(async ([actionType, actionParams]) => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    return (await getActions().dispatch(actionType, actionParams)).outcome;
  }, [type, params]);
  /** The first color of the legend's bar, and the color of a cell that has the least of the gene. */
  const lowest = () => page.evaluate(() => ({
    bar: getComputedStyle(document.querySelector('#legend .colorbar-gradient')).backgroundImage.match(/rgb\((\d+), (\d+), (\d+)\)/).slice(1).map(Number),
    cell: [...window._cellucidState.colorsArray.subarray(4, 7)],
  }));
  /** The first color of the bar in the figure's SVG. */
  const figureStart = async () => {
    const downloading = page.waitForEvent('download');
    await dispatch('figure.export', {});
    const svg = await readFile(await (await downloading).path(), 'utf8');
    const [, color] = svg.match(/<linearGradient[^>]*>\s*<stop[^>]*stop-color="([^"]+)"/);
    return color.startsWith('#') ? [1, 3, 5].map(at => Number.parseInt(color.slice(at, at + 2), 16)) : color.match(/\d+/g).slice(0, 3).map(Number);
  };
  const near = (one, other) => Math.max(...one.map((value, channel) => Math.abs(value - other[channel])));
  const WHOLE = [255, 245, 240];

  const field = { source: 'var', key: 'COUNTS' };
  await dispatch('color.continuous.colormap', { field, colormap: 'reds' });
  await dispatch('setting.set', { setting: 'background-select', value: 'grid-dark' });
  // Discs of a few pixels in the small preview, and no grid lines: a color found there is a cell's.
  await dispatch('setting.set', { setting: 'point-size', value: 55 });
  await dispatch('figure-export.set', { background: 'white', download: 'svg', reference_grid: false });
  // On the dark ground the palest red stands out most: the whole scale, on the screen; the white paper has its own start.
  await expect.poll(async () => near((await lowest()).bar, WHOLE)).toBeLessThanOrEqual(2);
  await expect.poll(async () => near((await lowest()).cell, WHOLE)).toBeLessThanOrEqual(2);
  const onPaper = await figureStart();
  expect(near(onPaper, WHOLE), `the figure's scale starts at ${onPaper}`).toBeGreaterThan(20);
  // Its preview draws the cells as the file will: the zeros in white paper's gray, the others from that start.
  await page.locator('#figure-export-section > summary').click();
  await page.getByRole('button', { name: /^Framing\b/ }).click();
  await page.getByLabel('Show preview').check();
  const preview = page.locator('canvas.figure-export-preview');
  await expect(preview).toBeVisible();
  for (const [what, color] of [['the zeros', [226, 226, 226]], ['the least of the gene', onPaper]]) {
    await expect.poll(() => preview.evaluate((canvas, [red, green, blue]) => {
      const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
      let found = 0;
      for (let at = 0; at < data.length; at += 4) if (Math.max(Math.abs(data[at] - red), Math.abs(data[at + 1] - green), Math.abs(data[at + 2] - blue)) <= 2) found += 1;
      return found;
    }, color), `${what} in the preview, ${color}`).toBeGreaterThan(CELLS / 3);
  }

  await dispatch('setting.set', { setting: 'background-select', value: 'white' });
  await expect.poll(async () => near((await lowest()).bar, onPaper), 'the legend\'s bar starts where the figure\'s does').toBeLessThanOrEqual(2);
  await expect.poll(async () => near((await lowest()).cell, onPaper), 'and the cells').toBeLessThanOrEqual(2);

  // The zeros drawn in the scale: it is whole again, everywhere.
  await dispatch('color.continuous.zero-gray', { field, enabled: false });
  await expect.poll(async () => near((await lowest()).bar, WHOLE)).toBeLessThanOrEqual(2);
  await expect.poll(async () => near((await lowest()).cell, WHOLE)).toBeLessThanOrEqual(2);
  expect(near(await figureStart(), WHOLE)).toBeLessThanOrEqual(2);
});
