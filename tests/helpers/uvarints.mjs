/** A short list of unsigned varints in a buffer of its own, written as the session codecs write each one. */
import { uvarintLength, writeUvarint } from '../../assets/js/app/session/codecs/varint.js';

export function encodeUvarints(values) {
  let length = 0;
  for (const value of values) length += uvarintLength(value);
  const out = new Uint8Array(length);
  let offset = 0;
  for (const value of values) offset = writeUvarint(out, offset, value);
  return out;
}
