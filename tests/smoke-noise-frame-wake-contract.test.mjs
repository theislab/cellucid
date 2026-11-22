/**
 * Smoke waiting for its noise textures needs no frames: the generation runs
 * on its own schedule, and redrawing the studio, grid and backdrop every
 * display frame until it lands changes no pixel. The renderer tells the
 * viewer when a generation settles, published or failed, and the viewer asks
 * for the one frame that shows it.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createProgram } from '../assets/js/rendering/gl-utils.js';
import { SmokeRenderer } from '../assets/js/rendering/smoke-cloud/smoke-renderer.js';
import { viewerInNode } from './helpers/viewer-in-node.mjs';

const SMOKE_EXTENSIONS = ['EXT_color_buffer_float', 'OES_texture_float_linear', 'EXT_float_blend'];

function renderer(state) {
  return Object.assign(Object.create(SmokeRenderer.prototype), {
    contextLost: false,
    disposed: false,
    _disposeStarted: false,
    textureInfo: {},
    animationSpeed: 0,
    noiseTextures: null,
    ...state,
  });
}

test('a still smoke volume waiting for noise asks for no frames', () => {
  assert.equal(renderer({}).needsContinuousFrames(), false);
  assert.equal(renderer({ animationSpeed: 0.5 }).needsContinuousFrames(), true);
});

/**
 * Run a smoke renderer's noise generation on `harness`'s frames until it
 * settles (its handler is told), as the viewer's smoke pass asks for it each
 * frame. Answers how many times the handler was told.
 */
async function settleNoise(harness, smoke) {
  let told = 0;
  smoke.setNoiseSettledHandler(() => { told += 1; });
  smoke.setNoiseTextureResolution(32);
  smoke.textureInfo = {};
  smoke.render({});
  assert.equal(smoke.hasPendingNoiseGeneration(), true, 'the first smoke frame starts a generation');
  for (let frame = 0; frame < 200 && smoke.hasPendingNoiseGeneration(); frame++) {
    harness.frame();
    await harness.tasks();
  }
  assert.equal(smoke.hasPendingNoiseGeneration(), false, 'the generation settles');
  return told;
}

test('a published noise generation and a failed one each tell the viewer once', async t => {
  const harness = await viewerInNode(t, { extensions: SMOKE_EXTENSIONS });
  const published = new SmokeRenderer(harness.gl, createProgram);
  assert.equal(await settleNoise(harness, published), 1);
  assert.equal(published.hasNoiseTextures(), true);

  const failed = new SmokeRenderer(harness.gl, createProgram);
  // The GPU refuses the generation's draws (a lost device, say) partway.
  const drawArrays = harness.gl.drawArrays;
  let draws = 0;
  harness.gl.drawArrays = function (...args) {
    draws += 1;
    if (draws > 2) throw new Error('the GPU refused the noise draw');
    return Reflect.apply(drawArrays, this, args);
  };
  try {
    assert.equal(await settleNoise(harness, failed), 1);
  } finally {
    harness.gl.drawArrays = drawArrays;
  }
  assert.equal(failed.hasNoiseTextures(), false);
});

test('the viewer asks for one frame when noise settles, and none once disposed or lost', async t => {
  const installed = [];
  const setNoiseSettledHandler = SmokeRenderer.prototype.setNoiseSettledHandler;
  SmokeRenderer.prototype.setNoiseSettledHandler = function (handler) {
    installed.push(handler);
    return setNoiseSettledHandler.call(this, handler);
  };
  t.after(() => { SmokeRenderer.prototype.setNoiseSettledHandler = setNoiseSettledHandler; });

  const harness = await viewerInNode(t, { extensions: SMOKE_EXTENSIONS });
  const { viewer } = harness;
  harness.publishCells(100, 3);
  viewer.start();
  while (harness.frame() > 0);
  assert.equal(harness.frames.size, 0, 'the loop has settled');
  assert.equal(installed.length, 1, 'the viewer listens to its smoke renderer');
  const [noiseSettled] = installed;
  noiseSettled();
  assert.equal(harness.frames.size, 1, 'the frame that shows the noise is asked for');
  while (harness.frame() > 0);

  harness.canvas.dispatchEvent({ type: 'webglcontextlost', preventDefault() {} });
  while (harness.frame() > 0);
  noiseSettled();
  assert.equal(harness.frames.size, 0, 'a lost context draws nothing');
});

test('a disposed viewer asks for no frame when noise settles', async t => {
  const installed = [];
  const setNoiseSettledHandler = SmokeRenderer.prototype.setNoiseSettledHandler;
  SmokeRenderer.prototype.setNoiseSettledHandler = function (handler) {
    installed.push(handler);
    return setNoiseSettledHandler.call(this, handler);
  };
  t.after(() => { SmokeRenderer.prototype.setNoiseSettledHandler = setNoiseSettledHandler; });
  const harness = await viewerInNode(t, { extensions: SMOKE_EXTENSIONS });
  harness.viewer.start();
  while (harness.frame() > 0);
  harness.viewer.dispose();
  harness.frames.clear();
  installed[0]();
  assert.equal(harness.frames.size, 0);
});
