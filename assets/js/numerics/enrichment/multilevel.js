/**
 * @fileoverview The p-value of an enrichment score by the adaptive multilevel
 * split Monte Carlo scheme of fgsea (Korotkevich et al. 2021, "Fast gene set
 * enrichment analysis", bioRxiv 060012), which reaches p-values far under one
 * over the sets drawn.
 *
 * `sampleSize` random sets of one size are drawn. The half with the smaller
 * scores is replaced by copies of the other half, and every set is moved by a
 * random walk (Metropolis: one gene for another) that never leaves the scores
 * above that level's bound, the median. Each level halves the probability,
 * about, and levels are added until the bound passes the score asked about;
 * the p-value is the product of the levels' shares, each the mean of a
 * uniform sample's order statistic, taken on the log scale.
 *
 * **What decides.** A walk's step is taken when some place of the moved set
 * still reaches the bound, a comparison of two fractions of integers. It is
 * exact: doubles first, and whole numbers where the doubles lie too near each
 * other to tell (`compareExactly`). So any way of finding the answer finds the
 * same one, and each set is laid out for the search alone: its places in
 * chunks of about √size, each with its count and its sum, so a chunk that
 * cannot reach the bound is passed over whole, and the place that last
 * reached it is asked first. Equal scores are ordered by a random number a
 * set (the exclusive or of one a gene), so a level splits scores that tie.
 *
 * A set of genes that all weigh 0 is scored as `enrichment-score.js` scores
 * it, a gene as much as any other.
 *
 * A port of fgsea 1.40.0's compiled core: the same seeds give its p-values,
 * but where a random set of genes that all weigh 0 comes up (few genes a set,
 * many scores of 0), which fgsea's comparison finds equal to every score.
 * The app's elementary functions (`../det-math.js`, `../special.js`) stand in
 * for C's. fgsea's notice:
 *
 *   YEAR: 2016-2019
 *   COPYRIGHT HOLDER: Alexey Sergushichev
 *
 *   Permission is hereby granted, free of charge, to any person obtaining a
 *   copy of this software and associated documentation files (the
 *   "Software"), to deal in the Software without restriction, including
 *   without limitation the rights to use, copy, modify, merge, publish,
 *   distribute, sublicense, and/or sell copies of the Software, and to permit
 *   persons to whom the Software is furnished to do so, subject to the
 *   following conditions:
 *
 *   The above copyright notice and this permission notice shall be included
 *   in all copies or substantial portions of the Software.
 *
 *   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS
 *   OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
 *   MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN
 *   NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
 *   DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
 *   OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE
 *   USE OR OTHER DEALINGS IN THE SOFTWARE.
 *
 * @module numerics/enrichment/multilevel
 */

import { exp, log } from '../det-math.js';
import { sortInPlace } from '../order-stats.js';
import { logmdigamma } from '../special.js';
import { multilevelError } from './first-stage.js';
import { MersenneTwister, drawBelow, drawPlaces, redrawFrom } from './mt19937.js';
import { WEIGHTS_SUM } from './ranking.js';

/** The steps of a set's walk in one pass, as a share of its genes. */
const STEPS_SHARE = 0.1;

/** The share of a set's weight by which rounding moves a place's distance from the bound, at most (`reaches`). */
const ROUNDING = 2e-15;

/**
 * The sign of `a − b` for the scores of two sets of one size, each
 * `held / sum − passed / others`: `sum` the weights of the set's genes,
 * `held` those up to its peak, `passed` the other genes before the peak and
 * `others` every other gene. In doubles where they tell the two apart (each
 * quotient is at most 1 and rounded once, so the difference is within 5e-16
 * of the true one), else in whole numbers.
 *
 * @param {number} sum
 * @param {number} held
 * @param {number} passed
 * @param {number} sumB
 * @param {number} heldB
 * @param {number} passedB
 * @param {number} others
 * @returns {number} Below 0, 0 or above 0
 */
function compareScores(sum, held, passed, sumB, heldB, passedB, others) {
  if (sum === sumB && held === heldB && passed === passedB) return 0;
  const difference = held / sum - heldB / sumB - (passed - passedB) / others;
  if (difference > 1e-15 || difference < -1e-15) return difference;
  return compareExactly(sum, held, passed, sumB, heldB, passedB, others);
}

/** `compareScores` in whole numbers: the sign of the difference times `sum · sumB · others`. */
function compareExactly(sum, held, passed, sumB, heldB, passedB, others) {
  const left = (BigInt(held) * BigInt(others) + BigInt(sum) * BigInt(passedB - passed)) * BigInt(sumB);
  const right = BigInt(heldB) * BigInt(sum) * BigInt(others);
  return left > right ? 1 : left < right ? -1 : 0;
}

/** The mean of the logarithm of the `a`-th smallest of `b` uniform numbers: ψ(a) − ψ(b + 1). */
const meanLog = (a, b) => log(a / (b + 1)) - logmdigamma(a) + logmdigamma(b + 1);

/**
 * The scores of a sample of sets, each with its random number and whether
 * its enrichment score (the larger of its peak and its trough) is not below
 * 0, a set a place.
 */
class SampleScores {
  /** @param {number} sets */
  constructor(sets) {
    this.sum = new Float64Array(sets);
    this.held = new Float64Array(sets);
    this.passed = new Float64Array(sets);
    this.tie = new Uint32Array(sets);
    this.positive = new Uint8Array(sets);
  }

  /** Set `a` against set `b`: their scores, then their random numbers. */
  compare(a, b, others) {
    return compareScores(this.sum[a], this.held[a], this.passed[a], this.sum[b], this.held[b], this.passed[b], others)
      || this.tie[a] - this.tie[b];
  }
}

/**
 * The levels of one direction: peaks of the ranking as it is, or of the
 * ranking read from its other end.
 */
class Levels {
  /**
   * @param {ArrayLike<number>} weights - A gene's integer weight, by place
   * @param {number} size - The genes of a set
   * @param {number} sampleSize
   */
  constructor(weights, size, sampleSize) {
    this.weights = Int32Array.from(weights);
    this.genes = weights.length;
    this.others = this.genes - size;
    this.size = size;
    this.sampleSize = sampleSize;
    /** @type {{ scores: SampleScores, order: Int32Array, low: number }[]} A level's sample, its sets from the least score, and how many lie under its bound or at it. */
    this.levels = [];
    /** The sample's sets, each its places ascending, one after another. */
    this.sets = new Int32Array(sampleSize * size);
    this.scores = new SampleScores(sampleSize);
    this.order = new Int32Array(sampleSize);

    // The walk's layout: every set's places in chunks of the ranking, `room` a chunk.
    this.chunks = Math.max(1, Math.floor(Math.sqrt(size)));
    this.chunkOf = new Uint16Array(this.genes);
    this.room = 2 * Math.ceil(size / this.chunks) + 8;
    this.places = new Int32Array(sampleSize * this.chunks * this.room);
    this.counts = new Int32Array(sampleSize * this.chunks);
    this.sums = new Float64Array(sampleSize * this.chunks);
    // The place of each set that last reached the bound (−1: none known), and its score's integers.
    this.peak = new Int32Array(sampleSize);
    this.peakHeld = new Float64Array(sampleSize);
    this.peakPassed = new Float64Array(sampleSize);
    this.drawnFrom = redrawFrom(this.genes);
    this.takenFrom = redrawFrom(size);
  }

  /**
   * Levels until one's bound is not under `score`, the probability is under
   * `eps`, or a sample no longer splits.
   *
   * @param {number} score - Not below 0
   * @param {number} seed
   * @param {number} eps - 0 for no floor
   */
  extend(score, seed, eps) {
    const { genes, size, sampleSize, sets } = this;
    const generator = this.generator = new MersenneTwister(seed);
    this.ties = Uint32Array.from({ length: genes }, () => generator.next());
    const taken = new Uint8Array(genes);
    const drawn = new Int32Array(size);
    for (let set = 0; set < sampleSize; set++) {
      drawPlaces(generator, genes, size, taken, drawn);
      sets.set(drawn.sort(), set * size);
    }
    const held = scoreHeld(score);
    const floor = eps > 0 ? log(eps) : -Infinity;
    let logP = 0;
    while (this.split()) {
      const { scores, order, low } = this.levels[this.levels.length - 1];
      const bound = order[low - 1];
      if (compareScores(scores.sum[bound], scores.held[bound], scores.passed[bound], WEIGHTS_SUM, held, 0, this.others) >= 0) break;
      logP += meanLog(sampleSize - low + 1, sampleSize);
      if (logP < floor) break;
      this.move(scores.sum[bound], scores.held[bound], scores.passed[bound], scores.tie[bound]);
    }
  }

  /** Every set's score: its peak, its sum and its random number from its places. */
  score() {
    const { weights, ties, size, others, sampleSize, sets, scores } = this;
    for (let set = 0; set < sampleSize; set++) {
      const from = set * size;
      let sum = 0;
      let tie = 0;
      for (let i = 0; i < size; i++) {
        sum += weights[sets[from + i]];
        tie ^= ties[sets[from + i]];
      }
      const even = sum === 0;
      if (even) sum = size;
      // Scores times `sum · others`: whole numbers, exact under 2^53.
      let held = 0;
      let peak = 0;
      let peakHeld = 0;
      let peakPassed = 0;
      let farthest = 0;
      for (let i = 0; i < size; i++) {
        const place = sets[from + i];
        const passed = place - i;
        const before = held * others - passed * sum;
        if (Math.abs(before) > Math.abs(farthest)) farthest = before;
        held += even ? 1 : weights[place];
        const after = held * others - passed * sum;
        if (Math.abs(after) > Math.abs(farthest)) farthest = after;
        if (after > peak) {
          peak = after;
          peakHeld = held;
          peakPassed = passed;
        }
      }
      scores.sum[set] = sum;
      scores.held[set] = peakHeld;
      scores.passed[set] = peakPassed;
      scores.tie[set] = tie;
      scores.positive[set] = farthest >= 0 ? 1 : 0;
    }
  }

  /**
   * Scores the sample, keeps it as a level and replaces the sets under the
   * median by copies of sets drawn from the rest.
   *
   * @returns {boolean} False, with no level kept, where every set is at one score
   */
  split() {
    this.score();
    const { size, others, sampleSize, scores, order, sets, generator } = this;
    for (let set = 0; set < sampleSize; set++) order[set] = set;
    order.sort((a, b) => scores.compare(a, b, others) || scores.positive[a] - scores.positive[b] || a - b);
    const middle = order[sampleSize >> 1];
    let low = 0;
    while (scores.compare(order[low], middle, others) < 0) low++;
    // The median is the least score: the sets at it are the low ones.
    if (low === 0) while (low < sampleSize && scores.compare(order[low], order[0], others) === 0) low++;
    if (low === sampleSize) return false;
    this.levels.push({ scores, order, low });
    this.scores = new SampleScores(sampleSize);
    this.order = new Int32Array(sampleSize);

    const kept = sampleSize - low;
    const from = redrawFrom(kept);
    const next = new Int32Array(sets.length);
    for (let set = 0; set < sampleSize; set++) {
      const source = order[set < low ? low + drawBelow(generator, kept, from) : set] * size;
      next.set(sets.subarray(source, source + size), set * size);
    }
    this.sets = next;
    return true;
  }

  /**
   * Moves every set by its walk, above the bound: passes over the sample
   * until half as many steps are taken as it holds genes, then as many
   * passes again.
   *
   * @param {number} sum - The bound's score
   * @param {number} held
   * @param {number} passed
   * @param {number} tie - Its random number
   */
  move(sum, held, passed, tie) {
    this.lay();
    this.bound = { sum, held, passed, tie };
    const { size, sampleSize } = this;
    const steps = Math.max(1, Math.floor(size * STEPS_SHARE));
    const wanted = Math.floor((sampleSize * size) / 2);
    let passes = 0;
    for (let taken = 0; taken < wanted; passes++) {
      for (let set = 0; set < sampleSize; set++) taken += this.walk(set, steps);
    }
    for (let pass = 0; pass < passes; pass++) {
      for (let set = 0; set < sampleSize; set++) this.walk(set, steps);
    }
    this.gather();
  }

  /** Lays every set's places in chunks, cut where the sample's medians are, so a chunk holds about √size of them. */
  lay() {
    const { genes, size, sampleSize, sets, chunks, chunkOf, counts, sums, weights, scores } = this;
    const across = new Int32Array(sampleSize);
    let start = 0;
    for (let chunk = 0; chunk < chunks; chunk++) {
      let end = genes;
      if (chunk + 1 < chunks) {
        const nth = Math.floor(((chunk + 1) * size) / chunks);
        for (let set = 0; set < sampleSize; set++) across[set] = sets[set * size + nth];
        sortInPlace(across, 0, sampleSize);
        end = across[sampleSize >> 1];
      }
      chunkOf.fill(chunk, start, end);
      start = end;
    }
    counts.fill(0);
    sums.fill(0);
    let most = 0;
    for (let set = 0; set < sampleSize; set++) {
      for (let i = 0; i < size; i++) {
        const place = sets[set * size + i];
        const chunk = set * chunks + chunkOf[place];
        if (++counts[chunk] > most) most = counts[chunk];
        sums[chunk] += weights[place];
      }
    }
    if (most > this.room) {
      this.room = 2 * most;
      this.places = new Int32Array(counts.length * this.room);
    }
    for (let set = 0, chunk = 0, read = 0; set < sampleSize; set++) {
      let sum = 0;
      let tie = 0;
      for (let i = 0; i < chunks; i++, chunk++) {
        const at = chunk * this.room;
        for (let j = 0; j < counts[chunk]; j++) {
          const place = sets[read++];
          this.places[at + j] = place;
          tie ^= this.ties[place];
        }
        sum += sums[chunk];
      }
      scores.sum[set] = sum;
      scores.tie[set] = tie;
    }
    this.peak.fill(-1);
  }

  /** The sets read back from their chunks. */
  gather() {
    const { sets, places, counts, room } = this;
    for (let chunk = 0, write = 0; chunk < counts.length; chunk++) {
      for (let at = chunk * room, end = at + counts[chunk]; at < end; at++) sets[write++] = places[at];
    }
  }

  /** Twice the room a chunk, for a walk that filled one. */
  widen() {
    const { places, counts, room } = this;
    const wider = new Int32Array(places.length * 2);
    for (let chunk = 0; chunk < counts.length; chunk++) {
      wider.set(places.subarray(chunk * room, chunk * room + counts[chunk]), chunk * room * 2);
    }
    this.places = wider;
    this.room = room * 2;
  }

  /**
   * One set's walk: at each step one of its genes, drawn, gives way to a
   * gene drawn from the ranking, unless that one is in the set or no place
   * of the moved set reaches the bound.
   *
   * @param {number} set
   * @param {number} steps
   * @returns {number} The steps taken
   */
  walk(set, steps) {
    const { weights, ties, genes, size, others, chunks, chunkOf, counts, sums, scores, generator, bound, takenFrom, drawnFrom } = this;
    let { places, room } = this;
    const first = set * chunks;
    const perOther = 1 / others;
    const boundScore = bound.held / bound.sum - bound.passed * perOther;
    let sum = scores.sum[set];
    let tie = scores.tie[set];
    let peak = this.peak[set];
    let peakHeld = this.peakHeld[set];
    let peakPassed = this.peakPassed[set];
    let taken = 0;

    for (let step = 0; step < steps; step++) {
      let nth = drawBelow(generator, size, takenFrom);
      const place = drawBelow(generator, genes, drawnFrom);
      let source = first;
      while (counts[source] <= nth) nth -= counts[source++];
      const left = places[source * room + nth];
      const target = first + chunkOf[place];
      let slot = 0;
      const base = target * room;
      const filled = counts[target];
      while (slot < filled && places[base + slot] < place) slot++;
      if (slot < filled && places[base + slot] === place) {
        if (place === left) taken++;
        continue;
      }

      const movedSum = sum + weights[place] - weights[left];
      const movedTie = tie ^ ties[left] ^ ties[place];
      // A set at the bound's own score is above it by its random number alone.
      const strictly = (movedTie >>> 0) <= bound.tie;
      const slack = movedSum * ROUNDING;
      const boundHeld = movedSum * boundScore;
      const perPassed = movedSum * perOther;

      // The place that last reached the bound, moved with the set.
      let known = peak !== -1 && peak !== left;
      if (known) {
        if (left < peak) {
          peakPassed++;
          peakHeld -= weights[left];
        }
        if (place < peak) {
          peakPassed--;
          peakHeld += weights[place];
        }
        const over = peakHeld - peakPassed * perPassed - boundHeld;
        known = over > slack || (over >= -slack && this.reaches(movedSum, peakHeld, peakPassed, strictly));
      }

      // The gene taken out, the other put in.
      if (source === target) {
        const at = base + (nth < slot ? slot - 1 : slot);
        if (nth < slot) for (let i = base + nth; i < at; i++) places[i] = places[i + 1];
        else for (let i = base + nth; i > at; i--) places[i] = places[i - 1];
        places[at] = place;
        slot = at - base;
      } else {
        if (filled === room) {
          this.widen();
          ({ places, room } = this);
        }
        const from = source * room;
        for (let i = from + nth, end = from + counts[source] - 1; i < end; i++) places[i] = places[i + 1];
        const into = target * room;
        for (let i = into + filled; i > into + slot; i--) places[i] = places[i - 1];
        places[into + slot] = place;
        counts[source]--;
        counts[target]++;
      }
      sums[source] -= weights[left];
      sums[target] += weights[place];

      if (movedSum === 0) {
        peak = -1;
        if (!this.reachesEvenly(first, strictly)) {
          this.undo(source, nth, left, target, slot, place);
          continue;
        }
      } else if (!known) {
        // Every place, chunk by chunk, until one reaches the bound.
        peak = -1;
        let held = 0;
        let before = 0;
        for (let chunk = first; chunk < first + chunks && peak === -1; chunk++) {
          const count = counts[chunk];
          if (count === 0) continue;
          const at = chunk * room;
          // The most any place here can reach: the whole chunk held at its first place.
          if (held + sums[chunk] - (places[at] - before) * perPassed - boundHeld < -slack) {
            held += sums[chunk];
            before += count;
            continue;
          }
          for (let i = at; i < at + count; i++) {
            const here = places[i];
            held += weights[here];
            const passed = here - before++;
            const over = held - passed * perPassed - boundHeld;
            if (over > slack || (over >= -slack && this.reaches(movedSum, held, passed, strictly))) {
              peak = here;
              peakHeld = held;
              peakPassed = passed;
              break;
            }
          }
        }
        if (peak === -1) {
          this.undo(source, nth, left, target, slot, place);
          continue;
        }
      }
      sum = movedSum;
      tie = movedTie;
      taken++;
    }
    scores.sum[set] = sum;
    scores.tie[set] = tie;
    this.peak[set] = peak;
    this.peakHeld[set] = peakHeld;
    this.peakPassed[set] = peakPassed;
    return taken;
  }

  /** Whether a place's score is over the bound's, or at it unless `strictly`, in whole numbers. */
  reaches(sum, held, passed, strictly) {
    const { bound } = this;
    const sign = compareScores(sum, held, passed, bound.sum, bound.held, bound.passed, this.others);
    return strictly ? sign > 0 : sign >= 0;
  }

  /** Whether a place of a set whose genes all weigh 0 reaches the bound, each gene counted as one of `size`. */
  reachesEvenly(first, strictly) {
    const { places, room, counts, chunks, size } = this;
    let held = 0;
    for (let chunk = first; chunk < first + chunks; chunk++) {
      for (let i = chunk * room, end = i + counts[chunk]; i < end; i++) {
        const passed = places[i] - held++;
        if (this.reaches(size, held, passed, strictly)) return true;
      }
    }
    return false;
  }

  /** A step taken back: `place` out of slot `slot` of chunk `target`, `left` into slot `nth` of chunk `source`. */
  undo(source, nth, left, target, slot, place) {
    const { places, room, counts, sums, weights } = this;
    const from = target * room;
    counts[target]--;
    for (let i = from + slot, end = from + counts[target]; i < end; i++) places[i] = places[i + 1];
    const into = source * room;
    for (let i = into + counts[source]; i > into + nth; i--) places[i] = places[i - 1];
    places[into + nth] = left;
    counts[source]++;
    sums[target] -= weights[place];
    sums[source] += weights[left];
  }

  /**
   * The probability that a random set's peak reaches `score` while its
   * enrichment score is not below 0. Where no set of the last sample reaches
   * it, one is taken to.
   *
   * @param {number} score - Not below 0
   * @returns {number}
   */
  probability(score) {
    const { levels, sampleSize, others } = this;
    const held = scoreHeld(score);
    const reached = (scores, set) =>
      compareScores(scores.sum[set], scores.held[set], scores.passed[set], WEIGHTS_SUM, held, 0, others) >= 0;
    let logP = 0;
    let level = 0;
    for (; level < levels.length && !reached(levels[level].scores, levels[level].order[levels[level].low - 1]); level++) {
      logP += meanLog(sampleSize - levels[level].low + 1, sampleSize);
    }
    // The first level whose bound reaches it: its whole sample. Past the last bound: the last sample's sets over it.
    // With no level, every set of the first sample is at one score.
    const isPast = level === levels.length;
    const { scores, order, low } = levels.length > 0 ? levels[isPast ? level - 1 : level] : { scores: this.scores, order: this.order, low: 0 };
    const from = isPast ? low : 0;
    let count = 0;
    for (let i = from; i < sampleSize; i++) {
      if (scores.positive[order[i]] === 1 && reached(scores, order[i])) count++;
    }
    return Math.min(1, exp(logP + meanLog(Math.max(count, 1), sampleSize - from)));
  }
}

/** A score as a part of `WEIGHTS_SUM`, rounded down: the integers it is compared by. */
const scoreHeld = score => Math.floor(WEIGHTS_SUM * score);

/**
 * The second stage for the sets of one size: the p-value of each enrichment
 * score among random sets on its side. One run of levels serves every score
 * of a sign, and a run is a function of its arguments alone, so the sizes
 * may be shared out among workers in any way and order.
 *
 * @param {{
 *   weights: ArrayLike<number>,
 *   size: number,
 *   scores: ArrayLike<number>,
 *   sideShares: ArrayLike<number>,
 *   sampleSize: number,
 *   seed: number,
 *   eps: number,
 * }} run - `weights`: the ranking's, by place (`ranking.js`); `size`: the
 *   genes of a set, fewer than the ranking's; `sideShares`: the first
 *   stage's `sideShare` of each score; `sampleSize`: odd; `eps`: the least
 *   p-value told apart, 0 for no such floor
 * @returns {{ p: Float64Array, log2err: Float64Array }} A score a place;
 *   `log2err`: the expected standard deviation of log2 p. A p-value under
 *   `eps` is `eps`, with a NaN `log2err`
 */
export function multilevelP({ weights, size, scores, sideShares, sampleSize, seed, eps }) {
  const p = new Float64Array(scores.length);
  const log2err = new Float64Array(scores.length);
  let highest = -1;
  let lowest = 0;
  let leastShare = 1;
  for (let i = 0; i < scores.length; i++) {
    if (scores[i] > highest) highest = scores[i];
    if (scores[i] < lowest) lowest = scores[i];
    if (sideShares[i] < leastShare) leastShare = sideShares[i];
  }
  const side = (from, farthest, isOfSide) => {
    const levels = new Levels(from, size, sampleSize);
    levels.extend(farthest, seed, eps * leastShare);
    for (let i = 0; i < scores.length; i++) {
      if (!isOfSide(scores[i])) continue;
      const share = Math.min(1, levels.probability(Math.abs(scores[i])) / sideShares[i]);
      p[i] = Math.max(share, eps);
      log2err[i] = share < eps ? NaN : multilevelError(share, sampleSize);
    }
  };
  if (highest >= 0) side(weights, highest, score => score >= 0);
  if (lowest < 0) side(Array.from(weights).reverse(), -lowest, score => score < 0);
  return { p, log2err };
}
