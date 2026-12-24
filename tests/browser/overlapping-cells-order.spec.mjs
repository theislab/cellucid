/**
 * Of cells that lie over each other their priority decides which is seen, not
 * their rows in the file: two samples of equal size on the same places, one
 * stored after the other, are each seen on about half of them, on a flat map
 * and in 3-D, whichever is stored last. And one file is one picture: with
 * culling and levels of detail on and off again, after a filter is taken off,
 * in a kept view, in a figure; the cell a click names is the one that shows.
 * Small groups and highlighted cells above it are `small-groups-on-top.spec.mjs`'s
 * and `figure-vector-screen-parity.spec.mjs`'s.
 */

import { expect, test } from './helpers/test.mjs';
import { serveSyntheticCatalog } from './helpers/anndata-zarr-zip.mjs';
import { appUrl } from './helpers/origins.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { waitForDatasetReady } from './helpers/dataset-ready.mjs';
import { decodePng } from './helpers/png-pixels.mjs';

const PLACES = 1_200;
const CELLS = 2 * PLACES;
const COLORS = { first: '#ff0000', second: '#0000ff' };
/** The places both samples cover, in 3-D within a ball and on the flat map within a disc: `[x, y, z]` each. */
const PLACE_OF = (() => {
  let state = 20_261;
  const random = () => (state = (state * 48_271) % 2_147_483_647) / 2_147_483_647;
  return Array.from({ length: PLACES }, () => {
    for (;;) {
      const place = [random() * 2 - 1, random() * 2 - 1, random() * 2 - 1];
      if (Math.hypot(...place) <= 1) return place;
    }
  });
})();
/** Half of the places, within five standard errors of a fair coin at each. */
const HALF = { low: 0.5 - 2.5 / Math.sqrt(PLACES), high: 0.5 + 2.5 / Math.sqrt(PLACES) };

function dispatch(page, type, params = {}) {
  return page.evaluate(async ([actionType, actionParams]) => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    const { outcome, error } = await getActions().dispatch(actionType, actionParams);
    if (error) throw new Error(error);
    return outcome;
  }, [type, params]);
}

/** The share of the second sample among the pixels of one sample's own color. */
function shareOfSecond({ pixels, channels }) {
  let first = 0;
  let second = 0;
  for (let at = 0; at < pixels.length; at += channels) {
    const [r, g, b] = [pixels[at], pixels[at + 1], pixels[at + 2]];
    if (r === 255 && g === 0 && b === 0) first++;
    else if (r === 0 && g === 0 && b === 255) second++;
  }
  expect(first + second, 'pixels that show a sample').toBeGreaterThan(5_000);
  return second / (first + second);
}

function expectHalves(share, label) {
  expect.soft(share, `${label}: the share of the sample stored last`).toBeGreaterThan(HALF.low);
  expect.soft(share, `${label}: the share of the sample stored last`).toBeLessThan(HALF.high);
}

/** Run in the page: what a scene looks like, and how two looks differ. */
const PAGE_HELPERS = () => {
  const own = (pixels, at) => (pixels[at + 1] !== 0 ? 0
    : pixels[at] === 255 && pixels[at + 2] === 0 ? 1
      : pixels[at] === 0 && pixels[at + 2] === 255 ? 2 : 0);
  /** The scene as it is drawn once nothing is still landing. */
  window.__look = async () => {
    // The whole address: WebKit takes a script added before the page to have an address of its own.
    const { redrawnViewerPixels } = await import(`${location.origin}/tests/browser/helpers/settled-frame.mjs`);
    const viewer = window._cellucidViewer;
    while (!viewer.isPresentedGeometrySettled()) await new Promise(resolve => requestAnimationFrame(resolve));
    return redrawnViewerPixels(viewer);
  };
  window.__shares = pixels => {
    const counts = [0, 0, 0];
    for (let at = 0; at < pixels.length; at += 4) counts[own(pixels, at)]++;
    return { shown: counts[1] + counts[2], share: counts[2] / (counts[1] + counts[2]) };
  };
  /** Pixels of one sample's own color in one picture and of the other's in the other. */
  window.__changedHands = (left, right) => {
    let changed = 0;
    for (let at = 0; at < left.length; at += 4) {
      const [one, two] = [own(left, at), own(right, at)];
      if (one !== 0 && two !== 0 && one !== two) changed++;
    }
    return changed;
  };
};

for (const { label, reversed } of [
  { label: 'as the file stores them', reversed: false },
  { label: 'with the file\'s rows the other way round', reversed: true },
]) {
  test(`two samples on the same places each show on half of them, ${label}`, async ({ page }) => {
    test.setTimeout(300_000);
    const errors = [];
    page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
    page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
    await page.addInitScript(PAGE_HELPERS);
    const root = appUrl(`/tests/browser/fixtures/generated-overlapping-cells-${reversed ? 'reversed' : 'stored'}/`);
    const rowOf = cell => (reversed ? CELLS - 1 - cell : cell);
    const sampleOf = cell => (rowOf(cell) < PLACES ? 'first' : 'second');
    const coordinates = columns => ({
      data: Float32Array.from({ length: CELLS * columns }, (_, at) => PLACE_OF[rowOf(Math.floor(at / columns)) % PLACES][at % columns]),
      columns,
    });
    await serveSyntheticCatalog(page, root, {
      id: 'overlapping-cells',
      name: 'Overlapping cells fixture',
      cells: CELLS,
      obs: { sample: Array.from({ length: CELLS }, (_, cell) => sampleOf(cell)) },
      obsm: { X_umap_2d: coordinates(2), X_umap_3d: coordinates(3) },
    });
    await page.goto(`/?sampleCatalog=${encodeURIComponent(root)}&dataset=overlapping-cells`, { waitUntil: 'domcontentloaded' });
    await dismissWelcome(page);
    await waitForDatasetReady(page, CELLS);
    const field = { source: 'obs', key: 'sample' };
    await dispatch(page, 'color.by', { field });
    for (const [category, color] of Object.entries(COLORS)) await dispatch(page, 'color.category', { field, category, color });
    // The flat round dots of the Light quality over a white paper: a dot is its sample's own color.
    await dispatch(page, 'setting.set', { setting: 'background-select', value: 'white' });
    await dispatch(page, 'setting.set', { setting: 'hp-shader-quality', value: 'light' });
    await page.evaluate(() => {
      const viewer = window._cellucidViewer;
      viewer.setShowOrbitAnchor(false);
      viewer.setShowCentroidLabels(false, 'live');
      viewer.setPointSize(10);
    });

    for (const dimension of [2, 3]) {
      await dispatch(page, 'view.embedding.default', { view: 'View 1', dimension });
      const opened = await page.evaluate(async () => {
        window.__opened = await window.__look();
        return { ...window.__shares(window.__opened), trees: window._cellucidViewer.getHPRenderer().debugStatus().spatialIndicesCount };
      });
      expect(opened.shown).toBeGreaterThan(5_000);
      expect(opened.trees, 'drawn before any tree of it is there').toBe(0);
      expectHalves(opened.share, `${dimension}-D`);

      // Culled and thinned, and as before: in 3-D the leaves of the tree that
      // brings lie over each other at the dots' soft edges only.
      const later = await page.evaluate(async hold => {
        const viewer = window._cellucidViewer;
        const looks = {};
        const as = async (name, lod, culling) => {
          viewer.setAdaptiveLOD(lod);
          viewer.setFrustumCulling(culling);
          looks[name] = await window.__look();
        };
        await as('culled', false, true);
        await as('whole', false, false);
        await as('thinned', true, false);
        await as('wholeAgain', false, false);
        await as('thinnedAgain', true, true);
        const differ = (one, two) => one.reduce((count, value, at) => count + (value === two[at] ? 0 : 1), 0);
        window.__whole = looks.whole;
        return {
          moved: window.__changedHands(window.__opened, looks.whole),
          opened: hold ? differ(window.__opened, looks.whole) : 0,
          culled: differ(looks.culled, looks.whole),
          again: differ(looks.whole, looks.wholeAgain),
          thinned: differ(looks.thinned, looks.thinnedAgain),
          shares: Object.fromEntries(Object.entries(looks).map(([name, pixels]) => [name, window.__shares(pixels).share])),
        };
      }, dimension === 2);
      expect.soft(later, `${dimension}-D: one picture`).toMatchObject({ moved: 0, opened: 0, culled: 0, again: 0, thinned: 0 });
      for (const [name, share] of Object.entries(later.shares)) expectHalves(share, `${dimension}-D, ${name}`);

      // A filter taken off again leaves nothing behind.
      await page.evaluate(() => {
        window._cellucidViewer.setAdaptiveLOD(false);
        window._cellucidViewer.setFrustumCulling(false);
      });
      for (const visible of [false, true]) {
        await dispatch(page, 'filter.category.visibility', { field, categories: ['second'], visible });
        const { share, differs } = await page.evaluate(async () => {
          const pixels = await window.__look();
          return { ...window.__shares(pixels), differs: pixels.reduce((count, value, at) => count + (value === window.__whole[at] ? 0 : 1), 0) };
        });
        if (visible) expect.soft(differs, `${dimension}-D: the filter taken off`).toBe(0);
        else expect.soft(share, `${dimension}-D: the second sample hidden`).toBe(0);
      }

      // The cell a click names is one of the sample that shows there.
      const clicked = await page.evaluate(() => {
        const viewer = window._cellucidViewer;
        const canvas = document.querySelector('#glcanvas');
        const box = canvas.getBoundingClientRect();
        const { drawingBufferWidth: width, drawingBufferHeight: height } = viewer.getGLContext();
        const at = (x, y) => (y * width + x) * 4;
        const names = [];
        for (let y = 5; y < height - 5; y += 11) {
          for (let x = 5; x < width - 5; x += 7) {
            const whole = window.__whole;
            const [r, b] = [whole[at(x, y)], whole[at(x, y) + 2]];
            if (whole[at(x, y) + 1] !== 0 || r + b !== 255) continue;
            const around = [[-2, 0], [2, 0], [0, -2], [0, 2]].map(([dx, dy]) => at(x + dx, y + dy));
            if (!around.every(i => whole[i] === r && whole[i + 1] === 0 && whole[i + 2] === b)) continue;
            const clientX = box.left + ((x + 0.5) / width) * box.width;
            const clientY = box.top + (1 - (y + 0.5) / height) * box.height;
            if (document.elementFromPoint(clientX, clientY) !== canvas) continue;
            names.push([viewer.pickCellAtScreen(clientX, clientY), r === 255 ? 'first' : 'second']);
          }
        }
        return names;
      });
      expect(clicked.length, 'places clicked').toBeGreaterThan(100);
      expect.soft(clicked.filter(([cell, sample]) => sampleOf(cell) !== sample), `${dimension}-D: a click names another cell than shows`).toEqual([]);

      for (const source of ['screen', 'figure', 'export']) {
        const { png } = await dispatch(page, 'view.picture', { source, width: 900, height: 700, legend: false });
        expectHalves(shareOfSecond(decodePng(Buffer.from(png, 'base64'))), `${dimension}-D, the picture of the ${source}`);
      }
    }

    // A kept view beside the live one: each draws the same cells on top.
    await dispatch(page, 'view.keep', {});
    await dispatch(page, 'view.layout.set', { layout: 'grid' });
    const panes = await page.evaluate(async () => {
      const pixels = await window.__look();
      const { drawingBufferWidth: width } = window._cellucidViewer.getGLContext();
      const half = side => pixels.filter((_, at) => ((at >> 2) % width < width / 2) === (side === 0));
      return [0, 1].map(side => window.__shares(half(side)));
    });
    for (const [side, { shown, share }] of panes.entries()) {
      expect(shown, `pane ${side + 1} shows cells`).toBeGreaterThan(1_000);
      expectHalves(share, `pane ${side + 1}`);
    }
    expect(errors).toEqual([]);
  });
}
