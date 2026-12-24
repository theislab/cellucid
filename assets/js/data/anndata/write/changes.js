/**
 * The changes a copy of a dataset writes (`copy.js` `CopyChanges`), checked
 * in one pass against the dataset before a byte of the copy is written:
 * what cannot be written as asked is refused with one sentence, never
 * dropped or written another way.
 *
 * - **Names** that become paths (obs and var column names, `uns` keys at
 *   every depth, `uns['cellucid']` keys and every name below them, gene-set
 *   names among them) follow the portable element-name rule (`names.js`),
 *   and none is one of its group's others in another letter case or Unicode
 *   form (a column of the same exact name is replaced). A gene set is kept
 *   as cellucid-python and cellucid-r keep it, a mapping by its name
 *   (`uns['cellucid']['gene_sets'][name]`), so its name is a path too.
 * - **Columns**: a known kind, one value per cell (obs: by original
 *   position) or per gene of the frame of the gene axis changed (`varAxis`:
 *   `var`, or `raw.var` for the raw matrix's genes; a MuData's: that of
 *   `varModality`), its parts of the types `element-writer.js` writes,
 *   booleans and masks 0 or 1, categorical codes from -1 below the category
 *   count, categories distinct; never the frame's index. An obs change may
 *   rename a column (`from`, once each; never onto a name the frame keeps),
 *   and is of the dataset's own frame or of a modality's (`modality`, its
 *   `name` and `from` the keys there), one value a cell of the dataset
 *   either way.
 *   None writes, renames or replaces `obs['cellucid_original_position']`
 *   (the rows' original positions of a file in priority order), nor takes
 *   its name.
 * - **`uns` values**: text, a number, a boolean, a typed array, a list of
 *   text, of numbers or of booleans, a record array (`{$records: {rows,
 *   fields}}`: each field named once, `rows` values of one kind each, text
 *   or numbers) or a data frame (`{$frame: {index, columns}}`: an index of
 *   text, each column a portable name of its own and one text or one number
 *   a row), or a mapping of those; `null` removes a top-level
 *   key and is refused anywhere else. A modality's are the same
 *   (`modalityUns`, by a modality the dataset has).
 * - **`groupingNames`**: each name of an obs column the records of
 *   `structure-homes.js` `GROUPINGS` may give that names another column in the
 *   copy, to that name (text to text, each a portable name: it becomes part of
 *   a key). A column is named as the cells present it, a modality's as
 *   `<modality>:<key>`; a modality's own records name it by its key
 *   (`grouping-names.js` `columnNamesWithin`).
 * - **`tableNames`**: by its element's name (`uns/liana_res`, a modality's
 *   `rna:uns/liana_res`), a data frame the dataset holds there, its text
 *   columns that name categories the copy names anew, and each such name to
 *   the copy's (text to text).
 * - **`tableColumns`**: by its element's name (`obsm/X_cnmf`, a modality's
 *   `rna:varm/cnmf`), a data frame of the cells or of the genes the dataset
 *   holds there, and what the copy calls its columns: a name each, in the
 *   order it declares them, no two alike.
 * - **`groupingCategories`**: what the categories those records name are
 *   called in the copy (`grouping-names.js` `CategoryNames`), by column, named
 *   as `groupingNames`': `held`, for a record of the source's; `written`, by
 *   its element's name, for one a computed result brings, whose names are
 *   those of its run.
 * - **`uns['cellucid']`**: only the keys the record holds, never `priority`
 *   (the source's rows keep the source's), and the record as it will be
 *   written (the source's, these keys changed, `schema`, `id` and `name`
 *   from the open dataset when neither names them) is one the app opens
 *   (`requireCellucidFileMetadata`).
 *
 * @module data/anndata/write/changes
 */

import { isGroup } from '../../../formats/store.js';
import { attributeValue, encodingType, frameRows } from '../elements.js';
import { CELLUCID_UNS_KEYS, CELLUCID_UNS_SCHEMA, isPortableDatasetId, proseText, requireCellucidFileMetadata, withProseTrimmed } from '../../anndata-cellucid-metadata.js';
import { folderKey, requireDistinctElementKeys, requireElementKey } from './names.js';
import { isLeaf } from './element-writer.js';
import { packRecords, recordFieldsDtype } from './records.js';
import { holdsText } from './table-names.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { PRIORITY_ORIGINAL_COLUMN } from '../reserved-names.js';
import { elementOfKey } from '../cellucid-records.js';
import { ELEMENT_SLOTS, elementGroupPath, elementPath, ownRef, slotOnGeneAxis } from '../element-slots.js';
import { ContractError } from '../../../utils/errors.js';

/** Why a copy never writes, renames or replaces the priority position column. */
const PRIORITY_COLUMN_REFUSAL = `obs['${PRIORITY_ORIGINAL_COLUMN}'] holds each row's original position in a file stored in priority order, so a copy keeps it as its source holds it and never writes, renames or replaces it.`;

/** The changes a copy makes. */
const CHANGE_KEYS = Object.freeze(['obs', 'var', 'varAxis', 'varModality', 'uns', 'modalityUns', 'cellucid', 'groupingNames', 'groupingCategories', 'tableNames', 'tableColumns']);

const INTEGER_ARRAYS = [Int8Array, Int16Array, Int32Array, Uint8Array, Uint16Array, Uint32Array, BigInt64Array, BigUint64Array];
const NUMBER_ARRAYS = [...INTEGER_ARRAYS, Float32Array, Float64Array];
const CODE_ARRAYS = [Int8Array, Int16Array, Int32Array];

const isOneOf = (value, types) => types.some(Type => value instanceof Type);
const isPlainRecord = value => value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;

/** Every value 0 or 1. */
function requireFlags(values, label, length) {
  if (!(values instanceof Uint8Array)) throw new ContractError('copy-mask-type', `${label} must be a Uint8Array of 0 and 1.`);
  if (values.length !== length) throw Object.assign(new RangeError(`${label} has ${formatCountOf(values.length, 'value')} for ${formatCountOf(length, 'row')}.`), { code: 'copy-mask-length' });
  for (let i = 0; i < values.length; i++) {
    if (values[i] > 1) throw Object.assign(new RangeError(`${label} holds ${values[i]} at row ${i}; it holds 0 or 1.`), { code: 'copy-mask-value' });
  }
}

/**
 * One column of a kind `element-writer.js` `column()` writes, `length` rows.
 *
 * @param {string} label - "The obs column 'x'"
 * @param {Object} column
 * @param {number} length
 */
function requireColumn(label, column, length) {
  const sized = (values, what) => {
    if (values.length !== length) throw Object.assign(new RangeError(`${label}${what} has ${formatCountOf(values.length, 'value')} for ${formatCountOf(length, 'row')}.`), { code: 'copy-values-length' });
  };
  switch (column.kind) {
    case 'numbers':
      if (!isOneOf(column.values, NUMBER_ARRAYS)) throw new ContractError('copy-numbers-type', `${label} holds numbers as a numeric typed array.`);
      sized(column.values, '');
      return;
    case 'booleans':
      requireFlags(column.values, label, length);
      return;
    case 'nullable-integer':
      if (!isOneOf(column.values, INTEGER_ARRAYS)) throw new ContractError('copy-integers-type', `${label} holds its integers as an integer typed array.`);
      sized(column.values, '');
      requireFlags(column.mask, `${label}'s mask`, length);
      return;
    case 'nullable-boolean':
      requireFlags(column.values, label, length);
      requireFlags(column.mask, `${label}'s mask`, length);
      return;
    case 'categorical': {
      if (!isOneOf(column.codes, CODE_ARRAYS)) throw new ContractError('copy-codes-type', `${label} holds its codes as an Int8Array, Int16Array or Int32Array.`);
      sized(column.codes, '');
      const categories = column.categories;
      if (!Array.isArray(categories) || categories.some(category => typeof category !== 'string')) {
        throw new ContractError('copy-categories', `${label} names its categories as a list of text.`);
      }
      if (new Set(categories).size !== categories.length) {
        const seen = new Set();
        const twice = categories.find(category => (seen.has(category) ? true : (seen.add(category), false)));
        throw new ContractError('copy-category-twice', `${label} names the category '${twice}' twice.`);
      }
      if (column.ordered !== undefined && typeof column.ordered !== 'boolean') throw new ContractError('copy-ordered', `${label} says whether it is ordered with true or false.`);
      for (let i = 0; i < column.codes.length; i++) {
        const code = column.codes[i];
        if (code < -1 || code >= categories.length) {
          throw Object.assign(new RangeError(`${label} has the code ${code} at row ${i}, outside its ${formatCountOf(categories.length, 'category', 'categories')} (-1 is missing).`), { code: 'copy-code-outside' });
        }
      }
      return;
    }
    case 'strings':
      if (!Array.isArray(column.values) || column.values.some(value => value !== null && typeof value !== 'string')) {
        throw new ContractError('copy-text-values', `${label} holds a list of text (null where missing).`);
      }
      sized(column.values, '');
      return;
    default:
      throw new ContractError('copy-column-kind', `${label} is of the kind '${column.kind}', which is none a copy writes (numbers, booleans, nullable-integer, nullable-boolean, categorical, strings).`);
  }
}

/** A record array's or a data frame's values: `rows` of text (no gap) or numbers (a numeric typed array). */
function requireLeafValues(values, rows, label) {
  const isText = Array.isArray(values) && values.every(item => typeof item === 'string');
  if (!isText && !(ArrayBuffer.isView(values) && isOneOf(values, NUMBER_ARRAYS))) {
    throw new ContractError('copy-array-type', `${label} holds a list of text or a numeric typed array.`);
  }
  if (values.length !== rows) throw Object.assign(new RangeError(`${label} has ${formatCountOf(values.length, 'value')} for ${formatCountOf(rows, 'row')}.`), { code: 'copy-array-length' });
}

/** A record array `element-writer.js` `records` writes: fields of `rows` values each, each name once. */
function requireRecords(records, label) {
  if (!isPlainRecord(records) || !Number.isSafeInteger(records.rows) || records.rows < 0 || !Array.isArray(records.fields) || records.fields.length === 0) {
    throw new ContractError('copy-record-array', `${label} is a record array of {rows, fields}, with at least one field.`);
  }
  const names = new Set();
  for (const field of records.fields) {
    if (!isPlainRecord(field) || typeof field.name !== 'string' || field.name === '') throw new ContractError('copy-record-field-name', `${label} names each field with text.`);
    if (names.has(field.name)) throw new ContractError('copy-record-field-twice', `${label} names the field '${field.name}' twice.`);
    names.add(field.name);
    requireLeafValues(field.values, records.rows, `${label}'s field '${field.name}'`);
  }
}

/**
 * A data frame `element-writer.js` `dataframe` writes from numbers and text: a
 * text index, portable column names. The index may name a row twice, as a pandas
 * index may (scanpy's `pts` of var names that name a gene twice).
 */
function requireFrame(frame, label) {
  if (!isPlainRecord(frame) || !Array.isArray(frame.index) || !Array.isArray(frame.columns)) throw new ContractError('copy-data-frame', `${label} is a data frame of {index, columns}.`);
  if (frame.index.some(item => typeof item !== 'string')) throw new ContractError('copy-data-frame-index', `${label}'s index is a list of text.`);
  const names = [];
  for (const column of frame.columns) {
    if (!isPlainRecord(column)) throw new ContractError('copy-data-frame-column', `${label} holds each column as {name, values}.`);
    names.push(requireElementKey(column.name, `The column of ${label}`));
    requireLeafValues(column.values, frame.index.length, `${label}'s column '${column.name}'`);
  }
  requireDistinctElementKeys(['_index', ...names], `The column of ${label}`);
}

/**
 * An `uns` value checked by `requireUnsValue` as the writer takes it: each
 * record array (`{$records: {rows, fields}}`) packed
 * (`{$recordBytes: {rows, dtype, bytes}}`, `records.js`), the rest as it is.
 *
 * @param {unknown} value
 * @param {string} label
 * @returns {unknown}
 */
function packedUnsValue(value, label) {
  if (isLeaf(value, '$records')) {
    const { rows, fields } = value.$records;
    const dtype = recordFieldsDtype(fields);
    return { $recordBytes: { rows, dtype, bytes: packRecords(dtype, rows, fields.map(field => field.values), `${label} records`) } };
  }
  if (!isPlainRecord(value) || isLeaf(value, '$frame')) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, packedUnsValue(item, `${label}['${key}']`)]));
}

/**
 * A value `element-writer.js` `unsValue` writes as it is, or a `TypeError`
 * naming its path: nothing is left out or written as something else.
 *
 * @param {unknown} value
 * @param {string} label - `uns['a']['b']`
 */
export function requireUnsValue(value, label) {
  if (typeof value === 'string' || typeof value === 'boolean') return;
  if (isLeaf(value, '$records')) {
    requireRecords(value.$records, label);
    return;
  }
  if (isLeaf(value, '$frame')) {
    requireFrame(value.$frame, label);
    return;
  }
  // Null is anndata's null element (`element-writer.js` `nullElement`), as anndata writes `None`; a key the copy removes is
  // left out before it is checked.
  if (typeof value === 'number' || value === null) return;
  if (value === undefined) throw new ContractError('copy-uns-undefined', `${label} is undefined, which uns cannot hold: null is anndata's null element.`);
  if (typeof value === 'bigint') throw new ContractError('copy-uns-bigint', `${label} is a BigInt, which uns holds only in a typed array (a BigInt64Array).`);
  if (ArrayBuffer.isView(value)) {
    if (!isOneOf(value, NUMBER_ARRAYS)) throw new ContractError('copy-uns-array-type', `${label} is a ${value.constructor.name}, not an array of numbers.`);
    return;
  }
  if (Array.isArray(value)) {
    const kinds = new Set(value.map(item => (item === null ? 'null' : Array.isArray(item) ? 'list' : typeof item)));
    if (kinds.size > 1 || (kinds.size === 1 && !['string', 'number', 'boolean'].includes([...kinds][0]))) {
      throw new ContractError('copy-uns-mixed-list', `${label} is a list of ${[...kinds].join(' and ')}; uns holds a list of text, of numbers or of booleans.`);
    }
    return;
  }
  if (!isPlainRecord(value)) throw new ContractError('copy-uns-value', `${label} is a ${value?.constructor?.name ?? typeof value}, which uns cannot hold.`);
  const keys = Object.keys(value);
  for (const key of keys) {
    requireElementKey(key, `The key of ${label}`);
    requireUnsValue(value[key], `${label}['${key}']`);
  }
  requireDistinctElementKeys(keys, `The key of ${label}`);
}

/**
 * Every group of the source holds names distinct once Unicode-normalized
 * (NFC): two that are one become one entry to a ZIP reader that normalizes
 * (`formats/zip/names.js`) and one folder to a file system that does, so
 * the copy is refused before it starts, naming them.
 *
 * @param {Object} group
 */
export function requireNormalisedDistinct(group) {
  const seen = new Map();
  for (const key of group.keys()) {
    const normal = key.normalize('NFC');
    if (seen.has(normal)) {
      throw new ContractError('copy-unicode-names', `${group.path} holds '${seen.get(normal)}' and '${key}', one name in two Unicode forms; a copy cannot keep both apart. Rename one of them.`);
    }
    seen.set(normal, key);
  }
  for (const key of group.keys()) {
    const node = group.get(key);
    if (isGroup(node)) requireNormalisedDistinct(node);
  }
}

/** The names a frame holds beside its index: its columns and other children. */
function frameNames(frame) {
  if (!isGroup(frame)) return { index: '_index', names: [] };
  const declared = attributeValue(frame, '_index');
  const index = typeof declared === 'string' ? declared : '_index';
  return { index, names: frame.keys().filter(name => name !== index) };
}

/**
 * Columns changed in one frame: portable names, none its index, none
 * another of its columns in another case or Unicode form, each of `rows`.
 * In obs (`renames`), a change may name the column it renames (`from`: an
 * existing column, written under `name` in its place, its values as stored
 * when `column` is null); a column renamed away frees its name.
 */
function requireColumns(columns, frame, rows, side, { renames = false } = {}) {
  if (!Array.isArray(columns)) throw new ContractError('copy-side-changes', `The ${side} changes are a list of columns.`);
  const { index, names } = frameNames(frame);
  const froms = new Set();
  for (const change of columns) {
    if (!isPlainRecord(change)) throw new ContractError('copy-side-change', `A ${side} change is {name, column}.`);
    if (change.from === undefined) continue;
    if (!renames) throw new ContractError('copy-side-rename', `A ${side} change cannot rename a column (from).`);
    if (typeof change.from !== 'string' || !names.includes(change.from) || change.from === index) {
      throw new ContractError('copy-rename-missing', `The ${side} change '${change.name}' renames '${change.from}', which is no column of ${side}.`);
    }
    if (froms.has(change.from)) throw new ContractError('copy-rename-twice', `The ${side} column '${change.from}' is renamed twice.`);
    froms.add(change.from);
  }
  const existing = new Map(names.filter(name => !froms.has(name)).map(name => [folderKey(name), name]));
  for (const change of columns) {
    const { name, column, from } = change;
    requireElementKey(name, `The ${side} column`);
    if (name === '_index' || name === index) throw new ContractError('copy-index-column', `'${name}' is the index of ${side}, not a column a copy writes.`);
    const other = existing.get(folderKey(name));
    if (other !== undefined && other !== name) {
      throw new ContractError('copy-names-too-alike', `The ${side} column '${name}' and the column '${other}' differ only in letter case or Unicode form; a copy cannot hold both, so name it '${other}' to replace it, or another name.`);
    }
    if (from !== undefined && from !== name && other === name) {
      throw new ContractError('copy-rename-taken', `The ${side} column '${from}' cannot be renamed '${name}': ${side} has a column of that name.`);
    }
    if (from !== undefined && column === null) continue;
    if (!isPlainRecord(column) || typeof column.kind !== 'string') throw new ContractError('copy-column-no-kind', `The ${side} column '${name}' has no kind.`);
    requireColumn(`The ${side} column '${name}'`, column, rows);
  }
  requireDistinctElementKeys(columns.map(change => change.name), `The ${side} column`);
}

/**
 * What the records of `GROUPINGS` call columns and their categories in a copy, as the
 * writer looks them up: `columns`, a column's old name to its new one; by the
 * column a record names, what its categories are called, for a record the
 * source holds (`held`) and, by its element's name, for one a computed result
 * brings (`written`). Each column by the name the cells present it (`copy.js`
 * `recordNamesWithin` gives them as one `uns` names them).
 *
 * @typedef {{columns: ReadonlyMap<string, string>,
 *   held: ReadonlyMap<string, import('../grouping-names.js').CategoryNames>,
 *   written: ReadonlyMap<string, ReadonlyMap<string, import('../grouping-names.js').CategoryNames>>}} GroupingChanges
 */

/** The names of the categories of columns (`CategoryNames`, by column), checked. */
function categoryNamesOf(value, what) {
  const list = names => Array.isArray(names) && names.every(name => typeof name === 'string');
  if (!isPlainRecord(value) || !Object.values(value).every(names => Array.isArray(names?.lists) && names.lists.every(list) && list(names.after))) {
    throw new ContractError('copy-category-names', `${what} are, by column, lists of their names and the names they have in the copy.`);
  }
  return new Map(Object.entries(value));
}

/**
 * The changes of one `uns` (`node`: the group as stored, or null), checked
 * and packed as the writer takes them: each key a portable name (null
 * removes the key, whatever it is called), none another's in another letter
 * case.
 *
 * @param {unknown} changes
 * @param {Object|null} node
 * @param {string} what - `uns`, or a modality's `mod['rna'].uns`
 * @returns {Record<string, unknown>}
 */
function requireUns(changes, node, what) {
  if (!isPlainRecord(changes)) throw new ContractError('copy-uns-changes', `The ${what} changes are a record of keys.`);
  const existing = new Map((isGroup(node) ? node.keys() : []).map(key => [folderKey(key), key]));
  const written = Object.entries(changes).filter(([, value]) => value !== null);
  if (Object.hasOwn(changes, 'cellucid')) throw new ContractError('copy-uns-cellucid', `${what}['cellucid'] is changed key by key (changes.cellucid).`);
  for (const [key, value] of written) {
    requireElementKey(key, `The ${what} key`);
    const other = existing.get(folderKey(key));
    if (other !== undefined && other !== key) throw new ContractError('copy-names-too-alike', `The ${what} key '${key}' and the key '${other}' differ only in letter case or Unicode form; a copy cannot hold both.`);
    requireUnsValue(value, `${what}['${key}']`);
  }
  requireDistinctElementKeys(written.map(([key]) => key), `The ${what} key`);
  return Object.fromEntries(Object.entries(changes).map(([key, value]) => [key, packedUnsValue(value, `${what}['${key}']`)]));
}

/**
 * Check `changes` against the dataset at `root` and return them as the
 * copy writes them: `cellucid` with the open dataset's `schema`, `id` and
 * `name` where the record names none.
 *
 * @param {Object} changes
 * @param {{root: Object, nObs: number, modalities: ReadonlyArray<{name: string}>|null,
 *   sourceCellucid: Object|null, dataset?: {id?: string|null, name?: string|null}|null}} context
 *   `sourceCellucid`: the source's `uns['cellucid']` as plain values (null
 *   without one); `dataset`: the open dataset's id and name.
 * @returns {{obs: Array, var: Array, varAxis: 'var'|'raw', varModality: string|null, uns: Object,
 *   modalityUns: Record<string, Record<string, unknown>>, cellucid: Object|null, groupings: GroupingChanges,
 *   tableNames: Map<string, import('./table-names.js').TableNames>, tableColumns: Map<string, string[]>, notes: string[]}}
 *   `tableColumns` by its element's path
 */
export function requireCopyChanges(changes, { root, nObs, modalities, sourceCellucid, dataset = null }) {
  if (!isPlainRecord(changes)) throw new ContractError('copy-changes', 'The changes of a copy are a record.');
  for (const key of Object.keys(changes)) {
    if (!CHANGE_KEYS.includes(key)) throw new ContractError('copy-change-unknown', `'${key}' is not a change a copy makes (${CHANGE_KEYS.join(', ')}).`);
  }
  const notes = [];

  // obs: the cells' frame (a MuData's global obs), and each modality's own. The priority position
  // column names the source's rows (`priority-layout.js`): never changed.
  if (Array.isArray(changes.obs) && changes.obs.some(change => change?.name === PRIORITY_ORIGINAL_COLUMN || change?.from === PRIORITY_ORIGINAL_COLUMN)) {
    throw new ContractError('copy-priority-column', PRIORITY_COLUMN_REFUSAL);
  }
  if (changes.obs !== undefined && !Array.isArray(changes.obs)) throw new ContractError('copy-side-changes', 'The obs changes are a list of columns.');
  const requireModality = name => {
    if (modalities === null) throw new ContractError('copy-modality-none', `The changes name the modality '${name}', and this dataset has no modalities.`);
    if (!modalities.some(modality => modality.name === name)) {
      throw new ContractError('copy-modality-unknown', `'${name}' is not a modality of the dataset (${modalities.map(modality => modality.name).join(', ')}).`);
    }
  };
  const frameOf = change => change?.modality ?? null;
  for (const modality of new Set((changes.obs ?? []).map(frameOf))) {
    if (modality !== null) requireModality(modality);
    const columns = changes.obs.filter(change => frameOf(change) === modality);
    requireColumns(columns, root.get(elementGroupPath({ slot: 'obs', modality })), nObs, modality === null ? 'obs' : `obs of '${modality}'`, { renames: true });
  }

  // var: the frame of the gene axis `varAxis` names (`var`, or `raw.var` for the raw matrix's genes), the
  // dataset's or one modality's.
  const varAxis = changes.varAxis ?? 'var';
  const varSlot = slotOnGeneAxis('var', varAxis);
  let varModality = changes.varModality ?? null;
  if (varModality !== null) requireModality(varModality);
  if (modalities !== null) varModality ??= root.defaultModality ?? modalities[0].name;
  const varFrame = root.get(elementGroupPath({ slot: varSlot, modality: modalities === null ? null : varModality }));
  const features = frameRows(varFrame);
  if ((changes.var ?? []).length > 0 && features === null) throw new ContractError('copy-no-var-frame', `The dataset has no ${varSlot} frame to add columns to.`);
  requireColumns(changes.var ?? [], varFrame, features ?? 0, modalities === null ? varSlot : `${varSlot} of '${varModality}'`);

  // uns: keys at every depth, values as they are written; the dataset's own and each modality's.
  const uns = requireUns(changes.uns ?? {}, root.get('uns'), 'uns');
  const modalityUns = changes.modalityUns ?? {};
  if (!isPlainRecord(modalityUns)) throw new ContractError('copy-modality-uns-changes', "The modalities' uns changes are a record by modality.");
  const packedModalityUns = {};
  for (const [name, keys] of Object.entries(modalityUns)) {
    requireModality(name);
    packedModalityUns[name] = requireUns(keys, root.get(elementGroupPath({ slot: 'uns', modality: name })), `mod['${name}'].uns`);
  }

  // The names the records of `GROUPINGS` give columns, as the copy names those columns.
  const groupingNames = changes.groupingNames ?? {};
  if (!isPlainRecord(groupingNames)) throw new ContractError('copy-renamed-names', 'The names of renamed columns are a record of names.');
  for (const [from, to] of Object.entries(groupingNames)) {
    if (typeof to !== 'string') throw new ContractError('copy-renamed-name', `The column '${from}' is named anew by a ${typeof to}, not a name.`);
    requireElementKey(ownRef({ slot: 'obs', key: to }, modalities?.map(modality => modality.name) ?? null).key, 'The obs column');
  }

  // The tables whose text names categories the copy names anew.
  const tableNames = changes.tableNames ?? {};
  if (!isPlainRecord(tableNames)) throw new ContractError('copy-table-names', "The tables whose categories are named anew are a record by their elements' names.");
  for (const [name, change] of Object.entries(tableNames)) {
    const element = elementOfKey(name);
    const table = element?.slot === 'uns' ? root.get(elementPath(element)) : null;
    if (!isGroup(table) || encodingType(table) !== 'dataframe') throw new ContractError('copy-table-absent', `${name} is no data frame of the dataset, so no categories are named anew in it.`);
    if (!Array.isArray(change?.columns) || !isPlainRecord(change.names) || !Object.values(change.names).every(text => typeof text === 'string')) {
      throw new ContractError('copy-table-names', `The names ${name} gives categories are its columns that hold them, and each name to another.`);
    }
    const other = change.columns.find(column => !holdsText(table.get(column)));
    if (other !== undefined) throw new ContractError('copy-table-column', `${name} has no column of text '${other}' to name categories anew in.`);
  }
  // The tables whose columns the copy names.
  const tableColumns = changes.tableColumns ?? {};
  if (!isPlainRecord(tableColumns)) throw new ContractError('copy-table-columns', "The tables whose columns are named are a record by their elements' names.");
  for (const [name, columns] of Object.entries(tableColumns)) {
    const element = elementOfKey(name);
    const table = element === null || ELEMENT_SLOTS[element.slot].form !== 'array' ? null : root.get(elementPath(element));
    if (!isGroup(table) || encodingType(table) !== 'dataframe') throw new ContractError('copy-table-absent', `${name} is no data frame of the cells or the genes of the dataset, so its columns are not named.`);
    const width = attributeValue(table, 'column-order').length;
    if (!Array.isArray(columns) || columns.length !== width || new Set(columns).size !== width) {
      throw new ContractError('copy-table-columns', `The names of ${name} are ${formatCountOf(width, 'text')}, one a column, no two alike.`);
    }
    for (const column of columns) requireElementKey(column, `The column of ${name}`);
  }
  // The names those records give the columns' categories, as the copy names them.
  const { held = {}, written = {} } = changes.groupingCategories ?? {};
  const groupings = {
    columns: new Map(Object.entries(groupingNames)),
    held: categoryNamesOf(held, 'The categories of the columns'),
    written: new Map(Object.entries(written).map(([key, named]) => [key, categoryNamesOf(named, `The categories of ${key}`)])),
  };

  // uns['cellucid']: its keys, and the record as written.
  const given = changes.cellucid ?? null;
  if (given !== null && !isPlainRecord(given)) throw new ContractError('copy-cellucid-changes', "The uns['cellucid'] changes are a record of keys.");
  for (const [key, value] of Object.entries(given ?? {})) {
    if (!CELLUCID_UNS_KEYS.includes(key)) {
      throw new ContractError('copy-cellucid-key', `uns['cellucid']['${key}'] is not a key a Cellucid-ready AnnData holds (${CELLUCID_UNS_KEYS.join(', ')}).`);
    }
    if (key === 'priority') throw new ContractError('copy-cellucid-priority', "uns['cellucid']['priority'] describes the file's rows: a copy keeps its source's.");
    if (value !== null) requireUnsValue(value, `uns['cellucid']['${key}']`);
  }
  // Descriptive text written trimmed, as prepare() writes it (withProseTrimmed).
  const cellucid = withProseTrimmed(given ?? {});
  const source = sourceCellucid ?? {};
  const named = key => (Object.hasOwn(cellucid, key) ? cellucid[key] !== null : Object.hasOwn(source, key));
  // A copy names the dataset it copies: a reopened copy is the same dataset, its histories its own.
  if (dataset !== null && !named('schema')) cellucid.schema = CELLUCID_UNS_SCHEMA;
  if (!named('id') && typeof dataset?.id === 'string') {
    if (isPortableDatasetId(dataset.id)) cellucid.id = dataset.id;
    else notes.push(`uns['cellucid']['id'] was not written: the open dataset's id '${dataset.id}' is not one a file can name.`);
  }
  if (!named('name') && typeof dataset?.name === 'string' && proseText(dataset.name) !== '') cellucid.name = proseText(dataset.name);
  const merged = { ...source };
  for (const [key, value] of Object.entries(cellucid)) {
    if (value === null) delete merged[key];
    else merged[key] = value;
  }
  requireCellucidFileMetadata(merged, 'anndata');
  return {
    obs: changes.obs ?? [],
    var: changes.var ?? [],
    varAxis,
    varModality,
    uns,
    modalityUns: packedModalityUns,
    cellucid: Object.keys(cellucid).length === 0 ? null : cellucid,
    groupings,
    tableNames: new Map(Object.entries(tableNames).map(([key, { columns, names }]) => [key, { columns, names: new Map(Object.entries(names)) }])),
    tableColumns: new Map(Object.entries(tableColumns).map(([name, columns]) => [elementPath(elementOfKey(name)), [...columns]])),
    notes,
  };
}

