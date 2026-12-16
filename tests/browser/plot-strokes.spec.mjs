/**
 * Strokes drawn on the plot (`rendering/stroke-gesture.js` through
 * `viewer.armStrokes`), walked as a person draws them in each engine: armed,
 * a drag across the plot draws a line on the overlay and hands the stroke
 * over with its pane; the stroke's band holds the cells the engine draws
 * beside the line, each on its side, in the 2-D view and in a 3-D pane of a
 * grid (each read in its own pane's projection); a region encloses the
 * cells drawn inside it and the cells near a vertex are those drawn there;
 * the overlay is in no picture of the view; Escape cancels the stroke under way and then ends the
 * strokes, leaving select mode on; choosing a highlight tool, and arming a
 * cell pick, end them.
 *
 * The page arms the strokes as the drawing mode will; what a stroke selects
 * is asked of its projection in the page (`StrokeBandHitTest`), against the
 * cells the viewer's own pick finds under the pointer.
 *
 * WebKit on a Mac: Mission Control or a Space slide during a local run
 * breaks pointer input; a failure there is read with the Dock's
 * window-move log, never retried.
 */
import { expect, test } from './helpers/test.mjs';
import { appUrl } from './helpers/origins.mjs';
import { dismissWelcome } from './helpers/welcome.mjs';
import { openCollapsedPanels } from './helpers/panels.mjs';
import { installMultiDimensionFixture } from './helpers/multi-dimension-fixture.mjs';
import { readyForGesture } from './helpers/selection-gesture.mjs';
import { act } from './helpers/compute-rows.mjs';

const ROOT = appUrl('/tests/browser/fixtures/generated-plot-strokes/');
const DATASET_ID = 'plot-strokes';
const CELL_COUNT = 3000;
/** The band a cut reads either side of its line, in CSS pixels. */
const BAND_PX = 24;
/**
 * Sprites drawn small and of one size at every depth, so where the viewer's
 * pick finds a cell is where it is drawn, to within a pixel or two.
 */
const SPRITE_PX = 4;
/**
 * How far a cell's found centre may lie from where it is drawn: the middle
 * of the pixels that pick it, read every pixel; a sprite half under another
 * is found off its centre by up to its radius.
 */
const FOUND_PX = SPRITE_PX / 2 + 1;
/**
 * Each test's fence: its steps wait on the page's frames (each click, each
 * mouse move, each wait for rest), and a hosted macOS Firefox runner draws a
 * frame every one to two seconds (developer doc 38, "Browser specs: waiting
 * for state").
 */
const TEST_TIMEOUT_MS = 240_000;

async function openDataset(page) {
  await installMultiDimensionFixture(page, {
    root: ROOT, datasetId: DATASET_ID, name: 'Plot strokes fixture', cellCount: CELL_COUNT,
  });
  await page.goto(`/?sampleCatalog=${encodeURIComponent(ROOT)}&dataset=${DATASET_ID}`, { waitUntil: 'domcontentloaded' });
  await dismissWelcome(page);
  await openCollapsedPanels(page);
  await expect(page.locator('#dataset-name')).toHaveText('Plot strokes fixture');
  await act(page, 'view.embedding.set', { view: 'View 1', embedding: { key: 'X_umap_2d', columns: [0, 1] } });
  await page.evaluate(size => {
    window._cellucidViewer.setSizeAttenuation(0);
    window._cellucidViewer.setPointSize(size);
  }, SPRITE_PX);
  await readyForGesture(page);
}

/**
 * Arm strokes as the drawing mode does: what they hear is kept in
 * `window.__strokes` (the strokes, by their pane and vertices; the cancels;
 * the ends), and the last stroke itself in `window.__lastStroke`.
 */
function armStrokes(page, mode = 'line') {
  return page.evaluate(shape => {
    const heard = { strokes: [], cancels: 0, ended: [] };
    window.__strokes = heard;
    window.__strokeHandle = window._cellucidViewer.armStrokes({
      mode: shape,
      onStroke: stroke => {
        window.__lastStroke = stroke;
        heard.strokes.push({ viewId: stroke.viewId, mode: stroke.mode, points: stroke.points.map(point => ({ ...point })) });
      },
      onCancel: () => { heard.cancels += 1; },
      onEnd: reason => { heard.ended.push(reason); },
    });
  }, mode);
}

const heard = page => page.evaluate(() => JSON.parse(JSON.stringify(window.__strokes)));
const isArmed = page => page.evaluate(() => window._cellucidViewer.isStrokesArmed());

/**
 * Cells drawn in `viewId`, each at the middle of the points of a grid of
 * `step` pixels over `area` (the canvas, when null) that pick it (when that
 * middle picks it too and the canvas is what is there), in client pixels.
 */
function findCells(page, viewId, { step = 3, area = null } = {}) {
  return page.evaluate(({ wanted, step, area }) => {
    const viewer = window._cellucidViewer;
    const canvas = document.getElementById('glcanvas');
    const box = canvas.getBoundingClientRect();
    const top = Math.max(Math.ceil(box.top) + 20, area?.top ?? -Infinity);
    const bottom = Math.min(box.bottom - 20, area?.bottom ?? Infinity);
    const left = Math.max(Math.ceil(box.left) + 20, area?.left ?? -Infinity);
    const right = Math.min(box.right - 20, area?.right ?? Infinity);
    const hits = new Map();
    for (let y = Math.ceil(top); y < bottom; y += step) {
      for (let x = Math.ceil(left); x < right; x += step) {
        const record = viewer.pickCellRecordAtScreen(x, y);
        if (record === null || record.viewId !== wanted) continue;
        const hit = hits.get(record.cellIndex) ?? { cellIndex: record.cellIndex, x: 0, y: 0, count: 0 };
        hit.x += x;
        hit.y += y;
        hit.count += 1;
        hits.set(record.cellIndex, hit);
      }
    }
    const found = [];
    for (const hit of hits.values()) {
      const x = hit.x / hit.count;
      const y = hit.y / hit.count;
      const record = viewer.pickCellRecordAtScreen(x, y);
      if (record?.viewId === wanted && record.cellIndex === hit.cellIndex && document.elementFromPoint(x, y) === canvas) {
        found.push({ cellIndex: hit.cellIndex, x, y });
      }
    }
    return found;
  }, { wanted: viewId, step, area });
}

/** The cells drawn in `viewId` within reach of `line`, found on a grid of every pixel. */
function cellsAround(page, viewId, line) {
  const reach = BAND_PX + 2 * FOUND_PX;
  return findCells(page, viewId, {
    step: 1, area: { top: line.y - reach, bottom: line.y + reach, left: line.from - reach, right: line.to + reach },
  });
}

/**
 * A horizontal line, drawn left to right, through the row of the plot where
 * `cells` are densest, from the first to the last of them on it (client
 * pixels).
 */
function lineThrough(cells) {
  const rows = new Map();
  for (const cell of cells) {
    const row = Math.round(cell.y / 20);
    rows.set(row, (rows.get(row) ?? 0) + 1);
  }
  const [row] = [...rows.entries()].sort((a, b) => b[1] - a[1])[0];
  const y = row * 20 + 0.5;
  const near = cells.filter(cell => Math.abs(cell.y - y) < BAND_PX).map(cell => cell.x);
  return { y, from: Math.min(...near) - 10, to: Math.max(...near) + 10 };
}

/**
 * Moves a straight edge of a stroke is drawn in: each a vertex on the edge,
 * so a few draw the same line as many. Firefox delivers each move in a frame
 * of its own, and a hosted macOS Firefox runner draws a frame every one to
 * two seconds.
 */
const EDGE_STEPS = 4;

/** Draw a line with the mouse, in steps, holding the button at its end until `whileHeld` is done. */
async function drawLine(page, { y, from, to }, whileHeld = async () => {}) {
  await page.mouse.move(from, y);
  await page.mouse.down();
  await page.mouse.move(to, y, { steps: EDGE_STEPS });
  await whileHeld();
  await page.mouse.up();
}

/**
 * The last stroke's band in the page, by side: open positions.
 */
function bandOfLastStroke(page) {
  return page.evaluate(async band => {
    const { StrokeBandHitTest, prepareInSlices } = await import('/assets/js/rendering/selection-gesture-queries.js');
    const stroke = window.__lastStroke;
    const query = new StrokeBandHitTest({ projected: stroke.projected, points: stroke.points, band });
    await prepareInSlices(query);
    const { left, right } = query.sides();
    return { left: Array.from(left), right: Array.from(right) };
  }, BAND_PX);
}

/**
 * The band holds the cells the engine draws beside the line, each on its
 * side (below a rightward line is its right hand), and none drawn clear of
 * it; cells near the band's edges, the line or its ends are not judged
 * (their found centres are a few pixels from where they are drawn).
 */
function expectBandMatchesDrawn(band, cells, line) {
  const left = new Set(band.left);
  const right = new Set(band.right);
  let judged = 0;
  for (const cell of cells) {
    if (cell.x < line.from + FOUND_PX || cell.x > line.to - FOUND_PX) continue;
    const offset = cell.y - line.y;
    const distance = Math.abs(offset);
    if (distance > FOUND_PX && distance < BAND_PX - FOUND_PX) {
      judged += 1;
      expect(offset > 0 ? right.has(cell.cellIndex) : left.has(cell.cellIndex), `cell ${cell.cellIndex}, ${offset.toFixed(1)} px from the line`).toBe(true);
      expect(offset > 0 ? left.has(cell.cellIndex) : right.has(cell.cellIndex)).toBe(false);
    } else if (distance > BAND_PX + FOUND_PX) {
      expect(left.has(cell.cellIndex) || right.has(cell.cellIndex), `cell ${cell.cellIndex} is clear of the band`).toBe(false);
    }
  }
  expect(judged).toBeGreaterThan(10);
}

/** Whether the overlay shows ink at a client point (its own pixels). */
function overlayInkAt(page, x, y) {
  return page.evaluate(({ x, y }) => {
    const overlay = document.getElementById('lasso-overlay');
    if (overlay === null || overlay.style.display === 'none') return false;
    const box = overlay.getBoundingClientRect();
    const ratio = overlay.width / box.width;
    const context = overlay.getContext('2d');
    const reach = 3;
    const data = context.getImageData(
      Math.round((x - box.left - reach) * ratio), Math.round((y - box.top - reach) * ratio),
      Math.ceil(2 * reach * ratio), Math.ceil(2 * reach * ratio),
    ).data;
    for (let index = 3; index < data.length; index += 4) if (data[index] > 0) return true;
    return false;
  }, { x, y });
}

test('a stroke across the plot is drawn on the overlay, handed over with its pane, and its band holds the cells drawn beside it; Escape cancels it, then ends the strokes; a highlight tool and a cell pick end them', async ({ page }) => {
  test.setTimeout(TEST_TIMEOUT_MS);
  await openDataset(page);
  await page.locator('.highlight-mode-btn[data-mode="lasso"]').click();
  await page.locator('#highlight-select-mode').click();
  await expect(page.locator('#highlight-select-mode')).toHaveAttribute('aria-checked', 'true');
  await readyForGesture(page);
  const line = lineThrough(await findCells(page, 'live'));
  const cells = await cellsAround(page, 'live', line);

  await test.step('armed, a drag draws a line on the overlay, no lasso, and hands the stroke over when let go', async () => {
    await armStrokes(page);
    expect(await page.locator('#glcanvas').evaluate(canvas => getComputedStyle(canvas).cursor)).toBe('crosshair');
    const camera = await page.evaluate(() => JSON.stringify(window._cellucidViewer.getCameraState()));
    await drawLine(page, line, async () => {
      expect(await page.evaluate(() => window._cellucidViewer.isSelectionGestureActive())).toBe(false);
      expect(await overlayInkAt(page, (line.from + line.to) / 2, line.y), 'the line is drawn').toBe(true);
    });
    expect(await overlayInkAt(page, (line.from + line.to) / 2, line.y), 'let go: the line is gone').toBe(false);
    expect(await page.evaluate(() => JSON.stringify(window._cellucidViewer.getCameraState()))).toBe(camera);
    const after = await heard(page);
    expect(after.strokes).toHaveLength(1);
    expect(after.strokes[0].viewId).toBe('live');
    expect(after.strokes[0].mode).toBe('line');
    const box = await page.locator('#glcanvas').boundingBox();
    const first = after.strokes[0].points[0];
    expect(Math.abs(first.x - (line.from - box.x))).toBeLessThan(1);
    expect(Math.abs(first.y - (line.y - box.y))).toBeLessThan(1);
    await expect(page.locator('#lasso-step-controls')).toHaveCount(0);
  });

  await test.step('the band holds the cells drawn beside the line, each on its side', async () => {
    expectBandMatchesDrawn(await bandOfLastStroke(page), cells, line);
  });

  await test.step('a stroke kept on the plot is in no picture of the view', async () => {
    const picture = () => act(page, 'view.picture', { source: 'screen', width: 320, height: 240 }).then(result => result.png);
    await readyForGesture(page);
    const without = await picture();
    await page.evaluate(() => window.__strokeHandle.keep(window.__lastStroke));
    expect(await overlayInkAt(page, (line.from + line.to) / 2, line.y), 'the kept line is drawn').toBe(true);
    expect(await picture()).toBe(without);
    await page.evaluate(() => window.__strokeHandle.keep(null));
  });

  await test.step('a region encloses the cells drawn inside it; the cells near its first vertex are those drawn there', async () => {
    await page.evaluate(() => window.__strokeHandle.setMode('region'));
    // Around the cell drawn nearest the middle of the line, so the region holds cells.
    const centre = (line.from + line.to) / 2;
    const anchor = cells.reduce((best, cell) => (
      Math.hypot(cell.x - centre, cell.y - line.y) < Math.hypot(best.x - centre, best.y - line.y) ? cell : best
    ));
    const middle = { x: anchor.x, y: line.y };
    const half = 40;
    // Within the cells found around the line (`cellsAround`).
    const tall = BAND_PX - FOUND_PX;
    const corners = [
      [middle.x - half, middle.y - tall], [middle.x + half, middle.y - tall],
      [middle.x + half, middle.y + tall], [middle.x - half, middle.y + tall],
    ];
    await page.mouse.move(...corners[0]);
    await page.mouse.down();
    for (const corner of [...corners.slice(1), corners[0]]) await page.mouse.move(...corner, { steps: EDGE_STEPS });
    await page.mouse.up();
    const after = await heard(page);
    expect(after.strokes.at(-1).mode).toBe('region');
    const read = await page.evaluate(async () => {
      const { LassoHitTest, nearCells, prepareInSlices } = await import('/assets/js/rendering/selection-gesture-queries.js');
      const stroke = window.__lastStroke;
      const lasso = new LassoHitTest({ projected: stroke.projected });
      await prepareInSlices(lasso);
      for (const point of stroke.points) lasso.appendVertex(point.x, point.y);
      const near = nearCells({ projected: stroke.projected, point: stroke.points[0], radius: 8 });
      return { inside: lasso.hits().toArray(), near: Array.from(near) };
    });
    const inside = new Set(read.inside);
    let judged = 0;
    for (const cell of cells) {
      const dx = Math.abs(cell.x - middle.x);
      const dy = Math.abs(cell.y - middle.y);
      if (dx < half - FOUND_PX && dy < tall - FOUND_PX) {
        judged += 1;
        expect(inside.has(cell.cellIndex), `cell ${cell.cellIndex} drawn inside`).toBe(true);
      } else if (dx > half + FOUND_PX || dy > tall + FOUND_PX) {
        expect(inside.has(cell.cellIndex), `cell ${cell.cellIndex} drawn outside`).toBe(false);
      }
    }
    expect(judged).toBeGreaterThan(0);
    // Around the corner where the region began: the cells drawn within 8 px.
    const [cornerX, cornerY] = corners[0];
    for (const cell of cells) {
      const distance = Math.hypot(cell.x - cornerX, cell.y - cornerY);
      if (distance < 8 - FOUND_PX) expect(read.near).toContain(cell.cellIndex);
      if (distance > 8 + FOUND_PX) expect(read.near).not.toContain(cell.cellIndex);
    }
    for (const cellIndex of read.near) {
      const drawn = cells.find(cell => cell.cellIndex === cellIndex);
      if (drawn !== undefined) expect(Math.hypot(drawn.x - cornerX, drawn.y - cornerY)).toBeLessThan(8 + FOUND_PX);
    }
    await page.evaluate(() => window.__strokeHandle.setMode('line'));
  });

  await test.step('Escape during a stroke cancels it; Escape then ends the strokes and leaves select mode on', async () => {
    await drawLine(page, line, async () => {
      await page.keyboard.press('Escape');
    });
    let after = await heard(page);
    expect(after.cancels).toBe(1);
    expect(after.strokes).toHaveLength(2);
    expect(await isArmed(page)).toBe(true);
    await page.locator('#glcanvas').focus();
    await page.keyboard.press('Escape');
    after = await heard(page);
    expect(after.ended).toEqual(['escape']);
    expect(await isArmed(page)).toBe(false);
    await expect(page.locator('#highlight-select-mode')).toHaveAttribute('aria-checked', 'true');
    expect(await page.locator('#glcanvas').evaluate(canvas => canvas.classList.contains('drawing-strokes'))).toBe(false);
  });

  await test.step('choosing a highlight tool ends the strokes', async () => {
    await armStrokes(page);
    await page.locator('.highlight-mode-btn[data-mode="proximity"]').click();
    await expect.poll(() => heard(page).then(after => after.ended)).toEqual(['tool']);
    expect(await isArmed(page)).toBe(false);
  });

  await test.step('a cell pick armed ends the strokes, and strokes armed end the pick', async () => {
    await armStrokes(page);
    const pickEnds = await page.evaluate(async () => {
      const { requestCellPick } = await import('/assets/js/app/ui/modules/cell-pick.js');
      const ended = [];
      window.__pickEnds = ended;
      requestCellPick({
        viewer: window._cellucidViewer, state: window._cellucidState, label: 'Root',
        accept: () => null, onPicked: () => {}, onEnded: reason => { ended.push(reason); }, announce: () => {},
      });
      return ended;
    });
    expect(pickEnds).toEqual([]);
    expect((await heard(page)).ended).toEqual(['replaced']);
    await armStrokes(page);
    expect(await page.evaluate(() => window.__pickEnds)).toEqual(['replaced']);
    expect(await page.evaluate(() => window._cellucidViewer.isCellPickArmed())).toBe(false);
    await page.evaluate(() => window.__strokeHandle.disarm());
  });
});

test('in a grid, a stroke in the 3-D pane is read in that pane\'s own projection', async ({ page }) => {
  test.setTimeout(TEST_TIMEOUT_MS);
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
  const line = lineThrough(await findCells(page, kept.id));
  const cells = await cellsAround(page, kept.id, line);
  await armStrokes(page);
  await drawLine(page, line);
  const after = await heard(page);
  expect(after.strokes).toHaveLength(1);
  expect(after.strokes[0].viewId).toBe(kept.id);
  expectBandMatchesDrawn(await bandOfLastStroke(page), cells, line);
});
