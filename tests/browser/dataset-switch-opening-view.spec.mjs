/**
 * A file opened after another dataset opens on its own terms: its embedding,
 * the camera framing its cells, the point size its cell count wants, the
 * lighting its dimension wants (lit in 3-D, flat dots in 2-D), and the
 * colors its file stores. Nothing the previous dataset (or its published
 * preset) left behind carries over.
 *
 * Suo (562k cells, 3D) has a preset that puts the camera inside the cloud and
 * the point size at 0.64: a 2D file opened over it must not be framed by that
 * camera (a canvas of giant gray spheres). Here the 96-cell 3D catalog
 * dataset stands in for Suo, given the same kind of pose and point size, and
 * `data-mapping-crowded.h5ad` (the shape of a 28,317-cell segmentation
 * export: three 2-column UMAPs, a 3-column t-SNE and
 * spatial array, a 4-column integer `coordinates`, wide PCA and latent
 * matrices, no `X_umap`, no `uns['cellucid']`, and Scanpy's colors for
 * `cell_type`) is opened over it.
 *
 * The lighting keeps following the view after the opening, until the person
 * sets one: a view switched to another dimension takes that dimension's in
 * the switch's own step, and each pane of a split view is drawn with its own.
 *
 * Fixture: `scripts/generate-data-mapping-fixtures.py`.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from './helpers/test.mjs';
import { DEVELOPMENT, SAMPLE_CATALOG } from './helpers/dataset-loading.mjs';
import { appUrl } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { openCollapsedPanels } from './helpers/panels.mjs';
import { chooseFiles } from './helpers/file-input.mjs';
import { waitForPageAtRest, whenActionsDone } from './helpers/dataset-ready.mjs';
import { outsideSteps, waitForHistory } from './helpers/state-history.mjs';

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const CROWDED_H5AD = path.join(FIXTURES, 'data-mapping-crowded.h5ad');
const CROWDED_CELLS = 300;
// `uns['cell_type_colors']` of the fixture, in category order.
const CELL_TYPE_COLORS = ['#8c564b', '#17becf', '#bcbd22'];

function collectBrowserErrors(page) {
  const errors = [];
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
  return errors;
}

/**
 * What the live view shows: its camera, where the corners of the normalized
 * box land in clip space, the point size, the lighting (as the viewer draws
 * it), and its embedding.
 */
function readOpeningView(page) {
  return page.evaluate(() => {
    const viewer = window._cellucidViewer;
    const state = window._cellucidState;
    const matrix = viewer.getRenderState().mvpMatrix;
    // Every normalized embedding spans [-1, 1] on its longest axis; a camera
    // that frames the cells shows all four corners of that square.
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => {
      const clipX = matrix[0] * x + matrix[4] * y + matrix[12];
      const clipY = matrix[1] * x + matrix[5] * y + matrix[13];
      const clipW = matrix[3] * x + matrix[7] * y + matrix[15];
      return [clipX / clipW, clipY / clipW];
    });
    return {
      camera: viewer.getCameraState(),
      cornersInView: corners.every(([x, y]) => Math.abs(x) <= 1 && Math.abs(y) <= 1),
      pointSize: document.getElementById('point-size').value,
      lighting: viewer.getRenderState().lightingStrength,
      layoutKey: state.getViewLayoutKey('live'),
      dimension: state.getViewDimensionLevel('live'),
    };
  });
}

test('a file opened after a 3D dataset with a close-up preset opens on its own embedding, camera, point size, lighting and palette', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = collectBrowserErrors(page);
  const url = new URL(appUrl('/'));
  url.searchParams.set('sampleCatalog', SAMPLE_CATALOG);
  url.searchParams.set('dataset', DEVELOPMENT.id);
  await page.goto(url.toString(), { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await openCollapsedPanels(page);
  await expect.poll(() => page.evaluate(() => window._cellucidViewer.getPointCount())).toBe(DEVELOPMENT.cells);
  await expect.poll(() => page.evaluate(() => window._cellucidState.getViewDimensionLevel('live'))).toBe(3);
  // A 3-D view opens lit: the slider's own default, a depth cue.
  await expect.poll(async () => (await readOpeningView(page)).lighting).toBe(0.6);

  // What Suo's preset leaves: an orbit camera inside the cloud and a small
  // point size, set once the opening's own have been.
  await waitForPageAtRest(page);
  await page.evaluate(() => {
    const viewer = window._cellucidViewer;
    const camera = viewer.getCameraState();
    viewer.setCameraState({
      ...camera,
      orbit: { ...camera.orbit, radius: 0.5, targetRadius: 0.5, theta: 2.86, phi: 1.7 },
    });
    const slider = document.getElementById('point-size');
    slider.value = '14';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect.poll(async () => {
    const { camera, cornersInView } = await readOpeningView(page);
    return { radius: camera.orbit.radius, cornersInView };
  }).toEqual({ radius: 0.5, cornersInView: false });

  await chooseFiles(page.locator('#user-data-file-input'), CROWDED_H5AD);
  await expect.poll(() => page.evaluate(() => window._cellucidViewer.getPointCount())).toBe(CROWDED_CELLS);
  await expect(page.locator('#dataset-name')).toHaveText('data-mapping-crowded');
  await waitForPageAtRest(page);

  // The embedding: the file's UMAP in 2D. The best guess fills 3D with the
  // 3-column t-SNE, which stays available, but a view starts on the UMAP.
  const expectedSliderPosition = await page.evaluate(async cells => {
    const { pointSizeSliderPositionForCellCount } = await import('/assets/js/rendering/point-size-scale.js');
    return String(pointSizeSliderPositionForCellCount(cells));
  }, CROWDED_CELLS);
  await expect.poll(() => readOpeningView(page)).toMatchObject({
    layoutKey: 'X_umap_scale0_latents',
    dimension: 2,
    pointSize: expectedSliderPosition,
    // A planar view opens with flat dots, whatever the 3-D one before had.
    lighting: 0,
    cornersInView: true,
  });
  const after = await readOpeningView(page);
  await expect(page.locator('#view-representation-select option:checked')).toHaveText('UMAP scale0 latents · 2D');
  expect(await page.evaluate(() => window._cellucidState.getDataMapping().embeddings.defaults['3d']))
    .toEqual({ key: 'X_tsne_scale0_latents', columns: [0, 1, 2] });

  // The camera is the default framing of a 2D view, the one the same file
  // gets when it is the first dataset opened.
  expect(after.camera.navigationMode).toBe('planar');
  expect(after.camera.orbit.radius).toBe(3);
  expect(after.camera.orbit.target).toEqual([0, 0, 0]);
  await page.goto('about:blank');
  const freshUrl = new URL(url);
  freshUrl.searchParams.delete('dataset');
  // A catalog that is not there: the page opens with no dataset, and the
  // file is the first one it shows.
  freshUrl.searchParams.set('sampleCatalog', appUrl('/tests/browser/fixtures/missing-catalog/'));
  await page.goto(freshUrl.toString(), { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await chooseFiles(page.locator('#user-data-file-input'), CROWDED_H5AD);
  await expect.poll(() => page.evaluate(() => window._cellucidViewer.getPointCount())).toBe(CROWDED_CELLS);
  await waitForPageAtRest(page);
  const fresh = await readOpeningView(page);
  expect(after.camera).toEqual(fresh.camera);
  expect(after.pointSize).toBe(fresh.pointSize);
  expect(fresh.lighting).toBe(0);

  // Scanpy's colors: `cell_type` opens in the palette its file stores. The
  // fresh page opened with its panels folded, so the field's panel is opened
  // first, as a person would (a forced choice would skip every check that the
  // control can be used).
  await openCollapsedPanels(page);
  await page.locator('#categorical-field').selectOption('cell_type');
  await expect.poll(() => page.evaluate(() => {
    const state = window._cellucidState;
    const field = state.getActiveField();
    if (field?.key !== 'cell_type') return null;
    // Each category's color as the state gives it (`getColorForCategory`).
    return field.categories.map((_, index) => `#${state.getColorForCategory(field, index)
      .map(channel => Math.round(channel * 255).toString(16).padStart(2, '0'))
      .join('')}`);
  })).toEqual(CELL_TYPE_COLORS);

  // The missing catalog of the fresh page is the one expected failure.
  expect(errors.filter(error => !error.includes('missing-catalog') && !error.includes('404'))).toEqual([]);
});

/**
 * The lighting as the person and the screen have it: the slider, what is
 * recorded of it, the strength each open view is drawn with by its dimension,
 * and how many steps the history holds up to the one shown.
 */
function readLighting(page) {
  return page.evaluate(() => {
    const viewer = window._cellucidViewer;
    const state = window._cellucidState;
    const slider = document.getElementById('lighting-strength');
    const tree = window._cellucidHistories.current().active;
    const steps = [];
    // The step a tree starts from has no parent.
    for (let step = tree.steps.get(tree.headId); step.parent !== null; step = tree.steps.get(step.parent)) steps.unshift(step.type);
    return {
      slider: slider.value,
      readout: document.getElementById('lighting-strength-display').textContent,
      recorded: slider.dataset.sessionPreference,
      drawn: Object.fromEntries(['live', ...viewer.getSnapshotViews().map(view => view.id)]
        .map(id => [`${state.getViewDimensionLevel(id)}D`, viewer.getViewRenderState(id, null).lightingStrength])),
      steps,
    };
  });
}

test('the lighting follows a view between 2D and 3D in the switch\'s own step until the person sets one, and each pane has its own', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = collectBrowserErrors(page);
  const url = new URL(appUrl('/'));
  url.searchParams.set('sampleCatalog', appUrl('/tests/browser/fixtures/missing-catalog/'));
  await page.goto(url.toString(), { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await chooseFiles(page.locator('#user-data-file-input'), CROWDED_H5AD);
  await expect.poll(() => page.evaluate(() => window._cellucidViewer.getPointCount())).toBe(CROWDED_CELLS);
  await openCollapsedPanels(page);
  await waitForHistory(page);

  const picker = page.locator('#view-representation-select');
  const show = async dimension => {
    const option = picker.locator(`optgroup[label="${dimension}D"] option`).first();
    await picker.selectOption(await option.getAttribute('value'));
  };
  const flat = { slider: '0', readout: '0', recorded: 'dimension', drawn: { '2D': 0 }, steps: [] };
  const lit = { slider: '60', readout: '60', recorded: 'dimension', drawn: { '3D': 0.6 }, steps: ['view.embedding.set'] };
  await expect.poll(() => readLighting(page)).toEqual(flat);

  await test.step('the switch lights the view in its own step, and undo and redo take both', async () => {
    await show(3);
    await expect.poll(() => readLighting(page)).toEqual(lit);
    await page.locator('#history-undo-btn').click();
    await expect.poll(() => readLighting(page)).toEqual(flat);
    await page.locator('#history-redo-btn').click();
    await expect.poll(() => readLighting(page)).toEqual(lit);
  });

  await test.step('panes of different dimensions are each drawn with their own, and the slider shows the one worked in', async () => {
    // The view kept is the one worked in; the first stays in 3-D.
    await page.locator('#split-keep-view-btn').click();
    await whenActionsDone(page);
    await show(2);
    await expect.poll(() => readLighting(page)).toMatchObject({
      slider: '0', recorded: 'dimension', drawn: { '2D': 0, '3D': 0.6 },
    });
    await page.locator('#split-view-badges-list .split-badge-select').nth(0).click();
    await expect.poll(() => readLighting(page)).toMatchObject({
      slider: '60', readout: '60', recorded: 'dimension', drawn: { '2D': 0, '3D': 0.6 },
    });
  });

  await test.step('a lighting the person sets is theirs in every view, whatever the dimension', async () => {
    const slider = page.locator('#lighting-strength');
    await slider.fill('45');
    await slider.dispatchEvent('change');
    const chosen = { slider: '45', readout: '45', recorded: '45', drawn: { '2D': 0.45, '3D': 0.45 } };
    await expect.poll(() => readLighting(page)).toMatchObject(chosen);
    await page.locator('#split-view-badges-list .split-badge-select').nth(1).click();
    await whenActionsDone(page);
    await show(3);
    await expect.poll(() => readLighting(page)).toMatchObject({ ...chosen, drawn: { '3D': 0.45 } });
    await show(2);
    await expect.poll(() => readLighting(page)).toMatchObject(chosen);
  });

  expect(await outsideSteps(page), 'every change belongs to a step').toEqual([]);
  expect(errors.filter(error => !error.includes('missing-catalog') && !error.includes('404'))).toEqual([]);
});
