/**
 * @fileoverview Exact current contracts for figure-export requests and payloads.
 *
 * These validators never coerce, clamp, default, rename, or repair input.
 * Callers must publish a complete current-contract object before export starts.
 */

import { assertCameraState } from '../../../../rendering/camera-state-contract.js';
import { assertCropRect01 } from '../../../exports/figure/crop.js';
import { FIGURE_EXPORT_BACKGROUNDS } from '../../../exports/figure/session-settings.js';
import { assertDrawOrder } from './utils/drawn-cells.js';
import { assertReferenceGridAppearance } from '../../../exports/figure/viewer-background.js';
import { SHADER_QUALITIES, SHADER_QUALITY_TRAITS } from '../../../../rendering/shader-quality.js';
import { requireInkMix, requireInkStrength } from '../../../../rendering/ink/ink-coloring.js';
import { VECTOR_POINT_STRATEGIES } from '../../../exports/figure/vector-fidelity.js';
import { isBackdropLook } from '../../../../rendering/backdrops/backdrop-looks.js';
import { requireExactKeys, requirePlainRecord } from '../../../../utils/exact-record.js';
import { abortReason, onAbort, requireSignal } from '../../../../utils/abort.js';
import { ContractError } from '../../../../utils/errors.js';
import { requireDisplayTransform } from '../../../../data/display-transform.js';
import { isHexColor } from '../../../../utils/hex-color.js';
import { assertFigurePagaGraph, pagaProvenance } from './components/paga-figure.js';
import { assertFigureEdges, edgesProvenance } from './components/connectivity-figure.js';
import { assertFigureSmoke } from './components/smoke-figure.js';
import { assertFigureTissueImages } from './components/tissue-image-figure.js';

const FORMATS = new Set(['png', 'svg', 'pdf']);
const STRATEGIES = new Set(['full-vector', 'optimized-vector', 'hybrid']);
const LEGEND_POSITIONS = new Set(['right', 'bottom']);
const SHADER_QUALITY_SET = new Set(SHADER_QUALITIES);

const BASE_REQUEST_KEYS = Object.freeze([
  'axisLabelFontSizePx',
  'background',
  'backgroundColor',
  'centroidLabelFontSizePx',
  'crop',
  'depthSort3d',
  'emphasizeSelection',
  'exportAllViews',
  'fontFamily',
  'fontSizePx',
  'height',
  'includeAxes',
  'includeLegend',
  'legendFontSizePx',
  'legendPosition',
  'optimizedTargetCount',
  'referenceGrid',
  'selectionMutedOpacity',
  'showOrientation',
  'signal',
  'sizeOf',
  'strategy',
  'tickFontSizePx',
  'title',
  'titleFontSizePx',
  'width',
  'xLabel',
  'yLabel',
]);
const SINGLE_REQUEST_KEYS = Object.freeze(
  [...BASE_REQUEST_KEYS, 'dpi', 'format'].sort()
);
const BATCH_REQUEST_KEYS = Object.freeze(
  [...BASE_REQUEST_KEYS, 'jobs'].sort()
);
const JOB_KEYS = Object.freeze(['dpi', 'format']);
const PAYLOAD_KEYS = Object.freeze([
  'dpi',
  'format',
  'gridColumns',
  'height',
  'meta',
  'options',
  'selection',
  'title',
  'views',
  'width',
]);
const PAYLOAD_OPTION_KEYS = Object.freeze(
  BASE_REQUEST_KEYS.filter(
    (key) => key !== 'exportAllViews' && key !== 'signal'
  ).sort()
);
const VIEW_KEYS = Object.freeze([
  'cameraState',
  'data',
  'id',
  'label',
  'name',
  'renderState',
  'scientificState',
]);
const VIEW_DATA_KEYS = Object.freeze([
  'centroidColors',
  'centroidFlags',
  'centroidLabelCells',
  'centroidLabelTexts',
  'centroidPositions',
  'colors',
  'edges',
  'paga',
  'pointCount',
  'positions',
  'smoke',
  'tissueImages',
  'transparency',
  'vectorField',
]);
const VECTOR_FIELD_KEYS = Object.freeze(['colormapId', 'label', 'maxMagnitude', 'unitsPerRender', 'vectors']);
const CENTROID_FLAG_KEYS = Object.freeze(['labels', 'points']);
const SELECTION_KEYS = Object.freeze([
  'highlightArray',
  'pageName',
  'totalCount',
]);
const SCIENTIFIC_STATE_KEYS = Object.freeze([
  'datasetGeneration',
  'dimensionLevel',
  'drawOrder',
  'embedding',
  'fieldKey',
  'fieldKind',
  'filters',
  'geometryGeneration',
  'legendModel',
  'micrometerLength',
  'normTransform',
  'readScale',
]);
const META_VIEW_KEYS = Object.freeze([
  'edges',
  'fieldKey',
  'fieldKind',
  'filters',
  'id',
  'label',
  'name',
  'paga',
  'smoke',
  'tissueImage',
  'vectorField',
]);
const EMBEDDING_KEYS = Object.freeze(['components', 'name']);
const RENDER_STATE_KEYS = Object.freeze([
  'antialias',
  'backdrop',
  'bgColor',
  'cameraDistance',
  'cameraPosition',
  'coveredLeft',
  'far',
  'fogColor',
  'fogDensity',
  'fogFar',
  'fogNear',
  'fov',
  'highlightTint',
  'ink',
  'lightDir',
  'lightingStrength',
  'modelMatrix',
  'mvpMatrix',
  'near',
  'pixelRatio',
  'pointSize',
  'pointSizeMax',
  'projectionMatrix',
  'shaderQuality',
  'sizeAttenuation',
  'viewMatrix',
  'viewportHeight',
  'viewportWidth',
]);

const INK_KEYS = Object.freeze([
  'colorMap',
  'mix',
  'neutral',
  'strength',
  'values',
]);

const BACKDROP_KEYS = Object.freeze([
  'centerY',
  'extentX',
  'extentY',
  'extentZ',
  'flat',
  'floorY',
  'glowCenterX',
  'look',
  'pixelRatio',
  'planarity',
  'stageX',
  'stageZ',
]);

const BACKDROP_LOOK_KEYS = Object.freeze(['ambient', 'id', 'shadow', 'time', 'tints']);
const BACKDROP_LOOK_SHADOW_KEYS = Object.freeze(['packed', 'size', 'window']);

/**
 * The pane's backdrop look as the screen shows it (`getExportState()` of
 * `rendering/backdrops/backdrop-look-renderer.js`), or null without one.
 */
function assertBackdropLook(look, context) {
  if (look === null) return;
  requireExactKeys(look, BACKDROP_LOOK_KEYS, context);
  if (!isBackdropLook(look.id)) {
    throw new ContractError('figure-background-id', `${context}.id must name a background look.`);
  }
  if (!Array.isArray(look.tints) || look.tints.length !== 3) {
    throw new ContractError('figure-background-tints', `${context}.tints must be three colors.`);
  }
  look.tints.forEach((tint, index) => {
    if (!Array.isArray(tint) || tint.length !== 3) {
      throw new ContractError('figure-background-tint', `${context}.tints[${index}] must be an RGB triple.`);
    }
    tint.forEach((channel, k) => assertFiniteNumber(channel, `${context}.tints[${index}][${k}]`, 0));
  });
  assertFiniteNumber(look.time, `${context}.time`, 0);
  if (look.ambient !== 0 && look.ambient !== 1) {
    throw new ContractError('figure-background-ambient', `${context}.ambient must be exactly 0 or 1.`);
  }
  if (look.shadow === null) return;
  requireExactKeys(look.shadow, BACKDROP_LOOK_SHADOW_KEYS, `${context}.shadow`);
  if (!Number.isSafeInteger(look.shadow.size) || look.shadow.size <= 0) {
    throw new ContractError('figure-shadow-size', `${context}.shadow.size must be a positive integer.`);
  }
  if (
    !(look.shadow.packed instanceof Uint16Array)
    || look.shadow.packed.length !== look.shadow.size * look.shadow.size * 2
  ) {
    throw new ContractError('figure-shadow-map', `${context}.shadow.packed must be the size² × 2 half-float map.`);
  }
  if (!Array.isArray(look.shadow.window) || look.shadow.window.length !== 3) {
    throw new ContractError('figure-shadow-window', `${context}.shadow.window must be [center u, center v, half size].`);
  }
  look.shadow.window.forEach((value, k) => assertFiniteNumber(value, `${context}.shadow.window[${k}]`));
}

function assertString(value, context, { allowEmpty = true } = {}) {
  if (
    typeof value !== 'string' ||
    (!allowEmpty && value.trim().length === 0)
  ) {
    throw new ContractError('figure-text', `${context} must be ${allowEmpty ? 'a string' : 'a non-empty string'}.`);
  }
}

function assertBoolean(value, context) {
  if (typeof value !== 'boolean') {
    throw new ContractError('figure-boolean', `${context} must be an exact boolean.`);
  }
}

/**
 * @param {AbortSignal|null} signal
 * @returns {boolean}
 */
export function isFigureExportSignalAborted(signal) {
  if (signal === null) return false;
  return requireSignal(signal, 'Figure export signal').aborted;
}

/**
 * Throw the signal's owned abort reason at every asynchronous publication
 * boundary. Internal renderer helpers accept null to preserve their standalone
 * API; exact engine requests always carry a validated AbortSignal.
 *
 * @param {AbortSignal|null} signal
 */
export function throwIfFigureExportAborted(signal) {
  if (signal === null) return;
  if (!requireSignal(signal, 'Figure export signal').aborted) return;
  throw abortReason(signal);
}

/**
 * Race one native asynchronous operation against the export's cancellation
 * owner. Native Blob/canvas work may finish later, but its late result is
 * ignored and cannot publish a download or notification.
 *
 * @template T
 * @param {AbortSignal|null} signal
 * @param {PromiseLike<T>|T} operation
 * @returns {Promise<T>}
 */
export function awaitFigureExportAbortable(signal, operation) {
  if (signal === null) return Promise.resolve(operation);
  requireSignal(signal, 'Figure export signal');
  throwIfFigureExportAborted(signal);
  return new Promise((resolve, reject) => {
    let settled = false;
    let stopListening = () => {};
    const settle = (callback, value) => {
      if (settled) return;
      settled = true;
      stopListening();
      callback(value);
    };
    const settleAborted = () => settle(reject, abortReason(signal));
    stopListening = onAbort(signal, settleAborted);
    Promise.resolve(operation).then(
      (value) => {
        if (isFigureExportSignalAborted(signal)) settleAborted();
        else settle(resolve, value);
      },
      (error) => {
        if (isFigureExportSignalAborted(signal)) settleAborted();
        else settle(reject, error);
      }
    );
  });
}

function assertInteger(value, context, minimum, maximum = Infinity) {
  if (
    !Number.isSafeInteger(value) ||
    value < minimum ||
    value > maximum
  ) {
    throw Object.assign(new RangeError(
      `${context} must be a safe integer from ${minimum} through ${maximum}.`
    ), { code: 'figure-whole-number' });
  }
}

function assertFiniteNumber(value, context, minimum = -Infinity, maximum = Infinity) {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < minimum ||
    value > maximum
  ) {
    throw Object.assign(new RangeError(
      `${context} must be a finite number from ${minimum} through ${maximum}.`
    ), { code: 'figure-number' });
  }
}

function assertFormat(value, context) {
  if (!FORMATS.has(value)) {
    throw new ContractError('figure-format', `${context} must be exactly "svg", "pdf" or "png".`);
  }
}

/** What a request's width × height are of (`sizeOf`): the box its plots fit, the whole figure, or a panel of the figure page. */
const SIZES_OF = new Set(['plot', 'figure', 'panel']);

/**
 * A figure's size: `width` × `height` figure pixels, of its plots' box (a
 * picture's), of the figure (the export panel's physical size,
 * `app/exports/figure/figure-size.js`) or of a panel of the figure page, whose
 * height may be null: as high as it comes.
 */
function assertFigureSize({ width, height }, sizeOf, context) {
  if (!SIZES_OF.has(sizeOf)) throw new ContractError('figure-size-of', `${context}: sizeOf must be "plot", "figure" or "panel".`);
  assertInteger(width, `${context}.width`, 10);
  if (height !== null || sizeOf === 'plot') assertInteger(height, `${context}.height`, 10);
}

function assertBaseRequestValues(request, context) {
  assertFigureSize(request, request.sizeOf, context);
  assertBoolean(request.exportAllViews, `${context}.exportAllViews`);
  assertString(request.title, `${context}.title`);
  assertBoolean(request.includeAxes, `${context}.includeAxes`);
  assertBoolean(request.includeLegend, `${context}.includeLegend`);
  if (!LEGEND_POSITIONS.has(request.legendPosition)) {
    throw new ContractError('figure-legend-position', `${context}.legendPosition must be "right" or "bottom".`);
  }
  assertString(request.xLabel, `${context}.xLabel`);
  assertString(request.yLabel, `${context}.yLabel`);
  if (!FIGURE_EXPORT_BACKGROUNDS.includes(request.background)) {
    throw new ContractError('figure-background', `${context}.background is not a current export background.`);
  }
  if (
    typeof request.backgroundColor !== 'string' ||
    !isHexColor(request.backgroundColor)
  ) {
    throw new ContractError('figure-background-color', `${context}.backgroundColor must be an exact #RRGGBB color.`);
  }
  assertString(request.fontFamily, `${context}.fontFamily`, { allowEmpty: false });
  for (const key of [
    'fontSizePx',
    'legendFontSizePx',
    'tickFontSizePx',
    'axisLabelFontSizePx',
    'titleFontSizePx',
    'centroidLabelFontSizePx',
  ]) {
    // In figure pixels: a size set in points is a fraction of one (7 pt is 9 1/3 px).
    assertFiniteNumber(request[key], `${context}.${key}`, Number.MIN_VALUE);
  }
  assertCropRect01(request.crop);
  // Null means "this figure carries no reference grid" — either the viewer is
  // drawing none, or the figure deliberately leaves it out. Anything else must
  // be one of the appearances the viewer actually publishes.
  assertReferenceGridAppearance(
    request.referenceGrid,
    `${context}.referenceGrid`
  );
  assertBoolean(request.showOrientation, `${context}.showOrientation`);
  assertBoolean(request.depthSort3d, `${context}.depthSort3d`);
  assertBoolean(request.emphasizeSelection, `${context}.emphasizeSelection`);
  assertFiniteNumber(
    request.selectionMutedOpacity,
    `${context}.selectionMutedOpacity`,
    0,
    1
  );
  return request;
}

function assertBaseRequest(request, expectedKeys, context) {
  requireExactKeys(request, expectedKeys, context);
  requireSignal(request.signal, `${context}.signal`);
  return assertBaseRequestValues(request, context);
}

function assertStrategyContract(request, requiresSvg, context) {
  if (!requiresSvg) {
    if (request.strategy !== null) {
      throw new ContractError('figure-svg-strategy-unused', `${context}.strategy must be null for PNG-only export.`);
    }
    if (request.optimizedTargetCount !== null) {
      throw new ContractError('figure-optimized-count-unused',
        `${context}.optimizedTargetCount must be null for PNG-only export.`
      );
    }
    return;
  }

  if (!STRATEGIES.has(request.strategy)) {
    throw new ContractError('figure-svg-strategy',
      `${context}.strategy must be one explicit current SVG export strategy.`
    );
  }
  if (request.strategy === 'optimized-vector') {
    assertInteger(
      request.optimizedTargetCount,
      `${context}.optimizedTargetCount`,
      1000,
      5_000_000
    );
    return;
  }
  if (request.optimizedTargetCount !== null) {
    throw new ContractError('figure-optimized-count-unused',
      `${context}.optimizedTargetCount must be null unless strategy is "optimized-vector".`
    );
  }
}

function assertJob(job, context) {
  requireExactKeys(job, JOB_KEYS, context);
  assertFormat(job.format, `${context}.format`);
  if (job.format === 'png') {
    assertInteger(job.dpi, `${context}.dpi`, 72);
  } else if (job.dpi !== null) {
    throw new ContractError('figure-dpi-unused', `${context}.dpi must be null for SVG and PDF export.`);
  }
}

export function assertFigureExportSingleRequest(request) {
  assertBaseRequest(request, SINGLE_REQUEST_KEYS, 'Figure export request');
  assertFormat(request.format, 'Figure export request.format');
  if (request.format === 'png') {
    assertInteger(request.dpi, 'Figure export request.dpi', 72);
  } else if (request.dpi !== null) {
    throw new ContractError('figure-dpi-unused', 'Figure export request.dpi must be null for SVG and PDF export.');
  }
  assertStrategyContract(
    request,
    request.format !== 'png',
    'Figure export request'
  );
  return request;
}

export function assertFigureExportBatchRequest(request) {
  assertBaseRequest(request, BATCH_REQUEST_KEYS, 'Figure export batch request');
  if (!Array.isArray(request.jobs) || request.jobs.length === 0) {
    throw new ContractError('figure-jobs', 'Figure export batch request.jobs must be a non-empty array.');
  }
  const seen = new Set();
  request.jobs.forEach((job, index) => {
    assertJob(job, `Figure export batch request.jobs[${index}]`);
    const key = job.format === 'png' ? `png:${job.dpi}` : job.format;
    if (seen.has(key)) {
      throw Object.assign(new Error(`Duplicate figure export job "${key}".`), { code: 'figure-job-twice' });
    }
    seen.add(key);
  });
  assertStrategyContract(
    request,
    request.jobs.some((job) => job.format !== 'png'),
    'Figure export batch request'
  );
  return request;
}

export function assertFigureExportViewId(viewId, context = 'Figure export view id') {
  assertString(viewId, context, { allowEmpty: false });
  return viewId;
}

function assertFloat32Array(value, length, context, { checkValues = true } = {}) {
  if (!(value instanceof Float32Array) || value.length !== length) {
    throw new ContractError('figure-floats-length', `${context} must be a Float32Array of length ${length}.`);
  }
  if (checkValues) {
    for (const entry of value) {
      if (!Number.isFinite(entry)) {
        throw new ContractError('figure-floats-finite', `${context} must contain only finite numbers.`);
      }
    }
  }
}

function assertUint8Array(value, length, context) {
  if (!(value instanceof Uint8Array) || value.length !== length) {
    throw new ContractError('figure-bytes-length', `${context} must be a Uint8Array of length ${length}.`);
  }
}

function assertOwnedLegendValue(value, context, seen = new Set()) {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean'
  ) {
    return;
  }
  if (typeof value === 'number') {
    assertFiniteNumber(value, context);
    return;
  }
  if (typeof value !== 'object' || seen.has(value)) {
    throw new ContractError('figure-legend-cyclic',
      `${context} must contain only acyclic, owned legend data.`
    );
  }
  // A categorical's colors and visibility: bytes (`utils/category-state.js`).
  if (value instanceof Uint8Array) return;
  seen.add(value);
  if (Array.isArray(value)) {
    const ownKeys = Reflect.ownKeys(value);
    if (
      ownKeys.length !== value.length + 1 ||
      !ownKeys.includes('length')
    ) {
      throw new ContractError('figure-legend-array',
        `${context} must be one dense array without custom properties.`
      );
    }
    for (let index = 0; index < value.length; index++) {
      if (!Object.hasOwn(value, index)) {
        throw new ContractError('figure-legend-sparse', `${context} must not contain sparse entries.`);
      }
      assertOwnedLegendValue(
        value[index],
        `${context}[${index}]`,
        seen
      );
    }
    seen.delete(value);
    return;
  }
  requirePlainRecord(value, context);
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (
      typeof key !== 'string' ||
      descriptor === undefined ||
      descriptor.enumerable !== true ||
      !Object.hasOwn(descriptor, 'value')
    ) {
      throw new ContractError('figure-legend-properties',
        `${context} must contain only enumerable string data properties.`
      );
    }
    assertOwnedLegendValue(
      descriptor.value,
      `${context}.${key}`,
      seen
    );
  }
  seen.delete(value);
}

/**
 * The studio backdrop geometry the viewer drew the pane with
 * (`getPresentedViewState().renderState.backdrop`).
 */
function assertBackdrop(backdrop, context) {
  requireExactKeys(backdrop, BACKDROP_KEYS, context);
  if (typeof backdrop.flat !== 'boolean') {
    throw new ContractError('figure-render-flat', `${context}.flat must be an exact boolean.`);
  }
  for (const key of ['centerY', 'floorY', 'stageX', 'stageZ']) {
    assertFiniteNumber(backdrop[key], `${context}.${key}`);
  }
  for (const key of ['extentX', 'extentY', 'extentZ']) {
    assertFiniteNumber(backdrop[key], `${context}.${key}`, 0);
  }
  assertFiniteNumber(backdrop.glowCenterX, `${context}.glowCenterX`, -1, 1);
  assertFiniteNumber(backdrop.pixelRatio, `${context}.pixelRatio`, Number.MIN_VALUE);
  if (backdrop.planarity !== 0 && backdrop.planarity !== 1) {
    throw new ContractError('figure-render-planarity', `${context}.planarity must be exactly 0 or 1.`);
  }
  assertBackdropLook(backdrop.look, `${context}.look`);
}

/**
 * The density ink a view is drawn with (`RasterInk`,
 * `utils/webgl-point-rasterizer.js`): null exactly for a look that draws no
 * ink. Its values' count is the view's (`assertFigureExportPayload`).
 */
function assertRenderInk(ink, shaderQuality, context) {
  if (!SHADER_QUALITY_TRAITS[shaderQuality].ink) {
    if (ink !== null) throw new ContractError('ink-without-the-look', `${context} must be null for the ${shaderQuality} look.`);
    return;
  }
  requireExactKeys(ink, INK_KEYS, context);
  requireInkStrength(ink.strength);
  requireInkMix(ink.mix);
  assertBoolean(ink.neutral, `${context}.neutral`);
  if (ink.mix !== 'values') {
    if (ink.colorMap !== null || ink.values !== null) {
      throw new ContractError('ink-map-without-values', `${context} holds a color map and its cells' positions on it only for the mix of values.`);
    }
    return;
  }
  if (!Array.isArray(ink.colorMap) || ink.colorMap.length < 2) {
    throw new ContractError('ink-color-map', `${context}.colorMap must be two stops or more.`);
  }
  ink.colorMap.forEach((stop, index) => {
    if (!Array.isArray(stop) || stop.length !== 3) {
      throw new ContractError('ink-color-map', `${context}.colorMap[${index}] must be an RGB triple.`);
    }
    stop.forEach((channel, k) => assertFiniteNumber(channel, `${context}.colorMap[${index}][${k}]`, 0, 1));
  });
  if (!(ink.values instanceof Float32Array)) {
    throw new ContractError('ink-values', `${context}.values must be a Float32Array of each cell's position on the color map.`);
  }
}

function assertRenderState(renderState, context) {
  requireExactKeys(renderState, RENDER_STATE_KEYS, context);
  assertBackdrop(renderState.backdrop, `${context}.backdrop`);
  for (const key of ['mvpMatrix', 'viewMatrix', 'modelMatrix', 'projectionMatrix']) {
    assertFloat32Array(renderState[key], 16, `${context}.${key}`);
  }
  for (const key of ['fogColor', 'bgColor', 'lightDir']) {
    assertFloat32Array(renderState[key], 3, `${context}.${key}`);
  }
  if (
    !Array.isArray(renderState.cameraPosition) ||
    renderState.cameraPosition.length !== 3
  ) {
    throw new ContractError('figure-camera-position', `${context}.cameraPosition must be a three-number array.`);
  }
  renderState.cameraPosition.forEach((value, index) => {
    assertFiniteNumber(value, `${context}.cameraPosition[${index}]`);
  });
  // The sprite cap and pixel ratio the pane draws with (rendering/point-sprite.js).
  if (!(renderState.pointSizeMax > 0) || !Number.isFinite(renderState.pointSizeMax)) {
    throw Object.assign(new RangeError(`${context}.pointSizeMax must be a finite positive number.`), { code: 'figure-point-size-cap' });
  }
  if (!(renderState.pixelRatio > 0) || !Number.isFinite(renderState.pixelRatio)) {
    throw Object.assign(new RangeError(`${context}.pixelRatio must be a finite positive number (drawn pixels per CSS pixel).`), { code: 'figure-pixel-ratio' });
  }
  // How far the pane mixes its cells toward the background while a highlight
  // is shown in it (`viewer.js` `highlightTintOf`): 0 when none is.
  if (!(renderState.highlightTint >= 0 && renderState.highlightTint <= 1)) {
    throw Object.assign(new RangeError(`${context}.highlightTint must be a share from 0 to 1.`), { code: 'figure-highlight-tint' });
  }
  for (const key of [
    'pointSize',
    'sizeAttenuation',
    'fov',
    'near',
    'far',
    'lightingStrength',
    'fogDensity',
    'fogNear',
    'fogFar',
    'cameraDistance',
  ]) {
    assertFiniteNumber(renderState[key], `${context}.${key}`);
  }
  assertInteger(renderState.viewportWidth, `${context}.viewportWidth`, 1);
  assertInteger(renderState.viewportHeight, `${context}.viewportHeight`, 1);
  // The part of the pane under the sidebar, which no figure shows (`figureSourceRect`).
  assertFiniteNumber(renderState.coveredLeft, `${context}.coveredLeft`, 0);
  // Multisampling is a property of the view the user is looking at, published by
  // `viewer.getAntialiasing()` at the moment of the export — it is a live
  // setting that also follows the dataset's size. It travels with the render
  // state because a raster that does not honor it is a different picture of
  // the same data — see `utils/webgl-point-rasterizer.js`.
  if (typeof renderState.antialias !== 'boolean') {
    throw new ContractError('figure-antialias', `${context}.antialias must be an exact boolean.`);
  }
  if (!SHADER_QUALITY_SET.has(renderState.shaderQuality)) {
    throw new ContractError('figure-shader-quality', `${context}.shaderQuality is not a current shader quality.`);
  }
  assertRenderInk(renderState.ink, renderState.shaderQuality, `${context}.ink`);
  if (
    renderState.fogNear < 0 ||
    renderState.fogFar < renderState.fogNear
  ) {
    throw Object.assign(new RangeError(
      `${context} fog range must satisfy 0 <= fogNear <= fogFar.`
    ), { code: 'figure-fog-range' });
  }
}

/**
 * @param {object} data
 * @param {number} dimensionLevel - The view's dimension, which is also the
 *   number of position components per point.
 * @param {string} context
 */
function assertViewData(data, dimensionLevel, context) {
  requireExactKeys(data, VIEW_DATA_KEYS, context);
  assertInteger(data.pointCount, `${context}.pointCount`, 0);
  assertInteger(dimensionLevel, `${context} dimensionLevel`, 1, 3);
  assertFloat32Array(
    data.positions,
    data.pointCount * dimensionLevel,
    `${context}.positions`,
    { checkValues: false }
  );
  assertUint8Array(data.colors, data.pointCount * 4, `${context}.colors`);
  assertUint8Array(
    data.transparency,
    data.pointCount,
    `${context}.transparency`
  );
  requireExactKeys(data.centroidFlags, CENTROID_FLAG_KEYS, `${context}.centroidFlags`);
  assertBoolean(data.centroidFlags.points, `${context}.centroidFlags.points`);
  assertBoolean(data.centroidFlags.labels, `${context}.centroidFlags.labels`);

  const centroidPresence = [
    data.centroidPositions,
    data.centroidColors,
  ].map((value) => value !== null);
  if (centroidPresence[0] !== centroidPresence[1]) {
    throw new ContractError('figure-centroids-together',
      `${context} centroid positions and colors must both be present or both be null.`
    );
  }
  let centroidCount = 0;
  if (centroidPresence[0]) {
    if (
      !(data.centroidPositions instanceof Float32Array) ||
      data.centroidPositions.length % 3 !== 0
    ) {
      throw new ContractError('figure-centroid-positions', `${context}.centroidPositions must contain xyz triplets.`);
    }
    centroidCount = data.centroidPositions.length / 3;
    assertUint8Array(
      data.centroidColors,
      centroidCount * 4,
      `${context}.centroidColors`
    );
  }
  if (
    !Array.isArray(data.centroidLabelTexts) ||
    data.centroidLabelTexts.some((entry) => typeof entry !== 'string')
  ) {
    throw new ContractError('figure-centroid-labels', `${context}.centroidLabelTexts must be an array of strings.`);
  }
  if (
    !Array.isArray(data.centroidLabelCells) ||
    data.centroidLabelCells.length !== data.centroidLabelTexts.length ||
    data.centroidLabelCells.some((entry) => !Number.isInteger(entry) || entry < 0)
  ) {
    throw new ContractError('figure-centroid-label-cells', `${context}.centroidLabelCells must count the cells each label names.`);
  }
  if (
    data.centroidFlags.labels &&
    data.centroidLabelTexts.length !== centroidCount
  ) {
    throw Object.assign(new Error(
      `${context}.centroidLabelTexts must match the published centroid count when labels are enabled.`
    ), { code: 'figure-centroid-labels-count' });
  }
  // The vector field the view shows, drawn as arrows on a grid
  // (`components/vector-field-figure.js`), or null.
  if (data.vectorField !== null) {
    const field = data.vectorField;
    requireExactKeys(field, VECTOR_FIELD_KEYS, `${context}.vectorField`);
    if (typeof field.label !== 'string' || field.label.length === 0 || typeof field.colormapId !== 'string' || field.colormapId.length === 0) {
      throw new ContractError('figure-vector-field', `${context}.vectorField must name its field and color scheme.`);
    }
    if (!(field.vectors instanceof Float32Array) || field.vectors.length !== data.pointCount * dimensionLevel) {
      throw new ContractError('figure-vectors-length', `${context}.vectorField.vectors must hold one vector per point.`);
    }
    for (const key of ['maxMagnitude', 'unitsPerRender']) {
      if (!Number.isFinite(field[key]) || field[key] < 0 || (key === 'unitsPerRender' && field[key] === 0)) {
        throw Object.assign(new RangeError(`${context}.vectorField.${key} must be a finite ${key === 'unitsPerRender' ? 'positive' : 'non-negative'} number.`), { code: 'figure-vector-field-number' });
      }
    }
  }
  // The PAGA graph the view draws, as the screen draws it
  // (`components/paga-figure.js`), or null.
  assertFigurePagaGraph(data.paga, dimensionLevel, `${context}.paga`);
  // The connectivity edges the view draws, as the screen draws them
  // (`components/connectivity-figure.js`), or null.
  assertFigureEdges(data.edges, `${context}.edges`);
  // The smoke cloud the view shows in place of its points
  // (`components/smoke-figure.js`), or null.
  assertFigureSmoke(data.smoke, `${context}.smoke`);
  // The images of the tissue under its cells
  // (`components/tissue-image-figure.js`), or null.
  assertFigureTissueImages(data.tissueImages, `${context}.tissueImages`);
  if (data.smoke !== null && (data.tissueImages !== null || data.edges !== null || data.paga !== null || data.vectorField !== null || data.centroidFlags.points)) {
    throw new ContractError('figure-smoke-alone', `${context} shows the smoke cloud, which the screen draws without tissue image, edges, PAGA graph, vector field or centroid points.`);
  }
}

function assertSelectionSnapshot(selection, pointCount, context) {
  requireExactKeys(selection, SELECTION_KEYS, context);
  assertInteger(selection.totalCount, `${context}.totalCount`, 0, pointCount);
  if (selection.totalCount === 0) {
    if (selection.highlightArray !== null) {
      throw new ContractError('figure-highlights-absent',
        `${context}.highlightArray must be null when no cells are highlighted.`
      );
    }
    if (selection.pageName !== null) {
      throw new ContractError('figure-highlight-page-absent',
        `${context}.pageName must be null when no cells are highlighted.`
      );
    }
    return;
  }
  // The highlight page whose cells are drawn: the figure's legend names it.
  if (typeof selection.pageName !== 'string') {
    throw new ContractError('figure-highlight-page',
      `${context}.pageName must be the highlight page's name when cells are highlighted.`
    );
  }
  assertUint8Array(
    selection.highlightArray,
    pointCount,
    `${context}.highlightArray`
  );
}

function assertScientificState(scientificState, data, context) {
  requireExactKeys(scientificState, SCIENTIFIC_STATE_KEYS, context);
  assertInteger(
    scientificState.datasetGeneration,
    `${context}.datasetGeneration`,
    0
  );
  assertInteger(
    scientificState.dimensionLevel,
    `${context}.dimensionLevel`,
    1,
    3
  );
  // The representation the view shows, by its short name
  // (`DataState.representationNameOf`), and the names of its components, one
  // per dimension (`DataState.componentNamesOf`): a grid of different
  // representations names each in its panel's title, and an axis the person
  // left untitled is titled by its component.
  const embedding = scientificState.embedding;
  requireExactKeys(embedding, EMBEDDING_KEYS, `${context}.embedding`);
  if (
    typeof embedding.name !== 'string' || embedding.name.trim() === '' ||
    !Array.isArray(embedding.components) ||
    embedding.components.length !== scientificState.dimensionLevel ||
    embedding.components.some((title) => typeof title !== 'string' || title.trim() === '')
  ) {
    throw new ContractError('figure-embedding', `${context}.embedding must name the representation and each of its components.`);
  }
  assertInteger(
    scientificState.geometryGeneration,
    `${context}.geometryGeneration`,
    1
  );
  if (
    scientificState.fieldKey !== null &&
    typeof scientificState.fieldKey !== 'string'
  ) {
    throw new ContractError('figure-field-key', `${context}.fieldKey must be a string or null.`);
  }
  if (
    scientificState.fieldKind !== null &&
    typeof scientificState.fieldKind !== 'string'
  ) {
    throw new ContractError('figure-field-kind', `${context}.fieldKind must be a string or null.`);
  }
  if (
    (scientificState.fieldKey === null) !==
    (scientificState.fieldKind === null)
  ) {
    throw new ContractError('figure-field-together',
      `${context} field key and kind describe one field and must be published together.`
    );
  }
  if (
    !Array.isArray(scientificState.filters) ||
    scientificState.filters.some((line) => typeof line !== 'string')
  ) {
    throw new ContractError('figure-filters-list', `${context}.filters must be an array of strings.`);
  }
  if (scientificState.legendModel !== null) {
    requirePlainRecord(scientificState.legendModel, `${context}.legendModel`);
    assertOwnedLegendValue(
      scientificState.legendModel,
      `${context}.legendModel`
    );
  }
  assertDrawOrder(scientificState.drawOrder, {
    pointCount: data.pointCount,
    label: `${context}.drawOrder`,
  });
  assertFiniteNumber(scientificState.readScale, `${context}.readScale`, 1);
  requireDisplayTransform(scientificState.normTransform, `${context}.normTransform`);
  if (scientificState.micrometerLength !== null) {
    assertFiniteNumber(scientificState.micrometerLength, `${context}.micrometerLength`, Number.MIN_VALUE);
  }
}

/** Whether a provenance record of an overlay says what `expected` says, key for key (`pagaProvenance`, `edgesProvenance`). */
function sameProvenanceRecord(record, expected) {
  if (record === null || typeof record !== 'object') return false;
  const keys = Object.keys(expected);
  return Object.keys(record).length === keys.length && keys.every(key => record[key] === expected[key]);
}

/**
 * The embedded provenance must describe exactly the views the figure draws,
 * in the order it draws them.
 *
 * A multi-panel figure carries one metadata record for the whole file, so a
 * record built from a single view attributes that panel's field and filters to
 * every other panel. Tying each record to its own view's snapshot makes that
 * class of false claim unrepresentable rather than merely unlikely.
 *
 * @param {any} meta
 * @param {ReadonlyArray<any>} views
 */
function assertMetaProvenance(meta, views) {
  requirePlainRecord(meta, 'Figure export payload.meta');
  if (
    !Array.isArray(meta.views) ||
    meta.views.length !== views.length
  ) {
    throw new ContractError('figure-view-records',
      'Figure export payload.meta.views must publish one record per exported view.'
    );
  }
  meta.views.forEach((record, index) => {
    const context = `Figure export payload.meta.views[${index}]`;
    requireExactKeys(record, META_VIEW_KEYS, context);
    const view = views[index];
    if (record.id !== view.id || record.label !== view.label || record.name !== view.name) {
      throw Object.assign(new Error(
        `${context} must describe the exported view "${view.id}".`
      ), { code: 'figure-view-record-differs' });
    }
    const scientificState = view.scientificState;
    if (
      record.fieldKey !== scientificState.fieldKey ||
      record.fieldKind !== scientificState.fieldKind
    ) {
      throw Object.assign(new Error(
        `${context} must name the field its view was colored by.`
      ), { code: 'figure-view-field' });
    }
    if (record.vectorField !== (view.data.vectorField === null ? null : view.data.vectorField.label)) {
      throw Object.assign(new Error(`${context} must name the vector field its view draws.`), { code: 'figure-view-vector-field' });
    }
    const paga = view.data.paga === null ? null : pagaProvenance(view.data.paga);
    if (paga === null ? record.paga !== null : !sameProvenanceRecord(record.paga, paga)) {
      throw Object.assign(new Error(`${context} must describe the PAGA graph its view draws.`), { code: 'figure-view-groups' });
    }
    const edges = view.data.edges === null ? null : edgesProvenance(view.data.edges);
    if (edges === null ? record.edges !== null : !sameProvenanceRecord(record.edges, edges)) {
      throw new ContractError('provenance-edges', `${context} must describe the connectivity edges its view draws.`);
    }
    if (record.smoke !== (view.data.smoke !== null)) {
      throw new ContractError('provenance-smoke', `${context} must say whether its view shows the smoke cloud.`);
    }
    if (record.tissueImage !== (view.data.tissueImages?.strength ?? null)) {
      throw new ContractError('provenance-tissue-image', `${context} must say how strong its view draws the tissue's image, or null.`);
    }
    if (
      !Array.isArray(record.filters) ||
      record.filters.length !== scientificState.filters.length ||
      record.filters.some(
        (line, lineIndex) => line !== scientificState.filters[lineIndex]
      )
    ) {
      throw Object.assign(new Error(
        `${context} must publish exactly its view's filters.`
      ), { code: 'figure-view-filters' });
    }
  });
}

function assertPayloadOptions(options, context) {
  requireExactKeys(options, PAYLOAD_OPTION_KEYS, context);
  const requestShape = { ...options, exportAllViews: false };
  assertBaseRequestValues(requestShape, context);
}

export function assertFigureExportPayload(payload) {
  requireExactKeys(payload, PAYLOAD_KEYS, 'Figure export payload');
  // A PDF is made of the drawn SVG, so a figure is drawn as one of two.
  if (payload.format !== 'svg' && payload.format !== 'png') throw new ContractError('figure-format', 'Figure export payload.format must be exactly "svg" or "png".');
  assertFigureSize(payload, payload.options?.sizeOf, 'Figure export payload');
  // The on-screen arrangement's columns a grid figure keeps (`computeGridDims`).
  assertInteger(payload.gridColumns, 'Figure export payload.gridColumns', 1);
  if (payload.format === 'png') {
    assertInteger(payload.dpi, 'Figure export payload.dpi', 72);
  } else if (payload.dpi !== null) {
    throw new ContractError('figure-dpi-unused', 'Figure export payload.dpi must be null for SVG export.');
  }
  assertString(payload.title, 'Figure export payload.title');
  assertPayloadOptions(payload.options, 'Figure export payload.options');
  assertStrategyContract(
    payload.options,
    payload.format === 'svg',
    'Figure export payload.options'
  );
  if (!Array.isArray(payload.views) || payload.views.length === 0) {
    throw new ContractError('figure-views', 'Figure export payload.views must be a non-empty array.');
  }
  const pointCount = payload.views[0]?.data?.pointCount;
  assertInteger(pointCount, 'Figure export payload point count', 0);
  assertSelectionSnapshot(
    payload.selection,
    pointCount,
    'Figure export payload.selection'
  );
  const viewIds = new Set();
  payload.views.forEach((view, index) => {
    const context = `Figure export payload.views[${index}]`;
    requireExactKeys(view, VIEW_KEYS, context);
    assertFigureExportViewId(view.id, `${context}.id`);
    assertString(view.label, `${context}.label`, { allowEmpty: false });
    // The name the view was given (`view.rename`), its panel's title, or null.
    if (view.name !== null) assertString(view.name, `${context}.name`, { allowEmpty: false });
    if (viewIds.has(view.id)) {
      throw Object.assign(new Error(`Figure export payload contains duplicate view "${view.id}".`), { code: 'figure-view-twice' });
    }
    viewIds.add(view.id);
    assertViewData(
      view.data,
      view.scientificState?.dimensionLevel,
      `${context}.data`
    );
    if (view.data.pointCount !== pointCount) {
      throw Object.assign(new RangeError(
        `${context}.data.pointCount must match every exported view.`
      ), { code: 'figure-view-cells' });
    }
    assertRenderState(view.renderState, `${context}.renderState`);
    const ink = view.renderState.ink;
    if (ink !== null && ink.values !== null && ink.values.length !== pointCount) {
      throw new ContractError('ink-values', `${context}.renderState.ink.values must hold one position a point.`);
    }
    // The density ink is a density, not a set of discs: a strategy that
    // draws each point as a circle cannot draw it (PNG and Hybrid do).
    if (ink !== null && payload.format === 'svg' && VECTOR_POINT_STRATEGIES.includes(payload.options.strategy)) {
      throw Object.assign(new RangeError(
        `${context} is drawn in density ink, which the ${payload.options.strategy} strategy cannot draw: choose Hybrid, or PNG.`
      ), { code: 'figure-ink-strategy' });
    }
    // Nor is the smoke cloud, a volume.
    if (view.data.smoke !== null && payload.format === 'svg' && VECTOR_POINT_STRATEGIES.includes(payload.options.strategy)) {
      throw new ContractError(
        'figure-smoke-strategy',
        `${context} shows the smoke cloud, which the ${payload.options.strategy} strategy cannot draw: choose Hybrid, or PNG.`
      );
    }
    assertCameraState(view.cameraState, `${context}.cameraState`);
    assertScientificState(
      view.scientificState,
      view.data,
      `${context}.scientificState`
    );
  });
  assertMetaProvenance(payload.meta, payload.views);
  return payload;
}

export function createFigureExportPayloadOptions(request, format) {
  assertFormat(format, 'Figure export payload format');
  const options = {};
  for (const key of PAYLOAD_OPTION_KEYS) {
    options[key] = request[key];
  }
  if (format === 'png') {
    options.strategy = null;
    options.optimizedTargetCount = null;
  }
  return Object.freeze(options);
}
