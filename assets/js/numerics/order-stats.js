/**
 * @fileoverview Order statistics: a median selected in place, the median
 * absolute deviation (unscaled, and scaled to a normal's standard
 * deviation), a quantile and a percentile interpolated linearly between
 * order statistics, and the order of keys from largest to smallest.
 *
 * One implementation each, for the kernels (which import only `numerics/`)
 * and for the app's statistics alike. Every answer is one number however it
 * is found: a selection, an interpolation of two order statistics or a sort
 * under a total order gives the same bits in every engine, with only
 * comparisons and `+ − × ÷`.
 *
 * @module numerics/order-stats
 */

/**
 * The normal distribution's third quartile, `Φ⁻¹(3/4)`: the median absolute
 * deviation of a normal sample divided by it estimates the sample's standard
 * deviation (statsmodels' `robust.mad` default `c`).
 */
export const MAD_NORMAL = 0.6744897501960817;

/**
 * Moves the entry of rank `at − from` (0 the smallest) of the `count` entries of `values` from `from` to its place
 * `at`, no larger entry before it and no smaller one after (Hoare's selection, expected linear).
 */
export function selectInPlace(values, count, from, at) {
  let low = from;
  let high = from + count - 1;
  while (low < high) {
    const pivot = values[(low + high) >>> 1];
    let i = low;
    let j = high;
    while (i <= j) {
      while (values[i] < pivot) i++;
      while (values[j] > pivot) j--;
      if (i <= j) {
        const swap = values[i];
        values[i] = values[j];
        values[j] = swap;
        i++;
        j--;
      }
    }
    if (at <= j) high = j;
    else if (at >= i) low = i;
    else break;
  }
  return values[at];
}

/**
 * Median of the `count` entries of `values` from `from` (the first `count`
 * by default), reordering them.
 *
 * A median is two order statistics, and an order statistic is one number
 * however it is found, so selecting it in place returns exactly what sorting
 * and indexing return, without a comparator call per comparison. The even
 * case averages the same two values in the same order as numpy's and R's
 * `median`: the largest of the lower half, then the selected middle.
 *
 * @param {Float64Array} values - Finite values; the `count` from `from` are used
 * @param {number} count
 * @param {number} [from] - Where the entries begin (a region of a caller's work)
 * @returns {number} NaN when `count` is zero
 */
export function medianInPlace(values, count, from = 0) {
  if (count === 0) return NaN;
  const middle = from + (count >>> 1);
  const upper = selectInPlace(values, count, from, middle);
  if (count % 2 === 1) return upper;
  let lower = values[from];
  for (let i = from + 1; i < middle; i++) {
    if (values[i] > lower) lower = values[i];
  }
  return (lower + upper) / 2;
}

/**
 * The quantile `p` of the first `count` entries of `values`, reordering
 * them: `quantileLinear` of them sorted, its two order statistics selected
 * in place.
 *
 * @param {Float32Array|Float64Array} values - Finite values; the first `count` are used
 * @param {number} count
 * @param {number} p - In [0, 1]
 * @returns {number} NaN when `count` is zero
 */
export function quantileInPlace(values, count, p) {
  if (count === 0) return NaN;
  const h = (count - 1) * p;
  const i = Math.floor(h);
  const a = selectInPlace(values, count, 0, i);
  if (i >= count - 1) return a;
  let b = values[i + 1];
  for (let k = i + 2; k < count; k++) {
    if (values[k] < b) b = values[k];
  }
  return between(a, b, h - i);
}

/**
 * The median absolute deviation from `center` of the first `count` values,
 * unscaled: `median(|x − center|)` (scipy's `median_abs_deviation` with
 * `scale = 1`, which single-cell Best Practices' outlier rule takes).
 *
 * @param {ArrayLike<number>} values - Finite values; the first `count` are used, and are left as they are
 * @param {number} count
 * @param {number} center
 * @param {Float64Array} scratch - At least `count` long; it receives the deviations, reordered (it may be `values` itself when they may be overwritten)
 * @returns {number} NaN when `count` is zero
 */
export function madOf(values, count, center, scratch) {
  for (let i = 0; i < count; i++) scratch[i] = Math.abs(values[i] - center);
  return medianInPlace(scratch, count);
}

/**
 * The median absolute deviation from `center` scaled to a normal's standard
 * deviation: `median(|x − center| / MAD_NORMAL)`, each deviation divided
 * before the median is taken, as statsmodels' `robust.mad` divides (the
 * division after the median can differ in the last bit).
 *
 * @param {ArrayLike<number>} values - Finite values; the first `count` are used, and are left as they are
 * @param {number} count
 * @param {number} center
 * @param {Float64Array} scratch - At least `count` long; it receives the scaled deviations, reordered (it may be `values` itself when they may be overwritten)
 * @returns {number} NaN when `count` is zero
 */
export function scaledMadOf(values, count, center, scratch) {
  for (let i = 0; i < count; i++) scratch[i] = Math.abs(values[i] - center) / MAD_NORMAL;
  return medianInPlace(scratch, count);
}

/** The value a share `t` of the way from `a` to `b`, as numpy interpolates: exactly `b` at 1. */
function between(a, b, t) {
  const difference = b - a;
  return t >= 0.5 ? b - difference * (1 - t) : a + difference * t;
}

/**
 * The quantile at probability `p` of the first `count` values of an
 * ascending array, interpolated linearly between the two order statistics
 * around it: numpy's `quantile(…, method = 'linear')` (numpy ≥ 1.22), which
 * is R's `quantile(…, type = 7)`. The position is `h = (count − 1)·p`, its
 * whole part `i` and fraction `t`; the answer is numpy's `_lerp` of
 * `a = sorted[i]` and `b = sorted[i + 1]`: `a + (b − a)·t`, or
 * `b − (b − a)·(1 − t)` when `t ≥ 0.5`, so the answer at `t = 1` is `b`
 * exactly. R writes the same interpolation as `(1 − t)·a + t·b`, which can
 * differ from numpy's in the last bit; numpy's is the one taken here.
 *
 * @param {ArrayLike<number>} sorted - Finite and ascending; the first `count` are used
 * @param {number} count
 * @param {number} p - In [0, 1]
 * @returns {number} NaN when `count` is zero
 */
export function quantileLinear(sorted, count, p) {
  if (count === 0) return NaN;
  const h = (count - 1) * p;
  const i = Math.floor(h);
  const a = sorted[i];
  if (i >= count - 1) return a;
  return between(a, sorted[i + 1], h - i);
}

/**
 * The percentile `q` (in [0, 100]) of the first `count` values of an
 * ascending array: numpy's `percentile(…, method = 'linear')`, which is its
 * quantile at `q / 100`.
 *
 * @param {ArrayLike<number>} sorted - Finite and ascending; the first `count` are used
 * @param {number} count
 * @param {number} q - In [0, 100]
 * @returns {number} NaN when `count` is zero
 */
export function percentileLinear(sorted, count, q) {
  return quantileLinear(sorted, count, q / 100);
}

/**
 * The positions `0 … count − 1` ordered by their key from the largest to the
 * smallest, NaN after every number, equal keys (and `−0` with `+0`) by the
 * smaller position first. The order is a total one, so it has one answer
 * whatever sort finds it.
 *
 * @param {ArrayLike<number>} keys - The first `count` are ranked
 * @param {number} count
 * @param {Int32Array} order - At least `count` long; receives the positions, first the largest key's
 * @returns {Int32Array} `order`
 */
export function rankDescending(keys, count, order) {
  for (let i = 0; i < count; i++) order[i] = i;
  orderByKey(order, 0, count, keys, true);
  return order;
}

/**
 * Elements `[from, to)` of `positions` (indices of `keys`) ordered in place
 * by their key, ascending (or `descending`), NaN after every number, equal
 * keys (and `−0` with `+0`) by their `ties` ascending where given, then by
 * the smaller position first: a total order, so one answer whatever sort
 * finds it, in every engine. Ordered by several keys, the last first, each
 * with the places the one before left as its `ties`, the positions are in
 * the order of every key in turn.
 *
 * It sorts where the positions lie and makes nothing (`sortRange`), so a
 * unit of a program orders in its own buffers as often as it runs
 * (`engine/README.md`, the rules a unit obeys).
 *
 * @param {Int32Array|Uint32Array|Float64Array} positions
 * @param {number} from
 * @param {number} to
 * @param {ArrayLike<number>} keys
 * @param {boolean} [descending]
 * @param {ArrayLike<number>|null} [ties] - By position: what equal keys are ordered by, ascending
 */
export function orderByKey(positions, from, to, keys, descending = false, ties = null) {
  sortRange(positions, from, to, keys, descending ? BY_KEY_DESCENDING : BY_KEY_ASCENDING, ties);
}

/**
 * Elements `[from, to)` of `values` sorted ascending in place, NaN after
 * every number and `−0` before `+0`: the order `TypedArray.prototype.sort`
 * gives the whole array (which sorts a whole array), for any range of it,
 * without the view a range would take (`sortRange`). Integers sort the
 * same way (they hold no NaN and no `−0`).
 *
 * @param {Float64Array|Float32Array|Int32Array} values
 * @param {number} from
 * @param {number} to
 */
export function sortInPlace(values, from, to) {
  // The whole array is sorted by the engine, in the same order and with nothing made on the heap.
  if (from === 0 && to === values.length) {
    values.sort();
    return;
  }
  // NaN after every number, then the numbers sorted.
  let end = to;
  for (let i = from; i < end;) {
    if (values[i] === values[i]) {
      i++;
      continue;
    }
    end--;
    const nan = values[i];
    values[i] = values[end];
    values[end] = nan;
  }
  sortRange(values, from, end, values, BY_VALUE, null);
  // The zeros lie together, between the negative numbers and the positive: −0 first, as many as there are.
  let zero = from;
  while (zero < end && values[zero] < 0) zero++;
  let negative = 0;
  let past = zero;
  for (; past < end && values[past] === 0; past++) if (1 / values[past] < 0) negative++;
  for (let i = zero; i < past; i++) values[i] = i - zero < negative ? -0 : 0;
}

/** How `sortRange` compares two elements: their values, or the keys they are positions of, either way. */
const BY_VALUE = 0;
const BY_KEY_ASCENDING = 1;
const BY_KEY_DESCENDING = 2;

/** Below this many elements a range is sorted by insertion. */
const INSERTION_BELOW = 16;

/**
 * Whether element `x` goes before element `y` (`sortRange`): by value (no
 * NaN among them), or by the key each is a position of, NaN last and equal
 * keys by their ties, then by the smaller position.
 *
 * @param {ArrayLike<number>} keys
 * @param {number} mode
 * @param {ArrayLike<number>|null} ties
 * @param {number} x
 * @param {number} y
 * @returns {boolean}
 */
function goesBefore(keys, mode, ties, x, y) {
  if (mode === BY_VALUE) return x < y;
  const a = keys[x];
  const b = keys[y];
  if (a === b || (a !== a && b !== b)) return ties === null || ties[x] === ties[y] ? x < y : ties[x] < ties[y];
  if (a !== a) return false;
  if (b !== b) return true;
  return mode === BY_KEY_ASCENDING ? a < b : a > b;
}

/**
 * Elements `[from, to)` of `array` sorted in place by `goesBefore`:
 * introsort (quicksort on the median of three with Hoare's partition, the
 * smaller side first, heapsort once its depth passes `2·log2(n)`, insertion
 * below `INSERTION_BELOW`), in `O(n log n)` and with nothing made: the
 * comparison is a function of the module, and the recursion lies on the
 * stack.
 *
 * @param {Int32Array|Uint32Array|Float64Array|Float32Array} array
 * @param {number} from
 * @param {number} to
 * @param {ArrayLike<number>} keys
 * @param {number} mode
 * @param {ArrayLike<number>|null} ties
 */
function sortRange(array, from, to, keys, mode, ties) {
  let depth = 0;
  for (let n = to - from; n > 1; n >>>= 1) depth += 2;
  quickRange(array, from, to, keys, mode, ties, depth);
}

function quickRange(array, from, to, keys, mode, ties, depth) {
  while (to - from > INSERTION_BELOW) {
    if (depth === 0) {
      heapRange(array, from, to, keys, mode, ties);
      return;
    }
    depth--;
    // The median of the first, middle and last elements, laid in order there; the middle is the pivot.
    const last = to - 1;
    const middle = (from + last) >>> 1;
    if (goesBefore(keys, mode, ties, array[middle], array[from])) swap(array, middle, from);
    if (goesBefore(keys, mode, ties, array[last], array[middle])) {
      swap(array, last, middle);
      if (goesBefore(keys, mode, ties, array[middle], array[from])) swap(array, middle, from);
    }
    const pivot = array[middle];
    let i = from - 1;
    let j = to;
    for (;;) {
      do i++; while (goesBefore(keys, mode, ties, array[i], pivot));
      do j--; while (goesBefore(keys, mode, ties, pivot, array[j]));
      if (i >= j) break;
      swap(array, i, j);
    }
    // [from, j] goes before or with the pivot, [j + 1, to) with or after it.
    if (j + 1 - from < to - j - 1) {
      quickRange(array, from, j + 1, keys, mode, ties, depth);
      from = j + 1;
    } else {
      quickRange(array, j + 1, to, keys, mode, ties, depth);
      to = j + 1;
    }
  }
  for (let i = from + 1; i < to; i++) {
    const element = array[i];
    let at = i;
    while (at > from && goesBefore(keys, mode, ties, element, array[at - 1])) {
      array[at] = array[at - 1];
      at--;
    }
    array[at] = element;
  }
}

function heapRange(array, from, to, keys, mode, ties) {
  const n = to - from;
  for (let root = (n >>> 1) - 1; root >= 0; root--) siftDown(array, from, root, n, keys, mode, ties);
  for (let end = n - 1; end > 0; end--) {
    swap(array, from, from + end);
    siftDown(array, from, 0, end, keys, mode, ties);
  }
}

function siftDown(array, from, root, n, keys, mode, ties) {
  for (;;) {
    let child = 2 * root + 1;
    if (child >= n) return;
    if (child + 1 < n && goesBefore(keys, mode, ties, array[from + child], array[from + child + 1])) child++;
    if (!goesBefore(keys, mode, ties, array[from + root], array[from + child])) return;
    swap(array, from + root, from + child);
    root = child;
  }
}

function swap(array, x, y) {
  const held = array[x];
  array[x] = array[y];
  array[y] = held;
}
