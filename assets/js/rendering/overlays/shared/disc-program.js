/**
 * @fileoverview Instanced screen-space discs: a disc centred on a point of the
 * scene, sized in CSS pixels whatever the camera's distance, drawn as a fill
 * inside a stroke inside a halo. The root marker (`../cell-marker/`) and the
 * PAGA overlay's nodes draw with it, so a fix to how a disc is drawn fixes
 * both.
 *
 * A disc, from its centre out:
 *
 * - **fill**, out to `radius - stroke` (alpha 0: hollow, the scene shows through);
 * - **stroke**, the band `[radius - stroke, radius]`;
 * - **halo**, `halo` pixels on each side of the stroke: outside it, and
 *   inside it where the fill is hollow (an opaque fill covers the inner side).
 *
 * The halo is what keeps a mark legible on any coloring: a dark stroke in a
 * light halo reads against dark and light cells alike. Each edge is
 * antialiased over one device pixel by the distance from the centre of the
 * pixel, so a pixel wholly inside a band is exactly that band's color (a
 * screen picture reads it back to the byte). The distance is the pixel
 * centre's wherever the GPU runs the shader: in a multisampled scene a GPU
 * may shade each sample at its own place in the pixel (the macOS runners'
 * Firefox does), and an edge measured from there would be antialiased a
 * second time by the resolve, leaving no pixel of a 2 px stroke exactly its
 * ink (28_decisions_rendering_layers.md). A disc is never clipped by depth and draws with
 * no depth test and no fog, in instance order: a later disc covers an earlier
 * one. A disc whose centre is behind the camera, or at an unplaced cell's
 * position (`../../unplaced-positions.js`), is not drawn.
 *
 * The CPU side is one interleaved record a disc (`DISC_INSTANCE_BYTES`),
 * written by `writeDisc` into a `createDiscInstances` array; a batch holds one
 * such array on the GPU and is drawn with the pane's matrices, as every
 * instanced program of the overlays draws (`instanced-batches.js`). A batch
 * is uploaded when its discs change, never per frame.
 *
 * @module rendering/overlays/shared/disc-program
 */

import { createInstanceRecords, createInstancedProgram } from './instanced-batches.js';
import { UNPLACED_GLSL } from '../../unplaced-positions.js';

/** Bytes of one disc's record: centre (3 float32), shape (3 float32), fill, stroke and halo (4 bytes each). */
export const DISC_INSTANCE_BYTES = 36;
const FLOATS_PER_DISC = DISC_INSTANCE_BYTES / 4;
const SHAPE_FLOAT = 3;
const FILL_BYTE = 24;
const STROKE_BYTE = 28;
const HALO_BYTE = 32;

/** No color: a hollow fill, or no halo. */
export const NO_COLOR = Object.freeze(/** @type {[number, number, number, number]} */ ([0, 0, 0, 0]));

const DISC_VS = `#version 300 es
precision highp float;

// Location 0 explicitly: a draw whose attribute 0 is not an enabled array
// makes Firefox on desktop OpenGL emulate one per vertex, at real cost.
layout(location = 0) in vec2 a_corner;
layout(location = 1) in vec3 a_center;
// radius, stroke, halo: CSS pixels.
layout(location = 2) in vec3 a_shape;
layout(location = 3) in vec4 a_fill;
layout(location = 4) in vec4 a_stroke;
layout(location = 5) in vec4 a_halo;

uniform mat4 u_mvpMatrix;
// The pane's framebuffer, in device pixels.
uniform vec2 u_viewportSize;
// Device pixels a CSS pixel.
uniform float u_pixelRatio;
${UNPLACED_GLSL}
out vec2 v_offset;
flat out vec3 v_shape;
flat out vec4 v_fill;
flat out vec4 v_stroke;
flat out vec4 v_halo;

void main() {
  vec4 clip = u_mvpMatrix * vec4(a_center, 1.0);
  if (isUnplacedPosition(a_center) || clip.w <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec3 shape = a_shape * u_pixelRatio;
  // The quad reaches one pixel past the halo, where the outer edge fades out.
  vec2 offset = a_corner * (shape.x + shape.z + 1.0);
  gl_Position = vec4(clip.xy + offset / u_viewportSize * 2.0 * clip.w, 0.0, clip.w);
  v_offset = offset;
  v_shape = shape;
  v_fill = a_fill;
  v_stroke = a_stroke;
  v_halo = a_halo;
}
`;

const DISC_FS = `#version 300 es
precision highp float;

in vec2 v_offset;
flat in vec3 v_shape;
flat in vec4 v_fill;
flat in vec4 v_stroke;
flat in vec4 v_halo;
out vec4 outColor;

// How much of the band [inner, outer] (device pixels from the centre) covers
// this pixel: 1 inside, 0 outside, linear over the pixel across each edge.
float band(float distance, float inner, float outer) {
  return clamp(outer - distance + 0.5, 0.0, 1.0) * clamp(distance - inner + 0.5, 0.0, 1.0);
}

// src over dst, dst premultiplied.
vec4 over(vec4 dst, vec4 src, float coverage) {
  float alpha = src.a * coverage;
  return vec4(src.rgb * alpha + dst.rgb * (1.0 - alpha), alpha + dst.a * (1.0 - alpha));
}

void main() {
  // The offset at the pixel's centre: v_offset and gl_FragCoord are read at
  // the same place, the pixel's centre or, shaded per sample, the sample's.
  vec2 offset = v_offset + (floor(gl_FragCoord.xy) + 0.5 - gl_FragCoord.xy);
  float distance = length(offset);
  float radius = v_shape.x;
  float stroke = v_shape.y;
  float halo = v_shape.z;
  float inner = radius - stroke;
  vec4 color = vec4(0.0);
  color = over(color, v_halo, band(distance, inner - halo, radius + halo));
  color = over(color, v_stroke, band(distance, inner, radius));
  color = over(color, v_fill, band(distance, -1.0, inner));
  if (color.a <= 0.0) discard;
  // Straight alpha, as the scene's blending takes it.
  outColor = vec4(color.rgb / color.a, color.a);
}
`;

/**
 * One disc, as `writeDisc` takes it. Colors are RGBA bytes (0 to 255).
 *
 * @typedef {object} Disc
 * @property {number} x
 * @property {number} y
 * @property {number} z
 * @property {number} radius - CSS pixels, to the stroke's outer edge
 * @property {number} stroke - CSS pixels
 * @property {number} halo - CSS pixels on each side of the stroke
 * @property {ArrayLike<number>} fill
 * @property {ArrayLike<number>} strokeColor
 * @property {ArrayLike<number>} haloColor
 */

/**
 * Records of `capacity` discs, on one buffer: the floats and the bytes are
 * two views of it.
 *
 * @param {number} capacity
 * @returns {{ capacity: number, floats: Float32Array, bytes: Uint8Array }}
 */
export function createDiscInstances(capacity) {
  return createInstanceRecords(capacity, DISC_INSTANCE_BYTES, 'disc');
}

function writeColor(bytes, at, color, label) {
  if (color === null || typeof color !== 'object' || color.length !== 4) {
    throw new TypeError(`A disc's ${label} is four bytes, RGBA.`);
  }
  for (let channel = 0; channel < 4; channel++) {
    const value = color[channel];
    if (!Number.isInteger(value) || value < 0 || value > 255) {
      throw new RangeError(`A disc's ${label} is four bytes, RGBA, from 0 to 255.`);
    }
    bytes[at + channel] = value;
  }
}

/**
 * Write disc `index` of `instances`.
 *
 * @param {{ capacity: number, floats: Float32Array, bytes: Uint8Array }} instances
 * @param {number} index
 * @param {Disc} disc
 */
export function writeDisc(instances, index, disc) {
  if (!Number.isSafeInteger(index) || index < 0 || index >= instances.capacity) {
    throw new RangeError(`Disc ${index} is outside the ${instances.capacity} discs of its array.`);
  }
  const { radius, stroke, halo } = disc;
  if (!(radius > 0 && stroke >= 0 && stroke <= radius && halo >= 0 && Number.isFinite(radius + stroke + halo))) {
    throw new RangeError('A disc has a positive radius, a stroke no wider than it and a non-negative halo.');
  }
  const floats = instances.floats;
  const at = index * FLOATS_PER_DISC;
  floats[at] = disc.x;
  floats[at + 1] = disc.y;
  floats[at + 2] = disc.z;
  floats[at + SHAPE_FLOAT] = radius;
  floats[at + SHAPE_FLOAT + 1] = stroke;
  floats[at + SHAPE_FLOAT + 2] = halo;
  const byteAt = index * DISC_INSTANCE_BYTES;
  writeColor(instances.bytes, byteAt + FILL_BYTE, disc.fill, 'fill');
  writeColor(instances.bytes, byteAt + STROKE_BYTE, disc.strokeColor, 'stroke');
  writeColor(instances.bytes, byteAt + HALO_BYTE, disc.haloColor, 'halo');
}

/**
 * The disc program on `gl`, and the batches it draws
 * (`instanced-batches.js`): one quad, a 4-vertex triangle strip of corners
 * in [-1, 1], drawn for every disc.
 *
 * @param {WebGL2RenderingContext} gl
 */
export function createDiscProgram(gl) {
  return createInstancedProgram(gl, {
    noun: 'disc',
    vertexSource: DISC_VS,
    fragmentSource: DISC_FS,
    corners: new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
    cornerSize: 2,
    mode: 'TRIANGLE_STRIP',
    instanceBytes: DISC_INSTANCE_BYTES,
    attributes: [
      { location: 1, size: 3, offset: 0 },
      { location: 2, size: 3, offset: SHAPE_FLOAT * 4 },
      { location: 3, size: 4, offset: FILL_BYTE, bytes: true },
      { location: 4, size: 4, offset: STROKE_BYTE, bytes: true },
      { location: 5, size: 4, offset: HALO_BYTE, bytes: true },
    ],
  });
}
