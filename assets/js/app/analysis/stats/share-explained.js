/**
 * @fileoverview How much of a number the samples have is told by one field
 * of theirs, and how far two fields say the same: one scale, 0 to 1, for
 * categories and numbers alike.
 *
 * A number told by a field is the adjusted R² of a linear model of it alone,
 * `1 − (1 − R²)(n − 1)/(n − p)`: a level for each category, or a line
 * for a number (R's `summary(lm(y ~ x))$adj.r.squared`). The adjustment
 * takes off what a field of as many categories would tell by chance; one that
 * tells less than that is 0.
 *
 * Two fields of categories have no number to tell, so theirs is the square of
 * Cramér's V with Bergsma's correction (Bergsma 2013, J Korean Stat Soc
 * 42:323), which takes off the same chance and for two categories a side is
 * the R² of one as a number told by the other.
 *
 * Samples without a value of a field are left aside. Where nothing can be
 * told (one category, one number, as many categories as samples) the answer
 * is NaN.
 *
 * Pure (importable in Node).
 *
 * @module analysis/stats/share-explained
 */

import { fSurvival } from '../../../numerics/special.js';

/** @typedef {Int32Array|Float64Array} OfSamples - What a field says of each sample: a code (−1: none), or a number (NaN: none) */

/** Whether a field's sample `at` has a value. */
const says = (field, at) => (field instanceof Int32Array ? field[at] >= 0 : Number.isFinite(field[at]));

/** @param {number} rSquared @param {number} n @param {number} parameters - The model's, its intercept among them */
const adjusted = (rSquared, n, parameters) => (n > parameters ? Math.max(0, 1 - ((1 - rSquared) * (n - 1)) / (n - parameters)) : NaN);

/**
 * The share of `values` that `field` tells.
 *
 * @param {Float64Array} values - One a sample (NaN: none)
 * @param {OfSamples} field
 * @returns {number} NaN: it can tell nothing of them
 */
export function shareTold(values, field) {
  const held = [];
  for (let at = 0; at < values.length; at++) if (Number.isFinite(values[at]) && says(field, at)) held.push(at);
  const n = held.length;
  let mean = 0;
  for (const at of held) mean += values[at] / n;
  let total = 0;
  for (const at of held) total += (values[at] - mean) ** 2;
  if (!(total > 0)) return NaN;
  if (field instanceof Int32Array) {
    const groups = new Map();
    for (const at of held) {
      const group = groups.get(field[at]) ?? { n: 0, sum: 0 };
      group.n += 1;
      group.sum += values[at] - mean;
      groups.set(field[at], group);
    }
    if (groups.size < 2) return NaN;
    let between = 0;
    for (const group of groups.values()) between += (group.sum * group.sum) / group.n;
    return adjusted(Math.min(1, between / total), n, groups.size);
  }
  let middle = 0;
  for (const at of held) middle += field[at] / n;
  let spread = 0;
  let together = 0;
  for (const at of held) {
    spread += (field[at] - middle) ** 2;
    together += (field[at] - middle) * (values[at] - mean);
  }
  return spread > 0 ? adjusted(Math.min(1, (together * together) / (spread * total)), n, 2) : NaN;
}

/**
 * How often a field that says nothing of a number would tell as much of it
 * as `told`, by chance: the upper tail of the model's F.
 *
 * @param {number} told - `shareTold`'s share, above 0
 * @param {number} samples - Those with a value of the field
 * @param {number} parameters - The model's, its intercept among them: a field's categories, or 2 for a number
 * @returns {number}
 */
export function toldByChance(told, samples, parameters) {
  const left = ((1 - told) * (samples - parameters)) / (samples - 1);
  return fSurvival((1 - left) / (parameters - 1) / (left / (samples - parameters)), parameters - 1, samples - parameters);
}

/** The square of Cramér's V of two fields of categories, with Bergsma's correction. */
function categoriesShared(a, b) {
  const rows = new Map();
  const columns = new Map();
  const cells = new Map();
  let n = 0;
  for (let at = 0; at < a.length; at++) {
    if (a[at] < 0 || b[at] < 0) continue;
    n += 1;
    rows.set(a[at], (rows.get(a[at]) ?? 0) + 1);
    columns.set(b[at], (columns.get(b[at]) ?? 0) + 1);
    const pair = `${a[at]} ${b[at]}`;
    cells.set(pair, (cells.get(pair) ?? 0) + 1);
  }
  const [r, k] = [rows.size, columns.size];
  if (r < 2 || k < 2) return NaN;
  // Σ (observed − expected)²/expected over n is Σ observed²/(row·column) − 1.
  let phi = -1;
  for (const [pair, count] of cells) {
    const [row, column] = pair.split(' ').map(Number);
    phi += (count * count) / (/** @type {number} */ (rows.get(row)) * /** @type {number} */ (columns.get(column)));
  }
  const free = side => side - ((side - 1) * (side - 1)) / (n - 1);
  const most = Math.min(free(r), free(k)) - 1;
  // As many categories as samples: chance alone tells everything.
  return most > 0 ? Math.min(1, Math.max(0, phi - ((r - 1) * (k - 1)) / (n - 1)) / most) : NaN;
}

/**
 * How far two fields say the same of the samples.
 *
 * @param {OfSamples} a
 * @param {OfSamples} b
 * @returns {number} NaN: one of them says nothing
 */
export function shareAlike(a, b) {
  if (a instanceof Int32Array) return b instanceof Int32Array ? categoriesShared(a, b) : shareTold(b, a);
  return shareTold(a, b);
}

/**
 * Whether two fields tell the samples apart in the same way: the same
 * samples without a value, and the same number, or the same category under
 * any name, wherever they have one.
 *
 * @param {OfSamples} a
 * @param {OfSamples} b
 * @returns {boolean}
 */
export function saysTheSame(a, b) {
  if (a instanceof Int32Array !== b instanceof Int32Array) return false;
  const to = new Map();
  const from = new Map();
  for (let at = 0; at < a.length; at++) {
    if (says(a, at) !== says(b, at)) return false;
    if (!says(a, at)) continue;
    if (a instanceof Float64Array) {
      if (a[at] !== b[at]) return false;
      continue;
    }
    if (!to.has(a[at]) && !from.has(b[at])) {
      to.set(a[at], b[at]);
      from.set(b[at], a[at]);
    } else if (to.get(a[at]) !== b[at] || from.get(b[at]) !== a[at]) return false;
  }
  return true;
}
