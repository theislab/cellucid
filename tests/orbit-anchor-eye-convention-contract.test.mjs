/**
 * The orbit anchor shades its compass for the pane's camera: the eye it gives
 * its shader (`u_cameraPos`) is the eye the pane is drawn from, the one its
 * view matrix places. A latitude convention instead would, at the horizon
 * (phi = pi/2), put the eye straight overhead, so specular highlights and rim
 * light would face a camera that is not there.
 *
 * Asked of the real viewer (`helpers/viewer-in-node.mjs`): the eye is read
 * back from the view matrix the anchor draws with, never restated here.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { viewerInNode } from './helpers/viewer-in-node.mjs';

/** The eye of a rigid view matrix (column-major): -R^T t. */
function eyeOf(view) {
  const t = [view[12], view[13], view[14]];
  return [0, 1, 2].map(axis => -(view[axis * 4] * t[0] + view[axis * 4 + 1] * t[1] + view[axis * 4 + 2] * t[2]));
}

/**
 * Every anchor draw of one frame: the eye its shader is given and the eye
 * its view matrix places, copied when they are set (a pane's matrices are
 * written in place for the next pane).
 */
function anchorEyesOfOneFrame(harness, change) {
  const { gl } = harness;
  const draws = [];
  let pending = null;
  const setMatrix = gl.uniformMatrix4fv;
  const setVector = gl.uniform3f;
  gl.uniformMatrix4fv = function (location, transpose, data) {
    if (location?.name === 'u_viewMatrix' && harness.context.programSources(location.program).some(text => text.includes('u_cameraPos'))) {
      pending = { view: Array.from(data) };
    }
    return setMatrix.call(this, location, transpose, data);
  };
  gl.uniform3f = function (location, x, y, z) {
    if (location?.name === 'u_cameraPos' && pending !== null) {
      draws.push({ shaded: [x, y, z], drawn: eyeOf(pending.view) });
      pending = null;
    }
    return setVector.call(this, location, x, y, z);
  };
  try {
    change();
    harness.frame();
  } finally {
    gl.uniformMatrix4fv = setMatrix;
    gl.uniform3f = setVector;
  }
  return draws;
}

function assertSameEye(actual, expected, label) {
  for (let axis = 0; axis < 3; axis++) {
    // The view matrix is float32: the eye read back from it agrees to its precision.
    assert.ok(Math.abs(actual[axis] - expected[axis]) <= 1e-5 * Math.max(1, Math.abs(expected[axis])), `${label}: ${actual} against ${expected}`);
  }
}

test('the anchor shades for the eye its pane is drawn from, at the horizon and off it', async t => {
  const harness = await viewerInNode(t);
  const { viewer } = harness;
  harness.publishCells(2_000, 3);
  viewer.setShowOrbitAnchor(true);
  viewer.start();
  harness.frame();
  for (const [theta, phi] of [[0, Math.PI / 2], [0.7, Math.PI / 2], [2.4, 0.6], [-1.1, 2.3]]) {
    const state = viewer.getCameraState();
    const draws = anchorEyesOfOneFrame(harness, () => viewer.setCameraState({
      ...state,
      navigationMode: 'orbit',
      orbit: { ...state.orbit, theta, phi, radius: 3.5, targetRadius: 3.5, target: [0.25, -0.5, 0.75] },
    }));
    assert.equal(draws.length, 1, `one anchor at theta ${theta}, phi ${phi}`);
    assertSameEye(draws[0].shaded, draws[0].drawn, `theta ${theta}, phi ${phi}`);
    if (phi === Math.PI / 2) {
      // At the horizon the eye is level with the target, never overhead.
      assert.ok(Math.abs(draws[0].shaded[1] - -0.5) < 1e-6, `level at theta ${theta}`);
    }
  }
});

test('a kept view on its own camera shades its anchor for its own eye', async t => {
  const harness = await viewerInNode(t, { width: 800 });
  const { viewer } = harness;
  harness.publishCells(2_000, 3);
  viewer.setShowOrbitAnchor(true);
  const kept = harness.keepView();
  viewer.setViewLayout('grid', 'live');
  viewer.setCamerasLocked(false);
  viewer.start();
  harness.frame();
  const draws = anchorEyesOfOneFrame(harness, () => {
    const state = viewer.getCameraState();
    viewer.setCameraState({ ...state, orbit: { ...state.orbit, theta: 1.2, phi: Math.PI / 2, radius: 4, targetRadius: 4 } });
    const keptState = viewer.getViewCameraState(kept);
    viewer.setViewCameraState(kept, { ...keptState, orbit: { ...keptState.orbit, theta: -0.4, phi: 1.1, radius: 2.5, targetRadius: 2.5 } });
  });
  assert.equal(draws.length, 2, 'one anchor in each pane');
  for (const [index, draw] of draws.entries()) assertSameEye(draw.shaded, draw.drawn, `pane ${index}`);
  assert.notDeepEqual(draws[0].shaded, draws[1].shaded, 'each pane its own eye');
});
