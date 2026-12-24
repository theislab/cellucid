/**
 * @fileoverview A value as text without edge whitespace: the one way
 * community annotation reads a label, a name or an id that may be missing
 * (`null`/`undefined` read as empty text); and whether a text is longer than
 * a number of characters.
 *
 * @module utils/clean-string
 */

/**
 * @param {unknown} value
 * @returns {string}
 */
export function toCleanString(value) {
  return String(value ?? '').trim();
}

/**
 * Whether `value` has more than `maximum` characters (code points: an emoji
 * is one), read no further than it must be.
 *
 * @param {string} value
 * @param {number} maximum
 * @returns {boolean}
 */
export function exceedsCodePointLimit(value, maximum) {
  if (value.length <= maximum) return false;
  if (value.length > maximum * 2) return true;
  let count = 0;
  for (const _character of value) {
    count += 1;
    if (count > maximum) return true;
  }
  return false;
}
