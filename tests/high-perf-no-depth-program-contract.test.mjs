import assert from 'node:assert/strict';
import test from 'node:test';

import { HighPerfRenderer } from '../assets/js/rendering/high-perf-renderer.js';
import {
  HP_FS_FULL, HP_FS_FULL_NO_DEPTH, HP_FS_LIGHT, HP_FS_LIGHT_NO_DEPTH, HP_FS_SCULPTED, HP_FS_SCULPTED_NO_DEPTH, HP_FS_ULTRALIGHT,
} from '../assets/js/rendering/shaders/high-perf-shaders.js';
import { viewerInNode } from './helpers/viewer-in-node.mjs';

/**
 * A pass drawn without depth may use a quality's no-depth program, and only
 * such a pass.
 *
 * `HP_FS_LIGHT_NO_DEPTH` writes zero-alpha fragments where `HP_FS_LIGHT`
 * discards. That is pixel-identical only while the pass neither tests nor
 * writes depth: with depth writes on, those fragments would occlude what lies
 * behind them. The renderer disables DEPTH_TEST for exactly the dimension
 * levels at or below its threshold (1-D and 2-D views), so the program choice
 * must follow the same rule at every draw site, live and snapshot alike.
 */

function rendererWithQuality(activeQuality) {
  return Object.assign(Object.create(HighPerfRenderer.prototype), {
    activeQuality,
  });
}

test('light draws 1-D and 2-D passes with its no-depth program and 3-D with its own', () => {
  const light = rendererWithQuality('light');
  assert.equal(light._pointProgramName(1), 'lightNoDepth');
  assert.equal(light._pointProgramName(2), 'lightNoDepth');
  assert.equal(light._pointProgramName(3), 'light');
});

test('full draws 1-D and 2-D passes with its no-depth program and 3-D with its own', () => {
  const full = rendererWithQuality('full');
  assert.equal(full._pointProgramName(1), 'fullNoDepth');
  assert.equal(full._pointProgramName(2), 'fullNoDepth');
  assert.equal(full._pointProgramName(3), 'full');
});

test('sculpted draws 1-D and 2-D passes with its no-depth program and 3-D with its own', () => {
  const sculpted = rendererWithQuality('sculpted');
  assert.equal(sculpted._pointProgramName(1), 'sculptedNoDepth');
  assert.equal(sculpted._pointProgramName(2), 'sculptedNoDepth');
  assert.equal(sculpted._pointProgramName(3), 'sculpted');
});

test('ultralight draws every pass with its own program', () => {
  const renderer = rendererWithQuality('ultralight');
  for (const dimensionLevel of [1, 2, 3]) {
    assert.equal(renderer._pointProgramName(dimensionLevel), 'ultralight');
  }
});

/** The point programs, by the fragment shader each is linked from. */
const POINT_PROGRAMS = new Map([
  [HP_FS_FULL, 'full'], [HP_FS_FULL_NO_DEPTH, 'fullNoDepth'],
  [HP_FS_LIGHT, 'light'], [HP_FS_LIGHT_NO_DEPTH, 'lightNoDepth'],
  [HP_FS_ULTRALIGHT, 'ultralight'],
  [HP_FS_SCULPTED, 'sculpted'], [HP_FS_SCULPTED_NO_DEPTH, 'sculptedNoDepth'],
]);

/** Each point draw of the frame drawn now: its program's name, its pane, whether it tests depth. */
function pointDraws(harness) {
  const from = harness.context.draws.length;
  harness.viewer.setPointSize(harness.viewer.getRenderState().pointSize + 1);
  harness.frame();
  return harness.context.draws.slice(from).flatMap(draw => {
    const name = harness.context.programSources(draw.program).map(source => POINT_PROGRAMS.get(source)).find(Boolean);
    return name === undefined ? [] : [{ name, pane: draw.viewport[0], depthTest: draw.depthTest }];
  });
}

test('every point pass, live or kept, with culling and levels of detail on, draws with the program its own dimension decides', async t => {
  for (const quality of ['full', 'light', 'sculpted', 'ultralight']) {
    const harness = await viewerInNode(t);
    const { viewer } = harness;
    const { positions } = harness.publishCells(30_000, 3);
    viewer.setShaderQuality(quality);
    viewer.setFrustumCulling(true);
    viewer.setAdaptiveLOD(true);
    // A kept view of the 3-D cells beside the live view shown in 2-D.
    harness.keepView();
    viewer.updatePositions(positions.subarray(0, 60_000).slice(), 2, 'X_flat');
    viewer.setViewEmbedding('live', { dimension: 2, layoutKey: 'X_flat' });
    viewer.setViewLayout('grid', 'live');
    viewer.start();
    for (let frame = 0; frame < 6; frame++) harness.frame();
    const draws = pointDraws(harness);
    const panes = new Map();
    for (const draw of draws) panes.set(draw.pane, [...(panes.get(draw.pane) ?? []), draw]);
    assert.equal(panes.size, 2, `${quality}: both panes draw their points`);
    // The live pane (left) is 2-D, the kept pane (right) 3-D.
    const [flat, deep] = [...panes.keys()].sort((a, b) => a - b).map(pane => panes.get(pane));
    const own = quality === 'ultralight' ? 'ultralight' : quality;
    for (const draw of flat) {
      assert.equal(draw.name, quality === 'ultralight' ? 'ultralight' : `${quality}NoDepth`, `${quality} 2-D`);
      assert.equal(draw.depthTest, false);
    }
    for (const draw of deep) {
      assert.equal(draw.name, own, `${quality} 3-D`);
      assert.equal(draw.depthTest, true);
    }
  }
});
