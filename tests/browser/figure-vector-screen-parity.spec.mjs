/**
 * What covers what: a view on the screen, the vector SVG a person downloads of
 * it and the export's preview show the same type on top wherever cells
 * overlap, with highlighted cells and centroids among them, in a 2-D view and
 * in a 3-D one, turned freely or seen flat, and while most cells are not read,
 * each layer in its color and the cells read, and their highlights, larger. A PNG and a Hybrid SVG are the
 * screen's own pixels (`figure-export.spec.mjs`); a vector figure draws
 * shapes, whose edges are its own, so what is compared is every pixel that is
 * one type's pure color in both pictures.
 */

import { readFile } from 'node:fs/promises';
import { expect, test } from './helpers/test.mjs';
import { serveSyntheticCatalog } from './helpers/anndata-zarr-zip.mjs';
import { appUrl } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { waitForDatasetReady, waitForPageAtRest } from './helpers/dataset-ready.mjs';
import { openPhoneSheet } from './helpers/panels.mjs';
import { cellLayerColors } from '../../assets/js/rendering/read-cell-layer.js';
import { BENEATH_ALPHA_BYTE, UNREAD_ALPHA_BYTE } from '../../assets/js/rendering/alpha-visibility.js';

const ROOT = appUrl('/tests/browser/fixtures/generated-figure-vector-screen/');
/** The types in the file's order, which is not the order of their sizes. */
const TYPES = [
  { name: 'rare', cells: 10, color: '#ff0000' },
  { name: 'most', cells: 1500, color: '#0000ff' },
  { name: 'few', cells: 90, color: '#ff00ff' },
  { name: 'some', cells: 400, color: '#ffff00' },
  { name: 'many', cells: 1000, color: '#00ff00' },
];
const TYPE_OF = TYPES.flatMap(({ name, cells }) => Array(cells).fill(name));
const CELLS = TYPE_OF.length;
/** Cells of every part of the file, most of them with later cells over them. */
const HIGHLIGHTED = Array.from({ length: 100 }, (_, i) => i * 30);
/** While most cells are not read: one in forty is, half of those with no value; three in four of the highlighted are not. */
const LAYER_OF = cell => (cell % 40 !== 0 ? UNREAD_ALPHA_BYTE : cell % 80 === 0 ? 255 : BENEATH_ALPHA_BYTE);
const HIGHLIGHTED_PARTLY_READ = HIGHLIGHTED.map((cell, i) => cell + (i % 2));

/** Numbers from 0 to 1, the same in every run. */
function sequence(seed) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return state / 2 ** 32;
  };
}

async function open(page) {
  const random = sequence(7);
  const xyz = Float32Array.from({ length: CELLS * 3 }, () => (random() + random()) * 5);
  await serveSyntheticCatalog(page, ROOT, {
    id: 'vector-screen',
    name: 'Vector and screen fixture',
    cells: CELLS,
    obs: { cell_type: TYPE_OF },
    obsm: {
      X_umap_2d: { data: Float32Array.from({ length: CELLS * 2 }, (_, at) => xyz[(at >> 1) * 3 + (at % 2)]), columns: 2 },
      X_umap_3d: { data: xyz, columns: 3 },
    },
  });
  await page.goto(`/?sampleCatalog=${encodeURIComponent(ROOT)}&dataset=vector-screen`, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await waitForDatasetReady(page, CELLS);
  await openPhoneSheet(page);
}

function dispatch(page, type, params = {}) {
  return page.evaluate(async ([actionType, { cells, ...rest }]) => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    const { error } = await getActions().dispatch(actionType, cells === undefined ? rest : { ...rest, cells: Uint32Array.from(cells) });
    if (error) throw new Error(error);
  }, [type, params]);
}

/** Run in the page: a picture's pixels, its first row at the top, as base64 (what a page hands over fastest). */
const PAGE_HELPERS = () => {
  window.__rgbaOf = rows => {
    let binary = '';
    for (let at = 0; at < rows.length; at += 0x8000) binary += String.fromCharCode(...rows.subarray(at, at + 0x8000));
    return btoa(binary);
  };
  /**
   * The part (x, y, width, height, in its own units) of an SVG, drawn `outWidth` × `outHeight` pixels large. The file
   * is asked for that part itself: a picture of the whole has a whole number of pixels, which is not its shape.
   */
  window.__svgPart = async (text, part, outWidth, outHeight) => {
    const file = new DOMParser().parseFromString(text, 'image/svg+xml');
    const root = file.documentElement;
    root.setAttribute('viewBox', `${part.x} ${part.y} ${part.width} ${part.height}`);
    root.setAttribute('preserveAspectRatio', 'none');
    root.setAttribute('width', outWidth);
    root.setAttribute('height', outHeight);
    const image = new Image();
    image.src = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(file)], { type: 'image/svg+xml' }));
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = outWidth;
    canvas.height = outHeight;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0);
    URL.revokeObjectURL(image.src);
    return window.__rgbaOf(context.getImageData(0, 0, outWidth, outHeight).data);
  };
};

/** The live pane's pixels beside the sidebar: what a figure of it shows. */
function paneOf(page) {
  return page.evaluate(async () => {
    const { redrawnViewerPixels } = await import('/tests/browser/helpers/settled-frame.mjs');
    const viewer = window._cellucidViewer;
    const pixels = await redrawnViewerPixels(viewer);
    const { viewportWidth: whole, viewportHeight: height, coveredLeft } = viewer.getPresentedViewState('live').renderState;
    if (!Number.isInteger(coveredLeft)) throw new Error(`The sidebar covers ${coveredLeft} pixels of the pane.`);
    const width = whole - coveredLeft;
    const rows = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      const from = (height - 1 - y) * whole;
      rows.set(pixels.subarray((from + coveredLeft) * 4, (from + whole) * 4), y * width * 4);
    }
    return { width, height, rgba: window.__rgbaOf(rows) };
  });
}

/** Open one group of the export's panel, which closes the others. */
async function openGroup(page, name) {
  const header = page.getByRole('button', { name: new RegExp(`^${name}\\b`) });
  if (await header.getAttribute('aria-expanded') !== 'true') await header.click();
  await expect(header).toHaveAttribute('aria-expanded', 'true');
}

/** The SVG that Export downloads with a point strategy. */
async function svgOf(page, strategy) {
  await openGroup(page, 'Download');
  await page.getByLabel('Vector point strategy').selectOption(strategy);
  const downloading = page.waitForEvent('download');
  await page.locator('#figure-export-btn').click();
  const text = await readFile(await (await downloading).path(), 'utf8');
  await expect(page.locator('#figure-export-btn')).toHaveText('Export');
  return text;
}

/** The export's preview, and the whole of an SVG placed as the preview places a figure: as large as fits, centered. */
function previewAnd(page, svg) {
  return page.evaluate(async text => {
    const canvas = document.querySelector('canvas.figure-export-preview');
    const { width, height } = canvas;
    const preview = window.__rgbaOf(canvas.getContext('2d').getImageData(0, 0, width, height).data);
    const [, figureWidth, figureHeight] = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(text).map(Number);
    const scale = Math.min(width / figureWidth, height / figureHeight);
    const shown = { width: width / scale, height: height / scale };
    const file = await window.__svgPart(text, { x: (figureWidth - shown.width) / 2, y: (figureHeight - shown.height) / 2, ...shown }, width, height);
    return { preview, file, width };
  }, svg);
}

const PURE = [...TYPES, { name: 'highlighted', color: '#66d9ff' }].map(({ name, color }) => ({
  name, rgb: [1, 3, 5].map(at => Number.parseInt(color.slice(at, at + 2), 16)),
}));
/**
 * The grays of the lower layers on the white paper. The one of the cells not read lies between the other and the paper,
 * so a dot's soft edge passes through it: a gray counts where the pixels beside it are the same gray.
 */
const GRAYS = Object.entries(cellLayerColors([1, 1, 1])).map(([name, rgb]) => ({ name, rgb: Array.from(rgb), within: true }));

/**
 * Which pure colors two pictures of one size, `width` pixels wide, show at the same pixels.
 *
 * @returns {{same: Record<string, number>, other: Record<string, number>}} pixels by the color both show, and by
 *   `left->right` where they show two
 */
function compareTops(left, right, width, pure = PURE) {
  const [a, b] = [left, right].map(rgba => Buffer.from(rgba, 'base64'));
  expect(a.length).toBe(b.length);
  const holds = (rgba, at, rgb) => rgb.every((value, channel) => rgba[at + channel] === value);
  const beside = [-4, 4, -4 * width, 4 * width];
  const typeAt = (rgba, at) => pure.find(({ rgb, within = false }) => holds(rgba, at, rgb)
    && (!within || beside.every(step => holds(rgba, at + step, rgb))))?.name;
  const same = Object.fromEntries(pure.map(({ name }) => [name, 0]));
  const other = {};
  for (let at = 0; at < a.length; at += 4) {
    const [one, two] = [typeAt(a, at), typeAt(b, at)];
    if (one === undefined || two === undefined) continue;
    if (one === two) same[one]++;
    else other[`${one}->${two}`] = (other[`${one}->${two}`] ?? 0) + 1;
  }
  return { same, other };
}

test('the names on a dark plot are written in the ink of its figure, whatever the page\'s theme', async ({ page }) => {
  await page.addInitScript(PAGE_HELPERS);
  await open(page);
  await dispatch(page, 'color.by', { field: { source: 'obs', key: 'cell_type' } });
  await page.evaluate(() => window._cellucidViewer.setShowCentroidLabels(true, 'live'));
  await page.locator('#figure-export-section > summary').click();
  await openGroup(page, 'Download');
  await page.getByLabel('Download format').selectOption('svg');
  // A figure is on white until it takes the viewer's background.
  await openGroup(page, 'Style');
  await page.locator('#figure-export-background').selectOption('viewer');
  const name = page.locator('#label-layer .centroid-label', { hasText: 'most' });
  for (const [background, dark] of [['black', true], ['white', false]]) {
    await dispatch(page, 'setting.set', { setting: 'background-select', value: background });
    const svg = await svgOf(page, 'full-vector');
    await expect(name).toBeVisible();
    const { figure, screen } = await page.evaluate(text => {
      const written = [...new DOMParser().parseFromString(text, 'image/svg+xml').querySelectorAll('text')]
        .find(node => node.textContent === 'most' && node.getAttribute('fill')?.startsWith('#')).getAttribute('fill');
      const probe = document.body.appendChild(document.createElement('i'));
      probe.style.color = written;
      const figure = getComputedStyle(probe).color;
      probe.remove();
      const label = [...document.querySelectorAll('#label-layer .centroid-label')].find(({ textContent }) => textContent === 'most');
      return { figure, screen: getComputedStyle(label).color };
    }, svg);
    expect(screen, `${background}: the name on the screen and in its figure`).toBe(figure);
    const [red] = screen.match(/\d+/g).map(Number);
    expect(red > 128, `${background}: ${screen}`).toBe(dark);
  }
});

test('the type on top is the one on top on the screen, in every vector SVG and in the export\'s preview', async ({ page }) => {
  test.setTimeout(300_000);
  const errors = [];
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
  page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
  await page.addInitScript(PAGE_HELPERS);
  await open(page);
  const field = { source: 'obs', key: 'cell_type' };
  await dispatch(page, 'color.by', { field });
  for (const { name, color } of TYPES) await dispatch(page, 'color.category', { field, category: name, color });
  // The flat round dots of the Light quality over a white paper, and every cell drawn: a dot is its type's own color.
  await dispatch(page, 'setting.set', { setting: 'background-select', value: 'white' });
  await dispatch(page, 'setting.set', { setting: 'hp-shader-quality', value: 'light' });
  await page.evaluate(() => {
    const viewer = window._cellucidViewer;
    viewer.setAdaptiveLOD(false);
    viewer.setShowOrbitAnchor(false);
    viewer.setShowCentroidLabels(false, 'live');
    viewer.setPointSize(16);
    // The highlight's own color, still, over cells in theirs.
    viewer.setHighlightTint(false);
  });
  await page.locator('#figure-export-section > summary').click();
  await openGroup(page, 'Labels and annotations');
  await page.locator('#figure-export-orientation').uncheck();
  await openGroup(page, 'Framing');
  await page.locator('#figure-export-preview-enabled').check();
  await openGroup(page, 'Download');
  await page.getByLabel('Download format').selectOption('svg');

  const smallOnTop = page.getByRole('switch', { name: 'Small groups on top' });
  const scenes = [
    { label: '2-D', dimension: 2, small: false },
    { label: '2-D, small groups on top', dimension: 2, small: true },
    { label: '3-D', dimension: 3, small: false },
    { label: '3-D, small groups on top', dimension: 3, small: true },
    { label: '3-D seen flat', dimension: 3, small: false, navigation: 'planar' },
    { label: '2-D, most cells not read', dimension: 2, small: false, partlyRead: true },
    { label: '3-D, most cells not read', dimension: 3, small: false, navigation: 'orbit', partlyRead: true },
  ];
  for (const { label, dimension, small, navigation = null, partlyRead = false } of scenes) {
    await dispatch(page, 'view.embedding.default', { view: 'View 1', dimension });
    if ((await smallOnTop.getAttribute('aria-checked')) !== String(small)) await smallOnTop.click();
    await expect(smallOnTop).toHaveAttribute('aria-checked', String(small));
    await dispatch(page, 'highlight.cells', { cells: partlyRead ? HIGHLIGHTED_PARTLY_READ : HIGHLIGHTED });
    await page.evaluate(([mode, layers]) => {
      const viewer = window._cellucidViewer;
      if (mode !== null) viewer.setNavigationMode(mode);
      viewer.setShowCentroidPoints(layers === null, 'live');
      viewer.setPointSize(layers === null ? 16 : 10);
      if (layers === null) return;
      const colors = viewer.getViewColors('live');
      layers.forEach((layer, cell) => { colors[cell * 4 + 3] = layer; });
      viewer.updateColors(colors);
    }, [navigation, partlyRead ? Array.from({ length: CELLS }, (_, cell) => LAYER_OF(cell)) : null]);
    const pure = partlyRead ? [...PURE, ...GRAYS] : PURE;
    // Of the two smallest types a cell or two is read, and may lie under others.
    const expected = pure.map(({ name }) => name).filter(name => !partlyRead || !['rare', 'few'].includes(name));
    if (partlyRead) {
      const readScale = await page.evaluate(async () => {
        const { figureReadScale } = await import('/assets/js/app/ui/modules/figure-export/utils/point-size.js');
        const viewer = window._cellucidViewer;
        const { renderState } = viewer.getPresentedViewState('live');
        return viewer.withBorrowedViewData('live', ({ positions, dimensionLevel, transparency, readProbes: probes }) => (
          figureReadScale({ positions, dimension: dimensionLevel, probes, transparency, renderState })));
      });
      expect.soft(readScale, `${label}: the cells read are drawn larger`).toBeGreaterThan(1.3);
    }

    // The pane is read once its cells are drawn in the order this scene gives them, which a view adopts a frame or more later.
    await waitForPageAtRest(page);
    const pane = await paneOf(page);
    // A figure's own point pass (Hybrid, as a PNG) sizes the rings and lays the layers in depth as the pane's does. Its
    // raster has pixels of its own size, so an edge between two cells may fall in the pixel beside: the insides count.
    const insides = pure.map(color => ({ ...color, within: true }));
    for (const strategy of ['full-vector', 'optimized-vector', ...(partlyRead ? ['hybrid'] : [])]) {
      const svg = await svgOf(page, strategy);
      const plot = await page.evaluate(([text, width, height]) => {
        const [x, y, w, h] = /<clipPath id="[^"]*"><rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/.exec(text).slice(1).map(Number);
        return window.__svgPart(text, { x, y, width: w, height: h }, width, height);
      }, [svg, pane.width, pane.height]);
      const { same, other } = compareTops(pane.rgba, plot, pane.width, strategy === 'hybrid' ? insides : pure);
      expect.soft(other, `${label}, ${strategy}: pixels where another type is on top than on the screen`).toEqual({});
      for (const type of expected) expect.soft(same[type], `${label}, ${strategy}: ${type} shows`).toBeGreaterThan(0);
      if (strategy !== 'full-vector') continue;
      // The preview holds every cell of so few, and is drawn again a moment after the view changes or it is shown.
      await openGroup(page, 'Framing');
      await expect.soft.poll(async () => {
        const { preview, file, width } = await previewAnd(page, svg);
        const { same: shown, other: another } = compareTops(file, preview, width, pure);
        // (A cell with no value is a dot too small there to have an inside.)
        return { other: another, missing: ['most', 'many', 'some', 'highlighted', ...(partlyRead ? ['unread'] : [])].filter(type => shown[type] === 0) };
      }, { message: `${label}: the preview's tops are the file's` }).toEqual({ other: {}, missing: [] });
    }
  }
  expect(errors).toEqual([]);
});
