/**
 * WebGL2 Viewer with High-Performance Renderer
 * =============================================
 * Uses HighPerfRenderer for scatter points with WebGL2 only.
 * Keeps smoke, grid, studio backdrop, and line rendering.
 */

import { primeGlState } from './gl-state-shadow.js';
import { GRID_VS_SOURCE, GRID_FS_SOURCE } from './shaders/edge-grid-shaders.js';
import { createConnectivityEdgeLayer } from './connectivity-edge-layer.js';
import {
  drainAfterFramePhase,
  drainBeforeFramePhase,
  setFramePhaseDriver,
} from './frame-phases.js';
import {
  configureStraightAlphaBlending,
  createProgram,
  createProgramBatch,
  createCanvasResizeObserver,
  deleteFence,
  deleteProgramReleasingUse,
  FENCE_POLL_SPACING_DIVISOR,
  fenceHasPassed,
  forgetHeldPrograms,
  placeFence
} from './gl-utils.js';
import { CENTROID_VS, CENTROID_FS } from './shaders/centroid-shaders.js';
import { createCentroidLabels } from './centroid-labels.js';
import { createScaleBars } from './scale-bars.js';
import { createCentroidPoints } from './centroid-points.js';
import { createTissueImages } from './tissue-images.js';
import { createGridPlanes, GRID_SIZE } from './grid-planes.js';
import { STUDIO_VS_SOURCE, STUDIO_FS_SOURCES } from './shaders/studio-shaders.js';
import {
  STUDIO_PALETTES,
  STUDIO_STAGE,
  STUDIO_SURFACE_TRANSITION_SECONDS,
  resolveStudioBackdropPlane,
  resolveStudioPaneGeometry,
  resolveStudioPool,
  resolveStudioSurfaceWeights,
  studioColor01,
  studioSurfacePlanarity
} from './studio-backdrop.js';
import { createBackdropLookRenderer } from './backdrops/backdrop-look-renderer.js';
import { backdropLookSurface01, isBackdropLook } from './backdrops/backdrop-looks.js';
import { SmokeRenderer } from './smoke-cloud/smoke-renderer.js';
import { HighPerfRenderer } from './high-perf-renderer.js';
import { createFullDetailFrameCost, INTERACTIVE_FRAME_BUDGET_MS } from './full-detail-frame-cost.js';
import { hasMapOrder, lodLadder } from './high-perf/draw-order.js';
import { MapOrders } from './high-perf/map-orders.js';
import { LOD_FULL_DETAIL_ADMISSION_LEVEL, requireLodMembership } from './high-perf/renderer-contracts.js';
import { cancelDeferredWebGLErrorChecks, contextRefusedError, describeDeferredWebGLErrorChecks, hasDeferredWebGLErrorChecks, isContextLostError, readDeferredWebGLErrorChecks, requireLiveContext, sayUnattributedWebGLErrorWith, setFrameOwner } from './gl-errors.js';
import { followGraphics } from './graphics-return.js';
import { notices } from '../utils/notices.js';
import { HighlightTools } from './highlight-tools.js';
import { OrbitAnchorRenderer } from './orbit-anchor.js';
import { createProjectileSystem } from './projectiles.js';
import { OverlayManager } from './overlays/overlay-manager.js';
import { buildOverlayContext } from './overlays/overlay-context.js';
import { CELL_MARKER_OVERLAY_ID, CellMarkerOverlay } from './overlays/cell-marker/cell-marker-overlay.js';
import { PAGA_OVERLAY_ID, PagaOverlay } from './overlays/paga/paga-overlay.js';
import { isPagaPlan, pagaInk } from './overlays/paga/paga-plan.js';
import { createCellPickGesture } from './cell-pick-gesture.js';
import { createStrokeGesture } from './stroke-gesture.js';
import { HIGHLIGHT_TINT, highlightRingColorFor, NO_DEPTH_MAX_DIMENSION } from './shaders/high-perf-shaders.js';
import {
  DEFAULT_VELOCITY_PARTICLE_CAPACITY,
  VelocityOverlay,
  validateActiveVelocityFieldId,
  validateVelocityFieldId,
  validateVelocityOverlayConfig
} from './overlays/velocity/velocity-overlay.js';
import {
  assertCameraState,
  assertNavigationMode,
  cloneCameraState
} from './camera-state-contract.js';
import { createSceneMsaaTarget } from './scene-msaa-target.js';
import { PANE_LAYERS } from './pane-layers.js';
import { createBaseLayerCache } from './base-layer-cache.js';
import { createHeldPicture } from './held-picture.js';
import { createPulseSampleMask } from './pulse-sample-mask.js';
import { createAmbientFramePacer } from './ambient-frame-pacing.js';
import { createFrameRest } from './frame-rest.js';
import { createFrameClock } from './frame-clock.js';
import {
  MAXIMUM_POINT_SIZE,
  MINIMUM_POINT_SIZE,
} from './point-size-scale.js';
import { applyHorizontalProjectionCenter } from './viewport-center.js';
import { findScreenSpacePick } from './picking.js';
import { openingFog, openingLighting } from './opening-depth-cues.js';
import { gpuPointSizeMax, pointSpriteCap } from './point-sprite.js';
import {
  DEFAULT_SHADER_QUALITY,
  SHADER_QUALITY_TRAITS,
} from './shader-quality.js';
import { InkTargetsRefused } from './high-perf/ink-look.js';
import {
  CATEGORICAL_INK_COLORING,
  DEFAULT_INK_MIX,
  DEFAULT_INK_STRENGTH,
  requireInkColoring,
  requireInkMix,
  requireInkStrength,
} from './ink/ink-coloring.js';
import {
  readPositionBounds,
  readPositionReach,
  readPositionXYZ,
  requirePositionArray
} from '../data/position-layout.js';
import { createDefaultCameraPose } from './camera-state-contract.js';
import { BASE_FIELD_OF_VIEW, fieldOfViewFor } from './viewer/field-of-view.js';
import {
  PresentedCameraSettlementTracker
} from './presented-camera-settlement.js';
import {
  createViewerContextLostError,
  createViewerDisposedError,
  createViewerRendererFacade
} from './viewer/renderer-facade.js';
import {
  assertExactBoolean,
  assertExactFunction,
  assertExactUint8Array,
  assertCellPositions,
  assertFiniteFloat32Array,
  assertFiniteNumberInRange,
  assertIntegerInRange,
  assertNonEmptyTrimmedString,
  assertRenderMode,
  assertSnapshotConfig,
  assertSnapshotFieldDescriptor,
  assertTransparencyArray,
  assertViewId,
  assertViewerBackground,
  assertViewerDataPayload,
  assertViewLayoutKey,
  cloneSnapshotMeta,
  getDefaultNavigationMode
} from './viewer/viewer-contracts.js';
import {
  getPresentedPane,
  getPresentedPaneAtCssPoint,
  resolvePresentedLayout,
  runSynchronousBorrowedViewDataCallback,
  selectPresentedCameraState
} from './viewer/presented-view-layout.js';
import { hexOfRgb01 } from '../utils/hex-color.js';
import { copyLargeArray } from '../utils/large-arrays.js';
import { DEFAULT_CELL_PRIORITY, requireCellPriority } from '../data/cell-priority.js';
import { cellLayerColors, groundUnderCells, unreadCellColor, zeroCellColor } from './read-cell-layer.js';
import { plotInkFor } from './plot-ink.js';
import { StyleManager } from '../utils/style-manager.js';
import { onReducedMotionChange, prefersReducedMotion } from '../utils/reduced-motion.js';
import { isPageEscape, isPageKey } from '../utils/key-ownership.js';
import { NAVIGATION_KEYS, NAVIGATION_KEY_CODES, createHeldKeys } from './navigation-keys.js';
import { createKeyboardBox } from './keyboard-box.js';
import { createListenerSet } from '../utils/listener-set.js';
import { debounce } from '../utils/debounce.js';
import { ContractError, InternalError } from '../utils/errors.js';

const INITIAL_DIMENSION_LEVEL = 3;
const VELOCITY_OVERLAY_ID = 'velocity';
// Below this size, one direct interaction scan is cheaper than retaining a
// tree. Large clicked panes build exactly one notified tree lazily so picking,
// lasso previews, and proximity previews never rescan 10–30M points per move.
export const INTERACTIVE_SPATIAL_INDEX_POINT_THRESHOLD = 250_000;
// A frame is drawn only when something on screen can have changed: a public
// API mutation, viewer input, a canvas resize, or a time-driven animation.
// Drawing continues after the last such cause until FRAME_SETTLE_MIN_FRAMES
// frames have been drawn, and then stops. Every multi-frame convergence is a
// named cause of its own (camera settlement, fades, a
// particle table being built), so the floor only has to cover the frame that
// shows a change. There is no wall-clock window on top: it kept a fast
// display drawing 60–120 identical frames after every change, and a slow
// renderer never reached its second frame inside it anyway.
const FRAME_SETTLE_MIN_FRAMES = 2;
// The frame causes of the animations that never end and converge on nothing
// (a backdrop's ambient motion, smoke that animates, velocity particles
// flowing, the highlight pulse), when nothing else asks for a frame: the
// ambient frames `ambient-frame-pacing.js` paces to what frames cost the main
// thread and how late they leave the page's frames. They are the last causes
// `sceneAnimationCause` names, so one of them means nothing else asks.
const AMBIENT_FRAME_CAUSES = Object.freeze(new Set([
  'backdrop-motion',
  'smoke',
  'overlay-flow',
  'highlight',
]));
// The raw GL getter and guarded renderer facade remain available so cleanup
// diagnostics can inspect exact owners. Renderer methods and property writes
// are actively fenced at either terminal boundary; the raw GL object is
// read-only by contract once the viewer is terminal.
/**
 * Public methods that change nothing drawn. Every other public call can change
 * what is drawn, so it marks the next frame for drawing -- and a marked frame
 * redraws every pane of a grid (the scene generation is global), so a call
 * misfiled as a mutation costs a full GPU pass over every kept view.
 *
 * - Readers: `get…`, `has…`, `is…`, and `pick…`, which looks a cell up under
 *   a screen point (hover readers call it on every pointer frame; treating it
 *   as a mutation redrew the whole scene for a settle window after each
 *   lookup). `withBorrowedViewData` lends a view's arrays to a reader (the
 *   figure-export preview, on every build).
 * - Registrations: `set…Callback` / `set…Handler`, and the listeners that
 *   need no frame (`onPresentedViewStateChanged` needs one to read its
 *   baseline from, and asks for it itself without redrawing a pane).
 * - Work that changes nothing on screen when called: `prepareCellPicking`
 *   builds, in a worker, the index those lookups read (a 3D store adopts its
 *   draw order once it lands, which asks for its own frames:
 *   `onAsyncTreeReady`, and `isPresentedGeometrySettled` is false until
 *   then); the order a map will be drawn in is made in a worker ahead of
 *   it (`beginDrawOrder`, `prepareDrawOrder`); `releaseRepresentationGeometry`
 *   and `releaseRetainedGeometry` free geometry no view draws; the stores
 *   of the next cells are made and filled, and the GPU waited for, while the
 *   ones shown stand (`app/dataset/stores-ahead.js`); `stopInertia` stops a
 *   camera that the frame already shows where it is;
 *   `setFrameInvalidationTracing` and `debugRendererStatus` are diagnostics.
 * - Input preferences, read by the next gesture: look and move speeds,
 *   inverted axes, zoom to cursor.
 */
const FRAME_NEUTRAL_VIEWER_METHODS = new Set([
  'prepareCellPicking',
  'beginDrawOrder',
  'prepareDrawOrder',
  'whenGpuIdle',
  'prepareDataStores',
  'settlePreparedDataStores',
  'fillPreparedDataStores',
  'releasePreparedDataStores',
  'withBorrowedViewData',
  // A still is drawn beside the screen, whose picture it leaves as it is.
  'drawSmokeStill',
  'drawTissueStill',
  'onLodChanged',
  'onPresentedLayoutChange',
  'onConnectivityVisibleCount',
  'releaseRepresentationGeometry',
  'releaseRetainedGeometry',
  'stopInertia',
  'setFrameInvalidationTracing',
  'debugRendererStatus',
  'setLookSensitivity',
  'setMoveSpeed',
  'setInvertLookX',
  'setInvertLookY',
  'setOrbitInvertRotation',
  'setOrbitKeySpeed',
  'setPlanarPanSpeed',
  'setPlanarZoomToCursor',
  'setPlanarInvertAxes',
  // A view's name is drawn by the app's pane chip text (`setViewTitlePrefixes`).
  'setViewName',
]);

function isFrameReaderMethodName(methodName) {
  return /^(get|has|is|pick)[A-Z]/.test(methodName)
    || /^set\w+(Callback|Handler)$/.test(methodName)
    || FRAME_NEUTRAL_VIEWER_METHODS.has(methodName);
}

/**
 * Public setters that invalidate the frame themselves, and only when they
 * change something drawn.
 *
 * The app re-publishes every view's label on each field activation and filter
 * change (`_pushActiveViewLabelToViewer`, `_refreshInactiveViewLabels`), and
 * almost every one of those pushes carries the label the view already shows.
 * Under the blanket rule each push redrew the whole scene for a settle window,
 * which is a full GPU pass per frame for nothing and, on a renderer that takes
 * seconds per frame, tens of seconds of drawing after a click. A lasso,
 * proximity or KNN preview likewise republishes the highlight on every
 * pointer move, mostly with the cells it already shows.
 *
 * A neighbor graph replaced or released (a data-mapping change, a computed
 * graph taking the stored one's place, the open cells changing) turns the
 * edges off, clears the edge layer and drops the KNN tool's graph, whether
 * or not any of them shows anything: with no edge drawn and no KNN gesture
 * under way, nothing on screen changes.
 *
 * The view controls push the layout and the active view to the viewer on
 * every refresh of the interface (a session loaded, a gene list replaced:
 * a computed `var` column mounted publishes the gene list again), almost
 * always the layout it already shows.
 *
 * The PAGA graph's controls set their plans after every change they hear
 * (each computed result that lands, a view's embedding, the visibility),
 * almost always none after none or the plans the views already draw, and a
 * form's cell marker is set again with the cell it marks.
 *
 * The sidebar publishes the part of the plot it covers on every toggle, at
 * the end of every slide and whenever its box or the canvas changes size
 * (`sidebar-controls.js`), almost always the part already presented: a
 * phone's sheet covers the plot whole, so it covers none of it open or
 * closed. Under the blanket rule each toggle draws the scene twice, each with
 * its settle window, for nothing, and on a renderer that takes seconds a
 * frame the sheet's slide waits behind those frames
 * (28_decisions_rendering_layers.md).
 */
const SELF_INVALIDATING_VIEWER_METHODS = new Set([
  'clearEdgesV2',
  'clearKnnEdges',
  'measureFullDetailFrameCost',
  'onPresentedViewStateChanged',
  // Its end asks for the frame that shows the cloud (`setNoiseSettledHandler`); the cells drawn until then are the same.
  'prepareSmokeNoise',
  'setCellMarker',
  // The ink's settings and colorings draw again only while the look is on.
  'setInkColoring',
  'setInkMix',
  'setInkStrength',
  'setLiveViewLabel',
  'setPagaOverlay',
  // Page elements over the panes as they were drawn.
  'setScaleBars',
  'setShowConnectivity',
  // Published at every change of what a view shows, mostly the same images.
  'setTissueImages',
  'setViewLayout',
  'setViewportLeftOcclusionRatio',
  'updateHighlight',
  'updateSnapshotAttributes'
]);

/**
 * What is done beside the graphics, with them or without: the order the cells
 * of a map are drawn in is made in a worker, and geometry let go of went with
 * the context. A map read while the graphics are away is so shown whole once
 * they are back.
 */
const GRAPHICS_FREE_VIEWER_METHODS = new Set([
  'beginDrawOrder',
  'prepareDrawOrder',
  'releaseRepresentationGeometry',
  'releaseRetainedGeometry',
]);

/**
 * Whether a viewer method can be called while the WebGL context is away: it
 * only reads what the page holds (`get`, `has`, `is`), so the session can be
 * captured then (`app/graphics-reset-session.js`), or needs no graphics.
 * Every other method waits for the context to come back.
 */
function isCallableWithoutGraphics(methodName) {
  return /^(get|has|is)[A-Z]/.test(methodName) || GRAPHICS_FREE_VIEWER_METHODS.has(methodName);
}

const TERMINAL_SAFE_VIEWER_METHODS = new Set([
  'dispose',
  'onGraphicsReset',
  'getGLContext',
  'getAntialiasing',
  'getHPRenderer',
  'getAntialiasingSampleCount',
  'isAntialiasingAvailable',
  'isContextLost',
  'isDisposed',
  'isDisposalSettled',
  'isPaused',
  'isWebGL2',
  'pause',
  'resume',
  'start'
]);

sayUnattributedWebGLErrorWith(text => notices.error(text, { category: 'rendering' }));

/**
 * Release dataset-sized owners held by a stable per-frame render descriptor.
 *
 * The descriptor identity stays stable so the render loop can reuse it without
 * allocation, while terminal viewer disposal keeps no live typed arrays
 * or camera state reachable through the closed-over record.
 *
 * @param {Object} record
 * @returns {Object} the same retired record
 */
export function retireRenderViewRecord(record) {
  if (record === null || typeof record !== 'object') {
    throw new ContractError('render-record',
      'Viewer render-record retirement requires an exact record.'
    );
  }
  record.label = '';
  record.colors = null;
  record.transparency = null;
  record.centroidPositions = null;
  record.centroidColors = null;
  record.centroidTransparencies = null;
  record.centroidCount = 0;
  record.cameraState = null;
  return record;
}

function createLodFilteredVisibilityOwner(
  transparency,
  membership
) {
  if (
    !(transparency instanceof Uint8Array) ||
    transparency.length === 0
  ) {
    throw new ContractError('connectivity-transparency',
      'LOD-filtered connectivity requires one non-empty Uint8 transparency array.'
    );
  }
  return Object.freeze({
    lodMembership: requireLodMembership(membership, {
      pointCount: transparency.length,
      owner: 'Connectivity level of detail',
    }),
    transparency,
  });
}


/**
 * The navigation modes the user chose, per view and per dimension.
 *
 * Every view navigates by its own dimension: a 3D view orbits, a 1D or 2D view
 * pans (see `getDefaultNavigationMode`). A choice is recorded only when it
 * differs from that default, for the dimension the view showed when it was
 * made: a view the user set to free-fly in 3D flies again whenever it shows a
 * 3D representation, and pans whenever it shows a 2D one. Publishing a
 * dimension's own default -- a dataset's opening state, Reset Camera, a
 * session -- is not a choice and releases it. This state changes only on
 * UI/session events and is never read by the render loop.
 */
export function createNavigationModeOwnership() {
  const choices = new Map();

  return Object.freeze({
    record(viewId, dimension, mode) {
      assertNavigationMode(mode);
      getDefaultNavigationMode(dimension);
      const exactViewId = assertViewId(viewId);
      if (!choices.has(exactViewId)) choices.set(exactViewId, new Map());
      choices.get(exactViewId).set(dimension, mode);
    },
    release(viewId, dimension) {
      getDefaultNavigationMode(dimension);
      choices.get(assertViewId(viewId))?.delete(dimension);
    },
    choiceFor(viewId, dimension) {
      getDefaultNavigationMode(dimension);
      return choices.get(assertViewId(viewId))?.get(dimension) ?? null;
    },
    copyView(sourceViewId, targetViewId) {
      const source = choices.get(assertViewId(sourceViewId));
      const target = assertViewId(targetViewId);
      if (source === undefined) {
        choices.delete(target);
      } else {
        choices.set(target, new Map(source));
      }
    },
    deleteView(viewId) {
      choices.delete(assertViewId(viewId));
    },
    clear() {
      choices.clear();
    }
  });
}

export function createViewer({
  canvas,
  labelLayer,
  viewTitleLayer,
  scaleBarLayer = null,
  onViewFocus
}) {
  // The drawing buffer is deliberately single-sampled. `antialias` as a
  // context-creation attribute is fixed for the life of the context, and
  // Cellucid has no path to a second one, which made antialiasing the only
  // render setting that could not take effect until the page was reloaded — and
  // it is the setting whose right answer depends on the dataset. Multisampling
  // is provided instead by `rendering/scene-msaa-target.js`, which the app owns
  // and can switch per frame.
  // Every current rendering path requires WebGL2.
  // The drawing buffer is preserved because frames are drawn only when the
  // scene changes; a reader of the canvas between drawn frames still sees the
  // last one instead of a cleared buffer.
  const gl = canvas.getContext('webgl2', {
    antialias: false,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: true
  });

  if (!gl) {
    throw contextRefusedError('The viewer');
  }
  // A browser whose graphics process was reset or stopped hands back a
  // context already lost (WebKit after a GPU reset: every later context of
  // its GPU process, WebKit bug 328185). Nothing drawn on it can work, and
  // every renderer below would fail on it with a reason of its own (a shader
  // that does not compile): refused here, as the loss it is
  // (`startup-failure.js` says what to do).
  requireLiveContext(gl, 'The viewer');
  // Installed before anything changes the state, and read whole now, while
  // nothing is queued: every renderer sharing this context reads its
  // fixed-function state from here instead of asking the GPU.
  primeGlState(gl);

  // Every target made at the drawing buffer's size (the multisample target,
  // the kept base layers, the density ink's, the trails', the smoke's) asks the
  // context nothing synchronously when made, which is at every change of the
  // canvas's size: its completeness is read once the GPU has run the frame
  // that made it (`deferFramebufferCheck`). One found incomplete then lost
  // what was drawn into it, and the frame is drawn again without it. Every
  // deferred check is read only while no frame is on the GPU, at the start of
  // a frame (`readDeferredWebGLErrorChecks`) or between frames, so the read
  // waits for nothing (gl-errors.js).
  setFrameOwner(gl, {
    frameOnGpu() {
      const madeIn = frameBeingDrawnStartedAt;
      return () => {
        // The making frame's own fence (`fenceDrawnFrame`); none left: passed,
        // or the frame drew nothing to wait for.
        const drawn = drawnFrameFences.find(frame => frame.startedAt === madeIn);
        return drawn === undefined || fenceHasPassed(gl, drawn.fence);
      };
    },
    idle() {
      // Fences pass in order: the newest frame's passed, every frame has run.
      const newest = drawnFrameFences.at(-1);
      return newest === undefined || webglContextLost || fenceHasPassed(gl, newest.fence);
    },
    redraw() {
      if (!disposed && !webglContextLost) invalidateFrame();
    },
  });
  const makeSceneMsaaTarget = () => createSceneMsaaTarget(gl);
  // While only what lies over the cells moves (the highlights' pulse, the
  // flow, projectiles), each pane's base layer is kept and only the layers
  // over it are drawn again (base-layer-cache.js). The drawing buffer's depth
  // bits are read when the cache is made, while it is the bound framebuffer.
  const makeBaseLayerCache = () => createBaseLayerCache(gl, { depthBits: gl.getParameter(gl.DEPTH_BITS) });
  // Starts off, with nothing allocated. `render-controls.js` is the one owner of
  // the preference and publishes it before `start()` draws the first frame, so
  // there is no value to duplicate here and no frame drawn with the wrong one.
  let sceneMsaaTarget = makeSceneMsaaTarget();
  let baseLayerCache = makeBaseLayerCache();
  let baseLayerCaching = true;
  // Per pane: what its base was last drawn for, whether it was kept, and
  // whether it was another than in the frame before.
  const keptBaseRecords = new Map();
  let keptBasesDrawn = 0;
  let keptBasesReused = 0;
  // Multisampled frames keep no base: a pulse frame draws again only the
  // samples the rings cover (pulse-sample-mask.js). Per pane: what its
  // samples in the scene target were last drawn for.
  let pulseSampleMask = createPulseSampleMask(gl);
  // What the canvas shows while the automatic choice is tried (`tryChoice`).
  let heldPicture = createHeldPicture(gl);
  pulseSampleMask.prepare();
  const maskedPaneRecords = new Map();
  let pulsePanesMasked = 0;
  // A pinned pulse phase, in seconds, or null to follow the clock
  // (`setHighlightAnimationTime`).
  let pinnedHighlightTime = null;
  // Whether a highlight tints the other cells (`setHighlightTint`). Starts
  // off: the Highlighting panel (`highlight-controls.js`) is the one owner
  // of the setting and publishes it when it starts, before any highlight.
  let highlightTintOn = false;

  console.log('[Viewer] Using WebGL2');

  // ResizeObserver-based canvas sizing to avoid per-frame layout reads
  // A canvas that changes size needs a frame at its new size.
  const canvasResizeObserver = createCanvasResizeObserver(canvas, () => ensureFrameScheduled());

  const mat4 = glMatrix.mat4;
  const vec3 = glMatrix.vec3;
  const vec4 = glMatrix.vec4;

  // === HIGH-PERFORMANCE RENDERER FOR SCATTER POINTS ===
  // Every GPU owner below is made by a function of its own: once here, and
  // again on a context the browser restores after losing it
  // (`restoreLostGraphics`).
  // The draw orders of the maps shown are of the cells, not of the GPU: they
  // outlive the renderer that draws in them.
  const mapOrders = new MapOrders();
  function createHpRendererOwner() {
    const renderer = new HighPerfRenderer(gl, {
      mapOrders,
      USE_LOD: false,
      USE_FRUSTUM_CULLING: false
    });
    // A tree built off the main thread has landed: draw, so its view adopts it.
    // While the choice is tried, the picture stays: a tree changes no other.
    renderer.onAsyncTreeReady = () => tryChoice(invalidateFrame);
    return renderer;
  }
  let hpRenderer = createHpRendererOwner();
  // Whether drawing every cell is too slow for interaction here, measured
  // once per opening, and whether the levels of detail and culling turned on
  // for it are worth the cells they leave out (`full-detail-frame-cost.js`);
  // the render controls turn them on, and off again, by what it reports
  // (`onFullDetailFrameCost`).
  const fullDetailFrameCostListeners = createListenerSet('the full-detail frame cost');
  // Each opening's measurement (`measureFrameCostAfresh`) is numbered, and
  // every report and every change of level of detail or culling names the
  // opening it belongs to (`onPerformanceSettingsChanged`): a caller that sets
  // them itself makes the opening's choice, and the render controls leave the
  // rest of that opening's reports alone.
  let fullDetailOpening = 0;
  const performanceSettingsListeners = createListenerSet('the performance settings');
  const reportPerformanceSettings = () => {
    performanceSettingsListeners.notify(Object.freeze({ opening: fullDetailOpening }));
  };
  const reportFullDetailFrameCost = event => {
    fullDetailFrameCostListeners.notify(Object.freeze({ ...event, opening: fullDetailOpening }));
  };
  const fullDetailFrameCost = createFullDetailFrameCost({
    gl,
    requestFrame: () => askFrameCostFrame(),
    basisOf: () => frameCostBasis(),
    onTooSlow: (answer, cullable) => {
      // Levels of detail turned on while the last sample was in flight: the
      // frames are no longer of every cell, and the choice is made.
      if (hpRenderer.useAdaptiveLOD) return;
      const drawnSize = canvasResizeObserver.getSize();
      const pictureStands = nextFrameCause(drawnSize) === null;
      tryChoice(() => reportFullDetailFrameCost({
        kind: 'too-slow',
        // The time of the cheapest frame of every cell, as bounds
        // (`full-detail-frame-cost.js`).
        frame: answer.frame,
        budgetMilliseconds: INTERACTIVE_FRAME_BUDGET_MS,
        // Whether culling could leave out a cell of the frames measured
        // (`presentedDrawsFewer`): only then is it worth trying alone.
        cullable,
      }));
      // Tried: every cell stays on the canvas until the answer says which it
      // is, unless something else is about to change the picture.
      if (pictureStands && fullDetailFrameCost.phase() === 'verify') heldPicture.keep(drawnSize.width, drawnSize.height);
    },
    onVerified: known => {
      reportFullDetailFrameCost(frameCostReport('verified', known));
      // The choice stays on: its frames are what is seen from here.
      if (heldPicture.isHeld()) invalidateFrame();
    },
    // The frames of every cell were slow for another reason than their
    // cells: measured again, the choice off.
    onRefuted: () => measureFrameCostAfresh(),
    onKnown: known => reportFullDetailFrameCost(frameCostReport('known', known)),
  });
  /** The frame the measurement asked for and the page was not idle for yet; null when none. */
  let frameCostAsk = null;
  /**
   * Draw the measurement's next frame once the page is idle (Safari says it
   * of no page: in its next task): nobody asked for that frame, so a click,
   * a drag and what an opening still does come before it. A frame drawn for
   * them meanwhile is sampled in its place, and the one asked for is not drawn.
   */
  function askFrameCostFrame() {
    if (frameCostAsk !== null || disposed || webglContextLost) return;
    const draw = () => {
      frameCostAsk = null;
      if (disposed || webglContextLost || !fullDetailFrameCost.isArmed() || fullDetailFrameCost.isSampling()) return;
      tryChoice(invalidateFrame);
    };
    frameCostAsk = typeof requestIdleCallback === 'function' ? requestIdleCallback(draw) : setTimeout(draw, 0);
  }
  function dropFrameCostAsk() {
    if (frameCostAsk === null) return;
    if (typeof cancelIdleCallback === 'function') cancelIdleCallback(frameCostAsk);
    else clearTimeout(frameCostAsk);
    frameCostAsk = null;
  }
  // Whether what asks for a frame now is the automatic choice being tried
  // (the render controls turning it on, a tree landing, the next frame of the
  // measurement), not a change of the scene.
  let tryingChoice = false;
  function tryChoice(step) {
    const outer = tryingChoice;
    tryingChoice = true;
    try {
      step();
    } finally {
      tryingChoice = outer;
    }
  }
  /**
   * The scene changed, or the choice is made: the picture kept while it was
   * tried is let go, and every pane is drawn again (the canvas holds the
   * picture, not what the panes last drew there).
   */
  function letHeldPictureGo() {
    if (!heldPicture.isHeld()) return;
    heldPicture.release();
    retainedLayoutKey = '';
    paneDrawRecords.clear();
  }
  /** What is known of the choice (`KnownFrameCost`), as a report of `kind`. */
  function frameCostReport(kind, { verdict, answer, full, cullable, hopeless, tried }) {
    return { kind, verdict, frame: answer.frame, fullFrame: full.frame, cullable, hopeless, tried, budgetMilliseconds: INTERACTIVE_FRAME_BUDGET_MS };
  }
  // Terminal cleanup is an internal lifecycle capability, not a replaceable
  // facade extension point. Capture the exact implementation before callers
  // can legitimately customize other preterminal renderer methods.
  let handleHpRendererContextLost =
    hpRenderer.handleContextLost.bind(hpRenderer);
  let disposeHpRenderer =
    hpRenderer.dispose.bind(hpRenderer);
  console.log('[Viewer] HighPerfRenderer initialized');

  // === ORBIT ANCHOR RENDERER ===
  // Per-view compass visualization with proper elevation indicator and cardinal markers
  let orbitAnchorRenderer = new OrbitAnchorRenderer(gl, canvas);
  console.log('[Viewer] OrbitAnchorRenderer initialized');

  // === SMOKE RENDERER ===
  function createSmokeOwner() {
    const renderer = new SmokeRenderer(gl, createProgram);
    // Noise textures generate on their own schedule: the frame that shows
    // them is asked for when they land, not by drawing every frame until then.
    renderer.setNoiseSettledHandler(() => {
      if (disposed || webglContextLost) return;
      invalidateFrame();
      publishSmokeChange();
    });
    return renderer;
  }
  let smokeRenderer = createSmokeOwner();
  // What the smoke controls set, given again to a smoke renderer made on a
  // restored context.
  const smokeSettings = { params: {}, resolutionScale: null, noiseResolution: null };
  /** While smoke is shown, tell the readers of what a view shows (the figure's preview) that its cloud changed. */
  function publishSmokeChange() {
    if (renderMode === 'smoke') publishPresentedViewStateChange('style', LIVE_VIEW_ID);
  }
  console.log('[Viewer] SmokeRenderer initialized');

  // The uniforms of the studio backdrop's programs, each `u_<name>` in the shader.
  const STUDIO_UNIFORMS = [
    'invMvpMatrix', 'eye', 'pixelRatio', 'surfaceColor', 'glowColor', 'glowCenterX', 'inkColor',
    'lineMinorAlpha', 'lineMajorAlpha', 'dotMinorAlpha', 'dotMajorAlpha', 'opacity',
    'floorWeight', 'floorY', 'stageCenter',
    'backdropWeight', 'backNormal', 'backOffset', 'backU', 'backV',
    'poolCenter', 'poolInverse', 'poolStrength',
  ];
  // The grid and centroid programs and the studio backdrop's, one per set of
  // surfaces it shows (`STUDIO_FS_SOURCES`) with its uniforms' locations,
  // compiled and linked in one batch (`createProgramBatch`): one wait for all.
  function compileViewerPrograms() {
    const shown = Object.keys(STUDIO_FS_SOURCES);
    const [grid, centroid, ...studio] = createProgramBatch(gl, [
      { label: 'grid', vs: GRID_VS_SOURCE, fs: GRID_FS_SOURCE },
      { label: 'centroid', vs: CENTROID_VS, fs: CENTROID_FS },
      ...shown.map(surfaces => ({ label: `studio backdrop (${surfaces})`, vs: STUDIO_VS_SOURCE, fs: STUDIO_FS_SOURCES[surfaces] })),
    ]);
    return {
      grid,
      centroid,
      studio: Object.fromEntries(studio.map((program, index) => [shown[index], {
        program,
        locations: Object.fromEntries(STUDIO_UNIFORMS.map(name => [name, gl.getUniformLocation(program, `u_${name}`)])),
      }])),
    };
  }
  const initialPrograms = compileViewerPrograms();

  const gridPlanes = createGridPlanes({
    gl,
    program: initialPrograms.grid,
    isContextLost: () => webglContextLost,
  });

  // === STUDIO BACKDROP ===
  // One full-pane triangle in its own vertex array, so the draw neither reads
  // nor disturbs the attribute state another pass left on the default one.
  let studioPrograms = initialPrograms.studio;
  let studioVao = null;
  let studioCornerBuffer = null;
  function createStudioQuad() {
    studioVao = gl.createVertexArray();
    studioCornerBuffer = gl.createBuffer();
    if (!studioVao || !studioCornerBuffer) {
      if (studioVao) gl.deleteVertexArray(studioVao);
      if (studioCornerBuffer) gl.deleteBuffer(studioCornerBuffer);
      studioVao = null;
      studioCornerBuffer = null;
      throw Object.assign(new Error('Viewer could not allocate the studio backdrop quad.'), { code: 'studio-backdrop-quad' });
    }
    gl.bindVertexArray(studioVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, studioCornerBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }
  createStudioQuad();

  // === BACKDROP LOOKS ===
  // Baked procedural backgrounds; see rendering/backdrops/. Bakes run in idle
  // slices outside the frame and wake the viewer once when they land.
  function createBackdropLooksOwner() {
    return createBackdropLookRenderer(gl, {
      invalidate: () => invalidateFrame(),
      requestFrame: () => ensureFrameScheduled(),
      prefersReducedMotion: () => prefersReducedMotion(),
      // A context lost meanwhile is what stopped it: the restored one bakes the look again.
      onBakeFailed: error => { if (!gl.isContextLost()) backdropLookFailureHandler?.(error); },
      readViewSource: (viewId) => {
        const record = viewPositionsCache.get(viewId);
        if (!(record?.positions instanceof Float32Array)) return null;
        let colors = null;
        let visibility = null;
        let generation = 0;
        try { colors = getExactViewColors(viewId); } catch { colors = null; }
        try { visibility = getExactViewTransparency(viewId); } catch { visibility = null; }
        try { generation = getViewDataGeneration(viewId); } catch { generation = 0; }
        return { positions: record.positions, dimension: record.dimension, colors, visibility, generation };
      },
    });
  }
  // Told why the background look shown cannot be drawn; the panes keep its plain surface.
  let backdropLookFailureHandler = null;
  let backdropLooks = createBackdropLooksOwner();

  // Point sprite: the largest sprite every pass draws, 160 CSS pixels at the
  // canvas's pixel ratio within this GPU's largest point
  // (rendering/point-sprite.js). The GPU's largest point is read once per
  // context, here and on a restored context, so the cap each presented layout
  // sets (`getPresentedLayout`) asks the GPU nothing in a frame.
  let gpuPointSizeLimit = gpuPointSizeMax(gl);
  let pointSizePixelRatio = 1;
  let pointSizeMax = pointSpriteCap(gpuPointSizeLimit, pointSizePixelRatio);

  /**
   * The grid, studio and centroid programs made again on a restored
   * context, the studio quad, the centroid buffers and the grid planes.
   */
  function rebuildViewerGlResources() {
    const programs = compileViewerPrograms();
    studioPrograms = programs.studio;
    gpuPointSizeLimit = gpuPointSizeMax(gl);
    pointSizeMax = pointSpriteCap(gpuPointSizeLimit, pointSizePixelRatio);
    createStudioQuad();
    centroidPoints.restore(programs.centroid);
    gridPlanes.restore(programs.grid);
  }

  // Highlight toolset (renderer + interactive tools)
  let highlightTools = null;
  let currentShaderQuality = DEFAULT_SHADER_QUALITY;
  // The look the density ink was entered from: drawn again when the GPU
  // refuses the ink's targets at a frame's size (`leaveRefusedInk`).
  let qualityBeforeInk = DEFAULT_SHADER_QUALITY;
  let refusedInkLeaving = false;
  // The density ink's strength and mix, and what colours each view's cells
  // as it needs it (`rendering/ink/ink-coloring.js`), kept here so a
  // renderer made again on a restored context draws them as before.
  let inkStrength = DEFAULT_INK_STRENGTH;
  let inkMix = DEFAULT_INK_MIX;
  /** @type {Map<string, Readonly<import('./ink/ink-coloring.js').InkColoring>>} */
  const inkColorings = new Map();

  // === OVERLAYS (opt-in render passes, e.g. vector field particles) ===
  let overlayManager = null;
  let vectorFieldOverlay = null;

  function ensureOverlayManager() {
    if (overlayManager) return overlayManager;
    overlayManager = new OverlayManager(gl);
    return overlayManager;
  }

  function reportHighlightRenderFailure(value, viewId) {
    const exactError = value instanceof Error
      ? value
      : Object.assign(new Error('Highlight rendering failed with a non-Error value.'), { code: 'highlight-render-failed' });
    if (highlightRenderFailureHandler === null) {
      // Highlight publication is fenced by its exact semantic generation. A
      // diagnostic here is therefore report-once without terminating the RAF
      // loop or preventing the remaining panes/passes from rendering.
      try {
        console.error(
          `[Viewer] Highlight rendering failed for view "${viewId}".`,
          exactError
        );
      } catch {
        // Diagnostics are observational and must not become a render failure.
      }
      return;
    }
    try {
      highlightRenderFailureHandler(exactError, viewId);
    } catch (observerError) {
      queueMicrotask(() => {
        throw observerError;
      });
    }
  }

  function reportVelocityRenderFailure(value) {
    const exactError = value instanceof Error
      ? value
      : Object.assign(new Error('Velocity rendering failed with a non-Error value.'), { code: 'velocity-render-failed' });
    if (velocityRenderFailureHandler === null) {
      queueMicrotask(() => {
        throw exactError;
      });
      return;
    }
    try {
      velocityRenderFailureHandler(exactError);
    } catch (observerError) {
      queueMicrotask(() => {
        throw observerError;
      });
    }
  }

  function settleVelocityRenderFailure(value) {
    const renderError = value instanceof Error
      ? value
      : Object.assign(new Error('Velocity rendering failed with a non-Error value.'), { code: 'velocity-render-failed' });
    let reportedError = renderError;
    try {
      // Turned off as every change to it is, so each view it stops drawing in says so; inside a frame, as a level of
      // detail does, without restarting the camera's burst.
      changeVectorFieldOverlay(() => vectorFieldOverlay?.setEnabled?.(false), { resetFrameBaseline: false });
    } catch (cleanupError) {
      reportedError = new AggregateError(
        [renderError, cleanupError],
        'Velocity rendering failed and shutdown was incomplete.'
      );
    }
    reportVelocityRenderFailure(reportedError);
  }

  function prepareVelocityFrame(viewIds) {
    if (!vectorFieldOverlay?.enabled) return;
    try {
      vectorFieldOverlay.prepareFrame(viewIds);
    } catch (error) {
      settleVelocityRenderFailure(error);
    }
  }

  function ensureVectorFieldOverlay() {
    if (vectorFieldOverlay) return vectorFieldOverlay;
    overlayManager?.retryRetirement(VELOCITY_OVERLAY_ID);
    const candidate = new VelocityOverlay(gl);
    candidate.setFailureHandler(settleVelocityRenderFailure);
    candidate.setPositionRetention(positions => hpRenderer.holdsGeometryFor(positions));
    try {
      candidate.init();
      ensureOverlayManager().register(candidate);
    } catch (error) {
      try {
        candidate.dispose();
      } catch (cleanupError) {
        throw new AggregateError(
          [error, cleanupError],
          'Velocity overlay initialization and cleanup both failed.'
        );
      }
      throw error;
    }
    vectorFieldOverlay = candidate;
    return candidate;
  }

  /** What the vector field overlay draws in each view it draws in (`VelocityOverlay.drawnIn`). */
  function vectorFieldDrawnByView() {
    const drawn = new Map();
    if (vectorFieldOverlay === null) return drawn;
    for (const [viewId, layoutKey] of viewLayoutKeys) {
      const field = vectorFieldOverlay.drawnIn(layoutKey);
      if (field !== null) drawn.set(viewId, field);
    }
    return drawn;
  }

  /**
   * Make a change to the connectivity edges. While a pane draws them, before
   * the change or after it, each pane that holds the graph says so (an
   * `overlay` change), as the vector field's panes do, so the figure preview
   * draws its edges again. `change` returns false when it changed nothing.
   */
  function changeConnectivityEdges(change) {
    const drawn = () => showConnectivity && useInstancedEdges && edgeLayer.hasGraph();
    const before = drawn();
    if (change() === false || !(before || drawn())) return;
    for (const viewId of viewLayoutKeys.keys()) {
      if (edgeLayer.hasView(viewId)) publishPresentedViewStateChange('overlay', viewId);
    }
  }

  /**
   * Make a change to the vector field overlay. Each view whose drawn field
   * it changed says so (an `overlay` change), so what shows the view's
   * picture without a frame of its own (the figure preview) draws it again;
   * a change that draws the same says nothing. A failed draw turns it off
   * here too (`settleVelocityRenderFailure`), with `resetFrameBaseline`
   * false: it is no camera change.
   */
  function changeVectorFieldOverlay(change, { resetFrameBaseline = true } = {}) {
    const before = vectorFieldDrawnByView();
    change();
    const after = vectorFieldDrawnByView();
    for (const viewId of new Set([...before.keys(), ...after.keys()])) {
      if (before.get(viewId) !== after.get(viewId) && viewExists(viewId)) {
        publishPresentedViewStateChange('overlay', viewId, resetFrameBaseline);
      }
    }
  }

  // === THE CELL MARKER AND THE CELL PICK ===
  // The cells the page marks, by who marks them (`setCellMarker`): open
  // positions, each drawn as one ring in every view that places it
  // (`overlays/cell-marker/`). The marker overlay is made with the first mark
  // and kept; on a lost context it goes with the overlay manager and is made
  // again on the restored one from these marks.
  const cellMarkers = new Map();
  let cellMarkerOverlay = null;

  /**
   * The marker's ink: black or white, whichever contrasts more with the
   * background (the rule of the highlight ring, `highlightRingColorFor`),
   * and its halo in the other.
   */
  function cellMarkerInk() {
    const ink = highlightRingColorFor(bgColor).map(channel => Math.round(channel * 255));
    return { ink, halo: ink.map(channel => 255 - channel) };
  }

  function reportCellMarkerFailure(error) {
    try {
      console.error('[Viewer] The cell marker could not be drawn; it is off until a cell is marked again.', error);
    } catch {
      // Diagnostics are observational.
    }
  }

  function ensureCellMarkerOverlay() {
    if (cellMarkerOverlay !== null) return cellMarkerOverlay;
    overlayManager?.retryRetirement(CELL_MARKER_OVERLAY_ID);
    const candidate = new CellMarkerOverlay(gl, { onFailure: reportCellMarkerFailure });
    const { ink, halo } = cellMarkerInk();
    candidate.setInk(ink, halo);
    ensureOverlayManager().register(candidate);
    cellMarkerOverlay = candidate;
    return candidate;
  }

  /** Show the marks on the overlay (none: it is off). Drawn with the next frame. */
  function publishCellMarkers() {
    if (webglContextLost) return;
    const cells = [...new Set(cellMarkers.values())];
    if (cells.length === 0 && cellMarkerOverlay === null) return;
    ensureCellMarkerOverlay().setCells(cells);
    invalidateFrame();
  }

  // === THE PAGA GRAPH ===
  // The plan of each view that draws the graph, by view id
  // (`overlays/paga/paga-plan.js`), as the page set them
  // (`setPagaOverlay`). The overlay is made with the first plans and kept;
  // on a lost context it goes with the overlay manager and is made again on
  // the restored one from these plans. Another dataset drops them, and a
  // kept view that goes takes its own.
  const pagaPlans = new Map();
  let pagaOverlay = null;
  // Who hears that the graph could not be drawn (`setPagaOverlayFailureHandler`):
  // the page's controls, which turn their switch off and say why.
  let pagaOverlayFailureHandler = null;

  function reportPagaOverlayFailure(value) {
    const exactError = value instanceof Error
      ? value
      : Object.assign(new Error('The PAGA graph failed with a non-Error value.'), { code: 'paga-render-failed' });
    if (pagaOverlayFailureHandler === null) {
      queueMicrotask(() => {
        throw exactError;
      });
      return;
    }
    try {
      pagaOverlayFailureHandler(exactError);
    } catch (observerError) {
      queueMicrotask(() => {
        throw observerError;
      });
    }
  }

  function ensurePagaOverlay() {
    if (pagaOverlay !== null) return pagaOverlay;
    overlayManager?.retryRetirement(PAGA_OVERLAY_ID);
    const candidate = new PagaOverlay(gl, { onFailure: reportPagaOverlayFailure });
    candidate.setInk(pagaInk(bgColor));
    ensureOverlayManager().register(candidate);
    pagaOverlay = candidate;
    return candidate;
  }

  /** Show the plans on the overlay (none: it is off). Drawn with the next frame. */
  function publishPagaPlans() {
    if (webglContextLost) return;
    if (pagaPlans.size === 0 && pagaOverlay === null) return;
    ensurePagaOverlay().setPlans(pagaPlans);
    invalidateFrame();
  }

  /** A kept view that goes takes its plan. */
  function forgetPagaPlan(viewId) {
    if (!pagaPlans.delete(viewId)) return;
    publishPagaPlans();
  }

  // One pick armed at a time (`cell-pick-gesture.js`): the canvas shows it
  // with a crosshair (the `picking-cell` class wins over the cursor the
  // camera and the selection tools set).
  const cellPick = createCellPickGesture({
    onArmedChange: armed => {
      if (armed) canvas.classList.add('picking-cell');
      else canvas.classList.remove('picking-cell');
    },
  });

  // Strokes armed by the page (`stroke-gesture.js`), the pick's sibling: one
  // plot gesture is armed at a time, so arming either ends the other. The
  // canvas shows them with a crosshair (`drawing-strokes`), and each stroke
  // reads the pane under its press as the lasso does (`capturePaneAt`).
  const strokes = createStrokeGesture({
    capturePane: (clientX, clientY) => (
      highlightTools === null || getViewportInfoAtScreen(clientX, clientY) === -1
        ? null
        : highlightTools.capturePaneAt(clientX, clientY, 'Stroke')
    ),
    paneStatus: capture => highlightTools?.paneCaptureStatus(capture) ?? 'stale',
    canvasPoint: (clientX, clientY) => {
      const rect = canvas.getBoundingClientRect();
      return { x: clientX - rect.left, y: clientY - rect.top };
    },
    paint: paths => { highlightTools?.paintOverlayPaths(paths); },
    onArmedChange: armed => {
      if (armed) canvas.classList.add('drawing-strokes');
      else canvas.classList.remove('drawing-strokes');
    },
  });

  /**
   * Under a pointer lock the pointer does not move: a click picks where the
   * crosshair is, at the centre of the focused pane as it is drawn (its
   * projection's centre, past the sidebar's share).
   */
  function lockedPickPoint() {
    const layout = getPresentedLayout();
    const pane = layout?.panes.find(candidate => candidate.viewId === shownFocusId()) ?? null;
    if (pane === null) return null;
    const rect = canvas.getBoundingClientRect();
    return {
      x: rect.left + pane.cssLeft + ((pane.projectionCenterNdcX + 1) / 2) * pane.cssWidth,
      y: rect.top + pane.cssTop + pane.cssHeight / 2,
    };
  }

  /** A click of the armed pick at (x, y): the cell drawn there, or a miss. */
  function takeCellPickAt(x, y) {
    cellPick.take(webglContextLost ? null : pickCellRecordAtScreen(x, y));
  }

  /**
   * The person switched select mode or a selection tool: another use of the
   * plot, which ends an armed pick or armed strokes. `change` sets it; a
   * call that changes nothing (the same tool chosen again) leaves them armed.
   */
  function changeSelectionTool(change) {
    const toolState = () => {
      const mode = highlightTools.getSelectMode();
      return `${mode.enabled}:${highlightTools.getLassoEnabled()}:${highlightTools.getProximityEnabled()}:${highlightTools.getKnnEnabled()}`;
    };
    const before = toolState();
    change();
    if (toolState() !== before) {
      cellPick.end('tool');
      strokes.end('tool');
    }
  }

  // === CENTROID POINTS ===
  const centroidPoints = createCentroidPoints({
    gl,
    program: initialPrograms.centroid,
    invalidateFrame,
    isDisposed: () => disposed,
    isContextLost: () => webglContextLost,
    reportCommittedRetirementFailures,
  });

  // === CONNECTIVITY EDGES ===
  // The graph, each pane's shown edges and their GPU records
  // (connectivity-edge-layer.js). The layer reads a pane's positions from the
  // renderer at draw time, so a representation switch needs no call here.
  function createEdgeLayerOwner() {
    return createConnectivityEdgeLayer({
      gl,
      getViewGeometry: viewId => getCertifiedEdgeGeometry(viewId),
      retainsPositions: positions => hpRenderer.holdsGeometryFor(positions),
      onVisibleCount: (viewId, stats) => {
        edgeVisibleCountListeners.notify(viewId, stats);
      },
    });
  }
  let edgeLayer = createEdgeLayerOwner();
  const edgeVisibleCountListeners = createListenerSet('the visible edge count');
  let useInstancedEdges = false; // Whether published edges are drawn
  // Scratch for the per-draw model-view product the edge shader reads.
  const edgeModelViewMatrix = mat4.create();
  const edgeFrame = {
    mvpMatrix: null,
    modelViewMatrix: edgeModelViewMatrix,
    widthPx: 0,
    heightPx: 0,
    lineWidth: 1,
    pixelRatio: 1,
    lineColor: new Float32Array(3),
    lineAlpha: 1,
    fogDensity: 0,
    fogNear: 0,
    fogFar: 0,
  };


  // === GL State ===
  // What the viewer sets on the context itself rather than per pass. A
  // context the browser restores has every value back at its initial one,
  // so this is set again there (`restoreLostGraphics`), the clear color
  // included: left unset, a restored page clears every frame to transparent
  // black under a black, white or grid background. The clear color is the
  // background's (`setBackground`); until one is set, the context's own
  // initial transparent black.
  let backgroundClearColor = [0, 0, 0, 0];
  function applyViewerGlState() {
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    configureStraightAlphaBlending(gl);
    gl.clearColor(
      backgroundClearColor[0],
      backgroundClearColor[1],
      backgroundClearColor[2],
      backgroundClearColor[3]
    );
  }
  applyViewerGlState();
  function setBackgroundClearColor(red, green, blue) {
    backgroundClearColor = [red, green, blue, 1];
    gl.clearColor(red, green, blue, 1);
    // Every pane draws a new background by itself; what no pane covers (around the open sidebar) is cleared to it
    // with the whole canvas, which the grid does only for a layout it has not drawn.
    retainedLayoutKey = '';
  }
  // The backdrop look shown and whether it moves by itself: the look's owner
  // is made again on a restored context, and takes both from here.
  let backdropLookId = null;
  let backdropAmbientMotion = false;

  // === Scene Variables ===
  let pointCount = 0;
  // The renderer's stores while the live view shows no layout: no point,
  // laid out as the scene with no dataset has always been (3 components).
  const NO_LAYOUT_POSITIONS = new Float32Array(0);
  const NO_LAYOUT_BYTES = new Uint8Array(0);
  const NO_LAYOUT_STORE_DIMENSION = 3;
  // What the live cells were last published with while the renderer may not
  // hold them (`liveShowsLayout`): their priority and their highlight, given
  // to the renderer again with the first layout of these cells.
  let liveCellPriority = DEFAULT_CELL_PRIORITY;
  let liveHighlight = null;
  /**
   * Whether the live view shows a layout. Without one (no dataset, or cells
   * whose data mapping enables no embedding) the renderer, its spatial
   * trees, its levels of detail and its GPU stores hold no point: the cells'
   * colors, visibility, priority and highlight are kept here and published
   * to the renderer with their first layout (`updatePositions`).
   */
  function liveShowsLayout() {
    return (viewLayoutKeys.get(LIVE_VIEW_ID) ?? null) !== null;
  }
  /** Nothing to draw: no cells, or cells with no layout. */
  function drawsNoCells() {
    return pointCount === 0 || !liveShowsLayout();
  }

  /**
   * Hand a view's ink coloring to the renderer: the live cells', or a kept
   * view's (`setSnapshotInkColoring`).
   */
  function publishInkColoring(viewId, coloring) {
    if (viewId === LIVE_VIEW_ID) hpRenderer.setInkColoring(coloring);
    else hpRenderer.setSnapshotInkColoring(viewId, coloring);
  }

  let defaultShowCentroidPoints = false;
  let defaultShowCentroidLabels = false;
  const viewCentroidFlags = new Map();

  // Small-multiples / snapshot views
  const LIVE_VIEW_ID = 'live';
  // The views drawn this frame, rewritten in place (hpRenderer.setPresentedViews).
  const _presentedViewIdsScratch = [];
  let snapshotViews = [];
  const snapshotViewsById = new Map();
  const certifiedCameraStateOwners = new WeakSet();
  const pendingSnapshotCleanupIds = new Set();
  let nextSnapshotId = 1;
  let viewLayoutMode = 'grid';
  let focusedViewId = LIVE_VIEW_ID;
  let focusBeforeLive = LIVE_VIEW_ID; // The view the focus last came to the live view from
  let liveViewLabel = 'View 1';
  // The name a person or an agent gave the live view (`view.rename`), or
  // null; a kept view's is its record's `name`. Only kept here: the app
  // shows it (`app/actions/targets/views.js`).
  let liveViewName = null;
  let liveViewHidden = false; // Whether to hide live view from grid
  let viewFocusHandler = typeof onViewFocus === 'function' ? onViewFocus : null;
  let navigationModeChangeHandler = null;
  let highlightRenderFailureHandler = null;
  let smokeRenderFailureHandler = null;
  // Told `(error, quality)` once the density ink's targets at the frame's
  // size are refused and the look before the ink, `quality`, is drawn again.
  let inkRenderFailureHandler = null;
  // Told whenever the live view's positions or colors are republished: a
  // built smoke volume is a function of both, so its owner must rebuild it.
  let smokeSourceChangeHandler = null;
  function publishSmokeSourceChange() {
    // With no layout the live cells have no position to build a volume
    // from; their first layout tells the owner (`publishFirstLiveLayout`).
    if (smokeSourceChangeHandler === null || (pointCount > 0 && !liveShowsLayout())) return;
    try {
      smokeSourceChangeHandler();
    } catch (observerError) {
      queueMicrotask(() => {
        throw observerError;
      });
    }
  }
  let velocityRenderFailureHandler = null;

  function assertKnownViewId(viewId) {
    const exactViewId = assertViewId(viewId);
    if (
      exactViewId !== LIVE_VIEW_ID &&
      !snapshotViewsById.has(exactViewId)
    ) {
      throw Object.assign(new RangeError(`Unknown renderer view "${exactViewId}".`), { code: 'view-unknown' });
    }
    return exactViewId;
  }

  function certifyCameraStateOwner(cameraState, boundary) {
    if (
      cameraState === null ||
      (typeof cameraState !== 'object' &&
        typeof cameraState !== 'function')
    ) {
      return assertCameraState(cameraState, boundary);
    }
    if (!certifiedCameraStateOwners.has(cameraState)) {
      assertCameraState(cameraState, boundary);
      certifiedCameraStateOwners.add(cameraState);
    }
    return cameraState;
  }

  // Every view owns a camera state, navigation mode included. The focused
  // view is drawn from the global camera scalars; with linked cameras, so is
  // every other view that shows the same representation (layout) as the
  // focused one. Views of another representation keep their own cameras even
  // while linked: one camera cannot serve a 3D view and a 2D view, or two
  // embeddings with different geometry. `cameraFollowers` is that set, kept
  // current on every focus, link, layout and inventory change, so the render
  // loop reads one Set per pane.
  let camerasLocked = true;           // "Link cameras": link views of one representation
  let liveCameraState = null;         // The live view's stored camera
  let cameraFollowers = new Set([LIVE_VIEW_ID]);

  // Cached view matrices for unlocked camera mode (avoids per-frame recalculation)
  const cachedViewMatrices = new Map();  // viewId -> { viewMatrix: Float32Array, radius: number, dirty: boolean }
  // Presented layout (see getPresentedLayout): the resolved panes, the
  // inputs they were resolved from, and one projection matrix per pane.
  let presentedLayout = null;
  const presentedLayoutKey = {
    width: 0,
    height: 0,
    cssWidth: 0,
    cssHeight: 0,
    leftOcclusionRatio: 0,
    mode: null,
    focusedViewId: null,
    liveViewHidden: false,
    snapshotIds: []
  };
  const presentedPaneProjections = [];
  const presentedLayoutListeners = createListenerSet('the presented layout');

	  // Per-view dimension tracking for multi-dimensional support
	  const viewDimensionLevels = new Map([
	    [LIVE_VIEW_ID, INITIAL_DIMENSION_LEVEL]
	  ]);  // viewId -> exact published dimension level
	  // viewId -> layout key of the embedding the view's positions belong to
	  // (null while the live view shows no layout: `liveShowsLayout`). The layout, not the dimension,
	  // is the identity of a view's geometry: per-view LOD, picking and vector
	  // state is invalidated whenever it changes.
	  const viewLayoutKeys = new Map([
	    [LIVE_VIEW_ID, null]
	  ]);
	  // viewId -> { positions, dimension }: each view's published positions and
	  // their components per point (data/position-layout.js).
	  const viewPositionsCache = new Map();
	  // The position records a view's layout key was bound to (`bindViewLayout`).
	  // A record is made by each publication, so one still in here is positions
	  // a layout already owns: a view changes layout only with positions
	  // published since (`setViewEmbedding`).
	  const layoutBoundPositions = new WeakSet();
	  // Per-view render params (avoid per-frame allocations in multiview render loop)
	  const renderParamsByView = new Map();   // viewId -> mutable params object passed to HighPerfRenderer
	  // viewId -> the studio backdrop's per-view record: the geometry resolved
	  // from the positions it was derived from, and the surface crossfade.
	  const studioPaneStates = new Map();
	  // viewId -> what buildOverlayContext reads, the context it fills among them
	  // (`target`): kept, so a frame makes no record and no closure.
	  const overlayCtxOptionsByView = new Map();
	  const lodChangeListeners = createListenerSet('the level of detail');
	  const publishedLodCertificates = new Map();
	  const presentedViewStateListeners = createListenerSet('the presented view state');
	  let presentedViewStateGeneration = 0;
	  const presentedCameraSettlement =
	    new PresentedCameraSettlementTracker();
	  // The view the pending camera burst moves (the focused view when it
	  // began), or null while none is pending.
	  let presentedBurstViewId = null;
	  const presentedFrameState = {
	    initialized: false,
	    canvasHeight: 0,
	    canvasWidth: 0,
	    navigationMode: null,
	    radius: 0,
	    theta: 0,
	    phi: 0,
	    targetX: 0,
	    targetY: 0,
	    targetZ: 0,
	    freeflyX: 0,
	    freeflyY: 0,
	    freeflyZ: 0,
	    freeflyYaw: 0,
	    freeflyPitch: 0
	  };
	  // Point attribute updates can legally reuse the same Uint8/Float32 owner.
	  // One explicit publication generation therefore complements reference
	  // and renderer geometry checks at synchronous borrowed-data boundaries.
	  const viewDataGenerations = new Map();
	  let nextViewDataGeneration = 1;

	  function publishPresentedViewStateChange(
	    reason,
	    viewId = focusedViewId,
	    resetFrameBaseline = true
	  ) {
	    if (
	      typeof reason !== 'string' ||
	      reason.length === 0 ||
	      reason.trim() !== reason
	    ) {
	      throw new ContractError('presented-change-reason',
	        'Presented-state change reason must be a non-empty trimmed string.'
	      );
	    }
	    const exactViewId = assertViewId(viewId);
	    if (typeof resetFrameBaseline !== 'boolean') {
	      throw new ContractError('presented-change-reset-flag',
	        'Presented-state frame-baseline reset must be an exact boolean.'
	      );
	    }
	    // Any explicit semantic publication becomes the new frame baseline;
	    // camera tracking compares the next frames with it instead of delivering
	    // a duplicate trailing event for the same change. A camera still
	    // settling then (a glide after a key or a drag, a zoom easing) settles
	    // here first, on the view it moved: retiring its burst silently would
	    // leave the motion up to this moment unobserved, so the history would meet
	    // it as a change made outside an action. Motion that goes on afterwards is a
	    // burst of its own, from the new baseline. The baseline is the camera as
	    // it is now, not as the next frame finds it: a key pressed and released
	    // before that frame (a letter typed right after H) moves the camera in
	    // it, and a baseline read there would take that motion as its start and
	    // never report it.
	    if (resetFrameBaseline) {
	      const unsettledViewId = presentedCameraSettlement.isPending()
	        ? presentedBurstViewId
	        : null;
	      capturePresentedFrameBaseline();
	      presentedCameraSettlement.reset();
	      presentedBurstViewId = null;
	      if (unsettledViewId !== null && viewExists(unsettledViewId)) {
	        deliverPresentedViewStateEvent('camera-settled', unsettledViewId);
	      }
	    }
	    deliverPresentedViewStateEvent(reason, exactViewId);
	  }

	  function deliverPresentedViewStateEvent(reason, exactViewId) {
	    if (presentedViewStateListeners.size === 0) return;
	    presentedViewStateGeneration =
	      presentedViewStateGeneration === Number.MAX_SAFE_INTEGER
	        ? 1
	        : presentedViewStateGeneration + 1;
	    const event = Object.freeze({
	      generation: presentedViewStateGeneration,
	      reason,
	      viewId: exactViewId
	    });
	    presentedViewStateListeners.notify(event);
	  }

	  /** The presented camera and canvas, as the frame tracker compares them. */
	  function recordPresentedFrameState(canvasWidth, canvasHeight) {
	    const state = presentedFrameState;
	    state.initialized = true;
	    state.canvasWidth = canvasWidth;
	    state.canvasHeight = canvasHeight;
	    state.navigationMode = navigationMode;
	    state.radius = radius;
	    state.theta = theta;
	    state.phi = phi;
	    state.targetX = target[0];
	    state.targetY = target[1];
	    state.targetZ = target[2];
	    state.freeflyX = freeflyPosition[0];
	    state.freeflyY = freeflyPosition[1];
	    state.freeflyZ = freeflyPosition[2];
	    state.freeflyYaw = freeflyYaw;
	    state.freeflyPitch = freeflyPitch;
	  }

	  /**
	   * Take the camera and canvas as they are now as the frame baseline. With
	   * no listener the tracker is idle; it reads a baseline when one comes.
	   */
	  function capturePresentedFrameBaseline() {
	    if (presentedViewStateListeners.size === 0) {
	      presentedFrameState.initialized = false;
	      return;
	    }
	    const size = canvasResizeObserver.getSize();
	    recordPresentedFrameState(size.width, size.height);
	  }

	  function trackPresentedFrameState(now, canvasWidth, canvasHeight) {
	    if (presentedViewStateListeners.size === 0) {
	      presentedFrameState.initialized = false;
	      presentedCameraSettlement.reset();
	      presentedBurstViewId = null;
	      return;
	    }
	    const state = presentedFrameState;
	    const changed = (
	      !state.initialized ||
	      state.canvasWidth !== canvasWidth ||
	      state.canvasHeight !== canvasHeight ||
	      state.navigationMode !== navigationMode ||
	      state.radius !== radius ||
	      state.theta !== theta ||
	      state.phi !== phi ||
	      state.targetX !== target[0] ||
	      state.targetY !== target[1] ||
	      state.targetZ !== target[2] ||
	      state.freeflyX !== freeflyPosition[0] ||
	      state.freeflyY !== freeflyPosition[1] ||
	      state.freeflyZ !== freeflyPosition[2] ||
	      state.freeflyYaw !== freeflyYaw ||
	      state.freeflyPitch !== freeflyPitch
	    );
	    if (changed) {
	      const wasInitialized = state.initialized;
	      recordPresentedFrameState(canvasWidth, canvasHeight);
	      const transition = presentedCameraSettlement.observeFrame(
	        true,
	        now,
	        wasInitialized,
	        false
	      );
	      if (transition === 'camera-changing') {
	        presentedBurstViewId = focusedViewId;
	        publishPresentedViewStateChange(
	          transition,
	          focusedViewId,
	          false
	        );
	      }
	      return;
	    }
	    // A gesture still held is one burst through its pauses: it settles
	    // after the release (`isCameraGestureHeld`), so a drag paused mid-way
	    // is one step.
	    const transition = presentedCameraSettlement.observeFrame(
	      false,
	      now,
	      true,
	      presentedCameraSettlement.isPending() && isCameraGestureHeld()
	    );
	    if (transition === 'camera-settled') {
	      presentedBurstViewId = null;
	      publishPresentedViewStateChange(
	        transition,
	        focusedViewId
	      );
	    }
	  }

	  function publishViewDataGeneration(viewId) {
	    const exactViewId = assertKnownViewId(viewId);
	    if (
	      !Number.isSafeInteger(nextViewDataGeneration) ||
	      nextViewDataGeneration <= 0
	    ) {
	      throw Object.assign(new Error(
	        'Viewer point-data generation space is exhausted.'
	      ), { code: 'point-data-generations-spent' });
	    }
	    const generation = nextViewDataGeneration;
	    nextViewDataGeneration += 1;
	    viewDataGenerations.set(exactViewId, generation);
	    return generation;
	  }

	  function getViewDataGeneration(viewId) {
	    const exactViewId = assertKnownViewId(viewId);
	    const generation = viewDataGenerations.get(exactViewId);
	    if (!Number.isSafeInteger(generation) || generation <= 0) {
	      throw Object.assign(new Error(
	        `Point data are not published for view "${exactViewId}".`
	      ), { code: 'view-point-data-missing' });
	    }
	    return generation;
	  }

	  function createLodPublicationCertificate(viewId) {
	    const exactViewId = assertKnownViewId(viewId);
	    const lodLevel = hpRenderer.getCurrentLODLevel(exactViewId);
	    const dimensionLevel = getPublishedDimensionLevel(exactViewId);
	    const geometryGeneration =
	      hpRenderer.getViewGeometryGeneration(exactViewId);
	    const lodOwnerToken = hpRenderer.getCurrentLodOwnerToken(
	      exactViewId,
	      dimensionLevel
	    );
	    if (!Number.isSafeInteger(lodLevel) || lodLevel < -1) {
	      throw Object.assign(new Error(
	        `Renderer published an invalid LOD level for view "${exactViewId}".`
	      ), { code: 'view-lod-level' });
	    }
	    if (
	      !Number.isSafeInteger(geometryGeneration) ||
	      geometryGeneration <= 0
	    ) {
	      throw Object.assign(new Error(
	        `Renderer published an invalid geometry generation for view "${exactViewId}".`
	      ), { code: 'view-geometry-generation' });
	    }
	    return Object.freeze({
	      dimensionLevel,
	      geometryGeneration,
	      lodLevel,
	      lodOwnerToken,
	      viewId: exactViewId,
	    });
	  }

	  function publishLodLevelChange(viewId) {
	    const exactViewId = assertKnownViewId(viewId);
	    const lodLevel = hpRenderer.getCurrentLODLevel(exactViewId);
	    const dimensionLevel = getPublishedDimensionLevel(exactViewId);
	    const geometryGeneration =
	      hpRenderer.getViewGeometryGeneration(exactViewId);
	    const lodOwnerToken = hpRenderer.getCurrentLodOwnerToken(
	      exactViewId,
	      dimensionLevel
	    );
	    if (!Number.isSafeInteger(lodLevel) || lodLevel < -1) {
	      throw Object.assign(new Error(
	        `Renderer published an invalid LOD level for view "${exactViewId}".`
	      ), { code: 'view-lod-level' });
	    }
	    if (
	      !Number.isSafeInteger(geometryGeneration) ||
	      geometryGeneration <= 0
	    ) {
	      throw Object.assign(new Error(
	        `Renderer published an invalid geometry generation for view "${exactViewId}".`
	      ), { code: 'view-geometry-generation' });
	    }
	    const previous = publishedLodCertificates.get(exactViewId);
	    if (
	      previous !== undefined &&
	      previous.lodLevel === lodLevel &&
	      previous.dimensionLevel === dimensionLevel &&
	      previous.geometryGeneration === geometryGeneration &&
	      previous.lodOwnerToken === lodOwnerToken
	    ) return;
	    const nextCertificate = Object.freeze({
	      dimensionLevel,
	      geometryGeneration,
	      lodLevel,
	      lodOwnerToken,
	      viewId: exactViewId,
	    });
	    publishedLodCertificates.set(
	      exactViewId,
	      nextCertificate
	    );
	    const next = Object.freeze({
	      dimensionLevel,
	      geometryGeneration,
	      lodLevel,
	      viewId: exactViewId,
	    });
	    // A level of detail change is not a camera change: it must not restart
	    // the camera burst, or a zoom that steps LOD emits a camera-changing
	    // per step and never settles.
	    publishPresentedViewStateChange('lod', exactViewId, false);
	    lodChangeListeners.notify(next);
	  }

	  function getPublishedDimensionLevel(viewId) {
	    if (typeof viewId !== 'string' || viewId.length === 0) {
	      throw new ContractError('renderer-view-id', 'Renderer view id must be a non-empty string.');
	    }
	    if (!viewDimensionLevels.has(viewId)) {
	      throw Object.assign(new RangeError(
	        `Dimension state is not published for view "${viewId}".`
	      ), { code: 'view-dimension-missing' });
	    }
	    const dimensionLevel = viewDimensionLevels.get(viewId);
	    getDefaultNavigationMode(dimensionLevel);
	    return dimensionLevel;
	  }

	  /** The 3-D lighting a view is drawn with, 0 to 1. */
	  function lightingOf(viewId) {
	    return givenLighting ?? openingLighting(getPublishedDimensionLevel(viewId));
	  }

	  /** The fog a view is drawn with, 0 to 1. */
	  function fogOf(viewId) {
	    return givenFog ?? openingFog(getPublishedDimensionLevel(viewId));
	  }

	  function getExactViewPositionRecord(viewId) {
	    if (typeof viewId !== 'string' || viewId.length === 0) {
	      throw new ContractError('renderer-view-id', 'Renderer view id must be a non-empty string.');
	    }
	    const record = viewPositionsCache.get(viewId);
	    if (!(record?.positions instanceof Float32Array)) {
	      throw Object.assign(new Error(`Positions are not published for view "${viewId}".`), { code: 'view-positions-missing' });
	    }
	    return record;
	  }

	  function getExactViewPositions(viewId) {
	    return getExactViewPositionRecord(viewId).positions;
	  }

	  /** Components per point of a view's published positions (1, 2 or 3). */
	  function getExactViewPositionDimension(viewId) {
	    return getExactViewPositionRecord(viewId).dimension;
	  }

	  function publishViewPositions(viewId, positions, dimension) {
	    // An empty publication (no dataset) is valid in any layout.
	    requirePositionArray(
	      positions,
	      dimension,
	      `Positions for view "${viewId}"`,
	      { allowEmpty: true }
	    );
	    viewPositionsCache.set(
	      viewId,
	      Object.freeze({ positions, dimension })
	    );
	  }

	  /** The layout a view's published positions belong to, from now on (null: the live view shows none). */
	  function bindViewLayout(viewId, layoutKey) {
	    viewLayoutKeys.set(viewId, layoutKey);
	    layoutBoundPositions.add(getExactViewPositionRecord(viewId));
	  }

	  function getExactViewColors(viewId) {
	    const exactViewId = assertKnownViewId(viewId);
	    if (exactViewId === LIVE_VIEW_ID) {
	      if (!(colorsArray instanceof Uint8Array)) {
	        throw Object.assign(new Error('Colors are not published for view "live".'), { code: 'view-colors-missing' });
	      }
	      return colorsArray;
	    }
	    const snapshot = snapshotViewsById.get(exactViewId);
	    if (!(snapshot?.colors instanceof Uint8Array)) {
	      throw Object.assign(new Error(
	        `Colors are not published for view "${exactViewId}".`
	      ), { code: 'view-colors-missing' });
	    }
	    return snapshot.colors;
	  }

		  function getExactViewTransparency(viewId) {
	    if (typeof viewId !== 'string' || viewId.length === 0) {
	      throw new ContractError('renderer-view-id', 'Renderer view id must be a non-empty string.');
	    }
	    if (viewId === LIVE_VIEW_ID) {
	      if (!(transparencyArray instanceof Uint8Array)) {
	        throw Object.assign(new Error('Transparency is not published for view "live".'), { code: 'view-transparency-missing' });
	      }
	      return transparencyArray;
	    }
	    const snapshot = snapshotViewsById.get(viewId);
	    if (!snapshot) {
	      throw Object.assign(new Error(`View "${viewId}" does not exist.`), { code: 'view-unknown' });
	    }
	    if (!(snapshot.transparency instanceof Uint8Array)) {
	      throw Object.assign(new Error(`Transparency is not published for view "${viewId}".`), { code: 'view-transparency-missing' });
	    }
		    return snapshot.transparency;
		  }

	  function captureExactViewDataOwnership(viewId) {
	    const exactViewId = assertKnownViewId(viewId);
	    const geometryGenerationBefore =
	      hpRenderer.getViewGeometryGeneration(exactViewId);
	    const dataGeneration = getViewDataGeneration(exactViewId);
	    const positions = getExactViewPositions(exactViewId);
	    const colors = getExactViewColors(exactViewId);
	    const transparency =
	      getExactViewTransparency(exactViewId);
	    const dimensionLevel =
	      getPublishedDimensionLevel(exactViewId);
	    // The published dimension is also the positions' stride.
	    const pointCountForView = positions.length / dimensionLevel;
	    if (
	      getExactViewPositionDimension(exactViewId) !== dimensionLevel ||
	      !Number.isSafeInteger(pointCountForView) ||
	      pointCountForView !== pointCount ||
	      colors.length !== pointCountForView * 4 ||
	      transparency.length !== pointCountForView
	    ) {
	      throw Object.assign(new Error(
	        `Point-data ownership is inconsistent for view "${exactViewId}".`
	      ), { code: 'view-point-data-owner' });
	    }
	    const lodMembership = hpRenderer.getCurrentLodMembership(
	      exactViewId,
	      dimensionLevel
	    );
	    // The order the pane draws its points in at full detail (null: source
	    // order); a reduced level draws a prefix of it.
	    const drawOrder = hpRenderer.getViewDrawOrder(exactViewId);
	    const geometryGenerationAfter =
	      hpRenderer.getViewGeometryGeneration(exactViewId);
	    if (
	      geometryGenerationBefore !== geometryGenerationAfter ||
	      !Number.isSafeInteger(geometryGenerationAfter) ||
	      geometryGenerationAfter <= 0
	    ) {
	      throw Object.assign(new Error(
	        `Point-data geometry changed while reading view "${exactViewId}".`
	      ), { code: 'view-geometry-changed-while-read' });
	    }
	    return Object.freeze({
	      colors,
	      dataGeneration,
	      dimensionLevel,
	      drawOrder,
	      geometryGeneration: geometryGenerationAfter,
	      lodMembership,
	      pointCount: pointCountForView,
	      positions,
	      transparency,
	      viewId: exactViewId
	    });
	  }

	  function assertViewDataOwnershipCurrent(
	    owner,
	    boundary = 'Borrowed point data'
	  ) {
	    let current;
	    try {
	      current = captureExactViewDataOwnership(owner.viewId);
	    } catch (error) {
	      throw Object.assign(new Error(
	        `${boundary} for view "${owner.viewId}" changed during capture.`,
	        { cause: error }
	      ), { code: 'view-changed-while-captured' });
	    }
	    if (
	      current.positions !== owner.positions ||
	      current.colors !== owner.colors ||
	      current.transparency !== owner.transparency ||
	      current.pointCount !== owner.pointCount ||
	      current.dimensionLevel !== owner.dimensionLevel ||
	      current.geometryGeneration !== owner.geometryGeneration ||
	      current.dataGeneration !== owner.dataGeneration ||
	      current.lodMembership !== owner.lodMembership ||
	      current.drawOrder !== owner.drawOrder
	    ) {
	      throw Object.assign(new Error(
	        `${boundary} for view "${owner.viewId}" changed during capture.`
	      ), { code: 'view-changed-while-captured' });
	    }
	  }

	  function createPresentedLodMembership(membership) {
	    if (membership === null) return null;
	    // Observers need what the level draws of how many, never the
	    // renderer-owned membership arrays.
	    return Object.freeze({
	      admittedCount: membership.count,
	      dimensionLevel: membership.dimensionLevel,
	      generationToken: membership.generationToken,
	      lodLevel: membership.lodLevel,
	      pointCount: membership.pointCount,
	    });
	  }

      /**
       * The exact owner of one view's spatial queries: its published
       * positions, transparency and dimension, and its tree when one is
       * installed (null before). `requestLargeIndex` asks for a large view's
       * missing tree to be built off the main thread; the caller answers
       * this query without it.
       */
      function getSpatialQueryOwner(
        viewId,
        requestLargeIndex = false
      ) {
        const exactViewId = assertKnownViewId(viewId);
        if (typeof requestLargeIndex !== 'boolean') {
          throw new ContractError('spatial-query-flag',
            'Spatial-query index preparation state must be an exact boolean.'
          );
        }
        const publishedPositions = getExactViewPositions(exactViewId);
        const transparency = getExactViewTransparency(exactViewId);
        const dimensionLevel =
          getPublishedDimensionLevel(exactViewId);
        if (getExactViewPositionDimension(exactViewId) !== dimensionLevel) {
          throw Object.assign(new Error(
            `Spatial-query positions for view "${exactViewId}" are not published in its ${dimensionLevel}D layout.`
          ), { code: 'spatial-query-positions' });
        }
        const pointCountForView = publishedPositions.length / dimensionLevel;
        const resolveIndex = () => (
          exactViewId === LIVE_VIEW_ID
            ? hpRenderer.spatialIndices.get(dimensionLevel) ?? null
            : hpRenderer._getSpatialIndexForViewGeneration(
                exactViewId,
                dimensionLevel
              )
        );
        const spatialIndex = resolveIndex();

        if (
          requestLargeIndex &&
          spatialIndex === null &&
          pointCountForView >=
            INTERACTIVE_SPATIAL_INDEX_POINT_THRESHOLD
        ) {
          // Never built on the main thread (tens of milliseconds a million
          // cells): the worker builds it and installs it when it lands.
          hpRenderer.buildSpatialIndexInBackground(exactViewId).catch(error => {
            console.warn('[Viewer] Background spatial index failed:', error);
          });
        }

        // Verify every publication identity, so a reader never gets a mixed
        // owner.
        if (
          getExactViewPositions(exactViewId) !== publishedPositions ||
          getExactViewTransparency(exactViewId) !== transparency ||
          getPublishedDimensionLevel(exactViewId) !== dimensionLevel
        ) {
          throw Object.assign(new Error(
            `Spatial-query owner for view "${exactViewId}" changed during preparation.`
          ), { code: 'spatial-query-owner' });
        }
        if (
          spatialIndex !== null &&
          (
            spatialIndex.pointCount !== pointCountForView ||
            spatialIndex.dimensionLevel !== dimensionLevel ||
            typeof spatialIndex.visitRadiusCandidates !== 'function' ||
            typeof spatialIndex.visitDotCandidates !== 'function'
          )
        ) {
          throw Object.assign(new Error(
            `Spatial-query index does not match exact view "${exactViewId}".`
          ), { code: 'spatial-query-index' });
        }
        // A snapshot of the current live generation owns a frozen positions
        // copy but may borrow the renderer-certified live tree. Query against
        // that tree's exact coordinate owner while retaining the published
        // snapshot identity below for mid-gesture generation checks.
        const positions = spatialIndex === null
          ? publishedPositions
          : spatialIndex.positions;
        return Object.freeze({
          viewId: exactViewId,
          positions,
          publishedPositions,
          transparency,
          dimensionLevel,
          spatialIndex,
        });
      }

		  function requireSnapshotBufferId(viewId) {
		    const exactId = assertViewId(viewId);
		    if (exactId === LIVE_VIEW_ID) return null;
		    if (!hpRenderer.hasSnapshotBuffer(exactId)) {
		      throw Object.assign(new Error(
		        `View "${exactId}" has no published snapshot GPU buffer.`
		      ), { code: 'snapshot-buffer-missing' });
		    }
		    return exactId;
		  }

	  function getOrCreateRenderParams(viewId) {
	    if (typeof viewId !== 'string' || viewId.length === 0) {
	      throw new ContractError('renderer-view-id', 'Renderer view id must be a non-empty string.');
	    }
	    const vid = viewId;
	    let renderParams = renderParamsByView.get(vid);
	    if (!renderParams) {
	      renderParams = {
	        mvpMatrix,
	        viewMatrix,
	        modelMatrix,
	        projectionMatrix,
	        pointSize: 5.0,
	        sizeAttenuation: 0,
	        viewportHeight: 0,
	        viewportWidth: 0,
	        fov: 0,
	        lightingStrength: 0,
	        fogDensity: 0,
	        fogColor: [1, 1, 1],
	        lightDir,
	        cameraPosition: vec3.create(),
	        cameraDistance: 0,
	        forceLOD: -1,
	        quality: currentShaderQuality,
	        viewId: vid,
	        dimensionLevel: getPublishedDimensionLevel(vid),
	        useAlphaTexture: false,
	        multisampled: false,
	        autoFog: true,
	        overrideBounds: null,
	        // Point sprite (rendering/point-sprite.js): set every frame.
	        pointSizeMax: 0,
	        pixelRatio: 0
	      };
	      renderParamsByView.set(vid, renderParams);
	    }
	    return renderParams;
	  }

  const viewTitleLayerEl = viewTitleLayer || null;
  let viewTitleEntries = [];
  // The presented layout the title chips were last placed for; chips are
  // repositioned only when the layout object changes, never per frame.
  let lastTitleLayout = null;
  // A chip sits this far below the top edge of its pane (CSS pixels).
  const VIEW_TITLE_TOP_OFFSET_PX = 20;

  const projectionMatrix = mat4.create();
  const viewMatrix = mat4.create();
  const modelMatrix = mat4.create();
  const mvpMatrix = mat4.create();
  const viewProjMatrix = mat4.create();
  const invViewProjMatrix = mat4.create();
  // Preallocated studio backdrop scratch: one pane's inverse MVP.
  const _studioInvMvpMatrix = mat4.create();
  const _studioPool = {
    gate: 0,
    centerX: 0,
    centerY: 0,
    axisAX: 0,
    axisAY: 0,
    axisBX: 0,
    axisBY: 0,
  };
  const _studioPoolInverse = new Float32Array(4);
  const _studioSurfaceWeights = { floor: 0, backdrop: 0 };
  const _studioBackPlane = {
    normalX: 0,
    normalY: 0,
    normalZ: -1,
    offset: 0,
    uX: 1,
    uY: 0,
    uZ: 0,
    vX: 0,
    vY: 1,
    vZ: 0,
  };
  mat4.identity(modelMatrix);

  // What a pane's centroid points are drawn with, rewritten in place.
  const centroidFrame = {
    mvpMatrix,
    viewMatrix,
    modelMatrix,
    basePointSize: 1,
    sizeAttenuation: 0,
    viewportHeight: 0,
    fov: 0,
    pointSizeMax: 0,
    pixelRatio: 1,
    lightingStrength: 0,
    background: /** @type {number[]} */ ([1, 1, 1]),
  };
  const centroidLabels = createCentroidLabels({
    labelLayer,
    mvpMatrix,
    showsLabels: shouldShowCentroidLabels,
    isSingleLayout: () => viewLayoutMode === 'single',
    getFocusedViewId: () => String(focusedViewId || LIVE_VIEW_ID),
  });
  const scaleBars = createScaleBars({ layer: scaleBarLayer, mvpMatrix, getLayoutKeys: () => viewLayoutKeys });
  const tissueImages = createTissueImages({
    gl,
    invalidateFrame,
    isContextLost: () => webglContextLost,
    // No camera change, so the frame's baseline stays.
    onToneChanged: () => {
      for (const [viewId, layoutKey] of viewLayoutKeys) {
        if (tissueImages.of(layoutKey) !== null && viewExists(viewId)) publishPresentedViewStateChange('overlay', viewId, false);
      }
    },
  });
  /** What one pane's tissue images are drawn with, rewritten for each. */
  const tissueImagePane = { mvpMatrix, width: 0, height: 0 };
  const tempVec3d = vec3.create();  // Scratch for pan forward vector
  const tempVec3e = vec3.create();  // Scratch for pan camRight vector
  const tempVec3f = vec3.create();  // Scratch for pan camUp vector
  const lightDir = vec3.normalize(vec3.create(), [0.5, 0.7, 0.5]);
  // Preallocated scratch vectors for getFreeflyAxes() to avoid per-frame allocations
  const _freeflyForward = vec3.create();
  const _freeflyRight = vec3.create();
  const _freeflyUp = vec3.create();
  const _freeflyWorldUp = vec3.fromValues(0, 1, 0);
  const _freeflyAxes = {
    forward: _freeflyForward,
    right: _freeflyRight,
    upVec: _freeflyUp
  };
  // Preallocated scratch matrix for grid rendering to avoid per-frame mat4.clone()
  const _activeViewMatrixScratch = mat4.create();
  // Preallocated scratch vectors for updateFreefly() to avoid per-frame allocations
  const _freeflyMove = vec3.create();
  const _freeflyTargetVel = vec3.create();
	  // Scratch of `writeCameraView`, in float64: the eye, and in free fly the
	  // look target, the forward, right and up axes.
	  const _viewEye = [0, 0, 0];
	  const _viewLookTarget = [0, 0, 0];
	  const _viewForward = [0, 0, 0];
	  const _viewRight = [0, 0, 0];
	  const _viewUp = [0, 0, 0];
	  // Preallocated array for render loop view list to avoid per-frame array allocation
	  const _renderAllViews = [];
	  const _renderVelocityViewIds = [];
	  const _smokeRenderParams = {
	    invViewProjMatrix,
	    eye: null,
	    lightDir,
	    width: 0,
	    height: 0,
	    // Where the smoke composites. Null is the default framebuffer; with
	    // antialiasing on it is the multisampled scene target, and binding zero
	    // instead would drop the smoke out of the resolved image.
	    sceneFramebuffer: null,
	  };
	  const _liveRenderViewRecord = {
	    id: LIVE_VIEW_ID,
	    label: '',
	    colors: null,
	    transparency: null,
	    centroidPositions: null,
	    centroidColors: null,
	    centroidTransparencies: null,
	    centroidCount: 0,
	    cameraState: null
	  };
	  // Snapshot objects are stable for their published lifetime. Weak keys
	  // eliminate per-frame descriptor literals without retaining removed
	  // snapshots or their potentially large typed arrays.
	  const _snapshotRenderViewRecordPool = new WeakMap();
	  function getSnapshotRenderViewRecord(snapshot) {
	    let record =
	      _snapshotRenderViewRecordPool.get(snapshot);
	    if (!record) {
	      record = {
	        id: snapshot.id,
	        label: snapshot.label,
	        colors: snapshot.colors,
	        transparency: snapshot.transparency,
	        centroidPositions: snapshot.centroidPositions,
	        centroidColors: snapshot.centroidColors,
	        centroidTransparencies:
	          snapshot.centroidTransparencies,
	        centroidCount: 0,
	        cameraState: snapshot.cameraState
	      };
	      _snapshotRenderViewRecordPool.set(snapshot, record);
	    }
	    record.id = snapshot.id;
	    record.label = snapshot.label;
	    record.colors = snapshot.colors;
	    record.transparency = snapshot.transparency;
	    record.centroidPositions = snapshot.centroidPositions;
	    record.centroidColors = snapshot.centroidColors;
	    record.centroidTransparencies =
	      snapshot.centroidTransparencies;
	    record.centroidCount = snapshot.centroidPositions
	      ? snapshot.centroidPositions.length / 3
	      : 0;
	    record.cameraState = snapshot.cameraState;
	    return record;
	  }
	  // Reused per-frame parameter objects (avoid per-view per-frame allocations in multiview mode)
	  const _projectileDrawParams = {
	    viewportHeight: 0,
	    mvpMatrix,
	    viewMatrix,
	    modelMatrix,
	    basePointSize: 0,
	    sizeAttenuation: 0,
	    fov: 0,
	    pointSizeMax: 0,
	    pixelRatio: 0,
	  };
	  const _orbitAnchorDrawParams = {
	    viewId: LIVE_VIEW_ID,
	    viewTheta: 0,
	    viewPhi: 0,
	    viewTarget: null,
	    viewRadius: 0,
	    pointBoundsRadius: 0,
	    bgColor: null,
	    use3D: false,
	    mvpMatrix,
	    viewMatrix,
	    modelMatrix,
	    fogDensity: 0,
	    lightingStrength: 0,
	    lightDir,
	    navigationMode: 'orbit',
	    viewportWidth: 0,
	    viewportHeight: 0,
	    pixelRatio: 0
	  };

  let positionsArray = null;
  let colorsArray = null;
  let transparencyArray = null;

  // Render mode state
  let renderMode = 'points';
  const startTime = performance.now();
  // Initialize highlight tools after shared start time is available. A
  // restored context keeps them and gives them a new renderer
  // (`resumeRendering`).
  highlightTools = new HighlightTools({
    gl,
    canvas,
    hpRenderer,
    mat4,
    vec3,
    pickCellAtScreen,
    screenToRay,
    getViewportInfoAtScreen,
    getViewIdAtCanvasPoint: getPresentedViewIdAtCssPoint,
    getRenderContext: () => getHighlightContext(),
    getNavigationState: () => ({ navigationMode, isDragging }),
    getViewTransparency: getExactViewTransparency,
    getSpatialQueryOwner,
    reportPublicationFailure: (error, viewId) => reportHighlightRenderFailure(error, viewId),
    startTime,
    shaderQuality: currentShaderQuality
  });
  highlightTools.highlightRenderer.prepareStoreDrawing();

  // Connectivity/Edge state
  let showConnectivity = false;
  let connectivityLineWidth = 1.0;
  let connectivityAlpha = 0.60;
  const connectivityColorBytes = new Uint8Array([77, 77, 77]); // ~0.3 in 0-255

  // Camera
  // Keep near plane tight so points do not disappear too early when orbiting in
  const near = 0.02;
  const far = 1000.0;
  // The vertical field of view: 45° on a landscape presented area, wider on
  // a portrait one so the same camera frames the same data
  // (`viewer/field-of-view.js`). Set with each presented layout.
  let fov = BASE_FIELD_OF_VIEW;
  const minOrbitRadius = 0.05;
  let viewportLeftOcclusionRatio = 0;
  // What the sidebar covers once it stands (`getRestingLayout`).
  let restingLeftOcclusionRatio = 0;

  let basePointSize = 1.0;
  // The lighting and the fog given for every view, 0 to 1; null while each
  // view has what its dimension opens with (`lightingOf`, `fogOf`).
  let givenLighting = null;
  let givenFog = null;
  let sizeAttenuation = 0.65;
  // Default to a clean white background; background modes can override.
  let bgColor = [1.0, 1.0, 1.0];
  let fogColor = [1.0, 1.0, 1.0];

  // Grid state - grid is default background (matches 'grid' light mode)
  let showGrid = true;
  // Match original neutral grid contrast, but on pure white instead of off-white.
		  let gridColor = [0.45, 0.45, 0.48];   // Medium gray - visible on light bg
		  let gridBgColor = [1.0, 1.0, 1.0];    // Must match bgColor exactly in light grid mode
		  let gridSpacing = 0.2;
		  let gridLineWidth = 0.008;
		  let gridOpacity = 0.75;
  // Target values for smooth grid transitions
  let targetGridOpacity = 0.75;
  let gridTransitionSpeed = 3.0;  // Opacity change per second
  // Studio backdrop state. The palette is the last studio background shown, so
  // a fade-out after switching away keeps its own marks; the surface it fades
  // over is always the current clear color.
  let showStudio = false;
  let studioOpacity = 0;
  let studioPalette = STUDIO_PALETTES.studio;
  let studioGlowColor = studioColor01(STUDIO_PALETTES.studio.glow);
  let studioInkColor = studioColor01(STUDIO_PALETTES.studio.ink);
  // Whether a pane drawn in the last frame was still crossing between the
  // floor and the dot surface, so the next frame is still owed.
  let studioSurfaceInTransition = false;
  // Scientific grayscale axis colors (no distracting colors)
  let axisXColor = [0.35, 0.35, 0.35];  // Neutral gray for all axes
  let axisYColor = [0.35, 0.35, 0.35];
  let axisZColor = [0.35, 0.35, 0.35];
  // What a pane's grid is drawn with, rewritten in place.
  const gridFrame = {
    mvpMatrix,
    modelMatrix,
    viewMatrix,
    gridColor,
    gridBgColor,
    gridSpacing,
    gridLineWidth,
    gridOpacity,
    axisXColor,
    axisYColor,
    axisZColor,
  };

  // Interaction
  const initialCameraPose = createDefaultCameraPose();
  let radius = initialCameraPose.orbit.radius;
  let theta = initialCameraPose.orbit.theta;
  let phi = initialCameraPose.orbit.phi;
  const target = vec3.fromValues(...initialCameraPose.orbit.target);
  const eye = vec3.create();
  const up = vec3.fromValues(0, 1, 0);
  // Google Earth-style orbit by default (drag inverts horizontal)
  let orbitInvertX = true;

  let isDragging = false;
  let dragMode = 'rotate';
  let lastX = 0;
  let lastY = 0;
  let cursorX = 0;  // Current cursor position for aiming (client coords)
  let cursorY = 0;
	  let targetRadius = radius;
	  let animationHandle = null;
	  let renderPaused = false;
	  let disposed = false;
	  let disposalSettled = false;
	  let disposalInProgress = false;
	  let contextLossTransitioning = false;
	  let disposalRequestedDuringContextLoss = false;
	  const completedDisposalSteps = new Set();

  // Navigation (orbit + free-fly + planar)
  let navigationMode = 'orbit';
  const navigationModeOwnership = createNavigationModeOwnership();
  let lookSensitivity = 0.0025; // radians per pixel
  let invertLookX = false;
  let invertLookY = false;
  // Planar mode: zoom to cursor (pinch-style) vs center zoom
  let planarZoomToCursor = true;
  // Planar mode: invert pan axes
  let planarInvertAxes = false;
  let moveSpeed = 1.0; // units per second
  // Keyboard navigation speeds (controlled by UI sliders)
  let orbitKeySpeed = 0.4; // multiplier for orbit rotation and zoom speed
  let planarPanSpeed = 0.0075; // multiplier for planar pan and zoom speed
  const sprintMultiplier = 2.2;
  // The camera keys (`NAVIGATION_KEYS`, rendering/navigation-keys.js): W A S D
  // in every mode, E and Q up and down in free-fly, = ] and - [ zoom in orbit
  // and planar. Shift only speeds a movement key up, so on its own it moves
  // nothing. Only camera keys are held here, each with the time it was down:
  // any other key left in it would read as camera motion and keep the frame
  // loop running until its keyup, which a shortcut or a focus change can
  // swallow.
  const activeKeys = createHeldKeys();
  // The frame the held keys are read for (`renderSceneFrame`): a key moves
  // the camera for the share of it that it was held.
  let keyFrameFrom = 0;
  let keyFrameTo = 0;
  /** The share of this frame one of a movement's keys was held (0 to 1). */
  function keyShare(movement) {
    return activeKeys.share(NAVIGATION_KEYS[movement], keyFrameFrom, keyFrameTo);
  }
  function isMovementKeyHeld() {
    return activeKeys.isMovementDown();
  }
  function releaseHeldKeys() {
    if (activeKeys.clear()) invalidateFrame();
  }
  let freeflyPosition = vec3.fromValues(...initialCameraPose.freefly.position);
  let freeflyVelocity = vec3.create();
  let freeflyYaw = initialCameraPose.freefly.yaw;
  let freeflyPitch = initialCameraPose.freefly.pitch;
  let pointerLockEnabled = false;
  let pointerLockActive = false;
  let pointerLockChangeHandler = null;
  let pointerLockRequestGeneration = 0;
  let pointerLockRequestPending = false;
  let pendingShot = false;
  let pendingShotViewportInfo = null;  // Cached viewport info for pointer lock shots
  let projectileBuildGeneration = 0;
  let projectileBuildCompletion = null;
  const PROJECTILE_CONTEXT_LOSS_MESSAGE =
    'Projectile preparation was canceled because the WebGL context was lost.';
  let lookActive = false;
  let renderFrameId = 0;
  let frameInvalidated = true;
  // The frame loop runs only while something can change what is drawn: it
  // stops once the scene has settled and an invalidation (or a frame-phase
  // request, a resize, a held key) starts it again. Started by `start()`.
  let frameLoopStarted = false;
  // Bumped by every change that can alter what any pane draws, but not by a
  // camera change alone: a pane whose camera did not move and whose scene
  // generation is unchanged keeps the pixels it drew (retained panes).
  let sceneGeneration = 0;
  // The same, but not bumped by what moves over the cells alone: a pane's base
  // layer (everything under the highlights) is kept while it is unchanged.
  let baseGeneration = 0;
  // Whether the flow or projectiles move in the frame being drawn
  // (`overlayAnimationActive`).
  let overlaysMoveThisFrame = false;
  let lastFrameCauseTime = -Infinity;
  let framesDrawnSinceCause = 0;
  // What last started a settle window: 'invalidated', 'resize', or the
  // time-driven effect's name (see sceneAnimationCause). Diagnostics only.
  let lastFrameCause = null;
  // A fence after each drawn frame's commands still on the GPU, oldest
  // first, with when the frame started, so the ambient pacer can read whether
  // the GPU still runs them and since which frame (ambient-frame-pacing.js).
  // Fences pass in order: one not passed holds every later one, so only the
  // first is polled. It is polled once a task at most: a fence's status
  // changes only between tasks, and a second poll in one task (the frame's
  // start reads it twice, its end once more) would only count toward its
  // replacement (gl-utils.js `fenceHasPassed`). It is polled again only an
  // eighth of its wait later (`FENCE_POLL_SPACING_DIVISOR`), counted from
  // when it became the oldest: a frame of seconds keeps its own fence, so
  // frames the GPU finishes one at a time are seen one at a time, and frames
  // it finishes together after a stall are seen together. Dropped with the
  // context, whose objects go with it.
  const drawnFrameFences = [];
  let frameFencesPolledThisTask = false;
  function dropPassedFrameFences() {
    if (frameFencesPolledThisTask) return;
    frameFencesPolledThisTask = true;
    queueMicrotask(() => { frameFencesPolledThisTask = false; });
    const at = performance.now();
    while (drawnFrameFences.length > 0) {
      const oldest = drawnFrameFences[0];
      if (at - oldest.polledAt < (at - oldest.waitingSince) / FENCE_POLL_SPACING_DIVISOR) return;
      oldest.polledAt = at;
      if (!fenceHasPassed(gl, oldest.fence)) return;
      deleteFence(gl, oldest.fence);
      drawnFrameFences.shift();
      if (drawnFrameFences.length > 0) drawnFrameFences[0].waitingSince = at;
    }
  }
  function fenceDrawnFrame(startedAt, presented) {
    if (webglContextLost || gl.isContextLost()) return;
    const fence = placeFence(gl, { presented });
    if (fence !== null) drawnFrameFences.push({ fence, startedAt, waitingSince: startedAt, polledAt: -Infinity });
  }
  function drawnFrameOnGpu() {
    if (webglContextLost || gl.isContextLost()) return false;
    dropPassedFrameFences();
    return drawnFrameFences.length > 0;
  }
  function oldestFrameOnGpuStartedAt() {
    return drawnFrameOnGpu() ? drawnFrameFences[0].startedAt : null;
  }
  // Read after `oldestFrameOnGpuStartedAt`: the oldest frame's fence was
  // replaced by one after every frame queued behind it (gl-utils.js
  // `fenceHasPassed`), which passes with all of them.
  function oldestFrameFenceReplaced() {
    return drawnFrameFences.length > 1 && drawnFrameFences[0].fence.replacements > 0;
  }
  // Holds back ambient frames (AMBIENT_FRAME_CAUSES) until what the last
  // frames held is measured and the main thread has been free as long, and
  // while the page's frames run late behind the GPU (ambient-frame-pacing.js).
  const ambientFramePacer = createAmbientFramePacer({
    gpuBusy: drawnFrameOnGpu,
    gpuBacklogFrom: oldestFrameOnGpuStartedAt,
    gpuBacklogReplaced: oldestFrameFenceReplaced,
  });
  // Leaves the animation frame after one that held the page undrawn.
  const frameRest = createFrameRest();
  // The animation frame the last frame of the loop armed itself (drawn, or
  // run only to be timed), or null: only the frame it armed is timed from it.
  let frameArmedByLastFrame = null;
  // When the last animation frame of the loop started, and whether it drew.
  let lastFrameStartedAt = -Infinity;
  let drewInLastFrame = false;
  // Whether it was left undrawn though something asked for it (frame-rest.js).
  let restedLastFrame = false;
  // Opt-in tracing of what invalidates frames (setFrameInvalidationTracing).
  let frameInvalidationTracing = false;
  let lastFrameInvalidationTrace = null;
  let lastDrawnCanvasWidth = 0;
  // When the frame being drawn (or the last one) started: its fence carries
  // the same time (`fenceDrawnFrame`).
  let frameBeingDrawnStartedAt = -Infinity;
  let lastDrawnCanvasHeight = 0;

  let velocityTheta = 0;
  let velocityPhi = 0;
  let velocityPanX = 0;
  let velocityPanY = 0;
  let velocityPanZ = 0;
  let lastMoveTime = 0;
  let lastDx = 0;
  let lastDy = 0;

  const INERTIA_FRICTION = 0.92;
  // The longest frame camera motion integrates in one step. Every integrator
  // below is exact for any step, so a slow frame (a large dataset at a low
  // frame rate) advances the camera by its real duration instead of in slow
  // motion; only a stall longer than this (a background tab, a debugger
  // pause) is cut short, so the camera never leaps on resume. A frame after
  // the loop stopped counts from when it was asked for, and transitions
  // (fades) advance uncapped (`frame-clock.js`).
  const MAX_FRAME_DT = 0.25;
  const frameClock = createFrameClock({ maxMotionSeconds: MAX_FRAME_DT });
  // The seconds the frame being drawn advances transitions by.
  let frameTransitionSeconds = 0;
  const INERTIA_MIN_VELOCITY = 0.0001;
  const VELOCITY_SMOOTHING = 0.3;
  const PHYSICS_TICK_RATE = 60;          // Reference frame rate for frame-independent physics (Hz)
  const SMOOTH_ZOOM_RATE = 0.15;         // Fraction of the remaining zoom closed per reference tick

  function createProjectileOwner() {
    return createProjectileSystem({
    gl,
    canvas,
    mat4,
    vec3,
    vec4,
    hpRenderer,
    physicsTickRate: PHYSICS_TICK_RATE,
    getPointCount: () => pointCount,
    getPositionsArray: () => positionsArray,
    getColorsArray: () => colorsArray,
    getCursorPosition: () => ({ x: cursorX, y: cursorY }),
    centroidProgram: centroidPoints.program,
    centroidAttribLocations: centroidPoints.attribLocations,
    centroidUniformLocations: centroidPoints.uniformLocations,
    // For charge indicator
    getLassoCtx: () => highlightTools?.getLassoCtx?.() || null,
    getPointerLockActive: () => pointerLockActive,
    getNavigationMode: () => navigationMode,
    // The surfaces projectiles bounce off: what the live view's backdrop shows
    getCollisionStage: getLiveCollisionStage,
    // For dimension-aware spatial index collision queries
    getCurrentDimensionLevel: () => getPublishedDimensionLevel(LIVE_VIEW_ID),
    });
  }
  let projectileSystem = createProjectileOwner();

  // Reused stage records, so a physics step allocates nothing.
  const gridCollisionStage = { kind: 'box', min: -GRID_SIZE, max: GRID_SIZE };
  const floorCollisionStage = { kind: 'floor', y: 0, centerX: 0, centerZ: 0, radius: STUDIO_STAGE.outerRadius };

  /**
   * The solid surfaces of the live view's backdrop, or null when it shows
   * none: the grid's box, or the studio floor of a 3D view navigated in
   * orbit or free-fly (a 1D, 2D or planar view sits on a dot surface, which
   * stands behind the data and is not something to land on). A backdrop
   * still fading in or out counts once it is a tenth visible.
   *
   * Projectiles fly in the live view's world (its positions and tree), so the
   * stage is the live view's own: its representation's dimension and its own
   * navigation mode, whichever view has focus.
   */
  function getLiveCollisionStage() {
    if (showGrid && gridOpacity > 0.1) return gridCollisionStage;
    if (!showStudio || studioOpacity <= 0.1) return null;
    const dimensionLevel = getPublishedDimensionLevel(LIVE_VIEW_ID);
    // Read without cloning: this runs every physics step.
    const liveNavigationMode = cameraFollowers.has(LIVE_VIEW_ID)
      ? navigationMode
      : liveCameraState.navigationMode;
    if (studioSurfacePlanarity(dimensionLevel, liveNavigationMode) !== 0) return null;
    const state = getStudioPaneState(LIVE_VIEW_ID);
    floorCollisionStage.y = state.floorY;
    floorCollisionStage.centerX = state.stageX;
    floorCollisionStage.centerZ = state.stageZ;
    return floorCollisionStage;
  }

  function getOrbitSigns() {
    // Google Earth style: invert horizontal drag to feel like grabbing the globe
    const xSign = orbitInvertX ? -1 : 1;
    // Always keep vertical drag "grab the globe": drag up tilts the globe down
    const ySign = 1;
    return { xSign, ySign };
  }

  // === Event Listener Registry (for cleanup/dispose) ===
  const eventCleanupFns = [];
  const contextEventCleanupFns = [];
  function addEventListenerWithCleanup(
    target,
    event,
    handler,
    options,
    allowAfterContextLoss = false
  ) {
    const guardedHandler = function viewerEventHandler(...args) {
      if (
        disposed ||
        (webglContextLost && !allowAfterContextLoss)
      ) {
        return;
      }
      invalidateFrame();
      return Reflect.apply(handler, this, args);
    };
    target.addEventListener(event, guardedHandler, options);
    eventCleanupFns.push(
      () => target.removeEventListener(event, guardedHandler, options)
    );
  }

  /**
   * A viewer listener that sees many events it does not act on: page-wide
   * (`window`) pointer movement over the sidebar and other panels, keystrokes
   * into a text field, and the canvas's own pointer events for a mouse, which
   * the mouse listeners handle instead. Unlike
   * `addEventListenerWithCleanup` it does not invalidate the frame on its own;
   * the handler calls `invalidateFrame()` on the paths that change what is on
   * screen. An invalidation keeps the scene drawing for a settle window
   * (FRAME_SETTLE_MIN_FRAMES frames), so a blanket one here made
   * merely moving the mouse anywhere on the page redraw the full scene at the
   * display rate.
   */
  function addPageInputListenerWithCleanup(target, event, handler, options) {
    const guardedHandler = function viewerPageInputHandler(...args) {
      if (disposed || webglContextLost) return;
      return Reflect.apply(handler, this, args);
    };
    target.addEventListener(event, guardedHandler, options);
    eventCleanupFns.push(
      () => target.removeEventListener(event, guardedHandler, options)
    );
  }

  function addContextEventListenerWithCleanup(
    target,
    event,
    handler,
    options
  ) {
    const guardedHandler = function viewerContextEventHandler(...args) {
      if (disposalSettled) return;
      return Reflect.apply(handler, this, args);
    };
    target.addEventListener(event, guardedHandler, options);
    contextEventCleanupFns.push(
      () => target.removeEventListener(event, guardedHandler, options)
    );
  }

  // === WebGL context loss handling (WebGL2-only policy) ===
  let webglContextLost = false;
  function createHpRendererFacade() {
    return createViewerRendererFacade(
      hpRenderer,
      () => (
        disposed
          ? 'disposed'
          : webglContextLost
            ? 'context-lost'
            : null
      ),
      invalidateFrame
    );
  }
  let hpRendererFacade = createHpRendererFacade();

  // The browser has taken the graphics context away: the viewer tells its
  // graphics-reset listeners (`onGraphicsReset`), and the app shows what it
  // means to the person (`app/graphics-reset-session.js`, an app dialog). The
  // renderer builds no UI of its own.
  const graphicsResetListeners = createListenerSet('the graphics reset');
  // What changes the plot over several turns waits while they are away.
  const graphics = followGraphics(() => webglContextLost || gl.isContextLost());

  /** Tell every graphics-reset listener `phase` (`lost`, `restored`, `failed`), then what waits for the graphics. */
  function publishGraphicsReset(phase) {
    graphicsResetListeners.notify(phase);
    if (phase === 'restored') graphics.back();
    if (phase === 'failed') graphics.gone();
  }

  function invalidateViewerWebGLOwnersAfterContextLoss() {
    // WebGL has already invalidated every handle. Drop those invalid owners
    // directly; routing them through ordinary retirement would itself issue
    // illegal/no-op GL calls on some browser backends.
    centroidPoints.abandon();
    tissueImages.abandon();
    gridPlanes.abandon();
    studioPrograms = null;
    studioVao = null;
    studioCornerBuffer = null;
    backdropLooks.abandon();

    // The edge layer forgot its handles and handed back what it shows
    // (`suspend`); a restored context resumes it.
    useInstancedEdges = false;
  }

  function retireCleanupCallbacks(callbacks, owner) {
    const retiring = callbacks.splice(0, callbacks.length);
    const failedCallbacks = [];
    const failures = [];
    for (const cleanup of retiring) {
      try {
        cleanup();
      } catch (error) {
        failedCallbacks.push(cleanup);
        failures.push(error);
      }
    }
    callbacks.push(...failedCallbacks);
    if (failures.length > 0) {
      throw new AggregateError(
        failures,
        `${owner} retirement was incomplete.`
      );
    }
  }

  function retireViewTitleOwners() {
    const failedEntries = [];
    const failures = [];
    for (const entry of viewTitleEntries) {
      try {
        entry.el?.remove();
      } catch (error) {
        failedEntries.push(entry);
        failures.push(error);
      }
    }
    viewTitleEntries = failedEntries;
    lastTitleLayout = null;
    if (failures.length > 0) {
      throw new AggregateError(
        failures,
        'Viewer title-chip retirement was incomplete.'
      );
    }
  }

  function retireViewerCpuCaches() {
    retireRenderViewRecord(_liveRenderViewRecord);
    cachedViewMatrices.clear();
    renderParamsByView.clear();
    studioPaneStates.clear();
    overlayCtxOptionsByView.clear();
    viewDimensionLevels.clear();
    viewLayoutKeys.clear();
    viewPositionsCache.clear();
    viewDataGenerations.clear();
    viewCentroidFlags.clear();
    centroidLabels.forgetHiddenViews();
    publishedLodCertificates.clear();
    lodChangeListeners.clear();
    presentedViewStateListeners.clear();
    presentedFrameState.initialized = false;
    presentedCameraSettlement.reset();
    presentedBurstViewId = null;
    presentedLayout = null;
    presentedPaneProjections.length = 0;
    presentedLayoutListeners.clear();
    activeKeys.clear();
    _renderAllViews.length = 0;
    _renderVelocityViewIds.length = 0;
    snapshotViews.length = 0;
    snapshotViewsById.clear();
    inkColorings.clear();
    pendingSnapshotCleanupIds.clear();
    pagaPlans.clear();
    positionsArray = null;
    colorsArray = null;
    transparencyArray = null;
    pointCount = 0;
    centroidPoints.forgetLive();
    navigationModeOwnership.clear();
    viewFocusHandler = null;
    sidebarFocusPending = false;
    commitAtWheelRest.cancel();
    navigationModeChangeHandler = null;
    highlightRenderFailureHandler = null;
    smokeRenderFailureHandler = null;
    inkRenderFailureHandler = null;
    backdropLookFailureHandler = null;
    smokeSourceChangeHandler = null;
    velocityRenderFailureHandler = null;
    pagaOverlayFailureHandler = null;
    if (labelLayer) labelLayer.style.display = 'none';
    if (viewTitleLayerEl) viewTitleLayerEl.style.display = 'none';
  }

  // === Event Listeners ===
  const handleContextMenu = (e) => { e.preventDefault(); return false; };
  addEventListenerWithCleanup(canvas, 'contextmenu', handleContextMenu);

  // === LOST AND RESTORED GRAPHICS ===
  //
  // A browser may take the WebGL context away (a GPU process crash or reset,
  // a driver timeout, memory pressure). Every GPU object dies with it, but
  // nothing the viewer shows exists only on the GPU: the live cells, every
  // kept view, the highlights, the edges, the centroids and every setting
  // are held on the CPU, here or in the owners' records. So the loss is
  // answered by asking for the context back (`preventDefault`), fencing the
  // GPU owners, and, once the browser restores it, making every GPU object
  // again from what the CPU holds (`restoreLostGraphics`). Filters,
  // selections, kept views and analyses never leave the page. The app hears
  // each phase (`onGraphicsReset`): it captures the session at the loss and
  // offers Reload only if restoring fails (`app/graphics-reset-session.js`).

  /** What the GPU owners were set to, taken before they are fenced. */
  let lostGraphicsSettings = null;
  let pausedBeforeContextLoss = false;

  function captureGraphicsSettings() {
    return {
      antialiasing: sceneMsaaTarget.isEnabled(),
      showOrbitAnchor: orbitAnchorRenderer.getShowAnchor(),
      quality: currentShaderQuality,
      adaptiveLOD: hpRenderer.useAdaptiveLOD,
      frustumCulling: hpRenderer.useFrustumCulling,
      forceLOD: hpRenderer.forceLODLevel,
      cellPriority: hpRenderer.getCellPriority(),
      projectilesEnabled: false,
      edgeLayer: null,
    };
  }

  addContextEventListenerWithCleanup(canvas, 'webglcontextlost', (e) => {
    // Ask for the context back: `webglcontextrestored` rebuilds every GPU
    // object (`restoreLostGraphics`).
    e.preventDefault();
    if (webglContextLost) return;
    lostGraphicsSettings = captureGraphicsSettings();
    pausedBeforeContextLoss = renderPaused;
    webglContextLost = true;
    drawnFrameFences.length = 0;
    forgetHeldPrograms(gl);
    renderPaused = true;
    contextLossTransitioning = true;
    if (disposed && !disposalSettled) {
      disposalRequestedDuringContextLoss = true;
    }
    const contextLossFailures = [];
    const attemptContextLossStep = (operation) => {
      try {
        operation();
      } catch (error) {
        contextLossFailures.push(
          error instanceof Error
            ? error
            : Object.assign(new Error('WebGL context-loss cleanup threw a non-Error value.'), { code: 'context-loss-cleanup-failed' })
        );
      }
    };
    let projectileBuildCompletionToPublish = null;
    try {
      // Fence asynchronous work first, but defer its external completion
      // observer until every GPU owner below is fenced.
      const scheduledAnimationHandle = animationHandle;
      animationHandle = null;
      if (scheduledAnimationHandle !== null) {
        attemptContextLossStep(
          () => cancelAnimationFrame(scheduledAnimationHandle)
        );
      }
      attemptContextLossStep(() => reconcileFramePhases());
      attemptContextLossStep(() => {
        projectileBuildCompletionToPublish =
          detachPendingProjectileBuild();
      });

      // Fence every GPU owner: each drops its dead handles without a GL
      // call. Those that hold what they show on the CPU keep it for the
      // restored context (highlight tools, the edge layer).
      attemptContextLossStep(handleHpRendererContextLost);
      attemptContextLossStep(() => fullDetailFrameCost.handleContextLost());
      attemptContextLossStep(
        () => sceneMsaaTarget.handleContextLost()
      );
      attemptContextLossStep(
        () => baseLayerCache.handleContextLost()
      );
      attemptContextLossStep(
        () => heldPicture.handleContextLost()
      );
      attemptContextLossStep(
        () => pulseSampleMask.handleContextLost()
      );
      attemptContextLossStep(
        () => projectileSystem.handleContextLost()
      );
      attemptContextLossStep(
        () => orbitAnchorRenderer.handleContextLost()
      );
      attemptContextLossStep(() => smokeRenderer.handleContextLost());
      attemptContextLossStep(() => {
        if (overlayManager !== null) {
          overlayManager.handleContextLost();
        } else {
          vectorFieldOverlay?.handleContextLost?.();
        }
      });
      attemptContextLossStep(() => highlightTools?.suspendRendering());
      attemptContextLossStep(() => {
        lostGraphicsSettings.edgeLayer = edgeLayer.suspend();
      });
      attemptContextLossStep(
        invalidateViewerWebGLOwnersAfterContextLoss
      );
      // The velocity overlay keeps no CPU copy of its fields: its owner
      // draws it again on the restored context (`onGraphicsReset`).
      attemptContextLossStep(() => {
        if (overlayManager !== null) {
          overlayManager.dispose();
          overlayManager = null;
        }
        vectorFieldOverlay = null;
        // The marks and the plans are kept: the marker and the graph are
        // made again on the restored context.
        cellMarkerOverlay = null;
        pagaOverlay = null;
      });
      attemptContextLossStep(
        () => retirePointerLockLifecycle(null)
      );
      attemptContextLossStep(
        () => projectileSystem.retireContextLostUI?.()
      );

      // Every GPU owner is fenced. Observers and the notice are now safe
      // even if they synchronously request disposal.
      attemptContextLossStep(() => {
        publishProjectileBuildResult(
          projectileBuildCompletionToPublish,
          'cancelled',
          PROJECTILE_CONTEXT_LOSS_MESSAGE
        );
        projectileBuildCompletionToPublish = null;
      });
      attemptContextLossStep(() => publishGraphicsReset('lost'));
    } finally {
      contextLossTransitioning = false;
      if (disposalRequestedDuringContextLoss) {
        disposalRequestedDuringContextLoss = false;
        queueMicrotask(() => publicApi.dispose());
      }
    }
    if (contextLossFailures.length > 0) {
      const cleanupError = new AggregateError(
        contextLossFailures,
        'WebGL context loss was fenced, but cleanup was incomplete.'
      );
      try {
        console.error(
          '[Viewer] WebGL context-loss cleanup was incomplete.',
          cleanupError
        );
      } catch {
        // Diagnostics cannot reopen the lost generation.
      }
    }
  });

  /**
   * Make every GPU object again on the restored context and show what the
   * CPU holds: the live cells, each kept view with its own geometry and
   * centroids, the highlights, the edges and every setting. The owners whose
   * inputs the app computes (the smoke volume, the velocity field) are told
   * their source changed (`publishSmokeSourceChange`, `onGraphicsReset`).
   *
   * @returns {InkTargetsRefused|null} the refusal of the density ink the view
   *   was drawn in, where the restored context has no room for its targets: a
   *   look the view can do without, so everything else is restored and the
   *   caller leaves it (`leaveRefusedInk`)
   */
  function restoreLostGraphics() {
    const settings = lostGraphicsSettings;
    // Every value of the restored context is at its initial one: the shadow
    // reads them afresh, and the viewer's own are set again.
    primeGlState(gl);
    applyViewerGlState();
    sceneMsaaTarget = makeSceneMsaaTarget();
    sceneMsaaTarget.setEnabled(settings.antialiasing);
    keptBaseRecords.clear();
    maskedPaneRecords.clear();
    baseLayerCache = makeBaseLayerCache();
    heldPicture = createHeldPicture(gl);
    pulseSampleMask = createPulseSampleMask(gl);
    pulseSampleMask.prepare();
    rebuildViewerGlResources();
    backdropLooks = createBackdropLooksOwner();
    backdropLooks.setAmbientMotion(backdropAmbientMotion);
    backdropLooks.setLook(backdropLookId);
    orbitAnchorRenderer = new OrbitAnchorRenderer(gl, canvas);
    orbitAnchorRenderer.setShowAnchor(settings.showOrbitAnchor);

    hpRenderer = createHpRendererOwner();
    hpRenderer.setLayerBackground(bgColor);
    handleHpRendererContextLost = hpRenderer.handleContextLost.bind(hpRenderer);
    disposeHpRenderer = hpRenderer.dispose.bind(hpRenderer);
    hpRendererFacade = createHpRendererFacade();
    hpRenderer.setInkStrength(inkStrength);
    hpRenderer.setInkMix(inkMix);
    let refusedInk = null;
    try {
      hpRenderer.setQuality(settings.quality);
    } catch (error) {
      if (!(error instanceof InkTargetsRefused)) throw error;
      refusedInk = error;
    }
    hpRenderer.setAdaptiveLOD(settings.adaptiveLOD);
    hpRenderer.setFrustumCulling(settings.frustumCulling);
    hpRenderer.setForceLOD(settings.forceLOD);

    smokeRenderer = createSmokeOwner();
    if (Object.keys(smokeSettings.params).length > 0) smokeRenderer.setParams(smokeSettings.params);
    if (smokeSettings.resolutionScale !== null) smokeRenderer.setResolutionScale(smokeSettings.resolutionScale);
    if (smokeSettings.noiseResolution !== null) smokeRenderer.setNoiseTextureResolution(smokeSettings.noiseResolution);

    // Every per-view record that names a lost object goes; each is made
    // again on the next frame.
    overlayCtxOptionsByView.clear();
    publishedLodCertificates.clear();

    const live = viewPositionsCache.get(LIVE_VIEW_ID);
    if (positionsArray !== null && pointCount > 0 && live !== undefined) {
      hpRenderer.loadData(live.positions, colorsArray, {
        alphaValues: transparencyArray,
        dimensionLevel: live.dimension,
      });
      hpRenderer._adoptCurrentAlphasOwner(transparencyArray);
      hpRenderer.setCellPriority(settings.cellPriority);
      for (const snapshot of snapshotViews) {
        hpRenderer.createSnapshotBuffer(
          snapshot.id,
          snapshot.colors,
          snapshot.transparency,
          live.positions,
          live.dimension,
          LIVE_VIEW_ID
        );
        if (snapshot.transparency instanceof Uint8Array) {
          hpRenderer._adoptSnapshotAlphasOwner(snapshot.id, snapshot.transparency);
        }
        const record = viewPositionsCache.get(snapshot.id);
        if (record !== undefined && record.positions !== live.positions) {
          hpRenderer.updateSnapshotPositions(snapshot.id, record.positions, record.dimension);
          publishViewPositions(
            snapshot.id,
            hpRenderer.getSnapshotPositions(snapshot.id),
            record.dimension
          );
          bindViewLayout(snapshot.id, viewLayoutKeys.get(snapshot.id) ?? null);
        }
        if (snapshot.centroidPositions !== null) {
          centroidPoints.publishView(
            snapshot.id,
            snapshot.centroidPositions,
            snapshot.centroidColors
          );
        }
      }
    }
    centroidPoints.republishLive();
    // The views made again above draw their ink as before (with no cells
    // published, no kept view was made again).
    for (const [viewId, coloring] of inkColorings) {
      if (viewId === LIVE_VIEW_ID || hpRenderer.hasSnapshotBuffer(viewId)) publishInkColoring(viewId, coloring);
    }

    edgeLayer = createEdgeLayerOwner();
    if (settings.edgeLayer !== null) {
      edgeLayer.resume(settings.edgeLayer);
      useInstancedEdges = edgeLayer.hasGraph();
    }
    highlightTools?.resumeRendering(hpRenderer);
    projectileSystem = createProjectileOwner();

    publishSmokeSourceChange();
    return refusedInk;
  }

  addContextEventListenerWithCleanup(
    canvas,
    'webglcontextrestored',
    () => {
      if (!webglContextLost || disposed) return;
      let refusedInk = null;
      try {
        refusedInk = restoreLostGraphics();
      } catch (error) {
        failLostGraphics(error);
        return;
      }
      lostGraphicsSettings = null;
      webglContextLost = false;
      renderPaused = pausedBeforeContextLoss;
      // Another GPU context is measured afresh: once the viewer is usable
      // again, since the render controls turn their own choice off for it
      // through the viewer (`openFrameCostMeasurement`).
      openFrameCostMeasurement();
      // The marks and the plans were kept through the loss: the marker and
      // the graph are made again.
      try {
        publishCellMarkers();
      } catch (error) {
        reportCellMarkerFailure(error);
      }
      try {
        publishPagaPlans();
      } catch (error) {
        reportPagaOverlayFailure(error);
      }
      publishGraphicsReset('restored');
      if (refusedInk !== null) leaveRefusedInk(refusedInk);
      if (frameLoopStarted && !renderPaused) {
        invalidateFrame();
        reconcileFramePhases();
      }
    }
  );

  /**
   * The context did not come back usable: the viewer stays fenced for good
   * (as a disposed one: listeners, observers and per-view records go), and
   * its listeners hear `failed` (the app offers the session captured at the
   * loss and Reload).
   */
  function failLostGraphics(error) {
    console.error('[Viewer] The graphics could not be restored.', error);
    const failures = [];
    const attempt = (operation) => {
      try {
        operation();
      } catch (failure) {
        failures.push(failure);
      }
    };
    attempt(() => {
      // Whatever the attempt made on the context goes with it.
      handleHpRendererContextLost();
      try {
        highlightTools?.handleContextLost();
      } finally {
        // Its handles went with the context, released or not.
        highlightTools = null;
      }
      edgeLayer.abandon();
      useInstancedEdges = false;
    });
    attempt(() => retireCleanupCallbacks(eventCleanupFns, 'Viewer event-listener'));
    attempt(() => canvasResizeObserver.disconnect());
    attempt(retireViewTitleOwners);
    attempt(centroidLabels.retire);
    attempt(scaleBars.retire);
    attempt(retireViewerCpuCaches);
    attempt(() => publishGraphicsReset('failed'));
    if (failures.length > 0) {
      console.error('[Viewer] Retiring the unrestored graphics was incomplete.', new AggregateError(failures));
    }
  }

  /**
   * In grid mode, a camera press in a different view's area focuses that view,
   * so the representation picker and every other view-specific operation
   * target the view the user pressed, and the camera and navigation mode
   * become that view's. Mouse and touch presses share this so a finger in
   * multiview moves the view it touches, not whichever view last had focus.
   */
  function focusViewAtScreenPosition(clientX, clientY, commit = 'release') {
    if (viewLayoutMode !== 'grid') return;
    if (highlightTools?.isInteractionActive?.()) return;
    const clickedViewId = getViewIdAtScreenPosition(clientX, clientY);
    if (clickedViewId && clickedViewId !== focusedViewId) {
      // The camera follows the pane at once; the sidebar's switch to it
      // (`viewFocusHandler`: its legend, counts and controls) waits until the
      // gesture ends, so starting a drag or a wheel zoom in another pane
      // never waits for the sidebar to rebuild.
      transferViewFocus(clickedViewId, { saveOutgoing: true });
      publishPresentedViewStateChange('focus', focusedViewId);
      deferSidebarFocus(commit);
    }
  }

  let sidebarFocusPending = false;
  // A wheel gesture has no release: it ends when the wheel has rested this long.
  const WHEEL_GESTURE_REST_MS = 150;
  const commitAtWheelRest = debounce(() => commitSidebarFocus(), WHEEL_GESTURE_REST_MS);

  /** Publish the focused pane to the sidebar now, if a gesture deferred it. */
  function commitSidebarFocus() {
    commitAtWheelRest.cancel();
    if (!sidebarFocusPending) return;
    sidebarFocusPending = false;
    if (disposed || webglContextLost) return;
    // Notify UI (always, so dimension buttons target the focused view)
    if (viewFocusHandler) viewFocusHandler(focusedViewId);
  }

  /**
   * Defer the sidebar's switch to the focused pane to the end of the
   * gesture: the release of a press (`'release'`), or a rest of the wheel
   * (`'wheel'`).
   */
  function deferSidebarFocus(commit) {
    sidebarFocusPending = true;
    if (commit === 'wheel') commitAtWheelRest();
  }

  /** Start one camera drag at a screen point. */
  function beginCameraDrag(clientX, clientY, mode) {
    isDragging = true;
    dragMode = mode;
    lastX = clientX;
    lastY = clientY;
    lastMoveTime = performance.now();
    velocityTheta = velocityPhi = velocityPanX = velocityPanY = velocityPanZ = 0;
    lastDx = lastDy = 0;
  }

  function rotateCameraByScreenDelta(dx, dy) {
    const rotateSpeed = 0.005;
    const { xSign, ySign } = getOrbitSigns();
    theta -= dx * rotateSpeed * xSign;
    phi -= dy * rotateSpeed * ySign;
    const EPS = 0.05;
    phi = Math.max(EPS, Math.min(Math.PI - EPS, phi));
    while (theta > Math.PI * 2) theta -= Math.PI * 2;
    while (theta < 0) theta += Math.PI * 2;
  }

  /**
   * The world units one CSS pixel spans at the target's depth in the focused
   * pane (its field of view over its height): a drag moves the cells under
   * the pointer with it, in a pane of any size.
   */
  function panWorldPerCssPixel() {
    const layout = getPresentedLayout();
    if (layout === null) return 0;
    const pane = getPresentedPane(layout, shownFocusId());
    return (2 * radius * Math.tan(pane.fov / 2)) / pane.cssHeight;
  }

  function panCameraByScreenDelta(dx, dy) {
    const panSpeed = panWorldPerCssPixel();
    if (navigationMode === 'planar') {
      // Planar mode: pan in X and Y (camera looks down Z axis)
      const invertX = planarInvertAxes ? 1 : -1;
      const invertY = planarInvertAxes ? -1 : 1;
      target[0] += dx * panSpeed * invertX;
      target[1] += dy * panSpeed * invertY;
    } else {
      // Use scratch vectors to avoid per-event allocations
      vec3.sub(tempVec3d, target, eye);  // forward
      vec3.normalize(tempVec3d, tempVec3d);
      vec3.cross(tempVec3e, tempVec3d, up);  // camRight
      vec3.normalize(tempVec3e, tempVec3e);
      vec3.cross(tempVec3f, tempVec3e, tempVec3d);  // camUp
      vec3.normalize(tempVec3f, tempVec3f);
      vec3.scaleAndAdd(target, target, tempVec3e, -dx * panSpeed);
      vec3.scaleAndAdd(target, target, tempVec3f, dy * panSpeed);
    }
  }

  /** Move the camera drag in progress to a new screen point. */
  function moveCameraDrag(clientX, clientY) {
    const dx = clientX - lastX;
    const dy = clientY - lastY;
    lastDx = dx * VELOCITY_SMOOTHING + lastDx * (1 - VELOCITY_SMOOTHING);
    lastDy = dy * VELOCITY_SMOOTHING + lastDy * (1 - VELOCITY_SMOOTHING);
    lastMoveTime = performance.now();
    if (dragMode === 'rotate') {
      rotateCameraByScreenDelta(dx, dy);
    } else if (dragMode === 'pan') {
      panCameraByScreenDelta(dx, dy);
    }
    lastX = clientX;
    lastY = clientY;
  }

  /** End the camera drag in progress, handing a fast release to inertia. */
  function releaseCameraDrag() {
    if (isDragging) {
      const timeDelta = performance.now() - lastMoveTime;
      if (timeDelta < 50 && (Math.abs(lastDx) > 0.5 || Math.abs(lastDy) > 0.5)) {
        const rotateSpeed = 0.005;
        const { xSign, ySign } = getOrbitSigns();
        if (dragMode === 'rotate') {
          velocityTheta = -lastDx * rotateSpeed * 0.5 * xSign;
          velocityPhi = -lastDy * rotateSpeed * 0.5 * ySign;
        } else if (dragMode === 'pan') {
          // Use scratch vectors to avoid per-event allocations
          vec3.sub(tempVec3d, target, eye);  // forward
          vec3.normalize(tempVec3d, tempVec3d);
          vec3.cross(tempVec3e, tempVec3d, up);  // camRight
          vec3.normalize(tempVec3e, tempVec3e);
          vec3.cross(tempVec3f, tempVec3e, tempVec3d);  // camUp
          vec3.normalize(tempVec3f, tempVec3f);
          const panSpeed = panWorldPerCssPixel() * 0.5;
          velocityPanX = -lastDx * panSpeed * tempVec3e[0] + lastDy * panSpeed * tempVec3f[0];
          velocityPanY = -lastDx * panSpeed * tempVec3e[1] + lastDy * panSpeed * tempVec3f[1];
          velocityPanZ = -lastDx * panSpeed * tempVec3e[2] + lastDy * panSpeed * tempVec3f[2];
        }
      }
    }
    isDragging = false;
  }

  /** Save the live camera to the focused view. */
  function saveFocusedViewCamera() {
    setViewCameraState(focusedViewId, getCurrentCameraStateInternal());
  }

  /**
   * The pane a projectile is aimed in, captured at the press: its render
   * rectangle, the exact projection it is drawn with, and its camera. The
   * shot keeps this pane for its whole charge, so it leaves from the pane it
   * was aimed in even if the pointer strays across a pane edge.
   */
  function captureProjectileViewport(clientX, clientY) {
    const vpInfo = getViewportInfoAtScreen(clientX, clientY);
    if (vpInfo === -1) return null;
    // Use getCameraForView which correctly handles non-focused views via cached view matrix
    const { position: cameraPosition, axes: cameraAxes } = getCameraForView(vpInfo.viewId);
    return {
      viewId: vpInfo.viewId,
      vpWidth: vpInfo.vpWidth,
      vpHeight: vpInfo.vpHeight,
      vpOffsetX: vpInfo.vpOffsetX,
      vpOffsetY: vpInfo.vpOffsetY,
      vpAspect: vpInfo.vpAspect,
      projectionMatrix: vpInfo.projectionMatrix,
      projectionCenterNdcX: vpInfo.projectionCenterNdcX,
      cameraPosition,
      cameraAxes
    };
  }

  // A camera press with the mouse captures the pointer until it is released:
  // a drag that crosses the sidebar or a plot keeps going to the canvas, so
  // the page does not hit-test hover styles and plot tooltips under it at
  // every move (the release ends the capture by itself). Selection gestures
  // are not captured: where they are let go decides whether they commit.
  let lastMousePointerId = null;
  addPageInputListenerWithCleanup(canvas, 'pointerdown', (e) => {
    if (e.pointerType === 'mouse') lastMousePointerId = e.pointerId;
    // The plot is the pointer's now: a box the keys draw is let go.
    if (keyboardBox.abandon()) invalidateFrame();
  });
  function captureCameraPointer() {
    if (lastMousePointerId === null || typeof canvas.setPointerCapture !== 'function') return;
    try {
      canvas.setPointerCapture(lastMousePointerId);
    } catch {
      // The pointer is gone already; there is nothing to capture.
    }
  }

  addEventListenerWithCleanup(canvas, 'mousedown', (e) => {
    // While strokes are armed a primary press on a pane draws one
    // (`stroke-gesture.js`), and no press starts a selection gesture; a press
    // while one is drawn is part of it. Under a pointer lock the pointer
    // does not move on the screen, so a press there stays the camera's.
    // Every press keeps its default, which focuses the plot (`#glcanvas` is a
    // control): the keys after a gesture are the plot's, and Ctrl/⌘+Z undoes
    // it, not a field typed in before. The plot selects no text
    // (`user-select: none`).
    if (strokes.isDrawing()) return;
    if (
      e.button === 0 && !pointerLockActive && strokes.press({
        pointerId: lastMousePointerId ?? -1, pointerType: 'mouse', clientX: e.clientX, clientY: e.clientY,
      })
    ) {
      return;
    }
    // While a cell pick is armed a press is a camera press, never a
    // selection gesture, and its primary button may be the click that picks
    // (`cell-pick-gesture.js`).
    const picking = cellPick.isArmed();
    if (picking) {
      if (e.button === 0) {
        cellPick.press({
          pointerId: lastMousePointerId ?? -1, pointerType: 'mouse', x: e.clientX, y: e.clientY, locked: pointerLockActive,
        });
      }
    } else if (!strokes.isArmed() && highlightTools && highlightTools.handlePointerDown(e)) {
      return;
    }
    captureCameraPointer();

    focusViewAtScreenPosition(e.clientX, e.clientY);

    if (navigationMode === 'free') {
      // A press of an armed pick neither charges a shot nor asks for the
      // pointer lock: it looks around, and a click picks.
      const wantsShot = e.button === 0 && !picking;
      // Only request pointer lock if user has enabled it via checkbox
      if (pointerLockEnabled && !pointerLockActive && !picking) {
        // Pointer lock enabled but not yet active - request it and queue the shot
        // Capture viewport info NOW (before pointer lock changes cursor behavior)
        if (wantsShot) {
          pendingShotViewportInfo = captureProjectileViewport(
            e.clientX,
            e.clientY
          );
        }
        pendingShot = pendingShot || wantsShot;
        requestPointerLockOwned();
      } else {
        // Either pointer lock is disabled, or already active - use normal mouse look
        lookActive = true;
        lastX = e.clientX;
        lastY = e.clientY;
        if (wantsShot) {
          // Start charging instead of firing immediately
          const shotViewport = captureProjectileViewport(e.clientX, e.clientY);
          if (shotViewport !== null) {
            projectileSystem.startCharging(shotViewport);
          }
        }
      }
      canvas.classList.add('dragging');
      canvas.style.cursor = pointerLockActive ? 'none' : 'crosshair';
      return;
    }
    if (navigationMode === 'planar') {
      // Planar mode: always pan (no rotation)
      beginCameraDrag(e.clientX, e.clientY, 'pan');
      canvas.style.cursor = 'move';
    } else if (e.button === 2 || e.shiftKey) {
      beginCameraDrag(e.clientX, e.clientY, 'pan');
      canvas.style.cursor = 'move';
    } else {
      beginCameraDrag(e.clientX, e.clientY, 'rotate');
      canvas.style.cursor = 'grabbing';
    }
    canvas.classList.add('dragging');
  });

  const handleMouseUp = (e) => {
    // The press that focused a pane has ended: the sidebar follows now.
    if (sidebarFocusPending && !commitAtWheelRest.pending) commitSidebarFocus();
    // A stroke ends where its button is let go, wherever that is.
    if (e.button === 0 && strokes.release(lastMousePointerId ?? -1, e.clientX, e.clientY)) return;
    // A click of an armed pick takes the cell under the release (under a
    // pointer lock, under the crosshair) against the camera as it is now,
    // before the release hands the camera any inertia.
    if (e.button === 0 && cellPick.release(lastMousePointerId ?? -1, e.clientX, e.clientY)) {
      const point = pointerLockActive ? lockedPickPoint() : { x: e.clientX, y: e.clientY };
      if (point === null) cellPick.take(null);
      else takeCellPickAt(point.x, point.y);
    }
    // A box drawn by keys ends by a key, not by a click elsewhere on the page.
    if (!keyboardBox.isDrawing() && highlightTools && highlightTools.handlePointerUp(e.target)) {
      invalidateFrame();
      return;
    }
    // A release ends a gesture the viewer owns: a drag, a look, a charged
    // shot. Anywhere else on the page (a click in the sidebar) it changes
    // nothing drawn, and redrawing the scene for a settle window after every
    // such click would be a full GPU pass per frame for nothing.
    if (isDragging || lookActive || projectileSystem.isCharging()) {
      invalidateFrame();
    }

    // Fire charged projectile on release, from the pane it was charged in
    // (captured at the press; under pointer lock the cursor no longer moves).
    if (projectileSystem.isCharging() && e.button === 0) {
      projectileSystem.stopChargingAndFire({
        navigationMode,
        pointerLockActive,
        viewportInfo: projectileSystem.getChargeViewportInfo()
      });

      // Clear stored viewport info after firing
      pendingShotViewportInfo = null;
    }

    if (navigationMode === 'free') {
      // Keep looking active while pointer lock is held; only stop drag-look when not locked
      if (!pointerLockActive) {
        lookActive = false;
        canvas.classList.remove('dragging');
        canvas.style.cursor = 'crosshair';
      } else {
        canvas.classList.add('dragging');
        canvas.style.cursor = 'none';
      }
      isDragging = false;
      return;
    }
    releaseCameraDrag();
    canvas.classList.remove('dragging');
    updateSelectionCursor();

    // Save camera state to active view when unlocked
    saveFocusedViewCamera();
  };
  addPageInputListenerWithCleanup(window, 'mouseup', handleMouseUp);

  const handleMouseMove = (e) => {
    // Always track cursor position for aiming (when not in pointer lock)
    if (!pointerLockActive) {
      cursorX = e.clientX;
      cursorY = e.clientY;
    }
    cellPick.move(lastMousePointerId ?? -1, e.clientX, e.clientY, e.movementX ?? 0, e.movementY ?? 0);
    if (strokes.isDrawing()) {
      // No button held: the release landed where the page could not see it
      // (another window), and the stroke is not the person's any more.
      if (e.buttons === 0) strokes.abandon();
      else strokes.move(lastMousePointerId ?? -1, e.clientX, e.clientY);
      return;
    }

    // A selection gesture's move asks for no frame: its path, ring or rays
    // are drawn on the selection overlay (a 2D canvas over the scene), and
    // its preview reaches the scene through `updateHighlight`, which redraws
    // only when the highlighted cells changed. A frame per move redrew every
    // pane for cells already shown, and where a frame takes a second the
    // pointer's next move waits for it.
    // A box drawn by keys is moved by them alone.
    if (keyboardBox.isDrawing()) return;
    if (highlightTools && highlightTools.handlePointerMove(e)) return;

    if (navigationMode === 'free') {
      if (!lookActive) return;
      if (!pointerLockActive && e.buttons === 0) {
        // The release landed where the page could not see it, as for a drag
        // below: the look ends, and its camera settles.
        invalidateFrame();
        lookActive = false;
        canvas.classList.remove('dragging');
        canvas.style.cursor = 'crosshair';
        return;
      }
      invalidateCameraFrame();
      const dx = pointerLockActive ? e.movementX : (e.clientX - lastX);
      const dy = pointerLockActive ? e.movementY : (e.clientY - lastY);
      const invertX = invertLookX ? -1 : 1;
      const invertY = invertLookY ? -1 : 1;
      freeflyYaw += dx * lookSensitivity * invertX;
      freeflyPitch -= dy * lookSensitivity * invertY;
      const PITCH_EPS = 0.001;
      const MAX_PITCH = Math.PI / 2 - PITCH_EPS;
      freeflyPitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, freeflyPitch));
      if (!pointerLockActive) {
        lastX = e.clientX;
        lastY = e.clientY;
      }
      return;
    }
    if (!isDragging) return;
    if (e.buttons === 0) {
      invalidateFrame();
      // The release landed where the page could not see it (another window, a
      // system overlay). End the drag, without inertia, instead of steering
      // the camera with no button held.
      isDragging = false;
      velocityTheta = velocityPhi = velocityPanX = velocityPanY = velocityPanZ = 0;
      canvas.classList.remove('dragging');
      updateSelectionCursor();
      return;
    }
    invalidateCameraFrame();
    moveCameraDrag(e.clientX, e.clientY);
  };
  addPageInputListenerWithCleanup(window, 'mousemove', handleMouseMove);

  // Invalidates only when the wheel moved the camera (a free-fly wheel, or
  // one against a zoom limit, changes nothing and draws nothing).
  addPageInputListenerWithCleanup(canvas, 'wheel', (e) => {
    e.preventDefault();
    // The wheel zooms the pane under the cursor, as a press would act on it.
    const previousFocus = focusedViewId;
    focusViewAtScreenPosition(e.clientX, e.clientY, 'wheel');
    if (focusedViewId !== previousFocus) invalidateFrame();
    else if (sidebarFocusPending && commitAtWheelRest.pending) {
      // Still wheeling: the gesture's end moves on.
      commitAtWheelRest();
    }
    if (navigationMode === 'free') {
      return;
    }
    let delta = e.deltaY;
    if (e.deltaMode === 1) delta *= 16;
    else if (e.deltaMode === 2) delta *= 100;
    delta = Math.max(-100, Math.min(100, delta));
    const sensitivity = 0.001 * targetRadius;
    const oldRadius = targetRadius;
    targetRadius += delta * sensitivity;
    targetRadius = Math.max(minOrbitRadius, Math.min(100.0, targetRadius));
    if (targetRadius === oldRadius) return;
    invalidateCameraFrame();

    // Planar zoom-to-cursor: adjust target so cursor stays at same world position
    const vpInfo = navigationMode === 'planar' && planarZoomToCursor
      ? getViewportInfoAtScreen(e.clientX, e.clientY)
      : -1;
    if (vpInfo !== -1) {
      // Pane-local coordinates of the pane under the cursor, which the wheel
      // has just focused, against the projection that pane is drawn with.
      // Normalized device coords (-1 to 1) relative to the viewport
      const rawNdcX = (vpInfo.vpLocalX / vpInfo.vpWidth) * 2 - 1;
      const ndcX = rawNdcX - vpInfo.projectionCenterNdcX;
      const ndcY = -((vpInfo.vpLocalY / vpInfo.vpHeight) * 2 - 1);
      // In planar mode with perspective, calculate world offset at target plane
      const aspect = vpInfo.vpAspect;
      const halfHeight = oldRadius * Math.tan(vpInfo.fov / 2);
      const halfWidth = halfHeight * aspect;
      // World position under cursor before zoom (X and Y plane)
      const worldX = target[0] + ndcX * halfWidth;
      const worldY = target[1] + ndcY * halfHeight;
      // After zoom, recalculate what the new half extents would be
      const newHalfHeight = targetRadius * Math.tan(vpInfo.fov / 2);
      const newHalfWidth = newHalfHeight * aspect;
      // Adjust target so that worldX, worldY stays under cursor
      target[0] = worldX - ndcX * newHalfWidth;
      target[1] = worldY - ndcY * newHalfHeight;
      // Make zoom instant to avoid wobble from smooth interpolation
      radius = targetRadius;
    }

    // Save the camera to the focused view.
    setViewCameraState(focusedViewId, getCurrentCameraStateInternal());
  }, { passive: false });

  function updateSelectionCursor() {
    if (highlightTools) {
      highlightTools.updateSelectionCursor();
    }
  }

  const handleAltKeyDown = (e) => {
    if (!isPageKey(e)) return;
    if (e.key === 'Alt') {
      invalidateFrame();
      highlightTools?.handleAltKeyDown?.();
    }
  };
  addPageInputListenerWithCleanup(window, 'keydown', handleAltKeyDown);

  // Escape while strokes are armed cancels the stroke under way, else ends
  // the strokes. It runs in the capture phase on the window, before the
  // page's own Escape (select mode's), and is stopped there, so it does
  // nothing else; a dialog or a field keeps its own (`isPageEscape`).
  const handleStrokesEscape = (e) => {
    if (!strokes.isArmed() || !isPageEscape(e)) return;
    if (!strokes.escape()) return;
    e.preventDefault();
    e.stopPropagation();
  };
  addPageInputListenerWithCleanup(window, 'keydown', handleStrokesEscape, true);

  // The Box tool by keys on the focused plot (`keyboard-box.js`): Enter
  // presses a corner at the focused pane's centre, where the crosshair of
  // `lockedPickPoint` sits, and the arrows keep the other corner inside the
  // part of that pane on screen (clear of the sidebar). It runs in the
  // capture phase, before the page's Escape (select mode's), so Esc abandons
  // a box in flight before it cancels the selection.
  function boxKeyStart() {
    const point = lockedPickPoint();
    if (point === null) return null;
    const pane = getPresentedLayout().panes.find(candidate => candidate.viewId === shownFocusId());
    const rect = canvas.getBoundingClientRect();
    const left = rect.left + pane.visibleCssLeft;
    const top = rect.top + pane.visibleCssTop;
    return { ...point, left, top, right: left + pane.visibleCssWidth - 1, bottom: top + pane.visibleCssHeight - 1 };
  }
  const keyboardBox = createKeyboardBox({
    tools: () => (highlightTools && !strokes.isArmed() && !cellPick.isArmed() ? highlightTools : null),
    start: boxKeyStart,
  });
  const handleBoxKeys = (e) => {
    if (e.target !== canvas || !isPageKey(e)) return;
    if (!keyboardBox.handleKeyDown(e)) return;
    e.preventDefault();
    e.stopPropagation();
    invalidateFrame();
  };
  addPageInputListenerWithCleanup(window, 'keydown', handleBoxKeys, true);
  // The focus left the plot (Tab, a click elsewhere): no key ends the box any more.
  addPageInputListenerWithCleanup(canvas, 'blur', () => {
    if (keyboardBox.abandon()) invalidateFrame();
  });

  // Letting Alt go ends what it armed wherever focus is now: Alt pressed on
  // the canvas and released in a field would otherwise stay armed.
  const handleAltKeyUp = (e) => {
    if (e.key === 'Alt') {
      invalidateFrame();
      highlightTools?.handleAltKeyUp?.();
    }
  };
  addPageInputListenerWithCleanup(window, 'keyup', handleAltKeyUp);

  // Losing focus ends the input the page will never see released: an Alt-armed
  // or in-progress selection (Alt may be let go elsewhere) and held navigation
  // keys. Focus also moves for reasons that change nothing (another window, a
  // system dialog), so the frame is redrawn only when one of those was live:
  // a blanket invalidation redrew the scene for a whole settle window on every
  // focus change.
  const handleWindowBlur = () => {
    const interactionWasLive = highlightTools?.isInteractionActive?.() === true;
    highlightTools?.handleWindowBlur?.();
    strokes.abandon();
    if (interactionWasLive) invalidateFrame();
    releaseHeldKeys();
  };
  addPageInputListenerWithCleanup(window, 'blur', handleWindowBlur);

  function publishPointerLockState(active, errorMessage) {
    if (pointerLockChangeHandler !== null) {
      pointerLockChangeHandler(active, errorMessage);
    }
  }

  function clearPointerLockIntent(errorMessage = null) {
    pointerLockRequestGeneration += 1;
    pointerLockRequestPending = false;
    pointerLockActive = false;
    pointerLockEnabled = false;
    lookActive = false;
    pendingShot = false;
    pendingShotViewportInfo = null;
    projectileSystem.cancelCharging();
    canvas.classList.remove('dragging');
    if (navigationMode === 'free') {
      canvas.style.cursor = 'crosshair';
    } else {
      updateSelectionCursor();
    }
    publishPointerLockState(false, errorMessage);
  }

  function retirePointerLockLifecycle(errorMessage = null) {
    // Detach semantic state and the observer before any user-observable DOM
    // or browser callback can re-enter the viewer.
    pointerLockRequestGeneration += 1;
    pointerLockRequestPending = false;
    pointerLockActive = false;
    pointerLockEnabled = false;
    lookActive = false;
    pendingShot = false;
    pendingShotViewportInfo = null;
    activeKeys.clear();
    const handler = pointerLockChangeHandler;
    pointerLockChangeHandler = null;

    const failures = [];
    const attempt = operation => {
      try {
        operation();
      } catch (error) {
        failures.push(error);
      }
    };
    attempt(() => projectileSystem.cancelCharging());
    attempt(() => {
      canvas.classList.remove('dragging', 'free-nav', 'planar-nav');
    });
    attempt(() => {
      canvas.style.cursor = '';
    });
    attempt(() => {
      if (
        document.pointerLockElement === canvas &&
        typeof document.exitPointerLock === 'function'
      ) {
        const result = document.exitPointerLock();
        if (result?.catch) {
          result.catch((error) => {
            try {
              console.error(
                '[Viewer] Pointer-lock exit failed during terminal cleanup.',
                error
              );
            } catch {
              // The synchronous lifecycle is already terminal.
            }
          });
        }
      }
    });
    attempt(() => handler?.(false, errorMessage));
    if (failures.length > 0) {
      throw new AggregateError(
        failures,
        'Pointer-lock retirement was incomplete.'
      );
    }
  }

  function requestPointerLockOwned() {
    if (typeof canvas.requestPointerLock !== 'function') {
      clearPointerLockIntent(
        'Pointer lock is unavailable in this browser or platform context.'
      );
      return;
    }
    if (pointerLockRequestPending || pointerLockActive) return;
    const generation = pointerLockRequestGeneration + 1;
    pointerLockRequestGeneration = generation;
    pointerLockRequestPending = true;
    let result;
    try {
      result = canvas.requestPointerLock();
    } catch (error) {
      clearPointerLockIntent(
        `Pointer lock request failed: ${error instanceof Error ? error.message : String(error)}`
      );
      return;
    }
    if (result === undefined) return;
    if (
      result === null ||
      typeof result !== 'object' ||
      typeof result.then !== 'function'
    ) {
      clearPointerLockIntent(
        'Pointer lock returned an invalid browser request result.'
      );
      return;
    }
    result.catch((error) => {
      if (
        generation !== pointerLockRequestGeneration ||
        pointerLockActive
      ) {
        return;
      }
      clearPointerLockIntent(
        `Pointer lock request failed: ${error instanceof Error ? error.message : String(error)}`
      );
    });
  }

  function publishProjectileBuildResult(completion, status, message) {
    if (completion === null) return;
    try {
      completion(Object.freeze({ status, message }));
    } catch (error) {
      // Completion callbacks observe an already committed/fenced generation.
      // They cannot roll renderer or viewer ownership back.
      try {
        console.error(
          '[Viewer] Projectile preparation observer failed.',
          error
        );
      } catch {
        // Optional diagnostics are never authoritative.
      }
    }
  }

  function isWebGLContextLostForAsyncCommit() {
    if (webglContextLost) return true;
    try {
      return gl.isContextLost() === true;
    } catch {
      // A context whose loss state is no longer queryable is not safe for a
      // new GPU-backed publication. The later context event still owns the
      // complete terminal cleanup graph.
      return true;
    }
  }

  function publishProjectileContextLossCancellation(completion) {
    projectileSystem.setEnabled(false);
    publishProjectileBuildResult(
      completion,
      'cancelled',
      PROJECTILE_CONTEXT_LOSS_MESSAGE
    );
  }

  function settleProjectileBuildAsReady(completion) {
    // Some engines publish physical loss through isContextLost() before they
    // dispatch webglcontextlost. Fence both sides of the local enable commit so
    // that pre-event window can never escape as a successful preparation.
    if (isWebGLContextLostForAsyncCommit()) {
      publishProjectileContextLossCancellation(completion);
      return false;
    }
    projectileSystem.setEnabled(true);
    if (isWebGLContextLostForAsyncCommit()) {
      publishProjectileContextLossCancellation(completion);
      return false;
    }
    publishProjectileBuildResult(completion, 'ready', null);
    return true;
  }

  function detachPendingProjectileBuild() {
    projectileBuildGeneration += 1;
    const completion = projectileBuildCompletion;
    projectileBuildCompletion = null;
    return completion;
  }

  function cancelPendingProjectileBuild(message) {
    const completion = detachPendingProjectileBuild();
    publishProjectileBuildResult(completion, 'cancelled', message);
  }

  function handlePointerLockChange() {
    pointerLockActive = document.pointerLockElement === canvas;
    if (pointerLockActive) {
      pointerLockRequestPending = false;
      lookActive = true;
      if (typeof canvas.focus === 'function') {
        canvas.focus();
      }
      canvas.classList.add('dragging');
      canvas.style.cursor = 'none';
      if (pendingShot && pendingShotViewportInfo) {
        // Start charging when pointer lock activates (fire on mouseup)
        // Use the viewport info captured at click time (correct view's camera)
        projectileSystem.startCharging(pendingShotViewportInfo);
        pendingShot = false;
      }
    } else {
      clearPointerLockIntent(null);
      return;
    }
    publishPointerLockState(true, null);
  }

  addEventListenerWithCleanup(document, 'pointerlockchange', handlePointerLockChange);
  const handlePointerLockError = () => {
    clearPointerLockIntent('The browser rejected the pointer lock request.');
  };
  addEventListenerWithCleanup(document, 'pointerlockerror', handlePointerLockError);

  const handleNavigationKeyDown = (e) => {
    if (!isPageKey(e)) return;
    invalidateFrame();
    const code = e.code;
    if (pointerLockActive && code === 'Escape') {
      if (document.exitPointerLock) document.exitPointerLock();
      clearPointerLockIntent(null);
      return;
    }
    if (!NAVIGATION_KEY_CODES.has(code)) return;
    // A Cmd or Ctrl chord is a browser or system shortcut (Cmd+Minus, the
    // screenshot keys), not navigation, and macOS sends no keyup for a key
    // pressed while Cmd is held.
    if (e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    activeKeys.press(code, e.timeStamp);
    // A held key moves the camera every frame: the loop must be running.
    ensureFrameScheduled();
  };
  addPageInputListenerWithCleanup(window, 'keydown', handleNavigationKeyDown);

  const handleKeyUp = (e) => {
    // Releasing a held key ends its acceleration; the inertia it leaves keeps
    // the frame drawing through sceneAnimationCause().
    if (activeKeys.release(e.code, e.timeStamp)) invalidateFrame();
    // Keys released while Cmd was held never sent their keyup on macOS.
    if (e.key === 'Meta') releaseHeldKeys();
  };
  addPageInputListenerWithCleanup(window, 'keyup', handleKeyUp);
  // A key released while the page was hidden never sends its keyup either.
  // (Blur releases them too, in handleWindowBlur.)
  const handleHeldKeysVisibility = () => {
    if (document.visibilityState === 'hidden') releaseHeldKeys();
  };
  addPageInputListenerWithCleanup(document, 'visibilitychange', handleHeldKeysVisibility);

  // === Touch and pen input ===
  //
  // Fingers and pens arrive as PointerEvents; the mouse keeps the mouse
  // listeners above. Both feed the same highlight pipeline, so a finger arms a
  // selection gesture under exactly the rule an Alt press does
  // (`resolveSelectionGestureCombine`): with select mode on, or a pen pressed
  // with Alt held, one pointer runs the active tool. Otherwise one pointer
  // orbits (pans in planar mode), and two pointers pinch to zoom and move their
  // midpoint to pan, whatever select mode says. A second pointer landing
  // during a selection abandons it rather than committing a half-drawn shape.
  //
  // `touch-action: none` on the canvas keeps the browser from claiming these
  // pointers for page scrolling or zoom, and canceling the press keeps it
  // from replaying the touch as mouse events the mouse path would also act on.
  // A touch pointer is implicitly captured by the canvas it lands on, so its
  // moves and release keep arriving here even over the sidebar; that is why
  // the release is located with `elementFromPoint` rather than by its target.
  const touchPointers = new Map();
  /** @type {'idle'|'select'|'stroke'|'camera'|'two-pointer'|'spent'} */
  let touchGesture = 'idle';
  let selectPointerId = null;
  let twoPointerLast = null;

  /**
   * Whether a gesture that moves the camera is held now: a mouse or one-finger
   * drag, a two-finger pinch, a free-fly look with a button down, or a camera
   * key down. Each one's release asks for a frame, so the camera settles after
   * it. A look under the pointer lock is not held: the pointer moves the
   * camera with no button down, and nothing ever releases it.
   */
  function isCameraGestureHeld() {
    return (
      isDragging ||
      touchGesture === 'camera' ||
      touchGesture === 'two-pointer' ||
      (lookActive && !pointerLockActive) ||
      isMovementKeyHeld()
    );
  }

  function measureTwoPointers() {
    const [a, b] = touchPointers.values();
    const dx = a.x - b.x;
    const dy = a.y - b.y;
    return {
      dist: Math.sqrt(dx * dx + dy * dy),
      midX: (a.x + b.x) / 2,
      midY: (a.y + b.y) / 2
    };
  }

  function beginOnePointerGesture(e) {
    if (strokes.press({ pointerId: e.pointerId, pointerType: e.pointerType, clientX: e.clientX, clientY: e.clientY })) {
      touchGesture = 'stroke';
      return;
    }
    if (cellPick.isArmed()) {
      // A finger or pen of an armed pick: a camera gesture, whose tap picks.
      cellPick.press({ pointerId: e.pointerId, pointerType: e.pointerType, x: e.clientX, y: e.clientY, locked: false });
    } else if (!strokes.isArmed() && highlightTools && highlightTools.handlePointerDown(e)) {
      touchGesture = 'select';
      selectPointerId = e.pointerId;
      return;
    }
    if (navigationMode === 'free') {
      touchGesture = 'spent';
      return;
    }
    focusViewAtScreenPosition(e.clientX, e.clientY);
    // Planar mode: always pan (no rotation)
    beginCameraDrag(
      e.clientX,
      e.clientY,
      navigationMode === 'planar' ? 'pan' : 'rotate'
    );
    touchGesture = 'camera';
  }

  function beginTwoPointerGesture() {
    // A second pointer makes a pinch of the press: nothing is picked or
    // drawn from it.
    cellPick.abandonPress();
    strokes.abandon();
    if (touchGesture === 'select') {
      highlightTools.interruptPointerGesture();
      selectPointerId = null;
    }
    isDragging = false;
    velocityTheta = velocityPhi = velocityPanX = velocityPanY = velocityPanZ = 0;
    lastDx = lastDy = 0;
    if (navigationMode === 'free') {
      touchGesture = 'spent';
      return;
    }
    touchGesture = 'two-pointer';
    twoPointerLast = measureTwoPointers();
  }

  addPageInputListenerWithCleanup(canvas, 'pointerdown', (e) => {
    if (e.pointerType === 'mouse') return;
    invalidateFrame();
    e.preventDefault();
    touchPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touchPointers.size === 1) {
      beginOnePointerGesture(e);
    } else if (touchPointers.size === 2) {
      beginTwoPointerGesture();
    }
  }, { passive: false });

  addPageInputListenerWithCleanup(canvas, 'pointermove', (e) => {
    if (e.pointerType === 'mouse') return;
    const pointer = touchPointers.get(e.pointerId);
    if (pointer === undefined) return;
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    cellPick.move(e.pointerId, e.clientX, e.clientY, 0, 0);
    if (touchGesture === 'stroke') {
      strokes.move(e.pointerId, e.clientX, e.clientY);
      return;
    }
    if (touchGesture === 'select') {
      // Asks for no frame, as the mouse's selection move (`handleMouseMove`).
      if (e.pointerId === selectPointerId) highlightTools.handlePointerMove(e);
      return;
    }
    // A camera gesture moves only its pane's camera.
    invalidateCameraFrame();
    if (touchGesture === 'camera') {
      moveCameraDrag(e.clientX, e.clientY);
    } else if (touchGesture === 'two-pointer' && touchPointers.size >= 2) {
      const next = measureTwoPointers();
      if (twoPointerLast.dist > 0 && next.dist > 0) {
        targetRadius *= twoPointerLast.dist / next.dist;
        targetRadius = Math.max(minOrbitRadius, Math.min(100.0, targetRadius));
      }
      panCameraByScreenDelta(
        next.midX - twoPointerLast.midX,
        next.midY - twoPointerLast.midY
      );
      twoPointerLast = next;
    }
  });

  const handleTouchPointerEnd = (e) => {
    if (e.pointerType === 'mouse') return;
    if (!touchPointers.has(e.pointerId)) return;
    invalidateFrame();
    touchPointers.delete(e.pointerId);
    // A tap of an armed pick takes the cell under where it was let go.
    if (e.type === 'pointercancel') cellPick.abandonPress();
    else if (cellPick.release(e.pointerId, e.clientX, e.clientY)) takeCellPickAt(e.clientX, e.clientY);
    if (touchGesture === 'stroke') {
      if (e.type === 'pointercancel') strokes.abandon();
      else strokes.release(e.pointerId, e.clientX, e.clientY);
      touchGesture = 'spent';
    } else if (touchGesture === 'select' && e.pointerId === selectPointerId) {
      selectPointerId = null;
      if (e.type === 'pointercancel') {
        highlightTools.interruptPointerGesture();
      } else {
        highlightTools.handlePointerUp(
          canvas.ownerDocument.elementFromPoint(e.clientX, e.clientY)
        );
      }
      touchGesture = 'spent';
    } else if (touchGesture === 'camera') {
      if (e.type === 'pointercancel') isDragging = false;
      else releaseCameraDrag();
      saveFocusedViewCamera();
      touchGesture = 'spent';
    } else if (touchGesture === 'two-pointer' && touchPointers.size < 2) {
      twoPointerLast = null;
      saveFocusedViewCamera();
      touchGesture = 'spent';
    }
    // Lifting fingers one at a time never turns what is left of a gesture
    // into a new one: the next gesture starts when every finger is up.
    if (touchPointers.size === 0) {
      touchGesture = 'idle';
      if (sidebarFocusPending && !commitAtWheelRest.pending) commitSidebarFocus();
    }
  };
  addPageInputListenerWithCleanup(canvas, 'pointerup', handleTouchPointerEnd);
  addPageInputListenerWithCleanup(canvas, 'pointercancel', handleTouchPointerEnd);

  // === Helper Functions ===
  function computePointBoundsFromPositions(positions, dimension) {
    projectileSystem.computePointBoundsFromPositions(positions, dimension);
  }

  function getFreeflyAxes() {
    // Reuse preallocated scratch vectors to avoid per-frame allocations
    vec3.set(_freeflyForward,
      Math.cos(freeflyPitch) * Math.cos(freeflyYaw),
      Math.sin(freeflyPitch),
      Math.cos(freeflyPitch) * Math.sin(freeflyYaw)
    );
    vec3.normalize(_freeflyForward, _freeflyForward);
    vec3.cross(_freeflyRight, _freeflyForward, _freeflyWorldUp);
    if (vec3.length(_freeflyRight) < 1e-6) vec3.set(_freeflyRight, 1, 0, 0);
    vec3.normalize(_freeflyRight, _freeflyRight);
    vec3.cross(_freeflyUp, _freeflyRight, _freeflyForward);
    vec3.normalize(_freeflyUp, _freeflyUp);
    return _freeflyAxes;
  }

  // Extract camera position and axes from a view matrix (for multiview projectile support)
  // This is more reliable than camera state for non-focused views since view matrices
  // are always correctly computed during rendering
  function getCameraFromViewMatrix(viewMatrixArr) {
    if (!viewMatrixArr) return null;
    // Invert the view matrix to get camera world transform
    const invView = mat4.create();
    if (!mat4.invert(invView, viewMatrixArr)) return null;
    // Camera position is the translation component of the inverted view matrix
    const position = vec3.fromValues(invView[12], invView[13], invView[14]);
    // Extract axes from the inverted view matrix (camera's world orientation)
    // Column 0 = right, Column 1 = up, Column 2 = forward (negated in view space)
    const right = vec3.fromValues(invView[0], invView[1], invView[2]);
    const upVec = vec3.fromValues(invView[4], invView[5], invView[6]);
    const forward = vec3.fromValues(-invView[8], -invView[9], -invView[10]);
    vec3.normalize(right, right);
    vec3.normalize(upVec, upVec);
    vec3.normalize(forward, forward);
    return { position, axes: { forward, right, upVec } };
  }

  // Compute camera position and axes from a camera state (for multiview projectile support)
  function getCameraFromState(camState) {
    const exactState = assertCameraState(
      camState,
      'Per-view projectile camera state'
    );
    const exactViewMatrix = mat4.create();
    computeViewMatrixFromState(exactState, exactViewMatrix);
    const exactCamera = getCameraFromViewMatrix(exactViewMatrix);
    if (exactCamera === null) {
      throw Object.assign(new Error('Per-view camera matrix is not invertible.'), { code: 'view-camera-matrix' });
    }
    return exactCamera;
  }

  // Get camera position and axes for a specific view (multiview support)
  // Uses cached view matrix for non-focused views (more reliable than camera state)
  function getCameraForView(viewId) {
    const vid = assertViewId(viewId);
    const isFocused = vid === assertViewId(focusedViewId);
    // The focused view and its linked followers use the global state.
    if (isFocused || cameraFollowers.has(vid)) {
      return { position: freeflyPosition, axes: getFreeflyAxes() };
    }
    // For non-focused views, try cached view matrix first (most reliable)
    const cached = cachedViewMatrices.get(vid);
    if (cached && cached.viewMatrix) {
      const fromMatrix = getCameraFromViewMatrix(cached.viewMatrix);
      if (fromMatrix === null) {
        throw Object.assign(new Error(
          `Cached camera matrix for view "${vid}" is not invertible.`
        ), { code: 'view-camera-matrix' });
      }
      return fromMatrix;
    }
    // Derive from the exact published camera state when the matrix cache is cold.
    const camState = getViewCameraState(vid);
    return getCameraFromState(camState);
  }

  function updateFreefly(dt) {
    const { forward, right, upVec } = getFreeflyAxes();
    // Use scratch vector to avoid per-frame allocation
    vec3.set(_freeflyMove, 0, 0, 0);
    // Each direction weighs the share of the frame its key was held; the
    // camera accelerates for the longest of them.
    const forwardShare = keyShare('forward');
    const backShare = keyShare('back');
    const rightShare = keyShare('right');
    const leftShare = keyShare('left');
    const upShare = keyShare('up');
    const downShare = keyShare('down');
    vec3.scaleAndAdd(_freeflyMove, _freeflyMove, forward, forwardShare - backShare);
    vec3.scaleAndAdd(_freeflyMove, _freeflyMove, right, rightShare - leftShare);
    vec3.scaleAndAdd(_freeflyMove, _freeflyMove, upVec, upShare - downShare);
    const heldShare = Math.max(forwardShare, backShare, rightShare, leftShare, upShare, downShare);

    const hasInput = vec3.length(_freeflyMove) > 0.0001;
    if (hasInput) {
      vec3.normalize(_freeflyMove, _freeflyMove);
      const sprint = keyShare('faster') > 0 ? sprintMultiplier : 1;
      // Use scratch vector for target velocity
      vec3.scale(_freeflyTargetVel, _freeflyMove, moveSpeed * sprint);
      const lerpAlpha = Math.min(1, dt * 10 * heldShare);
      vec3.lerp(freeflyVelocity, freeflyVelocity, _freeflyTargetVel, lerpAlpha);
      vec3.scaleAndAdd(freeflyPosition, freeflyPosition, freeflyVelocity, dt);
    } else if (prefersReducedMotion()) {
      // Under reduced motion free-fly stops when the keys are let go.
      vec3.set(freeflyVelocity, 0, 0, 0);
    } else {
      // Coasting: each tick decays the velocity, then moves by it, so the
      // distance over the step is the geometric sum from the first decayed
      // velocity (velocity is per second; one tick is 1 / PHYSICS_TICK_RATE
      // seconds). Exact for any step length, and one decayed velocity's tick
      // at exactly one tick.
      const friction = Math.pow(INERTIA_FRICTION, dt * PHYSICS_TICK_RATE);
      const travelSeconds = INERTIA_FRICTION * (1 - friction)
        / (1 - INERTIA_FRICTION) / PHYSICS_TICK_RATE;
      vec3.scaleAndAdd(freeflyPosition, freeflyPosition, freeflyVelocity, travelSeconds);
      vec3.scale(freeflyVelocity, freeflyVelocity, friction);
      if (vec3.length(freeflyVelocity) < INERTIA_MIN_VELOCITY) {
        vec3.set(freeflyVelocity, 0, 0, 0);
      }
    }
  }

  // WASD navigation and zoom for orbit/planar modes
  // Uses velocity system for smooth inertia (same as mouse drag)
  function updateOrbitPlanarKeys(dt) {
    const sprint = keyShare('faster') > 0 ? 3.0 : 1.0;
    // Key acceleration is specified per reference tick, so a held key builds
    // the same velocity per second at any display rate; each key accelerates
    // for the share of the frame it was held (`keyShare`).
    const ticks = dt * PHYSICS_TICK_RATE;
    const forwardShare = keyShare('forward');
    const backShare = keyShare('back');
    const leftShare = keyShare('left');
    const rightShare = keyShare('right');
    const zoomInShare = keyShare('zoomIn');
    const zoomOutShare = keyShare('zoomOut');

    if (navigationMode === 'planar') {
      // Planar mode: WASD pans the view using velocity for smooth inertia
      // Respects "Invert axes" checkbox (same as mouse drag)
      const panAccel = radius * 0.15 * planarPanSpeed * sprint * ticks;
      const invertX = planarInvertAxes ? 1 : -1;
      const invertY = planarInvertAxes ? -1 : 1;
      velocityPanY += panAccel * invertY * (forwardShare - backShare);
      velocityPanX += panAccel * invertX * (leftShare - rightShare);
      // Zoom with = (plus) and - (minus), or ] and [ (brackets)
      const zoomSpeed = radius * 1.5 * planarPanSpeed * dt;
      if (zoomInShare > 0) {
        targetRadius = Math.max(minOrbitRadius, targetRadius - zoomSpeed * zoomInShare);
      }
      if (zoomOutShare > 0) {
        targetRadius = Math.min(100.0, targetRadius + zoomSpeed * zoomOutShare);
      }
    } else if (navigationMode === 'orbit') {
      // Orbit mode: WASD rotates around the anchor using velocity for smooth inertia
      // Respects "Google Earth-style drag" checkbox (orbitInvertX) for A/D keys
      const orbitAccel = 0.008 * orbitKeySpeed * sprint * ticks;
      const xSign = orbitInvertX ? -1 : 1;
      // A/D rotate horizontally (theta) - respects invert setting
      velocityTheta += orbitAccel * xSign * (rightShare - leftShare);
      // W/S rotate vertically (phi)
      velocityPhi += orbitAccel * (backShare - forwardShare);
      // Zoom with = (plus) and - (minus), or ] and [ (brackets)
      const zoomSpeed = radius * 1.5 * orbitKeySpeed * dt;
      if (zoomInShare > 0) {
        targetRadius = Math.max(minOrbitRadius, targetRadius - zoomSpeed * zoomInShare);
      }
      if (zoomOutShare > 0) {
        targetRadius = Math.min(100.0, targetRadius + zoomSpeed * zoomOutShare);
      }
    }
  }

  function syncFreeflyFromOrbit() {
    const forward = vec3.sub(vec3.create(), target, eye);
    vec3.normalize(forward, forward);
    vec3.copy(freeflyPosition, eye);
    freeflyYaw = Math.atan2(forward[2], forward[0]);
    freeflyPitch = Math.asin(forward[1]);
    vec3.set(freeflyVelocity, 0, 0, 0);
  }

  function syncOrbitFromFreefly() {
    const offset = vec3.sub(vec3.create(), freeflyPosition, target);
    const r = Math.max(minOrbitRadius, vec3.length(offset));
    radius = targetRadius = r;
    theta = Math.atan2(offset[2], offset[0]);
    const cosPhi = Math.min(1, Math.max(-1, offset[1] / r));
    phi = Math.acos(cosPhi);
    const EPS = 0.05;
    phi = Math.max(EPS, Math.min(Math.PI - EPS, phi));
  }

  /**
   * Advance orbit and pan inertia by `dt` seconds.
   *
   * Velocities are in units per reference tick (PHYSICS_TICK_RATE), and both
   * the motion and the friction scale with the elapsed ticks, as freefly's
   * already do. Applying them once per frame made the camera coast, and a held
   * key accelerate, twice as fast in wall-clock time on a 120 Hz display as on
   * a 60 Hz one, and slower than intended whenever frames ran long. At exactly
   * one tick per frame this is the per-frame update it replaces.
   */
  function updateInertia(dt) {
    // Under reduced motion the camera moves only while the person moves it:
    // a held key drives it, and nothing glides on after a release or a drag.
    if (prefersReducedMotion() && !isMovementKeyHeld()) {
      velocityTheta = velocityPhi = velocityPanX = velocityPanY = velocityPanZ = 0;
      return;
    }
    const ticks = dt * PHYSICS_TICK_RATE;
    const friction = Math.pow(INERTIA_FRICTION, ticks);
    // Distance covered over `ticks` ticks of a velocity decaying by the
    // friction each tick: the geometric sum, exact for a fractional or long
    // step and exactly one velocity at one tick.
    const travel = (1 - friction) / (1 - INERTIA_FRICTION);
    if (Math.abs(velocityTheta) > INERTIA_MIN_VELOCITY || Math.abs(velocityPhi) > INERTIA_MIN_VELOCITY) {
      theta += velocityTheta * travel;
      phi += velocityPhi * travel;
      const EPS = 0.05;
      phi = Math.max(EPS, Math.min(Math.PI - EPS, phi));
      while (theta > Math.PI * 2) theta -= Math.PI * 2;
      while (theta < 0) theta += Math.PI * 2;
      velocityTheta *= friction;
      velocityPhi *= friction;
      if (Math.abs(velocityTheta) < INERTIA_MIN_VELOCITY) velocityTheta = 0;
      if (Math.abs(velocityPhi) < INERTIA_MIN_VELOCITY) velocityPhi = 0;
    }

    const panVelocityMag = Math.sqrt(velocityPanX * velocityPanX + velocityPanY * velocityPanY + velocityPanZ * velocityPanZ);
    if (panVelocityMag > INERTIA_MIN_VELOCITY) {
      target[0] += velocityPanX * travel;
      target[1] += velocityPanY * travel;
      target[2] += velocityPanZ * travel;
      velocityPanX *= friction;
      velocityPanY *= friction;
      velocityPanZ *= friction;
      if (panVelocityMag * friction < INERTIA_MIN_VELOCITY) {
        velocityPanX = velocityPanY = velocityPanZ = 0;
      }
    }
  }

  /**
   * Ease the orbit radius toward its target: 15% of the remaining distance
   * per reference tick, compounded over the ticks `dt` spans, so a zoom takes
   * the same time at any display rate.
   */
  function updateSmoothZoom(dt) {
    // Under reduced motion a zoom arrives at once.
    if (prefersReducedMotion()) {
      radius = targetRadius;
      return;
    }
    const diff = targetRadius - radius;
    if (Math.abs(diff) > 0.001) {
      radius += diff * (1 - Math.pow(1 - SMOOTH_ZOOM_RATE, dt * PHYSICS_TICK_RATE));
    } else {
      radius = targetRadius;
    }
  }

  /**
   * The presented layout: every pane's place on the canvas, resolved from the
   * canvas size, the sidebar's left occlusion, the layout mode, and the
   * presented view inventory. It is recomputed only when one of those inputs
   * changes; between changes every caller receives the same frozen object, so
   * per-frame use is a handful of scalar comparisons.
   *
   * Returns null while the canvas has no area.
   */
  function getPresentedLayout() {
    const size = canvasResizeObserver.getSize();
    const width = size.width;
    const height = size.height;
    const cssWidth = size.cssWidth;
    const cssHeight = size.cssHeight;
    if (!(width > 0 && height > 0 && cssWidth > 0 && cssHeight > 0)) {
      return null;
    }
    const snapshotCount = snapshotViews.length;
    let inventoryMatches =
      presentedLayout !== null &&
      presentedLayoutKey.liveViewHidden === liveViewHidden &&
      presentedLayoutKey.snapshotIds.length === snapshotCount;
    if (inventoryMatches) {
      for (let index = 0; index < snapshotCount; index += 1) {
        if (presentedLayoutKey.snapshotIds[index] !== snapshotViews[index].id) {
          inventoryMatches = false;
          break;
        }
      }
    }
    if (
      inventoryMatches &&
      presentedLayoutKey.width === width &&
      presentedLayoutKey.height === height &&
      presentedLayoutKey.cssWidth === cssWidth &&
      presentedLayoutKey.cssHeight === cssHeight &&
      presentedLayoutKey.leftOcclusionRatio === viewportLeftOcclusionRatio &&
      presentedLayoutKey.mode === viewLayoutMode &&
      presentedLayoutKey.focusedViewId === shownFocusId()
    ) {
      return presentedLayout;
    }
    const layout = resolvePresentedLayout({
      canvasHeight: height,
      canvasWidth: width,
      cssHeight,
      cssWidth,
      focusedViewId: shownFocusId(),
      leftOcclusionRatio: viewportLeftOcclusionRatio,
      mode: viewLayoutMode,
      viewIds: presentedViewIds()
    });
    const area = layout.presentedArea;
    fov = area.cssWidth > 0 && area.cssHeight > 0
      ? fieldOfViewFor(area.cssWidth / area.cssHeight)
      : BASE_FIELD_OF_VIEW;
    presentedPaneProjections.length = 0;
    for (const pane of layout.panes) {
      presentedPaneProjections.push(
        configurePaneProjection(mat4.create(), pane)
      );
    }
    presentedLayout = layout;
    pointSizePixelRatio = width / cssWidth;
    pointSizeMax = pointSpriteCap(gpuPointSizeLimit, pointSizePixelRatio);
    presentedLayoutKey.width = width;
    presentedLayoutKey.height = height;
    presentedLayoutKey.cssWidth = cssWidth;
    presentedLayoutKey.cssHeight = cssHeight;
    presentedLayoutKey.leftOcclusionRatio = viewportLeftOcclusionRatio;
    presentedLayoutKey.mode = viewLayoutMode;
    presentedLayoutKey.focusedViewId = shownFocusId();
    presentedLayoutKey.liveViewHidden = liveViewHidden;
    presentedLayoutKey.snapshotIds.length = 0;
    for (const snapshot of snapshotViews) {
      presentedLayoutKey.snapshotIds.push(snapshot.id);
    }
    // Observers (e.g. the selection bar) place themselves from the same
    // resolved layout the panes are drawn with. An observer failure is
    // reported without interrupting the frame that resolved the layout.
    presentedLayoutListeners.notify(layout);
    return layout;
  }

  /**
   * The focused view as the layout shows it. A restore visits every view by focusing it, a live view the
   * person removed too (`state/domains/view-list.js` `inEachView`), and waits there for what it reads:
   * meanwhile the layout goes on showing the view that was in focus before.
   */
  function shownFocusId() {
    if (focusedViewId !== LIVE_VIEW_ID || !liveViewHidden) return focusedViewId;
    return snapshotViewsById.has(focusBeforeLive) ? focusBeforeLive : (snapshotViews[0]?.id ?? focusedViewId);
  }

  /** The ids of the views a layout places, in its order: the live view unless it is hidden, then the kept ones. */
  function presentedViewIds() {
    return [...(liveViewHidden ? [] : [LIVE_VIEW_ID]), ...snapshotViews.map(snapshot => snapshot.id)];
  }

  /**
   * The layout a view stands in: the presented one, or, for a view the single
   * layout does not show now, that layout as it would show the view.
   *
   * @param {string} viewId
   * @param {Object} presented - The presented layout (`getPresentedLayout`)
   */
  function layoutShowing(viewId, presented) {
    if (presented.panes.some(pane => pane.viewId === viewId)) return presented;
    return resolvePresentedLayout({
      canvasHeight: presented.canvasHeight,
      canvasWidth: presented.canvasWidth,
      cssHeight: presented.cssHeight,
      cssWidth: presented.cssWidth,
      focusedViewId: viewId,
      leftOcclusionRatio: viewportLeftOcclusionRatio,
      mode: 'single',
      viewIds: presentedViewIds()
    });
  }

  /** The projection one pane renders with: its aspect, its principal point. */
  function configurePaneProjection(output, pane) {
    mat4.perspective(
      output,
      pane.fov,
      pane.viewportWidth / pane.viewportHeight,
      near,
      far
    );
    applyHorizontalProjectionCenter(output, pane.projectionCenterNdcX);
    return output;
  }

  /** The cached projection of one pane of the current presented layout. */
  function getPresentedPaneProjection(layout, paneIndex) {
    if (layout !== presentedLayout) {
      throw Object.assign(new Error('Pane projection requested for a superseded presented layout.'), { code: 'pane-layout-superseded' });
    }
    const matrix = presentedPaneProjections[paneIndex];
    if (matrix === undefined) {
      throw Object.assign(new RangeError(`Presented pane ${paneIndex} does not exist.`), { code: 'pane-unknown' });
    }
    return matrix;
  }

  /**
   * The full-canvas projection: the single-view projection, whose principal
   * point sits at the center of the presented area. It is the viewer's
   * ambient projection outside grid panes.
   */
  function configureFullCanvasProjection(output, aspect) {
    // The layout first: it sets the field of view the projection uses.
    const layout = getPresentedLayout();
    mat4.perspective(output, fov, aspect, near, far);
    applyHorizontalProjectionCenter(
      output,
      layout === null
        ? 0
        : layout.presentedArea.cssLeft / layout.cssWidth
    );
    return output;
  }

  function updateCamera(width, height) {
    configureFullCanvasProjection(projectionMatrix, width / height);
    writeCameraView(
      viewMatrix, eye, navigationMode,
      target, radius, theta, phi,
      freeflyPosition, freeflyYaw, freeflyPitch
    );
  }

  /**
   * A camera's view matrix and eye, from its pose: the one home of both, for
   * the focused view (`updateCamera`, from the live camera) and every stored
   * view (`computeViewMatrixFromState`, from its camera state). Both pass the
   * same numbers (a camera state holds the live camera's values), and every
   * step is taken here in float64, so a pane that stops following the live
   * camera keeps its matrix to the bit. Orbit puts the eye at
   * target + radius·(sinφ·cosθ, cosφ, sinφ·sinθ), y up; planar on the +z side
   * of the target, looking down -z; free fly at its position, looking along
   * (cos pitch·cos yaw, sin pitch, cos pitch·sin yaw), its up the world's y
   * made square to that.
   *
   * @param {Float32Array} outViewMatrix
   * @param {ArrayLike<number> & {[index: number]: number}|null} outEye - Written with the eye, when given
   * @param {'orbit'|'planar'|'free'} navMode
   * @param {ArrayLike<number>} orbitTarget
   * @param {number} orbitRadius
   * @param {number} orbitTheta
   * @param {number} orbitPhi
   * @param {ArrayLike<number>} freeflyPos
   * @param {number} yaw
   * @param {number} pitch
   */
  function writeCameraView(
    outViewMatrix, outEye, navMode,
    orbitTarget, orbitRadius, orbitTheta, orbitPhi,
    freeflyPos, yaw, pitch
  ) {
    if (navMode === 'free') {
      const cosPitch = Math.cos(pitch);
      _viewForward[0] = cosPitch * Math.cos(yaw);
      _viewForward[1] = Math.sin(pitch);
      _viewForward[2] = cosPitch * Math.sin(yaw);
      for (let axis = 0; axis < 3; axis++) {
        _viewEye[axis] = freeflyPos[axis];
        _viewLookTarget[axis] = freeflyPos[axis] + _viewForward[axis];
      }
      // right = forward × world up (0, 1, 0); straight up or down, +x.
      _viewRight[0] = -_viewForward[2];
      _viewRight[1] = 0;
      _viewRight[2] = _viewForward[0];
      const rightLength = Math.sqrt(_viewRight[0] * _viewRight[0] + _viewRight[2] * _viewRight[2]);
      if (rightLength > 1e-6) {
        _viewRight[0] /= rightLength;
        _viewRight[2] /= rightLength;
      } else {
        _viewRight[0] = 1;
        _viewRight[2] = 0;
      }
      // up = right × forward
      _viewUp[0] = _viewRight[1] * _viewForward[2] - _viewRight[2] * _viewForward[1];
      _viewUp[1] = _viewRight[2] * _viewForward[0] - _viewRight[0] * _viewForward[2];
      _viewUp[2] = _viewRight[0] * _viewForward[1] - _viewRight[1] * _viewForward[0];
      mat4.lookAt(outViewMatrix, _viewEye, _viewLookTarget, _viewUp);
    } else {
      if (navMode === 'planar') {
        _viewEye[0] = orbitTarget[0];
        _viewEye[1] = orbitTarget[1];
        _viewEye[2] = orbitTarget[2] + orbitRadius;
      } else {
        const sinPhi = Math.sin(orbitPhi);
        _viewEye[0] = orbitTarget[0] + orbitRadius * sinPhi * Math.cos(orbitTheta);
        _viewEye[1] = orbitTarget[1] + orbitRadius * Math.cos(orbitPhi);
        _viewEye[2] = orbitTarget[2] + orbitRadius * sinPhi * Math.sin(orbitTheta);
      }
      mat4.lookAt(outViewMatrix, _viewEye, orbitTarget, up);
    }
    if (outEye !== null) {
      outEye[0] = _viewEye[0];
      outEye[1] = _viewEye[1];
      outEye[2] = _viewEye[2];
    }
  }

  function reportCommittedRetirementFailures(failures, message) {
    if (failures.length === 0) return;
    const diagnostic = failures.length === 1
      ? failures[0]
      : new AggregateError(failures, message);
    try {
      console.error(`[Viewer] ${message}`, diagnostic);
    } catch {
      // Diagnostics cannot invalidate an already published GPU generation.
    }
  }

  /**
   * The positions a pane's connectivity edges are drawn from: the renderer's
   * published source-order positions of that view, with their geometry
   * generation (the edge layer uploads a position texture the first time a
   * pane draws new positions).
   */
  function getCertifiedEdgeGeometry(viewId) {
    const vid = assertViewId(viewId);
    const generationBefore =
      hpRenderer.getViewGeometryGeneration(vid);
    const positions = vid === LIVE_VIEW_ID
      ? hpRenderer.getPositions()
      : hpRenderer.getSnapshotPositions(vid);
    const dimension = hpRenderer.getViewPositionDimension(vid);
    const generationAfter =
      hpRenderer.getViewGeometryGeneration(vid);
    if (
      generationBefore !== generationAfter ||
      !Number.isSafeInteger(generationAfter) ||
      generationAfter <= 0
    ) {
      throw Object.assign(new Error(
        `Connectivity geometry certificate changed while reading view "${vid}".`
      ), { code: 'connectivity-geometry-changed-while-read' });
    }
    if (
      !(positions instanceof Float32Array) ||
      positions.length === 0 ||
      ![1, 2, 3].includes(dimension) ||
      positions.length % dimension !== 0
    ) {
      throw Object.assign(new Error(
        `Renderer published invalid connectivity positions for view "${vid}".`
      ), { code: 'connectivity-view-positions' });
    }
    const nCells = positions.length / dimension;
    if (
      !Number.isSafeInteger(nCells) ||
      nCells <= 0 ||
      (pointCount > 0 && nCells !== pointCount)
    ) {
      throw Object.assign(new RangeError(
        `Renderer connectivity geometry for view "${vid}" has an incompatible cell count.`
      ), { code: 'connectivity-view-cells' });
    }
    return {
      dimension,
      generation: generationAfter,
      nCells,
      positions,
    };
  }

  function drawGrid() {
    // Allow fade-out transition to complete before stopping render
    if (gridOpacity <= 0) return;
    gridFrame.gridColor = gridColor;
    gridFrame.gridBgColor = gridBgColor;
    gridFrame.gridSpacing = gridSpacing;
    gridFrame.gridLineWidth = gridLineWidth;
    gridFrame.gridOpacity = gridOpacity;
    gridFrame.axisXColor = axisXColor;
    gridFrame.axisYColor = axisYColor;
    gridFrame.axisZColor = axisZColor;
    gridPlanes.draw(gridFrame);
  }

  /**
   * The studio backdrop's record for one view. Its geometry is derived from
   * the view's published positions and re-derived only when they are
   * replaced, so a steady frame reads it without scanning or allocating.
   */
  function getStudioPaneState(viewId) {
    const { positions, dimension } = getExactViewPositionRecord(viewId);
    let state = studioPaneStates.get(viewId);
    if (state === undefined) {
      state = {
        positions: null,
        dimension: 0,
        floorY: 0,
        flat: false,
        centerY: 0,
        extentY: 0,
        stageX: 0,
        stageZ: 0,
        extentX: 0,
        extentZ: 0,
        // Unset until the first draw, which starts on the target surface.
        planarity: -1,
      };
      studioPaneStates.set(viewId, state);
    }
    if (state.positions !== positions || state.dimension !== dimension) {
      resolveStudioPaneGeometry(
        positions.length === 0 ? null : readPositionBounds(positions, dimension),
        dimension,
        state
      );
      state.positions = positions;
      state.dimension = dimension;
    }
    return state;
  }

  /**
   * Where the camera a pane is drawn from stands: the live camera's eye for a
   * pane that follows it, else the eye kept with the view's cached matrix.
   * Always the eye `writeCameraView` placed, never one recovered by inverting
   * the matrix, which rounds to another float: the fog's range is measured
   * from it, and a figure is given the same eye (`getPresentedViewState`), so
   * its fog is the pane's to the bit.
   *
   * @param {string} viewId
   * @returns {Float32Array}
   */
  function paneEyeOf(viewId) {
    if (cameraFollowers.has(viewId)) return eye;
    const cached = cachedViewMatrices.get(viewId);
    if (!cached) {
      throw Object.assign(new Error(
        `View "${viewId}" has no exact cached camera position for unlocked rendering.`
      ), { code: 'view-camera-position-missing' });
    }
    return cached.cameraPosition;
  }

  /**
   * Paint one pane's studio backdrop: background, floor and dot surface in a
   * single opaque full-pane pass, drawn first with the pane's current
   * matrices. Panes crossfade between the floor and the dot surface when
   * their dimension or navigation mode changes; while one does, the next
   * frame is owed (`sceneAnimationCause`). The crossfade advances by the
   * frame's transition time (`frame-clock.js`).
   */
  function drawStudioBackdrop(
    viewId,
    paneEye,
    pixelRatio,
    glowCenterX,
    paneNavigationMode
  ) {
    if (studioOpacity <= 0) return;
    const state = getStudioPaneState(viewId);
    const target = studioSurfacePlanarity(state.dimension, paneNavigationMode);
    if (state.planarity < 0) {
      state.planarity = target;
    } else if (state.planarity !== target) {
      const step = prefersReducedMotion()
        ? Infinity
        : frameTransitionSeconds / STUDIO_SURFACE_TRANSITION_SECONDS;
      state.planarity = target > state.planarity
        ? Math.min(target, state.planarity + step)
        : Math.max(target, state.planarity - step);
      if (state.planarity !== target) studioSurfaceInTransition = true;
    }
    // A singular camera has no rays to cast; the pane keeps its clear color.
    if (mat4.invert(_studioInvMvpMatrix, mvpMatrix) === null) return;

    const weights = resolveStudioSurfaceWeights(
      state.planarity,
      _studioSurfaceWeights
    );
    const { program, locations } = weights.backdrop === 0
      ? studioPrograms.floor
      : weights.floor === 0 ? studioPrograms.backdrop : studioPrograms.both;
    gl.useProgram(program);
    gl.bindVertexArray(studioVao);
    gl.uniformMatrix4fv(locations.invMvpMatrix, false, _studioInvMvpMatrix);
    // The model matrix is the identity, so the camera's world position is
    // also its position in the model space the floor is defined in.
    gl.uniform3fv(locations.eye, paneEye);
    gl.uniform1f(locations.pixelRatio, pixelRatio);
    gl.uniform3fv(locations.surfaceColor, bgColor);
    gl.uniform3fv(locations.glowColor, studioGlowColor);
    gl.uniform1f(locations.glowCenterX, glowCenterX);
    gl.uniform3fv(locations.inkColor, studioInkColor);
    gl.uniform1f(locations.lineMinorAlpha, studioPalette.lineMinorAlpha);
    gl.uniform1f(locations.lineMajorAlpha, studioPalette.lineMajorAlpha);
    gl.uniform1f(locations.dotMinorAlpha, studioPalette.dotMinorAlpha);
    gl.uniform1f(locations.dotMajorAlpha, studioPalette.dotMajorAlpha);
    gl.uniform1f(locations.opacity, studioOpacity);
    const floorWeight = weights.floor;
    gl.uniform1f(locations.floorWeight, floorWeight);
    gl.uniform1f(locations.floorY, state.floorY);
    gl.uniform2f(locations.stageCenter, state.stageX, state.stageZ);
    gl.uniform1f(locations.backdropWeight, weights.backdrop);
    const plane = resolveStudioBackdropPlane(viewMatrix, state, _studioBackPlane);
    gl.uniform3f(locations.backNormal, plane.normalX, plane.normalY, plane.normalZ);
    gl.uniform1f(locations.backOffset, plane.offset);
    gl.uniform3f(locations.backU, plane.uX, plane.uY, plane.uZ);
    gl.uniform3f(locations.backV, plane.vX, plane.vY, plane.vZ);
    // The pool belongs to the floor and fades with it.
    resolveStudioPool(mvpMatrix, paneEye, state, _studioPool);
    const poolStrength =
      _studioPool.gate * studioPalette.poolAlpha * floorWeight;
    if (poolStrength > 0) {
      const pool = _studioPool;
      const determinant = pool.axisAX * pool.axisBY - pool.axisBX * pool.axisAY;
      _studioPoolInverse[0] = pool.axisBY / determinant;
      _studioPoolInverse[1] = -pool.axisAY / determinant;
      _studioPoolInverse[2] = -pool.axisBX / determinant;
      _studioPoolInverse[3] = pool.axisAX / determinant;
      gl.uniform2f(locations.poolCenter, pool.centerX, pool.centerY);
      gl.uniformMatrix2fv(locations.poolInverse, false, _studioPoolInverse);
    }
    gl.uniform1f(locations.poolStrength, poolStrength);
    try {
      gl.depthMask(false);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    } finally {
      gl.depthMask(true);
      gl.bindVertexArray(null);
    }
  }

  /**
   * Paint one pane's backdrop look (rendering/backdrops/), when one is
   * active: one opaque full-pane pass drawn right after the studio slot and
   * before the grid and points.
   */
  function drawBackdropLook(
    viewId,
    paneEye,
    pixelRatio,
    glowCenterX,
    paneNavigationMode,
    viewportWidth,
    viewportHeight
  ) {
    if (!backdropLooks.isActive()) return;
    const state = getStudioPaneState(viewId);
    if (mat4.invert(_studioInvMvpMatrix, mvpMatrix) === null) return;
    backdropLooks.draw({
      viewId,
      invMvp: _studioInvMvpMatrix,
      mvp: mvpMatrix,
      projection: projectionMatrix,
      eye: paneEye,
      pixelRatio,
      glowCenterX,
      viewportWidth,
      viewportHeight,
      planar: studioSurfacePlanarity(state.dimension, paneNavigationMode),
      geometry: state,
    });
  }

  /** `value` moved toward `target` by at most `step`, landing on it exactly. */
  function moveToward(value, target, step) {
    if (value < target) return Math.min(target, value + step);
    if (value > target) return Math.max(target, value - step);
    return value;
  }

  // Under reduced motion (utils/reduced-motion.js) decorative transitions
  // (grid and backdrop fades, the studio surface) complete at once and the
  // velocity overlay draws a still picture of the flow (the overlay context's
  // `reducedMotion`). A change of the setting redraws at once, so a still
  // scene switches mode without waiting for another event.
  eventCleanupFns.push(onReducedMotionChange(() => {
    if (disposed || webglContextLost) return;
    invalidateFrame();
  }));


  function drawConnectivityLines(
    widthPx,
    heightPx,
    viewId,
    paneFogNear,
    paneFogFar
  ) {
    if (!showConnectivity || !useInstancedEdges || !edgeLayer.hasView(viewId)) {
      return;
    }
    if (
      !Number.isFinite(paneFogNear) ||
      paneFogNear < 0 ||
      !Number.isFinite(paneFogFar) ||
      paneFogFar < paneFogNear
    ) {
      throw Object.assign(new RangeError(
        `Connectivity fog range for view "${viewId}" is invalid.`
      ), { code: 'connectivity-fog-range' });
    }
    mat4.multiply(edgeModelViewMatrix, viewMatrix, modelMatrix);
    edgeFrame.mvpMatrix = mvpMatrix;
    edgeFrame.widthPx = widthPx;
    edgeFrame.heightPx = heightPx;
    // The width counts CSS pixels, as a point size does.
    edgeFrame.lineWidth = connectivityLineWidth;
    edgeFrame.pixelRatio = pointSizePixelRatio;
    edgeFrame.lineColor[0] = connectivityColorBytes[0] / 255;
    edgeFrame.lineColor[1] = connectivityColorBytes[1] / 255;
    edgeFrame.lineColor[2] = connectivityColorBytes[2] / 255;
    edgeFrame.lineAlpha = connectivityAlpha;
    edgeFrame.fogDensity = fogOf(viewId);
    edgeFrame.fogNear = paneFogNear;
    edgeFrame.fogFar = paneFogFar;
    edgeLayer.draw(viewId, edgeFrame);
  }

  // === CELL PICKING ===
  // Convert screen coordinates to a ray and find the nearest cell
  // Optional viewportAspect parameter allows using a different aspect ratio than the global projection matrix
  function screenToRay(
    screenX,
    screenY,
    canvasWidth,
    canvasHeight,
    viewportAspect = null,
    customViewMatrix = null,
    projectionCenterNdcX = 0,
    fieldOfView = fov
  ) {
    // Normalize to clip space (-1 to 1)
    const ndcX = (screenX / canvasWidth) * 2 - 1;
    const ndcY = 1 - (screenY / canvasHeight) * 2;

    // Create inverse view-projection matrix
    // If a custom viewport aspect is provided, create a temporary projection matrix
    // If a custom view matrix is provided, use it instead of the global viewMatrix
    const viewProj = mat4.create();
    const effectiveViewMatrix = customViewMatrix || viewMatrix;
    if (viewportAspect !== null) {
      const tempProj = mat4.create();
      // The pane's own field of view (`vpInfo.fov`), as it is drawn.
      mat4.perspective(tempProj, fieldOfView, viewportAspect, near, far);
      if (projectionCenterNdcX !== null) {
        applyHorizontalProjectionCenter(tempProj, projectionCenterNdcX);
      }
      mat4.multiply(viewProj, tempProj, effectiveViewMatrix);
    } else {
      mat4.multiply(viewProj, projectionMatrix, effectiveViewMatrix);
    }
    const invViewProj = mat4.create();
    if (!mat4.invert(invViewProj, viewProj)) {
      return null;
    }

    // Unproject near and far points
    const nearPoint = vec4.fromValues(ndcX, ndcY, -1, 1);
    const farPoint = vec4.fromValues(ndcX, ndcY, 1, 1);

    vec4.transformMat4(nearPoint, nearPoint, invViewProj);
    vec4.transformMat4(farPoint, farPoint, invViewProj);

    // Perspective divide
    const near3 = vec3.fromValues(
      nearPoint[0] / nearPoint[3],
      nearPoint[1] / nearPoint[3],
      nearPoint[2] / nearPoint[3]
    );
    const far3 = vec3.fromValues(
      farPoint[0] / farPoint[3],
      farPoint[1] / farPoint[3],
      farPoint[2] / farPoint[3]
    );

    // Ray direction
    const dir = vec3.create();
    vec3.subtract(dir, far3, near3);
    vec3.normalize(dir, dir);

    return { origin: near3, direction: dir };
  }

  /**
   * The presented pane under one client point, with everything an
   * interaction needs to map that point into the pane's view: the pane's
   * render rectangle (`vpOffset*`, `vpWidth`, `vpHeight`, canvas-local CSS
   * pixels) and the point inside it (`vpLocal*`), the presented part of that
   * rectangle (`visible*`), and the exact camera and projection the pane is
   * drawn with. Returns -1 over an empty grid slot. Every screen-to-view
   * mapping (picking, focus, highlight tools, projectiles, zoom-to-cursor)
   * goes through here, so all of them follow the presented layout.
   */
  function getViewportInfoAtScreen(screenX, screenY) {
    const layout = getPresentedLayout();
    if (layout === null) return -1;
    // Read the camera as it is now, not as the last frame drew it: the view
    // matrix is otherwise refreshed only when a frame renders, so a pointer
    // read right after the camera moved landed on the previous picture.
    const canvasSize = canvasResizeObserver.getSize();
    updateCamera(canvasSize.width, canvasSize.height);
    const rect = canvas.getBoundingClientRect();
    const localX = screenX - rect.left;
    const localY = screenY - rect.top;
    const pane = getPresentedPaneAtCssPoint(layout, localX, localY);
    if (pane === null) return -1;
    const paneIndex = layout.panes.indexOf(pane);
    const clickedViewId = pane.viewId;
    const vpWidth = pane.cssWidth;
    const vpHeight = pane.cssHeight;
    const vpOffsetX = pane.cssLeft;
    const vpOffsetY = pane.cssTop;
    const viewCount = layout.viewCount;

    // Get effective view matrix for the viewport
    let effectiveViewMatrix = null;
    let effectiveTargetRadius = targetRadius;
    if (!cameraFollowers.has(clickedViewId) && viewCount > 1) {
      const cameraState = assertCameraState(
        getViewCameraState(clickedViewId),
        `Viewport camera state for view "${clickedViewId}"`
      );
      effectiveTargetRadius = cameraState.orbit.targetRadius;
      const cached = cachedViewMatrices.get(clickedViewId);
      if (cached && cached.viewMatrix) {
        effectiveViewMatrix = cached.viewMatrix;
      } else {
        effectiveViewMatrix = mat4.create();
        computeViewMatrixFromState(cameraState, effectiveViewMatrix);
      }
    }

    const projectionCenterNdcX = pane.projectionCenterNdcX;
    const viewportProjectionMatrix = mat4.clone(
      getPresentedPaneProjection(layout, paneIndex)
    );
    const interactionViewMatrix = effectiveViewMatrix ?? viewMatrix;
    const cameraForward = vec3.fromValues(
      -interactionViewMatrix[2],
      -interactionViewMatrix[6],
      -interactionViewMatrix[10]
    );
    const forwardLength = vec3.length(cameraForward);
    if (!Number.isFinite(forwardLength) || forwardLength <= 0) {
      throw Object.assign(new Error(
        `Viewport camera forward vector for view "${clickedViewId}" is invalid.`
      ), { code: 'pane-camera-forward' });
    }
    vec3.scale(cameraForward, cameraForward, 1 / forwardLength);
    if (
      !Number.isFinite(effectiveTargetRadius) ||
      effectiveTargetRadius <= 0
    ) {
      throw Object.assign(new Error(
        `Viewport camera target radius for view "${clickedViewId}" is invalid.`
      ), { code: 'pane-camera-target-radius' });
    }

    return {
      vpWidth,
      vpHeight,
      vpOffsetX,
      vpOffsetY,
      vpLocalX: localX - vpOffsetX,
      vpLocalY: localY - vpOffsetY,
      visibleOffsetX: pane.visibleCssLeft,
      visibleOffsetY: pane.visibleCssTop,
      visibleWidth: pane.visibleCssWidth,
      visibleHeight: pane.visibleCssHeight,
      viewId: clickedViewId,
      effectiveViewMatrix,
      // The framebuffer aspect: the one the pane is rendered with.
      vpAspect: pane.viewportWidth / pane.viewportHeight,
      // The pane's own field of view (`presented-view-layout.js`).
      fov: pane.fov,
      framebufferHeight: pane.viewportHeight,
      projectionCenterNdcX,
      projectionMatrix: viewportProjectionMatrix,
      cameraForward,
      cameraTargetRadius: effectiveTargetRadius
    };
  }

  /**
   * @param {number} screenX
   * @param {number} screenY
   * @param {boolean} buildIndex - Build a large pane's spatial index now if it
   *   is missing (a click: the user asked, and waits). A hover reader passes
   *   false: a large pane without an index answers null rather than blocking
   *   the page for the build.
   */
  const pickMvpScratch = mat4.create();

  function pickCellRecordWith(screenX, screenY, buildIndex) {
    // No cell is drawn, so none is under the pointer.
    if (drawsNoCells()) return null;
    const viewport = getViewportInfoAtScreen(screenX, screenY);
    if (viewport === -1) return null;
    // Only what the pane presents can be picked: nothing under the sidebar,
    // nothing in the slack between grid cells.
    const canvasX = viewport.vpOffsetX + viewport.vpLocalX;
    const canvasY = viewport.vpOffsetY + viewport.vpLocalY;
    if (
      canvasX < viewport.visibleOffsetX ||
      canvasX >= viewport.visibleOffsetX + viewport.visibleWidth ||
      canvasY < viewport.visibleOffsetY ||
      canvasY >= viewport.visibleOffsetY + viewport.visibleHeight
    ) {
      return null;
    }
    const {
      vpLocalX,
      vpLocalY,
      vpWidth,
      vpHeight,
      framebufferHeight,
      effectiveViewMatrix,
      projectionMatrix: paneProjectionMatrix,
      viewId: clickedViewId
    } = viewport;

    // A large pane's click before its tree lands scans every point (the
    // same exact pick); a hover read
    // never scans and answers that the lookup is being prepared, with the
    // promise of the tree. Either asks for the tree off the main thread, so
    // the first hover over a large pane starts it as a click would. Small
    // panes always scan.
    const queryOwner = getSpatialQueryOwner(clickedViewId, true);
    const positions = queryOwner.positions;
    if (
      !buildIndex
      && queryOwner.spatialIndex === null
      && positions.length / queryOwner.dimensionLevel
        >= INTERACTIVE_SPATIAL_INDEX_POINT_THRESHOLD
    ) {
      return Object.freeze({
        viewId: clickedViewId,
        preparing: hpRenderer.buildSpatialIndexInBackground(clickedViewId),
      });
    }
    const lodMembership = hpRenderer.getCurrentLodMembership(
      clickedViewId,
      queryOwner.dimensionLevel
    );
    // A reduced level draws its dots larger (`lodSizeMultiplier`): the same
    // factor the renderer sizes them with.
    const drawnPointSize = basePointSize * hpRenderer.getCurrentLODSizeMultiplier(
      clickedViewId,
      queryOwner.dimensionLevel
    );
    // The layers the pane was drawn with: an upper layer wins, and the cells
    // read are found at their own size (larger while some are not read) and
    // at every level they were drawn at (`rendering/read-cell-layer.js`).
    const drawnLayers = hpRenderer.getCurrentPointLayers(clickedViewId);
    const pointLayers = drawnLayers !== null && drawnLayers.colors.length === (positions.length / queryOwner.dimensionLevel) * 4
      ? {
        colors: drawnLayers.colors,
        top: drawnLayers.top,
        readEveryLevel: drawnLayers.readEveryLevel,
        readPointSize: basePointSize * drawnLayers.readSizeMultiplier,
      }
      : null;

    // The pane exactly as drawn: its projection, its camera, the model matrix,
    // and the point-size uniforms the vertex shader sizes every dot with.
    const paneMvp = mat4.multiply(
      pickMvpScratch,
      paneProjectionMatrix,
      // A pane without a camera of its own is drawn with the shared one.
      effectiveViewMatrix ?? viewMatrix
    );
    mat4.multiply(paneMvp, paneMvp, modelMatrix);
    const pick = findScreenSpacePick({
      dimension: queryOwner.dimensionLevel,
      lodMembership,
      positions,
      transparency: queryOwner.transparency,
      spatialIndex: queryOwner.spatialIndex,
      mvpMatrix: paneMvp,
      cursor: { x: vpLocalX, y: vpLocalY },
      pane: { cssWidth: vpWidth, cssHeight: vpHeight, framebufferHeight },
      pointSize: drawnPointSize,
      sizeAttenuation,
      fov: viewport.fov,
      // Point sprite: the cap the pane draws with.
      pointSizeMax,
      pointLayers,
      highlighted: highlightTools.highlightArray,
      // Without depth the cells asked for are all highlighted or none, and
      // each pass knows its own order; with it every cell is drawn by the renderer.
      lastDrawn: cells => (queryOwner.dimensionLevel <= NO_DEPTH_MAX_DIMENSION && highlightTools.highlightArray?.[cells[0]] > 0
        ? highlightTools.highlightRenderer
        : hpRenderer).getLastDrawn(clickedViewId, queryOwner.spatialIndex)(cells)
    });
    if (pick.cellIndex === -1) return null;

    const [x, y, z] = readPositionXYZ(
      positions,
      queryOwner.dimensionLevel,
      pick.cellIndex,
      [0, 0, 0]
    );
    const position = Object.freeze({ x, y, z });
    return Object.freeze({
      viewId: clickedViewId,
      cellIndex: pick.cellIndex,
      position
    });
  }

  function pickCellRecordAtScreen(screenX, screenY) {
    return pickCellRecordWith(screenX, screenY, true);
  }

  function pickReadyCellRecordAtScreen(screenX, screenY) {
    return pickCellRecordWith(screenX, screenY, false);
  }

  function pickCellAtScreen(screenX, screenY) {
    return pickCellRecordAtScreen(screenX, screenY)?.cellIndex ?? -1;
  }

  function getHighlightContext() {
    return {
      fov,
      near,
      far,
      modelMatrix,
      viewMatrix,
      liveViewHidden,
      snapshotViews,
      viewLayoutMode,
      transparencyArray,
      targetRadius,
      target,
      eye,
      getViewTransparency: getExactViewTransparency
    };
  }

  function getViewFlags(viewId) {
    const key = assertKnownViewId(viewId);
    const flags = viewCentroidFlags.get(key);
    return {
      points: flags?.points ?? defaultShowCentroidPoints,
      labels: flags?.labels ?? defaultShowCentroidLabels
    };
  }

  function shouldShowCentroidPoints(viewId) {
    const flags = viewCentroidFlags.get(assertViewId(viewId));
    return flags?.points ?? defaultShowCentroidPoints;
  }

  function shouldShowCentroidLabels(viewId) {
    const flags = viewCentroidFlags.get(assertViewId(viewId));
    return flags?.labels ?? defaultShowCentroidLabels;
  }

  function setViewFlags(viewId, partial) {
    const key = assertKnownViewId(viewId);
    const prev = viewCentroidFlags.get(key) || {};
    const previousPoints = prev.points ?? defaultShowCentroidPoints;
    const previousLabels = prev.labels ?? defaultShowCentroidLabels;
    const nextPoints = partial.points != null
      ? partial.points
      : previousPoints;
    const nextLabels = partial.labels != null
      ? partial.labels
      : previousLabels;
    if (
      nextPoints === previousPoints &&
      nextLabels === previousLabels
    ) {
      return false;
    }
    viewCentroidFlags.set(key, {
      points: nextPoints,
      labels: nextLabels
    });
    return true;
  }

  /**
   * Update view title chips: one per grid pane, centered on the top edge of
   * the pane's presented rectangle.
   * @param {Array} views - Array of view objects with id and label
   * @param {Object} layout - The presented layout the panes belong to
   */
  // What each pane's title chip says before its field: the view's number and
  // what it shows ("2 • PCA 2D"), published by the view controls.
  const viewTitlePrefixes = new Map();
  function viewTitleText(view) {
    const label = view.label || view.id;
    const prefix = viewTitlePrefixes.get(view.id) ?? null;
    return prefix === null ? label : `${prefix} • ${label}`;
  }

  function updateViewTitles(views, layout) {
    if (!viewTitleLayerEl) return;

    let inventoryMatches =
      viewTitleEntries.length === views.length;
    if (inventoryMatches) {
      for (let index = 0; index < views.length; index++) {
        const view = views[index];
        const entry = viewTitleEntries[index];
        const label = viewTitleText(view);
        if (
          entry.viewId !== view.id ||
          entry.label !== label
        ) {
          inventoryMatches = false;
          break;
        }
      }
    }
    if (inventoryMatches) {
      // Just update positions (in case the layout changed)
      repositionViewTitles(layout);
      return;
    }

    // Clear existing chips
    for (const entry of viewTitleEntries) {
      entry.el?.remove();
    }
    viewTitleEntries = [];

    for (let i = 0; i < views.length; i++) {
      const view = views[i];
      const viewId = view.id;
      const label = viewTitleText(view);
      const chip = document.createElement('div');
      chip.className = 'view-title-chip';
      // Mark active view
      if (viewId === focusedViewId) {
        chip.classList.add('active');
      }
      chip.textContent = label;
      chip.title = label;
      chip.dataset.viewId = viewId;

      // Click handler to focus this view
      chip.addEventListener('click', () => {
        if (viewId !== focusedViewId) {
          transferViewFocus(viewId, { saveOutgoing: true });
          publishPresentedViewStateChange(
            'focus',
            focusedViewId
          );
        }
        // An explicit choice of pane: the sidebar follows at once.
        sidebarFocusPending = false;
        commitAtWheelRest.cancel();
        if (viewFocusHandler) viewFocusHandler(viewId);
      });

      viewTitleLayerEl.appendChild(chip);
      viewTitleEntries.push({
        el: chip,
        viewId,
        label
      });
    }
    lastTitleLayout = null;
    repositionViewTitles(layout);
  }

  function repositionViewTitles(layout) {
    // Positions change only with the layout, which is one stable object
    // between geometry changes.
    if (layout === lastTitleLayout) return;
    lastTitleLayout = layout;

    for (let i = 0; i < viewTitleEntries.length; i++) {
      const entry = viewTitleEntries[i];
      const pane = layout.panes[i];
      if (!entry.el || pane === undefined) continue;
      const x = pane.visibleCssLeft + pane.visibleCssWidth / 2;
      const y = pane.visibleCssTop + VIEW_TITLE_TOP_OFFSET_PX;
      entry.el.style.setProperty('--view-title-x', `${x}px`);
      entry.el.style.setProperty('--view-title-y', `${y}px`);
      entry.el.style.setProperty('--view-title-pane-width', `${pane.visibleCssWidth}px`);
    }
  }

  function hideViewTitles() {
    for (const entry of viewTitleEntries) {
      if (
        entry.el &&
        entry.el.style.display !== 'none'
      ) {
        entry.el.style.display = 'none';
      }
    }
  }

  function showViewTitles() {
    for (const entry of viewTitleEntries) {
      if (
        entry.el &&
        entry.el.style.display !== ''
      ) {
        entry.el.style.display = '';
      }
    }
  }

  function updateViewTitleActiveState() {
    viewTitleEntries.forEach(entry => {
      if (!entry.el) return;
      if (entry.viewId === focusedViewId) {
        entry.el.classList.add('active');
      } else {
        entry.el.classList.remove('active');
      }
    });
  }

  /**
   * The GPU refused the density ink's targets at this frame's size, after
   * the renderer let its kept memory go (`InkLook`), or on a restored
   * context: no frame at that size can be drawn in the look. Once the frame
   * (or the restore) has ended, the look the ink was entered from is drawn
   * again and its owner is told why, once, as a smoke that stops rendering
   * gives way to points. Panes drawn before then skip their points.
   *
   * @param {InkTargetsRefused} error
   */
  function leaveRefusedInk(error) {
    if (refusedInkLeaving) return;
    refusedInkLeaving = true;
    queueMicrotask(() => {
      refusedInkLeaving = false;
      if (disposed || !SHADER_QUALITY_TRAITS[currentShaderQuality].ink) return;
      // A context lost meanwhile may be what refused them: the restored one
      // is asked for the look again (`restoreLostGraphics`).
      if (gl.isContextLost()) return;
      const quality = qualityBeforeInk;
      try {
        hpRenderer.setQuality(quality);
        highlightTools.setQuality(quality);
        currentShaderQuality = quality;
        publishPresentedViewStateChange('style', focusedViewId);
        invalidateFrame();
        if (inkRenderFailureHandler === null) throw error;
        inkRenderFailureHandler(error, quality);
      } catch (failure) {
        queueMicrotask(() => {
          throw failure;
        });
      }
    });
  }

  function invalidateFrame() {
    if (!tryingChoice) letHeldPictureGo();
    frameInvalidated = true;
    sceneGeneration += 1;
    baseGeneration += 1;
    ensureFrameScheduled();
    if (frameInvalidationTracing) {
      // Diagnostics only: who asked for the next frame. Off by default, and a
      // single boolean test when off.
      lastFrameInvalidationTrace = new Error('frame invalidated').stack ?? null;
    }
  }

  // What each grid pane last drew, for retained panes: a pane whose scene
  // generation, camera, projection, rectangle and navigation mode are all
  // unchanged keeps the pixels it drew in the scene target and is skipped.
  const paneDrawRecords = new Map();
  // Whether this frame changed any pixel of the scene target; a frame that
  // changed none skips the resolve (the canvas already shows it).
  let sceneTargetChangedThisFrame = true;
  // Whether this frame kept any pane as the frame before drew it.
  let panesKeptThisFrame = false;
  let retainedSceneTarget = null;
  let retainedLayoutKey = '';

  /**
   * Whether the scene target still holds what the last frame drew there: the
   * same framebuffer (the multisampled target or the default one), sampled the
   * same way, at the same size. Anything else starts every pane afresh.
   */
  function sceneTargetRetained(width, height) {
    const framebuffer = sceneMsaaTarget.getSceneFramebuffer();
    const multisampled = sceneMsaaTarget.isMultisampledThisFrame();
    // One record, written in place: this runs every drawn frame.
    if (retainedSceneTarget === null) {
      retainedSceneTarget = { framebuffer, multisampled, width, height };
      return false;
    }
    const previous = retainedSceneTarget;
    const retained = previous.framebuffer === framebuffer
      && previous.multisampled === multisampled
      && previous.width === width
      && previous.height === height;
    previous.framebuffer = framebuffer;
    previous.multisampled = multisampled;
    previous.width = width;
    previous.height = height;
    return retained;
  }

  function paneIsUnchanged(record, mvp, pane, paneNavigationMode) {
    if (
      record === undefined
      || record.generation !== sceneGeneration
      || record.navigationMode !== paneNavigationMode
      || record.x !== pane.viewportX
      || record.y !== pane.viewportY
      || record.width !== pane.viewportWidth
      || record.height !== pane.viewportHeight
    ) {
      return false;
    }
    for (let index = 0; index < 16; index++) {
      if (record.mvp[index] !== mvp[index]) return false;
    }
    return true;
  }

  function recordPaneDraw(viewId, mvp, pane, paneNavigationMode) {
    let record = paneDrawRecords.get(viewId);
    if (record === undefined) {
      record = { mvp: new Float32Array(16) };
      paneDrawRecords.set(viewId, record);
    }
    record.mvp.set(mvp);
    record.generation = sceneGeneration;
    record.navigationMode = paneNavigationMode;
    record.x = pane.viewportX;
    record.y = pane.viewportY;
    record.width = pane.viewportWidth;
    record.height = pane.viewportHeight;
  }

  /** Arm the frame loop for the next animation frame, unless it is armed. */
  function ensureFrameScheduled() {
    if (
      !frameLoopStarted
      || animationHandle !== null
      || disposed
      || webglContextLost
      || renderPaused
    ) {
      return;
    }
    animationHandle = requestAnimationFrame(render);
    frameClock.asked(performance.now());
  }

  /**
   * Ask for a frame for a camera change alone (a drag, a wheel zoom, a
   * pinch): only the panes whose camera moved are redrawn; every other pane
   * keeps its pixels.
   */
  function invalidateCameraFrame() {
    letHeldPictureGo();
    frameInvalidated = true;
    ensureFrameScheduled();
    if (frameInvalidationTracing) {
      lastFrameInvalidationTrace = new Error('frame invalidated (camera)').stack ?? null;
    }
  }

  /** The backdrop still fading to what was chosen, by name, or null. */
  function backdropFadeCause() {
    if (gridOpacity !== (showGrid ? targetGridOpacity : 0)) return 'grid-fade';
    if (studioOpacity !== (showStudio ? 1 : 0)) return 'studio-fade';
    if (studioSurfaceInTransition) return 'studio-surface';
    return backdropLooks.frameCause();
  }

  /**
   * Whether a time-driven effect other than the camera's own motion changes
   * a pane's base this frame (fades, smoke, a backdrop that moves): neither a
   * kept base nor the samples of the last frame then serve it.
   */
  function baseLayerAnimationActive() {
    return (
      backdropFadeCause() !== null
      || (renderMode === 'smoke' && smokeRenderer.needsContinuousFrames())
      || backdropLooks.motionCause() !== null
    );
  }

  /**
   * Whether a layer over the highlights moves by itself this frame (the
   * flow, projectiles): a kept base serves it, the samples of the last frame
   * do not, since only those the rings cover are marked.
   */
  function overlayAnimationActive() {
    return overlayManager?.needsContinuousFrames() === true || projectileSystem.isAnimating();
  }

  /**
   * Build the spatial index of every presented large pane in a worker, so a
   * hover reader or a selection tool never pays for it on the main thread.
   * Panes below the interactive-index threshold keep their direct scan and
   * build nothing. Resolves once every requested build has settled; a failed
   * build is reported and leaves that pane to its press-time build.
   */
  function prepareSpatialQueryIndices() {
    const layout = getPresentedLayout();
    if (layout === null) return Promise.resolve();
    const builds = [];
    for (const pane of layout.panes) {
      const dimensionLevel = getPublishedDimensionLevel(pane.viewId);
      const count = getExactViewPositions(pane.viewId).length / dimensionLevel;
      if (count < INTERACTIVE_SPATIAL_INDEX_POINT_THRESHOLD) continue;
      builds.push(
        hpRenderer.buildSpatialIndexInBackground(pane.viewId).catch(error => {
          console.warn('[Viewer] Background spatial index failed:', error);
        })
      );
    }
    return Promise.all(builds).then(() => undefined);
  }

  /**
   * The first time-driven effect that still changes the next frame, by name,
   * or null. One list serves the frame loop and the schedule diagnostics, so
   * a report can never disagree with the loop.
   */
  function sceneAnimationCause() {
    if (isMovementKeyHeld()) return 'movement-key';
    if (
      Math.abs(velocityTheta) > INERTIA_MIN_VELOCITY ||
      Math.abs(velocityPhi) > INERTIA_MIN_VELOCITY
    ) {
      return 'orbit-inertia';
    }
    if (Math.hypot(velocityPanX, velocityPanY, velocityPanZ) > INERTIA_MIN_VELOCITY) {
      return 'pan-inertia';
    }
    if (vec3.length(freeflyVelocity) > 0) return 'freefly-coast';
    if (radius !== targetRadius) return 'zoom-easing';
    const fadeCause = backdropFadeCause();
    if (fadeCause !== null) return fadeCause;
    // An overlay owed frames that converge (a particle table being built, or
    // published and owed its particles).
    if (overlayManager?.needsOwedFrames() === true) return 'overlay';
    if (projectileSystem.isAnimating()) return 'projectile';
    // A burst settles only after its gesture is let go, so a held pause asks
    // for no frames; the release asks for the frame the settle starts from.
    if (presentedCameraSettlement.isPending() && !isCameraGestureHeld()) return 'camera-settlement';
    // Last, the animations that never end (AMBIENT_FRAME_CAUSES), so each
    // names a frame they alone ask for: the frames the ambient pacer may
    // hold back.
    const backdropMotionCause = backdropLooks.motionCause();
    if (backdropMotionCause !== null) return backdropMotionCause;
    if (renderMode === 'smoke' && smokeRenderer.needsContinuousFrames()) return 'smoke';
    if (overlayManager?.needsContinuousFrames() === true) return 'overlay-flow';
    if (highlightTools !== null && highlightTools.isHighlightAnimating()) return 'highlight';
    return null;
  }


  /**
   * What starts a settle window on a frame of `frameSize`: an invalidation, a
   * canvas resize, or a time-driven effect, by name; null when none. The frame
   * loop and getFrameScheduleState() both ask here, so the diagnostics can
   * never disagree with the loop.
   */
  function nextFrameCause(frameSize) {
    if (frameInvalidated) return 'invalidated';
    if (
      frameSize.width !== lastDrawnCanvasWidth ||
      frameSize.height !== lastDrawnCanvasHeight
    ) {
      return 'resize';
    }
    return sceneAnimationCause();
  }

  /** Whether the settle frames after the last cause have been drawn. */
  function settleWindowElapsed() {
    return framesDrawnSinceCause >= FRAME_SETTLE_MIN_FRAMES;
  }

  /**
   * The frame loop's callback: draw the scene while something asks for it
   * (`nextFrameCause`) or its settle window runs. The scene target is bound
   * once here, before the panes, and resolved onto the canvas in a
   * `finally`, so a pane that throws still puts its partial frame on screen
   * rather than leaving the frame before it. With antialiasing off both do
   * nothing and the panes are drawn straight to the canvas.
   */
  function render(timestamp) {
    // This callback is the armed frame; it re-arms only while drawing goes on.
    // Whether the frame before armed it, so it is timed from that frame (the
    // ambient pacer's GPU rule); one armed otherwise starts the chain afresh.
    const timedFromLastFrame = animationHandle !== null && animationHandle === frameArmedByLastFrame;
    frameArmedByLastFrame = null;
    animationHandle = null;
    // When this frame was asked for, read before it arms the next one.
    frameClock.callbackStarted();
    const frameStartedAt = performance.now();
    frameBeingDrawnStartedAt = frameStartedAt;
    if (disposed || webglContextLost || renderPaused) {
      // Stopped: queued phase work runs from a frame of its own.
      reconcileFramePhases();
      return;
    }
    // A context can be physically gone before `webglcontextlost` is delivered,
    // which is exactly the window a forced loss lands in and the reason the
    // asynchronous commits above fence on the same question. A frame drawn in
    // that window reaches the renderer's GL preflight, which refuses a lost
    // context by design; the refusal is terminal, the event that follows owns
    // the cleanup, and there is nothing to draw either way.
    if (isWebGLContextLostForAsyncCommit()) return;
    ambientFramePacer.frameStarted(timestamp, timedFromLastFrame);
    frameRest.frameStarted(timedFromLastFrame && drewInLastFrame ? frameStartedAt - lastFrameStartedAt : null);
    lastFrameStartedAt = frameStartedAt;
    drewInLastFrame = false;
    restedLastFrame = false;
    // Before this frame queues anything: the checks of what earlier tasks
    // wrote are read now if the GPU has run them and every frame.
    readDeferredWebGLErrorChecks(gl);
    // Coalesced input first, so what it changes is drawn in this frame.
    drainBeforeFramePhase();
    if (shownFocusId() !== focusedViewId && !getPresentedLayout()?.gridMultiview) {
      // A single view is drawn from the focused camera, which is another
      // view's now (`shownFocusId`): the picture stays until the focus is back.
      ensureFrameScheduled();
      drainAfterFramePhase();
      return;
    }
    const frameSize = canvasResizeObserver.getSize();
    const now = performance.now();
    const frameCause = nextFrameCause(frameSize);
    const ambientFrame = AMBIENT_FRAME_CAUSES.has(frameCause);
    if (ambientFrame && !ambientFramePacer.isDue(now)) {
      if (ambientFramePacer.watchesNextFrame(now)) {
        // The page's frames ran late behind the GPU (or the display interval
        // is still being measured): run the next animation frame without
        // drawing, so it is timed, until they have run on as long.
        ensureFrameScheduled();
        frameArmedByLastFrame = animationHandle;
      } else {
        // An ambient animation alone asks for this frame, and the main
        // thread has not yet been free for as long as the last frame held
        // it (or what it held is still being measured): leave the loop
        // unarmed, so the measuring task runs, and come back when the frame
        // is due.
        ambientFramePacer.wakeWhenDue(ensureFrameScheduled);
      }
      drainAfterFramePhase();
      return;
    }
    const cleared = frameSize.width !== lastDrawnCanvasWidth || frameSize.height !== lastDrawnCanvasHeight;
    if (
      !ambientFrame && !cleared
      && (frameCause !== null || !settleWindowElapsed())
      && frameRest.isOwed()
    ) {
      // The last frame held the page: what waited meanwhile is let in first,
      // and the next animation frame draws (frame-rest.js), and runs what
      // was queued for after a drawn frame: here nothing is drawn yet. A
      // canvas its resize cleared is drawn at once.
      restedLastFrame = true;
      ensureFrameScheduled();
      frameArmedByLastFrame = animationHandle;
      return;
    }
    if (fullDetailFrameCost.phase() !== 'verify' || (frameCause !== null && frameCause !== 'invalidated')) letHeldPictureGo();
    if (frameCause !== null) {
      lastFrameCauseTime = now;
      lastFrameCause = frameCause;
      framesDrawnSinceCause = 0;
    } else if (settleWindowElapsed()) {
      // Nothing on screen can change: the presented frame stays as it is,
      // and the loop stops until something asks for a frame. A pulse that
      // ended while its frame waited is owed nothing.
      ambientFramePacer.cancelWake();
      frameClock.stopped(now);
      drainAfterFramePhase();
      return;
    }
    // A drawn frame keeps the loop armed for its settle frames and running
    // effects. Armed before drawing, as the always-running loop was, so a
    // callback requested during the frame still runs behind the viewer's.
    ensureFrameScheduled();
    frameArmedByLastFrame = animationHandle;
    frameInvalidated = false;
    framesDrawnSinceCause += 1;
    lastDrawnCanvasWidth = frameSize.width;
    lastDrawnCanvasHeight = frameSize.height;
    renderFrameId = renderFrameId === Number.MAX_SAFE_INTEGER
      ? 0
      : renderFrameId + 1;
    const highlightsPulse = highlightTools !== null && highlightTools.isHighlightAnimating();
    overlaysMoveThisFrame = overlayAnimationActive();
    if (baseLayerAnimationActive()) {
      sceneGeneration += 1;
      baseGeneration += 1;
    } else if (highlightsPulse || overlaysMoveThisFrame) {
      sceneGeneration += 1;
    }
    if (!highlightsPulse && !overlaysMoveThisFrame) {
      // The kept bases serve only what moves over them; with nothing moving
      // they are given back.
      if (keptBaseRecords.size > 0) keptBaseRecords.clear();
      baseLayerCache.release();
    }
    if (!highlightsPulse && maskedPaneRecords.size > 0) maskedPaneRecords.clear();
    sceneTargetChangedThisFrame = true;
    panesKeptThisFrame = false;
    sceneMsaaTarget.beginFrame(frameSize.width, frameSize.height);
    ambientFramePacer.frameDrawn(frameStartedAt, ambientFrame);
    // The opening's frame-cost measurement opens the frame before its first
    // command (the GPU timer's query begins here).
    if (fullDetailFrameCost.isArmed()) fullDetailFrameCost.frameStarted(frameStartedAt);
    let sceneDrawn = false;
    try {
      renderSceneFrame();
      sceneDrawn = true;
    } catch (error) {
      // The loss can also happen *inside* the frame, after the check above
      // passed. The renderer identifies that refusal so this boundary can tell
      // it from a defect: rethrowing here reaches `window.onerror` and reports
      // a handled loss as a crash (`viewer-terminal-disposal.spec.mjs` asserts
      // no page error). Anything else is a real failure and still propagates
      // untouched.
      if (!isContextLostError(error)) {
        // The canvas holds a partial frame; the next frame redraws it, every
        // pane afresh (nothing drawn this frame can be retained).
        retainedLayoutKey = '';
        paneDrawRecords.clear();
        invalidateFrame();
        throw error;
      }
      const scheduledAnimationHandle = animationHandle;
      animationHandle = null;
      if (scheduledAnimationHandle !== null) {
        cancelAnimationFrame(scheduledAnimationHandle);
      }
      // Stop driving frames now. `webglcontextlost` still owns the terminal
      // ownership graph and runs whether or not it has been delivered yet.
      renderPaused = true;
    } finally {
      if (sceneTargetChangedThisFrame) {
        sceneMsaaTarget.resolveFrame(frameSize.width, frameSize.height, null);
      } else {
        sceneMsaaTarget.endFrameUnchanged();
      }
      // A frame that failed or lost its context is no sample.
      if (!sceneDrawn) fullDetailFrameCost.frameEnded(false);
    }
    // A frame that changed the canvas is presented, and so flushed, as the
    // animation frame ends; one that kept it (a retained settle frame, an
    // empty canvas) is not, and its fences are flushed where placed.
    const presented = sceneTargetChangedThisFrame && frameSize.width > 0 && frameSize.height > 0;
    // Its last command issued: whether the GPU still runs it, and how far
    // behind, the ambient pacer reads.
    if (sceneDrawn) fenceDrawnFrame(frameStartedAt, presented);
    drewInLastFrame = sceneDrawn;
    if (sceneDrawn && fullDetailFrameCost.isArmed()) {
      sampleFullDetailFrameCost(presented);
      // Measured, not seen (`tryChoice`).
      if (presented && heldPicture.isHeld()) heldPicture.show();
    } else if (sceneDrawn && knownFrameCostSaid !== null) {
      checkKnownFrameCost();
    }
    // What only reflects the drawn frame (readouts, observers) runs now.
    drainAfterFramePhase();
  }

  // Whether the opening's measurement waits for the cells to be drawn as
  // points again: in the smoke look a frame is no frame of every cell, and
  // how long the cloud takes says nothing of them.
  let frameCostAwaitsPoints = false;
  /** The answer said again and not yet checked against a drawn frame (`checkKnownFrameCost`). */
  let knownFrameCostSaid = null;

  /**
   * Draw the cells as points, or the smoke cloud in their place. An opening
   * being measured waits in the smoke look, and is measured once it is left
   * (after the frame that left it, where the smoke failed inside one).
   *
   * @param {'points'|'smoke'} mode
   */
  function showRenderMode(mode) {
    renderMode = mode;
    if (mode === 'smoke') {
      if (fullDetailFrameCost.isArmed()) {
        fullDetailFrameCost.disarm();
        frameCostAwaitsPoints = true;
      }
    } else if (frameCostAwaitsPoints) {
      queueMicrotask(() => {
        if (frameCostAwaitsPoints && renderMode !== 'smoke' && !disposed && !webglContextLost) measureFrameCostAfresh();
      });
    }
    publishPresentedViewStateChange('style', LIVE_VIEW_ID);
  }

  /**
   * The panes of the frame shown whose views are still there. A view can go
   * before the next frame is drawn (a jump in the history removes a kept view,
   * then gives the live one its embedding): it has no cells, dimension or
   * level left to ask for.
   */
  function presentedPanes() {
    return (presentedLayout?.panes ?? []).filter(({ viewId }) => viewId === LIVE_VIEW_ID || snapshotViewsById.has(viewId));
  }

  /**
   * What the frames drawn now are made of, as the frame-cost measurement
   * keeps its answers (`key`): each pane's dimension and cells, and what every
   * frame draws whatever its cells; `makeup` is the same without how many
   * cells they are. Two embeddings of one dimension are one
   * basis. Whether they are antialiased is said beside it: automatic
   * antialiasing follows the dimension once it is shown.
   */
  function frameCostBasis() {
    const panes = presentedPanes().map(({ viewId }) => {
      const dimension = getExactViewPositionDimension(viewId);
      return { dimension, cells: getExactViewPositions(viewId).length / dimension };
    });
    const frame = [
      lastDrawnCanvasWidth, lastDrawnCanvasHeight, currentShaderQuality,
      showGrid, showStudio, backdropLookId, showConnectivity, vectorFieldOverlay?.enabled === true,
    ];
    const antialiased = sceneMsaaTarget.isEnabled();
    return {
      key: JSON.stringify([panes.map(({ dimension, cells }) => `${dimension}:${cells}`), ...frame]),
      makeup: JSON.stringify([panes.map(({ dimension }) => dimension), antialiased, ...frame]),
      antialiased,
    };
  }

  /** Measure an opening: a dataset's cells published, grown or cut, or a restored context. */
  function openFrameCostMeasurement() {
    fullDetailFrameCost.forget();
    measureFrameCostAfresh();
  }

  /**
   * The same cells in another representation: what the choice was measured to
   * do for frames of this make-up is said again (`kind` 'known'), and not
   * measured again; for another dimension than before, it is measured.
   */
  function reopenFrameCostMeasurement() {
    const known = renderMode === 'smoke' ? null : fullDetailFrameCost.known();
    if (known === null) {
      measureFrameCostAfresh();
      return;
    }
    fullDetailOpening += 1;
    fullDetailFrameCost.disarm();
    knownFrameCostSaid = known;
    reportFullDetailFrameCost(frameCostReport('known', known));
  }

  /**
   * The first frame after an answer was said again (`reopenFrameCostMeasurement`)
   * is drawn: antialiased otherwise than the frames it was measured on, it is
   * no answer of these, and they are measured.
   */
  function checkKnownFrameCost() {
    const known = knownFrameCostSaid;
    knownFrameCostSaid = null;
    if (known !== null && known.antialiased !== sceneMsaaTarget.isEnabled()) measureFrameCostAfresh();
  }

  /**
   * Measure the frames drawn from now on (`full-detail-frame-cost.js`): an
   * opening, or a new framing the render controls ask for
   * (`measureFullDetailFrameCost`). Every one changes what the last answer
   * was measured on, so it is first said (`kind` 'measuring'), and the render
   * controls turn their own automatic choice off then: the opening is
   * measured with every cell drawn, and the choice is turned on and verified
   * again exactly as at the first opening. Levels of detail still on after
   * that were chosen by a person, a session or a caller: the opening is
   * theirs, and nothing is measured.
   */
  function measureFrameCostAfresh() {
    fullDetailOpening += 1;
    knownFrameCostSaid = null;
    reportFullDetailFrameCost({ kind: 'measuring' });
    frameCostAwaitsPoints = renderMode === 'smoke';
    if (hpRenderer.useAdaptiveLOD || frameCostAwaitsPoints) {
      fullDetailFrameCost.disarm();
      return;
    }
    fullDetailFrameCost.arm();
    // Asked for, not left to whatever next draws a frame: a measurement left
    // armed on a still scene (a framing asked for after the camera settled
    // draws nothing more) answered at the next hover or pulse, and turned
    // level of detail on under whatever ran then.
    askFrameCostFrame();
  }

  /**
   * Whether the opening's frame-cost measurement still owes frames: armed
   * (it asks for the frames it samples, and its answer can turn level of
   * detail and culling on) while the loop can draw, or a sampled frame
   * still being read. A paused, lost or disposed viewer draws nothing: the
   * measurement waits with it.
   */
  function frameCostOwesFrames() {
    if (fullDetailFrameCost.isSampling()) return true;
    return fullDetailFrameCost.isArmed() && !disposed && !webglContextLost && !renderPaused;
  }

  /**
   * Whether the frame just drawn is one of every cell by setting: levels of
   * detail off (with them on, a person, a session or a caller chose fewer
   * cells already, and a frame drawn before the levels land is no measure of
   * the choice), and every presented pane drew every cell. Culling may be on:
   * a frame of the whole view still draws every cell, and level of detail is
   * still to decide. A frame of a view that is gone since is no frame of what
   * is shown.
   */
  function presentedAtFullDetail() {
    if (drawsNoCells() || presentedLayout === null) return false;
    if (hpRenderer.useAdaptiveLOD) return false;
    const panes = presentedPanes();
    return panes.length === presentedLayout.panes.length
      && panes.every(({ viewId }) => hpRenderer.getCurrentLODLevel(viewId) === -1);
  }

  /**
   * The frame just drawn, to the opening's frame-cost measurement: the first
   * answer is of frames of every cell; a verification of the automatic
   * choice, of frames drawn with it in effect (its trees built and adopted:
   * until then a frame still draws every cell).
   *
   * @param {boolean} presented - Whether the frame changed the page's canvas
   */
  function sampleFullDetailFrameCost(presented) {
    const measuringFull = fullDetailFrameCost.phase() === 'full';
    if (measuringFull && drawsNoCells()) {
      // No cells: nothing to measure, and nothing left armed (a scene is not
      // settled while it is).
      fullDetailFrameCost.disarm();
      return;
    }
    // A frame that kept a pane as it was did not draw its cells.
    const eligible = !panesKeptThisFrame
      && (measuringFull ? presentedAtFullDetail() : hpRenderer.isPresentedGeometrySettled());
    const fewer = measuringFull && eligible ? presentedDrawsFewer() : null;
    if (fewer !== null && !fewer.lod && !fewer.culling) {
      // Nothing the page could turn on would draw fewer cells of this frame
      // (no reduced level for its cells, every cell in view): no answer
      // could change what is drawn, so no frame is asked for to measure it.
      // On a GPU that takes seconds a frame, those frames were most of an
      // opening's time. The next framing is looked at afresh
      // (`nothing-fewer`).
      fullDetailFrameCost.disarm();
      reportFullDetailFrameCost({ kind: 'nothing-fewer' });
      return;
    }
    fullDetailFrameCost.frameEnded(eligible, { presented, cells: presentedCells, culls: fewer?.culling });
  }

  /** How many cells the frame just drawn drew over its panes, of how many they show. */
  function presentedCells() {
    const cells = { drawn: 0, all: 0 };
    for (const { viewId } of presentedPanes()) {
      if (hpRenderer.hasStats(viewId)) cells.drawn += hpRenderer.getStats(viewId).visiblePoints;
      cells.all += getExactViewPositions(viewId).length / getExactViewPositionDimension(viewId);
    }
    return cells;
  }

  /**
   * What the automatic choice could draw fewer of in the frame just drawn,
   * pane by pane: `lod`, a pane whose cells have a reduced level
   * (`lodLadder`); `culling`, a pane some of whose cells may lie outside
   * its view (the corners of its cells' bounds, through the camera it was
   * just drawn with, `recordPaneDraw`, outside the clip volume). Exact where
   * it says no: a pane whose bounds lie in its view culls nothing.
   *
   * @returns {{lod: boolean, culling: boolean}}
   */
  function presentedDrawsFewer() {
    const fewer = { lod: false, culling: false };
    for (const pane of presentedPanes()) {
      const dimension = getPublishedDimensionLevel(pane.viewId);
      const positions = getExactViewPositions(pane.viewId);
      if (positions.length === 0) continue;
      if (lodLadder(positions.length / dimension).length > 1) fewer.lod = true;
      if (!fewer.culling && cellsMayLeaveView(pane.viewId, positions, dimension)) fewer.culling = true;
    }
    return fewer;
  }

  function cellsMayLeaveView(viewId, positions, dimension) {
    // The camera the pane on screen was last drawn with (a retained pane
    // keeps its record); none: not known to hold them all.
    const record = paneDrawRecords.get(viewId);
    if (record === undefined) return true;
    const { min, max } = readPositionBounds(positions, dimension);
    const m = record.mvp;
    for (let corner = 0; corner < 8; corner++) {
      const x = corner & 1 ? max[0] : min[0];
      const y = corner & 2 ? max[1] : min[1];
      const z = corner & 4 ? max[2] : min[2];
      const w = m[3] * x + m[7] * y + m[11] * z + m[15];
      if (!(w > 0)) return true;
      if (Math.abs(m[0] * x + m[4] * y + m[8] * z + m[12]) > w) return true;
      if (Math.abs(m[1] * x + m[5] * y + m[9] * z + m[13]) > w) return true;
      if (Math.abs(m[2] * x + m[6] * y + m[10] * z + m[14]) > w) return true;
    }
    return false;
  }

  /** The frame-phase driver: this viewer while its loop runs. */
  const framePhaseDriver = Object.freeze({
    isRunning: () => (
      frameLoopStarted && !disposed && !webglContextLost && !renderPaused
    ),
    requestFrame: () => ensureFrameScheduled(),
  });

  /**
   * Tell the frame phases whether this viewer drives them now (after the loop
   * starts or stops), so queued work is never stranded.
   */
  function reconcileFramePhases() {
    setFramePhaseDriver(disposed ? null : framePhaseDriver);
  }

  /**
   * One smoke-renderer call for this frame's camera: it draws the cloud over
   * the scene once its noise textures exist, and before that only starts or
   * settles their build. A failure returns the view to points and reports it.
   */
  function renderSmokeCloud(width, height) {
    // The inverse view-projection the smoke's ray march starts from.
    mat4.multiply(viewProjMatrix, projectionMatrix, viewMatrix);
    mat4.invert(invViewProjMatrix, viewProjMatrix);
    try {
      _smokeRenderParams.eye = eye;
      _smokeRenderParams.width = width;
      _smokeRenderParams.height = height;
      _smokeRenderParams.sceneFramebuffer =
        sceneMsaaTarget.getSceneFramebuffer();
      smokeRenderer.render(_smokeRenderParams);
    } catch (error) {
      showRenderMode('points');
      const exactError = error instanceof Error
        ? error
        : Object.assign(new Error('Smoke rendering failed with a non-Error value.'), { code: 'smoke-rendering-failed' });
      if (smokeRenderFailureHandler === null) {
        queueMicrotask(() => {
          throw exactError;
        });
      } else {
        try {
          smokeRenderFailureHandler(exactError);
        } catch (observerError) {
          queueMicrotask(() => {
            throw observerError;
          });
        }
      }
    }
  }

  function renderSceneFrame() {
    hpRenderer.beginFrame();
    const now = performance.now();
    const timeSeconds = now / 1000;
    const frameStep = frameClock.drawn(now);
    const dt = frameStep.motionSeconds;
    frameTransitionSeconds = frameStep.transitionSeconds;
    keyFrameFrom = now - dt * 1000;
    keyFrameTo = now;

    if (navigationMode === 'free') {
      updateFreefly(dt);
    } else {
      updateOrbitPlanarKeys(dt);
      updateSmoothZoom(dt);
      updateInertia(dt);
    }
    // The keys released during this frame have moved the camera.
    activeKeys.endFrame(now);

    projectileSystem.update(dt);

    // Update charge indicator UI (handled by projectile system)
    projectileSystem.updateChargeUI();

    // Backdrop fades move toward their target in either direction: a grid
    // whose target drops (Grid light 0.85 to Grid dark 0.75) must come down
    // too, or it stays above the target and the scheduler redraws every
    // frame for good. With reduced motion requested they complete at once.
    // They advance by the wall time they have run, so each lasts its duration
    // however slow a frame is (`frame-clock.js`).
    const fadeStep = prefersReducedMotion() ? Infinity : gridTransitionSpeed * frameTransitionSeconds;
    gridOpacity = moveToward(gridOpacity, showGrid ? targetGridOpacity : 0, fadeStep);
    // The studio backdrop fades at the grid's rate. Panes still crossing
    // between floor and dot surface report themselves while this frame draws.
    studioOpacity = moveToward(studioOpacity, showStudio ? 1 : 0, fadeStep);
    studioSurfaceInTransition = false;
    backdropLooks.advance(frameTransitionSeconds);

    const canvasSize = canvasResizeObserver.getSize();
    const width = canvasSize.width;
    const height = canvasSize.height;
    if (presentedViewStateListeners.size !== 0) {
      trackPresentedFrameState(now, width, height);
    }

    if (drawsNoCells()) {
      // What stands over the plot (the selection bar, the empty view's line)
      // is placed from the presented layout: resolved here too, so it follows
      // the sidebar and the window while no cell is drawn. The names of a
      // grid's views go with the views.
      getPresentedLayout();
      hideViewTitles();
      retainedLayoutKey = '';
      _renderVelocityViewIds.length = 0;
      prepareVelocityFrame(_renderVelocityViewIds);
      gl.viewport(0, 0, width, height);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      return;
    }

    updateCamera(width, height);
    mat4.multiply(mvpMatrix, projectionMatrix, viewMatrix);
    mat4.multiply(mvpMatrix, mvpMatrix, modelMatrix);

		    // The cloud's noise textures build over many frames (seconds on
		    // software GL): until they are ready the smoke renderer only starts or
		    // settles that build, and the cells are drawn as points below.
		    if (renderMode === 'smoke' && !smokeRenderer.hasNoiseTextures()) {
		      renderSmokeCloud(width, height);
		    }
		    if (renderMode === 'smoke' && smokeRenderer.hasNoiseTextures()) {
		      // Smoke draws the live view alone: every kept view is dormant.
		      _presentedViewIdsScratch.length = 1;
		      _presentedViewIdsScratch[0] = LIVE_VIEW_ID;
		      hpRenderer.setPresentedViews(_presentedViewIdsScratch);
		      scaleBars.keepOnly(_presentedViewIdsScratch);
		      tissueImages.keepOnly(_presentedViewIdsScratch);
		      showLayerColors();
		      retainedLayoutKey = '';
		      _renderVelocityViewIds.length = 0;
		      prepareVelocityFrame(_renderVelocityViewIds);
		      gl.viewport(0, 0, width, height);
		      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
		      // Draw the background layers first (render during fade-out too)
		      const smokeLayout = getPresentedLayout();
		      if (smokeLayout !== null) {
		        drawStudioBackdrop(
		          LIVE_VIEW_ID,
		          eye,
		          width / smokeLayout.cssWidth,
		          smokeLayout.presentedArea.cssLeft / smokeLayout.cssWidth,
		          navigationMode
		        );
		        drawBackdropLook(
		          LIVE_VIEW_ID,
		          eye,
		          width / smokeLayout.cssWidth,
		          smokeLayout.presentedArea.cssLeft / smokeLayout.cssWidth,
		          navigationMode,
		          width,
		          height
		        );
		      }
		      if (gridOpacity > 0) {
		        drawGrid();
		      }
      // Render smoke with alpha blending on top of grid
      renderSmokeCloud(width, height);
      // One pane over the whole canvas, as a single view of points: its
      // centroid labels stand where they do there, and follow the camera.
      if (smokeLayout !== null) {
        centroidLabels.placePaneLabels(LIVE_VIEW_ID, smokeLayout.panes[0]);
        scaleBars.place(LIVE_VIEW_ID, smokeLayout.panes[0]);
        centroidLabels.updateLayerVisibility();
      }
      return;
    }

    // Determine views to render (include centroid data for each view).
    // The preallocated array is overwritten in place and then truncated:
    // `length = 0` would release its backing store, and the pushes after it
    // would allocate a new one every frame.
    let renderViewCount = 0;

    // Add live view only if not hidden
    if (!liveViewHidden) {
      _liveRenderViewRecord.label = liveViewLabel;
      _liveRenderViewRecord.colors = colorsArray;
      _liveRenderViewRecord.transparency =
        transparencyArray;
      _liveRenderViewRecord.centroidCount = centroidPoints.count;
      _liveRenderViewRecord.cameraState = liveCameraState;
      _renderAllViews[renderViewCount++] = _liveRenderViewRecord;
    }

    for (let index = 0; index < snapshotViews.length; index++) {
      _renderAllViews[renderViewCount++] =
        getSnapshotRenderViewRecord(snapshotViews[index]);
    }
    _renderAllViews.length = renderViewCount;

    const layout = getPresentedLayout();
    if (layout === null) {
      retainedLayoutKey = '';
      _renderVelocityViewIds.length = 0;
      prepareVelocityFrame(_renderVelocityViewIds);
      gl.viewport(0, 0, width, height);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      return;
    }

    // Single view: one pane over the whole canvas, its projection centered on
    // the presented area (updateCamera already configured exactly that).
    // The views drawn this frame; a kept view that is not is dormant (its
    // stores are the first released when memory runs out).
    _presentedViewIdsScratch.length = layout.panes.length;
    for (let index = 0; index < layout.panes.length; index++) {
      _presentedViewIdsScratch[index] = layout.panes[index].viewId;
    }
    hpRenderer.setPresentedViews(_presentedViewIdsScratch);
    scaleBars.keepOnly(_presentedViewIdsScratch);
    tissueImages.keepOnly(_presentedViewIdsScratch);
    showLayerColors();
    if (!layout.gridMultiview) {
      const pane = layout.panes[0];
      const view = _renderAllViews[pane.viewIndex];
      if (!view || view.id !== pane.viewId) {
        throw Object.assign(new Error(
          `Focused view "${pane.viewId}" is absent from the published render layout.`
        ), { code: 'focused-view-missing' });
      }
      // One pane over the whole canvas: a frame that would draw exactly what
      // the scene target already holds (the settle frame after a change)
      // draws nothing.
      const singleKey = `single:${pane.viewId}:${pane.viewportX},${pane.viewportY},${pane.viewportWidth},${pane.viewportHeight};`;
      const retainSingle = sceneTargetRetained(width, height) && singleKey === retainedLayoutKey;
      retainedLayoutKey = singleKey;
      if (!retainSingle) paneDrawRecords.clear();
      if (retainSingle && paneIsUnchanged(paneDrawRecords.get(view.id), mvpMatrix, pane, navigationMode)) {
        sceneTargetChangedThisFrame = false;
        panesKeptThisFrame = true;
        return;
      }
      recordPaneDraw(view.id, mvpMatrix, pane, navigationMode);
      gl.viewport(0, 0, width, height);
      const maskedSingle = maskedPulsePaneReady(view.id, pane, navigationMode, retainSingle);
      if (!maskedSingle) gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | sceneStencilClearBit());

      _renderVelocityViewIds[0] = view.id;
      _renderVelocityViewIds.length = 1;
      prepareVelocityFrame(_renderVelocityViewIds);
      centroidPoints.ensureView(view);

      const snapshotId = requireSnapshotBufferId(view.id);
      renderSingleView(
        pane,
        view.id,
        view.centroidCount,
        snapshotId,
        dt,
        timeSeconds,
        navigationMode,
        maskedSingle
      );
      hideViewTitles(); // No titles in single/fullscreen mode
      centroidLabels.updateLayerVisibility();
      return;
    }

    // Grid mode: render multiple viewports, one scissored pane per view, all
    // inside the presented area. A pane that has not changed since it was
    // drawn keeps its pixels in the scene target: orbiting one pane of four
    // redraws one pane. The whole target is cleared and every pane drawn only
    // when the target, the layout, the inventory or the background changed.
    let layoutKey = '';
    for (const pane of layout.panes) {
      layoutKey += `${pane.viewId}:${pane.viewportX},${pane.viewportY},${pane.viewportWidth},${pane.viewportHeight};`;
    }
    const retainPanes = sceneTargetRetained(width, height) && layoutKey === retainedLayoutKey;
    retainedLayoutKey = layoutKey;
    if (!retainPanes) {
      paneDrawRecords.clear();
      gl.viewport(0, 0, width, height);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    }
    let panesDrawn = retainPanes ? 0 : 1;

    const viewCount = _renderAllViews.length;
    if (viewCount !== layout.panes.length) {
      throw Object.assign(new Error('The presented layout does not match the render inventory.'), { code: 'presented-layout-differs' });
    }
    for (let index = 0; index < viewCount; index++) {
      _renderVelocityViewIds[index] = _renderAllViews[index].id;
    }
    _renderVelocityViewIds.length = viewCount;
    prepareVelocityFrame(_renderVelocityViewIds);

    // Update view title chips
    updateViewTitles(_renderAllViews, layout);
    showViewTitles();

    // Store active view's matrices (computed once in updateCamera before this loop)
    // Use preallocated scratch matrix to avoid per-frame allocation
    mat4.copy(_activeViewMatrixScratch, viewMatrix);
    const activeRadius = radius;

    // Frustum culling and LOD work per-view: each renderSingleView call receives
    // the correct mvpMatrix and cameraDistance for that view's camera

    try {
      gl.enable(gl.SCISSOR_TEST);
      try {
        for (let i = 0; i < viewCount; i++) {
        const view = _renderAllViews[i];
        const pane = layout.panes[i];
        if (pane.viewId !== view.id) {
          throw Object.assign(new Error(
            `Presented pane ${i} belongs to "${pane.viewId}", not "${view.id}".`
          ), { code: 'presented-pane-order' });
        }

        const followsCamera = cameraFollowers.has(view.id);
        let paneNavigationMode = navigationMode;

        // OPTIMIZATION: Use cached view matrices instead of per-frame recalculation
        // No global state modification, no applyCameraStateTemporarily, no updateCamera
        if (followsCamera) {
          // The focused view and its linked followers: the freshly computed
          // active view matrix.
          mat4.copy(viewMatrix, _activeViewMatrixScratch);
          radius = activeRadius;
        } else {
          const cached = cachedViewMatrices.get(view.id);
          const cameraState = getViewCameraState(view.id);
          paneNavigationMode = cameraState.navigationMode;
          if (cached) {
            // Use pre-computed cached viewMatrix directly
            mat4.copy(viewMatrix, cached.viewMatrix);
            radius = cached.radius;
          } else {
            // No cache exists yet - compute correct matrix immediately from camera state
            // This avoids a one-frame jump where the wrong camera would be used
            // Compute and cache the view matrix from exact published state.
            const tempViewMatrix = mat4.create();
            computeViewMatrixFromState(cameraState, tempViewMatrix);
            mat4.copy(viewMatrix, tempViewMatrix);
            radius = cameraState.orbit.radius;
            // Cache for future frames
            updateCachedViewMatrix(view.id, cameraState);
          }
        }

        mat4.copy(projectionMatrix, getPresentedPaneProjection(layout, i));
        mat4.multiply(mvpMatrix, projectionMatrix, viewMatrix);
        mat4.multiply(mvpMatrix, mvpMatrix, modelMatrix);

          if (retainPanes && paneIsUnchanged(paneDrawRecords.get(view.id), mvpMatrix, pane, paneNavigationMode)) {
            panesKeptThisFrame = true;
            continue;
          }
          panesDrawn += 1;

          // Set viewport and clear this pane (a retained frame keeps the
          // other panes' pixels, so the pane clears its own color too).
          gl.viewport(
            pane.viewportX,
            pane.viewportY,
            pane.viewportWidth,
            pane.viewportHeight
          );
          gl.scissor(
            pane.viewportX,
            pane.viewportY,
            pane.viewportWidth,
            pane.viewportHeight
          );
          const maskedPane = maskedPulsePaneReady(view.id, pane, paneNavigationMode, retainPanes);
          if (!maskedPane) {
            gl.clear(
              (retainPanes ? gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT : gl.DEPTH_BUFFER_BIT)
                | sceneStencilClearBit()
            );
          }
          recordPaneDraw(view.id, mvpMatrix, pane, paneNavigationMode);

          // Recreate only when the immutable position/color publication changes.
          centroidPoints.ensureView(view);

          const snapshotId = requireSnapshotBufferId(view.id);
          renderSingleView(
            pane,
            view.id,
            view.centroidCount,
            snapshotId,
            dt,
            timeSeconds,
            paneNavigationMode,
            maskedPane
          );
        }
      } finally {
          // The next frame clears the full canvas before re-entering grid
          // panes. A failed pane must never clip that clear or later draws.
          gl.disable(gl.SCISSOR_TEST);
      }
    } finally {
      // Restore the active camera/matrix ownership even when one pane throws;
      // the already-scheduled next frame then starts from coherent state.
      mat4.copy(viewMatrix, _activeViewMatrixScratch);
      radius = activeRadius;
      configureFullCanvasProjection(
        projectionMatrix,
        width / height
      );
      mat4.multiply(mvpMatrix, projectionMatrix, viewMatrix);
      mat4.multiply(mvpMatrix, mvpMatrix, modelMatrix);
    }

	    // Aggregate label layer visibility once per frame (after all views render).
	    centroidLabels.updateLayerVisibility();
	    if (panesDrawn === 0) sceneTargetChangedThisFrame = false;
	  }

  /**
   * The share of the way to the background a view's cells are drawn
   * (`renderParams.highlightTint`): `HIGHLIGHT_TINT` while the setting is
   * on and the highlight shown has a cell the view shows (by its filtering,
   * whatever its level of detail: the tint never moves with the camera).
   * A view whose highlights cannot be read is drawn untinted, and said.
   *
   * @param {string} viewId
   * @returns {number}
   */
  function highlightTintOf(viewId) {
    if (!highlightTintOn || highlightTools === null || highlightTools.highlightArray === null) return 0;
    return highlightTools.showsHighlightedCell(viewId, getExactViewTransparency(viewId)) ? HIGHLIGHT_TINT : 0;
  }

  function paneHighlightTint(viewId) {
    try {
      return highlightTintOf(viewId);
    } catch (error) {
      reportHighlightRenderFailure(error, viewId);
      return 0;
    }
  }

  /**
   * Whether this frame's panes may keep their bases (base-layer-cache.js):
   * something over the cells moves by itself (the highlights' pulse, the
   * flow, projectiles), and the frame is single-sampled into the drawing
   * buffer. A frame whose cost is measured (`full-detail-frame-cost.js`)
   * keeps none: what it is asked is how long the cells take.
   */
  function keepsBasesThisFrame() {
    return baseLayerCaching
      && (overlaysMoveThisFrame || (highlightTools !== null && highlightTools.isHighlightAnimating()))
      && !fullDetailFrameCost.isArmed()
      && !sceneMsaaTarget.isMultisampledThisFrame()
      && sceneMsaaTarget.getSceneFramebuffer() === null;
  }

  /** Whether a pane's base would be drawn now as it was last. */
  function baseIsAsLastDrawn(viewId, pane, paneNavigationMode) {
    const record = keptBaseRecords.get(viewId);
    if (
      record === undefined
      || record.generation !== baseGeneration
      || record.navigationMode !== paneNavigationMode
      || record.x !== pane.viewportX
      || record.y !== pane.viewportY
      || record.width !== pane.viewportWidth
      || record.height !== pane.viewportHeight
    ) {
      return false;
    }
    for (let index = 0; index < 16; index++) {
      if (record.mvp[index] !== mvpMatrix[index]) return false;
    }
    return true;
  }

  /**
   * @param {boolean} kept - Whether the base just drawn is the kept one, or
   *   was drawn with the rest of the pane
   * @param {boolean} moved - Whether it is another than in the frame before
   */
  function recordBase(viewId, pane, paneNavigationMode, fogNear, fogFar, kept, moved) {
    let record = keptBaseRecords.get(viewId);
    if (record === undefined) {
      record = { mvp: new Float32Array(16) };
      keptBaseRecords.set(viewId, record);
    }
    record.mvp.set(mvpMatrix);
    record.framebuffer = kept ? baseLayerCache.baseFramebuffer() : null;
    record.generation = baseGeneration;
    record.navigationMode = paneNavigationMode;
    record.x = pane.viewportX;
    record.y = pane.viewportY;
    record.width = pane.viewportWidth;
    record.height = pane.viewportHeight;
    record.fogNear = fogNear;
    record.fogFar = fogFar;
    record.moved = moved;
    if (kept) keptBasesDrawn += 1;
  }

  /**
   * Whether a multisampled pane can be drawn again only under its rings this
   * frame (pulse-sample-mask.js): highlights pulse, the scene target still
   * holds what the pane drew last frame (`retained`), and that draw had the
   * same base (generation, camera, viewport) and the same highlight records.
   * The pane's highlight records are brought up to date first, as its draw
   * would; a change there draws the pane whole. Issues no draw.
   */
  function maskedPulsePaneReady(viewId, pane, paneNavigationMode, retained) {
    if (
      !retained
      || !baseLayerCaching
      || highlightTools === null
      || !highlightTools.isHighlightAnimating()
      || overlaysMoveThisFrame
      || fullDetailFrameCost.isArmed()
      || !sceneMsaaTarget.isMultisampledThisFrame()
      || !pulseSampleMask.isReady()
    ) {
      return false;
    }
    const record = maskedPaneRecords.get(viewId);
    if (
      record === undefined
      || record.framebuffer !== sceneMsaaTarget.getSceneFramebuffer()
      || record.generation !== baseGeneration
      || record.navigationMode !== paneNavigationMode
      || record.x !== pane.viewportX
      || record.y !== pane.viewportY
      || record.width !== pane.viewportWidth
      || record.height !== pane.viewportHeight
    ) {
      return false;
    }
    for (let index = 0; index < 16; index++) {
      if (record.mvp[index] !== mvpMatrix[index]) return false;
    }
    try {
      highlightTools.syncHighlightBufferForLod(
        getExactViewPositions(viewId),
        viewId,
        getExactViewTransparency(viewId),
        getPublishedDimensionLevel(viewId)
      );
    } catch (error) {
      reportHighlightRenderFailure(error, viewId);
      return false;
    }
    return highlightTools.highlightDrawSerial(viewId) === record.highlightSerial;
  }

  /**
   * The stencil bit for a pane's clear: the multisampled scene target has a
   * stencil, which the ring pass marks (pulse-sample-mask.js); the default
   * framebuffer has none.
   */
  function sceneStencilClearBit() {
    return sceneMsaaTarget.isMultisampledThisFrame() ? gl.STENCIL_BUFFER_BIT : 0;
  }

  /**
   * What a multisampled pane's samples now hold, its rings marked in the
   * stencil (maskedPulsePaneReady).
   */
  function recordMaskedPane(viewId, pane, paneNavigationMode) {
    let record = maskedPaneRecords.get(viewId);
    if (record === undefined) {
      record = { mvp: new Float32Array(16) };
      maskedPaneRecords.set(viewId, record);
    }
    record.mvp.set(mvpMatrix);
    record.framebuffer = sceneMsaaTarget.getSceneFramebuffer();
    record.generation = baseGeneration;
    record.navigationMode = paneNavigationMode;
    record.x = pane.viewportX;
    record.y = pane.viewportY;
    record.width = pane.viewportWidth;
    record.height = pane.viewportHeight;
    record.highlightSerial = highlightTools.highlightDrawSerial(viewId);
  }

  /**
   * Draw one view into one presented pane. `masked`: the caller did not clear
   * the pane because maskedPulsePaneReady said its samples are kept; the pane
   * is then drawn only where the rings were and are.
   */
  function renderSingleView(
    pane,
    viewId,
    overrideCentroidCount,
    snapshotBufferId = null,
    dtSeconds = 0.016,
    timeSeconds = 0,
    paneNavigationMode,
    masked = false
  ) {
    // Every pass of the pane (points, centroids, projectiles, the sprite
    // scale) reads the field of view the pane is projected with
    // (`configurePaneProjection`): its own shape's, not the presented area's.
    const presentedFov = fov;
    fov = pane.fov;
    if (!masked) {
      try {
        drawPane(pane, viewId, overrideCentroidCount, snapshotBufferId, dtSeconds, timeSeconds, paneNavigationMode, false);
      } finally {
        fov = presentedFov;
      }
      return;
    }
    let completed = false;
    try {
      drawPane(pane, viewId, overrideCentroidCount, snapshotBufferId, dtSeconds, timeSeconds, paneNavigationMode, true);
      completed = true;
    } finally {
      fov = presentedFov;
      if (completed) {
        pulseSampleMask.endPane();
      } else {
        // The frame failed; the boundary redraws everything whole. Only the
        // stencil state is put back here.
        try {
          pulseSampleMask.endPane();
        } catch {
          // Already failing: the first error is the one reported.
        }
      }
    }
  }

  /** A pane's points, from its snapshot's buffer where it has one (no data upload). */
  function drawPaneCells(snapshotBufferId, renderParams) {
    try {
      if (snapshotBufferId) {
        hpRenderer.renderWithSnapshot(snapshotBufferId, renderParams, false);
      } else {
        hpRenderer.render(renderParams, false);
      }
    } catch (error) {
      if (!(error instanceof InkTargetsRefused)) throw error;
      leaveRefusedInk(error);
    }
  }

  /**
   * Bring the overlays up to a pane's frame, each drawn later at its own
   * place among the pane's layers, into `outputFramebuffer`. Answers what
   * they read of the pane, or null when an update failed: they then draw
   * nothing in this frame.
   */
  function updatePaneOverlays(pane, isSnapshot, renderParams, dtSeconds, timeSeconds, outputFramebuffer) {
    const vid = pane.viewId;
    let options = overlayCtxOptionsByView.get(vid);
    if (options === undefined) {
      options = {
        gl,
        viewId: vid,
        hpRenderer,
        getViewPositions: () => getExactViewPositions(vid),
        getViewTransparency: () => getExactViewTransparency(vid),
        target: {},
      };
      overlayCtxOptionsByView.set(vid, options);
    }
    options.frameId = renderFrameId;
    options.renderParams = renderParams;
    options.timeSeconds = timeSeconds;
    options.deltaTimeSeconds = dtSeconds;
    options.reducedMotion = prefersReducedMotion();
    options.isSnapshot = isSnapshot;
    options.dimensionLevel = renderParams.dimensionLevel;
    options.layoutKey = viewLayoutKeys.get(vid) ?? null;
    // The ratio the points are drawn at.
    options.devicePixelRatio = pointSizePixelRatio;
    options.viewportX = pane.viewportX;
    options.viewportY = pane.viewportY;
    options.scissorEnabled = pane.scissorEnabled;
    options.outputFramebuffer = outputFramebuffer;
    try {
      const context = buildOverlayContext(options);
      overlayManager.update(dtSeconds, context);
      return context;
    } catch (error) {
      settleVelocityRenderFailure(error);
      return null;
    }
  }

  /**
   * A pane's selection rings, from the view's own positions and visibility.
   * Answers whether the rings marked the samples they cover for the next
   * frame: while highlights pulse in a multisampled frame they do
   * (pulse-sample-mask.js).
   */
  function drawPaneHighlights(vid, renderParams, highlightTime, masked) {
    const positions = getExactViewPositions(vid);
    const transparency = getExactViewTransparency(vid);
    try {
      highlightTools.syncHighlightBufferForLod(
        positions,
        vid,
        transparency,
        renderParams.dimensionLevel
      );
    } catch (error) {
      reportHighlightRenderFailure(error, vid);
    }
    const marksRings = sceneMsaaTarget.isMultisampledThisFrame()
      && baseLayerCaching
      && highlightTools.isHighlightAnimating();
    let ringsMarked = false;
    try {
      if (marksRings) pulseSampleMask.beginRingPass(masked);
      // A failed replacement upload leaves the last accepted generation
      // authoritative and drawable. Its draw failure boundary is independent
      // so connectivity, centroids, projectiles, and later panes still run.
      highlightTools.drawHighlights(renderParams, highlightTime);
      ringsMarked = marksRings;
    } catch (error) {
      reportHighlightRenderFailure(error, vid);
    } finally {
      if (marksRings) pulseSampleMask.endRingPass(masked);
    }
    return ringsMarked;
  }

  /** A pane's compass, under the camera of its view (each its own while cameras are not linked). */
  function drawPaneOrbitAnchor(vid, width, height) {
    let viewTheta = theta;
    let viewPhi = phi;
    let viewTarget = target;
    let viewRadius = radius;
    if (!cameraFollowers.has(vid)) {
      const camState = getViewCameraState(vid);
      viewTheta = camState.orbit.theta;
      viewPhi = camState.orbit.phi;
      viewTarget = camState.orbit.target;
      viewRadius = camState.orbit.radius;
    }
    _orbitAnchorDrawParams.viewId = vid;
    _orbitAnchorDrawParams.viewTheta = viewTheta;
    _orbitAnchorDrawParams.viewPhi = viewPhi;
    _orbitAnchorDrawParams.viewTarget = viewTarget;
    _orbitAnchorDrawParams.viewRadius = viewRadius;
    _orbitAnchorDrawParams.pointBoundsRadius = projectileSystem.getPointBoundsRadius();
    _orbitAnchorDrawParams.bgColor = bgColor;
    _orbitAnchorDrawParams.use3D =
      SHADER_QUALITY_TRAITS[currentShaderQuality].sphere;
    _orbitAnchorDrawParams.fogDensity = fogOf(vid);
    _orbitAnchorDrawParams.lightingStrength = lightingOf(vid);
    _orbitAnchorDrawParams.navigationMode = 'orbit';
    _orbitAnchorDrawParams.viewportWidth = width;
    _orbitAnchorDrawParams.viewportHeight = height;
    _orbitAnchorDrawParams.pixelRatio = pointSizePixelRatio;
    orbitAnchorRenderer.draw(_orbitAnchorDrawParams);
  }

  /**
   * Draw one view into one presented pane. The caller has bound the pane's
   * viewport (and scissor, for grid cells) and its projection.
   */
  function drawPane(
    pane,
    viewId,
    overrideCentroidCount,
    snapshotBufferId,
    dtSeconds,
    timeSeconds,
    paneNavigationMode,
    masked
  ) {
    const width = pane.viewportWidth;
    const height = pane.viewportHeight;
    const viewportX = pane.viewportX;
    const viewportY = pane.viewportY;
    const scissorEnabled = pane.scissorEnabled;
		    const vid = assertViewId(viewId);
		    const exactPaneNavigationMode = assertNavigationMode(
		      paneNavigationMode
		    );
		    if (pane.viewId !== vid) {
		      throw Object.assign(new Error(
		        `View "${vid}" cannot render into the pane of "${pane.viewId}".`
		      ), { code: 'pane-other-view' });
		    }
		    if (
		      !Number.isSafeInteger(viewportX) ||
		      viewportX < 0 ||
		      !Number.isSafeInteger(viewportY) ||
		      viewportY < 0 ||
		      typeof scissorEnabled !== 'boolean'
		    ) {
		      throw new ContractError('view-viewport',
		        `Viewport ownership for view "${vid}" is invalid.`
		      );
		    }
		    if (!Number.isSafeInteger(overrideCentroidCount) || overrideCentroidCount < 0) {
		      throw new ContractError('view-centroid-count',
		        `Centroid count for view "${vid}" must be a non-negative safe integer.`
		      );
		    }
		    if (
		      snapshotBufferId !== null &&
		      (assertViewId(snapshotBufferId) !== vid || vid === LIVE_VIEW_ID)
		    ) {
		      throw Object.assign(new Error(
		        `Snapshot buffer id must exactly match snapshot view "${vid}".`
		      ), { code: 'snapshot-buffer-view' });
		    }
		    const numCentroids = overrideCentroidCount;
		    const paneEye = paneEyeOf(vid);

    // While something over the cells moves by itself, the base layer
    // (everything under the highlights) is drawn into a kept framebuffer and
    // reused by every frame that moves nothing in it (base-layer-cache.js).
    // A base that changed in the last frame and changes again (the camera
    // turns) is not kept: the pane is drawn directly, without the copies.
    const keepsBase = keepsBasesThisFrame();
    const baseMoved = keepsBase && !baseIsAsLastDrawn(vid, pane, exactPaneNavigationMode);
    const layered = keepsBase
      && !(baseMoved && keptBaseRecords.get(vid)?.moved === true)
      && baseLayerCache.ensure(gl.drawingBufferWidth, gl.drawingBufferHeight);
    const reuseBase = layered && !baseMoved
      && keptBaseRecords.get(vid).framebuffer === baseLayerCache.baseFramebuffer();
    if (layered && !reuseBase) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, baseLayerCache.baseFramebuffer());
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    }

    const highlightTime = pinnedHighlightTime ?? timeSeconds;
    if (masked) {
      // Only the samples the rings cover are drawn again: they are reset,
      // and everything below draws only there (pulse-sample-mask.js).
      try {
        pulseSampleMask.beginMaskedPane(gl.drawingBufferWidth, gl.drawingBufferHeight);
        pulsePanesMasked += 1;
      } catch (error) {
        pulseSampleMask.abandonPane();
        maskedPaneRecords.delete(vid);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
        masked = false;
        console.error('[Viewer] A pulse pane is drawn whole:', error);
      }
    }

    if (!reuseBase) {
			    // Draw the background layers first
			    drawStudioBackdrop(
			      vid,
			      paneEye,
			      width / pane.cssWidth,
			      pane.projectionCenterNdcX,
			      exactPaneNavigationMode
			    );
			    drawBackdropLook(
			      vid,
			      paneEye,
			      width / pane.cssWidth,
			      pane.projectionCenterNdcX,
			      exactPaneNavigationMode,
			      width,
			      height
			    );
			    drawGrid();
    }

	    // Render params shared by both render paths
	    // Get dimension level for this view (used for LOD and frustum culling calculations)
	    const dimLevel = getPublishedDimensionLevel(vid);
	    // Camera distance calculation: use per-view cached distance when available (for multiview support)
	    // For focused view or locked cameras, global state is authoritative; otherwise use cached per-view value
	    let camDist;
	    const followsCamera = cameraFollowers.has(vid);
	    if (followsCamera) {
	      // Active view: use global state (most up-to-date during interaction)
	      camDist = navigationMode === 'free' ? vec3.length(freeflyPosition) : radius;
	    } else {
	      // Non-active view: use cached camera distance from view's camera state
	      const cached = cachedViewMatrices.get(vid);
	      if (!cached || !Number.isFinite(cached.cameraDistance)) {
	        throw Object.assign(new Error(
	          `View "${vid}" has no exact cached camera distance for unlocked rendering.`
	        ), { code: 'view-camera-distance-missing' });
	      }
	      camDist = cached.cameraDistance;
	    }
	    const renderParams = getOrCreateRenderParams(vid);
	    renderParams.pointSize = basePointSize;
	    renderParams.sizeAttenuation = sizeAttenuation;
	    renderParams.viewportHeight = height;
	    renderParams.viewportWidth = width;
	    renderParams.fov = fov;
	    renderParams.lightingStrength = lightingOf(vid);
	    renderParams.fogDensity = fogOf(vid);
	    renderParams.fogColor = fogColor;
	    renderParams.cameraDistance = camDist;
	    renderParams.dimensionLevel = dimLevel;
	    // Point sprite: the cap and the pixel ratio (rendering/point-sprite.js).
	    renderParams.pointSizeMax = pointSizeMax;
	    renderParams.pixelRatio = pointSizePixelRatio;
	    renderParams.useAlphaTexture = false;
	    renderParams.quality = currentShaderQuality;
	    renderParams.multisampled = sceneMsaaTarget.isMultisampledThisFrame();
	    renderParams.highlightTint = paneHighlightTint(vid);
	    renderParams.lowerLayerColors = groundOf(vid).lowerLayerColors;

	    vec3.copy(renderParams.cameraPosition, paneEye);

    // The pane's layers, from the lowest to the highest: the one order the
    // screen and every figure draw them in (`pane-layers.js`). A frame over a
    // kept base draws from the highlights on.
    let paneFogNear = 0;
    let paneFogFar = 0;
    let overlayCtx = null;
    let ringsMarked = false;
    for (const layer of PANE_LAYERS) {
      switch (layer) {
        case 'tissue-image':
          if (!reuseBase) {
            tissueImagePane.width = width;
            tissueImagePane.height = height;
            tissueImages.draw(vid, viewLayoutKeys.get(vid) ?? null, tissueImagePane);
          }
          break;
        case 'cells':
          if (reuseBase) {
            // The kept base: the fog its points were drawn with is the fog
            // the layers over it are drawn with.
            const record = keptBaseRecords.get(vid);
            hpRenderer.restoreFogRange(record.fogNear, record.fogFar);
            record.moved = false;
            keptBasesReused += 1;
          } else {
            drawPaneCells(snapshotBufferId, renderParams);
          }
          // Capture this point pass's exact range before any overlay or later
          // pane can reuse the shared HighPerfRenderer fog scalars.
          paneFogNear = hpRenderer.getFogNear();
          paneFogFar = hpRenderer.getFogFar();
          publishLodLevelChange(vid);
          if (overlayManager?.hasEnabledOverlays?.()) {
            overlayCtx = updatePaneOverlays(
              pane,
              Boolean(snapshotBufferId),
              renderParams,
              dtSeconds,
              timeSeconds,
              layered ? baseLayerCache.upperFramebuffer() : sceneMsaaTarget.getSceneFramebuffer()
            );
          }
          break;
        case 'highlights':
          if (keepsBase && !reuseBase) {
            recordBase(vid, pane, exactPaneNavigationMode, paneFogNear, paneFogFar, layered, baseMoved);
          }
          if (layered) baseLayerCache.beginUpperLayer(viewportX, viewportY, width, height);
          ringsMarked = drawPaneHighlights(vid, renderParams, highlightTime, masked);
          break;
        case 'edges':
          drawConnectivityLines(width, height, vid, paneFogNear, paneFogFar);
          break;
        case 'vector-field':
        case 'paga':
        case 'cell-marker':
          if (overlayCtx !== null) {
            try {
              overlayManager.render(layer, overlayCtx);
            } catch (error) {
              settleVelocityRenderFailure(error);
            }
          }
          break;
        case 'centroids':
          if (numCentroids > 0 && shouldShowCentroidPoints(vid)) {
            centroidFrame.basePointSize = basePointSize;
            centroidFrame.sizeAttenuation = sizeAttenuation;
            centroidFrame.viewportHeight = height;
            centroidFrame.fov = fov;
            centroidFrame.pointSizeMax = pointSizeMax;
            centroidFrame.pixelRatio = pointSizePixelRatio;
            centroidFrame.lightingStrength = lightingOf(vid);
            centroidFrame.background = bgColor;
            centroidPoints.draw(vid, numCentroids, centroidFrame);
          }
          break;
        case 'projectiles':
          _projectileDrawParams.viewportHeight = height;
          _projectileDrawParams.basePointSize = basePointSize;
          _projectileDrawParams.sizeAttenuation = sizeAttenuation;
          _projectileDrawParams.fov = fov;
          _projectileDrawParams.pointSizeMax = pointSizeMax;
          _projectileDrawParams.pixelRatio = pointSizePixelRatio;
          projectileSystem.draw(_projectileDrawParams);
          break;
        case 'orbit-anchor':
          // Only for panes whose exact camera mode is Orbit.
          if (exactPaneNavigationMode === 'orbit') drawPaneOrbitAnchor(vid, width, height);
          break;
        default:
          throw new InternalError('pane-layer', `The screen draws no layer "${layer}".`);
      }
    }

    if (layered) {
      baseLayerCache.present(sceneMsaaTarget.getSceneFramebuffer(), viewportX, viewportY, width, height);
    }
    if (ringsMarked) {
      recordMaskedPane(vid, pane, exactPaneNavigationMode);
    } else if (maskedPaneRecords.size > 0) {
      maskedPaneRecords.delete(vid);
    }

    centroidLabels.placePaneLabels(vid, pane);
    scaleBars.place(vid, pane);
	  }

  /** The ground of views without an image, and by the image's typical color those with one (`groundOf`). */
  let plainGround = null;
  const imageGrounds = new WeakMap();

  /**
   * What the cells of a view lie on: the background, or the tissue's image its
   * pane draws over it (`rendering/tissue-tone.js`); the smoke cloud has none.
   * Every frame asks, so it is one object until the background, the image or
   * its strength changes.
   *
   * @param {string} viewId
   * @returns {{color: ArrayLike<number>, lowerLayerColors: {zero: Float32Array, unread: Float32Array}|null}}
   *   sRGB, channels 0..1; the lower layers' colors over an image, null where
   *   they are the background's (`HighPerfRenderer.setLayerBackground`)
   */
  function groundOf(viewId) {
    const layoutKey = viewLayoutKeys.get(viewId) ?? null;
    const images = renderMode === 'smoke' ? null : tissueImages.of(layoutKey);
    const tone = images === null ? null : tissueImages.toneOf(layoutKey, getExactViewPositionRecord(viewId));
    if (tone === null) {
      if (plainGround?.color !== bgColor) plainGround = { color: bgColor, lowerLayerColors: null };
      return plainGround;
    }
    const { strength } = images;
    let ground = imageGrounds.get(tone);
    if (ground?.background !== bgColor || ground.strength !== strength) {
      const color = groundUnderCells(bgColor, { tone, strength });
      ground = { background: bgColor, strength, color, lowerLayerColors: { zero: zeroCellColor(color), unread: unreadCellColor(color) } };
      imageGrounds.set(tone, ground);
    }
    return ground;
  }

  /** The ground whose lower layers' colors the page shows (`showLayerColors`). */
  let shownGround = null;

  /**
   * The page's legends show the gray of the cells with no value and the fade
   * of the cells not read as the focused view draws them (CSS variables).
   */
  function showLayerColors() {
    const ground = groundOf(focusedViewId);
    if (ground === shownGround) return;
    shownGround = ground;
    const { zero, unread } = cellLayerColors(ground.color);
    const pageRoot = canvas.ownerDocument?.documentElement ?? null;
    StyleManager.setVariable(pageRoot, '--cell-zero-color', `rgb(${zero.join(', ')})`);
    StyleManager.setVariable(pageRoot, '--cell-unread-color', `rgb(${unread.join(', ')})`);
  }

  function setBackground(mode) {
    const exactMode = assertViewerBackground(mode);
    showGrid = false;
    showStudio = false;
    backdropLookId = isBackdropLook(exactMode) ? exactMode : null;
    backdropLooks.setLook(backdropLookId);
    if (isBackdropLook(exactMode)) {
      // A baked look: the clear color is its surface (and the CSS page
      // color), shown until its bake lands and the look fades in.
      const surface = backdropLookSurface01(exactMode);
      setBackgroundClearColor(surface[0], surface[1], surface[2]);
      bgColor = surface;
      fogColor = [...surface];
      gridBgColor = [...surface];
    }
    switch (exactMode) {
	      case 'grid':
	        showGrid = true;
        // Light grid with subtle gray tint - reduces eye strain and improves
        // line contrast on LCD/OLED screens. Mirrors dark grid design principles.
        targetGridOpacity = 0.85;
        // Subtle warm gray tint instead of pure white
        setBackgroundClearColor(0.965, 0.965, 0.970);
        bgColor = [0.965, 0.965, 0.970];
        fogColor = [0.965, 0.965, 0.970];
	        // Light grid lines - subtle but visible on light background
	        gridColor = [0.56, 0.56, 0.57];
	        gridBgColor = [0.965, 0.965, 0.970];  // Must match bgColor exactly
		        gridSpacing = 0.2;
		        gridLineWidth = 0.010;                // Slightly thicker for screen legibility
		        // Subtle per-axis tint (kept near-neutral)
		        axisXColor = [0.48, 0.46, 0.46];
		        axisYColor = [0.46, 0.48, 0.46];
		        axisZColor = [0.46, 0.46, 0.48];
	        break;
	      case 'grid-dark':
        showGrid = true;
        targetGridOpacity = 0.75;
        setBackgroundClearColor(0.08, 0.09, 0.1);
        bgColor = [0.08, 0.09, 0.1];
        fogColor = [0.08, 0.09, 0.1];
	        gridColor = [0.38, 0.38, 0.42];   // Subtle gray lines
		        gridBgColor = [0.08, 0.09, 0.1];
		        gridSpacing = 0.2;
		        gridLineWidth = 0.008;
		        // Subtle per-axis tint (kept near-neutral)
		        axisXColor = [0.62, 0.58, 0.58];
		        axisYColor = [0.58, 0.62, 0.58];
		        axisZColor = [0.58, 0.58, 0.62];
	        break;
      case 'studio':
      case 'studio-dark': {
        // Floor and dot surface over a neutral stage; the clear color is the
        // backdrop's edge color and the exact CSS page color.
        showStudio = true;
        studioPalette = STUDIO_PALETTES[exactMode];
        const surface = studioColor01(studioPalette.surface);
        studioGlowColor = studioColor01(studioPalette.glow);
        studioInkColor = studioColor01(studioPalette.ink);
        setBackgroundClearColor(surface[0], surface[1], surface[2]);
        bgColor = surface;
        fogColor = [...surface];
        // Keep a fading box grid on the new surface.
        gridBgColor = [...surface];
        break;
      }
      case 'black':
        setBackgroundClearColor(0, 0, 0);
        bgColor = [0, 0, 0];
        fogColor = [0.05, 0.05, 0.08];
        // Match grid bg to main bg for clean fade-out
        gridBgColor = [0, 0, 0];
        gridColor = [0.3, 0.3, 0.3];
        break;
      case 'white':
        setBackgroundClearColor(1, 1, 1);
        bgColor = [1, 1, 1];
        fogColor = [1, 1, 1];
        // Match grid bg to main bg for clean fade-out
        gridBgColor = [1, 1, 1];
        gridColor = [0.7, 0.7, 0.7];
    }
    // The gray of the cells with no value and the fade of the cells not
    // read are made from this background (`rendering/read-cell-layer.js`).
    hpRenderer.setLayerBackground(bgColor);
    if (cellMarkerOverlay !== null) {
      const { ink, halo } = cellMarkerInk();
      cellMarkerOverlay.setInk(ink, halo);
    }
    pagaOverlay?.setInk(pagaInk(bgColor));
    showLayerColors();
    // What the page writes on the plot (the categories' names, the scale
    // bar) stands in the background's ink and halo, as a figure's does.
    const pageRoot = canvas.ownerDocument?.documentElement ?? null;
    StyleManager.setVariable(pageRoot, '--plot-ink', plotInkFor(bgColor));
    StyleManager.setVariable(pageRoot, '--plot-halo', hexOfRgb01(bgColor));
    publishPresentedViewStateChange(
      'background',
      focusedViewId
    );
  }

  // === Per-view camera helpers ===
  function getStoredViewCameraState(
    exactViewId,
    boundary = undefined
  ) {
    let cameraState;
    if (exactViewId === LIVE_VIEW_ID) {
      cameraState = liveCameraState
        ? liveCameraState
        : getCurrentCameraStateInternal();
    } else {
      const snap = snapshotViewsById.get(exactViewId);
      cameraState = snap?.cameraState;
      if (!cameraState) {
        throw new ContractError('view-camera-missing',
          `Camera state is missing for view "${exactViewId}".`
        );
      }
    }
    if (certifiedCameraStateOwners.has(cameraState)) {
      return cameraState;
    }
    return certifyCameraStateOwner(
      cameraState,
      boundary ?? `Camera state for view "${exactViewId}"`
    );
  }

  function getViewCameraState(viewId, boundary = undefined) {
    const exactViewId = assertKnownViewId(viewId);
    // The focused pane and its linked followers are rendered from the live
    // global camera scalars. Public/session/snapshot capture must observe that
    // same authoritative state rather than an older stored record.
    if (cameraFollowers.has(exactViewId)) {
      return certifyCameraStateOwner(
        getCurrentCameraStateInternal(),
        boundary ?? `Camera state for view "${exactViewId}"`
      );
    }
    return getStoredViewCameraState(exactViewId, boundary);
  }

  function setViewCameraState(viewId, camState) {
    const exactViewId = assertKnownViewId(viewId);
    const ownedState = cloneCameraState(
      camState,
      `Camera state for view "${exactViewId}"`
    );
    if (exactViewId === LIVE_VIEW_ID) {
      liveCameraState = ownedState;
    } else {
      const snap = snapshotViewsById.get(exactViewId);
      snap.cameraState = ownedState;
    }
    certifiedCameraStateOwners.add(ownedState);

    // The cached matrix draws the view whenever it does not follow the
    // focused camera; keeping it current makes any focus or link change
    // publication-ready.
    updateCachedViewMatrix(exactViewId, ownedState);
    return ownedState;
  }

  function viewExists(viewId) {
    return viewId === LIVE_VIEW_ID || snapshotViewsById.has(viewId);
  }

  /**
   * The views drawn from the focused camera: the focused view, and with
   * linked cameras every view showing the same representation (layout).
   * A view with no published layout links with no other view.
   */
  function computeCameraFollowers() {
    const followers = new Set([focusedViewId]);
    if (!camerasLocked) return followers;
    const layoutKey = viewLayoutKeys.get(focusedViewId) ?? null;
    if (layoutKey === null) return followers;
    for (const [viewId, viewLayoutKey] of viewLayoutKeys) {
      if (viewLayoutKey === layoutKey && viewExists(viewId)) followers.add(viewId);
    }
    return followers;
  }

  /**
   * Store the live camera in every view that follows it now, so a view that
   * stops following keeps exactly what it showed.
   */
  function persistFocusedCamera() {
    const current = getCurrentCameraStateInternal();
    for (const viewId of cameraFollowers) {
      if (viewExists(viewId)) setViewCameraState(viewId, current);
    }
  }

  /**
   * Recompute the followers after focus, linking, a layout or the view
   * inventory changed. Callers persist the live camera first
   * (`persistFocusedCamera`) while the old followers still describe it.
   */
  function refreshCameraFollowers() {
    cameraFollowers = computeCameraFollowers();
  }

  /**
   * With linked cameras, give every group of views that show one
   * representation one camera: the focused group follows the live camera; any
   * other group takes the stored camera of its first view (the live view
   * first, then kept views in order).
   */
  function unifyLinkedCameras() {
    if (!camerasLocked) return;
    const focusedLayoutKey = viewLayoutKeys.get(focusedViewId) ?? null;
    const groups = new Map();
    const ordered = [LIVE_VIEW_ID, ...snapshotViews.map(snapshot => snapshot.id)];
    for (const viewId of ordered) {
      const layoutKey = viewLayoutKeys.get(viewId) ?? null;
      if (layoutKey === null || layoutKey === focusedLayoutKey) continue;
      if (!groups.has(layoutKey)) groups.set(layoutKey, []);
      groups.get(layoutKey).push(viewId);
    }
    for (const members of groups.values()) {
      if (members.length < 2) continue;
      const shared = getStoredViewCameraState(members[0]);
      for (const viewId of members.slice(1)) setViewCameraState(viewId, shared);
    }
  }

  /**
   * The one transfer of camera ownership between panes. The focused pane (and
   * its linked followers) is drawn from the global camera scalars, so a focus
   * change must (1) store the live camera in every view that follows it while
   * those views still exist, (2) stop motion so inertia never glides the
   * incoming pane, and (3) load the incoming pane's own camera and navigation
   * mode. A pane that is being removed is not saved: its camera dies with it.
   */
  function transferViewFocus(nextViewId, { saveOutgoing }) {
    if (saveOutgoing) {
      persistFocusedCamera();
    } else {
      // The outgoing pane is being removed; its linked followers keep the
      // live camera.
      const current = getCurrentCameraStateInternal();
      for (const viewId of cameraFollowers) {
        if (viewId !== focusedViewId && viewExists(viewId)) {
          setViewCameraState(viewId, current);
        }
      }
    }
    const incomingCamera = assertCameraState(
      getStoredViewCameraState(nextViewId),
      `Camera state for focused view "${nextViewId}"`
    );
    velocityTheta = velocityPhi = velocityPanX = velocityPanY = velocityPanZ = 0;
    vec3.set(freeflyVelocity, 0, 0, 0);
    if (nextViewId === LIVE_VIEW_ID) focusBeforeLive = focusedViewId;
    focusedViewId = nextViewId;
    refreshCameraFollowers();
    const previousMode = navigationMode;
    applyCameraStateTemporarily(incomingCamera);
    if (navigationMode !== previousMode) {
      navigationModeChangeHandler?.(focusedViewId, navigationMode);
    }
    updateViewTitleActiveState();
  }

  // === Per-view navigation mode helpers ===
  function getViewNavigationMode(viewId) {
    const exactViewId = assertKnownViewId(viewId);
    if (cameraFollowers.has(exactViewId)) {
      return navigationMode;
    }
    const camState = getViewCameraState(exactViewId);
    return assertNavigationMode(camState.navigationMode);
  }

  // Sync freefly data from orbit data within a camera state (for non-focused views)
  function syncFreeflyInCameraState(camState) {
    const exactState = assertCameraState(
      camState,
      'Camera state synchronized from orbit'
    );
    const orb = exactState.orbit;
    const r = orb.radius;
    const t = orb.theta;
    const p = orb.phi;
    const tgt = orb.target;
    // Compute eye position from orbit params
    const eyePos = [
      tgt[0] + r * Math.sin(p) * Math.cos(t),
      tgt[1] + r * Math.cos(p),
      tgt[2] + r * Math.sin(p) * Math.sin(t)
    ];
    // Compute forward direction
    const forward = [tgt[0] - eyePos[0], tgt[1] - eyePos[1], tgt[2] - eyePos[2]];
    const fwdLen = Math.sqrt(forward[0] * forward[0] + forward[1] * forward[1] + forward[2] * forward[2]);
    if (fwdLen > 1e-6) {
      forward[0] /= fwdLen; forward[1] /= fwdLen; forward[2] /= fwdLen;
    }
    // Compute yaw and pitch from forward
    const syncedYaw = Math.atan2(forward[2], forward[0]);
    const syncedPitch = Math.asin(Math.min(1, Math.max(-1, forward[1])));
    exactState.freefly = {
      position: eyePos,
      yaw: syncedYaw,
      pitch: syncedPitch
    };
  }

  /**
   * Set one view's navigation mode. A view drawn from the focused camera (the
   * focused view and its linked followers) changes the live mode, which every
   * follower shares; any other view changes its stored camera.
   */
  function applyViewNavigationMode(viewId, mode) {
    const exactMode = assertNavigationMode(mode);
    const exactViewId = assertKnownViewId(viewId);
    if (cameraFollowers.has(exactViewId)) {
      applyNavigationModeWithSync(exactMode);
      const current = getCurrentCameraStateInternal();
      for (const follower of cameraFollowers) {
        if (viewExists(follower)) setViewCameraState(follower, current);
      }
      return;
    }
    const stored = cloneCameraState(
      getStoredViewCameraState(exactViewId),
      `Camera state for view "${exactViewId}"`
    );
    // When switching to free-fly, ensure freefly data is synced from orbit
    if (exactMode === 'free') {
      syncFreeflyInCameraState(stored);
    }
    stored.navigationMode = exactMode;
    setViewCameraState(exactViewId, stored);
  }

  // Apply navigation mode directly without triggering UI sync (internal use)
  // Used when switching views - applies stored freefly params, doesn't sync from orbit
  function applyNavigationModeDirectly(mode) {
    const exactMode = assertNavigationMode(mode);
    const prev = navigationMode;
    if (exactMode === prev) return;
    navigationMode = exactMode;
    canvas.classList.remove('free-nav', 'planar-nav');

    // Reset velocities and active keys when changing modes
    velocityTheta = velocityPhi = velocityPanX = velocityPanY = velocityPanZ = 0;
    vec3.set(freeflyVelocity, 0, 0, 0);
    activeKeys.clear();

    if (exactMode === 'free') {
      canvas.classList.add('free-nav');
      canvas.style.cursor = pointerLockActive ? 'none' : 'crosshair';
    } else if (exactMode === 'planar') {
      canvas.classList.add('planar-nav');
      lookActive = false;
      // Exit pointer lock when switching away from freefly
      if (document.pointerLockElement === canvas && document.exitPointerLock) {
        document.exitPointerLock();
      }
      updateSelectionCursor();
    } else {
      // orbit mode
      lookActive = false;
      // Exit pointer lock when switching away from freefly
      if (document.pointerLockElement === canvas && document.exitPointerLock) {
        document.exitPointerLock();
      }
      updateSelectionCursor();
    }
  }

  /**
   * Record or release the user's navigation choice for one view at the
   * dimension it shows. A mode that equals that dimension's default is not a
   * choice, whoever applied it.
   *
   * @param {string} viewId
   * @param {'orbit'|'planar'|'free'} mode
   */
  function settleViewNavigationOwnership(viewId, mode) {
    const exactViewId = assertViewId(viewId);
    const dimensionLevel = getPublishedDimensionLevel(exactViewId);
    if (mode === getDefaultNavigationMode(dimensionLevel)) {
      navigationModeOwnership.release(exactViewId, dimensionLevel);
      return;
    }
    navigationModeOwnership.record(exactViewId, dimensionLevel, mode);
  }

  /**
   * The default framing of a view: the pose its camera starts from, and the
   * one Reset gives where no starting view put another. In 3D it holds every
   * open cell of the layout the view shows, hidden ones too: a filter moves no
   * camera.
   */
  function defaultCameraPoseOf(viewId) {
    const shown = viewPositionsCache.get(viewId);
    return createDefaultCameraPose(shown?.dimension === 3 ? readPositionReach(shown.positions, 3) : null);
  }

  /** `defaultCameraPoseOf` as a whole camera, navigated as `navigationMode` says. */
  function defaultCameraStateOf(viewId, navigationMode) {
    const { orbit, freefly } = defaultCameraPoseOf(viewId);
    return { navigationMode, orbit: { ...orbit, targetRadius: orbit.radius }, freefly };
  }

  /**
   * Put one view's camera at the default framing, in the navigation mode its
   * dimension (or the user's choice for it there) implies. The focused view
   * and its linked followers take it through the live camera.
   */
  function resetViewCameraForDimension(viewId, dimensionLevel) {
    const exactViewId = assertKnownViewId(viewId);
    const camState = defaultCameraStateOf(
      exactViewId,
      navigationModeOwnership.choiceFor(exactViewId, dimensionLevel) ?? getDefaultNavigationMode(dimensionLevel)
    );
    if (cameraFollowers.has(exactViewId)) {
      velocityTheta = velocityPhi = velocityPanX = velocityPanY = velocityPanZ = 0;
      vec3.set(freeflyVelocity, 0, 0, 0);
      applyCameraStateTemporarily(camState, { applyNavMode: false });
      for (const follower of cameraFollowers) {
        if (viewExists(follower)) setViewCameraState(follower, getCurrentCameraStateInternal());
      }
    } else {
      setViewCameraState(exactViewId, camState);
    }
  }

  /**
   * A view now shows a representation of `dimensionLevel`: it navigates the
   * way the user last chose for it at that dimension, else by the dimension's
   * default (orbit in 3D, planar in 1D and 2D).
   */
	  function applyDimensionNavigationDefault(viewId, dimensionLevel) {
	    const exactViewId = assertViewId(viewId);
    const mode = navigationModeOwnership.choiceFor(exactViewId, dimensionLevel)
      ?? getDefaultNavigationMode(dimensionLevel);
    const previousMode = navigationMode;
    applyViewNavigationMode(exactViewId, mode);
    if (navigationMode !== previousMode) {
      const observer = navigationModeChangeHandler;
      const publishedMode = navigationMode;
      if (observer !== null) {
        // UI synchronization remains synchronous on the normal path. It is an
        // observer, not a publication veto, so only a thrown observer error is
        // reported outside the caller's reversible dimension transaction.
        try {
          observer(focusedViewId, publishedMode);
        } catch (observerError) {
          queueMicrotask(() => {
            throw observerError;
          });
        }
      }
    }
    return true;
  }

  function applyNavigationModeWithSync(mode) {
    const next = assertNavigationMode(mode);
    if (next === navigationMode) return;
    if (next === 'free') {
      // Ensure orbit state is synced before switching.
      const width = canvas.clientWidth || canvas.width || 1;
      const height = canvas.clientHeight || canvas.height || 1;
      updateCamera(width, height);
      syncFreeflyFromOrbit();
      navigationMode = 'free';
      canvas.classList.add('free-nav');
      canvas.classList.remove('planar-nav');
      canvas.style.cursor = pointerLockActive ? 'none' : 'crosshair';
      velocityTheta = velocityPhi = velocityPanX = velocityPanY = velocityPanZ = 0;
      activeKeys.clear();
    } else if (next === 'planar') {
      // Planar mode: fix camera to look at the XY plane.
      if (navigationMode === 'free') {
        syncOrbitFromFreefly();
      }
      navigationMode = 'planar';
      canvas.classList.remove('free-nav');
      canvas.classList.add('planar-nav');
      const planarWasPointerLocked = document.pointerLockElement === canvas;
      clearPointerLockIntent(null);
      if (
        planarWasPointerLocked &&
        typeof document.exitPointerLock === 'function'
      ) {
        document.exitPointerLock();
      }
      activeKeys.clear();
      vec3.set(freeflyVelocity, 0, 0, 0);
      velocityTheta = velocityPhi = velocityPanX = velocityPanY = velocityPanZ = 0;
      updateSelectionCursor();
    } else {
      // Orbit mode.
      if (navigationMode === 'free') {
        syncOrbitFromFreefly();
      }
      navigationMode = 'orbit';
      canvas.classList.remove('free-nav');
      canvas.classList.remove('planar-nav');
      const orbitWasPointerLocked = document.pointerLockElement === canvas;
      clearPointerLockIntent(null);
      if (
        orbitWasPointerLocked &&
        typeof document.exitPointerLock === 'function'
      ) {
        document.exitPointerLock();
      }
      activeKeys.clear();
      vec3.set(freeflyVelocity, 0, 0, 0);
      updateSelectionCursor();
    }
  }

  function getCurrentCameraStateInternal() {
    // Sync the inactive mode from the active mode before saving.
    // This ensures both orbit and freefly params are current/equivalent
    // so that keyframes, session state, and view snapshots always carry
    // a consistent "where I look" for every camera mode.
    if (navigationMode === 'free') {
      // Sync orbit from freefly so orbit params are up-to-date
      const offset = vec3.sub(vec3.create(), freeflyPosition, target);
      const r = Math.max(minOrbitRadius, vec3.length(offset));
      const syncedRadius = r;
      const syncedTheta = Math.atan2(offset[2], offset[0]);
      const cosPhi = Math.min(1, Math.max(-1, offset[1] / r));
      const syncedPhi = Math.acos(cosPhi);
      return {
        navigationMode,
        orbit: {
          radius: syncedRadius,
          targetRadius: syncedRadius,
          theta: syncedTheta,
          phi: syncedPhi,
          target: [target[0], target[1], target[2]]
        },
        freefly: {
          position: [freeflyPosition[0], freeflyPosition[1], freeflyPosition[2]],
          yaw: freeflyYaw,
          pitch: freeflyPitch
        }
      };
    } else if (navigationMode === 'planar') {
      // Planar: camera is on the +Z axis looking at the XY plane.
      // Compute eye and look direction directly from orbit params.
      const eyeX = target[0];
      const eyeY = target[1];
      const eyeZ = target[2] + radius;
      const fwdX = target[0] - eyeX;  // 0
      const fwdY = target[1] - eyeY;  // 0
      const fwdZ = target[2] - eyeZ;  // -radius
      const len = Math.sqrt(fwdX * fwdX + fwdY * fwdY + fwdZ * fwdZ) || 1;
      const syncedYaw = Math.atan2(fwdZ / len, fwdX / len);
      const syncedPitch = Math.asin(Math.min(1, Math.max(-1, fwdY / len)));
      return {
        navigationMode,
        orbit: {
          radius,
          targetRadius,
          theta,
          phi,
          target: [target[0], target[1], target[2]]
        },
        freefly: {
          position: [eyeX, eyeY, eyeZ],
          yaw: syncedYaw,
          pitch: syncedPitch
        }
      };
    } else {
      // Orbit mode: compute eye position from orbit params directly
      // (avoids relying on the cached `eye` which could be one frame stale).
      const sinPhi = Math.sin(phi);
      const cosPhi = Math.cos(phi);
      const eyeX = target[0] + radius * sinPhi * Math.cos(theta);
      const eyeY = target[1] + radius * cosPhi;
      const eyeZ = target[2] + radius * sinPhi * Math.sin(theta);
      // Forward = direction from eye to target
      const fwdX = target[0] - eyeX;
      const fwdY = target[1] - eyeY;
      const fwdZ = target[2] - eyeZ;
      const len = Math.sqrt(fwdX * fwdX + fwdY * fwdY + fwdZ * fwdZ) || 1;
      const syncedYaw = Math.atan2(fwdZ / len, fwdX / len);
      const syncedPitch = Math.asin(Math.min(1, Math.max(-1, fwdY / len)));
      return {
        navigationMode,
        orbit: {
          radius,
          targetRadius,
          theta,
          phi,
          target: [target[0], target[1], target[2]]
        },
        freefly: {
          position: [eyeX, eyeY, eyeZ],
          yaw: syncedYaw,
          pitch: syncedPitch
        }
      };
    }
  }

  function applyCameraStateTemporarily(camState, { applyNavMode = true } = {}) {
    const exactState = assertCameraState(camState, 'Temporary camera state');
    // Apply navigation mode if requested (when switching views with unlocked cameras)
    if (applyNavMode) {
      applyNavigationModeDirectly(exactState.navigationMode);
    }
    radius = exactState.orbit.radius;
    targetRadius = exactState.orbit.targetRadius;
    theta = exactState.orbit.theta;
    phi = exactState.orbit.phi;
    vec3.set(
      target,
      exactState.orbit.target[0],
      exactState.orbit.target[1],
      exactState.orbit.target[2]
    );
    vec3.set(
      freeflyPosition,
      exactState.freefly.position[0],
      exactState.freefly.position[1],
      exactState.freefly.position[2]
    );
    freeflyYaw = exactState.freefly.yaw;
    freeflyPitch = exactState.freefly.pitch;
  }

  // A stored view's matrix from its camera state, without touching the live
  // camera (`writeCameraView`, the one home of a camera's matrix).
  function computeViewMatrixFromState(camState, outViewMatrix, outEye = null) {
    const exactState = assertCameraState(
      camState,
      'Camera view-matrix state'
    );
    writeCameraView(
      outViewMatrix, outEye, exactState.navigationMode,
      exactState.orbit.target, exactState.orbit.radius, exactState.orbit.theta, exactState.orbit.phi,
      exactState.freefly.position, exactState.freefly.yaw, exactState.freefly.pitch
    );
    return outViewMatrix;
  }

  // Update cached view matrix for a specific view (call when camera changes)
	  function updateCachedViewMatrix(viewId, camState) {
	    const vid = assertViewId(viewId);
	    const exactState = assertCameraState(
	      camState,
	      `Cached camera state for view "${vid}"`
	    );
	    let cached = cachedViewMatrices.get(vid);
	    if (!cached) {
	      cached = { viewMatrix: mat4.create(), radius: 0, cameraDistance: 0, cameraPosition: vec3.create() };
	      cachedViewMatrices.set(vid, cached);
	    }
	    // The camera's position with its matrix (avoid per-frame mat4.invert in render loop).
	    computeViewMatrixFromState(exactState, cached.viewMatrix, cached.cameraPosition);
	    cached.radius = exactState.orbit.radius;
	    // Cache camera distance based on view's navigation mode (for LOD/fog calculations)
	    if (exactState.navigationMode === 'free') {
	      // Freefly mode: distance is length of position vector
	      const pos = exactState.freefly.position;
	      cached.cameraDistance = Math.sqrt(pos[0] * pos[0] + pos[1] * pos[1] + pos[2] * pos[2]);
	    } else {
	      // Orbit mode: distance is the orbit radius
	      cached.cameraDistance = cached.radius;
	    }
	  }

  function getViewIdAtScreenPosition(screenX, screenY) {
    const viewport = getViewportInfoAtScreen(screenX, screenY);
    return viewport === -1 ? focusedViewId : viewport.viewId;
  }

  /**
   * The view presented under one canvas-local CSS point, or null over an
   * empty grid slot or a canvas with no area. Unlike
   * `getViewportInfoAtScreen` it reads no layout and builds no matrices, so a
   * pointer-move reader (the armed selection cursor) can afford it per move.
   */
  function getPresentedViewIdAtCssPoint(cssX, cssY) {
    const layout = getPresentedLayout();
    if (layout === null) return null;
    const pane = getPresentedPaneAtCssPoint(layout, cssX, cssY);
    return pane === null ? null : pane.viewId;
  }

  /**
   * Publish the live points (`setData`, `resizeLiveCells`). `keepView`: the
   * same dataset with cells added or removed in place, its first cells
   * unchanged and where they were (`app/open-cells-resize.js`): the camera
   * and navigation stay; a new dataset starts from its dimension's default
   * framing. `capacity`: the cells a growth under way reaches
   * (`HighPerfRenderer#resizeLiveCells`). Cells with no layout load the
   * renderer with no point (`liveShowsLayout`).
   */
  function publishLiveData(payload, { keepView, capacity = null }) {
    const {
      positions,
      colors,
      transparency,
      dimensionLevel,
      layoutKey,
      pointCount: nextPointCount
    } = assertViewerDataPayload(payload);
    const drawn = layoutKey !== null;
    if (
      keepView &&
      (drawn !== liveShowsLayout() ||
        (drawn && dimensionLevel !== getPublishedDimensionLevel(LIVE_VIEW_ID)))
    ) {
      throw Object.assign(new RangeError('Cells added or removed in place keep the layout and the dimension the live view shows.'), { code: 'cells-in-place-layout' });
    }
    // Load data into HP renderer (alpha is packed in colors as RGBA uint8)
    // Pass dimension level so the renderer can build the appropriate spatial index (BinaryTree/Quadtree/Octree).
    // Cells added or removed in place keep the stores of the cells kept
    // (`HighPerfRenderer#resizeLiveCells`): only added cells go up.
    liveHighlight = null;
    if (!drawn) {
      hpRenderer.loadData(NO_LAYOUT_POSITIONS, NO_LAYOUT_BYTES, {
        alphaValues: NO_LAYOUT_BYTES,
        dimensionLevel: NO_LAYOUT_STORE_DIMENSION
      });
    } else if (keepView) {
      hpRenderer.resizeLiveCells(positions, colors, {
        alphaValues: transparency,
        dimensionLevel,
        ...(capacity === null ? {} : { capacity })
      });
    } else {
      hpRenderer.loadData(positions, colors, {
        alphaValues: transparency,
        dimensionLevel
      });
    }

    // The renderer generation is authoritative once loadData returns. The
    // connectivity graph and every pane's edge records belong to the
    // superseded dataset, so they go before any later viewer work can
    // render or throw.
    edgeLayer.clear();
    useInstancedEdges = false;

    highlightTools.retireSpatialInteractions(LIVE_VIEW_ID);
    cancelPendingProjectileBuild(
      'Projectile preparation was canceled because the dataset changed.'
    );
    projectileSystem.setEnabled(false);
    pointCount = nextPointCount;
    // A cell pick, strokes and the marks name cells of the dataset shown:
    // another dataset ends the pick and the strokes and drops the marks.
    // Cells added or removed in place keep the open positions of the cells
    // kept: only the marks of the cells cut go.
    // The marks follow the cells; shown again only when some went.
    const markedBefore = cellMarkers.size;
    if (!keepView) {
      cellPick.end('dataset');
      strokes.end('dataset');
      cellMarkers.clear();
    } else {
      for (const [key, cell] of cellMarkers) if (cell >= nextPointCount) cellMarkers.delete(key);
    }
    if (cellMarkers.size !== markedBefore) publishCellMarkers();
    // A graph's plans place its groups among the cells of the dataset shown:
    // another dataset drops them. Cells added or removed in place keep them
    // until the page plans the graph again over the cells it now has.
    if (!keepView && pagaPlans.size > 0) {
      pagaPlans.clear();
      publishPagaPlans();
    }
    positionsArray = positions;
    colorsArray = colors;
    transparencyArray = new Uint8Array(transparency);
    // A new dataset's cells are ranked under the default seed until
    // `setCellPriority` says how they are ordered, as the renderer's are.
    if (!keepView) liveCellPriority = DEFAULT_CELL_PRIORITY;
    const storeDimension = drawn ? dimensionLevel : NO_LAYOUT_STORE_DIMENSION;
    if (drawn) {
      hpRenderer._adoptCurrentAlphasOwner(transparencyArray);
      computePointBoundsFromPositions(positions, dimensionLevel);
    } else {
      // The renderer holds no cell: the highlight it draws is empty too, and
      // the cells' own highlight is kept for their first layout.
      highlightTools.updateHighlight(NO_LAYOUT_BYTES, []);
      computePointBoundsFromPositions(NO_LAYOUT_POSITIONS, NO_LAYOUT_STORE_DIMENSION);
    }
    viewDimensionLevels.set(LIVE_VIEW_ID, storeDimension);
    publishViewPositions(LIVE_VIEW_ID, drawn ? positions : NO_LAYOUT_POSITIONS, storeDimension);
    bindViewLayout(LIVE_VIEW_ID, layoutKey);
    publishViewDataGeneration(LIVE_VIEW_ID);
    // A pose belongs to the cells it framed. The outgoing dataset's camera
    // (its own preset's close-up, say) says nothing about the incoming
    // cells, and kept as it was it framed a 28,000-cell 2D file from
    // inside the cloud a 562,000-cell 3D preset had placed it in: a canvas
    // of giant points. A new scene starts from the default framing of its
    // dimension, which fits every normalized embedding; a session or a
    // published preset replayed afterwards still sets its own camera.
    // Cells added or removed in place keep the pose: the cells shown
    // before are where they were.
    if (!keepView) {
      resetViewCameraForDimension(LIVE_VIEW_ID, storeDimension);
      applyDimensionNavigationDefault(LIVE_VIEW_ID, storeDimension);
    }
    vectorFieldOverlay?.markGeometryDirty?.(LIVE_VIEW_ID);
    // The smoke volume is the replaced dataset's: its 3D textures and the
    // copies of its colors and visibility it was built from go now (in
    // smoke mode the owner builds the new one), instead of staying
    // resident until the next build.
    smokeRenderer.clearVolume();
    publishSmokeSourceChange();
    // A new opening, or its cells grown or cut: measured afresh, once
    // published. A publication that failed changed nothing, the automatic
    // choice and its measurement included.
    openFrameCostMeasurement();
  }

  /**
   * The first layout of the live cells (`updatePositions` from no layout):
   * the renderer is loaded with them, and their priority, visibility and
   * highlight are given to it again; the camera starts from the default
   * framing of the dimension, as a new dataset's does.
   */
  function publishFirstLiveLayout(positions, dimensionLevel, layoutKey) {
    hpRenderer.loadData(positions, colorsArray, {
      alphaValues: transparencyArray,
      dimensionLevel
    });
    hpRenderer._adoptCurrentAlphasOwner(transparencyArray);
    hpRenderer.setCellPriority(liveCellPriority);
    highlightTools.retireSpatialInteractions(LIVE_VIEW_ID);
    positionsArray = positions;
    viewDimensionLevels.set(LIVE_VIEW_ID, dimensionLevel);
    publishViewPositions(LIVE_VIEW_ID, positions, dimensionLevel);
    bindViewLayout(LIVE_VIEW_ID, layoutKey);
    computePointBoundsFromPositions(positions, dimensionLevel);
    // No highlight published for these cells yet: none of them is.
    const highlight = liveHighlight ?? { data: new Uint8Array(pointCount), indices: [] };
    liveHighlight = null;
    highlightTools.updateHighlight(highlight.data, highlight.indices);
    publishViewDataGeneration(LIVE_VIEW_ID);
    resetViewCameraForDimension(LIVE_VIEW_ID, dimensionLevel);
    applyDimensionNavigationDefault(LIVE_VIEW_ID, dimensionLevel);
    vectorFieldOverlay?.markGeometryDirty?.(LIVE_VIEW_ID);
    publishSmokeSourceChange();
    openFrameCostMeasurement();
  }

  // === Public API ===
  const publicApi = {
    setData(payload) {
      publishLiveData(payload, { keepView: false });
    },

    /**
     * The live points of the dataset shown, with cells added or removed in
     * place (`app/open-cells-resize.js`): its first cells are the ones shown
     * before, where they were. As `setData`, but the camera and navigation
     * stay. No kept view may be published (they are re-made after).
     *
     * @param {Object} payload - As `setData`'s
     */
    resizeLiveCells(payload, { capacity = null } = {}) {
      if (snapshotViews.length > 0) {
        throw Object.assign(new Error('Cells cannot be added or removed in place while kept views are published.'), { code: 'open-cells-views-kept' });
      }
      publishLiveData(payload, { keepView: true, capacity });
    },

    updateColors(colors) {
      assertExactUint8Array(colors, pointCount * 4, 'Viewer live colors');
      if (liveShowsLayout()) hpRenderer.updateColors(colors);
      colorsArray = colors;
      publishViewDataGeneration(LIVE_VIEW_ID);
      publishSmokeSourceChange();
    },

    updateTransparency(alphaArray) {
      assertExactUint8Array(
        alphaArray,
        pointCount,
        'Viewer live transparency'
      );
      highlightTools.retireSpatialInteractions(LIVE_VIEW_ID);
      if (
        !(transparencyArray instanceof Uint8Array) ||
        transparencyArray.length !== pointCount
      ) {
        throw Object.assign(new Error(
          'Viewer live transparency has no exact prior publication.'
        ), { code: 'live-transparency-missing' });
      }
      // Cells with no layout: kept here for their first layout.
      if (!liveShowsLayout()) {
        transparencyArray.set(alphaArray);
        publishViewDataGeneration(LIVE_VIEW_ID);
        return;
      }
      let rendererPublished = false;
      let alphaGenerationMoved = false;
      try {
        alphaGenerationMoved = hpRenderer.updateAlphas(alphaArray);
        rendererPublished = true;
        // A filter interaction republishes the whole transparency array even
        // when it moves no cell across the visible boundary, and invalidating
        // the highlight generation repacks and re-uploads one compact buffer of
        // every selected cell, per view. Both things the highlight publication
        // boundary owns -- the per-view packed buffer and the KNN traversal
        // cache -- admit a cell by exactly `alpha >= POINT_VISIBILITY_THRESHOLD`,
        // which is exactly `Math.round(alpha * 255) >= MIN_VISIBLE_ALPHA_BYTE`.
        // `updateAlphas` compares those bytes, so an unmoved R8 generation
        // certifies that neither owner can observe a difference.
        if (alphaGenerationMoved) {
          highlightTools.handleTransparencyChange(LIVE_VIEW_ID);
        }
      } catch (publicationError) {
        const restorationFailures = [];
        if (rendererPublished) {
          try {
            hpRenderer.updateAlphas(transparencyArray);
          } catch (restorationError) {
            restorationFailures.push(restorationError);
          }
        }
        try {
          // Application state commonly reuses and mutates its Uint8 owner
          // before calling this method. Restore that caller owner as part of
          // the same failed publication so state and rendering cannot diverge.
          alphaArray.set(transparencyArray);
        } catch (restorationError) {
          restorationFailures.push(restorationError);
        }
        if (restorationFailures.length > 0) {
          throw new AggregateError(
            [publicationError, ...restorationFailures],
            'Live point visibility publication failed with incomplete restoration.'
          );
        }
        throw publicationError;
      }

      transparencyArray.set(alphaArray);
      hpRenderer._adoptCurrentAlphasOwner(transparencyArray);
      if (alphaGenerationMoved && edgeLayer.hasView(LIVE_VIEW_ID)) {
        // Shown edges follow the published visibility: the first K visible
        // edges of the fixed order, re-selected now; the count follows in
        // slices. An unmoved generation (same bytes) shows the same edges.
        edgeLayer.publishVisibility(
          LIVE_VIEW_ID,
          createLodFilteredVisibilityOwner(
            transparencyArray,
            hpRenderer.getCurrentLodMembership(
              LIVE_VIEW_ID,
              getPublishedDimensionLevel(LIVE_VIEW_ID)
            )
          )
        );
        edgeLayer.refresh(LIVE_VIEW_ID);
      }
      publishViewDataGeneration(LIVE_VIEW_ID);
      // Vector field particles spawn on visible cells: their spawn table is
      // rebuilt (and every particle respawned) only when a cell crossed the
      // visible boundary, as for a kept view. A filter publication that moved
      // no cell keeps the particles and their trails.
      if (alphaGenerationMoved && vectorFieldOverlay?.enabled) {
        vectorFieldOverlay.markVisibilityDirty(LIVE_VIEW_ID);
      }
    },

    /**
     * Update positions for dimension switching (maintains same point count and indices).
     * Connectivity edges read the new positions on their next draw. From no
     * layout (`liveShowsLayout`), these are the first layout of the live
     * cells: `layoutKey` names it, and the renderer is loaded with the cells.
     * @param {Float32Array} positions - New positions (n_points * dimensionLevel)
     * @param {number} dimensionLevel - Dimension owned by this position generation.
     * @param {string|null} [layoutKey] - The layout they belong to; required
     *   from no layout, else published by `setViewEmbedding`.
     */
    updatePositions(positions, dimensionLevel, layoutKey = null) {
      getDefaultNavigationMode(dimensionLevel);
      assertCellPositions(
        positions,
        pointCount * dimensionLevel,
        dimensionLevel,
        'Viewer live positions'
      );
      if (!liveShowsLayout()) {
        if (assertViewLayoutKey(layoutKey, 'Viewer live positions') === null) {
          throw new ContractError('live-layout-key', 'The first layout of the live cells must name its layout key.');
        }
        publishFirstLiveLayout(positions, dimensionLevel, layoutKey);
        return;
      }
      const previousDimensionLevel =
        getPublishedDimensionLevel(LIVE_VIEW_ID);
      const previousPositions = positionsArray;
      let rendererPublished = false;
      try {
        hpRenderer.updatePositions(positions, dimensionLevel);
        rendererPublished = true;
      } catch (publicationError) {
        if (rendererPublished) {
          const restorationFailures = [];
          try {
            hpRenderer.loadData(previousPositions, colorsArray, {
              alphaValues: transparencyArray,
              dimensionLevel: previousDimensionLevel
            });
          } catch (restorationError) {
            restorationFailures.push(restorationError);
          }
          if (restorationFailures.length > 0) {
            throw new AggregateError(
              [publicationError, ...restorationFailures],
              'Viewer position publication and renderer restoration both failed.'
            );
          }
        }
        throw publicationError;
      }

      highlightTools.retireSpatialInteractions(LIVE_VIEW_ID);
      positionsArray = positions;
      publishViewPositions(LIVE_VIEW_ID, positions, dimensionLevel);
      computePointBoundsFromPositions(positions, dimensionLevel);
      publishViewDataGeneration(LIVE_VIEW_ID);
      vectorFieldOverlay?.markGeometryDirty?.(LIVE_VIEW_ID);
      publishSmokeSourceChange();
      // Another representation may cost another frame: once published (a
      // publication that failed changed nothing).
      reopenFrameCostMeasurement();
    },

    /**
     * Get a caller-owned copy of the current positions array.
     * @returns {Float32Array|null}
     */
    getPositions() {
      return positionsArray === null
        ? null
        : copyLargeArray(positionsArray);
    },

    /**
     * Get a caller-owned copy of the packed RGBA colors for the live view.
     * @returns {Uint8Array|null}
     */
    getColors() {
      return colorsArray === null
        ? null
        : new Uint8Array(colorsArray);
    },

    /**
     * Read one exact view coordinate without exposing the renderer's mutable
     * large-array owner.
     * @param {number} cellIndex
     * @param {string} [viewId='live']
     * @returns {{x: number, y: number, z: number}}
     */
    getCellPosition(cellIndex, viewId = LIVE_VIEW_ID) {
      if (
        !Number.isSafeInteger(cellIndex) ||
        cellIndex < 0 ||
        cellIndex >= pointCount
      ) {
        throw Object.assign(new RangeError(
          `Cell position index must be an integer in [0, ${pointCount}).`
        ), { code: 'cell-position-index' });
      }
      const vid = assertKnownViewId(viewId);
      if ((viewLayoutKeys.get(vid) ?? null) === null) {
        throw Object.assign(new Error(`View "${vid}" shows no layout: its cells have no position.`), { code: 'view-no-layout' });
      }
      const record = getExactViewPositionRecord(vid);
      const [x, y, z] = readPositionXYZ(
        record.positions,
        record.dimension,
        cellIndex,
        [0, 0, 0]
      );
      return Object.freeze({ x, y, z });
    },

    /**
     * Get point count
     * @returns {number}
     */
    getPointCount() {
      return pointCount;
    },

    /**
     * Publish the embedding a view shows: its dimension and the layout key
     * its positions belong to. The positions themselves were already
     * published through updatePositions / setViewPositions; this call
     * exposes their layout through viewer state.
     *
     * The layout, not the dimension, is the identity of a view's geometry:
     * switching between two layouts of one dimension changes LOD membership,
     * frustum culling, picking and vector spawn sources exactly as a
     * dimension switch does. The positions' publication moves every per-view
     * cache derived from the geometry to them, so a layout key that changes
     * is refused unless the view's positions were published since its last
     * layout. This call ends what was built for the layout (projectiles,
     * the vector field's spawn sources). The navigation default follows only
     * a dimension change; every layout is normalized to the same extent, so
     * the camera stays valid.
     *
     * @param {string} viewId - View identifier
     * @param {{ dimension: number, layoutKey: string }} embedding
     */
    setViewEmbedding(viewId, embedding) {
      const vid = assertViewId(viewId);
      if (
        embedding === null ||
        typeof embedding !== 'object' ||
        Array.isArray(embedding) ||
        Object.keys(embedding).sort().join(',') !== 'dimension,layoutKey'
      ) {
        throw new ContractError('view-embedding-keys',
          'A view embedding must contain exactly dimension and layoutKey.'
        );
      }
      const level = embedding.dimension;
      getDefaultNavigationMode(level);
      const layoutKey = assertViewLayoutKey(
        embedding.layoutKey,
        `View "${vid}" embedding`
      );
      if (layoutKey === null) {
        throw new ContractError('view-embedding-layout-key',
          `View "${vid}" embedding must name the layout of its positions.`
        );
      }
      const oldLevel = getPublishedDimensionLevel(vid);
      const oldLayoutKey = viewLayoutKeys.get(vid) ?? null;
      const layoutChanged = oldLayoutKey !== layoutKey;
      // A layout is shown with its own positions: their publication
      // (`setViewPositions`, `updatePositions`) is what moves every per-view
      // cache derived from the geometry (level of detail, culling, picking,
      // a gesture under way) to them.
      if (layoutChanged && layoutBoundPositions.has(getExactViewPositionRecord(vid))) {
        throw Object.assign(new Error(
          `View "${vid}" shows layout "${layoutKey}" only with its positions: publish them before naming the layout.`
        ), { code: 'view-layout-without-positions' });
      }
      if (vid === LIVE_VIEW_ID && layoutChanged) {
        cancelPendingProjectileBuild(
          'Projectile preparation was canceled because the live embedding changed.'
        );
        projectileSystem.setEnabled(false);
      }
      const snap = snapshotViewsById.get(vid);

      const positionDimension = hpRenderer.getViewPositionDimension(vid);
      if (
        positionDimension !== level ||
        getExactViewPositionDimension(vid) !== level
      ) {
        throw Object.assign(new Error(
          `View "${vid}" publishes ${positionDimension}D positions; publish ${level}D positions before its ${level}D dimension.`
        ), { code: 'view-dimension-without-positions' });
      }

      // Linked cameras group views by representation: store the live camera
      // in its followers while they still follow it, so a view leaving the
      // group keeps what it showed.
      persistFocusedCamera();
      viewDimensionLevels.set(vid, level);
      bindViewLayout(vid, layoutKey);
      if (snap) {
        snap.dimensionLevel = level;
      }
      let joinedLinkedGroup = false;
      if (camerasLocked && layoutChanged && vid !== focusedViewId) {
        // A view that joins a linked group of another representation takes
        // that group's camera; one that joins the focused group follows the
        // live camera.
        const member = [LIVE_VIEW_ID, ...snapshotViews.map(snapshot => snapshot.id)].find(
          viewId => viewId !== vid && viewLayoutKeys.get(viewId) === layoutKey
        );
        if (member !== undefined) {
          joinedLinkedGroup = true;
          if (viewLayoutKeys.get(focusedViewId) !== layoutKey) {
            setViewCameraState(vid, getStoredViewCameraState(member));
          }
        }
      }
      refreshCameraFollowers();
      if (oldLevel !== level && !joinedLinkedGroup) {
        // A pose framed for one dimension does not frame another: a planar
        // close-up seen as an orbit sits inside the cloud. A view that changes
        // dimension starts from the default framing of its new dimension.
        resetViewCameraForDimension(vid, level);
      }

      // Invalidate cached view matrix since camera behavior may differ per dimension
      cachedViewMatrices.delete(vid);
      if (!cameraFollowers.has(vid)) {
        updateCachedViewMatrix(vid, getStoredViewCameraState(vid));
      }
      if (oldLevel !== level) {
        applyDimensionNavigationDefault(vid, level);
      }
      if (layoutChanged) {
        vectorFieldOverlay?.markLayoutDirty?.(vid);
      }
    },

    /**
     * Get the layout key of the embedding a view shows.
     * @param {string} viewId - View identifier
     * @returns {string|null} Null while the view shows no dataset.
     */
    getViewLayoutKey(viewId) {
      const vid = assertKnownViewId(viewId);
      if (!viewLayoutKeys.has(vid)) {
        throw Object.assign(new RangeError(
          `Layout state is not published for view "${vid}".`
        ), { code: 'layout-state-unpublished' });
      }
      return viewLayoutKeys.get(vid);
    },

    /**
     * The dimension of the layout a view shows: null for the live view
     * while it shows none (`hasLayout`).
     * @param {string} viewId - View identifier
     * @returns {1|2|3|null}
     */
    getViewDimension(viewId) {
      const vid = assertKnownViewId(viewId);
      return (viewLayoutKeys.get(vid) ?? null) === null ? null : getPublishedDimensionLevel(vid);
    },

    /**
     * Whether a view shows a layout: false only for the live view of cells
     * with no embedding enabled, or of no dataset.
     * @param {string} viewId
     * @returns {boolean}
     */
    hasLayout(viewId) {
      return (viewLayoutKeys.get(assertKnownViewId(viewId)) ?? null) !== null;
    },

    /**
     * Take the live view back to no layout: the last embedding it could show
     * left the data mapping. The renderer is loaded with no point; the cells'
     * colors, visibility, priority and highlight stay, for their next layout.
     * Kept views need a layout, so none may be published.
     */
    clearPositions() {
      if (!liveShowsLayout()) return;
      if (snapshotViews.length > 0) {
        throw Object.assign(new Error('The live view leaves its last layout only once every kept view is removed.'), { code: 'live-layout-views-kept' });
      }
      liveCellPriority = hpRenderer.getCellPriority();
      liveHighlight = highlightTools.highlightArray instanceof Uint8Array &&
        highlightTools.highlightArray.length === pointCount
        ? { data: highlightTools.highlightArray, indices: null }
        : null;
      hpRenderer.loadData(NO_LAYOUT_POSITIONS, NO_LAYOUT_BYTES, {
        alphaValues: NO_LAYOUT_BYTES,
        dimensionLevel: NO_LAYOUT_STORE_DIMENSION
      });
      edgeLayer.clear();
      useInstancedEdges = false;
      highlightTools.retireSpatialInteractions(LIVE_VIEW_ID);
      highlightTools.updateHighlight(NO_LAYOUT_BYTES, []);
      cancelPendingProjectileBuild(
        'Projectile preparation was canceled because the live embedding left.'
      );
      projectileSystem.setEnabled(false);
      positionsArray = null;
      computePointBoundsFromPositions(NO_LAYOUT_POSITIONS, NO_LAYOUT_STORE_DIMENSION);
      viewDimensionLevels.set(LIVE_VIEW_ID, NO_LAYOUT_STORE_DIMENSION);
      publishViewPositions(LIVE_VIEW_ID, NO_LAYOUT_POSITIONS, NO_LAYOUT_STORE_DIMENSION);
      bindViewLayout(LIVE_VIEW_ID, null);
      publishViewDataGeneration(LIVE_VIEW_ID);
      vectorFieldOverlay?.markGeometryDirty?.(LIVE_VIEW_ID);
      smokeRenderer.clearVolume();
      invalidateFrame();
    },

    /**
     * Set positions for a specific view (for multi-dimensional support in multiview)
     * Updates the snapshot buffer with new positions if the view has one.
     * Connectivity edges read the new positions on their next draw.
     * @param {string} viewId - View identifier
     * @param {Float32Array} positions - Positions (n_points * dimensionLevel)
     * @param {number} dimensionLevel - Dimension owned by this position generation.
     */
    setViewPositions(viewId, positions, dimensionLevel) {
      const vid = assertKnownViewId(viewId);
      getDefaultNavigationMode(dimensionLevel);
      assertCellPositions(
        positions,
        pointCount * dimensionLevel,
        dimensionLevel,
        `Positions for view "${vid}"`
      );
      let publishedPositions = positions;
      const previousPositions = getExactViewPositions(vid);
      const previousDimensionLevel = getPublishedDimensionLevel(vid);
      let rendererPublished = false;

      // If this is the live view, update the main positions
      if (vid === LIVE_VIEW_ID) {
        try {
          hpRenderer.updatePositions(positions, dimensionLevel);
          rendererPublished = true;
        } catch (publicationError) {
          if (rendererPublished) {
            const restorationFailures = [];
            try {
              hpRenderer.loadData(previousPositions, colorsArray, {
                alphaValues: transparencyArray,
                dimensionLevel: previousDimensionLevel
              });
            } catch (restorationError) {
              restorationFailures.push(restorationError);
            }
            if (restorationFailures.length > 0) {
              throw new AggregateError(
                [publicationError, ...restorationFailures],
                `View "${vid}" position publication and renderer restoration both failed.`
              );
            }
          }
          throw publicationError;
        }
        highlightTools.retireSpatialInteractions(vid);
        positionsArray = positions;
        computePointBoundsFromPositions(positions, dimensionLevel);
      } else {
        try {
          hpRenderer.updateSnapshotPositions(
            vid,
            positions,
            dimensionLevel
          );
          rendererPublished = true;
          publishedPositions = hpRenderer.getSnapshotPositions(vid);
        } catch (publicationError) {
          if (rendererPublished) {
            const restorationFailures = [];
            try {
              hpRenderer.updateSnapshotPositions(
                vid,
                previousPositions,
                previousDimensionLevel
              );
              // updateSnapshotPositions publishes an immutable renderer-owned
              // copy. Restore the cache to that exact owner, not the released
              // pre-attempt array, so subsequent snapshot derivation can prove
              // geometry-generation identity.
              publishViewPositions(
                vid,
                hpRenderer.getSnapshotPositions(vid),
                previousDimensionLevel
              );
            } catch (restorationError) {
              restorationFailures.push(restorationError);
            }
            if (restorationFailures.length > 0) {
              throw new AggregateError(
                [publicationError, ...restorationFailures],
                `Snapshot "${vid}" position publication and renderer restoration both failed.`
              );
            }
          }
          throw publicationError;
        }
        highlightTools.retireSpatialInteractions(vid);
      }
      publishViewPositions(vid, publishedPositions, dimensionLevel);
      publishViewDataGeneration(vid);
      vectorFieldOverlay?.markGeometryDirty?.(vid);
    },

    /**
     * Get a caller-owned positions copy for a specific view.
     * @param {string} viewId - View identifier
     * @returns {Float32Array} Positions array
     */
    getViewPositions(viewId) {
      return copyLargeArray(getExactViewPositions(viewId));
    },

    /**
     * Get packed RGBA colors for a specific view.
     * Snapshot views may have independent colors for split-view comparisons.
     *
     * @param {string} viewId - View identifier
     * @returns {Uint8Array|null}
     */
    getViewColors(viewId) {
      return new Uint8Array(getExactViewColors(viewId));
    },

    /**
     * Get transparency array for a specific view.
     * Used by selection tools to respect per-view filtering in multi-view mode.
     * @param {string} viewId - View identifier
     * @returns {Uint8Array|null} Transparency array (0 = hidden, 1 = visible)
     */
    getViewTransparency(viewId) {
      return getExactViewTransparency(viewId);
    },

    /**
     * Borrow the exact renderer-facing point arrays for one synchronous
     * calculation, with the order the view draws them in: `drawOrder`, every
     * cell's index in that order (null: source order), and
     * `drawPlaceOf(cell)`, one cell's place in it, for what reads a sample.
     * The callback must treat the arrays as read-only and must not retain
     * anything it is handed after returning. Any Promise/thenable result, or
     * any point-data/dimension/LOD publication made from inside the callback,
     * invalidates the boundary and throws before this method returns.
     *
     * @param {string} viewId
     * @param {Function} callback
     * @returns {*} the callback's non-thenable result
     */
    withBorrowedViewData(viewId, callback) {
      const vid = assertKnownViewId(viewId);
      if (pointCount > 0 && (viewLayoutKeys.get(vid) ?? null) === null) {
        throw Object.assign(new Error(`View "${vid}" shows no layout: its cells have no position to read.`), { code: 'view-no-layout' });
      }
      const owner = captureExactViewDataOwnership(vid);
      const payload = Object.freeze({
        positions: owner.positions,
        colors: owner.colors,
        transparency: owner.transparency,
        pointCount: owner.pointCount,
        dimensionLevel: owner.dimensionLevel,
        geometryGeneration: owner.geometryGeneration,
        drawOrder: owner.drawOrder,
        drawPlaceOf: hpRenderer.getDrawPlaces(vid, getSpatialQueryOwner(vid).spatialIndex),
        readProbes: hpRenderer.getReadProbes(owner.colors)
      });
      return runSynchronousBorrowedViewDataCallback(
        callback,
        payload,
        () => assertViewDataOwnershipCurrent(owner)
      );
    },

    updateHighlight(highlightData, highlightedIndices = null) {
      // Cells with no layout: kept for their first layout.
      if (!liveShowsLayout()) {
        if (!(highlightData instanceof Uint8Array) || highlightData.length !== pointCount) {
          throw Object.assign(new RangeError(`Highlight data must hold exactly one byte per live cell (${pointCount}).`), { code: 'highlight-data-length' });
        }
        liveHighlight = { data: highlightData, indices: highlightedIndices };
        return;
      }
      // A selection preview republishes on every pointer move, mostly
      // unchanged; only a changed highlight redraws the scene.
      if (highlightTools.updateHighlight(highlightData, highlightedIndices)) {
        invalidateFrame();
      }
    },

    /**
     * Whether a highlight tints the other cells: while the highlight shown
     * has a cell a view shows, every cell of that view is drawn mixed
     * `HIGHLIGHT_TINT` of the way toward the background, and the highlighted
     * ones are drawn over in their dot and ring. A figure draws each panel
     * the same (the render state's `highlightTint`, `highlightTintOf`).
     *
     * @param {boolean} enabled
     */
    setHighlightTint(enabled) {
      if (typeof enabled !== 'boolean') {
        throw new ContractError('highlight-tint-flag', 'Whether a highlight tints the other cells is an exact boolean.');
      }
      if (highlightTintOn === enabled) return;
      highlightTintOn = enabled;
      invalidateFrame();
      // A figure's preview draws the panes' tint (`renderState.highlightTint`).
      publishPresentedViewStateChange('style', focusedViewId);
    },

    getHighlightedCount() {
      return highlightTools.getHighlightedCount();
    },

    /**
     * Resolve one exact per-view pick.
     * @returns {{
     *   viewId: string,
     *   cellIndex: number,
     *   position: {x: number, y: number, z: number}
     * }|null} Frozen record for a hit, otherwise null.
     */
    pickCellRecordAtScreen(screenX, screenY) {
      return pickCellRecordAtScreen(screenX, screenY);
    },

    /**
     * Arm the pick of one cell on the plot: the next click on a cell in any
     * view offers it to `onPick` (`cell-pick-gesture.js`). While armed, a
     * press is a camera press and starts no selection gesture, a drag turns
     * the view and picks nothing, and a click on no cell is `onMiss`. One
     * pick is armed at a time: another ends this one (`onEnd('replaced')`);
     * so do another dataset (`'dataset'`), the person switching select mode
     * or a selection tool (`'tool'`) and the viewer's disposal (`'disposed'`).
     *
     * @param {import('./cell-pick-gesture.js').CellPickCallbacks} callbacks
     * @returns {{ disarm(): void }}
     */
    armCellPick(callbacks) {
      strokes.end('replaced');
      keyboardBox.abandon();
      return cellPick.arm(callbacks);
    },

    /** Whether a cell pick is armed. */
    isCellPickArmed() {
      return cellPick.isArmed();
    },

    /**
     * Arm strokes on the plot: each primary press on a pane draws one, an
     * open line or a closed region (`callbacks.mode`), handed to `onStroke`
     * when it is let go with the pane it was drawn on, its camera and its
     * cells' projection (`stroke-gesture.js`). While armed no press starts a
     * selection gesture; the wheel, the keys, a secondary drag and two
     * fingers move the camera. Escape cancels a stroke under way
     * (`onCancel`), else ends the strokes (`onEnd('escape')`). One plot
     * gesture is armed at a time: a pick or other strokes end these
     * (`'replaced'`); so do another dataset (`'dataset'`), the person
     * switching select mode or a selection tool (`'tool'`) and the viewer's
     * disposal (`'disposed'`).
     *
     * @param {import('./stroke-gesture.js').StrokeCallbacks} callbacks
     * @returns {{ disarm(): void, setMode(mode: 'line'|'region'): void,
     *   keep(stroke: import('./stroke-gesture.js').Stroke|null): void }}
     */
    armStrokes(callbacks) {
      cellPick.end('replaced');
      keyboardBox.abandon();
      return strokes.arm(callbacks);
    },

    /** Whether strokes are armed. */
    isStrokesArmed() {
      return strokes.isArmed();
    },

    /**
     * Mark one cell (an open position) for `key`, its owner, or take that
     * owner's mark away (null). Every cell marked is drawn as one ring, in
     * every view whose layout places it, over the points and the overlays.
     * Chrome: never recorded, never drawn in a figure. Another dataset drops
     * every mark.
     *
     * @param {string} key
     * @param {number|null} cell
     */
    setCellMarker(key, cell) {
      if (typeof key !== 'string' || key.length === 0) {
        throw new ContractError('cell-marker-owner', 'A cell marker is named by its owner: a non-empty string.');
      }
      if (cell === null) {
        if (!cellMarkers.delete(key)) return;
      } else {
        if (!Number.isSafeInteger(cell) || cell < 0 || cell >= pointCount) {
          throw Object.assign(new RangeError(`Cell ${cell} is not one of the ${pointCount} open cells.`), { code: 'cell-marker-cell' });
        }
        if (cellMarkers.get(key) === cell) return;
        cellMarkers.set(key, cell);
      }
      publishCellMarkers();
    },

    /**
     * Like pickCellRecordAtScreen, but never scans a large pane without its
     * tree: it asks the worker for the tree and answers
     * `{viewId, preparing}`, `preparing` settling once the tree is
     * installed (or failed).
     */
    pickReadyCellRecordAtScreen(screenX, screenY) {
      return pickReadyCellRecordAtScreen(screenX, screenY);
    },

    /**
     * Record the call stack of every frame invalidation (diagnostics; off by
     * default). Read it back through getFrameScheduleState().
     */
    setFrameInvalidationTracing(enabled) {
      frameInvalidationTracing = assertExactBoolean(
        enabled,
        'Frame invalidation tracing'
      );
      lastFrameInvalidationTrace = null;
    },

    /**
     * The page's own drawing, for whoever times the page's frames
     * (`app/worker-pool/frame-watch.js`): the scene frames drawn so far (a
     * count that changes with each one) and whether the GPU still runs the
     * commands of the last. Reading it changes nothing.
     */
    getDrawnFrameWork() {
      return { drawn: renderFrameId, onGpu: drawnFrameOnGpu() };
    },

    /**
     * Draw the scene again from its inputs, changing nothing it shows: the
     * next frame draws every pane (like every public method that is not a
     * reader, this one invalidates the frame) and traces a held still
     * picture of the velocity flow again. For a reader that compares frames
     * byte for byte: a software renderer may round a program's first draws
     * otherwise than its later ones, so there such a reader draws both sides
     * again while they differ (`tests/browser/helpers/settled-frame.mjs`;
     * 38_decisions_testing_and_hosted_runners/03_hosted_runners_and_engines.md).
     */
    redrawScene() {
      vectorFieldOverlay?.forgetStillPictures();
    },

    /**
     * Why the frame loop would draw the next frame, for diagnostics: whether
     * the scene has settled (the loop draws nothing more until something
     * changes), whether a mutation or input invalidated it, the time-driven
     * effect still running (null when none), whether the canvas size differs
     * from the last drawn frame, and how far the loop is into its settle
     * window. Reading it changes nothing.
     */
    getFrameScheduleState() {
      const size = canvasResizeObserver.getSize();
      const now = performance.now();
      const animationCause = sceneAnimationCause();
      return Object.freeze({
        // The loop's own stop condition: true once nothing has started a
        // settle window and the last one has run out, so the next frame draws
        // nothing until something changes. This, not a wall-clock wait with
        // no draw in it, is when a scene is quiet: a renderer that takes
        // longer per frame than such a wait draws nothing in it while it is
        // still settling. Nor is a scene quiet while the opening's frame
        // cost is measured and a sampled frame's fence is awaited: the loop
        // has stopped, but the measurement asks for its next frame when the
        // fence passes (`full-detail-frame-cost.js`), seconds later on a slow
        // GPU (`idle-frame-scheduling.spec.mjs` counts those frames as idle
        // draws);
        // nor while it is armed at all and the loop can draw: it asks for
        // the frames it samples, and its answer can turn level of detail and
        // culling on (`frameCostOwesFrames`); nor while a deferred WebGL
        // check is unread: one that finds a refused store changes what is
        // drawn (a kept view rebuilt, a target let go) and draws again.
        settled: nextFrameCause(size) === null && settleWindowElapsed()
          && !frameCostOwesFrames() && !hasDeferredWebGLErrorChecks(gl),
        // That measurement, while it samples ('full': frames of every cell;
        // 'verify': frames drawn with levels of detail or culling the page
        // turned on), else null.
        frameCostPhase: fullDetailFrameCost.phase(),
        // Whether that measurement holds the scene unsettled (`frameCostOwesFrames`).
        frameCostOwesFrames: frameCostOwesFrames(),
        // The deferred WebGL checks not read yet, and whether a poll is armed to read them.
        deferredWebGLChecks: describeDeferredWebGLErrorChecks(gl),
        // Whether the loop is paused (`pause()`, a lost context): it draws nothing until resumed.
        paused: renderPaused,
        invalidated: frameInvalidated,
        animationCause,
        // Whether that effect never ends and converges on nothing (AMBIENT_FRAME_CAUSES): a scene whose frames it
        // alone asks for never settles, and changes in nothing else.
        animationNeverEnds: animationCause !== null && AMBIENT_FRAME_CAUSES.has(animationCause),
        canvasResized:
          size.width !== lastDrawnCanvasWidth || size.height !== lastDrawnCanvasHeight,
        lastCause: lastFrameCause,
        msSinceCause: now - lastFrameCauseTime,
        framesDrawnSinceCause,
        // Whether a frame callback is requested: false once the loop has
        // stopped on a settled scene, until something asks for a frame.
        frameArmed: animationHandle !== null,
        // Whether the last animation frame was left to the page undrawn (frame-rest.js).
        rested: restedLastFrame,
        // The pacing of ambient frames (ambient-frame-pacing.js): what the
        // last drawn frames held the main thread, whether that is still
        // being measured, how long until the main thread lets an ambient
        // frame be drawn (null while measuring), whether a wake will bring
        // the loop back for one; the display interval measured (null before
        // it is) and whether it is being measured, how late the last late
        // frame ran, and how long until the page's frames have run on as
        // long since.
        ambientPacing: ambientFramePacer.snapshot(),
        // With tracing on: the call stack of the last invalidation, so a
        // frame that should not have been drawn names who asked for it.
        lastInvalidationTrace: lastFrameInvalidationTrace,
      });
    },

    /**
     * Whether the camera is moving or being moved right now: a camera gesture
     * held (`isCameraGestureHeld`: a drag, a pinch, a look, camera keys),
     * inertia, a zoom still easing toward its target, or a presented camera
     * still settling. A pick taken in that window describes a frame that is
     * already gone, so hover readers wait for it to end.
     */
    isCameraInMotion() {
      return (
        isCameraGestureHeld() ||
        Math.abs(velocityTheta) > INERTIA_MIN_VELOCITY ||
        Math.abs(velocityPhi) > INERTIA_MIN_VELOCITY ||
        Math.hypot(velocityPanX, velocityPanY, velocityPanZ) >
          INERTIA_MIN_VELOCITY ||
        vec3.length(freeflyVelocity) > 0 ||
        radius !== targetRadius ||
        presentedCameraSettlement.isPending()
      );
    },

    /**
     * Whether a selection gesture is under way: a lasso being drawn, a
     * proximity or KNN drag, an annotation drag, each between its press and
     * its release. It is no step until it is let go, and a change of what
     * its view shows would end it unfinished, so what would change the view
     * for the person waits for it (`app/compute/landing.js`).
     */
    isSelectionGestureActive() {
      return highlightTools !== null && !drawsNoCells() && Boolean(highlightTools.isInteractionActive());
    },

    /**
     * Keep each pane's base layer while only what lies over the cells moves
     * (on by default; base-layer-cache.js). Off draws every frame whole, the
     * reference the kept layers are compared with.
     */
    setBaseLayerCaching(enabled) {
      baseLayerCaching = assertExactBoolean(enabled, 'Base layer caching');
      keptBaseRecords.clear();
      baseLayerCache.release();
      maskedPaneRecords.clear();
      invalidateFrame();
    },

    /**
     * Pane bases kept, and frames drawn over a kept one, since the page
     * opened, and multisampled panes drawn again only under their rings.
     */
    getBaseLayerStats() {
      return {
        enabled: baseLayerCaching,
        basesDrawn: keptBasesDrawn,
        basesReused: keptBasesReused,
        panesMasked: pulsePanesMasked,
      };
    },

    /**
     * Draw highlights from the views' point stores where that is cheaper
     * (on by default), or always from records of their own: the reference a
     * draw from a store is compared with. Returns nothing; see
     * `getHighlightStoreDrawnViewCount`.
     */
    setHighlightStoreDrawing(enabled) {
      highlightTools.highlightRenderer.setStoreDrawing(assertExactBoolean(enabled, 'Highlight store drawing'));
      invalidateFrame();
    },

    /** Views whose highlights are drawn from their point store now. */
    getHighlightStoreDrawnViewCount() {
      return highlightTools.highlightRenderer.getStoreDrawnViewCount();
    },

    /**
     * Draw the highlight pulse at one frame time (seconds), or follow the
     * clock again with null: every pulse frame is then the same picture (a
     * figure of one phase, a pixel comparison of two ways of drawing it).
     */
    setHighlightAnimationTime(seconds) {
      if (seconds !== null && !Number.isFinite(seconds)) {
        throw new ContractError('highlight-time', 'Highlight animation time must be a finite number of seconds, or null.');
      }
      pinnedHighlightTime = seconds;
      // The phase changes only what is drawn over the base layer, exactly as
      // the clock does: kept bases and kept samples stay valid.
      frameInvalidated = true;
      sceneGeneration += 1;
      ensureFrameScheduled();
    },

    /**
     * Build the spatial index of every presented large pane in a worker
     * (`prepareSpatialQueryIndices`).
     */
    prepareCellPicking() {
      return prepareSpatialQueryIndices();
    },

    // Scalar convenience API for callers that need only the cell ID.
    pickCellAtScreen(screenX, screenY) {
      return pickCellAtScreen(screenX, screenY);
    },

    setCellSelectionCallback(callback) {
      highlightTools.setCellSelectionCallback(callback);
    },

    setSelectionStepCallback(callback) {
      highlightTools.setSelectionStepCallback(callback);
    },

    setCellSelectionEnabled(enabled) {
      highlightTools.setCellSelectionEnabled(enabled);
    },

    getCellSelectionEnabled() {
      return highlightTools.getCellSelectionEnabled();
    },

    setSelectionPreviewCallback(callback) {
      highlightTools.setSelectionPreviewCallback(callback);
    },

    getAnnotationState() {
      return highlightTools.getAnnotationState();
    },

    confirmAnnotationSelection() {
      highlightTools.confirmAnnotationSelection();
    },

    cancelAnnotationSelection() {
      highlightTools.cancelAnnotationSelection();
    },

    /**
     * Where the annotation tool reads each pane's field kind from:
     * `source(viewId)` returns 'none', 'continuous' or 'categorical' for the
     * field that pane is colored by. See `HighlightTools.setViewFieldKindSource`.
     */
    setViewFieldKindSource(source) {
      highlightTools.setViewFieldKindSource(source);
    },

    // Select mode: the on-screen stand-in for a held Alt key, so a finger (or
    // a plain click) runs the active highlight tool. See rendering/select-mode.js.
    setSelectMode(selectMode) {
      changeSelectionTool(() => highlightTools.setSelectMode(selectMode));
    },

    getSelectMode() {
      return highlightTools.getSelectMode();
    },

    // Lasso selection API
    setLassoEnabled(enabled) {
      changeSelectionTool(() => highlightTools.setLassoEnabled(enabled));
      // An armed tool's first press finds its index built off the main thread.
      if (enabled) void prepareSpatialQueryIndices();
    },

    getLassoEnabled() {
      return highlightTools.getLassoEnabled();
    },

    // The lasso drawn freehand, or as a box (the Box tool).
    setLassoShape(shape) {
      highlightTools.setLassoShape(shape);
    },

    getLassoShape() {
      return highlightTools.getLassoShape();
    },

    setLassoCallback(callback) {
      highlightTools.setLassoCallback(callback);
    },

    setLassoPreviewCallback(callback) {
      highlightTools.setLassoPreviewCallback(callback);
    },

    clearLasso() {
      highlightTools.clearLasso();
    },

    // Multi-step lasso selection API
    setLassoStepCallback(callback) {
      highlightTools.setLassoStepCallback(callback);
    },

    getLassoState() {
      return highlightTools.getLassoState();
    },

    confirmLassoSelection() {
      highlightTools.confirmLassoSelection();
    },

    cancelLassoSelection() {
      highlightTools.cancelLassoSelection();
    },

    // Restore lasso state for undo/redo
    restoreLassoState(candidates, step) {
      highlightTools.restoreLassoState(candidates, step);
    },

    // Proximity drag selection API
    setProximityEnabled(enabled) {
      changeSelectionTool(() => highlightTools.setProximityEnabled(enabled));
      if (enabled === true) void prepareSpatialQueryIndices();
    },

    getProximityEnabled() {
      return highlightTools.getProximityEnabled();
    },

    setProximityCallback(callback) {
      highlightTools.setProximityCallback(callback);
    },

    setProximityPreviewCallback(callback) {
      highlightTools.setProximityPreviewCallback(callback);
    },

    setProximityStepCallback(callback) {
      highlightTools.setProximityStepCallback(callback);
    },

    getProximityState() {
      return highlightTools.getProximityState();
    },

    confirmProximitySelection() {
      highlightTools.confirmProximitySelection();
    },

    cancelProximitySelection() {
      highlightTools.cancelProximitySelection();
    },

    // Restore proximity state for undo/redo
    restoreProximityState(candidates, step) {
      highlightTools.restoreProximityState(candidates, step);
    },

    // KNN drag selection API
    setKnnEnabled(enabled) {
      changeSelectionTool(() => highlightTools.setKnnEnabled(enabled));
      if (enabled === true) void prepareSpatialQueryIndices();
    },

    getKnnEnabled() {
      return highlightTools.getKnnEnabled();
    },

    setKnnCallback(callback) {
      highlightTools.setKnnCallback(callback);
    },

    setKnnPreviewCallback(callback) {
      highlightTools.setKnnPreviewCallback(callback);
    },

    setKnnStepCallback(callback) {
      highlightTools.setKnnStepCallback(callback);
    },

    setKnnEdgeLoadCallback(callback) {
      highlightTools.setKnnEdgeLoadCallback(callback);
    },

    // Told when the k-NN tool is left while it holds its graph.
    setKnnEdgeReleaseCallback(callback) {
      highlightTools.setKnnEdgeReleaseCallback(callback);
    },

    // Told when a k-NN expansion could not read the neighbor rows it needed.
    setKnnFailureCallback(callback) {
      highlightTools.setKnnFailureCallback(callback);
    },

    getKnnState() {
      return highlightTools.getKnnState();
    },

    // Load the k-NN tool's graph over the published cells: its rows, read
    // by cell from the file (`KnnRowSource`, selection-gesture-queries.js).
    loadKnnEdges(rowSource) {
      return highlightTools.loadKnnEdges(rowSource, pointCount);
    },

    clearKnnEdges() {
      // The tool's graph is drawn nowhere; a gesture it ends was (see SELF_INVALIDATING_VIEWER_METHODS).
      if (highlightTools.clearKnnEdges()) invalidateFrame();
    },

    isKnnEdgesLoaded() {
      return highlightTools.isKnnEdgesLoaded();
    },

    confirmKnnSelection() {
      highlightTools.confirmKnnSelection();
    },

    cancelKnnSelection() {
      highlightTools.cancelKnnSelection();
    },

    // Restore KNN state for undo/redo
    restoreKnnState(candidates, step) {
      highlightTools.restoreKnnState(candidates, step);
    },

    // Unified selection API (shared state across lasso, proximity, KNN)
    // Allows switching tools mid-selection to refine with different methods
    getUnifiedSelectionState() {
      return highlightTools.getUnifiedSelectionState();
    },

    confirmUnifiedSelection(callback) {
      return highlightTools.confirmUnifiedSelection(callback);
    },

    cancelUnifiedSelection() {
      highlightTools.cancelUnifiedSelection();
    },

    restoreUnifiedState(candidates, step) {
      highlightTools.restoreUnifiedState(candidates, step);
    },

  setCentroids(payload) {
    centroidPoints.publishLive(payload);
  },

    setCentroidLabels(labels, viewId) {
      centroidLabels.publish(assertKnownViewId(viewId), labels);
    },

    /**
     * Which layouts are a tissue whose lengths are known: each view that
     * shows one flat has a scale bar (`scale-bars.js`).
     *
     * @param {ReadonlyMap<string, number>} lengths - units of the drawn space a micrometer is, by layout key
     */
    setScaleBars(lengths) {
      scaleBars.publish(lengths);
    },

    /**
     * How long a micrometer is in the space a view draws, where its pane
     * carries a scale bar; else null.
     *
     * @param {string} viewId
     * @returns {number|null}
     */
    getPresentedScaleBarLength: viewId => scaleBars.lengthOf(viewLayoutKeys.get(assertKnownViewId(viewId))),

    /**
     * The images each layout's panes draw under their cells
     * (`tissue-images.js`), whole.
     *
     * @param {ReadonlyMap<string, import('./tissue-images.js').ShownImages>} images - by layout key
     */
    setTissueImages(images) {
      tissueImages.publish(images);
    },

    /**
     * The tissue images a view shows, as a still of them is drawn
     * (`drawTissueStill`), with the largest side of one and their typical
     * color under the view's cells (`tissue-tone.js`; null before one is
     * read, which `isBackdropBehind` waits for); null while it shows none.
     *
     * @param {string} viewId
     * @returns {Readonly<{shown: import('./tissue-images.js').ShownImages, maxSide: number, tone: readonly [number, number, number]|null}>|null}
     */
    getPresentedTissueImages(viewId) {
      const layoutKey = viewLayoutKeys.get(assertKnownViewId(viewId)) ?? null;
      const shown = renderMode === 'smoke' ? null : tissueImages.of(layoutKey);
      if (shown === null) return null;
      const tone = tissueImages.toneOf(layoutKey, getExactViewPositionRecord(viewId));
      return Object.freeze({ shown, maxSide: tissueImages.maxStillSide(), tone });
    },

    /**
     * The tissue images a view showed (`getPresentedTissueImages`) as one
     * still for a figure (`tissue-images.js` `drawStill`).
     *
     * @param {import('./tissue-images.js').ShownImages} shown
     * @param {Parameters<ReturnType<typeof createTissueImages>['drawStill']>[1]} still
     */
    drawTissueStill: (shown, still) => tissueImages.drawStill(shown, still),

    setPointSize(size) {
      const next = assertFiniteNumberInRange(
        size,
        MINIMUM_POINT_SIZE,
        MAXIMUM_POINT_SIZE,
        'Point size'
      );
      if (next === basePointSize) return;
      basePointSize = next;
      publishPresentedViewStateChange('style', focusedViewId);
    },
    setSizeAttenuation(value) {
      const next = assertFiniteNumberInRange(
        value,
        0,
        1,
        'Perspective size scaling'
      );
      if (next === sizeAttenuation) return;
      sizeAttenuation = next;
      publishPresentedViewStateChange('style', focusedViewId);
    },
    /**
     * The 3-D lighting of the cells: one strength for every view, or null for
     * each view lit as its dimension opens (`opening-depth-cues.js`).
     *
     * @param {number|null} value 0 to 1, or null
     */
    setLightingStrength(value) {
      const next = value === null
        ? null
        : assertFiniteNumberInRange(value, 0, 1, 'Lighting strength');
      if (next === givenLighting) return;
      givenLighting = next;
      publishPresentedViewStateChange('style', focusedViewId);
    },
    /**
     * The fog over the cells and edges: one density for every view, or null
     * for the one each view's dimension opens with (`opening-depth-cues.js`).
     *
     * @param {number|null} value 0 to 1, or null
     */
    setFogDensity(value) {
      const next = value === null
        ? null
        : assertFiniteNumberInRange(value, 0, 1, 'Fog density');
      if (next === givenFog) return;
      givenFog = next;
      publishPresentedViewStateChange('style', focusedViewId);
    },
    setShowCentroidPoints(show, viewId) {
      const exactShow = assertExactBoolean(show, 'Centroid point visibility');
      const key = assertKnownViewId(viewId);
      if (setViewFlags(key, { points: exactShow })) {
        publishPresentedViewStateChange('overlay', key);
      }
    },

    setShowCentroidLabels(show, viewId) {
      const exactShow = assertExactBoolean(show, 'Centroid label visibility');
      const key = assertKnownViewId(viewId);
      const changed = setViewFlags(key, { labels: exactShow });
      if (!exactShow) centroidLabels.hide(key);
      centroidLabels.updateLayerVisibility();
      if (changed) {
        publishPresentedViewStateChange('overlay', key);
      }
    },

    getCentroidFlags(viewId) { return getViewFlags(viewId); },

    /** The centroid labels the screen shows of a view now: `[{text, x, y}]`, centred on canvas CSS pixels. */
    getPresentedCentroidLabels(viewId) { return centroidLabels.presentedLabels(assertKnownViewId(viewId)); },

    /**
     * The text size of every view's centroid labels, in CSS pixels
     * (`centroid-labels.js` `CENTROID_LABEL_PX`). A figure's follow it
     * (`app/exports/figure/figure-size.js` `figureLabelPt`).
     *
     * @param {number} px
     */
    setCentroidLabelSize(px) {
      if (centroidLabels.setSize(px)) publishPresentedViewStateChange('overlay', focusedViewId);
    },
    getCentroidLabelSize: () => centroidLabels.getSize(),
    setBackground,
    /** Diagnostics of the backdrop looks: bakes, slices, GPU bytes. */
    getBackdropLookDiagnostics: () => backdropLooks.getDiagnostics(),
    /**
     * Star twinkle and mote drift: off by default; when on, at most 30 Hz, and
     * never while the tab is hidden or the user prefers reduced motion.
     */
    setBackdropAmbientMotion: (enabled) => {
      backdropAmbientMotion = enabled === true;
      backdropLooks.setAmbientMotion(backdropAmbientMotion);
    },
    /** `value`: what the sidebar covers of the canvas's width; `resting`: what it covers once its slide has ended. */
    setViewportLeftOcclusionRatio(value, resting = value) {
      const exactRatio = assertFiniteNumberInRange(
        value,
        0,
        1,
        'Viewport left occlusion ratio'
      );
      restingLeftOcclusionRatio = assertFiniteNumberInRange(
        resting,
        0,
        1,
        'Resting viewport left occlusion ratio'
      );
      if (exactRatio === viewportLeftOcclusionRatio) return;
      viewportLeftOcclusionRatio = exactRatio;
      invalidateFrame();
      publishPresentedViewStateChange(
        'viewport',
        focusedViewId
      );
    },
    setRenderMode(mode) {
      const exactMode = assertRenderMode(mode);
      if (exactMode === 'smoke' && snapshotViews.length > 0) {
        throw Object.assign(new RangeError('Smoke render mode is unavailable while snapshots exist.'), { code: 'smoke-with-snapshots' });
      }
      if (renderMode === 'smoke' && exactMode !== 'smoke') {
        smokeRenderer.cancelNoiseGeneration();
      }
      if (exactMode !== renderMode) showRenderMode(exactMode);
    },
    setHighlightRenderFailureHandler(fn) {
      highlightRenderFailureHandler = assertExactFunction(
        fn,
        'Highlight render failure handler'
      );
    },
    setSmokeRenderFailureHandler(fn) {
      smokeRenderFailureHandler = assertExactFunction(
        fn,
        'Smoke render failure handler'
      );
    },
    setInkRenderFailureHandler(fn) {
      inkRenderFailureHandler = assertExactFunction(
        fn,
        'Ink render failure handler'
      );
    },
    setBackdropLookFailureHandler(fn) {
      backdropLookFailureHandler = assertExactFunction(
        fn,
        'Backdrop look failure handler'
      );
    },
    setSmokeSourceChangeHandler(fn) {
      smokeSourceChangeHandler = assertExactFunction(
        fn,
        'Smoke source change handler'
      );
    },
    setVelocityRenderFailureHandler(fn) {
      velocityRenderFailureHandler = assertExactFunction(
        fn,
        'Velocity render failure handler'
      );
    },
    /**
     * Hear a draw of the PAGA graph that failed: the graph is then off until
     * it is set again (`setPagaOverlay`).
     *
     * @param {(error: Error) => void} fn
     */
    setPagaOverlayFailureHandler(fn) {
      pagaOverlayFailureHandler = assertExactFunction(
        fn,
        'PAGA graph failure handler'
      );
    },
    setNavigationMode(mode) {
      const exactMode = assertNavigationMode(mode);
      const previousMode = navigationMode;
      // The focused view's mode, shared by the views linked to its camera.
      for (const viewId of cameraFollowers) {
        if (viewExists(viewId)) settleViewNavigationOwnership(viewId, exactMode);
      }
      applyViewNavigationMode(focusedViewId, exactMode);
      if (navigationMode !== previousMode) {
        navigationModeChangeHandler?.(focusedViewId, navigationMode);
      }
      publishPresentedViewStateChange(
        'navigation',
        focusedViewId
      );
    },
    getNavigationMode() { return navigationMode; },
    setLookSensitivity(value) {
      lookSensitivity = assertFiniteNumberInRange(
        value,
        0.0005,
        0.02,
        'Look sensitivity'
      );
    },
    setMoveSpeed(value) {
      moveSpeed = assertFiniteNumberInRange(
        value,
        0.01,
        5,
        'Movement speed'
      );
    },
    setInvertLookY(value) {
      invertLookY = assertExactBoolean(value, 'Vertical invert look');
    },
    setInvertLookX(value) {
      invertLookX = assertExactBoolean(value, 'Horizontal invert look');
    },
    setOrbitInvertRotation(value) {
      orbitInvertX = assertExactBoolean(value, 'Orbit rotation inversion');
    },
    setPlanarZoomToCursor(value) {
      planarZoomToCursor = assertExactBoolean(value, 'Planar zoom-to-cursor');
    },
    setPlanarInvertAxes(value) {
      planarInvertAxes = assertExactBoolean(value, 'Planar axis inversion');
    },
    // Keyboard navigation speed setters
    setOrbitKeySpeed(value) {
      orbitKeySpeed = assertFiniteNumberInRange(
        value,
        0.01,
        2,
        'Orbit keyboard speed'
      );
    },
    setPlanarPanSpeed(value) {
      planarPanSpeed = assertFiniteNumberInRange(
        value,
        0.001,
        0.0075,
        'Planar keyboard pan speed'
      );
    },
    setPointerLockEnabled(enabled) {
      const exactEnabled = assertExactBoolean(enabled, 'Pointer lock');
      if (exactEnabled && navigationMode !== 'free') {
        throw Object.assign(new RangeError(
          'Pointer lock can be enabled only in Free Fly navigation mode.'
        ), { code: 'pointer-lock-navigation' });
      }
      if (exactEnabled) {
        if (typeof canvas.requestPointerLock !== 'function') {
          clearPointerLockIntent(
            'Pointer lock is unavailable in this browser or platform context.'
          );
          return;
        }
        pointerLockEnabled = true;
        requestPointerLockOwned();
      } else {
        const wasLocked = document.pointerLockElement === canvas;
        clearPointerLockIntent(null);
        if (wasLocked) {
          if (typeof document.exitPointerLock !== 'function') {
            throw Object.assign(new Error(
              'The browser cannot release its active pointer lock.'
            ), { code: 'pointer-lock-release-unavailable' });
          }
          document.exitPointerLock();
        }
      }
    },
    setPointerLockChangeHandler(fn) {
      pointerLockChangeHandler = assertExactFunction(
        fn,
        'Pointer lock change handler'
      );
    },
    setProjectilesEnabled(enabled, onComplete) {
      const exactEnabled = assertExactBoolean(enabled, 'Projectile visibility');
      const completion = onComplete === undefined
        ? null
        : assertExactFunction(onComplete, 'Projectile completion handler');
      if (!exactEnabled && completion !== null) {
        throw new ContractError('projectile-handler-unused',
          'Projectile completion handlers are accepted only when enabling projectiles.'
        );
      }

      cancelPendingProjectileBuild(
        'Projectile preparation was superseded by a newer request.'
      );
      projectileSystem.setEnabled(false);
      if (!exactEnabled) return;

      const dimLevel = getPublishedDimensionLevel(LIVE_VIEW_ID);
      if (hpRenderer.hasSpatialIndex(dimLevel)) {
        settleProjectileBuildAsReady(completion);
        return;
      }

      const generation = projectileBuildGeneration;
      projectileBuildCompletion = completion;
      const stale = () => (
        generation !== projectileBuildGeneration ||
        getPublishedDimensionLevel(LIVE_VIEW_ID) !== dimLevel
      );
      const fail = detail => {
        const ownedCompletion = projectileBuildCompletion;
        projectileBuildCompletion = null;
        projectileSystem.setEnabled(false);
        if (isWebGLContextLostForAsyncCommit()) {
          publishProjectileBuildResult(
            ownedCompletion,
            'cancelled',
            PROJECTILE_CONTEXT_LOSS_MESSAGE
          );
          return;
        }
        publishProjectileBuildResult(
          ownedCompletion,
          'error',
          `Projectile preparation failed: ${detail}`
        );
      };
      // The collision tree is built off the main thread; projectiles are
      // ready when it lands.
      Promise.resolve().then(
        () => hpRenderer.buildSpatialIndexInBackground(LIVE_VIEW_ID)
      ).then(installed => {
        if (stale()) return;
        if (isWebGLContextLostForAsyncCommit()) {
          const ownedCompletion = projectileBuildCompletion;
          projectileBuildCompletion = null;
          publishProjectileContextLossCancellation(ownedCompletion);
          return;
        }
        if (!installed || !hpRenderer.hasSpatialIndex(dimLevel)) {
          fail(`the ${dimLevel}D spatial index could not be built.`);
          return;
        }
        const ownedCompletion = projectileBuildCompletion;
        projectileBuildCompletion = null;
        settleProjectileBuildAsReady(ownedCompletion);
      }, error => {
        if (generation !== projectileBuildGeneration) return;
        fail(error instanceof Error && error.message.length > 0 ? error.message : String(error));
      });
    },
    isProjectileSpatialIndexReady() {
      const dimLevel = getPublishedDimensionLevel(LIVE_VIEW_ID);
      return !!(hpRenderer && hpRenderer.hasSpatialIndex(dimLevel));
    },

    /** World positions of the projectiles in flight, as [x, y, z] copies. */
    getProjectilePositions() {
      return projectileSystem.getProjectilePositions();
    },

    // Orbit anchor visibility control
    setShowOrbitAnchor(show) {
      orbitAnchorRenderer.setShowAnchor(
        assertExactBoolean(show, 'Orbit anchor visibility')
      );
    },

    // Smoke renderer API (delegates to SmokeRenderer)
    clearSmokeVolume() {
      smokeRenderer.clearVolume();
      publishSmokeChange();
    },
    // The lower layers' colors are made from the view's background (`cellLayerColors`).
    buildSmokeVolumeGPU(positions, options = {}) {
      const built = smokeRenderer.buildVolumeGPU(positions, { ...options, layerColors: cellLayerColors(bgColor) });
      publishSmokeChange();
      return built;
    },
    /**
     * The colors the lower layers of a view are drawn in now, from what its
     * cells lie on (`rendering/read-cell-layer.js` `cellLayerColors`): what a
     * cell's color shows as (`drawnCellRgb`).
     *
     * @param {string} viewId
     */
    getCellLayerColors(viewId) { return cellLayerColors(groundOf(assertKnownViewId(viewId)).color); },

    /** The background the views are drawn on, that a color scale starts on. @returns {ReadonlyArray<number>} sRGB, channels 0..1 */
    getCellBackground() { return Object.freeze([...bgColor]); },
    hasSmokeVolume() { return smokeRenderer.hasVolume(); },
    getSmokeSupport() { return smokeRenderer.getSupport(); },
    setSmokeParams(params) {
      smokeRenderer.setParams(params);
      Object.assign(smokeSettings.params, params);
      publishSmokeChange();
    },
    setCloudResolutionScale(scale) {
      smokeRenderer.setResolutionScale(scale);
      smokeSettings.resolutionScale = scale;
      publishSmokeChange();
    },
    getCloudResolutionScale() { return smokeRenderer.getResolutionScale(); },
    setNoiseTextureResolution(size) {
      smokeRenderer.setNoiseTextureResolution(size);
      smokeSettings.noiseResolution = size;
      publishSmokeChange();
    },
    getNoiseTextureResolution() { return smokeRenderer.getNoiseTextureResolution(); },
    hasPendingSmokeNoiseGeneration() {
      return smokeRenderer.hasPendingNoiseGeneration();
    },
    hasSmokeNoiseTextures() { return smokeRenderer.hasNoiseTextures(); },
    getSmokeNoisePreparation() { return smokeRenderer.getNoisePreparation(); },
    /**
     * Make the noise the smoke on screen waits for now (`SmokeRenderer.prepareNoise`).
     * @returns {Promise<void>|null} Resolves once it is made, failed or was given up; null when the views wait for none
     */
    prepareSmokeNoise() { return renderMode === 'smoke' ? smokeRenderer.prepareNoise() : null; },
    /**
     * The smoke cloud the view shows, as a still of it is drawn
     * (`drawSmokeStill`): the camera the next frame marches it from
     * (`invViewProj`, `eye`), the procedural time the last one drew it at,
     * whether frames are multisampled, what it is drawn from
     * (`SmokeRenderer.getPicture`) and the largest side of a still. Null
     * while the view shows its cells as points: Points, or the cloud's
     * noise still being made.
     * @returns {Readonly<import('./smoke-cloud/smoke-renderer.js').SmokeOnScreen>|null}
     */
    getPresentedSmoke() {
      if (renderMode !== 'smoke' || !smokeRenderer.hasNoiseTextures()) return null;
      const canvasSize = canvasResizeObserver.getSize();
      updateCamera(canvasSize.width, canvasSize.height);
      const invViewProj = mat4.multiply(new Float32Array(16), projectionMatrix, viewMatrix);
      if (mat4.invert(invViewProj, invViewProj) === null) {
        throw Object.assign(new Error('The smoke cloud\'s camera matrix is not invertible.'), { code: 'smoke-cloud-matrix' });
      }
      return Object.freeze({
        invViewProj,
        eye: new Float32Array(eye),
        time: smokeRenderer.animationTime,
        multisampled: sceneMsaaTarget.isEnabled(),
        picture: smokeRenderer.getPicture(),
        maxSide: smokeRenderer.maxStillSide(),
      });
    },
    /**
     * The smoke cloud the view showed (`getPresentedSmoke`) as one still for
     * a figure, `width` x `height` pixels showing the pane's NDC rectangle
     * `ndcTransform` ([sx, sy, ox, oy]; [1, 1, 0, 0] is the whole pane) over
     * `paper`, or over nothing: RGBA bytes, rows from the bottom
     * (`SmokeRenderer.drawStill`, the screen's own draw).
     * @param {{smoke: import('./smoke-cloud/smoke-renderer.js').SmokeOnScreen, width: number, height: number, ndcTransform: number[], paper: ArrayLike<number>|null}} options
     * @returns {Uint8Array}
     */
    drawSmokeStill({ smoke, width, height, ndcTransform, paper }) {
      return smokeRenderer.drawStill({
        picture: smoke.picture,
        invViewProjMatrix: smoke.invViewProj,
        ndcTransform,
        eye: smoke.eye,
        lightDir,
        width,
        height,
        time: smoke.time,
        multisample: smoke.multisampled,
        paper,
      });
    },

    setShowConnectivity(show) {
      const next = assertExactBoolean(show, 'Connectivity visibility');
      if (next === showConnectivity) return;
      changeConnectivityEdges(() => { showConnectivity = next; });
      // Edges are drawn from a published graph only (see SELF_INVALIDATING_VIEWER_METHODS).
      if (useInstancedEdges && edgeLayer.hasGraph()) invalidateFrame();
    },
    getShowConnectivity() { return showConnectivity; },
    /** Whether a view draws connectivity edges: shown, and a graph published for it. */
    drawsConnectivityEdges(viewId) {
      return showConnectivity && useInstancedEdges && edgeLayer.hasView(assertViewId(viewId));
    },
    /**
     * The connectivity edges a figure of a view draws
     * (`figure-export-engine.js`): the edge layer's, between every visible
     * cell (`connectivity-edge-layer.js` `figureEdges`; their records
     * borrowed, to be copied before anything publishes), and the line they
     * are drawn with: its width in CSS pixels, its colour bytes and its
     * opacity. Null when it draws none.
     *
     * @param {string} viewId
     * @param {{counted?: boolean}} [how] - false: without counting the visible edges
     */
    getFigureConnectivityEdges(viewId, how) {
      if (!this.drawsConnectivityEdges(viewId)) return null;
      const edges = edgeLayer.figureEdges(viewId, how);
      if (edges === null || edges.shownCount === 0) return null;
      return Object.freeze({
        ...edges,
        lineWidth: connectivityLineWidth,
        color: Object.freeze(Array.from(connectivityColorBytes)),
        alpha: connectivityAlpha,
      });
    },

    /**
     * Hear when an opening is to be measured (`kind` 'measuring', before
     * its measurement starts: the render controls turn their own choice off
     * then); when a frame drawing every cell of every presented pane is
     * proven over the interactive budget on this device
     * (`full-detail-frame-cost.js`): at most once per opening, with the
     * frame time measured (bounds in milliseconds), the budget, and whether
     * culling could leave a cell out (`kind` 'too-slow', `cullable`); that
     * no other framing could change the answer, because nothing the render
     * controls could turn on would draw fewer cells of the frame, or because
     * the cells are not what makes it slow (`kind` 'nothing-fewer': it is not
     * measured); and whether the frames drawn with the render controls'
     * choice are worth the cells left out (`kind` 'verified': `verdict`
     * 'faster', 'too-little', 'not-faster' or 'unresolved', with both frame
     * times, and `hopeless`, that no framing could be). The same cells in a
     * representation whose frames were measured before are not measured
     * again: the answer is said again (`kind` 'known', as 'verified'). So is
     * that of other cells, where frames of this make-up take too long whatever
     * they draw: the choice is not `tried` for them. Each
     * names the opening it belongs to (`opening`, as
     * `onPerformanceSettingsChanged`).
     *
     * @param {(cost: {kind: 'measuring'|'too-slow'|'nothing-fewer'|'verified'|'known', opening: number,
     *   frame?: {lo: number, hi: number}, fullFrame?: {lo: number, hi: number}, hopeless?: boolean, tried?: boolean,
     *   verdict?: 'faster'|'too-little'|'not-faster'|'unresolved', budgetMilliseconds?: number, cullable?: boolean}) => void} listener
     * @returns {() => void} Unsubscribe.
     */
    onFullDetailFrameCost(listener) {
      const exactListener = assertExactFunction(listener, 'Full-detail frame cost listener');
      return fullDetailFrameCostListeners.add(exactListener);
    },
    /**
     * Hear every call that sets level of detail or frustum culling
     * (`setAdaptiveLOD`, `setFrustumCulling`), whoever made it, with the
     * opening it was made in: the number `onFullDetailFrameCost` reports
     * carry. The render controls tell their own calls from a caller's (a
     * benchmark configuration, a notebook, a test), whose setting is that
     * opening's choice.
     *
     * @param {(change: {opening: number}) => void} listener
     * @returns {() => void} Unsubscribe.
     */
    onPerformanceSettingsChanged(listener) {
      const exactListener = assertExactFunction(listener, 'Performance settings listener');
      return performanceSettingsListeners.add(exactListener);
    },
    setConnectivityLineWidth(width) {
      const next = assertFiniteNumberInRange(
        width,
        0.1,
        10,
        'Connectivity line width'
      );
      changeConnectivityEdges(() => {
        if (next === connectivityLineWidth) return false;
        connectivityLineWidth = next;
        return true;
      });
    },
    getConnectivityLineWidth() { return connectivityLineWidth; },
    setConnectivityAlpha(alpha) {
      const next = assertFiniteNumberInRange(
        alpha,
        0.01,
        1,
        'Connectivity opacity'
      );
      changeConnectivityEdges(() => {
        if (next === connectivityAlpha) return false;
        connectivityAlpha = next;
        return true;
      });
    },
    getConnectivityAlpha() { return connectivityAlpha; },
    setConnectivityColor(r, g, b) {
      const red = assertIntegerInRange(r, 0, 255, 'Connectivity red channel');
      const green = assertIntegerInRange(g, 0, 255, 'Connectivity green channel');
      const blue = assertIntegerInRange(b, 0, 255, 'Connectivity blue channel');
      changeConnectivityEdges(() => {
        if (red === connectivityColorBytes[0] && green === connectivityColorBytes[1] && blue === connectivityColorBytes[2]) return false;
        connectivityColorBytes[0] = red;
        connectivityColorBytes[1] = green;
        connectivityColorBytes[2] = blue;
        return true;
      });
    },
    // Returns byte values (0-255)
    getConnectivityColor() { return [connectivityColorBytes[0], connectivityColorBytes[1], connectivityColorBytes[2]]; },
    hasConnectivityData() { return edgeLayer.hasGraph(); },
    getEdgeCount() { return edgeLayer.getEdgeCount(); },

    // ========================================================================
    // CONNECTIVITY EDGES (connectivity-edge-layer.js)
    // ========================================================================

    /**
     * Publish one connectivity graph and show it in the live pane. Endpoints
     * and Float32 relative strengths are kept as loaded (no copy, no
     * shuffle). Nothing is shown until the edge target is set
     * (`setEdgeVisibleTarget`).
     * @param {import('../data/connectivity-edges.js').ConnectivityEdges} edgeData
     */
    setupEdgesV2(edgeData) {
      if (
        edgeData === null ||
        typeof edgeData !== 'object' ||
        edgeData.nCells !== pointCount
      ) {
        throw new ContractError('connectivity-edges-cells',
          'Connectivity edges must cover exactly the published cells.'
        );
      }
      changeConnectivityEdges(() => {
        edgeLayer.setGraph(edgeData);
        edgeLayer.addView(LIVE_VIEW_ID);
        useInstancedEdges = true;
      });
      return true;
    },

    /**
     * Publish the live pane's edge visibility from its transparency and LOD
     * admission (no combined per-cell mask is built).
     */
    updateEdgeVisibilityV2FromLod(transparency, lodMembership) {
      if (!edgeLayer.hasView(LIVE_VIEW_ID)) return false;
      return edgeLayer.publishVisibility(
        LIVE_VIEW_ID,
        createLodFilteredVisibilityOwner(transparency, lodMembership)
      );
    },

    /** Publish one kept pane's edge visibility. */
    updateEdgeVisibilityV2ForViewFromLod(viewId, transparency, lodMembership) {
      const vid = assertViewId(viewId);
      if (!edgeLayer.hasView(vid)) return false;
      return edgeLayer.publishVisibility(
        vid,
        createLodFilteredVisibilityOwner(transparency, lodMembership)
      );
    },

    /**
     * Re-select a pane's shown edges if its visibility or the target moved,
     * and start counting its visible edges. Returns its statistics
     * (`visibleCount` is null until the count lands; see
     * `onConnectivityVisibleCount`). Drawn edges selected again say so (an
     * `overlay` change), as every change to them does.
     */
    refreshEdgeSelectionForView(viewId) {
      const vid = assertViewId(viewId);
      const before = edgeLayer.getStats(vid)?.selectionGeneration;
      const stats = edgeLayer.refresh(vid);
      if (stats !== null && stats.selectionGeneration !== before && showConnectivity && useInstancedEdges) {
        publishPresentedViewStateChange('overlay', vid);
      }
      return stats;
    },

    /** Show the first `target` visible edges in every pane. */
    setEdgeVisibleTarget(target) {
      changeConnectivityEdges(() => edgeLayer.setVisibleTarget(target));
    },

    getEdgeSelectionStatsForView(viewId) {
      return edgeLayer.getStats(assertViewId(viewId));
    },

    /**
     * Subscribe to visible-edge counts as they land, pane by pane.
     * @param {(viewId: string, stats: object) => void} listener
     * @returns {() => void} Unsubscribe.
     */
    onConnectivityVisibleCount(listener) {
      if (typeof listener !== 'function') {
        throw new ContractError('connectivity-count-listener', 'Connectivity count listener must be a function.');
      }
      return edgeVisibleCountListeners.add(listener);
    },

    clearEdgesV2() {
      const drawn = showConnectivity && useInstancedEdges && edgeLayer.hasGraph();
      // The panes that drew them say so before the graph, and its panes, go.
      if (drawn) changeConnectivityEdges(() => {});
      edgeLayer.clear();
      useInstancedEdges = false;
      // Edges that were on screen are gone from it (see SELF_INVALIDATING_VIEWER_METHODS).
      if (drawn) invalidateFrame();
    },

    /** Show the published graph in one more pane (a kept view). */
    setupEdgesV2ForView(viewId) {
      const vid = assertViewId(viewId);
      if (!edgeLayer.hasGraph() || !useInstancedEdges) return false;
      return edgeLayer.addView(vid);
    },

    /** GPU and CPU bytes the connectivity layer holds, by pane. */
    getConnectivityMemoryStats() {
      return edgeLayer.describeMemory();
    },

    /** The camera a view's default framing puts it at, in the mode it is navigated in. */
    getDefaultCameraState(viewId) {
      const exactViewId = assertKnownViewId(viewId);
      return defaultCameraStateOf(exactViewId, getViewNavigationMode(exactViewId));
    },

    resetCamera() {
      velocityTheta = velocityPhi = velocityPanX = velocityPanY = velocityPanZ = 0;
      // One pose for both modes: free-fly sits where the orbit camera sits,
      // looking at the same target, so R frames the data in either mode.
      const pose = defaultCameraPoseOf(focusedViewId);
      radius = targetRadius = pose.orbit.radius;
      theta = pose.orbit.theta;
      phi = pose.orbit.phi;
      vec3.set(target, ...pose.orbit.target);
      vec3.set(freeflyPosition, ...pose.freefly.position);
      vec3.set(freeflyVelocity, 0, 0, 0);
      freeflyYaw = pose.freefly.yaw;
      freeflyPitch = pose.freefly.pitch;
      const resetWasPointerLocked = document.pointerLockElement === canvas;
      clearPointerLockIntent(null);
      projectileSystem.reset();
      if (
        resetWasPointerLocked &&
        typeof document.exitPointerLock === 'function'
      ) {
        document.exitPointerLock();
      }
    },

    getCameraState() {
      return getCurrentCameraStateInternal();
    },

    setCameraState(camState) {
      const exactState = assertCameraState(camState);
      const exactMode = exactState.navigationMode;
      const previousMode = navigationMode;

      // Stop any inertia so the camera holds the exact position we set
      velocityTheta = velocityPhi = velocityPanX = velocityPanY = velocityPanZ = 0;
      vec3.set(freeflyVelocity, 0, 0, 0);

      // Set navigation mode directly without triggering sync functions —
      // the caller (interpolation engine / goto) already provides fully-synced
      // orbit + freefly data so no re-sync is needed.
      applyNavigationModeDirectly(exactMode);

      // Apply both representations unconditionally so all internal variables
      // stay in sync regardless of which mode is active.
      radius = exactState.orbit.radius;
      targetRadius = exactState.orbit.targetRadius;
      theta = exactState.orbit.theta;
      phi = exactState.orbit.phi;
      vec3.set(
        target,
        exactState.orbit.target[0],
        exactState.orbit.target[1],
        exactState.orbit.target[2]
      );
      vec3.set(
        freeflyPosition,
        exactState.freefly.position[0],
        exactState.freefly.position[1],
        exactState.freefly.position[2]
      );
      freeflyYaw = exactState.freefly.yaw;
      freeflyPitch = exactState.freefly.pitch;
      if (navigationMode !== previousMode) {
        navigationModeChangeHandler?.(focusedViewId, navigationMode);
      }
      // Cinematic playback calls setCameraState() at frame cadence. The
      // allocation-free scalar tracker publishes one camera-changing event
      // for the whole burst and one camera-settled event after it, rather than
      // allocating and dispatching an event for every interpolated frame.
    },

    /**
     * Stop the camera where the last frame shows it: the glide a drag or a
     * key leaves, and a zoom still easing toward its target. A key held, or
     * a drag in progress, moves it again on the next frame.
     */
    stopInertia() {
      velocityTheta = velocityPhi = velocityPanX = velocityPanY = velocityPanZ = 0;
      vec3.set(freeflyVelocity, 0, 0, 0);
      targetRadius = radius;
    },

    /**
     * Link cameras: views that show the same representation share one camera
     * and navigation mode; views of different representations always keep
     * their own. Linking gives every such group one camera (see
     * `unifyLinkedCameras`); unlinking leaves every view with what it shows.
     */
    setCamerasLocked(locked) {
      if (typeof locked !== 'boolean') {
        throw new ContractError('camera-lock-flag', 'Camera lock state must be an exact boolean.');
      }
      if (locked === camerasLocked) return;
      persistFocusedCamera();
      camerasLocked = locked;
      unifyLinkedCameras();
      refreshCameraFollowers();
      publishPresentedViewStateChange(
        'camera-lock',
        focusedViewId
      );
    },

    /**
     * The views whose cameras are linked: one array of view ids per group of
     * two or more views that show the same representation, while cameras are
     * linked; empty otherwise.
     * @returns {string[][]}
     */
    getCameraLinkGroups() {
      if (!camerasLocked) return [];
      const groups = new Map();
      for (const viewId of [LIVE_VIEW_ID, ...snapshotViews.map(snapshot => snapshot.id)]) {
        if (viewId === LIVE_VIEW_ID && liveViewHidden) continue;
        const layoutKey = viewLayoutKeys.get(viewId) ?? null;
        if (layoutKey === null) continue;
        if (!groups.has(layoutKey)) groups.set(layoutKey, []);
        groups.get(layoutKey).push(viewId);
      }
      return [...groups.values()].filter(group => group.length > 1);
    },

    getCamerasLocked() { return camerasLocked; },

    /**
     * Set what each pane's title chip says before the view's field, or clear
     * it with null: the view controls publish "2 • PCA 2D" for every view
     * while several are open.
     * @param {Map<string, string|null>|Object<string, string|null>} prefixes
     */
    setViewTitlePrefixes(prefixes) {
      viewTitlePrefixes.clear();
      for (const [viewId, prefix] of prefixes instanceof Map ? prefixes : Object.entries(prefixes)) {
        if (prefix === null) continue;
        if (typeof prefix !== 'string' || prefix.length === 0) {
          throw new ContractError('view-title-prefix', 'A view title prefix must be a non-empty string or null.');
        }
        viewTitlePrefixes.set(String(viewId), prefix);
      }
      publishPresentedViewStateChange('titles', focusedViewId);
    },

    /**
     * Drop the GPU geometry kept for one representation's positions (their
     * CPU copy was evicted), or for every representation no view shows.
     */
    releaseRepresentationGeometry(positions) {
      return hpRenderer.releaseRetainedGeometryFor(positions);
    },
    releaseRetainedGeometry() {
      return hpRenderer.evictRetainedGeometry(Infinity);
    },
    /** Bytes of GPU geometry kept for representations no view shows. */
    getRetainedGeometryBytes() {
      return hpRenderer.getRetainedGeometryBytes();
    },
    getFocusedViewId() { return focusedViewId; },

    getViewCameraState(viewId) {
      return cloneCameraState(
        getViewCameraState(viewId),
        `Camera state for view "${String(viewId)}"`
      );
    },
    setViewCameraState(viewId, camState) {
      const exactViewId = assertKnownViewId(viewId);
      const exactState = assertCameraState(camState, 'View camera state');
      const exactMode = exactState.navigationMode;
      settleViewNavigationOwnership(exactViewId, exactMode);
      const ownedState =
        setViewCameraState(exactViewId, exactState);
      if (cameraFollowers.has(exactViewId)) {
        const previousMode = navigationMode;
        // This explicit external/session publication supersedes active
        // interaction inertia. Internal focus/mouse persistence continues to
        // use the store-only helper above and never cancels a release glide.
        velocityTheta = velocityPhi =
          velocityPanX = velocityPanY = velocityPanZ = 0;
        vec3.set(freeflyVelocity, 0, 0, 0);
        applyCameraStateTemporarily(ownedState);
        if (navigationMode !== previousMode) {
          navigationModeChangeHandler?.(
            exactViewId,
            navigationMode
          );
        }
      }
      publishPresentedViewStateChange(
        'camera',
        exactViewId
      );
    },

    // Per-view navigation mode: each view's own, shared only by views linked
    // to one camera.
    getViewNavigationMode(viewId) { return getViewNavigationMode(viewId); },
    setViewNavigationMode(viewId, mode) {
      const exactViewId = assertKnownViewId(viewId);
      const exactMode = assertNavigationMode(mode);
      const previousMode = navigationMode;
      settleViewNavigationOwnership(exactViewId, exactMode);
      applyViewNavigationMode(exactViewId, exactMode);
      if (navigationMode !== previousMode) {
        navigationModeChangeHandler?.(exactViewId, navigationMode);
      }
      publishPresentedViewStateChange(
        'navigation',
        exactViewId
      );
    },

    setViewFocusHandler(fn) {
      viewFocusHandler = assertExactFunction(fn, 'View focus handler');
    },
    setNavigationModeChangeHandler(fn) {
      navigationModeChangeHandler = assertExactFunction(
        fn,
        'Navigation mode change handler'
      );
    },
    setLiveViewLabel(label) {
      const nextLabel = assertNonEmptyTrimmedString(label, 'Live view label');
      // The label is drawn as the pane's title chip; an unchanged one changes
      // nothing on screen (see SELF_INVALIDATING_VIEWER_METHODS).
      if (nextLabel === liveViewLabel) return;
      liveViewLabel = nextLabel;
      invalidateFrame();
    },
    getLiveViewLabel() { return liveViewLabel; },

    /**
     * Name a view (`view.rename`): one trimmed line of text, or null for no
     * name. A kept view's name goes with it when it is removed. Nothing
     * drawn changes (the pane chip's text is the app's, through
     * `setViewTitlePrefixes`); readers of the names hear `names`.
     * @param {string} viewId
     * @param {string|null} name
     */
    setViewName(viewId, name) {
      const exactId = assertKnownViewId(viewId);
      const nextName = name === null ? null : assertNonEmptyTrimmedString(name, 'View name');
      if (nextName !== null && /[\r\n]/.test(nextName)) {
        throw new ContractError('view-label', 'A view name must be one line.');
      }
      const current = exactId === LIVE_VIEW_ID ? liveViewName : snapshotViewsById.get(exactId).name;
      if (current === nextName) return;
      if (exactId === LIVE_VIEW_ID) liveViewName = nextName;
      else snapshotViewsById.get(exactId).name = nextName;
      publishPresentedViewStateChange('names', exactId);
    },
    /** The name a view was given, or null. */
    getViewName(viewId) {
      const exactId = assertKnownViewId(viewId);
      return exactId === LIVE_VIEW_ID ? liveViewName : snapshotViewsById.get(exactId).name;
    },

    // Snapshot API - stores view configs for multiview
    createSnapshotView(config) {
      if (renderMode === 'smoke') {
        throw Object.assign(new RangeError(
          'Snapshot creation is unavailable in smoke render mode.'
        ), { code: 'snapshot-with-smoke' });
      }
      if (
        config === null ||
        typeof config !== 'object' ||
        Array.isArray(config) ||
        Object.getPrototypeOf(config) !== Object.prototype
      ) {
        throw new ContractError('snapshot-configuration', 'Snapshot configuration must be one exact plain object.');
      }
      const sourceViewId = assertKnownViewId(config.sourceViewId);
      const sourceRecord = getExactViewPositionRecord(sourceViewId);
      const sourcePositions = sourceRecord.positions;
      const exactConfig = assertSnapshotConfig(
        config,
        sourcePositions.length / sourceRecord.dimension
      );
      if (exactConfig.dimensionLevel !== sourceRecord.dimension) {
        throw Object.assign(new RangeError(
          `Snapshot dimensionLevel ${exactConfig.dimensionLevel} does not match the ${sourceRecord.dimension}D positions of source view "${sourceViewId}".`
        ), { code: 'snapshot-dimension-differs' });
      }
      const inheritedMode = exactConfig.cameraState.navigationMode;
      const initialDimLevel = exactConfig.dimensionLevel;
      const id = `snap_${nextSnapshotId}`;

      const snapshot = {
        id,
        label: exactConfig.label,
        // A kept view has no name until it is given one (`setViewName`).
        name: null,
        fieldKey: exactConfig.fieldKey,
        fieldKind: exactConfig.fieldKind,
        colors: exactConfig.colors,
        transparency: exactConfig.transparency,
        centroidPositions: exactConfig.centroidPositions,
        centroidColors: exactConfig.centroidColors,
        meta: exactConfig.meta,
        cameraState: exactConfig.cameraState,
        dimensionLevel: initialDimLevel
      };

      let snapshotBufferAttempted = false;
      let centroidBufferAttempted = false;
      let edgeViewAttempted = false;
      let snapshotPositions = null;
      try {
        // Stage every fallible renderer resource before publishing inventory or
        // consuming the next stable snapshot identity.
        snapshotBufferAttempted = true;
        hpRenderer.createSnapshotBuffer(
          id,
          snapshot.colors,
          snapshot.transparency,
          sourcePositions,
          initialDimLevel,
          sourceViewId
        );
        snapshotPositions = hpRenderer.getSnapshotPositions(id);

        if (snapshot.centroidPositions !== null) {
          centroidBufferAttempted = true;
          centroidPoints.publishView(
            id,
            snapshot.centroidPositions,
            snapshot.centroidColors
          );
        }

        if (useInstancedEdges && edgeLayer.hasGraph()) {
          edgeViewAttempted = true;
          edgeLayer.addView(id);
          edgeLayer.publishVisibility(
            id,
            createLodFilteredVisibilityOwner(snapshot.transparency, null)
          );
          edgeLayer.refresh(id);
        }

        updateCachedViewMatrix(id, exactConfig.cameraState);
      } catch (error) {
        const rollbackFailures = [];
        const rollback = operation => {
          try {
            operation();
          } catch (rollbackError) {
            rollbackFailures.push(rollbackError);
          }
        };
        if (snapshotBufferAttempted) {
          rollback(() => hpRenderer.deleteSnapshotBuffer(id));
          rollback(() => hpRenderer.clearViewState(id));
        }
        if (centroidBufferAttempted) {
          rollback(() => centroidPoints.deleteView(id));
        }
        if (edgeViewAttempted) {
          rollback(() => edgeLayer.deleteView(id));
        }
        cachedViewMatrices.delete(id);
        if (rollbackFailures.length > 0) {
          throw new AggregateError(
            [error, ...rollbackFailures],
            `Snapshot "${id}" creation failed and renderer rollback was incomplete.`
          );
        }
        throw error;
      }

      snapshotViews.push(snapshot);
      snapshotViewsById.set(id, snapshot);
      certifiedCameraStateOwners.add(snapshot.cameraState);
      viewDimensionLevels.set(id, initialDimLevel);
      // A kept view shows the centroids and the names its source shows.
      setViewFlags(id, getViewFlags(sourceViewId));
      publishViewPositions(id, snapshotPositions, initialDimLevel);
      bindViewLayout(id, viewLayoutKeys.get(sourceViewId) ?? null);
      // A kept view navigates as its source does, in every dimension.
      navigationModeOwnership.copyView(sourceViewId, id);
      settleViewNavigationOwnership(id, inheritedMode);
      refreshCameraFollowers();
      publishViewDataGeneration(id);
      nextSnapshotId += 1;
      return { id, label: snapshot.label };
    },

    updateSnapshotAttributes(id, attrs) {
      const exactId = assertKnownViewId(id);
      if (exactId === LIVE_VIEW_ID) {
        throw Object.assign(new RangeError('Live-view attributes are not snapshot attributes.'), { code: 'snapshot-of-live-view' });
      }
      if (
        attrs === null ||
        typeof attrs !== 'object' ||
        Array.isArray(attrs) ||
        Object.getPrototypeOf(attrs) !== Object.prototype
      ) {
        throw new ContractError('snapshot-attributes', 'Snapshot attributes must be one exact plain object.');
      }
      const allowedKeys = new Set([
        'centroidColors',
        'centroidPositions',
        'colors',
        'fieldKey',
        'fieldKind',
        'label',
        'meta',
        'transparency'
      ]);
      const keys = Object.keys(attrs);
      if (
        keys.length === 0 ||
        keys.some((key) => !allowedKeys.has(key))
      ) {
        throw new ContractError('snapshot-attribute-unknown',
          'Snapshot attributes must contain only current published snapshot fields.'
        );
      }
      const snap = snapshotViewsById.get(exactId);
      const pointCountForSnapshot =
        getExactViewPositions(exactId).length /
        getExactViewPositionDimension(exactId);
      // Colors are kept by reference and never written once given, so the
      // array the view holds has nothing new to send.
      const colorsChanged = Object.hasOwn(attrs, 'colors') && attrs.colors !== snap.colors;
      const transparencyChanged = Object.hasOwn(attrs, 'transparency');
      const centroidPositionsChanged = Object.hasOwn(
        attrs,
        'centroidPositions'
      );
      const centroidColorsChanged = Object.hasOwn(attrs, 'centroidColors');
      if (
        (colorsChanged || transparencyChanged) &&
        (centroidPositionsChanged || centroidColorsChanged)
      ) {
        throw new ContractError('snapshot-buffers-together',
          'Snapshot point buffers and centroid buffers must be published in separate exact updates.'
        );
      }
      if (centroidPositionsChanged !== centroidColorsChanged) {
        throw new ContractError('snapshot-centroids-separate',
          'Snapshot centroid positions and colors must be updated together.'
        );
      }
      const fieldKeyChanged = Object.hasOwn(attrs, 'fieldKey');
      const fieldKindChanged = Object.hasOwn(attrs, 'fieldKind');
      if (fieldKeyChanged !== fieldKindChanged) {
        throw new ContractError('snapshot-field-separate',
          'Snapshot fieldKey and fieldKind must be updated together.'
        );
      }

      // Colors are adopted by reference, as at creation (see
      // assertSnapshotConfig). Transparency is published from the caller's
      // array and copied into the view's own owner (made at creation) only
      // once the publication succeeded, so a failed one leaves the accepted
      // generation intact without a new array per update. The renderer keeps
      // the accepted transparency by reference (it holds no copy of the
      // view's R8 image), so it is handed the view's owner back at once: the
      // caller's array is application state, rewritten in place.
      const nextColors = colorsChanged
        ? assertExactUint8Array(
            attrs.colors,
            pointCountForSnapshot * 4,
            'Snapshot colors'
          )
        : snap.colors;
      const nextTransparency = transparencyChanged
        ? assertTransparencyArray(
            attrs.transparency,
            pointCountForSnapshot,
            'Snapshot transparency'
          )
        : snap.transparency;
      let nextCentroidPositions = snap.centroidPositions;
      let nextCentroidColors = snap.centroidColors;
      if (centroidPositionsChanged) {
        if (
          !(attrs.centroidPositions instanceof Float32Array) ||
          attrs.centroidPositions.length % 3 !== 0
        ) {
          throw new ContractError('snapshot-centroid-positions',
            'Snapshot centroid positions must contain complete Float32 XYZ triples.'
          );
        }
        const nextCentroidCount = attrs.centroidPositions.length / 3;
        nextCentroidPositions = new Float32Array(assertFiniteFloat32Array(
          attrs.centroidPositions,
          nextCentroidCount * 3,
          'Snapshot centroid positions'
        ));
        nextCentroidColors = new Uint8Array(assertExactUint8Array(
          attrs.centroidColors,
          nextCentroidCount * 4,
          'Snapshot centroid colors'
        ));
      }
      if (fieldKeyChanged) {
        assertSnapshotFieldDescriptor(attrs.fieldKey, attrs.fieldKind);
      }
      const nextLabel = Object.hasOwn(attrs, 'label')
        ? assertNonEmptyTrimmedString(attrs.label, 'Snapshot label')
        : snap.label;
      const nextMeta = Object.hasOwn(attrs, 'meta')
        ? cloneSnapshotMeta(attrs.meta)
        : snap.meta;

      // A point or centroid buffer write changes the frame, and so can a
      // failed one whose restoration is incomplete, so either invalidates
      // before any GPU work. Of the descriptive attributes only the label is
      // drawn (the pane's title chip); the field descriptor and the filter
      // metadata are read back through getSnapshotViews(), never by a frame.
      // A label push that repeats the current label leaves the frame alone
      // (see SELF_INVALIDATING_VIEWER_METHODS).
      if (colorsChanged || transparencyChanged || centroidPositionsChanged) {
        invalidateFrame();
      }
      const labelChanged = nextLabel !== snap.label;

      if (transparencyChanged) {
        highlightTools.retireSpatialInteractions(exactId);
      }
      // Whether any alpha byte moved: an alpha-only publication reports it
      // (the bytes it compared), so an unmoved one skips the highlight, edge
      // and overlay work that follows visibility.
      let visibilityMoved = transparencyChanged;
      if (colorsChanged || transparencyChanged) {
        const publishSnapshotPointAttributes = (colors, transparency) => {
          if (colorsChanged && transparencyChanged) {
            hpRenderer.updateSnapshotBuffer(
              exactId,
              colors,
              transparency,
              getExactViewPositions(exactId),
              getPublishedDimensionLevel(exactId)
            );
            return true;
          }
          if (colorsChanged) {
            hpRenderer.updateSnapshotColors(exactId, colors);
            return false;
          }
          return hpRenderer.updateSnapshotAlphas(exactId, transparency);
        };
        let rendererPublished = false;
        try {
          const moved = publishSnapshotPointAttributes(nextColors, nextTransparency);
          rendererPublished = true;
          visibilityMoved = transparencyChanged && moved;
          if (visibilityMoved) {
            highlightTools.handleTransparencyChange(exactId);
          }
        } catch (publicationError) {
          if (rendererPublished) {
            const restorationFailures = [];
            try {
              publishSnapshotPointAttributes(
                snap.colors,
                snap.transparency
              );
            } catch (restorationError) {
              restorationFailures.push(restorationError);
            }
            if (restorationFailures.length > 0) {
              throw new AggregateError(
                [publicationError, ...restorationFailures],
                `Snapshot "${exactId}" point publication failed with incomplete restoration.`
              );
            }
          }
          throw publicationError;
        }
      }

      if (centroidPositionsChanged) {
        centroidPoints.publishView(
          exactId,
          nextCentroidPositions,
          nextCentroidColors
        );
      }

      snap.colors = nextColors;
      if (transparencyChanged) {
        snap.transparency.set(nextTransparency);
        hpRenderer._adoptSnapshotAlphasOwner(exactId, snap.transparency);
      }
      if (visibilityMoved && edgeLayer.hasView(exactId)) {
        edgeLayer.publishVisibility(
          exactId,
          createLodFilteredVisibilityOwner(
            snap.transparency,
            hpRenderer.getCurrentLodMembership(
              exactId,
              getPublishedDimensionLevel(exactId)
            )
          )
        );
        edgeLayer.refresh(exactId);
      }
      snap.centroidPositions = nextCentroidPositions;
      snap.centroidColors = nextCentroidColors;
      snap.label = nextLabel;
      snap.meta = nextMeta;
      if (fieldKeyChanged) {
        snap.fieldKey = attrs.fieldKey;
        snap.fieldKind = attrs.fieldKind;
      }
      if (centroidPositionsChanged) {
        snap.centroidCount = nextCentroidPositions.length / 3;
      }

      if (colorsChanged || transparencyChanged) {
        publishViewDataGeneration(exactId);
      }
      if (
        visibilityMoved &&
        vectorFieldOverlay !== null &&
        vectorFieldOverlay.enabled
      ) {
        vectorFieldOverlay.markVisibilityDirty(exactId);
      }
      if (labelChanged) invalidateFrame();
      return true;
    },

    removeSnapshotView(id) {
      const exactId = assertViewId(id);
      const idx = snapshotViews.findIndex(s => s.id === exactId);
      if (idx < 0) {
        // A prior detach may still own hostile cleanup failures. Repeating the
        // exact removal is the explicit convergence path for those journals.
        const retryFailures = [];
        const retry = operation => {
          try {
            operation();
          } catch (error) {
            retryFailures.push(error);
          }
        };
        retry(() => hpRenderer?.deleteSnapshotBuffer?.(exactId));
        retry(() => hpRenderer?.clearViewState?.(exactId));
        retry(() => highlightTools?.clearViewState?.(exactId));
        retry(() => centroidPoints.deleteView(exactId));
        retry(() => edgeLayer.deleteView(exactId));
        retry(() => orbitAnchorRenderer?.deleteViewState?.(exactId));
        retry(() => vectorFieldOverlay?.disposeView?.(exactId));
        retry(() => forgetPagaPlan(exactId));
        if (centroidLabels.hasView(exactId)) {
          retry(() => centroidLabels.remove(exactId));
        }
        if (retryFailures.length > 0) {
          pendingSnapshotCleanupIds.add(exactId);
          throw new AggregateError(
            retryFailures,
            `Snapshot "${exactId}" retirement remains pending.`
          );
        }
        pendingSnapshotCleanupIds.delete(exactId);
        return;
      }
      if (idx >= 0) {
        // Detach logical inventory first. Renderer retirement is also
        // detach-first, so a cleanup error must not leave the viewer claiming
        // that a no-longer-renderable snapshot still exists.
        snapshotViews.splice(idx, 1);
        snapshotViewsById.delete(exactId);
        inkColorings.delete(exactId);
        pendingSnapshotCleanupIds.add(exactId);
        const cleanupFailures = [];
        const cleanup = operation => {
          try {
            operation();
          } catch (error) {
            cleanupFailures.push(error);
          }
        };
        if (hpRenderer) {
          cleanup(() => hpRenderer.deleteSnapshotBuffer(exactId));
          cleanup(() => hpRenderer.clearViewState(exactId));
        }
        cleanup(() => highlightTools.clearViewState(exactId));
        cleanup(() => centroidPoints.deleteView(exactId));
        cleanup(() => edgeLayer.deleteView(exactId));
        cleanup(() => orbitAnchorRenderer.deleteViewState(exactId));
        cachedViewMatrices.delete(exactId);
        renderParamsByView.delete(exactId);
        studioPaneStates.delete(exactId);
        backdropLooks.forgetView(exactId);
        overlayCtxOptionsByView.delete(exactId);
        viewDimensionLevels.delete(exactId);
        viewLayoutKeys.delete(exactId);
        viewPositionsCache.delete(exactId);
        viewDataGenerations.delete(exactId);
        publishedLodCertificates.delete(exactId);
        cleanup(() => vectorFieldOverlay?.disposeView?.(exactId));
        cleanup(() => forgetPagaPlan(exactId));
        cleanup(() => navigationModeOwnership.deleteView(exactId));
        const key = exactId;
        if (key !== LIVE_VIEW_ID) {
          cleanup(() => centroidLabels.remove(key));
          viewCentroidFlags.delete(key);
        }
        if (focusedViewId === exactId) {
          cleanup(() => transferViewFocus(LIVE_VIEW_ID, { saveOutgoing: false }));
        }
        cleanup(() => refreshCameraFollowers());
        if (snapshotViews.length === 0 && liveViewHidden) {
          liveViewHidden = false;
        }
        cleanup(() => centroidLabels.updateLayerVisibility());
        if (cleanupFailures.length > 0) {
          throw new AggregateError(
            cleanupFailures,
            `Snapshot "${exactId}" was removed with ${cleanupFailures.length} cleanup error(s).`
          );
        }
        pendingSnapshotCleanupIds.delete(exactId);
      }
    },

    clearSnapshotViews() {
      const removedSnapshots = snapshotViews.splice(
        0,
        snapshotViews.length
      );
      snapshotViewsById.clear();
      for (const snapshot of removedSnapshots) {
        inkColorings.delete(snapshot.id);
        pendingSnapshotCleanupIds.add(snapshot.id);
      }
      const cleanupIds = Array.from(pendingSnapshotCleanupIds);
      liveViewHidden = false;
      const cleanupFailures = [];
      const cleanup = operation => {
        try {
          operation();
        } catch (error) {
          cleanupFailures.push(error);
        }
      };
      if (focusedViewId !== LIVE_VIEW_ID) {
        // The focused snapshot's camera dies with it; the live pane gets its
        // own camera back rather than inheriting the removed pane's globals.
        cleanup(() => transferViewFocus(LIVE_VIEW_ID, { saveOutgoing: false }));
      }
      focusedViewId = LIVE_VIEW_ID;
      cameraFollowers = new Set([LIVE_VIEW_ID]);

      if (hpRenderer) {
        cleanup(() => hpRenderer.deleteAllSnapshotBuffers());
        for (const viewId of cleanupIds) {
          cleanup(() => hpRenderer.clearViewState(viewId));
          cleanup(() => orbitAnchorRenderer.deleteViewState(viewId));
        }
      }
      for (const id of centroidPoints.getViewIds()) {
        if (String(id) !== LIVE_VIEW_ID) {
          cleanup(() => centroidPoints.deleteView(id));
        }
      }
      for (const id of edgeLayer.getViewIds()) {
        if (id !== LIVE_VIEW_ID) {
          cleanup(() => edgeLayer.deleteView(id));
        }
      }
      cleanup(() => {
        const failures = centroidPoints.drainRetirements();
        if (failures.length > 0) {
          throw new AggregateError(
            failures,
            'Pending centroid snapshot retirement remains incomplete.'
          );
        }
      });
      for (const viewId of cleanupIds) {
        cleanup(() => highlightTools.clearViewState(viewId));
        cachedViewMatrices.delete(viewId);
        renderParamsByView.delete(viewId);
        studioPaneStates.delete(viewId);
        backdropLooks.forgetView(viewId);
        overlayCtxOptionsByView.delete(viewId);
        viewDimensionLevels.delete(viewId);
        viewLayoutKeys.delete(viewId);
        viewPositionsCache.delete(viewId);
        viewDataGenerations.delete(viewId);
        publishedLodCertificates.delete(viewId);
        cleanup(() => vectorFieldOverlay?.disposeView?.(viewId));
        cleanup(() => forgetPagaPlan(viewId));
        cleanup(() => navigationModeOwnership.deleteView(viewId));
      }
      for (const key of centroidLabels.getViewIds()) {
        if (String(key) !== LIVE_VIEW_ID) {
          cleanup(() => centroidLabels.remove(key));
        }
      }
      for (const key of Array.from(viewCentroidFlags.keys())) {
        if (String(key) !== LIVE_VIEW_ID) {
          viewCentroidFlags.delete(key);
        }
      }
      cleanup(() => centroidLabels.updateLayerVisibility());
      if (colorsArray) cleanup(() => hpRenderer.updateColors(colorsArray));
      if (transparencyArray) {
        cleanup(() => hpRenderer.updateAlphas(transparencyArray));
      }
      if (cleanupFailures.length > 0) {
        throw new AggregateError(
          cleanupFailures,
          `All snapshots were cleared with ${cleanupFailures.length} cleanup error(s).`
        );
      }
      pendingSnapshotCleanupIds.clear();
    },

    getSnapshotViews() {
      return snapshotViews.map(s => ({
        id: s.id,
        label: s.label,
        fieldKey: s.fieldKey,
        fieldKind: s.fieldKind,
        meta: cloneSnapshotMeta(s.meta)
      }));
    },

    hasSnapshots() { return snapshotViews.length > 0; },

    setViewLayout(mode, activeId) {
      if (mode !== 'single' && mode !== 'grid') {
        throw new ContractError('view-layout-mode', 'View layout mode must be exactly "single" or "grid".');
      }
      const exactActiveId = assertKnownViewId(activeId);
      const changesLayout = mode !== viewLayoutMode;
      const changesFocus = exactActiveId !== focusedViewId;

      viewLayoutMode = mode;
      if (changesFocus) {
        transferViewFocus(exactActiveId, { saveOutgoing: true });
      }
      if (viewLayoutMode === 'single') {
        for (const key of centroidLabels.getViewIds()) {
          if (key !== focusedViewId) {
            centroidLabels.hide(key);
          }
        }
      }
      centroidLabels.updateLayerVisibility();
      if (changesLayout || changesFocus) {
        // The labels are page elements: the same layout and focus draw
        // nothing new (see SELF_INVALIDATING_VIEWER_METHODS).
        invalidateFrame();
        publishPresentedViewStateChange(
          'layout',
          focusedViewId
        );
      }
    },

    getViewLayout() { return { mode: viewLayoutMode, activeId: focusedViewId, liveViewHidden }; },

    /**
     * The presented layout: where every presented view sits on the canvas.
     *
     * One frozen object, stable until the canvas size, device pixel ratio,
     * sidebar occlusion (setViewportLeftOcclusionRatio), layout mode, focus
     * (single layout), or view inventory changes. `presentedArea` is the part
     * of the canvas the sidebar leaves uncovered; each of `panes` (in render
     * order) carries its WebGL viewport (`viewport*`, framebuffer pixels,
     * bottom-left origin), its render rectangle (`css*`) and presented
     * rectangle (`visibleCss*`) in canvas-local CSS pixels (top-left
     * origin), and the horizontal NDC of its principal point
     * (`projectionCenterNdcX`). Grid cells all have the same size and lie
     * inside the presented area; a single view renders the whole canvas with
     * its principal point at the presented area's center. Null while the
     * canvas has no area.
     *
     * @returns {Object|null}
     */
    getPresentedLayout() {
      return getPresentedLayout();
    },

    /**
     * The presented layout the views come to: the presented one itself, but
     * while a hidden sidebar slides away, when the panes still keep the
     * room beside it. For what outlives the slide: how many views stand
     * side by side, a camera framed for a pane.
     *
     * @returns {Object|null}
     */
    getRestingLayout() {
      const layout = getPresentedLayout();
      if (layout === null || restingLeftOcclusionRatio === viewportLeftOcclusionRatio) return layout;
      return resolvePresentedLayout({
        canvasHeight: presentedLayoutKey.height,
        canvasWidth: presentedLayoutKey.width,
        cssHeight: presentedLayoutKey.cssHeight,
        cssWidth: presentedLayoutKey.cssWidth,
        focusedViewId,
        leftOcclusionRatio: restingLeftOcclusionRatio,
        mode: viewLayoutMode,
        viewIds: presentedViewIds()
      });
    },

    /**
     * Observe the presented layout. The listener receives the current layout
     * at once (when the canvas has an area) and every newly resolved layout
     * after it: one call per geometry change, never per frame. Returns the
     * unsubscribe function.
     *
     * @param {(layout: Object) => void} listener
     * @returns {() => void}
     */
    onPresentedLayoutChange(listener) {
      if (typeof listener !== 'function') {
        throw new ContractError('presented-layout-listener', 'Presented-layout listener must be a function.');
      }
      const current = getPresentedLayout();
      const unsubscribe = presentedLayoutListeners.add(listener);
      if (current !== null) listener(current);
      return unsubscribe;
    },

    setLiveViewHidden(hidden) {
      const exactHidden = assertExactBoolean(hidden, 'Live view visibility');
      if (exactHidden === liveViewHidden) return;
      if (exactHidden) {
        if (snapshotViews.length === 0) {
          throw Object.assign(new Error(
            'The live view cannot be hidden without a published snapshot.'
          ), { code: 'live-view-hidden-alone' });
        }
        if (
          focusedViewId === LIVE_VIEW_ID ||
          !snapshotViewsById.has(focusedViewId)
        ) {
          throw Object.assign(new Error(
            'The live view can be hidden only while a published snapshot has focus.'
          ), { code: 'live-view-hidden-focused' });
        }
      }
      liveViewHidden = exactHidden;
      publishPresentedViewStateChange(
        'layout',
        focusedViewId
      );
    },

    getLiveViewHidden() {
      return liveViewHidden;
    },

    getGLContext() { return gl; },
    getHPRenderer() { return hpRendererFacade; },

    /**
     * Resolve once the GPU has finished every command issued so far, without
     * holding the main thread: a fence polled one poll a task, each answered
     * from the page's copy of its status (`fenceHasPassed`). A
     * publication that reads an error back (an allocation's `getError`)
     * waits for all queued GPU work at that call; waited for here first, that
     * time passes between tasks instead of inside the publishing one.
     *
     * @returns {Promise<void>}
     */
    whenGpuIdle() {
      if (gl.isContextLost()) return Promise.resolve();
      const fence = placeFence(gl);
      if (fence === null) return Promise.resolve();
      return new Promise(resolve => {
        const poll = () => {
          if (gl.isContextLost()) {
            resolve();
            return;
          }
          if (!fenceHasPassed(gl, fence)) {
            setTimeout(poll, 0);
            return;
          }
          deleteFence(gl, fence);
          resolve();
        };
        setTimeout(poll, 0);
      });
    },

    /**
     * The cells a map will show are known: what of their draw order needs
     * no map begins, off the main thread, beside the reading of the map
     * (`rendering/high-perf/map-orders.js`), and so do the programs that put
     * them in it on the GPU.
     *
     * @param {number} cells
     * @param {Readonly<{seed: number|null, originals: Uint32Array|null}>} [priority] - The
     *   cells' (`data/cell-priority.js`); by default the ones shown now have it.
     */
    beginDrawOrder(cells, priority = hpRenderer.getCellPriority()) {
      mapOrders.begin(cells, requireCellPriority(priority, cells));
      hpRenderer.prepareOrderPrograms(null);
    },

    /**
     * Make the order the cells of a map about to be shown are drawn in, off
     * the main thread; resolves once a frame can draw them in it. Whoever
     * shows new positions waits for this first: a map drawn before its order
     * would change under the eye when it came. At once where the cells are in
     * their order as they are.
     *
     * @param {Float32Array} positions
     * @param {number} dimension
     * @param {Readonly<{seed: number|null, originals: Uint32Array|null}>} [priority] - As above.
     * @returns {Promise<void>}
     */
    prepareDrawOrder(positions, dimension, priority = hpRenderer.getCellPriority()) {
      if (!hasMapOrder(dimension, priority)) return Promise.resolve();
      hpRenderer.prepareOrderPrograms(dimension);
      return mapOrders.prepare(positions, dimension, requireCellPriority(priority, positions.length / dimension));
    },

    /**
     * Allocate the GPU stores the next dataset (`pointCount` points of
     * `dimension` components) is published into, ahead of its publication
     * (`HighPerfRenderer.prepareDataStores`). Nothing is read back: once the
     * GPU is idle (`whenGpuIdle`), `settlePreparedDataStores` reads whether it
     * refused them, and `setData` for exactly that dataset reads nothing.
     *
     * @param {number} pointCount
     * @param {number} dimension
     */
    prepareDataStores(pointCount, dimension) {
      hpRenderer.prepareDataStores(pointCount, dimension);
    },

    /** Refuse, by its size, a dataset the GPU had no memory for (`HighPerfRenderer.settlePreparedDataStores`). */
    settlePreparedDataStores() {
      hpRenderer.settlePreparedDataStores();
    },

    /**
     * Write the positions `setData` will publish into the prepared stores until
     * `deadline`; answers whether any are left (`HighPerfRenderer.fillPreparedDataStores`).
     *
     * @param {Float32Array} positions
     * @param {number} deadline - `performance.now()` at which to stop.
     * @returns {boolean}
     */
    fillPreparedDataStores(positions, deadline) {
      return hpRenderer.fillPreparedDataStores(positions, deadline);
    },

    /** Release stores `prepareDataStores` made that no `setData` took. */
    releasePreparedDataStores() {
      const failures = hpRenderer.releasePreparedDataStores();
      if (failures.length > 0) {
        throw new AggregateError(failures, 'Prepared dataset stores could not be released.');
      }
    },
    isWebGL2() { return true; },

    /**
     * Draw the scene antialiased, or stop.
     *
     * Takes effect on the next frame. Returns what is actually in force, which
     * is not always what was asked for: a device that cannot multisample answers
     * `false` to a request for `true`, and the control is entitled to say so
     * rather than showing a setting that does nothing.
     *
     * @param {boolean} enabled
     * @returns {boolean}
     */
    setAntialiasing(enabled) {
      return sceneMsaaTarget.setEnabled(
        assertExactBoolean(enabled, 'Scene antialiasing')
      );
    },

    /** Whether the scene is drawn antialiased: what is in force, drawn yet or not (`setAntialiasing`). */
    getAntialiasing() { return sceneMsaaTarget.isEnabled(); },

    /**
     * Whether this device can multisample at all.
     *
     * False means the setting cannot be honored on this hardware, which is a
     * refusal to report rather than a state to keep offering.
     */
    isAntialiasingAvailable() { return sceneMsaaTarget.isAvailable(); },

    /** Samples per pixel while antialiasing is on, or 0 when unavailable. */
    getAntialiasingSampleCount() {
      return sceneMsaaTarget.getSampleCount();
    },

    // ---------------------------------------------------------------------
    // Vector field overlay (GPU particle flow)
    // ---------------------------------------------------------------------

    setVectorFieldOverlayEnabled(enabled) {
      const on = assertExactBoolean(enabled, 'Vector field overlay visibility');
      if (!on && !vectorFieldOverlay) return;
      changeVectorFieldOverlay(() => ensureVectorFieldOverlay().setEnabled(on));
    },

    setVectorFieldConfig(key, value) {
      const particleCapacity = vectorFieldOverlay === null
        ? DEFAULT_VELOCITY_PARTICLE_CAPACITY
        : vectorFieldOverlay.config.particleCapacity;
      const validated = validateVelocityOverlayConfig(
        key,
        value,
        particleCapacity
      );
      changeVectorFieldOverlay(() => ensureVectorFieldOverlay().setConfig(validated.key, validated.value));
    },

    setActiveVectorField(fieldId) {
      const exactFieldId = validateActiveVelocityFieldId(fieldId);
      if (exactFieldId === null && vectorFieldOverlay === null) return;
      changeVectorFieldOverlay(() => ensureVectorFieldOverlay().setActiveField(exactFieldId));
    },

    setVectorFieldData(fieldId, layoutKey, fieldData) {
      if (vectorFieldOverlay !== null) {
        changeVectorFieldOverlay(() => vectorFieldOverlay.setVectorFieldData(
          fieldId,
          layoutKey,
          fieldData
        ));
        return;
      }
      overlayManager?.retryRetirement(VELOCITY_OVERLAY_ID);
      const candidate = new VelocityOverlay(gl);
      candidate.setFailureHandler(settleVelocityRenderFailure);
      candidate.setPositionRetention(positions => hpRenderer.holdsGeometryFor(positions));
      try {
        candidate.setVectorFieldData(fieldId, layoutKey, fieldData);
        ensureOverlayManager().register(candidate);
      } catch (error) {
        try {
          candidate.dispose();
        } catch (cleanupError) {
          throw new AggregateError(
            [error, cleanupError],
            'Velocity field publication and cleanup both failed.'
          );
        }
        throw error;
      }
      vectorFieldOverlay = candidate;
    },

    /**
     * Whether the vector field overlay draws a field in the view: on, its
     * field bound to the view's embedding, and not stopped by a failed draw
     * (which leaves the page's switch on). A figure draws the field where
     * the screen does.
     */
    isVectorFieldDrawnIn(viewId) {
      return vectorFieldDrawnByView().has(assertKnownViewId(viewId));
    },

    /**
     * What the view on screen is to show already and its frames have still to
     * bring, by name, or null: a backdrop that fades in, a look being baked
     * (`backdrop-look-renderer.js` `isBaking`), a vector field whose
     * particles are not yet those of its cells and settings
     * (`VelocityOverlay.owesFramesTo`). A picture of the screen waits for
     * it. Neither the camera's motion nor what moves for ever is one of them.
     * Null while the loop draws nothing.
     *
     * @param {string} viewId
     * @returns {string|null}
     */
    getArrivingIn(viewId) {
      const exactViewId = assertKnownViewId(viewId);
      if (renderPaused) return null;
      if (vectorFieldOverlay?.owesFramesTo(exactViewId)) return 'overlay';
      return backdropFadeCause() ?? (backdropLooks.isBaking() || backdropLooks.isBakingFor(exactViewId) ? 'backdrop-look' : null);
    },

    /**
     * Whether what lies behind a view's cells is still being made of them,
     * begun here if no frame has begun it: a background look's tints and
     * shadow (`getExportState`), and the color of a tissue's images under the
     * cells, which the gray of those with no value is made from (`groundOf`).
     * A figure waits for it, as it draws all three. It needs no frame drawn.
     * False while the loop is stopped.
     *
     * @param {string} viewId
     */
    isBackdropBehind(viewId) {
      const exactViewId = assertKnownViewId(viewId);
      if (renderPaused) return false;
      if (renderMode !== 'smoke' && tissueImages.isToneBehind(viewLayoutKeys.get(exactViewId) ?? null)) return true;
      if (!backdropLooks.isActive()) return false;
      const state = getStudioPaneState(exactViewId);
      backdropLooks.follow(exactViewId, state, studioSurfacePlanarity(state.dimension, getViewNavigationMode(exactViewId)));
      return backdropLooks.isBakingFor(exactViewId);
    },

    hasVectorFieldForLayout(fieldId, layoutKey) {
      const exactFieldId = validateVelocityFieldId(fieldId);
      if (assertViewLayoutKey(layoutKey, 'Vector field') === null) {
        throw new ContractError('vector-field-layout-key', 'Vector field layoutKey must be a non-empty string.');
      }
      if (vectorFieldOverlay === null) return false;
      return vectorFieldOverlay.hasFieldForLayout(
        exactFieldId,
        layoutKey
      );
    },

    resetVectorFieldOverlay() {
      if (!vectorFieldOverlay) {
        overlayManager?.retryRetirement(VELOCITY_OVERLAY_ID);
        return;
      }
      const retiringOverlay = vectorFieldOverlay;
      if (overlayManager === null) {
        throw Object.assign(new Error(
          'Velocity overlay ownership is published without its overlay manager.'
        ), { code: 'velocity-overlay-manager-missing' });
      }
      changeVectorFieldOverlay(() => {
        vectorFieldOverlay = null;
        overlayManager.unregister(retiringOverlay.id);
      });
    },

    // ---------------------------------------------------------------------
    // PAGA graph overlay
    // ---------------------------------------------------------------------

    /**
     * Draw the PAGA graph in the views named, each from its own plan
     * (`overlays/paga/paga-plan.js` `planPagaGraph`), in place of what was
     * drawn before; null, or no plan, draws it nowhere. A view draws its
     * plan while it shows the plan's layout in the plan's dimension. A draw
     * that fails turns the graph off until it is set again, and is
     * reported to the failure handler (`setPagaOverlayFailureHandler`).
     * The same plans set again change nothing and ask for no frame: a frame
     * redraws every cell, and the page sets the plans (often none) after
     * every change it hears.
     *
     * @param {ReadonlyMap<string, import('./overlays/paga/paga-plan.js').PagaPlan>|null} plans
     */
    setPagaOverlay(plans) {
      if (plans !== null && !(plans instanceof Map)) {
        throw new ContractError('paga-plans-map', 'The PAGA graph\'s plans are a map of view ids to plans, or null.');
      }
      const next = new Map();
      for (const [viewId, plan] of plans ?? []) {
        const exactViewId = assertViewId(viewId);
        if (!isPagaPlan(plan)) throw new ContractError('paga-plan-unknown', `The PAGA graph's plan of view "${exactViewId}" is not one planPagaGraph made.`);
        next.set(exactViewId, plan);
      }
      if (next.size === pagaPlans.size && [...next].every(([viewId, plan]) => pagaPlans.get(viewId) === plan)) return;
      // Each view whose graph changed says so (an `overlay` change), so what
      // shows the view's picture without a frame of its own (the figure
      // preview) draws it again.
      const changed = [...new Set([...pagaPlans.keys(), ...next.keys()])].filter(viewId => pagaPlans.get(viewId) !== next.get(viewId));
      pagaPlans.clear();
      for (const [viewId, plan] of next) pagaPlans.set(viewId, plan);
      publishPagaPlans();
      for (const viewId of changed) {
        if (viewExists(viewId)) publishPresentedViewStateChange('overlay', viewId);
      }
    },

    getRenderState() {
      const canvasSize = canvasResizeObserver.getSize();
      const width = canvasSize.width;
      const height = canvasSize.height;
      updateCamera(width, height);
      mat4.multiply(mvpMatrix, projectionMatrix, viewMatrix);
      mat4.multiply(mvpMatrix, mvpMatrix, modelMatrix);
      const cameraDistance = navigationMode === 'free'
        ? vec3.length(freeflyPosition)
        : radius;
      return {
        mvpMatrix: new Float32Array(mvpMatrix),
        viewMatrix: new Float32Array(viewMatrix),
        modelMatrix: new Float32Array(modelMatrix),
        projectionMatrix: new Float32Array(projectionMatrix),
        pointSize: basePointSize,
        sizeAttenuation,
        viewportHeight: height,
        viewportWidth: width,
        fov,
        near,
        far,
        lightingStrength: lightingOf(focusedViewId),
        fogDensity: fogOf(focusedViewId),
        fogColor: new Float32Array(fogColor),
        bgColor: new Float32Array(bgColor),
        lightDir: new Float32Array(lightDir),
        cameraPosition: Array.from(eye),
        cameraDistance,
        shaderQuality: currentShaderQuality
      };
    },

    /**
     * Camera parameters used for projection computations.
     * @returns {{ fov: number; near: number; far: number }}
     */
    getCameraParams() {
      return { fov, near, far };
    },

    /**
     * Compute a render-state snapshot for a specific view without mutating
     * the active camera or render loop state.
     *
     * Used by figure export to reproduce the exact projection for split views.
     *
     * @param {string} viewId
     * @param {{ viewportWidth: number; viewportHeight: number } | null} viewport
     */
    getViewRenderState(viewId, viewport) {
      const canvasSize = canvasResizeObserver.getSize();
      const canvasW = canvasSize.width;
      const canvasH = canvasSize.height;
      let viewportWidth;
      let viewportHeight;
      if (viewport === null) {
        viewportWidth = canvasW;
        viewportHeight = canvasH;
      } else {
        if (
          viewport === null ||
          typeof viewport !== 'object' ||
          Array.isArray(viewport) ||
          Object.getPrototypeOf(viewport) !== Object.prototype ||
          Object.keys(viewport).sort().join(',') !== 'viewportHeight,viewportWidth'
        ) {
          throw new ContractError('render-state-viewport',
            'Per-view render-state viewport must be null or an exact viewportHeight/viewportWidth object.'
          );
        }
        viewportWidth = viewport.viewportWidth;
        viewportHeight = viewport.viewportHeight;
      }
      if (
        !Number.isSafeInteger(viewportWidth) ||
        viewportWidth <= 0 ||
        !Number.isSafeInteger(viewportHeight) ||
        viewportHeight <= 0
      ) {
        throw new ContractError('render-state-viewport-size',
          'Per-view render-state viewport dimensions must be positive safe integers.'
        );
      }

      const exactViewId = assertViewId(viewId);
      const camState = assertCameraState(
        getViewCameraState(exactViewId),
        `Render camera state for view "${exactViewId}"`
      );
      const viewMtx = mat4.create();
      const viewEye = vec3.create();
      computeViewMatrixFromState(camState, viewMtx, viewEye);

      // The field of view the view is drawn with when it is drawn at this
      // size (its pane's), else the one this shape takes (`field-of-view.js`).
      const shownPane = getPresentedLayout()?.panes.find(each => each.viewId === exactViewId) ?? null;
      const viewFov = shownPane !== null && shownPane.viewportWidth === viewportWidth && shownPane.viewportHeight === viewportHeight
        ? shownPane.fov
        : fieldOfViewFor(viewportWidth / viewportHeight);
      const projMtx = mat4.create();
      mat4.perspective(projMtx, viewFov, viewportWidth / viewportHeight, near, far);

      const mvpMtx = mat4.create();
      mat4.multiply(mvpMtx, projMtx, viewMtx);
      mat4.multiply(mvpMtx, mvpMtx, modelMatrix);

      const navMode = camState.navigationMode;
      const cameraDistance = navMode === 'free'
        ? Math.sqrt(
          camState.freefly.position[0] ** 2 +
          camState.freefly.position[1] ** 2 +
          camState.freefly.position[2] ** 2
        )
        : camState.orbit.radius;

      return {
        mvpMatrix: new Float32Array(mvpMtx),
        viewMatrix: new Float32Array(viewMtx),
        modelMatrix: new Float32Array(modelMatrix),
        projectionMatrix: new Float32Array(projMtx),
        pointSize: basePointSize,
        sizeAttenuation,
        viewportHeight,
        viewportWidth,
        fov: viewFov,
        near,
        far,
        lightingStrength: lightingOf(exactViewId),
        fogDensity: fogOf(exactViewId),
        fogColor: new Float32Array(fogColor),
        bgColor: new Float32Array(bgColor),
        lightDir: new Float32Array(lightDir),
        cameraPosition: Array.from(viewEye),
        cameraDistance,
        shaderQuality: currentShaderQuality
      };
    },

    /**
     * Capture the exact state one view is presented with: its pane's, or, for
     * a view the single layout does not show now, the one it would have there
     * with its own camera (`layoutShowing`), so a figure or a picture of it
     * needs no change of what is shown.
     *
     * Unlike getViewRenderState(), this derives the real framebuffer pane,
     * sidebar-aware projection, and camera owner used by the live render loop.
     * It is observational: the active camera and HighPerfRenderer fog scalars
     * are never mutated.
     *
     * @param {string} viewId
     * @returns {{
     *   renderState: Object,
     *   cameraState: Object,
     *   dimensionLevel: number,
     *   geometryGeneration: number,
     *   lodMembership: Object|null,
     *   certificate: Object
     * }}
     */
    getPresentedViewState(viewId) {
      const owner = captureExactViewDataOwnership(viewId);
      const presentedNow = getPresentedLayout();
      if (presentedNow === null) {
        throw Object.assign(new Error('The viewer presents no pane while its canvas has no area.'), { code: 'canvas-no-area' });
      }
      const layout = layoutShowing(owner.viewId, presentedNow);
      const pane = getPresentedPane(layout, owner.viewId);

      const followsFocusedCamera = cameraFollowers.has(owner.viewId);
      const cameraState = selectPresentedCameraState({
        followsFocusedCamera,
        globalCameraState: getCurrentCameraStateInternal(),
        storedCameraState: followsFocusedCamera ? null : getViewCameraState(owner.viewId),
        viewId: owner.viewId
      });

      const viewMtx = mat4.create();
      const viewEye = vec3.create();
      computeViewMatrixFromState(cameraState, viewMtx, viewEye);
      const projMtx = configurePaneProjection(mat4.create(), pane);
      const projectionCenterNdcX = pane.projectionCenterNdcX;
      const mvpMtx = mat4.create();
      mat4.multiply(mvpMtx, projMtx, viewMtx);
      mat4.multiply(mvpMtx, mvpMtx, modelMatrix);

      const cameraPosition = Array.from(viewEye);
      const cameraDistance =
        cameraState.navigationMode === 'free'
          ? Math.sqrt(
              cameraState.freefly.position[0] ** 2 +
              cameraState.freefly.position[1] ** 2 +
              cameraState.freefly.position[2] ** 2
            )
          : cameraState.orbit.radius;
      const fogRange = hpRenderer.getViewFogRange(
        owner.viewId,
        cameraPosition
      );
      // Everything the studio backdrop of this pane is drawn from besides the
      // matrices, so figure export can reproduce it. The surface is the
      // settled one for the presented camera.
      const studioState = getStudioPaneState(owner.viewId);
      const backdrop = Object.freeze({
        centerY: studioState.centerY,
        extentX: studioState.extentX,
        extentY: studioState.extentY,
        extentZ: studioState.extentZ,
        flat: studioState.flat,
        floorY: studioState.floorY,
        glowCenterX: projectionCenterNdcX,
        pixelRatio: pane.viewportWidth / pane.cssWidth,
        planarity: studioSurfacePlanarity(
          owner.dimensionLevel,
          cameraState.navigationMode
        ),
        stageX: studioState.stageX,
        stageZ: studioState.stageZ,
        // The active backdrop look as this pane shows it, frozen for figure
        // export (rendering/backdrops/); null without one.
        look: backdropLooks.getExportState(owner.viewId)
      });

      // No user callback or await occurs above, but retain the same exact
      // ownership fence as the borrowed-data path so future helper changes
      // cannot silently create a mixed presentation snapshot.
      assertViewDataOwnershipCurrent(
        owner,
        'Presented point data'
      );

      const cameraKey = JSON.stringify({
        cameraState,
        viewMatrix: Array.from(viewMtx)
      });
      // The whole resolved layout: canvas size, sidebar occlusion, mode,
      // inventory, and every pane rectangle.
      const layoutKey = JSON.stringify({
        camerasLocked,
        cameraFollowers: [...cameraFollowers],
        focusedViewId: shownFocusId(),
        layout
      });
      const renderKey = JSON.stringify({
        background: bgColor,
        fogColor,
        fogDensity: fogOf(owner.viewId),
        fov: pane.fov,
        lightingStrength: lightingOf(owner.viewId),
        lightDir: Array.from(lightDir),
        modelMatrix: Array.from(modelMatrix),
        near,
        far,
        pointSize: basePointSize,
        projectionMatrix: Array.from(projMtx),
        shaderQuality: currentShaderQuality,
        sizeAttenuation
      });
      const presentedLodMembership =
        createPresentedLodMembership(owner.lodMembership);
      // What a figure of the pane is made of: every cell, so without the
      // level of detail.
      const certificate = Object.freeze({
        cacheKey: [
          owner.viewId,
          owner.dataGeneration,
          owner.dimensionLevel,
          owner.geometryGeneration,
          cameraKey,
          layoutKey,
          renderKey
        ].join('|'),
        cameraKey,
        dataGeneration: owner.dataGeneration,
        dimensionLevel: owner.dimensionLevel,
        geometryGeneration: owner.geometryGeneration,
        layoutKey,
        renderKey,
        viewId: owner.viewId
      });
      const renderState = {
        backdrop,
        bgColor: new Float32Array(bgColor),
        cameraDistance,
        cameraPosition,
        canvasHeight: layout.canvasHeight,
        canvasWidth: layout.canvasWidth,
        // The part of the viewport under the sidebar, from its left edge
        // (viewport pixels): drawn, and never seen.
        coveredLeft: (pane.visibleCssLeft - pane.cssLeft) * (pane.viewportWidth / pane.cssWidth),
        far,
        fogColor: new Float32Array(fogColor),
        fogDensity: fogOf(owner.viewId),
        fogFar: fogRange.fogFar,
        fogNear: fogRange.fogNear,
        fov: pane.fov,
        // How far the pane mixes its cells toward the background while a
        // highlight is shown in it.
        highlightTint: highlightTintOf(owner.viewId),
        lightingStrength: lightingOf(owner.viewId),
        lightDir: new Float32Array(lightDir),
        modelMatrix: new Float32Array(modelMatrix),
        mvpMatrix: new Float32Array(mvpMtx),
        near,
        // The presented pane (frozen): render and visible rectangles in
        // canvas-local CSS pixels, framebuffer viewport, principal point.
        pane,
        // Drawn pixels per CSS pixel the point size is drawn at
        // (rendering/point-sprite.js).
        pixelRatio: pointSizePixelRatio,
        pointSize: basePointSize,
        pointSizeMax,
        projectionCenterNdcX,
        projectionMatrix: new Float32Array(projMtx),
        scissorEnabled: pane.scissorEnabled,
        shaderQuality: currentShaderQuality,
        sizeAttenuation,
        viewId: owner.viewId,
        viewMatrix: new Float32Array(viewMtx),
        viewportHeight: pane.viewportHeight,
        viewportWidth: pane.viewportWidth,
        viewportX: pane.viewportX,
        viewportY: pane.viewportY
      };

      return Object.freeze({
        renderState,
        cameraState,
        dimensionLevel: owner.dimensionLevel,
        geometryGeneration: owner.geometryGeneration,
        lodMembership: presentedLodMembership,
        certificate
      });
    },

    // HP renderer controls
    setShaderQuality(quality) {
      if (quality === currentShaderQuality) return;
      hpRenderer.setQuality(quality);
      highlightTools.setQuality(quality);
      if (SHADER_QUALITY_TRAITS[quality].ink && !SHADER_QUALITY_TRAITS[currentShaderQuality].ink) {
        qualityBeforeInk = currentShaderQuality;
      }
      currentShaderQuality = quality;
      publishPresentedViewStateChange(
        'style',
        focusedViewId
      );
    },
    /**
     * The density ink's strength (`HighPerfRenderer.setInkStrength`): 1
     * inks each pane's typical cell to `TYPICAL_INK`.
     *
     * @param {number} strength
     */
    setInkStrength(strength) {
      const next = requireInkStrength(strength);
      if (next === inkStrength) return;
      hpRenderer.setInkStrength(next);
      inkStrength = next;
      if (SHADER_QUALITY_TRAITS[currentShaderQuality].ink) invalidateFrame();
      publishPresentedViewStateChange('style', focusedViewId);
    },
    getInkStrength() {
      return inkStrength;
    },
    /**
     * How the density ink of a continuous field mixes its cells: `values`
     * (the colour map at their mean position) or `colors` (their mean
     * colour). Any other field mixes colours.
     *
     * @param {'values'|'colors'} mix
     */
    setInkMix(mix) {
      const next = requireInkMix(mix);
      if (next === inkMix) return;
      hpRenderer.setInkMix(next);
      inkMix = next;
      if (SHADER_QUALITY_TRAITS[currentShaderQuality].ink) invalidateFrame();
      publishPresentedViewStateChange('style', focusedViewId);
    },
    getInkMix() {
      return inkMix;
    },
    /**
     * What colours a view's cells, for the density ink
     * (`rendering/ink/ink-coloring.js`), published beside its colours: no
     * field, a categorical field, or a continuous field with its colour map
     * and each cell's position on it.
     *
     * @param {string} viewId - The live view or a kept view.
     * @param {import('./ink/ink-coloring.js').InkColoring} coloring
     */
    setInkColoring(viewId, coloring) {
      const exactId = assertKnownViewId(viewId);
      const exact = requireInkColoring(coloring);
      // The state publishes a view's coloring with each of its colours: the
      // same record changes nothing.
      if (inkColorings.get(exactId) === exact) return;
      publishInkColoring(exactId, exact);
      inkColorings.set(exactId, exact);
      if (SHADER_QUALITY_TRAITS[currentShaderQuality].ink) invalidateFrame();
    },
    /**
     * The coloring a view's ink is drawn with (a view none was published
     * for mixes its colours): what a figure of it inks with.
     *
     * @param {string} viewId
     */
    getInkColoring(viewId) {
      return inkColorings.get(assertKnownViewId(viewId)) ?? CATEGORICAL_INK_COLORING;
    },
    setFrustumCulling(enabled) {
      hpRenderer.setFrustumCulling(
        assertExactBoolean(enabled, 'Frustum culling')
      );
      reportPerformanceSettings();
    },
    /**
     * The priority of the published cells: the order every LOD level admits
     * them in (`HighPerfRenderer.setCellPriority`).
     */
    setCellPriority(priority) {
      if (liveShowsLayout()) {
        hpRenderer.setCellPriority(priority);
      } else {
        requireCellPriority(priority, pointCount);
      }
      liveCellPriority = priority;
    },
    setAdaptiveLOD(enabled) {
      hpRenderer.setAdaptiveLOD(
        assertExactBoolean(enabled, 'Adaptive LOD')
      );
      // Turned on, by whoever: the opening's choice is made.
      if (enabled) fullDetailFrameCost.disarm();
      reportPerformanceSettings();
    },
    /**
     * Measure the current framing afresh (`measureFrameCostAfresh`): the
     * render controls ask for it at the next framing after their automatic
     * choice was measured not worth it.
     */
    measureFullDetailFrameCost() {
      // Frames of this make-up are slow for another reason than their cells
      // (`full-detail-frame-cost.js`, "What the counts add"): no framing
      // changes that, and trying would show a part of the cells for nothing.
      if (fullDetailFrameCost.known()?.hopeless) {
        reportFullDetailFrameCost({ kind: 'nothing-fewer' });
        return;
      }
      // Nothing the page could turn on would draw fewer cells of this framing
      // (`sampleFullDetailFrameCost`, from the cameras the panes were last
      // drawn with): nothing to measure, so no frame of every pane. Measuring
      // redrew all of them at each settling of a camera, most of all on a GPU
      // so slow that a drag settles between two moves of the pointer.
      if (presentedAtFullDetail()) {
        const fewer = presentedDrawsFewer();
        if (!fewer.lod && !fewer.culling) {
          reportFullDetailFrameCost({ kind: 'nothing-fewer' });
          return;
        }
      }
      measureFrameCostAfresh();
    },
    /**
     * Measure the frames drawn now, with the render controls' automatic
     * choice on, against the opening's frames of every cell: a `verified`
     * report (`onFullDetailFrameCost`) says whether they are worth it.
     */
    verifyFullDetailFrameCost() {
      fullDetailFrameCost.verify();
    },
    // A level of the ladder (`rendering/high-perf/draw-order.js`
    // `lodLadder`), -1 for Auto; one past the cells shown draws the last.
    setForceLOD(level) {
      hpRenderer.setForceLOD(
        assertIntegerInRange(level, -1, LOD_FULL_DETAIL_ADMISSION_LEVEL - 1, 'Forced LOD level')
      );
    },
    // Levels of detail of the live cells (the forced-level slider's range):
    // the ladder of their count, whether or not they are drawn yet.
    getLODLevelCount() {
      return pointCount > 0 ? lodLadder(pointCount).length : 0;
    },
    hasRendererStats(viewId) {
      return hpRenderer.hasStats(assertKnownViewId(viewId));
    },
    getRendererStats(viewId) {
      return hpRenderer.getStats(assertKnownViewId(viewId));
    },
    debugRendererStatus() { return hpRenderer.debugStatus(); },

    // Compact shared LOD membership for filtering/highlight/export consumers.
    getCurrentLodMembership(viewId, dimensionLevel) {
      return hpRenderer.getCurrentLodMembership(
        assertKnownViewId(viewId),
        dimensionLevel
      );
    },
    getCurrentLODLevel(viewId) {
      return hpRenderer.getCurrentLODLevel(assertKnownViewId(viewId));
    },
    /**
     * Whether every presented view draws from its final geometry: no spatial
     * tree is still to land and no store still to adopt a draw order. The
     * benchmark starts a measurement window only once this holds.
     */
    isPresentedGeometrySettled() {
      return hpRenderer.isPresentedGeometrySettled();
    },
    onLodChanged(listener) {
      const exactListener = assertExactFunction(
        listener,
        'LOD change listener'
      );
      const unsubscribe = lodChangeListeners.add(exactListener);
      for (const viewId of [
        LIVE_VIEW_ID,
        ...snapshotViews.map((snapshot) => snapshot.id)
      ]) {
        if (
          !viewPositionsCache.has(viewId) ||
          publishedLodCertificates.has(viewId)
        ) continue;
        const certificate = createLodPublicationCertificate(viewId);
        publishedLodCertificates.set(viewId, certificate);
      }
      return unsubscribe;
    },
    onPresentedViewStateChanged(listener) {
      const exactListener = assertExactFunction(
        listener,
        'Presented-state change listener'
      );
      const unsubscribe = presentedViewStateListeners.add(exactListener);
      // The first listener starts the tracker from the camera as it is now.
      // No initial event is emitted because subscribers already build their
      // initial state. A later listener changes nothing the tracker holds: a
      // burst under way goes on and settles for every listener.
      if (presentedViewStateListeners.size === 1) {
        capturePresentedFrameBaseline();
        presentedCameraSettlement.reset();
        presentedBurstViewId = null;
      }
      let subscribed = true;
      return () => {
        if (!subscribed) return;
        subscribed = false;
        unsubscribe();
        if (presentedViewStateListeners.size === 0) {
          presentedFrameState.initialized = false;
          presentedCameraSettlement.reset();
          presentedBurstViewId = null;
        }
      };
    },
    start() {
      if (disposed || webglContextLost) return;
      if (renderPaused) return;
      frameLoopStarted = true;
      invalidateFrame();
      reconcileFramePhases();
    },

    /**
     * Pause the render loop without disposing GPU resources.
     *
     * This is used for the viewer host "freeze" UX: the view stays exactly as-is,
     * but interactions/network-driven updates are expected to stop.
     */
    pause() {
      renderPaused = true;
      if (animationHandle !== null) {
        cancelAnimationFrame(animationHandle);
        animationHandle = null;
      }
      reconcileFramePhases();
    },

    /**
     * Resume after `pause()`.
     */
    resume() {
      if (disposed || webglContextLost) return;
      renderPaused = false;
      frameLoopStarted = true;
      invalidateFrame();
      reconcileFramePhases();
    },

    isPaused() {
      return renderPaused;
    },

    isDisposed() {
      return disposed;
    },

    isContextLost() {
      return webglContextLost;
    },

    /**
     * Follow the graphics context: `listener(phase)` hears `lost` when the
     * browser takes it away, `restored` once every GPU object was made again
     * from the CPU (an owner whose input the app computes, such as the
     * velocity field, draws it again then), and `failed` when it could not
     * be restored (the viewer stays fenced; Reload is offered).
     *
     * @param {(phase: 'lost'|'restored'|'failed') => void} listener
     * @returns {() => void} Unsubscribe.
     */
    onGraphicsReset(listener) {
      const exactListener = assertExactFunction(listener, 'Graphics reset listener');
      return graphicsResetListeners.add(exactListener);
    },

    isDisposalSettled() {
      return disposalSettled;
    },

    /**
     * Clean up all resources (event listeners, observers, WebGL resources).
     * Call this before recreating the viewer or when unmounting.
     */
	    dispose() {
	      if (disposalSettled) return;
	      if (contextLossTransitioning) {
	        disposalRequestedDuringContextLoss = true;
	        return;
	      }
	      if (disposalInProgress) return;
	      disposalInProgress = true;
	      try {
	      const failures = [];
	      const normalizeFailure = (error, owner) => (
	        error instanceof Error
	          ? error
	          : new Error(`${owner} threw a non-Error value.`)
	      );
	      const attempt = (key, operation) => {
	        if (completedDisposalSteps.has(key)) return;
	        try {
	          operation();
	          completedDisposalSteps.add(key);
	        } catch (error) {
	          failures.push(normalizeFailure(error, key));
	        }
	      };

	      // Publish the terminal fence before any fallible observer or resource
	      // cleanup. A callback that survives cancellation can only return at
	      // the render guard and cannot reschedule or touch WebGL.
	      if (!disposed) {
	        disposed = true;
	        graphics.end();
	        renderPaused = true;
	        ambientFramePacer.dispose();
	        const scheduledAnimationHandle = animationHandle;
	        animationHandle = null;
	        if (scheduledAnimationHandle !== null) {
	          try {
	            cancelAnimationFrame(scheduledAnimationHandle);
	          } catch (error) {
	            failures.push(
	              normalizeFailure(error, 'viewer animation cancellation')
	            );
	          }
	        }
	        reconcileFramePhases();
	        // The overlay manager becomes the sole retry owner immediately.
	        vectorFieldOverlay = null;
	      }

	      attempt('projectile build cancellation', () => {
	        cancelPendingProjectileBuild(
	          'Projectile preparation was canceled because the viewer was disposed.'
	        );
	      });
	      attempt('cell pick retirement', () => {
	        cellMarkers.clear();
	        cellPick.end('disposed');
	      });
	      attempt('stroke retirement', () => {
	        strokes.end('disposed');
	      });
	      attempt('pointer-lock retirement', () => {
	        retirePointerLockLifecycle(null);
	      });
	      attempt('projectile activity fence', () => {
	        projectileSystem.setEnabled(false);
	      });
	      attempt('event listener retirement', () => {
	        retireCleanupCallbacks(
	          eventCleanupFns,
	          'Viewer event-listener'
	        );
	      });
	      attempt('resize observer retirement', () => {
	        canvasResizeObserver.disconnect();
	      });
	      attempt('view-title retirement', () => {
	        retireViewTitleOwners();
	      });
	      attempt('centroid-label retirement', () => {
	        centroidLabels.retire();
	      });
	      attempt('overlay manager retirement', () => {
	        if (overlayManager !== null) {
	          overlayManager.dispose();
	          overlayManager = null;
	        }
	        cellMarkerOverlay = null;
	        pagaOverlay = null;
	      });

	      attempt('projectile resource retirement', () => {
	        projectileSystem.dispose();
	      });
	      attempt('orbit-anchor retirement', () => {
	        orbitAnchorRenderer.dispose();
	      });
	      attempt('centroid snapshot retirement', () => {
	        centroidPoints.retireViewBuffers();
	      });

	      attempt('connectivity edge retirement', () => {
	        edgeLayer.dispose();
	      });
	      attempt('full-detail frame measurement retirement', () => {
	        if (webglContextLost) fullDetailFrameCost.handleContextLost();
	        else fullDetailFrameCost.dispose();
	        dropFrameCostAsk();
	      });
	      attempt('high-performance renderer retirement', () => {
	        disposeHpRenderer();
	      });
	      attempt('draw order retirement', () => {
	        mapOrders.dispose(new Error('The viewer was disposed before the order its cells are drawn in was made.'));
	      });
	      attempt('scene multisample target retirement', () => {
	        sceneMsaaTarget.dispose();
	      });
	      attempt('base layer retirement', () => {
	        keptBaseRecords.clear();
	        baseLayerCache.release();
	        maskedPaneRecords.clear();
	        pulseSampleMask.dispose();
	        heldPicture.dispose();
	      });
	      attempt('highlight tools retirement', () => {
	        // Kept while an owner it could not release waits: a retried
	        // disposal retries that owner, and the instance refuses all else.
	        highlightTools?.dispose?.();
	        highlightTools = null;
	      });
	      attempt('smoke renderer retirement', () => {
	        smokeRenderer.dispose();
	      });

	      attempt('tissue image retirement', () => tissueImages.dispose());
	      gridPlanes.dispose(attempt);
	      for (const [surfaces, { program }] of Object.entries(studioPrograms ?? {})) {
	        attempt(`studio backdrop program (${surfaces})`, () => {
	          if (!webglContextLost) deleteProgramReleasingUse(gl, program);
	        });
	      }
	      studioPrograms = null;
	      attempt('studio backdrop vertex array', () => {
	        if (!webglContextLost && studioVao) {
	          gl.deleteVertexArray(studioVao);
	        }
	        studioVao = null;
	      });
	      attempt('backdrop looks', () => {
	        if (webglContextLost) backdropLooks.abandon();
	        else backdropLooks.dispose();
	      });
	      attempt('studio backdrop corner buffer', () => {
	        if (!webglContextLost && studioCornerBuffer) {
	          gl.deleteBuffer(studioCornerBuffer);
	        }
	        studioCornerBuffer = null;
	      });
	      centroidPoints.dispose(attempt);
	      attempt('viewer cache retirement', () => {
	        retireViewerCpuCaches();
	      });
	      // The checks still waiting for their fence (`deferWebGLErrorCheck`)
	      // are of the owners retired above: none is read, and none asks for
	      // another frame to poll in. On a GPU that takes seconds a frame,
	      // their polls would go on after the fence of the last frame
	      // (`viewer-terminal-disposal.spec.mjs`).
	      attempt('deferred WebGL error check retirement', () => {
	        cancelDeferredWebGLErrorChecks(gl);
	        setFrameOwner(gl, null);
	      });
	      // The drawn frames' fences: nothing reads them once the loop is gone.
	      attempt('drawn frame fence retirement', () => {
	        if (!webglContextLost) for (const { fence } of drawnFrameFences) deleteFence(gl, fence);
	        drawnFrameFences.length = 0;
	      });

	      if (failures.length > 0) {
	        throw new AggregateError(
	          failures,
	          `Viewer disposal remains pending for ${failures.length} owner(s).`
	        );
	      }
	      pendingSnapshotCleanupIds.clear();
	      retireCleanupCallbacks(
	        contextEventCleanupFns,
	        'Viewer WebGL context-listener'
	      );
	      disposalSettled = true;
	      } finally {
	        disposalInProgress = false;
	      }
	    }
  };

  // Disposal is a terminal lifecycle boundary. Keep only the explicit
  // diagnostics, retryable disposal, and inert loop controls callable after
  // either terminal transition. Guarding the returned methods here prevents
  // a stale callback from reaching any CPU/GPU/DOM owner, including owners
  // whose first retirement attempt failed. Wrapper identities remain stable.
  for (const [methodName, method] of Object.entries(publicApi)) {
    if (TERMINAL_SAFE_VIEWER_METHODS.has(methodName)) continue;
    const invalidatesFrame =
      !isFrameReaderMethodName(methodName) &&
      !SELF_INVALIDATING_VIEWER_METHODS.has(methodName);
    publicApi[methodName] = function guardedViewerMethod(...args) {
      if (disposed) {
        throw createViewerDisposedError(methodName);
      }
      if (webglContextLost && !isCallableWithoutGraphics(methodName)) {
        throw createViewerContextLostError(
          `Viewer method "${methodName}"`
        );
      }
      if (invalidatesFrame) invalidateFrame();
      return Reflect.apply(method, publicApi, args);
    };
  }

  return publicApi;
}
