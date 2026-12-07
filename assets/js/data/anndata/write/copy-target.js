/**
 * What a copy of the open dataset is planned against, read from the store
 * as stored (every cell, whichever are open): its obs columns in order, the
 * values of the columns the plan asks for (each by original position, as
 * every change of a copy names a cell), and its `uns['cellucid']`. The apply
 * plan of "Save AnnData with this state…" (`app/history/exports/anndata-copy.js`)
 * reads these as Python's and R's apply read an object: a renamed
 * category's column whole, a column an earlier apply wrote to compare.
 *
 * Columns come in the form `element-writer.js` `column()` writes them, so a
 * column a copy wrote reads back as the column it was given: a categorical
 * `{kind: 'categorical', codes, categories, ordered}` (categories as the file
 * stores them: text, or numbers), text, nullable or not, `{kind: 'strings', values}` (null where missing),
 * numbers `{kind: 'numbers', values}` (a typed array of the stored type),
 * `{kind: 'booleans', values: Uint8Array}`, a nullable integer or boolean
 * `{kind, values, mask}`. A column of another encoding is `{kind: 'other'}`.
 *
 * An `uns` record an earlier copy or apply wrote of an analysis result
 * (`uns['cellucid']['analyses']`) is read in the form a copy writes it
 * (`changes.js`: records as `{$records}`, data frames as `{$frame}`), so the
 * plan compares the values it would write with the values there.
 *
 * What earlier saves into a Zarr folder wrote (`uns['cellucid']['in_place']`,
 * `in-place.js`) is read with each element's own mark, the attribute
 * `cellucid-in-place`: a save into the folder replaces or removes an element
 * only where both name it alike.
 *
 * @module data/anndata/write/copy-target
 */

import { isArrayNode, isGroup } from '../../../formats/store.js';
import { attributeValue, encodingType, frameIndexNode, frameRows, textArrayOf, valueKind } from '../elements.js';
import { readText } from '../dataframe.js';
import { ELEMENT_SLOTS, ELEMENT_SLOT_NAMES, elementPath } from '../element-slots.js';
import { IN_PLACE_ATTRIBUTE, IN_PLACE_RECORD, inPlaceEntries, inPlaceKey } from './in-place.js';
import { currentLayoutView, isOlderAnnDataLayout } from '../older-layouts.js';
import { readPriorityLayout } from '../priority-layout.js';
import { readUnsCellucid, readUnsCellucidRecords } from '../uns.js';
import { zarrV2Dtype } from '../../../formats/zarr/format-v2.js';
import { booleanFlags } from '../../anndata-value-kinds.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';
import { throwIfAborted } from '../../../utils/abort.js';

/**
 * Each entry of the `in_place` record, with its element and the element's
 * own mark (`IN_PLACE_ATTRIBUTE` on its top node, null when it carries none)
 * where the root holds it (`elements`, by slot and modality, as
 * `readCopyTarget` lists them), else with no element: an entry of an element
 * the folder no longer holds (a save that replaced it stopped once it had
 * hidden it).
 */
function inPlaceMarks(root, cellucid, elements) {
  const recorded = inPlaceEntries(cellucid?.[IN_PLACE_RECORD] ?? null);
  const held = new Map();
  for (const slot of ELEMENT_SLOT_NAMES) {
    for (const [at, keys] of Object.entries(elements[slot])) {
      const modality = at === '' ? null : at;
      for (const key of keys) held.set(inPlaceKey({ slot, key, modality }), { slot, key, modality });
    }
  }
  return recorded.map(({ key, id }) => {
    const element = held.get(key) ?? null;
    const mark = element === null ? undefined : attributeValue(root.get(elementPath(element)), IN_PLACE_ATTRIBUTE);
    return { key, id, element, mark: typeof mark === 'string' ? mark : null };
  });
}

/** Values at file rows put at original positions: `out[order[row]] = values[row]`. */
function inOriginalOrder(values, order, label) {
  if (order === null) return values;
  const out = ArrayBuffer.isView(values) ? allocateTypedArray(values.constructor, values.length, label) : new Array(values.length);
  for (let row = 0; row < order.length; row++) out[order[row]] = values[row];
  return out;
}

const asFlags = values => (values instanceof Uint8Array ? values : booleanFlags(values));

/** One obs column node as a copy writes columns, its rows at original positions. */
async function readColumn(node, order, label, readOptions) {
  if (isGroup(node)) {
    const type = encodingType(node);
    if (type === 'categorical') {
      const [categories, codes] = await Promise.all([
        (textArrayOf(node.get('categories')) ?? node.get('categories')).read(undefined, readOptions),
        node.get('codes').read(undefined, readOptions),
      ]);
      return {
        kind: 'categorical',
        categories: Array.from(categories),
        codes: inOriginalOrder(codes, order, label),
        ordered: attributeValue(node, 'ordered') === true,
      };
    }
    if (type === 'nullable-integer' || type === 'nullable-boolean') {
      const [values, mask] = await Promise.all([
        node.get('values').read(undefined, readOptions),
        node.get('mask').read(undefined, readOptions),
      ]);
      return {
        kind: type,
        values: inOriginalOrder(type === 'nullable-boolean' ? asFlags(values) : values, order, label),
        mask: inOriginalOrder(asFlags(mask), order, label),
      };
    }
    if (textArrayOf(node) !== null) return { kind: 'strings', values: inOriginalOrder(await readText(node, label, readOptions), order, label) };
    return { kind: 'other' };
  }
  if (!isArrayNode(node) || node.shape.length !== 1) return { kind: 'other' };
  const dtype = zarrV2Dtype(node.dtype);
  const values = await node.read(undefined, readOptions);
  if (dtype === '|O') return { kind: 'strings', values: inOriginalOrder(Array.from(values, value => value ?? null), order, label) };
  if (dtype === '|b1') return { kind: 'booleans', values: inOriginalOrder(asFlags(values), order, label) };
  if (!ArrayBuffer.isView(values)) return { kind: 'other' };
  return { kind: 'numbers', values: inOriginalOrder(values, order, label) };
}

/**
 * A column's colors as Scanpy keeps them, `uns['<column>_colors']`, when
 * they are its form (one-dimensional text); null for none, or for another
 * form (which a copy does not carry: `app/history/exports/anndata-copy.js`).
 */
async function readTextColors(unsNode, name, readOptions) {
  const node = isGroup(unsNode) && unsNode.has(`${name}_colors`) ? unsNode.get(`${name}_colors`) : null;
  if (textArrayOf(node) === null) return null;
  const colors = await readText(node, `uns['${name}_colors']`, readOptions);
  return colors.includes(null) ? null : colors;
}

/**
 * An `uns` value as a copy writes one (`write/changes.js`): a mapping an
 * object, a scalar its value, a list of text a list, numbers or booleans a
 * typed array, a record array `{$records: {rows, fields}}`, a data frame of
 * columns `{$frame: {index, columns}}`; null for anything else (no value a
 * copy writes, so never one it would write again unchanged).
 */
async function storedUnsValue(node, readOptions) {
  throwIfAborted(readOptions.signal ?? null);
  if (isGroup(node)) {
    const type = encodingType(node);
    if (type === 'dataframe') {
      const order = attributeValue(node, 'column-order');
      const indexNode = frameIndexNode(node);
      if (textArrayOf(indexNode) === null || !Array.isArray(order)) return null;
      const columns = [];
      for (const name of order.map(String)) {
        const column = node.get(name);
        if (!isArrayNode(column) || column.shape.length !== 1 || valueKind(column) === 'string') return null;
        columns.push({ name, values: await column.read(undefined, readOptions) });
      }
      const index = await readText(indexNode, `${node.path} index`, readOptions);
      return index.includes(null) ? null : { $frame: { index, columns } };
    }
    if (textArrayOf(node) !== null) {
      const text = await readText(node, node.path, readOptions);
      return text.includes(null) ? null : text;
    }
    if (type !== '' && type !== 'dict') return null;
    const out = {};
    for (const key of node.keys()) {
      const value = await storedUnsValue(node.get(key), readOptions);
      if (value === null) return null;
      out[key] = value;
    }
    return out;
  }
  if (!isArrayNode(node)) return null;
  if (node.dtype?.kind === 'compound') {
    if (node.shape.length !== 1 || typeof node.readField !== 'function') return null;
    const fields = [];
    for (const field of node.dtype.fields) {
      const values = await node.readField(field.name, undefined, readOptions);
      fields.push({ name: field.name, values: field.dtype.kind === 'string' ? Array.from(values, String) : values });
    }
    return { $records: { rows: node.shape[0], fields } };
  }
  const kind = valueKind(node);
  if (kind === 'unknown' || node.shape.length > 1) return null;
  const value = await node.read(undefined, readOptions);
  if (node.shape.length === 0) {
    if (kind === 'bool') return Boolean(value);
    return typeof value === 'bigint' ? Number(value) : value;
  }
  if (kind === 'string') return Array.from(value, String);
  return value;
}

/** The keys of the elements of a slot (`ELEMENT_SLOTS`) a group of the store holds: a frame's columns, a mapping's keys. */
function slotKeys(root, slot, prefix, placed, modalities) {
  const node = root.get(`${prefix}${ELEMENT_SLOTS[slot].path}`);
  if (!isGroup(node)) return [];
  let keys;
  if (ELEMENT_SLOTS[slot].form === 'column') {
    const order = attributeValue(node, 'column-order');
    keys = Array.isArray(order) ? order.map(String) : [];
  } else {
    keys = node.keys().map(String);
  }
  if (prefix !== '') return keys;
  // The dataset's own of a MuData: not what it places from its modalities (`<modality>:<key>`), nor, in
  // `obsm`, the mask of each modality's cells MuData keeps under the modality's name.
  return keys.filter(key => !placed(key) && !(slot === 'obsm' && modalities.includes(key)));
}

/**
 * The obs columns of the store at `source` (a MuData's global obs: the
 * columns placed from its modalities, `<modality>:<key>`, apart), the
 * values of the columns `names` lists that it has (a placed column too, on
 * the cells as the view places it), its root `uns` keys, the
 * keys of the elements of every slot of `ELEMENT_SLOTS` (`elements`, by slot
 * and modality: what a computed element would be written over, and the
 * columns of the frame a copy's var changes go to, `var` or `raw.var` of
 * the modality `copy.js` `CopyChanges` names), the colors of the columns
 * `colors` lists (`uns['<column>_colors']` as text, or null), its
 * `uns['cellucid']`, the root `uns` records `analyses` lists, as a copy
 * writes them (null for one it does not hold, or holds in a form a copy
 * never writes), and the elements earlier saves into the folder wrote, each
 * with its own mark (`inPlace`).
 *
 * @param {Object} source - The store root as stored (`AnnDataReader.storedRoot`)
 * @param {string[]} names - The obs columns whose values the plan reads
 * @param {{signal?: AbortSignal|null, activity?: Object|null}} [readOptions]
 * @param {{colors?: string[], analyses?: string[]}} [options]
 * @returns {Promise<{nObs: number, obsColumns: string[], modalityColumns: string[],
 *   columns: Record<string, Object>, unsKeys: string[], colors: Record<string, string[]|null>, cellucid: Object|null,
 *   elements: Record<string, Record<string, string[]>>, analyses: Record<string, Object|null>,
 *   inPlace: Array<{key: string, id: string, element: {slot: string, key: string, modality: string|null}|null, mark: string|null}>}>}
 *   `elements[slot][modality]`: the keys of a slot of `ELEMENT_SLOTS`, by modality (`''`: the dataset's own; a
 *   MuData's own leaves out what it places from its modalities); a slot no modality has its own of is under `''` only
 */
export async function readCopyTarget(source, names, readOptions = {}, { colors: colorsOf = [], analyses: analysesOf = [] } = {}) {
  if (!isGroup(source)) throw new TypeError('A copy is planned against a store root group.');
  const root = isOlderAnnDataLayout(source) ? await currentLayoutView(source, readOptions) : source;
  await root.load(undefined, readOptions);
  const obs = root.get('obs');
  const nObs = frameRows(obs);
  if (nObs === null) throw new Error('The dataset has no obs to copy.');
  const modalities = Array.isArray(root.modalities) && isGroup(root.get('mod')) ? root.modalities.map(modality => modality.name) : [];
  const placed = name => modalities.some(modality => name.startsWith(`${modality}:`));
  const declared = attributeValue(obs, 'column-order');
  const stored = (Array.isArray(declared) ? declared.map(String) : []).filter(name => obs.has(name));
  const obsColumns = stored.filter(name => !placed(name));
  const unsNode = root.get('uns');
  const cellucidNode = isGroup(unsNode) ? unsNode.get('cellucid') : null;
  // The record as opening reads it, with the packages' records opening leaves unread (earlier applies, gene sets).
  const cellucid = isGroup(cellucidNode)
    ? { ...await readUnsCellucid(cellucidNode, readOptions), ...await readUnsCellucidRecords(cellucidNode, readOptions) }
    : null;
  // A modality's column too, as the view places it on the cells: what a graph of groups of the modality is held to.
  const wanted = [...new Set(names)].filter(name => stored.includes(name));
  const columns = {};
  if (wanted.length > 0) {
    const { layout } = await readPriorityLayout(root, nObs, readOptions);
    const order = layout === null ? null : await layout.order();
    for (const name of wanted) {
      throwIfAborted(readOptions.signal ?? null);
      columns[name] = await readColumn(obs.get(name), order, `obs column '${name}'`, readOptions);
    }
  }
  const unsKeys = isGroup(unsNode) ? unsNode.keys().map(String) : [];
  const colors = {};
  for (const name of new Set(colorsOf)) {
    throwIfAborted(readOptions.signal ?? null);
    colors[name] = await readTextColors(unsNode, name, readOptions);
  }
  const elements = {};
  for (const slot of ELEMENT_SLOT_NAMES) {
    elements[slot] = { '': slotKeys(root, slot, '', placed, modalities) };
    if (ELEMENT_SLOTS[slot].modality) for (const name of modalities) elements[slot][name] = slotKeys(root, slot, `mod/${name}/`, placed, modalities);
  }
  const analyses = {};
  for (const key of new Set(analysesOf)) {
    analyses[key] = isGroup(unsNode) && unsNode.has(key) ? await storedUnsValue(unsNode.get(key), readOptions) : null;
  }
  return { nObs, obsColumns, modalityColumns: stored.filter(placed), columns, unsKeys, colors, cellucid, elements, analyses, inPlace: inPlaceMarks(root, cellucid, elements) };
}
