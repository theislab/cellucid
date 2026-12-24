/**
 * What an AnnData file's `uns` says to Cellucid, read as plain values:
 * `uns['cellucid']` (what opening checks, its stored outlier quantiles
 * described, never read; the records the Python and R packages keep there),
 * the launch defaults' expression matrix, `uns['title']`, an obs field's
 * stored colors and `uns['log1p']`. Reading only: what a value means is the
 * adapter's (`anndata-cellucid-metadata.js`), and a copy writes `uns`
 * (`write/`). Used by the reader (`reader.js`) and the copy.
 *
 * @module data/anndata/uns
 */

import { isCancellation } from '../../utils/abort.js';
import { setOwnDataProperty } from '../../utils/exact-record.js';
import { isGroup } from '../../formats/store.js';
import { child, encodingType, textArrayOf, valueKind } from './elements.js';
import { ownRef } from './element-slots.js';
import { readText } from './dataframe.js';

/**
 * Children of `uns['cellucid']` the tree read leaves out: `history_applied`,
 * `gene_sets` and `pulled` are records the Python and R packages and a copy
 * keep on the data (each saved history applied, with the whole file when
 * asked; the gene sets and the columns a pull wrote), which can be large and
 * which opening does not use (the columns the applies and pulls wrote are
 * read from them when a launch names the file's columns,
 * `AnnDataReader.writtenObsKeys`). (`computed`, the results written into the
 * file, each with its recipe, is read: a state that names one of them finds
 * it in the file, `anndata-cellucid-metadata.js`.) `outlierQuantiles` holds one array per categorical field
 * (several MB each), so opening describes it (`describeStoredOutlierQuantiles`)
 * and a field's array is read only when its outlier filter is used
 * (`readStoredOutlierQuantiles`).
 */
const CELLUCID_UNREAD_KEYS = Object.freeze(['history_applied', 'gene_sets', 'pulled', 'outlierQuantiles']);

/**
 * What `uns['cellucid']['outlierQuantiles']` holds, from its metadata and two
 * scalars: `{latentKey, minPoints, fields: {<obs key>: {shape, dtype}}}` as
 * plain JSON values (`anndata-cellucid-metadata.js` checks them). No field's
 * values are read.
 */
async function describeStoredOutlierQuantiles(node, readOptions) {
  const label = "uns['cellucid']['outlierQuantiles']";
  if (!isGroup(node)) throw unsCellucidError('uns-cellucid-outliers', `${label} must be a mapping`);
  const scalar = async key => (node.has(key) ? readUnsTree(node.get(key), `${label}['${key}']`, readOptions) : undefined);
  const [latentKey, minPoints] = await Promise.all([scalar('latentKey'), scalar('minPoints')]);
  const description = { latentKey, minPoints, fields: {} };
  for (const key of node.keys()) {
    if (key !== 'latentKey' && key !== 'minPoints' && key !== 'fields') description[key] = null;
  }
  description.fields = describeOutlierFields(node, label);
  return description;
}

/**
 * The shape and dtype of each field's stored outlier quantiles, from their
 * metadata (undefined when `fields` is absent). A subsample's view gathers
 * them to its open cells (`views/cell-subset.js`), so each opening of other
 * cells describes them again.
 */
function describeOutlierFields(node, label) {
  if (!node.has('fields')) return undefined;
  const fields = node.get('fields');
  if (!isGroup(fields)) throw unsCellucidError('uns-cellucid-outliers-fields', `${label}['fields'] must be a mapping`);
  const described = {};
  for (const key of fields.keys()) {
    const array = fields.get(key);
    described[key] = array?.kind === 'array'
      ? { shape: [...array.shape], dtype: valueKind(array) === 'float' ? `float${8 * (array.dtype?.bytes ?? 0)}` : valueKind(array) }
      : { shape: null, dtype: 'group' };
  }
  return described;
}

/**
 * `uns['cellucid']` as plain JSON values, its stored outlier quantiles
 * described (what opening checks; a copy checks the record it writes
 * against it, `write/changes.js`).
 *
 * `carried`: the record an earlier opening of the same store's bytes read
 * (`AnnDataReader.open`'s `carry`). Its values are taken as they are and only
 * the stored quantiles' fields, which are the open cells', are described
 * again: a growth step reads none of the store's scalars a second time, which
 * over a web host went back to the network whenever the page, busy drawing
 * the step before, did not answer the worker's lookup within a round trip.
 */
export async function readUnsCellucid(node, readOptions, carried = null) {
  if (carried !== null) {
    if (carried.outlierQuantiles === undefined || !isGroup(node) || !node.has('outlierQuantiles')) return carried;
    const label = "uns['cellucid']['outlierQuantiles']";
    const outliers = node.get('outlierQuantiles');
    if (!isGroup(outliers)) throw unsCellucidError('uns-cellucid-outliers', `${label} must be a mapping`);
    return { ...carried, outlierQuantiles: { ...carried.outlierQuantiles, fields: describeOutlierFields(outliers, label) } };
  }
  const [cellucid, outliers] = await Promise.all([
    readUnsTree(node, "uns['cellucid']", readOptions, CELLUCID_UNREAD_KEYS),
    isGroup(node) && node.has('outlierQuantiles')
      ? describeStoredOutlierQuantiles(node.get('outlierQuantiles'), readOptions)
      : null,
  ]);
  if (outliers !== null) cellucid.outlierQuantiles = outliers;
  return cellucid;
}

/** The records the Python and R packages keep in `uns['cellucid']`. */
const PACKAGE_RECORD_KEYS = Object.freeze(['history_applied', 'gene_sets', 'pulled', 'computed']);

/**
 * The records of `uns['cellucid']` that name the obs columns Cellucid wrote
 * and opening leaves unread (`anndata-cellucid-metadata.js` `writtenObsKeys`
 * reads them with `computed` and `in_place`, which opening reads).
 */
export const WRITTEN_COLUMN_RECORD_KEYS = Object.freeze(['history_applied', 'pulled']);

/**
 * The packages' records of `uns['cellucid']` as plain JSON values (those it
 * holds of `keys`: by default `history_applied`, `gene_sets`, `pulled`,
 * `computed`): what an apply plan reads of a dataset (`write/copy-target.js`:
 * the applies before it, the gene sets kept, the computed results written),
 * and what names the columns Cellucid wrote (`WRITTEN_COLUMN_RECORD_KEYS`).
 *
 * @param {unknown} node - `uns['cellucid']`
 * @param {Object} readOptions
 * @param {ReadonlyArray<string>} [keys]
 */
export async function readUnsCellucidRecords(node, readOptions, keys = PACKAGE_RECORD_KEYS) {
  const records = {};
  if (!isGroup(node)) return records;
  for (const key of keys) {
    if (node.has(key)) records[key] = await readUnsTree(node.get(key), `uns['cellucid']['${key}']`, readOptions);
  }
  return records;
}

/**
 * The expression matrix a file names for genes in its launch defaults
 * (`uns['cellucid']['defaults']['expression']`: `X`, `raw/X` or
 * `layers/<name>`), or null when it names none. One small read; the
 * adapter checks the value against the file when it applies the defaults.
 */
export async function launchExpressionOf(root, readOptions) {
  const node = child(child(child(child(root, 'uns'), 'cellucid'), 'defaults'), 'expression');
  if (node === null) return null;
  const value = await readUnsTree(node, "uns['cellucid']['defaults']['expression']", readOptions);
  return typeof value === 'string' ? value : null;
}

/**
 * A refusal of what `uns['cellucid']` holds, written for the person who opened
 * the file and shown as it is (`explained`, which survives the worker's error
 * serialization).
 */
function unsCellucidError(code, message) {
  const error = new TypeError(
    `${message}. uns['cellucid'] is what a file says about itself for Cellucid; ` +
    'write it again with cellucid.prepare() in Python or cellucid_prepare() in R, or remove it.'
  );
  error.code = code;
  error.kind = 'INVALID_FORMAT';
  error.details = { explained: true };
  return error;
}

/** One stored scalar as JSON would hold it. */
function unsScalar(value, kind, label) {
  if (kind === 'bool') return Boolean(value);
  if (kind === 'string') return value;
  if (typeof value === 'bigint') {
    const number = Number(value);
    if (!Number.isSafeInteger(number)) throw unsCellucidError('uns-cellucid-integer-unsafe', `${label} is an integer beyond 2^53`);
    return number;
  }
  if (typeof value === 'number') return value;
  throw unsCellucidError('uns-cellucid-value-type', `${label} must hold text, numbers or booleans`);
}

/**
 * Read one `uns` subtree as plain JSON values: a mapping (an AnnData `dict`
 * group, or a plain group as files before anndata 0.8 write it) becomes an
 * object, a scalar array its value, a one-dimensional array a list. Anything
 * else (a dataframe, a matrix, an array of more dimensions) is refused, since
 * no Cellucid metadata is stored that way.
 *
 * @param {Object} node
 * @param {string} label - Where the node is, for messages
 * @param {Object} readOptions
 * @param {ReadonlyArray<string>} [unread] - Children of this node left unread
 * @returns {Promise<unknown>}
 */
async function readUnsTree(node, label, readOptions, unread = []) {
  if (isGroup(node)) {
    const declared = encodingType(node);
    if (declared !== '' && declared !== 'dict') {
      throw unsCellucidError('uns-cellucid-encoding', `${label} is stored as '${declared}'; it must be a mapping (a dict), a list or a single value`);
    }
    const keys = node.keys().filter(key => !unread.includes(key));
    const values = await Promise.all(keys.map(key => readUnsTree(node.get(key), `${label}['${key}']`, readOptions)));
    /** @type {Record<string, unknown>} */
    const object = {};
    // A member named `__proto__` is a key like any other, never the object's prototype.
    keys.forEach((key, index) => { setOwnDataProperty(object, key, values[index]); });
    return object;
  }
  if (node?.kind !== 'array') throw unsCellucidError('uns-cellucid-element', `${label} must be a mapping, a list or a single value`);
  const kind = valueKind(node);
  if (kind === 'unknown') {
    throw unsCellucidError('uns-cellucid-value-type', `${label} must hold text, numbers or booleans`);
  }
  if (node.shape.length > 1) {
    throw unsCellucidError('uns-cellucid-dimensions', `${label} is a ${node.shape.length}-dimensional array; it must be a list or a single value`);
  }
  const value = await node.read(undefined, readOptions);
  if (node.shape.length === 0) return unsScalar(value, kind, label);
  return Array.from(value, element => unsScalar(element, kind, label));
}

/**
 * `uns['title']` as a file names itself (every CELLxGENE file does), else
 * null: a string, or a one-element string array as R writers and anndata 0.6
 * leave it. A title that cannot be read is no title.
 */
export async function readUnsTitle(root, readOptions) {
  const title = child(child(root, 'uns'), 'title');
  if (title?.kind !== 'array' || valueKind(title) !== 'string') return null;
  if (!title.shape.every(extent => extent === 1)) return null;
  let value;
  try {
    value = await title.read(undefined, readOptions);
    if (typeof value !== 'string') value = value?.[0];
  } catch (error) {
    // A title only names the dataset: one that cannot be read is no title,
    // and never stops the file from opening. One whose read was stopped (its
    // store closed, its opening stopped) is no title either, and no failure.
    if (!isCancellation(error)) console.warn(`[AnnDataReader] uns['title'] could not be read; the file name is used instead (${error?.message ?? error})`);
    return null;
  }
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

/**
 * Where the colors Scanpy keeps for one obs field are: `uns['<key>_colors']`,
 * of a modality's column (`<modality>:<column>`, `views/mudata.js`) in that
 * modality's own `uns`, where Scanpy run on the modality writes them, else in
 * the root's under the name the cells present it; null when there are none.
 *
 * @param {Object} root
 * @param {string} key
 * @returns {Object|null}
 */
export function obsFieldColorsNode(root, key) {
  const mod = child(root, 'mod');
  const own = ownRef({ slot: 'obs', key }, isGroup(mod) ? mod.keys().map(String) : null);
  const named = child(child(root, 'uns'), `${key}_colors`);
  return own.modality === null ? named : child(child(child(mod, own.modality), 'uns'), `${own.key}_colors`) ?? named;
}

/**
 * The colors Scanpy keeps for one categorical obs field
 * (`obsFieldColorsNode`: one color per category, in category order, as
 * `sc.pl.*` writes them), as the stored text; null when the
 * file has none.
 * Which entries are colors, and whether there are enough of them, is the
 * page's to judge (`scanpyCategoryPalette`). A palette that cannot be read
 * is no palette: the field is still shown, in Cellucid's colors.
 *
 * `at` reads the colors of some categories only: those at the stored
 * positions `at.positions` (ascending) of a dictionary of `at.count`, read
 * through `at.gather` (`views/cell-subset.js` `gatheredArray`); a palette
 * shorter than the dictionary is none.
 *
 * @param {Object} root
 * @param {string} key
 * @param {{signal?: AbortSignal|null}} readOptions
 * @param {{count: number, positions: Uint32Array, gather: Function}|null} [at]
 * @returns {Promise<string[]|null>}
 */
export async function readObsFieldColors(root, key, readOptions, at = null) {
  const node = obsFieldColorsNode(root, key);
  try {
    // A nullable one is a group, its arrays known once it is loaded.
    if (encodingType(node) === 'nullable-string-array') await node.load([''], readOptions);
    const stored = textArrayOf(node);
    if (stored === null || (at !== null && stored.shape[0] < at.count)) return null;
    const colors = await readText(node, `uns['${key}_colors']`, readOptions, at === null ? undefined : array => at.gather(array, at.positions));
    return colors.map(color => color ?? '');
  } catch (error) {
    if (readOptions.signal?.aborted) throw error;
    if (!isCancellation(error)) console.warn(`[AnnDataReader] uns['${key}_colors'] could not be read; '${key}' is shown in Cellucid's colors (${error?.message ?? error})`);
    return null;
  }
}

/**
 * `uns['log1p']` as `sc.pp.log1p` records it: null when the file has none,
 * else `{base}`, null for the natural logarithm. Scanpy writes `base` as None
 * for e, which anndata stores as nothing; a base that is not a positive
 * number other than 1 is not a base a logarithm has, and reads as e too.
 *
 * @returns {Promise<{base: number|null}|null>}
 */
export async function readLog1pRecord(root, readOptions) {
  const record = child(child(root, 'uns'), 'log1p');
  if (record === null || record === undefined) return null;
  const node = isGroup(record) ? child(record, 'base') : null;
  if (node?.kind !== 'array' || !['float', 'int', 'uint'].includes(valueKind(node))) return { base: null };
  if (!node.shape.every(extent => extent === 1)) return { base: null };
  let value = await node.read(undefined, readOptions);
  if (typeof value !== 'number' && typeof value !== 'bigint') value = value?.[0];
  const base = Number(value);
  return { base: Number.isFinite(base) && base > 0 && base !== 1 ? base : null };
}
