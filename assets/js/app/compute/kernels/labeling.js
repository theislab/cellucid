/**
 * @fileoverview What the kernels of the methods that read one labeling over
 * a graph (`label-purity.js`, `label-propagation.js`) say alike, said once:
 * the labeling the plan resolved, and the categories a run is laid out for.
 *
 * Numbers only: each kernel imports this, so it is part of their kept code.
 *
 * @module app/compute/kernels/labeling
 */

import { KernelRefusal } from '../../../numerics/refusal.js';

/**
 * The labeling a plan reads (`shape.labelings.labels`), or a refusal: both
 * methods are of one labeling's categories.
 *
 * @template {{categories: number|null}} L
 * @param {{labelings: {labels: L|null}}} shape
 * @returns {L}
 */
export function labelingOf(shape) {
  const labeling = shape.labelings.labels;
  if (labeling === null) throw new KernelRefusal('no-labels');
  return labeling;
}

/**
 * The categories a run is laid out for: the labeling's; for one a step of
 * the same run makes, whose categories are not known before it is stored,
 * an estimate for the price alone (`√cells`, about what clustering a
 * neighbor graph gives), which the run replaces once they are known
 * (`resolve.js` `planSignature`).
 *
 * @param {{categories: number|null}} labeling
 * @param {number} cells
 * @returns {number}
 */
export const classesOf = (labeling, cells) => labeling.categories ?? Math.max(2, Math.round(Math.sqrt(cells)));
