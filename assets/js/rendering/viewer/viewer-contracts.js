/**
 * The exact value, payload and configuration contracts the viewer enforces at
 * its public boundary.
 *
 * Everything here is a pure guard: it either returns the caller's value
 * unchanged, returns an exact normalized record derived from it, or throws.
 * Nothing reads viewer state, touches WebGL, or allocates a GPU owner, so the
 * whole file can be exercised without a canvas.
 *
 * Three layers, in dependency order: the scalar and identifier guards, the
 * typed-array guards, and the payload/snapshot records assembled from them.
 */

import { ContractError } from '../../utils/errors.js';
import { cloneCameraState } from '../camera-state-contract.js';
import { requireExactKeys } from '../../utils/exact-record.js';
import { isProvenFiniteFloat32Array, markProvenFiniteFloat32Array } from '../../data/position-layout.js';
import { firstNonBinaryByte } from '../alpha-visibility.js';
import { isProvenCellRows, requirePlacedOrUnplacedRows } from '../../data/unplaced-cells.js';
import {
  VIEWER_BACKGROUND_ERROR_MESSAGE,
  isViewerBackground
} from '../viewer-backgrounds.js';
import { formatCountOf } from '../../utils/format-units.js';

const VALID_DIMENSION_LEVELS = new Set([1, 2, 3]);

const VALID_RENDER_MODES = new Set(['points', 'smoke']);

/**
 * Return the camera default owned by an exact supported embedding dimension.
 *
 * @param {unknown} dimensionLevel
 * @returns {'orbit'|'planar'}
 */
export function getDefaultNavigationMode(dimensionLevel) {
  if (!VALID_DIMENSION_LEVELS.has(dimensionLevel)) {
    throw new ContractError('camera-dimension',
      `Camera dimension must be exactly 1, 2, or 3; received ${String(dimensionLevel)}.`
    );
  }
  return dimensionLevel === 3 ? 'orbit' : 'planar';
}

function assertViewId(viewId) {
  if (typeof viewId !== 'string' || viewId.length === 0) {
    throw new ContractError('renderer-view-id', 'Renderer view id must be a non-empty string.');
  }
  return viewId;
}

function assertExactBoolean(value, label) {
  if (typeof value !== 'boolean') {
    throw new ContractError('exact-boolean', `${label} state must be an exact boolean.`);
  }
  return value;
}

function assertFiniteNumberInRange(value, min, max, label) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new ContractError('finite-number', `${label} must be one finite number.`);
  }
  if (value < min || value > max) {
    throw new ContractError('number-range', `${label} must be between ${min} and ${max}.`);
  }
  return value;
}

function assertIntegerInRange(value, min, max, label) {
  if (!Number.isSafeInteger(value)) {
    throw new ContractError('safe-integer', `${label} must be one safe integer.`);
  }
  if (value < min || value > max) {
    throw new ContractError('integer-range', `${label} must be between ${min} and ${max}.`);
  }
  return value;
}

function assertExactFunction(value, label) {
  if (typeof value !== 'function') {
    throw new ContractError('exact-function', `${label} must be one function.`);
  }
  return value;
}

function assertNonEmptyTrimmedString(value, label) {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value !== value.trim()
  ) {
    throw new ContractError('exact-text',
      `${label} must be one non-empty string without leading or trailing whitespace.`
    );
  }
  return value;
}

function assertExactFloat32Array(value, expectedLength, label) {
  if (!(value instanceof Float32Array)) {
    throw new ContractError('float32-array', `${label} must be a Float32Array.`);
  }
  if (value.length !== expectedLength) {
    throw new ContractError('float32-array-length',
      `${label} must contain exactly ${formatCountOf(expectedLength, 'value')}; received ${value.length}.`
    );
  }
  return value;
}

/**
 * A published centroid array is never written after publication, so it is
 * proven finite once: scanned the first time it is published. Cell
 * positions are proven row by row instead (`assertCellPositions`).
 */
function assertFiniteFloat32Array(value, expectedLength, label) {
  const exact = assertExactFloat32Array(value, expectedLength, label);
  if (isProvenFiniteFloat32Array(exact)) return exact;
  for (let index = 0; index < exact.length; index += 1) {
    if (!Number.isFinite(exact[index])) {
      throw new ContractError('float32-array-finite', `${label} value ${index} must be finite.`);
    }
  }
  markProvenFiniteFloat32Array(exact);
  return exact;
}

/**
 * Require one array of cell positions: `dimension` values a cell, each cell
 * finite in every axis or NaN in every axis (a cell its embedding does not
 * place, `unplaced-positions.js`). A published array is never written after
 * publication, so it is proven once: scanned the first time it is published,
 * or already proven where it was made (an embedding the reader worker
 * checked, `publishPositionBounds`). A representation switch back to a
 * layout the viewer has shown costs no O(N) pass (a full scan of 10M 3D
 * cells is tens of milliseconds; measured: 28_decisions_rendering_layers.md).
 */
function assertCellPositions(value, expectedLength, dimension, label) {
  const exact = assertExactFloat32Array(value, expectedLength, label);
  if (isProvenCellRows(exact)) return exact;
  return requirePlacedOrUnplacedRows(exact, dimension, label);
}

function assertExactUint8Array(value, expectedLength, label) {
  if (!(value instanceof Uint8Array)) {
    throw new ContractError('uint8-array', `${label} must be a Uint8Array.`);
  }
  if (value.length !== expectedLength) {
    throw new ContractError('uint8-array-length',
      `${label} must contain exactly ${formatCountOf(expectedLength, 'byte')}; received ${value.length}.`
    );
  }
  return value;
}

/**
 * Point transparency: one byte a cell, exactly 0 (hidden) or 1 (shown).
 * See rendering/alpha-visibility.js.
 */
function assertTransparencyArray(value, expectedLength, label) {
  const exact = assertExactUint8Array(value, expectedLength, label);
  const index = firstNonBinaryByte(exact);
  if (index >= 0) {
    throw new ContractError('binary-bytes',
      `${label} value ${index} must be exactly 0 or 1.`
    );
  }
  return exact;
}

/**
 * A view's layout key: the identity of the embedding its positions belong
 * to, or exact null for a live view that shows no layout (no dataset, or
 * cells with no embedding enabled).
 *
 * @param {unknown} layoutKey
 * @param {string} label
 * @returns {string|null}
 */
function assertViewLayoutKey(layoutKey, label) {
  if (
    layoutKey !== null &&
    (typeof layoutKey !== 'string' || layoutKey.length === 0)
  ) {
    throw new ContractError('layout-key',
      `${label} layoutKey must be a non-empty string or exact null.`
    );
  }
  return layoutKey;
}

/**
 * The live cells a scene publishes (`setData`, `resizeLiveCells`):
 * `pointCount` cells, each with its colors and transparency, and the
 * positions of the layout the live view shows. A scene of cells with no
 * layout (a file that stores no embedding, or one whose mapping enables
 * none) publishes `positions`, `layoutKey` and `dimensionLevel` all null:
 * its cells exist and are colored, filtered and highlighted, but nothing is
 * drawn. The scene with no dataset is that scene with no cells.
 *
 * @param {unknown} payload
 * @returns {{
 *   positions: Float32Array|null,
 *   colors: Uint8Array,
 *   transparency: Uint8Array,
 *   dimensionLevel: 1|2|3|null,
 *   layoutKey: string|null,
 *   pointCount: number
 * }}
 */
function assertViewerDataPayload(payload) {
  const exact = requireExactKeys(
    payload,
    [
      'positions',
      'colors',
      'transparency',
      'dimensionLevel',
      'layoutKey',
      'pointCount'
    ],
    'Viewer data'
  );
  const pointCount = exact.pointCount;
  if (!Number.isSafeInteger(pointCount) || pointCount < 0) {
    throw new ContractError('viewer-point-count', 'Viewer data pointCount must be a safe integer of at least 0.');
  }
  const layoutKey = assertViewLayoutKey(exact.layoutKey, 'Viewer data');
  const dimensionLevel = exact.dimensionLevel;
  if ((exact.positions === null) !== (layoutKey === null) || (dimensionLevel === null) !== (layoutKey === null)) {
    throw new ContractError('viewer-positions-together',
      'Viewer data names positions, their layout and their dimension together, or none of them.'
    );
  }
  if (layoutKey !== null) {
    getDefaultNavigationMode(dimensionLevel);
    // Positions carry exactly the embedding's components per point, so the
    // published dimension is also their stride (data/position-layout.js).
    assertCellPositions(
      exact.positions,
      pointCount * dimensionLevel,
      dimensionLevel,
      'Viewer positions'
    );
  }
  assertExactUint8Array(exact.colors, pointCount * 4, 'Viewer colors');
  assertTransparencyArray(
    exact.transparency,
    pointCount,
    'Viewer transparency'
  );
  return {
    positions: exact.positions,
    colors: exact.colors,
    transparency: exact.transparency,
    dimensionLevel,
    layoutKey,
    pointCount
  };
}

function assertCentroidPayload(payload) {
  const exact = requireExactKeys(
    payload,
    ['positions', 'colors'],
    'Centroid data'
  );
  if (
    !(exact.positions instanceof Float32Array) ||
    exact.positions.length % 3 !== 0
  ) {
    throw new ContractError('centroid-positions',
      'Centroid positions must be a Float32Array with exactly three values per centroid.'
    );
  }
  const count = exact.positions.length / 3;
  assertFiniteFloat32Array(
    exact.positions,
    count * 3,
    'Centroid positions'
  );
  assertExactUint8Array(exact.colors, count * 4, 'Centroid colors');
  return {
    positions: exact.positions,
    colors: exact.colors,
    count
  };
}

function cloneSnapshotMeta(value, label = 'Snapshot metadata') {
  const exact = requireExactKeys(
    value,
    ['filtersText'],
    label
  );
  if (
    !Array.isArray(exact.filtersText) ||
    exact.filtersText.some(
      (entry) =>
        typeof entry !== 'string' ||
        entry.length === 0 ||
        entry.trim() !== entry
    )
  ) {
    throw new ContractError('snapshot-filters-text',
      `${label} filtersText must be an array of non-empty trimmed strings.`
    );
  }
  return { filtersText: [...exact.filtersText] };
}

function assertSnapshotFieldDescriptor(fieldKey, fieldKind) {
  if (fieldKey === null || fieldKind === null) {
    if (fieldKey !== null || fieldKind !== null) {
      throw new ContractError('snapshot-field-pair',
        'Snapshot fieldKey and fieldKind must both be null or both be present.'
      );
    }
    return;
  }
  // The field's own name, white space at an end included.
  if (typeof fieldKey !== 'string' || fieldKey.length === 0) {
    throw new ContractError('exact-text', 'Snapshot field key must be one non-empty string.');
  }
  if (fieldKind !== 'category' && fieldKind !== 'continuous') {
    throw new ContractError('snapshot-field-kind',
      'Snapshot field kind must be exactly "category", "continuous", or null.'
    );
  }
}

function assertSnapshotConfig(config, sourcePointCount) {
  const exact = requireExactKeys(
    config,
    [
      'cameraState',
      'centroidColors',
      'centroidPositions',
      'colors',
      'dimensionLevel',
      'fieldKey',
      'fieldKind',
      'label',
      'meta',
      'sourceViewId',
      'transparency'
    ],
    'Snapshot configuration'
  );
  assertNonEmptyTrimmedString(exact.label, 'Snapshot label');
  assertSnapshotFieldDescriptor(exact.fieldKey, exact.fieldKind);
  assertExactUint8Array(
    exact.colors,
    sourcePointCount * 4,
    'Snapshot colors'
  );
  assertTransparencyArray(
    exact.transparency,
    sourcePointCount,
    'Snapshot transparency'
  );
  const centroidArrays = [
    exact.centroidPositions,
    exact.centroidColors
  ];
  const allCentroidsNull = centroidArrays.every((value) => value === null);
  if (
    !allCentroidsNull &&
    centroidArrays.some((value) => value === null)
  ) {
    throw new ContractError('snapshot-centroids-together',
      'Snapshot centroid positions and colors must be published together.'
    );
  }
  let centroidCount = 0;
  if (!allCentroidsNull) {
    if (
      !(exact.centroidPositions instanceof Float32Array) ||
      exact.centroidPositions.length % 3 !== 0
    ) {
      throw new ContractError('snapshot-centroid-positions',
        'Snapshot centroid positions must contain complete Float32 XYZ triples.'
      );
    }
    centroidCount = exact.centroidPositions.length / 3;
    assertFiniteFloat32Array(
      exact.centroidPositions,
      centroidCount * 3,
      'Snapshot centroid positions'
    );
    assertExactUint8Array(
      exact.centroidColors,
      centroidCount * 4,
      'Snapshot centroid colors'
    );
  }
  const dimensionLevel = exact.dimensionLevel;
  getDefaultNavigationMode(dimensionLevel);
  const cameraState = cloneCameraState(
    exact.cameraState,
    'Snapshot camera state'
  );
  return {
    label: exact.label,
    fieldKey: exact.fieldKey,
    fieldKind: exact.fieldKind,
    // A snapshot's colors are kept by reference: the application never writes
    // into an array it has handed to a snapshot (a recolor publishes a new
    // one), which is the same contract the renderer's snapshot store states.
    // Transparency is copied, because the viewer must keep the accepted
    // generation to restore when a later publication fails.
    colors: exact.colors,
    transparency: new Uint8Array(exact.transparency),
    centroidPositions: allCentroidsNull
      ? null
      : new Float32Array(exact.centroidPositions),
    centroidColors: allCentroidsNull
      ? null
      : new Uint8Array(exact.centroidColors),
    centroidCount,
    meta: cloneSnapshotMeta(exact.meta),
    cameraState,
    dimensionLevel
  };
}

function assertCentroidLabelEntries(labels) {
  if (!Array.isArray(labels)) {
    throw new ContractError('centroid-labels', 'Centroid labels must be an array.');
  }
  for (const [index, item] of labels.entries()) {
    const isRecord = item !== null && typeof item === 'object' && Object.getPrototypeOf(item) === Object.prototype;
    const hasAlpha = isRecord && Object.hasOwn(item, 'alpha');
    const hasCells = isRecord && Object.hasOwn(item, 'cells');
    if (
      !isRecord ||
      Object.keys(item).length !== 2 + Number(hasAlpha) + Number(hasCells) ||
      !(item.el instanceof HTMLElement) ||
      !Array.isArray(item.position) ||
      item.position.length !== 3 ||
      !item.position.every(
        (value) => typeof value === 'number' && Number.isFinite(value)
      ) ||
      (
        hasAlpha &&
        (
          typeof item.alpha !== 'number' ||
          !Number.isFinite(item.alpha) ||
          item.alpha < 0 ||
          item.alpha > 1
        )
      ) ||
      (hasCells && (!Number.isInteger(item.cells) || item.cells < 0))
    ) {
      throw new ContractError('centroid-label',
        `Centroid label ${index} must be an exact element/finite-3D-position record with optional finite alpha from 0 through 1 and optional count of cells.`
      );
    }
  }
  return labels;
}

function assertViewerBackground(mode) {
  if (!isViewerBackground(mode)) {
    throw new ContractError('viewer-background', VIEWER_BACKGROUND_ERROR_MESSAGE);
  }
  return mode;
}

function assertRenderMode(mode) {
  if (!VALID_RENDER_MODES.has(mode)) {
    throw new ContractError('render-mode', 'Render mode must be exactly "points" or "smoke".');
  }
  return mode;
}

export {
  assertCentroidLabelEntries,
  assertCellPositions,
  assertCentroidPayload,
  assertExactBoolean,
  assertExactFunction,
  assertExactUint8Array,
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
};
