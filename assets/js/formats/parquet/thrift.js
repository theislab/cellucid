/**
 * Thrift's compact protocol, in which a Parquet file writes its footer and
 * the header of each page: a structure read into a plain record of its
 * fields by their numbers, which `metadata.js` names. Every read is held to
 * the bytes there are.
 *
 * @module formats/parquet/thrift
 */

import { ParquetFormatError } from './errors.js';

const TRUE = 1;
const FALSE = 2;
const BYTE = 3;
const INTEGERS = new Set([4, 5, 6]);
const DOUBLE = 7;
const BINARY = 8;
const LISTS = new Set([9, 10]);
const MAP = 11;
const STRUCT = 12;

/** Structures inside structures: Parquet's own nest five deep; a damaged file can claim any number. */
const DEEPEST = 32;

/** @typedef {Record<number, any>} ThriftRecord */

/**
 * The structure that starts at `start`.
 *
 * @param {Uint8Array} bytes
 * @param {number} start
 * @param {string} what - What messages call it (`the footer`)
 * @returns {{record: ThriftRecord, end: number}} `end`: the first byte after it
 */
export function readThrift(bytes, start, what) {
  let at = start;
  const damaged = detail => new ParquetFormatError('parquet-thrift', `${what} is damaged: ${detail}`);
  const byte = () => {
    if (at >= bytes.length) throw damaged('it ends before its last field');
    return bytes[at++];
  };
  const take = length => {
    if (length > bytes.length - at) throw damaged('a value is longer than what is left of it');
    at += length;
    return bytes.subarray(at - length, at);
  };
  const unsigned = () => {
    let value = 0;
    for (let shift = 1, count = 0; count < 10; shift *= 128, count++) {
      const next = byte();
      value += (next & 127) * shift;
      if (next < 128) return value;
    }
    throw damaged('a number has no end');
  };
  const signed = () => {
    const value = unsigned();
    return value % 2 === 1 ? -(value + 1) / 2 : value / 2;
  };
  const list = depth => {
    const head = byte();
    const type = head & 15;
    const count = head >> 4 === 15 ? unsigned() : head >> 4;
    // An item takes a byte at least.
    if (count > bytes.length - at) throw damaged('a list has more items than what is left of it');
    return Array.from({ length: count }, () => (type === TRUE || type === FALSE ? byte() === TRUE : value(type, depth)));
  };
  const map = depth => {
    const count = unsigned();
    if (count === 0) return [];
    const types = byte();
    if (count > bytes.length - at) throw damaged('a map has more entries than what is left of it');
    return Array.from({ length: count }, () => [value(types >> 4, depth), value(types & 15, depth)]);
  };
  /** @returns {any} */
  function value(type, depth) {
    if (type === TRUE || type === FALSE) return type === TRUE;
    if (type === BYTE) return byte();
    if (INTEGERS.has(type)) return signed();
    if (type === DOUBLE) return new DataView(take(8).slice().buffer).getFloat64(0, true);
    if (type === BINARY) return take(unsigned());
    if (LISTS.has(type)) return list(depth);
    if (type === MAP) return map(depth);
    if (type === STRUCT) return structure(depth + 1);
    throw damaged(`a field is of type ${type}, which there is not`);
  }
  function structure(depth) {
    if (depth > DEEPEST) throw damaged('its structures nest too deep');
    /** @type {ThriftRecord} */
    const record = {};
    for (let id = 0; ;) {
      const head = byte();
      if (head === 0) return record;
      id = head >> 4 === 0 ? signed() : id + (head >> 4);
      record[id] = value(head & 15, depth);
    }
  }
  const record = structure(0);
  return { record, end: at };
}
