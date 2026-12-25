/**
 * The pick of one cell on the plot (`app/ui/modules/cell-pick.js` over
 * `rendering/viewer.js` `armCellPick`) and the root marker
 * (`rendering/overlays/cell-marker/`), walked as a person does in each
 * engine: a click picks the cell under the pointer and the marker rings it;
 * a drag turns the view and picks nothing; Escape cancels and leaves select
 * mode on; with select mode and the lasso on, the click picks and draws no
 * lasso, and the next press is a lasso again; in a grid, a click in the 3-D
 * pane picks the same cell as a click on it in the 2-D one; a tap picks, a
 * second finger picks nothing; another dataset ends the pick.
 *
 * The first cases arm the pick through the module, as a form does. The
 * root form's cases walk a Compute row whose method takes a root
 * (`app/compute/ui/family-row.js` with the example method): its
 * line says a root is needed; a category's earliest cell is marked once the
 * price resolves it; Pick on the plot takes the cell clicked, with its
 * category, and marks it; By name finds a cell by its obs name in the
 * reader; the pick ends when the row closes and when the dataset changes.
 *
 * WebKit on a Mac: Mission Control or a Space slide during a local run
 * breaks pointer input; a failure there is read with the Dock's
 * window-move log, never retried.
 */
import { expect, test } from './helpers/test.mjs';
import { appUrl } from './helpers/origins.mjs';
import { expectStarted } from './helpers/start.mjs';
import { openCollapsedPanels } from './helpers/panels.mjs';
import { installMultiDimensionFixture } from './helpers/multi-dimension-fixture.mjs';
import { readyForGesture } from './helpers/selection-gesture.mjs';
import { loadSyntheticDataset } from './helpers/synthetic-dataset.mjs';
import { decodePng } from './helpers/png-pixels.mjs';
import { WITHOUT_NOTICES } from './helpers/what-pages-said.mjs';
import { expectPriced, openRows } from './helpers/compute-rows.mjs';
import { showMap } from './helpers/shown-map.mjs';

const ROOT = appUrl('/tests/browser/fixtures/generated-compute-cell-pick/');
const DATASET_ID = 'compute-cell-pick';
const CELL_COUNT = 300;
/** The ring's radius and stroke, in CSS pixels (`cell-marker-overlay.js` `CELL_MARKER_RING`). */
const RING = { radius: 7, stroke: 2 };

async function openDataset(page) {
  await installMultiDimensionFixture(page, {
    root: ROOT, datasetId: DATASET_ID, name: 'Cell pick fixture', cellCount: CELL_COUNT,
  });
  await page.goto(`/?sampleCatalog=${encodeURIComponent(ROOT)}&dataset=${DATASET_ID}`, { waitUntil: 'domcontentloaded' });
  await expectStarted(page);
  await openCollapsedPanels(page);
  await expect(page.locator('#dataset-name')).toHaveText('Cell pick fixture');
  await showMap(page, 3);
  await readyForGesture(page);
}

/**
 * Ask for a pick through the page's module, as a form does: what it hears
 * is kept in `window.__pick` (the sentences said, the cell picked, the ends).
 * `refuse` names an original position the form refuses.
 */
function armPick(page, { refuse = null } = {}) {
  return page.evaluate(async refused => {
    const { requestCellPick } = await import('/assets/js/app/ui/modules/cell-pick.js');
    const heard = { said: [], picked: null, ended: [] };
    window.__pick = heard;
    window.__pickHandle = requestCellPick({
      viewer: window._cellucidViewer,
      state: window._cellucidState,
      label: 'Root',
      accept: original => (original === refused ? 'That cell is not one the form takes.' : null),
      onPicked: picked => { heard.picked = picked; },
      onEnded: reason => { heard.ended.push(reason); },
      announce: sentence => { heard.said.push(sentence); },
    });
  }, refuse);
}

const heard = page => page.evaluate(() => JSON.parse(JSON.stringify(window.__pick)));

/**
 * Canvas points over cells, by view: for each cell of each view (or of the
 * one named), the middle of the points of a grid that pick it, when that
 * middle picks it too, with the cell's open position; the cells most of
 * whose sprite is uncovered (the most points) first, their middle the
 * sprite's centre.
 */
function findCells(page, viewId = null) {
  return page.evaluate(wanted => {
    const viewer = window._cellucidViewer;
    const canvas = document.getElementById('glcanvas');
    const box = canvas.getBoundingClientRect();
    const hits = new Map();
    // The grid is read with the viewer's own pick; only the middles found
    // are asked whether the canvas is what is there (a panel may cover it),
    // which is the costly question in WebKit.
    for (let y = Math.ceil(box.top) + 20; y < box.bottom - 20; y += 3) {
      for (let x = Math.ceil(box.left) + 20; x < box.right - 20; x += 3) {
        const record = viewer.pickCellRecordAtScreen(x, y);
        if (record === null || (wanted !== null && record.viewId !== wanted)) continue;
        const key = `${record.viewId}:${record.cellIndex}`;
        const hit = hits.get(key) ?? { viewId: record.viewId, cellIndex: record.cellIndex, x: 0, y: 0, count: 0 };
        hit.x += x;
        hit.y += y;
        hit.count += 1;
        hits.set(key, hit);
      }
    }
    const found = [];
    for (const hit of hits.values()) {
      const x = Math.round(hit.x / hit.count);
      const y = Math.round(hit.y / hit.count);
      const record = viewer.pickCellRecordAtScreen(x, y);
      if (record?.viewId === hit.viewId && record.cellIndex === hit.cellIndex && document.elementFromPoint(x, y) === canvas) {
        found.push({ x, y, viewId: hit.viewId, cellIndex: hit.cellIndex, count: hit.count });
      }
    }
    return found.sort((a, b) => b.count - a.count);
  }, viewId);
}

/** A point over a cell (in `viewId`, when named). */
async function findCell(page, viewId = null) {
  const cells = await findCells(page, viewId);
  expect(cells.length).toBeGreaterThan(0);
  return cells[0];
}

/** The original position of open cell `cellIndex`. */
const originalOf = (page, cellIndex) => page.evaluate(index => window._cellucidState.cellIdentity.originalAt(index), cellIndex);

const isArmed = page => page.evaluate(() => window._cellucidViewer.isCellPickArmed());

/** A screenshot of the canvas, decoded, with the device pixels a CSS pixel. */
async function canvasPixels(page) {
  await readyForGesture(page);
  const ratio = await page.evaluate(() => window.devicePixelRatio);
  const box = await page.locator('#glcanvas').boundingBox();
  const image = decodePng(await page.locator('#glcanvas').screenshot(WITHOUT_NOTICES));
  return { ...image, ratio, box };
}

test('a click picks the cell under it and the marker rings it; a refused cell is said and the pick stays armed', async ({ page }) => {
  await openDataset(page);

  await test.step('a click picks the cell under the pointer, by its original position, and says so', async () => {
    const cell = await findCell(page);
    await armPick(page);
    expect((await heard(page)).said).toEqual(['Root: click a cell in any view. Escape cancels.']);
    expect(await page.locator('#glcanvas').evaluate(canvas => getComputedStyle(canvas).cursor)).toBe('crosshair');
    await page.mouse.click(cell.x, cell.y);
    const after = await heard(page);
    expect(after.picked).toEqual({ original: await originalOf(page, cell.cellIndex), viewId: cell.viewId });
    expect(after.ended).toEqual(['picked']);
    expect(await isArmed(page)).toBe(false);
    expect(await page.locator('#glcanvas').evaluate(canvas => canvas.classList.contains('picking-cell'))).toBe(false);
  });

  await test.step('the marker rings the picked cell in the ink, at its radius', async () => {
    const cell = await findCell(page);
    const before = await canvasPixels(page);
    await page.evaluate(async original => {
      const { markCell } = await import('/assets/js/app/ui/modules/cell-pick.js');
      markCell({ viewer: window._cellucidViewer, state: window._cellucidState }, 'spec', original);
    }, await originalOf(page, cell.cellIndex));
    const after = await canvasPixels(page);
    expect(after.width).toBe(before.width);
    // The background is light, so the ink is black. Near the cell clicked,
    // the pixels the marker turned exactly black are its ring and its dot:
    // their mean is its centre.
    const at = (x, y) => (y * after.width + x) * after.channels;
    const ink = (image, x, y) => {
      const index = at(x, y);
      return image.pixels[index] === 0 && image.pixels[index + 1] === 0 && image.pixels[index + 2] === 0;
    };
    const clickX = (cell.x - after.box.x) * after.ratio;
    const clickY = (cell.y - after.box.y) * after.ratio;
    const reach = 24 * after.ratio;
    const marked = [];
    for (let y = Math.max(0, Math.floor(clickY - reach)); y < Math.min(after.height, clickY + reach); y++) {
      for (let x = Math.max(0, Math.floor(clickX - reach)); x < Math.min(after.width, clickX + reach); x++) {
        if (ink(after, x, y) && !ink(before, x, y)) marked.push([x, y]);
      }
    }
    expect(marked.length).toBeGreaterThan(0);
    const centreX = marked.reduce((sum, [x]) => sum + x, 0) / marked.length;
    const centreY = marked.reduce((sum, [, y]) => sum + y, 0) / marked.length;
    // On the cell clicked: the click was at the centre of its uncovered sprite.
    expect(Math.hypot(centreX - clickX, centreY - clickY) / after.ratio).toBeLessThan(2);
    // Nothing of it reaches past the ring and its halo.
    const outer = (RING.radius + 1.5) * after.ratio;
    expect(marked.filter(([x, y]) => Math.hypot(x - centreX, y - centreY) > outer)).toEqual([]);
    // The stroke is a band of whole pixels in the ink on every side, at its
    // radius (a pixel wholly inside the band is the ink, exactly); so is the dot.
    const cx = Math.round(centreX);
    const cy = Math.round(centreY);
    const band = [Math.floor((RING.radius - RING.stroke) * after.ratio), Math.ceil(RING.radius * after.ratio)];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const hits = [];
      for (let step = band[0]; step <= band[1]; step++) {
        if (ink(after, cx + dx * step, cy + dy * step)) hits.push(step);
      }
      expect(hits.length, `the ring towards ${dx},${dy}`).toBeGreaterThan(0);
    }
    expect([[0, 0], [1, 0], [0, 1], [-1, 0], [0, -1]].some(([dx, dy]) => ink(after, cx + dx, cy + dy)), 'the dot').toBe(true);
    await page.evaluate(() => window._cellucidViewer.setCellMarker('spec', null));
  });

  await test.step('a refused cell is said and the pick stays armed', async () => {
    const cell = await findCell(page);
    await armPick(page, { refuse: await originalOf(page, cell.cellIndex) });
    await page.mouse.click(cell.x, cell.y);
    const after = await heard(page);
    expect(after.said.at(-1)).toBe('That cell is not one the form takes.');
    expect(after.picked).toBeNull();
    expect(await isArmed(page)).toBe(true);
    await page.evaluate(() => window.__pickHandle.cancel());
    expect((await heard(page)).ended).toEqual(['cancelled']);
  });
});

test('a drag turns the view and picks nothing; Escape cancels and leaves select mode on; with the lasso on, the click draws no lasso', async ({ page }) => {
  await openDataset(page);

  await test.step('a drag past the slop turns the view and picks nothing; the click after it picks', async () => {
    const cell = await findCell(page);
    await armPick(page);
    const camera = await page.evaluate(() => JSON.stringify(window._cellucidViewer.getCameraState()));
    await page.mouse.move(cell.x, cell.y);
    await page.mouse.down();
    await page.mouse.move(cell.x + 30, cell.y + 10, { steps: 4 });
    await page.mouse.up();
    expect(await page.evaluate(() => JSON.stringify(window._cellucidViewer.getCameraState()))).not.toBe(camera);
    expect((await heard(page)).picked).toBeNull();
    expect(await isArmed(page)).toBe(true);
    await readyForGesture(page);
    const again = await findCell(page);
    await page.mouse.click(again.x, again.y);
    expect((await heard(page)).picked).toEqual({ original: await originalOf(page, again.cellIndex), viewId: again.viewId });
  });

  await test.step('with select mode and the lasso on, Escape cancels the pick and leaves select mode on', async () => {
    await page.locator('.highlight-mode-btn[data-mode="lasso"]').click();
    await page.locator('#highlight-select-mode').click();
    await expect(page.locator('#highlight-select-mode')).toHaveAttribute('aria-checked', 'true');
    await readyForGesture(page);
    await armPick(page);
    await page.locator('#glcanvas').focus();
    await page.keyboard.press('Escape');
    const after = await heard(page);
    expect(after.ended).toEqual(['escape']);
    expect(after.said.at(-1)).toBe('Root unchanged.');
    expect(await isArmed(page)).toBe(false);
    await expect(page.locator('#highlight-select-mode')).toHaveAttribute('aria-checked', 'true');
    expect(await page.locator('#glcanvas').evaluate(canvas => canvas.classList.contains('picking-cell'))).toBe(false);
  });

  await test.step('with select mode and the lasso on, a click picks and draws no lasso; the next press is a lasso', async () => {
    const cell = await findCell(page);
    await armPick(page);
    await page.mouse.move(cell.x, cell.y);
    await page.mouse.down();
    expect(await page.evaluate(() => window._cellucidViewer.isSelectionGestureActive())).toBe(false);
    await page.mouse.up();
    expect((await heard(page)).picked).toEqual({ original: await originalOf(page, cell.cellIndex), viewId: cell.viewId });
    await expect(page.locator('#lasso-step-controls')).toHaveCount(0);
    // The next press draws a lasso: around the cell, added to the selection
    // (intersected with none, it would change nothing and leave no step).
    await page.locator('#highlight-select-combine-union').click();
    await readyForGesture(page);
    await page.mouse.move(cell.x - 15, cell.y - 15);
    await page.mouse.down();
    expect(await page.evaluate(() => window._cellucidViewer.isSelectionGestureActive())).toBe(true);
    await page.mouse.move(cell.x + 15, cell.y - 15, { steps: 2 });
    await page.mouse.move(cell.x + 15, cell.y + 15, { steps: 2 });
    await page.mouse.move(cell.x - 15, cell.y + 15, { steps: 2 });
    await page.mouse.up();
    await expect(page.locator('#lasso-step-controls')).toBeAttached();
  });
});

test('in a grid, a click in the 3-D pane picks the same cell as a click on it in the 2-D one', async ({ page }) => {
  await openDataset(page);
  const kept = await page.evaluate(async () => {
    const { getActions } = await import('/assets/js/app/actions/index.js');
    const actions = getActions();
    await actions.dispatch('view.keep', {});
    await actions.dispatch('view.embedding.set', { view: 'View 2', embedding: { key: 'X_umap_3d', columns: [0, 1, 2] } });
    const id = window._cellucidViewer.getSnapshotViews()[0].id;
    return { id, dimension: window._cellucidViewer.getViewDimension(id) };
  });
  expect(kept.dimension).toBe(3);
  await readyForGesture(page);
  const inLive = new Map((await findCells(page, 'live')).map(point => [point.cellIndex, point]));
  const inKept = (await findCells(page, kept.id)).find(point => inLive.has(point.cellIndex));
  expect(inKept).toBeDefined();

  await armPick(page);
  await page.mouse.click(inKept.x, inKept.y);
  const fromKept = (await heard(page)).picked;
  expect(fromKept).toEqual({ original: await originalOf(page, inKept.cellIndex), viewId: kept.id });

  await readyForGesture(page);
  const live = (await findCells(page, 'live')).find(point => point.cellIndex === inKept.cellIndex);
  expect(live).toBeDefined();
  await armPick(page);
  await page.mouse.click(live.x, live.y);
  expect((await heard(page)).picked).toEqual({ original: fromKept.original, viewId: 'live' });
});

test.describe('touch', () => {
  test.use({ hasTouch: true });

  test('a tap picks; a second finger during the press picks nothing; another dataset ends the pick', async ({ page }) => {
    await openDataset(page);
    const cell = await findCell(page);
    // Touch events of `steps` ([type, pointerId, dx]), in order, dispatched in one task.
    const touch = steps => page.evaluate(({ x, y, list }) => {
      for (const [type, pointerId, dx] of list) {
        document.getElementById('glcanvas').dispatchEvent(new PointerEvent(type, {
          bubbles: true, cancelable: true, pointerType: 'touch', pointerId, isPrimary: pointerId === 21 || pointerId === 31,
          clientX: x + dx, clientY: y,
        }));
      }
    }, { x: cell.x, y: cell.y, list: steps });

    await armPick(page);
    await touch([['pointerdown', 21, 0], ['pointerdown', 22, 60], ['pointerup', 22, 60], ['pointerup', 21, 0]]);
    expect((await heard(page)).picked).toBeNull();
    expect(await isArmed(page)).toBe(true);

    await readyForGesture(page);
    const still = await findCell(page);
    await page.evaluate(({ x, y }) => {
      for (const type of ['pointerdown', 'pointerup']) {
        document.getElementById('glcanvas').dispatchEvent(new PointerEvent(type, {
          bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 31, isPrimary: true, clientX: x, clientY: y,
        }));
      }
    }, still);
    expect((await heard(page)).picked).toEqual({ original: await originalOf(page, still.cellIndex), viewId: still.viewId });

    await armPick(page);
    await loadSyntheticDataset(page, { pointCount: 2_000, pattern: 'uniform' });
    expect((await heard(page)).ended).toEqual(['dataset']);
    expect(await isArmed(page)).toBe(false);
  });
});

/**
 * Mount a Compute row of one method, the example method (with a root,
 * terminal states and, `withPseudotime`, a pseudotime), in the
 * Clustering panel, with the page's own viewer, state, data and reader, as
 * `window.__rootRow` (its family `root-example`, or `time-example` with the
 * pseudotime). Its price stands in for one (the example has no action):
 * every record costs the same, and a root left to the earliest cell of its
 * category resolves to cell 9. Every mark the viewer is asked for is kept
 * in `window.__marks`.
 */
function mountRootRow(page, { withPseudotime = false } = {}) {
  return page.evaluate(async withTime => {
    const { createFamilyRow } = await import('/assets/js/app/compute/ui/family-row.js');
    const { sharedTipKey } = await import('/assets/js/app/compute/methods/define-method.js');
    const { defineExample } = await import('/tests/helpers/define-example.mjs');
    const { EXAMPLE_SPEC } = await import('/tests/helpers/compute-example-method.mjs');
    const { getDataSourceManager } = await import('/assets/js/data/data-source-manager.js');
    const method = defineExample({
      ...EXAMPLE_SPEC,
      options: EXAMPLE_SPEC.options.filter(option => withTime || option.kind !== 'pseudotime').map(option => ({ ...option, tip: sharedTipKey('cells') })),
      inputs: EXAMPLE_SPEC.inputs.filter(input => withTime || input.kind !== 'pseudotime'),
    });
    const manager = getDataSourceManager();
    const viewer = window._cellucidViewer;
    if (window.__marks === undefined) {
      window.__marks = [];
      const set = viewer.setCellMarker.bind(viewer);
      viewer.setCellMarker = (key, cell) => {
        window.__marks.push([key, cell]);
        return set(key, cell);
      };
    }
    const price = record => ({
      steps: [{ method: method.id, title: method.title, why: 'asked', reuse: false, ms: 1000 }],
      cells: window._cellucidState.pointCount, ms: 1000, estimated: false, limit: null, smaller: null, passedOver: [], inputsApart: [], inputsStale: [], instead: {},
      resolved: record.root === null ? {} : { root: { ...record.root, cell: record.root.cell ?? 9, rule: record.root.cell === null ? 'earliest' : 'picked' } },
      reads: null, genes: null, passes: 0, downloads: [], downloadBytes: 0, keptBytes: 0, keepsBytes: 0, peakBytes: 0, workers: 1, fetchBytes: 0,
    });
    const compute = window._cellucidCompute;
    const row = createFamilyRow({
      family: { id: withTime ? 'time-example' : 'root-example', title: 'Root example', tip: sharedTipKey('cells'), methods: [method] },
      compute: { ...compute, priceRun: async (type, record) => price(record) },
      actions: window._cellucidActions,
      state: window._cellucidState,
      computed: window._cellucidComputed,
      getDataLayer: () => window._comparisonModule.dataLayer,
      getHistory: () => null,
      viewer,
      getAdapter: () => manager.getSource(manager.getCurrentSourceType()).getAnnDataSource(manager.getCurrentDatasetId()).getAdapter(),
      refreshView: () => {},
    });
    const host = document.createElement('div');
    host.className = 'compute-root-example';
    document.querySelector('#analysis-panel-clustering').append(host);
    row.mount(host);
    window.__rootRow = row;
  }, withPseudotime);
}

test('the root form: Needs a root; a category\'s earliest cell marked once priced; a cell picked or found by name, marked; the pick ends with the row and with the dataset', async ({ page }) => {
  test.setTimeout(150_000);
  const { header } = await openRows(page, 'compute-cell-pick-form');
  await header('clustering').click();
  await mountRootRow(page);
  const row = page.locator('.compute-root-example .compute-family');
  const root = row.locator('[data-option="root"]');
  const status = row.locator('.compute-status');
  const run = row.getByRole('button', { name: 'Run example set' });
  const pick = root.getByRole('button', { name: 'Pick on the plot' });
  const state = root.locator('.options-cell-state');
  const KEY = 'root-form:root-example';
  const lastMark = () => page.evaluate(key => window.__marks.filter(([who]) => who === key).at(-1)?.[1] ?? null, KEY);
  const openOf = original => page.evaluate(cell => window._cellucidState.cellIdentity.openPositionsOf([cell])[0], original);
  /** The category of open cell `index` in cell_type, as the legend shows it. */
  const categoryOf = index => page.evaluate(at => {
    const field = window._cellucidState.obsData.fields.find(each => each.key === 'cell_type');
    return String(field.categories[field.codes[at]]);
  }, index);

  await test.step('nothing chosen: the line says a root is needed, and Run is off with the same words', async () => {
    await expect(status).toHaveAttribute('data-needs', 'root');
    await expect(run).toBeDisabled();
    await expect(run).toHaveAttribute('title', 'Root is needed: a category (its earliest cell) or one cell of it.');
    await expect(root.getByRole('combobox', { name: 'Root: field' })).toHaveValue('cell_type');
  });

  await test.step('a category: priced, and the earliest cell the price resolved is marked', async () => {
    await root.getByRole('combobox', { name: 'Root: category' }).selectOption('B cells');
    await expectPriced(status, { cells: 300 });
    await expect(run).toBeEnabled();
    await expect.poll(lastMark).toBe(await openOf(9));
    await expect(state).toHaveText('Earliest cell');
  });

  await test.step('Pick on the plot: the cell clicked, with its category, marked', async () => {
    await readyForGesture(page);
    const cell = await findCell(page);
    await pick.click();
    await expect(pick).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#glcanvas')).toHaveClass(/picking-cell/);
    await page.mouse.click(cell.x, cell.y);
    await expect(pick).toHaveAttribute('aria-pressed', 'false');
    await expect(state).toHaveText('Picked cell');
    const original = await originalOf(page, cell.cellIndex);
    const category = await categoryOf(cell.cellIndex);
    await expect(root.getByRole('combobox', { name: 'Root: category' })).toHaveValue(category);
    await expect(root.locator('[aria-live="polite"]')).toHaveText(`Root: a cell of ${category} (cell_type).`);
    await expect.poll(lastMark).toBe(cell.cellIndex);
    await expect(root.locator('.options-cell-now')).toHaveText(`Root: cell ${original} (cell${original}), of ${category} (cell_type), picked on the plot.`);
  });

  await test.step('By name: an obs name finds its cell in the reader; a name no cell has is refused', async () => {
    await root.getByRole('button', { name: 'By name' }).click();
    const input = root.getByRole('textbox', { name: 'Root: cell name' });
    await input.fill('no such cell');
    await input.press('Enter');
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    await input.fill('cell123');
    await input.press('Enter');
    await expect(state).toHaveText('Named cell');
    await expect(root.getByRole('combobox', { name: 'Root: category' })).toHaveValue(await categoryOf(await openOf(123)));
    await expect.poll(lastMark).toBe(await openOf(123));
  });

  await test.step('the pick ends when the row closes: nothing armed, nothing marked', async () => {
    await pick.click();
    await expect(pick).toHaveAttribute('aria-pressed', 'true');
    expect(await isArmed(page)).toBe(true);
    await page.evaluate(() => window.__rootRow.unmount());
    expect(await isArmed(page)).toBe(false);
    expect(await lastMark()).toBeNull();
    await expect(page.locator('#glcanvas')).not.toHaveClass(/picking-cell/);
  });

  await test.step('a method that also reads a pseudotime, on a dataset with none: Needs a pseudotime once a root is chosen', async () => {
    await page.evaluate(() => document.querySelector('.compute-root-example').remove());
    await mountRootRow(page, { withPseudotime: true });
    const timed = page.locator('.compute-root-example .compute-family');
    await expect(timed.locator('.compute-status')).toHaveAttribute('data-needs', 'root');
    const category = timed.locator('[data-option="root"]').getByRole('combobox', { name: 'Root: category' });
    await category.selectOption({ index: 1 });
    await expect(timed.locator('.compute-status')).toHaveAttribute('data-needs', 'pseudotime');
    await expect(timed.getByRole('button', { name: 'Run example set' })).toHaveAttribute('title', /^Example set reads a pseudotime, and this dataset has none computed or stored/);
    // Automatic finds none; what may be named are the dataset's numbers, here only columns of its obsm arrays.
    const offered = await timed.getByRole('combobox', { name: 'Pseudotime', exact: true }).locator('option').allTextContents();
    expect(offered[0]).toBe('Automatic: none');
    expect(offered.slice(1).filter(name => !/^[A-Za-z_]+\[\d+\]$/.test(name))).toEqual([]);
    await page.evaluate(() => window.__rootRow.unmount());
  });

  await test.step('the pick ends when the dataset changes: the button is no longer pressed', async () => {
    await page.evaluate(() => {
      const host = document.querySelector('.compute-root-example');
      window.__rootRow.mount(host);
    });
    await pick.click();
    await expect(pick).toHaveAttribute('aria-pressed', 'true');
    // The Analysis panel draws its rows anew for the new dataset: the button is held as it was, wherever it is.
    const button = await pick.elementHandle();
    await loadSyntheticDataset(page, { pointCount: 2_000, pattern: 'uniform' });
    expect(await isArmed(page)).toBe(false);
    expect(await button.getAttribute('aria-pressed')).toBe('false');
    await page.evaluate(() => window.__rootRow.unmount());
  });
});
