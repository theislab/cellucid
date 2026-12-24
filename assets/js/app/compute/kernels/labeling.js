/**
 * @fileoverview What the kernels that read a labeling say alike, said once:
 * of the methods that read one over a graph (`label-purity.js`,
 * `label-propagation.js`), the labeling the plan resolved and the categories
 * a run is laid out for; of every method asked by categories of one, how its
 * recipe holds them and what its result calls them.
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

/**
 * @typedef {{field: string, categories: ReadonlyArray<string|number|boolean>}} ChosenCategories - Categories of a field, in
 *   the order named
 */

/**
 * The categories a run was asked by as its recipe records them: the field's
 * stored key and its stored categories, each as the column holds it (a
 * number, or yes or no, of a column of those), as the plan placed them
 * (`shape.categories`); the names asked where no plan placed them; null
 * where none was named.
 *
 * @param {ChosenCategories|null|undefined} named
 * @param {ChosenCategories|null|undefined} placed
 */
export function chosenRecipe(named, placed) {
  if (named === null || named === undefined) return null;
  return { field: placed?.field ?? named.field, categories: [...(placed?.categories ?? named.categories)] };
}

/**
 * What a run calls the categories of its recipe wherever it names something
 * by them: a label, a column, a category of the labeling it reads
 * (`filled.*.codes.categories`). A name is text, whatever the column holds.
 *
 * @param {Pick<ChosenCategories, 'categories'>} chosen
 */
export const chosenNames = ({ categories }) => categories.map(String);
