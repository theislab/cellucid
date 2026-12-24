/**
 * The programs of the density ink: the cells' ink summed into float targets,
 * the view's typical density taken from those sums, and the ink resolved
 * over the frame (`ink-pass.js` runs them; the renderer and the figure
 * export's rasterizer draw the points with `INK_VS` / `INK_FS`).
 *
 * **Accumulation** (`INK_VS`, `INK_FS`, additive ONE, ONE blending into two
 * targets at once): every drawn cell deposits `w` over its sprite, where `w`
 * is the pass's weight (`u_inkWeight`: the cells a drawn point stands for
 * over its sprite's area multiplier), times fog's opacity; a hidden
 * (filtered) cell adds nothing.
 *   - target 0 (RGBA32F): `(Σ w·sample, Σ w)` of the coloured cells, the
 *     sample by the mix (`INK_MIXES`): the cell's colour in linear light, or
 *     its position on the colour map (`(t, 0, 0)`);
 *   - target 1 (RG32F): `(Σ w)` of the cells beneath (no value) and of the
 *     cells not read, each its own layer.
 *
 * **Typical density** (`INK_BLOCK_FS`, then a sum reduction to one texel,
 * `rendering/density/reduce.js`): the pane in blocks of `INK_BLOCK_CSS_PX` ×
 * `INK_BLOCK_CSS_PX` CSS pixels, each written as `(S, S · ln(S / n))` for its total
 * density `S` over its `n` texels in the pane; summed over the pane, `W_typ =
 * exp(Σ S ln(S/n) / Σ S)`, the density of the block the typical cell lies in
 * (a geometric mean weighted by the cells). Taken over blocks, it moves
 * little with the level of detail drawn, whose coarser levels make the
 * per-pixel field lumpier (measured: 28_decisions_rendering_layers.md).
 *
 * **Resolve** (`INK_RESOLVE_FS`, premultiplied, ONE, ONE_MINUS_SRC_ALPHA over
 * the frame): `k = strength · −ln(1 − TYPICAL_INK) / W_typ`, so the typical
 * cell's pixel inks `TYPICAL_INK` at strength 1 at any zoom, size and
 * dataset; each layer inks `1 − exp(−k W)`, composited bottom up: the cells
 * not read, the cells beneath, the coloured cells in the colour of their
 * weighted mean sample: the mean colour, or the colour map at the mean
 * position.
 *
 * @module rendering/ink/ink-shaders
 */

import { FOG_GLSL } from '../shaders/fog-shaders.js';
import { LINEAR_TEXEL_GLSL } from '../linear-texture.js';
import { UNPLACED_GLSL } from '../unplaced-positions.js';
import { POINT_RIM_GLSL, POINT_SPRITE_GLSL, requirePointPixelRatio } from '../point-sprite.js';
import { CELL_LAYER_GLSL } from '../density/layer-glsl.js';

/**
 * The ink the typical cell's pixel reaches at strength 1: the middle of what
 * reads well on light and dark backgrounds (measured:
 * 28_decisions_rendering_layers.md).
 */
export const TYPICAL_INK = 0.85;

/**
 * CSS pixels per side of the blocks the typical density is taken over. A
 * block of a fixed number of drawn pixels would cover less of the picture on
 * a 2× screen, or in a figure drawn larger, and ink the same view paler there.
 */
export const INK_BLOCK_CSS_PX = 8;

/**
 * Texels per side of a block, at `pixelRatio` drawn pixels per CSS pixel.
 *
 * @param {number} pixelRatio
 * @returns {number}
 */
export function inkBlockTexels(pixelRatio) {
  return Math.max(1, Math.round(INK_BLOCK_CSS_PX * requirePointPixelRatio(pixelRatio, 'The density ink\'s pixel ratio')));
}

/**
 * How the coloured cells' ink colour is made, by name, and its code in the
 * shaders' `u_inkMix`:
 *
 * - `colors`: the weighted mean of the cells' colours, in linear light, so
 *   two groups that overlap meet at their perceptual middle (display values
 *   would darken the border between them). Every categorical field, and no
 *   field, mixes so.
 * - `values`: the weighted mean of the cells' positions on the colour map
 *   (0..1, read per cell from `u_valueTex`), shown in the map's colour there,
 *   so the ink of a continuous field is a colour the legend has. A
 *   continuous field mixes so unless the person chooses `colors`.
 *
 * The accumulation (`u_inkMix` on the caller's point program) and the resolve
 * (`InkPass.end`'s `mix`) are given the same mix for one draw.
 */
export const INK_MIXES = Object.freeze({ colors: 0, values: 1 });

/** A float written so GLSL reads it as one (`1` would be an int). */
const glslFloat = value => (Number.isInteger(value) ? value.toFixed(1) : String(value));

/**
 * The mix of colours (`INK_MIXES.colors`): a cell's display colour to the
 * linear light it adds (`linearOf`), and the mean back to a display colour
 * (`displayOf`).
 */
const LINEAR_LIGHT_GLSL = `
const int INK_MIX_COLORS = ${INK_MIXES.colors};
const int INK_MIX_VALUES = ${INK_MIXES.values};

vec3 linearOf(vec3 displayRgb) {
  return mix(displayRgb / 12.92, pow((displayRgb + 0.055) / 1.055, vec3(2.4)), step(0.04045, displayRgb));
}

vec3 displayOf(vec3 linearRgb) {
  vec3 c = clamp(linearRgb, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
`;

/**
 * The accumulation's vertex stage. Its inputs, uniforms and passes are the
 * point programs' (`HP_VS_LIGHT`, `rendering/shaders/high-perf-shaders.js`),
 * so a caller draws it exactly as it draws a point look, at the sprite size
 * every look draws (`rendering/point-sprite.js`); it adds `u_inkWeight`.
 */
export const INK_VS = `#version 300 es
precision highp float;

layout(location = 0) in vec3 a_position;
layout(location = 1) in vec4 a_color; // RGBA8; the alpha byte names the layer

uniform mat4 u_modelViewMatrix;
uniform mat4 u_projectionMatrix;
${POINT_SPRITE_GLSL}
${FOG_GLSL}
// Alpha in source order, one R8 texel a point (rendering/linear-texture.js),
// and the store order's slot map, as the point programs read them.
uniform lowp sampler2DArray u_alphaTex;
uniform ivec2 u_alphaLayout;
uniform bool u_useAlphaTex;
uniform highp usampler2DArray u_lodIndexTex;
uniform ivec2 u_lodIndexLayout;
uniform int u_orderedSlots;
uniform int u_slotBase;
// Which layer this pass draws, as the point programs: 0 every one; 1 the
// cells beneath; 2 the coloured cells; 3 the cells not read.
uniform int u_drawPass;
// The ink one drawn point of this pass deposits per pixel it covers: the
// cells it stands for over its sprite's area multiplier.
uniform float u_inkWeight;
// What a coloured cell adds to the colour sum (INK_MIXES): its colour, or
// its position on the colour map, one R32F texel a cell in source order (a
// linear texture, as the alpha), read only for that mix.
uniform int u_inkMix;
uniform highp sampler2DArray u_valueTex;
uniform ivec2 u_valueLayout;
${LINEAR_TEXEL_GLSL}
${UNPLACED_GLSL}
${CELL_LAYER_GLSL}
${LINEAR_LIGHT_GLSL}

flat out vec3 v_sample;
flat out float v_deposit;
// 0 a coloured cell, 1 beneath, 2 not read.
flat out float v_layer;
// The sprite's radius in pixels; 0 for a sprite drawn as one whole pixel.
flat out float v_radiusPx;

void main() {
  vec4 eyePos = u_modelViewMatrix * vec4(a_position, 1.0);
  gl_Position = u_projectionMatrix * eyePos;
  float eyeDepth = -eyePos.z;

  // Whether the cell is shown (its transparency, 0 or 1); without the
  // texture every cell is. Its color's alpha byte is its layer, never its
  // visibility (rendering/alpha-visibility.js).
  float visible = 1.0;
  bool byValue = u_inkMix == INK_MIX_VALUES;
  int origIdx = 0;
  if (u_useAlphaTex || byValue) {
    int slot = u_slotBase + gl_VertexID;
    origIdx = slot < u_orderedSlots
      ? int(texelFetch(u_lodIndexTex, linearTexel(slot, u_lodIndexLayout), 0).r)
      : slot;
  }
  if (u_useAlphaTex) visible = texelFetch(u_alphaTex, linearTexel(origIdx, u_alphaLayout), 0).r;

  float size = pointSpriteSize(eyeDepth);
  // A disc under one pixel's area is drawn as the one pixel its centre falls
  // in, carrying its true area: the rasterizer gives no sprite less than a
  // pixel, so without this a level of detail whose sprites shrink below a
  // pixel would deposit more than its cells stand for.
  float area = 0.25 * 3.14159265 * size * size;
  bool whole = area < 1.0;
  gl_PointSize = whole ? 1.0 : size;

  int layer = cellLayerOf(a_color);
  bool coloured = layer != BENEATH_LAYER && layer != UNREAD_LAYER;
  if (visible < 0.01 || isUnplacedPosition(a_position)
    || (u_drawPass == 1 && layer != BENEATH_LAYER) || (u_drawPass == 2 && !coloured)
    || (u_drawPass == 3 && layer != UNREAD_LAYER)) {
    gl_PointSize = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }

  v_deposit = u_inkWeight * fogOpacity(fogTransmittance(length(eyePos.xyz))) * (whole ? area : 1.0);
  v_layer = coloured ? 0.0 : (layer == BENEATH_LAYER ? 1.0 : 2.0);
  v_sample = byValue
    ? vec3(clamp(texelFetch(u_valueTex, linearTexel(origIdx, u_valueLayout), 0).r, 0.0, 1.0), 0.0, 0.0)
    : linearOf(a_color.rgb);
  v_radiusPx = whole ? 0.0 : 0.5 * size;
}
`;

/**
 * The accumulation's fragment stage: the sprite's antialiased disc, the one
 * every point look draws (`discCoverage`, `rendering/point-sprite.js`), so a
 * sprite deposits its disc's area on average wherever it lies.
 */
export const INK_FS = `#version 300 es
precision highp float;

flat in vec3 v_sample;
flat in float v_deposit;
flat in float v_layer;
flat in float v_radiusPx;

layout(location = 0) out vec4 o_coloured;
layout(location = 1) out vec4 o_lower;
${POINT_RIM_GLSL}
void main() {
  float coverage = 1.0;
  if (v_radiusPx > 0.0) {
    vec2 coord = spriteCoordAtPixelCentre(v_radiusPx);
    coverage = discCoverage(dot(coord, coord), v_radiusPx);
  }
  float w = v_deposit * coverage;
  o_coloured = v_layer == 0.0 ? vec4(v_sample * w, w) : vec4(0.0);
  o_lower = v_layer == 1.0 ? vec4(w, 0.0, 0.0, 0.0) : (v_layer == 2.0 ? vec4(0.0, w, 0.0, 0.0) : vec4(0.0));
}
`;

/**
 * The first pass of the typical density: one texel `(S, S ln(S/n))` per
 * block of the pane (`u_region`: x, y, width, height in the targets), with
 * the cells read counted at their share (`u_readShare`) while some are not
 * read, since the read cells' ink stands for every cell.
 */
export const INK_BLOCK_FS = `#version 300 es
precision highp float;
precision highp sampler2D;

uniform sampler2D u_coloured;
uniform sampler2D u_lower;
uniform ivec4 u_region;
uniform float u_readShare;
// Texels per side of a block (inkBlockTexels).
uniform int u_blockTexels;

out vec4 o_block;

void main() {
  ivec2 first = ivec2(gl_FragCoord.xy) * u_blockTexels;
  float total = 0.0;
  float texels = 0.0;
  for (int y = 0; y < u_blockTexels; y++) {
    for (int x = 0; x < u_blockTexels; x++) {
      ivec2 local = first + ivec2(x, y);
      if (any(greaterThanEqual(local, u_region.zw))) continue;
      ivec2 at = u_region.xy + local;
      vec2 lower = texelFetch(u_lower, at, 0).rg;
      total += (texelFetch(u_coloured, at, 0).a + lower.r) * u_readShare + lower.g;
      texels += 1.0;
    }
  }
  o_block = total > 0.0 ? vec4(total, total * log(total / texels), 0.0, 0.0) : vec4(0.0);
}
`;

/**
 * The resolve, drawn over the pane of the frame the points were drawn for
 * (the targets are the frame's size, so a fragment's own coordinates address
 * its sums). Writes premultiplied colour.
 */
export const INK_RESOLVE_FS = `#version 300 es
precision highp float;
precision highp sampler2D;

uniform sampler2D u_coloured;
uniform sampler2D u_lower;
// 1×1: (sum of S, sum of S ln(S/n)) over the pane's blocks.
uniform sampler2D u_typical;
// The ink's strength, 1 for the typical cell at TYPICAL_INK.
uniform float u_strength;
// The colors of the lower layers over the frame's background
// (rendering/read-cell-layer.js), as the point looks draw them.
uniform vec3 u_zeroColor;
uniform vec3 u_unreadColor;
// When no field colors the cells, their ink is u_neutralInk.
uniform bool u_neutral;
uniform vec3 u_neutralInk;
// The tint while a highlight is shown (HIGHLIGHT_TINT): every layer's
// colour mixed toward u_tint.rgb, the background, by u_tint.a, as the point
// looks mix each cell's (0 leaves the ink as it is).
uniform vec4 u_tint;
// The mix the cells were summed in (INK_MIXES), and for the mix of values
// the colour map's stops, left to right, one RGBA32F texel each (display
// values), between which it is linear as the map's own sampler is
// (data/palettes.js).
uniform int u_inkMix;
uniform sampler2D u_colorMap;
${LINEAR_LIGHT_GLSL}

vec3 colorMapAt(float t) {
  int last = textureSize(u_colorMap, 0).x - 1;
  float x = clamp(t, 0.0, 1.0) * float(last);
  int below = min(int(floor(x)), last);
  int above = min(below + 1, last);
  vec3 low = texelFetch(u_colorMap, ivec2(below, 0), 0).rgb;
  vec3 high = texelFetch(u_colorMap, ivec2(above, 0), 0).rgb;
  return low + (high - low) * (x - float(below));
}

out vec4 fragColor;

void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  vec4 coloured = texelFetch(u_coloured, at, 0);
  vec2 lower = texelFetch(u_lower, at, 0).rg;
  vec2 typical = texelFetch(u_typical, ivec2(0), 0).rg;
  // -ln(1 - TYPICAL_INK) / W_typ; a pane with no ink has no density to read.
  float k = typical.r > 0.0
    ? u_strength * ${glslFloat(-Math.log(1 - TYPICAL_INK))} / exp(typical.g / typical.r)
    : 0.0;
  float unread = 1.0 - exp(-k * lower.g);
  float beneath = 1.0 - exp(-k * lower.r);
  float ink = 1.0 - exp(-k * coloured.a);
  vec3 mean = coloured.a > 0.0 ? coloured.rgb / coloured.a : vec3(0.0);
  vec3 colour = u_neutral ? u_neutralInk : (u_inkMix == INK_MIX_VALUES ? colorMapAt(mean.r) : displayOf(mean));
  vec3 premultiplied = u_unreadColor * unread;
  float alpha = unread;
  premultiplied = u_zeroColor * beneath + premultiplied * (1.0 - beneath);
  alpha = beneath + alpha * (1.0 - beneath);
  premultiplied = colour * ink + premultiplied * (1.0 - ink);
  alpha = ink + alpha * (1.0 - ink);
  // Each layer's colour mixed toward the tint is the sum mixed toward it at
  // the coverage's weight: the composite is linear in the colours.
  premultiplied = mix(premultiplied, u_tint.rgb * alpha, u_tint.a);
  fragColor = vec4(premultiplied, alpha);
}
`;
