/**
 * The canonical dump of an AnnData (or MuData) as the web app reads it: every
 * element of the store `openDatasetStore` presents, each as
 * `{path, encoding, dtype, shape, digest}`, sorted by path. cellucid-python
 * (`tests/round_trip_dump.py`, over anndata) and cellucid-r
 * (`tests/testthat/helper-round-trip-dump.R`, over an object by the
 * structure table's R homes) make the same rows from the same file, so two
 * writers' stores are compared element by element across languages with no
 * digest written anywhere: the digests are made at test time and compared
 * with each other.
 *
 * The rows:
 *
 * - `path`: `X`, `obs_names`, `var_names`, `obs/<column>`, `var/<column>`,
 *   `layers/<key>`, `obsm/<key>`, `varm/<key>`, `obsp/<key>`, `varp/<key>`,
 *   `uns/<key>`, `raw/X`, `raw/var_names`, `raw/var/<column>`,
 *   `raw/varm/<key>`. A MuData's modality's elements are `<modality>:<path>`
 *   (`rna:obs/cell_type`), its own `obs/`, `obsm/`, `obsp/`, `obsmap/` and
 *   `uns/` unprefixed. What the MuData view places on the MuData's cells (a
 *   modality's obs column, obsm table or graph as `<modality>:<key>`,
 *   `element-slots.js` `ownRef`) is the modality's own element, not the
 *   file's: it is not a row.
 * - `encoding`: anndata's encoding type (`array`, `csr_matrix`, `csc_matrix`,
 *   `categorical`, `string-array`, `string`, `numeric-scalar`,
 *   `nullable-integer`, `nullable-boolean`, `nullable-string-array`,
 *   `dataframe`, `dict`, `null`).
 * - `dtype`: numpy's name of the values' type (`float32`, `int64`, `bool`,
 *   `str`); a categorical's is its categories', a sparse matrix's its data's;
 *   null for a `dict` and a `dataframe`. A float16 array is read widened and
 *   dumped as `float32`.
 * - `shape`: the element's shape (`[]` for a scalar), a dataframe's
 *   `[rows, columns]`; null for a `dict`.
 * - `digest`: SHA-256, as lower-case hex, of the canonical bytes:
 *   - numbers: little-endian values in the element's own dtype, row-major,
 *     every NaN as the one quiet NaN (`0x7fc00000`, `0x7ff8000000000000`);
 *   - booleans: one byte each, 0 or 1;
 *   - text: UTF-8, the items joined by a NUL byte;
 *   - a composite element: SHA-256 over its parts' digests (32 raw bytes
 *     each) in order: sparse (whatever its format) as CSR with each row's
 *     columns ascending: `indptr` as int64, `indices` as int64, `data` in its
 *     dtype; categorical: categories (text or numbers), codes as int32 (-1
 *     for missing), the ordered flag as one byte; nullable: the values (a
 *     masked item as 0, or as the empty text) then the mask as booleans;
 *     dataframe: its index (text), then for each column in `column-order`
 *     the column's name (text) and the column's digest;
 *   - a `dict`: SHA-256 over the UTF-8 of one line a child, the children
 *     sorted by key (code point), lines joined by `\n`, each line
 *     `key \0 encoding \0 dtype \0 shape \0 digest` (dtype and shape empty
 *     when null, shape's numbers joined by `,`);
 *   - a record array (numpy's structured array): its dtype
 *     `record[<field>:<dtype>,...]` in field order, its digest over each
 *     field's digest in that order;
 *   - `null`: the digest of no bytes.
 *
 * `dumpStore(root)` reads every element's values (a whole store, the Suo
 * store included); `dumpRows(rows)` keys them by path; `dumpDifferences(a, b)`
 * names each path whose row differs or is in one only.
 */
import { createHash } from 'node:crypto';

import { ELEMENT_SLOT_NAMES, ownRef, perCell } from '../../assets/js/data/anndata/element-slots.js';
import { isArrayNode, isGroup } from '../../assets/js/formats/store.js';

const NUMERIC = Object.freeze({
  int8: Int8Array, uint8: Uint8Array, int16: Int16Array, uint16: Uint16Array, int32: Int32Array, uint32: Uint32Array,
  int64: BigInt64Array, uint64: BigUint64Array, float32: Float32Array, float64: Float64Array,
});
const CLASS_DTYPE = new Map(Object.entries(NUMERIC).map(([name, Class]) => [Class, name]));

/** The most bytes one `Hash.update` takes at a time: it refuses 2 GB or more, and Suo's row indices are more. */
const HASH_PIECE = 2 ** 30;
const sha256 = bytes => {
  const hash = createHash('sha256');
  for (let at = 0; at < bytes.length; at += HASH_PIECE) hash.update(bytes.subarray(at, at + HASH_PIECE));
  return hash.digest();
};
const hex = digest => Buffer.from(digest).toString('hex');
/** The digest of parts' digests in order (32 raw bytes each). */
const digestOfParts = parts => sha256(Buffer.concat(parts));

/** A typed array's bytes, as they are (little-endian on every host these tests run on). */
const bytesOf = values => Buffer.from(values.buffer, values.byteOffset, values.byteLength);

/** The numpy name of an array's dtype, as a dump names it. */
function dtypeName(dtype, values) {
  if (dtype.kind === 'string') return 'str';
  if (dtype.kind === 'bool') return 'bool';
  // A float16 array is read widened: dumped as what is read.
  if (dtype.name === 'float16') return 'float32';
  if (NUMERIC[dtype.name] !== undefined) return dtype.name;
  return CLASS_DTYPE.get(values?.constructor) ?? dtype.name;
}

/** Numbers as the canonical bytes of `dtype`: each NaN the one quiet NaN. */
function numberBytes(values, dtype) {
  if (dtype === 'bool') return Buffer.from(Uint8Array.from(values, value => (value ? 1 : 0)));
  const Class = NUMERIC[dtype];
  if (Class === undefined) throw new TypeError(`A dump reads no ${dtype} values.`);
  let typed;
  if (values instanceof Class) typed = values;
  else if (Class === BigInt64Array || Class === BigUint64Array) typed = Class.from(values, value => BigInt(value));
  else typed = Class.from(values, value => Number(value));
  if (Class === Float32Array || Class === Float64Array) {
    if (typed.some(Number.isNaN)) typed = Class.from(typed, value => (Number.isNaN(value) ? Number.NaN : value));
  }
  return bytesOf(typed);
}

/** Text items as UTF-8, joined by a NUL byte. */
const textBytes = items => Buffer.from(Array.from(items, item => String(item ?? '')).join('\0'), 'utf8');

/** One array's digest: text, booleans or numbers. */
function arrayDigest(values, dtype) {
  return sha256(dtype === 'str' ? textBytes(values) : numberBytes(values, dtype));
}

const shapeOf = node => Array.from(node.shape, Number);
const row = (encoding, dtype, shape, digest) => ({ encoding, dtype, shape, digest });

/** A sparse group (csr or csc, a column window of a matrix's included) as CSR parts, each row's columns ascending. */
async function sparseRow(group) {
  const shape = Array.from(group.attrs.shape, Number);
  const encoding = group.attrs['encoding-type'];
  const window = group.columnWindow ?? null;
  const real = window?.matrix ?? group;
  const [data, indices, indptr] = await Promise.all(['data', 'indices', 'indptr'].map(key => real.get(key).read()));
  const dtype = dtypeName(real.get('data').dtype, data);
  const [rows, columns] = shape;
  const start = window?.start ?? 0;
  const keep = column => column >= 0 && column < columns;
  // Each entry's row, column and position in `data`, counted per row first.
  const counts = new Float64Array(rows + 1);
  const csr = encoding === 'csr_matrix';
  const major = csr ? rows : Number(indptr.length) - 1;
  for (let line = 0; line < major; line++) {
    for (let k = Number(indptr[line]); k < Number(indptr[line + 1]); k++) {
      const other = Number(indices[k]) - (csr ? start : 0);
      const at = csr ? line : Number(indices[k]);
      const column = csr ? other : line - start;
      if (!keep(column)) continue;
      counts[at + 1]++;
    }
  }
  for (let i = 0; i < rows; i++) counts[i + 1] += counts[i];
  const nnz = counts[rows];
  const outIndices = new BigInt64Array(nnz);
  const outPositions = new Float64Array(nnz);
  const fill = counts.slice(0, rows);
  for (let line = 0; line < major; line++) {
    for (let k = Number(indptr[line]); k < Number(indptr[line + 1]); k++) {
      const at = csr ? line : Number(indices[k]);
      const column = csr ? Number(indices[k]) - start : line - start;
      if (!keep(column)) continue;
      const slot = fill[at]++;
      outIndices[slot] = BigInt(column);
      outPositions[slot] = k;
    }
  }
  // Each row's columns ascending (a csc source fills them ascending already; a csr one may not hold them so).
  for (let r = 0; r < rows; r++) {
    const from = counts[r];
    const to = counts[r + 1];
    let sorted = true;
    for (let i = from + 1; i < to; i++) if (outIndices[i - 1] > outIndices[i]) { sorted = false; break; }
    if (sorted) continue;
    const order = Array.from({ length: to - from }, (_, i) => from + i).sort((a, b) => (outIndices[a] < outIndices[b] ? -1 : 1));
    const columnsSorted = order.map(i => outIndices[i]);
    const positionsSorted = order.map(i => outPositions[i]);
    for (let i = 0; i < order.length; i++) {
      outIndices[from + i] = columnsSorted[i];
      outPositions[from + i] = positionsSorted[i];
    }
  }
  const Class = NUMERIC[dtype] ?? Float64Array;
  const outData = dtype === 'bool' ? new Uint8Array(nnz) : new Class(nnz);
  for (let i = 0; i < nnz; i++) outData[i] = dtype === 'bool' ? (data[outPositions[i]] ? 1 : 0) : data[outPositions[i]];
  const digest = digestOfParts([
    sha256(bytesOf(BigInt64Array.from(counts, value => BigInt(value)))),
    sha256(bytesOf(outIndices)),
    sha256(numberBytes(outData, dtype)),
  ]);
  return row(encoding, dtype, shape, hex(digest));
}

async function categoricalRow(group) {
  const categoriesNode = group.get('categories');
  const [categories, codes] = await Promise.all([categoriesNode.read(), group.get('codes').read()]);
  const dtype = dtypeName(categoriesNode.dtype, categories);
  const digest = digestOfParts([
    arrayDigest(categories, dtype),
    sha256(bytesOf(Int32Array.from(codes, Number))),
    sha256(Buffer.of(group.attrs.ordered === true ? 1 : 0)),
  ]);
  return row('categorical', dtype, [codes.length], hex(digest));
}

async function nullableRow(group, encoding) {
  const valuesNode = group.get('values');
  const [values, mask] = await Promise.all([valuesNode.read(), group.get('mask').read()]);
  const dtype = encoding === 'nullable-string-array' ? 'str' : encoding === 'nullable-boolean' ? 'bool' : dtypeName(valuesNode.dtype, values);
  const masked = Array.from(values, (value, i) => (mask[i] ? (dtype === 'str' ? '' : 0) : value));
  const digest = digestOfParts([arrayDigest(masked, dtype), sha256(numberBytes(mask, 'bool'))]);
  return row(encoding, dtype, [values.length], hex(digest));
}

/** A dataframe's index name and its columns in order. */
function frameParts(group) {
  const index = typeof group.attrs._index === 'string' ? group.attrs._index : '_index';
  const order = Array.isArray(group.attrs['column-order']) ? Array.from(group.attrs['column-order'], String) : [];
  return { index, order };
}

async function dataframeRow(group) {
  const { index, order } = frameParts(group);
  const indexNode = group.get(index);
  const names = await indexNode.read();
  const parts = [arrayDigest(names, 'str')];
  for (const column of order) {
    const element = await elementRow(group.get(column));
    parts.push(sha256(Buffer.from(column, 'utf8')), Buffer.from(element.digest, 'hex'));
  }
  return row('dataframe', null, [names.length, order.length], hex(digestOfParts(parts)));
}

/** One line of a `dict`'s digest: its key and its child's row. */
const dictLine = (key, child) => [key, child.encoding, child.dtype ?? '', child.shape === null ? '' : child.shape.join(','), child.digest].join('\0');

async function dictRow(group) {
  const lines = [];
  for (const key of [...group.keys()].sort(compareCodePoints)) lines.push(dictLine(key, await elementRow(group.get(key))));
  return row('dict', null, null, hex(sha256(Buffer.from(lines.join('\n'), 'utf8'))));
}

/**
 * A record array (numpy's structured array, as scanpy keeps a Marker genes
 * result's `names`): its dtype `record[<field>:<dtype>,...]` in field order,
 * its digest over each field's digest in that order, a field's values
 * row-major.
 */
async function recordArrayRow(node, encoding) {
  const parts = [];
  const named = [];
  for (const field of node.dtype.fields) {
    const values = await node.readField(field.name);
    const items = ArrayBuffer.isView(values) || Array.isArray(values) ? values.flat?.(Infinity) ?? values : [values];
    const dtype = dtypeName(field.dtype, items);
    named.push(`${field.name}:${dtype}`);
    parts.push(arrayDigest(items, dtype));
  }
  return row(encoding, `record[${named.join(',')}]`, shapeOf(node), hex(digestOfParts(parts)));
}

/** The row of one element (an array or a group of anndata's encodings), its path left to the caller. */
export async function elementRow(node) {
  if (isArrayNode(node)) {
    const encoding = node.attrs?.['encoding-type'] ?? (node.dtype.kind === 'string' ? 'string-array' : 'array');
    if (encoding === 'null') return row('null', null, [], hex(sha256(Buffer.alloc(0))));
    if (node.dtype.kind === 'compound') return recordArrayRow(node, encoding);
    const values = await node.read();
    const dtype = dtypeName(node.dtype, values);
    const items = ArrayBuffer.isView(values) || Array.isArray(values) ? values : [values];
    return row(encoding, dtype, shapeOf(node), hex(arrayDigest(items, dtype)));
  }
  if (!isGroup(node)) throw new TypeError('A dump reads arrays and groups.');
  const encoding = node.attrs?.['encoding-type'] ?? 'dict';
  if (encoding === 'csr_matrix' || encoding === 'csc_matrix') return sparseRow(node);
  if (encoding === 'categorical') return categoricalRow(node);
  if (encoding.startsWith('nullable-')) return nullableRow(node, encoding);
  if (encoding === 'dataframe') return dataframeRow(node);
  return dictRow(node);
}

function compareCodePoints(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The rows of one AnnData group (the root, a modality, raw) under `prefix`. */
async function annDataRows(group, prefix, { skip = () => false, slots } = {}) {
  const rows = [];
  const add = async (path, node) => rows.push({ path: `${prefix}${path}`, ...await elementRow(node) });
  for (const slot of slots) {
    const node = group.get(slot);
    if (!isGroup(node) && !isArrayNode(node)) continue;
    if (slot === 'X') {
      await add('X', node);
    } else if (slot === 'obs' || slot === 'var') {
      const { index, order } = frameParts(node);
      await add(`${slot}_names`, node.get(index));
      for (const column of order) if (!skip(slot, column)) await add(`${slot}/${column}`, node.get(column));
    } else {
      for (const key of node.keys()) if (!skip(slot, key)) await add(`${slot}/${key}`, node.get(key));
    }
  }
  return rows;
}

const ANNDATA_SLOTS = Object.freeze(['X', 'obs', 'var', 'layers', 'obsm', 'varm', 'obsp', 'varp', 'uns']);
const MUDATA_SLOTS = Object.freeze(['obs', 'obsm', 'obsp', 'obsmap', 'uns']);

/**
 * Every element of a presented store, as dump rows sorted by path.
 *
 * @param {Object} root - The presented root (`openDatasetStore(...).root`)
 * @returns {Promise<Array<{path: string, encoding: string, dtype: string|null, shape: number[]|null, digest: string}>>}
 */
export async function dumpStore(root) {
  await root.load();
  const modalities = Array.isArray(root.modalities) ? root.modalities.map(modality => modality.name) : null;
  let rows;
  if (modalities !== null) {
    const placed = (slot, key) => ELEMENT_SLOT_NAMES.includes(slot) && perCell(slot) && ownRef({ slot, key }, modalities).modality !== null;
    rows = await annDataRows(root, '', { skip: placed, slots: MUDATA_SLOTS });
    for (const name of modalities) rows.push(...await annDataRows(root.get(`mod/${name}`), `${name}:`, { slots: ANNDATA_SLOTS }));
  } else {
    rows = await annDataRows(root, '', { slots: ANNDATA_SLOTS });
    const raw = root.get('raw');
    if (isGroup(raw)) rows.push(...await annDataRows(raw, 'raw/', { slots: ['X', 'var', 'varm'] }));
  }
  return rows.sort((a, b) => compareCodePoints(a.path, b.path));
}

/** Rows by path. */
export function dumpRows(rows) {
  return new Map(rows.map(each => [each.path, each]));
}

/**
 * Each path whose row differs between two dumps, or which one holds and the
 * other not: `[{path, a, b}]` (null where absent). `paths`: only these.
 */
export function dumpDifferences(a, b, paths = null) {
  const left = dumpRows(a);
  const right = dumpRows(b);
  const names = paths ?? [...new Set([...left.keys(), ...right.keys()])].sort(compareCodePoints);
  const out = [];
  for (const path of names) {
    const x = left.get(path) ?? null;
    const y = right.get(path) ?? null;
    if (JSON.stringify(x) !== JSON.stringify(y)) out.push({ path, a: x, b: y });
  }
  return out;
}
