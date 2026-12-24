/**
 * @fileoverview The selection tools on the plot (`HighlightTools`): the
 * annotation, lasso, box, proximity and k-NN gestures from press to release,
 * the pane each one captured, the candidates they build up and their preview.
 * Which cells a gesture reaches is answered by `selection-gesture-queries.js`,
 * what it draws over the plot is `selection-overlay.js`, and the highlighted
 * cells are drawn by `highlight-renderer.js`.
 *
 * @module rendering/highlight-tools
 */

import { CellSet, isCellList } from '../data/cell-set.js';
import {
  BoxHitTest,
  KnnExpansion,
  LassoHitTest,
  paneCaptureCells,
  PATH_VERTEX_STEP_PX,
  ProximityHitTest,
  requireKnnGraph,
  SELECTION_SLICE_MS,
} from './selection-gesture-queries.js';
import { yieldToMacrotask } from '../utils/yield-macrotask.js';
import { readPositionXYZ } from '../data/position-layout.js';
import { MIN_VISIBLE_ALPHA_BYTE, POINT_VISIBILITY_THRESHOLD } from './alpha-visibility.js';
import { requireSelectMode, resolveSelectionGestureCombine, SELECT_MODE_OFF } from './select-mode.js';
import { formatCountOf } from '../utils/format-units.js';
import { isCancellation } from '../utils/abort.js';
import { ContractError, InternalError } from '../utils/errors.js';
import { HighlightRenderer } from './highlight-renderer.js';
import {
  releaseLassoParentPosition,
  createLassoOverlay,
  paintOverlayPaths,
  boxPath,
  drawLasso,
  clearLassoOverlay,
  drawProximityIndicator,
  clearProximityOverlay,
  drawKnnIndicator,
  clearKnnOverlay,
} from './selection-overlay.js';
import {
  requireHighlightViewId,
  requireHighlightDimension,
  requireHighlightPositions,
  requireHighlightTransparency,
  requireHighlightMatrix,
  requireFiniteHighlightNumber,
  requireHighlightViewport,
  requireHighlightData,
} from './highlight-contracts.js';

/**
 * The kind of field one pane is colored by, as the annotation tool reads it.
 *
 * There is no single "highlight mode": in a grid of views every pane may be
 * colored by a different field, or by none, and an annotation gesture is read
 * on the pane it lands in without moving focus. So the renderer asks for the
 * kind of the pane under the pointer, every time it needs it, instead of
 * caching one kind derived from the focused view.
 */
const VIEW_FIELD_KINDS = Object.freeze([
  'none',
  'continuous',
  'categorical',
]);
/** Every pane reads as colored by no field until the app wires its source. */
const NO_VIEW_FIELD_KIND_SOURCE = () => 'none';
/**
 * The cursor an armed annotation tool shows over a pane of each field kind:
 * a vertical drag selects a value range, a click selects a category, and a
 * pane with no field has nothing to select (the press is consumed and
 * answered with a notice, so it does not rotate the camera either).
 */
const ANNOTATION_CURSOR_BY_FIELD_KIND = Object.freeze({
  none: 'not-allowed',
  continuous: 'ns-resize',
  categorical: 'cell',
});
const HIGHLIGHT_CANVAS_CLASSES = Object.freeze([
  'selecting',
  'selecting-continuous',
  'lassoing',
  'lasso-mode',
  'proximity-dragging',
  'proximity-mode',
  'knn-dragging',
  'knn-mode',
]);
function requireViewFieldKind(kind, viewId) {
  if (!VIEW_FIELD_KINDS.includes(kind)) {
    throw Object.assign(new RangeError(
      `Field kind of view "${viewId}" must be exactly "none", "continuous", `
      + 'or "categorical".'
    ), { code: 'highlight-field-kind' });
  }
  return kind;
}

function requireExactBoolean(value, label) {
  if (typeof value !== 'boolean') {
    throw new ContractError('highlight-boolean', `${label} must be an exact boolean.`);
  }
  return value;
}

function requireCallback(value, label) {
  if (typeof value !== 'function') {
    throw new ContractError('highlight-function', `${label} must be one function.`);
  }
  return value;
}

/** Whether every cell of `cells` has the full highlight intensity. */
function atFullIntensity(highlightData, cells) {
  let common = 255;
  for (let i = 0; i < cells.length; i++) common &= highlightData[cells[i]];
  return common === 255;
}

function requireSpatialQueryOwner(owner, expectedViewId) {
  const exactViewId = requireHighlightViewId(
    expectedViewId,
    'Spatial-query owner viewId'
  );
  if (
    owner === null ||
    typeof owner !== 'object' ||
    Array.isArray(owner) ||
    owner.viewId !== exactViewId
  ) {
    throw Object.assign(new Error(
      `Spatial-query owner must match exact view "${exactViewId}".`
    ), { code: 'highlight-query-owner' });
  }
  const dimensionLevel = requireHighlightDimension(owner.dimensionLevel);
  const positions = owner.positions;
  const pointCount = requireHighlightPositions(
    positions,
    dimensionLevel,
    `Spatial-query owner positions for view "${exactViewId}"`
  );
  const publishedPositions = owner.publishedPositions ?? positions;
  requireHighlightPositions(
    publishedPositions,
    dimensionLevel,
    `Spatial-query published positions for view "${exactViewId}"`
  );
  if (publishedPositions.length !== positions.length) {
    throw Object.assign(new Error(
      `Spatial-query positions for view "${exactViewId}" must have one exact point count.`
    ), { code: 'highlight-query-positions' });
  }
  const transparency = requireHighlightTransparency(
    owner.transparency,
    pointCount
  );
  const spatialIndex = owner.spatialIndex ?? null;
  if (
    spatialIndex !== null &&
    (
      typeof spatialIndex !== 'object' ||
      spatialIndex.pointCount !== pointCount ||
      spatialIndex.positions !== positions ||
      spatialIndex.dimensionLevel !== dimensionLevel ||
      typeof spatialIndex.visitRadiusCandidates !== 'function' ||
      typeof spatialIndex.visitDotCandidates !== 'function'
    )
  ) {
    throw Object.assign(new Error(
      `Spatial-query owner for view "${exactViewId}" has no exact matching index.`
    ), { code: 'highlight-query-index' });
  }
  return {
    viewId: exactViewId,
    positions,
    publishedPositions,
    transparency,
    dimensionLevel,
    spatialIndex,
  };
}

function captureHighlightViewport(viewport, mat4, label) {
  const exactViewport = requireHighlightViewport(viewport, label);
  const projectionMatrix = mat4.create();
  mat4.copy(projectionMatrix, exactViewport.projectionMatrix);
  let effectiveViewMatrix = null;
  if (exactViewport.effectiveViewMatrix !== null) {
    effectiveViewMatrix = mat4.create();
    mat4.copy(
      effectiveViewMatrix,
      exactViewport.effectiveViewMatrix
    );
  }
  const cameraForward = new Float32Array(exactViewport.cameraForward);
  return {
    ...exactViewport,
    projectionMatrix,
    effectiveViewMatrix,
    cameraForward
  };
}

// HighlightTools encapsulates highlight rendering and interactive tools.
export class HighlightTools {
  constructor({
    gl,
    canvas,
    hpRenderer,
    mat4,
    vec3,
    pickCellAtScreen,
    screenToRay,
    getViewportInfoAtScreen,
    getViewIdAtCanvasPoint,
    getRenderContext,
    getNavigationState,
    getViewTransparency,
    getSpatialQueryOwner,
    reportPublicationFailure = null,
    startTime = performance.now(),
    shaderQuality = 'full'
  }) {
    for (const [name, callback] of [
      ['pickCellAtScreen', pickCellAtScreen],
      ['screenToRay', screenToRay],
      ['getViewportInfoAtScreen', getViewportInfoAtScreen],
      ['getViewIdAtCanvasPoint', getViewIdAtCanvasPoint],
      ['getRenderContext', getRenderContext],
      ['getNavigationState', getNavigationState],
      ['getViewTransparency', getViewTransparency],
      ['getSpatialQueryOwner', getSpatialQueryOwner],
    ]) {
      if (typeof callback !== 'function') {
        throw new ContractError('highlight-tool-callback', `HighlightTools ${name} must be a function.`);
      }
    }
    this.gl = gl;
    this.canvas = canvas;
    this.hpRenderer = hpRenderer;
    this.mat4 = mat4;
    this.vec3 = vec3;
    this.pickCellAtScreen = pickCellAtScreen;
    this.screenToRay = screenToRay;
    this.getViewportInfoAtScreen = getViewportInfoAtScreen;
    this.getViewIdAtCanvasPoint = getViewIdAtCanvasPoint;
    this.getRenderContext = getRenderContext;
    this.getNavigationState = getNavigationState;
    this.getViewTransparency = getViewTransparency;
    this.getSpatialQueryOwner = getSpatialQueryOwner;

    this._startTime = startTime;
    // A publication failure found once the GPU ran it (`_checkHighlightStoreLater`).
    this._reportPublicationFailure = reportPublicationFailure;
    this.highlightRenderer = new HighlightRenderer(gl, hpRenderer, startTime);
    this.highlightRenderer.onPublicationFailure = reportPublicationFailure;
    let lassoOverlay;
    try {
      this.highlightRenderer.setQuality(shaderQuality);
      lassoOverlay = createLassoOverlay(canvas);
    } catch (error) {
      try {
        this.highlightRenderer.dispose();
      } catch (cleanupError) {
        throw Object.assign(new AggregateError(
          [error, cleanupError],
          'HighlightTools construction and renderer rollback both failed.'
        ), { code: 'highlight-tools-rollback-failed' });
      }
      throw error;
    }

    const {
      lassoCanvas,
      lassoCtx,
      resizeSubscription,
      parentPositionLease,
    } = lassoOverlay;
    this.lassoCanvas = lassoCanvas;
    this.lassoCtx = lassoCtx;
    this._lassoResizeSubscription = resizeSubscription;
    this._lassoParentPositionLease = parentPositionLease;
    this._previousCanvasCursor = canvas.style.cursor;
    this._disposeState = null;
    this._disposed = false;

    this.highlightArray = null;
    // viewId -> 'none'|'continuous'|'categorical'; see setViewFieldKindSource.
    /** @type {(viewId: string) => string} */
    this.getViewFieldKind = NO_VIEW_FIELD_KIND_SOURCE;
    this.cellSelectionEnabled = true;
    this.cellSelectionCallback = null;
    this.selectionPreviewCallback = null;
    this.selectionStepCallback = null;
    this.selectionDragStart = null;
    this.selectionDragCurrent = null;
    this.annotationStepCount = 0;
    this.annotationLastMode = 'intersect';

    // Unified candidate set shared across all selection tools (lasso, proximity, KNN)
    // This allows users to start with one tool and refine with another
    this._unifiedCandidateSet = null;
    this._unifiedStepCount = 0;

    this.lassoEnabled = false;
    this.lassoPath = [];
    this.isLassoing = false;
    this.lassoViewContext = null;
    this.lassoCallback = null;
    this.lassoPreviewCallback = null;
    this.lassoStepCallback = null;
    this.lassoMode = 'intersect';
    this._lassoPreviewPublished = false;
    // The lasso's path is drawn freehand, or is the box from the press to
    // the pointer (the Box tool): one gesture, one hit test each.
    this.lassoShape = 'freehand';
    this._lassoBoxOpened = false;

    this.proximityEnabled = false;
    this.isProximityDragging = false;
    this.proximityCenter = null;
    this.proximityCurrentRadius = 0;
    this.proximityCallback = null;
    this.proximityPreviewCallback = null;
    this.proximityStepCallback = null;
    this._proximityPreviewPublished = false;

    this.knnEnabled = false;
    this.isKnnDragging = false;
    this.knnSeedCell = null;
    this.knnCurrentDegree = 0;
    this.knnCallback = null;
    this.knnPreviewCallback = null;
    this.knnStepCallback = null;
    this.knnGraph = null;
    this.knnEdgesLoaded = false;
    this.knnEdgeLoadCallback = null;
    // Told when the tool is left: the graph it read may be let go.
    this.knnEdgeReleaseCallback = null;
    // Told when a k-NN expansion could not read the rows it needed.
    this.knnFailureCallback = null;
    // Released k-NN steps still reading their rows, committed in order;
    // a cancel raises the epoch, and steps of an earlier one are dropped.
    this._knnCommits = null;
    this._knnCommitEpoch = 0;

    // The cell query of the gesture in flight (selection-gesture-queries.js),
    // with what it was built from; rebuilt when any of that changes.
    this._lassoHitTest = null;
    this._proximityHitTest = null;
    this._knnExpansion = null;
    this._selectionWorkScheduled = false;

    this.altKeyDown = false;
    // The on-screen stand-in for a held Alt key; see `select-mode.js`.
    this.selectMode = SELECT_MODE_OFF;

    // Where the pointer last was, so the armed cursor can follow the pane
    // under it (see `updateSelectionCursor`). Client coordinates are stored
    // on every move and turned into canvas-local ones with an origin read
    // once per arming, so following the pane costs no layout read per move.
    this._pointerClientX = Number.NaN;
    this._pointerClientY = Number.NaN;
    this._canvasOriginX = 0;
    this._canvasOriginY = 0;
    // Field kind of the pane the armed annotation cursor was last drawn for;
    // null while the annotation tool is not armed or the pointer is off every
    // pane.
    this._pointerPaneFieldKind = null;

    // Filtering changes are explicit viewer publications. One exact scalar
    // generation per view replaces sampled Float32 fingerprints.
    this._transparencyGenerations = new Map();
    // Whether each view shows a highlighted cell (`showsHighlightedCell`),
    // with the highlight and filtering generations it was found at.
    this._shownHighlightByView = new Map();
  }

  // === Unified candidate set accessors ===
  // All tools (lasso, proximity, KNN) share the same candidate set
  // This allows switching tools mid-selection to refine with different methods

  get lassoCandidateSet() { return this._unifiedCandidateSet; }
  set lassoCandidateSet(value) { this._unifiedCandidateSet = value; }

  get lassoStepCount() { return this._unifiedStepCount; }
  set lassoStepCount(value) { this._unifiedStepCount = value; }

  get proximityCandidateSet() { return this._unifiedCandidateSet; }
  set proximityCandidateSet(value) { this._unifiedCandidateSet = value; }

  get proximityStepCount() { return this._unifiedStepCount; }
  set proximityStepCount(value) { this._unifiedStepCount = value; }

  get knnCandidateSet() { return this._unifiedCandidateSet; }
  set knnCandidateSet(value) { this._unifiedCandidateSet = value; }

  get knnStepCount() { return this._unifiedStepCount; }
  set knnStepCount(value) { this._unifiedStepCount = value; }

  /**
   * Get unified selection state across all tools.
   * @returns {Object} State object with inProgress, stepCount, candidateCount, candidates
   */
  getUnifiedSelectionState() {
    return {
      inProgress: this._unifiedCandidateSet !== null,
      stepCount: this._unifiedStepCount,
      candidateCount: this._unifiedCandidateSet ? this._unifiedCandidateSet.size : 0,
      candidates: this._unifiedCandidateSet ? this._unifiedCandidateSet.toUint32Array() : new Uint32Array(0)
    };
  }

  /**
   * Confirm unified selection and clear state.
   * @param {Function} [callback] - Optional callback to receive final selection
   * @returns {Uint32Array} The selected cells, ascending
   */
  confirmUnifiedSelection(callback = null) {
    const finalIndices = this._unifiedCandidateSet ? this._unifiedCandidateSet.toUint32Array() : new Uint32Array(0);
    if (callback && finalIndices.length > 0) {
      callback({
        type: 'unified',
        cellIndices: finalIndices,
        cellCount: finalIndices.length,
        steps: this._unifiedStepCount
      });
    }
    this._unifiedCandidateSet = null;
    this._unifiedStepCount = 0;
    return finalIndices;
  }

  /**
   * Cancel unified selection and clear state.
   */
  cancelUnifiedSelection() {
    this._unifiedCandidateSet = null;
    this._unifiedStepCount = 0;
  }

  /**
   * Restore unified selection state.
   * @param {Uint32Array} candidates - Cell list (ascending cell indices)
   * @param {number} step - Step count
   */
  restoreUnifiedState(candidates, step) {
    if (candidates && candidates.length > 0) {
      this._unifiedCandidateSet = CellSet.fromCellList(candidates, this.getViewTransparency('live').length);
      this._unifiedStepCount = step;
    } else {
      this._unifiedCandidateSet = null;
      this._unifiedStepCount = 0;
    }
  }

  // === Highlight rendering ===
  setQuality(quality) {
    this.highlightRenderer.setQuality(quality);
  }

  /**
   * Update highlight data. In multi-view mode, buffers are rebuilt with
   * view-specific positions and transparency when each view next draws
   * (`syncHighlightBufferForLod`, then `drawHighlights`).
   *
   * IMPORTANT: Highlight display respects per-view filtering. Cells that are filtered
   * out in a view will NOT show highlights in that view, even if they're highlighted
   * in another view. This ensures consistent behavior across main and snapshot views.
   *
   * @param {Uint8Array} highlightData - Highlight intensity per point (0-255)
   * @param {number[]|Uint32Array} [highlightedIndices] - Optional pre-computed
   *   list of highlighted cell indices. If provided, skips the expensive O(n)
   *   full-array scan. Pass this when you already know which cells are
   *   highlighted (e.g., from the highlight groups of `app/state/domains/highlights.js`).
   * @returns {boolean} Whether the published highlight changed; an identical
   *   republication (same array, same cells, full intensity) changes nothing.
   */
  updateHighlight(highlightData, highlightedIndices = null) {
    this.highlightArray = requireHighlightData(highlightData);

    // If pre-computed indices provided, set cache directly (avoids O(n) scan)
    // Otherwise, invalidate cache to trigger scan on next rebuildBuffer
    if (highlightedIndices !== null) {
      // An indexed loop rather than `.some()`: this validates every cell of a
      // selection that can be the whole dataset, so it must not allocate a
      // closure result per element, and it must visit array holes rather than
      // skipping them the way the callback iterators do -- an unset entry
      // reaches the packer as `undefined` and produces a NaN vertex.
      const typedIndices = highlightedIndices instanceof Uint32Array;
      if (!typedIndices && !Array.isArray(highlightedIndices)) {
        throw Object.assign(new RangeError(
          'Highlighted indices must be an array of valid highlight-data indices.'
        ), { code: 'highlight-indices' });
      }
      const dataLength = highlightData.length;
      // The usual list, in the file's order and every cell at full intensity,
      // is right in one pass that branches on none.
      let fullIntensity = typedIndices
        && isCellList(highlightedIndices, dataLength)
        && atFullIntensity(highlightData, highlightedIndices);
      for (let i = fullIntensity ? highlightedIndices.length : 0; i < highlightedIndices.length; i++) {
        const index = highlightedIndices[i];
        // A Uint32Array entry is a non-negative integer by construction; the
        // remaining bounds are checked identically for both shapes.
        if (
          (!typedIndices && !Number.isInteger(index)) ||
          index < 0 ||
          index >= dataLength ||
          highlightData[index] < MIN_VISIBLE_ALPHA_BYTE
        ) {
          throw Object.assign(new RangeError(
            'Highlighted indices must be an array of valid highlight-data indices.'
          ), { code: 'highlight-indices' });
        }
        if (highlightData[index] !== 255) fullIntensity = false;
      }
      const changed = this.highlightRenderer.setHighlightedIndicesCache(
        highlightedIndices,
        highlightData,
        fullIntensity
      );
      if (!changed) return false;
    } else {
      this.highlightRenderer.invalidateHighlightCache();
    }

    if (
      highlightData.length === 0 ||
      (
        this.highlightRenderer._highlightedIndicesCache !== null &&
        this.highlightRenderer._highlightedIndicesCache.length === 0
      )
    ) {
      // Empty publications retire hidden/focused-out pane buffers immediately;
      // those panes may not receive another render frame for an arbitrary time.
      this.highlightRenderer.publishEmptyViews();
    }
    // Non-empty per-view buffers compare the renderer-owned highlight
    // generation on their next render. No O(view-count) invalidation walk is
    // required for the normal update path.
    return true;
  }

  _getTransparencyGenerations() {
    // Fenced from the first `dispose()`, also while an owner it could not
    // release waits for a retry: what it published is already let go.
    if (this._disposed === true || this._disposeState) {
      throw new InternalError('highlight-disposed',
        'HighlightTools cannot access filtering generations after disposal.'
      );
    }
    return this._transparencyGenerations;
  }

  /**
   * Handle transparency changes for any view.
   *
   * @param {string} viewId - Exact view whose transparency changed.
   */
  handleTransparencyChange(viewId) {
    const vid = requireHighlightViewId(viewId);
    const generations = this._getTransparencyGenerations();
    const previous = generations.get(vid) ?? 0;
    if (!Number.isSafeInteger(previous) || previous < 0) {
      throw Object.assign(new Error(
        `Highlight transparency generation is invalid for view "${vid}".`
      ), { code: 'highlight-transparency-generation' });
    }
    const next = previous + 1;
    if (!Number.isSafeInteger(next)) {
      throw Object.assign(new RangeError(
        `Highlight transparency generations are exhausted for view "${vid}".`
      ), { code: 'highlight-transparency-generations-spent' });
    }
    generations.set(vid, next);
    // Filtering arrays are updated in place, so their reference cannot
    // certify that a gesture's cell query still holds. Each query records the
    // generation it was built at and is rebuilt when this one differs.
    return next;
  }

  _retireActiveSpatialInteractions(viewId = null) {
    const exactViewId = viewId === null
      ? null
      : requireHighlightViewId(viewId);
    let retired = false;
    let lassoRetirementEvent = null;
    let proximityRetirementEvent = null;
    if (
      this.isLassoing &&
      (
        exactViewId === null ||
        this.lassoViewContext?.viewId === exactViewId
      )
    ) {
      if (
        this._lassoPreviewPublished &&
        this.lassoPreviewCallback &&
        this.lassoPath.length >= 3
      ) {
        lassoRetirementEvent = {
          type: 'lasso-preview',
          cellIndices: new Uint32Array(0),
          cellCount: 0,
          newCellCount: 0,
          mode: this.lassoMode || 'intersect',
          polygon: this.lassoPath.map(point => ({
            x: point.x,
            y: point.y,
          })),
        };
      }
      this.isLassoing = false;
      this.canvas.classList.remove('lassoing');
      clearLassoOverlay({ canvas: this.canvas, lassoCtx: this.lassoCtx });
      this.lassoPath = [];
      this.lassoViewContext = null;
      this._lassoHitTest = null;
      this._lassoPreviewPublished = false;
      retired = true;
    }
    if (
      this.isProximityDragging &&
      (
        exactViewId === null ||
        this.proximityCenter?.viewId === exactViewId
      )
    ) {
      if (
        this._proximityPreviewPublished &&
        this.proximityPreviewCallback
      ) {
        proximityRetirementEvent = {
          type: 'proximity-preview',
          cellIndices: new Uint32Array(0),
          cellCount: 0,
          newCellCount: 0,
          centerCellIndex:
            this.proximityCenter?.cellIndex ?? -1,
          radius: this.proximityCurrentRadius,
          mode:
            this.proximityCenter?.mode ?? 'intersect',
        };
      }
      this.isProximityDragging = false;
      this.canvas.classList.remove('proximity-dragging');
      clearProximityOverlay({
        canvas: this.canvas,
        lassoCtx: this.lassoCtx
      });
      this.proximityCenter = null;
      this.proximityCurrentRadius = 0;
      this._proximityHitTest = null;
      this._proximityPreviewPublished = false;
      retired = true;
    }
    if (retired) this.updateSelectionCursor();
    if (lassoRetirementEvent !== null) {
      this.lassoPreviewCallback(lassoRetirementEvent);
    }
    if (proximityRetirementEvent !== null) {
      this.proximityPreviewCallback(proximityRetirementEvent);
    }
    return retired;
  }

  retireSpatialInteractions(viewId) {
    return this._retireActiveSpatialInteractions(
      requireHighlightViewId(viewId)
    );
  }

  _spatialQueryOwnerIsCurrent(capturedOwner) {
    try {
      const currentOwner = requireSpatialQueryOwner(
        this.getSpatialQueryOwner(capturedOwner.viewId, false),
        capturedOwner.viewId
      );
      // The lasso and proximity queries read the published positions and
      // transparency; a spatial index finishing its build mid-gesture
      // changes neither.
      return (
        currentOwner.publishedPositions ===
          capturedOwner.publishedPositions &&
        currentOwner.transparency === capturedOwner.transparency &&
        currentOwner.dimensionLevel === capturedOwner.dimensionLevel
      );
    } catch {
      return false;
    }
  }

  clearViewState(viewId) {
    const vid = requireHighlightViewId(viewId);
    this._retireActiveSpatialInteractions(vid);
    this._getTransparencyGenerations().delete(vid);
    this._shownHighlightByView.delete(vid);
    this.highlightRenderer.clearViewBuffer(vid);
  }

  /**
   * Sync highlight buffer for LOD + frustum visibility AND per-view filtering.
   *
   * Per-view transparency is now respected: cells filtered out in a view will NOT
   * show highlights in that view. This ensures View A's highlights don't leak into
   * View B when those cells are filtered out in View B.
   *
   * @param {Float32Array} viewPositions - Exact positions owned by the view.
   * @param {string} viewId - Exact view ID.
   * @param {Uint8Array} viewTransparency - Exact per-view transparency.
   * @param {number} dimensionLevel - Exact dimension level.
   */
  syncHighlightBufferForLod(
    viewPositions,
    viewId,
    viewTransparency,
    dimensionLevel
  ) {
    if (this.highlightArray === null) return;
    const vid = requireHighlightViewId(viewId);
    const exactDimensionLevel = requireHighlightDimension(dimensionLevel);
    const positions = viewPositions;
    const pointCount = requireHighlightPositions(
      positions,
      exactDimensionLevel
    );
    requireHighlightData(this.highlightArray, pointCount);
    const transparency = requireHighlightTransparency(
      viewTransparency,
      pointCount
    );

    // Resolve the exact highlighted-index generation before any dataset-sized
    // LOD owner. Empty highlights retire stale draw counts without allocating
    // or even constructing the shared membership map.
    this.highlightRenderer.updateHighlightCache(this.highlightArray);
    if (this.highlightRenderer._highlightedIndicesCache.length === 0) {
      // Nothing highlighted: the bytes texture (and the array it was
      // written from, a previous dataset's included) goes too.
      this.highlightRenderer.releaseHighlightTexture();
      this.highlightRenderer.publishEmptyView(vid);
      return;
    }

    const geometryGeneration =
      this.hpRenderer.getViewGeometryGeneration(vid);
    const lodMembership =
      this.hpRenderer.getCurrentLodMembership(
        vid,
        exactDimensionLevel
      );
    const transparencyGeneration =
      this._getTransparencyGenerations().get(vid) ?? 0;

    if (
      this.highlightRenderer.needsRefresh(
        lodMembership,
        vid,
        geometryGeneration,
        exactDimensionLevel,
        transparencyGeneration
      )
    ) {
      try {
        this.highlightRenderer.rebuildBuffer(
          this.highlightArray,
          positions,
          lodMembership,
          vid,
          transparency,
          geometryGeneration,
          exactDimensionLevel,
          transparencyGeneration
        );
      } catch (error) {
        // Keep the last accepted per-view GPU generation drawable, but do not
        // repeat an impossible allocation on every animation frame. Its GPU
        // allocation remains reusable, while its stale draw count is revoked
        // until an exact geometry/LOD/highlight/filter change enables one retry.
        this.highlightRenderer.recordPublicationFailure(
          lodMembership,
          vid,
          geometryGeneration,
          exactDimensionLevel,
          transparencyGeneration
        );
        throw error;
      }
    }
  }

  drawHighlights(drawParams, timeSeconds = null) {
    if (!drawParams || typeof drawParams !== 'object') {
      throw new ContractError('highlight-draw-parameters', 'Highlight draw parameters are required.');
    }
    const frameTimeSeconds = timeSeconds === null
      ? performance.now() * 0.001
      : requireFiniteHighlightNumber(
          timeSeconds,
          'HighlightTools frame timeSeconds'
        );
    // Viewer renderParams are stable per-view records. Forward the exact owner
    // instead of allocating and copying a draw object for every pane and frame.
    this.highlightRenderer.draw(
      drawParams,
      frameTimeSeconds
    );
  }

  /**
   * Whether the highlight shown has a cell this view shows, by the view's
   * filtering and whatever its level of detail draws: while it has, the
   * view's cells are tinted (`HIGHLIGHT_TINT`), so the tint never moves with
   * the camera. Kept for each view until the highlight or the view's
   * filtering changes; the walk ends at the first cell shown.
   *
   * @param {string} viewId
   * @param {Uint8Array} viewTransparency - The view's visibility, a byte a cell.
   * @returns {boolean}
   */
  showsHighlightedCell(viewId, viewTransparency) {
    if (this.highlightArray === null) return false;
    const vid = requireHighlightViewId(viewId);
    const transparency = requireHighlightTransparency(viewTransparency, this.highlightArray.length);
    const renderer = this.highlightRenderer;
    renderer.updateHighlightCache(this.highlightArray);
    const highlighted = renderer._highlightedIndicesCache;
    if (highlighted.length === 0) return false;
    const highlightGeneration = renderer._highlightDataVersion;
    const transparencyGeneration = this._getTransparencyGenerations().get(vid) ?? 0;
    let kept = this._shownHighlightByView.get(vid);
    if (
      kept !== undefined
      && kept.highlightGeneration === highlightGeneration
      && kept.transparencyGeneration === transparencyGeneration
    ) {
      return kept.shown;
    }
    let shown = false;
    for (let j = 0; j < highlighted.length; j++) {
      if (transparency[highlighted[j]] >= POINT_VISIBILITY_THRESHOLD) {
        shown = true;
        break;
      }
    }
    if (kept === undefined) {
      kept = { highlightGeneration, transparencyGeneration, shown };
      this._shownHighlightByView.set(vid, kept);
    } else {
      kept.highlightGeneration = highlightGeneration;
      kept.transparencyGeneration = transparencyGeneration;
      kept.shown = shown;
    }
    return shown;
  }

  getHighlightedCount() {
    return this.highlightRenderer.getTotalPointCount();
  }

  /** Whether the highlights on screen animate; see HighlightRenderer.isAnimated. */
  isHighlightAnimating() {
    return this.highlightRenderer.isAnimated();
  }

  /** See HighlightRenderer.drawSerial. */
  highlightDrawSerial(viewId) {
    return this.highlightRenderer.drawSerial(viewId);
  }

  getLassoCtx() {
    return this.lassoCtx;
  }

  // === Per-pane field kind and annotation ===

  /**
   * Publish where each pane's field kind is read from.
   *
   * `source(viewId)` returns the kind of the field that pane is colored by,
   * `'none'`, `'continuous'` or `'categorical'`. It is called whenever the
   * renderer needs an answer — on an annotation press, and while the tool is
   * armed, when the pointer crosses into another pane — so a field change
   * anywhere is seen at the next gesture with nothing to republish and no
   * cached copy to fall behind.
   *
   * @param {(viewId: string) => 'none'|'continuous'|'categorical'} source
   */
  setViewFieldKindSource(source) {
    this.getViewFieldKind = requireCallback(source, 'View field kind source');
    this.updateSelectionCursor();
  }

  /**
   * @param {string} viewId
   * @returns {'none'|'continuous'|'categorical'}
   */
  _fieldKindForView(viewId) {
    return requireViewFieldKind(this.getViewFieldKind(viewId), viewId);
  }

  /**
   * Field kind of the pane under the last known pointer position, or null
   * when the pointer has not been seen or is over no pane (an empty grid
   * slot).
   *
   * @returns {'none'|'continuous'|'categorical'|null}
   */
  _fieldKindAtPointer() {
    if (Number.isNaN(this._pointerClientX)) return null;
    const viewId = this.getViewIdAtCanvasPoint(
      this._pointerClientX - this._canvasOriginX,
      this._pointerClientY - this._canvasOriginY
    );
    return viewId === null ? null : this._fieldKindForView(viewId);
  }

  /** Read the canvas origin once, as a selection gesture becomes armed. */
  _refreshCanvasOrigin() {
    const rect = this.canvas.getBoundingClientRect();
    this._canvasOriginX = rect.left;
    this._canvasOriginY = rect.top;
  }

  /** Is the annotation tool the one an armed press would run? */
  _annotationToolArmed() {
    return (
      this.isSelectionGestureArmed()
      && this.cellSelectionEnabled
      && !this.lassoEnabled
      && !this.proximityEnabled
      && !this.knnEnabled
    );
  }

  setCellSelectionEnabled(enabled) {
    this.cellSelectionEnabled = requireExactBoolean(
      enabled,
      'Cell selection state'
    );
  }

  getCellSelectionEnabled() {
    return this.cellSelectionEnabled;
  }

  setCellSelectionCallback(callback) {
    this.cellSelectionCallback = requireCallback(
      callback,
      'Cell selection callback'
    );
  }

  setSelectionStepCallback(callback) {
    this.selectionStepCallback = requireCallback(
      callback,
      'Selection step callback'
    );
  }

  setSelectionPreviewCallback(callback) {
    this.selectionPreviewCallback = requireCallback(
      callback,
      'Selection preview callback'
    );
  }

  getAnnotationState() {
    return {
      inProgress: this.annotationStepCount > 0,
      stepCount: this.annotationStepCount,
      lastMode: this.annotationLastMode
    };
  }

  confirmAnnotationSelection() {
    this.annotationStepCount = 0;
    this.annotationLastMode = 'intersect';
  }

  cancelAnnotationSelection() {
    this.annotationStepCount = 0;
    this.annotationLastMode = 'intersect';
    if (this.selectionStepCallback) {
      this.selectionStepCallback({
        cancelled: true,
        step: 0,
        candidateCount: 0
      });
    }
  }

  // === Lasso ===
  setLassoEnabled(enabled) {
    this.lassoEnabled = requireExactBoolean(enabled, 'Lasso selection state');
    if (!this.lassoEnabled) {
      if (this.isLassoing) {
        this._retireActiveSpatialInteractions(
          this.lassoViewContext?.viewId ?? null
        );
      }
    }
    if (this.lassoEnabled) {
      this.canvas.classList.add('lasso-mode');
    } else {
      this.canvas.classList.remove('lasso-mode');
    }
    this.updateSelectionCursor();
  }

  getLassoEnabled() {
    return this.lassoEnabled;
  }

  /**
   * Draw the lasso freehand, or as a box from the press to the pointer (the
   * Box tool); a gesture in flight in the other shape is retired.
   *
   * @param {'freehand'|'box'} shape
   */
  setLassoShape(shape) {
    if (shape !== 'freehand' && shape !== 'box') {
      throw new ContractError('lasso-shape', 'Lasso shape must be "freehand" or "box".');
    }
    if (shape === this.lassoShape) return;
    if (this.isLassoing) {
      this._retireActiveSpatialInteractions(
        this.lassoViewContext?.viewId ?? null
      );
    }
    this.lassoShape = shape;
  }

  getLassoShape() {
    return this.lassoShape;
  }

  setLassoCallback(callback) {
    this.lassoCallback = requireCallback(callback, 'Lasso selection callback');
  }

  setLassoPreviewCallback(callback) {
    this.lassoPreviewCallback = requireCallback(
      callback,
      'Lasso preview callback'
    );
  }

  clearLasso() {
    if (this.isLassoing) {
      this._retireActiveSpatialInteractions(
        this.lassoViewContext?.viewId ?? null
      );
      return;
    }
    clearLassoOverlay({ canvas: this.canvas, lassoCtx: this.lassoCtx });
    this.lassoPath = [];
    this.lassoViewContext = null;
  }

  setLassoStepCallback(callback) {
    this.lassoStepCallback = requireCallback(callback, 'Lasso step callback');
  }

  getLassoState() {
    return {
      inProgress: this.lassoCandidateSet !== null,
      stepCount: this.lassoStepCount,
      candidateCount: this.lassoCandidateSet ? this.lassoCandidateSet.size : 0
    };
  }

  confirmLassoSelection() {
    if (this.lassoCandidateSet && this.lassoCandidateSet.size > 0) {
      const finalIndices = this.lassoCandidateSet.toUint32Array();
      if (this.lassoCallback) {
        this.lassoCallback({
          type: 'lasso',
          cellIndices: finalIndices,
          cellCount: finalIndices.length,
          steps: this.lassoStepCount
        });
      }
    }
    this.lassoCandidateSet = null;
    this.lassoStepCount = 0;
  }

  cancelLassoSelection() {
    if (this.isLassoing) {
      this._retireActiveSpatialInteractions(
        this.lassoViewContext?.viewId ?? null
      );
    }
    this.lassoCandidateSet = null;
    this.lassoStepCount = 0;
    if (this.lassoStepCallback) {
      this.lassoStepCallback({
        step: 0,
        candidateCount: 0,
        candidates: new Uint32Array(0),
        cancelled: true
      });
    }
  }

  restoreLassoState(candidates, step) {
    if (candidates && candidates.length > 0) {
      this.lassoCandidateSet = CellSet.fromCellList(candidates, this.getViewTransparency('live').length);
      this.lassoStepCount = step;
    } else {
      this.lassoCandidateSet = null;
      this.lassoStepCount = 0;
    }
  }

  // === Proximity ===
  setProximityEnabled(enabled) {
    this.proximityEnabled = requireExactBoolean(
      enabled,
      'Proximity selection state'
    );
    if (!this.proximityEnabled) {
      if (this.isProximityDragging) {
        this._retireActiveSpatialInteractions(
          this.proximityCenter?.viewId ?? null
        );
      }
    }
    if (this.proximityEnabled) {
      this.canvas.classList.add('proximity-mode');
    } else {
      this.canvas.classList.remove('proximity-mode');
    }
    this.updateSelectionCursor();
  }

  getProximityEnabled() {
    return this.proximityEnabled;
  }

  setProximityCallback(callback) {
    this.proximityCallback = requireCallback(
      callback,
      'Proximity selection callback'
    );
  }

  setProximityPreviewCallback(callback) {
    this.proximityPreviewCallback = requireCallback(
      callback,
      'Proximity preview callback'
    );
  }

  setProximityStepCallback(callback) {
    this.proximityStepCallback = requireCallback(
      callback,
      'Proximity step callback'
    );
  }

  getProximityState() {
    return {
      inProgress: this.proximityCandidateSet !== null,
      stepCount: this.proximityStepCount,
      candidateCount: this.proximityCandidateSet ? this.proximityCandidateSet.size : 0
    };
  }

  confirmProximitySelection() {
    if (this.proximityCandidateSet && this.proximityCandidateSet.size > 0) {
      const finalIndices = this.proximityCandidateSet.toUint32Array();
      if (this.proximityCallback) {
        this.proximityCallback({
          type: 'proximity',
          cellIndices: finalIndices,
          cellCount: finalIndices.length,
          steps: this.proximityStepCount
        });
      }
    }
    this.proximityCandidateSet = null;
    this.proximityStepCount = 0;
  }

  cancelProximitySelection() {
    if (this.isProximityDragging) {
      this._retireActiveSpatialInteractions(
        this.proximityCenter?.viewId ?? null
      );
    }
    this.proximityCandidateSet = null;
    this.proximityStepCount = 0;
    if (this.proximityStepCallback) {
      this.proximityStepCallback({
        step: 0,
        candidateCount: 0,
        candidates: new Uint32Array(0),
        cancelled: true
      });
    }
  }

  restoreProximityState(candidates, step) {
    if (candidates && candidates.length > 0) {
      this.proximityCandidateSet = CellSet.fromCellList(candidates, this.getViewTransparency('live').length);
      this.proximityStepCount = step;
    } else {
      this.proximityCandidateSet = null;
      this.proximityStepCount = 0;
    }
  }

  // === KNN ===
  setKnnEnabled(enabled) {
    this.knnEnabled = requireExactBoolean(enabled, 'KNN selection state');
    if (!this.knnEnabled) {
      if (this.isKnnDragging) {
        this.isKnnDragging = false;
        clearKnnOverlay({ canvas: this.canvas, lassoCtx: this.lassoCtx });
        this._dropKnnExpansion();
        this.canvas.classList.remove('knn-dragging');
      }
      if (this.knnEdgesLoaded) this.knnEdgeReleaseCallback?.();
    } else if (!this.knnEdgesLoaded && this.knnEdgeLoadCallback) {
      this.knnEdgeLoadCallback();
    }
    if (this.knnEnabled) {
      this.canvas.classList.add('knn-mode');
    } else {
      this.canvas.classList.remove('knn-mode');
    }
    this.updateSelectionCursor();
  }

  getKnnEnabled() {
    return this.knnEnabled;
  }

  setKnnCallback(callback) {
    this.knnCallback = requireCallback(callback, 'KNN selection callback');
  }

  setKnnPreviewCallback(callback) {
    this.knnPreviewCallback = requireCallback(
      callback,
      'KNN preview callback'
    );
  }

  setKnnStepCallback(callback) {
    this.knnStepCallback = requireCallback(callback, 'KNN step callback');
  }

  setKnnEdgeLoadCallback(callback) {
    this.knnEdgeLoadCallback = requireCallback(
      callback,
      'KNN edge-load callback'
    );
  }

  /** Be told when the k-NN tool is left while it holds its graph. */
  setKnnEdgeReleaseCallback(callback) {
    this.knnEdgeReleaseCallback = requireCallback(
      callback,
      'KNN edge-release callback'
    );
  }

  /** Be told when a k-NN expansion could not read the neighbor rows it needed (the gesture ends). */
  setKnnFailureCallback(callback) {
    this.knnFailureCallback = requireCallback(callback, 'KNN failure callback');
  }

  getKnnState() {
    return {
      inProgress: this.knnCandidateSet !== null,
      stepCount: this.knnStepCount,
      candidateCount: this.knnCandidateSet ? this.knnCandidateSet.size : 0,
      edgesLoaded: this.knnEdgesLoaded
    };
  }

  /**
   * Load the k-NN tool's graph: its rows, read by cell from the file
   * (`KnnRowSource` of `selection-gesture-queries.js`).
   *
   * @param {import('./selection-gesture-queries.js').KnnRowSource} graph
   * @param {number} cellCount - Cells of the published views.
   * @returns {true}
   */
  loadKnnEdges(graph, cellCount) {
    requireKnnGraph(graph);
    if (graph.nCells !== cellCount) {
      throw Object.assign(new RangeError(
        `The KNN graph covers ${formatCountOf(graph.nCells, 'cell')}; the views hold ${cellCount}.`
      ), { code: 'knn-graph-cells' });
    }
    this._dropKnnExpansion();
    this.knnGraph = graph;
    this.knnEdgesLoaded = true;
    return true;
  }

  /**
   * Drop the k-NN tool's graph, ending a gesture that reads it.
   *
   * @returns {boolean} Whether a gesture was under way or awaited its
   *   confirmation (its overlay or its candidates were on screen)
   */
  clearKnnEdges() {
    const hadActiveOverlay =
      this.isKnnDragging || this.knnSeedCell !== null;
    const hadGesture = hadActiveOverlay || this.knnCandidateSet !== null;

    this.isKnnDragging = false;
    this.canvas.classList.remove('knn-dragging');
    if (hadActiveOverlay) {
      clearKnnOverlay({ canvas: this.canvas, lassoCtx: this.lassoCtx });
    }
    this._dropKnnExpansion();
    this.knnSeedCell = null;
    this.knnCurrentDegree = 0;
    this.knnCandidateSet = null;
    this.knnStepCount = 0;
    this.knnGraph = null;
    this.knnEdgesLoaded = false;
    this.updateSelectionCursor();
    return hadGesture;
  }

  isKnnEdgesLoaded() {
    return this.knnEdgesLoaded;
  }

  confirmKnnSelection() {
    // A released step still reading its rows is part of what is confirmed.
    const pending = this._knnCommits ?? null;
    if (pending !== null) {
      void pending.then(() => {
        if (this._disposed !== true) this.confirmKnnSelection();
      });
      return;
    }
    if (this.knnCandidateSet && this.knnCandidateSet.size > 0) {
      const finalIndices = this.knnCandidateSet.toUint32Array();
      if (this.knnCallback) {
        this.knnCallback({
          type: 'knn',
          cellIndices: finalIndices,
          cellCount: finalIndices.length,
          steps: this.knnStepCount
        });
      }
    }
    this.knnCandidateSet = null;
    this.knnStepCount = 0;
  }

  cancelKnnSelection() {
    // Released steps still reading their rows are cancelled with the rest.
    this._knnCommitEpoch = (this._knnCommitEpoch ?? 0) + 1;
    this.knnCandidateSet = null;
    this.knnStepCount = 0;
    if (this.knnStepCallback) {
      this.knnStepCallback({
        step: 0,
        candidateCount: 0,
        candidates: new Uint32Array(0),
        cancelled: true
      });
    }
    if (this.isKnnDragging) {
      this.isKnnDragging = false;
      this.canvas.classList.remove('knn-dragging');
      clearKnnOverlay({ canvas: this.canvas, lassoCtx: this.lassoCtx });
      this._dropKnnExpansion();
      this.knnSeedCell = null;
      this.knnCurrentDegree = 0;
      this.updateSelectionCursor();
    }
  }

  restoreKnnState(candidates, step) {
    if (candidates && candidates.length > 0) {
      this.knnCandidateSet = CellSet.fromCellList(candidates, this.getViewTransparency('live').length);
      this.knnStepCount = step;
    } else {
      this.knnCandidateSet = null;
      this.knnStepCount = 0;
    }
  }

  // === Cursor helpers ===
  isInteractionActive() {
    return this.isLassoing || this.isProximityDragging || this.isKnnDragging || this.selectionDragStart;
  }

  /**
   * Show the cursor of the gesture a press would start right now.
   *
   * The spatial tools draw the same cursor everywhere. The annotation tool's
   * depends on the field of the pane under the pointer — the pane a press
   * would read — so in a grid of views it changes as the pointer crosses from
   * a continuous pane to a categorical one, whatever the focused view shows.
   */
  updateSelectionCursor() {
    const armed = this.isSelectionGestureArmed();
    const annotationArmed = this._annotationToolArmed();
    // Recorded before the early returns, so the pointer-move check in
    // `handlePointerMove` compares against what was resolved, and calls back
    // here only when the pointer reaches a pane of another kind.
    this._pointerPaneFieldKind = annotationArmed
      ? this._fieldKindAtPointer()
      : null;

    const navState = this.getNavigationState();
    if (navState.navigationMode === 'free') return;
    if (navState.isDragging) return;
    if (this.selectionDragStart) return;
    if (this.isLassoing) return;
    if (this.isProximityDragging) return;

    if (armed && this.lassoEnabled) {
      this.canvas.style.cursor = 'crosshair';
    } else if (armed && this.proximityEnabled) {
      this.canvas.style.cursor = 'crosshair';
    } else if (armed && this.knnEnabled) {
      this.canvas.style.cursor = 'ns-resize';
    } else if (annotationArmed && this._pointerPaneFieldKind !== null) {
      this.canvas.style.cursor =
        ANNOTATION_CURSOR_BY_FIELD_KIND[this._pointerPaneFieldKind];
    } else {
      this.canvas.style.cursor = 'grab';
    }
  }

  /**
   * Would a plain primary press start a selection gesture right now?
   *
   * @returns {boolean}
   */
  isSelectionGestureArmed() {
    return this.altKeyDown || this.selectMode.enabled;
  }

  /**
   * Publish select mode, the on-screen stand-in for a held Alt key.
   *
   * @param {{enabled: boolean, combine: 'intersect'|'union'|'subtract'}} selectMode
   */
  setSelectMode(selectMode) {
    const exactSelectMode = requireSelectMode(selectMode);
    if (!this.isSelectionGestureArmed() && exactSelectMode.enabled) {
      this._refreshCanvasOrigin();
    }
    this.selectMode = exactSelectMode;
    this.updateSelectionCursor();
  }

  /** @returns {Readonly<{enabled: boolean, combine: string}>} */
  getSelectMode() {
    return this.selectMode;
  }

  handleAltKeyDown() {
    // A held key repeats its keydown; the origin is read once, on arming.
    if (!this.isSelectionGestureArmed()) this._refreshCanvasOrigin();
    this.altKeyDown = true;
    this.updateSelectionCursor();
  }

  handleAltKeyUp() {
    this.altKeyDown = false;
    this.updateSelectionCursor();
  }

  handleWindowBlur() {
    this._retireActiveSpatialInteractions();
    this.altKeyDown = false;
    this.updateSelectionCursor();
  }

  /**
   * Report a selection gesture this renderer consumed but turned into no step.
   *
   * An input gesture the renderer consumes has to produce an outcome the app
   * can observe. A pick that finds no cell — points draw around a pixel wide,
   * so missing is constant — and a release that lands off the view both used
   * to return without publishing anything, which left no code anywhere able to
   * tell that a click had even happened. The reason is all the renderer
   * decides; the wording belongs to the tool that owns the panel.
   *
   * @param {'annotation'|'knn'|'proximity'|'lasso'} tool
   * @param {'no-cell-under-pointer'|'no-field-in-pane'|'released-off-view'|'interrupted'|'escaped'|'keys-left'} reason
   * @returns {boolean} true when a listening tool was told
   */
  _publishAbandonedGesture(tool, reason) {
    const callback = {
      annotation: this.selectionStepCallback,
      knn: this.knnStepCallback,
      proximity: this.proximityStepCallback,
      lasso: this.lassoStepCallback
    }[tool];
    if (!callback) return false;
    callback({ abandoned: reason, step: 0, candidateCount: 0 });
    return true;
  }

  // === Gesture cell queries ===
  //
  // Each drag tool answers its pointer moves from one cell query built for
  // the gesture (selection-gesture-queries.js). Building it is a pass over
  // the cells; that pass, like a deep k-NN expansion, runs in slices of
  // SELECTION_SLICE_MS, the first one in the input event and the rest as
  // separate tasks, and the preview is published when it completes. A
  // release finishes whatever is left before committing.

  _transparencyGeneration(viewId) {
    return this._getTransparencyGenerations().get(viewId) ?? 0;
  }

  /**
   * Capture the pane under a press as a gesture over it reads it for its
   * whole length (`PaneCapture`): the pane's projection and presented
   * rectangle, its view and model matrices copied (so the camera may move
   * on while the gesture reads the frame it began on), their product, the
   * owner of its cells, and its filtering's generation. The point must lie
   * on a pane.
   *
   * @param {number} clientX
   * @param {number} clientY
   * @param {string} label - Names the gesture in an error
   * @returns {import('./selection-gesture-queries.js').PaneCapture}
   */
  capturePaneAt(clientX, clientY, label) {
    const ctx = this.getRenderContext();
    const viewport = captureHighlightViewport(
      this.getViewportInfoAtScreen(clientX, clientY),
      this.mat4,
      `${label} viewport`
    );
    const viewId = requireHighlightViewId(viewport.viewId, `${label} viewId`);
    const spatialOwner = requireSpatialQueryOwner(
      this.getSpatialQueryOwner(viewId, false),
      viewId
    );
    const viewMatrix = this.mat4.create();
    this.mat4.copy(
      viewMatrix,
      viewport.effectiveViewMatrix === null
        ? requireHighlightMatrix(ctx.viewMatrix, `${label} view matrix`)
        : viewport.effectiveViewMatrix
    );
    const modelMatrix = this.mat4.create();
    this.mat4.copy(
      modelMatrix,
      requireHighlightMatrix(ctx.modelMatrix, `${label} model matrix`)
    );
    const mvpMatrix = this.mat4.create();
    this.mat4.multiply(mvpMatrix, viewport.projectionMatrix, viewMatrix);
    this.mat4.multiply(mvpMatrix, mvpMatrix, modelMatrix);
    return {
      viewId,
      viewport,
      viewMatrix,
      modelMatrix,
      mvpMatrix,
      spatialOwner,
      transparencyGeneration: this._transparencyGeneration(viewId),
    };
  }

  /**
   * Whether a capture still reads the cells its pane draws: `'current'`;
   * `'refiltered'` when the pane's filtering changed since (its cells are
   * projected again under the captured camera); `'stale'` when the pane's
   * cells were replaced or the pane went (a gesture over it ends).
   *
   * @param {import('./selection-gesture-queries.js').PaneCapture} capture
   * @returns {'current'|'refiltered'|'stale'}
   */
  paneCaptureStatus(capture) {
    if (!this._spatialQueryOwnerIsCurrent(capture.spatialOwner)) return 'stale';
    return this._transparencyGeneration(capture.viewId) === capture.transparencyGeneration
      ? 'current'
      : 'refiltered';
  }

  /**
   * Show exactly `paths` on the overlay, or hide it when none has two
   * vertices (`drawStroke`). The overlay is chrome over the canvas: no
   * figure or picture reads it.
   *
   * @param {Parameters<typeof paintOverlayPaths>[0]['paths']} paths
   */
  paintOverlayPaths(paths) {
    paintOverlayPaths({ canvas: this.canvas, lassoCtx: this.lassoCtx, paths });
  }

  /**
   * The lasso's hit test for the gesture in flight, holding every vertex of
   * `lassoPath`; built when missing or when the pane's filtering changed.
   *
   * @returns {LassoHitTest}
   */
  _lassoQuery() {
    const context = this.lassoViewContext;
    const owner = context.spatialOwner;
    const generation = this._transparencyGeneration(context.viewId);
    const box = this.lassoShape === 'box';
    let record = this._lassoHitTest;
    if (!record || record.owner !== owner || record.generation !== generation) {
      const cells = paneCaptureCells(context);
      record = {
        owner,
        generation,
        query: box ? new BoxHitTest(cells) : new LassoHitTest(cells),
      };
      this._lassoHitTest = record;
    }
    const query = record.query;
    if (box) {
      // The press corner and the pointer's (`boxPath`).
      const [press, , corner] = this.lassoPath;
      const far = corner ?? press;
      query.setCorners(press.x, press.y, far.x, far.y);
      return query;
    }
    for (let index = query.vertexCount; index < this.lassoPath.length; index++) {
      query.appendVertex(this.lassoPath[index].x, this.lassoPath[index].y);
    }
    return query;
  }

  /**
   * Whether the path in flight encloses an area a release commits: three
   * vertices of a freehand path, or a box once it has been at least
   * PATH_VERTEX_STEP_PX wide and high (a narrower one is a click, as a path
   * of fewer vertices is; a box drawn back onto its press still commits
   * what it holds, as a lasso closed once stays closed).
   */
  _lassoPathClosed() {
    return this.lassoShape === 'box'
      ? this._lassoBoxOpened
      : this.lassoPath.length >= 3;
  }

  /**
   * The proximity hit test for the gesture in flight, at the current radius;
   * built when missing or when the pane's filtering changed.
   *
   * @returns {ProximityHitTest}
   */
  _proximityQuery() {
    const center = this.proximityCenter;
    const owner = center.spatialOwner;
    const generation = this._transparencyGeneration(center.viewId);
    let record = this._proximityHitTest;
    if (
      !record ||
      record.center !== center ||
      record.owner !== owner ||
      record.generation !== generation
    ) {
      record = {
        center,
        owner,
        generation,
        query: new ProximityHitTest({
          positions: owner.publishedPositions,
          dimensionLevel: owner.dimensionLevel,
          transparency: owner.transparency,
          center: center.worldPos,
        }),
      };
      this._proximityHitTest = record;
    }
    record.query.setRadius(this.proximityCurrentRadius);
    return record.query;
  }

  /**
   * The k-NN expansion of the gesture in flight, through the cells its view
   * draws; built when missing or when the graph or the view's filtering
   * changed.
   *
   * @returns {KnnExpansion}
   */
  _knnQuery() {
    const seed = this.knnSeedCell;
    const viewId = requireHighlightViewId(seed.viewId, 'KNN-selection viewId');
    const transparency = this.getViewTransparency(viewId);
    const generation = this._transparencyGeneration(viewId);
    const graph = this.knnGraph;
    const record = this._knnExpansion;
    if (
      record &&
      record.seed === seed &&
      record.graph === graph &&
      record.transparency === transparency &&
      record.generation === generation
    ) {
      return record.query;
    }
    this._dropKnnExpansion();
    const query = new KnnExpansion({ graph, seed: seed.cellIndex, transparency });
    this._knnExpansion = { seed, graph, transparency, generation, query };
    return query;
  }

  /** Let the gesture's expansion go, stopping the reads it has in flight. */
  _dropKnnExpansion() {
    this._knnExpansion?.query.dispose();
    this._knnExpansion = null;
  }

  /**
   * Expand the k-NN gesture in flight to its degree for one slice: publish
   * its preview when done; else continue in the next slice, or once the rows
   * it reads have arrived. A failed read ends the gesture.
   */
  _advanceKnnExpansion(deadline) {
    let query;
    try {
      query = this._knnQuery();
      if (query.expandTo(this.knnCurrentDegree, deadline)) {
        this._publishKnnPreview(query);
        return;
      }
    } catch (error) {
      this._failKnnGesture(error);
      return;
    }
    const waiting = query.waiting;
    if (waiting === null) {
      this._scheduleSelectionWork();
      return;
    }
    waiting.then(() => {
      if (this._disposed !== true && this._knnExpansion?.query === query) this._scheduleSelectionWork();
    }, () => {
      if (this._disposed !== true && this._knnExpansion?.query === query) this._scheduleSelectionWork();
    });
  }

  /** End the k-NN gesture in flight: a read it needed failed. */
  _failKnnGesture(error) {
    if (this.isKnnDragging) {
      this.isKnnDragging = false;
      this.canvas.classList.remove('knn-dragging');
      clearKnnOverlay({ canvas: this.canvas, lassoCtx: this.lassoCtx });
      this.knnSeedCell = null;
      this.knnCurrentDegree = 0;
      this.updateSelectionCursor();
    }
    this._dropKnnExpansion();
    this._reportKnnFailure(error);
  }

  _reportKnnFailure(error) {
    if (isCancellation(error)) return;
    console.error('[HighlightTools] The k-NN expansion could not read its neighbor rows:', error);
    this.knnFailureCallback?.(error);
  }

  /**
   * Commit a released k-NN step once its expansion holds `step.degree`: at
   * once when its rows are all read, else when they arrive, after every step
   * released before it. A step whose graph was replaced meanwhile is
   * dropped.
   *
   * @param {KnnExpansion} query
   * @param {{graph: object, mode: string, seedCellIndex: number, degree: number}} step
   */
  _commitKnnStep(query, step) {
    const epoch = this._knnCommitEpoch ?? 0;
    const commit = () => {
      if (this._disposed === true || this.knnGraph !== step.graph || (this._knnCommitEpoch ?? 0) !== epoch) return;
      const allCells = query.cells();
      // A subtract with nothing selected yet leaves an empty set, exactly
      // as proximity does, so the release still publishes a step the tool
      // can answer instead of vanishing under a wiped drag preview.
      this.knnCandidateSet = commitCandidateStep(
        this.knnCandidateSet,
        allCells,
        step.mode,
        allCells.cellCount
      );
      this.knnStepCount++;
      if (this.knnStepCallback) {
        this.knnStepCallback({
          step: this.knnStepCount,
          candidateCount: this.knnCandidateSet.size,
          candidates: this.knnCandidateSet.toUint32Array(),
          mode: step.mode,
          seedCellIndex: step.seedCellIndex,
          degree: step.degree
        });
      }
    };
    try {
      if (this._knnCommits === null && query.expandTo(step.degree, Infinity)) {
        commit();
        query.dispose();
        return;
      }
    } catch (error) {
      query.dispose();
      this._reportKnnFailure(error);
      return;
    }
    const commits = (this._knnCommits ?? Promise.resolve())
      .then(() => query.completeTo(step.degree))
      .then(commit, error => this._reportKnnFailure(error))
      .finally(() => {
        query.dispose();
        if (this._knnCommits === commits) this._knnCommits = null;
      });
    this._knnCommits = commits;
  }

  /** Continue the gesture's pending pass as a separate task. */
  _scheduleSelectionWork() {
    if (this._selectionWorkScheduled === true) return;
    this._selectionWorkScheduled = true;
    void yieldToMacrotask().then(() => {
      this._selectionWorkScheduled = false;
      if (this._disposed !== true) this._advanceSelectionWork();
    });
  }

  /**
   * Run one slice of the pending pass of the gesture in flight; publish its
   * preview when the pass completes, or schedule the next slice.
   */
  _advanceSelectionWork() {
    const deadline = performance.now() + SELECTION_SLICE_MS;
    if (this.isLassoing && this.lassoViewContext) {
      if (!this._spatialQueryOwnerIsCurrent(this.lassoViewContext.spatialOwner)) {
        this._retireActiveSpatialInteractions(this.lassoViewContext.viewId);
        return;
      }
      const query = this._lassoQuery();
      if (!query.prepare(deadline)) {
        this._scheduleSelectionWork();
      } else if (this.lassoPreviewCallback && this._lassoPathClosed()) {
        this._publishLassoPreview(query);
      }
      return;
    }
    if (this.isProximityDragging && this.proximityCenter) {
      if (!this._spatialQueryOwnerIsCurrent(this.proximityCenter.spatialOwner)) {
        this._retireActiveSpatialInteractions(this.proximityCenter.viewId);
        return;
      }
      const query = this._proximityQuery();
      if (!query.prepare(deadline)) {
        this._scheduleSelectionWork();
      } else if (this.proximityPreviewCallback && this.proximityCurrentRadius > 0) {
        this._publishProximityPreview(query);
      }
      return;
    }
    if (this.isKnnDragging && this.knnSeedCell && this.knnGraph && this.knnPreviewCallback) {
      this._advanceKnnExpansion(deadline);
    }
  }

  _publishLassoPreview(query) {
    const hits = query.hits();
    // Combine against the accumulated candidates exactly as the KNN and
    // proximity previews do: the preview shows what the release would leave
    // selected, not the polygon's own hits.
    const mode = this.lassoMode || 'intersect';
    const combinedIndices = combineCandidatePreview(this.lassoCandidateSet, hits, mode);
    this._lassoPreviewPublished = true;
    this.lassoPreviewCallback({
      type: 'lasso-preview',
      cellIndices: combinedIndices,
      cellCount: combinedIndices.length,
      newCellCount: hits.size,
      mode: mode,
      polygon: [...this.lassoPath]
    });
  }

  _publishProximityPreview(query) {
    const hits = query.hits();
    const mode = this.proximityCenter.mode || 'intersect';
    const combinedIndices = combineCandidatePreview(this.proximityCandidateSet, hits, mode);
    this._proximityPreviewPublished = true;
    this.proximityPreviewCallback({
      type: 'proximity-preview',
      cellIndices: combinedIndices,
      cellCount: combinedIndices.length,
      newCellCount: hits.size,
      centerCellIndex: this.proximityCenter.cellIndex,
      radius: this.proximityCurrentRadius,
      mode: mode
    });
  }

  _publishKnnPreview(query) {
    const cells = query.cells();
    const mode = this.knnSeedCell.mode || 'intersect';
    const combinedIndices = combineCandidatePreview(this.knnCandidateSet, cells, mode);
    this.knnPreviewCallback({
      type: 'knn-preview',
      cellIndices: combinedIndices,
      cellCount: combinedIndices.length,
      newCellCount: cells.size,
      seedCellIndex: this.knnSeedCell.cellIndex,
      degree: this.knnCurrentDegree,
      mode: mode
    });
  }

  // === Event handling ===
  //
  // One press, move, release pipeline serves every pointer. The viewer feeds it
  // mouse events and the PointerEvents of a finger or pen alike, and
  // `resolveSelectionGestureCombine` is the single place that decides whether a
  // press is a selection gesture (Alt held, or select mode on) and how it
  // combines (Ctrl/Cmd, Shift, or select mode's choice).
  handlePointerDown(e) {
    const combine = resolveSelectionGestureCombine(e, this.selectMode);
    if (combine === null) return false;
    // A press it takes keeps its default, which focuses the plot (a control
    // of its own, `#glcanvas`): the keys after a selection are the plot's, and
    // Ctrl/⌘+Z undoes it, not a field typed in before. The plot selects no
    // text (`user-select: none`).
    this._pointerClientX = e.clientX;
    this._pointerClientY = e.clientY;
    const ctx = this.getRenderContext();

    if (this.lassoEnabled) {
      const rect = this.canvas.getBoundingClientRect();
      const localX = e.clientX - rect.left;
      const localY = e.clientY - rect.top;

      this.isLassoing = true;
      this.lassoMode = combine;
      this.lassoPath = [{ x: localX, y: localY }];
      this._lassoBoxOpened = false;
      this._lassoPreviewPublished = false;
      this.lassoViewContext = this.capturePaneAt(e.clientX, e.clientY, 'Lasso interaction');
      // Project the cells while the gesture begins.
      this._lassoHitTest = null;
      if (!this._lassoQuery().prepare(performance.now() + SELECTION_SLICE_MS)) {
        this._scheduleSelectionWork();
      }

      this.canvas.style.cursor = 'crosshair';
      this.canvas.classList.add('lassoing');
      drawLasso({ canvas: this.canvas, lassoCtx: this.lassoCtx, lassoPath: this.lassoPath });
      return true;
    }

    if (this.proximityEnabled) {
      const cellIdx = this.pickCellAtScreen(e.clientX, e.clientY);

      // Get view-specific positions for multi-dimensional support
      const {
        viewport: vpInfo,
        viewId,
        spatialOwner,
        viewMatrix: capturedViewMatrix,
        modelMatrix: capturedModelMatrix,
      } = this.capturePaneAt(e.clientX, e.clientY, 'Proximity interaction');
      const positions = spatialOwner.publishedPositions;

      let worldPos = null;
      let clickedCellIdx = cellIdx;

      const positionDimension = spatialOwner.dimensionLevel;
      if (cellIdx >= 0) {
        worldPos = readPositionXYZ(
          positions,
          positionDimension,
          cellIdx,
          [0, 0, 0]
        );
      } else if (this.proximityCandidateSet && this.proximityCandidateSet.size > 0) {
        let cx = 0, cy = 0, cz = 0;
        const point = [0, 0, 0];
        this.proximityCandidateSet.forEach(idx => {
          readPositionXYZ(positions, positionDimension, idx, point);
          cx += point[0];
          cy += point[1];
          cz += point[2];
        });
        const count = this.proximityCandidateSet.size;
        cx /= count; cy /= count; cz /= count;

        const rayViewMatrix = vpInfo.effectiveViewMatrix === null
          ? requireHighlightMatrix(
            ctx.viewMatrix,
            'Proximity interaction view matrix'
          )
          : vpInfo.effectiveViewMatrix;
        const ray = this.screenToRay(
          vpInfo.vpLocalX,
          vpInfo.vpLocalY,
          vpInfo.vpWidth,
          vpInfo.vpHeight,
          vpInfo.vpAspect,
          rayViewMatrix,
          vpInfo.projectionCenterNdcX,
          vpInfo.fov
        );

        if (ray) {
          const viewDir = vpInfo.cameraForward;
          const centroid = [cx, cy, cz];
          const denom = viewDir[0] * ray.direction[0] + viewDir[1] * ray.direction[1] + viewDir[2] * ray.direction[2];

          if (Math.abs(denom) > 1e-6) {
            const diff = [centroid[0] - ray.origin[0], centroid[1] - ray.origin[1], centroid[2] - ray.origin[2]];
            const t = (viewDir[0] * diff[0] + viewDir[1] * diff[1] + viewDir[2] * diff[2]) / denom;

            if (t > 0) {
              worldPos = [
                ray.origin[0] + t * ray.direction[0],
                ray.origin[1] + t * ray.direction[1],
                ray.origin[2] + t * ray.direction[2]
              ];
              clickedCellIdx = -1;
            }
          }
        }
      }

      if (worldPos) {
        this.proximityCenter = {
          screenX: e.clientX,
          screenY: e.clientY,
          worldPos: worldPos,
          cellIndex: clickedCellIdx,
          mode: combine,
          viewport: vpInfo,
          viewId,
          viewMatrix: capturedViewMatrix,
          modelMatrix: capturedModelMatrix,
          spatialOwner
        };
        this.proximityCurrentRadius = 0;
        this._proximityPreviewPublished = false;
        this.isProximityDragging = true;
        // Measure the cells' distances while the gesture begins.
        this._proximityHitTest = null;
        if (!this._proximityQuery().prepare(performance.now() + SELECTION_SLICE_MS)) {
          this._scheduleSelectionWork();
        }
        this.canvas.style.cursor = 'crosshair';
        this.canvas.classList.add('proximity-dragging');
        drawProximityIndicator({
          canvas: this.canvas,
          lassoCtx: this.lassoCtx,
          proximityCenter: this.proximityCenter,
          proximityCurrentRadius: this.proximityCurrentRadius,
          mat4: this.mat4,
          viewMatrix: capturedViewMatrix,
          modelMatrix: capturedModelMatrix
        });
        return true;
      }
      this._publishAbandonedGesture('proximity', 'no-cell-under-pointer');
    }

    if (this.knnEnabled) {
      const cellIdx = this.pickCellAtScreen(e.clientX, e.clientY);

      if (cellIdx >= 0) {
        if (!this.knnEdgesLoaded && this.knnEdgeLoadCallback) {
          this.knnEdgeLoadCallback();
          return true;
        }

        const vpInfo = captureHighlightViewport(
          this.getViewportInfoAtScreen(e.clientX, e.clientY),
          this.mat4,
          'KNN interaction viewport'
        );
        const viewId = requireHighlightViewId(
          vpInfo.viewId,
          'KNN interaction viewId'
        );
        this.knnSeedCell = {
          screenX: e.clientX,
          screenY: e.clientY,
          cellIndex: cellIdx,
          mode: combine,
          viewport: vpInfo,
          viewId: viewId  // Store viewId for multi-dimensional support
        };
        this.knnCurrentDegree = 0;
        this._dropKnnExpansion();
        this.isKnnDragging = true;
        this.canvas.style.cursor = 'ns-resize';
        this.canvas.classList.add('knn-dragging');
        // Get view-specific positions for multi-dimensional support
        const knnOwner = requireSpatialQueryOwner(
          this.getSpatialQueryOwner(viewId, false),
          viewId
        );
        drawKnnIndicator({
          canvas: this.canvas,
          lassoCtx: this.lassoCtx,
          knnSeedCell: this.knnSeedCell,
          knnCurrentDegree: this.knnCurrentDegree,
          mat4: this.mat4,
          viewMatrix: ctx.viewMatrix,
          modelMatrix: ctx.modelMatrix,
          viewPositions: knnOwner.publishedPositions,
          dimensionLevel: knnOwner.dimensionLevel
        });
        return true;
      }
      this._publishAbandonedGesture('knn', 'no-cell-under-pointer');
    }

    if (this.cellSelectionEnabled) {
      // A spatial tool reaches here only after a press it could not start,
      // and has already reported that miss itself; the annotation tool owns
      // the panel only when none of them is enabled.
      if (this.proximityEnabled || this.knnEnabled) return false;
      return this._beginAnnotationGesture(e, combine);
    }

    return false;
  }

  /**
   * Start an annotation gesture on the pane under the press, read on that
   * pane's own field.
   *
   * A selection gesture never moves view focus, so the pane pressed need not
   * be the focused one, and whether it can select anything is that pane's
   * question alone: a press in a pane colored by a field starts even when the
   * focused view is colored by none, and a press in a pane colored by none is
   * consumed and reported, whatever the focused view shows.
   *
   * @returns {boolean} true when the press was consumed
   */
  _beginAnnotationGesture(e, combine) {
    const vpInfo = this.getViewportInfoAtScreen(e.clientX, e.clientY);
    const viewId = vpInfo === -1
      ? null
      : requireHighlightViewId(vpInfo.viewId, 'Cell-selection viewId');
    const fieldKind = viewId === null ? null : this._fieldKindForView(viewId);
    if (fieldKind === 'none') {
      this._publishAbandonedGesture('annotation', 'no-field-in-pane');
      return true;
    }
    const cellIdx = this.pickCellAtScreen(e.clientX, e.clientY);
    if (cellIdx < 0 || viewId === null) {
      this._publishAbandonedGesture('annotation', 'no-cell-under-pointer');
      return false;
    }
    this.selectionDragStart = {
      x: e.clientX,
      y: e.clientY,
      cellIndex: cellIdx,
      mode: combine,
      viewId
    };
    this.selectionDragCurrent = { x: e.clientX, y: e.clientY };
    this.canvas.style.cursor = ANNOTATION_CURSOR_BY_FIELD_KIND[fieldKind];
    this.canvas.classList.add(
      fieldKind === 'continuous' ? 'selecting-continuous' : 'selecting'
    );
    return true;
  }

  handlePointerMove(e) {
    this._pointerClientX = e.clientX;
    this._pointerClientY = e.clientY;
    const ctx = this.getRenderContext();

    if (this.isLassoing) {
      const spatialOwner = this.lassoViewContext?.spatialOwner;
      if (
        !spatialOwner ||
        !this._spatialQueryOwnerIsCurrent(spatialOwner)
      ) {
        this._retireActiveSpatialInteractions(
          this.lassoViewContext?.viewId ?? null
        );
        return true;
      }
      const rect = this.canvas.getBoundingClientRect();
      const localX = e.clientX - rect.left;
      const localY = e.clientY - rect.top;

      let moved = false;
      if (this.lassoShape === 'box') {
        const press = this.lassoPath[0];
        this.lassoPath = boxPath(press, { x: localX, y: localY });
        this._lassoBoxOpened ||= Math.abs(localX - press.x) >= PATH_VERTEX_STEP_PX
          && Math.abs(localY - press.y) >= PATH_VERTEX_STEP_PX;
        moved = true;
      } else {
        const lastPt = this.lassoPath[this.lassoPath.length - 1];
        const dx = localX - lastPt.x;
        const dy = localY - lastPt.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist >= PATH_VERTEX_STEP_PX) {
          this.lassoPath.push({ x: localX, y: localY });
          moved = true;
        }
      }
      if (moved) {
        drawLasso({ canvas: this.canvas, lassoCtx: this.lassoCtx, lassoPath: this.lassoPath });

        const query = this._lassoQuery();
        if (!query.prepare(performance.now() + SELECTION_SLICE_MS)) {
          this._scheduleSelectionWork();
        } else if (this.lassoPreviewCallback && this._lassoPathClosed()) {
          this._publishLassoPreview(query);
        }
      }
      return true;
    }

    if (this.isProximityDragging && this.proximityCenter) {
      const spatialOwner = this.proximityCenter.spatialOwner;
      if (
        !spatialOwner ||
        !this._spatialQueryOwnerIsCurrent(spatialOwner)
      ) {
        this._retireActiveSpatialInteractions(
          this.proximityCenter.viewId
        );
        return true;
      }
      const dx = e.clientX - this.proximityCenter.screenX;
      const dy = e.clientY - this.proximityCenter.screenY;
      const pixelDist = Math.sqrt(dx * dx + dy * dy);

      this.proximityCurrentRadius = pixelDistanceToWorldRadius(
        pixelDist,
        this.proximityCenter.viewport.cameraTargetRadius
      );

      drawProximityIndicator({
        canvas: this.canvas,
        lassoCtx: this.lassoCtx,
        proximityCenter: this.proximityCenter,
        proximityCurrentRadius: this.proximityCurrentRadius,
        mat4: this.mat4,
        viewMatrix: this.proximityCenter.viewMatrix,
        modelMatrix: this.proximityCenter.modelMatrix
      });

      const query = this._proximityQuery();
      if (!query.prepare(performance.now() + SELECTION_SLICE_MS)) {
        this._scheduleSelectionWork();
      } else if (this.proximityPreviewCallback && this.proximityCurrentRadius > 0) {
        this._publishProximityPreview(query);
      }
      return true;
    }

    if (this.isKnnDragging && this.knnSeedCell && this.knnGraph) {
      const dx = e.clientX - this.knnSeedCell.screenX;
      const dy = e.clientY - this.knnSeedCell.screenY;
      const pixelDist = Math.sqrt(dx * dx + dy * dy);

      const newDegree = pixelDistanceToKnnDegree(pixelDist);

      if (newDegree !== this.knnCurrentDegree) {
        this.knnCurrentDegree = newDegree;

        // Get view-specific positions for multi-dimensional support
        const knnViewId = requireHighlightViewId(
          this.knnSeedCell.viewId,
          'KNN-preview viewId'
        );
        const knnOwner = requireSpatialQueryOwner(
          this.getSpatialQueryOwner(knnViewId, false),
          knnViewId
        );
        drawKnnIndicator({
          canvas: this.canvas,
          lassoCtx: this.lassoCtx,
          knnSeedCell: this.knnSeedCell,
          knnCurrentDegree: this.knnCurrentDegree,
          mat4: this.mat4,
          viewMatrix: ctx.viewMatrix,
          modelMatrix: ctx.modelMatrix,
          viewPositions: knnOwner.publishedPositions,
          dimensionLevel: knnOwner.dimensionLevel
        });

        if (this.knnPreviewCallback) {
          // The expansion runs through the cells this view draws.
          this._advanceKnnExpansion(performance.now() + SELECTION_SLICE_MS);
        }
      }
      return true;
    }

    if (this.selectionDragStart) {
      this.selectionDragCurrent = { x: e.clientX, y: e.clientY };
      if (this.selectionPreviewCallback) {
        this.selectionPreviewCallback({
          type: 'preview',
          cellIndex: this.selectionDragStart.cellIndex,
          dragDeltaY: this.selectionDragCurrent.y - this.selectionDragStart.y,
          startX: this.selectionDragStart.x,
          startY: this.selectionDragStart.y,
          endX: this.selectionDragCurrent.x,
          endY: this.selectionDragCurrent.y,
          mode: this.selectionDragStart.mode || 'intersect',
          viewId: this.selectionDragStart.viewId  // Pass viewId for per-view filtering
        });
      }
      return true;
    }

    // Armed and idle: the annotation cursor follows the pane under the
    // pointer. One pane lookup and one field-kind read per move, and a cursor
    // write only when the pointer reaches a pane of another kind.
    if (
      this._annotationToolArmed()
      && this._fieldKindAtPointer() !== this._pointerPaneFieldKind
    ) {
      this.updateSelectionCursor();
    }

    return false;
  }

  /**
   * Retire the gesture in flight without committing it, and say why.
   *
   * @param {'released-off-view'|'interrupted'|'escaped'|'keys-left'} reason
   * @returns {boolean} true when a gesture was in flight and was abandoned
   */
  _abandonInFlightGesture(reason) {
    let tool = null;
    if (this.isLassoing) tool = 'lasso';
    else if (this.isProximityDragging) tool = 'proximity';
    else if (this.isKnnDragging) tool = 'knn';
    else if (this.selectionDragStart) tool = 'annotation';
    if (tool === null) return false;

    this._retireActiveSpatialInteractions();
    if (this.isKnnDragging) {
      this.isKnnDragging = false;
      this.canvas.classList.remove('knn-dragging');
      clearKnnOverlay({ canvas: this.canvas, lassoCtx: this.lassoCtx });
      this._dropKnnExpansion();
      this.knnSeedCell = null;
      this.knnCurrentDegree = 0;
      this.updateSelectionCursor();
    }
    if (this.selectionDragStart) {
      this.selectionDragStart = null;
      this.selectionDragCurrent = null;
      this.canvas.classList.remove('selecting');
      this.canvas.classList.remove('selecting-continuous');
      this.updateSelectionCursor();
    }
    this._publishAbandonedGesture(tool, reason);
    return true;
  }

  /**
   * Abandon the gesture in flight because the input that drew it was taken
   * away before it was released.
   *
   * A second finger landing turns a one-finger selection into a two-finger
   * camera gesture, and the browser cancels a pointer it claims for itself.
   * Neither is a release the user aimed, so neither may commit a step.
   *
   * @returns {boolean} true when a gesture was in flight and was abandoned
   */
  interruptPointerGesture() {
    return this._abandonInFlightGesture('interrupted');
  }

  /**
   * Abandon the gesture keys draw (`keyboard-box.js`), which has no release
   * of its own to take back: Esc let it go (`escaped`), or the plot was
   * pressed or left by the focus (`keys-left`).
   *
   * @param {'escaped'|'keys-left'} reason
   * @returns {boolean} true when a gesture was in flight and was abandoned
   */
  abandonKeyGesture(reason) {
    return this._abandonInFlightGesture(reason);
  }

  /**
   * Finish the gesture in flight at the element the pointer was released over.
   *
   * The canvas fills the window and the controls float over it, so a drag that
   * wanders onto the sidebar keeps appending canvas-local points behind the
   * panel. Committing that release turned a gesture aimed at a button into a
   * selection of cells the sidebar was covering — cells the user never saw,
   * let alone enclosed. A release that lands off the render surface belongs to
   * whatever it landed on, so the gesture is retired and reported rather than
   * committed.
   *
   * The caller names the element because only it knows where a release
   * landed: a mouse release targets the element under the cursor, while a
   * finger's events stay with the canvas the touch began on, so the viewer
   * looks the element up at the release point instead.
   *
   * @param {Element|null|undefined} releaseTarget the element under the
   *   release point; `null` when the release is outside the document, and
   *   `undefined` only for a synthetic release that cannot be located, which is
   *   treated as landing on the view
   * @returns {boolean} true when the release finished a selection gesture
   */
  handlePointerUp(releaseTarget) {
    if (
      releaseTarget !== undefined
      && releaseTarget !== this.canvas
      && releaseTarget !== this.lassoCanvas
      && this._abandonInFlightGesture('released-off-view')
    ) {
      return true;
    }

    if (this.isLassoing) {
      const spatialOwner = this.lassoViewContext?.spatialOwner;
      if (
        !spatialOwner ||
        !this._spatialQueryOwnerIsCurrent(spatialOwner)
      ) {
        this._retireActiveSpatialInteractions(
          this.lassoViewContext?.viewId ?? null
        );
        return true;
      }
      this.isLassoing = false;
      this.canvas.classList.remove('lassoing');
      if (this._lassoPathClosed()) {
        const query = this._lassoQuery();
        query.prepare(Infinity);
        // Every closed polygon publishes its step, including one that encloses
        // nothing: intersecting a standing selection down to zero is an
        // outcome the user drew on purpose, and a subtract with nothing
        // selected yet is answered by the tool, exactly as proximity already
        // does. Dropping either left the drag preview's wiped highlight
        // standing under a panel still reporting the previous step.
        this.lassoCandidateSet = commitCandidateStep(
          this.lassoCandidateSet,
          query.hits(),
          this.lassoMode,
          spatialOwner.transparency.length
        );

        this.lassoStepCount++;
        if (this.lassoStepCallback) {
          this.lassoStepCallback({
            step: this.lassoStepCount,
            candidateCount: this.lassoCandidateSet.size,
            candidates: this.lassoCandidateSet.toUint32Array(),
            mode: this.lassoMode
          });
        }
      }
      clearLassoOverlay({ canvas: this.canvas, lassoCtx: this.lassoCtx });
      this.lassoPath = [];
      this.lassoViewContext = null;
      this._lassoHitTest = null;
      this._lassoPreviewPublished = false;
      this.updateSelectionCursor();
      return true;
    }

    if (this.isProximityDragging && this.proximityCenter) {
      const spatialOwner = this.proximityCenter.spatialOwner;
      if (
        !spatialOwner ||
        !this._spatialQueryOwnerIsCurrent(spatialOwner)
      ) {
        this._retireActiveSpatialInteractions(
          this.proximityCenter.viewId
        );
        return true;
      }
      this.isProximityDragging = false;
      this.canvas.classList.remove('proximity-dragging');

      if (this.proximityCurrentRadius > 0) {
        const query = this._proximityQuery();
        query.prepare(Infinity);
        const mode = this.proximityCenter.mode || 'intersect';
        this.proximityCandidateSet = commitCandidateStep(
          this.proximityCandidateSet,
          query.hits(),
          mode,
          spatialOwner.transparency.length
        );

        if (this.proximityCandidateSet) {
          this.proximityStepCount++;
          if (this.proximityStepCallback) {
            this.proximityStepCallback({
              step: this.proximityStepCount,
              candidateCount: this.proximityCandidateSet.size,
              candidates: this.proximityCandidateSet.toUint32Array(),
              mode: mode,
              centerCellIndex: this.proximityCenter.cellIndex,
              radius: this.proximityCurrentRadius
            });
          }
        }
      }

      clearProximityOverlay({ canvas: this.canvas, lassoCtx: this.lassoCtx });
      this.proximityCenter = null;
      this.proximityCurrentRadius = 0;
      this._proximityHitTest = null;
      this._proximityPreviewPublished = false;
      this.updateSelectionCursor();
      return true;
    }

    if (this.isKnnDragging && this.knnSeedCell) {
      this.isKnnDragging = false;
      this.canvas.classList.remove('knn-dragging');

      if (this.knnGraph && this.knnSeedCell) {
        // The expansion runs through the cells this view draws; the step is
        // committed once it holds the degree (its rows may still be read).
        let query = null;
        try {
          query = this._knnQuery();
        } catch (error) {
          this._reportKnnFailure(error);
        }
        if (query !== null) {
          // The step owns the expansion now: the gesture lets go of it unstopped.
          this._knnExpansion = null;
          this._commitKnnStep(query, {
            graph: this.knnGraph,
            mode: this.knnSeedCell.mode || 'intersect',
            seedCellIndex: this.knnSeedCell.cellIndex,
            degree: this.knnCurrentDegree,
          });
        }
      }

      clearKnnOverlay({ canvas: this.canvas, lassoCtx: this.lassoCtx });
      this._dropKnnExpansion();
      this.knnSeedCell = null;
      this.knnCurrentDegree = 0;
      this.updateSelectionCursor();
      return true;
    }

    if (this.selectionDragStart) {
      const dragDistance = this.selectionDragCurrent
        ? Math.abs(this.selectionDragCurrent.y - this.selectionDragStart.y)
        : 0;
      const mode = this.selectionDragStart.mode || 'intersect';

      if (this.selectionStepCallback) {
        this.selectionStepCallback({
          type: dragDistance > 10 ? 'range' : 'click',
          cellIndex: this.selectionDragStart.cellIndex,
          dragDeltaY: this.selectionDragCurrent ? this.selectionDragCurrent.y - this.selectionDragStart.y : 0,
          startX: this.selectionDragStart.x,
          startY: this.selectionDragStart.y,
          endX: this.selectionDragCurrent?.x ?? this.selectionDragStart.x,
          endY: this.selectionDragCurrent?.y ?? this.selectionDragStart.y,
          mode: mode,
          viewId: this.selectionDragStart.viewId  // Pass viewId for per-view transparency filtering
        });
      }

      this.annotationStepCount++;
      this.annotationLastMode = mode;

      this.selectionDragStart = null;
      this.selectionDragCurrent = null;
      this.canvas.classList.remove('selecting');
      this.canvas.classList.remove('selecting-continuous');
      this.updateSelectionCursor();
      return true;
    }

    return false;
  }

  /**
   * The context was lost and may come back: only the drawing half goes (its
   * handles died with the context); the tools, their DOM and callbacks, and
   * what the renderer showed stay for `resumeRendering`.
   */
  suspendRendering() {
    if (this._disposed || this._suspendedPublication !== undefined) return;
    this._suspendedPublication = this.highlightRenderer.publication();
    this.highlightRenderer.handleContextLost();
  }

  /**
   * Draw again on the restored context, through `hpRenderer` (the renderer
   * made on it): a new highlight renderer showing what the lost one did.
   */
  resumeRendering(hpRenderer) {
    if (this._disposed || this._suspendedPublication === undefined) return;
    const renderer = new HighlightRenderer(this.gl, hpRenderer, this._startTime);
    renderer.onPublicationFailure = this._reportPublicationFailure;
    renderer.adoptPublication(this._suspendedPublication);
    this._suspendedPublication = undefined;
    this.hpRenderer = hpRenderer;
    this.highlightRenderer = renderer;
    renderer.prepareStoreDrawing();
  }

  /**
   * Fence GPU handles first, then reuse ordinary DOM/CPU retirement.
   */
  handleContextLost() {
    if (this._disposed) return false;
    const failures = [];
    try {
      this.highlightRenderer?.handleContextLost();
    } catch (error) {
      failures.push(error);
    }
    try {
      this.dispose();
    } catch (error) {
      failures.push(error);
    }
    if (failures.length > 0) {
      throw Object.assign(new AggregateError(
        failures,
        'Highlight context-loss retirement was incomplete.'
      ), { code: 'highlight-context-loss-incomplete' });
    }
    return true;
  }

  /**
   * Release every DOM, callback, CPU, and GPU owner held by the highlight
   * interaction stack. Logical publications are detached before any fallible
   * external cleanup, while the private disposal record retains only failed
   * owners for an exact retry.
   *
   * @returns {boolean} true when this call completes disposal, false if already disposed
   */
  dispose() {
    if (this._disposed) return false;

    if (!this._disposeState) {
      const canvas = this.canvas ?? null;
      this._disposeState = {
        renderer: this.highlightRenderer ?? null,
        resizeSubscription: this._lassoResizeSubscription ?? null,
        lassoCanvas: this.lassoCanvas ?? null,
        parentPositionLease: this._lassoParentPositionLease ?? null,
        canvas,
        canvasClasses: canvas
          ? new Set(HIGHLIGHT_CANVAS_CLASSES)
          : new Set(),
        cursorPending: Boolean(canvas?.style),
        previousCanvasCursor: this._previousCanvasCursor ?? '',
      };

      // Fence every interaction and detach all public/live references before
      // disconnecting observers, removing DOM, or deleting WebGL resources.
      this.highlightRenderer = null;
      this._lassoResizeSubscription = null;
      this._lassoParentPositionLease = null;
      this._previousCanvasCursor = null;
      this.lassoCanvas = null;
      this.lassoCtx = null;
      this.canvas = null;

      this.highlightArray = null;
      this.cellSelectionEnabled = false;
      this.selectionDragStart = null;
      this.selectionDragCurrent = null;
      this.annotationStepCount = 0;
      this.annotationLastMode = 'intersect';
      this._unifiedCandidateSet = null;
      this._unifiedStepCount = 0;
      this.lassoEnabled = false;
      this.lassoPath = [];
      this.isLassoing = false;
      this.lassoViewContext = null;
      this.lassoMode = 'intersect';
      this._lassoPreviewPublished = false;
      this.lassoShape = 'freehand';
      this._lassoBoxOpened = false;
      this.proximityEnabled = false;
      this.isProximityDragging = false;
      this.proximityCenter = null;
      this.proximityCurrentRadius = 0;
      this._proximityPreviewPublished = false;
      this.knnEnabled = false;
      this.isKnnDragging = false;
      this.knnSeedCell = null;
      this.knnCurrentDegree = 0;
      this.knnGraph = null;
      this.knnEdgesLoaded = false;
      this._lassoHitTest = null;
      this._proximityHitTest = null;
      this._dropKnnExpansion();
      this.altKeyDown = false;
      this.selectMode = SELECT_MODE_OFF;

      for (const callbackName of [
        'cellSelectionCallback',
        'selectionPreviewCallback',
        'selectionStepCallback',
        'lassoCallback',
        'lassoPreviewCallback',
        'lassoStepCallback',
        'proximityCallback',
        'proximityPreviewCallback',
        'proximityStepCallback',
        'knnCallback',
        'knnPreviewCallback',
        'knnStepCallback',
        'knnEdgeLoadCallback',
        'knnFailureCallback',
        'pickCellAtScreen',
        'screenToRay',
        'getViewportInfoAtScreen',
        'getViewIdAtCanvasPoint',
        'getViewFieldKind',
        'getRenderContext',
        'getNavigationState',
        'getViewTransparency',
        'getSpatialQueryOwner',
      ]) {
        this[callbackName] = null;
      }

      this._transparencyGenerations = null;
      this._shownHighlightByView = null;
      this.gl = null;
      this.hpRenderer = null;
      this.mat4 = null;
      this.vec3 = null;
    }

    const pending = this._disposeState;
    const failures = [];
    const attempt = (operation, onSuccess, nonErrorMessage) => {
      try {
        operation();
        onSuccess();
      } catch (error) {
        failures.push(
          error instanceof Error
            ? error
            : Object.assign(new Error(nonErrorMessage, { cause: error }), { code: 'highlight-failure' })
        );
      }
    };

    if (pending.resizeSubscription) {
      const subscription = pending.resizeSubscription;
      attempt(
        () => subscription.disconnect(),
        () => {
          if (pending.resizeSubscription === subscription) {
            pending.resizeSubscription = null;
          }
        },
        'Highlight lasso resize-listener cleanup failed with a non-Error value.'
      );
    }

    if (pending.canvas) {
      for (const className of pending.canvasClasses) {
        attempt(
          () => pending.canvas.classList.remove(className),
          () => pending.canvasClasses.delete(className),
          `Highlight canvas class "${className}" cleanup failed with a non-Error value.`
        );
      }
      if (pending.cursorPending) {
        attempt(
          () => {
            pending.canvas.style.cursor = pending.previousCanvasCursor;
          },
          () => {
            pending.cursorPending = false;
          },
          'Highlight canvas cursor cleanup failed with a non-Error value.'
        );
      }
      if (
        pending.canvasClasses.size === 0 &&
        !pending.cursorPending
      ) {
        pending.canvas = null;
      }
    }

    if (pending.lassoCanvas) {
      const lassoCanvas = pending.lassoCanvas;
      attempt(
        () => {
          if (typeof lassoCanvas.remove === 'function') {
            lassoCanvas.remove();
          } else if (lassoCanvas.parentNode) {
            lassoCanvas.parentNode.removeChild(lassoCanvas);
          }
        },
        () => {
          if (pending.lassoCanvas === lassoCanvas) {
            pending.lassoCanvas = null;
          }
        },
        'Highlight lasso DOM cleanup failed with a non-Error value.'
      );
    }

    if (pending.parentPositionLease && pending.lassoCanvas === null) {
      const lease = pending.parentPositionLease;
      attempt(
        () => releaseLassoParentPosition(lease),
        () => {
          if (pending.parentPositionLease === lease) {
            pending.parentPositionLease = null;
          }
        },
        'Highlight lasso parent-style cleanup failed with a non-Error value.'
      );
    }

    if (pending.renderer) {
      const renderer = pending.renderer;
      attempt(
        () => renderer.dispose(),
        () => {
          if (pending.renderer === renderer) pending.renderer = null;
        },
        'Highlight renderer cleanup failed with a non-Error value.'
      );
    }

    if (failures.length > 0) {
      throw Object.assign(new AggregateError(
        failures,
        `HighlightTools disposal retains ${failures.length} pending owner failure(s).`
      ), { code: 'highlight-tools-disposal-pending' });
    }

    this._disposeState = null;
    this._disposed = true;
    return true;
  }
}

function pixelDistanceToWorldRadius(pixelDist, targetRadius) {
  const scaleFactor = targetRadius * 0.001;
  return pixelDist * scaleFactor;
}

/**
 * The cells a selection gesture would leave selected, for its preview: the
 * gesture's cells combined with the standing candidates by the gesture's
 * mode. Candidates are a CellSet (a JS Set refuses more than 2^24 cells).
 *
 * @param {CellSet|null} candidates
 * @param {CellSet} gesture - The gesture's cells; read, never kept.
 * @param {'union'|'subtract'|'intersect'} mode
 * @returns {Uint32Array} The cell list the release would leave selected.
 */
function combineCandidatePreview(candidates, gesture, mode) {
  if (candidates === null || candidates.size === 0) {
    return mode === 'subtract' ? new Uint32Array(0) : gesture.toUint32Array();
  }
  const combined = candidates.clone();
  if (mode === 'union') combined.unionWith(gesture);
  else if (mode === 'subtract') combined.subtract(gesture);
  else combined.intersectWith(gesture);
  return combined.toUint32Array();
}

/**
 * Apply one committed gesture to the standing candidates (in place when they
 * exist). With no cell selected, yet or any more, a gesture starts the
 * selection and a subtract leaves an empty set.
 *
 * @param {CellSet|null} candidates
 * @param {CellSet} gesture - The gesture's cells; read, never kept.
 * @param {'union'|'subtract'|'intersect'} mode
 * @param {number} cellCount
 * @returns {CellSet}
 */
function commitCandidateStep(candidates, gesture, mode, cellCount) {
  if (candidates === null || candidates.size === 0) {
    return mode === 'subtract' ? new CellSet(cellCount) : gesture.clone();
  }
  if (mode === 'union') return candidates.unionWith(gesture);
  if (mode === 'subtract') return candidates.subtract(gesture);
  return candidates.intersectWith(gesture);
}

function pixelDistanceToKnnDegree(pixelDist) {
  return Math.max(0, Math.floor(pixelDist / 30));
}
