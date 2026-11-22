/**
 * Orders of numbers in linear time: a sorted copy (`sortedAscending`), the
 * permutation that sorts (`ascendingOrder`), and the radix sort of 64-bit
 * keys beneath them (`radixSort64`).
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
 * the largest). Integer keys of cells are ordered by `utils/radix-order.js`,
 * and the kernels' sorts in place are `order-stats.js`'s.
 *
 * @module numerics/numeric-order
 */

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
 * Stable least-significant-digit radix sort of 32-bit keys, carrying an
 * optional payload. Digits every key shares are skipped.
 *
 * @param {Uint32Array} keys - Reordered or replaced; use the returned arrays
 * @param {Uint32Array|null} payload
 * @param {Uint32Array|null} [scratch] - Key-sized space the sort may use
 * @returns {{keys: Uint32Array, payload: Uint32Array|null}} `keys` is either
 *   the given keys array or the scratch array
 */
function radixSort32(keys, payload, scratch = null) {
  const n = keys.length;
  let fromKeys = keys;
  /** @type {Uint32Array} */
  let toKeys = scratch ?? new Uint32Array(n);
  let fromPayload = payload;
  /** @type {Uint32Array|null} */
  let toPayload = payload === null ? null : new Uint32Array(n);
  const counts = new Uint32Array(2048);
  for (let shift = 0; shift < 32; shift += 11) {
    const mask = shift === 22 ? 0x3ff : 0x7ff;
    counts.fill(0);
    for (let i = 0; i < n; i++) counts[(fromKeys[i] >>> shift) & mask]++;
    if (counts[(fromKeys[0] >>> shift) & mask] === n) continue;
    let total = 0;
    for (let digit = 0; digit <= mask; digit++) {
      const count = counts[digit];
      counts[digit] = total;
      total += count;
    }
    if (fromPayload === null) {
      for (let i = 0; i < n; i++) {
        const key = fromKeys[i];
        toKeys[counts[(key >>> shift) & mask]++] = key;
      }
    } else {
      for (let i = 0; i < n; i++) {
        const key = fromKeys[i];
        const at = counts[(key >>> shift) & mask]++;
        toKeys[at] = key;
        toPayload[at] = fromPayload[i];
      }
      const swapPayload = fromPayload;
      fromPayload = toPayload;
      toPayload = swapPayload;
    }
    const swapKeys = fromKeys;
    fromKeys = toKeys;
    toKeys = swapKeys;
  }
  return { keys: fromKeys, payload: fromPayload };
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
    const keys = radixSort32(float32Keys(values), null, scratch).keys;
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
  if (holdsFloat32Values(values)) {
    return radixSort32(float32Keys(values), indices).payload;
  }
  const { lo, hi } = float64Keys(values);
  return radixSort64(lo, hi, indices).payload;
}
