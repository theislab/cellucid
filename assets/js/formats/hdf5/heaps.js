/**
 * Local and global heaps.
 *
 * - A local heap ("HEAP") holds the link names of an older-format group.
 * - The global heap is a set of collections ("GCOL") holding variable-length
 *   data: every variable-length string or sequence element is a pointer
 *   (collection address, object index) into one. Reading a column of strings
 *   means fetching every collection its elements point to; they are fetched
 *   together, each once, and kept parsed in the file's cache.
 *
 * @module formats/hdf5/heaps
 */

import { formatError } from './errors.js';
import { formatCountOf } from '../../utils/format-units.js';
import { allocateTypedArray } from '../../utils/large-arrays.js';

/** The library's default collection size, for callers that cannot count. */
const DEFAULT_COLLECTION_BYTES = 4096;

/** An object past the bytes read of a collection: load it whole and decode again. */
export class IncompleteCollectionError extends Error {
  constructor(address) {
    super(`Global heap collection ${address} was read in part.`);
    this.name = 'IncompleteCollectionError';
    this.address = address;
  }
}

/**
 * Read a local heap's data segment.
 *
 * @returns {Promise<{data: Uint8Array, address: number}>}
 */
export async function readLocalHeap(file, address, signal) {
  const what = 'Local heap';
  const headerSize = 8 + 2 * file.lengthSize + file.offsetSize;
  const bytes = await file.meta(address, headerSize, what, signal);
  const cursor = file.cursor(bytes, address, what);
  cursor.signature('HEAP');
  const version = cursor.u8();
  if (version !== 0) throw cursor.error('hdf5-version-unknown', `local heap version ${version} is unknown`);
  cursor.skip(3);
  const dataSize = cursor.length();
  cursor.length(); // free list head
  const dataAddress = cursor.address();
  const data = await file.meta(dataAddress, dataSize, 'Local heap data segment', signal);
  return { data, address: dataAddress };
}

/** The NUL-terminated string at `offset` of a local heap's data. */
export function localHeapString(heap, offset, file, decode) {
  const data = heap.data;
  if (!Number.isSafeInteger(offset) || offset < 0 || offset >= data.length) {
    throw formatError('hdf5-local-heap-name-offset', 'Local heap', file.absolute(heap.address), `name offset ${offset} is outside its ${data.length}-byte data segment`);
  }
  let end = offset;
  while (end < data.length && data[end] !== 0) end++;
  return decode(data.subarray(offset, end));
}

/**
 * A parsed global heap collection.
 *
 * @typedef {Object} Collection
 * @property {Uint8Array} bytes - The whole collection (an owned copy)
 * @property {Int32Array} starts - Object index -> data offset in `bytes` (-1: absent)
 * @property {Int32Array} sizes - Object index -> data size
 */

/**
 * Parse a collection's bytes (an owned copy) read from `address`. When the
 * bytes are only the start of the collection (`complete` false), the objects
 * they hold are indexed and the rest are missing.
 */
function parseCollection(file, bytes, address, complete) {
  const what = 'Global heap collection';
  const cursor = file.cursor(bytes, address, what);
  cursor.signature('GCOL');
  const version = cursor.u8();
  if (version !== 1) throw cursor.error('hdf5-version-unknown', `global heap collection version ${version} is unknown`);
  cursor.skip(3);
  cursor.length();
  const found = [];
  let maxIndex = 0;
  const objectHeader = 8 + file.lengthSize;
  while (cursor.position + objectHeader <= bytes.length) {
    const index = cursor.u16();
    cursor.skip(6);
    const size = cursor.length();
    if (index === 0) break; // free space: the rest of the collection
    const start = cursor.position;
    if (start + size > bytes.length) {
      if (!complete) break;
      throw cursor.error('hdf5-global-heap-object-size', `object ${index} of ${formatCountOf(size, 'byte')} runs past the end of the ${bytes.length}-byte collection`);
    }
    found.push(index, start, size);
    if (index > maxIndex) maxIndex = index;
    cursor.position = start + Math.ceil(size / 8) * 8;
    if (cursor.position > bytes.length) break;
  }
  // Object indexes are 16-bit: plain arrays indexed by them.
  const starts = new Int32Array(maxIndex + 1).fill(-1);
  const sizes = new Int32Array(maxIndex + 1);
  for (let i = 0; i < found.length; i += 3) {
    starts[found[i]] = found[i + 1];
    sizes[found[i]] = found[i + 2];
  }
  return { bytes, starts, sizes, complete };
}

/** The size declared in a collection header, checked. */
function collectionSize(file, bytes, address) {
  const cursor = file.cursor(bytes, address, 'Global heap collection');
  cursor.signature('GCOL');
  cursor.skip(4);
  const size = cursor.length();
  if (size < 8 + file.lengthSize) throw cursor.error('hdf5-global-heap-collection-size', `collection size ${size} is smaller than its header`);
  return size;
}

/**
 * Start loading the collections in `needs` (collection address -> bytes of
 * it the caller's elements need, or an iterable of addresses), each once,
 * parsed: each address's load, settling as its own bytes arrive.
 *
 * Each collection is read once, from its address for the bytes its
 * referenced objects take (the caller counts them from the elements'
 * lengths): one request per collection, and neighboring collections merge
 * into one in the byte reader. When that is only the start of a collection
 * (the elements read are some of many), the objects it holds are indexed;
 * decoding an object past them raises `IncompleteCollectionError`, and the
 * caller loads those collections again with `complete: true`, handing the
 * ones it read in part as `held`: only their remaining bytes are fetched.
 *
 * `cache: true` (attributes) reads through the metadata block cache and
 * keeps the parsed collections in the file's cache. Any other load whose
 * collections need less than one of its blocks (`ByteReader.blockBytes`)
 * reads through the block cache too: a read that short costs the same round
 * trip as the block, and the collections beside it (the next categories, the
 * next colors, the rest of a collection a later read needs) come with it
 * instead of a dependent round trip each. A load of more (a string column's
 * collections) is read exactly, its reads merged by the byte reader. Either
 * way an element's collections are the caller's alone: they go once the
 * caller has decoded its elements from them (a column's heap is as large as
 * the column, and a share of its rows needs only their objects).
 *
 * @param {import('./context.js').FileContext} file
 * @param {Map<number, number>|Iterable<number>} needs
 * @param {{cache?: boolean, complete?: boolean, signal?: AbortSignal|null, held?: Map<number, Collection>|null}} [options]
 * @returns {Map<number, Promise<Collection>>}
 */
export function collectionLoads(file, needs, { cache = false, complete = false, signal = null, held = null } = {}) {
  const wanted = needs instanceof Map ? needs : new Map([...needs].map(address => [address, DEFAULT_COLLECTION_BYTES]));
  let wantedBytes = 0;
  for (const bytes of wanted.values()) wantedBytes += bytes;
  const throughBlocks = cache || wantedBytes < (file.reader.blockBytes ?? 0);
  const sorted = [...wanted.keys()].sort((a, b) => a - b);
  const loads = new Map();
  for (let i = 0; i < sorted.length; i++) {
    const address = sorted[i];
    const key = `gcol:${address}`;
    const cached = file.cache.get(key);
    if (cached !== undefined && (cached.complete || !complete)) {
      loads.set(address, Promise.resolve(cached));
      continue;
    }
    // Never past the next collection asked for: requests do not overlap. At
    // least a collection's smallest size is read (`DEFAULT_COLLECTION_BYTES`,
    // the HDF5 minimum, the size libhdf5 gives every collection of small
    // objects): a collection of that size comes whole with the bytes its
    // elements need, so an object lying past them costs no second round trip.
    // Not more: an object's attributes, a dataframe's columns and a string
    // array's collections are each read at once, and padding each read to a
    // round trip's worth of the link (bandwidth x latency) would fetch many
    // times the bytes the collections hold (measured:
    // 23_decisions_partial_reading.md). A larger collection whose
    // Bytes held already (a file's head) are read only as far as they go
    // when they hold what the elements need.
    const next = i + 1 < sorted.length ? sorted[i + 1] : Infinity;
    const need = Math.max(wanted.get(address), 8 + file.lengthSize);
    const heldEnd = (file.reader.cachedEnd?.(file.absolute(address)) ?? 0) - file.absolute(address);
    const length = Math.min(next - address, heldEnd >= need ? heldEnd : Math.max(need, DEFAULT_COLLECTION_BYTES));
    const memoKey = complete ? `${key}:complete` : key;
    // A collection read in part before: only its remaining bytes are fetched.
    const inPart = held?.get(address) ?? (cached !== undefined && !cached.complete ? cached : null);
    const partial = inPart !== null && !inPart.complete ? inPart : null;
    // One load however many reads ask, stopped once every one of them withdrew.
    const load = file.loading.run(memoKey, work => file.decoded(file.activity, anew => loadCollection(anew ?? file, address, length, throughBlocks, complete,
      work.signal, anew === null ? partial : null)), { signal });
    loads.set(address, cache
      ? load.then(collection => {
        file.cache.set(key, collection, collection.bytes.length + 64);
        return collection;
      })
      : load);
  }
  return loads;
}

/**
 * Load the collections in `needs` (`collectionLoads`), every one of them.
 *
 * @param {import('./context.js').FileContext} file
 * @param {Map<number, number>|Iterable<number>} needs
 * @param {{cache?: boolean, complete?: boolean, signal?: AbortSignal|null, held?: Map<number, Collection>|null}} [options]
 * @returns {Promise<Map<number, Collection>>}
 */
async function loadCollections(file, needs, options = {}) {
  const loads = collectionLoads(file, needs, options);
  const result = new Map();
  await Promise.all([...loads].map(([address, load]) => load.then(collection => { result.set(address, collection); })));
  return result;
}

/**
 * Load the collections `needs` names and run `decode(collections)`; when the
 * collections read in part miss an object, load them whole and decode again.
 */
export async function withCollections(file, needs, options, decode) {
  if (needs.size === 0) return decode(new Map());
  const collections = await loadCollections(file, needs, options);
  try {
    return decode(collections);
  } catch (error) {
    if (!(error instanceof IncompleteCollectionError)) throw error;
  }
  return decode(await loadCollections(file, needs, { ...options, complete: true, held: collections }));
}

/** Bytes a collection holding objects of `dataBytes` needs for one more of them. */
export function collectionEntryBytes(file, dataBytes) {
  return 8 + file.lengthSize + Math.ceil(dataBytes / 8) * 8;
}

async function loadCollection(file, address, length, cache, complete, signal, partial = null) {
  const what = 'Global heap collection';
  const available = file.size - file.absolute(address);
  const read = (offset, count) => (cache
    ? file.meta(offset, count, what, signal)
    : file.data(offset, count, what, signal));
  const first = partial?.bytes ?? await read(address, Math.min(available, length));
  const size = collectionSize(file, first, address);
  if (size <= first.length) return parseCollection(file, first.slice(0, size), address, true);
  if (!complete) return parseCollection(file, first.slice(), address, false);
  file.requireRange(address, size, what);
  const rest = await read(address + first.length, size - first.length);
  const bytes = allocateTypedArray(Uint8Array, size, 'HDF5 global heap collection');
  bytes.set(first, 0);
  bytes.set(rest, first.length);
  return parseCollection(file, bytes, address, true);
}

/**
 * The collection at `address` among loaded `collections`, or null for a
 * pointer to nothing (the undefined or zero address: an empty value).
 */
export function findCollection(file, collections, address, label) {
  if (address === null || address === 0) return null;
  const collection = collections.get(address);
  if (collection === undefined) {
    throw formatError('hdf5-global-heap-not-loaded', label, file.absolute(address), 'its global heap collection was not loaded');
  }
  return collection;
}

/** Offset of object `index` in `collection.bytes`, checked. */
export function objectStart(file, collection, address, index, label) {
  const start = index < collection.starts.length ? collection.starts[index] : -1;
  if (start < 0 && !collection.complete) throw new IncompleteCollectionError(address);
  if (start < 0) {
    throw formatError('hdf5-global-heap-object-missing', label, file.absolute(address), `global heap object ${index} does not exist in its collection`);
  }
  return start;
}
