/**
 * Camera motion advances by elapsed time, not by frame count.
 *
 * Orbit and pan inertia, the smooth-zoom ease, held-key acceleration and
 * free-fly coasting do not apply one fixed step per drawn frame: on a 120 Hz
 * display that would be twice the motion per second of a 60 Hz one, and on a
 * slow frame too little. So the same gesture followed by the same span of
 * time leaves the camera in the same place at 30, 60, 120 and 144 frames a
 * second; and a stall (a frame after a long pause) moves the camera no more
 * than a quarter of a second's worth, while any shorter frame is honoured
 * whole. Driven on the real viewer (`helpers/viewer-in-node.mjs`) with the
 * clock in the test's hands.
 *
 * Positions computed in steps of different sizes agree to rounding, not to
 * the bit: each step multiplies by a power of the friction, so the bound is
 * the rounding of the steps (`assertCloseToRounding`).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { viewerInNode } from './helpers/viewer-in-node.mjs';

const RATES = [30, 60, 120, 144];
// A whole number of frames at every rate: 5, 10, 20 and 24.
const SPAN = 1 / 6;

/**
 * Equal to rounding: `|a - b|` within `relative` of the larger. The orbit
 * camera is held in doubles (1e-12: a few units in their last place); the
 * free-fly position in a Float32Array, rounded at each of its steps (the 24
 * of the fastest rate and the ten of the flight: 34 × 2^-23).
 */
const DOUBLE_ROUNDING = 1e-12;
const FLOAT32_ROUNDING = 34 * 2 ** -23;
function assertCloseToRounding(actual, expected, label, relative = DOUBLE_ROUNDING) {
  const scale = Math.max(Math.abs(actual), Math.abs(expected), 1);
  assert.ok(Math.abs(actual - expected) <= scale * relative, `${label}: ${actual} against ${expected}`);
}

/** The camera numbers a gesture moves. */
function pose(viewer) {
  const { orbit, freefly } = viewer.getCameraState();
  return {
    theta: orbit.theta, phi: orbit.phi, radius: orbit.radius,
    targetX: orbit.target[0], targetY: orbit.target[1], targetZ: orbit.target[2],
    freeX: freefly.position[0], freeY: freefly.position[1], freeZ: freefly.position[2],
  };
}

/**
 * A viewer with cells, on its first frames, at a clock that starts the same
 * for every rate; `gesture(harness)` then acts at a fixed time and the frames
 * run at `hz` for `seconds`.
 */
async function after(t, { hz, seconds, mode = 'orbit', gesture }) {
  const harness = await viewerInNode(t);
  const { viewer } = harness;
  harness.publishCells(500, 3);
  viewer.setNavigationMode(mode);
  viewer.start();
  for (let frame = 0; frame < 4; frame++) harness.frame(16);
  await gesture(harness, hz);
  const interval = 1000 / hz;
  const frames = Math.round((seconds * 1000) / interval);
  for (let frame = 0; frame < frames; frame++) harness.frame(interval);
  return pose(viewer);
}

function assertSameAtEveryRate(results, keys = Object.keys(results[0]), relative = DOUBLE_ROUNDING) {
  const [first, ...rest] = results;
  for (const [index, result] of rest.entries()) {
    for (const key of keys) assertCloseToRounding(result[key], first[key], `${RATES[index + 1]} Hz ${key}`, relative);
  }
}

const mouse = (type, x, y, extra = {}) => ({
  type, clientX: x, clientY: y, button: 0, buttons: 1, pointerId: 1, pointerType: 'mouse',
  movementX: 0, movementY: 0, preventDefault() {}, stopPropagation() {}, ...extra,
});

/** A drag of the orbit camera, released while it moves: it glides on. */
function flick(harness) {
  const { canvas } = harness;
  canvas.dispatchEvent(mouse('pointerdown', 200, 150));
  canvas.dispatchEvent(mouse('mousedown', 200, 150));
  for (const x of [210, 225, 245]) {
    harness.windowEvent('mousemove', mouse('mousemove', x, 152));
    harness.frame(16);
  }
  harness.windowEvent('mouseup', mouse('mouseup', 245, 152, { buttons: 0 }));
}

const key = (harness, type, code) => harness.windowEvent(type, { code, timeStamp: harness.now(), target: null, preventDefault() {} });

test('orbit inertia glides the same distance in the same time at every frame rate', async t => {
  const results = [];
  for (const hz of RATES) results.push(await after(t, { hz, seconds: SPAN, gesture: flick }));
  assert.notEqual(results[0].theta, (await after(t, { hz: 60, seconds: 0, gesture: flick })).theta, 'the camera glides');
  assertSameAtEveryRate(results);
});

test('the wheel\'s zoom eases the same in the same time at every frame rate', async t => {
  const wheel = harness => harness.canvas.dispatchEvent({ type: 'wheel', clientX: 200, clientY: 150, deltaY: -240, deltaMode: 0, preventDefault() {} });
  const results = [];
  for (const hz of RATES) results.push(await after(t, { hz, seconds: SPAN, gesture: wheel }));
  assert.notEqual(results[0].radius, (await after(t, { hz: 60, seconds: 0, gesture: wheel })).radius, 'the zoom eases');
  assertSameAtEveryRate(results);
});

test('free-fly coasts the same distance in the same time at every frame rate', async t => {
  // The same flight forward (held at 60 Hz), let go, then coasting at each rate.
  const fly = harness => {
    key(harness, 'keydown', 'KeyW');
    for (let frame = 0; frame < 10; frame++) harness.frame(1000 / 60);
    key(harness, 'keyup', 'KeyW');
  };
  const results = [];
  for (const hz of RATES) results.push(await after(t, { hz, seconds: SPAN, mode: 'free', gesture: fly }));
  assert.notEqual(results[0].freeZ, (await after(t, { hz: 60, seconds: 0, mode: 'free', gesture: fly })).freeZ, 'it coasts');
  assertSameAtEveryRate(results, ['freeX', 'freeY', 'freeZ'], FLOAT32_ROUNDING);
});

test('a held key moves the camera by the time it is held, not by the frames drawn meanwhile', async t => {
  // A held key accelerates the camera a step a frame, each step scaled by the
  // frame's elapsed ticks: the motion of a span converges as the frames get
  // shorter, and does not grow with their number. (Stepped, it agrees to
  // first order in the frame's length; the inertia and the zoom above, whose
  // closed forms are exact, agree to rounding.)
  for (const [mode, code, name] of [['orbit', 'KeyA', 'theta'], ['orbit', 'Equal', 'radius'], ['free', 'KeyW', 'freeZ']]) {
    const start = (await after(t, { hz: 60, seconds: 0, mode, gesture: () => {} }))[name];
    const moved = [];
    for (const hz of RATES) {
      const end = await after(t, {
        hz,
        seconds: SPAN,
        mode,
        gesture: async harness => {
          key(harness, 'keydown', code);
          const interval = 1000 / hz;
          for (let frame = 0; frame < Math.round((SPAN * 1000) / interval); frame++) harness.frame(interval);
          key(harness, 'keyup', code);
        },
      });
      moved.push(end[name] - start);
    }
    const [at30, at60, at120, at144] = moved;
    assert.notEqual(at60, 0, `${code} moves the ${mode} camera`);
    // Counted by frames, 144 Hz would move it 4.8 times as far as 30 Hz.
    const ratio = at144 / at30;
    const framesRatio = 144 / 30;
    assert.ok(Math.abs(Math.log(ratio)) < Math.abs(Math.log(framesRatio)) / 2, `${mode} ${code}: ${ratio} is nearer 1 than ${framesRatio}`);
    // And the motion converges: the shorter the frames, the less it moves between rates.
    assert.ok(Math.abs(at144 - at120) < Math.abs(at60 - at30), `${mode} ${code} converges: ${moved.join(', ')}`);
  }
});

test('a stall moves the camera a quarter of a second\'s worth; a shorter frame moves it its whole time', async t => {
  const once = async ms => {
    const harness = await viewerInNode(t);
    harness.publishCells(500, 3);
    harness.viewer.start();
    for (let frame = 0; frame < 4; frame++) harness.frame(16);
    flick(harness);
    harness.frame(ms);
    return pose(harness.viewer);
  };
  const stalled = await once(2000);
  const quarter = await once(250);
  for (const name of Object.keys(stalled)) assertCloseToRounding(stalled[name], quarter[name], name);
  const short = await once(200);
  assert.notEqual(short.theta, quarter.theta, 'a frame under the cut is not cut');
});

/**
 * A projectile system with one cell (or none) and a stand-in for the
 * renderer's spatial index that answers every cell within the radius.
 */
async function projectileWorld(t, cell) {
  const { createProjectileSystem } = await import('../assets/js/rendering/projectiles.js');
  const harness = await viewerInNode(t);
  const positions = cell === null ? new Float32Array(3).fill(50) : Float32Array.from(cell);
  const system = createProjectileSystem({
    gl: harness.gl,
    canvas: harness.canvas,
    mat4: globalThis.glMatrix.mat4,
    vec3: globalThis.glMatrix.vec3,
    vec4: globalThis.glMatrix.vec4,
    hpRenderer: {
      spatialIndices: new Map([[3, {
        dimensionLevel: 3,
        pointCount: 1,
        queryRadius: (center, radius) => (Math.hypot(center[0] - positions[0], center[1] - positions[1], center[2] - positions[2]) <= radius ? [0] : []),
      }]]),
    },
    physicsTickRate: 60,
    getPointCount: () => 1,
    getPositionsArray: () => positions,
    getColorsArray: () => new Uint8Array(4).fill(255),
    getCursorPosition: () => ({ x: 200, y: 150 }),
    centroidProgram: harness.gl.createProgram(),
    centroidAttribLocations: { position: 0, color: 1 },
    centroidUniformLocations: {},
    getLassoCtx: () => null,
    getPointerLockActive: () => true,
    getNavigationMode: () => 'free',
    getCollisionStage: () => null,
  });
  // The cells span [-1, 1]: the world the projectiles fly in.
  system.computePointBoundsFromPositions(Float32Array.of(-1, -1, -1, 1, 1, 1), 3);
  system.setEnabled(true);
  const axes = { forward: Float32Array.of(0, 0, -1), right: Float32Array.of(1, 0, 0), upVec: Float32Array.of(0, 1, 0) };
  system.spawn({ navigationMode: 'free', pointerLockActive: true, viewportInfo: { cameraAxes: axes, cameraPosition: new Float32Array(3) } });
  t.after(() => system.dispose());
  return system;
}

test('a projectile does not pass through a cell in a long frame: it steps finer than a cell', async t => {
  t.mock.method(Math, 'random', () => 0.5);
  // Where a shot is a tenth of a second in, with nothing in its way.
  const free = await projectileWorld(t, null);
  for (let step = 0; step < 6; step++) free.update(1 / 60);
  const [inFlight] = free.getProjectilePositions();
  const cell = [inFlight[0], inFlight[1], inFlight[2]];
  // A cell there, and a frame a quarter of a second long: the shot meets it
  // and comes back off it, as it does in frames of a sixtieth.
  for (const frames of [[0.25], Array(15).fill(1 / 60)]) {
    const world = await projectileWorld(t, cell);
    for (const dt of frames) world.update(dt);
    const [position] = world.getProjectilePositions();
    assert.ok(position[2] > cell[2], `the shot is in front of the cell after ${frames.length} frame(s): ${position[2]} > ${cell[2]}`);
  }
  // With nothing in its way it flies on past that point.
  const past = await projectileWorld(t, null);
  past.update(0.25);
  assert.ok(past.getProjectilePositions()[0][2] < cell[2]);
});
