/**
 * Field constants + helpers used across the app.
 *
 * Why this exists:
 * - Avoids magic strings (`'obs'`, `'var'`, `'category'`, …) sprinkled everywhere
 * - Makes refactors safer (single source of truth)
 * - Enables lightweight "type safety" via well-known enums + validators
 *
 * This file is intentionally dependency-free.
 */

export const FieldKind = Object.freeze({
  CATEGORY: 'category',
  CONTINUOUS: 'continuous'
});

export const FieldSource = Object.freeze({
  OBS: 'obs',
  VAR: 'var'
});

export const ChangeType = Object.freeze({
  RENAME: 'rename',
  CATEGORY_RENAME: 'category-rename',
  CATEGORY_ORDER: 'category-order',
  DELETE: 'delete',
  RESTORE: 'restore',
  CREATE: 'create',
  UPDATE: 'update'
});

export const OverlapStrategy = Object.freeze({
  FIRST: 'first',
  LAST: 'last',
  OVERLAP_LABEL: 'overlap-label',
  INTERSECTIONS: 'intersections'
});

/** The `_operation.type` of a field made of what a table says of another field's categories (the `field.from-table` action). */
export const TABLE_COLUMN_OPERATION = 'table-column';

/** What made a column of what a table says of each cell (`field.push` with `from`): its `_operation.type`. */
export const CELLS_TABLE_OPERATION = 'cells-table';

/** What made a column of the categories cells have in several others (`field.combine`): its `_operation.type`. */
export const COMBINE_OPERATION = 'combine';

/**
 * The one spelling of the category of cells without a label: a deleted
 * category's cells (`category.delete`), the cells on no page of Create
 * categorical (`field.create-from-pages`, the builder).
 */
export const UNASSIGNED_LABEL = 'Unassigned';

/** The one option of a list of fields that has none to offer: short, so it shows whole in the narrowest list. */
export const NONE_TO_CHOOSE = 'None to choose';

/**
 * Generate a stable composite identifier for a field.
 * Used for registries that must survive display renames.
 * @param {string} source - 'obs' | 'var'
 * @param {string} fieldKey - Original field key
 * @returns {string} Composite key 'source:fieldKey'
 */
export function makeFieldId(source, fieldKey) {
  return `${source}:${fieldKey}`;
}

let _idCounter = 0;

/**
 * Generate a reasonably-unique runtime ID (sufficient for client-only state).
 * @param {string} [prefix='id']
 * @returns {string}
 */
export function generateId(prefix = 'id') {
  _idCounter += 1;
  return `${prefix}_${Date.now()}_${_idCounter}`;
}
