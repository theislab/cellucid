/**
 * While a page highlights cells, the other cells are drawn in their own
 * colors mixed `HIGHLIGHT_TINT` of the way toward the background
 * (`rendering/shaders/high-perf-shaders.js`), so the highlighted cells stand
 * out over any coloring. "Tint the other cells" in the Highlighting panel
 * turns it off; a view whose filter hides every highlighted cell is drawn
 * untinted, and so is every view once the page is cleared. An exported
 * figure draws the view's tint toward its paper: the SVG's circles carry the
 * tinted colors, the PNG's pixels the same.
 *
 * Read as a person sees it: the drawing buffer's pixels, in the flat look
 * (Light) on a white background, where a dot's inside is its color.
 */

import { expect, test } from './helpers/test.mjs';
import { serveSyntheticCatalog } from './helpers/anndata-zarr-zip.mjs';
import { appUrl } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { armSelection } from './helpers/selection-gesture.mjs';
import { whenActionsDone } from './helpers/dataset-ready.mjs';
import { decodePng } from './helpers/png-pixels.mjs';
import { readFile } from 'node:fs/promises';

const ROOT = appUrl('/tests/browser/fixtures/highlight-tint/');
const DATASET_ID = 'highlight-tint';
const NAMES = ['north', 'east', 'south', 'west'];
const PER_CATEGORY = 600;
const CELLS = NAMES.length * PER_CATEGORY;
// The share of the way to the background (`HIGHLIGHT_TINT`).
const TINT = 0.75;

/** Four separate clusters, one a category: cell c is of category c % 4. */
function dataset() {
  const codes = Int8Array.from({ length: CELLS }, (_, cell) => cell % NAMES.length);
  const xy = new Float32Array(CELLS * 2);
  for (let cell = 0; cell < CELLS; cell++) {
    const angle = (codes[cell] / NAMES.length) * 2 * Math.PI;
    const k = Math.floor(cell / NAMES.length);
    xy[cell * 2] = Math.cos(angle) * 6 + ((k % 25) - 12) * 0.12;
    xy[cell * 2 + 1] = Math.sin(angle) * 6 + (Math.floor(k / 25) - 12) * 0.12;
  }
  return {
    id: DATASET_ID,
    name: 'Highlight tint',
    cells: CELLS,
    obs: { organ: { categories: NAMES, codes } },
    obsm: { X_umap: { data: xy, columns: 2 } },
  };
}

/**
 * The plot as drawn once what was asked of the page is applied and the viewer has settled: how many pixels are a
 * category's color exactly, and how many are that color mixed `TINT` of the
 * way to white, rounded to a byte (within half a byte of the exact mix in
 * every channel: a mix halfway between two bytes may round to either).
 */
async function countColors(page, rgb) {
  await whenActionsDone(page);
  return page.evaluate(async ([color, tint]) => {
    const { redrawnViewerPixels } = await import('/tests/browser/helpers/settled-frame.mjs');
    const pixels = await redrawnViewerPixels(window._cellucidViewer);
    const mixed = color.map(channel => channel + (255 - channel) * tint);
    let own = 0;
    let tinted = 0;
    for (let at = 0; at < pixels.length; at += 4) {
      if (pixels[at] === color[0] && pixels[at + 1] === color[1] && pixels[at + 2] === color[2]) own++;
      if (
        Math.abs(pixels[at] - mixed[0]) <= 0.5
        && Math.abs(pixels[at + 1] - mixed[1]) <= 0.5
        && Math.abs(pixels[at + 2] - mixed[2]) <= 0.5
      ) {
        tinted++;
      }
    }
    return { own, tinted };
  }, [rgb, TINT]);
}

/** A category's color mixed `TINT` of the way to white, as the figure's vector circles carry it (`tintedChannel`). */
function tintedTowardWhite(rgb) {
  return rgb.map(channel => Math.round(channel + (255 - channel) * TINT));
}

/** The figure, downloaded as a person exports it from the Figure export panel. */
async function exportFigure(page, format) {
  await page.getByLabel('Download format').selectOption(format);
  if (format === 'svg') await page.getByLabel('Vector point strategy').selectOption('full-vector');
  const downloadPromise = page.waitForEvent('download');
  await page.locator('#figure-export-btn').click();
  const download = await downloadPromise;
  await expect(page.locator('#figure-export-btn')).toHaveText('Export');
  expect(await download.failure()).toBeNull();
  return readFile(await download.path());
}

/** The SVG's cell circles filled exactly `rgb`, and exactly `rgb` tinted. */
function svgCircles(bytes, rgb) {
  const fills = [...bytes.toString('utf8').matchAll(/<circle [^>]*fill="rgb\((\d+),(\d+),(\d+)\)"/g)]
    .map(match => match.slice(1, 4).map(Number).join(','));
  const own = rgb.join(',');
  const tinted = tintedTowardWhite(rgb).join(',');
  return { own: fills.filter(fill => fill === own).length, tinted: fills.filter(fill => fill === tinted).length };
}

/** The PNG's pixels exactly `rgb`, and within half a byte of `rgb` mixed `TINT` toward white. */
function pngPixels(bytes, rgb) {
  const { channels, pixels } = decodePng(bytes);
  const mixed = rgb.map(channel => channel + (255 - channel) * TINT);
  let own = 0;
  let tinted = 0;
  for (let at = 0; at < pixels.length; at += channels) {
    if (pixels[at] === rgb[0] && pixels[at + 1] === rgb[1] && pixels[at + 2] === rgb[2]) own++;
    if ([0, 1, 2].every(channel => Math.abs(pixels[at + channel] - mixed[channel]) <= 0.5)) tinted++;
  }
  return { own, tinted };
}

/** `setting.set`, as the in-app agent sets a control (a refusal rejects). */
function setting(page, id, value) {
  return page.evaluate(async ([key, to]) => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    await getActions().dispatch('setting.set', { setting: key, value: to });
  }, [id, value]);
}

/** The color a category is drawn in: the bytes of its first cell. */
function categoryColor(page, code) {
  return page.evaluate(cell => Array.from(window._cellucidState.colorsArray.subarray(cell * 4, cell * 4 + 3)), code);
}

/** A screen point the viewer's own picker resolves to a cell of `code`. */
async function cellOf(page, code) {
  const point = await page.evaluate(([wanted, categories]) => {
    const viewer = window._cellucidViewer;
    const canvas = document.getElementById('glcanvas').getBoundingClientRect();
    for (let y = canvas.top + 20; y < canvas.bottom - 20; y += 4) {
      for (let x = canvas.left + 20; x < canvas.right - 20; x += 4) {
        const cell = viewer.pickCellAtScreen(x, y);
        if (cell >= 0 && cell % categories === wanted) return { x, y };
      }
    }
    return null;
  }, [code, NAMES.length]);
  expect(point).not.toBeNull();
  return point;
}

test('a highlight tints the other cells toward the background; the switch, a filter hiding it and Clear take the tint away', async ({ page }) => {
  await serveSyntheticCatalog(page, ROOT, dataset());
  await page.goto(`/?sampleCatalog=${encodeURIComponent(ROOT)}&dataset=${DATASET_ID}`, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await expect(page.locator('#filter-count')).toHaveText(`Showing all ${CELLS.toLocaleString('en-US')} cells`);
  await page.locator('#categorical-field').selectOption({ label: 'organ' });
  // The look the pixels are read in: white paper, flat dots.
  await setting(page, 'background-select', 'white');
  await setting(page, 'hp-shader-quality', 'light');
  await whenActionsDone(page);
  await expect(page.locator('#highlight-tint-others')).toBeChecked();

  // East (code 1) is highlighted; north (code 0) is one of the others.
  const north = await categoryColor(page, 0);
  // A dot's edge, blended with the white around it, may match the mix too.
  const before = await countColors(page, north);
  expect(before.own).toBeGreaterThan(0);

  await test.step('a highlighted category tints every other cell', async () => {
    const east = await cellOf(page, 1);
    await armSelection(page, 'annotation', async () => {
      await page.mouse.move(east.x, east.y);
      await page.keyboard.down('Alt');
      await page.mouse.down();
      await page.mouse.up();
      await page.keyboard.up('Alt');
    });
    await page.locator('#annotation-confirm-btn').click();
    await expect(page.locator('#highlight-count')).toContainText('600');
    // Every pixel that was north's own color is now its tinted color.
    const shown = await countColors(page, north);
    expect(shown.own).toBe(0);
    expect(shown.tinted).toBeGreaterThanOrEqual(before.own);
  });

  await test.step('the switch turns the tint off and on, by hand and by the agent', async () => {
    await page.locator('#highlight-tint-others').uncheck();
    expect(await countColors(page, north)).toEqual(before);
    await page.locator('#highlight-tint-others').check();
    expect((await countColors(page, north)).own).toBe(0);
    await setting(page, 'highlight-tint-others', false);
    await expect(page.locator('#highlight-tint-others')).not.toBeChecked();
    expect(await countColors(page, north)).toEqual(before);
    await setting(page, 'highlight-tint-others', true);
    expect((await countColors(page, north)).own).toBe(0);
  });

  await test.step('a filter that hides every highlighted cell leaves the view untinted', async () => {
    const east = page.locator('.legend-item', { hasText: 'east' }).locator('.legend-checkbox');
    await east.uncheck();
    expect(await countColors(page, north)).toEqual(before);
    await east.check();
    expect((await countColors(page, north)).own).toBe(0);
  });

  await test.step('an exported figure is tinted as the view is, and not with the switch off', async () => {
    await page.locator('#figure-export-section > summary').click();
    await page.getByRole('button', { name: /^Download\b/ }).click();
    // White paper, as the view's: every north cell a circle of the tinted color.
    expect(svgCircles(await exportFigure(page, 'svg'), north)).toEqual({ own: 0, tinted: PER_CATEGORY });
    const tintedPng = pngPixels(await exportFigure(page, 'png'), north);
    expect(tintedPng.tinted).toBeGreaterThan(0);
    await page.locator('#highlight-tint-others').uncheck();
    expect(svgCircles(await exportFigure(page, 'svg'), north)).toEqual({ own: PER_CATEGORY, tinted: 0 });
    // The legend's swatch keeps north's own color either way.
    const plainPng = pngPixels(await exportFigure(page, 'png'), north);
    expect(plainPng.own).toBeGreaterThan(tintedPng.own);
    expect(plainPng.tinted).toBeLessThan(tintedPng.tinted);
    await page.locator('#highlight-tint-others').check();
  });

  await test.step('clearing the page takes the tint away', async () => {
    await page.locator('#clear-all-highlights').click();
    await expect(page.locator('#highlight-count')).toHaveText('No cells highlighted');
    expect(await countColors(page, north)).toEqual(before);
  });
});
