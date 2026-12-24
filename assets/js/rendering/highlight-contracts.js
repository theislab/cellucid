/**
 * @fileoverview The checks of what the highlight renderer, the selection
 * tools and their overlay are given: a view, its positions, transparency,
 * matrices and presented viewport. Each returns what it checked or throws.
 *
 * @module rendering/highlight-contracts
 */

import { formatCountOf } from '../utils/format-units.js';
import { ContractError } from '../utils/errors.js';

export function requireHighlightViewId(viewId, label = 'Highlight viewId') {
  if (typeof viewId !== 'string' || viewId.length === 0) {
    throw new ContractError('highlight-text', `${label} must be a non-empty string.`);
  }
  return viewId;
}

export function requireHighlightDimension(dimensionLevel) {
  if (
    !Number.isInteger(dimensionLevel) ||
    dimensionLevel < 1 ||
    dimensionLevel > 3
  ) {
    throw Object.assign(new RangeError(
      'Highlight dimensionLevel is required and must be exactly 1, 2, or 3.'
    ), { code: 'highlight-dimension' });
  }
  return dimensionLevel;
}

/**
 * Positions hold exactly `dimensionLevel` components per cell (x, xy or xyz;
 * see data/position-layout.js). Returns the point count.
 */
export function requireHighlightPositions(
  positions,
  dimensionLevel,
  label = 'Highlight positions'
) {
  const dimension = requireHighlightDimension(dimensionLevel);
  if (
    !(positions instanceof Float32Array) ||
    positions.length % dimension !== 0
  ) {
    throw new ContractError('highlight-positions',
      `${label} must be a Float32Array containing ${formatCountOf(dimension, 'value')} per cell.`
    );
  }
  return positions.length / dimension;
}

export function requireHighlightTransparency(transparency, pointCount) {
  if (
    !(transparency instanceof Uint8Array) ||
    transparency.length !== pointCount
  ) {
    throw new ContractError('highlight-transparency',
      `Highlight view transparency must be a Uint8Array with exactly ${formatCountOf(pointCount, 'entry', 'entries')}.`
    );
  }
  return transparency;
}

export function requireHighlightMatrix(matrix, label) {
  if (!(matrix instanceof Float32Array) || matrix.length !== 16) {
    throw new ContractError('highlight-matrix', `${label} must be a Float32Array with exactly 16 entries.`);
  }
  for (let i = 0; i < matrix.length; i++) {
    if (!Number.isFinite(matrix[i])) {
      throw new ContractError('highlight-matrix-finite', `${label} must contain only finite numbers.`);
    }
  }
  return matrix;
}

function requireHighlightDirection(direction, label) {
  if (!(direction instanceof Float32Array) || direction.length !== 3) {
    throw new ContractError('highlight-vector', `${label} must be a Float32Array with exactly 3 entries.`);
  }
  const squaredLength =
    direction[0] * direction[0] +
    direction[1] * direction[1] +
    direction[2] * direction[2];
  if (
    !Number.isFinite(squaredLength) ||
    Math.abs(squaredLength - 1) > 1e-5
  ) {
    throw new ContractError('highlight-direction', `${label} must be a normalized finite direction.`);
  }
  return direction;
}

export function requireFiniteHighlightNumber(value, label, positive = false) {
  if (!Number.isFinite(value) || (positive && value <= 0)) {
    const qualifier = positive ? 'positive finite' : 'finite';
    throw new ContractError('highlight-number', `${label} must be a ${qualifier} number.`);
  }
  return value;
}

export function requireHighlightViewport(viewport, label) {
  if (!viewport || typeof viewport !== 'object' || Array.isArray(viewport)) {
    throw new ContractError('highlight-viewport', `${label} must be an exact viewport object.`);
  }

  requireHighlightViewId(viewport.viewId, `${label} viewId`);
  requireFiniteHighlightNumber(viewport.vpWidth, `${label} width`, true);
  requireFiniteHighlightNumber(viewport.vpHeight, `${label} height`, true);
  requireFiniteHighlightNumber(viewport.vpAspect, `${label} aspect`, true);
  requireFiniteHighlightNumber(viewport.fov, `${label} field of view`, true);
  requireFiniteHighlightNumber(viewport.vpOffsetX, `${label} X offset`);
  requireFiniteHighlightNumber(viewport.vpOffsetY, `${label} Y offset`);
  requireFiniteHighlightNumber(viewport.vpLocalX, `${label} local X`);
  requireFiniteHighlightNumber(viewport.vpLocalY, `${label} local Y`);
  requireFiniteHighlightNumber(
    viewport.visibleOffsetX,
    `${label} visible X offset`
  );
  requireFiniteHighlightNumber(
    viewport.visibleOffsetY,
    `${label} visible Y offset`
  );
  requireFiniteHighlightNumber(
    viewport.visibleWidth,
    `${label} visible width`,
    true
  );
  requireFiniteHighlightNumber(
    viewport.visibleHeight,
    `${label} visible height`,
    true
  );
  requireFiniteHighlightNumber(
    viewport.projectionCenterNdcX,
    `${label} projection center`
  );
  requireHighlightMatrix(viewport.projectionMatrix, `${label} projection matrix`);
  requireHighlightDirection(viewport.cameraForward, `${label} camera forward`);
  requireFiniteHighlightNumber(
    viewport.cameraTargetRadius,
    `${label} camera target radius`,
    true
  );
  if (viewport.effectiveViewMatrix !== null) {
    requireHighlightMatrix(
      viewport.effectiveViewMatrix,
      `${label} effective view matrix`
    );
  }
  return viewport;
}

export function requireHighlightData(highlightData, pointCount = null) {
  if (!(highlightData instanceof Uint8Array)) {
    throw new ContractError('highlight-data-type', 'Highlight data must be a Uint8Array.');
  }
  if (pointCount !== null && highlightData.length !== pointCount) {
    throw Object.assign(new RangeError(
      `Highlight data must contain exactly ${formatCountOf(pointCount, 'entry', 'entries')}.`
    ), { code: 'highlight-data-length' });
  }
  return highlightData;
}
