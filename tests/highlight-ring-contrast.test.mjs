/**
 * A highlight reads against any coloring.
 *
 * A highlighted cell is a dot and a ring; with both in the highlight's cyan
 * (the flat ring 0.75 of it, the torus lit cyan), a larger cyan point changes
 * nothing among cells of a close color (Garcia's germ cells, sky blue #4CAFEE,
 * when colored by LVL1), though the same highlight shows when colored by a
 * gene. The ring cannot know the colors of the cells around it, so the rule is
 * a pair that reads against every color: the dot in `HIGHLIGHT_COLOR` inside a
 * ring of `highlightRingColorFor` it (black around the light cyan), on screen
 * and in every figure format.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  HIGHLIGHT_COLOR,
  HIGHLIGHT_RING_COLOR,
  HIGHLIGHT_RING_INNER_GAP,
  HIGHLIGHT_RING_RATIO,
  HIGHLIGHT_STYLES_BY_QUALITY,
  HP_FS_HIGHLIGHT,
  highlightRingColorFor,
  highlightRingOpacityAt,
  highlightRingRadii,
} from '../assets/js/rendering/shaders/high-perf-shaders.js';
import { MIN_DISTINCT_COLOR_DISTANCE } from '../assets/js/data/distinct-colors.js';
import { colorDistance } from './helpers/color-distance.mjs';
import { getCategoryColor, getCategoryColorSeedCount } from '../assets/js/data/palettes.js';
import { HIGHLIGHT_RGB } from '../assets/js/app/ui/modules/figure-export/utils/highlight-legend.js';
import { writeSvgPointMarkup } from '../assets/js/app/ui/modules/figure-export/renderers/svg-point-markup.js';
import { POINT_SPRITE_MAX_PX } from '../assets/js/rendering/point-sprite.js';
import { createFogEvaluator } from '../assets/js/app/ui/modules/figure-export/utils/fog.js';
import { fogOpacityAt } from '../assets/js/rendering/shaders/fog-shaders.js';
import { rasterizePointsWebgl } from '../assets/js/app/ui/modules/figure-export/utils/webgl-point-rasterizer.js';
import { drawUniforms } from './helpers/fake-webgl2.mjs';
import { glslFloatDeclaration } from './helpers/glsl-scalar.mjs';
import { rasterContexts } from './helpers/raster-in-node.mjs';
import { viewerInNode } from './helpers/viewer-in-node.mjs';

/** Every color a cell or a background can have, on a 1/16 grid of the RGB cube. */
const RGB_GRID = (() => {
  const steps = 16;
  const colors = [];
  for (let r = 0; r <= steps; r++) {
    for (let g = 0; g <= steps; g++) {
      for (let b = 0; b <= steps; b++) colors.push([r / steps, g / steps, b / steps]);
    }
  }
  return colors;
})();

/** How far `color` is from the farther of the highlight's two colors (OKLab). */
function contrastWithHighlight(color, dot, ring) {
  return Math.max(colorDistance(color, dot), colorDistance(color, ring));
}

/**
 * The threshold: any color stays this far (OKLab) from the dot or the ring,
 * five times `MIN_DISTINCT_COLOR_DISTANCE` (two colors closer read as one).
 */
const MIN_HIGHLIGHT_CONTRAST = 5 * MIN_DISTINCT_COLOR_DISTANCE;

test('every color, a category, a colormap or a background, is far from the dot or its ring', () => {
  assert.deepEqual(HIGHLIGHT_RING_COLOR, [0, 0, 0], 'a light dot is ringed in black');
  let worst = Infinity;
  for (const color of RGB_GRID) {
    worst = Math.min(worst, contrastWithHighlight(color, HIGHLIGHT_COLOR, HIGHLIGHT_RING_COLOR));
  }
  assert.ok(worst >= MIN_HIGHLIGHT_CONTRAST, `worst contrast ${worst.toFixed(3)}`);
  // The finding's colors: Garcia's germ cells (sky blue) and the cyan itself.
  for (const color of [[0.298, 0.686, 0.933], HIGHLIGHT_COLOR]) {
    assert.ok(contrastWithHighlight(color, HIGHLIGHT_COLOR, HIGHLIGHT_RING_COLOR) >= MIN_HIGHLIGHT_CONTRAST);
  }
  for (let index = 0; index < getCategoryColorSeedCount() + 40; index++) {
    const color = getCategoryColor(index);
    assert.ok(
      contrastWithHighlight(color, HIGHLIGHT_COLOR, HIGHLIGHT_RING_COLOR) >= MIN_HIGHLIGHT_CONTRAST,
      `category color ${index}`
    );
  }
  // The ring the shader drew before (0.75 of the cyan): the sky blue sat
  // between the two, as near the dot as two colors that read as one.
  const before = HIGHLIGHT_COLOR.map(channel => channel * 0.75);
  assert.ok(contrastWithHighlight([0.298, 0.686, 0.933], HIGHLIGHT_COLOR, before) < 2 * MIN_DISTINCT_COLOR_DISTANCE);
});

test('the ring follows the dot: black around a light dot, white around a dark one', () => {
  assert.deepEqual(highlightRingColorFor([1, 1, 1]), [0, 0, 0]);
  assert.deepEqual(highlightRingColorFor([1, 1, 0]), [0, 0, 0]);
  assert.deepEqual(highlightRingColorFor([0, 0, 0]), [1, 1, 1]);
  assert.deepEqual(highlightRingColorFor([0, 0, 0.6]), [1, 1, 1]);
  assert.equal(highlightRingColorFor(HIGHLIGHT_COLOR), HIGHLIGHT_RING_COLOR);
  // Whatever the dot, its ring is far from it.
  const steps = 4;
  for (let r = 0; r <= steps; r++) {
    for (let g = 0; g <= steps; g++) {
      for (let b = 0; b <= steps; b++) {
        const dot = [r / steps, g / steps, b / steps];
        const ring = highlightRingColorFor(dot);
        assert.ok(colorDistance(dot, ring) >= 0.45, `dot ${dot}`);
      }
    }
  }
});

test('every shader quality draws one ring geometry, the vector figure\'s, inside its sprite', () => {
  // The colors each quality's style draws its dot and ring in are read back
  // from the GPU in tests/browser/point-sprite-pixels.spec.mjs.
  // One ring geometry: the shader's constants are the vector figure's.
  assert.equal(glslFloatDeclaration(HP_FS_HIGHLIGHT, 'INNER_GAP', {}), HIGHLIGHT_RING_INNER_GAP);
  assert.equal(glslFloatDeclaration(HP_FS_HIGHLIGHT, 'RING_RATIO', {}), HIGHLIGHT_RING_RATIO);
  for (const [quality, style] of Object.entries(HIGHLIGHT_STYLES_BY_QUALITY)) {
    const { inner, outer } = highlightRingRadii(style);
    assert.ok(inner > 1 && outer > inner, quality);
    assert.ok(outer <= 0.95 * style.scale + 1e-12, `${quality}: within its sprite`);
  }
});

test('the screen and the figure raster draw the same dot and ring colors', async t => {
  // On screen: the real viewer's highlight pass (`helpers/viewer-in-node.mjs`).
  const harness = await viewerInNode(t);
  harness.publishCells(300, 3);
  harness.viewer.start();
  harness.frame();
  harness.highlightEvery(5);
  const from = harness.context.calls.length;
  harness.frame();
  const screen = drawUniforms(harness.context, from).filter(draw => draw.values.has('u_highlightRingColor'));
  assert.ok(screen.length >= 1, 'the screen draws the highlight');

  // In a figure: the export's raster pass (`helpers/raster-in-node.mjs`).
  const identity = Float32Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const rasterFrom = rasterContexts.at(-1)?.calls.length ?? 0;
  rasterizePointsWebgl({
    positions: Float32Array.from([0, 0, 0, 0.2, 0.1, 0]),
    dimension: 3,
    colors: new Uint8Array(8).fill(200),
    highlightArray: Uint8Array.from([255, 0]),
    renderState: {
      antialias: false, bgColor: [1, 1, 1], cameraPosition: [0, 0, 3], fogColor: [0, 0, 0], fogDensity: 0, fogFar: 3.5, fogNear: 2.5,
      fov: 1, lightDir: [0, 0, 1], lightingStrength: 0, modelMatrix: identity, mvpMatrix: identity, pointSize: 4,
      pointSizeMax: POINT_SPRITE_MAX_PX, pixelRatio: 1, projectionMatrix: identity, shaderQuality: 'full', highlightTint: 0, ink: null, sizeAttenuation: 1,
      viewMatrix: identity, viewportHeight: 64, viewportWidth: 64, coveredLeft: 0,
    },
    outputWidthPx: 64,
    outputHeightPx: 64,
    viewRect01: { x: 0, y: 0, width: 1, height: 1 },
    pointSizePx: 4,
  })[0].raster.close();
  const raster = drawUniforms(rasterContexts.at(-1), rasterFrom).filter(draw => draw.values.has('u_highlightRingColor'));
  assert.equal(raster.length, 1, 'the figure draws the highlight');

  // As the GPU holds a uniform: float32, whether it was set from numbers or an array.
  const f32 = color => Array.from(Float32Array.from(color));
  for (const draw of [...screen, ...raster]) {
    assert.deepEqual(f32(draw.values.get('u_highlightColor')), f32(HIGHLIGHT_COLOR), 'the dot in the highlight color');
    assert.deepEqual(f32(draw.values.get('u_highlightRingColor')), f32(highlightRingColorFor(HIGHLIGHT_COLOR)), 'the ring in the ring color');
  }
  assert.deepEqual(f32(highlightRingColorFor(HIGHLIGHT_COLOR)), f32(HIGHLIGHT_RING_COLOR));
});

test('a vector figure draws a highlighted cell as the screen does: the dot inside a black ring', async () => {
  const identity = Float32Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const renderState = {
    viewportWidth: 400,
    coveredLeft: 0,
    viewportHeight: 400,
    fov: Math.PI / 4,
    projectionMatrix: identity,
    viewMatrix: identity,
    modelMatrix: identity,
    mvpMatrix: identity,
    lightDir: Float32Array.from([0, 0, 1]),
    sizeAttenuation: 0,
    pointSize: 8,
    pointSizeMax: POINT_SPRITE_MAX_PX,
    pixelRatio: 1,
    shaderQuality: 'light',
    fogDensity: 0,
    fogNear: 0,
    fogFar: 1,
    fogColor: Float32Array.from([1, 1, 1]),
  };
  // Two sky-blue cells (Garcia's germ cells), the second highlighted.
  const sky = [76, 175, 238, 255];
  for (const strategy of ['full-vector', 'optimized-vector']) {
    const markup = await writeSvgPointMarkup({
      strategy,
      positions: Float32Array.from([-0.5, 0, 0.5, 0]),
      dimension: 2,
      colors: Uint8Array.from([...sky, ...sky]),
      transparency: null,
      lodMembership: null,
      drawOrder: null,
      renderState,
      fogRenderState: renderState,
      highlightArray: Uint8Array.from([0, 255]),
      emphasizeSelection: false,
      selectionMutedOpacity: 0.15,
      plotRect: { x: 0, y: 0, width: 400, height: 400 },
      crop: null,
      pointDiameterViewportPx: 8,
      sortByDepth: false,
      targetCount: 2,
      seed: 1,
    }).cells.text();
    const circles = [...markup.matchAll(/<circle [^>]*\/>/g)].map(match => match[0]);
    assert.equal(circles.length, 4, `${strategy}: two cells, the highlighted one's dot and ring`);
    const radius = 4;
    const { inner, outer } = highlightRingRadii(HIGHLIGHT_STYLES_BY_QUALITY.light);
    const dot = circles.find(circle => circle.includes(`fill="rgb(${HIGHLIGHT_RGB.join(',')})"`));
    assert.ok(dot, `${strategy}: the dot in the highlight color`);
    assert.match(dot, new RegExp(` r="${(radius * inner).toFixed(2)}"`));
    const ring = circles.find(circle => circle.includes('fill="none"'));
    assert.match(ring, /stroke="rgb\(0,0,0\)"/, `${strategy}: the ring in black`);
    assert.match(ring, new RegExp(` r="${(radius * (inner + outer) / 2).toFixed(2)}"`));
    assert.match(ring, new RegExp(` stroke-width="${(radius * (outer - inner)).toFixed(2)}"`));
    assert.match(ring, / stroke-opacity="0\.950"/);
    // The cell's own circle comes first, the highlight over it.
    assert.ok(markup.indexOf(dot) > markup.indexOf('fill="rgb(76,175,238)"'));
  }

  // A cell too small for a ring around its dot is the dot alone, as on the
  // screen: among cells a pixel or two wide the rings would cover every dot.
  assert.deepEqual([1, 2, 3, 4, 40].map(highlightRingOpacityAt), [0, 0, 0.5, 1, 1]);
  for (const [diameter, pixelRatio, plotPixels, ring] of [[2, 1, 400, null], [2, 1, 1600, null], [3, 1, 1600, '0.475'], [3, 2, 400, '0.475'], [4, 2, 100, '0.950']]) {
    const markup = await writeSvgPointMarkup({
      strategy: 'full-vector',
      positions: Float32Array.from([0.5, 0]),
      dimension: 2,
      colors: Uint8Array.from(sky),
      transparency: null,
      lodMembership: null,
      drawOrder: null,
      renderState: { ...renderState, pixelRatio },
      fogRenderState: renderState,
      highlightArray: Uint8Array.from([255]),
      emphasizeSelection: false,
      selectionMutedOpacity: 0.15,
      plotRect: { x: 0, y: 0, width: plotPixels, height: plotPixels },
      crop: null,
      pointDiameterViewportPx: diameter,
      sortByDepth: false,
    }).cells.text();
    const what = `${diameter} CSS pixels at ${pixelRatio} in a plot of ${plotPixels}`;
    assert.ok(markup.includes(`fill="rgb(${HIGHLIGHT_RGB.join(',')})"`), `${what}: the dot`);
    assert.equal(markup.match(/ stroke-opacity="([\d.]+)"/)?.[1] ?? null, ring, `${what}: its ring`);
  }

  // Fog thins the dot and the ring, in every quality, as HP_FS_HIGHLIGHT's
  // v_fogOpacity does (the vector rings are fogged too).
  const fogged = { ...renderState, shaderQuality: 'full', fogDensity: 1 };
  const markup = await writeSvgPointMarkup({
    strategy: 'full-vector',
    positions: Float32Array.from([0.5, 0]),
    dimension: 2,
    colors: Uint8Array.from(sky),
    transparency: null,
    lodMembership: null,
    drawOrder: null,
    renderState: fogged,
    fogRenderState: fogged,
    highlightArray: Uint8Array.from([255]),
    emphasizeSelection: false,
    selectionMutedOpacity: 0.15,
    plotRect: { x: 0, y: 0, width: 400, height: 400 },
    crop: null,
    pointDiameterViewportPx: 8,
    sortByDepth: false,
  }).cells.text();
  const transmittance = createFogEvaluator(fogged).transmittanceAt(0.5, 0, 0);
  assert.ok(transmittance < 1);
  const opacity = fogOpacityAt(transmittance);
  assert.match(markup, new RegExp(`fill="rgb\\(${HIGHLIGHT_RGB.join(',')}\\)" fill-opacity="${opacity.toFixed(3)}"`));
  assert.match(markup, new RegExp(`stroke-opacity="${(0.95 * opacity).toFixed(3)}"`));
});
