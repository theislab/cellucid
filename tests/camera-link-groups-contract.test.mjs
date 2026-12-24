/**
 * The per-view camera model of `rendering/viewer.js`, asked of the real
 * viewer (`helpers/viewer-in-node.mjs`).
 *
 * Every view owns a camera state, navigation mode included. The focused view
 * is drawn from the global camera and, with "Link cameras" on, so is every
 * other view that shows the same representation (layout) -- never a view of
 * another representation, since one camera cannot serve a 3D and a 2D view
 * or two embeddings of different shape. With one shared camera, a 2D view's
 * planar default would make every linked 3D view planar ("the camera sticks
 * to planar"). The panes drawn and the state presented to figure export read
 * the same link.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import { viewerInNode } from './helpers/viewer-in-node.mjs';

const POINTS = 600;

/**
 * A viewer with the live view on `X_umap_3d` and one kept view for each
 * further entry of `layouts` (`[layoutKey, dimension]`), each kept view
 * switched to its layout, laid out as a grid with the live view focused and
 * cameras linked (the viewer's start). Answers the harness and the view ids
 * in presentation order.
 */
async function viewsOf(t, layouts) {
  const harness = await viewerInNode(t, { width: 900, height: 600 });
  const { viewer } = harness;
  const { positions } = harness.publishCells(POINTS, 3, 'X_umap_3d');
  const ids = ['live'];
  for (const [layoutKey, dimension] of layouts) {
    const id = harness.keepView(layoutKey);
    if (layoutKey !== 'X_umap_3d') {
      const own = new Float32Array(POINTS * dimension);
      for (let cell = 0; cell < POINTS; cell++) {
        for (let axis = 0; axis < dimension; axis++) own[cell * dimension + axis] = positions[cell * 3 + axis] * 0.5;
      }
      viewer.setViewPositions(id, own, dimension);
    }
    viewer.setViewEmbedding(id, { dimension, layoutKey });
    ids.push(id);
  }
  viewer.setViewLayout('grid', 'live');
  viewer.start();
  harness.frame();
  return { harness, viewer, ids };
}

/** The camera of `viewId` as the viewer holds it, turned to `theta` (a marker) and in `mode` when given. */
function turned(viewer, viewId, theta, mode = null) {
  const state = viewer.getViewCameraState(viewId);
  return { ...state, navigationMode: mode ?? state.navigationMode, orbit: { ...state.orbit, theta } };
}

const thetaOf = (viewer, viewId) => viewer.getViewCameraState(viewId).orbit.theta;

/** Focus `viewId`, as a click on its pane does. */
const focus = (viewer, viewId) => viewer.setViewLayout('grid', viewId);

/**
 * The model-view matrix each pane's points are drawn with in one frame, by
 * pane (its viewport's left edge), copied when set: what the render loop
 * drew each pane from.
 */
function paneMatrices(harness, panes) {
  const { gl, context } = harness;
  const byPane = new Map();
  let modelView = null;
  const setMatrix = gl.uniformMatrix4fv;
  gl.uniformMatrix4fv = function (location, transpose, data) {
    if (location?.name === 'u_modelViewMatrix') modelView = { program: location.program, matrix: Array.from(data) };
    return setMatrix.call(this, location, transpose, data);
  };
  const drawsBefore = context.draws.length;
  const seen = [];
  const drawArrays = gl.drawArrays;
  gl.drawArrays = function (...args) {
    seen.push(modelView);
    return drawArrays.apply(this, args);
  };
  try {
    harness.frame();
  } finally {
    gl.uniformMatrix4fv = setMatrix;
    gl.drawArrays = drawArrays;
  }
  const draws = context.draws.slice(drawsBefore).filter(draw => draw.name === 'drawArrays');
  draws.forEach((draw, index) => {
    // A point draw: its program is the one the model-view matrix was set on.
    const set = seen[index];
    if (set !== null && set.program === draw.program && !byPane.has(draw.viewport[0])) byPane.set(draw.viewport[0], set.matrix);
  });
  assert.equal(byPane.size, panes, 'every pane drawn');
  return [...byPane.entries()].sort((a, b) => a[0] - b[0]).map(([, matrix]) => matrix);
}

test('linked cameras group views by representation, never across representations', async t => {
  const { viewer, ids } = await viewsOf(t, [['X_umap_3d', 3], ['X_umap_2d', 2], ['X_pca_3d', 3]]);
  const [live, sameShape, flat, otherShape] = ids;
  assert.deepEqual(viewer.getCameraLinkGroups(), [[live, sameShape]]);

  // The focused view's turn reaches the other view of its embedding only.
  viewer.setCameraState(turned(viewer, live, 0.9));
  assert.equal(thetaOf(viewer, sameShape), 0.9);
  assert.notEqual(thetaOf(viewer, flat), 0.9);
  assert.notEqual(thetaOf(viewer, otherShape), 0.9);

  // Unlinked: no group, and a turn of the focused view reaches no other.
  viewer.setCamerasLocked(false);
  assert.deepEqual(viewer.getCameraLinkGroups(), []);
  viewer.setCameraState(turned(viewer, live, 1.4));
  assert.equal(thetaOf(viewer, sameShape), 0.9);
  assert.throws(() => viewer.setCamerasLocked('true'), { code: 'camera-lock-flag' });
});

test('every view navigates by its own mode: a 2D view never makes a 3D view planar', async t => {
  const { viewer, ids } = await viewsOf(t, [['X_umap_2d', 2]]);
  const [live, flat] = ids;
  const modeChanges = [];
  viewer.setNavigationModeChangeHandler((viewId, mode) => modeChanges.push([viewId, mode]));
  viewer.setViewCameraState(flat, turned(viewer, flat, 0.3, 'planar'));
  viewer.setCameraState(turned(viewer, live, 0.6, 'orbit'));
  modeChanges.length = 0;
  // Linking is on, but the two views show different representations.
  assert.deepEqual(viewer.getCameraLinkGroups(), []);
  assert.equal(viewer.getViewNavigationMode(live), 'orbit');
  assert.equal(viewer.getViewNavigationMode(flat), 'planar');

  // Focusing the 2D view loads its camera and its mode; the 3D view keeps
  // orbiting in its own stored camera.
  focus(viewer, flat);
  assert.equal(viewer.getFocusedViewId(), flat);
  assert.equal(viewer.getCameraState().navigationMode, 'planar');
  assert.equal(viewer.getViewNavigationMode(live), 'orbit');
  assert.deepEqual(modeChanges, [[flat, 'planar']]);

  // And back: the 3D view orbits again, from where it was.
  focus(viewer, live);
  assert.equal(viewer.getCameraState().navigationMode, 'orbit');
  assert.equal(viewer.getCameraState().orbit.theta, 0.6);
  assert.equal(viewer.getViewNavigationMode(flat), 'planar');
  assert.deepEqual(modeChanges, [[flat, 'planar'], [live, 'orbit']]);
});

test('a focus change stores the live camera in every linked view, then loads the incoming one', async t => {
  const { viewer, ids } = await viewsOf(t, [['X_umap_3d', 3], ['X_pca_3d', 3]]);
  const [live, linked, other] = ids;
  viewer.setViewCameraState(other, turned(viewer, other, 0.3));
  // The person turns the linked pair.
  viewer.setCameraState(turned(viewer, live, 0.9));
  focus(viewer, other);
  assert.equal(thetaOf(viewer, live), 0.9);
  assert.equal(thetaOf(viewer, linked), 0.9, 'the linked view keeps what it showed');
  assert.equal(viewer.getCameraState().orbit.theta, 0.3, 'the incoming view brings its own camera');

  // A turn of the other embedding reaches neither of the pair.
  viewer.setCameraState(turned(viewer, other, 1.7));
  assert.equal(thetaOf(viewer, live), 0.9);
  assert.equal(thetaOf(viewer, linked), 0.9);

  // Focusing either view of the linked pair draws both from the global camera.
  focus(viewer, linked);
  assert.equal(viewer.getCameraState().orbit.theta, 0.9);
  viewer.setCameraState(turned(viewer, linked, 2.1));
  assert.equal(thetaOf(viewer, live), 2.1);
  assert.equal(thetaOf(viewer, other), 1.7);
});

test('removing the focused view keeps its linked views on the global camera, and drops its own', async t => {
  const { viewer, ids } = await viewsOf(t, [['X_umap_3d', 3]]);
  const [live, kept] = ids;
  focus(viewer, kept);
  viewer.setCameraState(turned(viewer, kept, 0.7));
  viewer.removeSnapshotView(kept);
  assert.equal(viewer.getFocusedViewId(), live);
  assert.equal(viewer.getCameraState().orbit.theta, 0.7, 'the linked live view keeps the shared camera');
  assert.equal(thetaOf(viewer, live), 0.7);
});

test('linking gives each group of one representation one camera; unlinking keeps every view as it is', async t => {
  const { viewer, ids } = await viewsOf(t, [['X_pca_2d', 2], ['X_pca_2d', 2], ['X_umap_3d', 3]]);
  const [live, flatFirst, flatSecond, sameShape] = ids;
  const published = [];
  viewer.onPresentedViewStateChanged(event => published.push(event.reason));
  viewer.setCamerasLocked(false);
  viewer.setViewCameraState(flatFirst, turned(viewer, flatFirst, 0.2, 'planar'));
  viewer.setViewCameraState(flatSecond, turned(viewer, flatSecond, 0.4, 'free'));
  viewer.setViewCameraState(sameShape, turned(viewer, sameShape, 0.6));
  viewer.setCameraState(turned(viewer, live, 0.8));
  published.length = 0;

  viewer.setCamerasLocked(true);
  // The focused group follows the global camera; the other group takes the
  // camera of its first view, mode included.
  assert.deepEqual(viewer.getCameraLinkGroups(), [[live, sameShape], [flatFirst, flatSecond]]);
  assert.equal(thetaOf(viewer, sameShape), 0.8);
  assert.equal(thetaOf(viewer, flatSecond), 0.2);
  assert.equal(viewer.getViewNavigationMode(flatSecond), 'planar');
  assert.deepEqual(published, ['camera-lock']);
  // Linking twice publishes nothing.
  viewer.setCamerasLocked(true);
  assert.deepEqual(published, ['camera-lock']);

  // Unlinking leaves each view with exactly what it showed.
  viewer.setCameraState(turned(viewer, live, 1.5));
  viewer.setCamerasLocked(false);
  assert.equal(thetaOf(viewer, sameShape), 1.5);
  assert.equal(thetaOf(viewer, live), 1.5);
  viewer.setCameraState(turned(viewer, live, 2.5));
  assert.equal(thetaOf(viewer, sameShape), 1.5);
});

test('a hidden live view is in no link group', async t => {
  const { viewer, ids } = await viewsOf(t, [['X_umap_3d', 3]]);
  assert.deepEqual(viewer.getCameraLinkGroups(), [ids]);
  focus(viewer, ids[1]);
  viewer.setLiveViewHidden(true);
  assert.deepEqual(viewer.getCameraLinkGroups(), []);
});

test('while a restore visits a live view the person removed, the view in focus before stays on the screen', async t => {
  const { harness, viewer, ids } = await viewsOf(t, [['X_umap_3d', 3], ['X_pca_3d', 3]]);
  const [live, first, second] = ids;
  viewer.setViewCameraState(second, turned(viewer, second, -1.2));
  const shown = () => viewer.getPresentedLayout().panes.map(pane => pane.viewId);
  for (const linked of [true, false]) {
    viewer.setCamerasLocked(linked);
    focus(viewer, second);
    viewer.setLiveViewHidden(true);
    viewer.setViewLayout('single', second);
    const [before] = paneMatrices(harness, 1);
    // The visit: `state.setActiveView` of the live view, frames while it reads, then the focus put back.
    viewer.setViewLayout('single', live);
    assert.deepEqual(shown(), [second]);
    const drawn = harness.context.draws.length;
    harness.frame();
    harness.frame();
    assert.equal(harness.context.draws.length, drawn, 'the picture stays: the camera is the live view\'s now');
    viewer.setViewLayout('single', second);
    assert.deepEqual(paneMatrices(harness, 1), [before], 'and is drawn from its own camera again');
    viewer.setLiveViewHidden(false);
  }
  // Side by side, with one kept view left: that one alone fills the plot.
  viewer.removeSnapshotView(first);
  focus(viewer, second);
  viewer.setLiveViewHidden(true);
  focus(viewer, live);
  harness.frame();
  assert.deepEqual(shown(), [second]);
  assert.equal(viewer.getRestingLayout().panes[0].viewId, second);
  focus(viewer, second);
  paneMatrices(harness, 1);
  // Shown again, the live view in focus is the one a single layout shows.
  viewer.setLiveViewHidden(false);
  viewer.setViewLayout('single', live);
  assert.deepEqual(shown(), [live]);
});

test('the panes drawn and the state presented read the one link', async t => {
  const { harness, viewer, ids } = await viewsOf(t, [['X_umap_3d', 3], ['X_pca_3d', 3]]);
  const [live, kept, other] = ids;
  const presentedEye = viewId => viewer.getPresentedViewState(viewId).renderState.cameraPosition;
  const apart = (a, b) => Math.hypot(...presentedEye(a).map((value, axis) => value - presentedEye(b)[axis]));
  viewer.setViewCameraState(other, turned(viewer, other, -1.2));
  viewer.setCameraState(turned(viewer, live, 0.9));
  const [linkedLive, linkedKept, linkedOther] = paneMatrices(harness, 3);
  assert.deepEqual(linkedKept, linkedLive, 'linked panes are drawn from one camera');
  assert.notDeepEqual(linkedOther, linkedLive, 'a pane of another representation from its own, linked or not');
  assert.deepEqual(presentedEye(kept), presentedEye(live), 'figure export is given the camera the panes share');
  assert.ok(apart(other, live) > 0.5, 'and the other representation\'s own');

  viewer.setCamerasLocked(false);
  viewer.setCameraState(turned(viewer, live, 2.4));
  const [ownLive, ownKept, ownOther] = paneMatrices(harness, 3);
  assert.notDeepEqual(ownKept, ownLive, 'an unlinked pane is drawn from its own camera');
  // The focused camera's matrix and a stored camera's are made in one place
  // from the same numbers: a pane that stops following does not move by a bit.
  assert.deepEqual(ownKept, linkedKept, 'which is what it showed when unlinked');
  assert.deepEqual(ownOther, linkedOther);
  assert.ok(apart(kept, live) > 0.5, 'and the camera each pane shows once unlinked');
});

test('a view the single layout does not show is presented as that layout shows it once it is selected', async t => {
  const { viewer, ids } = await viewsOf(t, [['X_umap_3d', 3], ['X_pca_3d', 3]]);
  const [live, linked, other] = ids;
  viewer.setViewCameraState(other, turned(viewer, other, -1.2));
  viewer.setCameraState(turned(viewer, live, 0.9));
  viewer.setViewLayout('single', live);
  const presented = viewId => {
    const { cameraState, renderState } = viewer.getPresentedViewState(viewId);
    return { orbit: cameraState.orbit, mvp: [...renderState.mvpMatrix], eye: renderState.cameraPosition, pane: renderState.pane };
  };
  const hidden = [linked, other].map(presented);
  for (const [index, viewId] of [linked, other].entries()) {
    viewer.setViewLayout('single', viewId);
    assert.deepEqual(presented(viewId), hidden[index]);
  }
  assert.notDeepEqual(hidden[1].mvp, hidden[0].mvp, 'a view of another representation has its own camera');
  assert.equal(viewer.getPresentedLayout().panes.length, 1, 'asking changes nothing of what is shown');
});

test('while a hidden sidebar slides away the panes keep their room, and what they come to is known', async t => {
  const { viewer } = await viewsOf(t, [['X_umap_3d', 3]]);
  const { cssWidth, cssHeight } = viewer.getPresentedLayout().presentedArea;
  // Room for one column beside the sidebar, and for two without it.
  const beside = 1 - Math.min(1, (cssHeight * 0.8) / cssWidth);
  viewer.setViewportLeftOcclusionRatio(beside);
  assert.deepEqual([viewer.getPresentedLayout().cols, viewer.getRestingLayout().cols], [1, 1]);
  assert.equal(viewer.getRestingLayout(), viewer.getPresentedLayout(), 'one layout while nothing slides');
  viewer.setViewportLeftOcclusionRatio(beside, 0);
  assert.deepEqual([viewer.getPresentedLayout().cols, viewer.getRestingLayout().cols], [1, 2]);
  viewer.setViewportLeftOcclusionRatio(0);
  assert.equal(viewer.getRestingLayout(), viewer.getPresentedLayout());
  assert.equal(viewer.getPresentedLayout().cols, 2);
});

test('a pane is drawn from the very eye it presents: its fog and its studio floor are a figure\'s to the bit', async t => {
  // An eye recovered by inverting the view matrix is one float away from the
  // camera's own at about every other angle, so many are asked.
  const { harness, viewer, ids } = await viewsOf(t, [['X_umap_3d', 3], ['X_pca_2d', 2]]);
  const { gl } = harness;
  viewer.setBackground('studio');
  viewer.setCamerasLocked(false);
  /** The eye and the fog's start each pane is drawn with in one frame, by the pane's left edge. */
  const drawn = () => {
    const byPane = new Map();
    const at = () => {
      const left = gl.getParameter(gl.VIEWPORT)[0];
      if (!byPane.has(left)) byPane.set(left, {});
      return byPane.get(left);
    };
    const { uniform1f, uniform3fv } = gl;
    gl.uniform1f = function (location, value) {
      if (location?.name === 'u_fogNear') at().fogNear ??= Math.fround(value);
      return uniform1f.call(this, location, value);
    };
    gl.uniform3fv = function (location, value) {
      if (location?.name === 'u_eye') at().eye ??= Array.from(value);
      return uniform3fv.call(this, location, value);
    };
    try {
      harness.frame();
    } finally {
      gl.uniform1f = uniform1f;
      gl.uniform3fv = uniform3fv;
    }
    return [...byPane.entries()].sort((a, b) => a[0] - b[0]).map(([, pane]) => pane);
  };
  const presented = viewId => {
    const { cameraPosition, fogNear } = viewer.getPresentedViewState(viewId).renderState;
    return { eye: cameraPosition, fogNear: Math.fround(fogNear) };
  };
  drawn();
  for (let turn = 0; turn < 24; turn++) {
    const [live, kept, flat] = ids;
    viewer.setCameraState(turned(viewer, live, 0.31 + turn * 0.47));
    viewer.setViewCameraState(kept, turned(viewer, kept, -1.2 - turn * 0.29, turn % 2 === 0 ? 'orbit' : 'free'));
    const flatCamera = viewer.getViewCameraState(flat);
    viewer.setViewCameraState(flat, {
      ...flatCamera, orbit: { ...flatCamera.orbit, target: [0.1 * turn, -0.07 * turn, 0], radius: 2 + 0.13 * turn, targetRadius: 2 + 0.13 * turn },
    });
    const panes = drawn();
    assert.equal(panes.length, ids.length, `turn ${turn}: every pane drawn`);
    ids.forEach((viewId, pane) => assert.deepEqual(panes[pane], presented(viewId), `turn ${turn}: ${viewId}, drawn and presented`));
    const { cameraPosition } = viewer.getRenderState();
    assert.deepEqual(cameraPosition, presented(live).eye, `turn ${turn}: the live camera, told by the render state`);
    assert.deepEqual(
      viewer.getViewRenderState(kept, { viewportWidth: 300, viewportHeight: 300 }).cameraPosition, presented(kept).eye,
      `turn ${turn}: a kept camera, told by its render state`,
    );
  }
});
