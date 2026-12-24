/**
 * @module rendering/point-sprite
 *
 * How every cell's sprite is sized, one rule for the point shaders
 * (`POINT_SPRITE_GLSL` in every vertex shader that draws cells, highlight
 * rings and centroids), picking (`rendering/picking.js`) and the figure
 * export (`app/ui/modules/figure-export/utils/point-size.js`, and the export
 * rasterizer, which runs the same shaders): its size and the cap on it; and
 * how much of a pixel its antialiased disc covers (`POINT_RIM_GLSL`, in every
 * fragment shader that draws a cell's disc and in the density ink's deposit).
 *
 * A sprite is `mix(u_pointSize, u_pointSize · pointScale / eyeDepth, a)`
 * pixels (a: the perspective size scaling), clamped to
 * `[POINT_SPRITE_MIN_PX, cap]`, in the pixels drawn into. The point size is
 * counted in CSS pixels: the plain part is drawn at the canvas's pixel ratio
 * (`u_pointPixelRatio`, drawn pixels per CSS pixel) and the perspective part
 * follows the viewport's drawn height (`pointScaleFor`), so a cell is as wide
 * on a 2× screen as on a 1× one. `POINT_SPRITE_MAX_PX` (160 CSS pixels) bounds the sprite of a cell near
 * the camera; counted in CSS pixels, so the largest cells are as wide on a 2× screen as on a 1× one and a
 * session looks the same on every screen. It is the only fixed number; the GPU's own largest point
 * (`ALIASED_POINT_SIZE_RANGE`) bounds it from above wherever that is smaller
 * (`pointSpriteCap`), never more: asking for a larger point than the driver
 * allows is undefined, not clamped. The GPU's largest point is a property of
 * the context: a viewer reads it once per context (`gpuPointSizeMax`), and the
 * cap follows the canvas's pixel ratio with no call to the GPU, so a frame
 * that changes size waits for nothing. Every pass sets the cap it draws with as
 * `u_pointSizeMax`; a figure export raster `s` times the screen sets `s`
 * times the viewer's cap (bounded by its own GPU), so a capped cell fills the
 * same share of the figure as of the screen.
 *
 * Nothing else depends on the camera's distance: a cell near the camera is
 * drawn whole and opaque, and picked, like any other (the browser spec
 * `point-near-camera-solid.spec.mjs` fails if any distance-based fade or
 * shrink returns; 28_decisions_rendering_layers.md).
 */

import { ContractError } from '../utils/errors.js';

/** The smallest sprite drawn, in the pixels drawn into. */
export const POINT_SPRITE_MIN_PX = 0.5;

/**
 * The largest sprite the viewer draws, in CSS pixels, where the GPU allows
 * it (`pointSpriteCap`).
 */
export const POINT_SPRITE_MAX_PX = 160;

/**
 * Pixels per world unit of point size at unit eye depth (`u_pointScale`) for
 * a viewport `viewportHeight` pixels tall and a vertical field of view of
 * `fov` radians.
 *
 * @param {number} viewportHeight
 * @param {number} fov
 * @returns {number}
 */
export function pointScaleFor(viewportHeight, fov) {
  return (viewportHeight / Math.max(2 * Math.tan(fov * 0.5), 1e-6)) * 0.01;
}

/**
 * A pass's pixel ratio (`u_pointPixelRatio`): drawn pixels per CSS pixel, finite
 * and positive.
 *
 * @param {number} pixelRatio
 * @param {string} owner - what names the value in the error
 * @returns {number}
 */
export function requirePointPixelRatio(pixelRatio, owner) {
  if (!(Number.isFinite(pixelRatio) && pixelRatio > 0)) {
    throw new ContractError('point-pixel-ratio', `${owner} must be a positive pixel ratio (drawn pixels per CSS pixel); received ${String(pixelRatio)}.`);
  }
  return pixelRatio;
}

/**
 * The GPU's largest point (`ALIASED_POINT_SIZE_RANGE[1]`), or null when the
 * context does not say.
 *
 * @param {WebGL2RenderingContext} gl
 * @returns {number|null}
 */
export function gpuPointSizeMax(gl) {
  const range = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE);
  const max = Array.isArray(range) || ArrayBuffer.isView(range) ? Number(range[1]) : Number.NaN;
  return Number.isFinite(max) && max > 0 ? max : null;
}

/**
 * The cap a viewer on this GPU draws sprites with, in the pixels drawn into:
 * `maxCssPx` CSS pixels (a cell's `POINT_SPRITE_MAX_PX` unless told) at
 * `pixelRatio` drawn pixels per CSS pixel, or the GPU's largest point where
 * that is smaller.
 *
 * @param {number|null} gpuMax - the GPU's largest point (`gpuPointSizeMax`,
 *   read once per context), or null when the context does not say
 * @param {number} pixelRatio - drawn pixels per CSS pixel (the canvas's
 *   backing store over its CSS size)
 * @param {number} [maxCssPx] - the widest sprite, in CSS pixels
 * @returns {number}
 */
export function pointSpriteCap(gpuMax, pixelRatio, maxCssPx = POINT_SPRITE_MAX_PX) {
  requirePointPixelRatio(pixelRatio, 'The point sprite cap\'s pixel ratio');
  if (!(gpuMax === null || (Number.isFinite(gpuMax) && gpuMax > 0))) {
    throw new ContractError('point-gpu-max', `The point sprite cap needs the GPU's largest point or null; received ${String(gpuMax)}.`);
  }
  const cap = maxCssPx * pixelRatio;
  return gpuMax === null ? cap : Math.min(cap, gpuMax);
}

/**
 * The diameter, in the pixels drawn into, the shaders draw a point at
 * (`pointSpriteSize` in `POINT_SPRITE_GLSL`).
 *
 * @param {number} eyeDepth - Distance in front of the camera (clip w)
 * @param {{pointSize: number, pointScale: number, sizeAttenuation: number, pointSizeMax: number, pixelRatio: number}} sprite -
 *   the uniforms: `pointSize` in CSS pixels, `pointScale` pixels per world
 *   unit of point size at unit depth (`writePointShaderFrame`), `pixelRatio`
 *   drawn pixels per CSS pixel
 * @returns {number}
 */
export function pointSpriteSize(eyeDepth, { pointSize, pointScale, sizeAttenuation, pointSizeMax, pixelRatio }) {
  const perspective = (pointSize * pointScale) / Math.max(eyeDepth, 0.001);
  // GLSL's mix(a, b, t) = a (1 - t) + b t, written as GLSL defines it.
  const mixed = pointSize * pixelRatio * (1 - sizeAttenuation) + perspective * sizeAttenuation;
  return Math.min(Math.max(mixed, POINT_SPRITE_MIN_PX), pointSizeMax);
}

/**
 * GLSL for every vertex shader that sizes a point sprite. Declares
 * `u_pointSize`, `u_pointPixelRatio`, `u_pointSizeMax`, `u_sizeAttenuation` and
 * `u_pointScale`; every pass sets each (an unset `u_pointPixelRatio` is 0 and
 * draws the plain part at nothing);
 * splice it at global scope, after the precision statement.
 * `pointSpriteSize(eyeDepth)` is the sprite's diameter, and
 * `pointSpriteSizeOf(pointSize, eyeDepth)` that of a point of another size.
 */
export const POINT_SPRITE_GLSL = `
// Point sprite sizing, shared by every point shader (rendering/point-sprite.js).
// The point size: CSS pixels (times a figure export's raster scale).
uniform float u_pointSize;
// Drawn pixels per CSS pixel: the plain part of the sprite is
// u_pointSize CSS pixels; the perspective part follows the drawn viewport.
uniform float u_pointPixelRatio;
// The largest sprite this pass draws, in the pixels it draws into: the
// viewer's cap (rendering/point-sprite.js, bounded by the GPU), times a
// figure export's raster scale.
uniform float u_pointSizeMax;
uniform float u_sizeAttenuation;
// Pixels per world unit of point size at unit eye depth:
// viewportHeight / (2 tan(fov / 2)) * 0.01.
uniform float u_pointScale;

float pointSpriteSizeOf(float pointSize, float eyeDepth) {
  float perspectiveSize = (pointSize * u_pointScale) / max(eyeDepth, 0.001);
  return clamp(mix(pointSize * u_pointPixelRatio, perspectiveSize, u_sizeAttenuation), ${POINT_SPRITE_MIN_PX.toFixed(1)}, u_pointSizeMax);
}

float pointSpriteSize(float eyeDepth) {
  return pointSpriteSizeOf(u_pointSize, eyeDepth);
}
`;

/**
 * GLSL for every fragment shader that draws a cell as an antialiased disc
 * (the point looks drawn without depth, sculpted, and the density ink's
 * deposit, `rendering/ink/ink-shaders.js`). Splice it at global scope.
 *
 * `discCoverage(r2, radiusPx)` is the share of the pixel at squared sprite
 * radius `r2` (0 at the centre, 1 at the rim) the disc covers: 1 inside,
 * falling across one pixel centred on the edge, 0 beyond. MSAA cannot smooth
 * this edge itself, because a fragment shader usually runs once per pixel and
 * a discard (or a zero alpha) removes every sample of it, so a hard-edged disc
 * is a jagged staircase on a DPR-1 screen, antialiasing on or off.
 * `spriteCoordAtPixelCentre(radiusPx)` is the sprite coordinate (-1 to 1) at
 * the pixel's centre, which `r2` is taken from: a GPU that shades each sample
 * of a multisampled pixel at its own place (the macOS runners' Firefox)
 * would otherwise ramp the edge at every sample and the resolve would smooth
 * it a second time (28_decisions_rendering_layers.md).
 * `(1 - r^2) / 2` is the distance from the edge in sprite units to first
 * order, exact at the rim where it matters. The ramp is one pixel wide from a
 * radius of four pixels up and narrows below that (`rimSharpness`): a disc of
 * a few pixels has no edge to smooth, and softening it would only fade the
 * smallest points of a dense embedding. The radius comes from the vertex
 * shader rather than from screen-space derivatives, which are undefined along
 * a sprite's edge, where a 2x2 quad straddles pixels the point does not cover.
 */
export const POINT_RIM_GLSL = `
// Pixels per unit of (1 - r^2) / 2 across the disc rim: one pixel wide from a
// radius of four pixels, narrower below so the smallest points stay crisp
// (rendering/point-sprite.js).
float rimSharpness(float radiusPx) {
  return 0.5 * max(radiusPx, 8.0 - radiusPx);
}

// The share of the pixel at squared sprite radius r2 the disc covers.
float discCoverage(float r2, float radiusPx) {
  return clamp((1.0 - r2) * rimSharpness(radiusPx) + 0.5, 0.0, 1.0);
}

// The sprite coordinate (-1 to 1, y down as gl_PointCoord's) at the centre of
// the pixel, wherever in it the GPU shades: gl_PointCoord and gl_FragCoord are
// read at the same place, and the sprite spans 2 * radiusPx pixels.
vec2 spriteCoordAtPixelCentre(float radiusPx) {
  vec2 toCentre = floor(gl_FragCoord.xy) + 0.5 - gl_FragCoord.xy;
  return gl_PointCoord * 2.0 - 1.0 + vec2(toCentre.x, -toCentre.y) / radiusPx;
}
`;
