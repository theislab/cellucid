/**
 * @fileoverview WebGL2 point rasterizer for figure export.
 *
 * PURPOSE:
 * This module renders points into an offscreen WebGL2 canvas using the SAME
 * high-performance shader variants as the interactive viewer, ensuring that
 * exported figures have identical 3D sphere shading with lighting and fog.
 *
 * WHY THIS EXISTS:
 * - The interactive viewer renders points with GPU shaders (lighting/fog/point sprites).
 * - Pure SVG circles (or Canvas2D arcs) cannot reproduce the 3D "sphere" shader look.
 * - This helper ensures PNG and "hybrid SVG" exports stay WYSIWYG (What You See Is What You Get).
 *
 * SHADER QUALITY MATCHING:
 * The rasterizer respects the viewer's current shaderQuality setting:
 * - 'full': 3D sphere lighting, specular highlights, Beer-Lambert fog
 * - 'sculpted': soft studio-lit spheres with fog, opaque, edges antialiased
 *   as a multisample coverage mask when the export context multisamples
 * - 'light': Simplified lighting, circular point sprites
 * - 'ultralight': Flat shading, square points (fastest)
 * - 'ink': the density ink: the cells' ink summed and resolved through the
 *   screen's own passes (`rendering/ink/`), in the screen's draw order and
 *   at its weights, so a figure of the pane at the pane's size is the pane's
 *   bytes
 *
 * MATRIX REQUIREMENTS:
 * The WebGL shaders require separate viewMatrix, projectionMatrix, and modelMatrix
 * (not just mvpMatrix) because lighting calculations need eye-space positions.
 * Missing render state is a contract error; export never changes fidelity.
 *
 * ANTIALIASING:
 * The viewer draws antialiased or not according to a live setting that also
 * follows the dataset's cell count. The export draws with whatever is in force
 * at the moment of the export rather than a fixed `true` or a value read once
 * at startup: the difference between the two is a sizeable share of an image's
 * pixels (measured: 36_decisions_figure_export.md). It multisamples as the
 * viewer does, into the same multisampled target (`rendering/scene-msaa-target.js`)
 * resolved by the same blit, never through the `antialias` context attribute:
 * that attribute is a request a browser may grant with fewer samples or none,
 * and a sprite's edge pixels are its share of samples inside the sprite, so
 * any other sample count draws other edge pixels than the pane's.
 *
 * WHERE IT RUNS:
 * In the figure-export worker's handler (`figure-export-worker.js`), on
 * OffscreenCanvas WebGL2 contexts that thread owns. A pass returns its frame
 * as an ImageBitmap (`transferToImageBitmap`), which the page composites or
 * the worker encodes. The handler runs in the module worker wherever a worker
 * can create a WebGL2 context, so packing, upload and drawing never occupy
 * the page's main thread; where it cannot (WebKitGTK and WPE have no WebGL
 * in workers, https://bugs.webkit.org/show_bug.cgi?id=209809, nor did Safari
 * 16.4-16.6, or 17.0-17.1 on macOS Ventura,
 * https://bugs.webkit.org/show_bug.cgi?id=183720), the same
 * handler draws on the page (`figure-export-worker-client.js`,
 * `webgl2RasterAvailable`).
 *
 * ISOLATION:
 * This module is only invoked during export and does not touch the normal
 * render loop. It creates temporary WebGL resources and cleans them up.
 *
 * @module ui/modules/figure-export/utils/webgl-point-rasterizer
 */

import {
  configureStraightAlphaBlending,
  createProgram,
  deleteTextureTracked,
  drawPointsInSegments,
} from '../../../../../rendering/gl-utils.js';
import {
  HP_VS_FULL,
  HP_FS_FULL,
  HP_FS_FULL_NO_DEPTH,
  HP_VS_LIGHT,
  HP_FS_LIGHT,
  HP_FS_LIGHT_NO_DEPTH,
  HP_FS_ULTRALIGHT,
  NO_DEPTH_MAX_DIMENSION,
  HIGHLIGHT_COLOR,
  HIGHLIGHT_RING_COLOR,
  HIGHLIGHT_STYLES_BY_QUALITY,
  HP_VS_HIGHLIGHT,
  HP_FS_HIGHLIGHT,
  HP_FS_SCULPTED,
  HP_FS_SCULPTED_NO_DEPTH,
  highlightGlowAt,
  writePointShaderFrame,
} from '../../../../../rendering/shaders/high-perf-shaders.js';
import { writeFogUniforms } from '../../../../../rendering/shaders/fog-shaders.js';
import { CENTROID_FS, CENTROID_VS } from '../../../../../rendering/shaders/centroid-shaders.js';
import { INK_FS, INK_MIXES, INK_VS } from '../../../../../rendering/ink/ink-shaders.js';
import { InkPass } from '../../../../../rendering/ink/ink-pass.js';
import { inkPassWeights } from '../../../../../rendering/ink/ink-weights.js';
import { requireInkMix, requireInkStrength } from '../../../../../rendering/ink/ink-coloring.js';
import { INK_POINT_UNITS } from '../../../../../rendering/high-perf/ink-look.js';
import {
  allocateLinearTexture,
  planLinearTextureFor,
  setLinearLayoutUniform,
  writeLinearTextureRows,
} from '../../../../../rendering/linear-texture.js';
import { neutralInkColor, unreadCellColor, zeroCellColor } from '../../../../../rendering/read-cell-layer.js';
import { enterOpaquePointBlending } from '../../../../../rendering/high-perf/gl-point-draw-state.js';
import { PointStore, SegmentedVertexArray } from '../../../../../rendering/high-perf/point-store-segments.js';
import { assertNormalizedRect01 } from '../../../../exports/figure/crop.js';
import { POINT_SPRITE_MAX_PX, gpuPointSizeMax } from '../../../../../rendering/point-sprite.js';
import { createSceneMsaaTarget } from '../../../../../rendering/scene-msaa-target.js';
import {
  describeShaderQualities,
  SHADER_QUALITY_TRAITS,
} from '../../../../../rendering/shader-quality.js';
import {
  assertDrawOrder,
  assertLodMembership,
  drawnSequence,
  MIN_VISIBLE_ALPHA_BYTE,
  POINT_VISIBILITY_THRESHOLD,
  requireFigurePointLayers,
} from './lod-membership.js';
import { allocateLargeArray } from '../../../../../utils/large-arrays.js';
import { formatBytes, formatCountOf } from '../../../../../utils/format-units.js';
import {
  BENEATH_ALPHA_BYTE,
  UNREAD_ALPHA_BYTE,
  colorLayersOf,
  requireColorAlphaMeaning,
} from '../../../../../rendering/alpha-visibility.js';
import { isUnplacedCell } from '../../../../../data/unplaced-cells.js';
import { positionsForGpu } from '../../../../../rendering/unplaced-positions.js';

/** @typedef {import('./lod-membership.js').FigurePointLayers} FigurePointLayers */
const DEFAULT_ALPHA_THRESHOLD = POINT_VISIBILITY_THRESHOLD;


function highlightValueToAlphaByte(value) {
  if (!Number.isInteger(value) || value < 0 || value > 255) {
    throw new RangeError(
      'Figure-export highlight values must be exact Uint8 intensities.'
    );
  }
  return value;
}

function buildHighlightOverlayBuffers({
  positions,
  dimension,
  highlightArray,
  transparency,
  lodMembership,
  drawOrder,
  alphaThreshold
}) {
  if (highlightArray === null) return null;
  const n = positions.length / dimension;
  const admittedIndices = drawnSequence(lodMembership, drawOrder);
  const candidateCount = admittedIndices?.length ?? n;

  let count = 0;
  for (
    let candidateIndex = 0;
    candidateIndex < candidateCount;
    candidateIndex++
  ) {
    const i = admittedIndices === null
      ? candidateIndex
      : admittedIndices[candidateIndex];
    const aByte = highlightValueToAlphaByte(highlightArray[i]);
    if (aByte < MIN_VISIBLE_ALPHA_BYTE) continue;
    const baseAlpha = transparency === null ? 1 : transparency[i];
    if (baseAlpha < alphaThreshold) continue;
    // Not placed by the embedding (NaN positions): no ring.
    if (isUnplacedCell(positions, dimension, i)) continue;
    count++;
  }
  if (count <= 0) return null;

  const outPos = allocateLargeArray(Float32Array, count * dimension);
  const outCol = allocateLargeArray(Uint8Array, count * 4);

  let cursor = 0;
  for (
    let candidateIndex = 0;
    candidateIndex < candidateCount;
    candidateIndex++
  ) {
    const i = admittedIndices === null
      ? candidateIndex
      : admittedIndices[candidateIndex];
    const aByte = highlightValueToAlphaByte(highlightArray[i]);
    if (aByte < MIN_VISIBLE_ALPHA_BYTE) continue;
    const baseAlpha = transparency === null ? 1 : transparency[i];
    if (baseAlpha < alphaThreshold) continue;
    // Not placed by the embedding (NaN positions): no ring.
    if (isUnplacedCell(positions, dimension, i)) continue;

    const pi = i * dimension;
    const oi = cursor * dimension;
    for (let axis = 0; axis < dimension; axis++) {
      outPos[oi + axis] = positions[pi + axis];
    }

    const cj = cursor * 4;
    outCol[cj] = 255;
    outCol[cj + 1] = 255;
    outCol[cj + 2] = 255;
    outCol[cj + 3] = aByte;

    cursor++;
  }

  return { positions: outPos, colors: outCol, count, dimension };
}

/**
 * @typedef {object} RenderStateForWebgl
 * @property {boolean} antialias
 * @property {Float32Array} mvpMatrix
 * @property {Float32Array} viewMatrix
 * @property {Float32Array} modelMatrix
 * @property {Float32Array} projectionMatrix
 * @property {number} viewportWidth
 * @property {number} viewportHeight
 * @property {number} fov
 * @property {number} pointSize
 * @property {number} sizeAttenuation
 * @property {number} pointSizeMax - the cap the viewer drew the pane with (rendering/point-sprite.js)
 * @property {number} [lightingStrength]
 * @property {number} [fogDensity]
 * @property {number} fogNear
 * @property {number} fogFar
 * @property {Float32Array|number[]} [fogColor]
 * @property {Float32Array|number[]} [lightDir]
 * @property {[number, number, number]} [cameraPosition]
 * @property {string} [shaderQuality]
 * @property {RasterInk|null} ink - The density ink's record
 *   (`shaderQuality` 'ink'), null for every other look.
 */

/**
 * What the density ink of one pane is drawn with, as the screen draws it
 * (`rendering/high-perf/ink-look.js`): the person's strength, the mix the
 * pane's coloring inks in (`inkMixOf`: the person's for a continuous field,
 * colours for any other), the colour map and each cell's position on it for
 * the mix of values, whether no field colours the cells (the neutral ink),
 * and the level of detail's sizes the weights of its passes follow
 * (`inkPassWeights`).
 *
 * @typedef {object} RasterInk
 * @property {number} strength
 * @property {'colors'|'values'} mix
 * @property {number[][]|null} colorMap - The map's stops (sRGB, 0..1) for
 *   the mix of values; null for colours.
 * @property {Float32Array|null} values - Each cell's position on the colour
 *   map (0..1, source order) for the mix of values; null for colours.
 * @property {boolean} neutral - No field colours the cells.
 * @property {number} sizeMultiplier - The level's sprite size over a
 *   cell's (`lodSizeMultiplier`, 1 at full detail).
 * @property {number} readSizeMultiplier - The read cells' (the pane's
 *   `pointLayers.readSizeMultiplier`, `sizeMultiplier` when every cell is
 *   read).
 */

/**
 * The export's WebGL2 context and its multisampled target, kept for the
 * thread's lifetime and reused by every raster pass. A pass is synchronous, so
 * no two passes ever share the context at once; after each one the canvas
 * shrinks to one pixel and the multisampled target is released, so no
 * export-sized buffer is kept. Creating and losing a context for every pass
 * made WebKitGTK/WPE abort on a GL call with no current context during the
 * teardown, and costs a context creation and a shader compile per pass
 * everywhere.
 *
 * Its programs are kept with it, each compiled once and drawn again by every
 * later pass, as the viewer keeps its own: a renderer may run a program's
 * first draw on other code than its later ones (Apple's software OpenGL
 * renderer differs by one level in a few pixels), so a figure drawn only ever
 * with fresh programs would never draw what the pane draws (record 36).
 *
 * @type {{canvas: OffscreenCanvas, gl: WebGL2RenderingContext, multisample: ReturnType<typeof createSceneMsaaTarget>, programs: Map<string, WebGLProgram>}|null}
 */
let rasterContext = null;

/**
 * One pass's points on the GPU as the viewer holds them: segmented position
 * and color stores (`rendering/high-perf/point-store-segments.js`), one
 * buffer a segment, drawn through one vertex array a segment, so no single
 * buffer limits how many points a figure draws. Returns what to draw and
 * delete.
 *
 * @param {WebGL2RenderingContext} gl
 * @param {Float32Array} positions - `count * dimension` floats.
 * @param {number} dimension
 * @param {Uint8Array} colors - `count * 4` bytes.
 * @param {number} count
 * @param {string} label
 * @returns {{positions: PointStore, colors: PointStore, arrays: SegmentedVertexArray}}
 */
function uploadPointPass(gl, positions, dimension, colors, count, label) {
  const pass = {
    positions: new PointStore(gl),
    colors: new PointStore(gl),
    arrays: new SegmentedVertexArray(gl),
  };
  // A store the GPU refuses fails the export by name, never draws nothing.
  const allocate = (refusal, run) => {
    run();
    const code = gl.getError();
    if (code !== gl.NO_ERROR) throw new RangeError(`${refusal} (WebGL error 0x${code.toString(16)}).`);
  };
  pass.positions.allocate(count, dimension * 4, gl.STATIC_DRAW, allocate, `${label} positions`, positions.subarray(0, count * dimension));
  pass.colors.allocate(count, 4, gl.STATIC_DRAW, allocate, `${label} colors`, colors.subarray(0, count * 4));
  pass.arrays.setStores(pass.positions, pass.colors, dimension);
  return pass;
}

/**
 * Draw every point of a pass, one draw a segment in order, its layers
 * (`packBuffers`) as the pane draws them: the first `unread` points (cells
 * not read) with `setUnread(true)` (flat, their own size, no depth writes),
 * then the next `beneath` (a field's no-value gray) yielding in depth as the
 * pane's beneath pass does (`setYield`, `u_yieldDepth`), then the rest.
 * `setSlotBase` is told each segment's first point, for a program that
 * reads a texel a point (`u_slotBase`, the density ink's colour-map
 * positions).
 */
function drawPointPass(pass, count, { unread = 0, beneath = 0 } = {}, { setYield = null, setUnread = null, setSlotBase = () => {} } = {}) {
  let first = 0;
  if (unread > 0 && setUnread !== null) {
    setUnread(true);
    pass.arrays.drawRange(0, unread, setSlotBase, drawPointsInSegments);
    setUnread(false);
    first = unread;
  }
  if (beneath > 0 && setYield !== null) {
    setYield(1);
    pass.arrays.drawRange(first, beneath, setSlotBase, drawPointsInSegments);
    setYield(0);
    first += beneath;
  }
  pass.arrays.drawRange(first, count - first, setSlotBase, drawPointsInSegments);
}

/**
 * The texture units a point pass reads its per-point textures from: units 0
 * and 1 for the point looks (their programs' transparency and slot map,
 * bound as dummies), `INK_POINT_UNITS` for the density ink, whose own passes
 * bind units 0 to 3 (`rendering/ink/README.md`).
 */
const POINT_LOOK_UNITS = Object.freeze({ alpha: 0, slots: 1 });
const RASTER_TEXTURE_UNITS = Object.freeze([
  ...new Set([...Object.values(POINT_LOOK_UNITS), 0, 1, 2, 3, ...Object.values(INK_POINT_UNITS)]),
]);

/**
 * Put a reused context back into the state a new context starts in, for every
 * piece of state a pass relies on without setting (a pass that failed part
 * way may have left any of these behind).
 * @param {WebGL2RenderingContext} gl
 */
function resetRasterState(gl) {
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.bindVertexArray(null);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);
  gl.useProgram(null);
  gl.disable(gl.SCISSOR_TEST);
  gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
  gl.colorMask(true, true, true, true);
  gl.depthMask(true);
  gl.clearColor(0, 0, 0, 0);
  for (const unit of RASTER_TEXTURE_UNITS) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }
  gl.activeTexture(gl.TEXTURE0);
}

/**
 * The raster canvas, context and multisampled target for one pass.
 * @returns {{canvas: OffscreenCanvas, gl: WebGL2RenderingContext, multisample: ReturnType<typeof createSceneMsaaTarget>, programs: Map<string, WebGLProgram>}}
 */
function acquireRasterContext() {
  if (rasterContext !== null && !rasterContext.gl.isContextLost()) {
    resetRasterState(rasterContext.gl);
    return rasterContext;
  }
  if (rasterContext !== null) rasterContext.multisample.handleContextLost();
  if (typeof OffscreenCanvas !== 'function') {
    throw new Error(
      'Figure-export WebGL2 rasterization requires OffscreenCanvas.'
    );
  }
  // A minimal drawing buffer first, so hardware limits can be checked before
  // the requested export allocation is attempted.
  const canvas = new OffscreenCanvas(1, 1);
  const gl = getWebgl2Context(canvas);
  rasterContext = { canvas, gl, multisample: createSceneMsaaTarget(gl), programs: new Map() };
  return rasterContext;
}

/**
 * The raster context's program for these sources, compiled on first use and
 * kept for every later pass (`rasterContext`).
 *
 * @param {{gl: WebGL2RenderingContext, programs: Map<string, WebGLProgram>}} context
 * @param {string} vs
 * @param {string} fs
 * @returns {WebGLProgram}
 */
function rasterProgram(context, vs, fs) {
  const key = `${vs}\u0000${fs}`;
  let program = context.programs.get(key);
  if (program === undefined) {
    program = createProgram(context.gl, vs, fs);
    context.programs.set(key, program);
  }
  return program;
}

/**
 * @param {OffscreenCanvas} canvas
 * @returns {WebGL2RenderingContext}
 */
function getWebgl2Context(canvas) {
  let gl;
  try {
    gl = canvas.getContext('webgl2', {
      alpha: true,
      // Single-sampled, as the viewer's canvas: a pass that multisamples
      // draws into the viewer's own multisampled target
      // (`beginMultisampledPass`), whose sample count the attribute would
      // not promise.
      antialias: false,
      // Source-over blending stores premultiplied RGB in transparent pixels.
      // Publish that exact ownership to canvas compositing and PNG encoding;
      // declaring the buffer unpremultiplied would apply alpha a second time.
      premultipliedAlpha: true,
      // The frame leaves by `transferToImageBitmap`, which hands over the
      // drawing buffer; nothing reads it afterwards.
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance'
    });
  } catch (error) {
    throw new Error(
      `Figure-export WebGL2 context creation failed: ${error.message}`,
      { cause: error }
    );
  }
  if (!gl) {
    throw new Error('Figure export requires WebGL2 rasterization support.');
  }
  return gl;
}

/**
 * What this thread's raster context is (made if it is not yet): the renderer
 * and vendor it draws with, the attributes the browser granted (not those
 * asked for), and the samples a pass drawn with `antialias` draws with. The
 * point pass is the same code on the worker and on the page; two contexts
 * draw the same pixels only where these agree, so a comparison of the two
 * placements records them first (`figure-export.spec.mjs`).
 *
 * @param {boolean} antialias
 * @returns {{renderer: string, vendor: string, version: string, attributes: WebGLContextAttributes|null, samples: number, maxSamples: number}}
 */
export function describeRasterContext(antialias) {
  if (typeof antialias !== 'boolean') {
    throw new TypeError('A figure-export raster context is described for an exact antialiasing boolean.');
  }
  const { gl, multisample } = acquireRasterContext();
  const debug = gl.getExtension('WEBGL_debug_renderer_info');
  return {
    renderer: String(gl.getParameter(debug === null ? gl.RENDERER : debug.UNMASKED_RENDERER_WEBGL)),
    vendor: String(gl.getParameter(debug === null ? gl.VENDOR : debug.UNMASKED_VENDOR_WEBGL)),
    version: String(gl.getParameter(gl.VERSION)),
    attributes: gl.getContextAttributes(),
    samples: antialias ? multisample.getSampleCount() : 0,
    maxSamples: gl.getParameter(gl.MAX_SAMPLES),
  };
}

/**
 * Bind what a pass draws into: with `antialias`, the multisampled target the
 * viewer draws its scene into (`rendering/scene-msaa-target.js`: the same
 * sample count, formats and resolve), at the raster's size; without, the
 * canvas's own single-sampled buffer. A multisampled pass that cannot have
 * its target fails by name rather than drawing other edges than the screen.
 *
 * @param {WebGL2RenderingContext} gl
 * @param {ReturnType<typeof createSceneMsaaTarget>} multisample
 * @param {boolean} antialias
 * @param {number} width
 * @param {number} height
 */
function beginMultisampledPass(gl, multisample, antialias, width, height) {
  if (antialias && !multisample.isAvailable()) {
    throw new Error('The viewer draws multisampled, and this context cannot multisample the figure.');
  }
  multisample.setEnabled(antialias);
  multisample.beginFrame(width, height);
  const code = gl.getError();
  if (antialias && (!multisample.isMultisampledThisFrame() || code !== gl.NO_ERROR)) {
    throw new RangeError(
      `The multisampled ${width}×${height} figure raster could not be allocated on the GPU` +
      (code === gl.NO_ERROR ? '.' : ` (WebGL error 0x${code.toString(16)}).`)
    );
  }
}

/**
 * Whether this thread can draw an export: an OffscreenCanvas with a WebGL2
 * context. Measured once by the figure-export worker client, which draws on
 * the page where a worker cannot.
 *
 * @returns {boolean}
 */
export function webgl2RasterAvailable() {
  try {
    acquireRasterContext();
    return true;
  } catch {
    return false;
  }
}

/** Shrink a raster canvas after its pass: an export-sized buffer is not kept. */
function shrinkRasterCanvas(canvas) {
  canvas.width = 1;
  canvas.height = 1;
}


let spriteZoomLimit = null;

/**
 * The largest raster scale (export pixels per viewer pixel) at which every
 * sprite the viewer can draw still fits this GPU's point-size range
 * (`ALIASED_POINT_SIZE_RANGE`): a viewer sprite at the cap
 * (`POINT_SPRITE_MAX_PX`, or the GPU's own largest point where smaller,
 * rendering/point-sprite.js) drawn larger than the driver allows would be
 * clamped smaller than the view it reproduces. Read once, from the export
 * context of the thread that draws.
 *
 * @returns {number}
 */
export function exportSpriteZoomLimit() {
  if (spriteZoomLimit !== null) return spriteZoomLimit;
  const { gl } = acquireRasterContext();
  const driverMax = gpuPointSizeMax(gl);
  spriteZoomLimit = driverMax === null ? 1 : Math.max(1, driverMax / POINT_SPRITE_MAX_PX);
  return spriteZoomLimit;
}

/**
 * Column-major clip-space transform that maps the viewport sub-rectangle
 * `rect01` (normalized, top-left origin) onto the whole clip square.
 *
 * @param {{x: number, y: number, width: number, height: number}} rect01
 * @returns {Float32Array}
 */
export function viewRectClipTransform(rect01) {
  const sx = 1 / rect01.width;
  const sy = 1 / rect01.height;
  const centerX = 2 * (rect01.x + rect01.width / 2) - 1;
  const centerY = 1 - 2 * (rect01.y + rect01.height / 2);
  const out = new Float32Array(16);
  out[0] = sx;
  out[5] = sy;
  out[10] = 1;
  out[15] = 1;
  out[12] = -centerX * sx;
  out[13] = -centerY * sy;
  return out;
}

function multiplyMat4(a, b) {
  const out = new Float32Array(16);
  for (let column = 0; column < 4; column++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += a[k * 4 + row] * b[column * 4 + k];
      out[column * 4 + row] = sum;
    }
  }
  return out;
}

function configureExactDrawingBuffer(gl, canvas, width, height) {
  const viewportDims = gl.getParameter(gl.MAX_VIEWPORT_DIMS);
  const maxRenderbufferSize = gl.getParameter(gl.MAX_RENDERBUFFER_SIZE);
  if (
    !(viewportDims instanceof Int32Array) ||
    viewportDims.length < 2 ||
    !Number.isSafeInteger(maxRenderbufferSize) ||
    maxRenderbufferSize <= 0
  ) {
    throw new Error(
      'Figure-export WebGL2 hardware limits are unavailable.'
    );
  }
  const maxWidth = Math.min(viewportDims[0], maxRenderbufferSize);
  const maxHeight = Math.min(viewportDims[1], maxRenderbufferSize);
  if (width > maxWidth || height > maxHeight) {
    throw new RangeError(
      `Figure export ${width}×${height} exceeds this GPU's exact ` +
      `${maxWidth}×${maxHeight} raster limit.`
    );
  }
  canvas.width = width;
  canvas.height = height;
  if (
    gl.drawingBufferWidth !== width ||
    gl.drawingBufferHeight !== height
  ) {
    throw new RangeError(
      `Figure export could not allocate the exact ${width}×${height} ` +
      'WebGL2 drawing buffer.'
    );
  }
}

/**
 * The program the viewer draws this quality with at this dimension: a 1-D or
 * 2-D pass draws without depth and with the quality's no-depth fragment
 * shader (`NO_DEPTH_MAX_DIMENSION`), exactly as HighPerfRenderer does; the
 * density ink draws its point program (`INK_VS`, `INK_FS`) with no depth.
 */
function pickShaderSources(shaderQuality, dimension) {
  const depth = dimension > NO_DEPTH_MAX_DIMENSION;
  // The ink sums and needs no depth in any dimension (`InkPass.begin`).
  if (shaderQuality === 'ink') {
    return { vs: INK_VS, fs: INK_FS, quality: 'ink', depth: false };
  }
  if (shaderQuality === 'ultralight') {
    return { vs: HP_VS_LIGHT, fs: HP_FS_ULTRALIGHT, quality: 'ultralight', depth };
  }
  if (shaderQuality === 'light') {
    return {
      vs: HP_VS_LIGHT,
      fs: depth ? HP_FS_LIGHT : HP_FS_LIGHT_NO_DEPTH,
      quality: 'light',
      depth,
    };
  }
  if (shaderQuality === 'full') {
    return {
      vs: HP_VS_FULL,
      fs: depth ? HP_FS_FULL : HP_FS_FULL_NO_DEPTH,
      quality: 'full',
      depth,
    };
  }
  if (shaderQuality === 'sculpted') {
    return {
      vs: HP_VS_FULL,
      fs: depth ? HP_FS_SCULPTED : HP_FS_SCULPTED_NO_DEPTH,
      quality: 'sculpted',
      depth,
    };
  }
  throw new RangeError(
    `Figure-export shaderQuality must be ${describeShaderQualities()}.`
  );
}

/**
 * Pack colors into a new Uint8Array so we can:
 * - inject transparency into alpha channel (a cell's color carries no
 *   visibility; a marker's alpha byte is its opacity: `colorAlpha`)
 * - optionally apply selection emphasis (mute non-selected)
 * - compact an active LOD membership before GPU upload/draw
 *
 * Fog is owned by the exact presented render state. Recomputing it here would
 * add a redundant O(N) scan for every pane, format, and DPI and can disagree
 * with snapshot bounds used by the interactive renderer.
 *
 * @param {object} options
 * @param {Float32Array} options.positions - `dimension` values per point
 * @param {1|2|3} options.dimension - Components per position; the packed
 *   positions keep it, and the shader's vec3 input receives 0 for the rest.
 * @param {Uint8Array} options.colors
 * @param {'layer'|'opacity'} options.colorAlpha - What the colors' alpha
 *   byte is (`requireColorAlphaMeaning`): the cells' layer (beneath cells
 *   lead, counted in `beneath`) or a marker's opacity.
 * @param {Uint8Array|null} options.transparency
 * @param {import('../../../../../rendering/high-perf/renderer-contracts.js').LodMembership|null} [options.lodMembership]
 * @param {Uint32Array|null} [options.drawOrder] - The pane's full-detail draw
 *   order (`drawnSequence`); null draws in source order.
 * @param {Uint8Array|Float32Array|null} options.highlightArray
 * @param {boolean} options.emphasizeSelection
 * @param {number} options.selectionMutedOpacity
 * @param {number} [options.alphaThreshold]
 * @param {FigurePointLayers|null} [options.pointLayers] - Cells not read take
 *   its color and lead the sequence; the read layers hold every read cell
 *   when the pane drew them at every level.
 * @returns {{ positions: Float32Array; colors: Uint8Array; count: number; unread: number; beneath: number; dimension: number }}
 */
function packBuffers({
  positions,
  dimension,
  colors,
  colorAlpha,
  transparency,
  lodMembership,
  drawOrder,
  highlightArray,
  emphasizeSelection,
  selectionMutedOpacity,
  alphaThreshold,
  pointLayers = null,
}) {
  const alphaIsLayer = requireColorAlphaMeaning(colorAlpha, 'Figure-export packed colors') === 'layer';
  const n = positions.length / dimension;
  const admittedIndices = drawnSequence(lodMembership, drawOrder, alphaIsLayer ? colors : null, pointLayers?.readEveryLevel === true);
  const unreadRgb = pointLayers === null ? null : pointLayers.unreadColor.map(channel => Math.round(channel * 255));
  const zeroRgb = pointLayers === null ? null : pointLayers.zeroColor.map(channel => Math.round(channel * 255));
  const admittedCount = admittedIndices?.length ?? n;

  const outPositions = admittedIndices === null
    ? positions
    : allocateLargeArray(Float32Array, admittedCount * dimension);
  const outColors = allocateLargeArray(Uint8Array, admittedCount * 4);

  const mutedAlpha = selectionMutedOpacity;
  let cursor = 0;
  // The layers lead the sequence bottom first (`drawnSequence`): cells not
  // read, then the gray beneath.
  let unread = 0;
  let beneath = 0;

  for (
    let candidateIndex = 0;
    candidateIndex < admittedCount;
    candidateIndex++
  ) {
    const i = admittedIndices === null
      ? candidateIndex
      : admittedIndices[candidateIndex];
    const pi = i * dimension;

    const ci = i * 4;
    const outPi = cursor * dimension;
    const outCi = cursor * 4;
    let r = colors[ci];
    let g = colors[ci + 1];
    let b = colors[ci + 2];
    const layer = colors[ci + 3];
    if (alphaIsLayer && layer === UNREAD_ALPHA_BYTE) {
      unread++;
      if (unreadRgb !== null) {
        r = unreadRgb[0];
        g = unreadRgb[1];
        b = unreadRgb[2];
      }
    } else if (alphaIsLayer && layer === BENEATH_ALPHA_BYTE) {
      beneath++;
      // The gray of the cells with no value, made from the figure's paper.
      if (zeroRgb !== null) {
        r = zeroRgb[0];
        g = zeroRgb[1];
        b = zeroRgb[2];
      }
    }

    // Visibility is the transparency (null: a cell shown, a marker at the
    // opacity of its alpha byte).
    const baseAlpha = transparency !== null
      ? transparency[i]
      : (alphaIsLayer ? 1 : layer / 255);
    let a = baseAlpha;

    if (admittedIndices !== null) {
      for (let axis = 0; axis < dimension; axis++) {
        outPositions[outPi + axis] = positions[pi + axis];
      }
    }

    if (
      emphasizeSelection &&
      highlightArray !== null &&
      highlightArray[i] < MIN_VISIBLE_ALPHA_BYTE
    ) {
      r = 160;
      g = 160;
      b = 160;
      a *= mutedAlpha;
    }

    if (a < alphaThreshold) a = 0;
    const ao = Math.round(a * 255);

    outColors[outCi] = r;
    outColors[outCi + 1] = g;
    outColors[outCi + 2] = b;
    outColors[outCi + 3] = ao;
    cursor++;
  }

  return {
    positions: outPositions,
    colors: outColors,
    count: admittedCount,
    unread,
    beneath,
    dimension
  };
}

/**
 * The density ink's record for one pass (`RasterInk`), checked: null exactly
 * for a look that is not the ink.
 *
 * @param {unknown} ink
 * @param {string} quality
 * @param {number} pointCount
 * @returns {RasterInk|null}
 */
function requireRasterInk(ink, quality, pointCount) {
  const inks = SHADER_QUALITY_TRAITS[quality].ink;
  if (!inks) {
    if (ink !== null) {
      throw new TypeError(`Figure-export renderState.ink is null for the ${quality} look, which draws no ink.`);
    }
    return null;
  }
  if (ink === null || typeof ink !== 'object') {
    throw new TypeError('Figure-export renderState.ink is the density ink\'s record for the ink look.');
  }
  const record = /** @type {RasterInk} */ (ink);
  requireInkStrength(record.strength);
  requireInkMix(record.mix);
  if (typeof record.neutral !== 'boolean') {
    throw new TypeError('Figure-export renderState.ink.neutral is an exact boolean.');
  }
  for (const key of ['sizeMultiplier', 'readSizeMultiplier']) {
    if (!(Number.isFinite(record[key]) && record[key] > 0)) {
      throw new RangeError(`Figure-export renderState.ink.${key} is a finite number above 0.`);
    }
  }
  const byValues = record.mix === 'values';
  if (byValues !== (record.values !== null) || byValues !== (record.colorMap !== null)) {
    throw new TypeError('Figure-export renderState.ink holds a colour map and each cell\'s position on it for the mix of values, and only then.');
  }
  if (byValues && (!(record.values instanceof Float32Array) || record.values.length !== pointCount)) {
    throw new TypeError('Figure-export renderState.ink.values is one Float32 a point.');
  }
  return record;
}

/**
 * The cells a density-ink pass draws, packed in the pane's draw order
 * (`drawnSequence`): the cells not read lead, the rest follow. A cell keeps
 * its colors' alpha byte, which is its layer for the ink
 * (`rendering/alpha-visibility.js`); a cell not shown is left out (on
 * screen it draws nothing), and with the selection emphasized a cell not
 * selected is drawn as the grey beneath (the ink has no per-cell opacity to
 * mute it by). Each cell's position on the colour map goes with it, in the
 * same order, for the mix of values.
 *
 * @param {object} options
 * @param {Float32Array} options.positions
 * @param {1|2|3} options.dimension
 * @param {Uint8Array} options.colors
 * @param {Uint8Array|null} options.transparency
 * @param {import('../../../../../rendering/high-perf/renderer-contracts.js').LodMembership|null} options.lodMembership
 * @param {Uint32Array|null} options.drawOrder
 * @param {Uint8Array|null} options.highlightArray
 * @param {boolean} options.emphasizeSelection
 * @param {number} options.alphaThreshold
 * @param {FigurePointLayers|null} options.pointLayers
 * @param {Float32Array|null} options.values
 * @returns {{positions: Float32Array, colors: Uint8Array, values: Float32Array|null, count: number, unread: number, dimension: number}}
 */
function packInkBuffers({
  positions,
  dimension,
  colors,
  transparency,
  lodMembership,
  drawOrder,
  highlightArray,
  emphasizeSelection,
  alphaThreshold,
  pointLayers,
  values,
}) {
  const sequence = drawnSequence(lodMembership, drawOrder, colors, pointLayers?.readEveryLevel === true);
  const candidates = sequence?.length ?? positions.length / dimension;
  const outPositions = allocateLargeArray(Float32Array, candidates * dimension);
  const outColors = allocateLargeArray(Uint8Array, candidates * 4);
  const outValues = values === null ? null : allocateLargeArray(Float32Array, candidates);
  let count = 0;
  let unread = 0;
  for (let candidate = 0; candidate < candidates; candidate++) {
    const i = sequence === null ? candidate : sequence[candidate];
    if (transparency !== null && transparency[i] < alphaThreshold) continue;
    const ci = i * 4;
    let layer = colors[ci + 3];
    if (layer === UNREAD_ALPHA_BYTE) {
      unread++;
    } else if (emphasizeSelection && highlightArray !== null && highlightArray[i] < MIN_VISIBLE_ALPHA_BYTE) {
      layer = BENEATH_ALPHA_BYTE;
    }
    for (let axis = 0; axis < dimension; axis++) {
      outPositions[count * dimension + axis] = positions[i * dimension + axis];
    }
    const co = count * 4;
    outColors[co] = colors[ci];
    outColors[co + 1] = colors[ci + 1];
    outColors[co + 2] = colors[ci + 2];
    outColors[co + 3] = layer;
    if (outValues !== null) outValues[count] = /** @type {Float32Array} */ (values)[i];
    count++;
  }
  return {
    positions: outPositions.subarray(0, count * dimension),
    colors: outColors.subarray(0, count * 4),
    values: outValues === null ? null : outValues.subarray(0, count),
    count,
    unread,
    dimension,
  };
}

/**
 * The weights of a density-ink pass's layers (`inkPassWeights`), as the
 * pane weighs them: every one of its `pointCount` cells, the points its
 * level draws, the cells read, and whether the read cells were drawn from
 * their own list (`readEveryLevel`: every read cell, whatever the level) or
 * as the level's share of them.
 *
 * @param {RasterInk} ink
 * @param {Uint8Array} colors
 * @param {number} pointCount
 * @param {import('../../../../../rendering/high-perf/renderer-contracts.js').LodMembership|null} lodMembership
 * @param {FigurePointLayers|null} pointLayers
 */
function rasterInkWeights(ink, colors, pointCount, lodMembership, pointLayers) {
  const drawn = lodMembership?.count ?? pointCount;
  const readCells = pointCount - colorLayersOf(colors).unread;
  return inkPassWeights({
    cells: pointCount,
    drawn,
    sizeMultiplier: ink.sizeMultiplier,
    readCells,
    readDrawn: pointLayers?.readEveryLevel === true ? readCells : readCells * drawn / pointCount,
    readSizeMultiplier: ink.readSizeMultiplier,
  });
}

/**
 * Draw a density-ink pass as the pane draws it (`HighPerfRenderer`
 * `_drawPoints` with `InkLook`): its targets the frame's size, the cells
 * not read at the level's weight and size, then the rest at the read
 * cells' (`inkPassWeights`), every one into the ink's sums in the pane's
 * order, then the ink resolved over the frame with the person's strength,
 * the pane's mix and the layer colours of the figure's background
 * (`InkPass.end`). The ink program is in use with its other uniforms set.
 *
 * @param {WebGL2RenderingContext} gl
 * @param {InkPass} inkPass
 * @param {object} draw
 * @param {{arrays: SegmentedVertexArray}} draw.pass - The packed points on the GPU.
 * @param {{count: number, unread: number}} draw.packed
 * @param {RasterInk} draw.ink
 * @param {import('../../../../../rendering/ink/ink-weights.js').InkPassWeights} draw.weights
 * @param {ArrayLike<number>} draw.background - The figure's background (sRGB, 0..1).
 * @param {number} draw.width
 * @param {number} draw.height
 * @param {(weight: number) => void} draw.setWeight
 * @param {(unread: boolean) => void} draw.setPointSize
 * @param {(first: number) => void} draw.setSlotBase
 */
function drawInkPass(gl, inkPass, { pass, packed, ink, weights, background, width, height, setWeight, setPointSize, setSlotBase }) {
  inkPass.resize(width, height);
  const code = gl.getError();
  if (code !== gl.NO_ERROR) {
    throw new RangeError(
      `The density ink's targets for ${width}×${height} pixels (${formatBytes(inkPass.bytes)}) could not be allocated on the GPU (WebGL error 0x${code.toString(16)}).`
    );
  }
  // The read cells stand for every cell while some are not read; with
  // every cell read both weights are one. A pass of unread cells sets its
  // own weight, then the read cells'.
  if (packed.unread === 0) setWeight(weights.read);
  inkPass.begin();
  try {
    drawPointPass(pass, packed.count, { unread: packed.unread, beneath: 0 }, {
      setUnread: unread => {
        setWeight(unread ? weights.lower : weights.read);
        setPointSize(unread);
      },
      setSlotBase,
    });
    inkPass.end({
      strength: ink.strength,
      readShare: weights.readShare,
      zeroColor: zeroCellColor(background),
      unreadColor: unreadCellColor(background),
      neutralInk: ink.neutral ? neutralInkColor(background) : null,
      mix: ink.mix,
      colorMap: ink.colorMap,
    });
  } catch (error) {
    inkPass.cancel();
    throw error;
  }
}

/**
 * Render a point cloud into a WebGL2 canvas using viewer shader variants.
 *
 * @param {object} options
 * @param {Float32Array|null} options.positions - `dimension` values per point
 * @param {1|2|3} options.dimension - The view's dimension level
 * @param {Uint8Array|null} options.colors
 * @param {Uint8Array|null} [options.transparency]
 * @param {import('../../../../../rendering/high-perf/renderer-contracts.js').LodMembership|null} [options.lodMembership]
 * @param {Uint32Array|null} [options.drawOrder] - The pane's full-detail draw
 *   order (`drawnSequence`); null draws in source order.
 * @param {RenderStateForWebgl|null} options.renderState
 * @param {number} options.outputWidthPx - target canvas width (pixels)
 * @param {number} options.outputHeightPx - target canvas height (pixels)
 * @param {number} options.pointSizePx - diameter in output pixels
 * @param {{ positions: Float32Array|null; colors: Uint8Array|null; transparency?: Uint8Array|null; lodMembership?: import('../../../../../rendering/high-perf/renderer-contracts.js').LodMembership|null; pointSizePx: number; alphaThreshold?: number } | null} [options.overlayPoints]
 * @param {Uint8Array|Float32Array|null} [options.highlightArray]
 * @param {boolean} [options.emphasizeSelection=false]
 * @param {number} [options.selectionMutedOpacity=0.15]
 * @param {number} [options.alphaThreshold=0.01]
 * @param {ArrayLike<number>|null} [options.paper] - The opaque colour the
 *   pass is drawn over (sRGB, 0..1) when nothing but it lies beneath the
 *   plot; null draws over transparent, for the page to composite. Every look
 *   blends (and the density ink resolves) over it as the screen does over
 *   its background: composited over transparent and then over the paper on a
 *   2D canvas, the 8-bit premultiplied pixels round apart from the screen's.
 * @param {{x: number, y: number, width: number, height: number}} options.viewRect01
 *   The figure's source (`sourceRect01` in `plot-fit.js`): the whole
 *   viewport `{0, 0, 1, 1}` or the framing crop (normalized, top-left
 *   origin), drawn over the whole output at the output's resolution -- a
 *   cropped figure at its own pixels rather than a magnified part of the
 *   whole view, and never letterboxed. The caller sizes the output to the
 *   source's aspect (`planPlotRaster`) and scales point sizes by the same
 *   zoom.
 * @returns {ImageBitmap} The frame, `outputWidthPx` × `outputHeightPx`, with
 *   premultiplied alpha; the caller owns it and closes it.
 */
/**
 * The largest sprite this export may ask the shader to draw: the cap the
 * viewer drew the pane with (`renderState.pointSizeMax`), times the raster's
 * scale, within this GPU's largest point.
 *
 * @param {WebGL2RenderingContext} gl
 * @param {number} viewerCap - the pane's `pointSizeMax`, in viewport pixels.
 * @param {number} rasterScale - export pixels per source viewport pixel.
 * @returns {number}
 */
function exportPointSizeMax(gl, viewerCap, rasterScale) {
  const scaled = viewerCap * Math.max(1, rasterScale);
  const driverMax = gpuPointSizeMax(gl);
  return driverMax === null ? scaled : Math.min(scaled, driverMax);
}

export function rasterizePointsWebgl({
  positions,
  dimension,
  colors,
  transparency = null,
  lodMembership = null,
  drawOrder = null,
  renderState,
  outputWidthPx,
  outputHeightPx,
  pointSizePx,
  overlayPoints = null,
  highlightArray = null,
  emphasizeSelection = false,
  selectionMutedOpacity = 0.15,
  alphaThreshold = DEFAULT_ALPHA_THRESHOLD,
  viewRect01,
  pointLayers = null,
  paper = null,
}) {
  requireFigurePointLayers(pointLayers, 'Figure-export point layers');
  if (paper !== null && !(
    (Array.isArray(paper) || paper instanceof Float32Array)
    && paper.length === 3
    && Array.from(paper).every(channel => channel >= 0 && channel <= 1)
  )) {
    throw new TypeError('Figure-export paper is null or three channels from 0 to 1.');
  }
  if (!renderState || typeof renderState !== 'object') {
    throw new TypeError('Figure-export renderState is required.');
  }
  if (dimension !== 1 && dimension !== 2 && dimension !== 3) {
    throw new RangeError(
      'Figure-export position dimension must be exactly 1, 2, or 3.'
    );
  }
  if (
    !(positions instanceof Float32Array) ||
    positions.length % dimension !== 0
  ) {
    throw new TypeError(
      'Figure-export positions must be a Float32Array with dimension values per point.'
    );
  }
  const pointCount = positions.length / dimension;
  assertLodMembership(lodMembership, { pointCount });
  assertDrawOrder(drawOrder, { pointCount });
  if (!(colors instanceof Uint8Array) || colors.length !== pointCount * 4) {
    throw new TypeError(
      'Figure-export colors must be a Uint8Array with exactly four values per point.'
    );
  }
  if (
    transparency !== null &&
    (!(transparency instanceof Uint8Array) || transparency.length !== pointCount)
  ) {
    throw new TypeError(
      'Figure-export transparency must be null or one Uint8 value per point.'
    );
  }
  if (
    highlightArray !== null &&
    (!(highlightArray instanceof Uint8Array) || highlightArray.length !== pointCount)
  ) {
    throw new TypeError(
      'Figure-export highlightArray must be null or one Uint8 value per point.'
    );
  }
  for (const key of ['mvpMatrix', 'viewMatrix', 'modelMatrix', 'projectionMatrix']) {
    if (
      !(renderState[key] instanceof Float32Array) ||
      renderState[key].length !== 16
    ) {
      throw new TypeError(
        `Figure-export renderState.${key} must be a 16-value Float32Array.`
      );
    }
  }
  for (const key of [
    'fov',
    'pointSize',
    'sizeAttenuation',
    'lightingStrength',
    'fogDensity',
    'fogNear',
    'fogFar'
  ]) {
    if (!Number.isFinite(renderState[key])) {
      throw new TypeError(
        `Figure-export renderState.${key} must be a finite number.`
      );
    }
  }
  if (typeof renderState.antialias !== 'boolean') {
    throw new TypeError(
      'Figure-export renderState.antialias must be an exact boolean.'
    );
  }
  if (
    renderState.fogNear < 0 ||
    renderState.fogFar < renderState.fogNear
  ) {
    throw new RangeError(
      'Figure-export renderState fog range must satisfy 0 <= fogNear <= fogFar.'
    );
  }
  for (const key of ['viewportWidth', 'viewportHeight']) {
    if (!Number.isInteger(renderState[key]) || renderState[key] <= 0) {
      throw new RangeError(
        `Figure-export renderState.${key} must be a positive integer.`
      );
    }
  }
  for (const key of ['fogColor', 'lightDir', 'cameraPosition']) {
    const value = renderState[key];
    if (
      !(Array.isArray(value) || value instanceof Float32Array) ||
      value.length !== 3 ||
      Array.from(value).some((entry) => !Number.isFinite(entry))
    ) {
      throw new TypeError(
        `Figure-export renderState.${key} must contain exactly three finite numbers.`
      );
    }
  }
  // The sprite cap the pane drew with (rendering/point-sprite.js), checked
  // here as every other field is: a pass without it would ask the driver for
  // a NaN cap.
  if (!Number.isFinite(renderState.pointSizeMax) || renderState.pointSizeMax <= 0) {
    throw new RangeError(
      'Figure-export renderState.pointSizeMax must be a finite positive number.'
    );
  }
  pickShaderSources(renderState.shaderQuality, dimension);
  const ink = requireRasterInk(renderState.ink, renderState.shaderQuality, pointCount);
  for (const [name, value] of [
    ['outputWidthPx', outputWidthPx],
    ['outputHeightPx', outputHeightPx]
  ]) {
    if (!Number.isInteger(value) || value <= 0) {
      throw new RangeError(`Figure-export ${name} must be a positive integer.`);
    }
  }
  if (!Number.isFinite(pointSizePx) || pointSizePx <= 0) {
    throw new RangeError('Figure-export pointSizePx must be a finite positive number.');
  }
  if (typeof emphasizeSelection !== 'boolean') {
    throw new TypeError('Figure-export emphasizeSelection must be a boolean.');
  }
  if (
    !Number.isFinite(selectionMutedOpacity) ||
    selectionMutedOpacity < 0 ||
    selectionMutedOpacity > 1
  ) {
    throw new RangeError(
      'Figure-export selectionMutedOpacity must be between 0 and 1.'
    );
  }
  if (!Number.isFinite(alphaThreshold) || alphaThreshold < 0 || alphaThreshold > 1) {
    throw new RangeError('Figure-export alphaThreshold must be between 0 and 1.');
  }

  // The source the raster shows: the whole viewport `{0, 0, 1, 1}` or the
  // framing crop. Always a rectangle; there is no letterboxed default.
  const viewRect = assertNormalizedRect01(viewRect01, 'Figure-export raster viewRect01');

  const packed = ink === null ? packBuffers({
    positions,
    dimension,
    colors,
    // The cells' colors: the alpha byte is their layer.
    colorAlpha: 'layer',
    transparency,
    lodMembership,
    drawOrder,
    highlightArray,
    emphasizeSelection,
    selectionMutedOpacity,
    alphaThreshold,
    pointLayers,
  }) : packInkBuffers({
    positions,
    dimension,
    colors,
    transparency,
    lodMembership,
    drawOrder,
    highlightArray,
    emphasizeSelection,
    alphaThreshold,
    pointLayers,
    values: ink.values,
  });
  const outW = outputWidthPx;
  const outH = outputHeightPx;
  const context = acquireRasterContext();
  const { canvas, gl, multisample } = context;
  try {
    configureExactDrawingBuffer(gl, canvas, outW, outH);
  } catch (error) {
    shrinkRasterCanvas(canvas);
    throw error;
  }

  const { vs, fs, quality, depth } = pickShaderSources(
    renderState.shaderQuality,
    dimension
  );

  /** @type {WebGLProgram|null} */
  let program = null;
  /** @type {WebGLProgram|null} */
  let highlightProgram = null;
  /** The passes' segmented stores and vertex arrays (`uploadPointPass`). */
  const passes = [];
  /** @type {WebGLTexture|null} */
  let dummyAlphaTex = null;
  /** @type {WebGLTexture|null} */
  let dummyLodIndexTex = null;
  /** The density ink's passes, and its cells' positions on the colour map. */
  /** @type {InkPass|null} */
  let inkPass = null;
  /** @type {WebGLTexture|null} */
  let inkValuesTex = null;
  /** @type {WebGLProgram|null} */
  let centroidProgram = null;
  /** @type {Error|null} */
  let rasterizationError = null;

  try {
    beginMultisampledPass(gl, multisample, renderState.antialias, outW, outH);
    program = rasterProgram(context, vs, fs);
    gl.useProgram(program);

    // GL state matches HighPerfRenderer: depth for a 3-D pass, none for a
    // 1-D or 2-D one.
    if (depth) {
      gl.enable(gl.DEPTH_TEST);
    } else {
      gl.disable(gl.DEPTH_TEST);
    }
    gl.depthFunc(gl.LEQUAL);
    configureStraightAlphaBlending(gl);

    if (paper === null) gl.clearColor(0, 0, 0, 0);
    else gl.clearColor(paper[0], paper[1], paper[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const srcViewportW = renderState.viewportWidth;
    const srcViewportH = renderState.viewportHeight;

    // The source (the view, or the framing crop) fills the canvas: the
    // projection is mapped onto it in clip space, so every point is placed
    // and drawn at this raster's own resolution. `s` is export pixels per
    // viewer pixel.
    const s = Math.min(
      outW / (viewRect.width * srcViewportW),
      outH / (viewRect.height * srcViewportH)
    );
    const zoom = viewRectClipTransform(viewRect);
    const mvpMatrix = multiplyMat4(zoom, renderState.mvpMatrix);
    const projectionMatrix = multiplyMat4(zoom, renderState.projectionMatrix);
    gl.viewport(0, 0, outW, outH);

    // Positions and colors as separate segmented stores.
    // A cell its embedding does not place (NaN positions) goes up as the
    // stand-in the vertex shader rejects (`unplaced-positions.js`).
    const pointPass = uploadPointPass(gl, positionsForGpu(packed.positions, packed.dimension), packed.dimension, packed.colors, packed.count, 'Figure-export point');
    passes.push(pointPass);

    // Uniform helpers.
    const u = (name) => gl.getUniformLocation(program, name);
    const setMat4 = (loc, mat) => { if (loc) gl.uniformMatrix4fv(loc, false, mat); };
    const setF1 = (loc, v) => { if (loc) gl.uniform1f(loc, v); };
    const setI1 = (loc, v) => { if (loc) gl.uniform1i(loc, v); };
    const setV3 = (loc, v) => { if (loc && v) gl.uniform3fv(loc, v); };

    const fov = renderState.fov;
    const sizeAttenuation = renderState.sizeAttenuation;
    const pointSize = pointSizePx;
    // IMPORTANT: The point scale is derived from the SOURCE viewport height.
    //
    // A viewer pixel is `s` export pixels everywhere in this raster. To
    // produce a *scaled copy* of what the user sees (WYSIWYG), the caller
    // scales u_pointSize by the raster's zoom and the projection factor stays
    // the interactive viewer's own.
    const shaderFrame = {
      modelView: new Float32Array(16),
      halfDir: new Float32Array(3),
    };
    const pointScale = writePointShaderFrame(
      shaderFrame,
      renderState.viewMatrix,
      renderState.modelMatrix,
      renderState.lightDir,
      srcViewportH,
      fov
    );

    setMat4(u('u_mvpMatrix'), mvpMatrix);
    setMat4(u('u_modelViewMatrix'), shaderFrame.modelView);
    setMat4(u('u_projectionMatrix'), projectionMatrix);

    // The point pass's size uniform: its layers set it again (`drawPointPass`).
    const pointSizeUniform = u('u_pointSize');
    setF1(pointSizeUniform, pointSize);
    // The shader caps a sprite at the viewer's cap (rendering/point-sprite.js)
    // of whatever it is drawing into. This raster is `s` times the screen, so
    // a point the viewer clamps at the cap must clamp at `s` times it here, or
    // it would occupy a smaller fraction of the exported image than of the
    // view it reproduces. Reachable in an ordinary 3D close-up: with
    // attenuation the size grows as 1/eyeDepth.
    //
    // The driver's own maximum bounds it, because asking for a larger sprite
    // than ALIASED_POINT_SIZE_RANGE allows is undefined rather than clamped.
    const pointSizeMax = exportPointSizeMax(gl, renderState.pointSizeMax, s);
    setF1(u('u_pointSizeMax'), pointSizeMax);
    setF1(u('u_sizeAttenuation'), sizeAttenuation);
    setF1(u('u_pointScale'), pointScale);

    // Disable alpha texture paths for export; alpha is baked into vertex colors.
    // IMPORTANT: Even when disabled, we must bind dummy textures to avoid WebGL errors.
    // The shader uses sampler2DArray (float) for u_alphaTex and usampler2DArray (uint)
    // for u_lodIndexTex. If both samplers default to texture unit 0, WebGL throws:
    // "Two textures of different types use the same sampler location"
    setI1(u('u_useAlphaTex'), 0);
    setI1(u('u_orderedSlots'), 0);

    // Create and bind dummy textures to separate texture units to prevent type conflicts.
    // IMPORTANT: Configure filters/wraps so textures are "complete" (no mipmaps required),
    // otherwise some browsers will fail the draw even if the texture path is disabled.
    // The point looks read them on units 0 and 1; the density ink on its own
    // units, clear of the ones its passes bind (`INK_POINT_UNITS`).
    const units = ink === null ? POINT_LOOK_UNITS : INK_POINT_UNITS;
    //
    // A dummy normalized texture for u_alphaTex (sampler2DArray)
    dummyAlphaTex = gl.createTexture();
    if (!dummyAlphaTex) {
      throw new Error('Figure-export dummy alpha-texture allocation failed.');
    }
    gl.activeTexture(gl.TEXTURE0 + units.alpha);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, dummyAlphaTex);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.R8, 1, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array([255]));
    const alphaTexLoc = u('u_alphaTex');
    if (alphaTexLoc) gl.uniform1i(alphaTexLoc, units.alpha);

    // A dummy integer texture for u_lodIndexTex (usampler2DArray)
    dummyLodIndexTex = gl.createTexture();
    if (!dummyLodIndexTex) {
      throw new Error('Figure-export dummy LOD-texture allocation failed.');
    }
    gl.activeTexture(gl.TEXTURE0 + units.slots);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, dummyLodIndexTex);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.R32UI, 1, 1, 1, 0, gl.RED_INTEGER, gl.UNSIGNED_INT, new Uint32Array([0]));
    const lodIndexTexLoc = u('u_lodIndexTex');
    if (lodIndexTexLoc) gl.uniform1i(lodIndexTexLoc, units.slots);

    if (ink !== null) {
      // Each drawn point's position on the colour map, in the packed order,
      // so a point reads its own texel (`u_orderedSlots` 0: the slot is the
      // index). Colours read nothing there: a complete texture of the
      // sampler's type stands in.
      gl.activeTexture(gl.TEXTURE0 + INK_POINT_UNITS.values);
      if (packed.values !== null && packed.count > 0) {
        const plan = planLinearTextureFor(gl, packed.count);
        inkValuesTex = gl.createTexture();
        if (!inkValuesTex) throw new Error('Figure-export ink colour-map positions could not be allocated.');
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, inkValuesTex);
        allocateLinearTexture(gl, gl.R32F, plan);
        writeLinearTextureRows(gl, plan, gl.RED, gl.FLOAT, packed.values, 1);
        const code = gl.getError();
        if (code !== gl.NO_ERROR) {
          throw new RangeError(`The colour-map positions of ${formatCountOf(packed.count, 'point')} could not be stored on the GPU (WebGL error 0x${code.toString(16)}).`);
        }
        setLinearLayoutUniform(gl, u('u_valueLayout'), plan);
      } else {
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, dummyAlphaTex);
      }
      setI1(u('u_valueTex'), INK_POINT_UNITS.values);
      setI1(u('u_inkMix'), INK_MIXES[ink.mix]);
    }

    const fogNear = renderState.fogNear;
    const fogFar = renderState.fogFar;
    const fogDensity = renderState.fogDensity;
    const lightingStrength = renderState.lightingStrength;
    const lightDir = renderState.lightDir;

    if (SHADER_QUALITY_TRAITS[quality].fog) {
      writeFogUniforms(gl, u('u_fogNear'), u('u_fogScale'), fogDensity, fogNear, fogFar);
    }
    if (SHADER_QUALITY_TRAITS[quality].sphere) {
      setF1(u('u_lightingStrength'), lightingStrength);
      setV3(u('u_lightDir'), lightDir);
      setV3(u('u_halfDir'), shaderFrame.halfDir);
      setF1(u('u_invCenterShade'), shaderFrame.invCenterShade);
      // Only an opaque (sculpted) point mixes toward the fog color, which a
      // figure sets to its paper.
      setV3(u('u_fogColor'), renderState.fogColor);
    }

    // An opaque program's depth pass draws without blending and, where the
    // pass multisamples, turns its edge coverage into a sample mask, exactly
    // as HighPerfRenderer does (`enterOpaquePointBlending`).
    const opaquePass = quality === 'sculpted' && depth;
    if (opaquePass) {
      const multisampled = multisample.isMultisampledThisFrame();
      enterOpaquePointBlending(gl, multisampled);
      setF1(u('u_coverageFloor'), multisampled ? 0 : 0.5);
    }

    setI1(u('u_drawPass'), 0);
    // A kept program holds what the last pass left; a failed pass may have
    // left its cells yielding.
    setI1(u('u_yieldDepth'), 0);
    // The cells read are drawn at their own size while some are not read
    // (`readScale`); the cells not read flat, without depth writes, beneath.
    const readPointSize = pointSize * (pointLayers === null ? 1 : pointLayers.readScale);
    if (packed.unread > 0) setF1(pointSizeUniform, readPointSize);
    if (ink === null) {
      drawPointPass(pointPass, packed.count, packed, {
        setYield: value => setI1(u('u_yieldDepth'), value),
        setUnread: unread => {
          setF1(pointSizeUniform, unread ? pointSize : readPointSize);
          if (SHADER_QUALITY_TRAITS[quality].sphere) setF1(u('u_lightingStrength'), unread ? 0 : lightingStrength);
          if (depth) gl.depthMask(!unread);
        },
      });
    } else if (packed.count > 0) {
      // Nothing drawn resolves to no ink at all: the frame is left as it is.
      inkPass = new InkPass(gl);
      drawInkPass(gl, inkPass, {
        pass: pointPass,
        packed,
        ink,
        weights: rasterInkWeights(ink, colors, pointCount, lodMembership, pointLayers),
        background: renderState.bgColor,
        width: outW,
        height: outH,
        setWeight: weight => setF1(u('u_inkWeight'), weight),
        setPointSize: unread => setF1(pointSizeUniform, unread ? pointSize : readPointSize),
        setSlotBase: first => setI1(u('u_slotBase'), first),
      });
    }

    // Optional overlay pass (e.g., centroid points rendered larger on top).
    if (overlayPoints !== null) {
      if (!overlayPoints || typeof overlayPoints !== 'object') {
        throw new TypeError('Figure-export overlayPoints must be null or an object.');
      }
      const overlayCount = overlayPoints.positions?.length / 3;
      if (
        !(overlayPoints.positions instanceof Float32Array) ||
        overlayPoints.positions.length === 0 ||
        overlayPoints.positions.length % 3 !== 0 ||
        !(overlayPoints.colors instanceof Uint8Array) ||
        overlayPoints.colors.length !== overlayCount * 4
      ) {
        throw new TypeError(
          'Figure-export overlayPoints require exact Float32 XYZ and Uint8 RGBA arrays.'
        );
      }
      if (!Number.isFinite(overlayPoints.pointSizePx) || overlayPoints.pointSizePx <= 0) {
        throw new RangeError(
          'Figure-export overlayPoints.pointSizePx must be a finite positive number.'
        );
      }
      const overlayLodMembership = overlayPoints.lodMembership ?? null;
      assertLodMembership(overlayLodMembership, { pointCount: overlayCount });
      // Overlay points (centroids) are XYZ triples.
      const overlayPacked = packBuffers({
        positions: overlayPoints.positions,
        dimension: 3,
        colors: overlayPoints.colors,
        // A centroid's alpha byte is its opacity (0: its category is hidden).
        colorAlpha: 'opacity',
        transparency: overlayPoints.transparency ?? null,
        lodMembership: overlayLodMembership,
        highlightArray: null,
        emphasizeSelection: false,
        selectionMutedOpacity: 1.0,
        alphaThreshold: overlayPoints.alphaThreshold ?? DEFAULT_ALPHA_THRESHOLD,
      });
      if (overlayPacked.count > 0) {
        const overlayPass = uploadPointPass(gl, overlayPacked.positions, 3, overlayPacked.colors, overlayPacked.count, 'Figure-export overlay');
        passes.push(overlayPass);
        if (ink === null) {
          setF1(u('u_pointSize'), overlayPoints.pointSizePx);
          setF1(u('u_pointSizeMax'), pointSizeMax);
        } else {
          // The ink has no point of its own to draw a centroid with: it is
          // drawn as the screen draws every centroid (`centroid-shaders.js`,
          // `drawCentroids` in rendering/viewer.js), over the resolved ink,
          // depth-tested among the centroids.
          centroidProgram = rasterProgram(context, CENTROID_VS, CENTROID_FS);
          gl.useProgram(centroidProgram);
          const cu = (name) => gl.getUniformLocation(centroidProgram, name);
          setMat4(cu('u_mvpMatrix'), mvpMatrix);
          setMat4(cu('u_viewMatrix'), renderState.viewMatrix);
          setMat4(cu('u_modelMatrix'), renderState.modelMatrix);
          setF1(cu('u_pointSize'), overlayPoints.pointSizePx);
          setF1(cu('u_sizeAttenuation'), sizeAttenuation);
          setF1(cu('u_pointScale'), pointScale);
          setF1(cu('u_pointSizeMax'), pointSizeMax);
          gl.enable(gl.DEPTH_TEST);
          gl.depthMask(true);
          configureStraightAlphaBlending(gl);
        }
        drawPointPass(overlayPass, overlayPacked.count);
      }
    }

    if (opaquePass) {
      gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
      configureStraightAlphaBlending(gl);
    }

    // Optional highlight overlay (selection rings / continuous highlights).
    // Matches viewer behavior: depth test ON, but depth writes OFF so highlights appear on top.
    const highlightOverlay = buildHighlightOverlayBuffers({
      positions,
      dimension,
      highlightArray,
      transparency,
      lodMembership,
      drawOrder,
      alphaThreshold
    });
    if (highlightOverlay?.count) {
      highlightProgram = rasterProgram(context, HP_VS_HIGHLIGHT, HP_FS_HIGHLIGHT);
      gl.useProgram(highlightProgram);

      const highlightPass = uploadPointPass(
        gl, highlightOverlay.positions, highlightOverlay.dimension, highlightOverlay.colors,
        highlightOverlay.count, 'Figure-export highlight'
      );
      passes.push(highlightPass);

      const hu = (name) => gl.getUniformLocation(highlightProgram, name);
      const setHMat4 = (loc, mat) => { if (loc) gl.uniformMatrix4fv(loc, false, mat); };
      const setHF1 = (loc, v) => { if (loc) gl.uniform1f(loc, v); };
      const setHV3 = (loc, v) => { if (loc && v) gl.uniform3fv(loc, v); };

      setHMat4(hu('u_modelViewMatrix'), shaderFrame.modelView);
      setHMat4(hu('u_projectionMatrix'), projectionMatrix);

      setHF1(hu('u_pointSize'), pointSize);
      setHF1(hu('u_pointSizeMax'), pointSizeMax);
      setHF1(hu('u_sizeAttenuation'), sizeAttenuation);
      setHF1(hu('u_pointScale'), pointScale);

      const style = HIGHLIGHT_STYLES_BY_QUALITY[quality];
      // The ring within this GPU's largest point (asking for more is undefined).
      setHF1(hu('u_gpuPointSizeMax'), gpuPointSizeMax(gl) ?? pointSizeMax * style.scale);
      setHF1(hu('u_highlightScale'), style.scale);
      setHV3(hu('u_highlightColor'), HIGHLIGHT_COLOR);
      setHV3(hu('u_highlightRingColor'), HIGHLIGHT_RING_COLOR);
      setHF1(hu('u_ringWidth'), style.ringWidth);
      setHF1(hu('u_haloStrength'), style.haloStrength);
      setHF1(hu('u_haloShape'), style.haloShape);
      setHF1(hu('u_ringStyle'), style.ringStyle);
      setHF1(hu('u_time'), 0.0);
      setHF1(hu('u_glow'), highlightGlowAt(0.0));

      writeFogUniforms(gl, hu('u_fogNear'), hu('u_fogScale'), fogDensity, fogNear, fogFar);
      setHF1(hu('u_lightingStrength'), lightingStrength);
      setHV3(hu('u_lightDir'), lightDir);
      setHV3(hu('u_halfDir'), shaderFrame.halfDir);

      gl.enable(gl.DEPTH_TEST);
      configureStraightAlphaBlending(gl);
      try {
        gl.depthMask(false);
        drawPointPass(highlightPass, highlightOverlay.count);
      } finally {
        gl.depthMask(true);
      }
    }

    // The samples onto the canvas's buffer, as the viewer resolves its frame.
    multisample.resolveFrame(outW, outH);
    gl.flush();
  } catch (error) {
    rasterizationError = new Error(
      `Figure-export WebGL2 point rasterization failed: ${error.message}`,
      { cause: error }
    );
  }

  // Clean up every allocated GPU object and report all cleanup failures.
  /** @type {Error[]} */
  const cleanupErrors = [];
  const cleanup = (operation, fn) => {
    try {
      fn();
    } catch (error) {
      cleanupErrors.push(new Error(
        `Figure-export WebGL2 cleanup failed during ${operation}: ${error.message}`,
        { cause: error }
      ));
    }
  };
  cleanup('array-buffer unbind', () => gl.bindBuffer(gl.ARRAY_BUFFER, null));
  cleanup('vertex-array unbind', () => gl.bindVertexArray(null));
  // Vertex arrays before the buffers they reference.
  for (const pass of passes) cleanup('point vertex-array deletion', () => pass.arrays.delete());
  for (const pass of passes) {
    cleanup('position-buffer deletion', () => pass.positions.delete());
    cleanup('color-buffer deletion', () => pass.colors.delete());
  }
  if (dummyAlphaTex) cleanup('alpha-texture deletion', () => deleteTextureTracked(gl, dummyAlphaTex));
  if (dummyLodIndexTex) cleanup('LOD-index-texture deletion', () => deleteTextureTracked(gl, dummyLodIndexTex));
  if (inkValuesTex) cleanup('ink colour-map positions deletion', () => deleteTextureTracked(gl, inkValuesTex));
  if (inkPass) cleanup('ink pass deletion', () => inkPass.delete());
  // The programs stay with the context for the next pass (`rasterContext`).
  cleanup('program release', () => gl.useProgram(null));
  // The multisampled target is released after every pass, as the canvas
  // shrinks: no export-sized buffer outlives its pass.
  cleanup('multisampled target release', () => {
    multisample.setEnabled(false);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  });

  const failures = [
    ...(rasterizationError ? [rasterizationError] : []),
    ...cleanupErrors,
  ];
  let frame = null;
  if (failures.length === 0) {
    try {
      // Hands the drawing buffer over (the pass resolved its samples into
      // it): the frame is not copied, and the canvas starts its next pass
      // empty.
      frame = canvas.transferToImageBitmap();
    } catch (error) {
      failures.push(new Error(
        `Figure-export WebGL2 frame transfer failed: ${error.message}`,
        { cause: error }
      ));
    }
  }
  shrinkRasterCanvas(canvas);
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) {
    throw new AggregateError(
      failures,
      'Figure-export WebGL2 rasterization and cleanup failed.'
    );
  }
  return frame;
}
