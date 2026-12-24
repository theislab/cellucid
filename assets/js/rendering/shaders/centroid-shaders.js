// centroid-shaders.js - Simple centroid point rendering shaders
// Used for small number of centroid points (WebGL2)
// Uses RGBA uint8 normalized colors (same as main points)

import { FULL_LIGHTING } from './high-perf-shaders.js';
import { POINT_RIM_GLSL, POINT_SPRITE_GLSL } from '../point-sprite.js';
import { PLOT_INK, isLightBackground } from '../plot-ink.js';
import { rgb01OfHex } from '../../utils/hex-color.js';

/** The width of a flat centroid's outline, inside its disc, as a share of its radius. */
export const CENTROID_OUTLINE_SHARE = 0.12;

const OUTLINE_ON_LIGHT = Object.freeze(/** @type {[number, number, number]} */ (rgb01OfHex(PLOT_INK.onLight)));
const OUTLINE_ON_DARK = Object.freeze(/** @type {[number, number, number]} */ (rgb01OfHex(PLOT_INK.onDark)));

/**
 * The outline of a flat centroid over a background: the ink its name is
 * written in there (`plotInkFor`), so a disc of its category's color stands
 * out from that category's cells.
 *
 * @param {ArrayLike<number>} background - RGB, 0 to 1
 * @returns {readonly [number, number, number]}
 */
export function centroidOutlineColorFor(background) {
  return isLightBackground(background) ? OUTLINE_ON_LIGHT : OUTLINE_ON_DARK;
}

export const CENTROID_VS = `#version 300 es
precision highp float;

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec4 a_color; // RGBA packed as uint8, auto-normalized by WebGL

uniform mat4 u_mvpMatrix;
uniform mat4 u_viewMatrix;
uniform mat4 u_modelMatrix;
${POINT_SPRITE_GLSL}
flat out vec3 v_color;
flat out float v_alpha;
flat out float v_radiusPx;

void main() {
  gl_Position = u_mvpMatrix * vec4(a_position, 1.0);

  // Eye-space depth for the sprite's size (as HP_VS_FULL)
  vec4 worldPos = u_modelMatrix * vec4(a_position, 1.0);
  vec4 eyePos = u_viewMatrix * worldPos;
  float eyeDepth = -eyePos.z;

  // The sprite of every point shader (rendering/point-sprite.js), with its cap.
  gl_PointSize = pointSpriteSize(eyeDepth);
  v_radiusPx = 0.5 * gl_PointSize;

  // Reject hidden centroids before rasterisation — see HP_VS_FULL. Zeroing the
  // size alone does not hide one: the driver clamps it back to a pixel.
  //
  // This branch is live. A category filtered down to no visible cells arrives
  // with alpha 0 (app/state/managers/field/summary.js), and the centroid pass
  // draws on the renderer's depthMask(true) (centroid-points.js), so
  // without this rejection the only thing keeping a hidden centroid from
  // writing depth over a visible point is the discard in CENTROID_FS below.
  if (a_color.a < 0.01) {
    gl_PointSize = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }

  v_color = a_color.rgb;
  v_alpha = a_color.a;
}
`;

/**
 * A centroid is lit as its pane's cells are (`u_lightingStrength`): a lit
 * sphere among lit cells, a disc of its color inside an outline among flat
 * ones, where a shaded half would be a color the legend does not have.
 */
export const CENTROID_FS = `#version 300 es
precision highp float;

flat in vec3 v_color;
flat in float v_alpha;
flat in float v_radiusPx;

uniform float u_lightingStrength;
uniform vec3 u_outlineColor; // centroidOutlineColorFor() the pane's background

out vec4 fragColor;
${POINT_RIM_GLSL}
void main() {
  vec2 coord = spriteCoordAtPixelCentre(v_radiusPx);
  float r2 = dot(coord, coord);
  float coverage = discCoverage(r2, v_radiusPx);
  if (v_alpha < 0.01 || coverage <= 0.0) discard;

  // Simple sphere shading
  vec3 normal = vec3(coord.x, -coord.y, sqrt(max(1.0 - r2, 0.0)));
  vec3 lightDir = normalize(vec3(0.5, 0.7, 0.5));
  float NdotL = max(dot(normal, lightDir), 0.0);
  float lighting = ${FULL_LIGHTING.ambient.toFixed(2)} + ${FULL_LIGHTING.diffuse.toFixed(2)} * NdotL;

  const float FILLED = ${(1 - CENTROID_OUTLINE_SHARE).toFixed(2)};
  float filled = discCoverage(r2 / (FILLED * FILLED), v_radiusPx * FILLED);
  vec3 flatColor = mix(u_outlineColor, v_color, filled);

  fragColor = vec4(mix(flatColor, v_color * lighting, u_lightingStrength), v_alpha * coverage);
}
`;
