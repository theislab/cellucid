/**
 * Strokes drawn on the plot (`rendering/stroke-gesture.js` through
 * `viewer.armStrokes`), on the real viewer (`helpers/viewer-in-node.mjs`):
 * a primary drag on a pane draws a stroke, handed over at the release with
 * its pane, its thinned vertices and its pane's projection, which a stroke's
 * band reads; while armed no press is a selection gesture or a camera drag,
 * and a secondary drag still turns the view; a press within the click slop,
 * or a region of two vertices, is no stroke; the overlay shows the stroke
 * and a kept one while they are drawn; Escape cancels the stroke under way
 * and then ends the strokes, only when nothing else claimed it; a finger
 * draws, a second finger and a cancelled pointer cancel; a filter changed
 * under the stroke is read at the release; arming a pick ends the strokes
 * and arming strokes ends a pick, and so do another dataset, a switched
 * tool and disposal. Each engine's own walk is `browser/plot-strokes.spec.mjs`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { viewerInNode } from './helpers/viewer-in-node.mjs';
import { PICK_CLICK_SLOP_PX } from '../assets/js/rendering/cell-pick-gesture.js';
import {
  PATH_VERTEX_STEP_PX,
  prepareInSlices,
  StrokeBandHitTest,
} from '../assets/js/rendering/selection-gesture-queries.js';

const mouse = (type, x, y, extra = {}) => ({
  type, clientX: x, clientY: y, button: 0, buttons: 1, pointerId: 1, pointerType: 'mouse',
  movementX: 0, movementY: 0, target: null, defaultPrevented: false,
  preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, ...extra,
});
const touch = (type, x, y, pointerId) => ({
  type, clientX: x, clientY: y, button: 0, buttons: 1, pointerId, pointerType: 'touch', preventDefault() {},
});
/** An Escape key press; what the page did with it is kept in `seen` (the harness passes a copy of the event). */
const escape = (extra = {}) => {
  const seen = { prevented: false, stopped: false };
  return {
    seen,
    event: {
      type: 'keydown', key: 'Escape', code: 'Escape', target: null, defaultPrevented: false,
      preventDefault() { seen.prevented = true; }, stopPropagation() { seen.stopped = true; }, ...extra,
    },
  };
};
const pressEscape = (harness, extra = {}) => {
  const { seen, event } = escape(extra);
  harness.windowEvent('keydown', event);
  return seen;
};

/** A viewer showing `count` cells in 2D, drawing. */
async function viewerWithCells(t, count = 2000) {
  const harness = await viewerInNode(t);
  harness.publishCells(count, 2);
  harness.viewer.start();
  for (let frame = 0; frame < 3; frame++) harness.frame(16);
  return harness;
}

/** A drag of the primary button through `path` ([x, y] canvas points), let go at its last point. */
function drag(harness, path, button = 0) {
  const [[x, y], ...rest] = path;
  harness.canvas.dispatchEvent(mouse('pointerdown', x, y, { button }));
  harness.canvas.dispatchEvent(mouse('mousedown', x, y, { button }));
  for (const [mx, my] of rest) harness.windowEvent('mousemove', mouse('mousemove', mx, my, { button }));
  const [ux, uy] = path[path.length - 1];
  harness.windowEvent('mouseup', mouse('mouseup', ux, uy, { button, buttons: 0, target: harness.canvas }));
}

/** Arm strokes that record what they hear. */
function armRecorded(viewer, mode = 'line') {
  const heard = [];
  const handle = viewer.armStrokes({
    mode,
    onStroke: stroke => { heard.push(['stroke', stroke]); },
    onCancel: () => { heard.push(['cancel']); },
    onEnd: reason => { heard.push(['end', reason]); },
  });
  return { heard, handle };
}

/** The selection overlay, and whether it shows. */
function overlayOf(harness) {
  const overlay = harness.canvas.parentNode.children.find(element => element.id === 'lasso-overlay');
  assert.ok(overlay, 'the overlay is on the page');
  return () => overlay.style.display !== 'none';
}

/** A line across the plot, in steps of 2 px (thinned to every PATH_VERTEX_STEP_PX at least). */
const across = Array.from({ length: 101 }, (_, index) => [100 + index * 2, 150 + index * 0.5]);

test('a drag draws a stroke handed over with its pane and thinned vertices; its projection is read by a band; no camera moves and no selection starts', async t => {
  const harness = await viewerWithCells(t);
  const { viewer, canvas } = harness;
  viewer.setLassoEnabled(true);
  viewer.setSelectMode({ enabled: true, combine: 'union' });
  const { heard } = armRecorded(viewer);
  assert.equal(viewer.isStrokesArmed(), true);
  assert.equal(canvas.classList.contains('drawing-strokes'), true);
  const shown = overlayOf(harness);
  const before = JSON.stringify(viewer.getCameraState());

  const [[x0, y0], ...rest] = across;
  canvas.dispatchEvent(mouse('pointerdown', x0, y0));
  canvas.dispatchEvent(mouse('mousedown', x0, y0));
  for (const [x, y] of rest.slice(0, 50)) harness.windowEvent('mousemove', mouse('mousemove', x, y));
  assert.equal(viewer.isSelectionGestureActive(), false, 'select mode with the lasso draws no lasso');
  assert.equal(shown(), true, 'the stroke is drawn while under way');
  for (const [x, y] of rest.slice(50)) harness.windowEvent('mousemove', mouse('mousemove', x, y));
  const [ux, uy] = across[across.length - 1];
  harness.windowEvent('mouseup', mouse('mouseup', ux, uy, { buttons: 0, target: canvas }));
  harness.frame(16);

  assert.equal(shown(), false, 'let go: the overlay hides');
  assert.equal(JSON.stringify(viewer.getCameraState()), before, 'a stroke moves no camera');
  assert.equal(heard.length, 1);
  const [kind, stroke] = heard[0];
  assert.equal(kind, 'stroke');
  assert.equal(stroke.mode, 'line');
  assert.equal(stroke.viewId, 'live');
  assert.equal(stroke.pointerType, 'mouse');
  assert.deepEqual(stroke.points[0], { x: x0, y: y0 });
  assert.deepEqual(stroke.points[stroke.points.length - 1], { x: ux, y: uy });
  for (let index = 1; index < stroke.points.length; index++) {
    const a = stroke.points[index - 1];
    const b = stroke.points[index];
    assert.ok(Math.hypot(b.x - a.x, b.y - a.y) >= PATH_VERTEX_STEP_PX, 'vertices are thinned as the lasso\'s');
  }
  assert.ok(stroke.points.length < across.length, 'a slow drag piles up no vertices');
  assert.ok(Object.isFrozen(stroke) && Object.isFrozen(stroke.points));

  await prepareInSlices(stroke.projected);
  const band = new StrokeBandHitTest({ projected: stroke.projected, points: stroke.points, band: 24 });
  await prepareInSlices(band);
  const { left, right } = band.sides();
  assert.ok(left.length > 0 && right.length > 0, 'the band holds cells on both sides');
  // The tools kept their state: after the strokes end, the next press is a lasso.
  assert.deepEqual(viewer.getSelectMode(), { enabled: true, combine: 'union' });
  assert.equal(viewer.getLassoEnabled(), true);
});

test('a press within the click slop, or a region of two vertices, is no stroke; a region is handed over closed with its vertices', async t => {
  const harness = await viewerWithCells(t);
  const { viewer } = harness;
  const { heard, handle } = armRecorded(viewer, 'region');
  drag(harness, [[200, 150], [200 + PICK_CLICK_SLOP_PX, 150]]);
  assert.deepEqual(heard, [], 'a click');
  drag(harness, [[200, 150], [210, 150]]);
  assert.deepEqual(heard, [], 'two vertices make no region');
  drag(harness, [[150, 100], [250, 100], [250, 200], [150, 200]]);
  assert.equal(heard.length, 1);
  assert.equal(heard[0][1].mode, 'region');
  assert.equal(heard[0][1].points.length, 4);
  handle.setMode('line');
  drag(harness, [[150, 100], [250, 100]]);
  assert.equal(heard[1][1].mode, 'line');
  assert.throws(() => handle.setMode('circle'), RangeError);
});

test('a secondary drag turns the view while strokes are armed and draws nothing', async t => {
  const harness = await viewerWithCells(t);
  const { viewer } = harness;
  const { heard } = armRecorded(viewer);
  const before = JSON.stringify(viewer.getCameraState());
  drag(harness, [[200, 150], [240, 150], [280, 160]], 2);
  for (let frame = 0; frame < 3; frame++) harness.frame(16);
  assert.notEqual(JSON.stringify(viewer.getCameraState()), before);
  assert.deepEqual(heard, []);
  assert.equal(viewer.isStrokesArmed(), true);
});

test('Escape cancels the stroke under way, then ends the strokes; claimed only when nothing else has, and then stopped', async t => {
  const harness = await viewerWithCells(t);
  const { viewer, canvas } = harness;
  const { heard } = armRecorded(viewer);
  const shown = overlayOf(harness);
  canvas.dispatchEvent(mouse('pointerdown', 120, 150));
  canvas.dispatchEvent(mouse('mousedown', 120, 150));
  harness.windowEvent('mousemove', mouse('mousemove', 200, 150));
  assert.equal(shown(), true);
  const first = pressEscape(harness);
  assert.deepEqual(heard, [['cancel']]);
  assert.equal(shown(), false, 'the cancelled stroke is taken off the plot');
  assert.deepEqual(first, { prevented: true, stopped: true });
  // The release of the cancelled stroke hands nothing over.
  harness.windowEvent('mouseup', mouse('mouseup', 200, 150, { buttons: 0, target: canvas }));
  assert.deepEqual(heard, [['cancel']]);
  assert.equal(viewer.isStrokesArmed(), true);
  // A dialog's Escape, or one with a modifier, is not the strokes'.
  assert.deepEqual(pressEscape(harness, { defaultPrevented: true }), { prevented: false, stopped: false });
  assert.deepEqual(pressEscape(harness, { shiftKey: true }), { prevented: false, stopped: false });
  assert.equal(viewer.isStrokesArmed(), true);
  const second = pressEscape(harness);
  assert.deepEqual(heard, [['cancel'], ['end', 'escape']]);
  assert.deepEqual(second, { prevented: true, stopped: true });
  assert.equal(viewer.isStrokesArmed(), false);
  assert.equal(canvas.classList.contains('drawing-strokes'), false);
  // Disarmed, Escape is the page's again.
  assert.deepEqual(pressEscape(harness), { prevented: false, stopped: false });
});

test('a finger draws a stroke; a second finger, or a cancelled pointer, cancels it', async t => {
  const harness = await viewerWithCells(t);
  const { viewer, canvas } = harness;
  const { heard } = armRecorded(viewer);
  canvas.dispatchEvent(touch('pointerdown', 120, 150, 7));
  for (let x = 130; x <= 260; x += 10) canvas.dispatchEvent(touch('pointermove', x, 150, 7));
  canvas.dispatchEvent(touch('pointerup', 260, 150, 7));
  assert.equal(heard.length, 1);
  assert.equal(heard[0][1].pointerType, 'touch');

  canvas.dispatchEvent(touch('pointerdown', 120, 150, 8));
  canvas.dispatchEvent(touch('pointermove', 180, 150, 8));
  canvas.dispatchEvent(touch('pointerdown', 260, 200, 9));
  canvas.dispatchEvent(touch('pointermove', 280, 220, 9));
  canvas.dispatchEvent(touch('pointerup', 280, 220, 9));
  canvas.dispatchEvent(touch('pointerup', 180, 150, 8));
  assert.deepEqual(heard.slice(1), [['cancel']]);

  canvas.dispatchEvent(touch('pointerdown', 120, 150, 10));
  canvas.dispatchEvent(touch('pointermove', 180, 150, 10));
  canvas.dispatchEvent(touch('pointercancel', 180, 150, 10));
  assert.deepEqual(heard.slice(2), [['cancel']]);
  assert.equal(viewer.isStrokesArmed(), true);
});

test('a filter changed under a stroke is read at its release: the cells filtered out are in no band', async t => {
  const harness = await viewerWithCells(t);
  const { viewer, canvas } = harness;
  const { heard } = armRecorded(viewer);
  const [[x0, y0], ...rest] = across;
  canvas.dispatchEvent(mouse('pointerdown', x0, y0));
  canvas.dispatchEvent(mouse('mousedown', x0, y0));
  for (const [x, y] of rest.slice(0, 20)) harness.windowEvent('mousemove', mouse('mousemove', x, y));
  const hidden = new Uint8Array(viewer.getPointCount());
  for (let cell = 0; cell < hidden.length; cell++) hidden[cell] = cell % 2;
  viewer.updateTransparency(hidden);
  for (const [x, y] of rest.slice(20)) harness.windowEvent('mousemove', mouse('mousemove', x, y));
  const [ux, uy] = across[across.length - 1];
  harness.windowEvent('mouseup', mouse('mouseup', ux, uy, { buttons: 0, target: canvas }));
  const stroke = heard[0][1];
  const band = new StrokeBandHitTest({ projected: stroke.projected, points: stroke.points, band: 24 });
  await prepareInSlices(band);
  const { left, right } = band.sides();
  assert.ok(left.length + right.length > 0);
  for (const cell of [...left, ...right]) assert.equal(cell % 2, 1, `cell ${cell} is filtered out`);
});

test('one plot gesture at a time: a pick ends strokes and strokes end a pick; so do another dataset, a switched tool and disposal; the same tool again does not; disarm is silent', async t => {
  const harness = await viewerWithCells(t);
  const { viewer } = harness;
  const first = armRecorded(viewer);
  const picks = [];
  viewer.armCellPick({ onPick: () => true, onMiss: () => {}, onEnd: reason => { picks.push(reason); } });
  assert.deepEqual(first.heard, [['end', 'replaced']]);
  assert.equal(viewer.isCellPickArmed(), true);
  const second = armRecorded(viewer);
  assert.deepEqual(picks, ['replaced']);
  assert.equal(viewer.isCellPickArmed(), false);
  const third = armRecorded(viewer);
  assert.deepEqual(second.heard, [['end', 'replaced']]);
  viewer.setLassoEnabled(false);
  viewer.setSelectMode({ enabled: false, combine: 'intersect' });
  assert.deepEqual(third.heard, [], 'nothing changed: still armed');
  viewer.setProximityEnabled(true);
  assert.deepEqual(third.heard, [['end', 'tool']]);
  const fourth = armRecorded(viewer);
  harness.publishCells(300, 2);
  assert.deepEqual(fourth.heard, [['end', 'dataset']]);
  const fifth = armRecorded(viewer);
  fifth.handle.disarm();
  assert.equal(viewer.isStrokesArmed(), false);
  assert.deepEqual(fifth.heard, []);
  const sixth = armRecorded(viewer);
  viewer.dispose();
  assert.deepEqual(sixth.heard, [['end', 'disposed']]);
});

test('a kept stroke stays drawn beside the next until it is let go or the strokes end', async t => {
  const harness = await viewerWithCells(t);
  const { viewer } = harness;
  const shown = overlayOf(harness);
  const { heard, handle } = armRecorded(viewer, 'region');
  drag(harness, [[150, 100], [250, 100], [250, 200], [150, 200]]);
  handle.keep(heard[0][1]);
  assert.equal(shown(), true, 'the kept region is drawn');
  drag(harness, [[260, 100], [330, 100], [330, 200]]);
  assert.equal(shown(), true, 'still drawn after the second');
  handle.keep(null);
  assert.equal(shown(), false);
  handle.keep(heard[1][1]);
  pressEscape(harness);
  assert.equal(shown(), false, 'ending the strokes takes the kept one off');
  assert.throws(() => handle.keep({ points: 'no' }), TypeError);
});
