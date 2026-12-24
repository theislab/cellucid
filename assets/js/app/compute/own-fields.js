/**
 * @fileoverview A field of the person's own as an input of a computation: a
 * field made from highlight pages, a merged or duplicated one, one a
 * notebook pushed.
 *
 * The file and the computed store hold none of its values: the page does
 * (`registries/user-defined-fields.js`), and the History keeps every value a
 * step read (`state/domains/field-overlays.js`). So a run is handed its codes
 * or values from here, and its recipe says what they are
 * (`recipe.js`, the form `{ own: digest }`), never which field held them:
 *
 * - **the digest** is the SHA-256 of a categorical field's codes on the run's
 *   cells and its category names, or of a numeric one's values there. The
 *   codes are taken as 32-bit integers and the values as doubles, so how the
 *   page stores them is not in it. The same labels on the same cells have
 *   one digest, whatever field holds them; the category names are in it
 *   because results hold them (a graph's groups, a dendrogram's leaves). The
 *   recipe holds the field's name beside it, as it holds a column's, since
 *   what a run writes is named by it (`<field>_purity`): the same labels
 *   under another name are another result.
 * - **the values' digest** (`OwnRead.values`) leaves the category names out: a
 *   mounted result notes it with the field (`ownNote`), which is how what a
 *   result is by follows its field when the field or a category is renamed,
 *   and stops following it once a cell has another category
 *   (`own-groups.js`).
 *
 * Labels name cells by original position (`cell-positions.js`), so they are
 * the same whichever cells are open; a cell of the run they hold nothing for
 * has no category (−1) or no value (NaN). Their arrays are replaced and never
 * written in place, so a digest is worked out once an array and a scope, and
 * a plan that holds its labels keeps them whatever is done to the field
 * afterwards.
 *
 * A copy of a numeric column of the file holds no values of its own: it is
 * read as the column it copies (`copiedColumn`), from the file, in the
 * precision the file has. A copy of any other numeric field holds its values.
 *
 * What anything made by a column of the cells was made of is one digest,
 * asked again later: `columnNow` says what the page has under the column's
 * name, and for a field of the person's own `readOwn` and `groupsAmong` name
 * its values. A result of an analysis says them (`analysis/shared/
 * result-provenance.js`), as a computed one does.
 *
 * @module app/compute/own-fields
 */

import { canonicalJson } from '../../data/anndata/transcode/kept-format.js';
import { fillHandoff, handoffType } from '../../numerics/engine/handoff.js';
import { allocateTypedArray } from '../../utils/large-arrays.js';
import { transformKey } from '../../data/expression-transform.js';
import { sha256Hex } from '../../utils/sha256.js';
import { datasetKeyOf, isDatasetField } from '../utils/field-identity.js';
import { groupsHeld, groupsNamed, originalColumn } from '../state/domains/cell-positions.js';
import { fieldNamedIn } from '../state/domains/fields.js';
import { labelsAt } from './run-order.js';

/**
 * @typedef {Object} OwnLabels - What a field says of the cells
 * @property {string|null} field - The user field's id; null for a column of the dataset read in its place, or of a result
 *   mounted no more (`kept-reads.js`)
 * @property {string} key - The name it is shown under
 * @property {ReadonlyArray<string>|null} categories - By code; null for a numeric field
 * @property {{cells: Uint32Array|null, values: any}} column - Its codes (a missing one as its storage marks it, −1 in an
 *   `Int32Array`) or values, by ascending original position (`cells` null: every cell of the file)
 */

/**
 * @typedef {Object} OwnScope - The cells a run is computed on
 * @property {string|null} digest - Null: every cell of the file
 * @property {number} n
 * @property {Uint32Array|null} originals - Ascending original positions; null: every cell of the file
 */

/**
 * @typedef {Object} OwnRead - What a run reads of labels: a plan's input holds it as `own`
 * @property {OwnLabels} labels
 * @property {OwnScope} scope
 * @property {string} digest - What its recipe names the labels by
 * @property {string} values - The digest of the codes or values alone
 */

/**
 * @typedef {Object} OwnRows - Rows of numbers the page hands over as it hands labels (`kept-reads.js` `rowsKeptAs`)
 * @property {{key: string}} labels - What they are named by
 * @property {OwnScope} scope
 * @property {number} width - The columns
 * @property {Float32Array} rows - A row a cell of the scope; NaN where there is none
 * @property {''} digest - None: no recipe names rows by what they hold
 */

/** The bits a double without a value has in a digest: one NaN, whichever the array held. */
const NAN_HIGH_WORD = 0x7ff80000;

/** By array of codes or values: its digest on each scope it was asked on (`valuesDigest`). @type {WeakMap<object, Map<string, Promise<string>>>} */
const valueDigests = new WeakMap();

/**
 * What a field of the person's own shown on the page says of the cells: a
 * categorical one, or a numeric one that holds its values.
 *
 * @param {{_userDefinedId: string, key: string, kind: string, categories?: string[], codes?: any, values?: any}} field - Loaded
 * @param {import('../../data/cell-identity.js').CellIdentity} identity
 * @returns {OwnLabels}
 */
export function ownLabelsOf(field, identity) {
  const categorical = field.kind === 'category';
  return {
    field: field._userDefinedId, key: field.key, categories: categorical ? [...field.categories] : null,
    column: originalColumn(identity, categorical ? field.codes : field.values),
  };
}

/**
 * What the field a `field-overlays` value shows under `name` said of the
 * cells: the labels as the History kept them for a step that read the value.
 * Null where it is no field of the person's own, or holds no values.
 *
 * @param {any} value
 * @param {string} name
 * @returns {OwnLabels|null}
 */
export function ownLabelsIn(value, name) {
  if (!Array.isArray(value?.userFields) || !Array.isArray(value.renamedFields)) return null;
  const { user } = /** @type {{user?: string}} */ (fieldNamedIn(value, 'obs', name));
  return ownLabelsHeld(user === undefined ? undefined : value.userFields.find(each => each.id === user));
}

/**
 * What one field of a `field-overlays` value's `userFields` says of the
 * cells; null for one that holds no values (purged, or a numeric copy).
 *
 * @param {any} item
 * @returns {OwnLabels|null}
 */
export function ownLabelsHeld(item) {
  const column = item?.codes ?? item?.values ?? null;
  return column === null ? null : { field: item.id, key: item.key, categories: item.kind === 'category' ? item.categories : null, column };
}

/**
 * The field that holds the values of a numeric field: the file's column a
 * copy names, as the page finds it when it reads the copy (null where the
 * file has none of that name), and `field` itself where it is no copy of one.
 *
 * @param {any} state
 * @param {any} field
 * @returns {any}
 */
export function copiedColumn(state, field) {
  if (field?._isUserDefined !== true || field.kind !== 'continuous' || (field._sourceField ?? null) === null) return field;
  return state.obsData.fields[state.copiedFieldIndex(field)] ?? null;
}

/**
 * A column of the cells as the page has it under a name now:
 *
 * - `stored`: one of the dataset, or computed here, by its key there (a
 *   numeric copy of it is read as the column it copies);
 * - `own`: a field of the person's own that holds its values, as it says
 *   them of the cells;
 * - `gene`: a numeric copy of a gene, said by the gene and the values it is
 *   read in;
 * - `gone`: no field has that name now.
 *
 * @typedef {{stored: string}|{own: OwnLabels}|{gene: string}|{gone: true}} ColumnNow
 */

/**
 * @param {any} state - The page's state (`DataState`)
 * @param {string} name - As the page shows it
 * @returns {ColumnNow}
 */
export function columnNow(state, name) {
  const fields = state?.obsData?.fields;
  // A page that lists no fields yet: the dataset's, by the name given.
  if (!Array.isArray(fields)) return { stored: name };
  const shown = fields.find(each => each?.key === name && each._isDeleted !== true);
  if (shown === undefined) return { gone: true };
  const field = copiedColumn(state, shown);
  if (field === null) {
    const { kind, sourceKey } = shown._sourceField;
    if (kind !== 'gene-expression') return { gone: true };
    const { modality = null, expression = null } = state.getDataMapping?.() ?? {};
    return { gene: canonicalJson([sourceKey, modality, expression, transformKey(state.getExpressionTransform())]) };
  }
  return isDatasetField(field) ? { stored: datasetKeyOf(field) } : { own: ownLabelsOf(field, state.cellIdentity) };
}

/** The digest of labels' codes or values on a scope, worked out once an array and a scope. */
function valuesDigest(labels, scope) {
  const { values } = labels.column;
  let known = valueDigests.get(values);
  if (known === undefined) valueDigests.set(values, known = new Map());
  const cells = String(scope.digest);
  let digest = known.get(cells);
  if (digest === undefined) {
    const at = labelsAt(labels, scope);
    if (at instanceof Float64Array) {
      // A value has one form: no negative zero, and one NaN.
      const words = new Uint32Array(at.buffer, at.byteOffset, 2 * at.length);
      for (let row = 0; row < at.length; row++) {
        if (at[row] === at[row]) {
          at[row] += 0;
        } else {
          words[2 * row] = 0;
          words[2 * row + 1] = NAN_HIGH_WORD;
        }
      }
    }
    digest = sha256Hex(new Uint8Array(at.buffer, at.byteOffset, at.byteLength));
    known.set(cells, digest);
    // Asked again after a failure.
    digest.catch(() => known.delete(cells));
  }
  return digest;
}

/**
 * The digest of which cells are in which of these categories: the same for
 * the same groups of cells, whatever they are called and however they are
 * numbered, and whatever is done among the other categories. What it is of,
 * `groupsNamed`, is what the history and the figure page compare of the field
 * too (`state/domains/field-overlays.js`), so the three say the same.
 *
 * @param {OwnLabels} labels - Of a categorical field
 * @param {ReadonlyArray<string>} among - The categories a result reads of it, by name
 * @param {number} nObs - How many cells the dataset has
 * @returns {Promise<string>}
 */
export function groupsAmong(labels, among, nObs) {
  const categories = /** @type {ReadonlyArray<string>} */ (labels.categories);
  // Null, another answer than any group's, where the field has one of the names no more (merged into another).
  const read = groupsNamed(groupsHeld(nObs, labels.column, categories.length), categories, among);
  return sha256Hex(new TextEncoder().encode(canonicalJson(read)));
}

/**
 * What a run on `scope` reads of `labels`.
 *
 * @param {OwnLabels} labels
 * @param {OwnScope} scope
 * @returns {Promise<OwnRead>}
 */
export async function readOwn(labels, { digest, n, originals }) {
  const scope = { digest, n, originals };
  const values = await valuesDigest(labels, scope);
  const named = labels.categories === null ? values
    : await sha256Hex(new TextEncoder().encode(canonicalJson({ categories: labels.categories, codes: values })));
  return { labels, scope, digest: named, values };
}

/**
 * Hand what a run reads of labels to a step, whole: the answer is that of the
 * reader's fill of a column of the cells (`data/anndata/reader/compute-reads.js`
 * `fillObsValues`), and of rows its fill of those (`fillObsmRows`).
 *
 * @param {OwnRead|OwnRows} own
 * @param {import('../../numerics/engine/handoff.js').ArrayHandoff} target
 * @param {AbortSignal|null} signal
 * @returns {Promise<{rows: number, missing: number, categories?: string[]}|{rows: number, width: number, nonFinite: Uint32Array}>}
 */
export async function fillOwn(own, target, signal) {
  if ('rows' in own) return fillRows(own, target, signal);
  const { labels, scope } = own;
  const at = labelsAt(labels, scope);
  let missing = 0;
  if (labels.categories !== null) {
    for (let row = 0; row < at.length; row++) if (at[row] < 0) missing++;
  } else {
    // A value minus itself is 0 only where it is finite: NaN and the infinities are no value.
    for (let row = 0; row < at.length; row++) if (at[row] - at[row] !== 0) missing++;
  }
  const Type = /** @type {any} */ (handoffType(target));
  /** @type {any} */
  let handed = at;
  if (!(at instanceof Type)) {
    handed = allocateTypedArray(Type, at.length, 'The labels of a run\'s cells');
    handed.set(at);
  }
  await fillHandoff(target, handed, signal);
  return { rows: at.length, missing, ...(labels.categories === null ? {} : { categories: [...labels.categories] }) };
}

/** `fillOwn` of rows. */
async function fillRows({ scope: { n }, width, rows }, target, signal) {
  const nonFinite = [];
  for (let row = 0; row < n; row++) {
    // A value minus itself is 0 only where it is finite.
    for (let at = row * width; at < (row + 1) * width; at++) {
      if (rows[at] - rows[at] === 0) continue;
      nonFinite.push(row);
      break;
    }
  }
  await fillHandoff(target, rows, signal);
  return { rows: n, width, nonFinite: Uint32Array.from(nonFinite) };
}

/**
 * What a mounted result notes of a field of the person's own it read
 * (`computed-value.js` `OwnNote`): the field, the digest of its codes or
 * values, and what its categories were called.
 *
 * @param {OwnRead} own
 * @returns {import('./computed-value.js').OwnNote}
 */
export const ownNote = ({ labels, values }) => ({ field: labels.field, values, categories: labels.categories === null ? null : [...labels.categories] });
