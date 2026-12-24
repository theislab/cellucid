import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildOverlayContext,
} from '../assets/js/rendering/overlays/overlay-context.js';
import { viewerInNode } from './helpers/viewer-in-node.mjs';

function createRenderParams(useAlphaTexture = false) {
  const matrix = new Float32Array(16);
  return {
    mvpMatrix: matrix,
    viewMatrix: matrix,
    modelMatrix: matrix,
    projectionMatrix: matrix,
    viewportWidth: 640,
    viewportHeight: 480,
    fov: Math.PI / 4,
    sizeAttenuation: 1,
    fogDensity: 0,
    fogColor: [1, 1, 1],
    cameraPosition: [0, 0, 3],
    cameraDistance: 3,
    // The sprite cap (rendering/point-sprite.js).
    pointSizeMax: 160,
    pixelRatio: 1,
    useAlphaTexture,
  };
}

function createRenderer() {
  return {
    getFogNear: () => 0,
    getFogFar: () => 10,
    getCurrentLODLevel: () => -1,
    getCurrentLodMembership: () => null,
  };
}

function createContextOptions({
  hpRenderer,
  isSnapshot,
  renderParams = createRenderParams(),
  viewId,
}) {
  return {
    gl: {},
    viewId,
    frameId: 7,
    renderParams,
    timeSeconds: 1,
    deltaTimeSeconds: 1 / 60,
    reducedMotion: false,
    isSnapshot,
    dimensionLevel: 3,
    layoutKey: '3d',
    devicePixelRatio: 2,
    viewportX: 0,
    viewportY: 0,
    scissorEnabled: false,
    outputFramebuffer: null,
    hpRenderer,
    getViewPositions: () => new Float32Array(),
    getViewTransparency: () => new Float32Array(),
    target: {},
  };
}

test('a kept view\'s colors and visibility go to the GPU by the narrowest write, and a failed one leaves the view as it was', async t => {
  const harness = await viewerInNode(t);
  const { viewer, context, gl } = harness;
  const cells = 500;
  harness.publishCells(cells, 3);
  const kept = harness.keepView();
  viewer.setViewLayout('grid', 'live');
  viewer.start();
  for (let frame = 0; frame < 3; frame++) {
    harness.frame();
    await harness.tasks();
  }
  /** The GPU writes one update makes. */
  const writes = attributes => {
    const from = context.calls.length;
    viewer.updateSnapshotAttributes(kept, attributes);
    return context.calls.slice(from).map(([name]) => name)
      .filter(name => /^(bufferData|bufferSubData|tex(Storage|Image|SubImage)[23]D)$/.test(name));
  };
  // Colors alone: one upload, put in the view's draw order on the GPU, and none
  // for the array the view holds.
  // Visibility alone: one texture write, and none when no byte moved. Both:
  // the view's buffer whole, each of the two uploaded once.
  const colors = new Uint8Array(cells * 4).fill(9);
  assert.deepEqual(writes({ colors }), ['texStorage3D', 'texSubImage3D']);
  assert.deepEqual(writes({ colors }), []);
  const hidden = new Uint8Array(cells).fill(1);
  hidden[3] = 0;
  assert.deepEqual(writes({ transparency: hidden }), ['texSubImage3D']);
  assert.deepEqual(writes({ transparency: Uint8Array.from(hidden) }), []);
  assert.deepEqual(writes({ colors: new Uint8Array(cells * 4).fill(7), transparency: new Uint8Array(cells).fill(1) }).sort(),
    ['bufferData', 'texStorage3D', 'texStorage3D', 'texSubImage3D', 'texSubImage3D']);

  // The caller's array is application state, rewritten in place: the view
  // keeps the bytes it accepted.
  writes({ transparency: hidden });
  hidden.fill(0);
  assert.equal(viewer.getViewTransparency(kept)[3], 0);
  assert.equal(viewer.getViewTransparency(kept)[4], 1);
  assert.deepEqual(writes({ transparency: Uint8Array.from(viewer.getViewTransparency(kept)) }), [], 'the renderer holds the same bytes');

  // A write the GPU refuses once fails the update; the accepted bytes are
  // written back, and the view keeps what it showed.
  const upload = gl.texSubImage3D;
  let refuse = true;
  const uploads = [];
  gl.texSubImage3D = function (...args) {
    if (refuse) {
      refuse = false;
      throw new Error('the GPU refused the upload');
    }
    uploads.push(Uint8Array.from(args[10]));
    return upload.apply(this, args);
  };
  try {
    assert.throws(() => viewer.updateSnapshotAttributes(kept, { transparency: new Uint8Array(cells).fill(0) }), /refused the upload/);
  } finally {
    gl.texSubImage3D = upload;
  }
  assert.equal(uploads.length, 1, 'the accepted bytes are written back');
  assert.equal(uploads[0][3], 0, 'the cell hidden before is hidden');
  assert.notEqual(uploads[0][4], 0, 'and its neighbor shown');
  assert.equal(viewer.getViewTransparency(kept)[4], 1, 'the accepted visibility stands');
  assert.deepEqual(writes({ transparency: new Uint8Array(cells).fill(0) }), ['texSubImage3D'], 'and the next update is taken');
});

test('the overlay context carries no point-alpha owner (overlays keep their own visibility)', () => {
  for (const [viewId, isSnapshot] of [['live', false], ['snapshot-a', true]]) {
    const ctx = buildOverlayContext(createContextOptions({
      hpRenderer: createRenderer(),
      isSnapshot,
      viewId,
    }));
    for (const key of ['alphaTexture', 'alphaTexWidth', 'useAlphaTexture']) {
      assert.equal(Object.hasOwn(ctx, key), false, `${viewId} ${key}`);
    }
  }
});
