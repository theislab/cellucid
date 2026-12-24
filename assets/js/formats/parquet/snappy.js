/**
 * Snappy's block format, the codec most Parquet files are written with: a
 * length, then runs of bytes as they are and copies of what was already
 * written.
 *
 * @module formats/parquet/snappy
 */

import { allocateTypedArray } from '../../utils/large-arrays.js';
import { formatCountOf } from '../../utils/format-units.js';
import { copyMatch } from '../io/lz-match.js';
import { ParquetFormatError } from './errors.js';

/** @param {string} detail */
const damaged = detail => new ParquetFormatError('parquet-snappy', `Snappy data is corrupt: ${detail}.`);

/**
 * @param {Uint8Array} input
 * @param {number} size - The bytes it decompresses to
 * @returns {Uint8Array}
 */
export function snappyDecompress(input, size) {
  let at = 0;
  let stated = 0;
  for (let shift = 1; ; shift *= 128) {
    if (at >= input.length || at > 4) throw damaged('its length has no end');
    stated += (input[at] & 127) * shift;
    if (input[at++] < 128) break;
  }
  if (stated !== size) throw damaged(`it holds ${formatCountOf(stated, 'byte')} where its page has ${size}`);
  const output = allocateTypedArray(Uint8Array, size, 'A page of a Parquet file');
  const view = new DataView(output.buffer, output.byteOffset, output.byteLength);
  let written = 0;
  const number = count => {
    if (at + count > input.length) throw damaged('it ends inside a length');
    let value = 0;
    for (let i = 0; i < count; i++) value += input[at++] * 2 ** (8 * i);
    return value;
  };
  while (at < input.length) {
    const tag = input[at++];
    if ((tag & 3) === 0) {
      const short = tag >> 2;
      const length = 1 + (short < 60 ? short : number(short - 59));
      if (at + length > input.length || written + length > size) throw damaged('a run of bytes is longer than what is left');
      output.set(input.subarray(at, at + length), written);
      at += length;
      written += length;
      continue;
    }
    const near = (tag & 3) === 1;
    const length = near ? 4 + ((tag >> 2) & 7) : 1 + (tag >> 2);
    const offset = near ? (tag >> 5) * 256 + number(1) : number((tag & 3) === 2 ? 2 : 4);
    if (offset === 0 || offset > written || written + length > size) throw damaged('a copy reaches outside what was written');
    copyMatch(output, view, written, offset, length);
    written += length;
  }
  if (written !== size) throw damaged(`it ends after ${formatCountOf(written, 'byte')} of ${size}`);
  return output;
}
