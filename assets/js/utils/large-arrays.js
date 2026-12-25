/**
 * Typed arrays larger than one `ArrayBuffer`, and how a typed array of any
 * size crosses between threads in pieces.
 *
 * An engine grants one `ArrayBuffer` up to a size of its own, which differs
 * between engines and has changed between their releases (the sizes
 * measured, with the builds they were measured on:
 * 27_decisions_memory_model.md). Nothing here assumes one: an array is
 * asked for, and the engine's answer is the limit. When it refuses, the
 * array is made in a `WebAssembly.Memory` instead, which an ordinary typed
 * array views whole: reads, writes, `set`, `subarray` and `slice` behave as
 * on any buffer. A 32-bit memory holds up to 2^32 bytes (65,536 pages of
 * 64 KiB) on every engine; a larger array is made in a 64-bit memory where
 * the engine makes those (`wideMemoryAvailable`). Every consumer sees the
 * same kind of typed array whichever buffer holds it.
 *
 * A memory is used only where an `ArrayBuffer` is refused: an engine keeps
 * so many alive in one page (`MEMORIES_A_PAGE`), while arrays an engine
 * refuses are each gigabytes, so only a few can ever exist.
 *
 * A memory's buffer cannot be detached: it never moves by transfer (engines
 * throw), and cloning a typed array copies its whole buffer. An engine may
 * also make a larger `ArrayBuffer` than it transfers, which is asked too
 * (`engineTransfers`). Either array crosses threads in pieces (`arrayPieces`,
 * `ArrayAssembly`) of at most `ARRAY_PIECE_BYTES`, each in its own buffer and
 * transferred, assembled at the other end by `allocateLargeArray`. Two rules follow for every holder of
 * a per-cell array: never put its buffer in a transfer list unless
 * `canTransfer` says so, and never post it whole.
 *
 * @module utils/large-arrays
 */

import { formatCountOf } from './format-units.js';
import { setOwnDataProperty } from './exact-record.js';
import { createListenerSet } from './listener-set.js';
import { ContractError } from './errors.js';

/** Bytes of one WebAssembly page. */
const MEMORY_PAGE_BYTES = 65536;

/** The most a 32-bit WebAssembly memory holds: 65,536 pages (every engine refuses one page more). */
export const MEMORY_MAX_BYTES = 2 ** 32;

/**
 * The WebAssembly memories a page and its workers may count on being alive
 * at once: Chromium refuses one past about 125, whatever their size, for
 * each reserves gigabytes of address space; the other engines grant many
 * more. The workers that make one each share them out: the decode pool runs
 * on at most a third as many (`formats/io/decode-pool.js`), a gang without
 * shared memory makes at most two thirds (`app/worker-pool/kernel-run.js`).
 */
export const MEMORIES_A_PAGE = 120;

/**
 * A WebAssembly memory of exactly `pages`, never grown. `wide`: a 64-bit
 * memory, as the engines spell its descriptor (throws where the engine
 * makes none).
 *
 * @param {number} pages
 * @param {{shared?: boolean, wide?: boolean}} [kind]
 * @returns {WebAssembly.Memory}
 */
export function makeMemory(pages, { shared = false, wide = false } = {}) {
  if (!wide) return new WebAssembly.Memory({ initial: pages, maximum: pages, shared });
  const descriptor = { initial: BigInt(pages), maximum: BigInt(pages), shared };
  try {
    return new WebAssembly.Memory(/** @type {any} */ ({ ...descriptor, address: 'i64' }));
  } catch (refused) {
    // The descriptor's key before the proposal renamed it.
    try {
      return new WebAssembly.Memory(/** @type {any} */ ({ ...descriptor, index: 'i64' }));
    } catch {
      throw refused;
    }
  }
}

let wideMemories = null;

/**
 * Whether this engine makes 64-bit WebAssembly memories: found by making
 * one of a page, once.
 *
 * @returns {boolean}
 */
export function wideMemoryAvailable() {
  if (wideMemories === null) {
    try {
      // A 64-bit memory grows by a BigInt; one made from a descriptor the engine did not understand is 32-bit.
      wideMemories = typeof (/** @type {any} */ (makeMemory(1, { wide: true }))).grow(0n) === 'bigint';
    } catch {
      wideMemories = false;
    }
  }
  return wideMemories;
}

/**
 * The most one piece of an array holds: 2^24 three-dimensional positions
 * (192 MiB), the point store's segment (`point-store-segments.js`), so a
 * piece of positions is a whole number of cells at every dimension and one
 * piece copies in tens of milliseconds.
 */
export const ARRAY_PIECE_BYTES = 2 ** 24 * 3 * 4;

/** The typed array constructors a piece names, by name. */
const TYPED_ARRAYS = Object.freeze({
  Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array,
  Float32Array, Float64Array, BigInt64Array, BigUint64Array,
});

/**
 * A typed array's constructor when which one it is, is a value: what `new`,
 * `from` and `BYTES_PER_ELEMENT` are asked of.
 *
 * @template [T=any]
 * @typedef {{
 *   new(length: number): T,
 *   from(source: ArrayLike<any>, map?: (value: any, index: number) => number): T,
 *   readonly BYTES_PER_ELEMENT: number,
 *   readonly name: string,
 * }} TypedArrayConstructor
 */

/**
 * A new typed array of `array`'s kind with `length` elements, all zero.
 *
 * @template {ArrayBufferView} T
 * @param {T} array
 * @param {number} length
 * @returns {T}
 */
export function sameKind(array, length) {
  return new (/** @type {TypedArrayConstructor<T>} */ (array.constructor))(length);
}

/** Buffers that belong to a WebAssembly memory this thread made. */
const memoryBuffers = new WeakSet();

/**
 * One typed array of `length` elements in a WebAssembly memory (no larger
 * than it needs, never grown, so its buffer stays attached): a 32-bit memory
 * while it holds the array, else a 64-bit one.
 *
 * @template T
 * @param {new (buffer: ArrayBuffer, byteOffset: number, length: number) => T} ArrayType
 * @param {number} length
 * @returns {T}
 */
export function allocateInMemory(ArrayType, length) {
  const bytes = length * ArrayType.BYTES_PER_ELEMENT;
  if (!Number.isSafeInteger(length) || length < 0) {
    throw Object.assign(new RangeError(`A typed array holds a non-negative whole number of elements, not ${length}.`), { code: 'array-length' });
  }
  const wide = bytes > MEMORY_MAX_BYTES;
  if (wide && !wideMemoryAvailable()) {
    throw Object.assign(new RangeError(
      `${formatCountOf(bytes, 'byte')} is more than one 32-bit WebAssembly memory holds (${formatCountOf(MEMORY_MAX_BYTES, 'byte')}), and this browser makes no 64-bit one.`
    ), { code: 'array-memory-limit' });
  }
  const memory = makeMemory(Math.ceil(bytes / MEMORY_PAGE_BYTES), { wide });
  memoryBuffers.add(memory.buffer);
  return new ArrayType(memory.buffer, 0, length);
}

/**
 * A zeroed typed array of `length` elements: an `ArrayBuffer` when the engine
 * allocates one, else a WebAssembly memory (`allocateInMemory`). Throws the
 * engine's `RangeError` (of the `ArrayBuffer`) when neither can be had.
 *
 * @template T
 * @param {new (length: number) => T} ArrayType
 * @param {number} length
 * @returns {T}
 */
export function allocateLargeArray(ArrayType, length) {
  try {
    return new ArrayType(length);
  } catch (refused) {
    if (!(refused instanceof RangeError) || typeof WebAssembly?.Memory !== 'function') throw refused;
    try {
      return allocateInMemory(ArrayType, length);
    } catch {
      throw refused;
    }
  }
}

/**
 * Who hears what `allocateTypedArray` was granted and refused in this thread:
 * the thread's memory model (`data/memory-budget.js` listens as it loads),
 * for which a refusal is evidence that the allowance is more than the page
 * can have and a grant evidence that it has room.
 */
/** @type {import('./listener-set.js').ListenerSet<[number, boolean]>} */
const allocationListeners = createListenerSet('the allocations of this thread');

/**
 * Be told of every allocation `allocateTypedArray` makes or is refused, with
 * its bytes.
 *
 * @param {(bytes: number, granted: boolean) => void} listener
 * @returns {() => void} Stops listening
 */
export function onAllocation(listener) {
  return allocationListeners.add(listener);
}

/**
 * A refused allocation, as every one is told: what it was for and the bytes
 * it needed (null where whoever asked does not say, a decoder's own tables).
 *
 * @param {string} label
 * @param {number|null} [bytes]
 * @returns {RangeError}
 */
export function refusedAllocation(label, bytes = null) {
  const failure = new RangeError(`${label} needs ${bytes === null ? '' : `${formatCountOf(bytes, 'byte')}, `}more memory than the browser could allocate.`);
  return Object.assign(failure, { code: 'allocation-refused', kind: 'TOO_LARGE', ...(bytes === null ? {} : { bytes }) });
}

/** The code of an answer its thread made and the engine would not move to the thread that asked, whatever it calls that. */
export const ANSWER_NOT_MOVED = 'answer-not-moved';

/**
 * Whether `error` is the engine refusing `bytes` in one buffer for their size
 * alone: it would not move them between threads (`ANSWER_NOT_MOVED`), or it
 * would not allocate them and does not now either. Memory that was short and
 * is there again is no such refusal.
 *
 * @param {unknown} error
 * @param {number} bytes
 * @returns {boolean}
 */
export function refusedForSize(error, bytes) {
  if (/** @type {any} */ (error)?.code === ANSWER_NOT_MOVED) return true;
  if (!(error instanceof RangeError)) return false;
  try {
    return new ArrayBuffer(bytes).byteLength !== bytes;
  } catch {
    return true;
  }
}

/**
 * Allocate one typed array (`allocateLargeArray`: a WebAssembly memory where
 * the engine refuses one `ArrayBuffer`), reporting a refused allocation with
 * the bytes it needed and what it was for; whoever listens
 * (`onAllocation`) hears the bytes granted or refused.
 *
 * @template T
 * @param {TypedArrayConstructor<T>} ArrayType
 * @param {number} length
 * @param {string} label
 * @returns {T}
 */
export function allocateTypedArray(ArrayType, length, label) {
  const bytes = length * ArrayType.BYTES_PER_ELEMENT;
  let array;
  try {
    array = allocateLargeArray(ArrayType, length);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    // The memory model takes the refusal as its signal, in every thread.
    allocationListeners.notify(bytes, false);
    throw refusedAllocation(label, bytes);
  }
  allocationListeners.notify(bytes, true);
  return array;
}

/**
 * A copy of `values` (a typed array or an array of numbers) as an
 * `ArrayType` (`allocateTypedArray`): what `ArrayType.from(values)` makes, at
 * any size the page can hold.
 *
 * @template T
 * @param {TypedArrayConstructor<T>} ArrayType
 * @param {ArrayLike<number>} values
 * @param {string} label
 * @returns {T}
 */
export function copyTypedArray(ArrayType, values, label) {
  const out = allocateTypedArray(ArrayType, values.length, label);
  /** @type {any} */ (out).set(values);
  return out;
}

/**
 * A copy of `view` of its own (`allocateLargeArray`): what `new
 * view.constructor(view)` makes, at any size the page can hold.
 *
 * @template {ArrayBufferView} T
 * @param {T} view
 * @returns {T}
 */
export function copyLargeArray(view) {
  const copy = allocateLargeArray(view.constructor, view.length);
  copy.set(view);
  return copy;
}

/**
 * Whether `value` is a typed array: a view of numbers (a `DataView` is a
 * view of bytes, not of numbers).
 *
 * @param {unknown} value
 * @returns {value is ArrayLike<number|bigint> & ArrayBufferView}
 */
export function isTypedArray(value) {
  return ArrayBuffer.isView(value) && !(value instanceof DataView);
}

/** Whether `view` lies in a WebAssembly memory this thread made (`allocateInMemory`). */
export function isMemoryBacked(view) {
  return ArrayBuffer.isView(view) && memoryBuffers.has(view.buffer);
}

/** The largest buffer this engine is known to transfer (a piece is always one), and the smallest it refused. */
let transferredBytes = ARRAY_PIECE_BYTES;
let refusedBytes = Infinity;

/**
 * Whether the engine takes an `ArrayBuffer` of `bytes` in a transfer list.
 * Asked with an empty buffer of that size, which no page of memory backs;
 * an answer holds for every size it settles.
 *
 * @param {number} bytes
 * @returns {boolean}
 */
function engineTransfers(bytes) {
  if (bytes <= transferredBytes) return true;
  if (bytes >= refusedBytes) return false;
  try {
    structuredClone(null, { transfer: [new ArrayBuffer(bytes)] });
    transferredBytes = bytes;
    return true;
  } catch {
    refusedBytes = bytes;
    return false;
  }
}

/**
 * Whether `view` crosses to another thread in pieces, neither transferred
 * nor cloned: a memory's array, or one whose buffer is larger than the
 * engine transfers.
 */
export function crossesInPieces(view) {
  return isMemoryBacked(view) ||
    (ArrayBuffer.isView(view) && view.buffer instanceof ArrayBuffer && !engineTransfers(view.buffer.byteLength));
}

/**
 * Whether `view` can move to another thread by transferring its buffer: it
 * views the whole of an `ArrayBuffer` that is not a memory's and that the
 * engine transfers. A view of part of a buffer would move (or clone) the
 * rest of it with it.
 */
export function canTransfer(view) {
  return ArrayBuffer.isView(view) &&
    view.buffer instanceof ArrayBuffer &&
    !memoryBuffers.has(view.buffer) &&
    view.byteOffset === 0 &&
    view.byteLength === view.buffer.byteLength &&
    engineTransfers(view.byteLength);
}

/**
 * Elements in one piece of an array of `ArrayType`: as many whole groups of
 * `width` (a cell's values) as `ARRAY_PIECE_BYTES` holds.
 *
 * @param {{BYTES_PER_ELEMENT: number}} ArrayType
 * @param {number} [width=1]
 * @returns {number}
 */
export function pieceElements(ArrayType, width = 1) {
  if (!Number.isSafeInteger(width) || width < 1) throw Object.assign(new RangeError(`A piece holds whole groups of 1 or more elements, not ${width}.`), { code: 'array-piece-width' });
  return Math.floor(ARRAY_PIECE_BYTES / ArrayType.BYTES_PER_ELEMENT / width) * width;
}

/**
 * The pieces of `view` in order, each a copy in its own buffer:
 * `{offset, values}`, `offset` in elements. An empty array has none.
 *
 * @param {ArrayBufferView} view
 * @param {number} [width=1] - Elements a piece keeps together (a cell's).
 * @returns {Generator<{offset: number, values: ArrayBufferView}>}
 */
export function* arrayPieces(view, width = 1) {
  const step = pieceElements(view.constructor, width);
  for (let offset = 0; offset < view.length; offset += step) {
    yield { offset, values: view.slice(offset, Math.min(view.length, offset + step)) };
  }
}

/** The constructor a piece message names. */
function typedArrayOf(name) {
  const ArrayType = Object.hasOwn(TYPED_ARRAYS, name) ? TYPED_ARRAYS[name] : undefined;
  if (ArrayType === undefined) throw new ContractError('array-piece-type-name', `'${String(name)}' is not a typed array a piece can hold.`);
  return ArrayType;
}

/**
 * One array put together from its pieces, in any order: the array is
 * allocated whole (`allocateLargeArray`) at the first piece and each piece is
 * copied in and let go, so the pieces never all wait at once. A piece that
 * is the whole array is taken as it is, not copied.
 */
export class ArrayAssembly {
  /**
   * @param {new (length: number) => ArrayBufferView} ArrayType
   * @param {number} length
   */
  constructor(ArrayType, length) {
    if (!Number.isSafeInteger(length) || length < 0) {
      throw Object.assign(new RangeError(`An assembled array holds a non-negative whole number of elements, not ${length}.`), { code: 'array-length' });
    }
    this.ArrayType = ArrayType;
    this.length = length;
    /** @type {ArrayBufferView|null} */
    this.array = null;
    this.filled = 0;
    /** @type {Array<[number, number]>} The elements each piece filled, `[from, to)`. */
    this.ranges = [];
  }

  /**
   * Copy one piece in. No two pieces hold the same element, so `filled`
   * reaches `length` only once every element has arrived.
   *
   * @param {number} offset - Its first element in the whole array
   * @param {ArrayBufferView} values
   */
  put(offset, values) {
    if (!(values instanceof this.ArrayType)) {
      throw new ContractError('array-piece-type', `A piece of a ${this.ArrayType.name} is one too, not ${values?.constructor?.name}.`);
    }
    if (!Number.isSafeInteger(offset) || offset < 0 || offset + values.length > this.length) {
      throw Object.assign(new RangeError(`A piece at ${offset} of ${formatCountOf(values.length, 'element')} lies outside an array of ${formatCountOf(this.length, 'element')}.`), { code: 'array-piece-outside' });
    }
    const end = offset + values.length;
    if (values.length > 0 && this.ranges.some(([from, to]) => offset < to && end > from)) {
      throw new ContractError('array-piece-overlap', `A piece at ${offset} of ${formatCountOf(values.length, 'element')} holds elements another piece already filled.`);
    }
    this.ranges.push([offset, end]);
    if (this.array === null && offset === 0 && values.length === this.length) {
      this.array = values;
    } else {
      this.array ??= allocateLargeArray(this.ArrayType, this.length);
      this.array.set(values, offset);
    }
    this.filled += values.length;
  }

  /** The whole array, once every element arrived. */
  get result() {
    if (this.filled !== this.length) {
      throw Object.assign(new RangeError(`An array of ${formatCountOf(this.length, 'element')} was assembled from ${formatCountOf(this.filled, 'element')}.`), { code: 'array-incomplete' });
    }
    return this.array ?? new this.ArrayType(0);
  }
}

/**
 * What stands for an array sent in pieces inside a message (`placeArrays`),
 * replaced by the assembled array at the other end (`assembledArrays`).
 *
 * @param {number} index
 */
function placeholder(index) {
  return { arrayPieces: index };
}

/** `items` mapped by `map`, the same array when no item changed (copied only once one does). */
function mapChanged(items, map) {
  let out = null;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item === null || typeof item !== 'object') continue;
    const mapped = map(item);
    if (mapped !== item) {
      out ??= items.slice();
      out[i] = mapped;
    }
  }
  return out ?? items;
}

function isPlaceholder(value) {
  return value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype &&
    Object.keys(value).length === 1 && Number.isSafeInteger(value.arrayPieces);
}

/**
 * `value` with every array that cannot be transferred and may not be cloned
 * (`crossesInPieces`) replaced by a placeholder, each such array
 * handed to `send(index, view)` to cross in pieces before the message. The
 * walk covers what a reply carries: plain records and arrays of them, a few
 * levels deep. Records are copied with their property descriptors, so a
 * lazy getter is never run.
 *
 * @param {*} value
 * @param {(view: ArrayBufferView) => {arrayPieces: number}} send - Sends the
 *   array's pieces; returns its placeholder.
 * @returns {*}
 */
export function placeArrays(value, send, depth = 0) {
  if (value === null || typeof value !== 'object' || depth > 4) return value;
  if (ArrayBuffer.isView(value)) return crossesInPieces(value) ? send(value) : value;
  if (Array.isArray(value)) return mapChanged(value, item => placeArrays(item, send, depth + 1));
  if (Object.getPrototypeOf(value) !== Object.prototype) return value;
  let copy = null;
  for (const key of Object.keys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!('value' in descriptor)) continue;
    const placed = placeArrays(descriptor.value, send, depth + 1);
    if (placed !== descriptor.value) {
      copy ??= Object.defineProperties({}, Object.getOwnPropertyDescriptors(value));
      Object.defineProperty(copy, key, { ...descriptor, value: placed });
    }
  }
  return copy ?? value;
}

/**
 * `value` with every placeholder (`placeArrays`, `PieceSender`) replaced by
 * its assembled array.
 *
 * @param {*} value
 * @param {Map<number, ArrayAssembly>} assemblies
 * @returns {*}
 */
function assembledArrays(value, assemblies, depth = 0) {
  if (value === null || typeof value !== 'object' || depth > 4 || ArrayBuffer.isView(value)) return value;
  if (isPlaceholder(value)) {
    const assembly = assemblies.get(value.arrayPieces);
    if (assembly === undefined) throw Object.assign(new RangeError(`The pieces of array ${value.arrayPieces} never arrived.`), { code: 'array-pieces-missing' });
    // Each array is handed out once: the receiver lets go of it.
    assemblies.delete(value.arrayPieces);
    return assembly.result;
  }
  if (Array.isArray(value)) return mapChanged(value, item => assembledArrays(item, assemblies, depth + 1));
  if (Object.getPrototypeOf(value) !== Object.prototype) return value;
  let copy = null;
  for (const key of Object.keys(value)) {
    const resolved = assembledArrays(value[key], assemblies, depth + 1);
    if (resolved !== value[key]) {
      copy ??= { ...value };
      // A key can be the data's own (`__proto__` too): an own property, never the prototype.
      setOwnDataProperty(copy, key, resolved);
    }
  }
  return copy ?? value;
}

/**
 * Sends arrays in pieces for one message: each array gets an index, its
 * pieces go out as `post(piece)` messages `{array, type, length, offset,
 * values}` (values transferred), and its placeholder goes in the message.
 * An array can also be sent as it is made (`begin`): its pieces are posted
 * as they are put, so the whole array never exists on this side.
 */
export class PieceSender {
  /** @param {(piece: Object, transfer: ArrayBuffer[]) => void} post */
  constructor(post) {
    this._post = post;
    this._next = 0;
  }

  /**
   * Start an array of `length` elements of `ArrayType` sent as it is made:
   * `put(offset, values)` posts one piece (`values` is transferred, so the
   * caller lets it go); `result` is its placeholder.
   *
   * @param {new (length: number) => ArrayBufferView} ArrayType
   * @param {number} length
   * @returns {{put: (offset: number, values: ArrayBufferView) => void, result: {arrayPieces: number}}}
   */
  begin(ArrayType, length) {
    const array = this._next++;
    const type = ArrayType.name;
    typedArrayOf(type);
    return {
      put: (offset, values) => {
        if (!canTransfer(values)) throw new ContractError('array-piece-buffer', 'A piece is a whole buffer of its own.');
        this._post({ array, type, length, offset, values }, [values.buffer]);
      },
      result: placeholder(array),
    };
  }

  /**
   * Send a whole array in pieces of at most `ARRAY_PIECE_BYTES`; its placeholder.
   *
   * @param {ArrayBufferView} view
   * @returns {{arrayPieces: number}}
   */
  send(view) {
    const sink = this.begin(view.constructor, view.length);
    for (const { offset, values } of arrayPieces(view)) sink.put(offset, values);
    // An empty array still sends one (empty) piece, so its placeholder resolves.
    if (view.length === 0) sink.put(0, sameKind(view, 0));
    return sink.result;
  }
}

/**
 * Receives the pieces a `PieceSender` posted for one message.
 */
export class PieceReceiver {
  constructor() {
    /** @type {Map<number, ArrayAssembly>} */
    this.assemblies = new Map();
  }

  /** Take one piece message (`{array, type, length, offset, values}`). */
  receive({ array, type, length, offset, values }) {
    let assembly = this.assemblies.get(array);
    if (assembly === undefined) {
      assembly = new ArrayAssembly(typedArrayOf(type), length);
      this.assemblies.set(array, assembly);
    }
    assembly.put(offset, values);
  }

  /** `value` with its placeholders replaced by the assembled arrays, which the receiver then lets go of. */
  resolve(value) {
    return assembledArrays(value, this.assemblies);
  }
}
