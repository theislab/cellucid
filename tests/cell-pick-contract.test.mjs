/**
 * The pick of one cell on the plot and the cell marker.
 *
 * On the real viewer (`helpers/viewer-in-node.mjs`): an armed pick takes the
 * cell under a click, and a press while armed is a camera press that starts
 * no selection gesture; a drag past the slop turns the camera and picks
 * nothing; a click on no cell is a miss; a finger's tap picks and a second
 * finger makes a pinch of it; a click picks in free-fly too;
 * another pick, another dataset, a switched selection tool and disposal end
 * it, and the same tool chosen again does not. The marker draws one ring and
 * one dot a cell marked, at the cell's position in each view, with no depth
 * test, allocates nothing a frame, follows the cells and the dataset, and
 * comes back after a lost context.
 *
 * The page's module (`app/ui/modules/cell-pick.js`) on a viewer stand-in: a
 * cell is named by its original position, a refused cell keeps the pick
 * armed and is said, Escape is claimed only when unclaimed and then does
 * nothing else, every end is heard once, and a mark follows the open cells.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { viewerInNode } from './helpers/viewer-in-node.mjs';
import { PICK_CLICK_SLOP_PX, PICK_TAP_SLOP_PX } from '../assets/js/rendering/cell-pick-gesture.js';
import { CELL_MARKER_DOT, CELL_MARKER_RING } from '../assets/js/rendering/overlays/cell-marker/cell-marker-overlay.js';
import { DISC_INSTANCE_BYTES } from '../assets/js/rendering/overlays/shared/disc-program.js';
import { createCellIdentity } from '../assets/js/data/cell-identity.js';
import { markCell, requestCellPick } from '../assets/js/app/ui/modules/cell-pick.js';

const mouse = (type, x, y, extra = {}) => ({
  type, clientX: x, clientY: y, button: 0, buttons: 1, pointerId: 1, pointerType: 'mouse',
  movementX: 0, movementY: 0, target: null, preventDefault() {}, stopPropagation() {}, ...extra,
});
const touch = (type, x, y, pointerId) => ({
  type, clientX: x, clientY: y, button: 0, buttons: 1, pointerId, pointerType: 'touch', preventDefault() {},
});

/** A press and release of the primary button at (x, y), the release at (toX, toY) after moving there. */
function click(harness, x, y, toX = x, toY = y) {
  const { canvas } = harness;
  canvas.dispatchEvent(mouse('pointerdown', x, y));
  canvas.dispatchEvent(mouse('mousedown', x, y));
  if (toX !== x || toY !== y) harness.windowEvent('mousemove', mouse('mousemove', toX, toY));
  harness.windowEvent('mouseup', mouse('mouseup', toX, toY, { buttons: 0, target: canvas }));
}

/** A viewer showing `count` cells in 2D, drawing. */
async function viewerWithCells(t, count = 400) {
  const harness = await viewerInNode(t);
  harness.publishCells(count, 2);
  harness.viewer.start();
  for (let frame = 0; frame < 3; frame++) harness.frame(16);
  return harness;
}

/** The first canvas point over a cell, scanning a grid; and one over none. */
function findPoints(viewer) {
  let cell = null;
  let empty = null;
  for (let y = 10; y < 290 && (cell === null || empty === null); y += 3) {
    for (let x = 10; x < 390; x += 3) {
      const record = viewer.pickCellRecordAtScreen(x, y);
      if (record !== null && cell === null) cell = { x, y, cellIndex: record.cellIndex, viewId: record.viewId };
      if (record === null && empty === null) empty = { x, y };
    }
  }
  assert.ok(cell !== null && empty !== null, 'the plot shows a cell and empty space');
  return { cell, empty };
}

/** Arm a pick that records what it hears; `take` answers onPick. */
function armRecorded(viewer, take = () => true) {
  const heard = [];
  const handle = viewer.armCellPick({
    onPick: record => { heard.push(['pick', record]); return take(record); },
    onMiss: () => { heard.push(['miss']); },
    onEnd: reason => { heard.push(['end', reason]); },
  });
  return { heard, handle };
}

test('an armed click takes the cell under it and ends the pick; the canvas shows a crosshair only while armed', async t => {
  const harness = await viewerWithCells(t);
  const { viewer, canvas } = harness;
  const { cell } = findPoints(viewer);
  const { heard } = armRecorded(viewer);
  assert.equal(viewer.isCellPickArmed(), true);
  assert.equal(canvas.classList.contains('picking-cell'), true);
  click(harness, cell.x, cell.y);
  assert.deepEqual(heard, [['pick', { viewId: cell.viewId, cellIndex: cell.cellIndex }]]);
  assert.equal(viewer.isCellPickArmed(), false);
  assert.equal(canvas.classList.contains('picking-cell'), false);
  // Disarmed, a click is a click: nothing more is heard.
  click(harness, cell.x, cell.y);
  assert.equal(heard.length, 1);
});

test('a press while armed starts no selection gesture, in select mode with the lasso; the next press after the pick does', async t => {
  const harness = await viewerWithCells(t);
  const { viewer, canvas } = harness;
  viewer.setLassoEnabled(true);
  viewer.setSelectMode({ enabled: true, combine: 'union' });
  const { cell } = findPoints(viewer);
  const { heard } = armRecorded(viewer);
  canvas.dispatchEvent(mouse('pointerdown', cell.x, cell.y));
  canvas.dispatchEvent(mouse('mousedown', cell.x, cell.y));
  assert.equal(viewer.isSelectionGestureActive(), false, 'no lasso is started by an armed press');
  harness.windowEvent('mouseup', mouse('mouseup', cell.x, cell.y, { buttons: 0, target: canvas }));
  assert.equal(heard[0][0], 'pick');
  // The tools kept their state, and take the next press.
  assert.deepEqual(viewer.getSelectMode(), { enabled: true, combine: 'union' });
  assert.equal(viewer.getLassoEnabled(), true);
  canvas.dispatchEvent(mouse('pointerdown', cell.x, cell.y));
  canvas.dispatchEvent(mouse('mousedown', cell.x, cell.y));
  assert.equal(viewer.isSelectionGestureActive(), true, 'the press after the pick draws a lasso');
});

test('a drag past the slop turns the camera and picks nothing; a press within it is a click; a click on no cell is a miss', async t => {
  const harness = await viewerWithCells(t);
  const { viewer } = harness;
  const { cell, empty } = findPoints(viewer);
  const { heard } = armRecorded(viewer);
  const before = JSON.stringify(viewer.getCameraState());
  click(harness, cell.x, cell.y, cell.x + PICK_CLICK_SLOP_PX + 1, cell.y);
  harness.frame(16);
  assert.notEqual(JSON.stringify(viewer.getCameraState()), before, 'the drag turned the camera');
  assert.deepEqual(heard, []);
  assert.equal(viewer.isCellPickArmed(), true);
  // Out and back within the press is a drag too: the slop is the farthest it went.
  harness.canvas.dispatchEvent(mouse('pointerdown', empty.x, empty.y));
  harness.canvas.dispatchEvent(mouse('mousedown', empty.x, empty.y));
  harness.windowEvent('mousemove', mouse('mousemove', empty.x + 20, empty.y));
  harness.windowEvent('mouseup', mouse('mouseup', empty.x, empty.y, { buttons: 0, target: harness.canvas }));
  assert.deepEqual(heard, []);
  for (let frame = 0; frame < 120; frame++) harness.frame(16);
  click(harness, empty.x, empty.y);
  assert.deepEqual(heard, [['miss']]);
  assert.equal(viewer.isCellPickArmed(), true);
  const again = findPoints(viewer).cell;
  click(harness, again.x, again.y, again.x + PICK_CLICK_SLOP_PX, again.y);
  assert.equal(heard[1][0], 'pick');
  assert.equal(heard[1][1].cellIndex, viewer.pickCellRecordAtScreen(again.x + PICK_CLICK_SLOP_PX, again.y).cellIndex);
});

test('a refused cell keeps the pick armed for the next click', async t => {
  const harness = await viewerWithCells(t);
  const { viewer } = harness;
  const { cell } = findPoints(viewer);
  let answer = false;
  const { heard } = armRecorded(viewer, () => answer);
  click(harness, cell.x, cell.y);
  assert.equal(viewer.isCellPickArmed(), true);
  answer = true;
  click(harness, cell.x, cell.y);
  assert.equal(viewer.isCellPickArmed(), false);
  assert.deepEqual(heard.map(([kind]) => kind), ['pick', 'pick']);
});

test('a finger\'s tap picks; a second finger makes a pinch and picks nothing; a tap that strays past its slop picks nothing', async t => {
  const harness = await viewerWithCells(t);
  const { viewer, canvas } = harness;
  const { cell } = findPoints(viewer);
  const { heard } = armRecorded(viewer);
  canvas.dispatchEvent(touch('pointerdown', cell.x, cell.y, 7));
  canvas.dispatchEvent(touch('pointerdown', cell.x + 40, cell.y, 8));
  canvas.dispatchEvent(touch('pointerup', cell.x + 40, cell.y, 8));
  canvas.dispatchEvent(touch('pointerup', cell.x, cell.y, 7));
  assert.deepEqual(heard, []);
  for (let frame = 0; frame < 120; frame++) harness.frame(16);
  const still = findPoints(viewer).cell;
  canvas.dispatchEvent(touch('pointerdown', still.x, still.y, 9));
  canvas.dispatchEvent(touch('pointermove', still.x + PICK_TAP_SLOP_PX + 1, still.y, 9));
  canvas.dispatchEvent(touch('pointerup', still.x, still.y, 9));
  assert.deepEqual(heard, []);
  for (let frame = 0; frame < 120; frame++) harness.frame(16);
  const tap = findPoints(viewer).cell;
  canvas.dispatchEvent(touch('pointerdown', tap.x, tap.y, 10));
  canvas.dispatchEvent(touch('pointermove', tap.x + PICK_TAP_SLOP_PX, tap.y, 10));
  canvas.dispatchEvent(touch('pointerup', tap.x + PICK_TAP_SLOP_PX, tap.y, 10));
  assert.deepEqual(heard, [['pick', {
    viewId: tap.viewId,
    cellIndex: viewer.pickCellRecordAtScreen(tap.x + PICK_TAP_SLOP_PX, tap.y).cellIndex,
  }]]);
});

test('in free-fly an armed click picks the cell under the pointer, as in orbit', async t => {
  const harness = await viewerWithCells(t);
  const { viewer } = harness;
  viewer.setNavigationMode('free');
  for (let frame = 0; frame < 3; frame++) harness.frame(16);
  const { cell } = findPoints(viewer);
  const { heard } = armRecorded(viewer);
  click(harness, cell.x, cell.y);
  assert.deepEqual(heard, [['pick', { viewId: cell.viewId, cellIndex: viewer.pickCellRecordAtScreen(cell.x, cell.y).cellIndex }]]);
});

test('another pick, another dataset, a switched tool and disposal end the pick; the same tool chosen again does not; disarm is silent', async t => {
  const harness = await viewerWithCells(t);
  const { viewer } = harness;
  const first = armRecorded(viewer);
  const second = armRecorded(viewer);
  assert.deepEqual(first.heard, [['end', 'replaced']]);
  viewer.setLassoEnabled(false);
  viewer.setSelectMode({ enabled: false, combine: 'intersect' });
  assert.deepEqual(second.heard, [], 'nothing changed: still armed');
  viewer.setSelectMode({ enabled: true, combine: 'intersect' });
  assert.deepEqual(second.heard, [['end', 'tool']]);
  const third = armRecorded(viewer);
  viewer.setKnnEnabled(true);
  assert.deepEqual(third.heard, [['end', 'tool']]);
  const fourth = armRecorded(viewer);
  harness.publishCells(300, 2);
  assert.deepEqual(fourth.heard, [['end', 'dataset']]);
  const fifth = armRecorded(viewer);
  fifth.handle.disarm();
  assert.equal(viewer.isCellPickArmed(), false);
  assert.deepEqual(fifth.heard, []);
  const sixth = armRecorded(viewer);
  viewer.dispose();
  assert.deepEqual(sixth.heard, [['end', 'disposed']]);
});

/** The draws of the disc program since call `from`. */
function discDraws(harness, from) {
  return harness.context.draws.slice(from).filter(draw => (
    harness.context.programSources(draw.program).some(source => source.includes('u_pixelRatio'))
  ));
}

/** The centres of the discs last uploaded: [x, y, z] a disc. */
function uploadedCentres(harness, count) {
  const upload = harness.calls.findLast(([name, , data]) => (
    (name === 'bufferData' || name === 'bufferSubData') && data instanceof Uint8Array && data.byteLength % DISC_INSTANCE_BYTES === 0
  ));
  const bytes = upload[0] === 'bufferData' ? upload[2] : upload[3];
  const floats = new Float32Array(bytes.buffer, bytes.byteOffset, count * DISC_INSTANCE_BYTES / 4);
  const centres = [];
  for (let disc = 0; disc < count; disc++) {
    const at = disc * DISC_INSTANCE_BYTES / 4;
    centres.push([floats[at], floats[at + 1], floats[at + 2], floats[at + 3], floats[at + 4], floats[at + 5]]);
  }
  return centres;
}

test('a marked cell is drawn as a ring and a dot at its position, with no depth test, over the frame; two owners of one cell draw it once', async t => {
  const harness = await viewerWithCells(t);
  const { viewer } = harness;
  const positions = viewer.getViewPositions('live');
  let from = harness.context.draws.length;
  viewer.setCellMarker('form', 17);
  harness.frame(16);
  let draws = discDraws(harness, from);
  assert.equal(draws.length, 1);
  assert.equal(draws[0].name, 'drawArraysInstanced');
  assert.equal(draws[0].args[3], 2, 'a ring and a dot');
  assert.equal(draws[0].depthTest, false);
  const [ring, dot] = uploadedCentres(harness, 2);
  assert.deepEqual(ring, [positions[34], positions[35], 0, CELL_MARKER_RING.radius, CELL_MARKER_RING.stroke, CELL_MARKER_RING.halo]);
  assert.deepEqual(dot, [positions[34], positions[35], 0, CELL_MARKER_DOT.radius, CELL_MARKER_DOT.stroke, CELL_MARKER_DOT.halo]);
  assert.equal(harness.gl.isEnabled(harness.gl.DEPTH_TEST), true, 'the depth test is on again after the marker');

  from = harness.context.draws.length;
  viewer.setCellMarker('details', 17);
  harness.frame(16);
  assert.equal(discDraws(harness, from)[0].args[3], 2, 'one cell, one ring');
  from = harness.context.draws.length;
  viewer.setCellMarker('details', 3);
  harness.frame(16);
  assert.equal(discDraws(harness, from)[0].args[3], 4);

  // Taken away by both owners, nothing is drawn.
  viewer.setCellMarker('form', null);
  viewer.setCellMarker('details', null);
  from = harness.context.draws.length;
  harness.frame(16);
  assert.equal(discDraws(harness, from).length, 0);
  assert.throws(() => viewer.setCellMarker('form', 400), RangeError);
});

test('the marker makes no array in a frame, uploads its discs only when they change, and draws in every view that holds the cell', async t => {
  const harness = await viewerWithCells(t);
  const { viewer } = harness;
  viewer.setCellMarker('form', 5);
  harness.frame(16);
  const uploadsBefore = harness.calls.filter(([name]) => name === 'bufferData' || name === 'bufferSubData').length;
  const drawsBefore = harness.context.draws.length;
  // Each frame turns the camera a little, so each draws the marker again.
  const made = harness.framesMake(4, () => {
    const camera = viewer.getCameraState();
    viewer.setCameraState({ ...camera, orbit: { ...camera.orbit, theta: camera.orbit.theta + 0.01 } });
  });
  assert.equal(discDraws(harness, drawsBefore).length, 4, 'the marker was drawn in each frame');
  const madeByMarker = Object.values(made).flatMap(sites => Object.keys(sites)).filter(site => site.includes('cell-marker') || site.includes('overlays/shared'));
  assert.deepEqual(madeByMarker, []);
  const uploadsAfter = harness.calls.filter(([name]) => name === 'bufferData' || name === 'bufferSubData').length;
  assert.equal(uploadsAfter, uploadsBefore, 'the same discs are not uploaded again');

  harness.keepView('Kept');
  const from = harness.context.draws.length;
  harness.frame(16);
  assert.equal(discDraws(harness, from).length, 2, 'the live view and the kept view');
});

test('marks follow the cells: another dataset drops them, cells cut drop theirs, an unplaced cell is not drawn', async t => {
  const harness = await viewerWithCells(t);
  const { viewer } = harness;
  viewer.setCellMarker('form', 10);
  viewer.setCellMarker('details', 250);
  const payload = harness.publishCells(400, 2);
  let from = harness.context.draws.length;
  harness.frame(16);
  assert.equal(discDraws(harness, from).length, 0, 'another dataset dropped the marks');

  viewer.setCellMarker('form', 10);
  viewer.setCellMarker('details', 250);
  const kept = 200;
  viewer.resizeLiveCells({
    ...payload,
    positions: payload.positions.slice(0, kept * 2),
    colors: payload.colors.slice(0, kept * 4),
    transparency: payload.transparency.slice(0, kept),
    pointCount: kept,
  });
  from = harness.context.draws.length;
  harness.frame(16);
  const draws = discDraws(harness, from);
  assert.equal(draws.length, 1);
  assert.equal(draws[0].args[3], 2, 'the cell kept is still marked, the cell cut is not');
  assert.deepEqual(uploadedCentres(harness, 1)[0].slice(0, 2), [payload.positions[20], payload.positions[21]]);

  const unplaced = harness.publishCells(50, 2);
  unplaced.positions[2 * 4] = Number.NaN;
  unplaced.positions[2 * 4 + 1] = Number.NaN;
  harness.viewer.setData({ ...unplaced });
  viewer.setCellMarker('form', 4);
  from = harness.context.draws.length;
  harness.frame(16);
  assert.equal(discDraws(harness, from).length, 0, 'the view does not place the cell');
});

test('the marker comes back after a lost context, from the marks kept', async t => {
  const harness = await viewerWithCells(t);
  const { viewer, canvas } = harness;
  viewer.setCellMarker('form', 8);
  harness.frame(16);
  canvas.dispatchEvent({ type: 'webglcontextlost', preventDefault() {} });
  canvas.dispatchEvent({ type: 'webglcontextrestored', preventDefault() {} });
  const from = harness.context.draws.length;
  for (let frame = 0; frame < 3; frame++) harness.frame(16);
  assert.ok(discDraws(harness, from).length >= 1, 'drawn on the restored context');
});

/** A window stand-in for the page module: its keydown listeners, by phase. */
function standInWindow(t) {
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const listeners = [];
  const view = {
    addEventListener(type, listener, capture) { listeners.push({ type, listener, capture: capture === true }); },
    removeEventListener(type, listener, capture) {
      const at = listeners.findIndex(entry => entry.type === type && entry.listener === listener && entry.capture === (capture === true));
      if (at >= 0) listeners.splice(at, 1);
    },
    listeners,
  };
  Object.defineProperty(globalThis, 'window', { value: view, writable: true, configurable: true });
  t.after(() => {
    if (saved === undefined) delete globalThis.window;
    else Object.defineProperty(globalThis, 'window', saved);
  });
  return view;
}

/** A key press as the page's capture listeners on the window hear it. */
function keyDown(view, key, extra = {}) {
  const event = {
    type: 'keydown', key, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, target: null,
    defaultPrevented: false, propagationStopped: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this.propagationStopped = true; },
    ...extra,
  };
  for (const { listener } of view.listeners.filter(entry => entry.type === 'keydown' && entry.capture)) listener(event);
  return event;
}

/** The viewer's side of a pick, held by the test: `click(cellIndex)` and `end(reason)`. */
function viewerStandIn() {
  let armed = null;
  const marks = new Map();
  return {
    armCellPick(callbacks) {
      if (armed !== null) armed.onEnd('replaced');
      armed = callbacks;
      const entry = callbacks;
      return { disarm() { if (armed === entry) armed = null; } };
    },
    click(cellIndex) {
      const entry = armed;
      if (entry.onPick({ viewId: 'live', cellIndex })) armed = null;
    },
    end(reason) {
      const entry = armed;
      armed = null;
      entry.onEnd(reason);
    },
    isArmed: () => armed !== null,
    setCellMarker(key, cell) {
      if (cell === null) marks.delete(key);
      else marks.set(key, cell);
    },
    marks,
  };
}

function requestRecorded(viewer, state, accept = () => null) {
  const heard = [];
  const pick = requestCellPick({
    viewer,
    state,
    label: 'Root',
    accept,
    onPicked: picked => heard.push(['picked', picked]),
    onEnded: reason => heard.push(['ended', reason]),
    announce: sentence => heard.push(['said', sentence]),
  });
  return { heard, pick };
}

test('the page\'s pick names the cell by its original position, says a refusal and stays armed, and is heard ending once', t => {
  const view = standInWindow(t);
  const viewer = viewerStandIn();
  // Open cells 0..3 are the file's cells 10, 20, 30, 40.
  const state = { cellIdentity: createCellIdentity({ nObs: 50, kept: Uint32Array.of(10, 20, 30, 40) }) };
  const { heard, pick } = requestRecorded(viewer, state, original => (original === 20 ? 'That cell is outside the cells it is computed on.' : null));
  assert.equal(heard.length, 1, 'arming is said');
  viewer.click(1);
  assert.equal(viewer.isArmed(), true, 'a refused cell keeps the pick');
  assert.deepEqual(heard[1], ['said', 'That cell is outside the cells it is computed on.']);
  viewer.click(2);
  assert.deepEqual(heard.slice(2), [['picked', { original: 30, viewId: 'live' }], ['ended', 'picked']]);
  assert.equal(view.listeners.length, 0, 'the Escape listener is gone with the pick');
  pick.cancel();
  assert.equal(heard.length, 4, 'an ended pick is not ended again');
});

test('Escape cancels the pick only when it is unclaimed, and then does nothing else', t => {
  const view = standInWindow(t);
  const viewer = viewerStandIn();
  const state = { cellIdentity: createCellIdentity({ nObs: 5 }) };
  const { heard } = requestRecorded(viewer, state);
  // Claimed by a control's own handler, typed into a field, with a modifier: not the pick's.
  keyDown(view, 'Escape', { defaultPrevented: true });
  keyDown(view, 'Escape', { target: { tagName: 'INPUT', getAttribute: () => 'text' } });
  keyDown(view, 'Escape', { shiftKey: true });
  keyDown(view, 'a');
  assert.equal(viewer.isArmed(), true);
  const event = keyDown(view, 'Escape');
  assert.equal(event.defaultPrevented, true);
  assert.equal(event.propagationStopped, true, 'select mode\'s own Escape does not hear it');
  assert.equal(viewer.isArmed(), false);
  assert.deepEqual(heard.slice(1), [['said', 'Root unchanged.'], ['ended', 'escape']]);
  assert.equal(view.listeners.length, 0);
});

test('the page\'s pick hears the viewer\'s ends and its own cancel once each', t => {
  standInWindow(t);
  const viewer = viewerStandIn();
  const state = { cellIdentity: createCellIdentity({ nObs: 5 }) };
  const first = requestRecorded(viewer, state);
  const second = requestRecorded(viewer, state);
  assert.deepEqual(first.heard.slice(1), [['ended', 'replaced']]);
  viewer.end('tool');
  assert.deepEqual(second.heard.slice(1), [['said', 'Root unchanged.'], ['ended', 'tool']]);
  const third = requestRecorded(viewer, state);
  viewer.end('dataset');
  assert.deepEqual(third.heard.slice(1), [['ended', 'dataset']]);
  const fourth = requestRecorded(viewer, state);
  fourth.pick.cancel();
  fourth.pick.cancel();
  assert.equal(viewer.isArmed(), false);
  assert.deepEqual(fourth.heard.slice(1), [['ended', 'cancelled']]);
});

test('a mark names a cell by its original position and is drawn only while the cell is open', () => {
  const viewer = viewerStandIn();
  const state = { cellIdentity: createCellIdentity({ nObs: 50, kept: Uint32Array.of(10, 20, 30, 40) }) };
  assert.equal(markCell({ viewer, state }, 'form', 30), true);
  assert.equal(viewer.marks.get('form'), 2);
  assert.equal(markCell({ viewer, state }, 'form', 25), false, 'not open');
  assert.equal(viewer.marks.has('form'), false);
  assert.equal(markCell({ viewer, state }, 'form', 99), false, 'not a cell of the file');
  markCell({ viewer, state }, 'form', 40);
  markCell({ viewer, state }, 'form', null);
  assert.equal(viewer.marks.size, 0);
});
