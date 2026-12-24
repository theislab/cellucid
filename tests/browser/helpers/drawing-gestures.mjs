/**
 * Drawing on the plot as a person draws (`app/compute/ui/gestures/`), for
 * the specs that walk the drawing mode: where each category of a view's
 * labeling is drawn, found by the viewer's own pick; where a line on a
 * category starts or a region in it is drawn, and the line a cut must split
 * a cluster along, both found by the pane's projection of its cells; a line
 * from one cluster into another, a square region; and a step read from the
 * history's head (`type`, `params`: what a replay applies), undone and
 * dispatched again with no gesture.
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';

import { expect, test } from './test.mjs';
import { act } from './compute-rows.mjs';
import { idle, openRow } from './compute-workflow.mjs';
import { readyForGesture } from './selection-gesture.mjs';
import { whenRecorded } from './dataset-ready.mjs';
import { CUT_BAND_PX, CUT_CLEAN_SHARE, CUT_LADDER } from '../../../assets/js/app/compute/ui/gestures/cut.js';

/** The head step of the history shown: what a replay applies. */
export const headStep = page => page.evaluate(async () => {
  const history = window._cellucidHistories.current();
  await history.idle();
  const step = history.active.steps.get(history.active.headId);
  return { type: step.type, params: step.params, label: step.label };
});

/** How many steps the history shown holds. */
export const stepCount = page => page.evaluate(async () => {
  const history = window._cellucidHistories.current();
  await history.idle();
  return history.active.steps.size;
});

/**
 * Ask the history's idle at the moment the next `type` event reaches `target`
 * (a locator's element, or the window when null), after the page's own
 * listeners of that event have run: what the person's act has set under way
 * by then is what the idle must wait for. `steps()` resolves to the number of
 * steps the history held when that idle resolved.
 *
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').Locator|null} target
 * @param {string} type
 * @returns {Promise<{steps: () => Promise<number>}>}
 */
export async function idleAskedAt(page, target, type) {
  const on = target === null ? await page.evaluateHandle(() => window) : await target.elementHandle();
  try {
    await page.evaluate(([where, eventType]) => {
      window.__idleAsked = new Promise(resolve => {
        where.addEventListener(eventType, () => {
          const history = window._cellucidHistories.current();
          history.idle().then(() => resolve(history.active.steps.size));
        }, { once: true });
      });
    }, [on, type]);
  } finally {
    await on.dispose();
  }
  return Object.freeze({ steps: () => page.evaluate(() => window.__idleAsked) });
}

/** The obs key the view in focus is colored by, or null. */
export const coloredBy = page => page.evaluate(() => {
  const field = window._cellucidState.getActiveField();
  return field === null || field === undefined ? null : field._originalKey ?? field.key;
});

/** The digest of the labels a mounted computed column holds, by its key; null where none is mounted. */
export const labelsDigest = (page, key) => page.evaluate(wanted => {
  for (const result of window._cellucidComputed.value().results) {
    const labels = result.elements.find(element => element.structure === 'obs.labels' && element.key === wanted);
    if (labels !== undefined) return labels.digest;
  }
  return null;
}, key);

/** A field's categories and each cell's category, as the page holds them. */
export const categoriesOf = (page, key) => page.evaluate(async wanted => {
  const state = window._cellucidState;
  const index = state.getFields().findIndex(field => (field._originalKey ?? field.key) === wanted && field._isDeleted !== true);
  await state.ensureFieldLoaded(index, { silent: true });
  const field = state.getFields()[index];
  return { categories: field.categories.map(String), codes: Array.from(field.codes) };
}, key);

/**
 * Where the cells of each category of the labeling `viewId` is colored by
 * are drawn, found by the viewer's own pick on a grid of `step` pixels over
 * the canvas: `{name: [{x, y}]}` in client pixels.
 */
export function placesByCategory(page, viewId, { step = 5 } = {}) {
  return page.evaluate(({ wanted, step }) => {
    const viewer = window._cellucidViewer;
    const state = window._cellucidState;
    const owner = wanted === state.getActiveViewId() ? state : state.viewContexts.get(wanted);
    const field = owner.obsData.fields[owner.activeFieldIndex];
    const canvas = document.getElementById('glcanvas');
    const box = canvas.getBoundingClientRect();
    const places = {};
    for (let y = Math.ceil(box.top) + 20; y < box.bottom - 20; y += step) {
      for (let x = Math.ceil(box.left) + 20; x < box.right - 20; x += step) {
        const record = viewer.pickCellRecordAtScreen(x, y);
        if (record === null || record.viewId !== wanted || document.elementFromPoint(x, y) !== canvas) continue;
        const name = String(field.categories[field.codes[record.cellIndex]]);
        (places[name] ??= []).push({ x, y });
      }
    }
    return places;
  }, { wanted: viewId, step });
}

/** The categories by how much of the plot they cover, most first. */
export const largest = places => Object.entries(places).sort((a, b) => b[1].length - a[1].length);

/**
 * The labeled cells the pane of `viewId` draws now, on the page: each one's
 * open position (`cells`), category (`codes`) and place in client pixels
 * (`xs`, `ys`); the labeling the view is colored by (its obs `key`, its
 * categories' `names`, and `labels`, a category an open cell); and the pane's
 * edges (`edges`, client pixels). The cells are placed by the pane's own
 * projection (`getViewRenderState` at the pane's size, its principal point at
 * `projectionCenterNdcX`, as `viewer.js` `configurePaneProjection` draws it),
 * so a cell behind another is placed too, which no pick sees.
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} viewId - The pane's view
 * @returns {Promise<import('@playwright/test').JSHandle>} Disposed by who asks
 */
const drawnCells = (page, viewId) => page.evaluateHandle(async wanted => {
  const { POINT_VISIBILITY_THRESHOLD } = await import('/assets/js/rendering/alpha-visibility.js');
  const { mat4 } = window.glMatrix;
  const viewer = window._cellucidViewer;
  const state = window._cellucidState;
  const owner = wanted === state.getActiveViewId() ? state : state.viewContexts.get(wanted);
  const field = owner.obsData.fields[owner.activeFieldIndex];
  const names = field.categories.map(String);
  const pane = viewer.getPresentedLayout().panes.find(each => each.viewId === wanted);
  const render = viewer.getViewRenderState(wanted, { viewportWidth: pane.viewportWidth, viewportHeight: pane.viewportHeight });
  const projection = mat4.clone(render.projectionMatrix);
  projection[8] = pane.projectionCenterNdcX === 0 ? 0 : -pane.projectionCenterNdcX;
  const m = mat4.multiply(mat4.create(), mat4.multiply(mat4.create(), projection, render.viewMatrix), render.modelMatrix);
  const box = document.getElementById('glcanvas').getBoundingClientRect();
  const [left, top] = [box.left + pane.cssLeft, box.top + pane.cssTop];
  const drawn = {
    key: field._originalKey ?? field.key, names, labels: field.codes, cells: [], codes: [], xs: [], ys: [],
    edges: { left, top, right: left + pane.cssWidth, bottom: top + pane.cssHeight },
  };
  viewer.withBorrowedViewData(wanted, data => {
    const stride = data.positions.length / data.pointCount;
    for (let i = 0; i < data.pointCount; i++) {
      const label = field.codes[i];
      if (!(data.transparency[i] >= POINT_VISIBILITY_THRESHOLD) || !(label >= 0 && label < names.length)) continue;
      const [x, y, z] = [0, 1, 2].map(axis => (axis < stride ? data.positions[i * stride + axis] : 0));
      const w = m[3] * x + m[7] * y + m[11] * z + m[15];
      if (!(w > 0)) continue;
      drawn.cells.push(i);
      drawn.codes.push(label);
      drawn.xs.push(left + (((m[0] * x + m[4] * y + m[8] * z + m[12]) / w + 1) / 2) * pane.cssWidth);
      drawn.ys.push(top + ((1 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w) / 2) * pane.cssHeight);
    }
  });
  return drawn;
}, viewId);

/**
 * Where a person starts or ends a line on a category, or draws a region in
 * it, so that they see that category there and the gesture reads it: of the
 * places of the category's drawn cells (client pixels), the one where the
 * drawn cells within `radius` are most purely of it, then where most of its
 * cells are, then the one nearest the middle of its cells, among those the
 * pick shows it at. A join's end and a region read every drawn cell near the
 * point, in front and behind, while the pick sees the front cell only: in
 * 3-D a category's middle, or a place it shows purely, can lie in front of
 * another's cells. So the cells are read from the pane's projection
 * (`drawnCells`).
 *
 * @param {import('@playwright/test').Page} page
 * @param {string} viewId - The pane's view
 * @param {string} name - The category, as the labeling names it
 * @param {number} radius - How far from the point the gesture reads, in CSS pixels
 * @returns {Promise<{x: number, y: number}>}
 */
export async function heartOf(page, viewId, name, radius) {
  const drawn = await drawnCells(page, viewId);
  const place = await page.evaluate(({ drawn, wanted, name, radius }) => {
    const { names, labels, codes, xs, ys } = drawn;
    const viewer = window._cellucidViewer;
    const canvas = document.getElementById('glcanvas');
    const code = names.indexOf(name);
    // The cells in square buckets of `radius`, so the cells within reach of a point are in nine buckets.
    const key = (column, row) => `${column},${row}`;
    const buckets = new Map();
    for (let i = 0; i < xs.length; i++) {
      const at = key(Math.floor(xs[i] / radius), Math.floor(ys[i] / radius));
      if (!buckets.has(at)) buckets.set(at, []);
      buckets.get(at).push(i);
    }
    const own = codes.flatMap((label, i) => (label === code ? [i] : []));
    const middle = {
      x: own.reduce((sum, i) => sum + xs[i], 0) / own.length,
      y: own.reduce((sum, i) => sum + ys[i], 0) / own.length,
    };
    // One of the category's cells in each square of half the reach is a place a person may press.
    const tried = new Set();
    const candidates = [];
    for (const i of own) {
      const at = key(Math.floor((2 * xs[i]) / radius), Math.floor((2 * ys[i]) / radius));
      if (tried.has(at)) continue;
      tried.add(at);
      const [column, row] = [Math.floor(xs[i] / radius), Math.floor(ys[i] / radius)];
      let same = 0;
      let all = 0;
      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dy = -1; dy <= 1; dy += 1) {
          for (const j of buckets.get(key(column + dx, row + dy)) ?? []) {
            if (Math.hypot(xs[j] - xs[i], ys[j] - ys[i]) > radius) continue;
            all += 1;
            if (codes[j] === code) same += 1;
          }
        }
      }
      candidates.push({ x: xs[i], y: ys[i], share: same / all, same, distance: Math.hypot(xs[i] - middle.x, ys[i] - middle.y) });
    }
    candidates.sort((a, b) => b.share - a.share || b.same - a.same || a.distance - b.distance);
    const shown = ({ x, y }) => {
      const record = viewer.pickCellRecordAtScreen(x, y);
      return record !== null && record.viewId === wanted && document.elementFromPoint(x, y) === canvas
        && labels[record.cellIndex] === code;
    };
    return candidates.find(shown) ?? null;
  }, { drawn, wanted: viewId, name, radius });
  await drawn.dispose();
  expect(place, `a place on the plot that shows ${name}`).not.toBeNull();
  expect(place.share, `a place where ${name} is most of the cells within ${radius} px`).toBeGreaterThan(0.5);
  return { x: place.x, y: place.y };
}

/** Draw a line with the mouse, in steps. */
export async function drawLine(page, { from, to }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 30 });
  await page.mouse.up();
}

/** How far a drawn region reaches each way from its middle, in CSS pixels. */
export const REGION_HALF = 22;

/** Draw a square region of `half` pixels each way around `at`. */
export async function drawSquare(page, at, half = REGION_HALF) {
  const corners = [[at.x - half, at.y - half], [at.x + half, at.y - half], [at.x + half, at.y + half], [at.x - half, at.y + half], [at.x - half, at.y - half + 2]];
  await page.mouse.move(...corners[0]);
  await page.mouse.down();
  for (const corner of corners.slice(1)) await page.mouse.move(...corner, { steps: 8 });
  await page.mouse.up();
}

/**
 * How far a drawn line may lie from one asked for between two whole pixels,
 * in CSS pixels: an engine may tell a move at whole pixels only, less than
 * one away each way.
 */
const POINTER_PX = Math.SQRT2;

/**
 * The line across the category `name`, as `drawn` (`drawnCells`) places its
 * cells, that parts the labels of the obs field `refined` best between its
 * two sides, judged as a cut judges them (`cut.js`): the cells of the
 * category within `CUT_BAND_PX` of the line, on each side the label most of
 * them carry and how many do. Lines at twelve angles are looked at, each
 * from outside the category's cells on one side to outside them on the
 * other, both ends on the plot. A cell the drawn line may put on either side,
 * in the band or out of it (within `POINTER_PX`), counts against the side it
 * could be on, so a line's two sides hold however the pointer's moves are
 * rounded. The best line is the one with the most cells to spare above
 * `CUT_CLEAN_SHARE` on its weaker side (`spare`; above 0 a cut splits there).
 *
 * @returns {Promise<{cells: number, parts: number, lines: number, best: {
 *   spare: number, from: {x: number, y: number}, to: {x: number, y: number}, sides: Array<{part: string, held: number, of: number}>,
 * }|null>}>} The category's cells drawn and the labels they carry, the lines across it, and the best of those whose
 *   sides carry different labels
 */
const bestLine = (page, drawn, name, refined) => page.evaluate(async ({ drawn, name, refined, band, share, slack }) => {
  const state = window._cellucidState;
  const index = state.getFields().findIndex(field => (field._originalKey ?? field.key) === refined && field._isDeleted !== true);
  await state.ensureFieldLoaded(index, { silent: true });
  const field = state.getFields()[index];
  const { names, cells, codes, xs, ys, edges } = drawn;
  const code = names.indexOf(name);
  const canvas = document.getElementById('glcanvas');
  const onPlot = ({ x, y }) => x > edges.left && x < edges.right && y > edges.top && y < edges.bottom && document.elementFromPoint(x, y) === canvas;
  const partOf = i => field.codes[cells[i]];
  const own = codes.flatMap((label, i) => (label === code ? [i] : []));
  const parts = new Set(own.map(partOf));
  // Lines this far apart, and how far outside the category's cells each starts and ends.
  const [apart, outside] = [band / 4, band / 2];
  const reach = Math.ceil((band + slack) / apart) + 1;
  let lines = 0;
  let best = null;
  for (let turn = 0; turn < 12; turn++) {
    const [ux, uy] = [Math.cos((turn * Math.PI) / 12), Math.sin((turn * Math.PI) / 12)];
    // The cells in strips along the line's direction, so those near a line are in the strips about it.
    const strips = new Map();
    for (let i = 0; i < xs.length; i++) {
      const strip = Math.round((ys[i] * ux - xs[i] * uy) / apart);
      if (!strips.has(strip)) strips.set(strip, []);
      strips.get(strip).push(i);
    }
    for (const strip of new Set(own.map(i => Math.round((ys[i] * ux - xs[i] * uy) / apart)))) {
      const across = strip * apart;
      const near = [];
      for (let each = strip - reach; each <= strip + reach; each++) for (const i of strips.get(each) ?? []) near.push(i);
      let [low, high] = [Infinity, -Infinity];
      for (const i of near) {
        if (codes[i] !== code) continue;
        const along = xs[i] * ux + ys[i] * uy;
        low = Math.min(low, along);
        high = Math.max(high, along);
      }
      const [from, to] = [low - outside, high + outside].map(along => ({ x: Math.round(along * ux - across * uy), y: Math.round(along * uy + across * ux) }));
      if (!onPlot(from) || !onPlot(to)) continue;
      lines += 1;
      const length = Math.hypot(to.x - from.x, to.y - from.y);
      const [dx, dy] = [(to.x - from.x) / length, (to.y - from.y) / length];
      const sides = [{ of: 0, held: new Map() }, { of: 0, held: new Map() }];
      const others = new Map();
      let sureOwn = 0;
      for (const i of near) {
        const [x, y] = [xs[i] - from.x, ys[i] - from.y];
        const along = x * dx + y * dy;
        const off = y * dx - x * dy;
        const far = Math.abs(off);
        if (far > band + slack || along < -slack || along > length + slack) continue;
        if (codes[i] !== code) {
          others.set(codes[i], (others.get(codes[i]) ?? 0) + 1);
          continue;
        }
        if (far < slack) {
          for (const side of sides) side.of += 1;
          continue;
        }
        const side = sides[off < 0 ? 0 : 1];
        side.of += 1;
        if (far > band - slack) continue;
        sureOwn += 1;
        side.held.set(partOf(i), (side.held.get(partOf(i)) ?? 0) + 1);
      }
      // A cut reads the category most of its band is of.
      if (sureOwn <= Math.max(0, ...others.values())) continue;
      const [a, b] = sides.map(({ of, held }) => {
        const [part, most] = [...held].sort((one, two) => two[1] - one[1])[0] ?? [null, 0];
        return { part, held: most, of };
      });
      if (a.part === null || b.part === null || a.part === b.part) continue;
      const spare = Math.min(a.held - share * a.of, b.held - share * b.of);
      if (best === null || spare > best.spare) best = { spare, from, to, sides: [a, b].map(side => ({ ...side, part: String(field.categories[side.part]) })) };
    }
  }
  return { cells: own.length, parts: parts.size, lines, best };
}, { drawn, name, refined, band: CUT_BAND_PX, share: CUT_CLEAN_SHARE, slack: POINTER_PX });

/** What `cutCluster` found of a category at a resolution, in one line of a failure or a note. */
const lookedAt = ({ name, resolution, cells, parts, lines, best }) => `${name} at ${resolution}: ${cells} cells in ${parts} parts, ${lines} lines, `
  + (best === null ? 'none that reads it with another part on each side' : `the best ${best.sides.map(side => `${side.held} of ${side.of} in ${side.part}`).join(' | ')}`);

/**
 * Cut a cluster of the labeling the pane of `viewId` is colored by, along a
 * line that must split it, whatever the camera and the cells: the cut's own
 * step, Leiden restricted to a category at a resolution of the cut's ladder,
 * is dispatched and undone, and the line drawn is the best between two of
 * the parts it made (`bestLine`). At that resolution the line's sides split
 * cleanly, and the cut's search tests it, so the cut must answer it or a
 * lower one. The categories are looked at by the cells drawn, most first,
 * and the resolutions rising from the ladder's second, where a cluster falls
 * into few large parts and a lower answer is left to find. Where no line
 * would split any of them, it fails with what it looked at, which is noted on
 * the test as it goes (annotations `cut`: a test out of time says it too).
 *
 * Every step it dispatches but the cut's is undone when it answers; count
 * the history's steps from `steps`.
 *
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').Locator} status - The drawing mode's line
 * @param {{viewId?: string, timeout: number}} options - `timeout`: how long the search and its step may take
 * @returns {Promise<{cut: string, steps: number}>} The category cut, and the steps the history held before the cut
 */
export async function cutCluster(page, status, { viewId = 'live', timeout }) {
  await readyForGesture(page);
  const drawn = await drawnCells(page, viewId);
  const { field, ranked } = await page.evaluate(({ key, names, codes }) => {
    const counts = names.map(() => 0);
    for (const code of codes) counts[code] += 1;
    return { field: key, ranked: names.filter((_, code) => counts[code] > 0).sort((a, b) => counts[names.indexOf(b)] - counts[names.indexOf(a)]) };
  }, drawn);
  const looked = [];
  const findLine = async () => {
    for (const resolution of CUT_LADDER.slice(1)) {
      for (const name of ranked) {
        const ran = await act(page, 'compute.leiden', { restrict_to: { field, categories: [name] }, resolution, key_added: null, if_exists: 'replace', show: false });
        expect(ran.refused, `Leiden of ${name} alone at ${resolution}`).toBeUndefined();
        await idle(page);
        const found = { name, resolution, ...await bestLine(page, drawn, name, ran.name) };
        looked.push(lookedAt(found));
        test.info().annotations.push({ type: 'cut', description: lookedAt(found) });
        expect((await act(page, 'history.undo')).refused, 'undo').toBeUndefined();
        await idle(page);
        if (found.best !== null && found.best.spare > 0) return found;
      }
    }
    throw new Error(`No line drawn in this view would split a category of ${field} cleanly. Looked at:\n${looked.join('\n')}`);
  };
  const { name, resolution, best } = await findLine();
  await drawn.dispose();
  const steps = await stepCount(page);
  await readyForGesture(page);
  await expect(status, 'the line asks for a cut').toHaveAttribute('data-reason', '');
  await drawLine(page, best);
  // What the stroke's work ends on: the split, or anything else, which fails the walk at once.
  await expect.poll(() => status.getAttribute('data-reason'), { timeout }).not.toBe('');
  await expect(status, `a cut along a line that splits (${looked.at(-1)})`).toHaveAttribute('data-reason', 'split');
  const { params } = await headStep(page);
  expect(params.restrict_to, 'the cluster under the line is the one cut').toEqual({ field, categories: [name] });
  expect(params.resolution, 'the lowest resolution that splits it is none above one that does').toBeLessThanOrEqual(resolution);
  return { cut: name, steps };
}

/** Undo the head step, apply its type and params again with no gesture, and answer what each made. */
export async function replayHead(page, made) {
  const step = await headStep(page);
  const before = await made();
  expect((await act(page, 'history.undo')).refused, 'undo').toBeUndefined();
  await idle(page);
  const replayed = await act(page, step.type, step.params);
  expect(replayed.refused, `${step.type} replayed`).toBeUndefined();
  await idle(page);
  await whenRecorded(page);
  expect(await made()).toEqual(before);
  return step;
}

/** The Clustering row with its drawing mode's toggle, line and tools. */
export async function openDrawing(page) {
  const region = await openRow(page, 'clustering');
  const toggle = region.getByRole('button', { name: 'Draw on the plot', exact: true });
  const status = region.locator('.compute-draw-status');
  const tool = name => region.locator('.compute-draw-tools').getByRole('button', { name, exact: true });
  return { region, toggle, status, tool };
}

/** Picture the plot beside the row's own pictures, where a walk is asked for (`CELLUCID_WALK_DIR`). */
export async function picturePlot(page, testInfo, spec, name) {
  const dir = process.env.CELLUCID_WALK_DIR;
  if (dir === undefined) return;
  const folder = path.join(dir, testInfo.project.name, spec);
  mkdirSync(folder, { recursive: true });
  await page.screenshot({ path: path.join(folder, `${testInfo.line}-${name}-plot.png`) });
}
