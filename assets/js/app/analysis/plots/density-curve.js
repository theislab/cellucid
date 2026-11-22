/**
 * The density plot's curve: Silverman bandwidth, evaluation grid, weighted
 * support and Gaussian kernel sum, with no dependency on the page or on
 * Plotly, so the analysis workers compute it with the very code the plot
 * module runs.
 *
 * The work is written as steps (`densitySteps`, `shared/concurrency-utils.js`
 * `Steps`): a worker runs them whole, the page's thread in slices, so a page
 * summed on the page's thread never holds it past a slice, in any engine and
 * at any load, and the curve has the same bits either way.
 *
 * @module plots/density-curve
 */

import { finiteNumbers, getFiniteMinMax, mean, std } from '../shared/number-utils.js';
import { finishSteps } from '../shared/concurrency-utils.js';
import { pow } from '../../../numerics/det-math.js';
import {
  DistinctValueIndex,
  MAX_TABULATED_DISTINCT_VALUES,
  addKernelTerms
} from '../operations/math-utils.js';

/** Points of a density curve. */
export const DENSITY_CURVE_POINTS = 100;

/**
 * Values, or kernel terms, one step of the work covers. A step is where the
 * page's thread may be handed back, so it is small against a slice (a few
 * microseconds of work) and large against what a pause costs (resuming the
 * steps, a clock read).
 */
const DENSITY_STEP = 4096;

/**
 * Distinct values of a finite sample with their multiplicities, or the sample
 * itself with unit weights (`weights: null`) when it has more distinct values
 * than the bound. The sample is then the support as it is — a page's Float32
 * values, which read as the same doubles — rather than a Float64 copy with an
 * array of ones beside it: the analysis workers each receive the support, so
 * it would be four times the bytes to copy to every one of them.
 * @param {ArrayLike<number>} data
 * @returns {import('../shared/concurrency-utils.js').Steps<{ values: Float64Array|Float32Array, weights: Float64Array|null }>}
 */
function* weightedSupportSteps(data) {
  const index = new DistinctValueIndex();
  const counts = new Float64Array(MAX_TABULATED_DISTINCT_VALUES);
  for (let from = 0; from < data.length; from += DENSITY_STEP) {
    const to = Math.min(data.length, from + DENSITY_STEP);
    for (let i = from; i < to; i++) {
      const number = index.numberOf(data[i]);
      if (number === -1) {
        return {
          values: data instanceof Float32Array || data instanceof Float64Array
            ? data
            : Float64Array.from(data),
          weights: null
        };
      }
      counts[number] += 1;
    }
    yield;
  }
  return {
    values: index.values.subarray(0, index.size),
    weights: counts.subarray(0, index.size)
  };
}

/**
 * The evaluation grid and weighted support of a Gaussian kernel density of
 * finite values, or the finished curve when no kernel sum is needed. The
 * bandwidth is Silverman's rule times `bandwidthMult`; at 1 a rule that
 * gives no positive bandwidth falls back to a tenth of the range.
 *
 * @param {ArrayLike<number>} values - Finite values
 * @param {number} bandwidthMult
 * @returns {import('../shared/concurrency-utils.js').Steps<{curve: {x: number[], y: number[]}}|{x: number[], support: Float64Array|Float32Array, weights: Float64Array|null, h: number, n: number}>}
 */
function* planSteps(values, bandwidthMult) {
  const n = values.length;
  if (n === 0) return { curve: { x: [], y: [] } };
  const { min, max } = getFiniteMinMax(values);
  yield;
  const range = max - min;
  if (range === 0) return { curve: { x: [min], y: [1] } };

  let h = 1.06 * std(values) * pow(n, -0.2);
  yield;
  if (bandwidthMult !== 1) h *= bandwidthMult;
  else if (h <= 0 || !Number.isFinite(h)) h = range / 10;

  const padding = h * 3;
  const x = [];
  const step = (range + 2 * padding) / (DENSITY_CURVE_POINTS - 1);
  for (let i = 0; i < DENSITY_CURVE_POINTS; i++) x.push(min - padding + i * step);

  // Every copy of a value contributes the same kernel term, so the sum runs
  // over the distinct values weighted by their counts: prepared expression has
  // at most a few hundred distinct values per gene, which turns 100 x n kernel
  // evaluations into 100 x (distinct values). The weighted sum is the same sum
  // regrouped, so it agrees with the per-value sum to floating-point rounding
  // (relative 1e-12). A sample with more distinct values than the tabulation
  // bound is summed value by value.
  const { values: support, weights } = yield* weightedSupportSteps(values);
  return { x, support, weights, h, n };
}

/**
 * The kernel sum of a plan at each of its points (`kernelDensityAt`'s terms
 * in its order, a run of the support a step).
 *
 * @param {{x: number[], support: ArrayLike<number>, weights: ArrayLike<number>|null, h: number, n: number}} plan
 * @returns {import('../shared/concurrency-utils.js').Steps<Float64Array>}
 */
function* kernelSumSteps({ x, support, weights, h, n }) {
  const density = new Float64Array(x.length);
  for (let i = 0; i < x.length; i++) {
    let sum = 0;
    for (let from = 0; from < support.length; from += DENSITY_STEP) {
      sum = addKernelTerms(sum, x[i], support, weights, h, from, Math.min(support.length, from + DENSITY_STEP));
      yield;
    }
    density[i] = sum / (n * h);
  }
  return density;
}

/**
 * Get bandwidth multiplier from option
 */
export function getBandwidthMultiplier(bandwidth) {
  if (bandwidth === 'narrow') return 0.5;
  if (bandwidth === 'wide') return 2;
  return 1;
}

/** @param {{x: number[]}} plan @param {ArrayLike<number>} density */
export function curveOf(plan, density) {
  return { x: plan.x, y: Array.from(density) };
}

/**
 * Everything the density plot needs for one page, as steps: the curve when
 * the kernel sum has fewer than `maxKernelTerms` terms, else the plan whose
 * kernel sum is split across the analysis workers; and the mean the plot's
 * mean line marks. A pass the steps take whole (the page's finite values,
 * its mean, range and spread) is a step between two others.
 *
 * @param {ArrayLike<number>} pageValues - A page's values, non-finite included
 * @param {number} bandwidthMult
 * @param {number} maxKernelTerms
 * @returns {import('../shared/concurrency-utils.js').Steps<{mean: number, curve?: {x: number[], y: number[]}, plan?: Object}>}
 */
export function* densitySteps(pageValues, bandwidthMult, maxKernelTerms) {
  const finite = finiteNumbers(pageValues);
  yield;
  const pageMean = finite.length === 0 ? NaN : mean(finite);
  yield;
  const plan = yield* planSteps(finite, bandwidthMult);
  if (plan.curve !== undefined) return { mean: pageMean, curve: plan.curve };
  if (plan.support.length * plan.x.length >= maxKernelTerms) return { mean: pageMean, plan };
  return { mean: pageMean, curve: curveOf(plan, yield* kernelSumSteps(plan)) };
}

/**
 * `densitySteps` run whole, on the calling thread.
 *
 * @param {ArrayLike<number>} pageValues
 * @param {number} bandwidthMult
 * @param {number} maxKernelTerms
 * @returns {{mean: number, curve?: {x: number[], y: number[]}, plan?: Object}}
 */
export function densityCurveOrPlan(pageValues, bandwidthMult, maxKernelTerms) {
  return finishSteps(densitySteps(pageValues, bandwidthMult, maxKernelTerms));
}
