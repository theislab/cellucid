import assert from 'node:assert/strict';
import test from 'node:test';

import {
  HighlightRenderer,
} from '../assets/js/rendering/highlight-renderer.js';

test('highlight draw restores the renderer-owned depth mask after an intermediate failure', () => {
  const depthMasks = [];
  const vertexArrayBindings = [];
  const gl = {
    BLEND: 0x0be2,
    DEPTH_TEST: 0x0b71,
    FUNC_ADD: 0x8006,
    ONE: 1,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    SRC_ALPHA: 0x0302,
    blendEquation(equation) {
      assert.equal(equation, this.FUNC_ADD);
    },
    blendFuncSeparate(sourceRgb, destinationRgb, sourceAlpha, destinationAlpha) {
      assert.equal(sourceRgb, this.SRC_ALPHA);
      assert.equal(destinationRgb, this.ONE_MINUS_SRC_ALPHA);
      assert.equal(sourceAlpha, this.ONE);
      assert.equal(destinationAlpha, this.ONE_MINUS_SRC_ALPHA);
    },
    bindVertexArray(vertexArray) {
      vertexArrayBindings.push(vertexArray);
    },
    depthMask(enabled) {
      depthMasks.push(enabled);
    },
    enable(capability) {
      assert.ok(
        capability === this.DEPTH_TEST ||
        capability === this.BLEND,
      );
    },
    useProgram() {
      throw new Error('synthetic highlight shader failure');
    },
  };
  const renderer = Object.assign(
    Object.create(HighlightRenderer.prototype),
    {
      _viewBuffers: new Map([
        ['live', {
          buffer: {},
          pointCount: 1,
          vertexArray: {},
        }],
      ]),
      gl,
      program: {},
    },
  );

  assert.throws(
    () => renderer.draw({
      dimensionLevel: 3,
      viewId: 'live',
    }),
    /synthetic highlight shader failure/,
  );
  assert.deepEqual(depthMasks, [false, true]);
  assert.deepEqual(vertexArrayBindings, [null]);

  assert.doesNotThrow(
    () => renderer.draw({
      dimensionLevel: 3,
      viewId: 'live',
    }),
    'the exact failed draw generation must be fenced on later animation frames',
  );
  assert.deepEqual(depthMasks, [false, true]);
  assert.deepEqual(vertexArrayBindings, [null]);

  renderer._styleGeneration = 1;
  assert.throws(
    () => renderer.draw({
      dimensionLevel: 3,
      viewId: 'live',
    }),
    /synthetic highlight shader failure/,
    'a meaningful style generation must enable one new attempt',
  );
  assert.deepEqual(depthMasks, [false, true, false, true]);
  assert.deepEqual(vertexArrayBindings, [null, null]);
});

test('highlight animation frames bind only the preconfigured per-view VAO', () => {
  const vertexArray = { id: 'live-highlight-vao' };
  const vertexArrayBindings = [];
  const depthMasks = [];
  let drawCalls = 0;
  const gl = {
    BLEND: 0x0be2,
    DEPTH_TEST: 0x0b71,
    FUNC_ADD: 0x8006,
    ONE: 1,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    POINTS: 0,
    SRC_ALPHA: 0x0302,
    bindBuffer() {
      throw new Error(
        'highlight animation frames must not bind attribute buffers'
      );
    },
    bindVertexArray(candidate) {
      vertexArrayBindings.push(candidate);
    },
    blendEquation() {},
    blendFuncSeparate() {},
    depthMask(value) {
      depthMasks.push(value);
    },
    drawArrays(mode, first, count) {
      assert.equal(mode, this.POINTS);
      assert.equal(first, 0);
      assert.equal(count, 2);
      drawCalls++;
    },
    enable() {},
    enableVertexAttribArray() {
      throw new Error(
        'highlight animation frames must not enable attributes'
      );
    },
    uniform1f() {},
    uniform3fv() {},
    uniformMatrix4fv() {},
    useProgram() {},
    vertexAttribPointer() {
      throw new Error(
        'highlight animation frames must not configure attributes'
      );
    },
  };
  const renderer = Object.assign(
    Object.create(HighlightRenderer.prototype),
    {
      _viewBuffers: new Map([
        ['live', {
          buffer: { id: 'live-highlight-buffer' },
          pointCount: 2,
          drawCount: 2,
          vertexArray,
        }],
      ]),
      gl,
      highlightRingStyle: 0,
      highlightRingWidth: 0.4,
      highlightScale: 1.8,
      hpRenderer: {
        getCurrentLODSizeMultiplier() {
          return 1;
        },
        getFogFar() {
          return 100;
        },
        getFogNear() {
          return 1;
        },
      },
      program: {},
      startTime: performance.now(),
      _shaderFrame: {
        modelView: new Float32Array(16),
        halfDir: new Float32Array(3),
      },
      uniformLocations: {
        fogNear: null,
        fogScale: null,
        glow: null,
        halfDir: null,
        highlightColor: null,
        highlightScale: null,
        lightDir: null,
        lightingStrength: null,
        modelViewMatrix: null,
        pointScale: null,
        pointSize: null,
        projectionMatrix: null,
        ringStyle: null,
        ringWidth: null,
        sizeAttenuation: null,
        time: null,
      },
    },
  );
  const params = {
    dimensionLevel: 3,
    fogColor: [0, 0, 0],
    fogDensity: 0,
    fov: 45,
    lightDir: [0, 0, 1],
    lightingStrength: 0,
    modelMatrix: new Float32Array(16),
    mvpMatrix: new Float32Array(16),
    pointSize: 1,
    projectionMatrix: new Float32Array(16),
    sizeAttenuation: 0,
    viewId: 'live',
    viewMatrix: new Float32Array(16),
    viewportHeight: 100,
  };

  renderer.draw(params);
  renderer.draw(params);

  assert.equal(drawCalls, 2);
  assert.deepEqual(
    vertexArrayBindings,
    [vertexArray, null, vertexArray, null]
  );
  assert.deepEqual(depthMasks, [false, true, false, true]);
});

test('a highlight is drawn as large as its cell: at the read cells\' size, and a cell not read at its own', () => {
  const sizes = {};
  let layers = Object.freeze({ unread: 2 });
  const uniformLocations = new Proxy({}, { get: (_target, name) => name });
  const renderer = Object.assign(Object.create(HighlightRenderer.prototype), {
    _viewBuffers: new Map([['live', { buffer: {}, pointCount: 2, drawCount: 2, vertexArray: {}, recordLayers: layers }]]),
    gl: new Proxy({}, {
      get: (_target, name) => (name === 'uniform1f' ? (location, value) => { sizes[location] = value; } : () => null),
    }),
    hpRenderer: {
      getCurrentLODSizeMultiplier: () => 1.5,
      getCurrentPointLayers: () => ({ layers, colors: new Uint8Array(8), colorStore: null, sizeMultiplier: 1.5, readSizeMultiplier: 4 }),
      getFogFar: () => 100,
      getFogNear: () => 1,
    },
    program: {},
    startTime: 0,
    uniformLocations,
    _shaderFrame: { modelView: new Float32Array(16), halfDir: new Float32Array(3) },
  });
  const draw = () => renderer.draw({
    dimensionLevel: 2, fogDensity: 0, fov: 45, lightDir: [0, 0, 1], lightingStrength: 0,
    modelMatrix: new Float32Array(16), mvpMatrix: new Float32Array(16), projectionMatrix: new Float32Array(16),
    viewMatrix: new Float32Array(16), pointSize: 2, sizeAttenuation: 0, viewId: 'live', viewportHeight: 100,
  });
  draw();
  assert.deepEqual([sizes.pointSize, sizes.unreadPointSize], [8, 3]);
  layers = Object.freeze({ unread: 0 });
  draw();
  assert.deepEqual([sizes.pointSize, sizes.unreadPointSize], [3, 3], 'every cell read: one size');
});
