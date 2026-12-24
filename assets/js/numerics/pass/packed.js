/**
 * A block of a matrix pass in fewer bytes, unpacked to the block it was bit
 * for bit: what the reader holds of a pass it hands over more than once
 * (`data/anndata/reader/held-passes.js`).
 *
 * An entry of a block is a minor (`i32`) and a value (`f32`), 8 bytes.
 * Packed:
 *
 * - **Minors** are their low 16 bits, with where each major's entries pass
 *   each multiple of 65,536 (a major's minors ascend: `entries.js`), or, where
 *   that is no fewer bytes (majors of few entries over many minors), as they are.
 * - **Values** are whole numbers of 8 or of 16 bits, with the entries whose
 *   value is not one listed apart (a larger one, a fraction, −0, NaN), or, where
 *   that is no fewer bytes, as they are: whichever is fewest. The counts of
 *   a droplet experiment take one byte, and a few in a thousand are listed.
 *
 * Nothing is rounded and nothing is inferred: a listed value is kept as
 * its bits.
 *
 * @module numerics/pass/packed
 */

import { allocateTypedArray } from '../../utils/large-arrays.js';

/** The minors one 16-bit number tells apart. */
const TILE = 1 << 16;

/** What a listed value holds: its entry's place in the block and its bits. */
const LISTED_BYTES = Int32Array.BYTES_PER_ELEMENT + Uint32Array.BYTES_PER_ELEMENT;

/**
 * @typedef {Object} PackedBlock
 * @property {number} entries
 * @property {number} rounded - Its values that changed when read as `f32` (`StreamFill.rounded`)
 * @property {Int32Array} ptr - Where each major's entries start, and one more
 * @property {Uint16Array|Int32Array} minors - The low 16 bits of each entry's minor, or the minors
 * @property {Int32Array|null} tiles - By major, then multiple of 65,536: where its entries under the next one end;
 *   null where every minor is under 65,536, or the minors are as they are
 * @property {Uint8Array|Uint16Array|Float32Array} values
 * @property {Int32Array|null} listed - The entries whose value is listed, ascending; null: none is
 * @property {Uint32Array|null} listedBits - Their values' bits
 * @property {number} bytes - What it holds
 */

/** `length` elements of `values` in an array of their own. */
function copyOf(values, length, label) {
  const copy = allocateTypedArray(values.constructor, length, label);
  copy.set(values.subarray(0, length));
  return copy;
}

/** The tiles `minors` minors lie in. */
const tilesOf = minors => Math.ceil(minors / TILE);

/** The bits of `values`, as they lie in memory. */
const bitsOf = values => new Uint32Array(values.buffer, values.byteOffset, values.length);

/**
 * The most a pass packed holds: its blocks' pointers, and 2 bytes of each
 * entry's minor (4 where the tiles of its majors would hold more) and 4 of
 * its value, whatever they are.
 *
 * @param {{blocks: number, majors: number, entries: number, minors: number}} pass - `minors`: the minors a major can hold
 */
export function packedMostBytes({ blocks, majors, entries, minors }) {
  const tiles = tilesOf(minors);
  const tiled = 2 * entries + (tiles > 1 ? 4 * majors * tiles : 0);
  return 4 * (majors + blocks) + Math.min(tiled, 4 * entries) + 4 * entries;
}

/** Where each major's entries pass each multiple of 65,536 but the last. */
function tilesPacked(ptr, minor, majors, tiles) {
  const ends = allocateTypedArray(Int32Array, majors * tiles, 'Held matrix');
  for (let m = 0, at = 0; m < majors; m++) {
    const end = ptr[m + 1];
    let from = ptr[m];
    for (let t = 1; t < tiles; t++) {
      let high = end;
      while (from < high) {
        const middle = (from + high) >>> 1;
        if (minor[middle] < t * TILE) from = middle + 1;
        else high = middle;
      }
      ends[at++] = from;
    }
    ends[at++] = end;
  }
  return ends;
}

/** `entries` values packed: whole numbers of the width that holds fewest bytes with the rest listed, or as they are. */
function valuesPacked(val, entries) {
  const bits = bitsOf(val);
  // How many are not a whole number of 8 bits, and of 16. A sum with a zero says −0 from 0 by its bits.
  let over8 = 0;
  let over16 = 0;
  const most8 = (3 * entries) / LISTED_BYTES;
  const most16 = (2 * entries) / LISTED_BYTES;
  for (let e = 0; e < entries && (over8 < most8 || over16 < most16); e++) {
    const value = val[e];
    const whole = value & 0xffff;
    if (whole !== value || (whole === 0 && bits[e] !== 0)) {
      over8++;
      over16++;
    } else if (whole > 0xff) over8++;
  }
  const bytes8 = entries + LISTED_BYTES * over8;
  const bytes16 = 2 * entries + LISTED_BYTES * over16;
  if (Math.min(bytes8, bytes16) >= 4 * entries) return { values: copyOf(val, entries, 'Held matrix'), listed: null, listedBits: null };
  const narrow = bytes8 <= bytes16;
  const mask = narrow ? 0xff : 0xffff;
  const count = narrow ? over8 : over16;
  const values = narrow ? allocateTypedArray(Uint8Array, entries, 'Held matrix') : allocateTypedArray(Uint16Array, entries, 'Held matrix');
  const listed = count === 0 ? null : allocateTypedArray(Int32Array, count, 'Held matrix');
  const listedBits = count === 0 ? null : allocateTypedArray(Uint32Array, count, 'Held matrix');
  for (let e = 0, at = 0; e < entries; e++) {
    const value = val[e];
    const whole = value & mask;
    if (whole === value && (whole !== 0 || bits[e] === 0)) values[e] = whole;
    else {
      listed[at] = e;
      listedBits[at++] = bits[e];
    }
  }
  return { values, listed, listedBits };
}

/**
 * A block packed.
 *
 * @param {{ptr: Int32Array, minor: Int32Array, val: Float32Array}} block - Its minors ascending in each major
 * @param {{majors: number, entries: number, minors: number, rounded?: number}} of - What of it is the block's, and the
 *   minors a major can hold
 * @returns {PackedBlock}
 */
export function packBlock({ ptr, minor, val }, { majors, entries, minors, rounded = 0 }) {
  const tiles = tilesOf(minors);
  const tiled = tiles > 1;
  const asTheyAre = tiled && 4 * majors * tiles >= 2 * entries;
  let low;
  if (asTheyAre) low = copyOf(minor, entries, 'Held matrix');
  else {
    low = allocateTypedArray(Uint16Array, entries, 'Held matrix');
    for (let e = 0; e < entries; e++) low[e] = minor[e];
  }
  const packed = {
    entries, rounded,
    ptr: copyOf(ptr, majors + 1, 'Held matrix'),
    minors: low,
    tiles: tiled && !asTheyAre ? tilesPacked(ptr, minor, majors, tiles) : null,
    ...valuesPacked(val, entries),
  };
  const bytes = [packed.ptr, packed.minors, packed.tiles, packed.values, packed.listed, packed.listedBits].reduce((sum, array) => sum + (array?.byteLength ?? 0), 0);
  return { ...packed, bytes };
}

/**
 * Unpack a block into the arrays of a block being handed over.
 *
 * @param {PackedBlock} packed
 * @param {{ptr: Int32Array, minor: Int32Array, val: Float32Array}} out
 */
export function unpackBlock({ entries, ptr, minors, tiles, values, listed, listedBits }, out) {
  out.ptr.set(ptr);
  if (tiles === null) out.minor.set(minors);
  else {
    const { minor } = out;
    const each = tiles.length / (ptr.length - 1);
    for (let k = 0, e = 0; k < tiles.length; k++) {
      const end = tiles[k];
      const base = (k % each) * TILE;
      for (; e < end; e++) minor[e] = base + minors[e];
    }
  }
  out.val.set(values);
  if (listed !== null) {
    const bits = bitsOf(out.val);
    for (let at = 0; at < listed.length; at++) bits[listed[at]] = listedBits[at];
  }
  return entries;
}
