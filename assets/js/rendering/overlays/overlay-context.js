/**
 * @fileoverview Overlay context builder.
 *
 * Overlays consume a read-only view context derived from the viewer's current
 * render params + high-perf renderer state. Keep this context lightweight:
 * - No per-frame typed-array copies
 * - Prefer stable references (matrices, textures)
 *
 * @module rendering/overlays/overlay-context
 */

import { ContractError } from '../../utils/errors.js';

const REQUIRED_RENDERER_METHODS = Object.freeze([
  'getFogNear',
  'getFogFar',
  'getCurrentLODLevel',
  'getCurrentLodMembership'
]);
const MATRIX_KEYS = Object.freeze([
  'mvpMatrix',
  'viewMatrix',
  'modelMatrix',
  'projectionMatrix'
]);
const FINITE_RENDER_PARAM_KEYS = Object.freeze([
  'viewportWidth',
  'viewportHeight',
  'fov',
  'sizeAttenuation',
  'fogDensity',
  'cameraDistance'
]);
const VECTOR3_RENDER_PARAM_KEYS = Object.freeze([
  'fogColor',
  'cameraPosition'
]);

/**
 * @typedef {object} OverlayContext
 * @property {WebGL2RenderingContext} gl
 * @property {string} viewId
 * @property {number} frameId
 * @property {number} time
 * @property {number} deltaTime
 * @property {boolean} reducedMotion - The person asked for reduced motion
 *   (`utils/reduced-motion.js`, read by the viewer each frame): an overlay
 *   draws a still picture and asks no frame to animate.
 * @property {boolean} isSnapshot
 * @property {number} dimensionLevel
 * @property {string|null} layoutKey - Identity of the embedding the view's
 *   positions belong to; null while the view shows no dataset.
 * @property {number} devicePixelRatio - Drawn pixels per CSS pixel, the
 *   ratio the view's points are drawn at: a length an overlay draws is
 *   counted in CSS pixels and taken times it.
 * @property {Float32Array} mvpMatrix
 * @property {Float32Array} viewMatrix
 * @property {Float32Array} modelMatrix
 * @property {Float32Array} projectionMatrix
 * @property {number} viewportWidth
 * @property {number} viewportHeight
 * @property {number} viewportX
 * @property {number} viewportY
 * @property {boolean} scissorEnabled
 * @property {WebGLFramebuffer|null} outputFramebuffer
 * @property {number} fov
 * @property {number} sizeAttenuation
 * @property {number} fogDensity
 * @property {Float32Array|number[]} fogColor
 * @property {number} fogNear
 * @property {number} fogFar
 * @property {number[]} cameraPosition
 * @property {number} cameraDistance
 * @property {() => Float32Array|null} getViewPositions - The view's
 *   positions, `dimensionLevel` components per cell (no padded axis).
 * @property {() => Uint8Array|null} getViewTransparency
 * @property {() => number} getLodLevel
 * @property {() => import('../high-perf/renderer-contracts.js').LodMembership|null} getLodMembership -
 *   The cells the view's level of detail draws (null: every cell).
 */

/**
 * Build an overlay context from the viewer's render params.
 *
 * NOTE: This function is intentionally allocation-light. It references the
 * matrices and arrays from the render loop rather than copying them.
 *
 * @param {object} options
 * @param {WebGL2RenderingContext} options.gl
 * @param {string} options.viewId
 * @param {number} options.frameId
 * @param {object} options.renderParams - The object passed into HighPerfRenderer.render()
 * @param {number} options.timeSeconds
 * @param {number} options.deltaTimeSeconds
 * @param {boolean} options.reducedMotion
 * @param {boolean} options.isSnapshot
 * @param {number} options.dimensionLevel
 * @param {string|null} options.layoutKey
 * @param {number} options.devicePixelRatio
 * @param {number} options.viewportX
 * @param {number} options.viewportY
 * @param {boolean} options.scissorEnabled
 * @param {WebGLFramebuffer|null} options.outputFramebuffer
 * @param {object} options.hpRenderer
 * @param {() => Float32Array|null} options.getViewPositions - `dimensionLevel`
 *   components per cell
 * @param {() => Uint8Array|null} options.getViewTransparency
 * @param {OverlayContext|object} options.target - Stable output object owned by this view
 * @returns {OverlayContext}
 */
export function buildOverlayContext(options) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new ContractError('overlay-context-options', 'Overlay context options are required.');
  }
  const {
    gl,
    viewId,
    frameId,
    renderParams,
    timeSeconds,
    deltaTimeSeconds,
    reducedMotion,
    isSnapshot,
    dimensionLevel,
    layoutKey,
    devicePixelRatio,
    viewportX,
    viewportY,
    scissorEnabled,
    outputFramebuffer,
    hpRenderer,
    getViewPositions,
    getViewTransparency,
    target
  } = options;

  if (!Number.isInteger(dimensionLevel) || dimensionLevel < 1 || dimensionLevel > 3) {
    throw Object.assign(new RangeError(
      `Overlay context dimensionLevel is required and must be exactly 1, 2, or 3; received ${String(dimensionLevel)}.`
    ), { code: 'overlay-context-dimension' });
  }
  if (
    layoutKey !== null &&
    (typeof layoutKey !== 'string' || layoutKey.length === 0)
  ) {
    throw new ContractError('overlay-context-layout-key',
      'Overlay context layoutKey must be a non-empty string or exact null.'
    );
  }
  if (typeof viewId !== 'string' || viewId.length === 0) {
    throw new ContractError('overlay-context-view-id', 'Overlay context viewId must be a non-empty string.');
  }
  if (!Number.isSafeInteger(frameId) || frameId < 0) {
    throw Object.assign(new RangeError(
      'Overlay context frameId must be a non-negative safe integer.'
    ), { code: 'overlay-context-frame-id' });
  }
  if (!gl || typeof gl !== 'object') {
    throw new ContractError('overlay-context-gl-state', 'Overlay context WebGL2 state is required.');
  }
  if (!renderParams || typeof renderParams !== 'object') {
    throw new ContractError('overlay-context-render-params', 'Overlay context renderParams are required.');
  }
  if (typeof reducedMotion !== 'boolean') {
    throw new ContractError('overlay-context-reduced-motion', 'Overlay context reducedMotion must be a boolean.');
  }
  if (typeof isSnapshot !== 'boolean') {
    throw new ContractError('overlay-context-snapshot', 'Overlay context isSnapshot must be a boolean.');
  }
  if (!Number.isFinite(timeSeconds)) {
    throw new ContractError('overlay-context-time', 'Overlay context timeSeconds must be a finite number.');
  }
  if (!Number.isFinite(deltaTimeSeconds) || deltaTimeSeconds < 0) {
    throw Object.assign(new RangeError(
      'Overlay context deltaTimeSeconds must be a finite non-negative number.'
    ), { code: 'overlay-context-time-step' });
  }
  if (!Number.isFinite(devicePixelRatio) || devicePixelRatio <= 0) {
    throw Object.assign(new RangeError('Overlay context devicePixelRatio must be a finite positive number.'), { code: 'overlay-context-pixel-ratio' });
  }
  if (
    !Number.isSafeInteger(viewportX) ||
    viewportX < 0 ||
    !Number.isSafeInteger(viewportY) ||
    viewportY < 0
  ) {
    throw Object.assign(new RangeError(
      'Overlay context viewport origin must contain non-negative safe integers.'
    ), { code: 'overlay-context-viewport' });
  }
  if (typeof scissorEnabled !== 'boolean') {
    throw new ContractError('overlay-context-scissor', 'Overlay context scissorEnabled must be a boolean.');
  }
  if (outputFramebuffer !== null && typeof outputFramebuffer !== 'object') {
    throw new ContractError('overlay-context-framebuffer',
      'Overlay context outputFramebuffer must be a WebGLFramebuffer or null.'
    );
  }
  if (!target || typeof target !== 'object' || Array.isArray(target)) {
    throw new ContractError('overlay-context-target', 'Overlay context target must be the exact stable per-view object.');
  }
  if (!hpRenderer || typeof hpRenderer !== 'object') {
    throw new ContractError('overlay-context-renderer', 'Overlay context hpRenderer is required.');
  }
  for (const method of REQUIRED_RENDERER_METHODS) {
    if (typeof hpRenderer[method] !== 'function') {
      throw new ContractError('overlay-context-renderer-method', `Overlay context hpRenderer.${method}() is required.`);
    }
  }
  if (typeof getViewPositions !== 'function') {
    throw new ContractError('overlay-context-positions-getter', 'Overlay context getViewPositions() is required.');
  }
  if (typeof getViewTransparency !== 'function') {
    throw new ContractError('overlay-context-transparency-getter', 'Overlay context getViewTransparency() is required.');
  }

  for (const key of MATRIX_KEYS) {
    const matrix = renderParams[key];
    if (!(matrix instanceof Float32Array) || matrix.length !== 16) {
      throw new ContractError('overlay-context-matrix',
        `Overlay context renderParams.${key} must be a 16-value Float32Array.`
      );
    }
  }
  for (const key of FINITE_RENDER_PARAM_KEYS) {
    if (!Number.isFinite(renderParams[key])) {
      throw new ContractError('overlay-context-number', `Overlay context renderParams.${key} must be a finite number.`);
    }
  }
  if (typeof renderParams.useAlphaTexture !== 'boolean') {
    throw new ContractError('overlay-context-alpha-texture',
      'Overlay context renderParams.useAlphaTexture must be a boolean.'
    );
  }
  for (const key of VECTOR3_RENDER_PARAM_KEYS) {
    const value = renderParams[key];
    if (
      !(Array.isArray(value) || value instanceof Float32Array) ||
      value.length !== 3 ||
      !Number.isFinite(value[0]) ||
      !Number.isFinite(value[1]) ||
      !Number.isFinite(value[2])
    ) {
      throw new ContractError('overlay-context-vector',
        `Overlay context renderParams.${key} must contain exactly three finite numbers.`
      );
    }
  }

  const ctx = target;

  ctx.gl = gl;
  ctx.viewId = viewId;
  ctx.frameId = frameId;
  ctx.time = timeSeconds;
  ctx.deltaTime = deltaTimeSeconds;
  ctx.reducedMotion = reducedMotion;
  ctx.isSnapshot = isSnapshot;
  ctx.dimensionLevel = dimensionLevel;
  ctx.layoutKey = layoutKey;
  ctx.devicePixelRatio = devicePixelRatio;
  ctx.viewportX = viewportX;
  ctx.viewportY = viewportY;
  ctx.scissorEnabled = scissorEnabled;
  ctx.outputFramebuffer = outputFramebuffer;

  ctx.mvpMatrix = renderParams.mvpMatrix;
  ctx.viewMatrix = renderParams.viewMatrix;
  ctx.modelMatrix = renderParams.modelMatrix;
  ctx.projectionMatrix = renderParams.projectionMatrix;

  ctx.viewportWidth = renderParams.viewportWidth;
  ctx.viewportHeight = renderParams.viewportHeight;
  ctx.fov = renderParams.fov;
  ctx.sizeAttenuation = renderParams.sizeAttenuation;

  ctx.fogDensity = renderParams.fogDensity;
  ctx.fogColor = renderParams.fogColor;

  ctx.cameraPosition = renderParams.cameraPosition;
  ctx.cameraDistance = renderParams.cameraDistance;

  ctx.fogNear = hpRenderer.getFogNear();
  ctx.fogFar = hpRenderer.getFogFar();
  if (!Number.isFinite(ctx.fogNear) || !Number.isFinite(ctx.fogFar)) {
    throw new ContractError('overlay-context-fog', 'Overlay context fog bounds must be finite numbers.');
  }

  ctx.getViewPositions = getViewPositions;
  ctx.getViewTransparency = getViewTransparency;
  ctx._hpRenderer = hpRenderer;
  if (typeof ctx.getLodLevel !== 'function') {
    ctx.getLodLevel = () => ctx._hpRenderer.getCurrentLODLevel(ctx.viewId);
  }
  // Level 0 is the coarsest and the last level is full detail, so a consumer
  // that wants "how coarse is this" has to measure from the top. Publishing the
  // count is what lets it do that without hardcoding the ladder length.
  if (typeof ctx.getLodLevelCount !== 'function') {
    // The ladder of the tree this view draws with, which for a view of
    // another representation is its own, not the live view's.
    ctx.getLodLevelCount = () => (
      ctx._hpRenderer.getViewLODLevelCount(ctx.viewId, ctx.dimensionLevel)
    );
  }
  if (typeof ctx.getLodMembership !== 'function') {
    ctx.getLodMembership = () => (
      ctx._hpRenderer.getCurrentLodMembership(ctx.viewId, ctx.dimensionLevel)
    );
  }

  return ctx;
}
