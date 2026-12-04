/**
 * @fileoverview How the kernels that order cells from a root (`dpt`,
 * `palantir`) record it and say the cells they found: the root as a recipe
 * holds it, and a scope row as the original position of its cell.
 *
 * @module app/compute/kernels/root
 */

/**
 * The root as the recipe records it: the option's value with the field's
 * stored key and the stored category the plan placed it as (`shape.cell`);
 * null while none is chosen (a recipe of the defaults).
 *
 * @param {{field: string, category: string, cell: number|null}|null} root
 * @param {{field: string, category: string}|undefined} placed
 * @returns {{field: string, category: string, cell: number|null}|null}
 */
export function rootRecipe(root, placed) {
  if (root === null) return null;
  return { field: placed?.field ?? root.field, category: placed?.category ?? root.category, cell: root.cell ?? null };
}

/**
 * The original position of a scope row, by the scope's cells
 * (`shape.originals`; none: every cell of the file, a row its own position).
 *
 * @param {{originals?: ArrayLike<number>|null}} shape
 * @param {number} row
 * @returns {number}
 */
export function originalOf(shape, row) {
  return shape.originals === null || shape.originals === undefined ? row : shape.originals[row];
}
