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
 * (`digitPlanOf`, 16 bits at most). A fixed 16-bit digit made every sort
 * walk 65,536 counts a pass whatever its keys: a gene's few hundred entries
 * put in open order cost two such walks a gene (`prefix-column-index.js`
 * `fileOrderedAccess`), 6 s of a 30,000-gene differential expression at 1M
 * cells.
 *
 * The one radix sort of 32-bit keys of the app: the numbers' orders
 * (`numerics/numeric-order.js`) sort their 32-bit keys of float32 values
 * through it too.
 *
 * @module utils/radix-order
 */

import { sameKind } from './large-arrays.js';

/** The widest digit a pass sorts by: 65,536 counts. */
const MAX_DIGIT_BITS = 16;

/**
 * How a sort of `keys` passes over them: the digit width (`bits`) and the
 * largest key (`largest`; no pass above its digits is made). A pass walks
 * the keys twice (counted, then moved) and every digit's count twice
 * (cleared, then summed), so `p` passes over keys of `b` bits cost about
 * `p × (2n + 2^ceil(b / p))`: the fewest-cost `p` is taken, its digit
 * `MAX_DIGIT_BITS` wide at most (a fixed 16-bit digit walked 65,536 counts
 * a pass for a few hundred keys). Keys too many for a digit of
 * `MAX_DIGIT_BITS` to cost more than they do (65,536 and more) take that
 * width with no walk for the largest key: a pass whose digit every key
 * shares moves nothing and is skipped (`digitStarts`). The walk ends at the
 * first key of 32 bits, as no key can be wider (the keys of numbers,
 * `numerics/numeric-order.js`, are that wide wherever one number is not
 * negative). `bits` 0 when every key is 0.
 */
function digitPlanOf(keys) {
  const n = keys.length;
  if (n >= 1 << MAX_DIGIT_BITS) return { bits: MAX_DIGIT_BITS, largest: 0xffffffff };
  let largest = 0;
  for (let i = 0; i < n && largest < 0x80000000; i++) if (keys[i] > largest) largest = keys[i];
  const keyBits = 32 - Math.clz32(largest);
  if (keyBits === 0) return { bits: 0, largest };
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
  return { bits, largest };
}

/**
 * Each digit's count, then its first slot, for the pass under way in this
 * thread (a sort runs to its end before another starts): one table as wide
 * as the widest digit, made once, and every index into it bounded by its
 * width (`& DIGIT_INDEX`), so no pass makes its own and the engine checks no
 * bound for each key it counts or moves (measured: 37_decisions_analysis.md).
 * The same 256 KiB in every thread that sorts, whatever its data.
 */
const COUNTS = new Uint32Array(1 << MAX_DIGIT_BITS);
const DIGIT_INDEX = (1 << MAX_DIGIT_BITS) - 1;

/**
 * Each digit's count of `keys` at `shift` (`mask` wide, `digits` of them)
 * into `COUNTS`, then turned into each digit's first slot; false (and the
 * counts left) when every key has the same digit there, a pass that would
 * move nothing. Each long loop of a sort is a function of its own,
 * optimized on its own: a sort is not left running a later loop in a slower
 * tier when the first one was compiled mid-loop. Each loop runs to a length
 * read once before it.
 */
function digitStarts(keys, shift, mask, digits) {
  const counts = COUNTS;
  const n = keys.length;
  counts.fill(0, 0, digits);
  for (let i = 0; i < n; i++) counts[((keys[i] >>> shift) & mask) & DIGIT_INDEX]++;
  if (counts[((keys[0] >>> shift) & mask) & DIGIT_INDEX] === n) return false;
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
  if (!(keys instanceof Uint32Array)) throw new TypeError('orderByKey keys must be a Uint32Array.');
  const n = keys.length;
  let order = new Uint32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  if (n < 2) return order;
  const { bits, largest } = digitPlanOf(keys);
  if (bits === 0) return order;
  const mask = (1 << bits) - 1;
  let next = null;
  const digits = 1 << bits;
  for (let shift = 0; shift < 32 && largest >>> shift !== 0; shift += bits) {
    if (!digitStarts(keys, shift, mask, digits)) continue;
    next ??= new Uint32Array(n);
    scatterOrder(keys, order, next, shift, mask);
    [order, next] = [next, order];
  }
  return order;
}

/** `keys` and their positions `order` moved into `toKeys`/`toOrder` by each key's digit at `shift` (`digitStarts`). */
function scatterKeysWithOrder(keys, order, toKeys, toOrder, shift, mask) {
  const starts = COUNTS;
  const n = keys.length;
  for (let i = 0; i < n; i++) {
    const key = keys[i];
    const at = starts[((key >>> shift) & mask) & DIGIT_INDEX]++;
    toKeys[at] = key;
    toOrder[at] = order[i];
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
  if (!(keys instanceof Uint32Array)) throw new TypeError('orderByKeyCarried keys must be a Uint32Array.');
  const n = keys.length;
  let order = new Uint32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  if (n < 2) return order;
  const { bits, largest } = digitPlanOf(keys);
  if (bits === 0) return order;
  const mask = (1 << bits) - 1;
  let from = keys;
  let toKeys = null;
  let toOrder = null;
  const digits = 1 << bits;
  for (let shift = 0; shift < 32 && largest >>> shift !== 0; shift += bits) {
    if (!digitStarts(from, shift, mask, digits)) continue;
    toKeys ??= new Uint32Array(n);
    toOrder ??= new Uint32Array(n);
    scatterKeysWithOrder(from, order, toKeys, toOrder, shift, mask);
    [from, toKeys] = [toKeys, from];
    [order, toOrder] = [toOrder, order];
  }
  return order;
}

/**
 * `values` sorted ascending, in place (and returned): the same result as
 * `Uint32Array.prototype.sort`, in sequential radix passes (two for 10M
 * values) and one scratch array instead of a comparison sort (10M values:
 * 239 → 72 ms). Given `scratch` (space for as many values, apart from
 * them: a caller whose output's buffer is free until the sort ends,
 * `numeric-order.js` `sortedAscending`), the sort uses it instead of a new
 * array, and the sorted values are in whichever of the two its last pass
 * wrote: that one is returned, and no pass copies one into the other.
 *
 * @param {Uint32Array} values
 * @param {Uint32Array|null} [scratch]
 * @returns {Uint32Array} `values`, or `scratch` (its first `values.length`)
 */
export function sortUint32(values, scratch = null) {
  if (!(values instanceof Uint32Array)) throw new TypeError('sortUint32 values must be a Uint32Array.');
  const n = values.length;
  if (scratch !== null && (!(scratch instanceof Uint32Array) || scratch.length < n || scratch.buffer === values.buffer)) {
    throw new TypeError('sortUint32 scratch must be a Uint32Array of as many values, apart from them.');
  }
  if (n < 2) return values;
  const { bits, largest } = digitPlanOf(values);
  if (bits === 0) return values;
  const mask = (1 << bits) - 1;
  let from = values;
  let to = scratch === null ? new Uint32Array(n) : scratch.length === n ? scratch : scratch.subarray(0, n);
  const digits = 1 << bits;
  for (let shift = 0; shift < 32 && largest >>> shift !== 0; shift += bits) {
    if (!digitStarts(from, shift, mask, digits)) continue;
    scatterValues(from, to, shift, mask);
    [from, to] = [to, from];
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
  if (!(keys instanceof Uint32Array)) throw new TypeError('sortByKeyWithValues keys must be a Uint32Array.');
  if (!(values instanceof Float32Array || values instanceof Float64Array) || values.length !== keys.length) {
    throw new TypeError('sortByKeyWithValues values must be a Float32Array or Float64Array of one value a key.');
  }
  const n = keys.length;
  if (n < 2) return { keys, values };
  const { bits, largest } = digitPlanOf(keys);
  if (bits === 0) return { keys, values };
  const mask = (1 << bits) - 1;
  let fromKeys = keys;
  let fromValues = values;
  let toKeys = null;
  let toValues = null;
  const digits = 1 << bits;
  for (let shift = 0; shift < 32 && largest >>> shift !== 0; shift += bits) {
    if (!digitStarts(fromKeys, shift, mask, digits)) continue;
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
