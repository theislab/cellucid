/**
 * Reading R values out of a parsed R object (`formats/rds/parse.js` nodes):
 * classes, slots, names, data frames, factors, and the vectors behind them,
 * whether held, a compact sequence, or a region kept in the transcode space
 * or in the file itself; and a data frame's columns as the store's writer takes
 * them.
 *
 * @module data/anndata/transcode/r-values
 */

import { NA_INTEGER, hostValues } from '../../../formats/rds/index.js';
import { folderKey, portableElementName } from '../write/names.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';

/** bit64's NA: the smallest 64-bit integer. */
const NA_INTEGER64 = -(2n ** 63n);

/** An S4 slot holding `NULL` is stored as this symbol. */
const NULL_SLOT = '\u0001NULL\u0001';

/** Whether a node is R's `NULL` (or an S4 slot holding it, or nothing). */
export function isNull(node) {
  return node === null || node === undefined || node.kind === 'null' ||
    (node.kind === 'symbol' && node.name === NULL_SLOT);
}

/** An attribute (an S4 slot), or null. */
export function attribute(node, name) {
  const value = node?.attributes?.[name];
  return isNull(value) ? null : value;
}

/** The class vector of a node (`[]` when it has none). */
export function classesOf(node) {
  const value = attribute(node, 'class');
  return value?.kind === 'string' ? value.values?.filter(item => item !== null) ?? [] : [];
}

/** The package an S4 class comes from (its class attribute's `package`), or null. */
export function packageOf(node) {
  const value = attribute(attribute(node, 'class'), 'package');
  return value?.kind === 'string' ? value.values?.[0] ?? null : null;
}

/** Whether a node's class vector holds one of `names`. */
export function hasClass(node, ...names) {
  const classes = classesOf(node);
  return names.some(name => classes.includes(name));
}

/** The text values of a character vector, or null. */
export function strings(node) {
  if (node?.kind !== 'string') return null;
  return node.values ?? null;
}

/** The one string a length-1 character vector holds, or null. */
export function scalarString(node) {
  const values = strings(node);
  return values !== null && values.length > 0 ? values[0] : null;
}

/** A list's elements by name (`names` attribute). */
export function namedItems(node) {
  if (node?.kind !== 'list' || node.items === null) return [];
  const names = strings(attribute(node, 'names')) ?? [];
  return node.items.map((value, index) => ({ name: names[index] ?? null, value }));
}

/** One element of a named list, or null. */
export function item(node, name) {
  return namedItems(node).find(entry => entry.name === name)?.value ?? null;
}

/** A matrix's or array's `dim`/`Dim`, or null. */
export function dimOf(node) {
  const value = attribute(node, 'dim') ?? attribute(node, 'Dim');
  if (value?.kind !== 'integer' || value.values === null) return null;
  return Array.from(value.values);
}

/** A matrix's row and column names (`dimnames`/`Dimnames`), each or null. */
export function dimnamesOf(node) {
  const value = attribute(node, 'dimnames') ?? attribute(node, 'Dimnames');
  if (value?.kind !== 'list' || value.items === null) return [null, null];
  return [strings(value.items[0]), strings(value.items[1])];
}

/**
 * The elements of an atomic vector as a host-order typed array, whatever
 * holds them (memory, a compact sequence, a region).
 *
 * @param {Object} node
 * @param {{readRegion: import('./space.js').RegionReader}} context
 * @returns {Promise<Int32Array|Float64Array|Uint8Array|null>}
 */
export async function vectorValues(node, { readRegion }) {
  if (node === null || node === undefined) return null;
  if (node.values !== null && node.values !== undefined && ArrayBuffer.isView(node.values)) return node.values;
  if (node.sequence) {
    const { start, step } = node.sequence;
    const values = allocateTypedArray(node.kind === 'integer' ? Int32Array : Float64Array, node.length, 'An R sequence');
    for (let i = 0; i < node.length; i++) values[i] = start + i * step;
    return values;
  }
  if (node.region) {
    // A region read back is a fresh array: swapped in place.
    return hostValues(node.kind, await readRegion(node.region), node.length, true);
  }
  return null;
}

/** Whether a vector's missing element is `NA_INTEGER`: R's integers and logicals are both stored so. */
export const holdsNaInteger = node => node.kind === 'integer' || node.kind === 'logical';

/**
 * Stored elements of an integer or a logical vector as numbers of
 * `ArrayType`, its NA as NaN, as a double's is.
 *
 * @template {Float32ArrayConstructor|Float64ArrayConstructor} T
 * @param {T} ArrayType
 * @param {ArrayLike<number>} stored
 */
export function numbersWithMissing(ArrayType, stored) {
  const out = allocateTypedArray(ArrayType, stored.length, 'Numbers with missing ones');
  for (let i = 0; i < stored.length; i++) out[i] = stored[i] === NA_INTEGER ? NaN : stored[i];
  return out;
}

/** `vectorValues` as the numbers they are: with NaN where an element is NA, as stored where none is. */
export async function vectorNumbers(node, context) {
  const values = await vectorValues(node, context);
  return values !== null && holdsNaInteger(node) && values.includes(NA_INTEGER) ? numbersWithMissing(Float64Array, values) : values;
}

/** Bytes of one element of an atomic vector. */
function elementWidth(kind) {
  return kind === 'double' ? 8 : kind === 'raw' ? 1 : kind === 'complex' ? 16 : 4;
}

/**
 * Elements `[start, start + count)` of an atomic vector as a host-order
 * typed array, reading only those of a region (a large vector is read in
 * slices this way, never whole).
 *
 * @param {Object} node
 * @param {number} start
 * @param {number} count
 * @param {{readRegion: import('./space.js').RegionReader}} context
 * @returns {Promise<Int32Array|Float64Array|Uint8Array>}
 */
export async function vectorSlice(node, start, count, { readRegion }) {
  if (node.values !== null && node.values !== undefined && ArrayBuffer.isView(node.values)) {
    return node.values.subarray(start, start + count);
  }
  if (node.sequence) {
    const { step } = node.sequence;
    const values = allocateTypedArray(node.kind === 'integer' ? Int32Array : Float64Array, count, 'An R sequence');
    for (let i = 0; i < count; i++) values[i] = node.sequence.start + (start + i) * step;
    return values;
  }
  if (node.region) {
    const width = elementWidth(node.kind);
    const region = { ...node.region, offset: node.region.offset + start * width, byteLength: count * width };
    return hostValues(node.kind, await readRegion(region), count, true);
  }
  throw new Error('The vector was not kept.');
}

/** The Zarr dtype of a kept region's elements (R writes big-endian). */
function regionDtype(node) {
  if (node.kind === 'double') return '>f8';
  if (node.kind === 'integer' || node.kind === 'logical') return '>i4';
  if (node.kind === 'raw') return '|u1';
  throw new TypeError(`A ${node.kind} vector has no numeric element type.`);
}

/**
 * An array as the store writer takes it: `{values}` or `{region, dtype}`.
 *
 * @param {Object} node
 */
export function writable(node) {
  if (node.region) return { region: node.region, dtype: regionDtype(node), length: node.length };
  if (node.values !== null && node.values !== undefined) return { values: node.values, length: node.length };
  if (node.sequence) {
    const { start, step } = node.sequence;
    const values = allocateTypedArray(node.kind === 'integer' ? Int32Array : Float64Array, node.length, 'An R sequence');
    for (let i = 0; i < node.length; i++) values[i] = start + i * step;
    return { values, length: node.length };
  }
  return null;
}

/**
 * A data frame's row names: its `row.names` attribute, which R stores
 * compactly as `c(NA, -n)` for the automatic names `1..n`.
 *
 * @param {Object} frame
 * @returns {Promise<string[]|null>}
 */
async function rowNamesOf(frame, context) {
  const value = attribute(frame, 'row.names');
  if (value === null) return null;
  if (value.kind === 'string') return value.values;
  const numbers = await vectorValues(value, context);
  if (numbers === null) return null;
  if (numbers.length === 2 && numbers[0] === NA_INTEGER) {
    const count = Math.abs(numbers[1]);
    return Array.from({ length: count }, (_, i) => String(i + 1));
  }
  return Array.from(numbers, number => String(number));
}

/**
 * A data frame's row count, from its first column or its row names.
 *
 * @param {Object} frame
 */
async function rowCountOf(frame, context) {
  const value = attribute(frame, 'row.names');
  if (value?.kind === 'string') return value.length;
  if (value !== null) {
    const numbers = await vectorValues(value, context);
    if (numbers !== null && numbers.length === 2 && numbers[0] === NA_INTEGER) return Math.abs(numbers[1]);
    if (numbers !== null) return numbers.length;
  }
  const first = namedItems(frame)[0]?.value;
  return first?.length ?? 0;
}

/** The smallest signed code type that holds `count` categories (and -1). */
function codesOf(count, length) {
  return allocateTypedArray(count < 128 ? Int8Array : count < 32768 ? Int16Array : Int32Array, length, 'Category codes');
}

/**
 * Dates or times as the categories of their ISO 8601 text, in time order:
 * a date `2024-01-02`, a time in UTC, `2024-01-02T09:30:00Z`, with its
 * milliseconds where it holds some. A value that is NA, or no moment a
 * calendar names, is missing.
 *
 * @param {Int32Array|Float64Array} values - Since 1970, as R counts them
 * @param {number} rows
 * @param {number} unit - Milliseconds of one
 * @param {number} [length] - Characters of the text kept (a date's 10)
 */
function momentsOf(values, rows, unit, length) {
  const textOf = value => {
    const text = new Date(Math.round(value * unit)).toISOString();
    return length === undefined ? text.replace('.000Z', 'Z') : text.slice(0, text.length - 24 + length);
  };
  const LAST = 8.64e15; // The last millisecond a Date holds.
  const missing = values instanceof Int32Array ? NA_INTEGER : NaN;
  const isMoment = value => value !== missing && Math.abs(value * unit) <= LAST;
  const distinct = Float64Array.from(new Set(values.filter(isMoment))).sort();
  const categories = [...new Set(Array.from(distinct, textOf))];
  const position = new Map(categories.map((text, index) => [text, index]));
  const codeOf = new Map(Array.from(distinct, value => [value, position.get(textOf(value))]));
  const codes = codesOf(categories.length, rows);
  for (let i = 0; i < rows; i++) codes[i] = codeOf.get(values[i]) ?? -1;
  return { kind: 'categorical', codes, categories, ordered: false };
}

/**
 * One R vector as a dataframe column (`zarr-writer.js` `column()`), or null
 * with why when it cannot be one (`{skip: reason}`).
 *
 * - factor → categorical (level order and `ordered` kept, NA → -1);
 * - character → categorical of its distinct values, sorted (NA kept);
 * - logical → booleans, nullable when it has NA;
 * - integer → int32, nullable when it has NA;
 * - double → float64; `integer64` → int64, nullable when it has NA
 *   (identifiers past 2^53 then read as text);
 * - `Date` and `POSIXct` → categorical of their ISO 8601 text, in time
 *   order: as numbers they are days or seconds since 1970, which name no
 *   date, and the seconds are past what a float32 holds exactly;
 * - a list, a data frame, any other S4 object, raw or complex → skipped;
 * - an `Rle` (S4Vectors run-length column) → its expansion, as above.
 *
 * @param {Object} node
 * @param {number} rows
 * @param {Object} context - `{readRegion}`
 * @returns {Promise<Object>}
 */
export async function columnOf(node, rows, context) {
  if (node?.kind === 'S4' && hasClass(node, 'Rle')) {
    const values = attribute(node, 'values');
    const lengths = await vectorValues(attribute(node, 'lengths'), context);
    if (values === null || lengths === null) return { skip: 'an empty run-length column' };
    return columnOf(expandRuns(values, lengths, await vectorValues(values, context)), rows, context);
  }
  if (node === null || node === undefined || node.kind === 'skipped' || node.skipped === true) return { skip: 'not kept' };
  // A list, a data frame, an S4 object: nothing of one value a row.
  if (typeof node.length !== 'number') return { skip: `a ${classesOf(node)[0] ?? node.kind} column` };
  if (node.length !== rows) return { skip: `${formatCountOf(node.length, 'value')} for ${formatCountOf(rows, 'row')}` };
  if (hasClass(node, 'factor')) {
    const levels = strings(attribute(node, 'levels')) ?? [];
    const values = await vectorValues(node, context);
    const codes = codesOf(levels.length, rows);
    for (let i = 0; i < rows; i++) codes[i] = values[i] === NA_INTEGER ? -1 : values[i] - 1;
    return { kind: 'categorical', codes, categories: levels.map(level => level ?? 'NA'), ordered: hasClass(node, 'ordered') };
  }
  if (hasClass(node, 'Date')) return momentsOf(await vectorValues(node, context), rows, 86_400_000, 10);
  if (hasClass(node, 'POSIXct')) return momentsOf(await vectorValues(node, context), rows, 1000);
  switch (node.kind) {
    case 'string': {
      const values = node.values ?? [];
      const distinct = [...new Set(values.filter(value => value !== null))].sort();
      const position = new Map(distinct.map((value, index) => [value, index]));
      const codes = codesOf(distinct.length, rows);
      for (let i = 0; i < rows; i++) codes[i] = values[i] === null ? -1 : position.get(values[i]);
      return { kind: 'categorical', codes, categories: distinct, ordered: false };
    }
    case 'logical': {
      const values = await vectorValues(node, context);
      const bytes = allocateTypedArray(Uint8Array, rows, 'A logical column');
      const mask = allocateTypedArray(Uint8Array, rows, 'A logical column mask');
      let missing = false;
      for (let i = 0; i < rows; i++) {
        if (values[i] === NA_INTEGER) {
          mask[i] = 1;
          missing = true;
        } else {
          bytes[i] = values[i] ? 1 : 0;
        }
      }
      return missing ? { kind: 'nullable-boolean', values: bytes, mask } : { kind: 'booleans', values: bytes };
    }
    case 'integer': {
      const values = await vectorValues(node, context);
      let missing = false;
      for (let i = 0; i < rows && !missing; i++) missing = values[i] === NA_INTEGER;
      if (!missing) return { kind: 'numbers', values };
      const copy = allocateTypedArray(Int32Array, values.length, 'An integer column');
      copy.set(values);
      const mask = allocateTypedArray(Uint8Array, rows, 'An integer column mask');
      for (let i = 0; i < rows; i++) {
        if (copy[i] === NA_INTEGER) {
          mask[i] = 1;
          copy[i] = 0;
        }
      }
      return { kind: 'nullable-integer', values: copy, mask };
    }
    case 'double': {
      if (hasClass(node, 'integer64')) {
        // bit64's integers, each in a double's 8 bytes: kept as the 64-bit
        // integers they are (NA_integer64, the smallest one, missing), so
        // identifiers past 2^53 are read exactly, as text
        // (`values.js` `readExactIntegers`).
        const values = await vectorValues(node, context);
        const words = new BigInt64Array(values.buffer, values.byteOffset, rows);
        const out = allocateTypedArray(BigInt64Array, rows, 'An integer64 column');
        out.set(words);
        let mask = null;
        for (let i = 0; i < rows; i++) {
          if (out[i] !== NA_INTEGER64) continue;
          mask ??= allocateTypedArray(Uint8Array, rows, 'An integer64 column mask');
          mask[i] = 1;
          out[i] = 0n;
        }
        return mask === null ? { kind: 'numbers', values: out } : { kind: 'nullable-integer', values: out, mask };
      }
      if (node.region) return { kind: 'numbers', region: node.region, dtype: '>f8' };
      return { kind: 'numbers', values: await vectorValues(node, context) };
    }
    default:
      return { skip: `a ${node.kind} column` };
  }
}

/**
 * The columns of a data frame as its writer takes them, each under a name
 * the store can hold (`portableElementName`): a name with `/`, an empty or
 * repeated one, one too long for a file name under its portable form. What
 * is renamed or left out is said in `notes`.
 *
 * @param {Array<{name: string, node?: Object, column?: Object}>} columns - R nodes, or ready columns
 * @param {number} rows
 * @param {Object} context
 * @param {string[]} notes
 * @param {string} what - The frame, as a note begins
 * @param {(node: Object, rows: number, context: Object) => Promise<Object>} [read]
 * @returns {Promise<Array<{name: string, column: Object}>>}
 */
export async function frameColumnsOf(columns, rows, context, notes, what, read = columnOf) {
  const out = [];
  const taken = new Set([folderKey('_index')]);
  for (const entry of columns) {
    const column = entry.column ?? await read(entry.node, rows, context);
    if (column.skip !== undefined) {
      notes.push(`${what} column '${entry.name}' was not read: ${column.skip}.`);
      continue;
    }
    const name = portableElementName(entry.name, taken);
    if (name !== entry.name) notes.push(`${what} column '${entry.name}' is named '${name}' here: a store cannot name a column as it is.`);
    out.push({ name, column });
  }
  return out;
}

/** An `Rle`'s runs as one vector node of its values' kind. */
function expandRuns(valuesNode, lengths, values) {
  let total = 0;
  for (let i = 0; i < lengths.length; i++) total += lengths[i];
  if (valuesNode.kind === 'string' || values === null) {
    const source = valuesNode.values ?? [];
    const out = new Array(total);
    for (let i = 0, o = 0; i < lengths.length; i++) for (let k = 0; k < lengths[i]; k++) out[o++] = source[i];
    return { ...valuesNode, length: total, values: out };
  }
  const out = allocateTypedArray(values.constructor, total, 'An Rle vector');
  for (let i = 0, o = 0; i < lengths.length; i++) {
    out.fill(values[i], o, o + lengths[i]);
    o += lengths[i];
  }
  return { ...valuesNode, length: total, values: out, region: null, sequence: null };
}

/**
 * A data frame (base `data.frame`, or S4Vectors `DFrame`/`DataFrame`) as
 * `{rows, rowNames, columns: [{name, node}]}`.
 *
 * @param {Object} node
 * @param {Object} context
 * @returns {Promise<{rows: number, rowNames: string[]|null, columns: Array<{name: string, node: Object}>}|null>}
 */
export async function dataFrameOf(node, context) {
  if (node === null || node === undefined) return null;
  if (node.kind === 'list' && hasClass(node, 'data.frame')) {
    return {
      rows: await rowCountOf(node, context),
      rowNames: await rowNamesOf(node, context),
      columns: namedItems(node).map(({ name, value }) => ({ name: name ?? '', node: value })),
    };
  }
  if (node.kind === 'S4' && attribute(node, 'listData') !== null || (node.kind === 'S4' && hasClass(node, 'DFrame', 'DataFrame'))) {
    const nrows = await vectorValues(attribute(node, 'nrows'), context);
    return {
      rows: nrows?.[0] ?? 0,
      rowNames: strings(attribute(node, 'rownames')),
      columns: namedItems(attribute(node, 'listData')).map(({ name, value }) => ({ name: name ?? '', node: value })),
    };
  }
  return null;
}

/**
 * An R list (or atomic scalar) as a JSON value: a named list an object, an
 * unnamed one an array, a vector of one its value, a longer one an array,
 * `NULL` and NA null. Every member is kept, a `NULL` one as null: the
 * records an R package keeps as lists (`sce.js` `annDataCellucidRecord`)
 * hold nullable fields. A part JSON cannot hold (an S4 object, a function)
 * is null.
 */
export async function plainValue(node, context) {
  if (isNull(node)) return null;
  if (node.kind === 'list') {
    const entries = namedItems(node);
    if (entries.length > 0 && entries.every(entry => entry.name !== null && entry.name !== '')) {
      const out = {};
      for (const { name, value } of entries) out[name] = await plainValue(value, context);
      return out;
    }
    const out = [];
    for (const { value } of entries) out.push(await plainValue(value, context));
    return out;
  }
  if (node.kind === 'string') {
    const values = node.values ?? [];
    return values.length === 1 ? values[0] : values;
  }
  if (node.kind === 'logical') {
    const values = await vectorValues(node, context);
    if (values === null) return null;
    const out = Array.from(values, value => (value === NA_INTEGER ? null : value !== 0));
    return out.length === 1 ? out[0] : out;
  }
  if (node.kind === 'integer' || node.kind === 'double') {
    const values = await vectorValues(node, context);
    if (values === null) return null;
    const out = Array.from(values, value => (node.kind === 'integer' && value === NA_INTEGER ? null : value));
    return out.length === 1 ? out[0] : out;
  }
  return null;
}
