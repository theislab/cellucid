/**
 * @fileoverview The kind of an entry of a matrix read as counts: a count,
 * or a value that is not finite, negative, or not a whole number. A program
 * that reads values as counts counts the kinds as it first walks the
 * entries (`addEntryKinds`, integer partials in the order of
 * `ENTRY_COUNTERS`), so a matrix that is not counts is known after one
 * traversal.
 *
 * @module numerics/pass/kinds
 */

/** The kind of an entry that is a count: a whole number of 0 or more. */
export const COUNT = 0;
/** The kind of a NaN or an infinity. */
export const NON_FINITE = 1;
/** The kind of a finite value below 0. */
export const NEGATIVE = 2;
/** The kind of a finite value of 0 or more that is not a whole number. */
export const NOT_INTEGER = 3;

/** The counters of the entries of each kind, in the order of the kinds: a program's partials at `addEntryKinds`'s offset. */
export const ENTRY_COUNTERS = Object.freeze(['counts', 'nonFinite', 'negative', 'nonInteger']);

/**
 * The kind of value `v`: `COUNT`, `NON_FINITE`, `NEGATIVE` or `NOT_INTEGER`,
 * in that order of precedence (a NaN is not finite, never negative; −0.5 is
 * negative).
 *
 * @param {number} v
 * @returns {number}
 */
export function entryKind(v) {
  if (v - v !== 0) return NON_FINITE;
  if (v < 0) return NEGATIVE;
  return v === Math.floor(v) ? COUNT : NOT_INTEGER;
}

/**
 * Count the kinds of `val[from … to)` into `counters[at + kind]`.
 *
 * @param {Float64Array|number[]} counters
 * @param {number} at
 * @param {ArrayLike<number>} val
 * @param {number} from
 * @param {number} to
 */
export function addEntryKinds(counters, at, val, from, to) {
  for (let e = from; e < to; e++) counters[at + entryKind(val[e])]++;
}
