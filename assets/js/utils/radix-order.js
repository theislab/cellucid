/**
 * @fileoverview Orders of per-cell integer keys in linear time.
 *
 * Ordering millions of cells by a key through `Array.prototype.sort` with a
 * comparator calls a function O(n log n) times (seconds at 10M cells) and,
 * on arrays of pairs, holds a JavaScript object per cell. A stable
 * least-significant-digit radix sort of 32-bit keys is a few sequential
 * passes over the keys and one `Uint32Array` beside them.
 *
 * Each pass counts the keys by one digit, so it walks the keys and every
 * digit's count: the digit is as wide as costs least for the keys sorted
 * (`digitBitsOf`, 16 bits at most): a fixed 16-bit digit would walk 65,536
 * counts a pass whatever the keys, twice for each gene's few hundred entries
 * a differential expression puts in open order (`prefix-column-index.js`
 * `fileOrderedAccess`; measured: 23_decisions_partial_reading.md).
 *
 * The one radix sort of 32-bit keys of the app: the numbers' orders
 * (`numerics/numeric-order.js`) sort their 32-bit keys of float32 values
 * through it too.
 *
 * @module utils/radix-order
 */

import { sameKind } from './large-arrays.js';
import { ContractError } from './errors.js';

/** The widest digit a pass sorts by: 65,536 counts. */
const MAX_DIGIT_BITS = 16;

/**
 * How a sort of `keys[from, to)` passes over them, in two numbers so that
 * finding them makes nothing: the largest key (`largestKey`; no pass above
 * its digits is made) and the digit width (`digitBitsOf`). A pass walks the
 * keys twice (counted, then moved) and every digit's count twice (cleared,
 * then summed), so `p` passes over keys of `b` bits cost about
 * `p × (2n + 2^ceil(b / p))`: the fewest-cost `p` is taken, its digit
 * `MAX_DIGIT_BITS` wide at most (a fixed 16-bit digit would walk 65,536
 * counts a pass for a few hundred keys). Keys too many for a digit of
 * `MAX_DIGIT_BITS` to cost more than they do (65,536 and more) take that
 * width with no walk for the largest key: a pass whose digit every key
 * shares moves nothing and is skipped (`digitStarts`). The walk ends at the
 * first key of 32 bits, as no key can be wider (the keys of numbers,
 * `numerics/numeric-order.js`, are that wide wherever one number is not
 * negative). The width is 0 when every key is 0.
 */
function largestKey(keys, from, to) {
  if (to - from >= 1 << MAX_DIGIT_BITS) return 0xffffffff;
  let largest = 0;
  for (let i = from; i < to && largest < 0x80000000; i++) if (keys[i] > largest) largest = keys[i];
  return largest;
}

/** The digit width of a sort of `n` keys up to `largest` (`largestKey`). */
function digitBitsOf(n, largest) {
  const keyBits = 32 - Math.clz32(largest);
  if (keyBits === 0) return 0;
  let bits = Math.min(keyBits, MAX_DIGIT_BITS);
  let cost = Math.ceil(keyBits / bits) * (2 * n + 2 ** bits);
  for (let passes = Math.ceil(keyBits / bits) + 1; passes <= keyBits; passes++) {
    const width = Math.ceil(keyBits / passes);
    const passCost = passes * (2 * n + 2 ** width);
    if (passCost < cost) {
      cost = passCost;
      bits = width;
    }
  }
  return bits;
}

/**
 * Each digit's count, then its first slot, for the pass under way in this
 * thread (a pass runs to its end before another starts): one table as wide
 * as the widest digit, made once, and every index into it bounded by its
 * width (`& DIGIT_INDEX`), so no pass makes its own and the engine checks no
 * bound for each key it counts or moves (measured: 37_decisions_analysis.md).
 * The same 256 KiB in every thread that sorts, whatever its data.
 */
const COUNTS = new Uint32Array(1 << MAX_DIGIT_BITS);
const DIGIT_INDEX = (1 << MAX_DIGIT_BITS) - 1;

/**
 * Each digit's count of `keys[from, to)` at `shift` (`mask` wide, `digits`
 * of them) into `COUNTS`, then turned into each digit's first slot, counted
 * from the range's start; false (and the counts left) when every key has
 * the same digit there, a pass that would move nothing. Each long loop of a
 * sort is a function of its own, optimized on its own: a sort is not left
 * running a later loop in a slower tier when the first one was compiled
 * mid-loop. Each loop runs to a bound read once before it.
 */
function digitStarts(keys, from, to, shift, mask, digits) {
  const counts = COUNTS;
  counts.fill(0, 0, digits);
  for (let i = from; i < to; i++) counts[((keys[i] >>> shift) & mask) & DIGIT_INDEX]++;
  if (counts[((keys[from] >>> shift) & mask) & DIGIT_INDEX] === to - from) return false;
  let sum = 0;
  for (let digit = 0; digit < digits; digit++) {
    const count = counts[digit & DIGIT_INDEX];
    counts[digit & DIGIT_INDEX] = sum;
    sum += count;
  }
  return true;
}

/** `order` (indexes of `keys`) moved into `next` by their keys' digit at `shift` (`digitStarts`). */
function scatterOrder(keys, order, next, shift, mask) {
  const starts = COUNTS;
  const n = order.length;
  for (let i = 0; i < n; i++) {
    const index = order[i];
    next[starts[((keys[index] >>> shift) & mask) & DIGIT_INDEX]++] = index;
  }
}

/** `from` moved into `to` by each value's digit at `shift` (`digitStarts`). */
function scatterValues(from, to, shift, mask) {
  const starts = COUNTS;
  const n = from.length;
  for (let i = 0; i < n; i++) {
    const value = from[i];
    to[starts[((value >>> shift) & mask) & DIGIT_INDEX]++] = value;
  }
}

/**
 * The stable order of `keys` ascending: `order[k]` is the index of the k-th
 * smallest key, equal keys in index order. A pass whose digit every key
 * shares is skipped.
 *
 * @param {Uint32Array} keys - Unsigned 32-bit keys
 * @returns {Uint32Array}
 */
export function orderByKey(keys) {
  if (!(keys instanceof Uint32Array)) throw new ContractError('radix-keys', 'orderByKey keys must be a Uint32Array.');
  const n = keys.length;
  let order = new Uint32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  if (n < 2) return order;
  const largest = largestKey(keys, 0, n);
  const bits = digitBitsOf(n, largest);
  if (bits === 0) return order;
  const mask = (1 << bits) - 1;
  let next = null;
  const digits = 1 << bits;
  for (let shift = 0; shift < 32 && largest >>> shift !== 0; shift += bits) {
    if (!digitStarts(keys, 0, n, shift, mask, digits)) continue;
    next ??= new Uint32Array(n);
    scatterOrder(keys, order, next, shift, mask);
    [order, next] = [next, order];
  }
  return order;
}

/**
 * `n` keys from `keys[keysAt]` and their positions from `order[orderAt]`
 * moved into `toKeys` from `toKeysAt` and `toOrder` from `toOrderAt` by each
 * key's digit at `shift` (`digitStarts`).
 */
function scatterKeysWithOrder(keys, keysAt, order, orderAt, n, toKeys, toKeysAt, toOrder, toOrderAt, shift, mask) {
  const starts = COUNTS;
  for (let i = 0; i < n; i++) {
    const key = keys[keysAt + i];
    const at = starts[((key >>> shift) & mask) & DIGIT_INDEX]++;
    toKeys[toKeysAt + at] = key;
    toOrder[toOrderAt + at] = order[orderAt + i];
  }
}

/**
 * The order `orderByKey` gives, made by moving each key with its position
 * on every pass, so every pass reads the keys in sequence, where
 * `orderByKey` reads them through the order: a read that misses the
 * processor's caches once the keys outgrow them, and the less memory moved
 * while they fit. The numbers' order (`numerics/numeric-order.js`
 * `ascendingOrder`, the analyses' ranks over every cell) is made so
 * (measured: 37_decisions_analysis.md). `keys` are the sort's own: what
 * they hold afterwards is not said.
 *
 * @param {Uint32Array} keys - Unsigned 32-bit keys, consumed
 * @returns {Uint32Array}
 */
export function orderByKeyCarried(keys) {
  if (!(keys instanceof Uint32Array)) throw new ContractError('radix-keys', 'orderByKeyCarried keys must be a Uint32Array.');
  const n = keys.length;
  let order = new Uint32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  if (n < 2) return order;
  const largest = largestKey(keys, 0, n);
  const bits = digitBitsOf(n, largest);
  if (bits === 0) return order;
  const mask = (1 << bits) - 1;
  let from = keys;
  let toKeys = null;
  let toOrder = null;
  const digits = 1 << bits;
  for (let shift = 0; shift < 32 && largest >>> shift !== 0; shift += bits) {
    if (!digitStarts(from, 0, n, shift, mask, digits)) continue;
    toKeys ??= new Uint32Array(n);
    toOrder ??= new Uint32Array(n);
    scatterKeysWithOrder(from, 0, order, 0, n, toKeys, 0, toOrder, 0, shift, mask);
    [from, toKeys] = [toKeys, from];
    [order, toOrder] = [toOrder, order];
  }
  return order;
}

/**
 * Keys `keys[from, to)` sorted ascending in place, each of `order[from, to)`
 * moved with its key, equal keys keeping their order: `orderByKeyCarried`'s
 * passes over a range of arrays the caller holds, the other half of each
 * pass in `spareKeys` from `spareKeysAt` and `spareOrder` from
 * `spareOrderAt` (`to − from` values each, apart from the range), whose
 * contents afterwards are not said. It makes nothing, so a unit of a kernel
 * program sorts so as often as it runs (`numerics/engine/README.md`, the
 * rules a unit obeys): the space tree's order (`numerics/programs/space-tree.js`).
 *
 * @param {Uint32Array} keys
 * @param {Int32Array|Uint32Array} order
 * @param {number} from
 * @param {number} to
 * @param {Uint32Array} spareKeys
 * @param {number} spareKeysAt
 * @param {Int32Array|Uint32Array} spareOrder
 * @param {number} spareOrderAt
 */
export function sortRangeCarried(keys, order, from, to, spareKeys, spareKeysAt, spareOrder, spareOrderAt) {
  const n = to - from;
  if (n < 2) return;
  const largest = largestKey(keys, from, to);
  const bits = digitBitsOf(n, largest);
  if (bits === 0) return;
  const mask = (1 << bits) - 1;
  const digits = 1 << bits;
  // Where the keys are: true in the range, false in the spare halves.
  let inRange = true;
  for (let shift = 0; shift < 32 && largest >>> shift !== 0; shift += bits) {
    if (inRange) {
      if (!digitStarts(keys, from, to, shift, mask, digits)) continue;
      scatterKeysWithOrder(keys, from, order, from, n, spareKeys, spareKeysAt, spareOrder, spareOrderAt, shift, mask);
    } else {
      if (!digitStarts(spareKeys, spareKeysAt, spareKeysAt + n, shift, mask, digits)) continue;
      scatterKeysWithOrder(spareKeys, spareKeysAt, spareOrder, spareOrderAt, n, keys, from, order, from, shift, mask);
    }
    inRange = !inRange;
  }
  if (inRange) return;
  for (let i = 0; i < n; i++) {
    keys[from + i] = spareKeys[spareKeysAt + i];
    order[from + i] = spareOrder[spareOrderAt + i];
  }
}

/**
 * `values` sorted ascending, in place (and returned): the same result as
 * `Uint32Array.prototype.sort`, in sequential radix passes (two for 10M
 * values) and one scratch array instead of a comparison sort, which is the
 * slower (measured: 37_decisions_analysis.md). Given `scratch` (space for as
 * many values, apart from them: a caller whose output's buffer is free until
 * the sort ends, `numeric-order.js` `sortedAscendingSteps`), the sort uses it
 * instead of a new array, and the sorted values are in whichever of the two
 * its last pass wrote: that one is returned, and no pass copies one into the
 * other.
 *
 * @param {Uint32Array} values
 * @param {Uint32Array|null} [scratch]
 * @returns {Uint32Array} `values`, or `scratch` (its first `values.length`)
 */
export function sortUint32(values, scratch = null) {
  const steps = sortUint32Steps(values, scratch);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

/**
 * `sortUint32` as steps, one a pass. A pass is never cut: its counts are the
 * thread's one table (`COUNTS`), which another sort may use between two steps.
 *
 * @param {Uint32Array} values
 * @param {Uint32Array|null} [scratch]
 * @returns {Generator<void, Uint32Array, void>}
 */
export function* sortUint32Steps(values, scratch = null) {
  if (!(values instanceof Uint32Array)) throw new ContractError('radix-values', 'sortUint32 values must be a Uint32Array.');
  const n = values.length;
  if (scratch !== null && (!(scratch instanceof Uint32Array) || scratch.length < n || scratch.buffer === values.buffer)) {
    throw new ContractError('radix-scratch', 'sortUint32 scratch must be a Uint32Array of as many values, apart from them.');
  }
  if (n < 2) return values;
  const largest = largestKey(values, 0, n);
  const bits = digitBitsOf(n, largest);
  if (bits === 0) return values;
  const mask = (1 << bits) - 1;
  let from = values;
  let to = scratch === null ? new Uint32Array(n) : scratch.length === n ? scratch : scratch.subarray(0, n);
  const digits = 1 << bits;
  for (let shift = 0; shift < 32 && largest >>> shift !== 0; shift += bits) {
    if (!digitStarts(from, 0, n, shift, mask, digits)) continue;
    scatterValues(from, to, shift, mask);
    [from, to] = [to, from];
    yield;
  }
  if (from !== values && scratch === null) values.set(from);
  return scratch === null ? values : from;
}

/** `keys` and their `values` moved into `toKeys`/`toValues` by each key's digit at `shift` (`digitStarts`). */
function scatterPairs(keys, values, toKeys, toValues, shift, mask) {
  const starts = COUNTS;
  const n = keys.length;
  for (let i = 0; i < n; i++) {
    const key = keys[i];
    const at = starts[((key >>> shift) & mask) & DIGIT_INDEX]++;
    toKeys[at] = key;
    toValues[at] = values[i];
  }
}

/**
 * `keys` sorted ascending in place, each of `values` moved with its key
 * (equal keys keep their order); both returned. What `orderByKey` and a
 * gather of both by the order give, without the order: a gene's entries
 * put in open order (`prefix-column-index.js`) are two arrays, sorted where
 * they are.
 *
 * @param {Uint32Array} keys
 * @param {Float32Array|Float64Array} values - As many as `keys`
 * @returns {{keys: Uint32Array, values: Float32Array|Float64Array}}
 */
export function sortByKeyWithValues(keys, values) {
  if (!(keys instanceof Uint32Array)) throw new ContractError('radix-keys', 'sortByKeyWithValues keys must be a Uint32Array.');
  if (!(values instanceof Float32Array || values instanceof Float64Array) || values.length !== keys.length) {
    throw new ContractError('radix-carried-values', 'sortByKeyWithValues values must be a Float32Array or Float64Array of one value a key.');
  }
  const n = keys.length;
  if (n < 2) return { keys, values };
  const largest = largestKey(keys, 0, n);
  const bits = digitBitsOf(n, largest);
  if (bits === 0) return { keys, values };
  const mask = (1 << bits) - 1;
  let fromKeys = keys;
  let fromValues = values;
  let toKeys = null;
  let toValues = null;
  const digits = 1 << bits;
  for (let shift = 0; shift < 32 && largest >>> shift !== 0; shift += bits) {
    if (!digitStarts(fromKeys, 0, n, shift, mask, digits)) continue;
    toKeys ??= new Uint32Array(n);
    toValues ??= sameKind(values, n);
    scatterPairs(fromKeys, fromValues, toKeys, toValues, shift, mask);
    [fromKeys, toKeys] = [toKeys, fromKeys];
    [fromValues, toValues] = [toValues, fromValues];
  }
  if (fromKeys !== keys) {
    keys.set(fromKeys);
    values.set(fromValues);
  }
  return { keys, values };
}
