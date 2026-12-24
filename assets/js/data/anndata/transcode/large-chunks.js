/**
 * The arrays of an HDF5 file that no part can be read of, read once into
 * this browser: a file is read in parts a chunk at a time, and a compressed
 * chunk is decoded whole. R's HDF5 writers (rhdf5: DropletUtils'
 * `write10xCounts`, HDF5Array) store an array as one chunk however long it
 * is, up to HDF5's 4 GB, so every read of a gene would decode the matrix
 * again, and one of some hundred million values decodes to more than an
 * engine holds in one array.
 *
 * Such an array is read as one stream instead, by the one path of what is
 * read once (`session.js`): its bytes in the file in order, decompressed on
 * a thread of their own (`formats/rds/stream.js` `inflated`), into the
 * transcode space, where the array is stored uncompressed in the store
 * writer's chunks. The store kept is of those arrays alone, under their
 * paths in the file; the file is presented with them in their place
 * (`../open.js`, `views/view-nodes.js` `groupWithArrays`), so its layout
 * view, its gene index and every reader see the same file with arrays that
 * can be read in parts, and every other part of it is read where it lies.
 *
 * - **When:** the reader keeps decoded chunks between reads within a budget
 *   (`formats/io/decoded-budget.js`). A read of a sparse matrix takes a chunk
 *   of its values and one of its indices, so where the two together are more
 *   than the budget, every read decodes them anew.
 * - **Which arrays:** then every array of numbers whose chunks are larger
 *   than the store writer's own: what is kept of a file does not hang on
 *   the budget of the visit that kept it.
 * - **Memory:** the pieces in flight and a block of each byte lane of a
 *   shuffled chunk, whatever the array's size.
 * - **Room:** the arrays uncompressed; while a shuffled chunk is read, also
 *   the parts of its lanes that hold something but zeros. HDF5's shuffle
 *   stores the first byte of every number of a chunk, then the second of
 *   every one, so the last byte of the first number arrives with the last
 *   lane: the lanes are written as they arrive and read back side by side.
 *
 * @module data/anndata/transcode/large-chunks
 */

import { isArrayNode, isGroup } from '../../../formats/store.js';
import { inflated, inflateReason, readInOrder } from '../../../formats/rds/stream.js';
import { byteUnshuffleInto } from '../../../formats/io/shuffle.js';
import { zarrV2NumberType } from '../../../formats/zarr/format-v2.js';
import { Hdf5FormatError, Hdf5UnsupportedError } from '../../../formats/hdf5/errors.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { throwIfAborted } from '../../../utils/abort.js';
import { AnnDataStoreWriter, CHUNK_BYTES } from './zarr-writer.js';
import { keptAbout } from './kept-format.js';
import { transcodeOnce } from './session.js';

/** Numbers of a shuffled chunk put together at a time (a scheduling choice: 4 MB of eight-byte ones). */
const LANE_BLOCK = 1 << 19;

const product = extents => extents.reduce((a, b) => a * b, 1);

/** The bytes one chunk of an array of numbers decodes to; 0 for any array a part of which costs its own bytes, or of other values. */
function decodedChunkBytes(node) {
  const { chunks, dtype } = node;
  if (chunks === null || node.partialChunks || dtype.arrayShape !== undefined || !['int', 'uint', 'float'].includes(dtype.kind)) return 0;
  return product(chunks) * dtype.bytes;
}

/** Every array of `group` that is known (`Group.loaded`), by its path below it. */
function* knownArrays(group, at = '') {
  if (!group.loaded) return;
  for (const name of group.keys()) {
    let node;
    try {
      node = group.get(name);
    } catch (error) {
      // A link to another file: read by nobody here, and said by whoever asks for it.
      if (error instanceof Hdf5UnsupportedError) continue;
      throw error;
    }
    if (isGroup(node)) yield* knownArrays(node, `${at}${name}/`);
    else if (isArrayNode(node)) yield [`${at}${name}`, node];
  }
}

/**
 * The arrays of an open HDF5 file to be read once, by path: none unless the
 * chunks of one, or of two of one group (a matrix's values and indices),
 * decode to more than `keptBytes`.
 *
 * @param {Object} root - What of it is loaded is looked at
 * @param {number} keptBytes - What the reader keeps of decoded chunks between reads (0: it reads no values)
 * @returns {Map<string, Object>}
 */
export function arraysReadOnce(root, keptBytes) {
  const large = new Map();
  /** The two largest chunks of each group. */
  const largest = new Map();
  if (keptBytes > 0) {
    for (const [path, node] of knownArrays(root)) {
      const bytes = decodedChunkBytes(node);
      if (bytes <= CHUNK_BYTES) continue;
      const group = path.slice(0, path.lastIndexOf('/') + 1);
      large.set(path, node);
      const [first = 0, second = 0] = largest.get(group) ?? [];
      largest.set(group, [Math.max(first, bytes), Math.max(second, Math.min(first, bytes))]);
    }
  }
  return [...largest.values()].some(([first, second]) => first + second > keptBytes) ? large : new Map();
}

/** An array's attributes as a Zarr document holds them (JSON: a 64-bit integer as a number). */
const jsonAttributes = attrs => JSON.parse(JSON.stringify(attrs, (_, value) => (typeof value === 'bigint' ? Number(value) : value)));

/** How a chunk was compressed, when it can be read as a stream: `shuffled` and `deflated`; null otherwise. */
function streamOf(filters, itemBytes) {
  const names = filters.map(filter => filter.name);
  const shuffled = names[0] === 'shuffle';
  if (shuffled && (filters[0].clientData[0] ?? 1) !== itemBytes) return null;
  const rest = shuffled ? names.slice(1) : names;
  if (rest.length > 1 || (rest.length === 1 && rest[0] !== 'deflate')) return null;
  return { shuffled: shuffled && itemBytes > 1, deflated: rest.length === 1 };
}

/** Whether every byte is zero. */
function isZero(bytes) {
  const words = new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.length >>> 2);
  for (let i = 0; i < words.length; i++) if (words[i] !== 0) return false;
  for (let i = words.length * 4; i < bytes.length; i++) if (bytes[i] !== 0) return false;
  return true;
}

/**
 * The lanes of a shuffled chunk as they arrive, put together again: `count`
 * numbers of `width` bytes, of which the first `kept` are the array's
 * (an array's last chunk is stored whole).
 */
class Lanes {
  constructor(space, { count, kept, width }) {
    this.space = space;
    this.count = count;
    this.kept = kept;
    this.width = width;
    this.at = 0;
    this.block = allocateTypedArray(Uint8Array, Math.min(LANE_BLOCK, kept), 'A chunk being read');
    this.filled = 0;
    /** Where block `b` of lane `l` was written (`[l * blocks + b]`); -1: it holds zeros. */
    this.blocks = Math.ceil(kept / LANE_BLOCK);
    this.places = allocateTypedArray(Float64Array, width * this.blocks, 'A chunk being read').fill(-1);
    this.next = 0;
    this.written = 0;
    this.payload = null;
  }

  async push(piece) {
    for (let from = 0; from < piece.length;) {
      const inLane = this.at % this.count;
      if (inLane >= this.kept) {
        // Past the array's end: what fills the lane up.
        const passed = Math.min(piece.length - from, this.count - inLane);
        from += passed;
        this.at += passed;
        continue;
      }
      const take = Math.min(piece.length - from, this.block.length - this.filled, this.kept - inLane);
      this.block.set(piece.subarray(from, from + take), this.filled);
      this.filled += take;
      this.at += take;
      from += take;
      if (this.filled === this.block.length || inLane + take === this.kept) await this.flush();
    }
  }

  async flush() {
    const bytes = this.block.subarray(0, this.filled);
    if (!isZero(bytes)) {
      this.payload ??= await this.space.sink.open(null);
      await this.payload.write(bytes);
      this.places[this.next] = this.written;
      this.written += bytes.length;
    }
    this.next++;
    this.filled = 0;
  }

  /** The numbers, a block at a time, each written by `write` before the next is made. */
  async writeTo(write, signal) {
    const { width, blocks, kept } = this;
    const lanes = this.payload === null ? null : await this.payload.close();
    const shuffled = allocateTypedArray(Uint8Array, this.block.length * width, 'A chunk being read');
    const numbers = allocateTypedArray(Uint8Array, shuffled.length, 'A chunk being read');
    for (let b = 0; b < blocks; b++) {
      throwIfAborted(signal);
      const length = Math.min(LANE_BLOCK, kept - b * LANE_BLOCK);
      const block = shuffled.subarray(0, length * width);
      await Promise.all(Array.from({ length: width }, async (_, lane) => {
        const place = this.places[lane * blocks + b];
        const into = block.subarray(lane * length, (lane + 1) * length);
        if (place < 0) into.fill(0);
        else into.set(await this.space.read({ store: lanes.store, offset: lanes.offset + place, byteLength: length }));
      }));
      byteUnshuffleInto(block, numbers, 0, block.length, width);
      await write(numbers.subarray(0, block.length));
    }
    if (lanes !== null) await this.space.sink.release?.(lanes);
  }
}

/** One stored chunk read as a stream into `write`: the array's own `keptBytes` first bytes of the `chunkBytes` it decodes to. */
async function streamChunk(file, stored, how, { path, itemBytes, chunkBytes, keptBytes, space, write, signal, activity }) {
  const inOrder = readInOrder({ size: stored.length, read: (offset, length, options) => file.read(stored.offset + offset, length, options) }, { signal, activity });
  const pieces = how.deflated
    ? inflated(inOrder, {
      format: 'deflate',
      bytes: stored.length,
      signal,
      damaged: cause => new Hdf5FormatError('inflate-damaged', `A chunk of ${path} could not be decompressed${inflateReason(cause)}; the data is corrupt.`, { cause }),
    })
    : inOrder;
  const lanes = how.shuffled ? new Lanes(space, { count: chunkBytes / itemBytes, kept: keptBytes / itemBytes, width: itemBytes }) : null;
  const wrongSize = held => new Hdf5FormatError('hdf5-chunk-size', `A chunk of ${path} holds ${held} once decoded, not the ${chunkBytes} of a chunk.`);
  let at = 0;
  for await (const piece of pieces) {
    if (at + piece.length > chunkBytes) throw wrongSize(`more than ${formatCountOf(chunkBytes, 'byte')}`);
    if (lanes !== null) await lanes.push(piece);
    else if (at < keptBytes) await write(piece.subarray(0, keptBytes - at));
    at += piece.length;
  }
  if (at !== chunkBytes) throw wrongSize(formatCountOf(at, 'byte'));
  await lanes?.writeTo(write, signal);
}

/**
 * One array's numbers in the file's order and byte order, as one payload of
 * the space. A chunk no stream reads (another filter, one never written) is
 * read as any read of it is.
 */
async function writeNumbers(node, path, bands, { file, space, signal, activity }) {
  const itemBytes = node.dtype.bytes;
  const rowBytes = product(node.shape.slice(1)) * itemBytes;
  const payload = await space.sink.open(node.shape[0] * rowBytes);
  const write = bytes => payload.write(bytes);
  for (const { rows: [start, stop], chunkRows, stored } of bands) {
    const how = stored === null ? null : streamOf(stored.filters, itemBytes);
    if (how === null) {
      const { bytes } = await node.readBytes([[start, stop]], { signal, activity });
      await write(bytes);
    } else {
      await streamChunk(file, stored, how, { path, itemBytes, chunkBytes: chunkRows * rowBytes, keptBytes: (stop - start) * rowBytes, space, write, signal, activity });
    }
  }
  return payload.close();
}

/**
 * The arrays of an open HDF5 file no part can be read of (`arraysReadOnce`),
 * read once and kept in this browser: a Zarr store of them under their paths
 * in the file, or null when it has none.
 *
 * @param {Object} root - The file's root (`openHdf5`)
 * @param {{file: Object, identity: Object|null, keptBytes: number, context: Object}} options - `file`: the file,
 *   `identity`: what it is; `keptBytes`: as `arraysReadOnce` takes it; `context`: `openDatasetStore`'s transcoder
 *   context, whose `byteReaderOf` gives a reader that keeps nothing of what it reads (the arrays are what is kept)
 * @returns {Promise<{store: Object, paths: string[], conversion: import('./session.js').Conversion}|null>}
 */
export async function keepLargeChunks(root, { file, identity, keptBytes, context }) {
  const { signal = null } = context;
  const found = new Map();
  for (const [path, node] of arraysReadOnce(root, keptBytes)) {
    const bands = await node.chunkBands({ signal, activity: context.activity ?? null });
    if (bands !== null) found.set(path, { node, bands });
  }
  if (found.size === 0) return null;
  const paths = [...found.keys()];
  const fileName = file.name ?? 'This file';
  let bytes = 0;
  let unpacked = 0;
  for (const { node, bands } of found.values()) {
    for (const { stored } of bands) bytes += stored?.length ?? 0;
    unpacked += product(node.shape) * node.dtype.bytes;
  }
  // The pass is an activity of its own when the caller can make one, as an R file's is.
  const own = context.createActivity?.({ kind: 'transcode', label: `the matrix of ${fileName}` }) ?? null;
  const activity = own ?? context.activity ?? null;
  activity?.expect?.(bytes);
  try {
    const { store, conversion } = await transcodeOnce({
      identity,
      fileName,
      about: keptAbout({ name: fileName, url: file.url ?? null, ...context.said }),
      bytes,
      readsWhole: async () => false,
      arrays: { paths, bytes: unpacked },
      link: null,
      context,
      build: async space => {
        const reader = context.byteReaderOf(file);
        const writer = new AnnDataStoreWriter(space);
        writer.group('');
        const groups = new Set();
        for (const [path, { node, bands }] of found) {
          for (let cut = path.indexOf('/'); cut >= 0; cut = path.indexOf('/', cut + 1)) {
            const group = path.slice(0, cut);
            if (!groups.has(group)) writer.group(group);
            groups.add(group);
          }
          const region = await writeNumbers(node, path, bands, { file: reader, space, signal, activity });
          await writer.array(path, { region, dtype: zarrV2NumberType(node.dtype), shape: [...node.shape], attrs: jsonAttributes(node.attrs) });
        }
        return [{ name: '', label: fileName, kind: 'arrays', version: null, notes: [], written: writer.finish() }];
      },
    });
    own?.finish();
    return { store, paths, conversion };
  } catch (error) {
    own?.finish(error);
    throw error;
  }
}
