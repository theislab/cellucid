/**
 * Small groups on top, as a person uses it: a rare cell type lying under a
 * common one shows once the legend's switch is on, on the screen, in the
 * cell a click finds, in the figure of every kind, in the export's preview,
 * after an undo and in the session opened again. Off until it is turned on.
 * The order at every level of detail is `gene-expression-layering.spec.mjs`'s.
 */

import { readFile } from 'node:fs/promises';
import { expect, test } from './helpers/test.mjs';
import { serveSyntheticCatalog } from './helpers/anndata-zarr-zip.mjs';
import { appUrl } from './helpers/origins.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { waitForDatasetReady } from './helpers/dataset-ready.mjs';
import { openPhoneSheet } from './helpers/panels.mjs';
import { clickSaveSession, clickLoadSession } from './helpers/session-buttons.mjs';
import { decodePng } from './helpers/png-pixels.mjs';
import { waitForHistory } from './helpers/state-history.mjs';

const ROOT = appUrl('/tests/browser/fixtures/generated-small-groups/');
const PLACES = 24;
/** At each of the places nine common cells, three of another type and one rare one, the rare one first in the file. */
const TYPES = ['rare', 'other', 'other', 'other', ...Array(9).fill('common')];
const CELLS = PLACES * TYPES.length;
const COLORS = { rare: '#ff0000', other: '#00ff00', common: '#0000ff' };

function dispatch(page, type, params = {}) {
  return page.evaluate(async ([actionType, actionParams]) => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    return (await getActions().dispatch(actionType, actionParams)).outcome;
  }, [type, params]);
}

/** The types' colors in a picture, as counts of their pure pixels. */
function countColors({ pixels, channels }) {
  const counts = { rare: 0, other: 0, common: 0 };
  for (let at = 0; at < pixels.length; at += channels) {
    const [r, g, b] = [pixels[at], pixels[at + 1], pixels[at + 2]];
    if (r > 180 && g < 60 && b < 60) counts.rare++;
    else if (g > 180 && r < 60 && b < 60) counts.other++;
    else if (b > 180 && r < 60 && g < 60) counts.common++;
  }
  return counts;
}

async function open(page) {
  await page.goto(`/?sampleCatalog=${encodeURIComponent(ROOT)}&dataset=small-groups`, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await waitForDatasetReady(page, CELLS);
  await openPhoneSheet(page);
  await waitForHistory(page);
}

test('a rare type under a common one shows once small groups are on top: on screen, in figures, undone and restored', async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
  page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
  const placeOf = cell => cell % PLACES;
  const typeOf = cell => TYPES[Math.floor(cell / PLACES)];
  await serveSyntheticCatalog(page, ROOT, {
    id: 'small-groups',
    name: 'Small groups fixture',
    cells: CELLS,
    obs: { cell_type: Array.from({ length: CELLS }, (_, cell) => typeOf(cell)) },
    obsm: {
      X_umap: {
        data: Float32Array.from({ length: CELLS * 2 }, (_, at) => {
          const place = placeOf(at >> 1);
          return at % 2 === 0 ? place % 6 : Math.floor(place / 6);
        }),
        columns: 2,
      },
    },
  });
  await open(page);
  const field = { source: 'obs', key: 'cell_type' };
  await dispatch(page, 'color.by', { field });
  for (const [category, color] of Object.entries(COLORS)) await dispatch(page, 'color.category', { field, category, color });
  await page.evaluate(() => {
    const viewer = window._cellucidViewer;
    viewer.setBackground('white');
    viewer.setPointSize(12);
  });
  const picture = async source => {
    const outcome = await dispatch(page, 'view.picture', { source, width: 900, height: 700, legend: false });
    return countColors(decodePng(Buffer.from(outcome.png, 'base64')));
  };
  /** Only the rare type's color shows: every other cell lies under a rare one. */
  const onlyRare = ({ rare, other, common }) => rare > 500 && other === 0 && common === 0;

  const smallOnTop = page.getByRole('switch', { name: 'Small groups on top' });
  await expect(smallOnTop).toBeVisible();
  await expect(smallOnTop).toHaveAttribute('aria-checked', 'false');
  // Off, the draw order knows no groups: the rare type is not on top everywhere.
  for (const source of ['screen', 'figure']) expect(onlyRare(await picture(source)), `off, ${source}`).toBe(false);

  await smallOnTop.click();
  await expect(smallOnTop).toHaveAttribute('aria-checked', 'true');
  await expect.poll(async () => onlyRare(await picture('screen'))).toBe(true);
  expect(onlyRare(await picture('figure')), 'on, the figure').toBe(true);

  // The cell a click finds is the one that shows.
  const found = await page.evaluate(async () => {
    const viewer = window._cellucidViewer;
    const canvas = document.querySelector('#glcanvas');
    const { width, height, left, top } = canvas.getBoundingClientRect();
    const gl = viewer.getGLContext();
    const clientX = i => left + ((i % gl.drawingBufferWidth) / gl.drawingBufferWidth) * width;
    const clientY = i => top + (1 - Math.floor(i / gl.drawingBufferWidth) / gl.drawingBufferHeight) * height;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const pixels = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    const at = Array.from({ length: pixels.length / 4 }, (_, i) => i).find(i => {
      const x = i % gl.drawingBufferWidth;
      const y = Math.floor(i / gl.drawingBufferWidth);
      const red = (dx, dy) => { const j = ((y + dy) * gl.drawingBufferWidth + x + dx) * 4; return pixels[j] > 180 && pixels[j + 1] < 60 && pixels[j + 2] < 60; };
      return x > 4 && y > 4 && [[0, 0], [3, 0], [-3, 0], [0, 3], [0, -3]].every(([dx, dy]) => red(dx, dy))
        && document.elementFromPoint(clientX(i), clientY(i)) === canvas;
    });
    const x = clientX(at);
    const y = clientY(at);
    return viewer.pickCellAtScreen(x, y);
  });
  expect(typeOf(found), 'the cell found under a red dot').toBe('rare');

  // Saved with the session, and opened again.
  const downloadPromise = page.waitForEvent('download');
  await clickSaveSession(page);
  const sessionPath = testInfo.outputPath('small-groups.cellucid-session');
  await (await downloadPromise).saveAs(sessionPath);
  const bytes = await readFile(sessionPath);

  await page.evaluate(() => window._cellucidHistories.current().undo());
  await expect(smallOnTop).toHaveAttribute('aria-checked', 'false');
  expect(onlyRare(await picture('figure')), 'undone').toBe(false);
  await page.evaluate(() => window._cellucidHistories.current().redo());
  await expect(smallOnTop).toHaveAttribute('aria-checked', 'true');

  await open(page);
  const chooserPromise = page.waitForEvent('filechooser');
  await clickLoadSession(page);
  await (await chooserPromise).setFiles({ name: 'small-groups.cellucid-session', mimeType: 'application/octet-stream', buffer: bytes });
  await expect(smallOnTop).toHaveAttribute('aria-checked', 'true', { timeout: 60_000 });
  expect(onlyRare(await picture('figure')), 'restored').toBe(true);
  expect(errors).toEqual([]);
});
