/**
 * @fileoverview The canonical entries of a sparse matrix, said once for
 * every reader and every program of a matrix pass: the entries of one row
 * or one gene in ascending minor index, one entry a coordinate, no stored
 * zero, each value a float32. A duplicate coordinate is summed in float32
 * in the order it is stored, each value added at its stored precision; a
 * sum that is zero leaves no entry, as scipy's `sum_duplicates` followed by
 * `eliminate_zeros` leaves none; a NaN is an entry. A gene's column read
 * for the analyses (`data/sparse-column-index.js` `sparseColumnOf`) is the
 * same rule, so a value is the same bits whichever way it was read.
 *
 * This module holds that rule and nothing else: the gene indexes and
 * converted stores a browser keeps are stamped with the code that decides
 * their values (`scripts/kept-code-fingerprints.mjs`), so any change here
 * makes them again.
 *
 * @module numerics/pass/entries
 */

/**
 * The entries a run of an unsorted major sorts at once by one key: an
 * entry's key is `minor · RUN_ENTRIES + its position in the run`, which a
 * float64 holds exactly for every minor index below 2^32, the most an
 * `Int32Array` or `Uint32Array` of minor indices can hold. Sorting numbers
 * needs no comparator call, and keys are unique, so the order is the stable
 * one in every engine. A longer major is sorted run by run and the runs
 * merged, the earlier run's entry first among equal minor indices.
 */
const RUN_ENTRIES = 2 ** 21;

/**
 * Write the canonical entries of `minor[from … to)` / `values[from … to)`
 * (one row's or one gene's, in stored order; minor indices in any order,
 * each below 2^32) into `outMinor` / `outValues` from `at` (module
 * overview). The order of entries with equal minor indices is kept, so
 * their sum is the stored order's. `outMinor` and `outValues` may be the
 * input arrays themselves when `at` is at most `from` and the entries are
 * already ascending.
 *
 * @param {ArrayLike<number>} minor
 * @param {ArrayLike<number>} values - At their stored precision
 * @param {number} from
 * @param {number} to
 * @param {Int32Array|Uint32Array} outMinor
 * @param {Float32Array} outValues
 * @param {number} at
 * @returns {number} The position after the last entry written
 */
export function canonicalInto(minor, values, from, to, outMinor, outValues, at) {
  let ascending = true;
  for (let e = from + 1; e < to; e++) {
    if (minor[e] < minor[e - 1]) {
      ascending = false;
      break;
    }
  }
  if (ascending) {
    let e = from;
    while (e < to) {
      const index = minor[e];
      let sum = Math.fround(values[e]);
      e++;
      while (e < to && minor[e] === index) {
        sum = Math.fround(sum + values[e]);
        e++;
      }
      if (sum !== 0) {
        outMinor[at] = index;
        outValues[at] = sum;
        at++;
      }
    }
    return at;
  }
  const order = stableOrder(minor, from, to - from);
  let k = 0;
  while (k < order.length) {
    const index = minor[from + order[k]];
    let sum = Math.fround(values[from + order[k]]);
    k++;
    while (k < order.length && minor[from + order[k]] === index) {
      sum = Math.fround(sum + values[from + order[k]]);
      k++;
    }
    if (sum !== 0) {
      outMinor[at] = index;
      outValues[at] = sum;
      at++;
    }
  }
  return at;
}

/**
 * The positions `0 … count` of the entries from `from`, in ascending minor
 * index, equal indices in stored order (`RUN_ENTRIES`).
 *
 * @param {ArrayLike<number>} minor
 * @param {number} from
 * @param {number} count
 * @returns {Float64Array}
 */
function stableOrder(minor, from, count) {
  let order = new Float64Array(count);
  for (let start = 0; start < count; start += RUN_ENTRIES) {
    const end = Math.min(count, start + RUN_ENTRIES);
    for (let e = start; e < end; e++) order[e] = minor[from + e] * RUN_ENTRIES + (e - start);
    order.subarray(start, end).sort();
    for (let e = start; e < end; e++) {
      const key = order[e];
      order[e] = start + key - Math.floor(key / RUN_ENTRIES) * RUN_ENTRIES;
    }
  }
  if (count <= RUN_ENTRIES) return order;
  let merged = new Float64Array(count);
  for (let width = RUN_ENTRIES; width < count; width *= 2) {
    for (let low = 0; low < count; low += 2 * width) {
      const middle = Math.min(count, low + width);
      const high = Math.min(count, low + 2 * width);
      let left = low;
      let right = middle;
      let out = low;
      while (left < middle && right < high) {
        merged[out++] = minor[from + order[right]] < minor[from + order[left]] ? order[right++] : order[left++];
      }
      while (left < middle) merged[out++] = order[left++];
      while (right < high) merged[out++] = order[right++];
    }
    [order, merged] = [merged, order];
  }
  return order;
}
