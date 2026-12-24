import assert from 'node:assert/strict';
import test from 'node:test';
import { planLinearTexture } from '../assets/js/rendering/linear-texture.js';

import {
  trailChannelFades,
  VelocityOverlay,
} from '../assets/js/rendering/overlays/velocity/velocity-overlay.js';
import {
  buildOverlayContext,
} from '../assets/js/rendering/overlays/overlay-context.js';
import {
  PARTICLE_UPDATE_VS,
  TRAIL_FADE_FS,
} from '../assets/js/rendering/overlays/velocity/velocity-shaders.js';
import { residentDerivedTextureBytes } from './helpers/velocity-overlay.mjs';
import { drawUniforms } from './helpers/fake-webgl2.mjs';
import { glslFloatDeclaration } from './helpers/glsl-scalar.mjs';
import { recordNotices } from './helpers/recorded-notices.mjs';
import { viewerInNode } from './helpers/viewer-in-node.mjs';

test('velocity constructor and config preserve the exact min/max point-size invariant transactionally', () => {
  assert.throws(
    () => new VelocityOverlay({}, { minSize: 10, maxSize: 5 }),
    { code: 'velocity-size-order' },
  );
  const equal = new VelocityOverlay({}, { minSize: 5, maxSize: 5 });
  assert.equal(equal.config.minSize, 5);
  assert.equal(equal.config.maxSize, 5);

  const overlay = new VelocityOverlay({}, {
    minSize: 6,
    maxSize: 8,
  });
  const trails = { trailClearPending: false };
  overlay._initialized = true;
  overlay._fboByView.set('live', trails);

  assert.throws(
    () => overlay.setConfig('maxSize', 5),
    { code: 'velocity-size-order' },
  );
  assert.equal(overlay.config.maxSize, 8);
  assert.equal(trails.trailClearPending, false);
  assert.throws(
    () => overlay.setConfig('minSize', 9),
    { code: 'velocity-size-order' },
  );
  assert.equal(overlay.config.minSize, 6);
  assert.equal(trails.trailClearPending, false);

  overlay.setConfig('minSize', 8);
  assert.equal(overlay.config.minSize, 8);
  assert.equal(overlay.config.maxSize, 8);
  assert.equal(trails.trailClearPending, true);
});

test('direct velocity enable initializes before publishing enabled state', () => {
  const overlay = new VelocityOverlay({});
  let initCalls = 0;
  overlay._doInit = () => {
    initCalls++;
  };

  overlay.setEnabled(true);

  assert.equal(initCalls, 1);
  assert.equal(overlay._initialized, true);
  assert.equal(overlay.enabled, true);
});

test('transient velocity initialization failure remains retryable on the same overlay', () => {
  const overlay = new VelocityOverlay({});
  let initCalls = 0;
  overlay._doInit = () => {
    initCalls++;
    if (initCalls === 1) {
      throw new Error('synthetic transient initialization failure');
    }
  };

  assert.throws(
    () => overlay.setEnabled(true),
    /synthetic transient initialization failure/,
  );
  assert.equal(overlay.enabled, false);
  assert.equal(overlay._initialized, false);
  assert.equal(overlay._disposed, false);
  assert.equal(overlay._disposePending, false);

  overlay.setEnabled(true);

  assert.equal(initCalls, 2);
  assert.equal(overlay._initialized, true);
  assert.equal(overlay._disposed, false);
  assert.equal(overlay.enabled, true);
});

test('velocity disposal retains failed handles and only publishes disposed after retry', () => {
  const program = { id: 'program' };
  const colormap = { id: 'colormap' };
  const deleteCalls = new Map();
  let failProgramOnce = true;
  const gl = {
    deleteBuffer() {},
    // Nothing is current: no program is unbound before its deletion.
    CURRENT_PROGRAM: 0x8b8d,
    getParameter: () => null,
    deleteProgram(handle) {
      deleteCalls.set(handle, (deleteCalls.get(handle) ?? 0) + 1);
      if (handle === program && failProgramOnce) {
        failProgramOnce = false;
        throw new Error('synthetic program disposal failure');
      }
    },
    deleteTexture(handle) {
      deleteCalls.set(handle, (deleteCalls.get(handle) ?? 0) + 1);
    },
    deleteTransformFeedback() {},
    deleteVertexArray() {},
  };
  const overlay = new VelocityOverlay(gl);
  overlay._initialized = true;
  overlay.enabled = true;
  overlay._programUpdate = program;
  overlay._colormapTexture = colormap;

  assert.throws(
    () => overlay.dispose(),
    /synthetic program disposal failure/,
  );

  assert.equal(overlay._disposed, false);
  assert.equal(overlay._disposePending, true);
  assert.equal(overlay.enabled, false);
  assert.equal(overlay._programUpdate, program);
  assert.equal(overlay._colormapTexture, null);
  assert.equal(deleteCalls.get(program), 1);
  assert.equal(deleteCalls.get(colormap), 1);
  assert.throws(
    () => overlay.setEnabled(true),
    { code: 'velocity-disposed' },
  );
  assert.throws(
    () => overlay.init(),
    { code: 'overlay-disposed' },
  );
  assert.throws(
    () => overlay.setActiveField('replacement'),
    { code: 'overlay-disposed' },
  );
  assert.throws(
    () => overlay.setFailureHandler(() => {}),
    { code: 'overlay-disposed' },
  );
  assert.throws(
    () => overlay.setConfig('particleCount', 1),
    { code: 'overlay-disposed' },
  );
  overlay.enabled = true;
  let postFenceWork = 0;
  overlay._doUpdate = () => {
    postFenceWork++;
  };
  overlay._doRender = () => {
    postFenceWork++;
  };
  overlay.update(0.016, {});
  overlay.render({});
  assert.equal(postFenceWork, 0);
  overlay.enabled = false;

  overlay.dispose();

  assert.equal(overlay._disposed, true);
  assert.equal(overlay._programUpdate, null);
  assert.equal(deleteCalls.get(program), 2);
  assert.equal(deleteCalls.get(colormap), 1);
});

test('velocity disposal retries notification ownership without deleting detached textures twice', t => {
  // The page's notice cards, answering a dismissal that fails once.
  let failDismissOnce = true;
  recordNotices({
    dismiss: id => {
      assert.equal(id, 'spawn-loading');
      if (failDismissOnce) {
        failDismissOnce = false;
        throw new Error('synthetic disposal notification failure');
      }
      return true;
    },
  });

  const spawnTexture = { id: 'spawn' };
  const visibilityTexture = { id: 'visibility' };
  const deleteCalls = [];
  const overlay = new VelocityOverlay({
    deleteTexture(texture) {
      deleteCalls.push(texture);
    },
  });
  overlay._initialized = true;
  overlay._spawnByView.set('live', {
    notificationId: 'spawn-loading',
    ready: true,
    textureInfo: {
      texture: spawnTexture,
      plan: planLinearTexture(1, 4096, 256),
    },
    version: 1,
    visibilityTextureInfo: {
      texture: visibilityTexture,
      plan: planLinearTexture(1, 4096, 256),
    },
  });

  assert.throws(
    () => overlay.dispose(),
    /synthetic disposal notification failure/,
  );

  const retained = overlay._spawnByView.get('live');
  assert.equal(overlay._disposed, false);
  assert.equal(retained.notificationId, 'spawn-loading');
  assert.equal(retained.textureInfo, null);
  assert.equal(retained.visibilityTextureInfo, null);
  assert.equal(
    deleteCalls.filter(texture => texture === spawnTexture).length,
    1,
  );
  assert.equal(
    deleteCalls.filter(texture => texture === visibilityTexture).length,
    1,
  );

  overlay.dispose();

  assert.equal(overlay._disposed, true);
  assert.equal(overlay._spawnByView.size, 0);
  assert.equal(
    deleteCalls.filter(texture => texture === spawnTexture).length,
    1,
  );
  assert.equal(
    deleteCalls.filter(texture => texture === visibilityTexture).length,
    1,
  );
});

test('velocity disposal detaches vector texture descriptors into the retry queue', () => {
  const vectorTexture = { id: 'vector' };
  let deleteAttempts = 0;
  const overlay = new VelocityOverlay({
    deleteTexture(texture) {
      assert.equal(texture, vectorTexture);
      deleteAttempts++;
      if (deleteAttempts === 1) {
        throw new Error('synthetic vector texture disposal failure');
      }
    },
  });
  overlay._initialized = true;
  const entry = {
    cellCount: 2,
    components: 3,
    maxMagnitude: 1,
    texture: vectorTexture,
    plan: planLinearTexture(2, 4096, 256),
  };
  overlay._fieldsById.set(
    'field-a',
    new Map([['3d', entry]]),
  );

  assert.throws(
    () => overlay.dispose(),
    /synthetic vector texture disposal failure/,
  );

  assert.equal(overlay._disposed, false);
  assert.equal(entry.texture, null);
  assert.equal(overlay._pendingDerivedTextureDeletes.size, 1);

  overlay.dispose();

  assert.equal(overlay._disposed, true);
  assert.equal(overlay._pendingDerivedTextureDeletes.size, 0);
  assert.equal(deleteAttempts, 2);
});

/** Float render targets, for the trails (`antialias-setting-contract`'s set). */
const FLOAT_TARGET_EXTENSIONS = ['EXT_color_buffer_float', 'OES_texture_float_linear', 'EXT_float_blend'];

/**
 * The real viewer (`helpers/viewer-in-node.mjs`) with the vector field shown
 * and its particles flowing, frames at `hz`.
 */
async function flowingVelocity(t, hz = 60) {
  const harness = await viewerInNode(t, { extensions: FLOAT_TARGET_EXTENSIONS });
  const { viewer } = harness;
  const cells = 500;
  harness.publishCells(cells, 3);
  viewer.setVectorFieldData('velocity', 'X_umap', {
    cellCount: cells, components: 3, maxMagnitude: 0.02, vectors: new Float32Array(cells * 3).fill(0.01),
  });
  viewer.setActiveVectorField('velocity');
  viewer.setVectorFieldOverlayEnabled(true);
  viewer.start();
  for (let frame = 0; frame < 40; frame++) {
    harness.frame(1000 / hz);
    await harness.tasks();
  }
  assert.equal(viewer.getFrameScheduleState().animationCause, 'overlay-flow', 'the particles flow');
  return harness;
}

test('a steady flowing frame reads nothing back from the GPU and makes no array in the overlays', async t => {
  const harness = await flowingVelocity(t);
  const from = harness.context.calls.length;
  const made = harness.framesMake(10);
  // A fence polled with no wait (`gl-utils.js` `fenceHasPassed`, the frame
  // pacing's) waits for nothing; every other read back makes the page wait
  // for the GPU.
  const asked = harness.context.calls.slice(from)
    .filter(([name, , , timeout]) => /^(getParameter|getError|readPixels|getBufferSubData)$/.test(name) || (name === 'clientWaitSync' && timeout !== 0))
    .map(([name]) => name);
  assert.deepEqual(asked, [], `no read back from the GPU in a steady frame: ${asked}`);
  const inOverlays = Object.values(made).flatMap(sites => Object.keys(sites)).filter(site => site.startsWith('rendering/overlays/'));
  assert.deepEqual(inOverlays, [], 'the overlays make no array while they flow');
});

test('velocity simulation and complete trail aging keep their per-second rates at any frame rate', async t => {
  // What a second of flow does, from the uniforms each frame is drawn with:
  // a particle's survival at the slowest and the fastest speed (the shader's
  // own drop chance, evaluated; between them it mixes the two per-frame
  // chances, with no power per particle), how much of its old velocity it
  // keeps, and how much of a trail is left.
  const perSecond = {};
  for (const hz of [30, 60, 144]) {
    const harness = await flowingVelocity(t, hz);
    const from = harness.context.calls.length;
    harness.frame(1000 / hz);
    const values = new Map();
    for (const draw of drawUniforms(harness.context, from)) for (const [name, value] of draw.values) values.set(name, value[0]);
    const survival = speedNorm => (1 - glslFloatDeclaration(PARTICLE_UPDATE_VS, 'dropChance', {
      u_dropChanceSlow: values.get('u_dropChanceSlow'), u_dropChanceFast: values.get('u_dropChanceFast'), speedNorm,
    })) ** hz;
    perSecond[hz] = {
      slow: survival(0),
      fast: survival(1),
      velocityKept: (1 - values.get('u_velocityBlend')) ** hz,
      trail: ['u_fadeR', 'u_fadeG', 'u_fadeB', 'u_fadeAlpha'].map(name => values.get(name) ** hz),
    };
    // A fade never brightens a trail.
    for (const name of ['u_fadeR', 'u_fadeG', 'u_fadeB', 'u_fadeAlpha']) assert.ok(values.get(name) <= 1, `${hz} Hz ${name}`);
    harness.viewer.dispose();
  }
  const close = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b));
  for (const hz of [30, 144]) {
    for (const key of ['slow', 'fast', 'velocityKept']) {
      assert.ok(close(perSecond[hz][key], perSecond[60][key]), `${key} at ${hz} Hz: ${perSecond[hz][key]} against ${perSecond[60][key]}`);
    }
    perSecond[hz].trail.forEach((left, channel) => assert.ok(close(left, perSecond[60].trail[channel]), `trail channel ${channel} at ${hz} Hz`));
  }
});

test('a velocity frame the overlay cannot prepare is reported and turns the overlay off, in the points and the smoke branches', async t => {
  const prepare = VelocityOverlay.prototype.prepareFrame;
  t.after(() => { VelocityOverlay.prototype.prepareFrame = prepare; });
  for (const mode of ['points', 'smoke']) {
    const harness = await flowingVelocity(t);
    const { viewer } = harness;
    const failures = [];
    viewer.setVelocityRenderFailureHandler(error => failures.push(error.message));
    viewer.setRenderMode(mode);
    let refuse = true;
    VelocityOverlay.prototype.prepareFrame = function (...args) {
      if (refuse) {
        refuse = false;
        throw new Error('the overlay could not prepare its frame');
      }
      return prepare.apply(this, args);
    };
    harness.frame();
    VelocityOverlay.prototype.prepareFrame = prepare;
    assert.deepEqual(failures, ['the overlay could not prepare its frame'], `${mode}: reported once`);
    harness.frame();
    await harness.tasks();
    assert.notEqual(viewer.getFrameScheduleState().animationCause, 'overlay-flow', `${mode}: the overlay is off`);
    assert.deepEqual(harness.reported, [], `${mode}: nothing escapes the frame`);
    viewer.dispose();
  }
});

function createSimulationGl() {
  const draws = [];
  let boundVao = null;
  let boundOutput = null;
  const gl = {
    POINTS: 0,
    RASTERIZER_DISCARD: 0x8c89,
    TEXTURE0: 0x84c0,
    TEXTURE1: 0x84c1,
    TEXTURE2: 0x84c2,
    TEXTURE_2D: 0x0de1,
    TRANSFORM_FEEDBACK: 0x8e22,
    TRANSFORM_FEEDBACK_BUFFER: 0x8c8e,
    activeTexture() {},
    beginTransformFeedback() {},
    bindBufferBase(_target, _index, value) {
      boundOutput = value;
    },
    bindTexture() {},
    bindTransformFeedback() {},
    bindVertexArray(value) {
      boundVao = value;
    },
    disable() {},
    drawArrays(_mode, _first, count) {
      draws.push({ boundOutput, boundVao, count });
    },
    enable() {},
    endTransformFeedback() {},
    uniform1f() {},
    uniform1i() {},
    uniform2i() {},
    useProgram() {},
  };
  return { draws, gl };
}

function createParticleState(id, activeParticleCount = 8) {
  return {
    activeParticleCount,
    buffers: [
      { id: `${id}-buffer-0` },
      { id: `${id}-buffer-1` },
    ],
    cameraMotionAmount: 0,
    capacity: activeParticleCount,
    currentBuffer: 0,
    forceRespawn: true,
    lastAdvancedFrameId: -1,
    lastCameraPosition: null,
    lastViewMatrix: null,
    readyGeneration: 1,
    vaos: [
      { id: `${id}-vao-0` },
      { id: `${id}-vao-1` },
    ],
  };
}

test('failed partial particle cleanup retains exact buffer bytes for retry', () => {
  const buffer = { id: 'partial-buffer' };
  const priorBuffer = { id: 'prior-buffer' };
  const priorVao = { id: 'prior-vao' };
  let failDeleteOnce = true;
  let boundBuffer = priorBuffer;
  let boundVao = priorVao;
  const gl = {
    ARRAY_BUFFER: 0x8892,
    ARRAY_BUFFER_BINDING: 0x8894,
    DYNAMIC_COPY: 0x88ea,
    NO_ERROR: 0,
    VERTEX_ARRAY_BINDING: 0x85b5,
    bindBuffer(target, value) {
      assert.equal(target, this.ARRAY_BUFFER);
      boundBuffer = value;
    },
    bindVertexArray(value) {
      boundVao = value;
    },
    bufferData() {},
    createBuffer() {
      return buffer;
    },
    createVertexArray() {
      return null;
    },
    deleteBuffer(value) {
      assert.equal(value, buffer);
      if (failDeleteOnce) {
        failDeleteOnce = false;
        throw new Error('synthetic partial particle cleanup failure');
      }
    },
    deleteVertexArray() {},
    // No fences: a deferred check is read at once (`deferWebGLErrorCheck`).
    fenceSync() { return null; },
    getError() {
      return this.NO_ERROR;
    },
    getParameter(parameter) {
      if (parameter === this.ARRAY_BUFFER_BINDING) return priorBuffer;
      if (parameter === this.VERTEX_ARRAY_BINDING) return priorVao;
      throw new RangeError(`Unexpected parameter ${parameter}.`);
    },
  };
  const overlay = Object.assign(Object.create(VelocityOverlay.prototype), {
    gl,
    _pendingParticleRetirements: new Set(),
    _residentParticleBytes: 0n,
  });

  assert.throws(
    () => overlay._createParticleGeneration(8),
    { code: 'velocity-particles-cleanup' },
  );

  assert.equal(boundBuffer, priorBuffer);
  assert.equal(boundVao, priorVao);
  assert.equal(overlay._pendingParticleRetirements.size, 1);
  assert.equal(overlay._residentParticleBytes, 256n);

  overlay._flushPendingParticleRetirements();

  assert.equal(overlay._pendingParticleRetirements.size, 0);
  assert.equal(overlay._residentParticleBytes, 0n);
});

test('failed particle disposal retains exact ownership and retries only undeleted handles', () => {
  const state = {
    ...createParticleState('live', 8),
    bytes: 512n,
  };
  const failedVao = state.vaos[0];
  const deleteAttempts = new Map();
  const deletedBuffers = [];
  const deletedVaos = [];
  let failOnce = true;
  const overlay = Object.assign(Object.create(VelocityOverlay.prototype), {
    gl: {
      deleteBuffer(buffer) {
        deleteAttempts.set(
          buffer,
          (deleteAttempts.get(buffer) ?? 0) + 1,
        );
        deletedBuffers.push(buffer);
      },
      deleteVertexArray(vao) {
        deleteAttempts.set(vao, (deleteAttempts.get(vao) ?? 0) + 1);
        if (vao === failedVao && failOnce) {
          failOnce = false;
          throw new Error('synthetic particle VAO retirement failure');
        }
        deletedVaos.push(vao);
      },
    },
    _particleByView: new Map([['live', state]]),
    _pendingParticleRetirements: new Set(),
    _residentParticleBytes: state.bytes,
  });

  assert.throws(
    () => overlay._disposeParticleState('live'),
    /synthetic particle VAO retirement failure/,
  );

  assert.equal(overlay._particleByView.has('live'), false);
  assert.equal(overlay._pendingParticleRetirements.has(state), true);
  assert.equal(overlay._residentParticleBytes, state.bytes);
  assert.equal(state.vaos[0], failedVao);
  assert.equal(state.vaos[1], null);
  assert.deepEqual(state.buffers, [null, null]);

  overlay._flushPendingParticleRetirements();

  assert.equal(overlay._pendingParticleRetirements.size, 0);
  assert.equal(overlay._residentParticleBytes, 0n);
  assert.equal(deleteAttempts.get(failedVao), 2);
  assert.equal(deletedVaos.length, 2);
  assert.equal(deletedBuffers.length, 2);
  assert.equal(
    [...deleteAttempts.entries()]
      .filter(([handle]) => handle !== failedVao)
      .every(([, count]) => count === 1),
    true,
  );
});

test('failed old-particle retirement leaves the replacement published and accounts both generations until retry', () => {
  const old = {
    ...createParticleState('old', 4),
    bytes: 256n,
    capacity: 4,
  };
  const replacement = {
    ...createParticleState('replacement', 0),
    bytes: 512n,
    capacity: 8,
  };
  const failedBuffer = old.buffers[0];
  const deleteAttempts = new Map();
  let failOnce = true;
  const overlay = Object.assign(Object.create(VelocityOverlay.prototype), {
    config: { particleCapacity: 16 },
    gl: {
      deleteBuffer(buffer) {
        deleteAttempts.set(
          buffer,
          (deleteAttempts.get(buffer) ?? 0) + 1,
        );
        if (buffer === failedBuffer && failOnce) {
          failOnce = false;
          throw new Error('synthetic replaced buffer retirement failure');
        }
      },
      deleteVertexArray(vao) {
        deleteAttempts.set(vao, (deleteAttempts.get(vao) ?? 0) + 1);
      },
    },
    _createParticleGeneration(capacity) {
      assert.equal(capacity, 8);
      return replacement;
    },
    _particleByView: new Map([['live', old]]),
    _pendingParticleRetirements: new Set(),
    _residentParticleBytes: old.bytes,
  });

  assert.throws(
    () => overlay._ensureParticleState('live', 8),
    /synthetic replaced buffer retirement failure/,
  );

  assert.equal(overlay._particleByView.get('live'), replacement);
  assert.equal(overlay._pendingParticleRetirements.has(old), true);
  assert.equal(
    overlay._residentParticleBytes,
    old.bytes + replacement.bytes,
  );
  assert.equal(old.buffers[0], failedBuffer);

  overlay._flushPendingParticleRetirements();

  assert.equal(overlay._pendingParticleRetirements.size, 0);
  assert.equal(overlay._residentParticleBytes, replacement.bytes);
  assert.equal(deleteAttempts.get(failedBuffer), 2);
  assert.equal(
    [...deleteAttempts.entries()]
      .filter(([handle]) => handle !== failedBuffer)
      .every(([, count]) => count === 1),
    true,
  );
});

function createSimulationOverlay(gl) {
  return Object.assign(Object.create(VelocityOverlay.prototype), {
    gl,
    _programUpdate: { id: 'update-program' },
    _transformFeedback: { id: 'transform-feedback' },
    _uniformsUpdate: {
      u_dropChanceFast: {},
      u_dropChanceSlow: {},
      u_dt: {},
      u_forceRespawn: {},
      u_lifetime: {},
      u_positionLayout: {},
      u_spawnTableSize: {},
      u_spawnTableLayout: {},
      u_speedMultiplier: {},
      u_time: {},
      u_turbulence: {},
      u_velocityBlend: {},
      u_velocityLayout: {},
    },
    config: {
      dropRate: 0,
      dropRateBump: 0,
      lifetime: 1,
      speedMultiplier: 1,
      turbulence: 0,
    },
  });
}

test('velocity simulation advances each view-owned ping-pong generation at most once per frame', () => {
  const fixture = createSimulationGl();
  const overlay = createSimulationOverlay(fixture.gl);
  const live = createParticleState('live');
  const snapshot = createParticleState('snapshot');
  const field = { texture: {}, plan: planLinearTexture(2, 4096, 256) };
  const positions = { texture: {}, plan: planLinearTexture(2, 4096, 256) };
  const spawn = {
    generation: 1,
    tableSize: 2,
    textureInfo: { texture: {}, plan: planLinearTexture(2, 4096, 256) },
  };

  overlay._simulate(
    0.016,
    { frameId: 41, time: 1 },
    field,
    positions,
    spawn,
    live,
  );
  overlay._simulate(
    0.016,
    { frameId: 41, time: 1 },
    field,
    positions,
    spawn,
    snapshot,
  );
  overlay._simulate(
    0.016,
    { frameId: 41, time: 1 },
    field,
    positions,
    spawn,
    live,
  );

  assert.equal(live.currentBuffer, 1);
  assert.equal(snapshot.currentBuffer, 1);
  assert.equal(live.lastAdvancedFrameId, 41);
  assert.equal(snapshot.lastAdvancedFrameId, 41);
  assert.deepEqual(
    fixture.draws.map(({ boundOutput, boundVao, count }) => [
      boundOutput.id,
      boundVao.id,
      count,
    ]),
    [
      ['live-buffer-1', 'live-vao-0', 8],
      ['snapshot-buffer-1', 'snapshot-vao-0', 8],
    ],
  );
});

test('velocity camera motion history is isolated and elapsed-time normalized per view', () => {
  const overlay = Object.assign(Object.create(VelocityOverlay.prototype), {
    config: {
      cameraMotionFade: 0.8,
      cameraMotionThreshold: 0.001,
      trailFade: 0.925,
    },
  });
  const live = createParticleState('live');
  const snapshot = createParticleState('snapshot');
  const identity = new Float32Array([
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    0, 0, 0, 1,
  ]);
  const liveContext = {
    cameraDistance: 10,
    cameraPosition: [0, 0, 10],
    viewMatrix: identity,
  };
  const snapshotContext = {
    cameraDistance: 10,
    cameraPosition: [10, 0, 10],
    viewMatrix: identity,
  };

  overlay._updateCameraMotion(liveContext, live, 1 / 60);
  overlay._updateCameraMotion(snapshotContext, snapshot, 1 / 60);
  overlay._updateCameraMotion(liveContext, live, 1 / 60);
  overlay._updateCameraMotion(snapshotContext, snapshot, 1 / 60);

  assert.equal(live.cameraMotionAmount, 0);
  assert.equal(snapshot.cameraMotionAmount, 0);
});

test('velocity camera-motion threshold and smoothing are refresh-rate invariant', () => {
  const createOverlay = () => Object.assign(
    Object.create(VelocityOverlay.prototype),
    {
      config: {
        cameraMotionFade: 0.8,
        cameraMotionThreshold: 0.001,
        trailFade: 0.925,
      },
    },
  );
  const identity = new Float32Array([
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    0, 0, 0, 1,
  ]);
  const simulateOneSecond = fps => {
    const overlay = createOverlay();
    const state = createParticleState(`camera-${fps}`);
    const context = {
      cameraDistance: 10,
      cameraPosition: [0, 0, 10],
      viewMatrix: identity,
    };
    overlay._updateCameraMotion(context, state, 0);
    for (let frame = 1; frame <= fps; frame++) {
      context.cameraPosition[0] = frame / fps;
      overlay._updateCameraMotion(context, state, 1 / fps);
    }
    return state.cameraMotionAmount;
  };

  const at30 = simulateOneSecond(30);
  const at60 = simulateOneSecond(60);
  const at144 = simulateOneSecond(144);

  assert.ok(Math.abs(at30 - at60) < 1e-12);
  assert.ok(Math.abs(at60 - at144) < 1e-12);
});

test('extreme chromatic trail channels remain non-amplifying before elapsed-time normalization', () => {
  const uniforms = new Map();
  const gl = {
    BLEND: 0x0be2,
    DEPTH_TEST: 0x0b71,
    FRAMEBUFFER: 0x8d40,
    TEXTURE0: 0x84c0,
    TEXTURE_2D: 0x0de1,
    TRIANGLE_STRIP: 0x0005,
    activeTexture() {},
    bindFramebuffer() {},
    bindTexture() {},
    bindVertexArray() {},
    disable() {},
    drawArrays() {},
    uniform1f(location, value) {
      uniforms.set(location, value);
    },
    uniform1i() {},
    useProgram() {},
    viewport() {},
  };
  const overlay = Object.assign(Object.create(VelocityOverlay.prototype), {
    config: {
      cameraMotionFade: 1,
      chromaticFade: 1,
      trailFade: 0.999,
    },
    gl,
    _fullscreenVAO: {},
    _programFade: {},
    _uniformsFade: {
      u_fadeAlpha: 'alpha',
      u_fadeB: 'blue',
      u_fadeG: 'green',
      u_fadeR: 'red',
      u_frameScale: 'frame-scale',
      u_previousFrame: 'previous',
    },
  });
  const fbos = {
    height: 1,
    trail: [{}, {}],
    trailFramebuffers: [{}, {}],
    trailIdx: 0,
    width: 1,
  };

  const channels = ['red', 'green', 'blue', 'alpha'];
  const oneSecondRetention = new Map();
  for (const fps of [30, 60, 144]) {
    uniforms.clear();
    overlay._passFade(
      fbos,
      1,
      { cameraMotionAmount: 0 },
      1 / fps,
    );
    oneSecondRetention.set(
      fps,
      channels.map(key => {
        const factor = uniforms.get(key);
        assert.ok(factor >= 0);
        assert.ok(factor <= 1);
        return Math.pow(factor, fps);
      }),
    );
  }
  assert.equal(oneSecondRetention.get(60)[0], 1);
  assert.equal(oneSecondRetention.get(60)[1], 1);
  assert.ok(oneSecondRetention.get(60)[2] < 1);
  assert.ok(oneSecondRetention.get(60)[3] < 1);
  for (let channel = 0; channel < channels.length; channel++) {
    const at30 = oneSecondRetention.get(30)[channel];
    const at60 = oneSecondRetention.get(60)[channel];
    const at144 = oneSecondRetention.get(144)[channel];
    assert.ok(at30 <= 1);
    assert.ok(Math.abs(at30 - at60) < 1e-12);
    assert.ok(Math.abs(at60 - at144) < 1e-12);
  }
});

test('a positive particle-count change force-initializes every active slot and clears trails', () => {
  const positions = new Float32Array([0, 0, 0]);
  const particle = {
    ...createParticleState('live', 8),
    capacity: 16,
    layoutKey: '3d',
    dimensionLevel: 3,
    fieldId: 'velocity',
    positionsRef: positions,
  };
  const spawn = {
    dirty: false,
    generation: 1,
    ready: true,
    tableSize: 1,
    textureInfo: { texture: {} },
    visibilityTextureInfo: { texture: {}, plan: planLinearTexture(1, 4096, 256) },
  };
  const disposed = [];
  const trails = { trailClearPending: false };
  let simulatedWithForceRespawn = false;
  const overlay = Object.assign(Object.create(VelocityOverlay.prototype), {
    _activeFieldId: 'velocity',
    _fieldsById: new Map([
      ['velocity', new Map([['3d', { cellCount: 1 }]])],
    ]),
    _fboByView: new Map([['live', trails]]),
    _particleByView: new Map([['live', particle]]),
    config: {
      particleCount: 12,
      syncWithLOD: false,
    },
    _ensureParticleState: () => particle,
    _ensurePositionTexture: () => ({ texture: {}, plan: planLinearTexture(1, 4096, 256) }),
    _ensureSpawnTable: () => spawn,
    _disposeFBOs: viewId => disposed.push(viewId),
    _updateCameraMotion() {},
    _simulate(_dt, _ctx, _field, _positions, _spawn, state) {
      simulatedWithForceRespawn = state.forceRespawn;
    },
  });

  overlay._doUpdate(1 / 60, {
    layoutKey: '3d',
    dimensionLevel: 3,
    frameId: 7,
    getViewPositions: () => positions,
    reducedMotion: false,
    time: 1,
    viewId: 'live',
  });

  assert.equal(particle.activeParticleCount, 12);
  assert.equal(simulatedWithForceRespawn, true);
  assert.equal(particle.lastAdvancedFrameId, -1);
  assert.deepEqual(disposed, []);
  assert.equal(overlay._fboByView.get('live'), trails);
  assert.equal(trails.trailClearPending, true);
});

test('a flow synced with the level of detail thins to a quarter and never to nothing', () => {
  // The particles drawn of 400 with the renderer at `level` of eighteen, the
  // last of them every cell; -1 is no level of detail.
  const drawnAt = (level, particleCount = 400) => {
    const particle = { ...createParticleState('live', 500), dimensionLevel: 3, layoutKey: '3d', fieldId: 'velocity' };
    const spawn = { dirty: false, generation: 1, ready: true, tableSize: 1, textureInfo: {}, visibilityTextureInfo: {} };
    const disposed = [];
    const overlay = Object.assign(Object.create(VelocityOverlay.prototype), {
      _activeFieldId: 'velocity',
      _fieldsById: new Map([['velocity', new Map([['3d', { cellCount: 1 }]])]]),
      _fboByView: new Map([['live', { trailClearPending: false }]]),
      _particleByView: new Map([['live', particle]]),
      _spawnByView: new Map([['live', spawn]]),
      config: { particleCount, syncWithLOD: true },
      _ensureParticleState: () => particle,
      _ensurePositionTexture: () => ({}),
      _ensureSpawnTable: () => spawn,
      _disposeParticleState: viewId => disposed.push(viewId),
      _disposeFBOs: viewId => disposed.push(viewId),
      _updateCameraMotion() {},
      _simulate() {},
    });
    overlay._doUpdate(1 / 60, {
      layoutKey: '3d',
      dimensionLevel: 3,
      frameId: 7,
      getLodLevel: () => level,
      getLodLevelCount: () => 18,
      getViewPositions: () => new Float32Array(3),
      reducedMotion: false,
      time: 1,
      viewId: 'live',
    });
    return disposed.length > 0 ? 'gone' : particle.activeParticleCount;
  };
  assert.deepEqual([-1, 17, 16, 15, 14, 12, 11, 5, 0].map(level => drawnAt(level)),
    [400, 400, 200, 200, 100, 100, 100, 100, 100]);
  assert.equal(drawnAt(0, 1), 1);
  // No particles were asked for.
  assert.equal(drawnAt(-1, 0), 'gone');
});

test('field transitions reuse exact same-cell spawn ownership and inactive publication causes no view churn', () => {
  const spawn = {
    cellCount: 2,
    layoutKey: '3d',
    dimensionLevel: 3,
    dirty: false,
    ready: true,
    version: 4,
  };
  const particle = {
    ...createParticleState('live', 8),
    layoutKey: '3d',
    dimensionLevel: 3,
  };
  const overlay = Object.assign(Object.create(VelocityOverlay.prototype), {
    _activeFieldId: 'field-a',
    _fboByView: new Map(),
    _fieldsById: new Map([
      ['field-a', new Map([['3d', { cellCount: 2 }]])],
      ['field-b', new Map([['3d', { cellCount: 2 }]])],
      ['field-c', new Map([['3d', { cellCount: 3 }]])],
    ]),
    _particleByView: new Map([['live', particle]]),
    _spawnByView: new Map([['live', spawn]]),
  });

  overlay.setActiveField('field-b');

  assert.equal(overlay._activeFieldId, 'field-b');
  assert.equal(spawn.dirty, false);
  assert.equal(spawn.ready, true);
  assert.equal(spawn.version, 4);
  assert.equal(particle.activeParticleCount, 0);
  assert.equal(particle.forceRespawn, true);

  overlay._invalidateActiveFieldLayout('3d', 2);
  assert.equal(spawn.dirty, false);
  assert.equal(spawn.version, 4);

  overlay.setActiveField('field-c');

  assert.equal(spawn.dirty, true);
  assert.equal(spawn.ready, false);
  assert.equal(spawn.version, 5);

  const fixture = createPositionTextureGl();
  let activeInvalidations = 0;
  const publicationOverlay = Object.assign(
    Object.create(VelocityOverlay.prototype),
    {
      _activeFieldId: 'field-a',
      _disposed: false,
      _fieldsById: new Map([
        ['field-a', new Map([['3d', { cellCount: 2, texture: {} }]])],
      ]),
      _initialized: true,
      _invalidateActiveFieldLayout() {
        activeInvalidations++;
      },
      gl: fixture.gl,
    },
  );
  publicationOverlay.setVectorFieldData('field-b', '3d', {
    cellCount: 2,
    components: 3,
    maxMagnitude: 1,
    vectors: new Float32Array(6),
  });

  assert.equal(activeInvalidations, 0);
  assert.equal(
    publicationOverlay.hasFieldForLayout('field-b', '3d'),
    true,
  );
  // How the replaced field's texture is retired (queued, never deleted where
  // a failure would throw out of the publication) is the next case's.
});

test('velocity field replacement publishes before retrying a delete-then-throw retirement', t => {
  const fixture = createPositionTextureGl();
  const existingTexture = fixture.gl.createTexture();
  fixture.gl.bindTexture(fixture.gl.TEXTURE_2D_ARRAY, existingTexture);
  const originalDeleteTexture = fixture.gl.deleteTexture;
  let failExistingOnce = true;
  fixture.gl.deleteTexture = texture => {
    originalDeleteTexture(texture);
    if (texture === existingTexture && failExistingOnce) {
      failExistingOnce = false;
      throw new Error('synthetic post-delete field retirement failure');
    }
  };
  const diagnostics = [];
  const originalConsoleError = console.error;
  console.error = error => diagnostics.push(error);
  t.after(() => {
    console.error = originalConsoleError;
  });
  const overlay = Object.assign(Object.create(VelocityOverlay.prototype), {
    _activeFieldId: 'field-a',
    _disposed: false,
    _fieldsById: new Map([
      ['field-a', new Map([[
        '3d',
        {
          cellCount: 2,
          components: 3,
          maxMagnitude: 1,
          texture: existingTexture,
          plan: planLinearTexture(2, 4096, 256),
        },
      ]])],
    ]),
    _initialized: true,
    _pendingDerivedTextureDeletes: new Map(),
    _invalidateActiveFieldLayout() {},
    gl: fixture.gl,
  });

  assert.doesNotThrow(() => {
    overlay.setVectorFieldData('field-a', '3d', {
      cellCount: 2,
      components: 3,
      maxMagnitude: 2,
      vectors: new Float32Array(6),
    });
  });

  const published = overlay._fieldsById.get('field-a').get('3d');
  assert.notEqual(published.texture, existingTexture);
  assert.equal(fixture.textureBinding, published.texture);
  assert.equal(overlay._pendingDerivedTextureDeletes.has(existingTexture), true);
  assert.equal(diagnostics.length, 1);

  const retryFailures = overlay._flushPendingDerivedTextureDeletes();

  assert.equal(retryFailures, null);
  assert.equal(overlay._pendingDerivedTextureDeletes.size, 0);
  assert.equal(
    fixture.deletedTextures.filter(
      texture => texture === existingTexture
    ).length,
    2,
  );
});

test('null velocity field retires derived view textures and same-null publication retries failures', () => {
  const positionTexture = { id: 'position' };
  const spawnTexture = { id: 'spawn' };
  const visibilityTexture = { id: 'visibility' };
  const vectorTexture = { id: 'vector-source' };
  const deleteCalls = [];
  let failVisibilityOnce = true;
  const positions = new Float32Array([0, 0, 0]);
  const positionEntry = {
    refs: 1,
    source: positions,
    textureInfo: {
      components: 3,
      texture: positionTexture,
      plan: planLinearTexture(1, 4096, 256),
    },
  };
  const spawn = {
    building: false,
    buildToken: null,
    dirty: false,
    generation: 2,
    notificationId: null,
    ready: true,
    tableSize: 1,
    textureInfo: {
      texture: spawnTexture,
      plan: planLinearTexture(1, 4096, 256),
    },
    version: 2,
    visibilityTextureInfo: {
      components: 1,
      texture: visibilityTexture,
      plan: planLinearTexture(1, 4096, 256),
    },
  };
  const overlay = Object.assign(Object.create(VelocityOverlay.prototype), {
    _activeFieldId: 'field-a',
    _fboByView: new Map(),
    _fieldsById: new Map([
      ['field-a', new Map([['3d', { texture: vectorTexture }]])],
    ]),
    _particleByView: new Map(),
    _pendingDerivedTextureDeletes: new Map(),
    _pendingFBORetirements: new Set(),
    _pendingParticleRetirements: new Set(),
    _positionTexturePool: new Map([[positions, positionEntry]]),
    _positionsRefByView: new Map([['live', positionEntry]]),
    _residentFBOBytes: 0n,
    _residentParticleBytes: 0n,
    _spawnByView: new Map([['live', spawn]]),
    gl: {
      deleteTexture(texture) {
        deleteCalls.push(texture);
        if (texture === visibilityTexture && failVisibilityOnce) {
          failVisibilityOnce = false;
          throw new Error('synthetic inactive visibility deletion failure');
        }
      },
    },
  });

  assert.throws(
    () => overlay.setActiveField(null),
    /synthetic inactive visibility deletion failure/,
  );

  assert.equal(overlay._activeFieldId, null);
  assert.equal(overlay._fieldsById.get('field-a').get('3d').texture, vectorTexture);
  assert.equal(overlay._positionTexturePool.size, 0);
  assert.equal(overlay._positionsRefByView.size, 0);
  assert.equal(spawn.textureInfo, null);
  assert.equal(spawn.visibilityTextureInfo, null);
  assert.equal(overlay._pendingDerivedTextureDeletes.size, 1);

  overlay.setActiveField(null);

  assert.equal(overlay._pendingDerivedTextureDeletes.size, 0);
  assert.equal(
    deleteCalls.filter(texture => texture === visibilityTexture).length,
    2,
  );
  assert.equal(
    deleteCalls.filter(texture => texture === positionTexture).length,
    1,
  );
  assert.equal(
    deleteCalls.filter(texture => texture === spawnTexture).length,
    1,
  );
  assert.equal(deleteCalls.includes(vectorTexture), false);
});

function createPositionTextureGl() {
  let nextTextureId = 1;
  let textureBinding = null;
  let unpackAlignment = 4;
  let pixelUnpackBuffer = { id: 'caller-pbo' };
  const deletedTextures = [];
  const uploadedRows = [];
  const gl = {
    CLAMP_TO_EDGE: 0x812f,
    FLOAT: 0x1406,
    MAX_TEXTURE_SIZE: 0x0d33,
    NEAREST: 0x2600,
    NO_ERROR: 0,
    PIXEL_UNPACK_BUFFER: 0x88ec,
    PIXEL_UNPACK_BUFFER_BINDING: 0x88ef,
    R32F: 0x822e,
    RED: 0x1903,
    RG32F: 0x8230,
    RG: 0x8227,
    RGB32F: 0x8815,
    RGB: 0x1907,
    RGBA32F: 0x8814,
    RGBA: 0x1908,
    TEXTURE_2D_ARRAY: 0x8c1a,
    TEXTURE_BINDING_2D_ARRAY: 0x8c1d,
    MAX_ARRAY_TEXTURE_LAYERS: 0x88ff,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    UNPACK_ALIGNMENT: 0x0cf5,
    bindBuffer(target, value) {
      assert.equal(target, this.PIXEL_UNPACK_BUFFER);
      pixelUnpackBuffer = value;
    },
    bindTexture(target, value) {
      // Per-cell textures are linear textures (2D arrays).
      assert.equal(target, this.TEXTURE_2D_ARRAY);
      textureBinding = value;
    },
    createTexture() {
      return { id: `position-${nextTextureId++}` };
    },
    deleteTexture(texture) {
      deletedTextures.push(texture);
    },
    // No fences: a deferred check is read at once (`deferWebGLErrorCheck`).
    fenceSync() { return null; },
    getError() {
      return this.NO_ERROR;
    },
    getParameter(parameter) {
      if (parameter === this.MAX_TEXTURE_SIZE) return 4096;
      if (parameter === this.MAX_ARRAY_TEXTURE_LAYERS) return 256;
      if (parameter === this.TEXTURE_BINDING_2D_ARRAY) return textureBinding;
      if (parameter === this.UNPACK_ALIGNMENT) return unpackAlignment;
      if (parameter === this.PIXEL_UNPACK_BUFFER_BINDING) {
        return pixelUnpackBuffer;
      }
      throw new RangeError(`Unexpected parameter ${parameter}.`);
    },
    isTexture(texture) {
      return texture !== null && typeof texture === 'object';
    },
    pixelStorei(parameter, value) {
      assert.equal(parameter, this.UNPACK_ALIGNMENT);
      unpackAlignment = value;
    },
    texStorage3D() {},
    texParameteri() {},
    texSubImage3D(
      _target,
      _level,
      _x,
      _y,
      _layer,
      width,
      rows,
      _depth,
      format,
      _type,
      data,
      srcOffset = 0,
    ) {
      const components = format === this.RGB ? 3 : format === this.RG ? 2 : format === this.RGBA ? 4 : 1;
      uploadedRows.push(Array.from(data.subarray(srcOffset, srcOffset + width * rows * components)));
    },
  };
  return {
    deletedTextures,
    gl,
    get textureBinding() {
      return textureBinding;
    },
    uploadedRows,
  };
}

test('a position texture no view uses stays exactly while the renderer holds its geometry', () => {
  // Published positions are never written: a texture is its array's exact
  // snapshot, kept for a switch back while the renderer keeps the geometry.
  const fixture = createPositionTextureGl();
  const positions = new Float32Array([0, 1, 2, 3, 4, 5]);
  const other = new Float32Array([5, 4, 3, 2, 1, 0]);
  const held = new Set([positions, other]);
  const overlay = Object.assign(Object.create(VelocityOverlay.prototype), {
    gl: fixture.gl,
    _fboByView: new Map(),
    _particleByView: new Map(),
    _pendingDerivedTextureDeletes: new Map(),
    _positionTexturePool: new Map(),
    _positionsRefByView: new Map(),
    _residentFBOBytes: 0n,
    _spawnByView: new Map(),
  });
  overlay.setPositionRetention(array => held.has(array));

  const first = overlay._ensurePositionTexture('live', positions, 3);
  const shared = overlay._ensurePositionTexture('snap_1', positions, 3);
  assert.equal(shared, first);
  assert.equal(overlay._positionsRefByView.get('snap_1').refs, 2);

  // The live view switches layout: the texture stays pooled (still held).
  overlay.markGeometryDirty('live');
  overlay._ensurePositionTexture('live', other, 3);
  overlay.markGeometryDirty('snap_1');
  assert.equal(overlay._positionTexturePool.get(positions).refs, 0);
  assert.equal(fixture.deletedTextures.includes(first.texture), false);
  const uploads = fixture.uploadedRows.length;

  // Switching back uploads nothing.
  assert.equal(overlay._ensurePositionTexture('snap_1', positions, 3), first);
  assert.equal(fixture.uploadedRows.length, uploads);

  // Once the renderer lets the geometry go, the unused texture is deleted.
  overlay.markGeometryDirty('snap_1');
  held.delete(positions);
  overlay._ensurePositionTexture('snap_1', other, 3);
  assert.equal(overlay._positionTexturePool.has(positions), false);
});

test('a 2D or 1D view uploads one position channel per embedding axis', () => {
  for (const dimension of [1, 2]) {
    const fixture = createPositionTextureGl();
    const positions = new Float32Array(3 * dimension).map((_, i) => i);
    const overlay = Object.assign(Object.create(VelocityOverlay.prototype), {
      gl: fixture.gl,
      _fboByView: new Map(),
      _particleByView: new Map(),
      _pendingDerivedTextureDeletes: new Map(),
      _positionTexturePool: new Map(),
      _positionsRefByView: new Map(),
      _residentFBOBytes: 0n,
      _spawnByView: new Map(),
    });
    const textureInfo =
      overlay._ensurePositionTexture('live', positions, dimension);
    assert.equal(textureInfo.components, dimension);
    assert.equal(textureInfo.itemCount ?? 3, 3);
  }
});

test('layout-only sampling invalidation retains and reuses the exact position texture generation', () => {
  const fixture = createPositionTextureGl();
  const positions = new Float32Array([0, 1, 2, 3, 4, 5]);
  const spawn = {
    dirty: false,
    ready: true,
    version: 2,
  };
  const trails = { trailClearPending: false };
  const particle = createParticleState('live');
  const overlay = Object.assign(Object.create(VelocityOverlay.prototype), {
    gl: fixture.gl,
    _fboByView: new Map([['live', trails]]),
    _particleByView: new Map([['live', particle]]),
    _pendingDerivedTextureDeletes: new Map(),
    _positionTexturePool: new Map(),
    _positionsRefByView: new Map(),
    _spawnByView: new Map([['live', spawn]]),
  });

  const textureInfo = overlay._ensurePositionTexture('live', positions, 3);
  const uploadedRowCount = fixture.uploadedRows.length;
  const entry = overlay._positionsRefByView.get('live');

  overlay.markLayoutDirty('live');
  const reused = overlay._ensurePositionTexture('live', positions, 3);

  assert.equal(reused, textureInfo);
  assert.equal(overlay._positionsRefByView.get('live'), entry);
  assert.equal(overlay._positionTexturePool.get(positions), entry);
  assert.equal(entry.refs, 1);
  assert.equal(fixture.uploadedRows.length, uploadedRowCount);
  assert.deepEqual(fixture.deletedTextures, []);
  assert.equal(overlay._pendingDerivedTextureDeletes.size, 0);
  assert.equal(spawn.dirty, true);
  assert.equal(spawn.ready, false);
  assert.equal(spawn.version, 3);
  assert.equal(particle.activeParticleCount, 0);
  assert.equal(trails.trailClearPending, true);
});

test('geometry retirement failure remains byte-accounted and retryable without aborting invalidation', t => {
  const fixture = createPositionTextureGl();
  const positions = new Float32Array([0, 1, 2, 3, 4, 5]);
  const textureInfo = {
    components: 3,
    plan: planLinearTexture(2, 4096, 256),
    texture: { id: 'retained-position' },
  };
  const entry = {
    refs: 1,
    source: positions,
    textureInfo,
  };
  let failOnce = true;
  let deleteCalls = 0;
  fixture.gl.deleteTexture = texture => {
    assert.equal(texture, textureInfo.texture);
    deleteCalls++;
    if (failOnce) {
      failOnce = false;
      throw new Error('synthetic position retirement failure');
    }
  };
  const diagnostics = [];
  const originalConsoleError = console.error;
  console.error = error => diagnostics.push(error);
  t.after(() => {
    console.error = originalConsoleError;
  });
  const overlay = Object.assign(Object.create(VelocityOverlay.prototype), {
    gl: fixture.gl,
    _fboByView: new Map(),
    _particleByView: new Map(),
    _pendingDerivedTextureDeletes: new Map(),
    _positionTexturePool: new Map([[positions, entry]]),
    _positionsRefByView: new Map([['live', entry]]),
    _spawnByView: new Map(),
  });

  assert.doesNotThrow(() => overlay.markGeometryDirty('live'));

  assert.equal(overlay._positionsRefByView.has('live'), false);
  assert.equal(overlay._positionTexturePool.has(positions), false);
  assert.equal(
    overlay._pendingDerivedTextureDeletes.get(textureInfo.texture),
    24n,
  );
  assert.equal(residentDerivedTextureBytes(overlay), 24n);
  assert.equal(diagnostics.length, 1);

  assert.equal(overlay._flushPendingDerivedTextureDeletes(), null);
  assert.equal(overlay._pendingDerivedTextureDeletes.size, 0);
  assert.equal(residentDerivedTextureBytes(overlay), 0n);
  assert.equal(deleteCalls, 2);
});

test('view disposal detaches derived state while retaining failed texture ownership for retry', () => {
  const spawnTexture = { id: 'spawn' };
  const visibilityTexture = { id: 'visibility' };
  const spawn = {
    notificationId: null,
    ready: true,
    textureInfo: {
      texture: spawnTexture,
      plan: planLinearTexture(2, 4096, 256),
    },
    version: 1,
    visibilityTextureInfo: {
      texture: visibilityTexture,
      plan: planLinearTexture(2, 4096, 256),
    },
  };
  let failOnce = true;
  const deleteCalls = new Map();
  const overlay = Object.assign(Object.create(VelocityOverlay.prototype), {
    gl: {
      deleteTexture(texture) {
        deleteCalls.set(texture, (deleteCalls.get(texture) ?? 0) + 1);
        if (texture === spawnTexture && failOnce) {
          failOnce = false;
          throw new Error('synthetic disposed spawn retirement failure');
        }
      },
    },
    _fboByView: new Map(),
    _particleByView: new Map(),
    _pendingDerivedTextureDeletes: new Map(),
    _pendingFBORetirements: new Set(),
    _pendingParticleRetirements: new Set(),
    _positionTexturePool: new Map(),
    _positionsRefByView: new Map(),
    _spawnByView: new Map([['live', spawn]]),
  });

  assert.throws(
    () => overlay.disposeView('live'),
    /synthetic disposed spawn retirement failure/,
  );

  assert.equal(overlay._spawnByView.has('live'), false);
  assert.equal(
    overlay._pendingDerivedTextureDeletes.get(spawnTexture),
    8n,
  );
  assert.equal(
    overlay._pendingDerivedTextureDeletes.has(visibilityTexture),
    false,
  );

  assert.equal(overlay._flushPendingDerivedTextureDeletes(), null);
  assert.equal(overlay._pendingDerivedTextureDeletes.size, 0);
  assert.equal(deleteCalls.get(spawnTexture), 2);
  assert.equal(deleteCalls.get(visibilityTexture), 1);
});

test('disable retires every derived view texture exactly and retries failed deletion before re-enable', () => {
  const positionTexture = { id: 'position' };
  const spawnTexture = { id: 'spawn' };
  const visibilityTexture = { id: 'visibility' };
  const deleteCalls = [];
  let failVisibilityOnce = true;
  const positionEntry = {
    refs: 1,
    source: new Float32Array(6),
    textureInfo: {
      components: 3,
      texture: positionTexture,
      plan: planLinearTexture(2, 4096, 256),
    },
  };
  const spawn = {
    building: false,
    dirty: false,
    generation: 1,
    notificationId: null,
    ready: true,
    tableSize: 2,
    textureInfo: {
      texture: spawnTexture,
      plan: planLinearTexture(2, 4096, 256),
    },
    version: 1,
    visibilityTextureInfo: {
      components: 1,
      texture: visibilityTexture,
      plan: planLinearTexture(2, 4096, 256),
    },
  };
  const overlay = Object.assign(Object.create(VelocityOverlay.prototype), {
    enabled: true,
    gl: {
      deleteTexture(texture) {
        deleteCalls.push(texture);
        if (texture === visibilityTexture && failVisibilityOnce) {
          failVisibilityOnce = false;
          throw new Error('synthetic visibility deletion failure');
        }
      },
    },
    _disposePending: false,
    _disposed: false,
    _fboByView: new Map(),
    _fieldsById: new Map(),
    _initialized: true,
    _particleByView: new Map(),
    _pendingFBORetirements: new Set(),
    _pendingParticleRetirements: new Set(),
    _positionTexturePool: new Map([
      [positionEntry.source, positionEntry],
    ]),
    _positionsRefByView: new Map([['live', positionEntry]]),
    _pendingDerivedTextureDeletes: new Map(),
    _residentFBOBytes: 0n,
    _residentParticleBytes: 0n,
    _spawnByView: new Map([['live', spawn]]),
  });

  // Positions 2 x 3 x 4 bytes, spawn table 2 x 4, visibility 2 x 1 (R8UI).
  assert.equal(residentDerivedTextureBytes(overlay), 34n);
  assert.throws(
    () => overlay.setEnabled(false),
    /synthetic visibility deletion failure/,
  );

  assert.equal(overlay.enabled, false);
  assert.equal(overlay._positionTexturePool.size, 0);
  assert.equal(overlay._positionsRefByView.size, 0);
  assert.equal(spawn.textureInfo, null);
  assert.equal(spawn.visibilityTextureInfo, null);
  assert.equal(spawn.tableSize, 0);
  assert.equal(spawn.ready, false);
  assert.equal(spawn.version, 2);
  assert.equal(residentDerivedTextureBytes(overlay), 2n);

  overlay.setEnabled(false);

  assert.equal(residentDerivedTextureBytes(overlay), 0n);
  assert.equal(spawn.version, 2);
  assert.equal(
    deleteCalls.filter(texture => texture === visibilityTexture).length,
    2,
  );

  overlay.setEnabled(true);

  assert.equal(overlay.enabled, true);
  assert.equal(spawn.dirty, true);
  assert.equal(spawn.ready, false);
  assert.equal(spawn.version, 3);
});

test('dirty or empty visibility generations cannot render stale velocity particles', () => {
  const particle = createParticleState('live');
  particle.activeParticleCount = 15_000;
  const overlay = Object.assign(Object.create(VelocityOverlay.prototype), {
    _activeFieldId: 'velocity',
    _fieldsById: new Map([
      ['velocity', new Map([['3d', {}]])],
    ]),
    _particleByView: new Map([['live', particle]]),
    _spawnByView: new Map([
      ['live', {
        dirty: false,
        generation: 3,
        ready: true,
        tableSize: 12,
        textureInfo: { texture: {} },
        visibilityTextureInfo: { texture: {}, plan: planLinearTexture(4, 4096, 256) },
        version: 3,
      }],
    ]),
    _fboByView: new Map([[
      'live',
      { id: 'old-trails', trailClearPending: false },
    ]]),
    _disposeFBOs(viewId) {
      this._fboByView.delete(viewId);
    },
    _renderFlow() {
      throw new Error('stale visibility generation rendered');
    },
  });

  overlay.markVisibilityDirty('live');
  overlay._doRender({ dimensionLevel: 3, layoutKey: '3d', viewId: 'live' });

  assert.equal(overlay._spawnByView.get('live').ready, false);
  assert.equal(particle.activeParticleCount, 0);
  assert.equal(particle.forceRespawn, true);
  assert.equal(overlay._fboByView.has('live'), true);
  assert.equal(
    overlay._fboByView.get('live').trailClearPending,
    true,
  );

  const spawn = overlay._spawnByView.get('live');
  spawn.dirty = false;
  spawn.ready = true;
  spawn.generation = spawn.version;
  spawn.tableSize = 0;
  spawn.textureInfo = null;
  spawn.visibilityTextureInfo = null;

  overlay._doRender({ dimensionLevel: 3, layoutKey: '3d', viewId: 'live' });
});

test('committed empty visibility retires the prior full-resolution trail generation', () => {
  const fboBytes = 188_743_680n;
  const generation = {
    bloom: [],
    bloomFramebuffers: [],
    bytes: fboBytes,
    trail: [],
    trailFramebuffers: [],
  };
  const spawn = {
    dirty: false,
    ready: true,
    tableSize: 0,
    textureInfo: null,
    visibilityTextureInfo: null,
  };
  const overlay = Object.assign(Object.create(VelocityOverlay.prototype), {
    _activeFieldId: 'velocity',
    _fieldsById: new Map([
      ['velocity', new Map([['3d', { cellCount: 1 }]])],
    ]),
    _fboByView: new Map([['live', generation]]),
    _particleByView: new Map([['live', createParticleState('live')]]),
    _pendingFBORetirements: new Set(),
    _residentFBOBytes: fboBytes,
    config: {
      particleCount: 15_000,
      syncWithLOD: false,
    },
    gl: {
      deleteFramebuffer() {},
      deleteTexture() {},
    },
    _disposeParticleState(viewId) {
      this._particleByView.delete(viewId);
    },
    _ensurePositionTexture() {
      return { texture: {}, plan: planLinearTexture(1, 4096, 256) };
    },
    _ensureSpawnTable() {
      return spawn;
    },
  });

  overlay._doUpdate(1 / 60, {
    layoutKey: '3d',
    dimensionLevel: 3,
    frameId: 1,
    getViewPositions: () => new Float32Array(3),
    reducedMotion: false,
    viewId: 'live',
  });

  assert.equal(overlay._particleByView.has('live'), false);
  assert.equal(overlay._fboByView.has('live'), false);
  assert.equal(overlay._pendingFBORetirements.size, 0);
  assert.equal(overlay._residentFBOBytes, 0n);
});

test('velocity frame residency evicts every dormant render target before the next view allocates', () => {
  const disposed = [];
  const overlay = Object.assign(Object.create(VelocityOverlay.prototype), {
    _contextLost: false,
    _fboByView: new Map([
      ['live', { bytes: 100n }],
      ['snap_1', { bytes: 200n }],
      ['snap_2', { bytes: 300n }],
    ]),
    _particleByView: new Map(),
    _residentFBOBytes: 600n,
    _disposeFBOs(viewId) {
      const generation = this._fboByView.get(viewId);
      if (!generation) return;
      disposed.push(viewId);
      this._residentFBOBytes -= generation.bytes;
      this._fboByView.delete(viewId);
    },
  });

  overlay.prepareFrame(['snap_2']);

  assert.deepEqual(disposed, ['live', 'snap_1']);
  assert.deepEqual(Array.from(overlay._fboByView.keys()), ['snap_2']);
  assert.equal(overlay._residentFBOBytes, 300n);
});

test('velocity context loss fences pending idle spawn publication without GL churn', () => {
  let scheduled = null;
  let glCalls = 0;
  const originalRequestIdleCallback = globalThis.requestIdleCallback;
  globalThis.requestIdleCallback = callback => {
    scheduled = callback;
    return 1;
  };
  const spawn = {
    building: false,
    dirty: true,
    generation: 1,
    lastLod: null,
    notificationId: null,
    ready: true,
    tableSize: 1,
    textureInfo: { texture: { id: 'old-spawn' } },
    version: 1,
    visibilityTextureInfo: {
      texture: { id: 'old-visibility' },
      plan: planLinearTexture(1, 4096, 256),
    },
  };
  const overlay = Object.assign(Object.create(VelocityOverlay.prototype), {
    gl: new Proxy({}, {
      get() {
        return () => {
          glCalls += 1;
          throw new Error('lost context received a GL call');
        };
      },
    }),
    config: {
      spawnTableSize: 8,
      syncWithLOD: false,
    },
    _contextLost: false,
    _disposed: false,
    _fboByView: new Map(),
    _particleByView: new Map(),
    _pendingFBORetirements: new Set(),
    _pendingParticleRetirements: new Set(),
    _pendingDerivedTextureDeletes: new Map(),
    _positionTexturePool: new Map(),
    _positionsRefByView: new Map(),
    _residentFBOBytes: 0n,
    _residentParticleBytes: 0n,
    _spawnByView: new Map([['live', spawn]]),
  });

  try {
    overlay._ensureSpawnTable(
      'live',
      {
        getLodMembership: () => null,
        getLodLevel: () => -1,
        getViewTransparency: () => new Float32Array([1]),
      },
      1,
      new Float32Array(2),
      2,
    );
    assert.equal(typeof scheduled, 'function');

    overlay.handleContextLost();
    scheduled();

    assert.equal(glCalls, 0);
    assert.equal(overlay._contextLost, true);
    assert.equal(overlay._fboByView.size, 0);
    assert.equal(overlay._particleByView.size, 0);
    assert.equal(spawn.ready, false);
  } finally {
    if (originalRequestIdleCallback === undefined) {
      delete globalThis.requestIdleCallback;
    } else {
      globalThis.requestIdleCallback = originalRequestIdleCallback;
    }
  }
});

test('velocity context loss fences every spawn owner even when one notification dismissal fails', t => {
  // The page's notice cards, answering a dismissal of the first that fails.
  const dismissCalls = [];
  recordNotices({
    dismiss: id => {
      dismissCalls.push(id);
      if (id === 'first') {
        throw new Error('synthetic context-loss dismissal failure');
      }
      return true;
    },
  });
  const createSpawn = notificationId => ({
    buildToken: {},
    building: true,
    dirty: false,
    notificationId,
    ready: true,
    tableSize: 2,
    textureInfo: { texture: {} },
    version: 1,
    visibilityTextureInfo: { texture: {} },
  });
  const first = createSpawn('first');
  const second = createSpawn('second');
  const overlay = Object.assign(Object.create(VelocityOverlay.prototype), {
    _colormapTexture: { kind: 'invalid-colormap' },
    _contextLost: false,
    _fboByView: new Map([['live', {}]]),
    _particleByView: new Map([['live', {}]]),
    _pendingDerivedTextureDeletes: new Map([[{}, 4n]]),
    _pendingFBORetirements: new Set([{}]),
    _pendingParticleRetirements: new Set([{}]),
    _positionTexturePool: new Map([[new Float32Array(0), {}]]),
    _positionsRefByView: new Map([['live', {}]]),
    _residentFBOBytes: 10n,
    _residentParticleBytes: 20n,
    _spawnByView: new Map([
      ['live', first],
      ['snap_1', second],
    ]),
  });

  assert.throws(
    () => overlay.handleContextLost(),
    /synthetic context-loss dismissal failure/,
  );

  assert.deepEqual(dismissCalls, ['first', 'second']);
  for (const spawn of [first, second]) {
    assert.equal(spawn.buildToken, null);
    assert.equal(spawn.building, false);
    assert.equal(spawn.dirty, true);
    assert.equal(spawn.notificationId, null);
    assert.equal(spawn.ready, false);
    assert.equal(spawn.tableSize, 0);
    assert.equal(spawn.textureInfo, null);
    assert.equal(spawn.visibilityTextureInfo, null);
  }
  assert.equal(overlay._contextLost, true);
  assert.equal(overlay._fboByView.size, 0);
  assert.equal(overlay._particleByView.size, 0);
  assert.equal(overlay._pendingDerivedTextureDeletes.size, 0);
  assert.equal(overlay._pendingFBORetirements.size, 0);
  assert.equal(overlay._pendingParticleRetirements.size, 0);
  assert.equal(overlay._positionTexturePool.size, 0);
  assert.equal(overlay._positionsRefByView.size, 0);
  assert.equal(overlay._colormapTexture, null);
  assert.equal(overlay._residentFBOBytes, 0n);
  assert.equal(overlay._residentParticleBytes, 0n);
});
