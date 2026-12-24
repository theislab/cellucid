/**
 * @fileoverview The highlighted cells on the GPU (`HighlightRenderer`): each
 * view's highlighted cells packed into point records at the level of detail
 * the view is drawn at, and drawn over its points as a dot inside a ring.
 * Which cells are highlighted is the selection tools' affair
 * (`highlight-tools.js`), which owns this renderer.
 *
 * @module rendering/highlight-renderer
 */

import { deferWebGLErrorCheck, requireCleanWebGLState, requireLiveContext } from './gl-errors.js';
import { notices } from '../utils/notices.js';
import {
  bindByteAttribute,
  configureStraightAlphaBlending,
  createProgram,
  deleteProgramReleasingUse,
  deleteTextureTracked,
  drawPointsInSegments,
  releaseVertexAttribute,
  restorableTexture,
} from './gl-utils.js';
import { glStateOf } from './gl-state-shadow.js';
import {
  HIGHLIGHT_COLOR,
  HIGHLIGHT_RING_COLOR,
  HIGHLIGHT_STYLES_BY_QUALITY,
  HP_VS_HIGHLIGHT,
  HP_FS_HIGHLIGHT,
  highlightGlowAt,
  writePointShaderFrame,
} from './shaders/high-perf-shaders.js';
import { writeFogUniforms } from './shaders/fog-shaders.js';
import { gpuPointSizeMax } from './point-sprite.js';
import { prefersReducedMotion } from '../utils/reduced-motion.js';
import { GpuPermuter } from './high-perf/gpu-permute.js';
import { forEachSegmentRange } from './high-perf/point-store-segments.js';
import { requireLodMembership } from './high-perf/renderer-contracts.js';
import {
  allocateLinearTexture,
  planLinearTextureFor,
  resizedLinearPlan,
  writeLinearTextureRows,
} from './linear-texture.js';
import { describeShaderQualities, isShaderQuality } from './shader-quality.js';
import { countShownMarks, MIN_VISIBLE_ALPHA_BYTE, POINT_VISIBILITY_THRESHOLD } from './alpha-visibility.js';
import { formatCount, formatCountOf } from '../utils/format-units.js';
import { ContractError, failureDetails, joinFailure, sayFailure } from '../utils/errors.js';
import {
  requireHighlightViewId,
  requireHighlightDimension,
  requireHighlightPositions,
  requireHighlightTransparency,
  requireFiniteHighlightNumber,
  requireHighlightData,
} from './highlight-contracts.js';

function requireHighlightQuality(quality) {
  if (!isShaderQuality(quality)) {
    throw Object.assign(new RangeError(
      `Highlight renderer quality must be one of ${describeShaderQualities()}.`
    ), { code: 'highlight-quality' });
  }
  return quality;
}

function requireHighlightGeometryGeneration(generation) {
  if (!Number.isSafeInteger(generation) || generation <= 0) {
    throw Object.assign(new RangeError(
      'Highlight geometry generation must be a positive safe integer.'
    ), { code: 'highlight-geometry-generation' });
  }
  return generation;
}

function requireHighlightTransparencyGeneration(generation) {
  if (!Number.isSafeInteger(generation) || generation < 0) {
    throw Object.assign(new RangeError(
      'Highlight transparency generation must be a non-negative safe integer.'
    ), { code: 'highlight-transparency-generation' });
  }
  return generation;
}

const EMPTY_HIGHLIGHT_INDICES = new Uint32Array(0);
// Fixed staging block (1 MiB) every highlight store is packed through, so a
// publication allocates nothing proportional to the selection.
const HIGHLIGHT_STAGING_POINTS = 65_536;

function createHighlightStaging() {
  const buffer = new ArrayBuffer(HIGHLIGHT_STAGING_POINTS * 16);
  return {
    colorView: new Uint8Array(buffer),
    posView: new Float32Array(buffer),
    wordView: new Uint32Array(buffer),
  };
}

/**
 * A highlight record's color word (RGB white, alpha the cell's intensity)
 * for each intensity byte, built from its bytes so either byte order holds.
 */
const HIGHLIGHT_COLOR_WORDS = (() => {
  const bytes = new Uint8Array(256 * 4);
  for (let intensity = 0; intensity < 256; intensity++) {
    bytes[intensity * 4] = 255;
    bytes[intensity * 4 + 1] = 255;
    bytes[intensity * 4 + 2] = 255;
    bytes[intensity * 4 + 3] = intensity;
  }
  return new Uint32Array(bytes.buffer);
})();

/** Where a record holds its cell's layer (the alpha byte of the cell's color): the color word's first byte. */
const RECORD_LAYER_OFFSET = 12;

/**
 * Pack the admitted highlighted cells of candidates `[from, candidateCount)`
 * into the staging block, a record a cell (XYZ, the axes the embedding does
 * not have written as the zero they are, then the color word), until the
 * block is full or the candidates end. Candidate `j` is cell
 * `candidateIndices[j]`, or cell `j` when `candidateIndices` is null (a
 * level's first cells). The admission test is `rebuildBuffer`'s: a level's
 * candidates are its cells, so only their highlight is tested; the
 * highlighted cells' candidates are tested against the level
 * (`admissionLevels`, else the first `lodPrefix` cells). `cellColors` (the
 * view's, while some of its cells are not read, else null) puts the cell's
 * layer in the record.
 * A function of its own so its loop is compiled for itself alone.
 *
 * @returns {number} The next candidate; the records written are in
 *   `packed[0]`.
 */
function packHighlightRecords(
  candidateIndices,
  candidateCount,
  from,
  iterateLodPrefix,
  highlightData,
  admissionLevels,
  activeLodLevel,
  lodPrefix,
  transparency,
  positions,
  dimension,
  cellColors,
  colorView,
  posView,
  wordView,
  packed
) {
  const capacity = HIGHLIGHT_STAGING_POINTS;
  let slot = 0;
  let j = from;
  for (; j < candidateCount && slot < capacity; j++) {
    const i = candidateIndices === null ? j : candidateIndices[j];
    if (iterateLodPrefix) {
      if (highlightData[i] < MIN_VISIBLE_ALPHA_BYTE) continue;
    } else if (admissionLevels !== null ? admissionLevels[i] > activeLodLevel : i >= lodPrefix) {
      continue;
    }
    if (transparency[i] < POINT_VISIBILITY_THRESHOLD) continue;
    const record = slot * 4;
    const base = i * dimension;
    posView[record] = positions[base];
    posView[record + 1] = dimension > 1 ? positions[base + 1] : 0;
    posView[record + 2] = dimension > 2 ? positions[base + 2] : 0;
    wordView[record + 3] = HIGHLIGHT_COLOR_WORDS[highlightData[i]];
    if (cellColors !== null) colorView[slot * 16 + RECORD_LAYER_OFFSET] = cellColors[i * 4 + 3];
    slot++;
  }
  packed[0] = slot;
  return j;
}

/** How many candidates `packHighlightRecords` admits. */
function countHighlightRecords(
  candidateIndices,
  candidateCount,
  iterateLodPrefix,
  highlightData,
  admissionLevels,
  activeLodLevel,
  lodPrefix,
  transparency
) {
  let count = 0;
  for (let j = 0; j < candidateCount; j++) {
    const i = candidateIndices === null ? j : candidateIndices[j];
    if (iterateLodPrefix) {
      if (highlightData[i] < MIN_VISIBLE_ALPHA_BYTE) continue;
    } else if (admissionLevels !== null ? admissionLevels[i] > activeLodLevel : i >= lodPrefix) {
      continue;
    }
    if (transparency[i] < POINT_VISIBILITY_THRESHOLD) continue;
    count++;
  }
  return count;
}

/**
 * Bytes a highlight costs drawn from its own records (XYZ and a color word)
 * and drawn from the point store (a color word a slot of the store).
 */
const HIGHLIGHT_RECORD_BYTES = 16;
const HIGHLIGHT_SLOT_BYTES = 4;

/**
 * How many cells `packHighlightRecords` admits, counted in source order (a
 * sequential pass): highlighted, shown, and, with a reduced level of detail,
 * members of the level (`admissionLevels`, else the first `lodPrefix`
 * cells; every cell at full detail). Every view counts at each move of a
 * lasso, whose cells are scattered over the file, so no loop branches on one.
 */
function countAdmittedCells(highlightData, transparency, admissionLevels, activeLodLevel, lodPrefix) {
  if (admissionLevels === null) {
    return countShownMarks(highlightData, transparency, Math.min(highlightData.length, lodPrefix));
  }
  let count = 0;
  const n = highlightData.length;
  for (let i = 0; i < n; i++) {
    count += transparency[i]
      & /** @type {any} */ (highlightData[i] >= MIN_VISIBLE_ALPHA_BYTE)
      & /** @type {any} */ (admissionLevels[i] <= activeLodLevel);
  }
  return count;
}

/** Records written by the last `packHighlightRecords`. */
const PACKED_RECORDS = new Int32Array(1);

export class HighlightRenderer {
  constructor(gl, hpRenderer, startTime) {
    this.gl = gl;
    this.hpRenderer = hpRenderer;
    // Where a publication failure found in a later frame is reported, as a
    // publication's own throw is reported by its caller:
    // `(error, viewId) => void` (`HighlightTools`, the viewer's report).
    this.onPublicationFailure = null;
    this.startTime = startTime != null ? startTime : performance.now();

    // Shader program and locations
    this.program = createProgram(gl, HP_VS_HIGHLIGHT, HP_FS_HIGHLIGHT);
    // The GPU's largest point, read once with the program (null: not said).
    this._gpuPointSizeMax = gpuPointSizeMax(gl);
    this.attribLocations = {
      position: gl.getAttribLocation(this.program, 'a_position'),
      color: gl.getAttribLocation(this.program, 'a_color'),
      cellLayer: gl.getAttribLocation(this.program, 'a_cellLayer'),
    };
    this.uniformLocations = {
      modelViewMatrix: gl.getUniformLocation(this.program, 'u_modelViewMatrix'),
      projectionMatrix: gl.getUniformLocation(this.program, 'u_projectionMatrix'),
      pointSize: gl.getUniformLocation(this.program, 'u_pointSize'),
      unreadPointSize: gl.getUniformLocation(this.program, 'u_unreadPointSize'),
      sizeAttenuation: gl.getUniformLocation(this.program, 'u_sizeAttenuation'),
      pointScale: gl.getUniformLocation(this.program, 'u_pointScale'),
      pointSizeMax: gl.getUniformLocation(this.program, 'u_pointSizeMax'),
      pointPixelRatio: gl.getUniformLocation(this.program, 'u_pointPixelRatio'),
      gpuPointSizeMax: gl.getUniformLocation(this.program, 'u_gpuPointSizeMax'),
      pixelsPerScreenPixel: gl.getUniformLocation(this.program, 'u_pixelsPerScreenPixel'),
      highlightScale: gl.getUniformLocation(this.program, 'u_highlightScale'),
      highlightColor: gl.getUniformLocation(this.program, 'u_highlightColor'),
      highlightRingColor: gl.getUniformLocation(this.program, 'u_highlightRingColor'),
      ringWidth: gl.getUniformLocation(this.program, 'u_ringWidth'),
      ringStyle: gl.getUniformLocation(this.program, 'u_ringStyle'),
      time: gl.getUniformLocation(this.program, 'u_time'),
      glow: gl.getUniformLocation(this.program, 'u_glow'),
      fogNear: gl.getUniformLocation(this.program, 'u_fogNear'),
      fogScale: gl.getUniformLocation(this.program, 'u_fogScale'),
      lightingStrength: gl.getUniformLocation(this.program, 'u_lightingStrength'),
      lightDir: gl.getUniformLocation(this.program, 'u_lightDir'),
      halfDir: gl.getUniformLocation(this.program, 'u_halfDir'),
    };
    // Scratch for the per-draw products the shaders would otherwise form per vertex.
    this._shaderFrame = {
      modelView: new Float32Array(16),
      halfDir: new Float32Array(3),
      invCenterShade: 1,
    };

    // Per-view GPU buffer/VAO pairs + bookkeeping (views never share one, and
    // highlight attributes stay out of the viewer's shared default VAO).
    // LOD membership itself is shared by the spatial generation.
    this._viewBuffers = new Map();
    this._stagingBuffer = null;
    this._pendingBufferDeletes = new Set();
    this._pendingVertexArrayDeletes = new Set();
    this._pendingProgramDeletes = new Set();
    this._disposeStarted = false;
    this._disposed = false;

    // Track total highlighted count across all views (for UI feedback)
    this._totalHighlightedCount = 0;

    // Cache for highlighted cell indices - avoids scanning all cells on every rebuildBuffer
    // This dramatically improves performance when only a small fraction of cells are highlighted
    this._highlightedIndicesCache = null;  // Uint32Array (or adopted index list) of highlighted cells
    this._highlightDataRef = null;         // Reference to last highlightData array
    this._highlightDataVersion = 0;        // Incremented when cache is invalidated
    // Whether the cached publication set every listed cell to full intensity
    // (what the highlight state always publishes); see setHighlightedIndicesCache.
    this._cacheAtFullIntensity = false;

    // The ring's look, the shader quality's (`setQuality`).
    this.highlightStylesByQuality = HIGHLIGHT_STYLES_BY_QUALITY;
    const { scale, ringWidth, ringStyle, animated } = HIGHLIGHT_STYLES_BY_QUALITY.full;
    this.highlightScale = scale;
    this.highlightRingWidth = ringWidth;
    this.highlightRingStyle = ringStyle;
    this.highlightAnimated = animated;
    this._styleGeneration = 0;
    // A draw from a point store (`rebuildBuffer`): its slot-word pass and the
    // highlight bytes as a texture, both made on first use.
    this._slotWords = null;
    this._highlightTexture = null;
    // Off draws every highlight from records of its own: the reference the
    // draw from a point store is compared with (`setStoreDrawing`).
    this._storeDrawing = true;
    // Hands out `drawSerial`s: a view's serial changes whenever what its
    // highlight pass draws can change (see drawSerial).
    this._drawSerials = 0;

    // The reported GPU total is only useful if it describes the whole context,
    // and these per-view buffers are the second largest allocation in it.
    this._gpuAllocationReporter = (add) => this.collectGpuAllocations(add);
    hpRenderer?.registerGpuAllocationReporter?.(this._gpuAllocationReporter);
  }

  _releaseGpuAllocationReporter() {
    this.hpRenderer?.unregisterGpuAllocationReporter?.(
      this._gpuAllocationReporter
    );
    this._gpuAllocationReporter = null;
  }

  /**
   * Tell the memory inventory that this renderer's accepted bytes moved.
   *
   * Called from exactly the two places `gpuByteLength` changes, so the figure
   * the stats display and the benchmark panel read is current without either
   * recomputing on every read or walking anything dataset-sized.
   */
  _publishGpuAllocationChange() {
    this.hpRenderer?.notifyGpuAllocationsChanged?.();
  }

  setQuality(quality) {
    const style = this.highlightStylesByQuality[requireHighlightQuality(quality)];
    const changed =
      this.highlightScale !== style.scale ||
      this.highlightRingWidth !== style.ringWidth ||
      this.highlightRingStyle !== style.ringStyle ||
      this.highlightAnimated !== style.animated;
    this.highlightScale = style.scale;
    this.highlightRingWidth = style.ringWidth;
    this.highlightRingStyle = style.ringStyle;
    this.highlightAnimated = style.animated;
    if (changed) this._styleGeneration++;
    return changed;
  }

  /**
   * Update or invalidate the highlighted indices cache.
   * Call this when highlight data changes to enable fast iteration in rebuildBuffer.
   * @param {Uint8Array} highlightData - Highlight intensity per cell
   * @param {boolean} [forceRebuild=false] - Force full cache rebuild
   */
  updateHighlightCache(highlightData, forceRebuild = false) {
    // Handle null/undefined highlight data
    if (!highlightData) {
      if (this._highlightedIndicesCache !== null || this._highlightDataRef !== null) {
        this._highlightedIndicesCache = EMPTY_HIGHLIGHT_INDICES;
        this._highlightDataRef = null;
        this._cacheAtFullIntensity = false;
        this._highlightDataVersion++;
      }
      return;
    }

    // Check if we need to rebuild the cache:
    // 1. Force rebuild requested
    // 2. Cache doesn't exist
    // 3. Reference changed (different array)
    const needsRebuild = forceRebuild ||
      this._highlightedIndicesCache === null ||
      this._highlightDataRef !== highlightData;

    if (!needsRebuild) return;

    // Build new cache by scanning all cells: count, then fill an exact typed
    // owner, so a whole-dataset selection costs 4 bytes a cell with no growth.
    const len = highlightData.length;
    let count = 0;
    for (let i = 0; i < len; i++) {
      if (highlightData[i] >= MIN_VISIBLE_ALPHA_BYTE) count++;
    }
    const indices = new Uint32Array(count);
    let write = 0;
    for (let i = 0; i < len && write < count; i++) {
      if (highlightData[i] >= MIN_VISIBLE_ALPHA_BYTE) {
        indices[write++] = i;
      }
    }

    this._highlightedIndicesCache = indices;
    this._highlightDataRef = highlightData;
    this._cacheAtFullIntensity = false;
    this._highlightDataVersion++;
  }

  /**
   * Invalidate the highlight cache (call when highlight array contents change in-place)
   * The public updateHighlight lifecycle is the exact mutation boundary for
   * the caller-owned Uint8Array, so invalidation is generation-based rather
   * than an inaccurate sampled content hash.
   */
  invalidateHighlightCache() {
    this._highlightedIndicesCache = null;
    this._cacheAtFullIntensity = false;
    this._highlightDataVersion++;
  }

  /**
   * Directly set the highlighted indices cache (avoids O(n) full-array scan).
   * Call this when you already know which indices are highlighted (e.g., from the highlight groups of `app/state/domains/highlights.js`).
   *
   * Both the index list and `highlightData` are adopted by reference. That is
   * the same ownership rule the caller-owned `Uint8Array` has always followed:
   * `updateHighlight` is the exact mutation boundary, and a publication that
   * changes the set publishes a new list rather than editing the accepted one.
   * Copying the list here instead would allocate a second whole-dataset array
   * on every apply for no additional protection.
   *
   * @param {number[]|Uint32Array} indices - Highlighted cell indices, validated
   *   by the caller and not mutated after publication.
   * @param {Uint8Array} highlightData - Reference to the highlight data array
   */
  setHighlightedIndicesCache(indices, highlightData, fullIntensity = false) {
    // A lasso, proximity or KNN preview republishes on every pointer move,
    // mostly with the same cells. A publication into the same data array,
    // listing the same cells in the same order, every one at full intensity
    // as before, is the same picture: keep the generation, so no view
    // repacks or re-uploads its buffer and nothing redraws. The list must be
    // a new array to be compared; the same array object may have been
    // rewritten in place.
    const previous = this._highlightedIndicesCache;
    if (
      fullIntensity &&
      this._cacheAtFullIntensity &&
      this._highlightDataRef === highlightData &&
      previous !== null &&
      previous !== indices &&
      previous.length === indices.length
    ) {
      let same = true;
      for (let i = 0; i < indices.length; i++) {
        if (previous[i] !== indices[i]) {
          same = false;
          break;
        }
      }
      if (same) return false;
    }
    this._highlightedIndicesCache = indices;
    this._highlightDataRef = highlightData;
    this._cacheAtFullIntensity = fullIntensity;
    this._highlightDataVersion++;
    return true;
  }

  _createViewBufferRecord() {
    return {
      buffer: null,
      dimensionLevel: 0,
      drawFailure: null,
      // Vertices the draw submits: the records, or every slot of the point
      // store the highlight is drawn from (`storeBuffer`, in the store order
      // `storeOrder`, rendering/high-perf/store-order.js), most of them
      // rejected.
      drawCount: 0,
      storeBuffer: null,
      storeOrder: null,
      // Whether the records are in the order of the file's rows, not in the view's (`getLastDrawn`).
      byRow: false,
      // The view's visibility bytes as a texture, for a draw from the store.
      visibleTexture: null,
      // What the VAO's attributes point at: the record buffer, or the store
      // (of `layoutDimension` components a point).
      layoutSource: null,
      layoutDimension: 0,
      // See drawSerial.
      drawSerial: 0,
      drawStyleGeneration: -1,
      failedPublication: null,
      geometryGeneration: 0,
      // Byte length of the accepted GPU data store, tracked separately from
      // `pointCount` because a failed publication revokes the draw count while
      // deliberately retaining the allocation for a later retry.
      gpuByteLength: 0,
      // Largest store size WebGL has accepted for this buffer with the error
      // queue checked; see `rebuildBuffer`.
      verifiedByteLength: 0,
      highlightGeneration: -1,
      lodMembership: null,
      pointCount: 0,
      published: false,
      transparencyGeneration: -1,
      vertexArray: null,
      // Drawn from a segmented point store (`point-store-segments.js`): the
      // store's segments, and a VAO for each segment after the first
      // (`vertexArray` is the first's), each binding that segment's
      // positions and its run of slot words.
      storeSegments: null,
      segmentVertexArrays: [],
      // The buffers those VAOs read the cells' layers from, a segment each
      // (null: none, every cell read), and the layers (`colorLayersOf`) the
      // records hold (null: of cells all read).
      layerBuffers: [],
      recordLayers: null,
    };
  }

  /**
   * Report every GPU data store this renderer owns to a memory inventory.
   *
   * The highlight buffers are per view and hold sixteen bytes for every
   * selected and visible cell, which at whole-dataset selections is larger
   * than either of the renderer's point streams (12 and 4 bytes a point). They
   * are reported here because `HighPerfRenderer._refreshGpuMemoryStats` — which
   * feeds `stats.gpuMemoryMB`, the stats display and the benchmark panel — can
   * only inventory handles it owns, and these are not among them.
   *
   * Retired buffers are deliberately not reported: every path that detaches one
   * flushes the deletion inside the same synchronous operation and throws if
   * WebGL refuses, so there is no steady state in which a retired highlight
   * buffer is resident but unreported.
   *
   * @param {(handle: unknown, byteLength: number) => void} add - Inventory sink
   *   that deduplicates by WebGL handle.
   */
  collectGpuAllocations(add) {
    if (typeof add !== 'function') {
      throw new ContractError('highlight-inventory-sink',
        'Highlight GPU allocation inventory requires an exact sink function.'
      );
    }
    for (const viewBuffer of this._viewBuffers.values()) {
      const visible = viewBuffer.visibleTexture ?? null;
      if (visible !== null) add(visible.texture, visible.byteLength);
      if (viewBuffer.buffer === null) continue;
      add(viewBuffer.buffer, viewBuffer.gpuByteLength);
    }
    if (this._highlightTexture) add(this._highlightTexture.texture, this._highlightTexture.byteLength);
  }

  _queueViewResourceHandles(buffer, vertexArray) {
    if (vertexArray !== null) {
      this._pendingVertexArrayDeletes.add(vertexArray);
    }
    if (buffer !== null) {
      this._pendingBufferDeletes.add(buffer);
    }
  }

  _detachViewResources(viewBuffer) {
    const buffer = viewBuffer.buffer;
    const vertexArray = viewBuffer.vertexArray;
    for (const extra of viewBuffer.segmentVertexArrays ?? []) this._pendingVertexArrayDeletes.add(extra);
    viewBuffer.segmentVertexArrays = [];
    viewBuffer.storeSegments = null;
    const visible = viewBuffer.visibleTexture ?? null;
    if (visible !== null) {
      viewBuffer.visibleTexture = null;
      deleteTextureTracked(this.gl, visible.texture);
    }
    // Detach the complete logical pair before either deletion can fail.
    viewBuffer.buffer = null;
    viewBuffer.vertexArray = null;
    viewBuffer.gpuByteLength = 0;
    viewBuffer.verifiedByteLength = 0;
    this._queueViewResourceHandles(buffer, vertexArray);
    this._publishGpuAllocationChange();
  }

  _publicationFailureMatches(
    viewBuffer,
    lodMembership,
    geometryGeneration,
    dimensionLevel,
    transparencyGeneration
  ) {
    const failed = viewBuffer?.failedPublication;
    return (
      failed !== null &&
      failed !== undefined &&
      failed.highlightGeneration === this._highlightDataVersion &&
      failed.geometryGeneration === geometryGeneration &&
      failed.dimensionLevel === dimensionLevel &&
      failed.lodMembership === lodMembership &&
      failed.transparencyGeneration === transparencyGeneration
    );
  }

  /**
   * Fence one failed compact-buffer publication until a meaningful semantic
   * generation changes. Failure records are allocated only on the exceptional
   * path; successful animation frames compare scalar/reference certificates.
   */
  recordPublicationFailure(
    lodMembership,
    viewId,
    geometryGeneration,
    dimensionLevel,
    transparencyGeneration
  ) {
    const vid = requireHighlightViewId(viewId);
    const exactDimensionLevel =
      requireHighlightDimension(dimensionLevel);
    const exactGeometryGeneration =
      requireHighlightGeometryGeneration(geometryGeneration);
    const exactTransparencyGeneration =
      requireHighlightTransparencyGeneration(transparencyGeneration);
    const pointCount = this._highlightDataRef?.length ?? null;
    const exactMembership = requireLodMembership(lodMembership, {
      pointCount: pointCount,
      dimensionLevel: exactDimensionLevel,
      owner: 'Highlight LOD membership',
    });
    let viewBuffer = this._viewBuffers.get(vid);
    if (viewBuffer === undefined) {
      viewBuffer = this._createViewBufferRecord();
      this._viewBuffers.set(vid, viewBuffer);
    }
    viewBuffer.failedPublication = {
      dimensionLevel: exactDimensionLevel,
      geometryGeneration: exactGeometryGeneration,
      highlightGeneration: this._highlightDataVersion,
      lodMembership: exactMembership,
      transparencyGeneration: exactTransparencyGeneration,
    };
    // Retain the accepted buffer/VAO allocation for a later semantic retry,
    // but revoke its draw count immediately. Drawing the previous generation
    // after a failed geometry/LOD/filter publication would present stale cells.
    viewBuffer.drawFailure = null;
    viewBuffer.pointCount = 0;
    viewBuffer.drawCount = 0;
    viewBuffer.drawSerial = ++this._drawSerials;
    this._recomputeTotalHighlightedCount();
  }

  _commitEmptyViewBuffer(
    viewBuffer,
    lodMembership,
    geometryGeneration,
    dimensionLevel,
    transparencyGeneration
  ) {
    if (
      viewBuffer.buffer !== null ||
      viewBuffer.vertexArray !== null
    ) {
      // Commit the non-drawable state before the first fallible GL call. Even
      // hostile deletion failures must never leave stale highlights dispatchable.
      this._detachViewResources(viewBuffer);
    }

    viewBuffer.dimensionLevel = dimensionLevel;
    viewBuffer.drawFailure = null;
    viewBuffer.failedPublication = null;
    viewBuffer.geometryGeneration = geometryGeneration;
    viewBuffer.highlightGeneration = this._highlightDataVersion;
    viewBuffer.lodMembership = lodMembership;
    viewBuffer.pointCount = 0;
    viewBuffer.drawCount = 0;
    viewBuffer.storeBuffer = null;
    viewBuffer.storeOrder = null;
    viewBuffer.byRow = false;
    viewBuffer.published = true;
    viewBuffer.transparencyGeneration = transparencyGeneration;
    viewBuffer.drawSerial = ++this._drawSerials;
  }

  _publishEmptyViewBuffer(
    viewBuffer,
    viewId,
    lodMembership,
    geometryGeneration,
    dimensionLevel,
    transparencyGeneration
  ) {
    this._commitEmptyViewBuffer(
      viewBuffer,
      lodMembership,
      geometryGeneration,
      dimensionLevel,
      transparencyGeneration
    );
    this._recomputeTotalHighlightedCount();

    // A semantic publication retries any previously retained GPU owner once.
    // Exact cache-hit frames below do not turn hostile cleanup into a RAF storm.
    if (
      this._pendingBufferDeletes.size > 0 ||
      this._pendingVertexArrayDeletes.size > 0
    ) {
      const failures = this._flushPendingResourceDeletes();
      if (failures.length > 0) {
        throw Object.assign(new AggregateError(
          failures,
          `Empty highlight publication for view "${viewId}" retains ${failures.length} pending GPU retirement failure(s).`
        ), { code: 'highlight-retirement-pending' });
      }
    }
  }

  /**
   * Return whether one exact per-view compact buffer generation is stale.
   */
  needsRefresh(
    lodMembership,
    viewId,
    geometryGeneration,
    dimensionLevel,
    transparencyGeneration
  ) {
    const vid = requireHighlightViewId(viewId);
    const exactDimensionLevel =
      requireHighlightDimension(dimensionLevel);
    const exactGeometryGeneration =
      requireHighlightGeometryGeneration(geometryGeneration);
    const exactTransparencyGeneration =
      requireHighlightTransparencyGeneration(transparencyGeneration);
    const pointCount = this._highlightDataRef?.length ?? null;
    const exactMembership = requireLodMembership(lodMembership, {
      pointCount: pointCount,
      dimensionLevel: exactDimensionLevel,
      owner: 'Highlight LOD membership',
    });
    const viewBuffer = this._viewBuffers.get(vid);

    if (
      this._publicationFailureMatches(
        viewBuffer,
        exactMembership,
        exactGeometryGeneration,
        exactDimensionLevel,
        exactTransparencyGeneration
      )
    ) {
      return false;
    }

    return (
      viewBuffer === undefined ||
      viewBuffer.published !== true ||
      this._pointStoreMoved(vid, viewBuffer) ||
      this._recordLayersMoved(vid, viewBuffer) ||
      viewBuffer.highlightGeneration !== this._highlightDataVersion ||
      viewBuffer.geometryGeneration !== exactGeometryGeneration ||
      viewBuffer.dimensionLevel !== exactDimensionLevel ||
      viewBuffer.lodMembership !== exactMembership ||
      viewBuffer.transparencyGeneration !==
        exactTransparencyGeneration ||
      (
        viewBuffer.pointCount > 0 &&
        (
          viewBuffer.buffer === null ||
          viewBuffer.vertexArray === null
        )
      )
    );
  }

  /**
   * Publish an exact empty highlight generation without consulting LOD or
   * geometry owners. This retires stale draw counts and remains a cache hit on
   * subsequent empty frames while allocating no CPU/GPU point storage.
   */
  publishEmptyView(viewId) {
    const vid = requireHighlightViewId(viewId);
    let viewBuffer = this._viewBuffers.get(vid);
    if (
      viewBuffer?.published === true &&
      viewBuffer.pointCount === 0 &&
      viewBuffer.highlightGeneration === this._highlightDataVersion &&
      viewBuffer.dimensionLevel === 0 &&
      viewBuffer.geometryGeneration === 0 &&
      viewBuffer.lodMembership === null &&
      viewBuffer.transparencyGeneration === -1
    ) {
      return false;
    }
    if (viewBuffer === undefined) {
      viewBuffer = this._createViewBufferRecord();
      this._viewBuffers.set(vid, viewBuffer);
    }
    this._publishEmptyViewBuffer(
      viewBuffer,
      vid,
      null,
      0,
      0,
      -1
    );
    return true;
  }

  /**
   * Publish the current empty highlight generation to every existing view.
   *
   * Hidden/focused-out panes do not participate in the render loop, so waiting
   * for their next frame can retain one dataset-sized compact buffer per pane.
   * Detach every logical owner before attempting any fallible WebGL deletion.
   */
  publishEmptyViews() {
    const pendingPublications = [];
    for (const [viewId, viewBuffer] of this._viewBuffers) {
      if (
        viewBuffer.published === true &&
        viewBuffer.pointCount === 0 &&
        viewBuffer.highlightGeneration === this._highlightDataVersion &&
        viewBuffer.dimensionLevel === 0 &&
        viewBuffer.geometryGeneration === 0 &&
        viewBuffer.lodMembership === null &&
        viewBuffer.transparencyGeneration === -1
      ) continue;
      pendingPublications.push([viewId, viewBuffer]);
    }
    if (pendingPublications.length === 0) return false;

    // `_publishEmptyViewBuffer` normally flushes after committing one view.
    // Temporarily detach all buffers first so one hostile delete cannot leave a
    // later hidden pane drawable under the superseded highlight generation.
    for (const [, viewBuffer] of pendingPublications) {
      this._commitEmptyViewBuffer(
        viewBuffer,
        null,
        0,
        0,
        -1
      );
    }
    this._recomputeTotalHighlightedCount();

    const failures = this._flushPendingResourceDeletes();
    if (failures.length > 0) {
      throw Object.assign(new AggregateError(
        failures,
        `Empty highlight publication across ${formatCountOf(pendingPublications.length, 'view')} retains ${failures.length} pending GPU retirement failure(s).`
      ), { code: 'highlight-retirement-pending' });
    }
    return true;
  }

  /**
   * Which of some highlighted cells a view draws last, as a function
   * of those cells: the ring on top. A highlight drawn from its own records
   * draws them by row (all are one color, so which lies on top shows nothing
   * of the data, and sorting them would cost more than packing them, at every
   * move of a lasso); any other in the view's order.
   *
   * @param {string} viewId
   * @param {import('./high-perf/spatial-index.js').SpatialIndex|null} spatialIndex - The view's tree.
   * @returns {(cells: number[]) => number}
   */
  getLastDrawn(viewId, spatialIndex) {
    return this._viewBuffers.get(viewId)?.byRow === true
      ? cells => cells.reduce((last, cell) => Math.max(last, cell), -1)
      : this.hpRenderer.getLastDrawn(viewId, spatialIndex);
  }

  /**
   * Rebuild the highlight buffer with positions of highlighted cells.
   * Only includes cells that are both highlighted AND visible (LOD + frustum + filtering).
   *
   * Per-view transparency is now respected: cells filtered out in a view will NOT
   * show highlights in that view. This ensures View A's highlights don't leak into
   * View B when those cells are filtered out in View B.
   *
   * Now supports per-view buffers for multi-view rendering.
   * @param {Uint8Array} highlightData - Highlight intensity per cell
   * @param {Float32Array} positions - Position data
   * @param {Object|null} lodMembership - Shared exact LOD descriptor, or null
   * @param {string} viewId - Exact view ID
   * @param {Uint8Array} viewTransparency - Exact per-view transparency
   * @param {number} geometryGeneration - Exact renderer geometry generation
   * @param {number} dimensionLevel - Exact view dimension
   * @param {number} transparencyGeneration - Exact filtering generation
   */
  rebuildBuffer(
    highlightData,
    positions,
    lodMembership,
    viewId,
    viewTransparency,
    geometryGeneration,
    dimensionLevel,
    transparencyGeneration
  ) {
    const gl = this.gl;
    const vid = requireHighlightViewId(viewId);
    const exactDimensionLevel =
      requireHighlightDimension(dimensionLevel);
    const exactPositions = positions;
    const pointCount = requireHighlightPositions(
      exactPositions,
      exactDimensionLevel
    );
    const exactHighlightData = requireHighlightData(highlightData, pointCount);
    const exactMembership = requireLodMembership(lodMembership, {
      pointCount: pointCount,
      dimensionLevel: exactDimensionLevel,
      owner: 'Highlight LOD membership',
    });
    const exactTransparency = requireHighlightTransparency(
      viewTransparency,
      pointCount
    );
    const exactGeometryGeneration =
      requireHighlightGeometryGeneration(geometryGeneration);
    const exactTransparencyGeneration =
      requireHighlightTransparencyGeneration(transparencyGeneration);

    // Use cached highlighted indices for fast iteration (avoids scanning all 10M+ cells)
    // Cache is rebuilt only at the exact updateHighlight publication boundary.
    this.updateHighlightCache(exactHighlightData);
    const highlightedIndices = this._highlightedIndicesCache;
    // The level's cells (`LodMembership`): by admission level, or the first
    // `lodPrefix` cells (every cell at full detail).
    const admissionLevels =
      exactMembership?.admissionLevels ?? null;
    const activeLodLevel =
      exactMembership?.lodLevel ?? -1;
    const lodPrefix = exactMembership === null || admissionLevels !== null
      ? pointCount
      : exactMembership.count;
    // The fewer candidates: the level's cells (its indices, or its first
    // `count` cells) when the level is smaller than the highlight, else
    // the highlighted cells.
    const iterateLodPrefix =
      exactMembership !== null &&
      exactMembership.count < highlightedIndices.length &&
      (exactMembership.indices !== null || admissionLevels === null);
    const candidateIndices = iterateLodPrefix
      ? exactMembership.indices
      : highlightedIndices;
    const candidateCount = iterateLodPrefix
      ? exactMembership.count
      : highlightedIndices.length;

    // Get or create per-view buffer entry
    let viewBuffer = this._viewBuffers.get(vid);
    if (!viewBuffer) {
      viewBuffer = this._createViewBufferRecord();
      this._viewBuffers.set(vid, viewBuffer);
    }

    // Two exact ways to draw the same rings: from records of their own (XYZ
    // gathered from the source positions, a color word), in the candidates'
    // order, or from the view's point store, in the store's order (with a
    // reduced level of detail the candidates are the level's members in that
    // very order), with a color word for each of its slots, written on the GPU
    // from the highlight and visibility bytes, and the cells not admitted
    // rejected by the vertex shader. The second is taken when it writes no
    // more bytes than the first: gathering millions of positions on the CPU
    // is most of a highlight of every cell, and the store is cleared by the GPU
    // process before it is written (measured: 28_decisions_rendering_layers.md).
    const store = this._storeDrawing
      ? this._slotStoreFor(vid, exactPositions, exactDimensionLevel, exactMembership)
      : null;
    const fromStore = store !== null
      && candidateCount * HIGHLIGHT_RECORD_BYTES >= store.slots * HIGHLIGHT_SLOT_BYTES;
    let count;
    if (fromStore) {
      count = countAdmittedCells(
        exactHighlightData,
        exactTransparency,
        admissionLevels,
        activeLodLevel,
        lodPrefix
      );
    } else {
      // Count visible highlighted cells using cached indices
      // Frustum clipping remains GPU-owned; CPU packing applies only the shared
      // LOD prefix and the exact point-shader alpha boundary.
      count = countHighlightRecords(
        candidateIndices,
        candidateCount,
        iterateLodPrefix,
        exactHighlightData,
        admissionLevels,
        activeLodLevel,
        lodPrefix,
        exactTransparency
      );
    }

    if (count === 0) {
      this._publishEmptyViewBuffer(
        viewBuffer,
        vid,
        exactMembership,
        exactGeometryGeneration,
        exactDimensionLevel,
        exactTransparencyGeneration
      );
      return;
    }

    const BYTES_PER_POINT = HIGHLIGHT_RECORD_BYTES;
    const byteLength = fromStore ? store.slots * HIGHLIGHT_SLOT_BYTES : count * BYTES_PER_POINT;

    const hasBuffer = viewBuffer.buffer !== null;
    const hasVertexArray = viewBuffer.vertexArray !== null;
    if (hasBuffer !== hasVertexArray) {
      throw Object.assign(new Error(
        `Highlight view "${vid}" has an incomplete GPU buffer/VAO pair.`
      ), { code: 'highlight-buffer-pair' });
    }

    const isInitialPublication = !hasBuffer;
    // `gl.getError()` is a synchronous round trip to the GPU process that
    // waits for every queued command, including the frames still on the GPU
    // (28_decisions_rendering_layers.md), and this runs in a frame. Nothing
    // here reads it: a first allocation, or one larger than any this buffer
    // has already been verified to hold (where OUT_OF_MEMORY lives), is
    // checked once the GPU has run it (`_checkHighlightStoreLater`); a store
    // re-sized at or below a size WebGL has already accepted for it is not.
    // The writes around it allocate nothing, so only a lost context can
    // refuse them. Any failed publication resets the watermark, so the next
    // one verifies again.
    const verifyPublication =
      isInitialPublication || byteLength > viewBuffer.verifiedByteLength;
    // A store drawn from keeps its size when it is large enough: the pass
    // writes the slots it needs.
    const resize = !fromStore || isInitialPublication || viewBuffer.gpuByteLength < byteLength;
    const storeBytes = resize ? byteLength : viewBuffer.gpuByteLength;
    let candidateBuffer = viewBuffer.buffer;
    let candidateVertexArray = viewBuffer.vertexArray;
    const recordLayers = fromStore ? null : this._partlyReadLayersOf(vid);
    let publicationError = null;
    const restorationFailures = [];
    requireLiveContext(
      gl,
      `Highlight buffer publication for view "${vid}" preflight`
    );
    try {
      if (isInitialPublication) {
        candidateBuffer = gl.createBuffer();
        if (!candidateBuffer) {
          requireCleanWebGLState(
            gl,
            `Highlight buffer allocation for view "${vid}"`
          );
          throw Object.assign(new Error(
            `Unable to allocate the highlight buffer for view "${vid}".`
          ), { code: 'gpu-buffer-creation' });
        }
        candidateVertexArray = gl.createVertexArray();
        if (!candidateVertexArray) {
          requireCleanWebGLState(
            gl,
            `Highlight vertex-array allocation for view "${vid}"`
          );
          throw Object.assign(new Error(
            `Unable to allocate the highlight vertex array for view "${vid}".`
          ), { code: 'gpu-vertex-array-creation' });
        }
      }

      gl.bindVertexArray(candidateVertexArray);
      gl.bindBuffer(gl.ARRAY_BUFFER, candidateBuffer);
      if (fromStore) {
        if (resize) {
          gl.bufferData(gl.ARRAY_BUFFER, byteLength, gl.DYNAMIC_DRAW);
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, null);
        gl.bindVertexArray(null);
        // Written at every highlight change: checked in a later frame, so
        // the write never waits for the GPU (`deferWebGLErrorCheck`).
        this._slotWordWriter().writeHighlightWords(
          candidateBuffer,
          store.slots,
          store.order,
          this._highlightByteTexture(exactHighlightData),
          this._visibleByteTexture(viewBuffer, exactTransparency, exactTransparencyGeneration),
          MIN_VISIBLE_ALPHA_BYTE,
          {
            onError: error => {
              // The next publication verifies again, as after any failure.
              viewBuffer.verifiedByteLength = 0;
              notices.error(`${joinFailure(`The highlights could not be drawn in a view`, sayFailure(error))}`, { category: 'render', ...failureDetails(error) });
            },
          }
        );
        gl.bindVertexArray(candidateVertexArray);
        gl.bindBuffer(gl.ARRAY_BUFFER, candidateBuffer);
      } else {
        // Size the store first. WebGL 2 leaves the accepted data store untouched
        // when this call fails, and the size is validated before any chunk is
        // written into it, so replacement OOM remains retryable without
        // retaining a second GPU buffer.
        gl.bufferData(gl.ARRAY_BUFFER, byteLength, gl.DYNAMIC_DRAW);
        this._uploadHighlightChunks(
          candidateIndices,
          candidateCount,
          iterateLodPrefix,
          exactHighlightData,
          admissionLevels,
          activeLodLevel,
          lodPrefix,
          exactTransparency,
          exactPositions,
          exactDimensionLevel,
          recordLayers?.colors ?? null
        );
      }
      // The attribute layout of the source drawn from, set when the VAO is
      // new or its source changed (records, or which store).
      const layoutSource = fromStore ? store.buffer : candidateBuffer;
      if (isInitialPublication || viewBuffer.layoutSource !== layoutSource
        || viewBuffer.layoutDimension !== exactDimensionLevel
        || (fromStore && viewBuffer.storeSegments !== store.buffer.segments)) {
        if (fromStore) {
          // One VAO a store segment: the segment's positions, and its run of
          // slot words in the one word buffer. The axes a store does not
          // have read as 0, as records write them.
          this._bindStoreSegmentLayouts(viewBuffer, candidateVertexArray, store.buffer, candidateBuffer, exactDimensionLevel);
          gl.bindVertexArray(candidateVertexArray);
        } else {
          this._releaseStoreSegmentLayouts(viewBuffer);
          gl.enableVertexAttribArray(this.attribLocations.position);
          gl.vertexAttribPointer(
            this.attribLocations.position,
            3,
            gl.FLOAT,
            false,
            BYTES_PER_POINT,
            0
          );
          gl.enableVertexAttribArray(this.attribLocations.color);
          gl.vertexAttribPointer(
            this.attribLocations.color,
            4,
            gl.UNSIGNED_BYTE,
            true,
            BYTES_PER_POINT,
            12
          );
          bindByteAttribute(gl, this.attribLocations.cellLayer, candidateBuffer, BYTES_PER_POINT, RECORD_LAYER_OFFSET);
        }
      }
      requireLiveContext(
        gl,
        `Highlight buffer publication for view "${vid}"`
      );
    } catch (error) {
      publicationError = error;
    } finally {
      try {
        gl.bindVertexArray(null);
      } catch (error) {
        restorationFailures.push(error);
      }
      try {
        gl.bindBuffer(gl.ARRAY_BUFFER, null);
      } catch (error) {
        restorationFailures.push(error);
      }
    }

    if (
      publicationError !== null ||
      restorationFailures.length > 0
    ) {
      viewBuffer.verifiedByteLength = 0;
      if (isInitialPublication) {
        this._queueViewResourceHandles(
          candidateBuffer,
          candidateVertexArray
        );
      }
      const cleanupFailures = isInitialPublication
        ? this._flushPendingResourceDeletes()
        : [];
      const failures = [
        ...(publicationError === null ? [] : [publicationError]),
        ...restorationFailures,
        ...cleanupFailures,
      ];
      if (failures.length === 1) throw failures[0];
      throw Object.assign(new AggregateError(
        failures,
        `Highlight buffer/VAO publication for view "${vid}" failed with ${failures.length - 1} restoration or retirement failure(s).`
      ), { code: 'highlight-publication-failed' });
    }

    if (isInitialPublication) {
      viewBuffer.buffer = candidateBuffer;
      viewBuffer.vertexArray = candidateVertexArray;
    }

    viewBuffer.dimensionLevel = exactDimensionLevel;
    viewBuffer.drawFailure = null;
    viewBuffer.failedPublication = null;
    viewBuffer.geometryGeneration = exactGeometryGeneration;
    // `bufferData` replaced the whole data store, so the accepted allocation is
    // exactly the bytes just uploaded.
    const gpuByteLengthChanged =
      viewBuffer.gpuByteLength !== storeBytes;
    viewBuffer.gpuByteLength = storeBytes;
    if (verifyPublication && resize) viewBuffer.verifiedByteLength = byteLength;
    viewBuffer.highlightGeneration = this._highlightDataVersion;
    viewBuffer.lodMembership = exactMembership;
    viewBuffer.pointCount = count;
    viewBuffer.drawCount = fromStore ? store.slots : count;
    viewBuffer.layoutSource = fromStore ? store.buffer : viewBuffer.buffer;
    viewBuffer.layoutDimension = exactDimensionLevel;
    viewBuffer.storeBuffer = fromStore ? store.buffer : null;
    viewBuffer.storeOrder = fromStore ? store.order : null;
    viewBuffer.byRow = !fromStore && (candidateIndices === null || candidateIndices === highlightedIndices);
    viewBuffer.recordLayers = recordLayers?.layers ?? null;
    viewBuffer.published = true;
    viewBuffer.transparencyGeneration =
      exactTransparencyGeneration;
    viewBuffer.drawSerial = ++this._drawSerials;

    // Recompute total count across all views for UI feedback
    this._recomputeTotalHighlightedCount();
    // A republication at the same size is the common case during camera motion
    // and leaves the reported total unchanged, so it is not worth an inventory.
    if (gpuByteLengthChanged) this._publishGpuAllocationChange();
    // Deferred after the whole commit: a context without fences reads the
    // check at once, and its failure must land on the published record.
    if (verifyPublication && resize) {
      this._checkHighlightStoreLater(viewBuffer, vid, viewBuffer.buffer, byteLength);
    }
  }

  /**
   * Check a highlight store sized larger than any before it once the GPU has
   * run it and every frame (`deferWebGLErrorCheck`). Asked then (the failure
   * path only), a store the driver refused holds fewer bytes than it was
   * sized to: the view draws no highlights, its publication is fenced until
   * a generation changes (as `recordPublicationFailure` fences one), and the
   * failure is reported where a publication's own throw is
   * (`onPublicationFailure`).
   * @private
   */
  _checkHighlightStoreLater(viewBuffer, vid, buffer, byteLength) {
    const gl = this.gl;
    const held = () => viewBuffer.buffer === buffer && viewBuffer.verifiedByteLength === byteLength;
    deferWebGLErrorCheck(gl, {
      label: `Highlight store for view "${vid}"`,
      owner: this,
      diagnose: () => {
        if (!held() || gl.isContextLost()) return;
        const bound = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        const size = gl.getBufferParameter(gl.ARRAY_BUFFER, gl.BUFFER_SIZE);
        gl.bindBuffer(gl.ARRAY_BUFFER, bound);
        if (size < byteLength) {
          throw Object.assign(new RangeError(`The highlight store of a view was refused by the graphics card (${formatCount(size)} of ${formatCountOf(byteLength, 'byte')} held)`), { code: 'highlight-store-refused' });
        }
      },
      onError: error => {
        if (!held()) return;
        viewBuffer.verifiedByteLength = 0;
        viewBuffer.gpuByteLength = 0;
        viewBuffer.failedPublication = {
          dimensionLevel: viewBuffer.dimensionLevel,
          geometryGeneration: viewBuffer.geometryGeneration,
          highlightGeneration: viewBuffer.highlightGeneration,
          lodMembership: viewBuffer.lodMembership,
          transparencyGeneration: viewBuffer.transparencyGeneration,
        };
        viewBuffer.pointCount = 0;
        viewBuffer.drawCount = 0;
        viewBuffer.drawSerial = ++this._drawSerials;
        this._recomputeTotalHighlightedCount();
        this.onPublicationFailure?.(error, vid);
      },
    });
  }

  /**
   * Pack the admitted highlighted cells into the bound, already sized store
   * through one fixed staging block, in candidate order. The admission test is
   * the one `rebuildBuffer` counted with, so exactly `count` cells are written.
   * @private
   */
  _uploadHighlightChunks(
    candidateIndices,
    candidateCount,
    iterateLodPrefix,
    highlightData,
    admissionLevels,
    activeLodLevel,
    lodPrefix,
    transparency,
    positions,
    dimension,
    cellColors
  ) {
    const gl = this.gl;
    this._stagingBuffer ??= createHighlightStaging();
    const { colorView, posView, wordView } = this._stagingBuffer;
    let writtenBytes = 0;
    let next = 0;
    while (next < candidateCount) {
      next = packHighlightRecords(
        candidateIndices,
        candidateCount,
        next,
        iterateLodPrefix,
        highlightData,
        admissionLevels,
        activeLodLevel,
        lodPrefix,
        transparency,
        positions,
        dimension,
        cellColors,
        colorView,
        posView,
        wordView,
        PACKED_RECORDS
      );
      const slots = PACKED_RECORDS[0];
      if (slots > 0) {
        gl.bufferSubData(gl.ARRAY_BUFFER, writtenBytes, colorView, 0, slots * 16);
        writtenBytes += slots * 16;
      }
    }
  }


  /**
   * Recompute total highlighted count across all views.
   * Called when a view's buffer is rebuilt.
   * @private
   */
  _recomputeTotalHighlightedCount() {
    let total = 0;
    for (const viewBuffer of this._viewBuffers.values()) {
      total += viewBuffer.pointCount || 0;
    }
    this._totalHighlightedCount = total;
  }

  /**
   * Get point count for a specific view, or total count if no viewId specified
   * @param {string} [viewId] - View ID (optional, returns total count if not specified)
   */
  getPointCount(viewId) {
    const viewBuffer = this._viewBuffers.get(requireHighlightViewId(viewId));
    return viewBuffer ? viewBuffer.pointCount : 0;
  }

  getTotalPointCount() {
    return this._totalHighlightedCount;
  }

  /**
   * Whether the drawn highlights change with time. Only an animated style
   * (HIGHLIGHT_STYLES_BY_QUALITY) pulses and shimmers (`u_glow`, `u_time` in
   * HP_FS_HIGHLIGHT), and only while the person has not asked for reduced
   * motion (`utils/reduced-motion.js`; the viewer redraws when that setting
   * changes); otherwise the rings are a still picture, and a still picture
   * must not keep the viewer redrawing every point every frame.
   */
  isAnimated() {
    return this._totalHighlightedCount > 0 && this._pulses();
  }

  /** Whether the rings pulse: an animated style, motion not reduced. */
  _pulses() {
    return this.highlightAnimated === true && !prefersReducedMotion();
  }

  /**
   * A number that changes whenever what this view's highlight pass draws can
   * change other than by the frame time: its records (published, emptied,
   * revoked after a failed publication) or the style. Equal serials mean
   * equal draws at equal times; the antialiased pulse relies on it to know
   * the rings it drew last frame (pulse-sample-mask.js).
   */
  drawSerial(viewId) {
    const viewBuffer = this._viewBuffers.get(requireHighlightViewId(viewId));
    if (viewBuffer === undefined) return 0;
    if (viewBuffer.drawStyleGeneration !== this._styleGeneration) {
      viewBuffer.drawStyleGeneration = this._styleGeneration;
      viewBuffer.drawSerial = ++this._drawSerials;
    }
    return viewBuffer.drawSerial;
  }

  /**
   * Start compiling the pass that writes a point store's slot words, so the
   * first highlight drawn from a store does not wait for it.
   */
  prepareStoreDrawing() {
    this._slotWordWriter().prewarm(['highlight']);
  }

  /**
   * Draw highlights from point stores where that is cheaper (on, the
   * default), or always from records of their own. Every view republishes.
   */
  setStoreDrawing(enabled) {
    if (typeof enabled !== 'boolean') throw new ContractError('highlight-store-flag', 'Highlight store drawing must be an exact boolean.');
    this._storeDrawing = enabled;
    for (const viewBuffer of this._viewBuffers.values()) viewBuffer.published = false;
  }

  /** Views whose highlights are drawn from their point store now. */
  getStoreDrawnViewCount() {
    let count = 0;
    for (const viewBuffer of this._viewBuffers.values()) {
      if ((viewBuffer.storeBuffer ?? null) !== null && viewBuffer.pointCount > 0) count++;
    }
    return count;
  }

  /**
   * Bind one VAO a segment of the point store `positions`
   * (`point-store-segments.js`): `first` (the view's own VAO) for the first
   * segment, a VAO of `viewBuffer.segmentVertexArrays` for each later one,
   * each reading that segment's positions and the segment's run of slot words
   * in `words` (one 4-byte word a slot, from the segment's first slot).
   * Leaves no VAO bound.
   * @private
   */
  _bindStoreSegmentLayouts(viewBuffer, first, positions, words, dimension) {
    const gl = this.gl;
    const segments = positions.segments;
    const extras = viewBuffer.segmentVertexArrays ?? [];
    while (extras.length > segments.length - 1) this._pendingVertexArrayDeletes.add(extras.pop());
    while (extras.length < segments.length - 1) {
      const vao = gl.createVertexArray();
      if (!vao) throw Object.assign(new Error('Unable to allocate a highlight vertex array for a point-store segment.'), { code: 'gpu-vertex-array-creation' });
      extras.push(vao);
    }
    viewBuffer.segmentVertexArrays = extras;
    for (let index = 0; index < segments.length; index++) {
      gl.bindVertexArray(index === 0 ? first : extras[index - 1]);
      gl.bindBuffer(gl.ARRAY_BUFFER, segments[index].buffer);
      gl.enableVertexAttribArray(this.attribLocations.position);
      gl.vertexAttribPointer(this.attribLocations.position, dimension, gl.FLOAT, false, dimension * 4, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, words);
      gl.enableVertexAttribArray(this.attribLocations.color);
      gl.vertexAttribPointer(
        this.attribLocations.color, 4, gl.UNSIGNED_BYTE, true, HIGHLIGHT_SLOT_BYTES,
        segments[index].first * HIGHLIGHT_SLOT_BYTES
      );
      releaseVertexAttribute(gl, this.attribLocations.cellLayer, segments[index].buffer);
    }
    gl.bindVertexArray(null);
    viewBuffer.storeSegments = segments;
    viewBuffer.layerBuffers = segments.map(() => null);
  }

  /**
   * Have a view's highlights, drawn from its point store, read their cells'
   * layers from `colors`, the store of its colors the points were drawn with
   * (null: every cell is read), which a new coloring replaces.
   * @private
   */
  _bindStoreCellLayers(viewBuffer, colors) {
    const gl = this.gl;
    const segments = viewBuffer.storeSegments;
    const bound = viewBuffer.layerBuffers;
    for (let index = 0; index < segments.length; index++) {
      const buffer = colors === null ? null : colors.segments[index].buffer;
      if (bound[index] === buffer) continue;
      gl.bindVertexArray(index === 0 ? viewBuffer.vertexArray : viewBuffer.segmentVertexArrays[index - 1]);
      if (buffer === null) releaseVertexAttribute(gl, this.attribLocations.cellLayer, segments[index].buffer);
      else bindByteAttribute(gl, this.attribLocations.cellLayer, buffer, 4, 3);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      bound[index] = buffer;
    }
  }

  /**
   * The layers a view's points were last drawn in while some of its cells are
   * not read (`HighPerfRenderer#getCurrentPointLayers`), else null: a
   * highlight is as large as its cell, and only then are there two sizes.
   * @private
   */
  _partlyReadLayersOf(viewId) {
    const drawn = this.hpRenderer?.getCurrentPointLayers?.(viewId) ?? null;
    return drawn !== null && drawn.layers.unread > 0 ? drawn : null;
  }

  /** Whether a view's records hold the layers of colors it no longer shows. @private */
  _recordLayersMoved(viewId, viewBuffer) {
    if ((viewBuffer.storeBuffer ?? null) !== null || !(viewBuffer.pointCount > 0)) return false;
    return (viewBuffer.recordLayers ?? null) !== (this._partlyReadLayersOf(viewId)?.layers ?? null);
  }

  /** Release the per-segment VAOs of a view no longer drawn from a store. @private */
  _releaseStoreSegmentLayouts(viewBuffer) {
    for (const extra of viewBuffer.segmentVertexArrays ?? []) this._pendingVertexArrayDeletes.add(extra);
    viewBuffer.segmentVertexArrays = [];
    viewBuffer.storeSegments = null;
  }

  /**
   * The view's point store, when the highlights can be drawn from it: it
   * holds exactly `positions` (`dimension` components a point) and, with a
   * reduced level of detail, the level's members are its first slots, in
   * their order. `slots` is what the draw submits. Null otherwise.
   * @private
   */
  _slotStoreFor(viewId, positions, dimension, membership) {
    const store = this.hpRenderer?.getViewPointStore?.(viewId) ?? null;
    if (store === null || store.positions !== positions || store.dimension !== dimension) return null;
    if (membership === null) {
      return { buffer: store.buffer, order: store.order, slots: positions.length / dimension };
    }
    // A level admitting the first `count` cells is the store's first slots
    // in any order a ranked store holds (`LodMembership`); a level admitting
    // by priority rank is a prefix only of the tree's own order.
    if (membership.admissionLevels !== null) {
      const prefix = membership.indices;
      const sources = store.order?.drawOrder?.indices ?? null;
      if (sources === null || prefix.buffer !== sources.buffer || prefix.byteOffset !== sources.byteOffset) {
        return null;
      }
    } else if (store.order !== null && !store.order.ranked) {
      return null;
    }
    return { buffer: store.buffer, order: store.order, slots: membership.count };
  }

  /** The transform-feedback pass that writes slot words (created on first use). @private */
  _slotWordWriter() {
    this._slotWords ??= new GpuPermuter(this.gl);
    return this._slotWords;
  }

  /**
   * An R8UI linear texture holding `bytes` (a byte a source point), written
   * again only when `bytes` or `version` changed. `record` is the texture
   * kept so far, or null; returns the one now kept.
   * @private
   */
  _byteTexture(record, bytes, version) {
    const gl = this.gl;
    if (record !== null && record.bytes === bytes && record.version === version) return record;
    let texture = record?.texture ?? null;
    let plan = record?.plan ?? null;
    const activeTexture = glStateOf(gl).activeTexture;
    gl.activeTexture(gl.TEXTURE0);
    const boundTexture = gl.getParameter(gl.TEXTURE_BINDING_2D_ARRAY);
    if (texture !== null && plan.itemCount !== bytes.length && bytes.length > 0 && bytes.length <= plan.texels) {
      // Cells cut in place, or as many again: the storage holds them, laid
      // out as before; only its rows are written.
      plan = resizedLinearPlan(plan, bytes.length);
    }
    if (texture === null || plan.itemCount !== bytes.length) {
      if (texture !== null) deleteTextureTracked(gl, texture);
      texture = gl.createTexture();
      if (!texture) throw Object.assign(new Error('Highlight byte texture could not be created.'), { code: 'gpu-texture-creation' });
      plan = planLinearTextureFor(gl, bytes.length);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
      allocateLinearTexture(gl, gl.R8UI, plan);
    } else {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
    }
    // A row of bytes is any number of bytes long.
    const alignment = gl.getParameter(gl.UNPACK_ALIGNMENT);
    gl.bindBuffer(gl.PIXEL_UNPACK_BUFFER, null);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    try {
      writeLinearTextureRows(gl, plan, gl.RED_INTEGER, gl.UNSIGNED_BYTE, bytes, 1);
    } finally {
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, alignment);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, restorableTexture(boundTexture));
      gl.activeTexture(activeTexture);
    }
    const kept = { texture, plan, bytes, version, byteLength: plan.texels };
    if (record?.byteLength !== kept.byteLength) this._publishGpuAllocationChange();
    return kept;
  }

  /**
   * Let the highlight bytes' texture go, and the highlight array it holds:
   * nothing is highlighted (a new dataset publishes an empty highlight, a
   * page is cleared). The next highlight drawn from a store makes it again.
   */
  releaseHighlightTexture() {
    const record = this._highlightTexture ?? null;
    if (record === null) return;
    this._highlightTexture = null;
    deleteTextureTracked(this.gl, record.texture);
    this._publishGpuAllocationChange();
  }

  /** The highlight bytes as a texture (`_byteTexture`). @private */
  _highlightByteTexture(highlightData) {
    this._highlightTexture = this._byteTexture(this._highlightTexture ?? null, highlightData, this._highlightDataVersion);
    return this._highlightTexture;
  }

  /** One view's visibility bytes as a texture (`_byteTexture`). @private */
  _visibleByteTexture(viewBuffer, transparency, transparencyGeneration) {
    viewBuffer.visibleTexture = this._byteTexture(viewBuffer.visibleTexture ?? null, transparency, transparencyGeneration);
    return viewBuffer.visibleTexture;
  }

  /**
   * Whether the point store a view's highlights are drawn from is no longer
   * the one they were written for (another buffer, or the same one re-ordered
   * in place).
   * @private
   */
  _pointStoreMoved(viewId, viewBuffer) {
    if ((viewBuffer.storeBuffer ?? null) === null) return false;
    const store = this.hpRenderer?.getViewPointStore?.(viewId) ?? null;
    return store === null
      || store.buffer !== viewBuffer.storeBuffer
      || store.order !== viewBuffer.storeOrder;
  }

  /**
   * Clear buffer for a specific view (e.g., when view is removed)
   * @param {string} viewId - View ID to clear
   */
  clearViewBuffer(viewId) {
    const vid = requireHighlightViewId(viewId);
    const viewBuffer = this._viewBuffers.get(vid);
    // Detach the logical view and its complete GPU pair first. A failed WebGL
    // deletion must never leave a half-retired view dispatchable.
    this._viewBuffers.delete(vid);
    if (viewBuffer !== undefined) {
      this._detachViewResources(viewBuffer);
    }
    this._recomputeTotalHighlightedCount();

    const failures = this._flushPendingResourceDeletes();
    if (failures.length > 0) {
      throw Object.assign(new AggregateError(
        failures,
        `Highlight view "${vid}" retirement retains ${failures.length} pending resource failure(s).`
      ), { code: 'highlight-view-retirement-pending' });
    }
    return viewBuffer !== undefined;
  }

  _flushPendingResourceDeletes({ includePrograms = false } = {}) {
    const failures = [];
    for (const vertexArray of this._pendingVertexArrayDeletes) {
      try {
        this.gl.deleteVertexArray(vertexArray);
        this._pendingVertexArrayDeletes.delete(vertexArray);
      } catch (error) {
        failures.push(
          error instanceof Error
            ? error
            : Object.assign(new Error(
              'Highlight vertex-array deletion failed with a non-Error value.',
              { cause: error }
            ), { code: 'gpu-vertex-array-deletion' })
        );
      }
    }
    for (const buffer of this._pendingBufferDeletes) {
      try {
        this.gl.deleteBuffer(buffer);
        this._pendingBufferDeletes.delete(buffer);
      } catch (error) {
        failures.push(
          error instanceof Error
            ? error
            : Object.assign(new Error(
              'Highlight buffer deletion failed with a non-Error value.',
              { cause: error }
            ), { code: 'gpu-buffer-deletion' })
        );
      }
    }
    if (includePrograms) {
      for (const program of this._pendingProgramDeletes) {
        try {
          deleteProgramReleasingUse(this.gl, program);
          this._pendingProgramDeletes.delete(program);
        } catch (error) {
          failures.push(
            error instanceof Error
              ? error
              : Object.assign(new Error(
                'Highlight program deletion failed with a non-Error value.',
                { cause: error }
              ), { code: 'gpu-program-deletion' })
          );
        }
      }
    }
    return failures;
  }

  /**
   * What this renderer shows that lives on the CPU: the highlight bytes and
   * cell list it was given, and its style. A renderer made on a restored
   * context takes it (`adoptPublication`) and draws the same rings.
   *
   * @returns {object}
   */
  publication() {
    return {
      highlightData: this._highlightDataRef,
      highlightedIndices: this._highlightedIndicesCache,
      atFullIntensity: this._cacheAtFullIntensity,
      style: {
        highlightScale: this.highlightScale,
        highlightRingWidth: this.highlightRingWidth,
        highlightRingStyle: this.highlightRingStyle,
        highlightAnimated: this.highlightAnimated,
        _storeDrawing: this._storeDrawing,
      },
    };
  }

  /** Show a lost renderer's `publication`: every view republishes when drawn. */
  adoptPublication(record) {
    Object.assign(this, record.style);
    this._styleGeneration++;
    if (record.highlightData !== null && record.highlightedIndices !== null) {
      this.setHighlightedIndicesCache(record.highlightedIndices, record.highlightData, record.atFullIntensity);
    } else if (record.highlightData !== null) {
      this.updateHighlightCache(record.highlightData);
    }
  }

  /**
   * Drop handles invalidated by context loss without issuing WebGL work.
   */
  handleContextLost() {
    if (this._disposed) return false;
    this._disposeStarted = true;
    this._releaseGpuAllocationReporter();
    this._viewBuffers.clear();
    this._pendingBufferDeletes.clear();
    this._pendingVertexArrayDeletes.clear();
    this._pendingProgramDeletes.clear();
    this.program = null;
    this._highlightTexture = null;
    this._slotWords?.abandon();
    this._slotWords = null;
    this._totalHighlightedCount = 0;
    this._highlightedIndicesCache = null;
    this._highlightDataRef = null;
    this._stagingBuffer = null;
    this.attribLocations = null;
    this.uniformLocations = null;
    this.hpRenderer = null;
    this.gl = null;
    this._disposed = true;
    return true;
  }

  /**
   * Dispose all GPU resources.
   */
  dispose() {
    if (this._disposed) return false;

    if (!this._disposeStarted) {
      this._disposeStarted = true;
      this._releaseGpuAllocationReporter();

      // Detach the complete live publication before the first fallible GL
      // operation. Pending sets remain authoritative across disposal retries.
      for (const viewBuffer of this._viewBuffers.values()) {
        this._detachViewResources(viewBuffer);
      }
      this._viewBuffers.clear();
      if (this.program) this._pendingProgramDeletes.add(this.program);
      this.program = null;
      if (this._highlightTexture) deleteTextureTracked(this.gl, this._highlightTexture.texture);
      this._highlightTexture = null;
      this._slotWords?.dispose();
      this._slotWords = null;

      this._totalHighlightedCount = 0;
      this._highlightedIndicesCache = null;
      this._highlightDataRef = null;
      this._stagingBuffer = null;
      this.attribLocations = null;
      this.uniformLocations = null;
      this.hpRenderer = null;
    }

    const failures = this._flushPendingResourceDeletes({
      includePrograms: true,
    });
    if (failures.length > 0) {
      throw Object.assign(new AggregateError(
        failures,
        `HighlightRenderer disposal retains ${failures.length} pending resource failure(s).`
      ), { code: 'highlight-disposal-pending' });
    }

    this._disposed = true;
    this.gl = null;
    return true;
  }

  /** The time a frame is drawn at, in seconds. */
  _readFrameTimeSeconds() {
    return performance.now() * 0.001;
  }

  _drawFailureMatches(
    viewBuffer,
    requestedDimensionLevel
  ) {
    const failed = viewBuffer.drawFailure;
    return (
      failed !== null &&
      failed !== undefined &&
      failed.buffer === viewBuffer.buffer &&
      failed.vertexArray === viewBuffer.vertexArray &&
      failed.pointCount === viewBuffer.pointCount &&
      failed.geometryGeneration ===
        viewBuffer.geometryGeneration &&
      failed.highlightGeneration ===
        viewBuffer.highlightGeneration &&
      failed.lodMembership === viewBuffer.lodMembership &&
      failed.transparencyGeneration ===
        viewBuffer.transparencyGeneration &&
      failed.publishedDimensionLevel ===
        viewBuffer.dimensionLevel &&
      failed.requestedDimensionLevel ===
        requestedDimensionLevel &&
      failed.program === this.program &&
      failed.uniformLocations === this.uniformLocations &&
      failed.hpRenderer === this.hpRenderer &&
      failed.styleGeneration ===
        (this._styleGeneration ?? 0) &&
      failed.highlightScale === this.highlightScale &&
      failed.highlightRingWidth === this.highlightRingWidth &&
      failed.highlightRingStyle === this.highlightRingStyle
    );
  }

  _recordDrawFailure(
    viewBuffer,
    requestedDimensionLevel
  ) {
    // Allocated only after an exceptional draw. The exact accepted
    // publication/style/program certificate prevents one deterministic fault
    // from becoming an error and driver-call storm on every animation frame.
    // The view stops drawing its rings: a different draw.
    viewBuffer.drawSerial = ++this._drawSerials;
    viewBuffer.drawFailure = {
      buffer: viewBuffer.buffer,
      geometryGeneration: viewBuffer.geometryGeneration,
      highlightGeneration: viewBuffer.highlightGeneration,
      highlightRingStyle: this.highlightRingStyle,
      highlightRingWidth: this.highlightRingWidth,
      highlightScale: this.highlightScale,
      hpRenderer: this.hpRenderer,
      lodMembership: viewBuffer.lodMembership,
      pointCount: viewBuffer.pointCount,
      program: this.program,
      publishedDimensionLevel: viewBuffer.dimensionLevel,
      requestedDimensionLevel,
      styleGeneration: this._styleGeneration ?? 0,
      transparencyGeneration: viewBuffer.transparencyGeneration,
      uniformLocations: this.uniformLocations,
      vertexArray: viewBuffer.vertexArray,
    };
  }

  draw({
    mvpMatrix,
    viewMatrix,
    modelMatrix,
    projectionMatrix,
    viewportHeight,
    pointSize,
    sizeAttenuation,
    fov,
    fogDensity,
    lightingStrength,
    lightDir,
    viewId,  // Required for per-view buffer lookup and LOD size multiplier
    dimensionLevel,
    // The sprite cap and pixel ratio the pane's points were drawn with
    // (rendering/point-sprite.js): the ring sits on its dot.
    pointSizeMax,
    pixelRatio
  }, frameTimeSeconds = this._readFrameTimeSeconds()) {
    const gl = this.gl;
    const vid = requireHighlightViewId(viewId);
    const exactDimensionLevel = requireHighlightDimension(dimensionLevel);

    // Get the exact per-view buffer/VAO pair.
    const viewBuffer = this._viewBuffers.get(vid);
    if (!viewBuffer || viewBuffer.pointCount === 0) return;
    if (this._drawFailureMatches(viewBuffer, exactDimensionLevel)) return;
    const exactFrameTimeSeconds = requireFiniteHighlightNumber(
      frameTimeSeconds,
      'Highlight frame timeSeconds'
    );
    if (
      viewBuffer.buffer === null ||
      viewBuffer.vertexArray === null
    ) {
      throw Object.assign(new Error(
        `Highlight view "${vid}" has no complete drawable GPU pair.`
      ), { code: 'highlight-pair-not-drawable' });
    }

    const vertexArray = viewBuffer.vertexArray;
    const drawCount = viewBuffer.drawCount;

    let drawFailure = null;
    let restorationFailures = null;
    try {
      // Enable depth test and disable depth writes for highlight rendering.
      // These calls are part of the fenced transaction: hostile wrappers may
      // throw before depthMask(false), and must still be reported only once
      // for the exact accepted draw generation.
      gl.enable(gl.DEPTH_TEST);
      configureStraightAlphaBlending(gl);

      // Keep the publication inside the transaction so an exceptional WebGL
      // implementation or test double cannot strand depth writes disabled.
      gl.depthMask(false);
      gl.useProgram(this.program);

      // Use per-view LOD size multiplier if viewId is provided.
      // Pass dimensionLevel for the exact multi-dimension LOD buffer lookup.
      const lodSizeMultiplier = this.hpRenderer.getCurrentLODSizeMultiplier(
        vid,
        exactDimensionLevel
      );
      // Each highlight at the size its cell is drawn at: a cell read is
      // larger while some are not (`rendering/read-cell-layer.js`).
      const partlyRead = this._partlyReadLayersOf(vid);
      const unreadPointSize = pointSize * lodSizeMultiplier;
      const highlightPointSize = partlyRead === null ? unreadPointSize : pointSize * partlyRead.readSizeMultiplier;

      const pointScale = writePointShaderFrame(
        this._shaderFrame,
        viewMatrix,
        modelMatrix,
        lightDir,
        viewportHeight,
        fov
      );
      gl.uniformMatrix4fv(this.uniformLocations.modelViewMatrix, false, this._shaderFrame.modelView);
      gl.uniformMatrix4fv(this.uniformLocations.projectionMatrix, false, projectionMatrix);

      gl.uniform1f(this.uniformLocations.pointSize, highlightPointSize);
      gl.uniform1f(this.uniformLocations.unreadPointSize, unreadPointSize);
      gl.uniform1f(this.uniformLocations.sizeAttenuation, sizeAttenuation);
      gl.uniform1f(this.uniformLocations.pointScale, pointScale);
      gl.uniform1f(this.uniformLocations.pointSizeMax, pointSizeMax);
      gl.uniform1f(this.uniformLocations.pointPixelRatio, pixelRatio);
      // A context that does not say its largest point bounds the ring by
      // nothing beyond its own size.
      gl.uniform1f(
        this.uniformLocations.gpuPointSizeMax,
        this._gpuPointSizeMax ?? pointSizeMax * this.highlightScale
      );
      gl.uniform1f(this.uniformLocations.pixelsPerScreenPixel, 1);
      gl.uniform1f(this.uniformLocations.highlightScale, this.highlightScale);
      gl.uniform3fv(this.uniformLocations.highlightColor, HIGHLIGHT_COLOR);
      gl.uniform3fv(this.uniformLocations.highlightRingColor, HIGHLIGHT_RING_COLOR);
      gl.uniform1f(this.uniformLocations.ringWidth, this.highlightRingWidth);
      gl.uniform1f(this.uniformLocations.ringStyle, this.highlightRingStyle);

      // A still style, or any style under reduced motion, is drawn at time
      // zero: its mid-pulse glow and a fixed shimmer phase, the same picture
      // on every frame.
      const highlightTime = this._pulses()
        ? exactFrameTimeSeconds - this.startTime * 0.001
        : 0;
      gl.uniform1f(this.uniformLocations.time, highlightTime);
      gl.uniform1f(
        this.uniformLocations.glow,
        highlightGlowAt(highlightTime)
      );

      writeFogUniforms(
        gl,
        this.uniformLocations.fogNear,
        this.uniformLocations.fogScale,
        fogDensity,
        this.hpRenderer.getFogNear(),
        this.hpRenderer.getFogFar()
      );

      gl.uniform1f(this.uniformLocations.lightingStrength, lightingStrength);
      gl.uniform3fv(this.uniformLocations.lightDir, lightDir);
      gl.uniform3fv(this.uniformLocations.halfDir, this._shaderFrame.halfDir);

      // Attribute layout is immutable for the lifetime of the resource pair;
      // each frame needs one VAO bind instead of reconfiguring two attributes.
      const segments = (viewBuffer.storeBuffer ?? null) !== null ? (viewBuffer.storeSegments ?? null) : null;
      if (segments === null) {
        gl.bindVertexArray(vertexArray);
        drawPointsInSegments(gl, 0, drawCount);
      } else {
        this._bindStoreCellLayers(viewBuffer, partlyRead?.colorStore ?? null);
        // One draw a store segment the drawn slots reach, in slot order.
        forEachSegmentRange(segments, 0, drawCount, (index, localFirst, localCount) => {
          gl.bindVertexArray(index === 0 ? vertexArray : viewBuffer.segmentVertexArrays[index - 1]);
          drawPointsInSegments(gl, localFirst, localCount);
        });
      }
    } catch (error) {
      drawFailure = error;
    } finally {
      try {
        gl.bindVertexArray(null);
      } catch (error) {
        (restorationFailures ??= []).push(error);
      }
      try {
        // depthMask(true) is renderer-owned baseline state. Restore it even
        // when shader state, VAO binding, or drawing fails mid-pass.
        gl.depthMask(true);
      } catch (error) {
        (restorationFailures ??= []).push(error);
      }
    }
    if (drawFailure !== null) {
      this._recordDrawFailure(viewBuffer, exactDimensionLevel);
      if (restorationFailures !== null) {
        throw Object.assign(new AggregateError(
          [drawFailure, ...restorationFailures],
          `Highlight draw for view "${vid}" failed with incomplete state restoration.`
        ), { code: 'highlight-draw-state-not-restored' });
      }
      throw drawFailure;
    }
    if (restorationFailures !== null) {
      this._recordDrawFailure(viewBuffer, exactDimensionLevel);
      throw Object.assign(new AggregateError(
        restorationFailures,
        `Highlight draw for view "${vid}" could not restore renderer-owned state.`
      ), { code: 'highlight-draw-state-not-restored' });
    }
    if (viewBuffer.drawFailure !== null) {
      viewBuffer.drawFailure = null;
      viewBuffer.drawSerial = ++this._drawSerials;
    }
  }
}
