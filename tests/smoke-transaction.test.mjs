import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildDensityTextureGPU,
} from '../assets/js/rendering/smoke-cloud/smoke-density.js';
import { SmokeUnsupportedError } from '../assets/js/rendering/smoke-cloud/smoke-density-contract.js';
import { detectSmokeSupport } from '../assets/js/rendering/smoke-cloud/smoke-capabilities.js';
import {
  MIN_VISIBLE_ALPHA_BYTE,
  POINT_VISIBILITY_THRESHOLD,
} from '../assets/js/rendering/alpha-visibility.js';
import {
  MAX_SMOKE_TARGET_PIXELS,
  SmokeRenderer,
  captureSmokeInputs,
  rasterInverseViewProjection,
  sameSmokeInputs,
  smokeTargetSize,
} from '../assets/js/rendering/smoke-cloud/smoke-renderer.js';
import {
  getResolutionScaleFactor,
} from '../assets/js/rendering/smoke-cloud/noise-textures.js';
import {
  viewContextViewerSyncMethods,
} from '../assets/js/app/state/managers/view-context-viewer-sync.js';
import { createProgram } from '../assets/js/rendering/gl-utils.js';
import { WEBGL2_CONSTANTS as GL, createFakeWebGl2 } from './helpers/fake-webgl2.mjs';
import { recordNotices } from './helpers/recorded-notices.mjs';

/** A context that can run smoke (float colour targets, float blending), recording every call. */
function smokeCapableGl() {
  return createFakeWebGl2({ width: 4, height: 4 }, { extensions: ['EXT_color_buffer_float', 'EXT_float_blend'] });
}

/** A density source of two visible points in 3-D. */
function twoPoints() {
  return {
    positions: new Float32Array([-0.5, 0, 0.5, 0.5, 0, -0.5]),
    options: { colors: new Uint8Array(8).fill(255), dimension: 3, gridSize: 8 },
  };
}

// Per-point display colors for a source of `count` points.
function colorsFor(count) {
  return new Uint8Array(count * 4).fill(255);
}

test('GPU smoke density never synchronizes a volume through product readback', () => {
  // The volume is built and kept on the GPU: nothing of it is read back, which would wait for the GPU to finish.
  const fake = smokeCapableGl();
  const { positions, options } = twoPoints();
  const volume = buildDensityTextureGPU(fake.gl, positions, options);
  assert.notEqual(volume, null);
  assert.ok(fake.calls.some(([name]) => name === 'drawArraysInstanced'), 'the splats are drawn');
  const readBack = new Set(['readPixels', 'getBufferSubData', 'clientWaitSync', 'finish']);
  assert.deepEqual(fake.calls.filter(([name]) => readBack.has(name)), []);
});

test('GPU smoke density rejects invalid positions before touching WebGL', () => {
  const gl = new Proxy({}, {
    get(_target, property) {
      throw new Error(`WebGL must not be touched during preflight: ${String(property)}`);
    },
  });
  assert.throws(
    () => buildDensityTextureGPU(
      gl,
      new Float32Array([Number.NaN, 0, 0]),
      { colors: colorsFor(1), dimension: 3, gridSize: 8 },
    ),
    { code: 'smoke-position-finite' },
  );
  assert.throws(
    () => buildDensityTextureGPU(
      gl,
      new Float32Array([2, 2, 2]),
      { colors: colorsFor(1), dimension: 3, gridSize: 8 },
    ),
    { code: 'smoke-no-visible-point' },
  );
});

test('GPU smoke density rejects scalar contracts before scanning point contents', () => {
  const gl = new Proxy({}, {
    get(_target, property) {
      throw new Error(`WebGL must not be touched during preflight: ${String(property)}`);
    },
  });
  const positionsWithInvalidContent = new Float32Array([Number.NaN, 0, 0]);

  assert.throws(
    () => buildDensityTextureGPU(
      gl,
      positionsWithInvalidContent,
      { dimension: 3, gridSize: 129 },
    ),
    { code: 'smoke-grid-size' },
  );
  assert.throws(
    () => buildDensityTextureGPU(
      gl,
      positionsWithInvalidContent,
      { dimension: 3, gamma: Number.MIN_VALUE, gridSize: 8 },
    ),
    { code: 'smoke-gamma' },
  );
  assert.throws(
    () => buildDensityTextureGPU(
      gl,
      positionsWithInvalidContent,
      { dimension: 3, gamma: Number.MAX_VALUE, gridSize: 8 },
    ),
    { code: 'smoke-gamma' },
  );
  assert.throws(
    () => buildDensityTextureGPU(
      gl,
      positionsWithInvalidContent,
      { dimension: 3, gridSize: 8, surprise: true },
    ),
    { code: 'smoke-option-unknown' },
  );
});

test('smoke density source retains dataset arrays without an O(n) position copy', () => {
  const positions = new Float32Array([
    -0.5, 0, 0.5,
    0.5, 0, -0.5,
  ]);
  const alpha = new Uint8Array([1, 0]);
  const outlierQuantiles = new Float32Array([0.2, -1]);
  const colors = new Uint8Array([200, 10, 10, 255, 10, 10, 200, 255]);
  const source = viewContextViewerSyncMethods.getSmokeDensitySource.call({
    categoryTransparency: alpha,
    colorsArray: colors,
    getActiveOutlierQuantiles() {
      return outlierQuantiles;
    },
    getCurrentOutlierThreshold() {
      return 0.75;
    },
    isOutlierFilterEnabledForActiveField() {
      return true;
    },
    pointCount: 2,
    positionsArray: positions,
    positionsDimension: 3,
  });

  assert.equal(Object.isFrozen(source), true);
  assert.strictEqual(source.positions, positions);
  assert.equal(source.dimension, 3);
  assert.strictEqual(source.alpha, alpha);
  // The cloud is colored by the active field: the source hands over the
  // dataset's own color array, again without a copy.
  assert.strictEqual(source.colors, colors);
  assert.strictEqual(source.outlierQuantiles, outlierQuantiles);
  assert.equal(source.outlierThreshold, 0.75);
  // With how many times each was handed out for writing (none here).
  assert.deepEqual(source.writes, { colors: 0, alpha: 0 });
});

test('smoke density reads a 2D or 1D source in its own layout, with zero for the missing axes', () => {
  const gl = new Proxy({}, {
    get(_target, property) {
      throw new Error(`WebGL must not be touched during preflight: ${String(property)}`);
    },
  });
  // Two values per point: point 1's y is non-finite, which only a 2-component
  // read reports as component 3 (a 3-component read would call it component 2).
  assert.throws(
    () => buildDensityTextureGPU(
      gl,
      new Float32Array([0, 0, 0, Number.NaN]),
      { colors: colorsFor(2), dimension: 2, gridSize: 8 },
    ),
    { code: 'smoke-position-finite' },
  );
  assert.throws(
    () => buildDensityTextureGPU(
      gl,
      new Float32Array([0, 0, 0]),
      { dimension: 2, gridSize: 8 },
    ),
    { code: 'smoke-positions' },
  );
  assert.throws(
    () => buildDensityTextureGPU(gl, new Float32Array([0, 0, 0]), { gridSize: 8 }),
    { code: 'smoke-dimension' },
  );
  for (const [dimension, positions] of [
    [2, new Float32Array([-0.5, 0.5, 0.5, -0.5])],
    [1, new Float32Array([-0.5, 0.5])],
  ]) {
    assert.equal(
      buildDensityTextureGPU(gl, positions, {
        colors: colorsFor(2),
        dimension,
        gridSize: 8,
        visibility: {
          alpha: new Uint8Array([0, 0]),
          outlierQuantiles: null,
          outlierThreshold: null,
        },
      }),
      null,
    );
  }
});

test('an all-hidden smoke source settles empty before touching WebGL', () => {
  const gl = new Proxy({}, {
    get(_target, property) {
      throw new Error(`WebGL must not be touched for an empty source: ${String(property)}`);
    },
  });
  const result = buildDensityTextureGPU(
    gl,
    new Float32Array([
      -0.5, 0, 0.5,
      0.5, 0, -0.5,
    ]),
    {
      colors: colorsFor(2),
      dimension: 3,
      gridSize: 8,
      visibility: {
        alpha: new Uint8Array([0, 0]),
        outlierQuantiles: null,
        outlierThreshold: null,
      },
    },
  );
  assert.equal(result, null);
});

test('smoke preparation admits exactly the transparency bytes that encode to visible R8 bytes', async () => {
  // Point transparency is 0 or 1; the R8 boundary sits strictly between them.
  assert.equal(Math.round(0 * 255) < MIN_VISIBLE_ALPHA_BYTE, true);
  assert.equal(Math.round(1 * 255) >= MIN_VISIBLE_ALPHA_BYTE, true);
  assert.equal(0 < POINT_VISIBILITY_THRESHOLD, true);
  assert.equal(1 >= POINT_VISIBILITY_THRESHOLD, true);

  const untouchedGl = new Proxy({}, {
    get(_target, property) {
      throw new Error(
        `WebGL must not be touched for a hidden point: ${String(property)}`,
      );
    },
  });
  assert.equal(
    buildDensityTextureGPU(
      untouchedGl,
      new Float32Array([0, 0, 0]),
      {
        colors: colorsFor(1),
        dimension: 3,
        gridSize: 8,
        visibility: {
          alpha: Uint8Array.of(0),
          outlierQuantiles: null,
          outlierThreshold: null,
        },
      },
    ),
    null,
  );

  let contextLossChecks = 0;
  assert.throws(
    () => buildDensityTextureGPU(
      {
        isContextLost() {
          contextLossChecks++;
          return true;
        },
      },
      new Float32Array([0, 0, 0]),
      {
        colors: colorsFor(1),
        dimension: 3,
        gridSize: 8,
        visibility: {
          alpha: Uint8Array.of(1),
          outlierQuantiles: null,
          outlierThreshold: null,
        },
      },
    ),
    { code: 'smoke-context-lost' },
  );
  assert.equal(contextLossChecks, 1);
});

function createFakeGl() {
  let nextId = 1;
  let texture2dBinding = null;
  let texture3dBinding = null;
  let drawFramebufferBinding = null;
  let readFramebufferBinding = null;
  let pixelUnpackBufferBinding = null;
  let unpackAlignment = 4;
  let error = 0;
  const textures = new Set();
  const framebuffers = new Set();
  const deletedTextures = [];
  const deletedFramebuffers = [];

  const gl = {
    NO_ERROR: 0,
    INVALID_VALUE: 0x0501,
    OUT_OF_MEMORY: 0x0505,
    SYNC_GPU_COMMANDS_COMPLETE: 0x9117,
    TEXTURE_2D: 0x0DE1,
    TEXTURE_3D: 0x806F,
    TEXTURE_BINDING_2D: 0x8069,
    TEXTURE_BINDING_3D: 0x806A,
    FRAMEBUFFER: 0x8D40,
    FRAMEBUFFER_BINDING: 0x8CA6,
    DRAW_FRAMEBUFFER: 0x8CA9,
    DRAW_FRAMEBUFFER_BINDING: 0x8CA6,
    READ_FRAMEBUFFER: 0x8CA8,
    READ_FRAMEBUFFER_BINDING: 0x8CAA,
    PIXEL_UNPACK_BUFFER: 0x88EC,
    PIXEL_UNPACK_BUFFER_BINDING: 0x88EF,
    FRAMEBUFFER_COMPLETE: 0x8CD5,
    FRAMEBUFFER_INCOMPLETE_ATTACHMENT: 0x8CD6,
    FRAMEBUFFER_INCOMPLETE_MISSING_ATTACHMENT: 0x8CD7,
    FRAMEBUFFER_INCOMPLETE_DIMENSIONS: 0x8CD9,
    FRAMEBUFFER_UNSUPPORTED: 0x8CDD,
    COLOR_ATTACHMENT0: 0x8CE0,
    UNPACK_ALIGNMENT: 0x0CF5,
    MAX_TEXTURE_SIZE: 0x0D33,
    RGBA: 0x1908,
    RED: 0x1903,
    R8: 0x8229,
    UNSIGNED_BYTE: 0x1401,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    TEXTURE_WRAP_R: 0x8072,
    LINEAR: 0x2601,
    LINEAR_MIPMAP_LINEAR: 0x2703,
    CLAMP_TO_EDGE: 0x812F,
    framebufferStatus: 0x8CD5,
    failTexture3dUpload: false,
    failTexture2dUpload: false,
    texture2dUploadError: 0,
    createTexture() {
      const texture = { kind: 'texture', id: nextId++ };
      textures.add(texture);
      return texture;
    },
    deleteTexture(texture) {
      textures.delete(texture);
      deletedTextures.push(texture);
      if (texture2dBinding === texture) texture2dBinding = null;
      if (texture3dBinding === texture) texture3dBinding = null;
    },
    isTexture(texture) {
      return textures.has(texture);
    },
    bindTexture(target, texture) {
      if (target === gl.TEXTURE_2D) texture2dBinding = texture;
      else if (target === gl.TEXTURE_3D) texture3dBinding = texture;
      else throw new TypeError(`unexpected texture target ${target}`);
    },
    createFramebuffer() {
      const framebuffer = { kind: 'framebuffer', id: nextId++ };
      framebuffers.add(framebuffer);
      return framebuffer;
    },
    deleteFramebuffer(framebuffer) {
      framebuffers.delete(framebuffer);
      deletedFramebuffers.push(framebuffer);
      if (drawFramebufferBinding === framebuffer) {
        drawFramebufferBinding = null;
      }
      if (readFramebufferBinding === framebuffer) {
        readFramebufferBinding = null;
      }
    },
    isFramebuffer(framebuffer) {
      return framebuffers.has(framebuffer);
    },
    bindFramebuffer(target, framebuffer) {
      if (target === gl.FRAMEBUFFER) {
        drawFramebufferBinding = framebuffer;
        readFramebufferBinding = framebuffer;
      } else if (target === gl.DRAW_FRAMEBUFFER) {
        drawFramebufferBinding = framebuffer;
      } else if (target === gl.READ_FRAMEBUFFER) {
        readFramebufferBinding = framebuffer;
      } else {
        throw new TypeError(`unexpected framebuffer target ${target}`);
      }
    },
    bindBuffer(target, buffer) {
      assert.equal(target, gl.PIXEL_UNPACK_BUFFER);
      pixelUnpackBufferBinding = buffer;
    },
    framebufferTexture2D() {},
    checkFramebufferStatus() {
      return gl.framebufferStatus;
    },
    texImage2D() {
      if (pixelUnpackBufferBinding !== null) {
        throw new Error(
          'synthetic smoke target upload observed a caller unpack buffer'
        );
      }
      if (gl.failTexture2dUpload) {
        throw new Error('synthetic smoke target upload failure');
      }
      if (gl.texture2dUploadError !== gl.NO_ERROR) {
        error = gl.texture2dUploadError;
      }
    },
    texImage3D() {
      if (gl.failTexture3dUpload) {
        throw new Error('synthetic smoke volume upload failure');
      }
    },
    texParameteri() {},
    generateMipmap() {},
    // No fences: a target's deferred check is read at once
    // (`deferWebGLErrorCheck`).
    fenceSync() {
      return null;
    },
    pixelStorei(parameter, value) {
      assert.equal(parameter, gl.UNPACK_ALIGNMENT);
      unpackAlignment = value;
    },
    getParameter(parameter) {
      if (parameter === gl.TEXTURE_BINDING_2D) return texture2dBinding;
      if (parameter === gl.TEXTURE_BINDING_3D) return texture3dBinding;
      if (
        parameter === gl.FRAMEBUFFER_BINDING
        || parameter === gl.DRAW_FRAMEBUFFER_BINDING
      ) {
        return drawFramebufferBinding;
      }
      if (parameter === gl.READ_FRAMEBUFFER_BINDING) {
        return readFramebufferBinding;
      }
      if (parameter === gl.PIXEL_UNPACK_BUFFER_BINDING) {
        return pixelUnpackBufferBinding;
      }
      if (parameter === gl.UNPACK_ALIGNMENT) return unpackAlignment;
      if (parameter === gl.MAX_TEXTURE_SIZE) return 16384;
      throw new TypeError(`unexpected parameter ${parameter}`);
    },
    getError() {
      const value = error;
      error = gl.NO_ERROR;
      return value;
    },
    _state: {
      textures,
      framebuffers,
      deletedTextures,
      deletedFramebuffers,
      get texture2dBinding() {
        return texture2dBinding;
      },
      get texture3dBinding() {
        return texture3dBinding;
      },
      get framebufferBinding() {
        return drawFramebufferBinding;
      },
      get drawFramebufferBinding() {
        return drawFramebufferBinding;
      },
      get readFramebufferBinding() {
        return readFramebufferBinding;
      },
      get pixelUnpackBufferBinding() {
        return pixelUnpackBufferBinding;
      },
      get unpackAlignment() {
        return unpackAlignment;
      },
    },
  };
  return gl;
}

function createRendererState(gl) {
  const renderer = Object.create(SmokeRenderer.prototype);
  renderer.gl = gl;
  renderer.textureInfo = null;
  renderer.volumeMin = new Float32Array([-1, -1, -1]);
  renderer.volumeMax = new Float32Array([1, 1, 1]);
  renderer.density = 8;
  renderer.noiseScale = 1;
  renderer.warpStrength = 0.2;
  renderer.stepMultiplier = 2.8;
  renderer.animationSpeed = 1;
  renderer.detailLevel = 3.8;
  renderer.lightAbsorption = 1.5;
  renderer.scatterStrength = 0;
  renderer.edgeSoftness = 0.3;
  renderer.directLight = 0.06;
  renderer.resolutionScale = 0.5;
  renderer.derivedVolumes = null;
  renderer._derivedVolumesSource = null;
  renderer._derivedVolumesDirection = null;
  renderer.framebuffer = null;
  renderer.colorTex = null;
  renderer.targetWidth = 0;
  renderer.targetHeight = 0;
  renderer._refusedTarget = null;
  return renderer;
}

test('smoke parameter patches preflight completely before committing', () => {
  const renderer = createRendererState(createFakeGl());
  assert.throws(
    () => renderer.setParams({ density: 2, directLightIntensity: 3 }),
    { code: 'smoke-number-range' },
  );
  assert.equal(renderer.density, 8);
  assert.equal(renderer.directLight, 0.06);

  renderer.setParams({ density: 2, directLightIntensity: 1.5 });
  assert.equal(renderer.density, 2);
  assert.equal(renderer.directLight, 1.5);
  // The light is integrated once into a volume: there is no count of light samples to set.
  assert.throws(
    () => renderer.setParams({ lightSamples: 4 }),
    { code: 'smoke-parameter-unknown' },
  );
});

test('smoke resolution scaling is a pure exact-size contract', () => {
  assert.equal(getResolutionScaleFactor(32), 3);
  assert.equal(getResolutionScaleFactor(128), 0.75);
  assert.equal(getResolutionScaleFactor(32), 3);
  assert.throws(
    () => getResolutionScaleFactor(),
    { code: 'smoke-noise-resolution' },
  );
  assert.throws(
    () => getResolutionScaleFactor(129),
    { code: 'smoke-noise-resolution' },
  );
});

test('smoke ray-march target never exceeds the per-frame ray budget', () => {
  // Below the budget the target is exactly the requested fraction.
  assert.deepEqual(smokeTargetSize(1280, 800, 0.5), { width: 640, height: 400 });
  assert.deepEqual(smokeTargetSize(1280, 800, 1), { width: 1280, height: 800 });
  // A 4K canvas at native scale, and a retina 5K canvas, are held to the
  // budget with their aspect ratio: no single frame can grow without bound.
  for (const [width, height] of [[3840, 2160], [5120, 2880], [7680, 4320]]) {
    const target = smokeTargetSize(width, height, 1);
    assert.ok(target.width * target.height <= MAX_SMOKE_TARGET_PIXELS);
    assert.ok(target.width * target.height > MAX_SMOKE_TARGET_PIXELS * 0.99);
    assert.ok(Math.abs(target.width / target.height - width / height) < 0.01);
  }
  assert.equal(MAX_SMOKE_TARGET_PIXELS, 2560 * 1440);
});

test('a raster of part of a pane marches the pane\'s ray through each point it shows', () => {
  // A perspective pane's inverse view-projection (column-major).
  const invViewProj = Float32Array.from([
    0.9, 0.05, 0.02, 0,
    -0.03, 0.7, 0.01, 0,
    0.4, -0.2, -0.1, -2.4,
    0.3, 0.1, 1.9, 2.6,
  ]);
  const apply = (m, [x, y, z, w]) => [0, 1, 2, 3].map(row => m[row] * x + m[4 + row] * y + m[8 + row] * z + m[12 + row] * w);
  // The whole pane is the pane's own matrix, bit for bit.
  assert.deepEqual(rasterInverseViewProjection(invViewProj, [1, 1, 0, 0]), invViewProj);
  // The upper-left quarter: each raster corner and centre, near and far,
  // unprojects to the world point of the pane NDC it shows.
  const ndcTransform = [0.5, 0.5, -0.5, 0.5];
  const raster = rasterInverseViewProjection(invViewProj, ndcTransform);
  for (const [x, y] of [[-1, -1], [1, 1], [-1, 1], [0, 0], [0.25, -0.75]]) {
    for (const z of [-1, 1]) {
      const shown = [x * 0.5 - 0.5, y * 0.5 + 0.5, z, 1];
      const fromRaster = apply(raster, [x, y, z, 1]);
      const fromPane = apply(invViewProj, shown);
      fromRaster.forEach((value, k) => assert.ok(
        Math.abs(value - fromPane[k]) <= 1e-6 * Math.max(1, Math.abs(fromPane[k])),
        `raster NDC (${x}, ${y}, ${z}) component ${k}: ${value} vs the pane's ${fromPane[k]}`
      ));
    }
  }
});

test('smoke render resolution is bounded to 0.25x through native', () => {
  const renderer = createRendererState(createFakeGl());
  renderer._pendingTextureDeletes = new Set();
  renderer._pendingFramebufferDeletes = new Set();
  renderer._pendingBufferDeletes = new Set();
  renderer._pendingVertexArrayDeletes = new Set();
  renderer._pendingProgramDeletes = new Set();
  for (const scale of [0.2, 1.05, 2]) {
    assert.throws(
      () => renderer.setResolutionScale(scale),
      { code: 'smoke-number-range' },
    );
  }
  assert.equal(renderer.resolutionScale, 0.5);
  renderer.setResolutionScale(0.25);
  assert.equal(renderer.resolutionScale, 0.25);
});

test('a still smoke view asks for no frames once its noise exists', () => {
  const renderer = createRendererState(createFakeGl());
  renderer.contextLost = false;
  renderer.disposed = false;
  renderer._disposeStarted = false;
  renderer.noiseTextures = null;
  renderer.animationSpeed = 0;
  // Nothing to show: no frames.
  assert.equal(renderer.needsContinuousFrames(), false);
  // A volume waiting for its noise asks for no frames either: the generation
  // wakes the viewer when it lands (smoke-noise-frame-wake-contract).
  renderer.textureInfo = { texture: {}, gridSize: 8, is3D: true };
  assert.equal(renderer.needsContinuousFrames(), false);
  renderer.noiseTextures = { shape: {}, detail: {}, blueNoise: {} };
  assert.equal(renderer.needsContinuousFrames(), false);
  // Animated smoke changes every frame.
  renderer.animationSpeed = 0.4;
  assert.equal(renderer.needsContinuousFrames(), true);
  renderer.contextLost = true;
  assert.equal(renderer.needsContinuousFrames(), false);
});

test('clearing smoke volume releases the exact texture and is idempotent', () => {
  const gl = createFakeGl();
  const renderer = createRendererState(gl);
  const existing = gl.createTexture();
  renderer.textureInfo = { texture: existing, gridSize: 8, is3D: true };
  gl.bindTexture(gl.TEXTURE_3D, existing);

  renderer.clearVolume();

  assert.equal(renderer.textureInfo, null);
  assert.equal(renderer.hasVolume(), false);
  assert.equal(gl._state.textures.has(existing), false);
  assert.deepEqual(gl._state.deletedTextures, [existing]);
  assert.equal(gl._state.texture3dBinding, null);

  renderer.clearVolume();
  assert.equal(renderer.hasVolume(), false);
  assert.deepEqual(gl._state.deletedTextures, [existing]);
});

test('a device without float blending is refused in plain words before any allocation', () => {
  const requestedExtensions = [];
  const gl = {
    isContextLost() {
      return false;
    },
    getExtension(name) {
      requestedExtensions.push(name);
      return name === 'EXT_color_buffer_float' ? {} : null;
    },
  };

  assert.throws(
    () => buildDensityTextureGPU(
      gl,
      new Float32Array([0, 0, 0]),
      { colors: colorsFor(1), dimension: 3, gridSize: 8 },
    ),
    error => (
      error instanceof SmokeUnsupportedError
      && error.reason === 'float-blend'
      && error.detail === 'WebGL2 extension EXT_float_blend is unavailable.'
      && /^Volumetric smoke isn't available on this device: its graphics driver can't blend high-precision color/.test(error.message)
      && !/EXT_|R32F|WebGL/.test(error.message)
    ),
  );
  assert.deepEqual(requestedExtensions, [
    'EXT_color_buffer_float',
    'EXT_float_blend',
  ]);
});

test('a smoke target the GPU refuses is let go when its check is read, and its size is refused from then on', () => {
  const gl = createFakeGl();
  const renderer = createRendererState(gl);
  const existingTexture = gl.createTexture();
  const existingFramebuffer = gl.createFramebuffer();
  const callerReadFramebuffer = gl.createFramebuffer();
  const callerPixelUnpackBuffer = { kind: 'pixel-unpack-buffer' };
  renderer.colorTex = existingTexture;
  renderer.framebuffer = existingFramebuffer;
  renderer.targetWidth = 100;
  renderer.targetHeight = 50;
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, existingFramebuffer);
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, callerReadFramebuffer);
  gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, callerPixelUnpackBuffer);

  // Making the target asks the context nothing; its check, read here at
  // once (no fences), finds the refusal and lets the new target go.
  gl.texture2dUploadError = gl.OUT_OF_MEMORY;
  gl.framebufferStatus = gl.FRAMEBUFFER_INCOMPLETE_ATTACHMENT;
  assert.throws(
    () => renderer.ensureRenderTarget(400, 200),
    { code: 'smoke-target-refused' },
  );
  assert.equal(renderer.colorTex, null);
  assert.equal(renderer.framebuffer, null);
  assert.equal(renderer.targetWidth, 0);
  assert.equal(gl._state.textures.has(existingTexture), false);
  assert.equal(gl._state.framebuffers.has(existingFramebuffer), false);
  assert.equal(gl._state.framebuffers.size, 1, 'only the caller\'s own framebuffer is left');
  assert.equal(gl._state.readFramebufferBinding, callerReadFramebuffer);
  assert.equal(gl._state.pixelUnpackBufferBinding, callerPixelUnpackBuffer);
  assert.equal(gl.getError(), gl.NO_ERROR);

  // A frame at that size fails in the words of the refusal, and makes nothing.
  gl.texture2dUploadError = gl.NO_ERROR;
  gl.framebufferStatus = gl.FRAMEBUFFER_COMPLETE;
  const textures = gl._state.textures.size;
  assert.throws(
    () => renderer.ensureRenderTarget(400, 200),
    { code: 'smoke-target-refused' },
  );
  assert.equal(gl._state.textures.size, textures);

  // Another size is made.
  renderer.ensureRenderTarget(420, 200);
  assert.notEqual(renderer.framebuffer, null);
  assert.equal(renderer.targetWidth, 210);
  assert.equal(renderer.targetHeight, 100);
  assert.equal(gl._state.readFramebufferBinding, callerReadFramebuffer);
  assert.equal(gl._state.pixelUnpackBufferBinding, callerPixelUnpackBuffer);
});

test('first smoke render-target publication preserves default caller bindings', () => {
  const gl = createFakeGl();
  const renderer = createRendererState(gl);

  renderer.ensureRenderTarget(400, 200);

  assert.notEqual(renderer.colorTex, null);
  assert.notEqual(renderer.framebuffer, null);
  assert.equal(renderer.targetWidth, 200);
  assert.equal(renderer.targetHeight, 100);
  assert.equal(gl._state.drawFramebufferBinding, null);
  assert.equal(gl._state.readFramebufferBinding, null);
  assert.equal(gl._state.texture2dBinding, null);
  assert.equal(gl._state.pixelUnpackBufferBinding, null);
  assert.equal(gl.getError(), gl.NO_ERROR);
});

test('native smoke resolution releases its obsolete target once while unchanged scales preserve it', () => {
  const gl = createFakeGl();
  const renderer = createRendererState(gl);
  const texture = gl.createTexture();
  const framebuffer = gl.createFramebuffer();
  renderer.colorTex = texture;
  renderer.framebuffer = framebuffer;
  renderer.targetWidth = 320;
  renderer.targetHeight = 180;

  renderer.setResolutionScale(0.5);
  assert.equal(renderer.colorTex, texture);
  assert.equal(renderer.framebuffer, framebuffer);
  assert.equal(renderer.targetWidth, 320);
  assert.equal(renderer.targetHeight, 180);
  assert.deepEqual(gl._state.deletedTextures, []);
  assert.deepEqual(gl._state.deletedFramebuffers, []);

  renderer.setResolutionScale(1);
  assert.equal(renderer.resolutionScale, 1);
  assert.equal(renderer.colorTex, null);
  assert.equal(renderer.framebuffer, null);
  assert.equal(renderer.targetWidth, 0);
  assert.equal(renderer.targetHeight, 0);
  assert.deepEqual(gl._state.deletedTextures, [texture]);
  assert.deepEqual(gl._state.deletedFramebuffers, [framebuffer]);

  renderer.setResolutionScale(1);
  assert.deepEqual(gl._state.deletedTextures, [texture]);
  assert.deepEqual(gl._state.deletedFramebuffers, [framebuffer]);
});

test('native smoke resolution settles delete-then-throw ownership exactly once', () => {
  const gl = createFakeGl();
  const renderer = createRendererState(gl);
  const texture = gl.createTexture();
  const framebuffer = gl.createFramebuffer();
  renderer.colorTex = texture;
  renderer.framebuffer = framebuffer;
  renderer.targetWidth = 320;
  renderer.targetHeight = 180;
  const originalDeleteFramebuffer = gl.deleteFramebuffer;
  gl.deleteFramebuffer = (resource) => {
    originalDeleteFramebuffer(resource);
    throw new Error('synthetic native framebuffer cleanup failure');
  };

  assert.doesNotThrow(() => renderer.setResolutionScale(1));
  assert.equal(renderer.resolutionScale, 1);
  assert.equal(renderer.colorTex, null);
  assert.equal(renderer.framebuffer, null);
  assert.equal(renderer.targetWidth, 0);
  assert.equal(renderer.targetHeight, 0);
  assert.deepEqual(gl._state.deletedFramebuffers, [framebuffer]);
  assert.deepEqual(gl._state.deletedTextures, [texture]);

  assert.doesNotThrow(() => renderer.setResolutionScale(0.75));
  assert.equal(renderer.resolutionScale, 0.75);
  assert.deepEqual(gl._state.deletedFramebuffers, [framebuffer]);
  assert.deepEqual(gl._state.deletedTextures, [texture]);
});

test('smoke resource retirement retries only resources still live after deletion rejects', () => {
  const gl = createFakeGl();
  const renderer = createRendererState(gl);
  const texture = gl.createTexture();
  const framebuffer = gl.createFramebuffer();
  renderer.colorTex = texture;
  renderer.framebuffer = framebuffer;
  renderer.targetWidth = 320;
  renderer.targetHeight = 180;
  const originalDeleteFramebuffer = gl.deleteFramebuffer;
  let rejectBeforeDeletion = true;
  gl.deleteFramebuffer = (resource) => {
    if (rejectBeforeDeletion) {
      rejectBeforeDeletion = false;
      throw new Error('synthetic live framebuffer cleanup failure');
    }
    originalDeleteFramebuffer(resource);
  };

  assert.throws(
    () => renderer.setResolutionScale(1),
    /synthetic live framebuffer cleanup failure/,
  );
  assert.equal(gl.isFramebuffer(framebuffer), true);
  assert.deepEqual(gl._state.deletedFramebuffers, []);
  assert.deepEqual(gl._state.deletedTextures, [texture]);

  assert.doesNotThrow(() => renderer.setResolutionScale(0.75));
  assert.equal(renderer.resolutionScale, 0.75);
  assert.equal(gl.isFramebuffer(framebuffer), false);
  assert.deepEqual(gl._state.deletedFramebuffers, [framebuffer]);
  assert.deepEqual(gl._state.deletedTextures, [texture]);
});



function capabilityGl({ extensions, max3D = 2048, max2D = 16384 }) {
  return {
    MAX_3D_TEXTURE_SIZE: 0x8073,
    MAX_TEXTURE_SIZE: 0x0D33,
    getExtension(name) {
      return extensions.includes(name) ? {} : null;
    },
    getParameter(parameter) {
      if (parameter === 0x8073) return max3D;
      if (parameter === 0x0D33) return max2D;
      throw new Error(`unexpected parameter ${parameter}`);
    },
  };
}

test('smoke support names the first missing capability in plain words', () => {
  const full = ['EXT_color_buffer_float', 'EXT_float_blend'];
  assert.deepEqual(
    { ...detectSmokeSupport(capabilityGl({ extensions: full })) },
    { supported: true, reason: null, message: null, detail: null },
  );
  const cases = [
    [{ extensions: ['EXT_float_blend'] }, 'color-buffer-float', /EXT_color_buffer_float/],
    // iOS Safari and many Android GPUs: float render targets, no float blending.
    [{ extensions: ['EXT_color_buffer_float'] }, 'float-blend', /EXT_float_blend/],
    [{ extensions: full, max3D: 64 }, 'texture-3d-size', /MAX_3D_TEXTURE_SIZE is 64/],
    [{ extensions: full, max2D: 1024 }, 'texture-size', /MAX_TEXTURE_SIZE is 1024/],
  ];
  for (const [capabilities, reason, detail] of cases) {
    const support = detectSmokeSupport(capabilityGl(capabilities));
    assert.equal(support.supported, false);
    assert.equal(support.reason, reason);
    assert.match(support.detail, detail);
    assert.match(support.message, /^Volumetric smoke isn't available on this device: /);
    assert.match(support.message, /Points rendering works as usual\.$/);
    assert.doesNotMatch(support.message, /EXT_|R32F|RG16F|WebGL|MAX_/);
  }
});

test('smoke never samples a float32 texture through filtering', () => {
  // OES_texture_float_linear is absent on iOS; a LINEAR float32 texture is
  // incomplete there and reads as black. Every float32 texture smoke creates
  // is NEAREST, which every WebGL2 device samples, however it is read.
  // Every float32 texture a density build makes, the volume's atlas among them, filters NEAREST on both sides.
  const fake = smokeCapableGl();
  const { positions, options } = twoPoints();
  buildDensityTextureGPU(fake.gl, positions, options);
  const FLOAT32 = new Set([GL.R32F, GL.RG32F, GL.RGB32F, GL.RGBA32F]);
  const bound = new Map();
  const formats = new Map();
  const filters = new Map();
  for (const [name, ...args] of fake.calls) {
    if (name === 'bindTexture') bound.set(args[0], args[1]);
    // texImage's internal format and texStorage's are both its third argument.
    else if (name === 'texImage2D' || name === 'texImage3D' || name === 'texStorage2D' || name === 'texStorage3D') formats.set(bound.get(args[0]), args[2]);
    else if (name === 'texParameteri' && (args[1] === GL.TEXTURE_MIN_FILTER || args[1] === GL.TEXTURE_MAG_FILTER)) {
      const texture = bound.get(args[0]);
      filters.set(texture, { ...filters.get(texture), [args[1] === GL.TEXTURE_MIN_FILTER ? 'min' : 'mag']: args[2] });
    }
  }
  const float32 = [...formats].filter(([, format]) => FLOAT32.has(format)).map(([texture]) => texture);
  assert.ok(float32.length >= 2, 'the build makes float32 textures');
  for (const texture of float32) assert.deepEqual(filters.get(texture), { min: GL.NEAREST, mag: GL.NEAREST });
});

test('a rebuild for the same arrays at the same write counts does no work; it keeps no copy of them', async () => {
  const positions = new Float32Array([-0.5, 0, 0.5, 0.5, 0, -0.5]);
  const colors = colorsFor(2);
  const alpha = new Uint8Array([1, 0]);
  const outlierQuantiles = new Float32Array([0.2, 0.9]);
  const options = (writes = { colors: 3, alpha: 5 }) => ({
    colors,
    dimension: 3,
    gridSize: 8,
    gamma: 0.7,
    visibility: { alpha, outlierQuantiles, outlierThreshold: 0.5 },
    writes,
  });
  const built = captureSmokeInputs(positions, options(), { empty: true, gridSize: 8 });
  // Nothing per cell is kept: the arrays by weak reference, their writes by count.
  for (const value of Object.values(built)) {
    assert.ok(!ArrayBuffer.isView(value), 'no per-cell copy');
  }
  assert.equal(sameSmokeInputs(built, positions, options()), true);
  for (const change of [
    o => { o.writes = { colors: 4, alpha: 5 }; },
    o => { o.writes = { colors: 3, alpha: 6 }; },
    o => { o.colors = colors.slice(); },
    o => { o.visibility.alpha = alpha.slice(); },
    o => { o.visibility.outlierQuantiles = outlierQuantiles.slice(); },
    o => { o.visibility.outlierThreshold = 0.6; },
    o => { o.gridSize = 16; },
    o => { o.gamma = 0.75; },
    o => { o.visibility = null; },
    o => { delete o.writes; },
  ]) {
    const changed = options();
    changed.visibility = { ...changed.visibility };
    change(changed);
    assert.equal(sameSmokeInputs(built, positions, changed), false, change.toString());
  }
  assert.equal(sameSmokeInputs(built, positions.slice(), options()), false, 'other positions');
  // A caller that names no writes is never answered from the last build.
  const unnamed = { ...options() };
  delete unnamed.writes;
  assert.equal(sameSmokeInputs(captureSmokeInputs(positions, unnamed, null), positions, unnamed), false);
  assert.throws(() => sameSmokeInputs(built, positions, options({ colors: 1 })), { code: 'smoke-density-writes' });
});

test('the renderer answers a request identical to the volume shown before any GPU work, and only while it is shown', () => {
  const said = recordNotices();
  const fake = smokeCapableGl();
  const renderer = new SmokeRenderer(fake.gl, createProgram);
  const { positions, options } = twoPoints();
  const request = { ...options, writes: { colors: 1, alpha: 1 } };
  const first = renderer.buildVolumeGPU(positions, request);
  const callsAfterFirst = fake.calls.length;
  const progressAfterFirst = said.length;
  // The same arrays at the same write counts: the volume shown is the answer, with no GPU call and no progress.
  assert.equal(renderer.buildVolumeGPU(positions, { ...request }), first);
  assert.equal(fake.calls.length, callsAfterFirst);
  assert.equal(said.length, progressAfterFirst);
  // Once the volume shown is another (cleared here), the same request builds again.
  renderer.clearVolume();
  renderer.buildVolumeGPU(positions, { ...request });
  assert.ok(fake.calls.slice(callsAfterFirst).some(([name]) => name === 'drawArraysInstanced'), 'built again');
});
