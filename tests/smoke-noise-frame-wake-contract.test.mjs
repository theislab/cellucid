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

test('a smoke volume waiting for noise asks for no frames, whatever its speed; one drawn flows on', () => {
  assert.equal(renderer({}).needsContinuousFrames(), false);
  assert.equal(renderer({ animationSpeed: 0.5 }).needsContinuousFrames(), false);
  assert.equal(renderer({ animationSpeed: 0.5, noiseTextures: {} }).needsContinuousFrames(), true);
  assert.equal(renderer({ noiseTextures: {} }).needsContinuousFrames(), false);
});

test('while the noise of a flowing cloud is made the points on screen are not drawn again, and the cloud then flows', async t => {
  const harness = await viewerInNode(t, { extensions: SMOKE_EXTENSIONS });
  const { viewer } = harness;
  const cells = 5000;
  const { positions, colors } = harness.publishCells(cells, 3);
  viewer.buildSmokeVolumeGPU(positions, {
    colors, dimension: 3, gridSize: 32, gamma: 0.7,
    visibility: { alpha: new Uint8Array(cells).fill(1), outlierQuantiles: null, outlierThreshold: null },
  });
  viewer.setSmokeParams({ animationSpeed: 1 });
  viewer.start();
  for (let frame = 0; frame < 40; frame++) {
    harness.frame();
    await harness.tasks();
  }
  viewer.setRenderMode('smoke');
  let redraws = 0;
  for (let frame = 0; frame < 400 && !viewer.hasSmokeNoiseTextures(); frame++) {
    const from = harness.calls.length;
    harness.frame();
    const points = harness.calls.slice(from).reduce(
      (sum, call) => sum + (call[0] === 'drawArrays' && call[1] === harness.gl.POINTS ? call[3] : 0), 0);
    if (points >= cells) redraws += 1;
    await harness.tasks();
  }
  assert.equal(viewer.hasSmokeNoiseTextures(), true, 'the noise is made');
  assert.ok(redraws <= 1, `the change of look draws the points once, not ${redraws} times`);
  for (let frame = 0; frame < 5; frame++) harness.frame();
  const flowing = viewer.getFrameScheduleState();
  assert.equal(flowing.animationCause, 'smoke', 'the cloud flows');
  assert.equal(flowing.animationNeverEnds, true, 'and is at rest but for that: nothing else is owed a frame');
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

test('the noise of the cloud shown is made without a frame, and whoever waits for it hears it made, failed or given up', async t => {
  const harness = await viewerInNode(t, { extensions: SMOKE_EXTENSIONS });
  const cloud = () => {
    const smoke = new SmokeRenderer(harness.gl, createProgram);
    smoke.setNoiseTextureResolution(32);
    assert.equal(smoke.prepareNoise(), null, 'no cloud, no noise');
    smoke.textureInfo = {};
    return smoke;
  };
  const ended = async made => {
    let over = false;
    void made.then(() => { over = true; });
    for (let turn = 0; turn < 400 && !over; turn++) {
      harness.frame();
      await harness.tasks();
    }
    assert.equal(over, true);
  };

  const made = cloud();
  const noise = made.prepareNoise();
  assert.equal(made.hasPendingNoiseGeneration(), true, 'begun before any frame of the cloud');
  assert.equal(made.prepareNoise(), noise, 'one noise, however often it is asked for');
  await ended(noise);
  assert.equal(made.hasNoiseTextures(), true);
  assert.equal(made.prepareNoise(), null);

  const givenUp = cloud();
  const cancelled = givenUp.prepareNoise();
  givenUp.cancelNoiseGeneration();
  await ended(cancelled);

  const failed = cloud();
  const { drawArrays } = harness.gl;
  harness.gl.drawArrays = () => { throw new Error('the GPU refused the noise draw'); };
  try {
    await ended(failed.prepareNoise());
  } finally {
    harness.gl.drawArrays = drawArrays;
  }
  assert.equal(failed.prepareNoise(), null, 'the next frame says that it failed');
  assert.throws(() => failed.render({}), /refused the noise draw/);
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
