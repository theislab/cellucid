/**
 * @fileoverview Domain values kept once, by content.
 *
 * A history refers to domain values by the SHA-256 of their canonical form,
 * so a value that comes back (undoing a recolor, toggling a filter twice)
 * is stored once, and two steps show the same state exactly when their
 * hashes agree. Typed arrays are hashed over their bytes once each (they are
 * immutable once captured, `app/actions/domains.js`); the rest is canonical
 * JSON (keys sorted). What JSON cannot hold is written as the stored
 * skeleton writes it (`value-parts.js`): a typed array as
 * `{"$array": "<digest>"}`, a number JSON cannot hold as
 * `{"$number": "NaN" | "Infinity" | "-Infinity" | "-0"}`, so NaN never
 * hashes like the text "NaN" nor -0 like 0, and a value's own object may not
 * use either key (it would read as one of them).
 *
 * SHA-256 comes from `utils/sha256.js`, which answers outside a secure
 * context too (the Python package's plain-HTTP LAN address), where
 * `crypto.subtle` does not exist.
 *
 * **Two tiers.** The typed arrays are what grows with the data, so the pool
 * keeps them by digest, apart from the values and the step parameters that
 * name them, and an array no shown state uses may live in this browser's
 * storage instead of page memory (`createValuePool`). A value whose arrays
 * are out is kept as its **shape**: the value with each typed array named
 * `{"$array": "<digest>"}` (`shapeOf`), the form the canonical text already
 * gives an array, so a shape hashes as its value does (`hashShape`) and two
 * shapes are the same exactly when their values are. Every comparison the
 * history makes reads shapes and so never reads storage; what puts a value
 * back, describes it or writes it to a file loads it first (`load`).
 *
 * @module app/history/value-pool
 */

import { sha256Hex } from '../../utils/sha256.js';
import { formatBytes, formatCountOf } from '../../utils/format-units.js';
import { onNextMacrotask } from '../../utils/yield-macrotask.js';
import { ContractError } from '../../utils/errors.js';

const arrayDigests = new WeakMap();

/** The key that names a typed array, by its digest, in a value's canonical text and stored skeleton. */
export const ARRAY_KEY = '$array';
/** The key that names a number JSON cannot hold, in a value's canonical text and stored skeleton. */
export const NUMBER_KEY = '$number';

/**
 * The name of a number JSON cannot hold (`"NaN"`, `"Infinity"`,
 * `"-Infinity"`, `"-0"`), or null for one it can.
 * @param {number} value
 * @returns {string|null}
 */
export function specialNumberName(value) {
  if (Object.is(value, -0)) return '-0';
  return Number.isFinite(value) ? null : String(value);
}

/**
 * The key a stored skeleton names a sub-value kept once by (the session file
 * and the autosave, `value-parts.js`); never part of a value's canonical text.
 */
export const PART_KEY = '$part';

/** Refuse a value's own object that uses a key the canonical text and the skeleton keep for themselves. */
export function requireUnreservedKeys(node, path) {
  if (Object.hasOwn(node, ARRAY_KEY) || Object.hasOwn(node, NUMBER_KEY) || Object.hasOwn(node, PART_KEY)) {
    throw new ContractError('value-reserved-key', `A state value uses the reserved key "${ARRAY_KEY}", "${NUMBER_KEY}" or "${PART_KEY}" at ${path}`);
  }
}

function digestBytes(bytes) {
  return sha256Hex(bytes);
}

/**
 * The digest a typed array is known by: its type, length and the SHA-256 of
 * its bytes (`Uint32Array:3:ab…`). Computed once per array (arrays in values
 * are immutable), so the values, the session file and the autosave that
 * share one array hash it once.
 *
 * @param {ArrayBufferView} array
 * @returns {Promise<string>}
 */
export async function typedArrayDigest(array) {
  let digest = arrayDigests.get(array);
  if (digest === undefined) {
    const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
    digest = `${array.constructor.name}:${array.length}:${await digestBytes(bytes)}`;
    arrayDigests.set(array, digest);
  }
  return digest;
}

/**
 * The digest a shape's node names, or null for any other node: a typed array
 * named `{"$array": "<digest>"}` and nothing else (`shapeOf`).
 *
 * @param {unknown} node
 * @returns {string|null}
 */
export function arrayNamed(node) {
  if (node === null || typeof node !== 'object' || Array.isArray(node) || ArrayBuffer.isView(node)) return null;
  if (!Object.hasOwn(node, ARRAY_KEY) || typeof node[ARRAY_KEY] !== 'string') return null;
  return Object.keys(node).length === 1 ? node[ARRAY_KEY] : null;
}

/**
 * How many elements the array at a node of a value, or of its shape, has;
 * null for a node that is none.
 *
 * @param {unknown} node
 * @returns {number|null}
 */
export function arrayLengthOf(node) {
  if (ArrayBuffer.isView(node)) return /** @type {any} */ (node).length;
  const digest = arrayNamed(node);
  return digest === null ? null : Number(digest.split(':')[1]);
}

/**
 * The shape of `value`: the value with each typed array named by its digest
 * (which is known: the value was hashed, or its arrays digested). Only the
 * objects and lists on the way to an array are made anew; everything else is
 * the value's own, shared, so a shape costs its arrays' places and no more.
 * A value that holds no array is its own shape.
 *
 * @param {unknown} value
 * @returns {unknown}
 */
export function shapeOf(value) {
  if (value === null || typeof value !== 'object') return value;
  if (ArrayBuffer.isView(value)) {
    const digest = arrayDigests.get(value);
    if (digest === undefined) throw new ContractError('value-not-digested', 'The shape of a value is taken once its arrays are digested (hashValue, typedArrayDigest)');
    return Object.freeze({ [ARRAY_KEY]: digest });
  }
  return rebuilt(value, shapeOf);
}

/**
 * The value a shape describes: each array it names taken from
 * `arrayOf(digest)`; what holds no name is the shape's own, shared.
 *
 * @param {unknown} shape
 * @param {(digest: string) => ArrayBufferView} arrayOf
 * @returns {unknown}
 */
function filledShape(shape, arrayOf) {
  const fill = node => {
    if (node === null || typeof node !== 'object' || ArrayBuffer.isView(node)) return node;
    const digest = arrayNamed(node);
    return digest === null ? rebuilt(node, fill) : arrayOf(digest);
  };
  return fill(shape);
}

/** The digests `shape` names, each once: the arrays `filledShape` asks for. An array it holds is not one of them. */
function arraysNamedIn(shape) {
  const named = new Set();
  filledShape(shape, digest => {
    named.add(digest);
    return null;
  });
  return [...named];
}

/** `node` (a list or a plain object) with each child as `change` gives it; `node` itself when no child changed. */
function rebuilt(node, change) {
  let out = null;
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) {
      const child = change(node[i]);
      if (child === node[i]) continue;
      out ??= node.slice();
      out[i] = child;
    }
    return out ?? node;
  }
  for (const key of Object.keys(node)) {
    const child = change(node[key]);
    if (child === node[key]) continue;
    out ??= { ...node };
    // A plain assignment of "__proto__" would replace the prototype; the spread above made it an own property.
    if (key === '__proto__') Object.defineProperty(out, key, { value: child, enumerable: true, writable: true, configurable: true });
    else out[key] = child;
  }
  return out ?? node;
}

/**
 * The digest of every array `shape` names (and of every typed array it still
 * holds, digested), each once, in the order met.
 *
 * @param {unknown} shape
 * @returns {string[]}
 */
export function shapeArrays(shape) {
  const out = new Set();
  const stack = [shape];
  while (stack.length > 0) {
    const node = stack.pop();
    if (node === null || typeof node !== 'object') continue;
    if (ArrayBuffer.isView(node)) {
      const digest = arrayDigests.get(node);
      if (digest === undefined) throw new ContractError('value-not-digested', 'A shape holds an array that was not digested');
      out.add(digest);
      continue;
    }
    const digest = arrayNamed(node);
    if (digest !== null) {
      out.add(digest);
      continue;
    }
    const items = Array.isArray(node) ? node : Object.values(node);
    for (let i = items.length - 1; i >= 0; i--) stack.push(items[i]);
  }
  return [...out];
}

/** The bytes of the array a digest names (`<type>:<length>:<sha256>`), from its type and length. */
function bytesOfDigest(digest) {
  const [type, length] = digest.split(':');
  const bytesPerElement = globalThis[type]?.BYTES_PER_ELEMENT;
  if (!Number.isSafeInteger(bytesPerElement) || !/^(0|[1-9]\d*)$/.test(length ?? '')) throw new ContractError('value-array-digest', `"${digest.slice(0, 80)}" is not the digest of a typed array`);
  return bytesPerElement * Number(length);
}

/**
 * The typed arrays of `value` whose digest is not known yet, each once.
 * Values are plain data; anything else is refused where it is met, naming
 * the path, so a capture that leaks an owner object fails where it is made.
 * `shape`: an array named by its digest is taken as that array (`hashShape`).
 */
function arraysToDigest(value, shape = false) {
  const out = [];
  const stack = [[value, 'value']];
  while (stack.length > 0) {
    const [node, path] = stack.pop();
    if (node === null || typeof node !== 'object') {
      if (node !== null && typeof node !== 'boolean' && typeof node !== 'string' && typeof node !== 'number') {
        throw new ContractError('value-type', `A state value holds a ${typeof node} at ${path}`);
      }
      continue;
    }
    if (ArrayBuffer.isView(node) && !(node instanceof DataView)) {
      if (!arrayDigests.has(node)) out.push(node);
      continue;
    }
    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) stack.push([node[i], `${path}[${i}]`]);
      continue;
    }
    const proto = Object.getPrototypeOf(node);
    if (proto !== Object.prototype && proto !== null) {
      throw new ContractError('value-object-not-plain', `A state value holds a ${proto?.constructor?.name ?? 'non-plain'} object at ${path}`);
    }
    if (shape && arrayNamed(node) !== null) continue;
    requireUnreservedKeys(node, path);
    for (const key of Object.keys(node)) if (node[key] !== undefined) stack.push([node[key], `${path}.${key}`]);
  }
  return out;
}

/**
 * The canonical text of `value`: JSON with sorted keys, typed arrays by
 * digest (every digest known: `arraysToDigest` ran first). Synchronous, so a
 * large value is written in one pass with no wait per node.
 */
function canonicalText(value, parts) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    parts.push(JSON.stringify(value));
  } else if (typeof value === 'number') {
    const name = specialNumberName(value);
    parts.push(name === null ? JSON.stringify(value) : `{"${NUMBER_KEY}":${JSON.stringify(name)}}`);
  } else if (ArrayBuffer.isView(value)) {
    parts.push(`{"${ARRAY_KEY}":${JSON.stringify(arrayDigests.get(value))}}`);
  } else if (Array.isArray(value)) {
    parts.push('[');
    for (let i = 0; i < value.length; i++) {
      if (i > 0) parts.push(',');
      canonicalText(value[i], parts);
    }
    parts.push(']');
  } else {
    const keys = Object.keys(value).sort();
    parts.push('{');
    let first = true;
    for (const key of keys) {
      if (value[key] === undefined) continue;
      if (!first) parts.push(',');
      first = false;
      parts.push(JSON.stringify(key), ':');
      canonicalText(value[key], parts);
    }
    parts.push('}');
  }
}

/** The typed arrays a value holds, each once (what its bytes are counted by). */
function arraysOf(value) {
  const out = new Set();
  const stack = [value];
  while (stack.length > 0) {
    const node = stack.pop();
    if (node === null || typeof node !== 'object') continue;
    if (ArrayBuffer.isView(node)) { out.add(node); continue; }
    for (const item of Array.isArray(node) ? node : Object.values(node)) stack.push(item);
  }
  return out;
}

/**
 * The hash of each value object hashed already: a value is never changed
 * after capture (`app/actions/domains.js`), so an owner that gives back the
 * same object for an unchanged state (the analyses, captured with every
 * highlight change they follow) costs no hashing the second time.
 * @type {WeakMap<object, string>}
 */
const valueHashes = new WeakMap();

/** The content hash of one domain value. */
export async function hashValue(value) {
  const known = value !== null && typeof value === 'object' ? valueHashes.get(value) : undefined;
  if (known !== undefined) return known;
  for (const array of arraysToDigest(value)) await typedArrayDigest(array);
  const parts = [];
  canonicalText(value, parts);
  const hash = await digestBytes(new TextEncoder().encode(parts.join('')));
  if (value !== null && typeof value === 'object') valueHashes.set(value, hash);
  return hash;
}

/**
 * The content hash of the value a shape describes: the hash of the value
 * itself, since the canonical text names an array as a shape does.
 *
 * @param {unknown} shape
 * @returns {Promise<string>}
 */
export async function hashShape(shape) {
  for (const array of arraysToDigest(shape, true)) await typedArrayDigest(array);
  const parts = [];
  canonicalText(shape, parts);
  return digestBytes(new TextEncoder().encode(parts.join('')));
}

/**
 * How many elements the array a shape's node names holds (its digest says),
 * or null for any other node: what words about a parameter read ("1,204
 * cells") without the array.
 *
 * @param {unknown} node
 * @returns {number|null}
 */
export function namedArrayLength(node) {
  const digest = arrayNamed(node);
  return digest === null ? null : Number(digest.split(':')[1]);
}

/** A value of the history could not be read back from this browser's storage. */
export class HistoryValueUnreadable extends Error {
  /**
   * @param {string} message
   * @param {{lost: boolean, cause?: unknown}} options - `lost`: storage no longer has it (it will not come back)
   */
  constructor(message, { lost, cause = undefined }) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'HistoryValueUnreadable';
    this.code = lost ? 'history-values-lost' : 'history-values-unreadable';
    this.lost = lost;
  }
}

/**
 * The typed arrays met in `node` (step parameters, checked as they are met:
 * plain data, no reserved key), each once; `named`: the digests it names
 * already (parameters read back from a saved state).
 */
function arraysOfParams(node, path, found, named) {
  if (node === null || typeof node !== 'object') return;
  if (ArrayBuffer.isView(node)) {
    if (node instanceof DataView || globalThis[node.constructor.name] !== node.constructor) {
      throw new ContractError('value-params-array', `An action's parameters hold a ${node.constructor.name} at ${path}, which cannot be kept`);
    }
    found.add(node);
    return;
  }
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) arraysOfParams(node[i], `${path}[${i}]`, found, named);
    return;
  }
  const digest = arrayNamed(node);
  if (digest !== null) {
    named.add(digest);
    return;
  }
  requireUnreservedKeys(node, path);
  for (const key of Object.keys(node)) arraysOfParams(node[key], `${path}.${key}`, found, named);
}

/**
 * Where a pool keeps the arrays it moves out of memory (`autosave.js`
 * `poolStorage`, over the saved states' own store of arrays).
 *
 * @typedef {{
 *   hold: (digest: string, array: ArrayBufferView) => Promise<void>,
 *   claim: (digests: string[]) => Promise<string[]>,
 *   read: (digest: string) => Promise<ArrayBufferView|null>,
 *   forget: (digests: string[]) => void,
 *   close: () => Promise<void>,
 * }} PoolStorage - `hold`: the array is in storage, kept for this pool, once it
 *   resolves (rejected: nothing of it is kept; a `QuotaExceededError` says there is no
 *   room); `claim`: keep for this pool the arrays storage already has, resolving to the
 *   digests it does not have; `read`: the array, or null when storage no longer has it;
 *   `forget`: this pool keeps them no more; `close`: it keeps none
 */

/**
 * The pool of values one or more histories refer to.
 *
 * A value nothing refers to any more goes: at a `prune` (the history names
 * every value it refers to), or at once when the history knows it made it
 * and nothing took it (`release`: a camera gesture's values merged into one
 * step, an action that changed nothing or was canceled). A reader that
 * walks values across awaits (the autosave, a session file being written)
 * `hold`s the pool: a value released meanwhile stays readable until the
 * last hold ends.
 *
 * **Arrays, in memory or in storage.** Every typed array a value or a step's
 * parameters holds is kept once, by digest. With a `storage`, an array no
 * shown state uses is moved out of memory when the pool keeps more than its
 * budget, least recently used first: it is written (one array a write), and
 * dropped from memory only after that write is confirmed, so storage that is
 * missing, full or failing leaves the array where it is, counted. A value
 * with an array out is kept as its shape and read back by `load`; `get` of
 * such a value throws, so a reader that forgot to load fails where it
 * stands and never sees half a value. What a shown state uses is what
 * `shownBy` names and what is loaded now.
 *
 * Its size in bytes (`byteLength`, the typed arrays in memory, each array's
 * buffer once) is a counter kept as values come and go, so reading it costs
 * nothing whatever the history's size (the memory accounting reads it after
 * every change).
 *
 * **When it trims.** In a task of its own (`nextTask`), never in the turn
 * that gave it a value: what a capture just put is not yet named by the
 * history (`shownBy`) until its caller goes on, and a value named as shown
 * is one the pool does not move out from then on. In memory for certain is
 * only what is loaded.
 *
 * @param {{storage?: PoolStorage|null, budgetBytes?: () => number, onLost?: (error: HistoryValueUnreadable) => void,
 *   nextTask?: (run: () => void) => void}} [options] -
 *   `budgetBytes`: the bytes of arrays no shown state uses the pool may keep in memory;
 *   `onLost`: an array storage no longer has was asked for (told once);
 *   `nextTask`: run a function in the page's next task
 */
export function createValuePool({ storage = null, budgetBytes = () => Infinity, onLost = () => {}, nextTask = onNextMacrotask } = {}) {
  /**
   * `value`: undefined while an array of it is out; `shape`: made when first asked for or when it goes out;
   * `digests`: the arrays it names; `buffers`: the buffers its own arrays hold while it is in memory.
   * @type {Map<string, {value: unknown, shape: unknown, digests: string[], buffers: ArrayBuffer[]}>}
   */
  const values = new Map();
  /**
   * Every array by digest. `array`: null while it is out; `values`: the values that name it; `named`: a
   * step's parameters name it; `held`: storage keeps it for this pool (confirmed); `lost`: storage no
   * longer has it; `used`: when it was last used (a counter).
   * @type {Map<string, {array: ArrayBufferView|null, bytes: number, values: Set<string>, named: boolean, held: boolean, lost: boolean, used: number, reading: Promise<void>|null}>}
   */
  const arrays = new Map();
  /** buffer → how many values and arrays in memory name it, and its bytes counted once. */
  const buffers = new Map();
  let bytes = 0;
  /** Values released while a reader holds the pool: dropped when the last hold ends. */
  const released = new Set();
  let holds = 0;
  /** The values shown state uses now, as the history says them. */
  let shown = () => [];
  /** Values loaded and not yet let go (hash → count), and arrays being put into parameters (digest → count). */
  const loaded = new Map();
  const filling = new Map();
  let clock = 0;
  /** Arrays waiting to be written, least recently used first. */
  const writeQueue = [];
  const queued = new Set();
  let writing = null;
  /** Storage refused a write for room: none is tried until room may have been made (`retryWrites`). */
  let full = false;
  /** Storage lost an array this pool had moved out: nothing more is moved out. */
  let broken = false;
  /** The settle that waits for its task, or null. */
  let settling = null;
  /** The least a `trim` asked to keep whose writes are not all confirmed yet: what the settles after them keep to. */
  let asked = Infinity;
  let closed = false;
  const counts = { written: 0, read: 0, movedOut: 0, refused: 0 };

  function countBuffer(array) {
    const entry = buffers.get(array.buffer);
    if (entry === undefined) {
      buffers.set(array.buffer, { count: 1, bytes: array.byteLength });
      bytes += array.byteLength;
    } else {
      entry.count++;
    }
  }

  function uncountBuffer(buffer) {
    const counted = buffers.get(buffer);
    if (--counted.count === 0) {
      buffers.delete(buffer);
      bytes -= counted.bytes;
    }
  }

  /** The entry of `array`'s digest, in memory (made, or given this array when it was out). */
  function arrayEntry(digest, array) {
    let entry = arrays.get(digest);
    if (entry === undefined) {
      entry = { array, bytes: array.byteLength, values: new Set(), named: false, held: false, lost: false, used: ++clock, reading: null };
      arrays.set(digest, entry);
      countBuffer(array);
    } else {
      if (entry.array === null) {
        entry.array = array;
        entry.lost = false;
        countBuffer(array);
      }
      entry.used = ++clock;
    }
    return entry;
  }

  /** An array nothing names any more goes, from memory and from what storage keeps for this pool. */
  function settleArray(digest, entry) {
    if (entry.values.size > 0 || entry.named || filling.has(digest)) return;
    arrays.delete(digest);
    if (entry.array !== null) uncountBuffer(entry.array.buffer);
    if (entry.held) forget([digest]);
  }

  function forget(digests) {
    if (storage === null || closed) return;
    try { storage.forget(digests); } catch { /* collected with the pool's other holders when it closes */ }
  }

  function keep(hash, value) {
    const held = [];
    const digests = new Set();
    for (const array of arraysOf(value)) {
      const digest = arrayDigests.get(array);
      if (digest === undefined) throw new ContractError('value-not-digested', 'The pool keeps a value once its arrays are digested (its hash was taken or checked)');
      arrayEntry(digest, array).values.add(hash);
      digests.add(digest);
      if (held.includes(array.buffer)) continue;
      held.push(array.buffer);
      countBuffer(array);
    }
    values.set(hash, { value, shape: null, digests: [...digests], buffers: held });
    if (digests.size > 0) settleSoon();
  }

  /** A value kept as its shape is given whole again (captured, loaded from a file): it is in memory again. */
  function revive(hash, value) {
    const entry = values.get(hash);
    if (entry.value !== undefined) return;
    const held = [];
    for (const array of arraysOf(value)) {
      arrayEntry(arrayDigests.get(array), array);
      if (held.includes(array.buffer)) continue;
      held.push(array.buffer);
      countBuffer(array);
    }
    entry.value = value;
    entry.buffers = held;
    settleSoon();
  }

  function drop(hash) {
    const entry = values.get(hash);
    if (entry === undefined) return;
    values.delete(hash);
    loaded.delete(hash);
    for (const buffer of entry.buffers) uncountBuffer(buffer);
    for (const digest of entry.digests) {
      const array = arrays.get(digest);
      array.values.delete(hash);
      settleArray(digest, array);
    }
  }

  function release(hash) {
    if (!values.has(hash)) return;
    if (holds > 0) released.add(hash); else drop(hash);
  }

  /** The values shown state uses now: what the history names and what is loaded. */
  function inUse() {
    const out = new Set(loaded.keys());
    for (const hash of shown()) if (values.has(hash)) out.add(hash);
    return out;
  }

  /** The arrays those values name, and the arrays being put into parameters. */
  function pinned(hashes) {
    const out = new Set(filling.keys());
    for (const hash of hashes) for (const digest of values.get(hash).digests) out.add(digest);
    return out;
  }

  /** The bytes in memory of the values `hashes` and the arrays `digests`, each buffer once. */
  function bytesOf(hashes, digests) {
    const seen = new Set();
    for (const hash of hashes) for (const buffer of values.get(hash).buffers) seen.add(buffer);
    for (const digest of digests) {
      const array = arrays.get(digest)?.array ?? null;
      if (array !== null) seen.add(array.buffer);
    }
    let total = 0;
    for (const buffer of seen) total += buffers.get(buffer).bytes;
    return total;
  }

  /** Take one array out of memory (storage holds it): every value that names it is kept as its shape. */
  function moveOut(entry) {
    for (const hash of entry.values) {
      const value = values.get(hash);
      if (value.value === undefined) continue;
      value.shape ??= shapeOf(value.value);
      for (const buffer of value.buffers) uncountBuffer(buffer);
      value.buffers = [];
      value.value = undefined;
    }
    uncountBuffer(entry.array.buffer);
    entry.array = null;
    counts.movedOut++;
  }

  const canWrite = () => storage !== null && !closed && !full && !broken;

  /**
   * Keep no more than `budget` bytes of arrays no shown state uses, least
   * recently used first: one storage holds already goes now; one it does not
   * is written first and goes when that write is confirmed. Returns what
   * went now, in words, or null.
   */
  function trim(budget) {
    if (storage === null || closed || broken) return null;
    const hashes = inUse();
    const inUseDigests = pinned(hashes);
    for (const digest of inUseDigests) {
      const entry = arrays.get(digest);
      if (entry !== undefined) entry.used = ++clock;
    }
    let over = bytes - bytesOf(hashes, inUseDigests) - budget;
    if (over <= 0) return null;
    const candidates = [...arrays].filter(([digest, entry]) => entry.array !== null && !inUseDigests.has(digest)).sort((a, b) => a[1].used - b[1].used);
    let moved = 0;
    let movedBytes = 0;
    for (const [digest, entry] of candidates) {
      if (over <= 0) break;
      if (entry.held) {
        const before = bytes;
        moveOut(entry);
        moved++;
        movedBytes += before - bytes;
        over -= before - bytes;
      } else if (canWrite()) {
        if (!queued.has(digest)) {
          queued.add(digest);
          writeQueue.push(digest);
        }
        over -= entry.bytes;
      }
    }
    if (writeQueue.length > 0) {
      asked = Math.min(asked, budget);
      void write();
    }
    return moved === 0 ? null : `${formatCountOf(moved, 'array')} of earlier history steps (${formatBytes(movedBytes)}), kept in this browser's storage`;
  }

  /** Bring the pool within its budget, and within what a trim asked while its writes were under way. */
  function settle() {
    const budget = Math.min(budgetBytes(), asked);
    if (writing === null) asked = Infinity;
    if (Number.isFinite(budget)) trim(Math.max(0, budget));
  }

  /** Settle in the next task (after the pool grew, a write was confirmed, or a load was let go). */
  function settleSoon() {
    if (settling !== null || storage === null || closed) return;
    settling = new Promise(resolve => {
      nextTask(() => {
        settling = null;
        settle();
        resolve();
      });
    });
  }

  /** Write the queued arrays, one a write; each is dropped from memory by a `settle` after its own write is confirmed. */
  function write() {
    writing ??= (async () => {
      try {
        while (writeQueue.length > 0 && canWrite()) {
          const digest = writeQueue.shift();
          queued.delete(digest);
          const entry = arrays.get(digest);
          if (entry === undefined || entry.held || entry.array === null) continue;
          try {
            await storage.hold(digest, entry.array);
          } catch (error) {
            // Nothing of it was kept: the array stays in memory, counted. No room: no write until room may have been made.
            counts.refused++;
            if (error?.name === 'QuotaExceededError' || error?.inner?.name === 'QuotaExceededError') full = true;
            break;
          }
          counts.written++;
          if (arrays.get(digest) !== entry) {
            // Nothing names it any more: what was just written is given up.
            forget([digest]);
            continue;
          }
          entry.held = true;
          settleSoon();
        }
      } finally {
        writeQueue.length = 0;
        queued.clear();
        writing = null;
      }
    })();
    return writing;
  }

  function lost(digest, entry, cause = undefined) {
    entry.lost = true;
    entry.held = false;
    const error = new HistoryValueUnreadable(
      'Values of an earlier step are no longer in this browser\'s storage (it was cleared while this page was open), so that step cannot be shown.',
      { lost: true, cause },
    );
    if (!broken) {
      broken = true;
      try { onLost(error); } catch { /* the reader is told below */ }
    }
    return error;
  }

  /** The array of `digest` in memory, read back from storage and checked against its digest when it was out. */
  async function bring(digest) {
    const entry = arrays.get(digest);
    if (entry === undefined) throw Object.assign(new RangeError(`The history has no array ${digest.slice(0, 40)}…`), { code: 'value-pool-no-array' });
    entry.used = ++clock;
    if (entry.array !== null) return;
    entry.reading ??= (async () => {
      try {
        if (entry.lost || storage === null || closed) throw lost(digest, entry);
        let array;
        try {
          array = await storage.read(digest);
        } catch (error) {
          throw new HistoryValueUnreadable(
            `Values of an earlier step could not be read from this browser's storage (${error?.message ?? error}), so that step cannot be shown now.`,
            { lost: false, cause: error },
          );
        }
        if (array === null || array === undefined) throw lost(digest, entry);
        if (await typedArrayDigest(array) !== digest) throw lost(digest, entry, new ContractError('value-array-mismatch', `A stored array does not match its digest ${digest.slice(0, 40)}…`));
        counts.read++;
        if (arrays.get(digest) === entry && entry.array === null) {
          entry.array = array;
          countBuffer(array);
        }
      } finally {
        entry.reading = null;
      }
    })();
    await entry.reading;
  }

  /** Put a value whose arrays are all in memory together again from its shape. */
  function fill(hash, entry) {
    const value = filledShape(entry.shape, digest => arrays.get(digest).array);
    const held = [];
    for (const array of arraysOf(value)) {
      if (held.includes(array.buffer)) continue;
      held.push(array.buffer);
      countBuffer(array);
    }
    entry.value = value;
    entry.buffers = held;
    if (value !== null && typeof value === 'object') valueHashes.set(value, hash);
  }

  function pin(counted, keys) {
    for (const key of keys) counted.set(key, (counted.get(key) ?? 0) + 1);
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      for (const key of keys) {
        const count = counted.get(key);
        if (count === undefined) continue;
        if (count > 1) counted.set(key, count - 1); else counted.delete(key);
      }
    };
  }

  /**
   * Every value of `hashes` the pool holds, in memory until the returned
   * function is called: its arrays that are out are read back, each once,
   * and checked. Rejects with {@link HistoryValueUnreadable} when one cannot
   * be read; nothing stays loaded then.
   *
   * @param {Iterable<string>} hashes
   * @returns {Promise<() => void>}
   */
  async function load(hashes) {
    const wanted = [...new Set(hashes)].filter(hash => values.has(hash));
    const unpin = pin(loaded, wanted);
    const end = () => {
      unpin();
      settleSoon();
    };
    try {
      for (const hash of wanted) {
        const entry = values.get(hash);
        if (entry === undefined || entry.value !== undefined) continue;
        for (const digest of entry.digests) await bring(digest);
        // Dropped, or put together by another load, while its arrays were read.
        if (values.get(hash) === entry && entry.value === undefined) fill(hash, entry);
      }
    } catch (error) {
      end();
      throw error;
    }
    return end;
  }

  return Object.freeze({
    /** Keep `value`; returns its hash. */
    async put(value) {
      const hash = await hashValue(value);
      released.delete(hash);
      if (values.has(hash)) revive(hash, value); else keep(hash, value);
      return hash;
    },
    /** Keep `value`; returns its hash and whether the pool did not hold it before (`added`). */
    async putNew(value) {
      const hash = await hashValue(value);
      // A value released but still held for a reader comes back as new: nothing refers to it yet.
      const again = released.delete(hash);
      if (values.has(hash)) {
        revive(hash, value);
        return { hash, added: again };
      }
      keep(hash, value);
      return { hash, added: true };
    },
    /** Drop a value nothing refers to (the caller knows): now, or when the last hold ends. */
    release,
    /** Keep every value readable until the returned function is called (a reader across awaits). */
    hold() {
      holds++;
      let ended = false;
      return () => {
        if (ended) return;
        ended = true;
        if (--holds > 0) return;
        for (const hash of released) drop(hash);
        released.clear();
      };
    },
    /** Keep a value whose hash is already known and was checked (a session being loaded). */
    adopt(hash, value) {
      released.delete(hash);
      if (values.has(hash)) revive(hash, value); else keep(hash, value);
    },
    /**
     * Keep values by their shapes, their arrays left where storage has them
     * (a saved state of this browser continued): storage keeps for this pool
     * every array they name that is not in memory, and each is read and
     * checked when a `load` first needs it. Rejects, keeping none, when
     * storage does not have one of them. A shape's hash is the caller's to
     * check (`hashShape`).
     *
     * @param {Iterable<[string, unknown]>} shapes - hash → shape
     */
    async adoptStored(shapes) {
      const list = [...shapes].map(([hash, shape]) => ({ hash, shape, digests: shapeArrays(shape) }));
      const wanted = new Set();
      for (const { digests } of list) {
        for (const digest of digests) {
          const entry = arrays.get(digest);
          if (entry === undefined || (entry.array === null && !entry.held)) wanted.add(digest);
        }
      }
      if (wanted.size > 0) {
        const missing = storage === null || closed ? [...wanted] : await storage.claim([...wanted]);
        if (missing.length > 0) throw Object.assign(new RangeError('A saved history does not hold an array its values name'), { code: 'value-saved-array-missing' });
      }
      for (const digest of wanted) {
        const entry = arrays.get(digest);
        if (entry === undefined) {
          arrays.set(digest, { array: null, bytes: bytesOfDigest(digest), values: new Set(), named: false, held: true, lost: false, used: ++clock, reading: null });
        } else {
          entry.held = true;
          entry.lost = false;
        }
      }
      for (const { hash, shape, digests } of list) {
        released.delete(hash);
        if (values.has(hash)) continue;
        if (digests.length === 0) {
          keep(hash, shape);
          continue;
        }
        values.set(hash, { value: undefined, shape, digests, buffers: [] });
        for (const digest of digests) arrays.get(digest).values.add(hash);
      }
      // An array claimed for a value the pool held already is named by nothing new.
      for (const digest of wanted) settleArray(digest, arrays.get(digest));
    },
    /**
     * The value under `hash`. One with an array out of memory is not read
     * here: `load` it first (a move, a description, a file), or read its
     * `shape` (a comparison).
     */
    get(hash) {
      const entry = values.get(hash);
      if (entry === undefined) throw Object.assign(new RangeError(`The history has no value ${String(hash).slice(0, 12)}`), { code: 'value-pool-no-value' });
      if (entry.value === undefined) {
        throw Object.assign(new RangeError(`The history's value ${String(hash).slice(0, 12)} is kept in this browser's storage: load it before it is read (pool.load)`), { code: 'value-pool-not-loaded' });
      }
      for (const digest of entry.digests) arrays.get(digest).used = ++clock;
      return entry.value;
    },
    /**
     * The shape of the value under `hash` (`shapeOf`): what a comparison
     * reads, whether its arrays are in memory or not.
     */
    shape(hash) {
      const entry = values.get(hash);
      if (entry === undefined) throw Object.assign(new RangeError(`The history has no value ${String(hash).slice(0, 12)}`), { code: 'value-pool-no-value' });
      if (entry.digests.length === 0) return entry.value;
      entry.shape ??= shapeOf(entry.value);
      return entry.shape;
    },
    load,
    /** The value under `hash`, loaded for this one read (the caller holds what it was given). */
    async read(hash) {
      const end = await load([hash]);
      try {
        return this.get(hash);
      } finally {
        end();
      }
    },
    has: hash => values.has(hash),
    hashes: () => [...values.keys()],
    /**
     * Drop every value no hash in `keep` names (while held, once the last
     * hold ends) and, when `keepArrays` is given, every array only step
     * parameters named that no digest in it names.
     *
     * @param {Set<string>} keepHashes
     * @param {Set<string>|null} [keepArrays]
     */
    prune(keepHashes, keepArrays = null) {
      for (const hash of [...values.keys()]) if (!keepHashes.has(hash)) release(hash);
      if (keepArrays === null || holds > 0) return;
      for (const [digest, entry] of [...arrays]) {
        if (!entry.named || keepArrays.has(digest)) continue;
        entry.named = false;
        settleArray(digest, entry);
      }
    },
    /**
     * Keep the typed arrays of each of `list` (the parameters of steps) and
     * answer each as its shape, in order: a step's record names its arrays,
     * the pool holds them. Parameters that hold none are answered as they
     * are; arrays already named (parameters read from a saved state of this
     * browser) are kept where storage has them. An array stays until a
     * `prune` is given digests that leave it out.
     *
     * @param {unknown[]} list
     * @returns {Promise<unknown[]>}
     */
    async keepParams(list) {
      const found = list.map(() => new Set());
      const named = new Set();
      list.forEach((params, index) => arraysOfParams(params, 'params', found[index], named));
      for (const set of found) for (const array of set) await typedArrayDigest(array);
      const wanted = [...named].filter(digest => {
        const entry = arrays.get(digest);
        return entry === undefined || (entry.array === null && !entry.held);
      });
      if (wanted.length > 0) {
        const missing = storage === null || closed ? wanted : await storage.claim(wanted);
        if (missing.length > 0) throw Object.assign(new RangeError('A saved history does not hold an array its steps\' parameters name'), { code: 'value-saved-params-array-missing' });
      }
      for (const digest of wanted) {
        const entry = arrays.get(digest);
        if (entry === undefined) {
          arrays.set(digest, { array: null, bytes: bytesOfDigest(digest), values: new Set(), named: true, held: true, lost: false, used: ++clock, reading: null });
        } else {
          entry.held = true;
          entry.lost = false;
        }
      }
      for (const digest of named) arrays.get(digest).named = true;
      let any = named.size > 0;
      for (const set of found) {
        for (const array of set) {
          arrayEntry(arrayDigests.get(array), array).named = true;
          any = true;
        }
      }
      if (any) settleSoon();
      return list.map((params, index) => (found[index].size === 0 ? params : shapeOf(params)));
    },
    /**
     * Parameters as an action takes them: each array their shape names put
     * back (read from storage when it is out). An array they hold already is
     * left as it is: a step read whole from a file or a saved state holds
     * its own, which this pool has never kept. The caller holds what it was
     * given.
     *
     * @param {unknown} shape
     * @returns {Promise<unknown>}
     */
    async fillParams(shape) {
      const digests = arraysNamedIn(shape);
      if (digests.length === 0) return shape;
      const unpin = pin(filling, digests);
      try {
        for (const digest of digests) await bring(digest);
        return filledShape(shape, digest => arrays.get(digest).array);
      } finally {
        unpin();
        for (const digest of digests) {
          const entry = arrays.get(digest);
          if (entry !== undefined) settleArray(digest, entry);
        }
        settleSoon();
      }
    },
    /**
     * The array under `digest` when it is in memory, null when storage
     * keeps it for this pool, undefined when the pool has none such: what a
     * writer that shares the pool's storage reads (the autosave writes the
     * first and relies on the second).
     *
     * @param {string} digest
     * @returns {ArrayBufferView|null|undefined}
     */
    arrayNow(digest) {
      const entry = arrays.get(digest);
      if (entry === undefined || (entry.array === null && !entry.held)) return undefined;
      return entry.array;
    },
    /** Whether the pool moves arrays out of memory: it has a storage, and that storage has lost nothing. */
    get stores() { return storage !== null && !closed && !broken; },
    /** `shownBy(hashes)`: the history says which values shown state uses now (asked whenever the pool trims). */
    shownBy(hashes) {
      if (typeof hashes !== 'function') throw new ContractError('value-shown-by', 'shownBy needs a function that answers the hashes in use');
      shown = hashes;
    },
    trim,
    /**
     * What shown state uses changed (a step was recorded, the head moved):
     * what it no longer uses may leave memory, in the pool's next task.
     */
    shownChanged: settleSoon,
    /** Room may have been made in storage (a saved state was removed, anywhere): writes are tried again. */
    retryWrites() {
      if (!full) return;
      full = false;
      settleSoon();
    },
    /** Resolves once no settle waits for its task and no write is under way. */
    async settled() {
      while (settling !== null || writing !== null) await (settling ?? writing);
    },
    /**
     * Bytes of the typed arrays in memory (what grows with the data): each
     * buffer once (as its first view counts it), however many values share it. A counter, never a walk.
     */
    byteLength: () => bytes,
    /** Of those, the bytes shown state uses now (what is shown, the head, work under way, what is loaded). */
    inUseBytes() {
      const hashes = inUse();
      return bytesOf(hashes, pinned(hashes));
    },
    /** Where the arrays are: in memory, kept by storage for this pool, moved out, and what storage did. */
    stats() {
      let out = 0;
      let outBytes = 0;
      let held = 0;
      for (const entry of arrays.values()) {
        if (entry.held) held++;
        if (entry.array !== null) continue;
        out++;
        outBytes += entry.bytes;
      }
      return { arrays: arrays.size, inMemoryBytes: bytes, outOfMemory: out, outOfMemoryBytes: outBytes, heldInStorage: held, full, broken, ...counts };
    },
    /**
     * The bytes each of `hashes` adds, in order: the typed arrays it holds
     * in memory that no hash before it held (each buffer counted once, for
     * the first that names it), so they sum to at most `byteLength`. A hash
     * the pool does not hold, or whose arrays are out, adds 0. A walk over
     * the hashes given, made on demand (where the memory goes), never on a
     * write.
     * @param {string[]} hashes
     * @returns {number[]}
     */
    bytesAdded(hashes) {
      const seen = new Set();
      return hashes.map(hash => {
        const entry = values.get(hash);
        if (entry === undefined) return 0;
        let added = 0;
        for (const buffer of entry.buffers) {
          if (seen.has(buffer)) continue;
          seen.add(buffer);
          added += buffers.get(buffer).bytes;
        }
        return added;
      });
    },
    get size() { return values.size; },
    /** The pool's dataset is gone: storage keeps nothing more for it. Resolves when storage was told. */
    async close() {
      if (closed) return;
      closed = true;
      await writing?.catch(() => {});
      if (storage !== null) await storage.close().catch(() => {});
    },
  });
}
