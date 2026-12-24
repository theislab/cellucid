/**
 * The Zarr v3 format as the app's writers write it: the data types, the
 * array and group `zarr.json` documents, the codec list, the fill values,
 * the chunk keys and the consolidated metadata. The mirror of
 * `metadata.js`, `dtypes.js` and `codecs/pipeline.js`, which read them;
 * the counterpart of `format-v2.js`.
 *
 * An array is declared in the dtypes of `format-v2.js` (`<f4`, `|O`, a
 * record's field list), which the app's element writers speak, and written
 * with the v3 data type of the same values (`v3DataType`). Its codecs are
 * those of the Cellucid-ready AnnData specification (§3, "Codecs"), the
 * choices cellucid-python's and cellucid-r's writers make, so the three
 * write one store: the v3 specification's `blosc` (byte shuffle and zlib)
 * on every array Zarr v2 shuffles, its `gzip` on every other array, both at
 * the deflate level the array declares, `vlen-utf8` before it for text;
 * unsharded. The v3 specification has no shuffle codec of its own
 * (`numcodecs.shuffle` is outside it, so another implementation need not
 * read it), which is why a shuffled array is a Blosc frame. An array with no
 * compressor is its values' bytes (`bytes` alone): the shuffle only ever
 * helps a compressor.
 *
 * Documents are written as zarr-python writes them, member for member and in
 * its order. Nothing here is in a kept store's code fingerprint: no kept
 * store is Zarr v3 (`scripts/kept-code-fingerprints.mjs`).
 *
 * @module formats/zarr/format-v3
 */

import { itemSizeOf } from './format-v2.js';
import { ContractError } from '../../utils/errors.js';

/** The v3 data type of each Zarr v2 dtype of a single value (`<f4` → `float32`). */
const DATA_TYPES = Object.freeze({
  '|b1': 'bool',
  '|i1': 'int8', '<i2': 'int16', '<i4': 'int32', '<i8': 'int64',
  '|u1': 'uint8', '<u2': 'uint16', '<u4': 'uint32', '<u8': 'uint64',
  '<f2': 'float16', '<f4': 'float32', '<f8': 'float64',
  '|O': 'string',
});

/** The default chunk key encoding: `c/0/1` (`c` for a scalar). */
const CHUNK_KEY_ENCODING = Object.freeze({ name: 'default', configuration: Object.freeze({ separator: '/' }) });

/**
 * The v3 data type of an array of a Zarr v2 dtype: a number's or a
 * boolean's by name, text `string` (anndata's, read with `vlen-utf8`),
 * fixed-width Unicode `fixed_length_utf32`, a record array `structured`
 * with its fields, as zarr-python names them.
 *
 * @param {string|Array} dtype - A Zarr v2 dtype (`format-v2.js` `zarrV2Dtype`, `recordDtype`)
 * @returns {string|Object}
 */
export function v3DataType(dtype) {
  if (Array.isArray(dtype)) {
    return {
      name: 'structured',
      configuration: {
        fields: dtype.map(([name, type, shape = []]) => {
          // A field holding an array of values (a NumPy subarray) has no v3 data type.
          if (shape.length > 0) throw new ContractError('zarr3-record-field', `The record field '${name}' holds an array of values, which Zarr v3 cannot store.`);
          return [name, v3DataType(type)];
        }),
      },
    };
  }
  const unicode = /^<U(\d+)$/.exec(dtype);
  if (unicode !== null) return { name: 'fixed_length_utf32', configuration: { length_bytes: 4 * Number(unicode[1]) } };
  const name = DATA_TYPES[dtype];
  if (name === undefined) throw new ContractError('zarr3-dtype', `The Zarr dtype '${dtype}' is not one this writer writes.`);
  return name;
}

/**
 * A fill value as a v3 document holds it: NaN and the infinities as their
 * names, a BigInt exact, a record's or fixed-width text's zero bytes as
 * zarr-python writes them (base64 of the bytes; an empty string).
 *
 * @param {unknown} fill - The fill `format-v2.js` `defaultFillOf` gives, or the caller's
 * @param {string|Array} dtype
 * @returns {unknown}
 */
export function v3FillValue(fill, dtype) {
  if (Array.isArray(dtype)) {
    if (fill !== null) throw new ContractError('zarr3-record-fill', 'A record array is filled with zero bytes.');
    return zeroBase64(itemSizeOf(dtype));
  }
  if (/^<U/.test(dtype)) {
    if (fill !== null && fill !== '') throw new ContractError('zarr3-text-fill', 'Fixed-width text is filled with empty strings.');
    return '';
  }
  if (typeof fill === 'number') {
    if (Number.isNaN(fill)) return 'NaN';
    if (!Number.isFinite(fill)) return fill > 0 ? 'Infinity' : '-Infinity';
  }
  return fill;
}

/** Base64 of `count` zero bytes. */
function zeroBase64(count) {
  return 'A'.repeat(4 * Math.floor(count / 3)) + ['', 'AA==', 'AAA='][count % 3];
}

/**
 * The codec list of an array: its serializer (`bytes`, little-endian where a
 * value is wider than one byte, or `vlen-utf8` for text), then `blosc` for a
 * shuffled array, `gzip` for any other, or nothing without a compressor.
 *
 * @param {string|Array} dtype
 * @param {{shuffle: boolean, level: number|null}} choice - Whether Zarr v2
 *   shuffles the array, and its deflate level (null: none)
 * @returns {Array<{name: string, configuration?: Object}>}
 */
export function v3Codecs(dtype, { shuffle, level }) {
  /** @type {Array<{name: string, configuration?: Object}>} */
  const codecs = [serializerOf(dtype)];
  if (level === null) return codecs;
  if (shuffle) {
    codecs.push({ name: 'blosc', configuration: { typesize: itemSizeOf(dtype), cname: 'zlib', clevel: level, shuffle: 'shuffle', blocksize: 0 } });
  } else {
    codecs.push({ name: 'gzip', configuration: { level } });
  }
  return codecs;
}

function serializerOf(dtype) {
  if (dtype === '|O') return { name: 'vlen-utf8', configuration: {} };
  // A record's fields are little-endian, as every value this writer writes, and its codec says so (zarr-python,
  // which leaves the byte order of a record to its fields, reads it either way).
  return Array.isArray(dtype) || itemSizeOf(dtype) > 1 ? { name: 'bytes', configuration: { endian: 'little' } } : { name: 'bytes' };
}

/**
 * The key of the chunk at `coords` under its array: `c/0/1`, `c` for a
 * scalar.
 *
 * @param {number[]} coords
 * @returns {string}
 */
export function v3ChunkKey(coords) {
  return ['c', ...coords].join('/');
}

/**
 * An array's `zarr.json`.
 *
 * @param {{shape: number[], chunks: number[], dtype: string|Array, fill: unknown, codecs: Array<Object>, attrs: Object}} array
 * @returns {Object}
 */
export function v3ArrayDocument({ shape, chunks, dtype, fill, codecs, attrs }) {
  return {
    shape,
    data_type: v3DataType(dtype),
    chunk_grid: { name: 'regular', configuration: { chunk_shape: chunks } },
    chunk_key_encoding: CHUNK_KEY_ENCODING,
    fill_value: v3FillValue(fill, dtype),
    codecs,
    attributes: attrs,
    zarr_format: 3,
    node_type: 'array',
    storage_transformers: [],
  };
}

/**
 * A group's `zarr.json`.
 *
 * @param {Object} attrs
 * @returns {Object}
 */
export function v3GroupDocument(attrs) {
  return { attributes: attrs, zarr_format: 3, node_type: 'group' };
}

/**
 * A node's entry in consolidated metadata: its document, a group's with its
 * own empty inline consolidated metadata, as zarr-python writes it.
 *
 * @param {Object} document - A node's `zarr.json`
 * @returns {Object}
 */
export function v3ConsolidatedEntry(document) {
  if (document.node_type !== 'group') return document;
  const { attributes, zarr_format: format, node_type: type } = document;
  return { attributes, zarr_format: format, consolidated_metadata: inlineMetadata({}), node_type: type };
}

/**
 * The root group's `zarr.json` with the consolidated metadata of the store
 * inline (`kind: 'inline'`, `must_understand: false`): every other node's
 * entry by its path.
 *
 * @param {Object} rootAttrs - The root group's attributes
 * @param {Object} entries - `v3ConsolidatedEntry` of each node by path, in the order they are written
 * @returns {Object}
 */
export function v3ConsolidatedRoot(rootAttrs, entries) {
  return { attributes: rootAttrs, zarr_format: 3, consolidated_metadata: inlineMetadata(entries), node_type: 'group' };
}

function inlineMetadata(metadata) {
  return { kind: 'inline', must_understand: false, metadata };
}
