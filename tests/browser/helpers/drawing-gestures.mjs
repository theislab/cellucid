/**
 * Drawing on the plot as a person draws (`app/compute/ui/gestures/`), for
 * the specs that walk the drawing mode (`compute-gestures.spec.mjs` on
 * Pancreas, `compute-clustering-suo.spec.mjs` on Suo): where each category
 * of a view's labeling is drawn, found by the viewer's own pick; a line
 * across a cluster's long axis, a line from one cluster into another, a
 * square region; a cut tried on the largest clusters in turn, as a person
 * tries the next when one does not split; and a step read from the
 * history's head (`type`, `params`: what a replay applies), undone and
 * dispatched again with no gesture.
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';

import { expect } from './test.mjs';
import { act } from './compute-rows.mjs';
import { idle, openRow } from './compute-workflow.mjs';
import { readyForGesture } from './selection-gesture.mjs';
import { whenRecorded } from './dataset-ready.mjs';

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

/** The place of a category nearest the middle of its places. */
export function middleOf(points) {
  const cx = points.reduce((sum, point) => sum + point.x, 0) / points.length;
  const cy = points.reduce((sum, point) => sum + point.y, 0) / points.length;
  return points.reduce((best, point) => (Math.hypot(point.x - cx, point.y - cy) < Math.hypot(best.x - cx, best.y - cy) ? point : best));
}

/**
 * A line across a category as a person cuts a cluster in two: through the
 * place nearest its middle, across its long axis (the principal axis of its
 * places), from just outside it on one side to just outside it on the other.
 */
export function lineAcross(points) {
  const middle = middleOf(points);
  const cx = points.reduce((sum, point) => sum + point.x, 0) / points.length;
  const cy = points.reduce((sum, point) => sum + point.y, 0) / points.length;
  let xx = 0;
  let xy = 0;
  let yy = 0;
  for (const { x, y } of points) {
    xx += (x - cx) ** 2;
    xy += (x - cx) * (y - cy);
    yy += (y - cy) ** 2;
  }
  // The long axis's angle; the line runs across it.
  const angle = Math.atan2(2 * xy, xx - yy) / 2 + Math.PI / 2;
  const along = { x: Math.cos(angle), y: Math.sin(angle) };
  const reach = points.filter(point => Math.abs((point.x - middle.x) * -along.y + (point.y - middle.y) * along.x) <= 6)
    .map(point => (point.x - middle.x) * along.x + (point.y - middle.y) * along.y);
  const [low, high] = [Math.min(0, ...reach) - 12, Math.max(0, ...reach) + 12];
  return { from: { x: middle.x + along.x * low, y: middle.y + along.y * low }, to: { x: middle.x + along.x * high, y: middle.y + along.y * high } };
}

/** Draw a line with the mouse, in steps. */
export async function drawLine(page, { from, to }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 30 });
  await page.mouse.up();
}

/** Draw a square region of `half` pixels each way around `at`. */
export async function drawSquare(page, at, half = 22) {
  const corners = [[at.x - half, at.y - half], [at.x + half, at.y - half], [at.x + half, at.y + half], [at.x - half, at.y + half], [at.x - half, at.y - half + 2]];
  await page.mouse.move(...corners[0]);
  await page.mouse.down();
  for (const corner of corners.slice(1)) await page.mouse.move(...corner, { steps: 8 });
  await page.mouse.up();
}

/**
 * Cut the largest categories in turn, as a person tries another cluster when
 * one does not split: each miss is said and records nothing. Answers the
 * category the first clean split was found in, and the categories tried
 * before it.
 *
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').Locator} status - The drawing mode's line
 * @param {Array<[string, Array<{x: number, y: number}>]>} ranked - `largest`'s answer
 * @param {{timeout: number, tries?: number}} wait - How long a search and its step may take; how many of the
 *   largest a person tries before giving up
 * @returns {Promise<{cut: string, missed: string[]}>}
 */
export async function cutSomeCluster(page, status, ranked, { timeout, tries = 4 }) {
  // Every outcome the line says (its `data-reason`, `words.js` `StrokeReason`), in order: a miss after a miss is told
  // apart from the one before.
  await status.evaluate(line => {
    window.__drawSaid = [];
    new MutationObserver(() => { if (line.dataset.reason !== '') window.__drawSaid.push(line.dataset.reason); })
      .observe(line, { attributes: true, attributeFilter: ['data-reason'] });
  });
  const missed = [];
  for (const [name, points] of ranked.slice(0, tries)) {
    const steps = await stepCount(page);
    await readyForGesture(page);
    const from = await page.evaluate(() => window.__drawSaid.length);
    await drawLine(page, lineAcross(points));
    // What the stroke's work ends on: a split, a miss, or anything else, which fails the walk at once.
    await expect.poll(() => page.evaluate(at => window.__drawSaid[at] ?? null, from), { timeout }).not.toBeNull();
    const said = await page.evaluate(at => window.__drawSaid[at], from);
    if (said === 'split') return { cut: name, missed };
    expect(['none-found', 'no-cluster', 'one-side'], 'a cut either splits or says it found no clean split').toContain(said);
    expect(await stepCount(page), 'a cut that finds no clean split records nothing').toBe(steps);
    missed.push(name);
  }
  throw new Error(`No cut across the ${missed.length} largest clusters split cleanly: ${missed.join(', ')}.`);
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
