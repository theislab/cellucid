/**
 * @fileoverview The transform from the coordinates a file holds to the ones
 * shown, and back: `{center, scale}`, with `turned: true` for a layout shown
 * half a turn about its x axis.
 *
 * `shown = (stored - center) * scale` on every axis; where the transform is
 * `turned`, y and z are then negated. A tissue is shown so (`tissue.js`): row
 * 0 of an image is its top, so its y grows downwards. In a plane the half
 * turn is the y axis alone; in space it is a rotation, so nothing is
 * mirrored and left stays left.
 *
 * The reader worker makes the transform with an embedding's coordinates
 * (`embedding-payload.js`), the dimension manager keeps it by layout
 * (`getNormTransform`), and centroids, vectors, a figure's axes and the scale
 * bar go through it.
 *
 * @module data/display-transform
 */

import { ContractError } from '../utils/errors.js';

/**
 * @typedef {Object} DisplayTransform
 * @property {ReadonlyArray<number>} center - Three stored coordinates (0 for an absent axis)
 * @property {number} scale - Shown units a stored unit, positive
 * @property {true} [turned] - y and z are negated; absent when they are not
 */

/**
 * A transform's record: `turned` is written only where it is so.
 *
 * @param {ReadonlyArray<number>} center
 * @param {number} scale
 * @param {boolean} [turned]
 * @returns {Readonly<DisplayTransform>}
 */
export function displayTransform(center, scale, turned = false) {
  return Object.freeze({ center: Object.freeze([...center]), scale, ...(turned ? { turned: /** @type {true} */ (true) } : {}) });
}

/** What an axis's shown coordinate is multiplied by: the scale, negated on the axes a turned layout turns. */
export function axisScale({ scale, turned }, axis) {
  return turned === true && axis > 0 ? -scale : scale;
}

/** The shown coordinate of a stored one. */
export function shownCoordinate(stored, axis, transform) {
  return (stored - transform.center[axis]) * axisScale(transform, axis);
}

/** The stored coordinate of a shown one. */
export function storedCoordinate(shown, axis, transform) {
  return shown / axisScale(transform, axis) + transform.center[axis];
}

/**
 * `transform` when it is one, exactly; else a `ContractError`.
 *
 * @param {unknown} transform
 * @param {string} what - what holds it, for the message
 * @returns {DisplayTransform}
 */
export function requireDisplayTransform(transform, what) {
  const record = /** @type {any} */ (transform);
  const whole = record !== null && typeof record === 'object' && Object.keys(record).every(key => ['center', 'scale', 'turned'].includes(key))
    && Array.isArray(record.center) && record.center.length === 3 && record.center.every(value => Number.isFinite(value))
    && Number.isFinite(record.scale) && record.scale > 0
    && (!Object.hasOwn(record, 'turned') || record.turned === true);
  if (!whole) throw new ContractError('display-transform', `${what} must hold three finite center coordinates and a positive scale (and turned: true where y is).`);
  return record;
}
