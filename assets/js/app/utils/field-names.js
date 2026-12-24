/**
 * @fileoverview The one place a dataset's field is given the name it is shown
 * under, and what a reader of a whole list of names asks to know that they
 * are still those.
 *
 * A field is renamed in place, in the list it is of, so neither the list nor
 * the field says that a name changed. Whatever is made of every name of a
 * list (how a gene list's genes are identified: `analysis/shared/gene-sets.js`)
 * is kept with the list's revision and made again when it moved.
 *
 * @module utils/field-names
 */

/** @type {WeakMap<object, number>} */
const revisions = new WeakMap();

/**
 * How many times a field of `fields` was given another name.
 * @param {object} fields
 * @returns {number}
 */
export const namesRevision = fields => revisions.get(fields) ?? 0;

/**
 * Show a field of a dataset under `name`, keeping the dataset's own
 * (`_originalKey`) where that is another.
 *
 * @param {object[]} fields - The list it is of
 * @param {{key: string, _originalKey?: string}} field
 * @param {string} originalKey - The dataset's name of it
 * @param {string} name
 */
export function showFieldAs(fields, field, originalKey, name) {
  if (field.key !== name) revisions.set(fields, namesRevision(fields) + 1);
  field.key = name;
  if (name === originalKey) delete field._originalKey;
  else field._originalKey = originalKey;
}
