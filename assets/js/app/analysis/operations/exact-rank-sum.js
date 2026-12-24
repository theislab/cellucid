/**
 * The exact Wilcoxon rank-sum test of a gene that most cells do not express.
 *
 * Of N cells compared, z share the lowest value, which says that a cell does
 * not express the gene (0, or where a scaled matrix puts 0), and the other k
 * are above it. When the group's n cells hold a of the k, and their
 * mid-ranks among the k sum to s, the group's rank sum is
 *
 *     T = n (z + 1) / 2 + a (z − 1) / 2 + s.
 *
 * Under the null hypothesis every choice of n cells is equally likely, so a
 * is hypergeometric and, a given, s is the sum of a of the k mid-ranks drawn
 * without replacement. A tail of T is the sum over a of
 *
 *     P(a cells of the group express) · P(sum of a mid-ranks reaches what is left).
 *
 * **How many cells express** is always counted exactly. It is the part a
 * normal approximation of T gets wrong however large k is: what matters is
 * how many expressing cells are expected in the group, n k / N.
 *
 * **Their ranks** (`P(sum …)`), with a cells in the group and b = k − a out
 * of it:
 * - fewer than 99 cells express: exact, ties or not, by the shift algorithm
 *   (Streitberg and Röhmel, 1986): the number of choices of a cells for
 *   every sum. One of a and b is then under 50, so this holds R's rule for
 *   `wilcox.test` (exact where both sides are), and more: the same table
 *   answers whatever the larger side is;
 * - a or b of 0, 1 or 2, at any k: exact, counted from the tie blocks;
 * - else R's normal, with the ties' variance and the continuity correction,
 *   or the tail of untied ranks (`numerics/rank-sum-tail.js`) where that is
 *   the smaller. The sum of the ranks ends where the normal goes on: 50
 *   cells that hold the highest ranks of 100 have a chance of 1e-29, and
 *   the normal says 1e-18.
 * So the whole p is exact for a gene fewer than 99 cells express, whatever
 * N, and for any two groups of under 50 cells. Where all the cells together
 * are under 99 the lowest are ranked with the rest, so p is one share of
 * counts and lands on a threshold it equals.
 *
 * Only the order of the values counts, so a matrix and its scaled copy have
 * one p. Where the lowest value is one cell's (no ties, or values corrected
 * one by one), z is 1 and the formula is the ordinary rank-sum test.
 *
 * **p** is twice the smaller tail, at most 1 (R's and SciPy's two-sided p).
 * **The score** is the z of that p: positive where the group's ranks are
 * high, 0 where p is 1. It is found from the tail's logarithm, so genes in
 * the order of their scores are in the order of their p, those whose p is 0
 * as a double too.
 *
 * Ranks are held doubled: a mid-rank is a whole number or a half, a doubled
 * one a whole number, and every threshold is exact.
 *
 * Why the count is exact and the ranks are not always: 37_decisions_analysis.md.
 *
 * @module compute/exact-rank-sum
 */

import { exp, log } from '../../../numerics/det-math.js';
import { rankSumLogSurvival } from '../../../numerics/rank-sum-tail.js';
import {
  hypergeometricLogProbability,
  normalLogSurvival,
  normalQuantileOfLogSurvival
} from '../../../numerics/special.js';

/** The most expressing cells whose rank sums are tabulated: however they split, one side has fewer than 50. */
const TABULATED_CELLS = 98;
/** What a sum may leave out, relative to itself: under the rounding of a double. */
const NEGLIGIBLE = 2 ** -56;
/** The z past which a sum of a few ranks has a thinner tail than the normal: where its kurtosis term, z³ − 3z, turns. */
const THINNER_TAIL_FROM = Math.sqrt(3);
/** Logarithms below which a factor of a tail is added up through logarithms, so that none underflows. */
const LOG_COUNT_LINEAR = -230;
const LOG_RANK_LINEAR = -345;

// ============================================================================
// The sums of a chosen cells' ranks, counted
// ============================================================================

/**
 * For every number a of cells up to half of k, how many choices of a of the
 * k cells have each sum of doubled mid-ranks, accumulated from both ends.
 *
 * Row a covers the sums from its least (`least[a]`, the a lowest) in steps
 * of `step`, the common step of the ranks (2 without ties), and holds at
 * each sum the number of choices at or below it up to the median, and at or
 * above it past the median: either tail is read without a subtraction that
 * loses it.
 */
class RankSumTable {
  /** @param {Float64Array} ranks - Doubled mid-ranks, ascending */
  constructor(ranks) {
    const k = ranks.length;
    const most = Math.floor(k / 2);
    let step = 0;
    for (let i = 1; i < k; i++) step = greatestDivisor(ranks[i] - ranks[i - 1], step);
    this.step = step === 0 ? 1 : step;
    this.total = 0;
    for (let i = 0; i < k; i++) this.total += ranks[i];
    this.least = new Float64Array(most + 1);
    /** Counts by row. */
    this.rows = new Array(most + 1);
    /** The first position of each row that holds an upper count. */
    this.upperFrom = new Int32Array(most + 1);
    this.choices = new Float64Array(most + 1);
    const { step: unit, least, rows } = this;
    let high = 0;
    for (let a = 0; a <= most; a++) {
      if (a > 0) {
        least[a] = least[a - 1] + ranks[a - 1];
        high += ranks[k - a];
      }
      rows[a] = new Float64Array((high - least[a]) / unit + 1);
    }
    rows[0][0] = 1;
    // One cell after another, in ascending rank: a choice of a that holds
    // cell i is a choice of a − 1 of the cells before it. `reach[a]` is the
    // last position row a holds a count at so far.
    const reach = new Int32Array(most + 1).fill(-1);
    reach[0] = 0;
    for (let i = 0; i < k; i++) {
      for (let a = Math.min(i + 1, most); a >= 1; a--) {
        const shift = (ranks[i] - ranks[a - 1]) / unit;
        const from = rows[a - 1];
        const into = rows[a];
        const last = reach[a - 1];
        for (let at = 0; at <= last; at++) into[at + shift] += from[at];
        if (last >= 0 && last + shift > reach[a]) reach[a] = last + shift;
      }
    }
    for (let a = 0; a <= most; a++) this._accumulate(a);
  }

  _accumulate(a) {
    const row = this.rows[a];
    let all = 0;
    for (let at = 0; at < row.length; at++) all += row[at];
    let below = 0;
    let at = 0;
    while (at < row.length && 2 * (below + row[at]) <= all) {
      below += row[at];
      row[at++] = below;
    }
    this.upperFrom[a] = at;
    let above = 0;
    for (let from = row.length - 1; from >= at; from--) {
      above += row[from];
      row[from] = above;
    }
    this.choices[a] = below + above;
  }

  /** The share of the choices of a cells whose doubled ranks sum to `sum` or more (a at most half of the cells). */
  atLeast(a, sum) {
    const row = this.rows[a];
    const at = Math.max(0, Math.ceil((sum - this.least[a]) / this.step));
    if (at >= row.length) return 0;
    if (at >= this.upperFrom[a]) return row[at] / this.choices[a];
    return at === 0 ? 1 : (this.choices[a] - row[at - 1]) / this.choices[a];
  }

  /** The share of the choices of a cells whose doubled ranks sum to `sum` or less. */
  atMost(a, sum) {
    const row = this.rows[a];
    const at = Math.min(row.length - 1, Math.floor((sum - this.least[a]) / this.step));
    if (at < 0) return 0;
    if (at < this.upperFrom[a]) return row[at] / this.choices[a];
    return at === row.length - 1 ? 1 : (this.choices[a] - row[at + 1]) / this.choices[a];
  }
}

function greatestDivisor(a, b) {
  while (b !== 0) [a, b] = [b, a % b];
  return a;
}

/** The tables of untied cells, by their number: every gene of k distinct values shares one. */
const untiedTables = new Array(TABULATED_CELLS + 1);

function untiedTable(k) {
  untiedTables[k] ??= new RankSumTable(Float64Array.from({ length: k }, (_, i) => 2 * (i + 1)));
  return untiedTables[k];
}

// ============================================================================
// The test
// ============================================================================

/**
 * One gene's null distribution, and the test of any group against the rest
 * of the cells compared. Reused from gene to gene: `begin`, the tie blocks
 * in ascending order of their value (`addBlock`), then `test` for each
 * group.
 */
export class ExactRankSum {
  constructor() {
    /** Each tie block's doubled mid-rank among the ranked cells, and its cells. */
    this._ranks = new Float64Array(64);
    this._sizes = new Uint32Array(64);
    this.begin();
  }

  /** Forget the gene. */
  begin() {
    this._blocks = 0;
    this._lowest = 0;
    this._ranked = 0;
    this._tieTerm = 0;
    this._table = null;
  }

  /** @param {number} count - Cells that share the next value: the first ones are apart from the ranked cells */
  addBlock(count) {
    if (this._lowest === 0) {
      this._lowest = count;
      return;
    }
    if (count === 0) return;
    const block = this._newBlock();
    this._ranks[block] = 2 * this._ranked + count + 1;
    this._sizes[block] = count;
    this._ranked += count;
    this._tieTerm += count * count * count - count;
  }

  /** Room for one more block: its number. */
  _newBlock() {
    const block = this._blocks++;
    if (block === this._sizes.length) {
      const ranks = new Float64Array(2 * block);
      const sizes = new Uint32Array(2 * block);
      ranks.set(this._ranks);
      sizes.set(this._sizes);
      this._ranks = ranks;
      this._sizes = sizes;
    }
    return block;
  }

  /** The cells at the lowest value as the first of the ranked blocks, no longer apart. */
  _rankLowest() {
    const count = this._lowest;
    for (let block = this._newBlock(); block > 0; block--) {
      this._ranks[block] = this._ranks[block - 1] + 2 * count;
      this._sizes[block] = this._sizes[block - 1];
    }
    this._ranks[0] = count + 1;
    this._sizes[0] = count;
    this._ranked += count;
    this._tieTerm += count * count * count - count;
    this._lowest = 0;
  }

  /**
   * @param {number} n - The group's cells, 1 to one fewer than all
   * @param {number} rankSum - The sum of their mid-ranks among all the cells (1-based)
   * @returns {{pValue: number, score: number}}
   */
  test(n, rankSum) {
    if (this._lowest > 0 && this._lowest + this._ranked <= TABULATED_CELLS) this._rankLowest();
    const doubled = 2 * rankSum;
    const total = this._lowest + this._ranked;
    const above = doubled >= n * (total + 1);
    let tail = this._tail(n, doubled, above);
    let sign = above ? 1 : -1;
    if (!(tail.share < 0.5)) {
      // The null distribution is skewed: a rank sum on one side of the mean can still lie past the median on the other.
      tail = this._tail(n, doubled, !above);
      sign = -sign;
    }
    if (!(tail.share < 0.5)) return { pValue: 1, score: 0 };
    return { pValue: 2 * tail.share, score: sign * normalQuantileOfLogSurvival(tail.log) };
  }

  /**
   * P(2T ≥ doubled) when `upper`, else P(2T ≤ doubled), and its logarithm.
   *
   * The terms are added outward from the largest, relative to the count's
   * probability there. Toward the tail the ranks' share only rises to 1,
   * and past its mode the count's probability falls faster than a geometric
   * series; away from the tail the ranks' share only falls. So what each
   * side leaves out is bounded, and the side ends when the bound is under a
   * double's rounding. Where a factor could underflow, both are carried as
   * logarithms.
   *
   * Where thousands of numbers of cells matter, the terms make a smooth bell,
   * and every `stride`-th of them, times the stride, has the same sum
   * (`_strideAt`).
   */
  _tail(n, doubled, upper) {
    const lowest = this._lowest;
    const k = this._ranked;
    const fewest = Math.max(0, n - lowest);
    const most = Math.min(n, k);
    // What is left for the ranks of the group's a expressing cells, doubled.
    const left = doubled - n * (lowest + 1);
    const share = a => this._rankShare(a, left - a * (lowest - 1), upper);
    const logShare = a => this._rankLogShare(a, left - a * (lowest - 1), upper);
    if (fewest === most) {
      const only = share(most);
      return { share: only, log: only > 0 ? log(only) : logShare(most) };
    }

    /** The count's probability at a + 1 over that at a. */
    const ratioUp = a => ((k - a) * (n - a)) / ((a + 1) * (lowest - n + a + 1));
    const largest = this._largestTerm(n, doubled, upper, fewest, most, ratioUp, logShare);
    const stride = this._strideAt(largest, n);
    // The same numbers of cells whatever the rank sum: a multiple of the stride, so that a tail falls with each share.
    const start = Math.floor(largest / stride) * stride;
    const logProbability = a => hypergeometricLogProbability(a, n, k, lowest + k);
    const logCount = logProbability(start);
    const logRank = logShare(start);
    const linear = k <= TABULATED_CELLS || (logCount > LOG_COUNT_LINEAR && logRank > LOG_RANK_LINEAR);

    const rank = linear ? share : logShare;
    const times = linear ? (count, ranks) => count * ranks : (count, ranks) => exp(count + ranks - logRank);
    const scaled = linear ? (count, ratio) => count * ratio : (count, ratio) => count + log(ratio);
    const [one, whole] = linear ? [1, exp(-logCount)] : [0, -logCount];
    let sum = times(one, rank(start));
    for (const direction of [1, -1]) {
      const end = direction === 1 ? most : fewest;
      const towardTail = (direction === 1) === upper;
      let count = one;
      let logHere = logCount;
      let ranks = rank(start);
      for (let a = start; stride <= Math.abs(end - a); a += direction * stride) {
        let ratio;
        if (stride === 1) {
          ratio = direction === 1 ? ratioUp(a) : 1 / ratioUp(a - 1);
        } else {
          const logNext = logProbability(a + direction * stride);
          ratio = exp(logNext - logHere);
          logHere = logNext;
        }
        const bound = towardTail ? one : ranks;
        if (ratio < 1 && times(scaled(count, ratio / (1 - ratio)), bound) <= NEGLIGIBLE * sum) break;
        if (!towardTail && (ranks === 0 || times(whole, ranks) <= NEGLIGIBLE * sum)) break;
        count = scaled(count, ratio);
        ranks = rank(a + direction * stride);
        sum += times(count, ranks);
      }
    }
    sum *= stride;
    const logTail = logCount + (linear ? 0 : logRank) + log(sum);
    return { share: linear ? exp(logCount) * sum : exp(logTail), log: logTail };
  }

  /**
   * The spacing at which the terms of a tail are added: the power of two at
   * or under half the width of their bell at its peak, 1 for a table's
   * exact terms. A bell of standard deviation w summed at a spacing h differs
   * from its whole sum by a share of 2 exp(−2 π² w² / h²): 1e-34 at w / 2.
   */
  _strideAt(peak, n) {
    const k = this._ranked;
    if (k <= TABULATED_CELLS) return 1;
    // The curvature of the count's logarithm, and that of the ranks', whose z moves by total / √variance a cell.
    const total = this._lowest + k;
    const ofCount = 1 / (peak + 1) + 1 / (k - peak + 1) + 1 / (n - peak + 1) + 1 / (this._lowest - n + peak + 1);
    const ofRanks = (total * total) / Math.max(1, peak * (k - peak) * this._varianceOfOne());
    const half = Math.sqrt(1 / (ofCount + ofRanks)) / 2;
    let stride = 1;
    while (2 * stride <= half) stride *= 2;
    return stride;
  }

  /**
   * The number of expressing cells whose term of the tail is the largest:
   * where the terms stop rising. The search starts from the peak of the two
   * factors taken as normal curves, and doubles its step until it has the
   * peak between two numbers.
   */
  _largestTerm(n, doubled, upper, fewest, most, ratioUp, logShare) {
    const lowest = this._lowest;
    const k = this._ranked;
    const total = lowest + k;
    const rising = a => {
      const next = logShare(a + 1);
      if (next === -Infinity) return upper;
      const here = logShare(a);
      return here === -Infinity || log(ratioUp(a)) + next - here > 0;
    };
    const mean = (n * k) / total;
    const countVariance = (mean * (lowest / total) * (total - n)) / (total - 1);
    // One more expressing cell moves the doubled rank sum by `total` on average.
    const rankVariance = (mean * (k - mean) * this._varianceOfOne()) / (total * total);
    const spread = countVariance + rankVariance;
    const guess = mean + (spread > 0 ? ((doubled - n * (total + 1)) / total) * (countVariance / spread) : 0);
    // The answer lies in [low, high]: the first number from which the terms do not rise.
    let low = fewest;
    let high = most;
    let at = Math.max(fewest, Math.min(most, Math.round(guess)));
    if (at < most && rising(at)) {
      low = at + 1;
      for (let step = 1; low + step < high; step *= 2) {
        at = low + step;
        if (!rising(at)) { high = at; break; }
        low = at + 1;
      }
    } else {
      high = at;
      for (let step = 1; high - step >= low; step *= 2) {
        at = high - step;
        if (rising(at)) { low = at + 1; break; }
        high = at;
      }
    }
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (rising(middle)) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  // --------------------------------------------------------------------------
  // The ranks of a expressing cells
  // --------------------------------------------------------------------------

  /** The variance of the doubled rank sum of a of the k cells, over a (k − a): the ties' variance, times 4. */
  _varianceOfOne() {
    const k = this._ranked;
    return this._blocks < 2 ? 0 : (k + 1 - this._tieTerm / (k * (k - 1))) / 3;
  }

  /**
   * The share of the choices of a of the k expressing cells whose doubled
   * mid-ranks sum to `sum` or more (`upper`), or to `sum` or less.
   */
  _rankShare(a, sum, upper) {
    const k = this._ranked;
    const b = k - a;
    const all = k * (k + 1);
    // The other b cells hold the rest of the ranks: the side with fewer cells answers.
    if (b < a) return this._shareOfFewer(b, all - sum, !upper);
    return this._shareOfFewer(a, sum, upper);
  }

  _shareOfFewer(a, sum, upper) {
    if (a === 0) return (upper ? sum <= 0 : sum >= 0) ? 1 : 0;
    const k = this._ranked;
    if (k <= TABULATED_CELLS) {
      const table = this._tableOfRanks();
      return upper ? table.atLeast(a, sum) : table.atMost(a, sum);
    }
    if (a <= 2) {
      const choices = a === 1 ? k : (k * (k - 1)) / 2;
      const count = from => (a === 1 ? this._cellsFrom(from) : this._pairsFrom(from));
      return (upper ? count(sum) : choices - count(sum + 1)) / choices;
    }
    return exp(this._logShareOfMany(a, sum, upper));
  }

  /** The logarithm of `_rankShare`, which no far tail underflows. */
  _rankLogShare(a, sum, upper) {
    const k = this._ranked;
    const b = k - a;
    return b < a ? this._logShareOfFewer(b, k * (k + 1) - sum, !upper) : this._logShareOfFewer(a, sum, upper);
  }

  _logShareOfFewer(a, sum, upper) {
    if (this._ranked <= TABULATED_CELLS || a <= 2) return log(this._shareOfFewer(a, sum, upper));
    return this._logShareOfMany(a, sum, upper);
  }

  /**
   * That share's logarithm where no count answers: the normal with half a
   * rank of continuity correction, or the untied ranks' tail where that is
   * the smaller, since ties only bring the ranks' sum closer to its mean;
   * and none or all where the sum lies outside what a of these cells can
   * have, which `_largestTerm` and `_tail` need said for every a alike.
   */
  _logShareOfMany(a, sum, upper) {
    const k = this._ranked;
    const b = k - a;
    // Doubled, how far the sum lies past its mean, on the tail's side.
    const beyond = upper ? sum - a * (k + 1) : a * (k + 1) - sum;
    if (beyond > 0) {
      if (upper ? sum > k * (k + 1) - this._leastSum(b) : sum < this._leastSum(a)) return -Infinity;
    } else if (upper ? sum <= this._leastSum(a) : sum >= k * (k + 1) - this._leastSum(b)) {
      return 0;
    }
    const variance = a * b * this._varianceOfOne();
    const z = (beyond - 1) / Math.sqrt(variance);
    const normal = normalLogSurvival(z);
    return z > THINNER_TAIL_FROM ? Math.min(normal, rankSumLogSurvival(a, b, beyond / 2)) : normal;
  }

  _tableOfRanks() {
    if (this._table === null) {
      const k = this._ranked;
      if (this._blocks === k) {
        this._table = untiedTable(k);
      } else {
        const ranks = new Float64Array(k);
        let cell = 0;
        for (let block = 0; block < this._blocks; block++) {
          ranks.fill(this._ranks[block], cell, cell + this._sizes[block]);
          cell += this._sizes[block];
        }
        this._table = new RankSumTable(ranks);
      }
    }
    return this._table;
  }

  /** The ranked cells before a block. */
  _before(block) {
    return (this._ranks[block] - this._sizes[block] - 1) / 2;
  }

  /** The least doubled ranks a of the cells can sum to: whole blocks of c cells sum to c (c + 1), as untied ones do. */
  _leastSum(a) {
    let low = 0;
    let high = this._blocks - 1;
    while (low < high) {
      const middle = (low + high + 1) >>> 1;
      if (this._before(middle) < a) low = middle;
      else high = middle - 1;
    }
    const whole = this._before(low);
    return whole * (whole + 1) + (a - whole) * this._ranks[low];
  }

  /** The cells whose doubled mid-rank is `sum` or more. */
  _cellsFrom(sum) {
    let low = 0;
    let high = this._blocks;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (this._ranks[middle] >= sum) high = middle;
      else low = middle + 1;
    }
    return low === this._blocks ? 0 : this._ranked - this._before(low);
  }

  /** The pairs of cells whose doubled mid-ranks sum to `sum` or more. */
  _pairsFrom(sum) {
    const ranks = this._ranks;
    const sizes = this._sizes;
    // Ordered pairs, a cell with itself among them, then without those and halved.
    let ordered = 0;
    let partner = this._blocks;
    let cells = 0;
    for (let block = 0; block < this._blocks; block++) {
      while (partner > 0 && ranks[block] + ranks[partner - 1] >= sum) cells += sizes[--partner];
      ordered += sizes[block] * cells;
      if (2 * ranks[block] >= sum) ordered -= sizes[block];
    }
    return ordered / 2;
  }
}
