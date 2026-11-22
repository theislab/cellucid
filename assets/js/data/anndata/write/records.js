/**
 * A record array (a NumPy structured array, as scanpy keeps
 * `rank_genes_groups`' names and statistics) as the bytes a Zarr v2 store
 * holds: its dtype from its fields, and its records packed. A copy's `uns`
 * record arrays (`write/changes.js`) are packed here before they are
 * written (`element-writer.js` `records`).
 *
 * @module data/anndata/write/records
 */

import { itemSizeOf, zarrV2Dtype } from '../../../formats/zarr/format-v2.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';

/** Code points of a text: what one character of a fixed-width Unicode (`<U`) field holds. */
export function codePoints(text) {
  let count = 0;
  for (const _ of text) count++;
  return count;
}

/**
 * The structured dtype of a record array's fields (NumPy's field list):
 * a numeric field its typed array's dtype, a text field fixed-width Unicode
 * (`<U<n>`, UTF-32) of its longest value, as anndata writes a record array
 * to Zarr.
 *
 * @param {ReadonlyArray<{name: string, values: ArrayBufferView|ReadonlyArray<string>}>} fields
 * @returns {Array<[string, string]>}
 */
export function recordFieldsDtype(fields) {
  return fields.map(({ name, values }) => {
    if (ArrayBuffer.isView(values)) return [name, zarrV2Dtype(values)];
    let width = 1;
    for (const value of values) width = Math.max(width, codePoints(value));
    return [name, `<U${width}`];
  });
}

/**
 * Records as their raw bytes in a structured dtype (`recordFieldsDtype`'s,
 * or a copied record array's `recordDtype`): `count` records, each field's
 * values in order, numbers as their typed array holds them (host order is
 * little-endian on every engine the app runs on, as every array it writes
 * assumes), text as UTF-32 code points padded with zeros to its width.
 *
 * @param {ReadonlyArray<[string, string, number[]?]>} dtype
 * @param {number} count - Records
 * @param {ReadonlyArray<ArrayBufferView|ArrayLike<unknown>>} fieldValues - Each field's values, `count` times its shape's size
 * @param {string} label - What the records are, for the memory model's refusal (`allocateTypedArray`)
 * @returns {Uint8Array}
 */
export function packRecords(dtype, count, fieldValues, label) {
  const size = itemSizeOf(dtype);
  const out = allocateTypedArray(Uint8Array, count * size, label);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  let offset = 0;
  for (let index = 0; index < dtype.length; index++) {
    const [, type, shape = []] = dtype[index];
    const per = shape.reduce((product, extent) => product * extent, 1);
    const width = itemSizeOf(type);
    const values = fieldValues[index];
    if (/^[<>]U\d+$/.test(type)) {
      for (let item = 0; item < count * per; item++) {
        let at = Math.floor(item / per) * size + offset + (item % per) * width;
        for (const character of String(values[item] ?? '')) {
          view.setUint32(at, /** @type {number} */ (character.codePointAt(0)), true);
          at += 4;
        }
      }
    } else {
      const typed = /** @type {ArrayBufferView} */ (values);
      const bytes = new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength);
      for (let row = 0; row < count; row++) {
        out.set(bytes.subarray(row * per * width, (row + 1) * per * width), row * size + offset);
      }
    }
    offset += width * per;
  }
  return out;
}
