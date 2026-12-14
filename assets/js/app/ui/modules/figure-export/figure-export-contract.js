/**
 * @fileoverview Exact current contracts for figure-export requests and payloads.
 *
 * These validators never coerce, clamp, default, rename, or repair input.
 * Callers must publish a complete current-contract object before export starts.
 */

import { assertCameraState } from '../../../../rendering/camera-state-contract.js';
import { assertCropRect01 } from '../../../exports/figure/crop.js';
import { assertDrawOrder, assertLodMembership } from './utils/lod-membership.js';
import { assertReferenceGridAppearance } from '../../../exports/figure/viewer-background.js';
import { SHADER_QUALITIES, SHADER_QUALITY_TRAITS } from '../../../../rendering/shader-quality.js';
import { requireInkMix, requireInkStrength } from '../../../../rendering/ink/ink-coloring.js';
import { VECTOR_POINT_STRATEGIES } from '../../../exports/figure/ink-fidelity.js';
import { isBackdropLook } from '../../../../rendering/backdrops/backdrop-looks.js';
import { requireExactKeys, requirePlainRecord } from '../../../../utils/exact-record.js';
import { abortReason, onAbort, requireSignal } from '../../../../utils/abort.js';
import { ContractError } from '../../../../utils/errors.js';
import { isHexColor } from '../../../../utils/hex-color.js';
import { assertFigurePagaGraph, pagaProvenance } from './components/paga-figure.js';

const FORMATS = new Set(['png', 'svg']);
const STRATEGIES = new Set(['full-vector', 'optimized-vector', 'hybrid']);
const LEGEND_POSITIONS = new Set(['right', 'bottom']);
const BACKGROUNDS = new Set(['viewer', 'white', 'transparent', 'custom']);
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
  'centroidLabelTexts',
  'centroidPositions',
  'colors',
  'paga',
  'pointCount',
  'positions',
  'transparency',
  'vectorField',
]);
const VECTOR_FIELD_KEYS = Object.freeze(['colormapId', 'label', 'maxMagnitude', 'unitsPerRender', 'vectors']);
const CENTROID_FLAG_KEYS = Object.freeze(['labels', 'points']);
const SELECTION_KEYS = Object.freeze([
  'highlightArray',
  'pageName',
  'totalCount',
  'visibleCount',
]);
const SCIENTIFIC_STATE_KEYS = Object.freeze([
  'datasetGeneration',
  'dimensionLevel',
  'drawOrder',
  'fieldKey',
  'fieldKind',
  'filters',
  'geometryGeneration',
  'legendModel',
  'lodMembership',
  'lodSizeMultiplier',
  'normTransform',
  'pointLayers',
]);
const META_VIEW_KEYS = Object.freeze([
  'fieldKey',
  'fieldKind',
  'filters',
  'id',
  'label',
  'name',
  'paga',
  'vectorField',
]);
const NORM_TRANSFORM_KEYS = Object.freeze(['center', 'scale']);
const RENDER_STATE_KEYS = Object.freeze([
  'antialias',
  'backdrop',
  'bgColor',
  'cameraDistance',
  'cameraPosition',
  'far',
  'fogColor',
  'fogDensity',
  'fogFar',
  'fogNear',
  'fov',
  'ink',
  'lightDir',
  'lightingStrength',
  'modelMatrix',
  'mvpMatrix',
  'near',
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
  'readSizeMultiplier',
  'sizeMultiplier',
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
    throw new TypeError(`${context}.id must name a background look.`);
  }
  if (!Array.isArray(look.tints) || look.tints.length !== 3) {
    throw new TypeError(`${context}.tints must be three colors.`);
  }
  look.tints.forEach((tint, index) => {
    if (!Array.isArray(tint) || tint.length !== 3) {
      throw new TypeError(`${context}.tints[${index}] must be an RGB triple.`);
    }
    tint.forEach((channel, k) => assertFiniteNumber(channel, `${context}.tints[${index}][${k}]`, 0));
  });
  assertFiniteNumber(look.time, `${context}.time`, 0);
  if (look.ambient !== 0 && look.ambient !== 1) {
    throw new TypeError(`${context}.ambient must be exactly 0 or 1.`);
  }
  if (look.shadow === null) return;
  requireExactKeys(look.shadow, BACKDROP_LOOK_SHADOW_KEYS, `${context}.shadow`);
  if (!Number.isSafeInteger(look.shadow.size) || look.shadow.size <= 0) {
    throw new TypeError(`${context}.shadow.size must be a positive integer.`);
  }
  if (
    !(look.shadow.packed instanceof Uint16Array)
    || look.shadow.packed.length !== look.shadow.size * look.shadow.size * 2
  ) {
    throw new TypeError(`${context}.shadow.packed must be the size² × 2 half-float map.`);
  }
  if (!Array.isArray(look.shadow.window) || look.shadow.window.length !== 3) {
    throw new TypeError(`${context}.shadow.window must be [center u, center v, half size].`);
  }
  look.shadow.window.forEach((value, k) => assertFiniteNumber(value, `${context}.shadow.window[${k}]`));
}

function assertString(value, context, { allowEmpty = true } = {}) {
  if (
    typeof value !== 'string' ||
    (!allowEmpty && value.trim().length === 0)
  ) {
    throw new TypeError(`${context} must be ${allowEmpty ? 'a string' : 'a non-empty string'}.`);
  }
}

function assertBoolean(value, context) {
  if (typeof value !== 'boolean') {
    throw new TypeError(`${context} must be an exact boolean.`);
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
    throw new RangeError(
      `${context} must be a safe integer from ${minimum} through ${maximum}.`
    );
  }
}

function assertFiniteNumber(value, context, minimum = -Infinity, maximum = Infinity) {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < minimum ||
    value > maximum
  ) {
    throw new RangeError(
      `${context} must be a finite number from ${minimum} through ${maximum}.`
    );
  }
}

function assertFormat(value, context) {
  if (!FORMATS.has(value)) {
    throw new TypeError(`${context} must be exactly "svg" or "png".`);
  }
}

/**
 * A figure's size: `width` × `height` figure pixels, the box a picture fits,
 * or `height: null`, a width the figure fills at its own height (the
 * panel's physical width, `app/exports/figure/figure-size.js`).
 */
function assertFigureSize(value, context) {
  assertInteger(value.width, `${context}.width`, 10);
  if (value.height !== null) assertInteger(value.height, `${context}.height`, 10);
}

function assertBaseRequestValues(request, context) {
  assertFigureSize(request, context);
  assertBoolean(request.exportAllViews, `${context}.exportAllViews`);
  assertString(request.title, `${context}.title`);
  assertBoolean(request.includeAxes, `${context}.includeAxes`);
  assertBoolean(request.includeLegend, `${context}.includeLegend`);
  if (!LEGEND_POSITIONS.has(request.legendPosition)) {
    throw new TypeError(`${context}.legendPosition must be "right" or "bottom".`);
  }
  assertString(request.xLabel, `${context}.xLabel`);
  assertString(request.yLabel, `${context}.yLabel`);
  if (!BACKGROUNDS.has(request.background)) {
    throw new TypeError(`${context}.background is not a current export background.`);
  }
  if (
    typeof request.backgroundColor !== 'string' ||
    !isHexColor(request.backgroundColor)
  ) {
    throw new TypeError(`${context}.backgroundColor must be an exact #RRGGBB color.`);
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
      throw new TypeError(`${context}.strategy must be null for PNG-only export.`);
    }
    if (request.optimizedTargetCount !== null) {
      throw new TypeError(
        `${context}.optimizedTargetCount must be null for PNG-only export.`
      );
    }
    return;
  }

  if (!STRATEGIES.has(request.strategy)) {
    throw new TypeError(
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
    throw new TypeError(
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
    throw new TypeError(`${context}.dpi must be null for SVG export.`);
  }
}

export function assertFigureExportSingleRequest(request) {
  assertBaseRequest(request, SINGLE_REQUEST_KEYS, 'Figure export request');
  assertFormat(request.format, 'Figure export request.format');
  if (request.format === 'png') {
    assertInteger(request.dpi, 'Figure export request.dpi', 72);
  } else if (request.dpi !== null) {
    throw new TypeError('Figure export request.dpi must be null for SVG export.');
  }
  assertStrategyContract(
    request,
    request.format === 'svg',
    'Figure export request'
  );
  return request;
}

export function assertFigureExportBatchRequest(request) {
  assertBaseRequest(request, BATCH_REQUEST_KEYS, 'Figure export batch request');
  if (!Array.isArray(request.jobs) || request.jobs.length === 0) {
    throw new TypeError('Figure export batch request.jobs must be a non-empty array.');
  }
  const seen = new Set();
  request.jobs.forEach((job, index) => {
    assertJob(job, `Figure export batch request.jobs[${index}]`);
    const key = job.format === 'png' ? `png:${job.dpi}` : 'svg';
    if (seen.has(key)) {
      throw new Error(`Duplicate figure export job "${key}".`);
    }
    seen.add(key);
  });
  assertStrategyContract(
    request,
    request.jobs.some((job) => job.format === 'svg'),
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
    throw new TypeError(`${context} must be a Float32Array of length ${length}.`);
  }
  if (checkValues) {
    for (const entry of value) {
      if (!Number.isFinite(entry)) {
        throw new TypeError(`${context} must contain only finite numbers.`);
      }
    }
  }
}

function assertUint8Array(value, length, context) {
  if (!(value instanceof Uint8Array) || value.length !== length) {
    throw new TypeError(`${context} must be a Uint8Array of length ${length}.`);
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
    throw new TypeError(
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
      throw new TypeError(
        `${context} must be one dense array without custom properties.`
      );
    }
    for (let index = 0; index < value.length; index++) {
      if (!Object.hasOwn(value, index)) {
        throw new TypeError(`${context} must not contain sparse entries.`);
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
      throw new TypeError(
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
    throw new TypeError(`${context}.flat must be an exact boolean.`);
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
    throw new TypeError(`${context}.planarity must be exactly 0 or 1.`);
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
  assertFiniteNumber(ink.sizeMultiplier, `${context}.sizeMultiplier`, Number.MIN_VALUE);
  assertFiniteNumber(ink.readSizeMultiplier, `${context}.readSizeMultiplier`, ink.sizeMultiplier);
  if (ink.mix !== 'values') {
    if (ink.colorMap !== null || ink.values !== null) {
      throw new ContractError('ink-map-without-values', `${context} holds a colour map and its cells' positions on it only for the mix of values.`);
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
    throw new ContractError('ink-values', `${context}.values must be a Float32Array of each cell's position on the colour map.`);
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
    throw new TypeError(`${context}.cameraPosition must be a three-number array.`);
  }
  renderState.cameraPosition.forEach((value, index) => {
    assertFiniteNumber(value, `${context}.cameraPosition[${index}]`);
  });
  // The sprite cap the pane draws with (rendering/point-sprite.js).
  if (!(renderState.pointSizeMax > 0) || !Number.isFinite(renderState.pointSizeMax)) {
    throw new RangeError(`${context}.pointSizeMax must be a finite positive number.`);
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
  // Multisampling is a property of the view the user is looking at, published by
  // `viewer.getAntialiasing()` at the moment of the export — it is a live
  // setting that also follows the dataset's size. It travels with the render
  // state because a raster that does not honor it is a different picture of
  // the same data — see `utils/webgl-point-rasterizer.js`.
  if (typeof renderState.antialias !== 'boolean') {
    throw new TypeError(`${context}.antialias must be an exact boolean.`);
  }
  if (!SHADER_QUALITY_SET.has(renderState.shaderQuality)) {
    throw new TypeError(`${context}.shaderQuality is not a current shader quality.`);
  }
  assertRenderInk(renderState.ink, renderState.shaderQuality, `${context}.ink`);
  if (
    renderState.fogNear < 0 ||
    renderState.fogFar < renderState.fogNear
  ) {
    throw new RangeError(
      `${context} fog range must satisfy 0 <= fogNear <= fogFar.`
    );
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
    throw new TypeError(
      `${context} centroid positions and colors must both be present or both be null.`
    );
  }
  let centroidCount = 0;
  if (centroidPresence[0]) {
    if (
      !(data.centroidPositions instanceof Float32Array) ||
      data.centroidPositions.length % 3 !== 0
    ) {
      throw new TypeError(`${context}.centroidPositions must contain xyz triplets.`);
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
    throw new TypeError(`${context}.centroidLabelTexts must be an array of strings.`);
  }
  if (
    data.centroidFlags.labels &&
    data.centroidLabelTexts.length !== centroidCount
  ) {
    throw new Error(
      `${context}.centroidLabelTexts must match the published centroid count when labels are enabled.`
    );
  }
  // The vector field the view shows, drawn as arrows on a grid
  // (`components/vector-field-figure.js`), or null.
  if (data.vectorField !== null) {
    const field = data.vectorField;
    requireExactKeys(field, VECTOR_FIELD_KEYS, `${context}.vectorField`);
    if (typeof field.label !== 'string' || field.label.length === 0 || typeof field.colormapId !== 'string' || field.colormapId.length === 0) {
      throw new TypeError(`${context}.vectorField must name its field and color scheme.`);
    }
    if (!(field.vectors instanceof Float32Array) || field.vectors.length !== data.pointCount * dimensionLevel) {
      throw new TypeError(`${context}.vectorField.vectors must hold one vector per point.`);
    }
    for (const key of ['maxMagnitude', 'unitsPerRender']) {
      if (!Number.isFinite(field[key]) || field[key] < 0 || (key === 'unitsPerRender' && field[key] === 0)) {
        throw new RangeError(`${context}.vectorField.${key} must be a finite ${key === 'unitsPerRender' ? 'positive' : 'non-negative'} number.`);
      }
    }
  }
  // The PAGA graph the view draws, as the screen draws it
  // (`components/paga-figure.js`), or null.
  assertFigurePagaGraph(data.paga, dimensionLevel, `${context}.paga`);
}

function assertSelectionSnapshot(selection, pointCount, context) {
  requireExactKeys(selection, SELECTION_KEYS, context);
  assertInteger(selection.totalCount, `${context}.totalCount`, 0, pointCount);
  assertInteger(
    selection.visibleCount,
    `${context}.visibleCount`,
    0,
    selection.totalCount
  );
  if (selection.totalCount === 0) {
    if (selection.highlightArray !== null) {
      throw new TypeError(
        `${context}.highlightArray must be null when no cells are highlighted.`
      );
    }
    if (selection.pageName !== null) {
      throw new TypeError(
        `${context}.pageName must be null when no cells are highlighted.`
      );
    }
    return;
  }
  // The highlight page whose cells are drawn: the figure's legend names it.
  if (typeof selection.pageName !== 'string') {
    throw new TypeError(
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
  assertInteger(
    scientificState.geometryGeneration,
    `${context}.geometryGeneration`,
    1
  );
  if (
    scientificState.fieldKey !== null &&
    typeof scientificState.fieldKey !== 'string'
  ) {
    throw new TypeError(`${context}.fieldKey must be a string or null.`);
  }
  if (
    scientificState.fieldKind !== null &&
    typeof scientificState.fieldKind !== 'string'
  ) {
    throw new TypeError(`${context}.fieldKind must be a string or null.`);
  }
  if (
    (scientificState.fieldKey === null) !==
    (scientificState.fieldKind === null)
  ) {
    throw new TypeError(
      `${context} field key and kind describe one field and must be published together.`
    );
  }
  if (
    !Array.isArray(scientificState.filters) ||
    scientificState.filters.some((line) => typeof line !== 'string')
  ) {
    throw new TypeError(`${context}.filters must be an array of strings.`);
  }
  if (scientificState.legendModel !== null) {
    requirePlainRecord(scientificState.legendModel, `${context}.legendModel`);
    assertOwnedLegendValue(
      scientificState.legendModel,
      `${context}.legendModel`
    );
  }
  assertLodMembership(scientificState.lodMembership, {
    pointCount: data.pointCount,
    dimensionLevel: scientificState.dimensionLevel,
    label: `${context}.lodMembership`,
  });
  assertDrawOrder(scientificState.drawOrder, {
    pointCount: data.pointCount,
    label: `${context}.drawOrder`,
  });
  assertFiniteNumber(
    scientificState.lodSizeMultiplier,
    `${context}.lodSizeMultiplier`,
    Number.MIN_VALUE
  );
  if (
    scientificState.pointLayers === null
    || typeof scientificState.pointLayers !== 'object'
    || !(Number.isFinite(scientificState.pointLayers.readScale) && scientificState.pointLayers.readScale >= 1)
    || typeof scientificState.pointLayers.readEveryLevel !== 'boolean'
  ) {
    throw new TypeError(`${context}.pointLayers must be {readScale >= 1, readEveryLevel}.`);
  }
  requireExactKeys(
    scientificState.normTransform,
    NORM_TRANSFORM_KEYS,
    `${context}.normTransform`
  );
  if (
    !Array.isArray(scientificState.normTransform.center) ||
    scientificState.normTransform.center.length !== 3
  ) {
    throw new TypeError(
      `${context}.normTransform.center must be a three-number array.`
    );
  }
  scientificState.normTransform.center.forEach((value, index) => {
    assertFiniteNumber(
      value,
      `${context}.normTransform.center[${index}]`
    );
  });
  assertFiniteNumber(
    scientificState.normTransform.scale,
    `${context}.normTransform.scale`,
    Number.MIN_VALUE
  );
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
/** Whether a provenance record of a PAGA graph says what `expected` says (`pagaProvenance`). */
function samePagaRecord(record, expected) {
  if (record === null || typeof record !== 'object') return false;
  const keys = Object.keys(expected);
  return Object.keys(record).length === keys.length && keys.every(key => record[key] === expected[key]);
}

function assertMetaProvenance(meta, views) {
  requirePlainRecord(meta, 'Figure export payload.meta');
  if (
    !Array.isArray(meta.views) ||
    meta.views.length !== views.length
  ) {
    throw new TypeError(
      'Figure export payload.meta.views must publish one record per exported view.'
    );
  }
  meta.views.forEach((record, index) => {
    const context = `Figure export payload.meta.views[${index}]`;
    requireExactKeys(record, META_VIEW_KEYS, context);
    const view = views[index];
    if (record.id !== view.id || record.label !== view.label || record.name !== view.name) {
      throw new Error(
        `${context} must describe the exported view "${view.id}".`
      );
    }
    const scientificState = view.scientificState;
    if (
      record.fieldKey !== scientificState.fieldKey ||
      record.fieldKind !== scientificState.fieldKind
    ) {
      throw new Error(
        `${context} must name the field its view was colored by.`
      );
    }
    if (record.vectorField !== (view.data.vectorField === null ? null : view.data.vectorField.label)) {
      throw new Error(`${context} must name the vector field its view draws.`);
    }
    const paga = view.data.paga === null ? null : pagaProvenance(view.data.paga);
    if (paga === null ? record.paga !== null : !samePagaRecord(record.paga, paga)) {
      throw new Error(`${context} must describe the PAGA graph its view draws.`);
    }
    if (
      !Array.isArray(record.filters) ||
      record.filters.length !== scientificState.filters.length ||
      record.filters.some(
        (line, lineIndex) => line !== scientificState.filters[lineIndex]
      )
    ) {
      throw new Error(
        `${context} must publish exactly its view's filters.`
      );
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
  assertFormat(payload.format, 'Figure export payload.format');
  assertFigureSize(payload, 'Figure export payload');
  // The on-screen arrangement's columns a grid figure keeps (`computeGridDims`).
  assertInteger(payload.gridColumns, 'Figure export payload.gridColumns', 1);
  if (payload.format === 'png') {
    assertInteger(payload.dpi, 'Figure export payload.dpi', 72);
  } else if (payload.dpi !== null) {
    throw new TypeError('Figure export payload.dpi must be null for SVG export.');
  }
  assertString(payload.title, 'Figure export payload.title');
  assertPayloadOptions(payload.options, 'Figure export payload.options');
  assertStrategyContract(
    payload.options,
    payload.format === 'svg',
    'Figure export payload.options'
  );
  if (!Array.isArray(payload.views) || payload.views.length === 0) {
    throw new TypeError('Figure export payload.views must be a non-empty array.');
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
      throw new Error(`Figure export payload contains duplicate view "${view.id}".`);
    }
    viewIds.add(view.id);
    assertViewData(
      view.data,
      view.scientificState?.dimensionLevel,
      `${context}.data`
    );
    if (view.data.pointCount !== pointCount) {
      throw new RangeError(
        `${context}.data.pointCount must match every exported view.`
      );
    }
    assertRenderState(view.renderState, `${context}.renderState`);
    const ink = view.renderState.ink;
    if (ink !== null && ink.values !== null && ink.values.length !== pointCount) {
      throw new ContractError('ink-values', `${context}.renderState.ink.values must hold one position a point.`);
    }
    // The density ink is a density, not a set of discs: a strategy that
    // draws each point as a circle cannot draw it (PNG and Hybrid do).
    if (ink !== null && payload.format === 'svg' && VECTOR_POINT_STRATEGIES.includes(payload.options.strategy)) {
      throw new RangeError(
        `${context} is drawn in density ink, which the ${payload.options.strategy} SVG strategy cannot draw: choose Hybrid, or PNG.`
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
