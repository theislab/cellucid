/**
 * The one sprite every point is drawn at (rendering/point-sprite.js): the
 * perspective size and the cap (`POINT_SPRITE_MAX_PX`, 160, within the GPU's
 * own largest point), and nothing else that depends on the camera's distance.
 *
 * - Every vertex shader that sizes a sprite of a cell draws it at this size,
 *   with no cap of its own: drawn and measured on the GPU in
 *   tests/browser/point-sprite-pixels.spec.mjs.
 * - The GLSL and the JavaScript that picking, the read-cell layer and the
 *   figure export size with are the same function: the GLSL is evaluated
 *   here, transliterated, against the JavaScript.
 * - The cap never exceeds the GPU's `ALIASED_POINT_SIZE_RANGE` (asking for
 *   more is undefined, not clamped), and a figure export raises it by its
 *   raster scale.
 * - A point size counts CSS pixels: a cell is as wide on a 2× screen as on a
 *   1× one, at the cap and below it, and so is a velocity particle (its pass
 *   hands CSS sizes and the ratio; its shader is measured on the GPU in
 *   tests/browser/velocity-pass-pixels.spec.mjs).
 * - No near fade: the module offers no fade to call, and
 *   `tests/browser/point-near-camera-solid.spec.mjs` shows on the GPU that no
 *   shader hides, thins or dithers a cell by its eye depth.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import * as pointSpriteModule from '../assets/js/rendering/point-sprite.js';
import {
  POINT_SPRITE_GLSL,
  POINT_SPRITE_MAX_PX,
  POINT_SPRITE_MIN_PX,
  gpuPointSizeMax,
  pointScaleFor,
  pointSpriteCap,
  pointSpriteSize,
} from '../assets/js/rendering/point-sprite.js';
import { dotSprite, drawnPointRadiusCss } from '../assets/js/rendering/picking.js';
import { createViewportPointDiameter } from '../assets/js/app/ui/modules/figure-export/utils/point-size.js';
import { rasterizePointsWebgl } from '../assets/js/app/ui/modules/figure-export/utils/webgl-point-rasterizer.js';
import { VelocityOverlay } from '../assets/js/rendering/overlays/velocity/velocity-overlay.js';
import { drawUniforms } from './helpers/fake-webgl2.mjs';
import { glslFloatFunction } from './helpers/glsl-scalar.mjs';
import { rasterContexts } from './helpers/raster-in-node.mjs';

/** `pointSpriteSizeOf` of POINT_SPRITE_GLSL, run on the point's size, eyeDepth and the uniforms. */
const glslSpriteSize = glslFloatFunction(POINT_SPRITE_GLSL, 'pointSpriteSizeOf', ['u_pointScale', 'u_sizeAttenuation', 'u_pointSizeMax', 'u_pointPixelRatio']);

test('the shaders and the CPU readers size a sprite exactly alike', () => {
  const glsl = glslSpriteSize;
  const pointScale = pointScaleFor(900, Math.PI / 4);
  let compared = 0;
  for (const pixelRatio of [1, 2]) {
    for (const pointSizeMax of [64, POINT_SPRITE_MAX_PX]) {
      for (const sizeAttenuation of [0, 0.8, 1]) {
        for (const pointSize of [0.2, 2.9, 36]) {
          for (const eyeDepth of [0.05, 0.4, 0.6, 0.9, 1.2, 1.5, 2, 3, 7]) {
            const sprite = { pointSize, pointScale, sizeAttenuation, pointSizeMax, pixelRatio };
            const expected = glsl(pointSize, eyeDepth, pointScale, sizeAttenuation, pointSizeMax, pixelRatio);
            assert.equal(pointSpriteSize(eyeDepth, sprite), expected, JSON.stringify({ eyeDepth, ...sprite }));
            // Picking: half the sprite in CSS pixels, at the pane's ratio.
            assert.equal(drawnPointRadiusCss(eyeDepth, dotSprite({
              pointSize, sizeAttenuation, fov: Math.PI / 4, framebufferHeight: 900,
              devicePixelRatio: pixelRatio, pointSizeMax,
            })), expected / 2 / pixelRatio);
            compared++;
          }
        }
      }
    }
  }
  assert.equal(compared, 324);
});

test('a cell is as wide in CSS pixels on a 2× screen as on a 1× one, at the cap and below it', () => {
  // One pane 450 CSS pixels tall, on a 1× screen and on a 2× one.
  const fov = Math.PI / 4;
  const screens = [1, 2].map(pixelRatio => ({
    pixelRatio,
    pointScale: pointScaleFor(450 * pixelRatio, fov),
    pointSizeMax: pointSpriteCap(1024, pixelRatio),
  }));
  let compared = 0;
  for (const sizeAttenuation of [0, 0.65, 1]) {
    for (const pointSize of [3, 12, 40, 160]) {
      for (const eyeDepth of [0.3, 1, 3, 9]) {
        const [one, two] = screens.map(({ pixelRatio, pointScale, pointSizeMax }) => pointSpriteSize(eyeDepth, {
          pointSize, pointScale, sizeAttenuation, pointSizeMax, pixelRatio,
        }) / pixelRatio);
        assert.equal(two, one, JSON.stringify({ sizeAttenuation, pointSize, eyeDepth }));
        compared++;
      }
    }
  }
  assert.equal(compared, 48);
  // Without perspective scaling a cell is its point size in CSS pixels.
  const [plainOne, plainTwo] = screens.map(screen => pointSpriteSize(2, { ...screen, pointSize: 40, sizeAttenuation: 0 }) / screen.pixelRatio);
  assert.deepEqual([plainOne, plainTwo], [40, 40]);
});

test('a velocity particle\'s pass hands its sizes in CSS pixels and the pane\'s pixel ratio', () => {
  const config = { particleSize: 3, minSize: 0.5, maxSize: 30, intensity: 1, glowAmount: 0, coreSharpness: 1, cometStretch: 0 };
  for (const pixelRatio of [1, 2]) {
    const sizes = {};
    // A context that accepts every call and keeps the scalar uniforms by their names.
    const gl = new Proxy({}, {
      get(_target, key) {
        if (key === 'uniform1f') return (location, value) => { sizes[location] = value; };
        if (typeof key === 'string' && /^[A-Z_0-9]+$/.test(key)) return 1;
        return () => undefined;
      },
    });
    const uniforms = new Proxy({}, { get: (_target, name) => name });
    const pass = Object.assign(Object.create(VelocityOverlay.prototype), { gl, config, _uniformsRender: uniforms });
    pass._passRenderParticles(
      { mvpMatrix: new Float32Array(16), viewMatrix: new Float32Array(16), modelMatrix: new Float32Array(16), cameraPosition: [0, 0, 3], viewportHeight: 480 * pixelRatio, fov: 1, sizeAttenuation: 0.5, devicePixelRatio: pixelRatio, fogDensity: 0, fogNear: 0, fogFar: 10 },
      { maxMagnitude: 1 },
      { trailFramebuffers: [null], width: 640 * pixelRatio, height: 480 * pixelRatio, rasterScale: 1 },
      0,
      { vaos: [null], currentBuffer: 0, activeParticleCount: 1 },
      { visibilityTextureInfo: { plan: { widthShift: 0, rowsPerLayer: 1 }, texture: null } },
      new Float32Array([1, 1, 1, 1]),
    );
    assert.deepEqual(
      [sizes.u_particleSize, sizes.u_minSize, sizes.u_maxSize, sizes.u_pointPixelRatio],
      [3, 0.5, 30, pixelRatio],
      `at ratio ${pixelRatio}`,
    );
  }
});

test('the figure export draws each cell at the sprite the pane draws it', () => {
  const view = Float32Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -3, 1]);
  const identity = Float32Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  for (const pixelRatio of [1, 2]) {
    const pane = {
      viewMatrix: view, modelMatrix: identity, lightDir: [0, 0, 1], viewportHeight: 900, fov: Math.PI / 4,
      sizeAttenuation: 0.8, pointSizeMax: POINT_SPRITE_MAX_PX * pixelRatio, pixelRatio,
    };
    const diameterAt = createViewportPointDiameter(pane);
    const sprite = { pointSize: 5, pointScale: pointScaleFor(900, Math.PI / 4), sizeAttenuation: 0.8, pointSizeMax: POINT_SPRITE_MAX_PX * pixelRatio, pixelRatio };
    for (const z of [2.6, 2, 1.8, 0, -4]) {
      assert.equal(diameterAt(0, 0, z, 5), pointSpriteSize(3 - z, sprite), `z = ${z}, ${pixelRatio}×`);
    }
  }
  const diameterAt = createViewportPointDiameter({
    viewMatrix: view, modelMatrix: identity, lightDir: [0, 0, 1], viewportHeight: 900, fov: Math.PI / 4,
    sizeAttenuation: 0.8, pointSizeMax: POINT_SPRITE_MAX_PX, pixelRatio: 1,
  });
  assert.ok(diameterAt(0, 0, 2.6, 5) > diameterAt(0, 0, 0, 5), 'a cell near the camera is drawn larger');
});

test('the cap is 160 CSS pixels at the canvas\'s pixel ratio, within the GPU\'s largest point, never above it', () => {
  const gl = max => ({
    ALIASED_POINT_SIZE_RANGE: 0x846d,
    getParameter: name => (name === 0x846d ? max : null),
  });
  assert.equal(POINT_SPRITE_MAX_PX, 160);
  assert.equal(pointSpriteCap(1024, 1), 160);
  assert.equal(pointSpriteCap(1024, 2), 320, 'a 2× screen: as wide in CSS pixels');
  assert.equal(pointSpriteCap(160, 2), 160, 'within the GPU\'s largest point');
  assert.equal(pointSpriteCap(64, 1), 64, 'a GPU that draws at most 64 px caps at 64');
  assert.equal(pointSpriteCap(null, 1.5), 240, 'a context that does not say: the cap');
  assert.throws(() => pointSpriteCap(null, 0), TypeError);
  assert.throws(() => pointSpriteCap(0, 1), TypeError, 'the GPU\'s largest point or null, never 0');
  assert.equal(gpuPointSizeMax(gl(Float32Array.of(1, 511))), 511);
  assert.equal(gpuPointSizeMax(gl(Float32Array.of(1, 0))), null);
  // The sprite never exceeds the cap it is given, nor falls below the minimum while drawn.
  const huge = pointSpriteSize(0.01, { pointSize: 100, pointScale: 10, sizeAttenuation: 1, pointSizeMax: 64, pixelRatio: 1 });
  assert.equal(huge, 64);
  const tiny = pointSpriteSize(50, { pointSize: 0.01, pointScale: 1, sizeAttenuation: 1, pointSizeMax: 160, pixelRatio: 1 });
  assert.equal(tiny, POINT_SPRITE_MIN_PX);
});

test('no near fade: the sprite module offers nothing that fades a cell by its distance', () => {
  // The module sizes sprites and nothing else: it exports no near-fade
  // constant, shader function, uniform or fade to call. That no shader fades a
  // cell near the camera is drawn on the GPU in
  // tests/browser/point-near-camera-solid.spec.mjs.
  assert.deepEqual(Object.keys(pointSpriteModule).sort(), [
    'POINT_RIM_GLSL', 'POINT_SPRITE_GLSL', 'POINT_SPRITE_MAX_PX', 'POINT_SPRITE_MIN_PX',
    'gpuPointSizeMax', 'pointScaleFor', 'pointSpriteCap', 'pointSpriteSize', 'requirePointPixelRatio',
  ]);
});

test('the figure export scales the cap with its raster, and every pass that sizes a point sets it and the pane\'s pixel ratio', () => {
  const identity = Float32Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const renderState = {
    antialias: false, bgColor: [1, 1, 1], cameraPosition: [0, 0, 3], fogColor: [0, 0, 0], fogDensity: 0, fogFar: 3.5, fogNear: 2.5,
    fov: 1, lightDir: [0, 0, 1], lightingStrength: 0, modelMatrix: identity, mvpMatrix: identity, pointSize: 4,
    pointSizeMax: POINT_SPRITE_MAX_PX, pixelRatio: 2, projectionMatrix: identity, shaderQuality: 'full', highlightTint: 0, ink: null, sizeAttenuation: 1,
    viewMatrix: identity, viewportHeight: 100, viewportWidth: 100,
  };
  const cells = 6;
  const positions = Float32Array.from({ length: cells * 3 }, (_value, index) => (index % 3 === 2 ? 0 : (index % 5) / 10 - 0.2));
  // The fake GPU draws points up to 1,024 px (`ALIASED_POINT_SIZE_RANGE`).
  for (const [outputPx, cap] of [[50, 80], [100, 160], [200, 320], [1000, 1024]]) {
    const from = rasterContexts.at(-1)?.calls.length ?? 0;
    const [{ raster }] = rasterizePointsWebgl({
      positions,
      dimension: 3,
      colors: new Uint8Array(cells * 4).fill(200),
      highlightArray: Uint8Array.from([255, 0, 0, 255, 0, 0]),
      renderState,
      outputWidthPx: outputPx,
      outputHeightPx: outputPx,
      viewRect01: { x: 0, y: 0, width: 1, height: 1 },
      pointSizePx: 4,
    });
    raster.close();
    const draws = drawUniforms(rasterContexts.at(-1), from);
    const sized = draws.filter(draw => draw.values.has('u_pointSize'));
    assert.ok(sized.length >= 2, `${outputPx} px: the cells and the highlight are drawn`);
    for (const draw of sized) {
      assert.deepEqual(draw.values.get('u_pointSizeMax'), [cap], `${outputPx} px: a pass that sizes a point sets the cap`);
      assert.deepEqual(draw.values.get('u_pointPixelRatio'), [2], `${outputPx} px: and the pane's pixel ratio`);
    }
    // The highlight ring is bounded by the GPU alone.
    const ring = sized.filter(draw => draw.values.has('u_gpuPointSizeMax'));
    assert.equal(ring.length, 1, `${outputPx} px: one highlight pass`);
    assert.deepEqual(ring[0].values.get('u_gpuPointSizeMax'), [1024]);
  }
});
