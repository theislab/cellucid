/**
 * The full-window selection overlay canvas (lasso, proximity and KNN
 * indicators, the projectile charge ring) is hidden whenever nothing is drawn
 * on it, so a transparent layer the size of the window is not composited over
 * the scene every frame. Asked of the real viewer (`helpers/viewer-in-node.mjs`):
 * the overlay's own `display`, as each gesture leaves it.
 *
 * The legend's counts, which a visibility frame refreshes only while the
 * legend's panel is open, are walked in `browser/actions-fields.spec.mjs`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { viewerInNode } from './helpers/viewer-in-node.mjs';

/** A press, move or release on the plot, Alt held when `alt` (a selection gesture). */
function pointer(canvas, type, [x, y], alt = true) {
  return { type, clientX: x, clientY: y, button: 0, buttons: 1, altKey: alt, target: canvas, preventDefault() {}, stopPropagation() {} };
}

test('the overlay starts hidden, shows while a lasso, a proximity ring or a charge ring is drawn, and hides when cleared', async t => {
  const harness = await viewerInNode(t);
  const { viewer, canvas } = harness;
  harness.publishCells(800, 3);
  viewer.start();
  for (let frame = 0; frame < 3; frame++) {
    harness.frame();
    await harness.tasks();
  }
  const overlay = canvas.parentNode.children.find(element => element.id === 'lasso-overlay');
  assert.ok(overlay, 'the overlay is on the page');
  const shown = () => overlay.style.display !== 'none';
  assert.equal(shown(), false, 'nothing drawn: hidden from the start');

  // A lasso: shown while it is drawn, hidden once it is let go.
  viewer.setLassoEnabled(true);
  canvas.dispatchEvent(pointer(canvas, 'mousedown', [100, 100]));
  for (const at of [[200, 100], [200, 200], [100, 200]]) {
    harness.windowEvent('mousemove', pointer(canvas, 'mousemove', at));
    harness.frame();
  }
  assert.equal(shown(), true, 'a lasso being drawn');
  harness.windowEvent('mouseup', pointer(canvas, 'mouseup', [100, 200]));
  harness.frame();
  assert.equal(shown(), false, 'the lasso let go');
  viewer.setLassoEnabled(false);

  // A proximity ring, from a cell under the pointer.
  viewer.setProximityEnabled(true);
  let press = null;
  for (let x = 20; x < 400 && press === null; x += 10) {
    for (let y = 20; y < 300 && press === null; y += 10) if (viewer.pickCellAtScreen(x, y) >= 0) press = [x, y];
  }
  assert.ok(press, 'a cell to press on');
  canvas.dispatchEvent(pointer(canvas, 'mousedown', press));
  harness.windowEvent('mousemove', pointer(canvas, 'mousemove', [press[0] + 30, press[1] + 20]));
  harness.frame();
  assert.equal(shown(), true, 'a proximity ring being dragged');
  harness.windowEvent('mouseup', pointer(canvas, 'mouseup', [press[0] + 30, press[1] + 20]));
  harness.frame();
  assert.equal(shown(), false, 'the ring let go');
  viewer.setProximityEnabled(false);

  // A projectile's charge ring, in free fly.
  viewer.setNavigationMode('free');
  await new Promise(resolve => viewer.setProjectilesEnabled(true, resolve));
  canvas.dispatchEvent(pointer(canvas, 'mousedown', [200, 150], false));
  for (let frame = 0; frame < 5; frame++) harness.frame(100);
  assert.equal(shown(), true, 'a shot charging');
  harness.windowEvent('mouseup', pointer(canvas, 'mouseup', [200, 150], false));
  harness.frame();
  assert.equal(shown(), false, 'the shot fired');
});
