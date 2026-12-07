/**
 * How different two sRGB colors (channels from 0 to 1) look, as the rule of
 * `data/distinct-colors.js` measures it: the Euclidean distance of their
 * OKLab coordinates (`oklabOf`), the units `MIN_DISTINCT_COLOR_DISTANCE` is
 * in.
 */
import { oklabOf } from '../../assets/js/data/distinct-colors.js';

/**
 * @param {ArrayLike<number>} first
 * @param {ArrayLike<number>} second
 * @returns {number}
 */
export function colorDistance(first, second) {
  const a = oklabOf(first);
  const b = oklabOf(second);
  // The sum of squares, as the rule sums it (`hypot` rescales and may differ in the last bit).
  const dl = a[0] - b[0];
  const da = a[1] - b[1];
  const db = a[2] - b[2];
  return Math.sqrt(dl * dl + da * da + db * db);
}
