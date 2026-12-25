/**
 * Connectivity edges kept on while other cells of the dataset are opened:
 * a share, a smaller share, every cell again. Each opening ends with
 * the edges still on, drawn among the cells open now, and no failure; and the
 * history steps back through them. A picture asked for as they are switched
 * on has them.
 */
import { expect, test } from './helpers/test.mjs';
import { appUrl, encodedAppUrl } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { waitForPageAtRest, whenActionsDone } from './helpers/dataset-ready.mjs';
import { serveSyntheticCatalog } from './helpers/anndata-zarr-zip.mjs';
import { EDGE_RGB } from './helpers/neighbor-edges.mjs';
import { decodePng } from './helpers/png-pixels.mjs';

const START_URL =
  `/?sampleCatalog=${encodedAppUrl('/tests/browser/fixtures/demo-catalog/')}`
  + '&dataset=synthetic-cell-types-2d&acceptance=connectivity-open-cells';

async function dispatch(page, type, params) {
  return page.evaluate(async ([actionType, actionParams]) => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    try {
      return { outcome: (await getActions().dispatch(actionType, actionParams)).outcome };
    } catch (error) {
      return { error: error.message };
    }
  }, [type, params]);
}

/**
 * Show the edges, and wait until they are drawn: the setting is made at
 * once, the graph is read after it (`connectivity-controls.js`), and a page
 * that reads one draws nothing meanwhile, so it is at rest.
 */
async function showEdges(page) {
  expect(await dispatch(page, 'setting.set', { setting: 'toggle-connectivity', value: true })).not.toHaveProperty('error');
  await expect.poll(() => page.evaluate(() => window._cellucidViewer.getShowConnectivity())).toBe(true);
  await waitForPageAtRest(page);
}

/** How many pixels of a picture (`view.picture`'s PNG) are of an edge drawn in `EDGE_RGB`. */
function edgePixels(png) {
  const { pixels, channels } = decodePng(Buffer.from(png, 'base64'));
  let count = 0;
  for (let at = 0; at < pixels.length; at += channels) if (EDGE_RGB.every((value, channel) => pixels[at + channel] === value)) count += 1;
  return count;
}

const edgesState = page => page.evaluate(() => ({
  on: document.getElementById('toggle-connectivity').checked,
  info: document.getElementById('connectivity-info').textContent,
  preference: document.getElementById('connectivity-limit').dataset.sessionPreference,
}));

test('edges stay on and follow the cells open through a share, a smaller share and every cell', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(`page: ${error.message}`));
  page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
  await page.goto(START_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await whenActionsDone(page);
  await waitForPageAtRest(page);

  await showEdges(page);
  // The person's Max edges stays through every opening (a preference).
  expect(await dispatch(page, 'setting.set', { setting: 'connectivity-limit', value: 1000 })).not.toHaveProperty('error');
  await waitForPageAtRest(page);
  const whole = await edgesState(page);
  expect(whole.on).toBe(true);
  expect(whole.preference).toBe('1000');

  for (const params of [{ mode: 'subsample', fraction: 0.5 }, { mode: 'subsample', fraction: 0.25 }, { mode: 'all' }]) {
    const opened = await dispatch(page, 'cells.open', params);
    expect(opened, `${JSON.stringify(params)}\n${errors.join("\n")}`).not.toHaveProperty("error");
    await waitForPageAtRest(page);
    const state = await edgesState(page);
    expect(state.on, `edges still on after ${JSON.stringify(params)}`).toBe(true);
    expect(state.info).toMatch(/total · .* visible · .* shown/);
    expect(state.info, 'edges are drawn among the cells open now').not.toMatch(/· 0 shown/);
    expect(state.preference, `Max edges after ${JSON.stringify(params)}`).toBe('1000');
  }
  // Back through the openings: each undo puts the cells and the edges back.
  for (let step = 0; step < 3; step++) {
    expect(await dispatch(page, 'history.undo', {})).not.toHaveProperty('error');
    await waitForPageAtRest(page);
    expect((await edgesState(page)).on).toBe(true);
  }
  expect(errors).toEqual([]);
});

test('a figure and a picture of the screen asked for as the edges are switched on have them', async ({ page }) => {
  await page.goto(START_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await whenActionsDone(page);
  await waitForPageAtRest(page);
  const pictures = await page.evaluate(async rgb => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    const viewer = window._cellucidViewer;
    viewer.setConnectivityColor(...rgb);
    viewer.setConnectivityAlpha(1);
    viewer.setConnectivityLineWidth(6);
    const switchEdges = value => getActions().dispatch('setting.set', { setting: 'toggle-connectivity', value });
    const picturesNow = () => Promise.all(['figure', 'screen'].map(async source => (
      (await getActions().dispatch('view.picture', { source, width: 640, height: 480, legend: false })).outcome.png
    )));
    // The graph is read after the switch: every picture is asked for before it is.
    await switchEdges(true);
    const on = await picturesNow();
    // Switched off, which lets the edges go, on again and off while they are read: nothing is waited for that will not be drawn.
    await switchEdges(false);
    await switchEdges(true);
    await switchEdges(false);
    return { on, off: await picturesNow() };
  }, EDGE_RGB);
  for (const png of pictures.on) expect(edgePixels(png)).toBeGreaterThan(0);
  for (const png of pictures.off) expect(edgePixels(png)).toBe(0);
});

test('each pane draws its own edges, the panel counts the selected pane, and one Max edges serves every pane', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(`page: ${error.message}`));
  page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
  await page.goto(START_URL, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await whenActionsDone(page);
  await waitForPageAtRest(page);
  await showEdges(page);
  /** Each pane's edges as the viewer holds them, and the panel's count (Max edges' range). */
  const edges = () => page.evaluate(() => {
    const viewer = window._cellucidViewer;
    const views = ['live', ...viewer.getSnapshotViews().map(view => view.id)];
    return {
      panes: Object.fromEntries(views.map(id => {
        const stats = viewer.getEdgeSelectionStatsForView(id);
        return [id, { visible: stats.visibleCount, shown: stats.shownCount }];
      })),
      panel: Number(document.getElementById('connectivity-limit').max),
      selected: window._cellucidState.getActiveViewId(),
    };
  });
  const whole = await edges();
  expect(whole.panel).toBe(whole.panes.live.visible);
  expect(whole.panes.live.visible).toBeGreaterThan(0);

  // A kept view, selected, with a category hidden in it alone.
  expect(await dispatch(page, 'view.keep', {})).not.toHaveProperty('error');
  await waitForPageAtRest(page);
  const field = await page.evaluate(() => window._cellucidState.obsData.fields
    .find(each => each.kind === 'category' && each.categories.length >= 2 && each._isDeleted !== true));
  expect(await dispatch(page, 'filter.category.visibility', {
    field: { source: 'obs', key: field.key }, categories: [field.categories[0]], visible: false,
  })).not.toHaveProperty('error');
  await waitForPageAtRest(page);
  const kept = await edges();
  const keptId = kept.selected;
  expect(keptId).not.toBe('live');
  expect(kept.panes[keptId].visible, 'the kept view draws among its own cells').toBeLessThan(kept.panes.live.visible);
  expect(kept.panes.live.visible, 'the live view keeps its edges').toBe(whole.panes.live.visible);
  expect(kept.panel, 'the panel counts the selected pane').toBe(kept.panes[keptId].visible);

  // One Max edges for every pane.
  const limit = Math.max(1, Math.floor(kept.panes[keptId].visible / 2));
  expect(await dispatch(page, 'setting.set', { setting: 'connectivity-limit', value: limit })).not.toHaveProperty('error');
  await waitForPageAtRest(page);
  const limited = await edges();
  expect(limited.panes.live.shown).toBe(limit);
  expect(limited.panes[keptId].shown).toBe(limit);

  // The live view selected: the panel counts it again.
  expect(await dispatch(page, 'view.focus', { view: 'View 1' })).not.toHaveProperty('error');
  await waitForPageAtRest(page);
  const back = await edges();
  expect(back.selected).toBe('live');
  expect(back.panel).toBe(back.panes.live.visible);

  expect(errors).toEqual([]);
});

test('an edge refresh the GPU keeps refusing at a new level of detail is tried twice more, then the edges are turned off and the person is told', async ({ page }) => {
  // A graph on more cells than full detail holds (3,000: the level of detail
  // has coarser levels): a ring, each cell joined to the two on either side
  // (a neighbor graph is symmetric).
  const cells = 3000;
  const positions = new Float32Array(cells * 2);
  for (let cell = 0; cell < cells; cell++) {
    positions[cell * 2] = Math.cos(cell * 0.01) * (1 + cell / cells);
    positions[cell * 2 + 1] = Math.sin(cell * 0.01) * (1 + cell / cells);
  }
  const indptr = new Int32Array(cells + 1);
  const indices = new Int32Array(cells * 4);
  for (let cell = 0; cell < cells; cell++) {
    indptr[cell + 1] = (cell + 1) * 4;
    const neighbors = [-2, -1, 1, 2].map(step => (cell + step + cells) % cells).sort((a, b) => a - b);
    indices.set(neighbors, cell * 4);
  }
  const root = appUrl('/tests/browser/fixtures/generated-connectivity-lod/');
  await serveSyntheticCatalog(page, root, {
    id: 'connectivity-lod',
    name: 'Connectivity level-of-detail fixture',
    cells,
    obsm: { X_ring: { data: positions, columns: 2 } },
    obsp: { connectivities: { data: new Float32Array(cells * 4).fill(1), indices, indptr } },
  });
  const errors = [];
  page.on('pageerror', error => errors.push(`page: ${error.message}`));
  page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
  await page.goto(`/?sampleCatalog=${encodeURIComponent(root)}&dataset=connectivity-lod&acceptance=connectivity-lod-refused`, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await whenActionsDone(page);
  await waitForPageAtRest(page);
  await showEdges(page);
  await page.evaluate(() => {
    const viewer = window._cellucidViewer;
    // Each pane's refreshes, by pane.
    const attempts = {};
    window.__refusedRefreshes = attempts;
    const refuse = viewId => {
      attempts[viewId] = (attempts[viewId] ?? 0) + 1;
      throw new Error('The GPU refused the edge visibility upload.');
    };
    viewer.updateEdgeVisibilityV2FromLod = () => refuse('live');
    viewer.updateEdgeVisibilityV2ForViewFromLod = viewId => refuse(viewId);
    // The coarsest level of the level of detail, drawn from the next frame on
    // (a camera step asks for one).
    viewer.setAdaptiveLOD(true);
    viewer.setForceLOD(0);
    const camera = viewer.getCameraState();
    viewer.setCameraState({ ...camera, orbit: { ...camera.orbit, radius: camera.orbit.radius * 1.01, targetRadius: camera.orbit.targetRadius * 1.01 } });
  });
  await expect(page.locator('#toggle-connectivity')).not.toBeChecked();
  expect(await page.evaluate(() => window._cellucidViewer.getShowConnectivity())).toBe(false);
  expect(await page.evaluate(() => window.__refusedRefreshes), 'the first refresh and two more').toEqual({ live: 3 });
  await expect(page.locator('.notification.notification-error')).toHaveCount(1);
  expect(errors.filter(error => !error.includes('Connectivity LOD visibility refresh failed'))).toEqual([]);
});
