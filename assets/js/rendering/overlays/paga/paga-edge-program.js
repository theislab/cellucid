/**
 * @fileoverview The PAGA graph's edges on the GPU: instanced screen-space
 * lines, each from the rim of one node to the rim of the other, of its own
 * width and color, with an arrow's head at its target when it has one.
 *
 * An edge is one instance of nine vertices: two triangles of the line's
 * quad and one of its head. The quad is the one every line program builds
 * (`../../shaders/edge-grid-shaders.js` `LINE_QUAD_GLSL`): corners a number
 * of pixels off the line on the screen, at any depth. The line starts
 * `trimFrom` CSS pixels from its source's centre and ends `trimTo` (plus the
 * head's length) from its target's, so it never crosses a node; a head's tip
 * is at its target's rim. An edge whose nodes overlap on the screen draws
 * nothing, and neither does one to or from an unplaced position or a point
 * behind the camera. Edges draw with no depth test and no fog, in one flat
 * color with straight alpha (the quad's two triangles and the head do not
 * overlap, so a translucent edge is even).
 *
 * The CPU side is one interleaved record an edge (`PAGA_EDGE_INSTANCE_BYTES`),
 * written by `writePagaEdge` into a `createPagaEdgeInstances` array; a batch
 * holds one such array on the GPU and is drawn with a pane's matrices, as
 * every instanced program of the overlays draws
 * (`../shared/instanced-batches.js`).
 *
 * @module rendering/overlays/paga/paga-edge-program
 */

import { createInstanceRecords, createInstancedProgram } from '../shared/instanced-batches.js';
import { LINE_QUAD_GLSL } from '../../shaders/edge-grid-shaders.js';
import { UNPLACED_GLSL } from '../../unplaced-positions.js';
import { formatCountOf } from '../../../utils/format-units.js';

/** Bytes of one edge's record: source and target (3 float32 each), trims (2), width and head (3), color (4 bytes). */
export const PAGA_EDGE_INSTANCE_BYTES = 48;
const FLOATS_PER_EDGE = PAGA_EDGE_INSTANCE_BYTES / 4;
const TRIM_FLOAT = 6;
const SHAPE_FLOAT = 8;
const COLOR_BYTE = 44;

/**
 * The nine corners of an edge: (along, side, part). `along` 0 is the
 * source's end and 1 the target's; `side` -1 and 1 the line's two sides, 0
 * its middle; `part` 0 the line's quad, 1 the head (its tip, then its base).
 */
const EDGE_CORNERS = new Float32Array([
  0, -1, 0, 0, 1, 0, 1, -1, 0,
  1, -1, 0, 0, 1, 0, 1, 1, 0,
  1, 0, 1, 0, -1, 1, 0, 1, 1,
]);

const EDGE_VS = `#version 300 es
precision highp float;

// Location 0 explicitly: a draw whose attribute 0 is not an enabled array
// makes Firefox on desktop OpenGL emulate one per vertex, at real cost.
layout(location = 0) in vec3 a_corner;
layout(location = 1) in vec3 a_from;
layout(location = 2) in vec3 a_to;
// CSS pixels off the source's centre and off the target's.
layout(location = 3) in vec2 a_trim;
// CSS pixels: the line's width, the head's length (0: no head), its half width.
layout(location = 4) in vec3 a_shape;
layout(location = 5) in vec4 a_color;

uniform mat4 u_mvpMatrix;
// The pane's framebuffer, in device pixels.
uniform vec2 u_viewportSize;
// Device pixels a CSS pixel.
uniform float u_pixelRatio;
${UNPLACED_GLSL}
${LINE_QUAD_GLSL}
flat out vec4 v_color;

const vec4 NOT_DRAWN = vec4(2.0, 2.0, 2.0, 1.0);

void main() {
  v_color = a_color;
  vec4 clipFrom = u_mvpMatrix * vec4(a_from, 1.0);
  vec4 clipTo = u_mvpMatrix * vec4(a_to, 1.0);
  if (isUnplacedPosition(a_from) || isUnplacedPosition(a_to) || clipFrom.w <= 0.0 || clipTo.w <= 0.0) {
    gl_Position = NOT_DRAWN;
    return;
  }
  vec2 screenFrom = lineScreenPoint(clipFrom, u_viewportSize);
  vec2 screenTo = lineScreenPoint(clipTo, u_viewportSize);
  float trimFrom = a_trim.x * u_pixelRatio;
  float trimTo = a_trim.y * u_pixelRatio;
  float head = a_shape.y * u_pixelRatio;
  float span = length(screenTo - screenFrom);
  // The nodes overlap on the screen: the edge is under them.
  if (span <= trimFrom + trimTo + head) {
    gl_Position = NOT_DRAWN;
    return;
  }
  vec2 along = (screenTo - screenFrom) / span;
  vec2 normal = lineScreenNormal(screenFrom, screenTo);
  if (a_corner.z < 0.5) {
    float halfWidth = max(a_shape.x * u_pixelRatio * 0.5, 0.5);
    vec2 side = normal * a_corner.y * halfWidth;
    gl_Position = a_corner.x < 0.5
      ? lineQuadCorner(clipFrom, along * trimFrom + side, u_viewportSize)
      : lineQuadCorner(clipTo, side - along * (trimTo + head), u_viewportSize);
    return;
  }
  if (head <= 0.0) {
    gl_Position = NOT_DRAWN;
    return;
  }
  gl_Position = a_corner.x > 0.5
    ? lineQuadCorner(clipTo, -along * trimTo, u_viewportSize)
    : lineQuadCorner(clipTo, normal * a_corner.y * a_shape.z * u_pixelRatio - along * (trimTo + head), u_viewportSize);
}
`;

const EDGE_FS = `#version 300 es
precision mediump float;

flat in vec4 v_color;
out vec4 outColor;

void main() {
  outColor = v_color;
}
`;

/**
 * One edge, as `writePagaEdge` takes it: its two ends in render space, the
 * trims and the shape in CSS pixels, its color in RGBA bytes.
 *
 * @typedef {object} PagaEdgeInstance
 * @property {ArrayLike<number>} from - x, y, z
 * @property {ArrayLike<number>} to - x, y, z
 * @property {number} trimFrom
 * @property {number} trimTo
 * @property {number} widthPx
 * @property {number} headLengthPx - 0: no head
 * @property {number} headHalfWidthPx
 * @property {ArrayLike<number>} rgba
 */

/**
 * Records of `capacity` edges, on one buffer: the floats and the bytes are
 * two views of it.
 *
 * @param {number} capacity
 * @returns {{ capacity: number, floats: Float32Array, bytes: Uint8Array }}
 */
export function createPagaEdgeInstances(capacity) {
  return createInstanceRecords(capacity, PAGA_EDGE_INSTANCE_BYTES, 'edge');
}

/**
 * Write edge `index` of `instances`.
 *
 * @param {{ capacity: number, floats: Float32Array, bytes: Uint8Array }} instances
 * @param {number} index
 * @param {PagaEdgeInstance} edge
 */
export function writePagaEdge(instances, index, edge) {
  if (!Number.isSafeInteger(index) || index < 0 || index >= instances.capacity) {
    throw new RangeError(`Edge ${index} is outside the ${formatCountOf(instances.capacity, 'edge')} of its array.`);
  }
  const floats = instances.floats;
  const at = index * FLOATS_PER_EDGE;
  for (let axis = 0; axis < 3; axis++) {
    floats[at + axis] = edge.from[axis];
    floats[at + 3 + axis] = edge.to[axis];
  }
  floats[at + TRIM_FLOAT] = edge.trimFrom;
  floats[at + TRIM_FLOAT + 1] = edge.trimTo;
  floats[at + SHAPE_FLOAT] = edge.widthPx;
  floats[at + SHAPE_FLOAT + 1] = edge.headLengthPx;
  floats[at + SHAPE_FLOAT + 2] = edge.headHalfWidthPx;
  const bytes = instances.bytes;
  const byteAt = index * PAGA_EDGE_INSTANCE_BYTES + COLOR_BYTE;
  for (let channel = 0; channel < 4; channel++) bytes[byteAt + channel] = edge.rgba[channel];
}

/**
 * The edge program on `gl`, and the batches it draws
 * (`../shared/instanced-batches.js`): the nine corners of an edge, drawn as
 * triangles for every edge.
 *
 * @param {WebGL2RenderingContext} gl
 */
export function createPagaEdgeProgram(gl) {
  return createInstancedProgram(gl, {
    noun: 'PAGA edge',
    vertexSource: EDGE_VS,
    fragmentSource: EDGE_FS,
    corners: EDGE_CORNERS,
    cornerSize: 3,
    mode: 'TRIANGLES',
    instanceBytes: PAGA_EDGE_INSTANCE_BYTES,
    attributes: [
      { location: 1, size: 3, offset: 0 },
      { location: 2, size: 3, offset: 12 },
      { location: 3, size: 2, offset: TRIM_FLOAT * 4 },
      { location: 4, size: 3, offset: SHAPE_FLOAT * 4 },
      { location: 5, size: 4, offset: COLOR_BYTE, bytes: true },
    ],
  });
}
