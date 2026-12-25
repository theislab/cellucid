/**
 * A section of tissue as an engine draws it: the way up of its image, with a
 * scale bar as long on the screen as the cells it stands beside lie apart.
 *
 * Three cells of three colors: `origin` at (0, 0), `right` 1,000 units to its
 * right and `down` 600 units further down the image. The file says how long
 * a unit is as Space Ranger does (a spot's diameter is 65 µm), so the
 * distance between two drawn cells is known in micrometers, and the bar is
 * held to it at two zooms. Where the view is tilted one length is right at
 * one depth only, and the bar goes. The cells open as wide as the file says
 * its spots are, and the one it marks outside the tissue goes at the press of
 * the notice that offers it.
 *
 * The second walk is of a section whose file keeps its image: each cell lies
 * in the middle of the mark the image has at its place, on the screen, turned
 * over, and in a figure of either format, also one asked in the moment the
 * section is turned or the browser resets the graphics under it, and a panel
 * added to the figure page then; a cell that lacks a gene is gray against the
 * image, on the screen and in the figure alike; and the person fades the image
 * away. It is walked of an image placed by its scale, and of one that begins
 * beside the cells and whose pixels are not square.
 *
 * The third walk is of a file of two sections: from the Tissue block to the
 * form that lays them side by side, and what the form reads once it has.
 *
 * The fourth walk opens the folder Space Ranger writes, as it is on disk: the
 * spots stand on the marks its picture has at their places. The fifth opens a
 * Visium HD slide, twice: each resolution is asked for and opens by its name.
 * The sixth opens the folder a Xenium instrument writes: its cells lie as far apart as their
 * table says in micrometers, and the photograph that is not shown is named.
 * The seventh opens SpatialData stores: which of several tables opens is
 * asked, and what of the images is shown and what is not is said.
 */
import { readFileSync } from 'node:fs';
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';

import { expect, test } from './helpers/test.mjs';

import { serveSyntheticCatalog } from './helpers/anndata-zarr-zip.mjs';
import { appUrl } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { waitForDatasetReady, waitForPageAtRest, whenActionsDone } from './helpers/dataset-ready.mjs';
import { openCollapsedPanels } from './helpers/panels.mjs';
import { decodePng } from './helpers/png-pixels.mjs';
import { chooseFiles } from './helpers/file-input.mjs';
import { removeUnpacked, unpackedCorpus } from './helpers/formats-corpus.mjs';
import { WITHOUT_NOTICES } from './helpers/what-pages-said.mjs';
import { pngOf } from '../helpers/png-image.mjs';

const DATASET = 'tissue-section';
const ROOT = appUrl('/tests/browser/fixtures/generated-tissue-section/');
const FIELD = { source: 'obs', key: 'corner' };
const COLORS = { origin: '#ff0000', right: '#00ff00', down: '#0000ff' };
const PLACES = [[0, 0], [1000, 0], [0, 600]];
const MICROMETERS_A_UNIT = 0.5;
/** The width of a spot, 65 µm, in units. */
const SPOT = 65 / MICROMETERS_A_UNIT;
/**
 * An image of the section, a pixel every four units: dark, with a square of 20 by 20 pixels around the place of each cell
 * in a color of its own.
 */
const IMAGE = { width: 360, height: 220, perUnit: 0.25, background: [60, 60, 60], places: [[200, 120], [1200, 120], [200, 720]] };
const MARKS = { origin: '#ffff00', right: '#ff00ff', down: '#00ffff' };
/** Two sections of two cells each, both kept from the same origin. */
const SECTIONS = { ids: ['one', 'two'], codes: Int8Array.of(0, 0, 1, 1), places: [[0, 0], [100, 50], [0, 0], [80, 50]] };

function dispatch(page, type, params) {
  return page.evaluate(async ([actionType, actionParams]) => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    return (await getActions().dispatch(actionType, actionParams)).outcome;
  }, [type, params]);
}

/**
 * What an action answers that is asked as the section begins to turn (`y`: the way its y grows): its coordinates are let go
 * of, and no cell has moved. With `reset`, the browser also takes the graphics away then, and gives them back.
 */
async function askedWhileTurning(page, y, { type, params, reset = false }) {
  return page.evaluate(async ([way, lost, action, given]) => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    const canvas = document.querySelector('#glcanvas');
    const graphics = window._cellucidViewer.getGLContext().getExtension('WEBGL_lose_context');
    const said = name => new Promise(resolve => canvas.addEventListener(name, resolve, { once: true }));
    const manager = window._cellucidState.dimensionManager;
    const { rereadArrays } = manager;
    const { promise: asked, resolve: ask } = Promise.withResolvers();
    manager.rereadArrays = function letGo(...keys) {
      manager.rereadArrays = rereadArrays;
      const reread = rereadArrays.apply(this, keys);
      ask({ answer: getActions().dispatch(action, given), gone: said('webglcontextlost') });
      if (lost) graphics.loseContext();
      return reread;
    };
    const select = document.querySelector('#tissue-y');
    select.value = way;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    const { answer, gone } = await asked;
    if (lost) {
      await gone;
      // The browser gives back a context whose page asked for it (`preventDefault`): in the task after every listener has run.
      await new Promise(resolve => setTimeout(resolve));
      graphics.restoreContext();
    }
    return (await answer).outcome;
  }, [y, reset, type, params]);
}

/** An SVG as the browser shows it, a PNG. */
async function svgShown(page, svg) {
  const beside = await page.context().newPage();
  await beside.setContent(`<body style="margin: 0">${svg}</body>`);
  const shown = await beside.locator('svg').first().screenshot(WITHOUT_NOTICES);
  await beside.close();
  return shown;
}

/** The picture of the figure page's only panel. */
const panelShown = async page => svgShown(page, await page.evaluate(async () => {
  const { getStateDomains } = await import('/assets/js/app/actions/index.js');
  const { rows: [{ panels: [{ picture }] }] } = await getStateDomains().owner('figure').capture();
  return new TextDecoder().decode(picture.svg);
}));

/** Red, green and blue of `#rrggbb`. */
const rgbOf = color => [1, 3, 5].map(at => Number.parseInt(color.slice(at, at + 2), 16));

/** The middle of the pixels of each of `colors` (`within` a channel's levels) in a PNG, from the column `open` on, in units of `scale` pixels. */
function middlesOf(png, colors, { open = 0, scale = 1, within = 32 } = {}) {
  const { width, channels, pixels } = decodePng(png);
  return Object.fromEntries(Object.entries(colors).map(([name, color]) => {
    const wanted = rgbOf(color);
    const sum = [0, 0, 0];
    for (let at = 0; at < pixels.length; at += channels) {
      if ((at / channels) % width < open || !wanted.every((value, channel) => Math.abs(pixels[at + channel] - value) < within)) continue;
      sum[0] += (at / channels) % width;
      sum[1] += Math.floor(at / channels / width);
      sum[2]++;
    }
    return [name, { x: (sum[0] / sum[2] + 0.5) / scale, y: (sum[1] / sum[2] + 0.5) / scale, pixels: sum[2] }];
  }));
}

/**
 * The middle of the pixels of each of `colors` in the plot, in CSS pixels. The canvas runs under the sidebar, whose
 * legend has a swatch of each color: only the plot beside it is looked at.
 */
async function middlesInPlot(page, colors, within) {
  await waitForPageAtRest(page);
  const png = await page.locator('#glcanvas').screenshot(WITHOUT_NOTICES);
  const box = await page.locator('#glcanvas').boundingBox();
  const sidebar = await page.locator('#sidebar').boundingBox();
  const scale = decodePng(png).width / box.width;
  return middlesOf(png, colors, { open: Math.ceil((sidebar.x + sidebar.width - box.x) * scale), scale, within });
}

/** Where each cell is drawn, by its category; the bar's line and text as laid out. */
async function drawn(page) {
  const cells = await middlesInPlot(page, COLORS);
  const bar = page.locator('.scale-bar');
  const line = await bar.locator('.scale-bar-line').boundingBox();
  const [, value, unit] = (await bar.innerText()).match(/^(\d+) (nm|µm|mm)$/);
  return { cells, length: line.width, micrometers: Number(value) * { nm: 1e-3, 'µm': 1, mm: 1e3 }[unit] };
}

/** The pixels of `IMAGE`, red, green and blue. */
function markedImage() {
  const { width, height, perUnit, background, places } = IMAGE;
  const pixels = new Uint8Array(width * height * 3).map((_, index) => background[index % 3]);
  for (const [index, color] of Object.values(MARKS).map(rgbOf).entries()) {
    const [column, row] = places[index].map(at => at * perUnit);
    for (let y = row - 10; y < row + 10; y++) {
      for (let x = column - 10; x < column + 10; x++) pixels.set(color, (y * width + x) * 3);
    }
  }
  return pixels;
}

/** Each cell in the middle of its mark, to `within` pixels: both are symmetric about the cell's place. */
function expectOnMarks(cells, marks, within, where) {
  for (const name of Object.keys(COLORS)) {
    expect(cells[name].pixels, `${where}: the cell ${name} is drawn`).toBeGreaterThan(20);
    expect(marks[name].pixels, `${where}: the image's mark of ${name} is around it`).toBeGreaterThan(cells[name].pixels / 2);
    expect(Math.hypot(cells[name].x - marks[name].x, cells[name].y - marks[name].y), `${where}: ${name}`).toBeLessThanOrEqual(within);
  }
}

/** The middles of the cells and of the image's marks in the plot, from the same frame. */
async function cellsAndMarks(page) {
  const all = await middlesInPlot(page, { ...COLORS, ...Object.fromEntries(Object.entries(MARKS).map(([name, color]) => [`mark ${name}`, color])) });
  return [all, Object.fromEntries(Object.keys(MARKS).map(name => [name, all[`mark ${name}`]]))];
}

/** The section, opened, its cells in their colors: flat discs, no lighting or fog, so a cell's pixels are its color. */
async function openSection(page, { places, uns = {}, obs = {}, genes = [], X = null }) {
  await serveSyntheticCatalog(page, ROOT, {
    id: DATASET,
    name: 'Section fixture',
    cells: places.length,
    genes,
    X,
    obs: { corner: { categories: Object.keys(COLORS), codes: Int8Array.of(0, 1, 2) }, ...obs },
    obsm: { spatial: { data: Float32Array.from(places.flat()), columns: 2 } },
    uns: { spatial: { section: { scalefactors: { spot_diameter_fullres: SPOT, fiducial_diameter_fullres: 105 / MICROMETERS_A_UNIT, ...uns.scalefactors }, ...uns.images } } },
  });
  await page.goto(`/?sampleCatalog=${encodeURIComponent(ROOT)}&dataset=${DATASET}`, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await waitForDatasetReady(page, places.length);
  await dispatch(page, 'color.by', { field: FIELD });
  for (const [category, color] of Object.entries(COLORS)) await dispatch(page, 'color.category', { field: FIELD, category, color });
  await dispatch(page, 'setting.set', { setting: 'hp-shader-quality', value: 'ultralight' });
}

test('a section stands as its image does, its scale bar as long as the cells it measures lie apart', async ({ page }) => {
  await openSection(page, { places: PLACES, obs: { in_tissue: Float32Array.of(1, 1, 0) } });

  // A disc's area in pixels tells its width, to a pixel at each edge and the slider's step (3%).
  const { origin, right } = await middlesInPlot(page, COLORS);
  const spot = (right.x - origin.x) * SPOT / 1000;
  const ratio = await page.evaluate(() => devicePixelRatio);
  expect(Math.abs(2 * Math.sqrt(right.pixels / Math.PI) / ratio - spot), `a spot ${spot} px wide`).toBeLessThanOrEqual(2 + 0.03 * spot);
  await dispatch(page, 'setting.set', { setting: 'point-size', value: 60 });

  const bar = page.locator('.scale-bar');
  await expect(bar).toBeVisible();
  const lengths = [];
  for (const zoomed of [false, true]) {
    if (zoomed) {
      const before = await bar.innerText();
      await page.mouse.move(800, 400);
      // One turn zooms by a tenth or so: another length fits after a few, before the cells leave the plot.
      for (let turns = 0; turns < 4 && await bar.innerText() === before; turns++) {
        const camera = () => page.evaluate(() => JSON.stringify(window._cellucidViewer.getCameraState()));
        const stood = await camera();
        await page.mouse.wheel(0, -600);
        await expect.poll(camera).not.toBe(stood);
        await waitForPageAtRest(page);
      }
      await expect(bar).not.toHaveText(before);
    }
    const { cells, length, micrometers } = await drawn(page);
    for (const [name, { pixels }] of Object.entries(cells)) expect(pixels, `${name} is drawn`).toBeGreaterThan(20);
    const across = cells.right.x - cells.origin.x;
    const down = cells.down.y - cells.origin.y;
    expect(across, 'the cell to the right in the image is to the right').toBeGreaterThan(100);
    expect(down, 'the cell further down the image is lower on the screen').toBeGreaterThan(60);
    // The middle of a disc's pixels is its place to within half a pixel at each end.
    expect(Math.abs(across / (1000 * MICROMETERS_A_UNIT) * micrometers - length), `${micrometers} µm across`).toBeLessThanOrEqual(1);
    expect(Math.abs(down / (600 * MICROMETERS_A_UNIT) * micrometers - length), `${micrometers} µm down`).toBeLessThanOrEqual(1);
    lengths.push(micrometers);
  }
  expect(lengths[1], 'closer, a shorter length').toBeLessThan(lengths[0]);

  // Nothing at the window's foot covers it.
  const box = await bar.boundingBox();
  const foot = await page.locator('.agent-dock').boundingBox();
  if (foot !== null) expect(box.y + box.height).toBeLessThanOrEqual(foot.y);

  // Tilted by hand, one length is no longer right everywhere.
  await dispatch(page, 'camera.navigation.set', { view: 'View 1', mode: 'orbit' });
  await page.mouse.move(800, 400);
  await page.mouse.down();
  await page.mouse.move(860, 460, { steps: 4 });
  await page.mouse.up();
  await expect(bar).toBeHidden();

  await expect(page.getByText('1 spot lies outside the tissue.')).toBeVisible();
  await page.getByRole('button', { name: 'Hide them', exact: true }).click();
  await expect(page.locator('#filter-count')).toHaveText('Showing 2 of 3 cells');
  await expect(page.getByText('1 spot lies outside the tissue.')).toBeHidden();
});

/** How the image is laid on the cells: by its scale, or by the pixels a unit along x and along y and the place of its corner. */
const LAID = {
  'by its scale': { places: IMAGE.places, scalefactors: { tissue_hires_scalef: IMAGE.perUnit } },
  'by where it begins and pixels that are not square': {
    places: IMAGE.places.map(([x, y]) => [x + 3000, y * 1.5 - 700]),
    scalefactors: { tissue_hires_placement: [IMAGE.perUnit, IMAGE.perUnit / 1.5, 3000, -700] },
  },
};
for (const [how, { places, scalefactors }] of Object.entries(LAID)) test(`a section's image, laid ${how}, lies under its cells: on the screen, turned over, and in a figure of either format`, async ({ page }) => {
  const { width, height } = IMAGE;
  await openSection(page, {
    places, genes: ['ABSENT'], X: Float32Array.of(0, 0, 5),
    uns: { scalefactors, images: { images: { hires: { data: markedImage(), shape: [height, width, 3] } } } },
  });
  await dispatch(page, 'setting.set', { setting: 'point-size', value: 55 });
  await openCollapsedPanels(page);
  const slider = page.getByRole('slider', { name: 'Image', exact: true });
  await expect(slider).toBeVisible();

  const inPlot = () => cellsAndMarks(page);
  const [upright, marks] = await inPlot();
  expectOnMarks(upright, marks, 1, 'as the image stands');
  expect(upright.down.y).toBeGreaterThan(upright.origin.y);

  const y = page.locator('#tissue-y');
  await y.selectOption('up');
  await expect.poll(async () => (await inPlot())[0].down.y - (await inPlot())[0].origin.y).toBeLessThan(0);
  const [turned, turnedMarks] = await inPlot();
  expectOnMarks(turned, turnedMarks, 1, 'turned over');

  // A figure draws both again at its own size; one asked as the section is turned is of the section after it.
  await dispatch(page, 'figure-export.set', { include_axes: false, include_legend: false, download: 'svg', width: 150 });
  for (const [way, reset] of [['down', false], ['up', true]]) {
    const { png } = await askedWhileTurning(page, way, { type: 'view.picture', params: { source: 'export', width: 2000, height: 2000 }, reset });
    const figure = Buffer.from(png, 'base64');
    const cells = middlesOf(figure, COLORS);
    expectOnMarks(cells, middlesOf(figure, MARKS), 1, `in a figure asked as y is turned ${way}`);
    expect(Math.sign(cells.down.y - cells.origin.y), `the figure's cells once y grows ${way}`).toBe(way === 'down' ? 1 : -1);
  }
  // So is a panel added to the figure page then, and it stays so: drawn again at another size once the section is turned back.
  await y.selectOption('down');
  await whenActionsDone(page);
  await askedWhileTurning(page, 'up', { type: 'figure.panel.add', params: { panel: 'turned' } });
  for (const [when, change] of [
    ['asked as the section is turned', async () => {}],
    ['drawn again once it is turned back', async () => {
      await y.selectOption('down');
      await dispatch(page, 'figure.page.set', { width: 120 });
    }],
  ]) {
    await change();
    const panel = await panelShown(page);
    const cells = middlesOf(panel, COLORS);
    expectOnMarks(cells, middlesOf(panel, MARKS), 1, `on a page's panel ${when}`);
    expect(cells.down.y - cells.origin.y, `the panel's cells, ${when}`).toBeLessThan(0);
  }
  await page.getByRole('button', { name: 'Close the figure page' }).click();
  await y.selectOption('down');
  const { png } = await dispatch(page, 'view.picture', { source: 'export', width: 2000, height: 2000 });
  const picture = Buffer.from(png, 'base64');
  expectOnMarks(middlesOf(picture, COLORS), middlesOf(picture, MARKS), 1, 'in a PNG');
  const downloading = page.waitForEvent('download');
  await dispatch(page, 'figure.export', {});
  const svg = readFileSync(await (await downloading).path(), 'utf8');
  const shown = await svgShown(page, svg);
  expectOnMarks(middlesOf(shown, COLORS), middlesOf(shown, MARKS), 1, 'in an SVG');

  // Two cells lack the gene. Their gray is made from the image they lie on (its marks: yellow, magenta and cyan, in the
  // median white), not from the black around it, where it would be nearly black; a figure draws the same.
  await dispatch(page, 'setting.set', { setting: 'background-select', value: 'black' });
  const absent = { source: 'var', key: 'ABSENT' };
  await dispatch(page, 'color.by', { field: absent });
  await dispatch(page, 'color.continuous.zero-gray', { field: absent, enabled: true });
  const gray = { zeros: '#e2e2e2' };
  const inFigure = await dispatch(page, 'view.picture', { source: 'export', width: 2000, height: 2000 });
  // Of the two discs all but their edges, which are mixed with the image.
  const discs = ({ origin, right }) => 0.7 * (origin.pixels + right.pixels);
  expect((await middlesInPlot(page, gray, 3)).zeros.pixels, 'gray against the image, on the screen').toBeGreaterThan(discs(upright));
  expect(middlesOf(Buffer.from(inFigure.png, 'base64'), gray, { within: 3 }).zeros.pixels, 'and in the figure').toBeGreaterThan(discs(middlesOf(picture, COLORS)));
  await dispatch(page, 'color.by', { field: FIELD });
  await dispatch(page, 'setting.set', { setting: 'background-select', value: 'grid' });

  await slider.fill('0');
  await expect.poll(() => page.evaluate(() => window._cellucidState.getTissueSettings().image)).toBe(0);
  const [alone, gone] = await inPlot();
  for (const name of Object.keys(COLORS)) {
    expect(alone[name].pixels).toBeGreaterThan(20);
    expect(gone[name].pixels, 'the image is hidden').toBe(0);
  }
});

test('sections kept on top of each other are laid side by side from the Tissue block, and laid again from the same places in the order the legend lists', async ({ page }) => {
  await serveSyntheticCatalog(page, ROOT, {
    id: DATASET,
    name: 'Sections fixture',
    cells: SECTIONS.places.length,
    obs: { slice: { categories: SECTIONS.ids, codes: SECTIONS.codes } },
    obsm: { spatial: { data: Float32Array.from(SECTIONS.places.flat()), columns: 2 } },
  });
  await page.goto(`/?sampleCatalog=${encodeURIComponent(ROOT)}&dataset=${DATASET}`, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await waitForDatasetReady(page, SECTIONS.places.length);
  await openCollapsedPanels(page);

  // What is no length is refused on its box, which keeps it until it is typed in again.
  const unit = page.locator('#tissue-micrometers');
  for (const typed of ['none', '0']) {
    await unit.fill(typed);
    await unit.press('Tab');
    await expect(unit, typed).toHaveAttribute('aria-invalid', 'true');
    await expect(unit).toHaveValue(typed);
  }
  await unit.fill('0,5');
  await unit.press('Tab');
  await expect(unit).toHaveValue('0.5');
  await expect(unit).not.toHaveAttribute('aria-invalid');

  await page.getByRole('button', { name: 'Sections in a grid…', exact: true }).click();
  const form = page.locator('.compute-family').filter({ has: page.getByLabel('Section', { exact: true }) });
  await expect(form.getByLabel('Coordinates', { exact: true }).locator('option:checked')).toHaveText('Automatic: spatial');
  await expect(form.getByText('Needs a section', { exact: true })).toBeVisible();
  await form.getByLabel('Section', { exact: true }).selectOption('slice');
  await form.locator('.compute-run').click();

  await expect(page.locator('#view-representation-select')).toHaveValue('spatial_sections');
  // The view shows the result now; what is laid again is still the file's.
  await expect(form.getByLabel('Coordinates', { exact: true }).locator('option:checked')).toHaveText('Automatic: spatial');
  await expect(form.locator('.compute-status')).toContainText('computed already');

  // Listed in another order in the legend, the grid is another: Run lays it so, and the result says it.
  await dispatch(page, 'color.by', { field: { source: 'obs', key: 'slice' } });
  await page.locator('#legend').getByLabel('Order', { exact: true }).selectOption('choose');
  const dialog = page.locator('#order-categories-dialog');
  await dialog.getByRole('button', { name: 'As text' }).click();
  await dialog.getByRole('textbox').fill('two');
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect(form.locator('.compute-status')).not.toContainText('computed already');
  // The form holds nothing of the order: the legend is where it is set.
  await expect(form.getByText('Order of the sections')).toBeHidden();
  await form.locator('.compute-run').click();
  await expect(form.locator('.compute-status')).toContainText('computed already');
  await page.locator('#analysis-header-computed').click();
  const result = page.locator('.compute-result', { hasText: 'spatial_sections' });
  await result.getByRole('button', { name: /^obsm\/spatial_sections/ }).click();
  await expect(result.locator('.compute-result-details')).toContainText(/Order of the sections\s*two, then the others as the dataset stores them/);
});

const unpackedFolders = [];
test.afterAll(() => removeUnpacked(unpackedFolders));

test('the folder Space Ranger writes opens with its spots on the picture of the slide', async ({ page }) => {
  const outs = await unpackedCorpus('tenx', 'tenx', 'space-ranger-outs', unpackedFolders);
  const { width, height, perUnit, places } = IMAGE;
  // Three of the matrix's spots are on the slide, each a cluster of its own; the others have no place on it.
  const listed = readFileSync(path.join(outs, 'spatial', 'tissue_positions.csv'), 'utf8').trim().split('\n').slice(1).map(line => line.split(','));
  const barcodes = listed.filter(([, inTissue]) => inTissue === '1').slice(0, places.length).map(([barcode]) => barcode);
  const spots = barcodes.map((barcode, index) => `${barcode},1,${index},${index},${places[index][1]},${places[index][0]}`);
  await writeFile(path.join(outs, 'spatial', 'tissue_positions.csv'), ['barcode,in_tissue,array_row,array_col,pxl_row_in_fullres,pxl_col_in_fullres', ...spots, ''].join('\n'));
  await writeFile(path.join(outs, 'spatial', 'scalefactors_json.json'), JSON.stringify({ tissue_hires_scalef: perUnit, spot_diameter_fullres: SPOT }));
  await writeFile(path.join(outs, 'spatial', 'tissue_hires_image.png'), pngOf(markedImage(), { width, height }));
  const clusters = path.join(outs, 'analysis', 'clustering', 'graphclust');
  await mkdir(clusters, { recursive: true });
  await writeFile(path.join(clusters, 'clusters.csv'), ['Barcode,Cluster', ...barcodes.map((barcode, index) => `${barcode},${index + 1}`), ''].join('\n'));

  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await chooseFiles(page.locator('#user-data-folder-input'), outs);
  await expect(page.locator('#dataset-name')).toHaveText('space-ranger-outs');
  await waitForDatasetReady(page, 40);
  const field = { source: 'obs', key: 'graphclust' };
  await dispatch(page, 'color.by', { field });
  for (const [index, color] of Object.values(COLORS).entries()) await dispatch(page, 'color.category', { field, category: String(index + 1), color });
  await dispatch(page, 'setting.set', { setting: 'hp-shader-quality', value: 'ultralight' });
  await dispatch(page, 'setting.set', { setting: 'point-size', value: 55 });
  await openCollapsedPanels(page);
  await expect(page.getByRole('slider', { name: 'Image', exact: true })).toBeVisible();
  await expect.poll(async () => (await cellsAndMarks(page))[1].down.pixels, 'the picture is drawn').toBeGreaterThan(20);
  expectOnMarks(...await cellsAndMarks(page), 1, 'from the folder');
});

test('a Visium HD slide asks at which resolution it opens, each with its picture and scale bar', async ({ page }) => {
  const outs = await mkdtemp(path.join(tmpdir(), 'cellucid-visium-hd-'));
  unpackedFolders.push(outs);
  for (const [name, inside] of [['visium-hd-bins-outs', 'binned_outputs/square_008um'], ['visium-hd-cells-outs', 'segmented_outputs']]) {
    await cp(await unpackedCorpus('tenx', 'tenx', name, unpackedFolders), path.join(outs, inside), { recursive: true });
  }
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  const choices = page.locator('.opening-overlay').getByRole('button');
  const open = async choice => {
    await chooseFiles(page.locator('#user-data-folder-input'), outs);
    await expect(choices).toHaveText(['8 µm bins', 'segmented cells', 'Cancel']);
    await choices.filter({ hasText: choice }).click();
    await expect(page.locator('#dataset-name')).toHaveText(`${path.basename(outs)} ${choice}`);
  };
  await open('8 µm bins');
  await waitForDatasetReady(page, 41);
  await dispatch(page, 'color.by', { field: { source: 'obs', key: 'array_row' } });
  await expect(page.locator('.scale-bar')).toHaveText(/[µm]m/);
  await open('segmented cells');
  await waitForDatasetReady(page, 36);
  await openCollapsedPanels(page);
  await expect(page.getByRole('slider', { name: 'Image', exact: true })).toBeVisible();
  await expect(page.locator('.scale-bar')).toHaveText(/[µm]m/);
});

test('the folder a Xenium instrument writes opens with its cells as far apart as they are in the tissue', async ({ page }) => {
  const region = await unpackedCorpus('tenx', 'tenx', 'xenium-later-outs', unpackedFolders);
  // Three of its cells are placed, each of a kind of its own; the others are not in the table.
  const table = path.join(region, 'cells.csv.gz');
  const names = gunzipSync(readFileSync(table)).toString().trim().split('\n').slice(1, 1 + PLACES.length).map(line => line.split(',')[0]);
  const rows = Object.keys(COLORS).map((corner, index) => [names[index], ...PLACES[index], corner].join(','));
  await writeFile(table, gzipSync(['cell_id,x_centroid,y_centroid,corner', ...rows, ''].join('\n')));
  // The analysis would be shown in the place of the tissue.
  await rm(path.join(region, 'analysis'), { recursive: true });

  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await chooseFiles(page.locator('#user-data-folder-input'), region);
  await expect(page.locator('#dataset-name')).toHaveText('xenium-later-outs');
  await waitForDatasetReady(page, 32);
  await dispatch(page, 'color.by', { field: FIELD });
  for (const [category, color] of Object.entries(COLORS)) await dispatch(page, 'color.category', { field: FIELD, category, color });
  await dispatch(page, 'setting.set', { setting: 'hp-shader-quality', value: 'ultralight' });
  await dispatch(page, 'setting.set', { setting: 'point-size', value: 55 });
  const { cells, length, micrometers } = await drawn(page);
  for (const [name, { pixels }] of Object.entries(cells)) expect(pixels, `${name} is drawn`).toBeGreaterThan(20);
  expect(Math.abs((cells.right.x - cells.origin.x) / 1000 * micrometers - length), 'across').toBeLessThanOrEqual(1);
  expect(Math.abs((cells.down.y - cells.origin.y) / 600 * micrometers - length), 'down the slide').toBeLessThanOrEqual(1);

  await page.locator('#dataset-left-out-info-btn').click();
  await expect(page.locator('#dataset-left-out-notes')).toBeVisible();
  await expect(page.locator('#dataset-left-out-notes > li')).toHaveText([/morphology_focus\/ch0000_dapi\.ome\.tif/]);
  await page.keyboard.press('Escape');
  await expect(page.locator('#dataset-left-out-notes')).toBeHidden();

  // A folder with the table as Parquet alone, packed with Zstandard, has its cells' columns and places too.
  await chooseFiles(page.locator('#user-data-folder-input'), await unpackedCorpus('tenx', 'tenx', 'xenium-parquet-outs', unpackedFolders));
  await expect(page.locator('#dataset-name')).toHaveText('xenium-parquet-outs');
  await waitForDatasetReady(page, 32);
  await dispatch(page, 'color.by', { field: { source: 'obs', key: 'segmentation_method' } });
  await expect(page.locator('#legend')).toContainText('Segmented by interior stain (18S)');
  await expect(page.locator('.scale-bar')).toHaveText(/^\s*\d+ µm\s*|^\s*\d+ mm\s*/);
});

test('a SpatialData store asks which of its tables opens, lays the finest image under the cells, and names what it does not show', async ({ page }) => {
  const stored = name => unpackedCorpus('spatialdata', 'spatialdata-0.9.1', name, unpackedFolders);
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await openCollapsedPanels(page);
  const slider = page.getByRole('slider', { name: 'Image', exact: true });

  // The slide of a Visium HD run: a table for each size of bin.
  const slide = await stored('bins.zarr.zip');
  await chooseFiles(page.locator('#user-data-file-input'), slide);
  const choices = page.locator('.opening-overlay').getByRole('button');
  await expect(choices).toHaveText(['square_008um', 'square_016um', 'Cancel']);
  await choices.filter({ hasText: 'square_016um' }).click();
  await expect(page.locator('#dataset-name')).toHaveText('bins square_016um');
  await waitForDatasetReady(page, 9);
  await expect(slider).toBeVisible();
  await expect(page.locator('.scale-bar')).toHaveText(/[µm]m/);

  // Cells of a microscope, a folder of one table: no question, and what is left out is said.
  await chooseFiles(page.locator('#user-data-folder-input'), await stored('cells.zarr'));
  await expect(page.locator('#dataset-name')).toHaveText('cells');
  await waitForDatasetReady(page, 31);
  await expect(slider).toBeVisible();
  await page.locator('#dataset-left-out-info-btn').click();
  await expect(page.locator('#dataset-left-out-notes > li')).toHaveText([/^Not shown under cells: .*turned/, /^Under cells its finest image is shown/]);
});
