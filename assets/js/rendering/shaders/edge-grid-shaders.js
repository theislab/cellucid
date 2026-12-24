/**
 * GLSL Shader Sources (WebGL2 / GLSL ES 3.0)
 * ==========================================
 * Shaders for the connectivity edges and the grid background.
 * Point rendering is handled by the high-performance renderer.
 */

import { FOG_GLSL } from './fog-shaders.js';
import { LINEAR_TEXEL_GLSL } from '../linear-texture.js';
import { UNPLACED_GLSL } from '../unplaced-positions.js';

// ============================================================================
// CONNECTIVITY EDGE SHADER
// ============================================================================
// Four corners, two triangles, per shown edge. A pane's shown edges are
// gathered on the GPU into draw records (both endpoints' positions and the
// edge's relative strength: EDGE_GATHER_VS_SOURCE below), each read by the
// edge's four corners, as four vertices with a copy each or as one instance
// (rendering/connectivity-edge-layer.js), so the vertex shader fetches
// nothing: no texture reads, no index arithmetic, and no visibility test
// (hidden edges are never in the records). Positions come in as attributes on
// purpose: the same arithmetic on texture-fetched values
// rasterizes some lines differently on Metal, so the draw keeps its inputs
// and the gather copies bits. Fog is evaluated per vertex with the shared model
// (fog-shaders.js): it depends only on distance, which a line's two
// endpoints bound, and it thins the line toward what is behind it rather than
// tinting it.

/**
 * The screen-space quad of a line, as GLSL functions: a line is drawn as a
 * quad whose corners sit a number of pixels off the line's endpoints on the
 * screen, whatever their depth. Every line program includes this chunk (the
 * connectivity edges here, the PAGA graph's edges,
 * `../overlays/paga/paga-edge-program.js`), so a fix to the quad fixes both.
 *
 * - `lineScreenPoint`: where a clip-space position lands, in pixels of a
 *   viewport of `viewportSize`;
 * - `lineScreenNormal`: the unit normal (to the left) of the screen segment
 *   from one point to another (a segment shorter than a thousandth of a
 *   pixel takes the screen's up);
 * - `lineQuadCorner`: a clip-space position moved by `screenOffset` pixels
 *   on the screen. The offset is scaled by the position's `w`, so after the
 *   perspective divide it is exactly that many pixels at any depth;
 * - `lineHalfWidth`: half the drawn width of a line `widthCss` CSS pixels
 *   wide, at `pixelRatio` drawn pixels a CSS pixel, so a line is as wide on
 *   a 2× screen as on a 1× one; never under one drawn pixel in all, the
 *   least the rasterizer covers without dropping parts of the line
 *   (`drawnLineWidth` is the same width for a figure's vector lines).
 */
export const LINE_QUAD_GLSL = `
vec2 lineScreenPoint(vec4 clip, vec2 viewportSize) {
  vec2 ndc = clip.xy / clip.w;
  return (ndc * 0.5 + 0.5) * viewportSize;
}

vec2 lineScreenNormal(vec2 screenFrom, vec2 screenTo) {
  vec2 dir = screenTo - screenFrom;
  float len = length(dir);
  return len > 0.001 ? vec2(-dir.y, dir.x) / len : vec2(0.0, 1.0);
}

vec4 lineQuadCorner(vec4 clip, vec2 screenOffset, vec2 viewportSize) {
  vec2 offsetNdc = (screenOffset / viewportSize) * 2.0;
  vec4 corner = clip;
  corner.xy += offsetNdc * clip.w;
  return corner;
}

float lineHalfWidth(float widthCss, float pixelRatio) {
  return max(widthCss * pixelRatio * 0.5, 0.5);
}
`;

/**
 * The drawn width of a line `widthCss` CSS pixels wide at `pixelRatio` drawn
 * pixels a CSS pixel: twice `lineHalfWidth` of `LINE_QUAD_GLSL`, so a
 * figure's vector line is as wide as the quad the screen draws.
 *
 * @param {number} widthCss
 * @param {number} pixelRatio
 * @returns {number}
 */
export function drawnLineWidth(widthCss, pixelRatio) {
  return 2 * Math.max(widthCss * pixelRatio * 0.5, 0.5);
}

export const EDGE_LINE_VS_SOURCE = `#version 300 es
precision highp float;

// The vertex's corner of the edge's quad
// x: -1 = source endpoint, +1 = destination endpoint
// y: -1 = right of the line, +1 = left of it (seen from source to destination)
// Location 0 explicitly: a draw whose attribute 0 is not an enabled array
// makes Firefox on desktop OpenGL emulate one per vertex, at real cost.
layout(location = 0) in vec2 a_quadPos;
// The edge's endpoints (missing axes are 0) and its relative
// strength: its weight divided by the graph's largest, as the reader worker
// computes it (data/connectivity-edges.js).
layout(location = 1) in vec3 a_source;
layout(location = 2) in vec3 a_destination;
layout(location = 3) in float a_strength;

// Transform uniforms
uniform mat4 u_mvpMatrix;
uniform mat4 u_modelViewMatrix;
uniform vec2 u_viewportSize;
// The line's width in CSS pixels, and the drawn pixels a CSS pixel.
uniform float u_lineWidth;
uniform float u_pixelRatio;

// Line opacity, thinned by the shared fog model at each endpoint.
uniform float u_lineAlpha;
${FOG_GLSL}
${UNPLACED_GLSL}
${LINE_QUAD_GLSL}
// The final opacity, linear along the line.
out float v_alpha;

void main() {
  // An edge to or from a cell its embedding does not place is not drawn.
  if (isUnplacedPosition(a_source) || isUnplacedPosition(a_destination)) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    v_alpha = 0.0;
    return;
  }
  // Both endpoints in clip space and on the screen, for a width in pixels at
  // any depth.
  vec4 clipSource = u_mvpMatrix * vec4(a_source, 1.0);
  vec4 clipDestination = u_mvpMatrix * vec4(a_destination, 1.0);
  // The normal of the source-to-destination segment at both ends, so that
  // a_quadPos.y names the same side of the line at each: the corners are then
  // (source, -), (source, +), (destination, -), (destination, +), two
  // triangles that tile the rectangle once (a normal that flips at the
  // destination folds them; developer doc 28, rendering layers).
  vec2 normal = lineScreenNormal(
    lineScreenPoint(clipSource, u_viewportSize),
    lineScreenPoint(clipDestination, u_viewportSize)
  );

  // This vertex's endpoint (a_quadPos.x: -1 = source, +1 = destination),
  // moved perpendicular to the line (a_quadPos.y: -1 = right of it, +1 =
  // left of it, seen from the source toward the destination).
  bool atSource = a_quadPos.x < 0.0;
  vec3 myPos = atSource ? a_source : a_destination;
  float halfWidth = lineHalfWidth(u_lineWidth, u_pixelRatio);
  gl_Position = lineQuadCorner(atSource ? clipSource : clipDestination, normal * a_quadPos.y * halfWidth, u_viewportSize);

  // Fog from this endpoint's distance to the eye
  vec4 eyePos = u_modelViewMatrix * vec4(myPos, 1.0);
  v_alpha = u_lineAlpha * a_strength * fogOpacity(fogTransmittance(length(eyePos.xyz)));
}
`;

// Transform-feedback gather of the records the draw reads: one point per
// shown edge, reading its 12-byte selection record (both endpoints' cells and
// the strength's float32 bits) and writing its 28-byte draw record (source
// xyz, destination xyz, strength) as many times as the program captures it:
// once, or once for each of its four corners. Every word is copied as bits from the pane geometry's position texture (one texel a cell, the
// published float32 values; missing axes read 0), so the records are exactly
// what a CPU copy of the positions would write.
export const EDGE_GATHER_VS_SOURCE = `#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in uint a_sourceCell;
layout(location = 1) in uint a_destinationCell;
layout(location = 2) in uint a_strengthBits;

uniform highp sampler2DArray u_positions;
uniform ivec2 u_positionsShape;
${LINEAR_TEXEL_GLSL}
// The draw record's seven words, for each corner.
flat out uvec4 v_head0;
flat out uvec3 v_tail0;
flat out uvec4 v_head1;
flat out uvec3 v_tail1;
flat out uvec4 v_head2;
flat out uvec3 v_tail2;
flat out uvec4 v_head3;
flat out uvec3 v_tail3;

uvec3 cellPositionBits(uint cell) {
  return floatBitsToUint(texelFetch(u_positions, linearTexel(int(cell), u_positionsShape), 0).xyz);
}

void main() {
  uvec3 source = cellPositionBits(a_sourceCell);
  uvec3 destination = cellPositionBits(a_destinationCell);
  uvec4 head = uvec4(source, destination.x);
  uvec3 tail = uvec3(destination.yz, a_strengthBits);
  v_head0 = head;
  v_tail0 = tail;
  v_head1 = head;
  v_tail1 = tail;
  v_head2 = head;
  v_tail2 = tail;
  v_head3 = head;
  v_tail3 = tail;
  gl_Position = vec4(0.0, 0.0, 0.0, 1.0);
  gl_PointSize = 1.0;
}
`;

/** The gather writes no pixels (rasterizer discard). */
export const EDGE_GATHER_FS_SOURCE = `#version 300 es
precision lowp float;
out vec4 fragColor;
void main() {
  fragColor = vec4(0.0);
}
`;

/** The gather's outputs in the order they are written, the record of each corner after the last. */
export const EDGE_GATHER_VARYINGS = Object.freeze([
  'v_head0', 'v_tail0', 'v_head1', 'v_tail1', 'v_head2', 'v_tail2', 'v_head3', 'v_tail3',
]);
/** The outputs that make one whole record: a program that captures only the first of them writes it once. */
export const EDGE_GATHER_VARYINGS_PER_RECORD = 2;

// Fragment shader for the connectivity edges
export const EDGE_LINE_FS_SOURCE = `#version 300 es
precision mediump float;

in float v_alpha;

uniform vec3 u_lineColor;

out vec4 fragColor;

void main() {
  fragColor = vec4(u_lineColor, v_alpha);
}
`;

// Grid background shaders - renders 3D grid walls like matplotlib (WebGL2)
export const GRID_VS_SOURCE = `#version 300 es
precision highp float;

layout(location = 0) in vec3 a_position;

uniform mat4 u_mvpMatrix;
uniform mat4 u_modelMatrix;
uniform float u_gridSize;

out vec3 v_worldPos;
out vec3 v_localPos;

void main() {
  vec4 worldPos = u_modelMatrix * vec4(a_position, 1.0);
  v_worldPos = worldPos.xyz;
  v_localPos = a_position / u_gridSize; // Normalized -1 to 1

  gl_Position = u_mvpMatrix * vec4(a_position, 1.0);
}
`;

export const GRID_FS_SOURCE = `#version 300 es
precision highp float;

in vec3 v_worldPos;
in vec3 v_localPos;

uniform vec3 u_gridColor;
uniform vec3 u_bgColor;
uniform float u_gridSpacing;
uniform float u_gridLineWidth;
uniform float u_gridOpacity;
uniform float u_planeAlpha;      // Per-plane visibility (smooth fade)
uniform int u_planeType;         // 0=XY, 1=XZ, 2=YZ
uniform vec3 u_axisXColor;       // Axis colors for scientific look
uniform vec3 u_axisYColor;
uniform vec3 u_axisZColor;
uniform float u_gridSize;

out vec4 fragColor;

float gridLine(float coord, float spacing, float lineWidth) {
  float f = abs(fract(coord / spacing + 0.5) - 0.5) * spacing;
  float lineHalf = lineWidth * 0.5;
  float derivative = fwidth(coord);
  return 1.0 - smoothstep(lineHalf - derivative, lineHalf + derivative, f);
}

float edgeLine(float coord, float gridSize, float lineWidth) {
  float edgeDist = min(abs(coord + gridSize), abs(coord - gridSize));
  float derivative = fwidth(coord);
  float edgeWidth = lineWidth * 1.4;
  return 1.0 - smoothstep(edgeWidth - derivative, edgeWidth + derivative, edgeDist);
}

float originLine(float coord, float lineWidth) {
  float d = abs(coord);
  float derivative = fwidth(coord);
  // Keep origin axes slightly emphasized, but avoid thick "shaded" bands.
  float w = lineWidth * 1.55;
  return 1.0 - smoothstep(w - derivative, w + derivative, d);
}

void main() {
  float minor = 0.0;
  float major = 0.0;
  float frame = 0.0;
  float xAxis = 0.0;
  float yAxis = 0.0;
  float zAxis = 0.0;

  float mainLineWidth = u_gridLineWidth;
  float majorSpacing = u_gridSpacing * 5.0; // e.g. 0.2 -> 1.0
  float majorLineWidth = mainLineWidth * 1.20;

  vec2 planeUv = vec2(0.0);

  if (u_planeType == 0) {
    // XY plane
    planeUv = v_localPos.xy;
    minor = max(gridLine(v_worldPos.x, u_gridSpacing, mainLineWidth),
                gridLine(v_worldPos.y, u_gridSpacing, mainLineWidth));
    major = max(gridLine(v_worldPos.x, majorSpacing, majorLineWidth),
                gridLine(v_worldPos.y, majorSpacing, majorLineWidth));
    frame = max(edgeLine(v_worldPos.x, u_gridSize, mainLineWidth),
                edgeLine(v_worldPos.y, u_gridSize, mainLineWidth));
    xAxis = originLine(v_worldPos.y, mainLineWidth);
    yAxis = originLine(v_worldPos.x, mainLineWidth);
  } else if (u_planeType == 1) {
    // XZ plane
    planeUv = v_localPos.xz;
    minor = max(gridLine(v_worldPos.x, u_gridSpacing, mainLineWidth),
                gridLine(v_worldPos.z, u_gridSpacing, mainLineWidth));
    major = max(gridLine(v_worldPos.x, majorSpacing, majorLineWidth),
                gridLine(v_worldPos.z, majorSpacing, majorLineWidth));
    frame = max(edgeLine(v_worldPos.x, u_gridSize, mainLineWidth),
                edgeLine(v_worldPos.z, u_gridSize, mainLineWidth));
    xAxis = originLine(v_worldPos.z, mainLineWidth);
    zAxis = originLine(v_worldPos.x, mainLineWidth);
  } else {
    // YZ plane
    planeUv = v_localPos.yz;
    minor = max(gridLine(v_worldPos.y, u_gridSpacing, mainLineWidth),
                gridLine(v_worldPos.z, u_gridSpacing, mainLineWidth));
    major = max(gridLine(v_worldPos.y, majorSpacing, majorLineWidth),
                gridLine(v_worldPos.z, majorSpacing, majorLineWidth));
    frame = max(edgeLine(v_worldPos.y, u_gridSize, mainLineWidth),
                edgeLine(v_worldPos.z, u_gridSize, mainLineWidth));
    yAxis = originLine(v_worldPos.z, mainLineWidth);
    zAxis = originLine(v_worldPos.y, mainLineWidth);
  }

  float effectiveOpacity = u_gridOpacity * u_planeAlpha;

  // Subtle surface shading (vignette) to avoid a flat "sheet" look.
  float r = clamp(length(planeUv), 0.0, 1.41421356);
  float vignette = smoothstep(1.35, 0.15, r);
  float bgLuma = dot(u_bgColor, vec3(0.2126, 0.7152, 0.0722));
  float isDarkBg = 1.0 - step(0.55, bgLuma);
  float isLightBg = 1.0 - isDarkBg;
  float shadeAmount = mix(0.012, 0.020, isDarkBg);
  vec3 surfaceColor = clamp(u_bgColor + vec3((vignette - 0.5) * shadeAmount), 0.0, 1.0);

  // Perceptual curves: keep thin lines readable while staying subtle overall.
  float minorStrength = (0.35 + 0.16 * isLightBg) * pow(effectiveOpacity, 0.60);
  float majorStrength = 0.58 * pow(effectiveOpacity, 0.50);
  float frameStrength = 0.18 * pow(effectiveOpacity, 0.65);

  float gridMix = clamp(minor * minorStrength + major * majorStrength + frame * frameStrength, 0.0, 1.0);

  vec3 finalColor = mix(surfaceColor, u_gridColor, gridMix);

  float axisStrength = (0.32 + 0.03 * isLightBg) * pow(effectiveOpacity, 0.55);
  finalColor = mix(finalColor, u_axisXColor, xAxis * axisStrength);
  finalColor = mix(finalColor, u_axisYColor, yAxis * axisStrength);
  finalColor = mix(finalColor, u_axisZColor, zAxis * axisStrength);

  // Alpha emphasizes lines while keeping surfaces airy (no fog dependence).
  float lineMask = max(max(minor, major), max(frame, max(xAxis, max(yAxis, zAxis))));
  float alpha = effectiveOpacity * (0.55 + 0.45 * lineMask);

  // Discard nearly invisible fragments
  if (alpha < 0.01) discard;

  fragColor = vec4(finalColor, alpha);
}
`;
