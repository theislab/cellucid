/**
 * The encodings of a Parquet page's values (parquet-format, "Encodings"):
 * from the page's decompressed bytes to typed arrays, and byte values to
 * one array of bytes with where each value ends.
 *
 * @module formats/parquet/encodings
 */

import { allocateTypedArray } from '../../utils/large-arrays.js';
import { formatCountOf } from '../../utils/format-units.js';
import { HOST_LITTLE_ENDIAN, swapBytes } from '../io/byte-order.js';
import { ParquetFormatError } from './errors.js';

/** The physical types, by the number the format gives them. */
export const TYPE = Object.freeze({ BOOLEAN: 0, INT32: 1, INT64: 2, INT96: 3, FLOAT: 4, DOUBLE: 5, BYTES: 6, FIXED: 7 });

/** The array a fixed-size number is read as. */
const NUMBERS = Object.freeze({ [TYPE.INT32]: Int32Array, [TYPE.INT64]: BigInt64Array, [TYPE.FLOAT]: Float32Array, [TYPE.DOUBLE]: Float64Array });

/**
 * Values of bytes: value `i` is `bytes[ends[i - 1] .. ends[i]]`, the first
 * from 0.
 *
 * @typedef {{bytes: Uint8Array, ends: Float64Array}} ByteValues
 * @typedef {Int32Array|BigInt64Array|Float32Array|Float64Array|Uint8Array|ByteValues} Values
 */

/** @param {string} detail */
const damaged = detail => new ParquetFormatError('parquet-page-values', `A page of values is damaged: ${detail}`);
const SHORT = 'it ends before its last value.';

/** @param {number} type */
export const arrayOf = type => (type === TYPE.BOOLEAN ? Uint8Array : NUMBERS[type]);

/** A reader over a page's bytes, held to them. */
class Bytes {
  /** @param {Uint8Array} bytes @param {number} [at] */
  constructor(bytes, at = 0) {
    this.bytes = bytes;
    this.at = at;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  take(length) {
    if (length > this.bytes.length - this.at) throw damaged(SHORT);
    this.at += length;
    return this.bytes.subarray(this.at - length, this.at);
  }

  length() {
    this.take(4);
    return this.view.getUint32(this.at - 4, true);
  }

  unsigned() {
    let value = 0n;
    for (let shift = 0n; shift < 70n; shift += 7n) {
      const [next] = this.take(1);
      value |= BigInt(next & 127) << shift;
      if (next < 128) return value;
    }
    throw damaged('a number has no end.');
  }

  signed() {
    const value = this.unsigned();
    return (value >> 1n) ^ -(value & 1n);
  }
}

/** The values, `offset` lengths after each other, as one array of bytes. */
function byteValuesOf(lengths, source) {
  const ends = allocateTypedArray(Float64Array, lengths.length, 'Values of a Parquet file');
  let end = 0;
  for (let i = 0; i < lengths.length; i++) {
    if (lengths[i] < 0) throw damaged('a value has a length below zero.');
    end += lengths[i];
    ends[i] = end;
  }
  return { bytes: source.take(end), ends };
}

/** Numbers as they lie in a file, the low byte first. */
function numbersOf(type, bytes, count) {
  const Type = NUMBERS[type];
  const values = allocateTypedArray(Type, count, 'Values of a Parquet file');
  const own = new Uint8Array(values.buffer, values.byteOffset, values.byteLength);
  own.set(bytes);
  if (!HOST_LITTLE_ENDIAN) swapBytes(own, Type.BYTES_PER_ELEMENT);
  return values;
}

/** PLAIN: the values one after another. */
function plain(bytes, count, type, width) {
  const source = new Bytes(bytes);
  if (type === TYPE.BOOLEAN) {
    const bits = source.take(Math.ceil(count / 8));
    return Uint8Array.from({ length: count }, (_, i) => (bits[i >> 3] >> (i & 7)) & 1);
  }
  if (type === TYPE.FIXED) return byteValuesOf(allocateTypedArray(Int32Array, count, 'Values of a Parquet file').fill(width), source);
  if (type !== TYPE.BYTES) return numbersOf(type, source.take(count * NUMBERS[type].BYTES_PER_ELEMENT), count);
  // Each value after its length: the lengths are taken out.
  if (count * 4 > bytes.length) throw damaged(SHORT);
  const ends = allocateTypedArray(Float64Array, count, 'Values of a Parquet file');
  const packed = allocateTypedArray(Uint8Array, bytes.length - count * 4, 'Values of a Parquet file');
  const { view } = source;
  let end = 0;
  for (let i = 0, at = 0; i < count; i++) {
    // What is left holds the lengths of the values after this one too.
    const length = view.getUint32(at, true);
    at += 4;
    if (length > bytes.length - at - (count - i - 1) * 4) throw damaged(SHORT);
    const stop = at + length;
    while (at < stop) packed[end++] = bytes[at++];
    ends[i] = end;
  }
  return { bytes: packed.subarray(0, end), ends };
}

/**
 * RLE / bit-packed hybrid: whole numbers of `width` bits, as runs of one
 * value and as packs of eight.
 *
 * @param {Uint8Array} bytes
 * @param {number} count
 * @param {number} width
 * @returns {Int32Array}
 */
export function hybrid(bytes, count, width) {
  if (width > 32) throw damaged(`its numbers have ${width} bits.`);
  const values = allocateTypedArray(Int32Array, count, 'Values of a Parquet file');
  if (width === 0) return values;
  const source = new Bytes(bytes);
  const valueBytes = Math.ceil(width / 8);
  for (let filled = 0; filled < count;) {
    const head = Number(source.unsigned());
    if (head % 2 === 0) {
      const run = source.take(valueBytes);
      let value = 0;
      for (let i = 0; i < valueBytes; i++) value |= run[i] << (8 * i);
      if (head === 0) throw damaged('a run holds no value.');
      const stop = Math.min(count, filled + head / 2);
      values.fill(value, filled, stop);
      filled = stop;
      continue;
    }
    const packs = (head - 1) / 2;
    if (packs === 0) throw damaged('a run holds no value.');
    const wanted = Math.min(count - filled, packs * 8);
    // The last pack of a page may be cut after its last value.
    const packed = source.take(Math.min(packs * width, source.bytes.length - source.at));
    if (packed.length * 8 < wanted * width) throw damaged(SHORT);
    unpack(packed, wanted, width, values, filled);
    filled += wanted;
  }
  return values;
}

/** The most bits a number has for it and the seven before it to be held in 32. */
const HELD_WIDTH = 24;

/** `count` numbers of `width` bits (at most 32), the low bits first, into `out` from `start` on. */
function unpack(packed, count, width, out, start) {
  let held = 0;
  let bits = 0;
  let at = 0;
  if (width <= HELD_WIDTH) {
    const mask = (1 << width) - 1;
    for (let i = start; i < start + count; i++) {
      while (bits < width) {
        held |= packed[at++] << bits;
        bits += 8;
      }
      out[i] = held & mask;
      held >>>= width;
      bits -= width;
    }
    return;
  }
  const full = 2 ** width;
  for (let i = start; i < start + count; i++) {
    while (bits < width) {
      held += packed[at++] * 2 ** bits;
      bits += 8;
    }
    const value = held % full;
    out[i] = value;
    held = (held - value) / full;
    bits -= width;
  }
}

/**
 * DELTA_BINARY_PACKED: whole numbers as the first one and packed
 * differences, in the file's own width (a difference may pass it and come
 * back).
 *
 * @param {Bytes} source - Left after the last block
 * @param {number|null} expected - How many there must be, where known
 * @returns {BigInt64Array}
 */
function deltas(source, expected) {
  const blockSize = Number(source.unsigned());
  const packsPerBlock = Number(source.unsigned());
  const count = Number(source.unsigned());
  if (expected !== null && count !== expected) throw damaged(`it holds ${formatCountOf(count, 'value')} where ${expected} are due.`);
  // A pack of no bits takes a byte of the page's (its width), so the page bounds what it can hold.
  const perPack = blockSize / packsPerBlock;
  if (packsPerBlock === 0 || !Number.isInteger(perPack / 32) || count > 1 + source.bytes.length * perPack) throw damaged('its blocks are of no size there is.');
  const values = allocateTypedArray(BigInt64Array, count, 'Values of a Parquet file');
  let last = source.signed();
  if (count > 0) values[0] = last;
  const small = allocateTypedArray(Float64Array, perPack, 'Values of a Parquet file');
  for (let filled = 1; filled < count;) {
    const least = source.signed();
    const widths = source.take(packsPerBlock);
    for (let pack = 0; pack < packsPerBlock && filled < count; pack++) {
      const width = widths[pack];
      if (width > 64) throw damaged(`its numbers have ${width} bits.`);
      const packed = source.take(perPack / 8 * width);
      const wanted = Math.min(perPack, count - filled);
      const mask = (1n << BigInt(width)) - 1n;
      const step = difference => {
        last = BigInt.asIntN(64, last + least + difference);
        values[filled++] = last;
      };
      if (width <= 32) {
        unpack(packed, wanted, width, small, 0);
        for (let i = 0; i < wanted; i++) step(BigInt(small[i]));
        continue;
      }
      let held = 0n;
      let bits = 0;
      for (let i = 0, at = 0; i < wanted; i++) {
        while (bits < width) {
          held |= BigInt(packed[at++]) << BigInt(bits);
          bits += 8;
        }
        step(held & mask);
        held >>= BigInt(width);
        bits -= width;
      }
    }
  }
  return values;
}

/** DELTA_BINARY_PACKED numbers as the column's own type. */
function deltaNumbers(bytes, count, type) {
  const values = deltas(new Bytes(bytes), count);
  if (type === TYPE.INT64) return values;
  if (type !== TYPE.INT32) throw damaged('its encoding is one of whole numbers, which its column is not of.');
  return Int32Array.from(values, value => Number(BigInt.asIntN(32, value)));
}

const lengthsOf = (source, count) => Int32Array.from(deltas(source, count), Number);

/** DELTA_BYTE_ARRAY: each value as what it shares with the one before, and the rest. */
function deltaBytes(bytes, count) {
  const source = new Bytes(bytes);
  const shared = lengthsOf(source, count);
  const rest = byteValuesOf(lengthsOf(source, count), source);
  let total = 0;
  for (let i = 0; i < count; i++) total += shared[i];
  const ends = allocateTypedArray(Float64Array, count, 'Values of a Parquet file');
  const joined = allocateTypedArray(Uint8Array, total + rest.bytes.length, 'Values of a Parquet file');
  let end = 0;
  let before = 0;
  for (let i = 0, from = 0; i < count; i++) {
    if (shared[i] < 0 || shared[i] > end - before) throw damaged('a value shares more than the one before it has.');
    const start = end;
    joined.copyWithin(start, before, before + shared[i]);
    joined.set(rest.bytes.subarray(from, rest.ends[i]), start + shared[i]);
    end = start + shared[i] + rest.ends[i] - from;
    ends[i] = end;
    from = rest.ends[i];
    before = start;
  }
  return { bytes: joined, ends };
}

/** BYTE_STREAM_SPLIT: the first byte of every value, then the second of every one, and so on. */
function byteStreams(bytes, count, type, width) {
  const size = type === TYPE.FIXED ? width : NUMBERS[type]?.BYTES_PER_ELEMENT;
  if (size === undefined) throw damaged('its encoding is one of numbers, which its column is not of.');
  const split = new Bytes(bytes).take(count * size);
  const joined = allocateTypedArray(Uint8Array, count * size, 'Values of a Parquet file');
  for (let b = 0; b < size; b++) for (let i = 0; i < count; i++) joined[i * size + b] = split[b * count + i];
  return plain(joined, count, type, width);
}

/** The encodings by the number the format gives them; those of a dictionary's places are `codes`. */
const ENCODINGS = Object.freeze({
  0: { read: plain },
  2: { codes: true },
  3: { read: (bytes, count, type) => booleanRuns(bytes, count, type) },
  5: { read: deltaNumbers },
  6: { read: (bytes, count) => { const source = new Bytes(bytes); return byteValuesOf(lengthsOf(source, count), source); } },
  7: { read: deltaBytes },
  8: { codes: true },
  9: { read: byteStreams },
});

/** RLE, of a column of booleans: the hybrid after its length. */
function booleanRuns(bytes, count, type) {
  if (type !== TYPE.BOOLEAN) throw damaged('its encoding is one of booleans, which its column is not of.');
  const source = new Bytes(bytes);
  return Uint8Array.from(hybrid(source.take(source.length()), count, 1));
}

/**
 * The values a page holds: themselves, or their places in the column's
 * dictionary.
 *
 * @param {Uint8Array} bytes - The page after its levels
 * @param {{encoding: number, count: number, type: number, width: number}} page - `count`: the values it holds, the missing
 *   ones left out; `width`: the bytes of a value of a fixed length
 * @returns {{values: Values}|{codes: Int32Array}}
 */
export function decodeValues(bytes, { encoding, count, type, width }) {
  const known = ENCODINGS[encoding];
  if (known === undefined) throw damaged(`its encoding ${encoding} is none there is.`);
  if (!('codes' in known)) return { values: known.read(bytes, count, type, width) };
  if (count === 0) return { codes: new Int32Array(0) };
  if (bytes.length === 0) throw damaged(SHORT);
  return { codes: hybrid(bytes.subarray(1), count, bytes[0]) };
}
