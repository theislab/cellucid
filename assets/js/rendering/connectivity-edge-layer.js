/**
 * Connectivity (KNN graph) edges: what each pane shows and how it is drawn.
 *
 * The graph stays on the CPU as the reader worker built it: its forward
 * adjacency (forward offsets, each edge's partner and strength: 8 bytes an
 * edge), from which the shown edges, in the fixed random order the panes
 * show them in, are derived (connectivity-edge-selection.js). A pane shows
 * the first K of its visible edges; only
 * those K records reach the GPU, in buffers owned by the pane: the 12-byte
 * selection records (both endpoints' cells and the strength), and the
 * 28-byte draw records (both endpoints' positions, missing axes 0, and the
 * strength), which a transform-feedback pass gathers from the pane
 * geometry's position texture (one texel a cell, held once per geometry) by
 * copying bits. So:
 *
 * - a pane that shows at most `EDGES_AS_VERTICES` edges holds an edge's draw
 *   record four times, once a corner, and draws triangles: a renderer without
 *   a GPU runs every instance as a draw of its own, many times slower.
 *   One that shows more holds it once and draws an instance of one quad an
 *   edge, as a GPU draws both in the same time and the copies are then only
 *   memory. The pixels are the same;
 * - GPU memory is 124 bytes an edge while they are vertices, 40 as
 *   instances, plus one position texture a geometry, whatever the graph's
 *   size (a 110M-edge graph at the default K = 250,000 costs 31 MB a pane);
 *   the CPU never gathers positions;
 * - the vertex shader tests nothing: hidden edges are never in the records;
 * - a camera move costs nothing; a filter or level-of-detail change
 *   re-selects, uploads K selection records and gathers on the GPU; a
 *   representation switch only gathers (and uploads the new geometry's
 *   position texture the first time).
 *
 * The visible-edge count (the slider's range) is known at once when the
 * selection walked the visible cells; otherwise it is counted over the
 * visible cells in time-boxed slices after the selection, so a filter change
 * never waits for it. `onVisibleCount` reports each pane's count when it is
 * known.
 */

import { unplacedCountOf } from '../data/unplaced-cells.js';
import { positionsForGpu } from './unplaced-positions.js';
import { glStateOf } from './gl-state-shadow.js';
import {
  configureStraightAlphaBlending,
  createProgram,
  createTransformFeedbackProgram,
  deleteProgramReleasingUse,
  deleteTextureTracked,
  drawPointsInSegments,
  restorableTexture,
} from './gl-utils.js';
import {
  allocateLinearTexture,
  planLinearTextureFor,
  setLinearLayoutUniform,
  writeLinearTextureRows,
} from './linear-texture.js';
import {
  EDGE_GATHER_FS_SOURCE,
  EDGE_GATHER_VARYINGS,
  EDGE_GATHER_VARYINGS_PER_RECORD,
  EDGE_GATHER_VS_SOURCE,
  EDGE_LINE_FS_SOURCE,
  EDGE_LINE_VS_SOURCE,
} from './shaders/edge-grid-shaders.js';
import { writeFogUniforms } from './shaders/fog-shaders.js';
import {
  CONNECTIVITY_RECORD_WORDS,
  connectivitySelectionScratchBytes,
  connectivityVisibleCells,
  countVisibleConnectivityEdges,
  createConnectivityEdgeIndex,
  createConnectivitySelectionScratch,
  requireConnectivityVisibility,
  selectConnectivityEdges,
} from './connectivity-edge-selection.js';
import { InternalError } from '../utils/errors.js';
import { formatCountOf } from '../utils/format-units.js';

/** Bytes in one selection record: source cell, destination cell (uint32), strength (float32). */
export const CONNECTIVITY_RECORD_BYTES = CONNECTIVITY_RECORD_WORDS * Uint32Array.BYTES_PER_ELEMENT;
/** Floats in one draw record: source xyz, destination xyz, strength. */
export const CONNECTIVITY_DRAW_FLOATS = 7;
/** Corners of an edge's quad: the draw records of an edge drawn as vertices. */
export const CONNECTIVITY_EDGE_CORNERS = 4;
const DRAW_RECORD_BYTES = CONNECTIVITY_DRAW_FLOATS * Float32Array.BYTES_PER_ELEMENT;
/** Indices of one edge: its two triangles. */
const EDGE_INDICES = 6;
/**
 * Edges of one draw call: as many as 16-bit indices reach. 65,535 is no
 * index in WebGL 2 but a restart of the primitive, so 65,536 vertices are one
 * edge too many.
 */
const EDGES_PER_DRAW = Math.floor(0xffff / CONNECTIVITY_EDGE_CORNERS);
/**
 * The most edges a pane draws as vertices, in whole draw calls: about two
 * million, the whole graph of 190,000 cells at 15 neighbors. Drawn so they
 * take 84 bytes an edge more than as instances, 176 MB here; past it a
 * renderer without a GPU needs seconds a frame either way.
 */
export const EDGES_AS_VERTICES = 128 * EDGES_PER_DRAW;

/**
 * Edges a newly published graph shows until the caller sets K: the edge
 * slider's starting value.
 */
export const CONNECTIVITY_DEFAULT_VISIBLE_TARGET = 250_000;
/** Longest a background count slice runs before it yields, in milliseconds. */
const SLICE_MS = 6;
/** Cells counted between two clock reads. */
const SLICE_CHECK_CELLS = 1 << 16;
/** Texture unit the position texture is bound to while edges draw. */
const POSITION_UNIT = 0;

/**
 * The uniform locations of an edge draw program
 * (`EDGE_LINE_VS_SOURCE`, `EDGE_LINE_FS_SOURCE`).
 *
 * @param {WebGL2RenderingContext} gl
 * @param {WebGLProgram} program
 */
export function edgeDrawUniformsOf(gl, program) {
  return {
    mvpMatrix: gl.getUniformLocation(program, 'u_mvpMatrix'),
    modelViewMatrix: gl.getUniformLocation(program, 'u_modelViewMatrix'),
    viewportSize: gl.getUniformLocation(program, 'u_viewportSize'),
    lineWidth: gl.getUniformLocation(program, 'u_lineWidth'),
    pixelRatio: gl.getUniformLocation(program, 'u_pixelRatio'),
    lineColor: gl.getUniformLocation(program, 'u_lineColor'),
    lineAlpha: gl.getUniformLocation(program, 'u_lineAlpha'),
    fogNear: gl.getUniformLocation(program, 'u_fogNear'),
    fogScale: gl.getUniformLocation(program, 'u_fogScale'),
  };
}

/**
 * The buffers every edge draw reads beside the draw records, for the edges
 * of one draw call: each vertex's corner (endpoint, side), endpoint -1 =
 * source, +1 = destination; side -1 = right of the line, +1 = left of it,
 * the same side at both ends (EDGE_LINE_VS_SOURCE), and the indices of the
 * two triangles that tile each edge's rectangle once. The first edge's four
 * corners, as a strip, are the same two triangles: the quad of an instance.
 *
 * @param {WebGL2RenderingContext} gl
 * @returns {{corners: WebGLBuffer, indices: WebGLBuffer}}
 */
export function createEdgeQuads(gl) {
  const corners = gl.createBuffer();
  const indices = gl.createBuffer();
  if (!corners || !indices) {
    deleteEdgeQuads(gl, { corners, indices });
    throw new InternalError('gpu-buffer-creation', 'Connectivity edges could not allocate their quads.');
  }
  const cornerValues = new Int16Array(EDGES_PER_DRAW * CONNECTIVITY_EDGE_CORNERS * 2);
  const indexValues = new Uint16Array(EDGES_PER_DRAW * EDGE_INDICES);
  for (let edge = 0; edge < EDGES_PER_DRAW; edge++) {
    const first = edge * CONNECTIVITY_EDGE_CORNERS;
    cornerValues.set([-1, -1, -1, 1, 1, -1, 1, 1], first * 2);
    indexValues.set([first, first + 1, first + 2, first + 2, first + 1, first + 3], edge * EDGE_INDICES);
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, corners);
  gl.bufferData(gl.ARRAY_BUFFER, cornerValues, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, null);
  // The index buffer's binding is the bound vertex array's: none, here.
  gl.bindVertexArray(null);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indexValues, gl.STATIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
  return { corners, indices };
}

/**
 * Delete `createEdgeQuads`' buffers.
 *
 * @param {WebGL2RenderingContext} gl
 * @param {{corners: WebGLBuffer|null, indices: WebGLBuffer|null}} quads
 */
export function deleteEdgeQuads(gl, { corners, indices }) {
  gl.deleteBuffer(corners);
  gl.deleteBuffer(indices);
}

/**
 * Point the bound vertex array's locations 1 to 3 at the draw records of
 * `drawBuffer` from byte `offset`; the buffer stays bound.
 *
 * @param {WebGL2RenderingContext} gl
 * @param {WebGLBuffer} drawBuffer
 * @param {number} offset
 */
function pointAtDrawRecords(gl, drawBuffer, offset) {
  gl.bindBuffer(gl.ARRAY_BUFFER, drawBuffer);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, DRAW_RECORD_BYTES, offset);
  gl.vertexAttribPointer(2, 3, gl.FLOAT, false, DRAW_RECORD_BYTES, offset + 12);
  gl.vertexAttribPointer(3, 1, gl.FLOAT, false, DRAW_RECORD_BYTES, offset + 24);
}

/**
 * Point the bound vertex array at an edge draw's inputs: the quads' corners
 * (location 0) and indices, and the draw records (locations 1 to 3: the
 * source, the destination, the strength).
 *
 * @param {WebGL2RenderingContext} gl
 * @param {{corners: WebGLBuffer, indices: WebGLBuffer}} quads - `createEdgeQuads`
 * @param {WebGLBuffer} drawBuffer - draw records, 28 bytes each
 */
export function bindEdgeDrawAttributes(gl, quads, drawBuffer) {
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, quads.indices);
  gl.bindBuffer(gl.ARRAY_BUFFER, quads.corners);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.SHORT, false, 0, 0);
  for (const location of [1, 2, 3]) gl.enableVertexAttribArray(location);
  pointAtDrawRecords(gl, drawBuffer, 0);
}

/**
 * Draw the first `count` edges of a buffer of draw records, from the vertex
 * array `bindEdgeDrawAttributes` set up, with straight-alpha blending over
 * what is drawn: the screen's pane draw, and a figure's point pass
 * (`figure-export/utils/webgl-point-rasterizer.js`), so a figure of a pane
 * draws its edges as the pane does.
 *
 * @param {WebGL2RenderingContext} gl
 * @param {{program: WebGLProgram, uniforms: ReturnType<typeof edgeDrawUniformsOf>, vertexArray: WebGLVertexArrayObject,
 *   drawBuffer: WebGLBuffer, count: number, recordsPerEdge: number}} draw - an edge's draw records:
 *   `CONNECTIVITY_EDGE_CORNERS`, drawn as vertices, or 1, drawn as an instance
 * @param {{mvpMatrix: Float32Array, modelViewMatrix: Float32Array, widthPx: number, heightPx: number,
 *   lineWidth: number, pixelRatio: number, lineColor: ArrayLike<number>, lineAlpha: number, fogDensity: number,
 *   fogNear: number, fogFar: number}} frame - the viewport's drawn pixels; the line's width in CSS pixels and the
 *   drawn pixels a CSS pixel (`lineHalfWidth` in `LINE_QUAD_GLSL`), so a line is as wide on a 2× screen as on a
 *   1× one; its color (0 to 1) and opacity; the fog
 */
export function drawConnectivityEdges(gl, { program, uniforms, vertexArray, drawBuffer, count, recordsPerEdge }, frame) {
  if (!(Number.isFinite(frame.pixelRatio) && frame.pixelRatio > 0)) {
    throw Object.assign(new RangeError('Connectivity edges draw at a finite positive pixel ratio (drawn pixels a CSS pixel).'), { code: 'render-pixel-ratio' });
  }
  gl.useProgram(program);
  configureStraightAlphaBlending(gl);
  gl.uniformMatrix4fv(uniforms.mvpMatrix, false, frame.mvpMatrix);
  gl.uniformMatrix4fv(uniforms.modelViewMatrix, false, frame.modelViewMatrix);
  gl.uniform2f(uniforms.viewportSize, frame.widthPx, frame.heightPx);
  gl.uniform1f(uniforms.lineWidth, frame.lineWidth);
  gl.uniform1f(uniforms.pixelRatio, frame.pixelRatio);
  gl.uniform3fv(uniforms.lineColor, frame.lineColor);
  gl.uniform1f(uniforms.lineAlpha, frame.lineAlpha);
  writeFogUniforms(gl, uniforms.fogNear, uniforms.fogScale, frame.fogDensity, frame.fogNear, frame.fogFar);
  gl.bindVertexArray(vertexArray);
  const asInstances = recordsPerEdge === 1;
  for (const location of [1, 2, 3]) gl.vertexAttribDivisor(location, asInstances ? 1 : 0);
  if (asInstances) {
    pointAtDrawRecords(gl, drawBuffer, 0);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, CONNECTIVITY_EDGE_CORNERS, count);
  } else {
    for (let first = 0; first < count; first += EDGES_PER_DRAW) {
      pointAtDrawRecords(gl, drawBuffer, first * CONNECTIVITY_EDGE_CORNERS * DRAW_RECORD_BYTES);
      gl.drawElements(gl.TRIANGLES, Math.min(EDGES_PER_DRAW, count - first) * EDGE_INDICES, gl.UNSIGNED_SHORT, 0);
    }
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, null);
  gl.bindVertexArray(null);
}

function defaultSchedule(callback) {
  return setTimeout(callback, 0);
}

function defaultCancel(handle) {
  clearTimeout(handle);
}

/**
 * @param {object} options
 * @param {WebGL2RenderingContext} options.gl
 * @param {(viewId: string) => {positions: Float32Array, dimension: number, generation: number}} options.getViewGeometry
 *   The positions a pane draws, in source order (never written once
 *   published), and their geometry generation.
 * @param {(positions: Float32Array) => boolean} [options.retainsPositions]
 *   Whether the renderer still holds a geometry over these positions; their
 *   texture then outlives the last pane drawing them (a quick switch back
 *   uploads nothing).
 * @param {(viewId: string, stats: object) => void} [options.onVisibleCount]
 * @param {(callback: () => void) => unknown} [options.schedule]
 * @param {(handle: unknown) => void} [options.cancel]
 * @param {() => number} [options.now]
 */
export function createConnectivityEdgeLayer({
  gl,
  getViewGeometry,
  retainsPositions = () => false,
  onVisibleCount = () => {},
  schedule = defaultSchedule,
  cancel = defaultCancel,
  now = () => performance.now(),
}) {
  let program = createProgram(gl, EDGE_LINE_VS_SOURCE, EDGE_LINE_FS_SOURCE);
  const uniforms = edgeDrawUniformsOf(gl, program);
  /** The gather that writes an edge's draw record so many times, by that number; made when a pane first needs it. */
  const gathers = new Map();
  function gatherWriting(recordsPerEdge) {
    let made = gathers.get(recordsPerEdge);
    if (made === undefined) {
      const captured = EDGE_GATHER_VARYINGS.slice(0, recordsPerEdge * EDGE_GATHER_VARYINGS_PER_RECORD);
      const gatherProgram = createTransformFeedbackProgram(gl, EDGE_GATHER_VS_SOURCE, EDGE_GATHER_FS_SOURCE, captured);
      made = {
        program: gatherProgram,
        positions: gl.getUniformLocation(gatherProgram, 'u_positions'),
        positionsShape: gl.getUniformLocation(gatherProgram, 'u_positionsShape'),
      };
      gathers.set(recordsPerEdge, made);
    }
    return made;
  }
  gatherWriting(CONNECTIVITY_EDGE_CORNERS);
  let gatherFeedback = gl.createTransformFeedback();
  if (!gatherFeedback) throw new Error('Connectivity edges could not allocate their transform feedback.');
  let quads = createEdgeQuads(gl);

  /** @type {null|ReturnType<typeof createConnectivityEdgeIndex>} */
  let graph = null;
  let target = 0;
  const views = new Map();
  let scratch = createConnectivitySelectionScratch();
  /** Position textures by the positions they hold: {texture, plan, bytes, views: Set<string>}. */
  const positionTextures = new Map();

  function requireGraph(label) {
    if (graph === null) throw new Error(`${label} requires a published connectivity graph.`);
    return graph;
  }

  function createView() {
    return {
      visibility: null, // null: every cell visible
      revision: 1,
      mask: null,
      maskRevision: 1, // the null visibility's mask is null
      maskScratch: null,
      records: new Uint32Array(0),
      shownCount: 0,
      selectedRevision: 0,
      selectedTarget: -1,
      selectionGeneration: 0,
      uploadedGeneration: -1,
      gatheredGeneration: -1,
      gatheredPositions: null,
      recordBuffer: null,
      recordBytes: 0,
      gatherVao: null,
      drawBuffer: null,
      drawBytes: 0,
      drawVao: null,
      positions: null,
      visibleCount: null,
      countedRevision: 0,
      reportedRevision: 0,
      countJob: null,
    };
  }

  function deletePositionTexture(positions, entry) {
    positionTextures.delete(positions);
    deleteTextureTracked(gl, entry.texture);
  }

  function releasePositions(viewId, view) {
    const positions = view.positions;
    view.positions = null;
    if (positions === null) return;
    const entry = positionTextures.get(positions);
    if (entry === undefined) return;
    entry.views.delete(viewId);
    if (entry.views.size === 0 && !retainsPositions(positions)) deletePositionTexture(positions, entry);
  }

  /** Delete the textures no pane draws whose geometry the renderer let go. */
  function prunePositionTextures() {
    for (const [positions, entry] of positionTextures) {
      if (entry.views.size === 0 && !retainsPositions(positions)) deletePositionTexture(positions, entry);
    }
  }

  function forgetViewGl(view) {
    view.gatherVao = null;
    view.drawVao = null;
    view.recordBuffer = null;
    view.drawBuffer = null;
    view.recordBytes = 0;
    view.drawBytes = 0;
    view.uploadedGeneration = -1;
    view.gatheredGeneration = -1;
    view.gatheredPositions = null;
  }

  function releaseViewGl(viewId, view) {
    if (view.gatherVao !== null) gl.deleteVertexArray(view.gatherVao);
    if (view.drawVao !== null) gl.deleteVertexArray(view.drawVao);
    if (view.recordBuffer !== null) gl.deleteBuffer(view.recordBuffer);
    if (view.drawBuffer !== null) gl.deleteBuffer(view.drawBuffer);
    forgetViewGl(view);
    releasePositions(viewId, view);
  }

  function cancelCount(view) {
    if (view.countJob !== null) {
      cancel(view.countJob.handle);
      view.countJob = null;
    }
  }

  function describe(viewId, view) {
    return Object.freeze({
      viewId,
      current: view.selectedRevision === view.revision && view.selectedTarget === target,
      shownCount: view.shownCount,
      visibleCount: view.countedRevision === view.revision ? view.visibleCount : null,
      visibilityRevision: view.revision,
      // Moves each time the pane selects its shown edges again.
      selectionGeneration: view.selectionGeneration,
    });
  }

  /**
   * Follow the pane's geometry: cells its embedding does not place (NaN
   * positions) are no edge's endpoint there, so positions with unplaced
   * cells are a visibility of their own (`connectivityVisibleCells`),
   * re-selected and re-counted. Between geometries that place every cell
   * the selection is kept.
   */
  function followPlacement(viewId, view) {
    const { positions, dimension } = getViewGeometry(viewId);
    const placement = unplacedCountOf(positions, dimension) > 0 ? { positions, dimension } : null;
    const previous = view.placement ?? null;
    if (previous === null ? placement === null : previous.positions === placement?.positions) return;
    view.placement = placement;
    view.revision += 1;
    cancelCount(view);
  }

  function maskOf(view) {
    if (view.maskRevision !== view.revision) {
      const cells = connectivityVisibleCells(view.visibility, view.maskScratch, view.placement ?? null);
      view.mask = cells.mask;
      view.maskScratch = cells.scratch;
      view.maskRevision = view.revision;
    }
    return view.mask;
  }

  function setCount(view, revision, count) {
    view.visibleCount = count;
    view.countedRevision = revision;
  }

  /** Report a pane's count once it is known; count it first, in slices, if it is not. */
  function startCount(viewId, view) {
    cancelCount(view);
    const current = graph;
    const revision = view.revision;
    const job = { handle: null, cell: 0, count: 0 };
    const step = () => {
      if (view.countJob !== job || graph !== current || view.revision !== revision) return;
      if (view.countedRevision !== revision) {
        const mask = maskOf(view);
        if (mask === null) {
          setCount(view, revision, current.edgeCount);
        } else {
          const deadline = now() + SLICE_MS;
          while (job.cell < current.cellCount && now() < deadline) {
            const end = Math.min(current.cellCount, job.cell + SLICE_CHECK_CELLS);
            job.count += countVisibleConnectivityEdges(current, mask, job.cell, end);
            job.cell = end;
          }
          if (job.cell < current.cellCount) {
            job.handle = schedule(step);
            return;
          }
          setCount(view, revision, job.count);
        }
      }
      view.countJob = null;
      view.reportedRevision = revision;
      onVisibleCount(viewId, describe(viewId, view));
    };
    view.countJob = job;
    job.handle = schedule(step);
  }

  function select(view) {
    const current = requireGraph('Connectivity selection');
    const wanted = Math.min(target, current.edgeCount);
    if (view.records.length < wanted * CONNECTIVITY_RECORD_WORDS) {
      view.records = new Uint32Array(wanted * CONNECTIVITY_RECORD_WORDS);
    }
    const selection = selectConnectivityEdges(current, maskOf(view), wanted, view.records, scratch);
    view.shownCount = selection.shown;
    if (selection.visibleCount !== null) setCount(view, view.revision, selection.visibleCount);
    view.selectedRevision = view.revision;
    view.selectedTarget = target;
    view.selectionGeneration += 1;
  }

  /** Grow a pane buffer to `bytes`, checking the allocation once. */
  function allocate(buffer, bytes, label) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, bytes, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    const error = gl.getError();
    if (error !== gl.NO_ERROR) {
      throw new Error(`Connectivity edges could not allocate ${formatCountOf(bytes, 'byte')} of ${label} (WebGL error 0x${error.toString(16)}).`);
    }
  }

  function createViewGl(view) {
    view.recordBuffer = gl.createBuffer();
    view.drawBuffer = gl.createBuffer();
    view.gatherVao = gl.createVertexArray();
    view.drawVao = gl.createVertexArray();
    if (!view.recordBuffer || !view.drawBuffer || !view.gatherVao || !view.drawVao) {
      throw new Error('Connectivity edges could not allocate their buffers.');
    }
    // The gather reads one selection record a point.
    gl.bindVertexArray(view.gatherVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, view.recordBuffer);
    for (let word = 0; word < CONNECTIVITY_RECORD_WORDS; word++) {
      gl.enableVertexAttribArray(word);
      gl.vertexAttribIPointer(word, 1, gl.UNSIGNED_INT, CONNECTIVITY_RECORD_BYTES, word * 4);
    }
    gl.bindVertexArray(view.drawVao);
    bindEdgeDrawAttributes(gl, quads, view.drawBuffer);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }

  /** Upload a pane's selection records. */
  function upload(view) {
    if (view.recordBuffer === null) createViewGl(view);
    const count = view.shownCount;
    if (count * CONNECTIVITY_RECORD_BYTES > view.recordBytes) {
      // Grow to the target's full size at once, so a shrinking or regrowing
      // selection rewrites in place.
      const capacity = Math.max(count, Math.min(target, graph.edgeCount));
      allocate(view.recordBuffer, capacity * CONNECTIVITY_RECORD_BYTES, 'selection records');
      view.recordBytes = capacity * CONNECTIVITY_RECORD_BYTES;
      // Room for as many edges as the pane may come to show, in either form.
      const drawRecords = Math.max(capacity, Math.min(capacity, EDGES_AS_VERTICES) * CONNECTIVITY_EDGE_CORNERS);
      const drawBytes = drawRecords * DRAW_RECORD_BYTES;
      allocate(view.drawBuffer, drawBytes, 'draw records');
      view.drawBytes = drawBytes;
    }
    if (count > 0) {
      gl.bindBuffer(gl.ARRAY_BUFFER, view.recordBuffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, view.records, 0, count * CONNECTIVITY_RECORD_WORDS);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
    }
    view.uploadedGeneration = view.selectionGeneration;
  }

  /**
   * Write a pane's draw records, `recordsPerEdge` an edge, from its selection
   * records and its geometry's position texture: one transform-feedback point
   * an edge, every word copied as bits.
   */
  function gather(view, positions, positionTexture, recordsPerEdge) {
    const { program: gatherProgram, ...gatherUniforms } = gatherWriting(recordsPerEdge);
    gl.useProgram(gatherProgram);
    gl.activeTexture(gl.TEXTURE0 + POSITION_UNIT);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, positionTexture.texture);
    gl.uniform1i(gatherUniforms.positions, POSITION_UNIT);
    setLinearLayoutUniform(gl, gatherUniforms.positionsShape, positionTexture.plan);
    gl.bindVertexArray(view.gatherVao);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, gatherFeedback);
    gl.bindBufferRange(gl.TRANSFORM_FEEDBACK_BUFFER, 0, view.drawBuffer, 0, view.shownCount * recordsPerEdge * DRAW_RECORD_BYTES);
    gl.enable(gl.RASTERIZER_DISCARD);
    gl.beginTransformFeedback(gl.POINTS);
    try {
      drawPointsInSegments(gl, 0, view.shownCount);
    } finally {
      gl.endTransformFeedback();
      gl.disable(gl.RASTERIZER_DISCARD);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
      gl.bindVertexArray(null);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
    }
    view.gatheredGeneration = view.selectionGeneration;
    view.gatheredPositions = positions;
  }

  /** The position texture of a pane's geometry, uploaded the first time any pane draws it. */
  function positionTextureFor(viewId, view, geometry) {
    const { positions, dimension } = geometry;
    if (view.positions !== positions) {
      releasePositions(viewId, view);
      prunePositionTextures();
    }
    let entry = positionTextures.get(positions);
    if (entry === undefined) {
      const plan = planLinearTextureFor(gl, graph.cellCount);
      const internalFormat = dimension === 1 ? gl.R32F : dimension === 2 ? gl.RG32F : gl.RGB32F;
      const format = dimension === 1 ? gl.RED : dimension === 2 ? gl.RG : gl.RGB;
      const texture = gl.createTexture();
      if (!texture) throw new Error('Connectivity edges could not allocate a position texture.');
      const previousUnit = glStateOf(gl).activeTexture;
      const previousAlignment = gl.getParameter(gl.UNPACK_ALIGNMENT);
      const previousUnpackBuffer = gl.getParameter(gl.PIXEL_UNPACK_BUFFER_BINDING);
      gl.activeTexture(gl.TEXTURE0 + POSITION_UNIT);
      const previousTexture = gl.getParameter(gl.TEXTURE_BINDING_2D_ARRAY);
      let error;
      try {
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
        gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
        allocateLinearTexture(gl, internalFormat, plan);
        // A cell its embedding does not place goes up as the stand-in the
        // edge shader rejects (`unplaced-positions.js`).
        writeLinearTextureRows(gl, plan, format, gl.FLOAT, positionsForGpu(positions, dimension), dimension);
        error = gl.getError();
      } finally {
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, restorableTexture(previousTexture));
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, previousAlignment);
        gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, previousUnpackBuffer);
        gl.activeTexture(previousUnit);
      }
      if (error !== gl.NO_ERROR) {
        deleteTextureTracked(gl, texture);
        throw new Error(
          `Connectivity edges could not upload a ${graph.cellCount}-cell position texture (WebGL error 0x${error.toString(16)}).`
        );
      }
      entry = {
        texture,
        plan,
        bytes: plan.texels * dimension * Float32Array.BYTES_PER_ELEMENT,
        views: new Set(),
      };
      positionTextures.set(positions, entry);
    }
    entry.views.add(viewId);
    view.positions = positions;
    return entry;
  }

  return {
    /**
     * Publish a graph (`ConnectivityEdges`, built by the reader worker).
     * Its arrays are kept by reference, as loaded; the shown edges are
     * derived from them (`createConnectivityEdgeIndex`).
     */
    setGraph(edges) {
      const index = createConnectivityEdgeIndex(edges);
      this.clear();
      graph = index;
      // The default K until the caller sets one (`setVisibleTarget`).
      target = Math.min(index.edgeCount, CONNECTIVITY_DEFAULT_VISIBLE_TARGET);
      return true;
    },
    hasGraph() {
      return graph !== null;
    },
    getEdgeCount() {
      return graph?.edgeCount ?? 0;
    },
    /** Add a pane (every cell visible until its visibility is published). */
    addView(viewId) {
      requireGraph('Connectivity pane');
      const existing = views.get(viewId);
      if (existing !== undefined) {
        cancelCount(existing);
        releaseViewGl(viewId, existing);
      }
      views.set(viewId, createView());
      return true;
    },
    hasView(viewId) {
      return views.has(viewId);
    },
    getViewIds() {
      return Array.from(views.keys());
    },
    deleteView(viewId) {
      const view = views.get(viewId);
      if (view === undefined) return false;
      cancelCount(view);
      releaseViewGl(viewId, view);
      views.delete(viewId);
      return true;
    },
    /**
     * Publish a pane's endpoint visibility (null: every cell). The arrays are
     * read when the pane re-selects and while its count runs; a newer
     * publication supersedes both.
     */
    publishVisibility(viewId, visibility) {
      const current = requireGraph('Connectivity visibility');
      const view = views.get(viewId);
      if (view === undefined) return false;
      view.visibility = visibility === null ? null : requireConnectivityVisibility(visibility, current.cellCount);
      view.revision += 1;
      cancelCount(view);
      return true;
    },
    /** Re-select a pane's shown edges if its visibility or K moved; report its count. */
    refresh(viewId) {
      requireGraph('Connectivity refresh');
      const view = views.get(viewId);
      if (view === undefined) return null;
      followPlacement(viewId, view);
      if (view.selectedRevision !== view.revision || view.selectedTarget !== target) {
        select(view);
      }
      if (view.reportedRevision !== view.revision && view.countJob === null) {
        startCount(viewId, view);
      }
      return describe(viewId, view);
    },
    /**
     * Show the first `next` visible edges in every pane. Answers whether a
     * pane selected its edges again: the same target over the same
     * visibility shows the same edges.
     *
     * @param {number} next
     * @returns {boolean}
     */
    setVisibleTarget(next) {
      const current = requireGraph('Connectivity edge target');
      if (!Number.isSafeInteger(next) || next < 0 || next > current.edgeCount) {
        throw new RangeError(`Connectivity edge target must be an integer in [0, ${current.edgeCount}].`);
      }
      target = next;
      let selected = false;
      for (const [viewId, view] of views) {
        followPlacement(viewId, view);
        if (view.selectedTarget === target && view.selectedRevision === view.revision) continue;
        select(view);
        selected = true;
      }
      return selected;
    },
    getStats(viewId) {
      const view = views.get(viewId);
      return view === undefined ? null : describe(viewId, view);
    },
    /**
     * The edges a figure of a pane draws
     * (`figure-export/components/connectivity-figure.js`): the first of the
     * order between two of its visible cells, whatever its level of detail,
     * as a figure draws every visible cell. At full detail they are the
     * pane's own: its selection records, the first `shownCount` (borrowed:
     * copied by the caller before anything publishes, never written), and
     * the visible count once known; selects first when the pane's visibility
     * or K moved, as `draw` does. At a reduced level they are selected anew,
     * and counted when `counted`. Null for a pane the layer does not hold.
     *
     * @param {string} viewId
     * @param {{counted?: boolean}} [how]
     * @returns {null|Readonly<{records: Uint32Array, shownCount: number, visibleCount: number|null, edgeCount: number}>}
     */
    figureEdges(viewId, { counted = true } = {}) {
      const view = views.get(viewId);
      if (graph === null || view === undefined) return null;
      followPlacement(viewId, view);
      if (view.visibility !== null && view.visibility.lodMembership !== null) {
        const { mask } = connectivityVisibleCells(
          { transparency: view.visibility.transparency, lodMembership: null }, null, view.placement ?? null
        );
        const wanted = Math.min(target, graph.edgeCount);
        const records = new Uint32Array(wanted * CONNECTIVITY_RECORD_WORDS);
        const { shown, visibleCount } = selectConnectivityEdges(graph, mask, wanted, records, scratch);
        return Object.freeze({
          records: records.subarray(0, shown * CONNECTIVITY_RECORD_WORDS),
          shownCount: shown,
          visibleCount: visibleCount ?? (counted ? countVisibleConnectivityEdges(graph, mask, 0, graph.cellCount) : null),
          edgeCount: graph.edgeCount,
        });
      }
      if (view.selectedRevision !== view.revision || view.selectedTarget !== target) {
        select(view);
      }
      return Object.freeze({
        records: view.records.subarray(0, view.shownCount * CONNECTIVITY_RECORD_WORDS),
        shownCount: view.shownCount,
        visibleCount: view.countedRevision === view.revision ? view.visibleCount : null,
        edgeCount: graph.edgeCount,
      });
    },
    /**
     * Draw a pane's shown edges. Uploads its records first when its
     * selection changed since the last upload, and its geometry's positions
     * the first time a pane draws them.
     */
    draw(viewId, frame) {
      const view = views.get(viewId);
      if (graph === null || view === undefined) return 0;
      followPlacement(viewId, view);
      // A pane added or re-published since its last selection selects now.
      if (view.selectedRevision !== view.revision || view.selectedTarget !== target) {
        select(view);
      }
      if (view.shownCount === 0) return 0;
      const geometry = getViewGeometry(viewId);
      if (geometry.positions.length !== graph.cellCount * geometry.dimension) {
        throw new RangeError(`Connectivity positions of view "${viewId}" do not match the graph's cell count.`);
      }
      const positionTexture = positionTextureFor(viewId, view, geometry);
      if (view.uploadedGeneration !== view.selectionGeneration) upload(view);
      const recordsPerEdge = view.shownCount <= EDGES_AS_VERTICES ? CONNECTIVITY_EDGE_CORNERS : 1;
      if (
        view.gatheredGeneration !== view.selectionGeneration ||
        view.gatheredPositions !== geometry.positions
      ) {
        gather(view, geometry.positions, positionTexture, recordsPerEdge);
      }
      drawConnectivityEdges(gl, {
        program, uniforms, vertexArray: view.drawVao, drawBuffer: view.drawBuffer, count: view.shownCount, recordsPerEdge,
      }, frame);
      return view.shownCount;
    },
    /** GPU and CPU bytes this layer holds, by pane. */
    describeMemory() {
      const panes = [];
      let recordBytes = 0;
      for (const [viewId, view] of views) {
        recordBytes += view.recordBytes + view.drawBytes;
        panes.push(Object.freeze({
          viewId,
          gpuBytes: view.recordBytes + view.drawBytes,
          cpuBytes: view.records.byteLength,
          shownCount: view.shownCount,
        }));
      }
      let positionTextureBytes = 0;
      for (const entry of positionTextures.values()) positionTextureBytes += entry.bytes;
      return Object.freeze({
        graphBytes: graph === null ? 0
          : graph.forwardOffsets.byteLength + graph.partners.byteLength +
            graph.strengthBits.byteLength + graph.blockSources.byteLength,
        selectionBytes: connectivitySelectionScratchBytes(scratch, graph),
        gpuBytes: recordBytes + positionTextureBytes,
        positionTextureBytes,
        panes: Object.freeze(panes),
        visibleTarget: target,
      });
    },
    /** Drop the graph, every pane's GPU records and every position texture. */
    clear() {
      for (const [viewId, view] of views) {
        cancelCount(view);
        releaseViewGl(viewId, view);
      }
      views.clear();
      for (const [positions, entry] of positionTextures) deletePositionTexture(positions, entry);
      graph = null;
      target = 0;
      // The selection's buffers grew with K; a next graph starts them again.
      scratch = createConnectivitySelectionScratch();
    },
    dispose() {
      this.clear();
      if (quads !== null) deleteEdgeQuads(gl, quads);
      deleteProgramReleasingUse(gl, program);
      for (const { program: gatherProgram } of gathers.values()) deleteProgramReleasingUse(gl, gatherProgram);
      if (gatherFeedback !== null) gl.deleteTransformFeedback(gatherFeedback);
      quads = null;
      program = null;
      gathers.clear();
      gatherFeedback = null;
    },
    /**
     * The context was lost: forget every GL handle (none can be deleted) and
     * hand back what a layer made on the restored context needs to show the
     * same edges (`resume`): the graph, the K, and each pane's visibility.
     * The graph's arrays are the reader's, kept by reference.
     *
     * @returns {{graph: object|null, target: number, views: Array<{viewId: string, visibility: object|null}>}}
     */
    suspend() {
      const kept = {
        graph,
        target,
        views: Array.from(views, ([viewId, view]) => ({ viewId, visibility: view.visibility })),
      };
      this.abandon();
      return kept;
    },
    /**
     * Show what a lost layer's `suspend` handed back: its graph, K, panes
     * and their visibility. Every pane selects again and uploads its records
     * when next drawn.
     */
    resume(kept) {
      this.clear();
      if (kept.graph === null) return;
      graph = kept.graph;
      target = kept.target;
      for (const { viewId, visibility } of kept.views) {
        const view = createView();
        view.visibility = visibility;
        view.revision += 1;
        views.set(viewId, view);
      }
    },
    /** Forget every GL handle without deleting it (the context was lost). */
    abandon() {
      for (const view of views.values()) {
        cancelCount(view);
        forgetViewGl(view);
        view.positions = null;
      }
      views.clear();
      positionTextures.clear();
      graph = null;
      quads = null;
      program = null;
      gathers.clear();
      gatherFeedback = null;
    },
  };
}
