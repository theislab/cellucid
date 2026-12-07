/**
 * Orders of numbers in linear time: a sorted copy (`sortedAscending`), the
 * permutation that sorts (`ascendingOrder`), and the radix sort of 64-bit
 * keys beneath them (`radixSort64`); and the average ranks of values from
 * their order (`ranksWithTies`).
 *
 * A comparison sort (the engine's native numeric sort for a sorted copy, an
 * index sort driven by a JavaScript comparator for ranks) is O(n log n), and
 * the comparator form runs a callback per comparison: seconds for the ranks
 * of a million distinct values (measured: 37_decisions_analysis.md). So every
 * order statistic, rank and sorted copy of the analyses, and the latent
 * outliers' quantiles, comes from a radix pass instead, but for the short
 * ones the native sort orders faster.
 *
 * An IEEE-754 number maps to an unsigned key whose unsigned order is the
 * number's numeric order (flip every bit of a negative, set the sign bit of a
 * positive), so a least-significant-digit radix sort orders numbers in a
 * fixed number of linear passes. The order it produces is exactly the native
 * numeric sort's: ascending, -0 before +0 (their keys are adjacent and
 * distinct), and NaN last (every NaN is given the canonical quiet-NaN key,
 * the largest). The 32-bit keys of float32 values are sorted by the app's one
 * radix sort of 32-bit keys (`utils/radix-order.js`, which orders the
 * integer keys of cells too); the 64-bit keys of other values by
 * `radixSort64`, here. The kernels' sorts in place are `order-stats.js`'s.
 *
 * @module numerics/numeric-order
 */

import { orderByKeyCarried, sortRangeCarried, sortUint32 } from '../utils/radix-order.js';

/**
 * Below this many values an index permutation is ordered through a comparator
 * at least as fast as by radix.
 */
const RADIX_MIN_LENGTH = 1024;

/**
 * From these lengths on a sorted copy (`sortedAscending`) comes from the radix
 * pass, below them from the engine's native numeric sort: of values that are
 * exactly float32 (32-bit keys, two passes), and of any others (64-bit keys,
 * four passes). Each is the shortest length at which the radix pass, its code
 * optimized, takes no longer in the slowest of Chromium, Firefox and WebKit
 * than the native sort takes in the slowest of them, so the app's slowest
 * browser is the faster for it (measured: 37_decisions_analysis.md).
 */
const RADIX_SORT_MIN_LENGTH_32 = 512;
const RADIX_SORT_MIN_LENGTH_64 = 12288;

const SIGN_BIT = 0x80000000;

const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

/** One double and its two words, where a value's key is read (`ascendingOrderInto`): made once, at load. */
const DOUBLE = new Float64Array(1);
const DOUBLE_WORDS = new Uint32Array(DOUBLE.buffer);
const LOW_WORD = LITTLE_ENDIAN ? 0 : 1;
const HIGH_WORD = 1 - LOW_WORD;

/**
 * Whether every value is exactly a float32 number (or NaN), so 32-bit keys
 * order it without loss.
 * @param {ArrayLike<number>} values
 */
function holdsFloat32Values(values) {
  if (
    values instanceof Float32Array ||
    values instanceof Int8Array ||
    values instanceof Uint8Array ||
    values instanceof Uint8ClampedArray ||
    values instanceof Int16Array ||
    values instanceof Uint16Array
  ) {
    return true;
  }
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    if (Math.fround(value) !== value && value === value) return false;
  }
  return true;
}

/**
 * Order-preserving 32-bit keys of float32-exact values.
 * @param {ArrayLike<number>} values
 * @returns {Uint32Array}
 */
function float32Keys(values) {
  const n = values.length;
  const floats = new Float32Array(n);
  if (values instanceof Float32Array) floats.set(values);
  else for (let i = 0; i < n; i++) floats[i] = values[i];
  const keys = new Uint32Array(floats.buffer);
  for (let i = 0; i < n; i++) {
    let bits = keys[i];
    if ((bits & 0x7fffffff) > 0x7f800000) bits = 0x7fc00000;
    keys[i] = (bits & SIGN_BIT) ? ~bits : (bits | SIGN_BIT);
  }
  return keys;
}

/**
 * Order-preserving 64-bit keys, as separate low and high words.
 * @param {ArrayLike<number>} values
 * @returns {{lo: Uint32Array, hi: Uint32Array}}
 */
function float64Keys(values) {
  const n = values.length;
  const doubles = new Float64Array(n);
  if (values instanceof Float64Array) doubles.set(values);
  else for (let i = 0; i < n; i++) doubles[i] = values[i];
  const words = new Uint32Array(doubles.buffer);
  const lo = new Uint32Array(n);
  const hi = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let low = words[2 * i];
    let high = words[2 * i + 1];
    const magnitude = high & 0x7fffffff;
    if (magnitude > 0x7ff00000 || (magnitude === 0x7ff00000 && low !== 0)) {
      high = 0x7ff80000;
      low = 0;
    }
    if (high & SIGN_BIT) {
      hi[i] = ~high;
      lo[i] = ~low;
    } else {
      hi[i] = high | SIGN_BIT;
      lo[i] = low;
    }
  }
  return { lo, hi };
}

/**
 * Stable least-significant-digit radix sort of 64-bit keys (16-bit digits),
 * carrying an optional payload. Digits every key shares are skipped. The keys
 * are unsigned: `hi` is the more significant word.
 *
 * @param {Uint32Array} lo
 * @param {Uint32Array} hi
 * @param {Uint32Array|null} payload
 * @returns {{lo: Uint32Array, hi: Uint32Array, payload: Uint32Array|null}}
 */
export function radixSort64(lo, hi, payload) {
  const n = lo.length;
  const counts = new Uint32Array(4 * 65536);
  for (let i = 0; i < n; i++) {
    const low = lo[i];
    const high = hi[i];
    counts[low & 0xffff]++;
    counts[65536 + (low >>> 16)]++;
    counts[131072 + (high & 0xffff)]++;
    counts[196608 + (high >>> 16)]++;
  }
  let fromLo = lo;
  let fromHi = hi;
  let fromPayload = payload;
  /** @type {Uint32Array} */
  let toLo = new Uint32Array(n);
  /** @type {Uint32Array} */
  let toHi = new Uint32Array(n);
  /** @type {Uint32Array|null} */
  let toPayload = payload === null ? null : new Uint32Array(n);
  for (let pass = 0; pass < 4; pass++) {
    const base = pass * 65536;
    const digitWord = pass < 2 ? fromLo : fromHi;
    const shift = pass % 2 === 0 ? 0 : 16;
    if (counts[base + ((digitWord[0] >>> shift) & 0xffff)] === n) continue;
    let total = 0;
    for (let digit = 0; digit < 65536; digit++) {
      const count = counts[base + digit];
      counts[base + digit] = total;
      total += count;
    }
    for (let i = 0; i < n; i++) {
      const at = counts[base + ((digitWord[i] >>> shift) & 0xffff)]++;
      toLo[at] = fromLo[i];
      toHi[at] = fromHi[i];
      if (fromPayload !== null) toPayload[at] = fromPayload[i];
    }
    let swap = fromLo; fromLo = toLo; toLo = swap;
    swap = fromHi; fromHi = toHi; toHi = swap;
    if (fromPayload !== null) {
      swap = fromPayload; fromPayload = toPayload; toPayload = swap;
    }
  }
  return { lo: fromLo, hi: fromHi, payload: fromPayload };
}

/**
 * The values sorted ascending into a new Float64Array — exactly
 * `Float64Array.from(values).sort()`: numeric order, -0 before +0, NaN last —
 * in linear time.
 *
 * @param {ArrayLike<number>} values
 * @returns {Float64Array}
 */
export function sortedAscending(values) {
  const n = values.length;
  const float32 = LITTLE_ENDIAN && n >= RADIX_SORT_MIN_LENGTH_32 && holdsFloat32Values(values);
  if (!LITTLE_ENDIAN || n < (float32 ? RADIX_SORT_MIN_LENGTH_32 : RADIX_SORT_MIN_LENGTH_64)) {
    const copy = new Float64Array(n);
    for (let i = 0; i < n; i++) copy[i] = values[i];
    return copy.sort();
  }
  const sorted = new Float64Array(n);
  if (float32) {
    // The output's first half is the sort's scratch space. When the sorted
    // keys end there, they are decoded in place from the last to the first:
    // value i overwrites key slots 2i and 2i+1, which are read already.
    const scratch = new Uint32Array(sorted.buffer, 0, n);
    const keys = sortUint32(float32Keys(values), scratch);
    const bits = new Uint32Array(1);
    const float = new Float32Array(bits.buffer);
    if (keys === scratch) {
      for (let i = n - 1; i >= 0; i--) {
        const key = keys[i];
        bits[0] = (key & SIGN_BIT) ? (key ^ SIGN_BIT) : ~key;
        sorted[i] = float[0];
      }
    } else {
      for (let i = 0; i < n; i++) {
        const key = keys[i];
        bits[0] = (key & SIGN_BIT) ? (key ^ SIGN_BIT) : ~key;
        sorted[i] = float[0];
      }
    }
    return sorted;
  }
  const { lo, hi } = float64Keys(values);
  const ordered = radixSort64(lo, hi, null);
  const words = new Uint32Array(sorted.buffer);
  for (let i = 0; i < n; i++) {
    const high = ordered.hi[i];
    if (high & SIGN_BIT) {
      words[2 * i] = ordered.lo[i];
      words[2 * i + 1] = high ^ SIGN_BIT;
    } else {
      words[2 * i] = ~ordered.lo[i];
      words[2 * i + 1] = ~high;
    }
  }
  return sorted;
}

/**
 * The permutation that orders the values ascending, in linear time.
 *
 * `order[k]` is the index of the k-th smallest value. The order is the native
 * numeric sort's (-0 before +0, NaN last), and values that are otherwise equal
 * keep their index order, so the permutation is fully determined by the input.
 *
 * @param {ArrayLike<number>} values
 * @returns {Uint32Array}
 */
export function ascendingOrder(values) {
  const n = values.length;
  if (LITTLE_ENDIAN && n >= RADIX_MIN_LENGTH && holdsFloat32Values(values)) return orderByKeyCarried(float32Keys(values));
  const indices = new Uint32Array(n);
  for (let i = 0; i < n; i++) indices[i] = i;
  if (n < RADIX_MIN_LENGTH || !LITTLE_ENDIAN) {
    return indices.sort((a, b) => {
      const x = values[a];
      const y = values[b];
      if (x < y) return -1;
      if (x > y) return 1;
      if (x !== x) return y !== y ? a - b : 1;
      if (y !== y) return -1;
      if (x === 0) {
        const negativeX = Object.is(x, -0);
        if (negativeX !== Object.is(y, -0)) return negativeX ? -1 : 1;
      }
      return a - b;
    });
  }
  const { lo, hi } = float64Keys(values);
  return radixSort64(lo, hi, indices).payload;
}

/**
 * The lengths of the two arrays `ascendingOrderInto` takes for `count`
 * values: `order` twice `count`, `keys` three times.
 *
 * @param {number} count
 * @returns {{order: number, keys: number}}
 */
export const ascendingOrderScratch = count => ({ order: 2 * count, keys: 3 * count });

/**
 * The permutation that orders `values[valuesAt … valuesAt + count)`
 * ascending, as `ascendingOrder` orders them (-0 before +0, NaN last, equal
 * values by position), left in `order[0 … count)`: the same linear-time
 * radix order, in arrays the caller hands, so a kernel's unit orders as
 * often as it runs and makes nothing. Each value's 64-bit key is sorted a
 * word at a time by the app's one radix sort of 32-bit keys
 * (`utils/radix-order.js` `sortRangeCarried`), stable: the low words, then
 * the high words carried in the low words' order. `order[count … 2·count)`
 * and `keys[0 … 3·count)` are its scratch (`ascendingOrderScratch`).
 *
 * @param {ArrayLike<number>} values
 * @param {number} valuesAt
 * @param {number} count
 * @param {Uint32Array} order
 * @param {Uint32Array} keys
 */
export function ascendingOrderInto(values, valuesAt, count, order, keys) {
  const high = 2 * count;
  for (let i = 0; i < count; i++) {
    order[i] = i;
    DOUBLE[0] = values[valuesAt + i];
    let low = DOUBLE_WORDS[LOW_WORD];
    let word = DOUBLE_WORDS[HIGH_WORD];
    const magnitude = word & 0x7fffffff;
    if (magnitude > 0x7ff00000 || (magnitude === 0x7ff00000 && low !== 0)) {
      word = 0x7ff80000;
      low = 0;
    }
    if (word & SIGN_BIT) {
      keys[i] = ~low;
      keys[high + i] = ~word;
    } else {
      keys[i] = low;
      keys[high + i] = word | SIGN_BIT;
    }
  }
  sortRangeCarried(keys, order, 0, count, keys, count, order, count);
  // The high words in the low words' order, then sorted carrying it.
  for (let i = 0; i < count; i++) keys[i] = keys[high + order[i]];
  sortRangeCarried(keys, order, 0, count, keys, count, order, count);
}

/**
 * The average ranks of `count` values from their ascending order, and the
 * tie term `Σ (t³ − t)` over the blocks of equal values.
 *
 * `order[from … from + count)` holds the positions `0 … count − 1` ordered
 * by `values[position]`, equal values in any order among themselves
 * (`ascendingOrder`, or `order-stats.js` `orderByKey` in a kernel's own
 * buffers). A block of equal values (-0 with +0) at places `a + 1 … a + t`
 * has the average rank `(2a + t + 1) / 2`, written to
 * `ranks[ranksAt + position]`: integers or exact halves far below 2^53, so
 * no average of the ranks is approximated.
 *
 * The tie term is summed over the blocks in the order their first value
 * occurs in `values` (the order a `Map` keyed by value enumerates them, as
 * the analyses' tabulated ranks sum it: `math-utils.js`
 * `computeRanksWithTies`). While every partial sum is an exact integer
 * (at most 2^53) the order of the additions cannot change it; past that, a
 * block of more than about 208,000 equal values, it is summed again in
 * that order, each block's first position marked in `ranks` meanwhile, so
 * nothing is made.
 *
 * Values must be finite.
 *
 * @param {ArrayLike<number>} values - Indexed by position
 * @param {ArrayLike<number>} order
 * @param {number} from
 * @param {number} count
 * @param {Float64Array} ranks
 * @param {number} ranksAt
 * @returns {number} The tie term
 */
export function ranksWithTies(values, order, from, count, ranks, ranksAt) {
  let tieTerm = 0;
  for (let i = 0; i < count;) {
    const value = values[order[from + i]];
    let j = i + 1;
    while (j < count && values[order[from + j]] === value) j++;
    const average = (i + j + 1) / 2;
    for (let k = i; k < j; k++) ranks[ranksAt + order[from + k]] = average;
    const size = j - i;
    if (size > 1) tieTerm += size * size * size - size;
    i = j;
  }
  if (tieTerm <= Number.MAX_SAFE_INTEGER) return tieTerm;
  // Each block of two or more values marks its first position with its first place, negated past 0.
  for (let i = 0; i < count;) {
    const value = values[order[from + i]];
    let first = order[from + i];
    let j = i + 1;
    for (; j < count && values[order[from + j]] === value; j++) if (order[from + j] < first) first = order[from + j];
    if (j - i > 1) ranks[ranksAt + first] = -(i + 1);
    i = j;
  }
  // The blocks in the order of their first positions: each block's size read off the order from its first place.
  tieTerm = 0;
  for (let position = 0; position < count; position++) {
    const mark = ranks[ranksAt + position];
    if (mark > 0) continue;
    const i = -mark - 1;
    const value = values[order[from + i]];
    let j = i + 1;
    while (j < count && values[order[from + j]] === value) j++;
    const size = j - i;
    tieTerm += size * size * size - size;
    ranks[ranksAt + position] = (i + j + 1) / 2;
  }
  return tieTerm;
}
