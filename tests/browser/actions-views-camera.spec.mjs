/**
 * View and camera actions in the real page (`app/actions/definitions/views.js`,
 * `camera.js`): every control of the Compare views list, the representation
 * picker, the Navigation panel, the 1/2/3, O/P/G and R keys and the Reset
 * camera button is one dispatched action with exact params, and leaves the
 * exact state; each action dispatched directly does the same and refuses a
 * name that does not resolve; a camera gesture and a click on a pane are
 * recorded by observation, once each, naming the view. What is pressed after
 * Keep view, before the kept view is there, is of the kept view.
 *
 * The dataset has 1-D, 2-D and 3-D embeddings (`helpers/multi-dimension-
 * fixture.mjs`), so a view can show each and the keys cycle through them.
 */
import { expect, test } from './helpers/test.mjs';
import { appUrl } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { openCollapsedPanels } from './helpers/panels.mjs';
import { installMultiDimensionFixture } from './helpers/multi-dimension-fixture.mjs';
import { waitForPageAtRest, whenActionsDone } from './helpers/dataset-ready.mjs';
import { waitForHistory } from './helpers/state-history.mjs';
import { expectMapOf, showMap } from './helpers/shown-map.mjs';

const ROOT = appUrl('/tests/browser/fixtures/generated-actions-views-camera/');
const DATASET_ID = 'actions-views-camera';
const CELL_COUNT = 400;

function observeProductErrors(page) {
  const errors = [];
  page.on('pageerror', error => errors.push(`page: ${error.stack || error.message}`));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  return errors;
}

async function openDataset(page, { obs = {} } = {}) {
  await installMultiDimensionFixture(page, {
    root: ROOT, datasetId: DATASET_ID, name: 'Views and camera fixture', cellCount: CELL_COUNT, obs,
  });
  await page.goto(`/?sampleCatalog=${encodeURIComponent(ROOT)}&dataset=${DATASET_ID}`, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await openCollapsedPanels(page);
  await expect(page.locator('#dataset-name')).toHaveText('Views and camera fixture');
  await waitForPageAtRest(page);
  // The dataset opens on its flat map; the walks below start on the 3D one, whose camera orbits.
  await showMap(page, 3);
  await waitForPageAtRest(page);
  // Every dispatch that ends, with its exact params and outcome.
  await page.evaluate(async () => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    window.__actionLog = [];
    getActions().subscribe(event => {
      if (event.kind !== 'done' && event.kind !== 'failed') return;
      window.__actionLog.push({
        kind: event.kind,
        type: event.type,
        params: JSON.parse(JSON.stringify(event.params)),
        outcome: event.outcome === undefined ? null : JSON.parse(JSON.stringify(event.outcome)),
        error: event.error?.message ?? null,
      });
    });
  });
}

/** The actions that ended since the last call. */
async function takeActions(page, count) {
  await expect.poll(() => page.evaluate(() => window.__actionLog.length)).toBe(count);
  return page.evaluate(() => window.__actionLog.splice(0));
}

function viewState(page) {
  return page.evaluate(() => {
    const viewer = window._cellucidViewer;
    const state = window._cellucidState;
    const ids = [...(viewer.getLiveViewHidden() ? [] : ['live']), ...viewer.getSnapshotViews().map(view => view.id)];
    return {
      views: ids,
      active: state.getActiveViewId(),
      focused: viewer.getFocusedViewId(),
      layout: viewer.getViewLayout().mode,
      layoutSelect: document.getElementById('view-layout-mode').value,
      linked: viewer.getCamerasLocked(),
      shows: Object.fromEntries(ids.map(id => [id, state.getViewLayoutKey(id)])),
      modes: Object.fromEntries(ids.map(id => [id, viewer.getViewNavigationMode(id)])),
      modeSelect: document.getElementById('navigation-mode').value,
    };
  });
}

function badge(page, pill) {
  return page.locator('#split-view-badges-list .split-badge').filter({
    has: page.locator('.split-badge-pill', { hasText: new RegExp(`^${pill}$`) }),
  });
}

test('every view and camera control is one action with exact params and leaves the exact state', async ({ page }) => {
  const errors = observeProductErrors(page);
  await openDataset(page);
  const opening = await viewState(page);
  expect(opening.views).toEqual(['live']);
  const liveShows = opening.shows.live;

  // Keep view.
  await page.locator('#split-keep-view-btn').click();
  const [keep] = await takeActions(page, 1);
  expect(keep).toEqual({ kind: 'done', type: 'view.keep', params: {}, outcome: { view: 'View 2', of: 'View 1', selected: true }, error: null });
  let views = await viewState(page);
  const kept = views.views[1];
  expect(views).toMatchObject({ views: ['live', kept], active: kept, focused: kept, layout: 'grid', layoutSelect: 'grid' });
  expect(views.shows[kept]).toBe(liveShows);

  // Each row's two lines start at one place, whatever its number, and in the narrowest sidebar no button breaks its words.
  await expect(page.locator('#split-view-badges-list .split-badge')).toHaveCount(2);
  const starts = await page.locator('#split-view-badges-list').evaluate(list => [...list.querySelectorAll('.split-badge-label, .split-badge-sub')].map(line => Math.round(line.getBoundingClientRect().left)));
  expect(starts).toHaveLength(4);
  expect(new Set(starts).size, `the lines start at ${starts.join(', ')}`).toBe(1);
  const size = page.viewportSize();
  await page.setViewportSize({ width: 800, height: 600 });
  // Measured in the size asked for, which the page takes a moment later.
  await expect.poll(() => page.locator('.split-view-row', { hasText: 'Keep view' }).evaluate(row => {
    const tops = [...row.children].map(control => { const box = control.getBoundingClientRect(); return Math.round(box.top + box.height / 2); });
    return { width: innerWidth, oneLine: Math.max(...tops) - Math.min(...tops) <= 1 };
  }), 'Keep view, Link cameras and their (i) are one line').toEqual({ width: 800, oneLine: true });
  await page.setViewportSize(size);

  // Layout: the selector asks, the viewer holds it.
  await page.locator('#view-layout-mode').selectOption('single');
  expect(await takeActions(page, 1)).toEqual([
    { kind: 'done', type: 'view.layout.set', params: { layout: 'single' }, outcome: { layout: 'single' }, error: null },
  ]);
  expect(await viewState(page)).toMatchObject({ layout: 'single', layoutSelect: 'single', focused: kept });
  await page.locator('#view-layout-mode').selectOption('grid');
  expect((await takeActions(page, 1))[0].params).toEqual({ layout: 'grid' });

  // Select a view by its row.
  await badge(page, 1).locator('.split-badge-select').click();
  expect(await takeActions(page, 1)).toEqual([
    { kind: 'done', type: 'view.focus', params: { view: 'View 1' }, outcome: { view: 'View 1' }, error: null },
  ]);
  expect(await viewState(page)).toMatchObject({ active: 'live', focused: 'live' });

  // Link cameras: they start linked; the button unlinks.
  expect((await viewState(page)).linked).toBe(true);
  await page.locator('#camera-lock-btn').click();
  expect(await takeActions(page, 1)).toEqual([
    { kind: 'done', type: 'view.cameras.link', params: { linked: false }, outcome: { linked: false }, error: null },
  ]);
  expect((await viewState(page)).linked).toBe(false);

  // A row's navigation badge: that view's mode, the next in the cycle.
  const keptMode = (await viewState(page)).modes[kept];
  const nextMode = { orbit: 'planar', planar: 'free', free: 'orbit' }[keptMode];
  await badge(page, 2).locator('.split-badge-nav').click();
  expect(await takeActions(page, 1)).toEqual([{
    kind: 'done', type: 'camera.navigation.set', params: { view: 'View 2', mode: nextMode },
    outcome: { view: 'View 2', mode: nextMode }, error: null,
  }]);
  expect((await viewState(page)).modes[kept]).toBe(nextMode);

  // The mode select drives the focused view (the live one).
  await page.locator('#navigation-mode').selectOption('free');
  expect((await takeActions(page, 1))[0]).toMatchObject({ type: 'camera.navigation.set', params: { view: 'View 1', mode: 'free' } });
  expect(await viewState(page)).toMatchObject({ modeSelect: 'free' });
  expect((await viewState(page)).modes.live).toBe('free');
  // O, P and G turn the select.
  await page.locator('body').click({ position: { x: 5, y: 5 } }).catch(() => {});
  await page.evaluate(() => document.activeElement?.blur());
  for (const [key, mode] of [['p', 'planar'], ['o', 'orbit'], ['g', 'free']]) {
    await page.keyboard.press(key);
    expect((await takeActions(page, 1))[0]).toMatchObject({ type: 'camera.navigation.set', params: { view: 'View 1', mode } });
    expect((await viewState(page)).modes.live).toBe(mode);
  }

  // The representation picker: an embedding by its obsm key and columns.
  const oneD = await page.evaluate(() => window._cellucidState.getEnabledRepresentations()
    .find(item => item.dimension === 1).layoutKey);
  await page.locator('#view-representation-select').selectOption(oneD);
  const [picked] = await takeActions(page, 1);
  expect(picked).toMatchObject({ type: 'view.embedding.set', params: { view: 'View 1', embedding: { key: 'X_umap_1d', columns: [0] } } });
  await expect.poll(async () => (await viewState(page)).shows.live).not.toBe(liveShows);
  const shows1d = (await viewState(page)).shows.live;
  expect(await page.evaluate(() => window._cellucidViewer.getViewDimension('live'))).toBe(1);

  // 2: the 2-D default; 3: the 3-D default, which the walk started on.
  await page.keyboard.press('2');
  expect((await takeActions(page, 1))[0]).toMatchObject({
    type: 'view.embedding.cycle', params: { view: 'View 1', dimension: 2 }, outcome: { view: 'View 1', position: 1, count: 1 },
  });
  expect(await page.evaluate(() => window._cellucidViewer.getViewDimension('live'))).toBe(2);
  await page.keyboard.press('3');
  expect((await takeActions(page, 1))[0]).toMatchObject({ type: 'view.embedding.cycle', params: { view: 'View 1', dimension: 3 } });
  expect((await viewState(page)).shows.live).toBe(liveShows);
  expect(await page.evaluate(() => window._cellucidViewer.getViewDimension('live'))).toBe(3);
  expect(shows1d).not.toBe(liveShows);

  // Map: the buttons show the same defaults in the selected view.
  for (const dimension of [2, 3]) {
    await page.locator(`#map-${dimension}d`).click();
    expect((await takeActions(page, 1))[0]).toMatchObject({ type: 'view.embedding.default', params: { view: 'View 1', dimension }, outcome: { view: 'View 1' } });
    expect(await page.evaluate(() => window._cellucidViewer.getViewDimension('live'))).toBe(dimension);
  }

  // R: the focused view's camera.
  await page.keyboard.press('r');
  expect(await takeActions(page, 1)).toEqual([
    { kind: 'done', type: 'camera.reset', params: { view: 'View 1' }, outcome: { view: 'View 1' }, error: null },
  ]);

  // Reset camera button: the focused view's camera, as R.
  await page.locator('#reset-camera-btn').click();
  expect(await takeActions(page, 1)).toEqual([
    { kind: 'done', type: 'camera.reset', params: { view: 'View 1' }, outcome: { view: 'View 1' }, error: null },
  ]);

  // A row's remove control.
  await badge(page, 2).locator('.split-badge-remove').click();
  expect(await takeActions(page, 1)).toEqual([
    { kind: 'done', type: 'view.remove', params: { view: 'View 2' }, outcome: { view: 'View 2' }, error: null },
  ]);
  expect((await viewState(page)).views).toEqual(['live']);

  // Two kept views, then Clear.
  await page.locator('#split-keep-view-btn').click();
  await page.locator('#split-keep-view-btn').click();
  expect((await takeActions(page, 2)).map(action => action.outcome)).toEqual([
    { view: 'View 2', of: 'View 1', selected: true }, { view: 'View 3', of: 'View 2', selected: true },
  ]);
  await page.locator('#split-clear-btn').click();
  expect(await takeActions(page, 1)).toEqual([
    { kind: 'done', type: 'view.clear', params: {}, outcome: { views: 2 }, error: null },
  ]);
  expect(await viewState(page)).toMatchObject({ views: ['live'], active: 'live', focused: 'live', layout: 'grid' });
  expect(errors).toEqual([]);
});

test('each view and camera action dispatched directly leaves the exact state; names that do not resolve are refused', async ({ page }) => {
  const errors = observeProductErrors(page);
  await openDataset(page);
  const result = await page.evaluate(async () => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    const actions = getActions();
    const viewer = window._cellucidViewer;
    const state = window._cellucidState;
    const out = {};
    const refusal = async (type, params) => {
      try {
        await actions.dispatch(type, params);
        return 'applied';
      } catch (error) {
        return error.code ?? `${error.name}: ${error.message}`;
      }
    };

    out.keep = (await actions.dispatch('view.keep', {})).outcome;
    const kept = viewer.getSnapshotViews()[0].id;
    out.keptActive = state.getActiveViewId() === kept;
    out.focus = (await actions.dispatch('view.focus', { view: 'View 1' })).outcome;
    out.activeAfterFocus = state.getActiveViewId();
    await actions.dispatch('view.layout.set', { layout: 'single' });
    out.layout = viewer.getViewLayout().mode;
    await actions.dispatch('view.layout.set', { layout: 'grid' });
    await actions.dispatch('view.cameras.link', { linked: false });
    out.linked = viewer.getCamerasLocked();

    out.set3d = (await actions.dispatch('view.embedding.set', { view: 'View 2', embedding: { key: 'X_umap_3d', columns: [0, 1, 2] } })).outcome;
    out.keptDimension = viewer.getViewDimension(kept);
    out.liveDimension = viewer.getViewDimension('live');
    out.default1d = (await actions.dispatch('view.embedding.default', { view: 'View 1', dimension: 1 })).outcome;
    out.liveDimensionAfterDefault = viewer.getViewDimension('live');
    out.liveFollowsDefault = state.viewFollowsDefault('live');
    out.cycle = (await actions.dispatch('view.embedding.cycle', { view: 'View 1', dimension: 2 })).outcome;
    out.liveDimensionAfterCycle = viewer.getViewDimension('live');

    const camera = viewer.getViewCameraState(kept);
    camera.orbit.radius *= 1.5;
    camera.orbit.targetRadius = camera.orbit.radius;
    camera.orbit.theta += 0.25;
    await actions.dispatch('camera.set', { view: 'View 2', camera });
    const placed = viewer.getViewCameraState(kept);
    out.cameraPlaced = placed.orbit.radius === camera.orbit.radius && placed.orbit.theta === camera.orbit.theta;
    await actions.dispatch('camera.navigation.set', { view: 'View 2', mode: 'free' });
    out.keptMode = viewer.getViewNavigationMode(kept);
    await actions.dispatch('camera.reset', { view: 'View 2' });
    const reset = viewer.getViewCameraState(kept);
    out.keptResetMode = reset.navigationMode;
    out.keptResetRadiusChanged = reset.orbit.radius !== camera.orbit.radius;

    out.hide = (await actions.dispatch('cells.visibility.set', { cells: [9, 0, 5, 5], visible: false })).outcome;
    out.maskHidden = [0, 5, 9].map(cell => state.cellVisibilityMask[cell]);
    out.maskOthers = Array.from(state.cellVisibilityMask).filter((value, cell) => ![0, 5, 9].includes(cell) && value !== 1).length;
    out.show = (await actions.dispatch('cells.visibility.set', { cells: null, visible: true })).outcome;
    out.maskAfterShow = Array.from(state.cellVisibilityMask).every(value => value === 1);

    out.refusals = {
      focus: await refusal('view.focus', { view: 'View 7' }),
      camera: await refusal('camera.reset', { view: 'View 9' }),
      cells: await refusal('cells.visibility.set', { cells: [400], visible: false }),
      embedding: await refusal('view.embedding.set', { view: 'View 1', embedding: { key: 'X_none', columns: [0, 1] } }),
      smokeless: await refusal('view.embedding.cycle', { view: 'View 1', dimension: 3 }) === 'applied',
    };
    out.remove = (await actions.dispatch('view.remove', { view: 'View 2' })).outcome;
    out.viewsAfterRemove = viewer.getSnapshotViews().length;
    out.refusals.clear = await refusal('view.clear', {});
    out.refusals.removeLive = await refusal('view.remove', { view: 'View 1' });
    // With one kept view, removing View 1 (the live view) hides it and keeps the kept view, which is
    // then View 1 and the last view; Clear shows the live view again.
    await actions.dispatch('view.keep', { name: 'Kept' });
    out.removeLiveOfTwo = (await actions.dispatch('view.remove', { view: 'View 1' })).outcome;
    out.afterRemoveLive = {
      liveHidden: viewer.getLiveViewHidden(),
      kept: viewer.getSnapshotViews().map(view => viewer.getViewName(view.id)),
      active: state.getActiveViewId() === viewer.getSnapshotViews()[0].id,
    };
    out.refusals.removeLast = await refusal('view.remove', { view: 'View 1' });
    out.clearAfterRemoveLive = (await actions.dispatch('view.clear', {})).outcome;
    out.liveHiddenAfterClear = viewer.getLiveViewHidden();
    return out;
  });
  expect(result).toEqual({
    keep: { view: 'View 2', of: 'View 1', selected: true },
    keptActive: true,
    focus: { view: 'View 1' },
    activeAfterFocus: 'live',
    layout: 'single',
    linked: false,
    // Named as the picker names it ("UMAP · 3D"), as its step says it.
    set3d: { view: 'View 2', embedding: expect.stringMatching(/ · 3D$/) },
    keptDimension: 3,
    liveDimension: 3,
    default1d: { view: 'View 1', embedding: expect.any(String) },
    liveDimensionAfterDefault: 1,
    liveFollowsDefault: true,
    cycle: { view: 'View 1', embedding: expect.any(String), position: 1, count: 1 },
    liveDimensionAfterCycle: 2,
    cameraPlaced: true,
    keptMode: 'free',
    keptResetMode: 'free',
    keptResetRadiusChanged: true,
    hide: { cells: 3, not_open: 0 },
    maskHidden: [0, 0, 0],
    maskOthers: 0,
    show: { cells: CELL_COUNT, not_open: 0 },
    maskAfterShow: true,
    refusals: {
      focus: 'no-such-view',
      camera: 'no-such-view',
      cells: 'cells-not-in-dataset',
      embedding: 'embedding-unshowable',
      smokeless: true,
      clear: 'view-no-kept',
      removeLive: 'view-remove-live-only',
      removeLast: 'view-remove-last',
    },
    remove: { view: 'View 2' },
    viewsAfterRemove: 0,
    removeLiveOfTwo: { view: 'View 1' },
    afterRemoveLive: { liveHidden: true, kept: ['Kept'], active: true },
    clearAfterRemoveLive: { views: 1 },
    liveHiddenAfterClear: false,
  });
  expect(errors).toEqual([]);
});

test('a camera gesture and a click on a pane are each recorded once by observation, naming the view', async ({ page }) => {
  const errors = observeProductErrors(page);
  await openDataset(page);
  await page.locator('#split-keep-view-btn').click();
  await takeActions(page, 1);
  await page.locator('#camera-lock-btn').click();
  await takeActions(page, 1);
  await waitForPageAtRest(page);
  // What reaches the recorder (the history, once the page has one).
  await page.evaluate(async () => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    window.__observed = [];
    getActions().setRecorder({
      before: async () => null,
      after: async () => null,
      failed: async () => {},
      async observed({ definition, params, meta }) {
        window.__observed.push({ type: definition.type, params: JSON.parse(JSON.stringify(params)), origin: meta.origin });
        return null;
      },
    });
  });

  // Drag the selected (kept) view's pane, stopping half-way with the button
  // down until the page draws nothing more: one camera.set of that view, with
  // the camera it settled at after the release.
  // The centre of each pane as the page sees it.
  const centres = await page.evaluate(() => {
    const rect = document.getElementById('glcanvas').getBoundingClientRect();
    return Object.fromEntries(window._cellucidViewer.getPresentedLayout().panes.map(pane => [pane.viewId, {
      x: rect.left + pane.visibleCssLeft + pane.visibleCssWidth / 2,
      y: rect.top + pane.visibleCssTop + pane.visibleCssHeight / 2,
    }]));
  });
  const kept = await page.evaluate(() => window._cellucidViewer.getSnapshotViews()[0].id);
  const centre = centres[kept];
  await page.mouse.move(centre.x, centre.y);
  await page.mouse.down();
  await page.mouse.move(centre.x + 30, centre.y + 12, { steps: 3 });
  await expect.poll(() => page.evaluate(() => window._cellucidViewer.getFrameScheduleState().settled)).toBe(true);
  expect(await page.evaluate(async () => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    await getActions().idle();
    return window.__observed.filter(item => item.type === 'camera.set').length;
  })).toBe(0);
  await page.mouse.move(centre.x + 60, centre.y + 25, { steps: 3 });
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => window.__observed.filter(item => item.type === 'camera.set').length)).toBe(1);
  await waitForPageAtRest(page);
  const gesture = await page.evaluate(() => {
    const viewer = window._cellucidViewer;
    const kept = viewer.getSnapshotViews()[0].id;
    return {
      observed: window.__observed.filter(item => item.type === 'camera.set'),
      camera: viewer.getViewCameraState(kept),
    };
  });
  expect(gesture.observed).toEqual([{ type: 'camera.set', params: { view: 'View 2', camera: gesture.camera }, origin: 'user' }]);

  // A dispatched camera change is its own step: a settle it causes later
  // observes exactly the camera the action left, which the history compares
  // with what it shows and records nothing for.
  for (const [type, params] of [
    ['camera.reset', { view: 'View 2' }],
    ['camera.set', { view: 'View 2', camera: gesture.camera }],
  ]) {
    await page.evaluate(() => { window.__observed.length = 0; });
    const left = await page.evaluate(async ({ type, params }) => {
      const { getActions } = await import('/assets/js/app/actions/index.js');
      await getActions().dispatch(type, params);
      const viewer = window._cellucidViewer;
      return viewer.getViewCameraState(viewer.getSnapshotViews()[0].id);
    }, { type, params });
    await waitForPageAtRest(page);
    const after = await page.evaluate(() => window.__observed.filter(item => item.type === 'camera.set'));
    for (const record of after) expect(record.params).toEqual({ view: 'View 2', camera: left });
    expect(after.length).toBeLessThanOrEqual(1);
  }

  // A click on the live pane selects it: the viewer focuses it first, the
  // step is observed.
  await page.evaluate(() => { window.__observed.length = 0; });
  await page.mouse.click(centres.live.x, centres.live.y);
  await expect.poll(() => page.evaluate(() => window.__observed.filter(item => item.type === 'view.focus'))).toEqual([
    { type: 'view.focus', params: { view: 'View 1' }, origin: 'user' },
  ]);
  expect(await page.evaluate(() => window._cellucidState.getActiveViewId())).toBe('live');
  expect(errors).toEqual([]);
});

test('what is pressed right after Keep view is of the kept view, and Undo takes it back one press at a time', async ({ page }) => {
  const errors = observeProductErrors(page);
  await openDataset(page, {
    obs: { group: { codes: Int8Array.from({ length: CELL_COUNT }, (_, cell) => cell % 2), categories: ['alpha', 'beta'] } },
  });
  await waitForHistory(page);
  await page.locator('#categorical-field').selectOption({ label: 'group' });
  await expect(page.locator('.legend-item')).toHaveCount(2);
  await whenActionsDone(page);
  /** What each open view has: its dimension, the cells it shows, its navigation mode, its labels; and the one in focus. */
  const views = () => page.evaluate(() => {
    const viewer = window._cellucidViewer;
    const state = window._cellucidState;
    const ids = [...(viewer.getLiveViewHidden() ? [] : ['live']), ...viewer.getSnapshotViews().map(view => view.id)];
    return {
      focus: ids.indexOf(state.getActiveViewId()) + 1,
      views: ids.map(id => [
        state.getViewDimensionLevel(id), viewer.getViewTransparency(id).reduce((shown, alpha) => shown + (alpha > 0 ? 1 : 0), 0),
        viewer.getViewNavigationMode(id), viewer.getCentroidFlags(id).labels,
      ]),
    };
  });
  const before = (await views()).views[0];
  expect(before.slice(0, 2)).toEqual([3, CELL_COUNT]);

  // In one turn of the page, so nothing of the kept view is there yet: as a person meets it while a large dataset's is made.
  await page.evaluate(() => {
    const choose = (select, value) => {
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    };
    document.getElementById('split-keep-view-btn').click();
    document.getElementById('map-2d').click();
    document.querySelector('.legend-item .legend-checkbox').click();
    choose(document.getElementById('navigation-mode'), 'free');
    document.getElementById('toggle-centroid-labels').click();
  });
  await expect.poll(views).toEqual({ focus: 2, views: [before, [2, CELL_COUNT / 2, 'free', true]] });
  await whenActionsDone(page);
  await expect(page.locator('#filter-count')).toHaveText(`Showing ${CELL_COUNT / 2} of ${CELL_COUNT} cells`);
  await expect(page.locator('#navigation-mode')).toHaveValue('free');
  await expectMapOf(page, 2);

  // The last press first, the view last. A view in 2-D is moved in its plane until the person says otherwise.
  const undo = page.locator('#history-undo-btn');
  await undo.click();
  await expect.poll(async () => (await views()).views[1]).toEqual([2, CELL_COUNT / 2, 'free', false]);
  await undo.click();
  await expect.poll(async () => (await views()).views[1]).toEqual([2, CELL_COUNT / 2, 'planar', false]);
  await undo.click();
  await expect.poll(async () => (await views()).views[1]).toEqual([2, CELL_COUNT, 'planar', false]);
  await undo.click();
  await expect.poll(async () => (await views()).views[1]).toEqual(before);
  await undo.click();
  await expect.poll(views).toEqual({ focus: 1, views: [before] });
  expect(errors).toEqual([]);
});
