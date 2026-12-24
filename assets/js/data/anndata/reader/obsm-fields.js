/**
 * The reader's obsm column fields: each column of each `obsm` element it
 * can read as one number (or one category) a cell, stored or computed,
 * mounted or not made yet, offered as a field of the cells under the name
 * rule of `../../obsm-column-fields.js` (`X_pca[3]`,
 * `palantir_fate_probabilities[Beta]`), and read through the reader's obs
 * field calls (`fields.js`) as a column of `obs` would be.
 *
 * What is offered is listed from metadata alone: a dense numeric array of
 * one row a cell (one column when it is one-dimensional), a data frame (a
 * computed one from what its record says, `about.columns`, so a frame whose
 * bytes are not here lists its columns), and a sparse matrix of one row a
 * cell, whose column is read into a dense column. The names a file keeps in
 * `uns` for an array's columns are the one thing read, with the structure
 * (`readObsmNames`): they are the fields' names. Each element that is
 * offered nothing is named with why. The table is made from the open root
 * the first time it is asked for after the root changed (an opening, a
 * mount, an opening read again with other cells), and from the keys `obs`
 * holds there and the person's own fields' keys (`setOwnFieldKeys`).
 *
 * A method group of `AnnDataReader` (`../reader.js`), mixed onto its
 * prototype: `this` is the reader. It writes `_obsmFieldMemo` and
 * `_ownFieldKeys`, and forgets what `fields.js` cached of an obsm column
 * field whose element changed (`_forgetObsmColumnFields`).
 *
 * @module data/anndata/reader/obsm-fields
 */

import { isGroup, normalizeSelection } from '../../../formats/store.js';
import { isAnnDataNumericValueKind } from '../../anndata-value-kinds.js';
import { fieldKeyDefect } from '../../field-key.js';
import { obsmColumnFields, obsmColumnNames, obsmNameLists, unlistedObsmColumnWords } from '../../obsm-column-fields.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { readText } from '../dataframe.js';
import { attributeValue, child, encodingType, textArrayOf, valueKind } from '../elements.js';
import { ownRef, presentedRef } from '../element-slots.js';
import { sparseContract } from '../sparse.js';
import { columnOf, encodingAttrs, sparseColumnOf, viewArray, viewGroup } from '../views/view-nodes.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';
import { ContractError } from '../../../utils/errors.js';

/**
 * @typedef {{obsm: string, column: number|string, at: number|null, kind: 'array'|'frame'|'sparse'}} ObsmFieldSource
 *   `at`: the column's place in an array of numbers (a dense or sparse element), null for a data frame's
 * @typedef {{fields: Array<{key: string, obsm: string, column: number|string, at: number|null}>,
 *   unlisted: Array<{key: string|null, obsm: string, column: number|string|null, why: string}>}} ObsmFieldListing
 *   What the reader offers, as the snapshot carries it: each field in order; each column not offered (and each
 *   element offered nothing, `key` and `column` null) with why
 */

/** The columns of a two-dimensional `obsm` element of numbers, dense or sparse; null for any other. */
function arrayWidth(node) {
  const shape = node?.kind === 'array'
    ? (isAnnDataNumericValueKind(valueKind(node)) ? node.shape : null)
    : (isGroup(node) && ['csr_matrix', 'csc_matrix'].includes(encodingType(node)) ? attributeValue(node, 'shape') : null);
  return Array.isArray(shape) && shape.length === 2 ? Number(shape[1]) : null;
}

/**
 * The names a store keeps in `uns` for the columns of its `obsm` arrays
 * (`obsmNameLists`), by the element's key as the root presents it; a
 * modality's array is named in that modality's `uns`. A file that keeps no
 * such list reads nothing.
 *
 * @param {Object} root - The store's, every cell's
 * @param {{signal?: AbortSignal|null, activity?: Object|null}} readOptions
 * @returns {Promise<Map<string, string[]>>}
 */
export async function readObsmNames(root, readOptions) {
  const obsm = child(root, 'obsm');
  const mod = child(root, 'mod');
  const modalities = isGroup(mod) ? mod.keys().map(String) : null;
  /** @type {Map<string, string[]>} */
  const names = new Map();
  await Promise.all((isGroup(obsm) ? obsm.keys() : []).map(async presented => {
    const width = arrayWidth(obsm.get(presented));
    if (width === null) return;
    const { modality, key } = ownRef({ slot: 'obsm', key: presented }, modalities);
    const uns = child(modality === null ? root : child(mod, modality), 'uns');
    for (const list of obsmNameLists(key)) {
      const node = child(uns, list);
      // A nullable one is a group, its arrays known once it is loaded.
      if (encodingType(node) === 'nullable-string-array') await node.load([''], readOptions);
      if (textArrayOf(node)?.shape[0] !== width) continue;
      const named = obsmColumnNames(await readText(node, `uns['${list}']`, readOptions), width);
      if (named === null) continue;
      names.set(presented, named);
      return;
    }
  }));
  return names;
}

/**
 * What one `obsm` element offers, from what it says of itself: an entry of
 * the name rule and how its columns are read, or why it offers nothing.
 *
 * @param {string} key - As the root presents it
 * @param {Object} node - The element as the root presents it
 * @param {number} nObs
 * @param {string[]|null} names - Its columns' names, where the file keeps them (`readObsmNames`)
 * @returns {{entry: import('../../obsm-column-fields.js').ObsmColumnEntry, kind: 'array'|'frame'|'sparse'}|{why: string}}
 */
function storedOffer(key, node, nObs, names) {
  /** @param {number} width @returns {import('../../obsm-column-fields.js').ObsmColumnEntry} */
  const numbered = width => (names === null ? { key, kind: 'array', width } : { key, kind: 'frame', columns: names });
  if (node?.kind === 'array') {
    const shape = node.shape ?? [];
    if (!isAnnDataNumericValueKind(valueKind(node))) return { why: 'it holds no numbers' };
    if (shape.length !== 1 && shape.length !== 2) return { why: 'it is not a one- or two-dimensional array' };
    if (shape[0] !== nObs) return { why: `it has ${formatCountOf(shape[0], 'row')}, the dataset has ${formatCountOf(nObs, 'cell')}` };
    return { entry: numbered(shape.length === 1 ? 1 : shape[1]), kind: 'array' };
  }
  if (!isGroup(node)) return { why: 'it is neither an array nor a data frame' };
  const encoding = encodingType(node);
  if (encoding === 'dataframe') {
    const order = attributeValue(node, 'column-order');
    if (!Array.isArray(order)) return { why: 'its column order is not a list' };
    return { entry: { key, kind: 'frame', columns: order.map(String) }, kind: 'frame' };
  }
  if (encoding === 'csr_matrix' || encoding === 'csc_matrix') {
    const shape = attributeValue(node, 'shape');
    if (!Array.isArray(shape) || shape.length !== 2) return { why: 'its shape is not two numbers' };
    const [rows, width] = shape.map(Number);
    if (rows !== nObs) return { why: `it has ${formatCountOf(rows, 'row')}, the dataset has ${formatCountOf(nObs, 'cell')}` };
    return { entry: numbered(width), kind: 'sparse' };
  }
  return { why: `it is ${encoding === '' ? 'a group' : `an '${encoding}' element`}, not an array or a data frame` };
}

/**
 * What a mounted `obsm` element offers, from what its record (or its
 * request, while it stands in) says of it: its columns, whether or not its
 * bytes are here.
 *
 * @param {string} key - As the root presents it
 * @param {{form: string, about: Object}} entry - The mount table's entry
 * @returns {{entry: import('../../obsm-column-fields.js').ObsmColumnEntry, kind: 'array'|'frame'}}
 */
function mountedOffer(key, { form, about }) {
  if (form === 'frame') return { entry: { key, kind: 'frame', columns: Array.from(about?.columns ?? [], String) }, kind: 'frame' };
  const shape = Array.isArray(about?.shape) ? about.shape.map(Number) : [];
  return { entry: { key, kind: 'array', width: shape.length === 2 ? shape[1] : 1 }, kind: 'array' };
}

/**
 * An array of the rows `rows` of `real` (each a row of it, in that order),
 * read by reading `real` whole and picking them: a sparse matrix's column,
 * which has no rows of its own to read, on the open cells of a subsample.
 *
 * @param {Object} real - A one-dimensional array
 * @param {ArrayLike<number>} rows
 * @param {string} path
 * @returns {Object}
 */
function pickedRows(real, rows, path) {
  return viewArray(real, {
    path,
    shape: [rows.length],
    async read(selection, options) {
      const [[r0, r1]] = normalizeSelection([rows.length], selection, path);
      const whole = await real.read(null, options);
      const out = allocateTypedArray(/** @type {any} */ (whole.constructor), r1 - r0, path);
      for (let i = r0; i < r1; i++) out[i - r0] = whole[rows[i]];
      return out;
    },
  });
}

export class AnnDataReaderObsmFieldMethods {
  /**
   * The obsm column fields of the open root: each field key's source, and
   * the listing the snapshot carries. Made once a root (and again when the
   * person's own fields change).
   *
   * @this {import('../reader.js').AnnDataReader}
   * @returns {{table: Map<string, ObsmFieldSource>, listing: ObsmFieldListing}}
   */
  _obsmFields() {
    const root = this._root;
    const memo = this._obsmFieldMemo;
    if (memo !== null && memo.root === root && memo.own === this._ownFieldKeys) return memo;
    const mounted = new Map();
    for (const entry of this._mounted.values()) {
      const presented = presentedRef(entry);
      if (presented.slot === 'obsm') mounted.set(presented.key, entry);
    }
    const obsm = child(root, 'obsm');
    const entries = [];
    const reads = new Map();
    const unlisted = [];
    for (const key of isGroup(obsm) ? obsm.keys() : []) {
      const offer = mounted.has(key) ? mountedOffer(key, mounted.get(key)) : storedOffer(key, obsm.get(key), this._nObs, this._obsmColumnNames(key));
      if ('why' in offer) {
        unlisted.push({ key: null, obsm: key, column: null, why: `obsm['${key}'] offers no field: ${offer.why}.` });
        continue;
      }
      entries.push(offer.entry);
      // An array's named columns are read by their places.
      const places = offer.kind !== 'frame' && offer.entry.kind === 'frame' ? new Map(offer.entry.columns.map((name, at) => [name, at])) : null;
      reads.set(key, { kind: offer.kind, places });
    }
    const obs = child(root, 'obs');
    const obsKeys = new Set([...(isGroup(obs) ? obs.keys() : []), ...this._obsKeys, ...this._ownFieldKeys]);
    const { fields: made, unlisted: named } = obsmColumnFields(entries, obsKeys);
    const fields = made.filter(({ key, obsm: element, column }) => {
      const defect = fieldKeyDefect(key);
      if (defect !== null) unlisted.push({ key, obsm: element, column, why: `obsm['${element}'] column ${JSON.stringify(column)} is not listed: ${defect}.` });
      return defect === null;
    }).map(field => ({ ...field, at: reads.get(field.obsm).places?.get(field.column) ?? (typeof field.column === 'number' ? field.column : null) }));
    const table = new Map(fields.map(({ key, obsm: element, column, at }) => [key, { obsm: element, column, at, kind: reads.get(element).kind }]));
    const listing = {
      fields,
      unlisted: [...unlisted, ...named.map(item => ({ key: item.key, obsm: item.obsm, column: item.column, why: unlistedObsmColumnWords(item) }))],
    };
    this._obsmFieldMemo = { root, own: this._ownFieldKeys, table, listing };
    return this._obsmFieldMemo;
  }

  /**
   * The names the file keeps for the columns of its `obsm` array `key`, null
   * when it keeps none or a computed element stands under the key.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {string} key - As the root presents it
   * @returns {string[]|null}
   */
  _obsmColumnNames(key) {
    const names = this._obsmNames.get(key) ?? null;
    if (names === null) return null;
    for (const entry of this._mounted.values()) {
      const presented = presentedRef(entry);
      if (presented.slot === 'obsm' && presented.key === key) return null;
    }
    return names;
  }

  /**
   * The obsm column fields offered now, and what is not offered with why
   * (`ObsmFieldListing`), as the snapshot of an opening and of a mount
   * carry them.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @returns {ObsmFieldListing}
   */
  get obsmFields() {
    return this._root === null ? { fields: [], unlisted: [] } : this._obsmFields().listing;
  }

  /** The person's own fields' keys this reader was last told of. @this {import('../reader.js').AnnDataReader} */
  get ownFieldKeys() {
    return [...this._ownFieldKeys];
  }

  /**
   * The keys of the person's own fields (made on the page, never in the
   * file): an obsm column whose name one of them holds is that field, and
   * is not offered. The page tells the reader at an opening and whenever
   * its own fields change; what was read of a key that changes hands is
   * forgotten.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {ReadonlyArray<string>} keys
   * @returns {ObsmFieldListing}
   */
  setOwnFieldKeys(keys) {
    if (!Array.isArray(keys) || keys.some(key => typeof key !== 'string')) throw new ContractError('obsm-field-own-keys', 'The person\'s own fields are named by their keys, a list of text.');
    const next = new Set(keys);
    const changed = [...next, ...this._ownFieldKeys].filter(key => next.has(key) !== this._ownFieldKeys.has(key));
    this._ownFieldKeys = next;
    for (const key of changed) this._forgetObsField(key);
    return this.obsmFields;
  }

  /**
   * The frame that holds the obs field `key` on `root`: `obs` when it holds
   * a column of that key, else a frame of one column, the obsm column the
   * key names (`_obsmFields`), presented as an `obs` column of its kind:
   * an array's column (`columnOf`), a data frame's own column, a sparse
   * matrix's column read dense (`sparseColumnOf`; of the store as stored,
   * picked for the open cells of a subsample). A data frame is loaded (its
   * columns' metadata) before its column is presented.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {string} key
   * @param {{signal?: AbortSignal|null, activity?: Object|null}} [readOptions]
   * @param {Object|null} [on] - The store as stored (`_fullRoot`); null, the open cells' root
   * @returns {Promise<Object>}
   */
  async _obsFrame(key, readOptions = {}, on = null) {
    const root = on ?? this._root;
    const obs = root.get('obs');
    if (isGroup(obs) && obs.has(key)) return obs;
    const source = this._obsmFields().table.get(key);
    if (source === undefined) throw Object.assign(new Error(`Obs field '${key}' not found`), { code: 'obs-field-not-found' });
    const path = `/obsm/${source.obsm}/${source.column}`;
    const element = `obsm/${source.obsm}`;
    let node;
    if (source.kind === 'frame') {
      await root.load([{ path: element, depth: 1 }], { signal: readOptions.signal ?? null, activity: readOptions.activity ?? null });
      node = child(root.get(element), String(source.column));
      if (node === null) throw Object.assign(new Error(`${key} is not a column of obsm['${source.obsm}'].`), { code: 'obsm-field-column' });
    } else if (source.kind === 'sparse') {
      const stored = this._fullRoot ?? this._root;
      await stored.load([{ path: element, depth: 1 }], { signal: readOptions.signal ?? null, activity: readOptions.activity ?? null });
      const matrix = sparseContract(stored.get(element), this._format, `obsm['${source.obsm}']`);
      node = sparseColumnOf({ format: matrix.format, shape: matrix.shape, indptr: matrix.indptrArray, indices: matrix.indicesArray, data: matrix.dataArray }, source.at, { path });
      const fileRows = this._cellSubset?.fileRows ?? null;
      if (root !== stored && fileRows !== null) node = pickedRows(node, fileRows, path);
    } else {
      const array = root.get(element);
      node = array.shape.length === 1 ? viewArray(array, { path, attrs: encodingAttrs('array') }) : columnOf(array, source.at, { path });
    }
    return viewGroup({ path: '/obs', attrs: encodingAttrs('dataframe'), children: new Map([[key, () => node]]) });
  }

  /**
   * Forget what was read of the obsm column fields of the element `obsmKey`
   * (it left, or another is under its key now): every obs field cached
   * under a key it names (`<key>[…]`), whatever the table says now (the
   * entries of `fields.js`, `<what>:<key>`).
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {string} obsmKey - As the root presents it
   */
  _forgetObsmColumnFields(obsmKey) {
    const named = key => key.startsWith(`${obsmKey}[`) && key.endsWith(']');
    const keys = new Set([...this._categoryCodings.keys()].filter(named));
    for (const cached of this._cache.keys()) {
      const at = cached.indexOf(':');
      if (at > 0 && cached.startsWith('obs') && named(cached.slice(at + 1))) keys.add(cached.slice(at + 1));
    }
    for (const key of keys) this._forgetObsField(key);
  }
}
