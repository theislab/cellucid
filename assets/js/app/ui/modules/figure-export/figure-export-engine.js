/**
 * @fileoverview Figure export engine.
 *
 * Orchestrates:
 * - Snapshotting the current view data (positions, colors, visibility), and
 *   the overlays a figure draws: the vector field the view shows, and the
 *   PAGA graph's plan the screen draws for it (the PAGA controls' `planFor`),
 *   all of one state of the page: every view is copied in one turn, once no
 *   change of what the views show is under way
 *   (`state/managers/views-change.js`)
 * - Preserving the explicitly requested strategy of an SVG or a PDF
 * - Delegating rendering to the SVG and PNG renderers; a PDF is made of the
 *   SVG (`app/exports/figure/figure-pdf.js`)
 * - Download + notification lifecycle
 *
 * The engine has no DOM dependencies and is safe to invoke from worker-friendly
 * contexts later (except download, which must run on the main thread).
 *
 * @module ui/modules/figure-export/figure-export-engine
 */

import { notices } from '../../../../utils/notices.js';
import { loadAppCode } from '../../../app-code.js';
import { pdfOfFigure } from '../../../exports/figure/figure-pdf.js';
import { buildExportFilename } from './utils/export-helpers.js';
import { downloadBlob, fileTimestamp } from '../../../utils/download.js';
import { createFigureExportZip } from './utils/zip-archive.js';
import { cloneCameraState } from '../../../../rendering/camera-state-contract.js';
import { figureReadScale } from './utils/point-size.js';
import {
  assertFigureExportBatchRequest,
  assertFigureExportPayload,
  assertFigureExportSingleRequest,
  assertFigureExportViewId,
  awaitFigureExportAbortable,
  createFigureExportPayloadOptions,
  isFigureExportSignalAborted,
  throwIfFigureExportAborted,
} from './figure-export-contract.js';
import { formatCountOf } from '../../../../utils/format-units.js';
import { displayTransform, requireDisplayTransform } from '../../../../data/display-transform.js';
import { describeSubsampleMethod } from '../../../../data/subsample.js';
import { citationText } from '../../../../data/anndata-cellucid-metadata.js';
import { allocateLargeArray } from '../../../../utils/large-arrays.js';
import { setOwnDataProperty } from '../../../../utils/exact-record.js';
import { failureDetails, failureSentence, sayFailure } from '../../../../utils/errors.js';
import { isCancellation } from '../../../../utils/abort.js';
import { figureSizeText } from '../../../exports/figure/figure-size.js';
import { computeFigureLayout } from './utils/layout.js';
import { figurePlotsOf, figureStyleOf } from './renderers/figure-plots.js';
import { figureSourceRect } from './utils/plot-fit.js';
import { drawnLegendModel, drawsMissing } from './utils/drawn-legend.js';
import { figureHighlightLegend } from './utils/highlight-legend.js';
import { figurePaperRenderState, ownFigurePaper } from './utils/figure-ink.js';
import { legendEntries } from './components/legend-builder.js';
import { yieldToMacrotask } from '../../../../utils/yield-macrotask.js';
import { createSlicedYield, finishStepsInSlices } from '../../../analysis/shared/concurrency-utils.js';
import { measureCellsSteps, unionCellsFrames } from './utils/cells-frame.js';
import { readShownVectorFieldOverlay } from '../../../exports/figure/overlay-fidelity.js';
import { pagaProvenance } from './components/paga-figure.js';
import { edgesProvenance, figureEdgesOf } from './components/connectivity-figure.js';
import { figureSmokeOf, isSmokeGone, whileSmokeHolds } from './components/smoke-figure.js';
import { drawPlotTissueImages, figureTissueImagesOf } from './components/tissue-image-figure.js';
import { SHADER_QUALITY_TRAITS } from '../../../../rendering/shader-quality.js';
import { inkMixOf } from '../../../../rendering/ink/ink-coloring.js';
import { groundUnderCells } from '../../../../rendering/read-cell-layer.js';
import { takeViewsWhole, viewsChangesBegun, viewsSteady } from '../../../state/managers/views-change.js';
import { sameJson } from '../../../utils/same-json.js';

const LIVE_VIEW_ID = 'live';
/** The selection of a figure that draws no highlighted cell (`figureSelection`). */
const NOTHING_HIGHLIGHTED = Object.freeze({ highlightArray: null, pageName: null, totalCount: 0 });
const userNotifiedFailures = new WeakSet();

/**
 * Say an export's failure once, on its progress card when it has one. A
 * cancellation is never a failure (`utils/abort.js`): a renderer whose load
 * the page's leaving cut off (`app-code.js` `loadAppCode`) withdraws the
 * card and says nothing. Returns the error, for the caller to throw.
 */
export function reportFigureExportFailure(
  rawError,
  {
    notifications = null,
    notificationId = null,
  } = {}
) {
  if (isCancellation(rawError)) {
    if (notificationId !== null) (notifications ?? notices).dismiss(notificationId);
    return rawError;
  }
  const error = rawError instanceof Error
    ? rawError
    : new Error(String(rawError));
  if (userNotifiedFailures.has(error)) return error;
  userNotifiedFailures.add(error);

  console.error('[FigureExport] Export failed:', error);
  const center = notifications ?? notices;
  // One card says it: the export's own progress card when it has one, else a new one.
  if (notificationId !== null) center.fail(notificationId, failureSentence(error), failureDetails(error));
  else center.error(`Export failed: ${sayFailure(error)}`, { category: 'render', ...failureDetails(error) });
  return error;
}

function cloneOwnedLegendValue(value, context, seen = new Map()) {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new TypeError(`${context} contains a non-finite number.`);
    }
    return value;
  }
  if (typeof value !== 'object') {
    throw new TypeError(`${context} contains unsupported mutable state.`);
  }
  if (seen.has(value)) {
    throw new TypeError(`${context} must not contain cyclic state.`);
  }
  // A categorical's colors and visibility are bytes (`utils/category-state.js`).
  if (value instanceof Uint8Array) return value.slice();
  seen.set(value, true);
  if (Array.isArray(value)) {
    const ownKeys = Reflect.ownKeys(value);
    if (
      ownKeys.length !== value.length + 1 ||
      !ownKeys.includes('length')
    ) {
      throw new TypeError(
        `${context} must be one dense array without custom properties.`
      );
    }
    const clone = new Array(value.length);
    for (let index = 0; index < value.length; index++) {
      if (!Object.hasOwn(value, index)) {
        throw new TypeError(`${context} must not contain sparse entries.`);
      }
      clone[index] = cloneOwnedLegendValue(
        value[index],
        `${context}[${index}]`,
        seen
      );
    }
    seen.delete(value);
    return clone;
  }
  if (Object.getPrototypeOf(value) !== Object.prototype) {
    throw new TypeError(`${context} must contain only plain owned data.`);
  }
  const clone = {};
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (
      typeof key !== 'string' ||
      descriptor === undefined ||
      descriptor.enumerable !== true ||
      !Object.hasOwn(descriptor, 'value')
    ) {
      throw new TypeError(
        `${context} must contain only enumerable string data properties.`
      );
    }
    // A key can be a category's name (`__proto__` too): an own property, never the prototype.
    setOwnDataProperty(clone, key, cloneOwnedLegendValue(
      descriptor.value,
      `${context}.${key}`,
      seen
    ));
  }
  seen.delete(value);
  return clone;
}

/**
 * @param {object} renderState - the presented per-view render state
 * @param {boolean} antialias - `viewer.getAntialiasing()`
 * @param {object|null} ink - the view's density ink (`figureInkOf`), null
 *   for every other look
 * @param {string} context
 */
function cloneRenderState(renderState, antialias, ink, context) {
  if (renderState === null || typeof renderState !== 'object') {
    throw new TypeError(`${context} must be an object.`);
  }
  if (typeof antialias !== 'boolean') {
    throw new TypeError(
      `${context} requires the exact antialiasing the viewer was granted.`
    );
  }
  return {
    // The granted value, not the requested one: a browser may refuse
    // multisampling, and the screen the figure claims to reproduce is the one
    // that was actually drawn.
    antialias,
    backdrop: {
      centerY: renderState.backdrop.centerY,
      extentX: renderState.backdrop.extentX,
      extentY: renderState.backdrop.extentY,
      extentZ: renderState.backdrop.extentZ,
      flat: renderState.backdrop.flat,
      floorY: renderState.backdrop.floorY,
      glowCenterX: renderState.backdrop.glowCenterX,
      pixelRatio: renderState.backdrop.pixelRatio,
      planarity: renderState.backdrop.planarity,
      stageX: renderState.backdrop.stageX,
      stageZ: renderState.backdrop.stageZ,
      // Frozen and never mutated by the viewer (a new bake publishes new
      // arrays), so the export may hold it as is.
      look: renderState.backdrop.look ?? null,
    },
    bgColor: new Float32Array(renderState.bgColor),
    cameraDistance: renderState.cameraDistance,
    cameraPosition: Array.from(renderState.cameraPosition),
    coveredLeft: renderState.coveredLeft,
    far: renderState.far,
    fogColor: new Float32Array(renderState.fogColor),
    fogDensity: renderState.fogDensity,
    fogFar: renderState.fogFar,
    fogNear: renderState.fogNear,
    fov: renderState.fov,
    highlightTint: renderState.highlightTint,
    ink,
    lightDir: new Float32Array(renderState.lightDir),
    lightingStrength: renderState.lightingStrength,
    modelMatrix: new Float32Array(renderState.modelMatrix),
    mvpMatrix: new Float32Array(renderState.mvpMatrix),
    near: renderState.near,
    pixelRatio: renderState.pixelRatio,
    pointSize: renderState.pointSize,
    pointSizeMax: renderState.pointSizeMax,
    projectionMatrix: new Float32Array(renderState.projectionMatrix),
    shaderQuality: renderState.shaderQuality,
    sizeAttenuation: renderState.sizeAttenuation,
    viewMatrix: new Float32Array(renderState.viewMatrix),
    viewportHeight: renderState.viewportHeight,
    viewportWidth: renderState.viewportWidth,
  };
}

/**
 * What a figure of a view draws its density ink with
 * (`RasterInk`, `utils/webgl-point-rasterizer.js`), as the screen draws it
 * now: the viewer's strength, the mix the view's coloring inks in
 * (`inkMixOf`), the colour map and each cell's position on it for the mix
 * of values (read now, as the screen reads them when it first draws them),
 * and whether no field colours the cells; null when the look is not the ink.
 *
 * @param {object} viewer
 * @param {string} viewId
 * @param {object} presented - `viewer.getPresentedViewState(viewId)`
 * @param {number} pointCount
 */
function figureInkOf(viewer, viewId, presented, pointCount, paperColoring) {
  if (!SHADER_QUALITY_TRAITS[presented.renderState.shaderQuality]?.ink) return null;
  const coloring = viewer.getInkColoring(viewId);
  const mix = inkMixOf(coloring, viewer.getInkMix(), pointCount);
  let values = null;
  if (mix === 'values') {
    const read = coloring.readValues();
    if (!(read instanceof Float32Array) || read.length !== pointCount) {
      throw new TypeError(`Figure export view "${viewId}" published its cells' positions on the color map for another number of cells.`);
    }
    // The figure's own copy: the snapshot owns every array it draws.
    values = new Float32Array(read);
  }
  return {
    strength: viewer.getInkStrength(),
    mix,
    colorMap: mix === 'values' ? (paperColoring ?? coloring).colorMap.map(stop => Array.from(stop)) : null,
    values,
    neutral: coloring.field === 'none',
  };
}

function cloneTypedOwner(owner, cache, Type) {
  const existing = cache.get(owner);
  if (existing !== undefined) return existing;
  const clone = allocateLargeArray(Type, owner.length);
  clone.set(owner);
  cache.set(owner, clone);
  return clone;
}

/**
 * @typedef {'svg'|'pdf'|'png'} FigureExportFormat
 */

/**
 * @typedef {object} FigureExportJob
 * @property {FigureExportFormat} format
 * @property {number|null} dpi
 */

/**
 * @typedef {object} FigureExportOptions
 * @property {FigureExportFormat} format
 * @property {number} width
 * @property {number} height
 * @property {number|null} dpi
 * @property {boolean} [exportAllViews]
 * @property {string} [title]
 * @property {boolean} [includeAxes]
 * @property {boolean} [includeLegend]
 * @property {'right'|'bottom'} [legendPosition]
 * @property {string} [xLabel]
 * @property {string} [yLabel]
 * @property {'white'|'transparent'|'custom'} [background]
 * @property {string} [backgroundColor]
 * @property {string} [fontFamily]
 * @property {number} [fontSizePx]
 * @property {number} [legendFontSizePx]
 * @property {number} [tickFontSizePx]
 * @property {number} [axisLabelFontSizePx]
 * @property {number} [titleFontSizePx]
 * @property {number} [centroidLabelFontSizePx]
 * @property {boolean} [showOrientation]
 * @property {boolean} [depthSort3d]
 * @property {boolean} [emphasizeSelection]
 * @property {number} [selectionMutedOpacity]
 * @property {{ enabled?: boolean; x?: number; y?: number; width?: number; height?: number } | null} [crop]
 * @property {'full-vector'|'optimized-vector'|'hybrid'|null} strategy
 * @property {number|null} optimizedTargetCount
 * @property {FigureExportJob[]} [jobs]
 * @property {AbortSignal} signal
 */

/**
 * The copies one snapshot makes of the arrays its views borrow, by the
 * array copied: views sharing an array share its copy (`cloneTypedOwner`).
 */
function newOwnedCopies() {
  return {
    colors: new WeakMap(),
    drawOrder: new WeakMap(),
    positions: new WeakMap(),
    transparency: new WeakMap(),
  };
}

/**
 * Where a single view's plot stands in its figure and the projection it was
 * drawn with: what a box drawn on a picture of the figure is resolved
 * against (`app/reads/picture-boxes.js`, `highlight.box`), so it holds the
 * cells the picture showed there, under the camera it was drawn with. Null
 * for a figure of several views.
 *
 * @param {object} payload - the figure's last payload
 * @param {{single: {plotRect: {x: number, y: number, width: number, height: number}}|null}} laid - its layout
 * @returns {{viewId: string, plot: {x: number, y: number, width: number, height: number},
 *   source: ReturnType<typeof figureSourceRect>, mvpMatrix: Float32Array,
 *   datasetGeneration: number, geometryGeneration: number, dimensionLevel: number, transparency: Uint8Array}|null}
 *   `plot` in figure pixels; `source`: what of the pane's viewport fills the plot (`plot-fit.js`);
 *   the generations, dimension and transparency: the positions and the visible cells the figure drew
 */
function singleViewFrame(payload, laid) {
  if (laid.single === null) return null;
  const [view] = payload.views;
  const { x, y, width, height } = laid.single.plotRect;
  const { datasetGeneration, geometryGeneration, dimensionLevel } = view.scientificState;
  return {
    viewId: view.id,
    plot: { x, y, width, height },
    source: figureSourceRect({ renderState: view.renderState, crop: payload.options.crop }),
    mvpMatrix: new Float32Array(view.renderState.mvpMatrix),
    datasetGeneration,
    geometryGeneration,
    dimensionLevel,
    transparency: view.data.transparency,
  };
}

/**
 * @param {object} options
 * @param {import('../../../state/core/data-state.js').DataState} options.state
 * @param {object} options.viewer
 * @param {{planFor: (viewId: string) => Promise<import('./components/paga-figure.js').FigurePagaGraph|null>}} options.pagaOverlay -
 *   the PAGA graph's controls (`ui/modules/paga-overlay-controls.js`): each
 *   view's plan as the screen draws it
 * @param {() => Promise<void>} [options.vectorFieldDrawn] - once the vector
 *   field's draw under way has ended (`ui/modules/velocity-overlay-controls.js`
 *   `whenDrawn`); left out by a page that draws none
 * @param {() => void} [options.settleSmoke] - build the smoke cloud on screen
 *   again now when what it is made of changed (`ui/modules/render-controls.js`);
 *   left out by a page that draws none
 * @param {import('../../../../data/data-source-manager.js').DataSourceManager | null} [options.dataSourceManager]
 * @param {() => string|null} [options.shownDatasetName] - the name the
 *   Dataset box shows (`dataset-card.js` `shownName`): an open dataset's, or
 *   synthetic cells' (which no source holds); a figure's file is named by it
 */
export function createFigureExportEngine({ state, viewer, pagaOverlay, vectorFieldDrawn = async () => {}, settleSmoke = () => {}, dataSourceManager = null, shownDatasetName = () => null }) {
  if (typeof pagaOverlay?.planFor !== 'function') {
    throw new TypeError('Figure export draws the PAGA graph the screen draws: it needs the PAGA controls (planFor).');
  }
  /**
   * @returns {{
   *   datasetName: string|null,
   *   datasetId: string|null,
   *   sourceType: string|null,
   *   datasetBaseUrl: string|null,
   *   datasetSourceName: string|null,
   *   datasetSourceUrl: string|null,
   *   datasetCitation: string|null,
   *   datasetUserPath: string|null,
   *   datasetCells: {open: number, of: number, method: string, digest: string}|null
   * }}
  */
  function getDatasetIdentity() {
    const viewerCount = viewer.getPointCount();
    const stateCount = state.pointCount;
    if (
      !Number.isSafeInteger(viewerCount) ||
      viewerCount < 0 ||
      !Number.isSafeInteger(stateCount) ||
      stateCount < 0
    ) {
      throw new TypeError(
        'Figure export requires exact non-negative viewer and state point counts.'
      );
    }
    if (viewerCount !== stateCount) {
      throw new Error(
        `Figure export point-count mismatch: viewer has ${formatCountOf(viewerCount, 'point')} while state has ${stateCount}`
      );
    }
    if (dataSourceManager === null) {
      return {
        datasetName: shownDatasetName(),
        datasetId: null,
        sourceType: null,
        datasetBaseUrl: null,
        datasetSourceName: null,
        datasetSourceUrl: null,
        datasetCitation: null,
        datasetUserPath: null,
        datasetCells: openCellsOf(null, null),
      };
    }
    for (const methodName of [
      'getCurrentMetadata',
      'getCurrentDatasetId',
      'getCurrentSourceType',
      'getCurrentBaseUrl',
      'getStateSnapshot',
    ]) {
      if (typeof dataSourceManager[methodName] !== 'function') {
        throw new TypeError(
          `Figure export data source manager is missing ${methodName}().`
        );
      }
    }
    const meta = dataSourceManager.getCurrentMetadata();
    if (meta !== null && (typeof meta !== 'object' || Array.isArray(meta))) {
      throw new TypeError('Figure export dataset metadata must be an object or null.');
    }
    const dataSourceSnapshot = dataSourceManager.getStateSnapshot();
    if (
      dataSourceSnapshot === null ||
      typeof dataSourceSnapshot !== 'object' ||
      Array.isArray(dataSourceSnapshot)
    ) {
      throw new TypeError('Figure export data source snapshot must be an object.');
    }
    const datasetId = dataSourceManager.getCurrentDatasetId();
    const datasetName = shownDatasetName();
    const sourceType = dataSourceManager.getCurrentSourceType();
    const datasetBaseUrl = dataSourceManager.getCurrentBaseUrl();
    const datasetSourceName = meta?.source?.name ?? null;
    const datasetSourceUrl = meta?.source?.url ?? null;
    const datasetCitation = citationText(meta?.citation);
    const datasetUserPath = dataSourceSnapshot.userPath ?? null;
    const datasetCells = openCellsOf(sourceType, datasetId);

    return {
      datasetName,
      datasetId,
      sourceType,
      datasetBaseUrl,
      datasetSourceName,
      datasetSourceUrl,
      datasetCitation,
      datasetUserPath,
      datasetCells,
    };
  }

  /**
   * The open cells when they are a subsample (`readProvenanceCells`): their
   * count, the dataset's, how they were chosen and their cell-set digest;
   * null when every cell is open.
   */
  function openCellsOf(sourceType, datasetId) {
    const identity = state.cellIdentity;
    if (!identity?.isSubset) return null;
    const annData = sourceType === null ? null : dataSourceManager?.getSource?.(sourceType)?.getAnnDataSource?.(datasetId) ?? null;
    const spec = typeof annData?.getCellSubset === 'function' ? annData.getCellSubset()?.spec ?? null : null;
    return {
      open: identity.n,
      of: identity.nOriginal,
      method: spec === null ? 'subsample' : describeSubsampleMethod(spec),
      digest: identity.digest,
    };
  }

  /**
   * Snapshot every renderer input for one exact presented view. The borrowed
   * viewer owners may be read only inside the synchronous callback; every
   * value that crosses the export's first await is copied here.
   *
   * @param {string} viewId
   * @param {number} datasetGeneration
   * @param {boolean} captureLegend
   * @param {object} ownedCopies
   * @param {boolean} grantedAntialiasing
   * @param {object|null} vectorField - the vector field the view shows
   *   (`readFigureVectorFields`), drawn as arrows on a grid
   * @param {object|null} paga - the PAGA graph the view draws
   *   (`readFigurePagaGraphs`), drawn as the screen draws it
   * @param {import('./components/smoke-figure.js').FigureSmoke|null} smoke -
   *   the smoke cloud the view shows in place of its points, edges and
   *   centroid points (`figureSmokeOf`); the caller hands no vector field and
   *   no PAGA graph with one
   * @param {Float32Array|null} paper - the paper the figure has of its own
   *   (`ownFigurePaper`): a gene's scale starts where it asks
   * @param {AbortSignal} signal
   */
  function getViewSnapshot(
    viewId,
    datasetGeneration,
    captureLegend,
    ownedCopies,
    grantedAntialiasing,
    vectorField,
    paga,
    smoke,
    paper,
    signal
  ) {
    throwIfFigureExportAborted(signal);
    const vid = assertFigureExportViewId(viewId);
    const centroids = state.getCentroidsForView(vid);
    throwIfFigureExportAborted(signal);
    if (centroids === null) {
      throw new Error(`Figure export has no state context for view "${vid}".`);
    }

    const { positions: centroidPositions, colors: centroidColors, labels: centroidLabels } = centroids;
    if (!Array.isArray(centroidLabels)) {
      throw new TypeError(
        `Figure export centroid labels for view "${vid}" must be an array.`
      );
    }
    const centroidLabelTexts = centroidLabels.map((entry, index) => {
        if (entry === null || typeof entry !== 'object') {
          throw new TypeError(
            `Figure export centroid label ${index} for view "${vid}" must be an object.`
          );
        }
        const elText = entry?.el?.textContent;
        const rawText = entry?.text;
        const text = elText ?? rawText;
        if (typeof text !== 'string') {
          throw new TypeError(
            `Figure export centroid label ${index} for view "${vid}" must publish text.`
          );
        }
        return text;
      });
    const centroidLabelCells = centroidLabels.map(entry => entry.cells ?? 0);
    throwIfFigureExportAborted(signal);
    const centroidFlags = viewer.getCentroidFlags(vid);
    throwIfFigureExportAborted(signal);
    if (
      centroidFlags === null ||
      typeof centroidFlags !== 'object' ||
      typeof centroidFlags.points !== 'boolean' ||
      typeof centroidFlags.labels !== 'boolean'
    ) {
      throw new TypeError(
        `Figure export centroid flags for view "${vid}" are incomplete.`
      );
    }

    if (
      typeof viewer.withBorrowedViewData !== 'function' ||
      typeof viewer.getPresentedViewState !== 'function' ||
      typeof viewer.getFigureConnectivityEdges !== 'function'
    ) {
      throw new TypeError(
        'Figure export requires exact borrowed data, presented-view state and shown-edge APIs.'
      );
    }
    if (
      typeof state.getViewDimensionLevel !== 'function' ||
      typeof state.getViewLayoutKey !== 'function' ||
      typeof state.getFieldForView !== 'function' ||
      typeof state.getFilterSummaryForView !== 'function' ||
      typeof state.getLegendModel !== 'function' ||
      typeof state.representationNameOf !== 'function' ||
      typeof state.componentNamesOf !== 'function' ||
      typeof state.dimensionManager?.getNormTransform !== 'function' ||
      typeof state.dimensionManager?.getLayout !== 'function'
    ) {
      throw new TypeError(
        'Figure export state is missing exact scientific snapshot methods.'
      );
    }

    const stateDimensionLevel = state.getViewDimensionLevel(vid);
    const stateLayoutKey = state.getViewLayoutKey(vid);
    // Export is unavailable while a view shows no layout (`figure-export-ui.js`).
    if (stateDimensionLevel === null) {
      throw new Error(`View "${vid}" shows no layout: it has no figure to export.`);
    }
    throwIfFigureExportAborted(signal);
    const field = state.getFieldForView(vid);
    throwIfFigureExportAborted(signal);
    if (
      field !== null &&
      (typeof field !== 'object' || Array.isArray(field))
    ) {
      throw new TypeError(
        `Figure export field for view "${vid}" must be an object or null.`
      );
    }
    const fieldKey = field === null ? null : field.key;
    if (fieldKey !== null && typeof fieldKey !== 'string') {
      throw new TypeError(
        `Figure export field key for view "${vid}" must be a string or null.`
      );
    }
    const fieldKind = field === null ? null : field.kind;
    if (fieldKind !== null && typeof fieldKind !== 'string') {
      throw new TypeError(
        `Figure export field kind for view "${vid}" must be a string or null.`
      );
    }
    // Each view owns its filters: a grid export must be able to say which
    // panel a restriction applies to, and only this per-view read can.
    const filters = state.getFilterSummaryForView(vid);
    throwIfFigureExportAborted(signal);
    if (
      !Array.isArray(filters) ||
      filters.some((line) => typeof line !== 'string')
    ) {
      throw new TypeError(
        `Figure export filters for view "${vid}" must be an array of strings.`
      );
    }
    let legendModel = null;
    if (captureLegend && field !== null) {
      const borrowedLegendModel = state.getLegendModel(field, paper === null ? {} : { background: paper });
      throwIfFigureExportAborted(signal);
      legendModel = cloneOwnedLegendValue(
        borrowedLegendModel,
        `Figure export legend for view "${vid}"`
      );
    }
    const normTransform = state.dimensionManager.getNormTransform(
      stateLayoutKey
    );
    const layout = state.dimensionManager.getLayout(stateLayoutKey);
    const embedding = {
      name: state.representationNameOf(layout),
      components: state.componentNamesOf(layout),
    };
    throwIfFigureExportAborted(signal);
    requireDisplayTransform(normTransform, `The transform of view "${vid}"`);

    const presented = viewer.getPresentedViewState(vid);
    throwIfFigureExportAborted(signal);
    if (
      presented === null ||
      typeof presented !== 'object' ||
      presented.dimensionLevel !== stateDimensionLevel
    ) {
      throw new Error(
        `Figure export presented dimension for view "${vid}" changed during snapshot.`
      );
    }

    const paperColoring = paper === null ? null : state.coloringOnBackground(vid, paper);
    return viewer.withBorrowedViewData(vid, (borrowed) => {
      throwIfFigureExportAborted(signal);
      if (
        borrowed === null ||
        typeof borrowed !== 'object' ||
        !Number.isSafeInteger(borrowed.pointCount) ||
        borrowed.pointCount < 0 ||
        borrowed.dimensionLevel !== stateDimensionLevel ||
        borrowed.geometryGeneration !== presented.geometryGeneration
      ) {
        throw new Error(
          `Figure export view "${vid}" changed while its atomic snapshot was built.`
        );
      }
      if (
        !(borrowed.positions instanceof Float32Array) ||
        !(borrowed.colors instanceof Uint8Array) ||
        !(borrowed.transparency instanceof Uint8Array) ||
        borrowed.positions.length !==
          borrowed.pointCount * stateDimensionLevel ||
        borrowed.colors.length !== borrowed.pointCount * 4 ||
        borrowed.transparency.length !== borrowed.pointCount
      ) {
        throw new TypeError(
          `Figure export view "${vid}" published incomplete borrowed arrays.`
        );
      }

      const pointCount = borrowed.pointCount;
      if (vectorField !== null && vectorField.vectors.length !== pointCount * stateDimensionLevel) {
        throw new Error(
          `Figure export view "${vid}" changed while its vector field was read.`
        );
      }
      const positions = cloneTypedOwner(
        borrowed.positions,
        ownedCopies.positions,
        Float32Array
      );
      // The connectivity edges between the cells the figure draws
      // (`components/connectivity-figure.js`); the smoke cloud is drawn
      // without them.
      const edges = smoke === null ? figureEdgesOf(viewer.getFigureConnectivityEdges(vid)) : null;
      const colors = paperColoring === null
        ? cloneTypedOwner(borrowed.colors, ownedCopies.colors, Uint8Array)
        : paperColoring.colorsOf(borrowed.colors);
      const transparency = cloneTypedOwner(
        borrowed.transparency,
        ownedCopies.transparency,
        Uint8Array
      );
      // The pane's draw order, so the figure overlaps translucent points
      // exactly as the pane does.
      const drawOrder = borrowed.drawOrder === null
        ? null
        : cloneTypedOwner(borrowed.drawOrder, ownedCopies.drawOrder, Uint32Array);
      return {
        data: {
          positions,
          colors,
          transparency,
          pointCount,
          centroidPositions: centroidPositions === null
            ? null
            : new Float32Array(centroidPositions),
          centroidColors: centroidColors === null
            ? null
            : new Uint8Array(centroidColors),
          centroidLabelTexts,
          centroidLabelCells,
          centroidFlags: {
            points: smoke === null && centroidFlags.points,
            labels: centroidFlags.labels,
          },
          vectorField,
          paga,
          edges,
          smoke,
          // The images under the cells; the viewer gives none with the smoke cloud.
          tissueImages: figureTissueImagesOf(viewer, vid),
        },
        renderState: cloneRenderState(
          presented.renderState,
          grantedAntialiasing,
          figureInkOf(viewer, vid, presented, pointCount, paperColoring),
          `Figure export render state for "${vid}"`
        ),
        cameraState: cloneCameraState(
          presented.cameraState,
          `Figure export camera state for "${vid}"`
        ),
        scientificState: {
          datasetGeneration,
          dimensionLevel: stateDimensionLevel,
          drawOrder,
          embedding,
          fieldKey,
          fieldKind,
          filters: [...filters],
          geometryGeneration: borrowed.geometryGeneration,
          legendModel,
          // Of a micrometer in the drawn space, where the view carries a scale bar (`components/scale-bar.js`).
          micrometerLength: viewer.getPresentedScaleBarLength(vid),
          normTransform: displayTransform(normTransform.center, normTransform.scale, normTransform.turned === true),
          // How much larger the cells read are drawn while some are not
          // (`rendering/read-cell-layer.js`).
          readScale: figureReadScale({
            positions,
            dimension: stateDimensionLevel,
            probes: borrowed.readProbes,
            transparency,
            renderState: presented.renderState,
          }),
        },
      };
    });
  }

  /**
   * What `read` answers of the views `viewIdsNow` names, all of one state of
   * the page: begun once every view is whole, and begun again when they
   * changed under it (one was turned over, another embedding shown, another
   * vector field chosen), also when that is what made it fail.
   *
   * @template T
   * @param {() => string[]} viewIdsNow
   * @param {(viewIds: string[]) => Promise<T>} read
   * @param {AbortSignal|null} signal
   * @returns {Promise<{read: T, current: () => boolean}>} `current`: whether
   *   the views are still those it was read of: asked in the turn they are taken
   */
  async function readBesideViews(viewIdsNow, read, signal) {
    const sourcesNow = () => {
      const viewIds = viewIdsNow();
      return {
        viewIds,
        changes: viewsChangesBegun(),
        dataset: state.getDatasetGeneration(),
        vectorField: readShownVectorFieldOverlay(typeof document === 'undefined' ? null : document),
        shown: viewIds.map(viewId => [state.getViewLayoutKey(viewId), viewer.getPresentedViewState(viewId).geometryGeneration]),
      };
    };
    for (;;) {
      const sources = await takeViewsWhole(sourcesNow, signal);
      const current = () => viewsSteady() === null && sameJson(sourcesNow(), sources);
      try {
        const answer = await read(sources.viewIds);
        if (current()) return { read: answer, current };
      } catch (error) {
        throwIfFigureExportAborted(signal);
        if (current()) throw error;
      }
    }
  }

  /**
   * The vector field each view shows, as a figure draws it
   * (`components/vector-field-figure.js`): the field the overlay shows, for
   * every view the screen draws it in (`viewer.isVectorFieldDrawnIn`), with
   * the overlay's color scheme. A view of another embedding, or one whose
   * draw failed, draws none, as on screen.
   *
   * @param {string[]} viewIds
   * @param {AbortSignal} signal
   * @returns {Promise<Map<string, object>>}
   */
  async function readFigureVectorFields(viewIds, signal) {
    const fields = new Map();
    const shown = readShownVectorFieldOverlay(typeof document === 'undefined' ? null : document);
    if (shown === null) return fields;
    // Another embedding, a section turned over: the screen draws the field again once it is read there.
    await awaitFigureExportAbortable(signal, vectorFieldDrawn());
    throwIfFigureExportAborted(signal);
    const field = state.getAvailableVectorFields().find(each => each.id === shown.fieldId);
    if (field === undefined) {
      throw new Error(`Figure export cannot find the vector field "${shown.fieldId}" the overlay shows.`);
    }
    const manager = state.getVectorFieldManager();
    for (const vid of viewIds) {
      const layoutKey = state.getViewLayoutKey(vid);
      // A view the screen draws no field in draws none: another embedding, or a draw that failed.
      if (!field.layoutKeys.includes(layoutKey) || !viewer.isVectorFieldDrawnIn(vid)) continue;
      const data = await awaitFigureExportAbortable(signal, manager.loadField(field.id, layoutKey));
      throwIfFigureExportAborted(signal);
      const transform = state.dimensionManager.getNormTransform(layoutKey);
      fields.set(vid, Object.freeze({
        label: field.label,
        colormapId: shown.colormapId,
        vectors: data.vectors,
        maxMagnitude: data.maxMagnitude,
        // The embedding's own units: render space over its scale.
        unitsPerRender: 1 / transform.scale,
      }));
    }
    return fields;
  }

  /**
   * The PAGA graph each view draws, as a figure draws it
   * (`components/paga-figure.js`): the plan the PAGA controls handed the
   * viewer for that view (`planFor`, once their draw under way has ended),
   * while the view still shows the layout and dimension it was made for. A
   * view the screen draws no graph in draws none, as on screen.
   *
   * @param {string[]} viewIds
   * @param {AbortSignal|null} signal
   * @returns {Promise<Map<string, import('./components/paga-figure.js').FigurePagaGraph>>}
   */
  async function readFigurePagaGraphs(viewIds, signal) {
    const graphs = new Map();
    for (const vid of viewIds) {
      const graph = await awaitFigureExportAbortable(signal, pagaOverlay.planFor(vid));
      throwIfFigureExportAborted(signal);
      if (graph === null) continue;
      if (graph.plan.layoutKey !== state.getViewLayoutKey(vid) || graph.plan.dimension !== state.getViewDimensionLevel(vid)) continue;
      graphs.set(vid, graph);
    }
    return graphs;
  }

  /**
   * Export the current figure.
   *
   * @param {FigureExportOptions} options
   * @param {{save?: ((blob: Blob, filename: string) => void)|null}} [to] - `save` takes the file; null: the browser's download
   */
  async function exportFigure(options, to) {
    let exactOptions = null;
    try {
      exactOptions = assertFigureExportSingleRequest(options);
      const results = await runExport(
        exactOptions,
        [{ format: exactOptions.format, dpi: exactOptions.dpi }],
        to
      );
      return results[0];
    } catch (error) {
      if (
        exactOptions !== null &&
        isFigureExportSignalAborted(exactOptions.signal)
      ) {
        throw error;
      }
      throw reportFigureExportFailure(error);
    }
  }

  /**
   * Export multiple figures sequentially (batch export).
   *
   * @param {FigureExportOptions} options
   * @param {{save?: ((blob: Blob, filename: string) => void)|null}} [to] - As `exportFigure`'s
   * @returns {Promise<Array<{ format: FigureExportFormat; filename: string; metadata: any }>>}
   */
  async function exportFigures(options, to) {
    let exactOptions = null;
    try {
      exactOptions = assertFigureExportBatchRequest(options);
      return await runExport(exactOptions, exactOptions.jobs, to);
    } catch (error) {
      if (
        exactOptions !== null &&
        isFigureExportSignalAborted(exactOptions.signal)
      ) {
        throw error;
      }
      throw reportFigureExportFailure(error);
    }
  }

  /**
   * The highlighted cells a figure draws, read now: the page's highlight
   * (its own copy), the name of the page it is of (the figure's legend names
   * it, `utils/highlight-legend.js`), and how many are highlighted.
   *
   * @param {AbortSignal|null} signal
   * @returns {{highlightArray: Uint8Array|null, pageName: string|null, totalCount: number}}
   */
  function figureSelection(signal) {
    if (
      typeof state.getTotalHighlightedCellCount !== 'function' ||
      typeof state.getActivePage !== 'function'
    ) {
      throw new TypeError(
        'Figure export state is missing exact highlight snapshot methods.'
      );
    }
    const totalHighlighted = state.getTotalHighlightedCellCount();
    throwIfFigureExportAborted(signal);
    if (
      !Number.isSafeInteger(totalHighlighted) ||
      totalHighlighted < 0
    ) {
      throw new TypeError(
        'Figure export highlight count must be an exact non-negative integer.'
      );
    }
    let highlightArray = null;
    if (totalHighlighted > 0) {
      const highlightOwner = state.highlightArray;
      const highlightPointCount = state.pointCount;
      throwIfFigureExportAborted(signal);
      if (
        !(highlightOwner instanceof Uint8Array) ||
        highlightOwner.length !== highlightPointCount
      ) {
        throw new TypeError(
          'Figure export highlights must own one Uint8 value per point.'
        );
      }
      highlightArray = new Uint8Array(highlightOwner);
    }
    // The page whose cells are drawn highlighted: the figure's legend names
    // it (`utils/highlight-legend.js`).
    const highlightPageName = totalHighlighted > 0
      ? String(state.getActivePage()?.name ?? '')
      : null;
    return {
      highlightArray,
      pageName: highlightPageName,
      totalCount: totalHighlighted,
    };
  }

  /**
   * What a figure is asked of: the dataset and the view in focus now, or
   * the view named (`alone`: never a grid).
   *
   * @param {string|null} viewId
   * @param {AbortSignal|null} signal
   */
  function askedOf(viewId, signal) {
    throwIfFigureExportAborted(signal);
    const asked = {
      dataset: getDatasetIdentity(),
      viewId: assertFigureExportViewId(viewId ?? state.getActiveViewId()),
      alone: viewId !== null,
    };
    throwIfFigureExportAborted(signal);
    return asked;
  }

  /**
   * One file per job of the views as they are now, of one state of them,
   * that of the dataset and the view it is asked for: begun again when the
   * smoke cloud it draws changed meanwhile (`whileSmokeHolds`).
   *
   * @param {object} options An exact request (`assertFigureExportSingleRequest` / `…BatchRequest`)
   * @param {Array<{format: FigureExportFormat, dpi: number|null}>} jobs
   * @param {{viewId?: string|null, progress?: {start: () => void, job: (index: number, format: string) => void}|null}} [how]
   */
  async function renderStaged(options, jobs, { viewId = null, progress = null } = {}) {
    const asked = askedOf(viewId, options.signal);
    return whileSmokeHolds(async () => renderSnapshot(await takeSnapshot(options, asked), options, jobs, progress));
  }

  /**
   * The views a figure draws, as they are once whole: the panels' own copies
   * of what the screen shows, the figure's provenance and what its file is
   * named by. What is drawn of it later (`renderSnapshot`) is of this moment,
   * at whatever size.
   *
   * @param {object} options An exact request (`assertFigureExportSingleRequest` / `…BatchRequest`)
   * @param {ReturnType<typeof askedOf>} of
   */
  async function takeSnapshot(options, { dataset: asked, viewId, alone }) {
    const signal = options.signal;
    const exportAllViews = options.exportAllViews;
    if (typeof state.getDatasetGeneration !== 'function') {
      throw new TypeError(
        'Figure export requires DataState.getDatasetGeneration().'
      );
    }

    /** The views the figure draws as the page stands: of the dataset and the view it was asked for. */
    const viewsNow = () => {
      const shown = getDatasetIdentity();
      throwIfFigureExportAborted(signal);
      if (['datasetId', 'sourceType', 'datasetBaseUrl'].some(key => shown[key] !== asked[key])) {
        throw Object.assign(new Error('Another dataset was opened before the figure was drawn.'), { code: 'figure-dataset-replaced' });
      }
      const liveViewLabel = viewer.getLiveViewLabel();
      throwIfFigureExportAborted(signal);
      assertFigureExportViewId(liveViewLabel, 'Figure export live view label');
      const borrowedSnapshotViews = viewer.getSnapshotViews();
      throwIfFigureExportAborted(signal);
      const snapshotViews = borrowedSnapshotViews.map((view, index) => {
        if (
          view === null ||
          typeof view !== 'object' ||
          typeof view.id !== 'string' ||
          view.id.length === 0 ||
          typeof view.label !== 'string' ||
          view.label.length === 0
        ) {
          throw new TypeError(
            `Figure export snapshot descriptor ${index} must publish exact id and label strings.`
          );
        }
        // The name it was given (`view.rename`): its panel's title.
        return { id: view.id, label: view.label, name: viewer.getViewName(view.id) };
      });
      const liveView = { id: LIVE_VIEW_ID, label: liveViewLabel, name: viewer.getViewName(LIVE_VIEW_ID) };
      throwIfFigureExportAborted(signal);
      const viewLayout = viewer.getViewLayout();
      throwIfFigureExportAborted(signal);
      const wantsGrid = !alone && exportAllViews && viewLayout.mode === 'grid';
      if (wantsGrid) {
        const views = [...(viewLayout.liveViewHidden ? [] : [liveView]), ...snapshotViews];
        if (views.length === 0) {
          throw new Error('Figure export grid contains no published views.');
        }
        return { views, wantsGrid };
      }
      const view = viewId === LIVE_VIEW_ID ? liveView : snapshotViews.find(each => each.id === viewId);
      if (view === undefined) {
        throw Object.assign(new Error('The view was closed before its figure was drawn.'), { code: 'figure-view-closed' });
      }
      return { views: [view], wantsGrid };
    };

    // Multisampling is fixed when the browser creates the viewer's drawing
    // buffer, and the user can turn it off. The figure must be rasterized with
    // the value the viewer was *granted*, so it travels with the snapshot like
    // every other renderer input.
    if (typeof viewer.getAntialiasing !== 'function') {
      throw new TypeError(
        'Figure export requires viewer.getAntialiasing().'
      );
    }
    const grantedAntialiasing = viewer.getAntialiasing();
    throwIfFigureExportAborted(signal);
    if (typeof grantedAntialiasing !== 'boolean') {
      throw new TypeError(
        'Figure export requires an exact granted-antialiasing boolean.'
      );
    }

    // What has to be read is read first: the vector field each panel shows
    // (the reader's arrays are shared and fixed for these cells), then the
    // PAGA graph each draws, as the screen draws it.
    const readOverlays = () => readBesideViews(() => viewsNow().views.map(view => view.id), async viewIds => ({
      vectorFields: await readFigureVectorFields(viewIds, signal),
      pagaGraphs: await readFigurePagaGraphs(viewIds, signal),
    }), signal);
    let overlays = await readOverlays();
    while (!overlays.current()) overlays = await readOverlays();
    // Nothing waits from here until every view is copied: the figure is of
    // this one turn of the page.
    const { vectorFields, pagaGraphs } = overlays.read;
    const { views, wantsGrid } = viewsNow();
    const {
      datasetName,
      datasetId,
      sourceType,
      datasetBaseUrl,
      datasetSourceName,
      datasetSourceUrl,
      datasetCitation,
      datasetUserPath,
      datasetCells,
    } = getDatasetIdentity();
    throwIfFigureExportAborted(signal);
    const datasetGeneration = state.getDatasetGeneration();
    throwIfFigureExportAborted(signal);
    if (!Number.isSafeInteger(datasetGeneration) || datasetGeneration < 0) {
      throw new TypeError(
        'Figure export requires an exact non-negative dataset generation.'
      );
    }

    const ownedCopies = newOwnedCopies();
    // The smoke cloud, shown in one view and in place of all else it draws of
    // its cells: no overlay and no highlighted cell is drawn with it.
    settleSmoke();
    const smoke = figureSmokeOf(viewer);
    const selection = smoke === null ? figureSelection(signal) : NOTHING_HIGHLIGHTED;
    const payloadViews = [];
    for (const view of views) {
      throwIfFigureExportAborted(signal);
      const snapshot = getViewSnapshot(
        view.id,
        datasetGeneration,
        options.includeLegend,
        ownedCopies,
        grantedAntialiasing,
        smoke === null ? vectorFields.get(view.id) ?? null : null,
        smoke === null ? pagaGraphs.get(view.id) ?? null : null,
        smoke,
        ownFigurePaper(options.background, options.backgroundColor),
        signal
      );
      // The legend lists what the figure draws: the muted cells of one that
      // emphasizes its highlighted cells, the cells without a value.
      if (snapshot.scientificState.legendModel !== null) {
        const cells = {
          colors: snapshot.data.colors,
          transparency: snapshot.data.transparency,
          emphasized: options.emphasizeSelection === true && selection.totalCount > 0 ? selection.highlightArray : null,
          highlightedColorsShown: SHADER_QUALITY_TRAITS[snapshot.renderState.shaderQuality].ink,
        };
        snapshot.scientificState.legendModel = drawnLegendModel(snapshot.scientificState.legendModel, cells, {
          missing: drawsMissing(state.getFieldForView(view.id), cells),
          ground: groundUnderCells(
            figurePaperRenderState(snapshot.renderState, options.background, options.backgroundColor).bgColor,
            snapshot.data.tissueImages
          ),
        });
      }
      payloadViews.push({
        id: view.id,
        label: view.label,
        name: view.name,
        ...snapshot,
      });
      throwIfFigureExportAborted(signal);
    }

    // Provenance describes every exported panel, not the active one. A grid
    // stamped with one view's field and filters attributes that panel's
    // scientific state to the whole figure, which is a false claim in a
    // published figure. Each record is read out of the panel's own atomic
    // snapshot, so the metadata cannot describe a view the figure does not
    // draw.
    const provenanceViews = payloadViews.map((view) => ({
      id: view.id,
      label: view.label,
      name: view.name,
      fieldKey: view.scientificState.fieldKey,
      fieldKind: view.scientificState.fieldKind,
      filters: [...view.scientificState.filters],
      vectorField: view.data.vectorField === null ? null : view.data.vectorField.label,
      paga: view.data.paga === null ? null : pagaProvenance(view.data.paga),
      edges: view.data.edges === null ? null : edgesProvenance(view.data.edges),
      smoke: view.data.smoke !== null,
      tissueImage: view.data.tissueImages?.strength ?? null,
    }));
    // The filename may name a color field only when every panel carries it.
    const exportedFieldKeys = new Set(
      provenanceViews.map((view) => view.fieldKey)
    );
    const filenameFieldKey = exportedFieldKeys.size === 1
      ? provenanceViews[0].fieldKey
      : null;

    // A grid figure keeps the arrangement the person sees (the viewer's
    // rule for the area its panes are shown in, `getPresentedGridColumns`).
    const gridColumns = views.length > 1 ? presentedGridColumns() : 1;
    const drawn = {
      gridColumns,
      meta: {
        exportedAt: new Date().toISOString(),
        exporter: {
          name: 'Cellucid',
          website: 'https://cellucid.com'
        },
        datasetName,
        datasetId,
        sourceType,
        datasetBaseUrl,
        datasetSourceName,
        datasetSourceUrl,
        datasetCitation,
        datasetUserPath,
        datasetCells,
        views: provenanceViews,
      },
      selection,
      views: payloadViews,
    };
    throwIfFigureExportAborted(signal);
    return {
      drawn,
      datasetName,
      filenameFieldKey,
      // A named view's file is named by its name.
      fileViewLabel: wantsGrid ? 'multiview' : (views[0].name ?? views[0].label),
    };
  }

  /**
   * One file per job of a snapshot (`takeSnapshot`), at the size and in the
   * style `options` ask: the one renderer behind a download (`runExport`), a
   * picture returned to its caller (`renderFigure`) and a panel of a page
   * (`captureView`). `progress` hears the rendering start and each job.
   *
   * @param {Awaited<ReturnType<typeof takeSnapshot>>} snapshot
   * @param {object} options The exact request the snapshot was taken for, or that at another size
   * @param {Array<{format: FigureExportFormat, dpi: number|null}>} jobs
   * @param {{start: () => void, job: (index: number, format: string) => void}|null} [progress]
   */
  async function renderSnapshot({ drawn, datasetName, filenameFieldKey, fileViewLabel }, options, jobs, progress = null) {
    const signal = options.signal;
    throwIfFigureExportAborted(signal);
    progress?.start();
    const payloadBase = { width: options.width, height: options.height, title: options.title, ...drawn };
    const ts = fileTimestamp();
    const needsMultiplePng = jobs.filter((j) => j.format === 'png').length > 1;

    /** @type {{ renderFigureToSvgBlob?: Function } | null} */
    let svgRenderer = null;
    /** @type {{ renderFigureToPngBlob?: Function } | null} */
    let pngRenderer = null;
    /** @type {{ blob: Blob; filename: string; result: { format: FigureExportFormat; filename: string; metadata: any } }[]} */
    const staged = [];
    let lastPayload = null;
    // A PDF is the SVG's: the two of one download are drawn once.
    /** @type {Blob|null} */
    let svg = null;

    for (let idx = 0; idx < jobs.length; idx++) {
      const job = jobs[idx];
      const format = job.format;
      const dpi = job.dpi;
      progress?.job(idx, format);

      const drawnAs = format === 'pdf' ? 'svg' : format;
      const payload = {
        ...payloadBase,
        format: drawnAs,
        dpi,
        options: createFigureExportPayloadOptions(options, drawnAs),
      };
      assertFigureExportPayload(payload);
      lastPayload = payload;
      throwIfFigureExportAborted(signal);

      if (drawnAs === 'svg') {
        if (!svgRenderer) {
          svgRenderer = await awaitFigureExportAbortable(
            signal,
            loadAppCode(() => import('./renderers/svg-renderer.js'))
          );
          throwIfFigureExportAborted(signal);
        }
        svg ??= await awaitFigureExportAbortable(
          signal,
          svgRenderer.renderFigureToSvgBlob({ payload, signal })
        );
        throwIfFigureExportAborted(signal);
        if (!(svg instanceof Blob) || svg.type !== 'image/svg+xml') {
          throw new TypeError(
            'SVG renderer must publish exactly one image/svg+xml Blob.'
          );
        }
        const blob = format === 'svg' ? svg : (await pdfOfFigure(svg, { signal })).file;
        const filename = buildExportFilename({
          datasetName,
          fieldKey: filenameFieldKey,
          viewLabel: fileViewLabel,
          variant: null,
          ext: format,
          timestamp: ts
        });
        staged.push({
          blob,
          filename,
          result: { format, filename, metadata: payloadBase.meta },
        });
      } else {
        if (!pngRenderer) {
          pngRenderer = await awaitFigureExportAbortable(
            signal,
            loadAppCode(() => import('./renderers/png-renderer.js'))
          );
          throwIfFigureExportAborted(signal);
        }
        const blob = await awaitFigureExportAbortable(
          signal,
          pngRenderer.renderFigureToPngBlob({ payload, signal })
        );
        throwIfFigureExportAborted(signal);
        if (!(blob instanceof Blob) || blob.type !== 'image/png') {
          throw new TypeError(
            'PNG renderer must publish exactly one image/png Blob.'
          );
        }
        const variant = needsMultiplePng ? `dpi${dpi}` : null;
        const filename = buildExportFilename({
          datasetName,
          fieldKey: filenameFieldKey,
          viewLabel: fileViewLabel,
          variant,
          ext: 'png',
          timestamp: ts
        });
        staged.push({
          blob,
          filename,
          result: { format: 'png', filename, metadata: payloadBase.meta },
        });
      }
    }
    // A single view's plot as its layout lays it out (`utils/layout.js`, the
    // one both renderers draw): within a box, or filling a width.
    const laid = computeFigureLayout(lastPayload);
    const plot = laid.single === null ? null : { width: laid.single.plotRect.width, height: laid.single.plotRect.height };
    // A legend asked beside the plot that stands below it to keep the figure to its width.
    const legendMovedBelow = laid.single !== null && laid.single.legendMovedBelow === true;
    const namesLeftOut = figurePlotsOf(lastPayload, laid, figureStyleOf(lastPayload)).reduce((sum, { centroidLabels }) => sum + centroidLabels.leftOut, 0);
    const { totalWidth, totalHeight } = laid.single ?? laid.grid;
    return { staged, size: { width: totalWidth, height: totalHeight }, plot, frame: singleViewFrame(lastPayload, laid), legendMovedBelow, namesLeftOut, datasetName, filenameFieldKey, viewLabel: fileViewLabel, timestamp: ts };
  }

  /**
   * The columns of the grid on screen: what a grid figure is arranged in.
   * @returns {number}
   */
  function presentedGridColumns() {
    if (typeof viewer.getRestingLayout !== 'function') {
      throw new TypeError('A grid figure requires viewer.getRestingLayout().');
    }
    const layout = viewer.getRestingLayout();
    if (layout === null || !layout.gridMultiview) {
      throw new Error('A grid figure is drawn while the views are shown in a grid; the grid is not laid out.');
    }
    return layout.cols;
  }

  /** Render the jobs and hand them over: one file, or several in one ZIP archive. */
  async function runExport(options, jobs, { save = null } = {}) {
    const signal = options.signal;
    const notifications = notices;
    // Set once the snapshot is taken and rendering starts: a failure before
    // that is reported by the caller (`exportFigure`), as one of the request.
    let notifId = null;
    const progress = {
      start: () => {
        notifId ??= notifications.loading('Export the figure', { category: 'render', step: 'Preparing the figure' });
      },
      // Of several files, how many are drawn says how far it is; one file has no share until it is drawn.
      job: (idx, format) => {
        notifications.updateProgress(notifId, jobs.length === 1 ? null : (100 * idx) / jobs.length, {
          step: `Drawing the ${format.toUpperCase()}`,
          amount: jobs.length === 1 ? null : `${idx} of ${formatCountOf(jobs.length, 'file')} drawn`,
        });
      },
    };

    try {
      const { staged: stagedDownloads, size, datasetName, filenameFieldKey, viewLabel, timestamp } = await renderStaged(options, jobs, { progress });
      const results = [];
      let deliveryBlob;
      let deliveryFilename;
      if (stagedDownloads.length === 1) {
        deliveryBlob = stagedDownloads[0].blob;
        deliveryFilename = stagedDownloads[0].filename;
      } else {
        deliveryBlob = await createFigureExportZip(
          stagedDownloads.map(entry => ({
            filename: entry.filename,
            blob: entry.blob,
          })),
          { signal }
        );
        throwIfFigureExportAborted(signal);
        if (deliveryBlob.type !== 'application/zip') {
          throw new TypeError(
            'Figure export batch archive must be exactly application/zip.'
          );
        }
        deliveryFilename = buildExportFilename({
          datasetName,
          fieldKey: filenameFieldKey,
          viewLabel,
          variant: 'batch',
          ext: 'zip',
          timestamp
        });
      }
      throwIfFigureExportAborted(signal);
      if (save === null) downloadBlob(deliveryBlob, deliveryFilename, { signal });
      else save(deliveryBlob, deliveryFilename);
      results.push(...stagedDownloads.map(entry => entry.result));

      const exported = results.length === 1 ? 'Exported 1 file' : `Exported ${formatCountOf(results.length, 'file')} in one ZIP archive`;
      // A figure its legend, its title or its plots' least size make larger than asked says so (`utils/layout.js`).
      const larger = options.sizeOf === 'figure' && (size.width > options.width || (options.height !== null && size.height > options.height));
      notifications.complete(notifId, larger ? `${exported}: ${figureSizeText(size)}, larger than asked` : exported, { announce: true });
      return results;
    } catch (err) {
      if (notifId === null) throw err;
      if (isFigureExportSignalAborted(signal)) {
        notifications.dismiss(notifId);
        throw err;
      }
      throw reportFigureExportFailure(err, {
        notifications,
        notificationId: notifId,
      });
    }
  }

  /**
   * Render one figure and return it, without downloading it or telling the
   * person: a picture an agent reads, a step's picture in a report, a panel
   * of a page. The same snapshot and renderer as a download.
   *
   * @param {FigureExportOptions} options An exact single request
   * @param {{viewId?: string|null}} [how] The view to draw (default: the active one)
   * @returns {Promise<{ blob: Blob; filename: string; metadata: any; size: { width: number; height: number }; plot: { width: number; height: number }|null,
   *   frame: ReturnType<typeof singleViewFrame>, legendMovedBelow: boolean, namesLeftOut: number }>}
   *   `size`: the whole figure's, in figure pixels, larger than asked where its plots, title or
   *   legend need it. `plot`: a single view's plot size in the figure, in figure pixels
   *   (1/96 inch); null for a grid. `frame`: where that plot stands and the
   *   projection it was drawn with (`singleViewFrame`). `legendMovedBelow`: the legend asked
   *   beside the plot stands below it, to keep the figure to its width. `namesLeftOut`: the
   *   names over groups that find no room in it
   */
  async function renderFigure(options, { viewId = null } = {}) {
    const exactOptions = assertFigureExportSingleRequest(options);
    return pictureOf(await renderStaged(exactOptions, [{ format: exactOptions.format, dpi: exactOptions.dpi }], { viewId }));
  }

  /** The one file of a single request, as its caller is given it. */
  function pictureOf({ staged, size, plot, frame, legendMovedBelow, namesLeftOut }) {
    return { blob: staged[0].blob, filename: staged[0].filename, metadata: staged[0].result.metadata, size, plot, frame, legendMovedBelow, namesLeftOut };
  }

  /**
   * One view as it is now, kept to be drawn at any size later: a panel of a
   * page is laid out again when the page is, whatever the view shows by then.
   * Its frame is made of this view's own cells (`fitCells`), or is the one of
   * the options, which may leave some of them out: both read from the snapshot,
   * so they are of the cells the figure draws, in slices at the first drawing,
   * so a caller that records what the view reads does it in the turn the view
   * was copied in.
   *
   * @param {FigureExportOptions} options An exact single request: the style, and the size asked first
   * @param {{viewId: string, fitCells: boolean}} how - `fitCells`: a frame that holds every cell the view draws, in place of `crop`
   * @returns {Promise<{held: object, metadata: any, highlighted: boolean, categories: number[], draw: (size: {width: number, height: number|null, signal: AbortSignal|null}) => Promise<(Awaited<ReturnType<typeof renderFigure>> & {cells: {outside: number, drawn: number}|null})|null>}>}
   *   `held`: what the snapshot keeps in memory; `highlighted`: whether highlighted cells are drawn;
   *   `categories`: those of the view's field drawn in their colors, by their places in it;
   *   `draw`: `renderFigure`'s answer at a size in figure pixels, with how many cells the view draws and how many of
   *   them the frame of the options leaves out (`cells`, null without one), or null once the view's smoke cloud, which
   *   no snapshot copies, is another
   */
  async function captureView(options, { viewId, fitCells }) {
    const exactOptions = assertFigureExportSingleRequest(options);
    const snapshot = await takeSnapshot(exactOptions, askedOf(viewId, exactOptions.signal));
    const [{ data, renderState, scientificState }] = snapshot.drawn.views;
    const view = { positions: data.positions, dimension: scientificState.dimensionLevel, transparency: data.transparency, renderState, pointRadius: renderState.pointSize / 2 };
    const asked = fitCells ? null : exactOptions.crop;
    let framed = fitCells || asked !== null ? null : { crop: null, cells: null };
    const field = state.getFieldForView(viewId);
    return {
      held: snapshot.drawn,
      metadata: snapshot.drawn.meta,
      highlighted: figureHighlightLegend(snapshot.drawn) !== null,
      categories: field?.kind === 'category' ? legendEntries(state.getLegendModel(field)).filter(({ hidden, grayed }) => !hidden && !grayed).map(({ category }) => category) : [],
      draw: async size => {
        if (framed === null) {
          const measure = await finishStepsInSlices(measureCellsSteps(read => read(view), asked), { signal: size.signal });
          const own = fitCells ? measure.frame() : null;
          framed = { crop: fitCells ? own && { enabled: true, ...own } : asked, cells: fitCells ? null : measure.cells() };
        }
        const { crop, cells } = framed;
        const sized = assertFigureExportSingleRequest({ ...exactOptions, crop, ...size });
        try {
          return { ...pictureOf(await renderSnapshot(snapshot, sized, [{ format: sized.format, dpi: sized.dpi }])), cells };
        } catch (error) {
          if (isSmokeGone(error)) return null;
          throw error;
        }
      },
    };
  }

  /**
   * The views a figure draws, as `takeSnapshot` takes them: the active one,
   * or with `exportAllViews` in a grid every panel (the live view unless it
   * is hidden, then the kept views).
   *
   * @param {{exportAllViews: boolean}} options
   * @returns {string[]}
   */
  function figureViewIds({ exportAllViews }) {
    const viewLayout = viewer.getViewLayout();
    if (!(exportAllViews && viewLayout.mode === 'grid')) return [assertFigureExportViewId(state.getActiveViewId())];
    return [
      ...(viewLayout.liveViewHidden ? [] : [LIVE_VIEW_ID]),
      ...viewer.getSnapshotViews().map(view => view.id),
    ];
  }

  /**
   * What each of a figure's views shows that a vector file draws one by one,
   * by which its size is said before it is made
   * (`app/exports/figure/vector-size.js`).
   *
   * @param {{exportAllViews: boolean}} options
   * @returns {Array<{cells: number, highlighted: number, edges: number, fadingEdges: number}>}
   */
  function figureMarkCounts({ exportAllViews }) {
    const highlighted = state.getTotalHighlightedCellCount() === 0 ? 0 : state.getHighlightedCellCount();
    return figureViewIds({ exportAllViews }).map(viewId => {
      const edges = viewer.getFigureConnectivityEdges(viewId, { counted: false })?.shownCount ?? 0;
      let fades = false;
      if (edges > 0) viewer.withBorrowedViewData(viewId, ({ dimensionLevel }) => { fades = dimensionLevel === 3; });
      return { cells: state.getFilteredCountForView(viewId).shown, highlighted, edges: fades ? 0 : edges, fadingEdges: fades ? edges : 0 };
    });
  }

  /**
   * The cells the figure's views draw, measured in slices of the page's
   * thread: the frame that holds them ("Fit the cells", `utils/cells-frame.js`:
   * the active view's, or with `exportAllViews` in a grid every panel's,
   * united; null when no view draws a cell), and how many of them lie outside
   * `frame`, one made for other cells (another view's, or the same
   * view's before its filter, its embedding or its camera changed). The
   * caller stops it (`signal`) when a view changes.
   *
   * @param {{exportAllViews: boolean, frame: {x: number, y: number, width: number, height: number}|null, signal: AbortSignal|null}} options
   * @returns {Promise<import('./utils/cells-measure.js').FigureCells>}
   */
  async function measureCells({ exportAllViews, frame, signal }) {
    // The task that asks has drawn a preview: the first slice is one of its own.
    await yieldToMacrotask();
    const yieldIfSliceSpent = createSlicedYield();
    const measures = [];
    for (const vid of figureViewIds({ exportAllViews })) {
      const { renderState } = viewer.getPresentedViewState(vid);
      const steps = measureCellsSteps(read => viewer.withBorrowedViewData(vid, ({ positions, dimensionLevel, transparency }) => (
        read({ positions, dimension: dimensionLevel, transparency, renderState, pointRadius: renderState.pointSize / 2 })
      )), frame);
      measures.push(await finishStepsInSlices(steps, { yieldIfSliceSpent, signal }));
    }
    return {
      frame: unionCellsFrames(measures.map(measure => measure.frame())),
      outside: measures.reduce((sum, measure) => sum + measure.cells().outside, 0),
    };
  }

  /**
   * The vector field one view draws in a figure (its arrays, as
   * `readFigureVectorFields` reads them), or null: what the preview draws.
   *
   * @param {string} viewId
   * @returns {Promise<object|null>}
   */
  async function figureVectorField(viewId) {
    const vid = assertFigureExportViewId(viewId);
    const { read: fields } = await readBesideViews(() => [vid], viewIds => readFigureVectorFields(viewIds, null), null);
    return fields.get(vid) ?? null;
  }

  /**
   * The PAGA graph one view draws in a figure (`readFigurePagaGraphs`), or
   * null: what the preview draws.
   *
   * @param {string} viewId
   * @returns {Promise<import('./components/paga-figure.js').FigurePagaGraph|null>}
   */
  async function figurePagaGraph(viewId) {
    const vid = assertFigureExportViewId(viewId);
    const { read: graphs } = await readBesideViews(() => [vid], viewIds => readFigurePagaGraphs(viewIds, null), null);
    return graphs.get(vid) ?? null;
  }

  /**
   * The connectivity edges a figure of one view draws, sketched over the
   * preview's dots (`renderers/edge-sketch.js`), or null when it draws none.
   *
   * @param {string} viewId
   * @param {object} request
   * @param {object} request.renderState - the pane's, as the dots are drawn
   * @param {object|null} request.crop - the framing crop, or null for the pane
   * @param {number} request.deviceWidth - the plot's pixels
   * @param {number} request.deviceHeight
   * @param {number} request.leastWidth - the thinnest line drawn, in pixels
   * @param {AbortSignal|null} [request.signal]
   * @returns {Promise<ImageBitmap|null>} the caller closes it
   */
  async function figureEdgeSketch(viewId, request) {
    const vid = assertFigureExportViewId(viewId);
    const { requestEdgeSketch } = await loadAppCode(() => import('./renderers/edge-sketch.js'));
    return takeViewsWhole(() => {
      /** @type {Promise<ImageBitmap>|null} */
      let sketch = null;
      viewer.withBorrowedViewData(vid, ({ positions, dimensionLevel }) => {
        const edges = figureEdgesOf(viewer.getFigureConnectivityEdges(vid, { counted: false }));
        if (edges !== null) sketch = requestEdgeSketch({ ...request, edges, positions, dimension: dimensionLevel });
      });
      return sketch;
    }, request.signal ?? null);
  }

  /**
   * The images of the tissue under one view's cells as a figure of it draws
   * them, at the pixels the preview shows them on.
   *
   * @param {string} viewId
   * @param {{renderState: object, crop: object|null, deviceWidth: number, deviceHeight: number, signal: AbortSignal|null}} request
   * @returns {Promise<{raster: ImageBitmap, exact: boolean}|null>} null when the view shows none; the caller closes the raster
   */
  async function figureTissueImage(viewId, { crop, ...request }) {
    const vid = assertFigureExportViewId(viewId);
    const images = await takeViewsWhole(() => figureTissueImagesOf(viewer, vid), request.signal);
    if (images === null) return null;
    return drawPlotTissueImages({ ...request, images, source: figureSourceRect({ renderState: request.renderState, crop }) });
  }

  /**
   * One view's points as a figure of it draws them (`renderers/plot-points.js`),
   * at `deviceWidth` × `deviceHeight` pixels, from a snapshot of the view
   * taken now: what the preview draws where its sketch of sampled dots would
   * not show what the file holds (the density ink and the smoke cloud, each a
   * density of every cell).
   *
   * @param {string} viewId
   * @param {object} request
   * @param {number} request.deviceWidth
   * @param {number} request.deviceHeight
   * @param {object|null} request.crop - the framing crop, or null for the pane
   * @param {string} request.background
   * @param {string} request.backgroundColor
   * @param {object|null} request.referenceGrid
   * @param {boolean} request.emphasizeSelection
   * @param {number} request.selectionMutedOpacity
   * @param {boolean} request.includeCentroidPoints
   * @param {ReadonlyArray<import('../../../../rendering/pane-layers.js').FigureLayer>} request.pageLayers
   * @param {AbortSignal|null} [request.signal]
   * @returns {Promise<import('./renderers/plot-panel.js').PlotPoints>} the caller closes the rasters
   */
  async function figurePlotPoints(viewId, { signal = null, emphasizeSelection, ...request }) {
    const vid = assertFigureExportViewId(viewId);
    const { requestPlotPointsAlone } = await loadAppCode(() => import('./renderers/plot-points.js'));
    return whileSmokeHolds(() => takeViewsWhole(() => {
      settleSmoke();
      const smoke = figureSmokeOf(viewer);
      const selection = smoke === null ? figureSelection(signal) : NOTHING_HIGHLIGHTED;
      const view = getViewSnapshot(
        vid,
        state.getDatasetGeneration(),
        false,
        newOwnedCopies(),
        viewer.getAntialiasing(),
        null,
        null,
        smoke,
        ownFigurePaper(request.background, request.backgroundColor),
        signal
      );
      return requestPlotPointsAlone({
        ...request,
        view,
        highlightArray: selection.highlightArray,
        emphasizeSelection: emphasizeSelection && selection.totalCount > 0,
        signal,
      });
    }, signal));
  }

  return { exportFigure, exportFigures, renderFigure, captureView, measureCells, figureViewIds, figureMarkCounts, figureVectorField, figurePagaGraph, figureEdgeSketch, figureTissueImage, figurePlotPoints };
}
