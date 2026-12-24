/**
 * Gene statistics from a gene's non-zero entries.
 *
 * Single-cell expression is mostly zeros: the median gene of a 562,000-cell
 * atlas is non-zero in 0.2% of its cells. Every statistic the analyses report
 * is a function of the non-zero values and of how many zeros each group holds,
 * so the kernels here walk the non-zero entries only, O(nnz), and account for
 * the zeros in closed form:
 *
 * - Every zero ties with every other zero: they are one rank block whose size
 *   is the zero count, placed between the negative and the positive values.
 *   Rank sums and the tie term are therefore fed the same blocks in the same
 *   ascending order a pass over every cell feeds them, and rank sums are exact
 *   (integers or halves far below 2^53), so a rank test's statistic and
 *   probability are the doubles a pass over every cell gives. The exact
 *   p-value is a function of those blocks (`exact-rank-sum.js`).
 * - A sum is compensated (Neumaier's improved Kahan summation, in cell
 *   order), and adding a zero leaves the running sum and its compensation as
 *   they are, so the non-zero entries summed in cell order give the very sum
 *   of every cell, and a mean is the same double as `math-utils.js` `mean`
 *   over the dense values, accurate to the last bit or two. Expression is
 *   pivoted at 0, where its zeros are (the Detailed view's tests of obs
 *   fields pivot at their first value: `math-utils.js` `centredMoments`).
 * - A centered sum of squares is `Σ(v − mean)²` over the non-zero entries plus
 *   the zeros' `zeros · mean²` in one product, where adding it cell by cell
 *   is as many roundings as there are zeros: the dense two-pass sum to its
 *   last bits (summation order). A constant sample's is exactly 0 and its
 *   mean its value, as `math-utils.js` `centredMoments` gives.
 *
 * A gene is handed to a kernel as a *sample*: `{length, indices, values}`, the
 * stored entries of a vector of `length` values, `indices` strictly ascending
 * within `[0, length)` and every position not listed holding zero. A stored
 * entry may itself be zero (it counts as one) or non-finite (it is left out,
 * as a missing measurement). A dense array is turned into a sample by
 * `geneSampleOf` in one pass, so a dense and a sparse gene go through one
 * implementation.
 *
 * @module compute/gene-statistics
 */

import { ascendingOrder, sortedAscending } from '../../../numerics/numeric-order.js';
import {
  DistinctValueIndex,
  MAX_TABULATED_DISTINCT_VALUES,
  TwoSampleRankSum,
  log2FoldChangeOfMeans,
  welchTTestFromMoments
} from './math-utils.js';
import { ExactRankSum } from './exact-rank-sum.js';
import { log2RatioOfLogged, rankSumZ, twoSidedNormalP } from '../../../numerics/rank-test.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { describeSample, neumaierStep, sampleOrderError, sampleSumOfSquares } from '../../../numerics/scores/column-moments.js';
import { DEFAULT_P_CONVENTION, SCANPY_METHODS, SCANPY_TIE_CORRECT } from '../shared/scanpy-names.js';
import { ContractError } from '../../../utils/errors.js';
import { isPlainRecord } from '../../../utils/exact-record.js';

/**
 * @typedef {Object} GeneSample
 * @property {number} length - Values the sample stands for
 * @property {Uint32Array} indices - Positions of the stored entries, ascending
 * @property {Float32Array|Float64Array} values - The stored entries
 */

// ============================================================================
// Samples
// ============================================================================

/**
 * Whether `value` has the shape of a sample (its entries are checked by the
 * kernels as they walk them).
 *
 * @param {unknown} value
 * @returns {value is GeneSample}
 */
export function isGeneSample(value) {
  return value !== null
    && typeof value === 'object'
    && !ArrayBuffer.isView(value)
    && !Array.isArray(value)
    && value.indices instanceof Uint32Array
    && (value.values instanceof Float32Array || value.values instanceof Float64Array)
    && value.indices.length === value.values.length
    && Number.isSafeInteger(value.length)
    && value.length >= value.indices.length;
}

/**
 * Space a dense array is turned into a sample in: grown on demand and reused,
 * so a worker that receives one dense gene after another allocates once.
 */
class SampleScratch {
  constructor() {
    this.indices = new Uint32Array(0);
    this.values32 = new Float32Array(0);
    this.values64 = new Float64Array(0);
  }

  /** @param {number} capacity */
  reserve(capacity, wide) {
    if (this.indices.length < capacity) {
      const size = Math.max(capacity, this.indices.length * 2);
      this.indices = new Uint32Array(size);
    }
    if (wide) {
      if (this.values64.length < capacity) {
        this.values64 = new Float64Array(Math.max(capacity, this.values64.length * 2));
      }
      return this.values64;
    }
    if (this.values32.length < capacity) {
      this.values32 = new Float32Array(Math.max(capacity, this.values32.length * 2));
    }
    return this.values32;
  }
}

/** One scratch per role a kernel needs at once (two groups and a column). */
const scratchSlots = [new SampleScratch(), new SampleScratch(), new SampleScratch()];

/**
 * A gene as a sample. A sample is returned as it is; a dense array (any
 * typed array but a BigInt one, or an Array) becomes the sample of its
 * entries that are not zero — a non-number Array entry is stored as NaN, a
 * missing value, exactly as the dense kernels left it out.
 *
 * A converted sample lives in reused space: it is valid until the next
 * conversion into the same `slot`, and its values keep the input's precision
 * (a Float32Array stays float32; anything else is held as float64).
 *
 * @param {ArrayLike<number>|GeneSample} values
 * @param {0|1|2} [slot=0]
 * @returns {GeneSample}
 */
export function geneSampleOf(values, slot = 0) {
  if (isGeneSample(values)) return values;
  if (
    values === null
    || typeof values !== 'object'
    || (!Array.isArray(values) && !ArrayBuffer.isView(values))
    || values instanceof DataView
    || values instanceof BigInt64Array
    || values instanceof BigUint64Array
  ) {
    throw new ContractError('gene-sample', 'A gene must be a numeric array or a sample {length, indices, values}');
  }
  const scratch = scratchSlots[slot];
  const length = values.length;
  // The space is reserved for the whole length once per thread and reused,
  // so the scan is one pass.
  const out = scratch.reserve(length, !(values instanceof Float32Array));
  const indices = scratch.indices;
  let count = 0;
  if (values instanceof Float32Array) {
    // Eight values per test of their bits ORed together (sign bit shifted
    // out, so -0 and +0 both read as zero): a mostly-zero column is skipped
    // eight cells at a time.
    const bits = new Uint32Array(values.buffer, values.byteOffset, length);
    const blocked = length & ~7;
    let i = 0;
    for (; i < blocked; i += 8) {
      if (((bits[i] | bits[i + 1] | bits[i + 2] | bits[i + 3]
        | bits[i + 4] | bits[i + 5] | bits[i + 6] | bits[i + 7]) << 1) === 0) {
        continue;
      }
      for (let j = i; j < i + 8; j++) {
        if ((bits[j] << 1) === 0) continue;
        indices[count] = j;
        out[count++] = values[j];
      }
    }
    for (; i < length; i++) {
      if ((bits[i] << 1) === 0) continue;
      indices[count] = i;
      out[count++] = values[i];
    }
  } else if (Array.isArray(values)) {
    for (let i = 0; i < length; i++) {
      const value = values[i];
      if (value === 0) continue;
      indices[count] = i;
      out[count++] = typeof value === 'number' ? value : NaN;
    }
  } else {
    for (let i = 0; i < length; i++) {
      const value = values[i];
      if (value === 0) continue;
      indices[count] = i;
      out[count++] = value;
    }
  }
  return { length, indices: indices.subarray(0, count), values: out.subarray(0, count) };
}

/**
 * The non-zero finite values of a sample, in position order.
 * @param {GeneSample} sample
 * @param {number} count
 */
function nonZeroValues(sample, count) {
  const out = new Float64Array(count);
  const values = sample.values;
  let k = 0;
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    if (value !== 0 && Number.isFinite(value)) out[k++] = value;
  }
  return out;
}

// ============================================================================
// Two-sample test (differential expression of two groups)
// ============================================================================

/** The null distribution of an exact p-value, one gene (or one pair of groups) at a time: its space is reused. */
const exactNull = new ExactRankSum();

const twoSampleIndex = new DistinctValueIndex();
const twoSampleCountA = new Float64Array(MAX_TABULATED_DISTINCT_VALUES);
const twoSampleCountB = new Float64Array(MAX_TABULATED_DISTINCT_VALUES);

/**
 * Feed the tie blocks of two samples in ascending value order, the zeros as
 * one block between the negative and the positive values.
 *
 * @param {GeneSample} sampleA
 * @param {GeneSample} sampleB
 * @param {{zeros: number, nonZero: number}} a
 * @param {{zeros: number, nonZero: number}} b
 * @param {TwoSampleRankSum} sums
 */
function feedTwoSampleBlocks(sampleA, sampleB, a, b, sums) {
  const zeroBlock = a.zeros + b.zeros;
  const index = twoSampleIndex;
  index.clear();
  const tabulate = (values, counts) => {
    for (let i = 0; i < values.length; i++) {
      const value = values[i];
      if (value === 0 || !Number.isFinite(value)) continue;
      const number = index.numberOf(value);
      if (number === -1) return false;
      counts[number] += 1;
    }
    return true;
  };
  const tabulated = tabulate(sampleA.values, twoSampleCountA)
    && tabulate(sampleB.values, twoSampleCountB);
  if (tabulated) {
    const ascending = index.ascendingNumbers();
    let zeroFed = zeroBlock === 0;
    for (let block = 0; block < ascending.length; block++) {
      const number = ascending[block];
      if (!zeroFed && index.values[number] > 0) {
        sums.addBlock(a.zeros, b.zeros);
        zeroFed = true;
      }
      sums.addBlock(twoSampleCountA[number], twoSampleCountB[number]);
    }
    if (!zeroFed) sums.addBlock(a.zeros, b.zeros);
  }
  // Leave both tables empty for the next call (an abandoned tabulation
  // numbered every slot).
  twoSampleCountA.fill(0, 0, index.size);
  twoSampleCountB.fill(0, 0, index.size);
  if (tabulated) return;
  // More distinct values than the tabulation bound: sort each sample's
  // non-zero values and merge them block by block.
  const sortedA = sortedAscending(nonZeroValues(sampleA, a.nonZero));
  const sortedB = sortedAscending(nonZeroValues(sampleB, b.nonZero));
  let indexA = 0;
  let indexB = 0;
  let zeroFed = zeroBlock === 0;
  while (indexA < sortedA.length || indexB < sortedB.length) {
    const value = indexA < sortedA.length
      && (indexB >= sortedB.length || sortedA[indexA] <= sortedB[indexB])
      ? sortedA[indexA]
      : sortedB[indexB];
    if (!zeroFed && value > 0) {
      sums.addBlock(a.zeros, b.zeros);
      zeroFed = true;
    }
    let blockA = 0;
    while (indexA < sortedA.length && sortedA[indexA] === value) {
      blockA++;
      indexA++;
    }
    let blockB = 0;
    while (indexB < sortedB.length && sortedB[indexB] === value) {
      blockB++;
      indexB++;
    }
    sums.addBlock(blockA, blockB);
  }
  if (!zeroFed) sums.addBlock(a.zeros, b.zeros);
}

/**
 * Differential expression of one gene between two samples: means, the
 * fraction of each with a non-zero value (%), a log2 fold change, a score
 * (rank-sum z or Welch t), AUROC (Wilcoxon) and a probability — the
 * numbers the same test gives over the dense finite values of each group
 * (math-utils `mean`, `mannWhitneyU` where both groups are under 50 cells
 * and `pConvention` is `exact`, and `stats/statistical-tests.js` `tTest`):
 * the means and the rank test's exactly, Welch's t to the last bits of its
 * sums of squares' order. The p-value convention is
 * `DEFAULT_P_CONVENTION` (scanpy's) when none is asked. `statistic` is the
 * test's own: min(U1, U2), or t.
 *
 * @param {GeneSample} sampleA
 * @param {GeneSample} sampleB
 * @param {'wilcox'|'ttest'|'ttest_overestim_var'} method
 * @param {{pConvention?: 'exact'|'normal'|'normal_tie', foldChange?: {mode: 'stored'|'log1p', base?: number|null}}} [options]
 * @returns {{meanA: number, meanB: number, pctA: number, pctB: number, log2FoldChange: number, pValue: number, statistic: number, score: number, auroc: number, nA: number, nB: number, method?: string}}
 */
export function twoSampleDifferential(sampleA, sampleB, method, options = {}) {
  if (!TEST_METHODS.includes(method)) {
    throw Object.assign(new RangeError(`Differential expression method must be one of ${TEST_METHODS.join(', ')}`), { code: 'de-method' });
  }
  const { pConvention = DEFAULT_P_CONVENTION, foldChange = { mode: 'stored' } } = options;
  if (!P_CONVENTIONS.includes(pConvention)) throw Object.assign(new RangeError(`Unknown p-value convention ${pConvention}`), { code: 'de-p-convention' });
  const a = describeSample(sampleA, 'Group A');
  const b = describeSample(sampleB, 'Group B');
  const nA = a.n;
  const nB = b.n;
  const pctA = nA > 0 ? (a.nonZero / nA) * 100 : NaN;
  const pctB = nB > 0 ? (b.nonZero / nB) * 100 : NaN;
  if (nA < 2 || nB < 2) {
    return {
      meanA: NaN,
      meanB: NaN,
      pctA,
      pctB,
      log2FoldChange: NaN,
      pValue: NaN,
      statistic: NaN,
      score: NaN,
      auroc: NaN,
      nA,
      nB
    };
  }
  const meanA = a.mean;
  const meanB = b.mean;
  const log2FoldChange = foldChangeOfMeans(meanA, meanB, Math.min(a.minimum, b.minimum), foldChange);

  let pValue;
  let statistic;
  let score;
  let auroc = NaN;
  if (method === 'wilcox') {
    const exact = pConvention === 'exact' ? exactNull : null;
    exact?.begin();
    const sums = new TwoSampleRankSum(exact);
    feedTwoSampleBlocks(sampleA, sampleB, a, b, sums);
    const U1 = sums.rankSumA - (nA * (nA + 1)) / 2;
    const U2 = nA * nB - U1;
    statistic = Math.min(U1, U2);
    const comparison = rankSumComparison(sums.rankSumA, nA, nB, sums.tieTerm, pConvention, exact);
    ({ pValue, score, auroc } = comparison);
  } else {
    const test = welchComparison(meanA, sampleSumOfSquares(sampleA, a), nA, meanB, sampleSumOfSquares(sampleB, b), nB, method);
    statistic = test.score;
    score = test.score;
    pValue = test.pValue;
  }
  return { meanA, meanB, pctA, pctB, log2FoldChange, pValue, statistic, score, auroc, nA, nB, method };
}

// ============================================================================
// Two groups of one column (differential expression read by column)
// ============================================================================

/**
 * The two groups of a differential-expression run over whole gene columns:
 * which group each cell belongs to, and its position within that group. Both
 * groups are in ascending cell order, the order their values were compared in
 * when they were gathered.
 *
 * @param {Uint8Array} groupOfCell - 1 for group A, 2 for group B, 0 for neither
 * @returns {{length: number, groupOfCell: Uint8Array, positionInGroup: Uint32Array, sizeA: number, sizeB: number}}
 */
export function createTwoGroupContext(groupOfCell) {
  if (!(groupOfCell instanceof Uint8Array) || groupOfCell.length === 0) {
    throw new ContractError('two-group-memberships', 'Two-group context needs a non-empty Uint8Array of group memberships');
  }
  const length = groupOfCell.length;
  const positionInGroup = new Uint32Array(length);
  let sizeA = 0;
  let sizeB = 0;
  for (let cell = 0; cell < length; cell++) {
    const group = groupOfCell[cell];
    if (group === 1) positionInGroup[cell] = sizeA++;
    else if (group === 2) positionInGroup[cell] = sizeB++;
    else if (group !== 0) {
      throw Object.assign(new RangeError(`Cell ${cell} has group ${group}; memberships are 0, 1 or 2`), { code: 'two-group-membership-value' });
    }
  }
  return { length, groupOfCell, positionInGroup, sizeA, sizeB };
}

/**
 * Split a gene column into the samples of the context's two groups.
 *
 * @param {ArrayLike<number>|GeneSample} column - Every cell's value
 * @param {ReturnType<typeof createTwoGroupContext>} context
 * @returns {{sampleA: GeneSample, sampleB: GeneSample}} Valid until the next split
 */
export function splitTwoGroups(column, context) {
  const sample = geneSampleOf(column, 2);
  if (sample.length !== context.length) {
    throw Object.assign(new RangeError(
      `Gene column has ${formatCountOf(sample.length, 'value')}; the groups were defined over ${formatCountOf(context.length, 'cell')}`
    ), { code: 'gene-column-cells' });
  }
  const { indices, values } = sample;
  const { groupOfCell, positionInGroup } = context;
  const wide = values instanceof Float64Array;
  // Count first so each group's space is reserved once.
  let countA = 0;
  let countB = 0;
  let previous = -1;
  for (let k = 0; k < indices.length; k++) {
    const cell = indices[k];
    if (cell <= previous || cell >= sample.length) throw sampleOrderError('Gene column');
    previous = cell;
    const group = groupOfCell[cell];
    if (group === 1) countA++;
    else if (group === 2) countB++;
  }
  const outA = scratchSlots[0].reserve(countA, wide);
  const outB = scratchSlots[1].reserve(countB, wide);
  const indicesA = scratchSlots[0].indices;
  const indicesB = scratchSlots[1].indices;
  let a = 0;
  let b = 0;
  for (let k = 0; k < indices.length; k++) {
    const cell = indices[k];
    const group = groupOfCell[cell];
    if (group === 1) {
      indicesA[a] = positionInGroup[cell];
      outA[a++] = values[k];
    } else if (group === 2) {
      indicesB[b] = positionInGroup[cell];
      outB[b++] = values[k];
    }
  }
  return {
    sampleA: { length: context.sizeA, indices: indicesA.subarray(0, a), values: outA.subarray(0, a) },
    sampleB: { length: context.sizeB, indices: indicesB.subarray(0, b), values: outB.subarray(0, b) }
  };
}

// ============================================================================
// Fold changes, scores and p-value conventions shared by both kernels
// ============================================================================

/**
 * @typedef {Object} FoldChange - What a run's fold change is made of
 * @property {'stored'|'log1p'} mode - The means as stored, or after undoing log1p
 * @property {number|null} base - Of the log1p undone; null for e, and as stored
 * @property {'run'|'chosen'|import('../../../data/data-mapping.js').Log1pReading['by']} by - What says so: `run`, the run
 *   logged the values itself; `chosen`, "Fold change from" is not on Automatic; else what says how the matrix is written
 */

/** What a result's change of a gene is made of: a fold change of means, a model's coefficient, or a difference of means. */
const CHANGE_MODES = Object.freeze(['log1p', 'stored', 'log2cpm', 'difference']);
/** What says whether a matrix's values are logged (`FoldChange.by`). */
const CHANGE_SAID_BY = Object.freeze(['run', 'chosen', 'values', 'record', 'set', 'assumed', 'negative']);

/** Whether a saved result says what its fold changes are made of, by what. */
export function isFoldChange(record) {
  return isPlainRecord(record) && Object.keys(record).sort().join() === 'base,by,mode' && CHANGE_MODES.includes(record.mode) &&
    (record.base === null || (Number.isFinite(record.base) && record.base > 0)) && (record.by === null || CHANGE_SAID_BY.includes(record.by));
}

/**
 * The fold change a run reports by its option: undoing log1p when asked, or
 * when "Automatic" is chosen and the values are log1p -- the run's own log1p
 * (natural log), else the matrix's as the data mapping reads it; as stored
 * otherwise.
 *
 * @param {'auto'|'log1p'|'stored'} choice
 * @param {boolean} transformed - The run puts its values in log1p itself
 * @param {import('../../../data/data-mapping.js').Log1pReading} reading - How the matrix's values are written
 * @returns {FoldChange}
 */
export function foldChangeChosen(choice, transformed, { log1p: read, by }) {
  if (choice === 'stored') return { mode: 'stored', base: null, by: 'chosen' };
  if (transformed) return { mode: 'log1p', base: null, by: 'run' };
  const base = read ? read.base : null;
  if (choice === 'log1p') return { mode: 'log1p', base, by: 'chosen' };
  return { mode: read ? 'log1p' : 'stored', base, by };
}

/**
 * A log2 fold change of two means under a fold-change mode:
 *
 * - `stored`: of the values as stored (`log2FoldChangeOfMeans`: pseudocount,
 *   shifted when values are negative);
 * - `log1p`: of the means taken back from log1p, scanpy's `logfoldchanges`
 *   (`numerics/rank-test.js` `log2RatioOfLogged`).
 *
 * @param {number} meanA
 * @param {number} meanB
 * @param {number} minimum - Minimum of the compared values (`stored` only)
 * @param {{mode: 'stored'|'log1p', base?: number|null, pseudocount?: number}} foldChange
 */
export function foldChangeOfMeans(meanA, meanB, minimum, foldChange) {
  if (foldChange.mode === 'log1p') return log2RatioOfLogged(meanA, meanB, foldChange.base ?? null);
  return log2FoldChangeOfMeans(meanA, meanB, minimum, foldChange.pseudocount);
}

/** The Wilcoxon p-value conventions (`rankSumComparison`): the rows of scanpy's `tie_correct` (`SCANPY_TIE_CORRECT`). */
export const P_CONVENTIONS = Object.freeze(Object.keys(SCANPY_TIE_CORRECT));
/** The tests computed here: the rows of scanpy's names (`SCANPY_METHODS`), so every test is one a saved AnnData can name. */
export const TEST_METHODS = Object.freeze(Object.keys(SCANPY_METHODS));

/**
 * A rank-sum comparison's score, AUROC and p-value.
 *
 * Under `normal` and `normal_tie` the score is the z of the rank sum,
 * `(R − n(N+1)/2) / sqrt(n·m·(N+1)/12·f)`, scanpy's `scores`, with `f` the
 * tie factor `1 − Σ(t³−t)/(N³−N)` (1 under `normal`, as scanpy's default
 * `tie_correct=False`), and the p-value `2Φ(−|z|)`. Under `exact` the
 * p-value is the null distribution's own (`exact-rank-sum.js`; R 4.6's
 * `wilcox.test(exact = TRUE)`, ties and all) and the score the z of that
 * p-value, so the two rank genes alike under every convention. AUROC is
 * `U / (n·m)`.
 *
 * @param {number} rankSum - Rank sum of the group (ranks 1-based, ties averaged)
 * @param {number} n - Group size
 * @param {number} m - Reference size
 * @param {number} tieTerm - Σ(t³ − t) over the tie blocks of both
 * @param {'exact'|'normal'|'normal_tie'} convention
 * @param {ExactRankSum|null} exact - Under `exact`, the tie blocks of both
 */
function rankSumComparison(rankSum, n, m, tieTerm, convention, exact) {
  const total = n + m;
  const u = rankSum - (n * (n + 1)) / 2;
  const auroc = u / (n * m);
  if (exact !== null) return { ...exact.test(n, rankSum), auroc };
  const tieFactor = convention === 'normal' || total < 2
    ? 1
    : 1 - tieTerm / (total * total * total - total);
  const score = rankSumZ(u, n, m, tieFactor);
  const pValue = twoSidedNormalP(score);
  return { score, auroc, pValue: Number.isFinite(pValue) ? pValue : NaN };
}

/**
 * Welch's t of a group against a reference from centered second moments.
 * `ttest_overestim_var` divides the reference variance by the group's size
 * instead of its own (scanpy's `t-test_overestim_var`).
 */
function welchComparison(meanA, m2A, nA, meanB, m2B, nB, method) {
  const nForB = method === 'ttest_overestim_var' ? nA : nB;
  const test = welchTTestFromMoments(meanA, m2A / (nA - 1), nA, meanB, m2B / (nB - 1), nForB);
  return {
    score: test.statistic,
    pValue: Number.isFinite(test.pValue) ? test.pValue : NaN,
  };
}

// ============================================================================
// Every tested group against its reference (marker discovery)
// ============================================================================

/**
 * The grouping of a marker run: each cell's group (-1 for a cell in no
 * group: missing, out of scope, or left out of the rest), every group's
 * size, which groups are tested (an untested group stays in the rest of the
 * others), and the reference: -1 for the rest, else one group index.
 *
 * @param {Int16Array|Int32Array} cellGroupIndex
 * @param {number} groupCount
 * @param {{tested?: Uint8Array, reference?: number}} [options]
 */
export function createGroupingContext(cellGroupIndex, groupCount, { tested = null, reference = -1 } = {}) {
  const groupSize = new Uint32Array(groupCount);
  for (let cell = 0; cell < cellGroupIndex.length; cell++) {
    const group = cellGroupIndex[cell];
    if (group >= 0) groupSize[group]++;
  }
  const testedMask = tested ?? new Uint8Array(groupCount).fill(1);
  if (!(testedMask instanceof Uint8Array) || testedMask.length !== groupCount) {
    throw new ContractError('marker-tested-groups', 'Tested groups must be a Uint8Array of one flag per group');
  }
  if (!Number.isSafeInteger(reference) || reference < -1 || reference >= groupCount) {
    throw Object.assign(new RangeError('The reference must be -1 (the rest) or a group index'), { code: 'marker-reference' });
  }
  return {
    groupCount,
    cellGroupIndex,
    groupSize,
    tested: testedMask,
    reference,
    valueIndex: new DistinctValueIndex(),
    /** Rows of per-group counts, one row per distinct non-zero value. */
    countsByValue: new Uint32Array(64 * groupCount),
  };
}

/**
 * Statistics of one gene for every tested group of a grouping against its
 * reference (every other grouped cell, or one group): means, the fraction of
 * cells with a non-zero value (scanpy's `pct_nz`), a fold change, a score
 * (rank-sum z or Welch t), AUROC (Wilcoxon) and a p-value. Cost is linear in
 * the gene's non-zero entries plus the groups times the distinct values.
 *
 * A group is tested for the gene when it and its reference each hold at
 * least `minCells` (and at least 2) cells with a measured value; otherwise
 * its p-value is NaN. An untested group's means and fractions are still
 * reported.
 *
 * @param {GeneSample} sample - The gene in every cell
 * @param {ReturnType<typeof createGroupingContext>} context
 * @param {{method: 'wilcox'|'ttest'|'ttest_overestim_var', minCells: number,
 *   pConvention?: 'exact'|'normal'|'normal_tie',
 *   foldChange: {mode: 'stored'|'log1p', base?: number|null, pseudocount?: number}}} options
 */
export function groupMarkers(sample, context, { method, minCells, pConvention = DEFAULT_P_CONVENTION, foldChange }) {
  const { groupCount, cellGroupIndex, groupSize, tested, reference } = context;
  if (sample.length !== cellGroupIndex.length) {
    throw Object.assign(new RangeError('Marker gene values must cover exactly the grouped cells'), { code: 'marker-values-cells' });
  }
  if (!TEST_METHODS.includes(method)) throw Object.assign(new RangeError(`Unknown marker method ${method}`), { code: 'de-method' });
  if (!P_CONVENTIONS.includes(pConvention)) throw Object.assign(new RangeError(`Unknown p-value convention ${pConvention}`), { code: 'de-p-convention' });
  const { indices, values } = sample;
  const wilcox = method === 'wilcox';

  const nonFinite = new Uint32Array(groupCount);
  const nonZero = new Uint32Array(groupCount);
  // Each group's compensated sum (as `describeSample`'s).
  const sumIn = new Float64Array(groupCount);
  const compensationIn = new Float64Array(groupCount);
  // Each group's smallest non-zero value (the shift of a stored fold change).
  const minimumIn = new Float64Array(groupCount).fill(Infinity);
  let nonZeroAll = 0;
  let minimumNonZero = Infinity;

  // Wilcoxon tabulates every non-zero value once per group (count-derived
  // expression holds few distinct values per gene); past the tabulation bound
  // the non-zero values are sorted instead.
  const valueIndex = wilcox ? context.valueIndex : null;
  valueIndex?.clear();
  let tabulated = wilcox;
  let counts = context.countsByValue;

  let previous = -1;
  for (let k = 0; k < indices.length; k++) {
    const cell = indices[k];
    if (cell <= previous || cell >= sample.length) throw sampleOrderError('Marker gene');
    previous = cell;
    const value = values[k];
    const group = cellGroupIndex[cell];
    if (group < 0) continue;
    if (!Number.isFinite(value)) {
      nonFinite[group]++;
      continue;
    }
    if (value === 0) continue;
    nonZero[group]++;
    nonZeroAll++;
    const running = sumIn[group];
    const total = running + value;
    compensationIn[group] += neumaierStep(running, value, total);
    sumIn[group] = total;
    if (value < minimumNonZero) minimumNonZero = value;
    if (value < minimumIn[group]) minimumIn[group] = value;
    if (tabulated) {
      const row = valueIndex.numberOf(value);
      if (row === -1) {
        tabulated = false;
      } else {
        const at = row * groupCount + group;
        if (at >= counts.length) {
          const grown = new Uint32Array(Math.max(counts.length * 2, (row + 1) * groupCount));
          grown.set(counts);
          counts = grown;
          context.countsByValue = grown;
        }
        counts[at]++;
      }
    }
  }

  const nIn = new Uint32Array(groupCount);
  const nOut = new Uint32Array(groupCount);
  const zeros = new Float64Array(groupCount);
  let nAll = 0;
  let zerosAll = 0;
  for (let g = 0; g < groupCount; g++) {
    nIn[g] = groupSize[g] - nonFinite[g];
    zeros[g] = nIn[g] - nonZero[g];
    nAll += nIn[g];
    zerosAll += zeros[g];
  }
  const restMode = reference < 0;
  for (let g = 0; g < groupCount; g++) nOut[g] = restMode ? nAll - nIn[g] : nIn[reference];
  // The minimum of the compared cells shifts a stored fold change, as in
  // differential expression (`twoSampleDifferential`): every measured cell
  // for a group against the rest, the two groups against a reference.
  const minAll = zerosAll > 0 ? Math.min(minimumNonZero, 0) : minimumNonZero;
  const minimumOf = g => (zeros[g] > 0 ? Math.min(minimumIn[g], 0) : minimumIn[g]);

  const pValues = new Float64Array(groupCount).fill(NaN);
  const scores = new Float32Array(groupCount).fill(NaN);
  const auroc = new Float32Array(groupCount).fill(NaN);
  const log2FoldChange = new Float32Array(groupCount).fill(NaN);
  const meanInGroup = new Float32Array(groupCount).fill(NaN);
  const meanOutGroup = new Float32Array(groupCount).fill(NaN);
  const percentInGroup = new Float32Array(groupCount).fill(NaN);
  const percentOutGroup = new Float32Array(groupCount).fill(NaN);

  const meanIn = new Float64Array(groupCount).fill(NaN);
  const meanOut = new Float64Array(groupCount).fill(NaN);
  // Every group's own numbers first: the reference's are read for the groups before it too.
  for (let g = 0; g < groupCount; g++) {
    if (nIn[g] === 0) continue;
    meanIn[g] = (sumIn[g] + compensationIn[g]) / nIn[g];
    meanInGroup[g] = meanIn[g];
    percentInGroup[g] = (nonZero[g] / nIn[g]) * 100;
  }
  // The rest of each group in rest mode: every other group's measured cells,
  // merged (`restMoments`), never all cells less the group.
  const rest = restMode ? restMoments(nIn, meanIn, null) : null;
  for (let g = 0; g < groupCount; g++) {
    const nA = nIn[g];
    const nB = nOut[g];
    if (nB > 0) {
      meanOut[g] = restMode ? rest.mean[g] : meanIn[reference];
      meanOutGroup[g] = meanOut[g];
      percentOutGroup[g] = restMode
        ? ((nonZeroAll - nonZero[g]) / nB) * 100
        : percentInGroup[reference];
    }
    if (nA > 0 && nB > 0) {
      const minimum = restMode ? minAll : Math.min(minimumOf(g), minimumOf(reference));
      log2FoldChange[g] = foldChangeOfMeans(meanIn[g], meanOut[g], minimum, foldChange);
    }
  }

  const result = {
    nAll,
    pValues,
    scores,
    auroc,
    log2FoldChange,
    meanInGroup,
    meanOutGroup,
    percentInGroup,
    percentOutGroup,
    nIn,
    nOut
  };
  const minPerSide = Math.max(2, minCells);
  const testable = g => tested[g] === 1 && g !== reference && nIn[g] >= minPerSide && nOut[g] >= minPerSide;

  if (!wilcox) {
    // Centered second moments: each group about its mean, over the non-zero
    // entries plus each zero's term in one product. The rest's is merged
    // from the other groups' (`restMoments`), so a dominant group with a
    // wide spread never leaves a tight rest as the residue of a subtraction.
    const m2In = new Float64Array(groupCount);
    for (let k = 0; k < indices.length; k++) {
      const group = cellGroupIndex[indices[k]];
      if (group < 0) continue;
      const value = values[k];
      if (value === 0 || !Number.isFinite(value)) continue;
      m2In[group] += (value - meanIn[group]) * (value - meanIn[group]);
    }
    for (let g = 0; g < groupCount; g++) {
      if (nIn[g] > 0) m2In[g] += zeros[g] * (meanIn[g] * meanIn[g]);
    }
    const restM2 = restMode ? restMoments(nIn, meanIn, m2In).m2 : null;
    for (let g = 0; g < groupCount; g++) {
      if (!testable(g)) continue;
      const m2Out = restMode ? restM2[g] : m2In[reference];
      const test = welchComparison(meanIn[g], m2In[g], nIn[g], meanOut[g], m2Out, nOut[g], method);
      scores[g] = test.score;
      pValues[g] = test.pValue;
    }
    return result;
  }

  const exact = pConvention === 'exact' ? exactNull : null;
  const walk = tieBlocksOf(context, counts, valueIndex, tabulated, sample, nonZero);
  if (restMode) {
    // One pass over the ascending tie blocks ranks every group against all, and every group has one null distribution.
    const rankSum = new Float64Array(groupCount);
    let tieTerm = 0;
    let ranked = 0;
    exact?.begin();
    const addZeroBlock = () => {
      if (zerosAll === 0) return;
      exact?.addBlock(zerosAll);
      if (zerosAll > 1) tieTerm += zerosAll * zerosAll * zerosAll - zerosAll;
      const averageRank = ranked + (zerosAll + 1) / 2;
      for (let g = 0; g < groupCount; g++) rankSum[g] += zeros[g] * averageRank;
      ranked += zerosAll;
    };
    walk(addZeroBlock, (rowCounts, rowStart, owner, from, to, order) => {
      let tieCount;
      if (rowCounts !== null) {
        tieCount = 0;
        for (let g = 0; g < groupCount; g++) tieCount += rowCounts[rowStart + g];
      } else {
        tieCount = to - from;
      }
      exact?.addBlock(tieCount);
      if (tieCount > 1) tieTerm += tieCount * tieCount * tieCount - tieCount;
      const averageRank = ranked + (tieCount + 1) / 2;
      if (rowCounts !== null) {
        for (let g = 0; g < groupCount; g++) rankSum[g] += rowCounts[rowStart + g] * averageRank;
      } else {
        for (let k = from; k < to; k++) rankSum[owner[order[k]]] += averageRank;
      }
      ranked += tieCount;
    });
    clearCounts(context, counts, valueIndex);
    for (let g = 0; g < groupCount; g++) {
      if (!testable(g)) continue;
      const comparison = rankSumComparison(rankSum[g], nIn[g], nOut[g], tieTerm, pConvention, exact);
      scores[g] = comparison.score;
      auroc[g] = comparison.auroc;
      pValues[g] = comparison.pValue;
    }
    return result;
  }

  // Against one reference group: each tested group is ranked within itself
  // and the reference only, from the same tie blocks.
  const r = reference;
  const pairs = [];
  for (let g = 0; g < groupCount; g++) if (testable(g)) pairs.push(g);
  const rankSum = new Float64Array(groupCount);
  const tieTerm = new Float64Array(groupCount);
  const ranked = new Float64Array(groupCount);
  const addZeroBlock = () => {
    for (const g of pairs) {
      const block = zeros[g] + zeros[r];
      if (block === 0) continue;
      if (block > 1) tieTerm[g] += block * block * block - block;
      rankSum[g] += zeros[g] * (ranked[g] + (block + 1) / 2);
      ranked[g] += block;
    }
  };
  walk(addZeroBlock, (rowCounts, rowStart, owner, from, to, order) => {
    for (const g of pairs) {
      let inG;
      let inR;
      if (rowCounts !== null) {
        inG = rowCounts[rowStart + g];
        inR = rowCounts[rowStart + r];
      } else {
        inG = 0;
        inR = 0;
        for (let k = from; k < to; k++) {
          const group = owner[order[k]];
          if (group === g) inG++;
          else if (group === r) inR++;
        }
      }
      const block = inG + inR;
      if (block === 0) continue;
      if (block > 1) tieTerm[g] += block * block * block - block;
      rankSum[g] += inG * (ranked[g] + (block + 1) / 2);
      ranked[g] += block;
    }
  });
  for (const g of pairs) {
    if (exact !== null) {
      // Each pair of groups has tie blocks of its own: walked again for each, so one distribution is held at a time.
      exact.begin();
      walk(() => exact.addBlock(zeros[g] + zeros[r]), (rowCounts, rowStart, owner, from, to, order) => {
        let block = 0;
        if (rowCounts !== null) {
          block = rowCounts[rowStart + g] + rowCounts[rowStart + r];
        } else {
          for (let k = from; k < to; k++) if (owner[order[k]] === g || owner[order[k]] === r) block++;
        }
        exact.addBlock(block);
      });
    }
    const comparison = rankSumComparison(rankSum[g], nIn[g], nOut[g], tieTerm[g], pConvention, exact);
    scores[g] = comparison.score;
    auroc[g] = comparison.auroc;
    pValues[g] = comparison.pValue;
  }
  clearCounts(context, counts, valueIndex);
  return result;
}

/**
 * Each group's rest — every other group's measured cells — as one sample's
 * size, mean and (with `m2`) centered sum of squares, merged from the groups'
 * own by Chan's pairwise rule (`M2 = M2a + M2b + δ² · na · nb / n`, every
 * term non-negative): the groups before it merged in order, those after it
 * merged in reverse, and the two merged. O(groups) for all of them, and no
 * subtraction of a group from the whole, which cancels when the group holds
 * most cells and the rest is tight.
 *
 * @param {Uint32Array} n - Each group's measured cells
 * @param {Float64Array} mean - Each group's mean (NaN for an empty group)
 * @param {Float64Array|null} m2 - Each group's centered sum of squares
 * @returns {{mean: Float64Array, m2: Float64Array}} NaN for a group with no rest
 */
function restMoments(n, mean, m2) {
  const groupCount = n.length;
  const withSquares = m2 !== null;
  // before[g]: groups 0..g-1 merged; after[g]: groups g..G-1 merged.
  const beforeN = new Float64Array(groupCount + 1);
  const beforeMean = new Float64Array(groupCount + 1);
  const beforeM2 = new Float64Array(groupCount + 1);
  const afterN = new Float64Array(groupCount + 1);
  const afterMean = new Float64Array(groupCount + 1);
  const afterM2 = new Float64Array(groupCount + 1);
  const merge = (nA, meanA, m2A, nB, meanB, m2B, into, at) => {
    if (nB === 0) {
      into[0][at] = nA; into[1][at] = meanA; into[2][at] = m2A;
      return;
    }
    if (nA === 0) {
      into[0][at] = nB; into[1][at] = meanB; into[2][at] = m2B;
      return;
    }
    const total = nA + nB;
    const delta = meanB - meanA;
    into[0][at] = total;
    into[1][at] = meanA + delta * (nB / total);
    into[2][at] = withSquares ? m2A + m2B + delta * delta * (nA * nB / total) : 0;
  };
  const before = [beforeN, beforeMean, beforeM2];
  const after = [afterN, afterMean, afterM2];
  for (let g = 0; g < groupCount; g++) {
    merge(beforeN[g], beforeMean[g], beforeM2[g], n[g], mean[g], withSquares ? m2[g] : 0, before, g + 1);
  }
  for (let g = groupCount - 1; g >= 0; g--) {
    merge(n[g], mean[g], withSquares ? m2[g] : 0, afterN[g + 1], afterMean[g + 1], afterM2[g + 1], after, g);
  }
  const restMean = new Float64Array(groupCount).fill(NaN);
  const restM2 = new Float64Array(groupCount).fill(NaN);
  const out = [new Float64Array(1), new Float64Array(1), new Float64Array(1)];
  for (let g = 0; g < groupCount; g++) {
    merge(beforeN[g], beforeMean[g], beforeM2[g], afterN[g + 1], afterMean[g + 1], afterM2[g + 1], out, 0);
    if (out[0][0] === 0) continue;
    restMean[g] = out[1][0];
    restM2[g] = out[2][0];
  }
  return { mean: restMean, m2: restM2 };
}

/**
 * A gene's non-zero measured values in ascending order, and the walk of
 * their tie blocks, the zeros' block (`addZeroBlock`) between the negative
 * and the positive values: as often as asked. Each block reaches `visit` as
 * a row of per-group counts (`rowCounts`, `rowStart`) when the values were
 * tabulated, or else as the range `[from, to)` of the ascending order of the
 * measured values (`owner[order[k]]` is the group of the k-th smallest). The
 * tabulation is the caller's to empty (`clearCounts`) after its last walk.
 */
function tieBlocksOf(context, counts, valueIndex, tabulated, sample, nonZero) {
  const { groupCount, cellGroupIndex } = context;
  if (tabulated) {
    const ascending = valueIndex.ascendingNumbers();
    return (addZeroBlock, visit) => {
      let zeroFed = false;
      for (let k = 0; k < ascending.length; k++) {
        const number = ascending[k];
        if (!zeroFed && valueIndex.values[number] > 0) {
          addZeroBlock();
          zeroFed = true;
        }
        visit(counts, number * groupCount, null, 0, 0, null);
      }
      if (!zeroFed) addZeroBlock();
    };
  }
  // Past the tabulation bound: the non-zero measured cells ordered by value,
  // in linear time.
  const { indices, values } = sample;
  let measuredCount = 0;
  for (let g = 0; g < groupCount; g++) measuredCount += nonZero[g];
  const measured = values instanceof Float32Array
    ? new Float32Array(measuredCount)
    : new Float64Array(measuredCount);
  const owner = new Int32Array(measuredCount);
  let m = 0;
  for (let k = 0; k < indices.length; k++) {
    const group = cellGroupIndex[indices[k]];
    if (group < 0) continue;
    const value = values[k];
    if (value === 0 || !Number.isFinite(value)) continue;
    measured[m] = value;
    owner[m++] = group;
  }
  const order = ascendingOrder(measured);
  return (addZeroBlock, visit) => {
    let zeroFed = false;
    let i = 0;
    while (i < measuredCount) {
      const value = measured[order[i]];
      if (!zeroFed && value > 0) {
        addZeroBlock();
        zeroFed = true;
      }
      let j = i + 1;
      while (j < measuredCount && measured[order[j]] === value) j++;
      visit(null, 0, owner, i, j, order);
      i = j;
    }
    if (!zeroFed) addZeroBlock();
  };
}

/** Zero the rows a gene used, so the next gene starts from an empty table. */
function clearCounts(context, counts, valueIndex) {
  counts.fill(0, 0, valueIndex.size * context.groupCount);
  valueIndex.clear();
}
