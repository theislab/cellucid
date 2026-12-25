/**
 * An enabled overlay keeps frames going only while it draws something that
 * moves (rendering/overlays): the velocity overlay with no field for the
 * layout, nothing visible, particles off at this level of detail, or no view
 * presented (smoke mode) lets a still scene settle.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { OverlayManager } from '../assets/js/rendering/overlays/overlay-manager.js';
import { VelocityOverlay } from '../assets/js/rendering/overlays/velocity/velocity-overlay.js';
import { HP_VS_FULL } from '../assets/js/rendering/shaders/high-perf-shaders.js';
import { viewerInNode } from './helpers/viewer-in-node.mjs';

function velocity({ presented = ['live'], particles = {}, spawns = {} } = {}) {
  return Object.assign(Object.create(VelocityOverlay.prototype), {
    id: 'velocity',
    enabled: true,
    visible: true,
    _initialized: true,
    _disposed: false,
    _disposeRequested: false,
    _disposePending: false,
    _contextLost: false,
    _presentedViewIds: new Set(presented),
    _particleByView: new Map(Object.entries(particles)),
    _spawnByView: new Map(Object.entries(spawns)),
  });
}

test('the velocity overlay needs frames only while particles flow or a table is being built', () => {
  assert.equal(velocity().needsContinuousFrames(), false, 'no field: nothing to draw');
  assert.equal(velocity({ particles: { live: { activeParticleCount: 512 } } }).needsContinuousFrames(), true);
  // A particle state that does not flow is owed the update that disposes it.
  assert.equal(velocity({ particles: { live: { activeParticleCount: 0 } } }).needsContinuousFrames(), true);
  assert.equal(velocity({ spawns: { live: { building: true, dirty: false, targetCount: 1000 } } }).needsContinuousFrames(), true);
  assert.equal(velocity({ spawns: { live: { building: false, dirty: true, targetCount: 1000 } } }).needsContinuousFrames(), true);
  assert.equal(
    velocity({ spawns: { live: { building: false, dirty: true, targetCount: 0 } } }).needsContinuousFrames(),
    false,
    'a table its view no longer wants (no field, particles off) keeps no frames going',
  );
  assert.equal(
    velocity({ spawns: { live: { building: false, dirty: false, ready: true, tableSize: 0, targetCount: 1000 } } }).needsContinuousFrames(),
    false,
    'a published empty table (nothing visible) draws nothing',
  );
  assert.equal(
    velocity({ presented: [], particles: { live: { activeParticleCount: 512 } } }).needsContinuousFrames(),
    false,
    'no presented view (smoke mode)',
  );
  assert.equal(
    velocity({ presented: ['a'], spawns: { b: { building: false, dirty: true, targetCount: 1000 } } }).needsContinuousFrames(),
    false,
    'a dormant view never runs, so it never keeps frames going',
  );
  // A table just published asks for frames until its particles exist; with
  // particles off at this level of detail it does not.
  const published = targetCount => ({ live: { building: false, dirty: false, ready: true, tableSize: 40, targetCount } });
  assert.equal(velocity({ spawns: published(1000) }).needsContinuousFrames(), true);
  assert.equal(velocity({ spawns: published(0) }).needsContinuousFrames(), false);
  const disabled = velocity({ particles: { live: { activeParticleCount: 512 } } });
  disabled.enabled = false;
  assert.equal(disabled.needsContinuousFrames(), false);
});

test('of the velocity overlay\'s frames, those that converge are owed; particles flowing owe none (they are paced)', () => {
  const ready = { building: false, dirty: false, ready: true, tableSize: 40, targetCount: 512, generation: 3 };
  const flowing = { activeParticleCount: 512, readyGeneration: 3 };
  // Flowing from the table their view wants: frames without end, owed nothing.
  const flow = velocity({ particles: { live: flowing }, spawns: { live: ready } });
  assert.equal(flow.needsContinuousFrames(), true);
  assert.equal(flow.needsOwedFrames(), false);
  // A table being built, or to rebuild: owed.
  for (const spawn of [{ ...ready, building: true }, { ...ready, dirty: true }]) {
    assert.equal(velocity({ particles: { live: flowing }, spawns: { live: spawn } }).needsOwedFrames(), true);
  }
  // A table published and not yet taken up: no particles, another count,
  // an earlier generation.
  assert.equal(velocity({ spawns: { live: ready } }).needsOwedFrames(), true);
  assert.equal(velocity({ particles: { live: { ...flowing, activeParticleCount: 256 } }, spawns: { live: ready } }).needsOwedFrames(), true);
  assert.equal(velocity({ particles: { live: { ...flowing, readyGeneration: 2 } }, spawns: { live: ready } }).needsOwedFrames(), true);
  // A particle state that does not flow is owed the update that settles it.
  assert.equal(velocity({ particles: { live: { activeParticleCount: 0 } } }).needsOwedFrames(), true);
  // Nothing asked for: nothing owed.
  assert.equal(velocity().needsOwedFrames(), false);
  const disabled = velocity({ spawns: { live: { ...ready, building: true } } });
  disabled.enabled = false;
  assert.equal(disabled.needsOwedFrames(), false);
});

test('a view is owed its flow until the particles are those its cells and settings make; one off the screen is owed none', () => {
  const ready = { building: false, dirty: false, ready: true, tableSize: 40, targetCount: 512, generation: 3 };
  const flowing = { activeParticleCount: 512, readyGeneration: 3 };
  const owes = options => velocity(options).owesFramesTo('live');
  for (const spawn of [{ ...ready, ready: false, building: true }, { ...ready, ready: false, dirty: true }, ready]) {
    assert.equal(owes({ spawns: { live: spawn } }), true);
    assert.equal(owes({ particles: { live: { ...flowing, readyGeneration: 2 } }, spawns: { live: spawn } }), true, 'the flow of the settings before');
  }
  assert.equal(owes({ particles: { live: flowing }, spawns: { live: ready } }), false);
  assert.equal(owes(), false, 'no field for the layout');
  assert.equal(owes({ spawns: { live: { ...ready, tableSize: 0 } } }), false, 'nothing visible: no particle comes');
  assert.equal(owes({ spawns: { live: { ...ready, building: true, targetCount: 0 } } }), false, 'particles off at this level of detail');
  assert.equal(owes({ presented: ['other'], spawns: { live: { ...ready, building: true } } }), false, 'a view not on screen draws none');
});

test('the manager asks each enabled overlay', () => {
  const manager = new OverlayManager({});
  const overlay = {
    id: 'o', layer: 'paga', enabled: true, visible: true,
    init() {}, update() {}, render() {}, dispose() {},
    animating: false,
    owed: false,
    needsContinuousFrames() { return this.animating; },
    needsOwedFrames() { return this.owed; },
  };
  manager.register(overlay);
  assert.equal(manager.hasEnabledOverlays(), true);
  assert.equal(manager.needsContinuousFrames(), false);
  overlay.animating = true;
  assert.equal(manager.needsContinuousFrames(), true);
  // Animating is not owing: only frames that converge are owed (drawn at
  // once); the rest animate without end, and are paced.
  assert.equal(manager.needsOwedFrames(), false);
  overlay.owed = true;
  assert.equal(manager.needsOwedFrames(), true);
  overlay.animating = false;
  assert.equal(manager.needsOwedFrames(), false, 'an overlay that asks for no frame owes none');
  overlay.animating = true;
  overlay.enabled = false;
  assert.equal(manager.needsContinuousFrames(), false);
  assert.equal(manager.needsOwedFrames(), false);
  for (const method of ['needsContinuousFrames', 'needsOwedFrames']) {
    assert.throws(
      () => manager.register({ ...overlay, id: `without-${method}`, [method]: undefined }),
      { code: 'overlay-methods' },
    );
  }
});

/**
 * A viewer whose overlay manager answers what the test says: the velocity
 * overlay is enabled (the manager exists), and what the manager answers is
 * set by the test, as an overlay's own state would make it answer.
 */
async function viewerWithOverlay(t, answers) {
  for (const method of ['needsOwedFrames', 'needsContinuousFrames']) {
    const own = OverlayManager.prototype[method];
    OverlayManager.prototype[method] = function () {
      return answers[method] ?? own.call(this);
    };
    t.after(() => { OverlayManager.prototype[method] = own; });
  }
  const harness = await viewerInNode(t);
  harness.publishCells(500, 3);
  harness.viewer.setVectorFieldOverlayEnabled(true);
  harness.viewer.start();
  return harness;
}

test('the viewer names an overlay\'s owed frames before every other animation, and its flow among the ambient ones', async t => {
  const answers = {};
  const harness = await viewerWithOverlay(t, answers);
  const { viewer } = harness;
  const cause = () => {
    const { animationCause, animationNeverEnds } = viewer.getFrameScheduleState();
    return [animationCause, animationNeverEnds];
  };
  // Enabled with no field for the layout: nothing moves, and the scene settles.
  for (let frame = 0; frame < 50 && harness.frame() > 0; frame++);
  assert.deepEqual(cause(), [null, false]);
  assert.equal(harness.frames.size, 0, 'the loop asks for no frame');
  // Particles flowing: frames without end, an ambient cause the pacer paces.
  answers.needsContinuousFrames = true;
  assert.deepEqual(cause(), ['overlay-flow', true]);
  // With highlights pulsing too (drawn once), the flow comes first: both are ambient.
  harness.highlightEvery(5);
  harness.frame();
  assert.deepEqual(cause(), ['overlay-flow', true]);
  // A table being built is owed its frames: it comes before any of them.
  answers.needsOwedFrames = true;
  assert.deepEqual(cause(), ['overlay', false]);
  answers.needsOwedFrames = false;
  answers.needsContinuousFrames = false;
  assert.deepEqual(cause(), ['highlight', true]);
});

/** Whether each of the next `frames` frames that draw the pane draws its cells. */
async function framesOfCells(harness, frames, between = () => {}) {
  const drawn = [];
  // After a slow frame the viewer leaves one to the page (`rendering/frame-rest.js`).
  for (let tries = 0; drawn.length < frames; tries++) {
    assert.ok(tries < 20 * frames, 'the scene moves, so frames are drawn');
    const from = harness.context.draws.length;
    between(drawn.length);
    harness.frame(100);
    await harness.tasks();
    const draws = harness.context.draws.slice(from);
    if (draws.length === 0) continue;
    drawn.push(draws.some(draw => harness.context.programSources(draw.program).includes(HP_VS_FULL)));
  }
  return drawn;
}

test('what moves over the cells draws over their kept base: the flow, the pulse, or both', async t => {
  const answers = {};
  const harness = await viewerWithOverlay(t, answers);
  const { viewer } = harness;
  /** No cells drawn once their base is kept, however long it moves. */
  const keepsBase = async what => {
    await framesOfCells(harness, 5);
    const { basesReused } = viewer.getBaseLayerStats();
    assert.deepEqual(await framesOfCells(harness, 10), Array(10).fill(false), `${what}: the cells are not drawn again`);
    assert.ok(viewer.getBaseLayerStats().basesReused >= basesReused + 10, what);
  };
  answers.needsContinuousFrames = true;
  await keepsBase('a flow alone');
  harness.highlightEvery(5);
  await keepsBase('a flow and the pulse');
  // A turning camera: every frame has a base of its own, and from the second
  // on they are drawn directly.
  const { basesDrawn, basesReused } = viewer.getBaseLayerStats();
  const camera = viewer.getCameraState();
  const turned = await framesOfCells(harness, 10, step => viewer.setCameraState({
    ...camera, orbit: { ...camera.orbit, theta: camera.orbit.theta + 0.1 * (step + 1) },
  }));
  assert.deepEqual(turned, Array(10).fill(true));
  assert.deepEqual(
    { ...viewer.getBaseLayerStats(), enabled: true, panesMasked: 0 },
    { enabled: true, basesDrawn: basesDrawn + 1, basesReused, panesMasked: 0 },
    'while the camera turns no base is kept',
  );
  await keepsBase('the camera at rest');
  // A change of the cells is a new base, drawn once and kept.
  viewer.setPointSize(7);
  assert.ok((await framesOfCells(harness, 5)).includes(true), 'a change of the cells draws them');
  await keepsBase('after a change');
  answers.needsContinuousFrames = false;
  await keepsBase('the pulse alone');
});
