/**
 * Apache Parquet files (`.parquet`): a table kept by columns, each column
 * read by itself, so that only the bytes of the columns asked are. A
 * Xenium region's cells, the bins of a Visium HD slide and the shapes of a
 * SpatialData store are tables of this format.
 *
 * Read: every encoding of the format, pages of both versions, missing
 * values, pages without a codec or packed with Snappy, gzip, Zstandard or
 * LZ4, a page's checksum where one is written. Refused by name: a column of
 * lists, Brotli, LZO, the LZ4 of before the format said what it is, an
 * encrypted file.
 *
 * @module formats/parquet
 */

import { allocateTypedArray } from '../../utils/large-arrays.js';
import { InflateError, inflate } from '../io/inflate.js';
import { crc32 } from '../zip/crc32.js';
import { lz4DecodeBlockInto } from '../zarr/codecs/javascript/lz4.js';
import { zstdDecompress } from '../zarr/codecs/zstd.js';
import { ZarrFormatError, ZarrUnsupportedError } from '../zarr/errors.js';
import { TYPE, arrayOf, decodeValues, hybrid } from './encodings.js';
import { ParquetFormatError, ParquetUnsupportedError } from './errors.js';
import { readFooter } from './metadata.js';
import { snappyDecompress } from './snappy.js';
import { readThrift } from './thrift.js';

/** The codecs by the number the format gives them. */
const CODECS = Object.freeze({
  0: bytes => bytes,
  1: snappyDecompress,
  2: (bytes, size, label) => inflate(bytes, { format: 'gzip', expectedSize: size, label }),
  6: (bytes, size) => zstdDecompress(bytes, size),
  7: (bytes, size) => {
    const output = allocateTypedArray(Uint8Array, size, 'A page of a Parquet file');
    lz4DecodeBlockInto(bytes, output);
    return output;
  },
});
const CODEC_NAMES = Object.freeze({ 3: 'LZO', 4: 'Brotli', 5: 'the older LZ4' });

/** What a page is, by the number the format gives it. */
const PAGE = Object.freeze({ DATA: 0, DICTIONARY: 2, DATA_V2: 3 });

/**
 * A column of a file: a value a row. `missing`: 1 where a row has none,
 * null when every row has one.
 *
 * - numbers and booleans: `values`, 0 where missing;
 * - bytes (text, a geometry, a value of a fixed length): `codes`, a row's
 *   entry in `entries` (-1 where missing); an entry can stand twice.
 *
 * @typedef {{kind: 'numbers', values: Int32Array|BigInt64Array|Uint32Array|BigUint64Array|Float32Array|Float64Array, missing: Uint8Array|null}
 *   | {kind: 'booleans', values: Uint8Array, missing: Uint8Array|null}
 *   | {kind: 'bytes', codes: Int32Array, entries: import('./encodings.js').ByteValues, missing: Uint8Array|null}} ParquetValues
 */

/** @param {import('./encodings.js').Values} values */
const sizeOf = values => ('ends' in values ? values.ends.length : values.length);

/**
 * The pages of a column's part, each decompressed when it is asked for:
 * where its levels and its values lie in it.
 */
async function* pagesOf(bytes, part, column, label) {
  const damaged = (code, detail) => new ParquetFormatError(code, `${label} is damaged: ${detail} (its column ${column.name}).`);
  const decompress = CODECS[part.codec];
  if (decompress === undefined) {
    const name = CODEC_NAMES[part.codec] ?? `the codec ${part.codec}`;
    throw new ParquetUnsupportedError(`Parquet ${name}`, `The column ${column.name} of ${label} is packed with ${name}, which this reader does not unpack.`);
  }
  const unpack = async (packed, size) => {
    if (part.codec === 0 || packed.length === 0) return packed;
    try {
      return await decompress(packed, size, `A page of ${label}`);
    } catch (cause) {
      if (!(cause instanceof InflateError || cause instanceof ZarrFormatError || cause instanceof ZarrUnsupportedError)) throw cause;
      throw new ParquetFormatError('parquet-page-packed', `${label} is damaged: a page of its column ${column.name} does not unpack (${cause.message.replace(/\.$/, '')}).`, { cause });
    }
  };
  for (let at = 0, seen = 0; seen < part.values;) {
    const { record: head, end } = readThrift(bytes, at, `A page of ${label}`);
    const [kind, size, packedSize] = [head[1], head[2], head[3]];
    if (!(size >= 0) || !(packedSize >= 0) || end + packedSize > bytes.length) throw damaged('parquet-page-size', 'a page is longer than its column');
    const packed = bytes.subarray(end, end + packedSize);
    if (head[4] !== undefined && crc32(packed) !== head[4] >>> 0) throw damaged('parquet-page-checksum', 'the checksum of a page is not that of its bytes');
    at = end + packedSize;
    if (kind === PAGE.DICTIONARY) {
      const values = await unpack(packed, size);
      yield { dictionary: decodeValues(values, { encoding: 0, count: head[7]?.[1] ?? 0, type: column.type, width: column.width }) };
      continue;
    }
    if (kind !== PAGE.DATA && kind !== PAGE.DATA_V2) continue;
    const second = kind === PAGE.DATA_V2;
    const facts = head[second ? 8 : 5];
    const values = facts?.[1];
    if (!(values >= 0) || seen + values > part.values) throw damaged('parquet-page-values', 'its pages hold more values than it says');
    seen += values;
    if (values === 0) continue;
    let levels = null;
    let rest;
    if (second) {
      // The levels stand before what is packed, their lengths in the header.
      const [defined, repeated] = [facts[5] ?? 0, facts[6] ?? 0];
      const before = defined + repeated;
      if (before > packed.length) throw damaged('parquet-page-size', 'the levels of a page are longer than it');
      if (column.defined > 0) levels = packed.subarray(repeated, before);
      rest = facts[7] === false ? packed.subarray(before) : await unpack(packed.subarray(before), size - before);
    } else {
      rest = await unpack(packed, size);
      if (column.defined > 0) {
        const length = rest.length < 4 ? Infinity : new DataView(rest.buffer, rest.byteOffset, 4).getUint32(0, true);
        if (4 + length > rest.length) throw damaged('parquet-page-size', 'the levels of a page are longer than it');
        levels = rest.subarray(4, 4 + length);
        rest = rest.subarray(4 + length);
      }
    }
    const defined = levels === null ? null : hybrid(levels, values, 32 - Math.clz32(column.defined));
    yield { rows: values, defined, bytes: rest, encoding: facts[second ? 4 : 2] };
  }
}

/** The values of a column, put together from its pages. */
class ColumnValues {
  constructor(column, rows, label) {
    this.column = column;
    this.label = label;
    this.rows = rows;
    this.at = 0;
    this.missing = null;
    this.bytes = column.type === TYPE.BYTES || column.type === TYPE.FIXED;
    this.values = this.bytes ? null : allocateTypedArray(arrayOf(column.type), rows, `Column ${column.name}`);
    this.codes = this.bytes ? allocateTypedArray(Int32Array, rows, `Column ${column.name}`) : null;
    /** Byte values in the order they were met: a dictionary once, the values of a page without one. */
    this.pieces = [];
    this.entries = 0;
  }

  /** Byte values kept: the entry the first of them is. */
  _keep(values) {
    this.pieces.push(values);
    this.entries += values.ends.length;
    return this.entries - values.ends.length;
  }

  /** A part's dictionary: its values, or for bytes the entry its first value is. */
  dictionaryOf(values) {
    return { values, size: sizeOf(values), first: this.bytes ? this._keep(values) : 0 };
  }

  add({ rows, defined, bytes, encoding }, dictionary) {
    const { column, label } = this;
    if (this.at + rows > this.rows) throw new ParquetFormatError('parquet-rows', `${label} is damaged: its column ${column.name} has more values than there are rows.`);
    let held = rows;
    if (defined !== null) {
      held = 0;
      for (let i = 0; i < rows; i++) if (defined[i] === column.defined) held++;
      if (held < rows) this.missing ??= allocateTypedArray(Uint8Array, this.rows, `Column ${column.name}`);
    }
    const read = decodeValues(bytes, { encoding, count: held, type: column.type, width: column.width });
    const codes = 'codes' in read ? read.codes : null;
    if (codes !== null) {
      const size = dictionary?.size ?? 0;
      for (let i = 0; i < codes.length; i++) {
        if (codes[i] < 0 || codes[i] >= size) throw new ParquetFormatError('parquet-dictionary', `${label} is damaged: its column ${column.name} names a value its dictionary does not have.`);
      }
    }
    const source = codes === null ? /** @type {{values: any}} */ (read).values : dictionary?.values;
    const first = !this.bytes ? 0 : codes === null ? this._keep(source) : dictionary?.first ?? 0;
    const { at } = this;
    this.at += rows;
    if (held === rows) {
      if (this.bytes) for (let row = 0; row < rows; row++) this.codes[at + row] = first + (codes === null ? row : codes[row]);
      else if (codes === null) this.values.set(source, at);
      else for (let row = 0; row < rows; row++) this.values[at + row] = source[codes[row]];
      return;
    }
    for (let row = 0, next = 0; row < rows; row++) {
      if (defined[row] !== column.defined) {
        this.missing[at + row] = 1;
        if (this.bytes) this.codes[at + row] = -1;
        continue;
      }
      const place = codes === null ? next : codes[next];
      if (this.bytes) this.codes[at + row] = first + place;
      else this.values[at + row] = source[place];
      next++;
    }
  }

  /** @returns {ParquetValues} */
  done() {
    const { column, missing } = this;
    if (this.at !== this.rows) throw new ParquetFormatError('parquet-rows', `${this.label} is damaged: its column ${column.name} has fewer values than there are rows.`);
    if (!this.bytes) {
      if (column.type === TYPE.BOOLEAN) return { kind: 'booleans', values: this.values, missing };
      const { buffer, byteOffset, length } = this.values;
      if (column.unsigned && column.type === TYPE.INT32) return { kind: 'numbers', values: new Uint32Array(buffer, byteOffset, length), missing };
      if (column.unsigned && column.type === TYPE.INT64) return { kind: 'numbers', values: new BigUint64Array(buffer, byteOffset, length), missing };
      return { kind: 'numbers', values: this.values, missing };
    }
    const total = this.pieces.reduce((sum, piece) => sum + (piece.ends.at(-1) ?? 0), 0);
    const bytes = allocateTypedArray(Uint8Array, total, `Column ${column.name}`);
    const ends = allocateTypedArray(Float64Array, this.entries, `Column ${column.name}`);
    let [end, entry] = [0, 0];
    for (const piece of this.pieces) {
      const size = piece.ends.at(-1) ?? 0;
      bytes.set(piece.bytes.subarray(0, size), end);
      for (let i = 0; i < piece.ends.length; i++) ends[entry++] = end + piece.ends[i];
      end += size;
    }
    return { kind: 'bytes', codes: this.codes, entries: { bytes, ends }, missing };
  }
}

/**
 * Open a Parquet file: its footer is read, and nothing of its columns.
 *
 * @param {{size: number, read: Function}} reader
 * @param {{label: string, signal?: AbortSignal|null, activity?: Object|null}} options - `label`: what messages call the file
 * @returns {Promise<{rows: number, names: string[], about: Map<string, string>, readColumn: (name: string) => Promise<ParquetValues>}>}
 *   `names`: of the columns a row has one value of; `readColumn` takes one of them, or one of a list, which it refuses;
 *   `about`: what the writer says of the table, by name (`pandas`: which column is its index)
 */
export async function openParquet(reader, { label, signal = null, activity = null }) {
  const { rows, columns, about } = await readFooter(reader, label, { signal, activity });
  /** @param {string} name */
  const readColumn = async name => {
    const column = columns.find(each => each.name === name);
    if (column === undefined) throw new ParquetFormatError('parquet-no-column', `${label} has no column ${name}.`);
    if (column.repeated) throw new ParquetUnsupportedError('Parquet lists', `The column ${name} of ${label} holds a list a row, which this reader does not read.`);
    if (column.type === TYPE.INT96) throw new ParquetUnsupportedError('Parquet INT96', `The column ${name} of ${label} holds times written the older way (INT96), which this reader does not read.`);
    const read = new ColumnValues(column, rows, label);
    for (const part of column.parts) {
      const bytes = await reader.read(part.start, part.length, { signal, activity });
      let dictionary = null;
      for await (const page of pagesOf(bytes, part, column, label)) {
        if ('dictionary' in page) dictionary = read.dictionaryOf(/** @type {{values: any}} */ (page.dictionary).values);
        else read.add(page, dictionary);
      }
      signal?.throwIfAborted();
    }
    return read.done();
  };
  return { rows, names: columns.filter(({ repeated }) => !repeated).map(({ name }) => name), about, readColumn };
}
