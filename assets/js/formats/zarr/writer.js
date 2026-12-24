/**
 * Writing a Zarr store as a stream, in Zarr format 2 or 3: the mirror of
 * `open.js` and the codec pipeline (`codecs/`), which read what this
 * writes. Each format's documents, data types and chunk keys are its own
 * module's (`format-v2.js`, shared with the transcoders' kept stores;
 * `format-v3.js`); what only a streamed, compressed store needs is here,
 * outside the code fingerprint of converted stores
 * (`scripts/kept-code-fingerprints.mjs`).
 *
 * - **Formats** (`STORE_FORMATS`, chosen by `format`): Zarr v2 writes
 *   `.zgroup` / `.zattrs` / `.zarray` per node, chunk keys `<i>.<j>`
 *   (`dimension_separator: '.'`, `0` for a scalar) and the consolidated
 *   `.zmetadata` (`zarr_consolidated_format: 1`); Zarr v3 one `zarr.json`
 *   per node, chunk keys `c/<i>/<j>` (`c` for a scalar) and the consolidated
 *   metadata inline in the root's `zarr.json`. Either way a reader on a web
 *   host learns the whole tree with one request (`open.js`). Documents are
 *   JSON as `format-v2.js` `jsonBytes` writes it.
 * - **Codecs.** An array is declared with its codecs as numcodecs describes
 *   them (`v2Codecs`, the layout's choice: numcodecs' `shuffle` filter
 *   (`elementsize`) on values wider than one byte when asked, then `zlib` at
 *   a level; strings through `vlen-utf8`, `vlenUtf8Chunk`, the layout
 *   `codecs/vlen.js` reads). Zarr v2 writes them as they are. Zarr v3 writes
 *   the same choice with its own codecs (`format-v3.js` `v3Codecs`): a
 *   shuffled array as a Blosc frame of zlib streams (`bloscFrame`, the frame
 *   c-blosc 1 writes), every other array gzip. Deflate is fflate's
 *   (`assets/external`, the inflater `io/inflate.js` measures against the
 *   platform's), synchronous and at the level asked, so a chunk's bytes are
 *   the same in every engine and in Node (measured: 25_decisions_exports.md);
 *   a gzip member's header is the one cellucid-python and cellucid-r write
 *   (`GZIP_HEADER`: no time, operating system 255). A compressor with no level
 *   (`CompressionStream`) cannot write the level the metadata names.
 * - **Chunks** are whole: a chunk at an array's edge holds the chunk's full
 *   shape (the fill value past the data), as every Zarr writer stores it
 *   and `chunks.js` decodes it.
 * - **Every chunk.** Each array is written whole, a chunk of the fill value
 *   alone too, and says so in its attributes (`every-chunk.js`): `finish()`
 *   refuses a store with an array that lacks a chunk, before any document
 *   that would say otherwise is written.
 *
 * `ZarrStoreWriter` writes through a key sink `{put(key, bytes)}`: each
 * chunk as soon as it is encoded (a ZIP entry, `zarrZipSink`; a file of a
 * folder, `stores/folder-writer.js`), the metadata documents at `finish()`,
 * the consolidated metadata last: in a `.zarr.zip` the documents that
 * describe the store then sit in the archive's end, which a reader reads
 * first (`zip/archive.js`), so it opens with one read.
 *
 * @module formats/zarr/writer
 */

import { gzipSync, zlibSync } from '../../../external/fflate-0.8.2/browser.js';
import { formatCountOf } from '../../utils/format-units.js';
import { allocateTypedArray } from '../../utils/large-arrays.js';
import { EVERY_CHUNK_STORED, chunkCountOf } from './every-chunk.js';
import { VLEN_UTF8, defaultFillOf, itemSizeOf, jsonBytes, v2ArrayDocument, vlenUtf8Chunk } from './format-v2.js';
import { v3ArrayDocument, v3ChunkKey, v3Codecs, v3ConsolidatedEntry, v3ConsolidatedRoot, v3GroupDocument } from './format-v3.js';
import { ContractError } from '../../utils/errors.js';

/** The deflate level of every Cellucid writer (cellucid-python's `DEFLATE_LEVEL`). */
export const DEFLATE_LEVEL = 6;

/**
 * The header (RFC 1952) of every gzip chunk: deflate, no flags, modification
 * time 0, no extra flags, operating system 255 ("unknown"). cellucid-python's
 * writer (`prepare_data/_store.py` `GZIP_HEADER`) and cellucid-r's
 * (`zarr-store.R` `.framed()`) write the same ten bytes, so a gzip chunk
 * differs between writers only in its deflate data.
 */
const GZIP_HEADER = Uint8Array.of(0x1f, 0x8b, 0x08, 0, 0, 0, 0, 0, 0, 0xff);

/**
 * Float16 values as their bits, from the float32 values a store reads them
 * as (`dtypes.js` `float16Values`): each the nearest float16, ties to even,
 * so a value that was a float16 is its own bits again (NaN as the quiet
 * NaN `0x7e00`, with its sign).
 *
 * @param {ArrayLike<number>} values
 * @returns {Uint16Array}
 */
export function float16Bits(values) {
  const out = new Uint16Array(values.length);
  const word = new Float32Array(1);
  const bits = new Uint32Array(word.buffer);
  for (let i = 0; i < values.length; i++) {
    word[0] = values[i];
    const x = bits[0];
    const sign = (x >>> 16) & 0x8000;
    const exponent = (x >>> 23) & 0xff;
    const mantissa = x & 0x7fffff;
    if (exponent === 0xff) {
      out[i] = sign | (mantissa === 0 ? 0x7c00 : 0x7e00);
      continue;
    }
    const unbiased = exponent - 127;
    if (unbiased > 15) {
      out[i] = sign | 0x7c00;
      continue;
    }
    if (unbiased >= -14) {
      // A normal half: 10 mantissa bits, rounded to nearest, ties to even (a carry raises the exponent).
      let half = ((unbiased + 15) << 10) | (mantissa >>> 13);
      const rest = mantissa & 0x1fff;
      if (rest > 0x1000 || (rest === 0x1000 && (half & 1) === 1)) half++;
      out[i] = sign | half;
      continue;
    }
    // A subnormal half (or zero): the value in units of 2^-24, rounded to nearest, ties to even.
    const shift = -unbiased - 14 + 13;
    if (shift > 24) {
      out[i] = sign;
      continue;
    }
    const full = mantissa | 0x800000;
    let half = full >>> shift;
    const rest = full & ((1 << shift) - 1);
    const middle = 1 << (shift - 1);
    if (rest > middle || (rest === middle && (half & 1) === 1)) half++;
    out[i] = sign | half;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Codecs.

/**
 * The filters and compressor of an array: `vlen-utf8` for text; numcodecs'
 * `shuffle` for values wider than one byte when `shuffle`; `zlib` at
 * `level`, or none (`level` null).
 *
 * @param {string} dtype
 * @param {{shuffle?: boolean, level?: number|null}} [options]
 * @returns {{filters: Array<Object>|null, compressor: Object|null}}
 */
export function v2Codecs(dtype, { shuffle = true, level = DEFLATE_LEVEL } = {}) {
  const compressor = level === null ? null : { id: 'zlib', level };
  if (dtype === '|O') return { filters: [VLEN_UTF8], compressor };
  // Records and fixed-width text are bytes of mixed meaning: never shuffled.
  if (Array.isArray(dtype) || /^[<>]U/.test(dtype)) return { filters: null, compressor };
  const size = itemSizeOf(dtype);
  return { filters: shuffle && size > 1 ? [{ id: 'shuffle', elementsize: size }] : null, compressor };
}

/**
 * Byte-shuffle `bytes` (numcodecs `Shuffle`, HDF5's shuffle filter): lane
 * `b` holds byte `b` of every whole value in order; bytes past the last
 * whole value stay where they are. The inverse of `io/shuffle.js`.
 *
 * @param {Uint8Array} bytes
 * @param {number} typesize
 * @returns {Uint8Array}
 */
export function byteShuffle(bytes, typesize) {
  const out = new Uint8Array(bytes.length);
  const count = Math.floor(bytes.length / typesize);
  // Four-byte values a word at a time, read little-endian as every value here is.
  if (typesize === 4 && bytes.byteOffset % 4 === 0) {
    const words = new Uint32Array(bytes.buffer, bytes.byteOffset, count);
    for (let i = 0; i < count; i++) {
      const word = words[i];
      out[i] = word & 0xff;
      out[count + i] = (word >>> 8) & 0xff;
      out[2 * count + i] = (word >>> 16) & 0xff;
      out[3 * count + i] = word >>> 24;
    }
  } else {
    for (let byte = 0; byte < typesize; byte++) {
      const lane = byte * count;
      for (let i = 0, from = byte; i < count; i++, from += typesize) out[lane + i] = bytes[from];
    }
  }
  const done = count * typesize;
  if (done < bytes.length) out.set(bytes.subarray(done), done);
  return out;
}

// The Blosc 1 frame, as c-blosc 1 writes it compressing in one thread
// (numcodecs' `Blosc` under zarr-python, cellucid-r's `.blosc_planes`): the
// layout `codecs/javascript/blosc.js` reads.

/** The frame's header: format version 2, zlib stream format 1, flags, value size, then three little-endian uint32. */
const BLOSC_HEADER_BYTES = 16;
/** Flags: byte shuffle, a whole copy, no split, and zlib's code (3) in the top three bits. */
const BLOSC_SHUFFLE = 0x01;
const BLOSC_COPIED = 0x02;
const BLOSC_NO_SPLIT = 0x10;
const BLOSC_ZLIB = 3 << 5;
/** c-blosc copies a buffer under this many bytes whole (`MIN_BUFFERSIZE`). */
const BLOSC_MIN_BUFFER = 128;
/** A block is split into a stream per byte of a value for values of at most this many bytes (`MAX_SPLITS`)… */
const BLOSC_MAX_SPLITS = 16;
/** …and at least this many values a block (`MIN_BUFFERSIZE`). */
const BLOSC_MIN_SPLIT_VALUES = 128;

/** Whether c-blosc splits a block of `block` bytes into one stream per byte of a value. */
function bloscSplits(typesize, block) {
  return typesize <= BLOSC_MAX_SPLITS && Math.floor(block / typesize) >= BLOSC_MIN_SPLIT_VALUES;
}

/** c-blosc's block of a buffer of 32 KiB or more for zlib, by level: 32 KiB doubled for zlib, then scaled by the level. */
const BLOSC_ZLIB_BLOCKS = Object.freeze([16, 32, 64, 128, 256, 256, 512, 512, 512, 1024].map(kib => kib * 1024));

/**
 * c-blosc's automatic block size (`compute_blocksize`) for zlib: the whole
 * buffer under 32 KiB, otherwise the level's block (`BLOSC_ZLIB_BLOCKS`,
 * 512 KiB at level 6), which a split block replaces with 256 KiB of values
 * held between 64 KiB and 1 MiB; never more than the buffer, and a multiple
 * of the value size.
 */
function bloscBlockSize(bytes, typesize, level) {
  let block = bytes;
  if (bytes >= 32 * 1024) block = BLOSC_ZLIB_BLOCKS[level];
  if (level > 0 && bloscSplits(typesize, block)) block = Math.min(Math.max(Math.min(block, 256 * 1024) * typesize, 64 * 1024), 1024 * 1024);
  block = Math.min(block, bytes);
  if (block > typesize) block = Math.floor(block / typesize) * typesize;
  return block;
}

/**
 * The Blosc frame of Zarr v3's `blosc` codec as Cellucid declares it (cname
 * zlib, byte shuffle, automatic block size): a 16-byte header (the byte
 * size, block size and frame size), the start of every block, and each
 * block byte-shuffled and cut into one stream per byte of a value (a single
 * stream for a last, shorter block), each stream a 4-byte length and its
 * zlib data, or the stream as it is where zlib gains nothing. A buffer under
 * 128 bytes, or one whose streams would outgrow it (or any at level 0), is
 * copied whole after the header instead.
 *
 * @param {Uint8Array} bytes - The chunk's values, little-endian
 * @param {number} typesize - Bytes of a value
 * @param {number} level - The deflate level, 0 to 9
 * @returns {Uint8Array}
 */
export function bloscFrame(bytes, typesize, level) {
  if (!Number.isInteger(level) || level < 0 || level > 9) throw Object.assign(new RangeError(`A Blosc level is 0 to 9, not ${level}.`), { code: 'zarr-write-blosc-level' });
  // The header holds the value size in one byte.
  if (!Number.isInteger(typesize) || typesize < 1 || typesize > 255) throw Object.assign(new RangeError(`A Blosc frame holds values of 1 to 255 bytes, not ${typesize}.`), { code: 'zarr-write-blosc-typesize' });
  const size = bytes.length;
  const block = bloscBlockSize(size, typesize, level);
  const flags = BLOSC_SHUFFLE | (bloscSplits(typesize, block) ? 0 : BLOSC_NO_SPLIT) | BLOSC_ZLIB;
  // Level 0 compresses nothing: c-blosc copies the buffer.
  if (size < BLOSC_MIN_BUFFER || level === 0) return bloscCopy(bytes, typesize, block, flags);
  const blocks = Math.ceil(size / block);
  const limit = size + BLOSC_HEADER_BYTES;
  const starts = new Array(blocks);
  const streams = [];
  let written = BLOSC_HEADER_BYTES + 4 * blocks;
  for (let index = 0; index < blocks; index++) {
    starts[index] = written;
    const first = index * block;
    const length = Math.min(block, size - first);
    const shuffled = byteShuffle(bytes.subarray(first, first + length), typesize);
    const count = (flags & BLOSC_NO_SPLIT) === 0 && length === block ? typesize : 1;
    const each = length / count;
    for (let stream = 0; stream < count; stream++) {
      written += 4;
      const room = Math.min(each, limit - written);
      if (room <= 0) return bloscCopy(bytes, typesize, block, flags);
      const plane = shuffled.subarray(stream * each, (stream + 1) * each);
      let stored = zlibSync(plane, { level });
      // A stream that does not fit, or gains nothing, is stored as it is (c-blosc's `maxout`).
      if (stored.length > room || stored.length >= each) {
        if (written + each > limit) return bloscCopy(bytes, typesize, block, flags);
        stored = plane;
      }
      streams.push(stored);
      written += stored.length;
    }
  }
  const frame = allocateTypedArray(Uint8Array, written, 'A Blosc frame being written');
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  bloscHeader(view, flags, typesize, size, block, written);
  starts.forEach((start, index) => view.setUint32(BLOSC_HEADER_BYTES + 4 * index, start, true));
  let at = BLOSC_HEADER_BYTES + 4 * blocks;
  for (const stored of streams) {
    view.setUint32(at, stored.length, true);
    frame.set(stored, at + 4);
    at += 4 + stored.length;
  }
  return frame;
}

/** A frame holding the buffer whole after its header. */
function bloscCopy(bytes, typesize, block, flags) {
  const frame = allocateTypedArray(Uint8Array, BLOSC_HEADER_BYTES + bytes.length, 'A Blosc frame being written');
  bloscHeader(new DataView(frame.buffer, frame.byteOffset, BLOSC_HEADER_BYTES), flags | BLOSC_COPIED, typesize, bytes.length, block, frame.length);
  frame.set(bytes, BLOSC_HEADER_BYTES);
  return frame;
}

function bloscHeader(view, flags, typesize, size, block, total) {
  view.setUint8(0, 2);
  view.setUint8(1, 1);
  view.setUint8(2, flags);
  view.setUint8(3, typesize);
  view.setUint32(4, size, true);
  view.setUint32(8, block, true);
  view.setUint32(12, total, true);
}

/**
 * One chunk encoded through its filters and compressor, as numcodecs names
 * them (what a store format makes of an array's codecs, `STORE_FORMATS`):
 * `values` are its values' bytes (host order) or, for `|O`, its strings.
 * The compressor is `zlib` or `gzip` at a level, or `blosc` (zlib streams,
 * byte shuffle, automatic block size; `bloscFrame`).
 *
 * @param {Uint8Array|Array<string|null>} values
 * @param {{filters: Array<Object>|null, compressor: Object|null}} codecs
 * @returns {Uint8Array}
 */
export function encodeChunk(values, { filters, compressor }) {
  let bytes = values;
  for (const filter of filters ?? []) {
    if (filter.id === 'vlen-utf8') bytes = vlenUtf8Chunk(bytes);
    else if (filter.id === 'shuffle') bytes = byteShuffle(bytes, filter.elementsize);
    else throw new ContractError('zarr-write-filter', `The Zarr filter '${filter.id}' is not one this writer writes.`);
  }
  if (compressor === null) return bytes;
  switch (compressor.id) {
    case 'zlib':
      return zlibSync(bytes, { level: compressor.level });
    case 'gzip': {
      // fflate's own header names Unix (3) and a level's extra flags; with no
      // name or time it is ten bytes, replaced by the one every writer writes.
      const member = gzipSync(bytes, { level: compressor.level, mtime: 0 });
      member.set(GZIP_HEADER);
      return member;
    }
    case 'blosc':
      if (compressor.cname !== 'zlib' || compressor.shuffle !== 1 || compressor.blocksize !== 0) {
        throw new ContractError('zarr-write-blosc-frames', 'This writer writes Blosc frames of zlib streams, byte-shuffled, in blocks of the automatic size.');
      }
      return bloscFrame(bytes, compressor.typesize, compressor.clevel);
    default:
      throw new ContractError('zarr-write-compressor', `The Zarr compressor '${compressor.id}' is not one this writer writes.`);
  }
}

// ---------------------------------------------------------------------------
// The formats.

/** The key of `name` under the node at `path` (`''` the root). */
function keyOf(path, name) {
  return path === '' ? name : `${path}/${name}`;
}

/** The node path of a document's key (`obs/a/.zarray` → `obs/a`). */
function nodeOf(key) {
  const slash = key.lastIndexOf('/');
  return slash < 0 ? '' : key.slice(0, slash);
}

/**
 * Keys in path order (by UTF-16 code unit): a node's documents together, a
 * group's members after it, as zarr-python groups the keys of consolidated
 * metadata (a key out of order splits its parent's run and the store does
 * not open).
 *
 * @param {string} a
 * @param {string} b
 */
function pathOrder(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Keys with every node's documents after those of the nodes inside it
 * (deepest first), and of one node's documents its attributes before the
 * one that declares it (`.zgroup` or `.zarray`, `zarr.json`): a folder that
 * is listed then never shows a node before what it holds.
 *
 * @param {string} a
 * @param {string} b
 */
function innermostFirst(a, b) {
  const depth = key => (key.match(/\//g)?.length ?? 0);
  return depth(b) - depth(a) || pathOrder(nodeOf(a), nodeOf(b)) || declares(a) - declares(b) || pathOrder(a, b);
}

/** Whether a key is the document that declares its node (1) or another of its documents (0). */
function declares(key) {
  return /(^|\/)(\.zgroup|\.zarray|zarr\.json)$/.test(key) ? 1 : 0;
}

/**
 * @typedef {Object} ZarrStoreFormat
 * @property {2|3} version
 * @property {(path: string, attrs: Object) => Array<[string, Object]>} group - A group's documents by key
 * @property {(path: string, array: Object) => {documents: Array<[string, Object]>, codecs: {filters: Array<Object>|null, compressor: Object|null}}} array
 *   An array's documents by key, and how its chunks are encoded (`encodeChunk`)
 * @property {(path: string) => string[]} declaring - The keys that declare a node at `path`
 * @property {(coords: number[]) => string} chunkKey - A chunk's key under its array
 * @property {(documents: Map<string, Object>) => [string, Object]} consolidated
 *   The consolidated metadata of documents (every node's, by key, in path order): its key and value
 */

/** Zarr v2: `format-v2.js`. */
const ZARR_V2 = Object.freeze({
  version: 2,
  group: (path, attrs) => [[keyOf(path, '.zgroup'), { zarr_format: 2 }], [keyOf(path, '.zattrs'), attrs]],
  array(path, { shape, chunks, dtype, fill, order, filters, compressor, attrs }) {
    return {
      documents: [[keyOf(path, '.zarray'), v2ArrayDocument({ shape, chunks, dtype, fill, order, filters, compressor })], [keyOf(path, '.zattrs'), attrs]],
      codecs: { filters, compressor },
    };
  },
  declaring: path => [keyOf(path, '.zgroup'), keyOf(path, '.zarray')],
  chunkKey: coords => (coords.length === 0 ? '0' : coords.join('.')),
  consolidated: documents => ['.zmetadata', { metadata: Object.fromEntries(documents), zarr_consolidated_format: 1 }],
});

/** Zarr v3: `format-v3.js`; the layout's codecs written with v3's (`v3Codecs`). */
const ZARR_V3 = Object.freeze({
  version: 3,
  group: (path, attrs) => [[keyOf(path, 'zarr.json'), v3GroupDocument(attrs)]],
  array(path, { shape, chunks, dtype, fill, filters, compressor, attrs }) {
    if (compressor !== null && compressor.id !== 'zlib') throw new ContractError('zarr-write-declared-compressor', `${path}: arrays are declared with zlib, not '${compressor.id}'.`);
    const shuffle = (filters ?? []).some(filter => filter.id === 'shuffle');
    const codecs = v3Codecs(dtype, { shuffle, level: compressor?.level ?? null });
    return { documents: [[keyOf(path, 'zarr.json'), v3ArrayDocument({ shape, chunks, dtype, fill, codecs, attrs })]], codecs: v3Encoding(codecs) };
  },
  declaring: path => [keyOf(path, 'zarr.json')],
  chunkKey: v3ChunkKey,
  consolidated(documents) {
    // By node path: a group's key (`obs`) sorts before its members' (`obs/a`), as its document's (`obs/zarr.json`) need not.
    const nodes = [...documents.keys()].filter(key => key !== 'zarr.json').map(key => [nodeOf(key), documents.get(key)]);
    nodes.sort(([a], [b]) => pathOrder(a, b));
    const entries = Object.fromEntries(nodes.map(([node, document]) => [node, v3ConsolidatedEntry(document)]));
    return ['zarr.json', v3ConsolidatedRoot(documents.get('zarr.json')?.attributes ?? {}, entries)];
  },
});

/** How the chunks of an array with a v3 codec list are encoded (`encodeChunk`). */
function v3Encoding(codecs) {
  const filters = codecs[0].name === 'vlen-utf8' ? [VLEN_UTF8] : null;
  const compressor = codecs[1];
  if (compressor === undefined) return { filters, compressor: null };
  if (compressor.name === 'gzip') return { filters, compressor: { id: 'gzip', level: compressor.configuration.level } };
  const { typesize, clevel } = compressor.configuration;
  return { filters, compressor: { id: 'blosc', cname: 'zlib', clevel, shuffle: 1, typesize, blocksize: 0 } };
}

/** The formats a store is written in, by version. */
export const STORE_FORMATS = Object.freeze({ 2: ZARR_V2, 3: ZARR_V3 });

// ---------------------------------------------------------------------------
// Streaming a store.

/**
 * @typedef {Object} ZarrKeySink
 * @property {(key: string, bytes: Uint8Array) => Promise<void>} put
 *   One stored key (a chunk or a metadata document), its bytes the sink's.
 */

/**
 * The writer of one array: chunks by their coordinates, and the rows of an
 * array chunked along its first dimension only, as they come.
 */
export class ZarrArrayWriter {
  /** Made by `ZarrStoreWriter.array()`, not by callers. */
  constructor(store, path, { shape, chunks, dtype, codecs }) {
    this.store = store;
    this.path = path;
    this.shape = shape;
    this.chunks = chunks;
    this.dtype = dtype;
    this.codecs = codecs;
    this.itemSize = itemSizeOf(dtype);
    /** Values of one chunk (`chunks` multiplied). */
    this.chunkLength = chunks.reduce((product, extent) => product * extent, 1);
    /** Rows appended so far (`appendRows`). */
    this.rowsWritten = 0;
    /** Whether rows were appended (`appendRows`), so `end()` checks they all were. */
    this.appending = false;
    /** The chunk being filled by `appendRows`: values or strings, and how many are in. */
    this.pending = null;
    this.pendingLength = 0;
    /** Values per row of the array (every dimension after the first). */
    this.rowLength = shape.slice(1).reduce((product, extent) => product * extent, 1);
  }

  /**
   * Write the chunk at `coords`: its values' bytes (host order) or its
   * strings, exactly one chunk's worth (`chunkLength`; an edge chunk padded
   * with the fill value by the caller, or through `appendRows`).
   *
   * @param {number[]} coords
   * @param {Uint8Array|Array<string|null>} values
   */
  async writeChunk(coords, values) {
    const length = this.itemSize === null ? values.length : values.byteLength / this.itemSize;
    if (length !== this.chunkLength) {
      throw Object.assign(new RangeError(`${this.path}: a chunk holds ${formatCountOf(this.chunkLength, 'value')}, not ${length}.`), { code: 'zarr-write-chunk-length' });
    }
    await this.store.putChunk(this.path, this.store.format.chunkKey(coords), values, this.codecs);
  }

  /**
   * Append rows of an array chunked along its first dimension only (every
   * other dimension whole): `values` hold whole rows, in order, as a typed
   * array (host order) or, for text, an `Array`. Full chunks are written as
   * they fill; `end()` writes the last.
   *
   * @param {ArrayBufferView|Array<string|null>} values
   */
  async appendRows(values) {
    const rowsPerChunk = this.chunks[0];
    if (this.chunks.slice(1).some((extent, axis) => extent !== this.shape[axis + 1])) {
      throw new ContractError('zarr-write-rows-chunking', `${this.path}: rows are appended only to an array chunked along its first dimension.`);
    }
    const strings = this.itemSize === null;
    // Values are counted in the array's elements: a typed array of its dtype,
    // or raw element bytes (a compound array's records).
    const items = strings ? values : new Uint8Array(values.buffer, values.byteOffset, values.byteLength);
    const size = strings ? 1 : this.itemSize;
    const count = items.length / size;
    if (!Number.isInteger(count) || count % this.rowLength !== 0) throw Object.assign(new RangeError(`${this.path}: rows are appended whole.`), { code: 'zarr-write-whole-rows' });
    this.appending = true;
    let at = 0;
    while (at < count) {
      const chunkIndex = Math.floor(this.rowsWritten / rowsPerChunk);
      // A whole chunk straight from the values, when one starts here and they hold it.
      if (this.pendingLength === 0 && count - at >= this.chunkLength) {
        const part = strings ? items.slice(at, at + this.chunkLength) : items.subarray(at * size, (at + this.chunkLength) * size);
        await this.writeChunk(this.rowCoords(chunkIndex), part);
        at += this.chunkLength;
        this.rowsWritten += rowsPerChunk;
        continue;
      }
      this.pending ??= strings ? new Array(this.chunkLength).fill('') : new Uint8Array(this.chunkLength * size);
      const take = Math.min(this.chunkLength - this.pendingLength, count - at);
      if (strings) {
        for (let i = 0; i < take; i++) this.pending[this.pendingLength + i] = items[at + i];
      } else {
        this.pending.set(items.subarray(at * size, (at + take) * size), this.pendingLength * size);
      }
      this.pendingLength += take;
      at += take;
      this.rowsWritten += take / this.rowLength;
      if (this.pendingLength === this.chunkLength) await this.flushPending(chunkIndex);
    }
  }

  /**
   * Write the chunks of a two-dimensional array that hold the block of rows
   * of chunk band `band` and columns `[firstColumn, firstColumn + width)`:
   * `values` is that block in C order (the band's rows, at the array's
   * edge fewer), `firstColumn` a chunk's first column, `width` whole chunks
   * of columns or reaching the array's last column. Each chunk is padded
   * with the fill value past the array's edge.
   *
   * @param {number} band
   * @param {number} firstColumn
   * @param {ArrayBufferView} values
   * @param {number} width
   */
  async writeColumnBlock(band, firstColumn, values, width) {
    const [chunkRows, chunkColumns] = this.chunks;
    if (this.shape.length !== 2 || firstColumn % chunkColumns !== 0) {
      throw Object.assign(new RangeError(`${this.path}: a block starts at a chunk of a two-dimensional array.`), { code: 'zarr-write-block-start' });
    }
    const rows = Math.min(chunkRows, this.shape[0] - band * chunkRows);
    if (values.length !== rows * width) throw Object.assign(new RangeError(`${this.path}: the block holds ${formatCountOf(values.length, 'value')}, not ${rows} × ${width}.`), { code: 'zarr-write-block-length' });
    const size = this.itemSize;
    const source = byteView(values, 0, values.length);
    for (let column = 0; column < width; column += chunkColumns) {
      const take = Math.min(chunkColumns, width - column);
      const chunk = new Uint8Array(this.chunkLength * size);
      for (let row = 0; row < rows; row++) {
        const from = (row * width + column) * size;
        chunk.set(source.subarray(from, from + take * size), row * chunkColumns * size);
      }
      await this.writeChunk([band, (firstColumn + column) / chunkColumns], chunk);
    }
  }

  /** The coordinates of row chunk `index` (every later coordinate 0). */
  rowCoords(index) {
    return [index, ...this.shape.slice(1).map(() => 0)];
  }

  /** @private */
  async flushPending(index) {
    const chunk = this.pending;
    this.pending = null;
    this.pendingLength = 0;
    await this.writeChunk(this.rowCoords(index), chunk);
  }

  /**
   * The last chunk of rows (its rest the fill value: zero bytes, or `''`),
   * and a check that every row was appended.
   */
  async end() {
    if (this.pendingLength > 0) {
      // The rest of the chunk is the fill: zeros (0, false), or empty strings.
      await this.flushPending(Math.floor((this.rowsWritten - 1) / this.chunks[0]));
    }
    if (this.appending && this.rowsWritten !== this.shape[0]) {
      throw Object.assign(new RangeError(`${this.path}: ${formatCountOf(this.rowsWritten, 'row')} of ${this.shape[0]} were written.`), { code: 'zarr-write-rows-missing' });
    }
  }
}

/** `count` values of `values` from `start`, as bytes (a view, never a copy). */
function byteView(values, start, count) {
  const size = values.BYTES_PER_ELEMENT;
  return new Uint8Array(values.buffer, values.byteOffset + start * size, count * size);
}

/**
 * A Zarr store written through a key sink: chunks as they come, the
 * metadata at the end, the consolidated metadata last.
 */
export class ZarrStoreWriter {
  /**
   * @param {ZarrKeySink} sink
   * @param {{format: 2|3, consolidated?: boolean, documentOrder?: 'path'|'innermost-first', indent?: number,
   *   encode?: (values: Uint8Array|Array<string|null>, codecs: Object) => (Uint8Array|Promise<Uint8Array>),
   *   inFlight?: number}} options
   *   `format`: the Zarr format written (`STORE_FORMATS`). `consolidated`:
   *   whether `finish()` writes the consolidated metadata (a store written
   *   into a folder that has none adds none). `documentOrder`: the order
   *   `finish()` writes the documents in: by path, or every node's after
   *   those of the nodes inside it (a folder that is listed). `indent`: the
   *   JSON indent of the metadata documents. `encode`: how a chunk is
   *   encoded (`encodeChunk` here, or on other threads: the values are the
   *   encoder's from then on). `inFlight`: chunks encoded at once; each is
   *   put in the order it was written, so the store's bytes are the same
   *   whatever the number.
   */
  constructor(sink, { format, consolidated = true, documentOrder = 'path', indent = 2, encode = encodeChunk, inFlight = 1 }) {
    if (sink === null || typeof sink !== 'object' || typeof sink.put !== 'function') {
      throw new ContractError('zarr-write-sink', 'A Zarr store writer writes through a sink with put(key, bytes).');
    }
    if (!Object.hasOwn(STORE_FORMATS, format)) throw new ContractError('zarr-write-format', `Zarr format ${format} is not one this writer writes (2 or 3).`);
    if (documentOrder !== 'path' && documentOrder !== 'innermost-first') throw new ContractError('zarr-write-document-order', `'${documentOrder}' is not a document order (path, innermost-first).`);
    this.sink = sink;
    /** @type {ZarrStoreFormat} */
    this.format = STORE_FORMATS[format];
    this.consolidated = consolidated;
    this.documentOrder = documentOrder;
    this.indent = indent;
    this.encode = encode;
    this.inFlight = Math.max(1, inFlight);
    /** Chunks being encoded, in the order they were written: `{key, encoded}`. */
    this.encoding = [];
    /** Metadata documents by key. */
    this.metadata = new Map();
    this.finished = false;
    /** Chunks written. */
    this.chunks = 0;
    /** The chunks each array still lacks, by its path. */
    this.unwritten = new Map();
  }

  _documents(entries) {
    if (this.finished) throw Object.assign(new Error('The Zarr store is finished.'), { code: 'zarr-write-finished' });
    for (const [key, value] of entries) this.metadata.set(key, value);
  }

  /** Whether a group or an array is declared at `path`. */
  has(path) {
    return this.format.declaring(path).some(key => this.metadata.has(key));
  }

  /**
   * A group, with its attributes.
   *
   * @param {string} path - `''` for the root
   * @param {Object} [attrs]
   */
  group(path, attrs = {}) {
    this._documents(this.format.group(path, attrs));
  }

  /**
   * Declare an array and return its writer (`ZarrArrayWriter`), which writes
   * every chunk of it: its attributes say so (`every-chunk.js`). An array
   * with no value has chunks of 1 along every empty dimension.
   *
   * @param {string} path
   * @param {{shape: number[], chunks: number[], dtype: string, attrs?: Object, fill?: unknown,
   *          order?: 'C', filters?: Array<Object>|null, compressor?: Object|null}} array
   *   `filters` and `compressor` as numcodecs describes them (`v2Codecs`)
   * @returns {ZarrArrayWriter}
   */
  array(path, { shape, chunks, dtype, attrs = {}, fill = defaultFillOf(dtype), order = 'C', filters = null, compressor = null }) {
    if (shape.length !== chunks.length || chunks.some(extent => !Number.isSafeInteger(extent) || extent < 1)) {
      throw Object.assign(new RangeError(`${path}: chunks [${chunks}] do not fit shape [${shape}].`), { code: 'zarr-write-chunks-fit' });
    }
    if (order !== 'C') throw new ContractError('zarr-write-c-order', `${path}: this writer writes arrays in C order.`);
    const { documents, codecs } = this.format.array(path, { shape, chunks, dtype, fill, order, filters, compressor, attrs: { ...attrs, [EVERY_CHUNK_STORED]: true } });
    this._documents(documents);
    this.unwritten.set(path, chunkCountOf(shape, chunks));
    return new ZarrArrayWriter(this, path, { shape, chunks, dtype, codecs });
  }

  /**
   * Encode a chunk and put it in its turn: no more than `inFlight` are
   * being encoded at once. Called by the array writers of this store.
   */
  async putChunk(path, key, values, codecs) {
    if (this.finished) throw Object.assign(new Error('The Zarr store is finished.'), { code: 'zarr-write-finished' });
    this.chunks++;
    this.unwritten.set(path, this.unwritten.get(path) - 1);
    const encoded = Promise.resolve().then(() => this.encode(values, codecs));
    // A failure is met when its turn comes (`putOldest`), never unhandled before.
    encoded.catch(() => {});
    this.encoding.push({ key: keyOf(path, key), encoded });
    while (this.encoding.length >= this.inFlight) await this.putOldest();
  }

  /** @private */
  async putOldest() {
    const { key, encoded } = this.encoding.shift();
    await this.sink.put(key, await encoded);
  }

  /**
   * Every chunk still being encoded, then every metadata document (in the
   * store's `documentOrder`), then, when `consolidated`, the consolidated
   * metadata (in Zarr v3 the root's `zarr.json`, which holds it).
   *
   * @returns {Promise<{documents: Object<string, Object>, consolidated: Object|null}>}
   *   Every node's documents by key in path order (Zarr v3's root without
   *   the consolidated metadata it is written with), and the consolidated
   *   metadata's value (null when not written)
   */
  async finish() {
    if (this.finished) throw Object.assign(new Error('The Zarr store is finished already.'), { code: 'zarr-write-finished' });
    while (this.encoding.length > 0) await this.putOldest();
    for (const [path, count] of this.unwritten) {
      if (count !== 0) throw new ContractError('zarr-write-every-chunk', `${path}: every chunk is written once, and ${formatCountOf(Math.abs(count), 'chunk')} ${count > 0 ? 'never was' : 'too many were'}.`);
    }
    this.finished = true;
    const inPath = [...this.metadata.keys()].sort(pathOrder);
    const documents = new Map(inPath.map(key => [key, this.metadata.get(key)]));
    const [consolidatedKey, consolidated] = this.consolidated ? this.format.consolidated(documents) : [null, null];
    const order = this.documentOrder === 'path' ? inPath : [...inPath].sort(innermostFirst);
    for (const key of order) {
      // The consolidated document takes the place of the one it replaces (Zarr v3's root `zarr.json`).
      if (key !== consolidatedKey) await this.sink.put(key, jsonBytes(documents.get(key), this.indent));
    }
    if (consolidated !== null) await this.sink.put(consolidatedKey, jsonBytes(consolidated, this.indent));
    return { documents: Object.fromEntries(documents), consolidated };
  }
}

/**
 * The key sink of a store at the top of a ZIP archive (`zip/writer.js`):
 * each key one stored entry, as a `.zarr.zip` holds its store.
 *
 * @param {import('../zip/writer.js').ZipWriter} zip
 * @returns {ZarrKeySink}
 */
export function zarrZipSink(zip) {
  return { put: (key, bytes) => zip.add(key, bytes) };
}
