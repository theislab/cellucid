/**
 * The column an analysis named (a result's groups, a setting's field), as it
 * can be when the analyses are captured again or put back: not read yet
 * (another field under the key, a dataset read again), with fewer categories
 * than it had, with as many under other labels, with the same labels in
 * another order, and gone. Each is `[words, column]`: `column` is what the
 * field `cell_type` holds (`{categories}`, null categories for one not read
 * yet), or null for a dataset without the field.
 */
export const COLUMN_SINCE = Object.freeze([
  ['not read yet', { categories: null }],
  ['with fewer categories', { categories: ['0', '1'] }],
  ['with as many categories under other labels', { categories: ['0', '1', '2', '3'] }],
  ['with the same categories in another order', { categories: ['Monocyte', 'NK cell', 'B cell', 'T cell'] }],
  ['removed', null],
]);
