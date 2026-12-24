/**
 * @fileoverview A natural cubic spline through given values at its knots:
 * smooth to its second derivative, which is 0 at the first knot and the
 * last, and straight beyond them. A curve that is one is given back whole by
 * its values at its own knots, so they are all that is kept of it: the trend
 * limma shares variances along (`linear-models/limma.js`
 * `priorVarianceTrend`).
 *
 * Every operation is `+ − × ÷` and comparisons, so an answer is the same
 * bits in every engine.
 *
 * @module numerics/natural-spline
 */

import { ContractError } from '../utils/errors.js';

/**
 * @param {ArrayLike<number>} knots - Two or more, ascending, none twice
 * @param {ArrayLike<number>} values - One a knot
 * @returns {(x: number) => number}
 */
export function naturalSpline(knots, values) {
  const last = knots.length - 1;
  if (last < 1 || values.length !== knots.length) throw new ContractError('natural-spline-knots', 'A natural spline goes through the values of two knots or more, one a knot');
  const width = Float64Array.from({ length: last }, (_, i) => knots[i + 1] - knots[i]);
  if (width.some(each => !(each > 0))) throw new ContractError('natural-spline-knots', 'The knots of a natural spline ascend, none twice');
  const slope = Float64Array.from(width, (each, i) => (values[i + 1] - values[i]) / each);
  // The second derivative at each knot, 0 at both ends: a tridiagonal system, forward and back.
  const second = new Float64Array(last + 1);
  const above = new Float64Array(last + 1);
  for (let i = 1; i < last; i++) {
    const pivot = 2 * (width[i - 1] + width[i]) - width[i - 1] * above[i - 1];
    above[i] = width[i] / pivot;
    second[i] = (6 * (slope[i] - slope[i - 1]) - width[i - 1] * second[i - 1]) / pivot;
  }
  for (let i = last - 1; i > 0; i--) second[i] -= above[i] * second[i + 1];
  return x => {
    if (x <= knots[0]) return values[0] + (x - knots[0]) * (slope[0] - (width[0] * second[1]) / 6);
    if (x >= knots[last]) return values[last] + (x - knots[last]) * (slope[last - 1] + (width[last - 1] * second[last - 1]) / 6);
    let i = 0;
    while (x > knots[i + 1]) i += 1;
    const [before, after] = [x - knots[i], knots[i + 1] - x];
    return (after * values[i] + before * values[i + 1]) / width[i]
      - (before * after * ((1 + after / width[i]) * second[i] + (1 + before / width[i]) * second[i + 1])) / 6;
  };
}
