/**
 * @fileoverview What a field of the page is, whatever it is shown as.
 *
 * A field of the dataset (a column of `obs` or of an `obsm` element, one a
 * computation made among them, or a gene) is the name the dataset gave it,
 * `_originalKey` once it was renamed: no two of one source have the same. A
 * field the person or a notebook made is its id (`_userDefinedId`): its name
 * changes with a rename, and may be one the dataset gave a field that is
 * shown under another name or was deleted. A feature of a modality the data
 * mapping does not map (`prot:CD3`, `state/managers/modality-features.js`)
 * stands among the person's own, after the mapped genes, and is read from the
 * file as they are: it is the name it was opened under, which no gene listed
 * has. So a name finds a field among those read from the file only
 * (`datasetFieldIndex`), and whatever the page keeps of a field, its values
 * first, it keeps under `fieldIdentity`.
 *
 * What a session writes of a field is the same, as a reference
 * (`state/domains/fields.js` `fieldRef`).
 *
 * The code fingerprint of every method that reads a field of the cells covers
 * this module (`scripts/kept-code-fingerprints.mjs`): `compute/obs-read.js`
 * reads a field by it.
 *
 * @module app/utils/field-identity
 */

/** Whether a field is one the dataset lists, not one the person or a notebook made. */
export const isDatasetField = field => field?._isUserDefined !== true;

/** What the field of a feature of a modality the data mapping does not map says it is of (`_sourceField.kind`). */
export const MODALITY_FEATURE = 'modality-feature';

/** Whether a field is such a feature, a gene by its modality's name (`prot:CD3`). */
export const isModalityFeature = field => field?._sourceField?.kind === MODALITY_FEATURE;

/** Whether a field's values are the file's own: a column, a gene of the mapped matrix, a feature of another modality. */
export const isReadFromFile = field => isDatasetField(field) || isModalityFeature(field);

/** The name the dataset gave a field of its own (a renamed one shows another). */
export const datasetKeyOf = field => field._originalKey || field.key;

/** The name in the file of what a field shows the values of: its own, or, for one made from a field of the file, that one's (`_sourceField`). */
export const sourceKeyOf = field => (isReadFromFile(field) ? datasetKeyOf(field) : field._sourceField?.sourceKey);

/** The categories a field stores, by code: a renamed one by the name it has in the dataset. */
export const storedCategoriesOf = field => (Object.hasOwn(field, '_originalCategories') ? field._originalCategories : field.categories);

/**
 * What a field is among the fields of its source (`obs` or `var`): the key
 * everything kept of it is under. A field of the person's own starts with
 * NUL, which no name in a file holds.
 *
 * @param {object} field
 * @returns {string}
 */
export function fieldIdentity(field) {
  return isReadFromFile(field) ? datasetKeyOf(field) : `\u0000${field._userDefinedId}`;
}

/**
 * Where the field read from the file as `key` is in a list of the page's fields, or -1.
 *
 * @param {ReadonlyArray<object|null>|null|undefined} fields
 * @param {string} key - As the dataset named it, or a feature of another modality by its modality's name
 * @returns {number}
 */
export function datasetFieldIndex(fields, key) {
  return (fields ?? []).findIndex(field => field != null && isReadFromFile(field) && datasetKeyOf(field) === key);
}

/**
 * What a field made from the field at `index` names as its source
 * (`_sourceField`): the file's column or gene, through every field made
 * from it on the way, so a rename or a deletion on that way leaves it be.
 * Null for one made from a field of the person's own that has no source:
 * that one can change, be renamed or go, and is named by nothing.
 *
 * @param {object} field - The field at `index`
 * @param {{kind: string, index: number}} as - `kind`: what the new field is of a field of the file
 * @returns {{kind: string, sourceKey: string, sourceIndex: number}|null}
 */
export function sourceOfFieldFrom(field, { kind, index }) {
  return isReadFromFile(field) ? { kind, sourceKey: datasetKeyOf(field), sourceIndex: index } : field._sourceField ?? null;
}
