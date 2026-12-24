/**
 * Every point pass (live or kept, every cell or a reduced level, culled or
 * not) publishes one uniform set through one rule (`_applyPointUniforms`):
 * the products the vertex shaders would otherwise form per vertex, the
 * sprite cap, the shared fog model and the light. And a culled pass culls
 * with a tree it has validated against its cells.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { HighPerfRenderer } from '../assets/js/rendering/high-perf-renderer.js';
import { fogScale } from '../assets/js/rendering/shaders/fog-shaders.js';
import {
  HP_FS_FULL, HP_FS_FULL_NO_DEPTH, HP_FS_LIGHT, HP_FS_LIGHT_NO_DEPTH, HP_FS_SCULPTED, HP_FS_SCULPTED_NO_DEPTH, HP_FS_ULTRALIGHT,
  sculptedCenterShade,
} from '../assets/js/rendering/shaders/high-perf-shaders.js';
import { viewerInNode } from './helpers/viewer-in-node.mjs';

const POINT_FRAGMENT_SHADERS = new Set([
  HP_FS_FULL, HP_FS_FULL_NO_DEPTH, HP_FS_LIGHT, HP_FS_LIGHT_NO_DEPTH, HP_FS_ULTRALIGHT, HP_FS_SCULPTED, HP_FS_SCULPTED_NO_DEPTH,
]);

/** A grid of the live view in 2-D and a kept view in 3-D, culled and with levels of detail. */
async function gridOfPanes(t, quality = 'full') {
  const harness = await viewerInNode(t);
  const { viewer } = harness;
  const { positions } = harness.publishCells(30_000, 3);
  viewer.setShaderQuality(quality);
  viewer.setFrustumCulling(true);
  viewer.setAdaptiveLOD(true);
  harness.keepView();
  viewer.updatePositions(positions.subarray(0, 60_000).slice(), 2, 'X_flat');
  viewer.setViewEmbedding('live', { dimension: 2, layoutKey: 'X_flat' });
  viewer.setViewLayout('grid', 'live');
  viewer.start();
  for (let frame = 0; frame < 6; frame++) harness.frame();
  return harness;
}

const POINT_UNIFORMS = [
  'u_mvpMatrix', 'u_modelViewMatrix', 'u_projectionMatrix',
  'u_pointSize', 'u_sizeAttenuation', 'u_pointScale', 'u_pointSizeMax', 'u_pointPixelRatio',
  'u_fogNear', 'u_fogScale', 'u_fogColor', 'u_lightDir', 'u_halfDir', 'u_invCenterShade',
];

test('every point pass publishes each point uniform its program declares before it draws', async t => {
  for (const quality of ['full', 'light', 'sculpted', 'ultralight']) {
    const harness = await gridOfPanes(t, quality);
    const { context, viewer } = harness;
    const from = context.calls.length;
    viewer.setPointSize(3);
    harness.frame();
    let program = null;
    let written = new Set();
    const passes = [];
    for (const [name, ...args] of context.calls.slice(from)) {
      if (name === 'useProgram') {
        program = args[0];
        written = new Set();
      } else if (name.startsWith('uniform') && args[0]?.program === program) {
        written.add(args[0].name);
      } else if ((name.startsWith('draw') || name.startsWith('multiDraw')) && program !== null
        && context.programSources(program).some(source => POINT_FRAGMENT_SHADERS.has(source))) {
        passes.push({ program, written });
      }
    }
    assert.ok(passes.length >= 2, `${quality}: both panes draw points`);
    for (const pass of passes) {
      // The context answers a location only for a uniform the program
      // declares, so what is written is of the program; each of the point
      // uniforms it declares is written (the camera's products and the
      // sprite in every program, the fog and the light where it shades).
      const declared = POINT_UNIFORMS.filter(name => context.programUniforms(pass.program).includes(name));
      assert.ok(declared.includes('u_modelViewMatrix') && declared.includes('u_pointSizeMax') && declared.includes('u_pointPixelRatio'), `${quality}: the program declares the point uniforms`);
      const missing = declared.filter(name => !pass.written.has(name));
      assert.deepEqual(missing, [], `${quality}: every point uniform its program declares is published for its pass`);
    }
  }
});

test('the point uniforms are the camera\'s products, the sprite cap, the fog model and the light', () => {
  const published = [];
  const gl = {
    uniform1f(location, value) { published.push([location, value]); },
    uniform3fv(location, value) { published.push([location, Array.from(value)]); },
    uniformMatrix4fv(location, _transpose, value) { published.push([location, Array.from(value)]); },
  };
  const renderer = Object.assign(Object.create(HighPerfRenderer.prototype), {
    fogFar: 9,
    fogNear: 2,
  });
  const names = [
    'u_mvpMatrix', 'u_modelViewMatrix', 'u_projectionMatrix',
    'u_pointSize', 'u_sizeAttenuation', 'u_pointScale', 'u_pointSizeMax', 'u_pointPixelRatio',
    'u_lightingStrength', 'u_fogNear', 'u_fogScale',
    'u_fogColor', 'u_lightDir', 'u_halfDir', 'u_invCenterShade',
  ];
  const uniforms = Object.fromEntries(names.map(name => [name, name]));
  uniforms.u_lightingStrength = null;
  // A translation for the model and a scale for the view: their product is
  // what the vertex shaders would otherwise form per vertex.
  const model = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3, 4, 5, 1];
  const view = [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1];
  const fov = 1.2;
  renderer._applyPointUniforms(
    gl, uniforms, [16], view, model, [17], 7, 0.5, 600, fov,
    0.8, 0.3, [0.1, 0.2, 0.3], [0, 0, 1], 160, 2,
  );
  const pointScale = (600 / (2 * Math.tan(fov / 2))) * 0.01;
  assert.deepEqual(published, [
    ['u_mvpMatrix', [16]],
    ['u_modelViewMatrix', [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 6, 8, 10, 1]],
    ['u_projectionMatrix', [17]],
    ['u_pointSize', 7],
    ['u_sizeAttenuation', 0.5],
    ['u_pointScale', pointScale],
    // The sprite cap (rendering/point-sprite.js).
    ['u_pointSizeMax', 160],
    ['u_pointPixelRatio', 2],
    // The shared fog model's two uniforms (fog-shaders.js).
    ['u_fogNear', 2],
    ['u_fogScale', fogScale(0.3, 2, 9)],
    ['u_fogColor', [0.1, 0.2, 0.3]],
    ['u_lightDir', [0, 0, 1]],
    ['u_halfDir', [0, 0, 1]],
    ['u_invCenterShade', 1 / sculptedCenterShade([0, 0, 1])],
  ]);
});

test('a culled pass, live or kept, culls with a tree it has validated against its cells', async t => {
  const validated = new Set();
  const own = HighPerfRenderer.prototype._validateSpatialOwnerOnce;
  HighPerfRenderer.prototype._validateSpatialOwnerOnce = function (tree) {
    validated.add(tree.root);
    return own.call(this, tree);
  };
  const collect = HighPerfRenderer.prototype._collectVisibleLeafRuns;
  const culledRoots = new Set();
  HighPerfRenderer.prototype._collectVisibleLeafRuns = function (state, root, planes) {
    culledRoots.add(root);
    return collect.call(this, state, root, planes);
  };
  t.after(() => {
    HighPerfRenderer.prototype._validateSpatialOwnerOnce = own;
    HighPerfRenderer.prototype._collectVisibleLeafRuns = collect;
  });
  const harness = await gridOfPanes(t);
  harness.viewer.setPointSize(4);
  harness.frame();
  assert.equal(culledRoots.size, 2, 'the live pane and the kept pane each cull with their own tree');
  for (const root of culledRoots) assert.ok(validated.has(root), 'every tree culled with was validated');
});

test('a spatial owner is validated once, however many frames cull with it', () => {
  let walks = 0;
  const renderer = Object.assign(Object.create(HighPerfRenderer.prototype), {
    _validatedSpatialIndices: new WeakSet(),
  });
  const tree = { validatePointCount() { walks++; return { valid: true }; } };
  renderer._validateSpatialOwnerOnce(tree);
  renderer._validateSpatialOwnerOnce(tree);
  assert.equal(walks, 1);
});
