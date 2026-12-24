/**
 * @fileoverview How much of each cell's protein counts is the cell's own
 * technical noise, and how far each protein follows it, as dsb tells it
 * (Mulè, Martins & Tsang 2022; `DSBNormalizeProtein`, CC0): what is taken
 * off a protein's background-corrected values.
 *
 * A count x of protein j is `y = (log(x + 10) − mean_j) / sd_j`, by the mean
 * and the standard deviation of the protein in the empty droplets
 * (`../dsb-values.js`, the one spelling of the values).
 *
 * - **A cell's background.** Its proteins are of two kinds, those it has and
 *   those it has not: a mixture of two normal distributions on its values,
 *   from a start that puts the upper half in one and the lower in the other.
 *   It is fitted with one spread for both and with one each, and the fit of
 *   the better BIC is taken; the cell's background is the mean of the lower.
 *   The rounds are an EM's, until the log-likelihood moves less than
 *   `tolerance` of itself, and the means are of the last responsibilities.
 * - **A cell's noise.** With isotype controls, the first principal component
 *   over the cells of the background and the controls' values, each
 *   standardized: 0 is the average cell's, and it grows with the background.
 *   Without them, the background itself, as dsb takes it.
 * - **A protein's slope**: least squares of its values on the noise. The
 *   normalized value is `y − slope · noise`.
 *
 * A cell with no count of any protein has no noise, and adds to nothing. A
 * cell neither mixture fits (its values are too few or too alike) takes the
 * mean of its lower half as its background, and is counted. A protein no
 * background is known of (`sd` not above 0) has no value: it takes no part
 * in a cell's fit, and its slope is NaN.
 *
 * A cell's fit reads its values in the order of the proteins, and a
 * protein's sums its cells in ascending pass row, so a matrix stored by
 * cells and the same one stored by genes give the same bits. By genes the
 * counts of a part of the cells at a time are held as rows
 * (`../pass/parts.js`) for their fit, and the matrix is read once more for
 * the slopes.
 *
 * Inputs: the stream `X` of counts over the proteins; `mean`, `sd` (f64, one
 * a protein); `isotypes` (i32: positions among the stream's proteins of
 * those with a background, ascending); `scopeRow` (`../pass/`). Params: `tolerance`,
 * `rounds` (the most of one fit), `estimated` (whether a fraction is a count
 * too). Outputs: `noise` (f32 at scope rows, NaN
 * for a cell without one), `slope` (f64, one a protein). Summary: `cells`
 * (those with a noise), `empty` (those without a count), `oneSpread` (cells
 * of one spread), `unfitted`, `unsettled` (cells whose fit met `rounds`),
 * `share` (of the background's and the controls' variance, what the noise
 * holds), and the kinds of the entries.
 *
 * @module numerics/programs/dsb
 */

import { ContractError } from '../../utils/errors.js';
import { formatCountOf } from '../../utils/format-units.js';
import { expOfNonPositive, log } from '../det-math.js';
import { dsbCorrected } from '../dsb-values.js';
import { symmetricEigen, symmetricEigenValuesAt, symmetricEigenWorkLength } from '../linalg/sym-eigen.js';
import { medianInPlace } from '../order-stats.js';
import { exampleCounts, firstAtOrAfter, passOrderOf, streamOfMatrix } from '../pass/blocks.js';
import { BY_CELLS, BY_GENES } from '../pass/cuts.js';
import { geneRunEnd, geneRunFirst, grainEnd, grainFirst } from '../pass/grain.js';
import { addEntryKinds, ENTRY_COUNTERS, notCounts } from '../pass/kinds.js';
import { partEnd, partFirst, partPlace, partsOf } from '../pass/parts.js';
import {
  blockOf, geneRunReads, geneUnitEnd, geneUnitFirst, geneUnitReads, geneUnitsOf, grainOf, grainReads, rowUnitReads, scopeRowOf, streamBuffers,
  streamShape,
} from '../pass/stream.js';
import { defineProgram } from '../program.js';

/** The bytes of a stored entry in the stream: its value and where it is. */
const STREAM_ENTRY_BYTES = 8;

/** The least variance a component may have: under it the likelihood has no bound. */
const LEAST_VARIANCE = 2 ** -52;

const HALF_LOG_TWO_PI = 0.9189385332046728;

/** What the units that fit cells hand back, after the kinds of the entries. */
const ONE_SPREAD = 0;
const UNFITTED = 1;
const UNSETTLED = 2;
const EMPTY = 3;
const FIT_COUNTERS = 4;

/** Where a fit leaves its numbers in `fit`: the lower mean, and 1 where it met the most rounds. */
const LOWER = 0;
const LATE = 1;
const FIT_NUMBERS = 2;

/** A product of numbers up to 2 is taken the logarithm of before it reaches this. */
const LARGE_PRODUCT = 2 ** 900;

/** @returns {never} */
function refuse(code, words) {
  throw new ContractError(code, `Program 'dsb': ${words}`);
}

/**
 * The mixture of two normal distributions of the `count` values `y`, of one
 * spread or two, from the start `middle` (the values above it are of the
 * upper). Answers its log-likelihood, NaN where it has none, and leaves the
 * lower mean in `fit`. `upper` is the work: each value's share in the upper.
 *
 * @param {Float64Array} y
 * @param {number} count
 * @param {number} middle
 * @param {boolean} oneSpread
 * @param {{tolerance: number, rounds: number}} params
 * @param {Float64Array} upper
 * @param {Float64Array} fit
 * @returns {number}
 */
function fitMixture(y, count, middle, oneSpread, { tolerance, rounds }, upper, fit) {
  for (let j = 0; j < count; j++) upper[j] = y[j] > middle ? 1 : 0;
  let before = -Infinity;
  let likelihood = NaN;
  let last = false;
  for (let round = 1; ; round++) {
    let inUpper = 0;
    let sumLower = 0;
    let sumUpper = 0;
    for (let j = 0; j < count; j++) {
      const share = upper[j];
      inUpper += share;
      sumUpper += share * y[j];
      sumLower += (1 - share) * y[j];
    }
    const inLower = count - inUpper;
    const lower = sumLower / inLower;
    if (last) {
      fit[LOWER] = lower;
      return likelihood;
    }
    const higher = sumUpper / inUpper;
    let spreadLower = 0;
    let spreadUpper = 0;
    for (let j = 0; j < count; j++) {
      const fromLower = y[j] - lower;
      const fromUpper = y[j] - higher;
      spreadLower += (1 - upper[j]) * fromLower * fromLower;
      spreadUpper += upper[j] * fromUpper * fromUpper;
    }
    if (oneSpread) {
      spreadLower = (spreadLower + spreadUpper) / count;
      spreadUpper = spreadLower;
    } else {
      spreadLower /= inLower;
      spreadUpper /= inUpper;
    }
    if (!(spreadLower > LEAST_VARIANCE && spreadUpper > LEAST_VARIANCE)) return NaN;
    const constLower = log(inLower / count) - 0.5 * log(spreadLower) - HALF_LOG_TWO_PI;
    const constUpper = log(inUpper / count) - 0.5 * log(spreadUpper) - HALF_LOG_TWO_PI;
    const byLower = 0.5 / spreadLower;
    const byUpper = 0.5 / spreadUpper;
    likelihood = 0;
    // Each value's density is the larger part times 1 + the smaller's ratio to it: the ratios' product is taken the
    // logarithm of once.
    let product = 1;
    for (let j = 0; j < count; j++) {
      const fromLower = y[j] - lower;
      const fromUpper = y[j] - higher;
      const inIt = constLower - fromLower * fromLower * byLower;
      const above = constUpper - fromUpper * fromUpper * byUpper;
      const ratio = expOfNonPositive(above > inIt ? inIt - above : above - inIt);
      upper[j] = (above > inIt ? 1 : ratio) / (1 + ratio);
      likelihood += above > inIt ? above : inIt;
      product *= 1 + ratio;
      if (product > LARGE_PRODUCT) {
        likelihood += log(product);
        product = 1;
      }
    }
    likelihood += log(product);
    if (Math.abs(before - likelihood) / (1 + Math.abs(likelihood)) <= tolerance) last = true;
    else if (round === rounds) {
      last = true;
      fit[LATE] = 1;
    }
    before = likelihood;
  }
}

/** The mean of the values at or under `middle`: the background of a cell no mixture fits. */
function lowerHalf(y, count, middle) {
  let sum = 0;
  let held = 0;
  for (let j = 0; j < count; j++) {
    if (y[j] > middle) continue;
    sum += y[j];
    held++;
  }
  return sum / held;
}

/**
 * The background of the cell whose values lie in the scratch `y` (NaN for a protein without one), and its
 * isotype controls' values beside it: row `row` of `signals`.
 */
function keepSignals(c, row) {
  const { S, v, part } = c;
  const { y, known, sorted, upper, fit, isotypes, signals } = v;
  let count = 0;
  for (let j = 0; j < S.G; j++) {
    if (y[j] !== y[j]) continue;
    known[count] = y[j];
    sorted[count++] = y[j];
  }
  const middle = medianInPlace(sorted, count);
  const at = ENTRY_COUNTERS.length;
  fit[LATE] = 0;
  // The two by their BIC, twice the likelihood less log(count) a number estimated: one spread is a number fewer.
  const one = 2 * fitMixture(known, count, middle, true, c.params, upper, fit) + log(count);
  let background = fit[LOWER];
  const late = fit[LATE];
  fit[LATE] = 0;
  const two = 2 * fitMixture(known, count, middle, false, c.params, upper, fit);
  if (one !== one && two !== two) {
    part[at + UNFITTED]++;
    background = lowerHalf(known, count, middle);
  } else if (two !== two || one >= two) {
    part[at + ONE_SPREAD]++;
    if (late === 1) part[at + UNSETTLED]++;
  } else {
    background = fit[LOWER];
    if (fit[LATE] === 1) part[at + UNSETTLED]++;
  }
  const base = row * S.K;
  for (let k = 0; k < S.K - 1; k++) signals[base + k] = y[isotypes[k]];
  signals[base + S.K - 1] = background;
}

/** A pass row that has no count: its signals say so. */
function keepNone(c, row) {
  c.part[ENTRY_COUNTERS.length + EMPTY]++;
  c.v.signals.fill(NaN, row * c.S.K, (row + 1) * c.S.K);
}

/** Add an entry of protein `gene` and pass row `row` to the protein's sums, above what a count of 0 is. */
function addEntry(v, K, gene, row, value) {
  const { mean, sd, zero, signals, first, cross } = v;
  const base = row * K;
  if (signals[base] !== signals[base] || zero[gene] !== zero[gene]) return;
  const above = dsbCorrected(value, mean[gene], sd[gene]) - zero[gene];
  first[gene] += above;
  for (let k = 0; k < K; k++) cross[gene * K + k] += above * signals[base + k];
}

/** Tell `into` that a unit writes the sums of the proteins `[from, to)`. */
function writeSums(into, S, from, to) {
  into.write('first', from, to);
  into.write('cross', from * S.K, to * S.K);
}

export const DSB = defineProgram({
  id: 'dsb',
  wasm: false,
  // By genes a cell's values are not together: they are held as rows a part at a time, and read once more for the slopes.
  streams: { X: { traversals: S => (S.orientation === BY_CELLS ? 1 : S.parts + 1) } },

  shape(params, lengths, { X }) {
    const pass = streamShape(X, lengths, refuse);
    const { tolerance, rounds } = params;
    if (!(tolerance > 0)) refuse('dsb-tolerance', `tolerance is a share of the log-likelihood above 0, not ${String(tolerance)}.`);
    if (!Number.isSafeInteger(rounds) || rounds < 1) refuse('dsb-rounds', `rounds is the most a fit takes, 1 or more, not ${String(rounds)}.`);
    if (X.genes < 2) refuse('dsb-proteins', `a cell's background is told from 2 proteins or more, not ${X.genes}.`);
    for (const name of ['mean', 'sd']) {
      if (lengths[name] !== X.genes) refuse(`dsb-${name}-length`, `${name} holds ${formatCountOf(lengths[name], 'value')}: one a protein (${X.genes}).`);
    }
    if (lengths.isotypes > X.genes) refuse('dsb-isotypes-length', `isotypes names ${formatCountOf(lengths.isotypes, 'protein')}, of a stream of ${X.genes}.`);
    const { parts, partRows } = X.orientation === BY_CELLS
      ? { parts: 1, partRows: 0 }
      : partsOf(X, X.genes * Float32Array.BYTES_PER_ELEMENT, X.entriesMost * STREAM_ENTRY_BYTES);
    return { ...pass, parts, partRows, K: lengths.isotypes + 1, estimated: params.estimated === true ? 1 : 0 };
  },

  buffers: S => ({
    noise: { type: 'f32', length: S.n, role: 'output' },
    slope: { type: 'f32', length: S.G, role: 'output' },
    ...streamBuffers(S, 'X'),
    mean: { type: 'f64', length: S.G, role: 'input' },
    sd: { type: 'f64', length: S.G, role: 'input' },
    isotypes: { type: 'i32', length: S.K - 1, role: 'input' },
    // The value of a count of 0 of each protein, NaN for one without a background.
    zero: { type: 'f64', length: S.G, role: 'state' },
    // By pass row: its isotype controls' values and its background, NaN for a cell without a count.
    signals: { type: 'f64', length: S.n * S.K, role: 'state' },
    // Each signal's mean over the cells, and what the noise takes of it above that; last, the noise's squares summed, about its mean.
    center: { type: 'f64', length: S.K, role: 'state' },
    weight: { type: 'f64', length: S.K + 1, role: 'state' },
    // By protein, over the cells with a count: its values above a count of 0 summed, and times each signal.
    first: { type: 'f64', length: S.G, role: 'state' },
    cross: { type: 'f64', length: S.G * S.K, role: 'state' },
    // By genes: the counts of a part's cells, `partRows` of them a row unit.
    counts: {
      type: 'f32', length: S.orientation === BY_GENES ? S.rowUnits * S.partRows * S.G : 0, role: 'state',
      ...(S.orientation === BY_GENES ? { owned: { by: S.rowUnits, row: S.partRows * S.G } } : {}),
    },
    // A cell's values by protein, and those there are of them, in order.
    y: { type: 'f64', length: S.G, role: 'scratch' },
    known: { type: 'f64', length: S.G, role: 'scratch' },
    sorted: { type: 'f64', length: S.G, role: 'scratch' },
    upper: { type: 'f64', length: S.G, role: 'scratch' },
    fit: { type: 'f64', length: FIT_NUMBERS, role: 'scratch' },
    // The signals' covariances and their eigenpairs.
    work: { type: 'f64', length: symmetricEigenWorkLength(S.K), role: 'scratch' },
  }),

  phases: {
    // What a count of 0 is of each protein. Answers the proteins with a background, and the isotype controls out of place.
    setup: {
      units: () => 1,
      scratch: [],
      partial: 2,
      sends: (S, b) => b.zero,
      writes: (S, a, u, P, into) => into.write('zero', 0, S.G),
      run(c) {
        const { mean, sd, zero, isotypes } = c.v;
        for (let gene = 0; gene < c.S.G; gene++) {
          const known = sd[gene] > 0 && Number.isFinite(sd[gene]) && Number.isFinite(mean[gene]);
          if (known) c.part[0]++;
          zero[gene] = known ? dsbCorrected(0, mean[gene], sd[gene]) : NaN;
        }
        for (let k = 0; k < isotypes.length; k++) {
          const gene = isotypes[k];
          if (!(gene >= 0 && gene < c.S.G && (k === 0 || gene > isotypes[k - 1]) && zero[gene] === zero[gene])) c.part[1]++;
        }
      },
    },
    // By cells: unit u fits the rows of the block's u-th grain.
    rows: {
      stream: 'X',
      reads: (S, a, u, P, into) => grainReads(S, a, u, P.X, into),
      units: S => (S.orientation === BY_CELLS ? S.blockUnits : 0),
      scratch: ['y', 'known', 'sorted', 'upper', 'fit'],
      partial: ENTRY_COUNTERS.length + FIT_COUNTERS,
      sends: S => 8 * S.K * Math.min(S.n, S.blockMajors),
      writes: (S, a, u, P, into) => {
        const grain = grainOf(P.X, blockOf(S, a[0]), u);
        if (grain >= 0) into.write('signals', grainFirst(S, grain) * S.K, grainEnd(S, grain) * S.K);
      },
      run(c, u, a) {
        const { S, v } = c;
        const { head, ptr, minor, val, mean, sd, zero, y } = v;
        const grain = grainOf(c.streams.X, blockOf(S, a[0]), u);
        if (grain < 0) return;
        const to = grainEnd(S, grain);
        for (let row = grainFirst(S, grain); row < to; row++) {
          const from = ptr[row - head[0]];
          const end = ptr[row - head[0] + 1];
          addEntryKinds(c.part, 0, val, from, end, 0);
          if (from === end) {
            keepNone(c, row);
            continue;
          }
          for (let j = 0; j < S.G; j++) y[j] = zero[j];
          for (let e = from; e < end; e++) {
            const gene = minor[e];
            if (zero[gene] === zero[gene]) y[gene] = dsbCorrected(val[e], mean[gene], sd[gene]);
          }
          keepSignals(c, row);
        }
      },
    },
    // By cells: unit u owns a run of proteins and adds their entries in every row of the block.
    sumRows: {
      stream: 'X',
      reads: (S, a, u, P, into) => geneRunReads(S, u, into),
      units: S => (S.orientation === BY_CELLS ? S.geneUnits : 0),
      scratch: [],
      sends: (S, b) => b.first + b.cross,
      writes: (S, a, u, P, into) => writeSums(into, S, geneRunFirst(S, u), geneRunEnd(S, u)),
      run(c, u) {
        const { S, v } = c;
        const { head, ptr, minor, val } = v;
        const low = geneRunFirst(S, u);
        const high = geneRunEnd(S, u);
        for (let row = 0; row < head[1] - head[0]; row++) {
          const end = ptr[row + 1];
          for (let e = firstAtOrAfter(minor, ptr[row], end, low); e < end && minor[e] < high; e++) addEntry(v, S.K, minor[e], head[0] + row, val[e]);
        }
      },
    },
    // By genes: row unit u places the block's counts of its rows of part a[1].
    place: {
      stream: 'X',
      reads: (S, a, u, P, into) => rowUnitReads(S, u, into),
      owns: ['counts'],
      units: S => (S.orientation === BY_GENES ? S.rowUnits : 0),
      scratch: [],
      partial: ENTRY_COUNTERS.length,
      sends: () => 0,
      writes: (S, a, u, P, into) => into.write('counts', u * S.partRows * S.G, (u + 1) * S.partRows * S.G),
      run(c, u, a) {
        const { S, v } = c;
        const { head, ptr, minor, val, counts } = v;
        const first = partFirst(S, u, a[1]);
        const end = partEnd(S, u, a[1]);
        const base = partPlace(S, u, a[1], first) * S.G - c.from.counts;
        if (blockOf(S, a[0]) === 0) counts.fill(0, base, base + (end - first) * S.G);
        for (let gene = head[0]; gene < head[1]; gene++) {
          const past = ptr[gene - head[0] + 1];
          const from = firstAtOrAfter(minor, ptr[gene - head[0]], past, first);
          let to = from;
          for (; to < past && minor[to] < end; to++) counts[base + (minor[to] - first) * S.G + gene] = val[to];
          addEntryKinds(c.part, 0, val, from, to, 0);
        }
      },
    },
    // By genes: row unit u fits its cells of part a[0].
    held: {
      owns: ['counts'],
      units: S => (S.orientation === BY_GENES ? S.rowUnits : 0),
      scratch: ['y', 'known', 'sorted', 'upper', 'fit'],
      partial: ENTRY_COUNTERS.length + FIT_COUNTERS,
      sends: S => 8 * S.K * S.rowUnits * S.partRows,
      writes: (S, a, u, P, into) => into.write('signals', partFirst(S, u, a[0]) * S.K, partEnd(S, u, a[0]) * S.K),
      run(c, u, a) {
        const { S, v } = c;
        const { counts, mean, sd, zero, y } = v;
        const end = partEnd(S, u, a[0]);
        for (let row = partFirst(S, u, a[0]); row < end; row++) {
          const base = partPlace(S, u, a[0], row) * S.G - c.from.counts;
          let any = false;
          for (let j = 0; j < S.G; j++) {
            const count = counts[base + j];
            if (count !== 0) any = true;
            y[j] = count === 0 || zero[j] !== zero[j] ? zero[j] : dsbCorrected(count, mean[j], sd[j]);
          }
          if (any) keepSignals(c, row);
          else keepNone(c, row);
        }
      },
    },
    // By genes: unit u adds the entries of the proteins of its gene unit.
    sumGenes: {
      stream: 'X',
      reads: (S, a, u, P, into) => geneUnitReads(S, a, u, P.X, into),
      units: S => (S.orientation === BY_GENES ? S.blockUnits : 0),
      scratch: [],
      sends: S => 8 * (1 + S.K) * Math.min(S.G, S.blockMajors),
      weight: (S, a, u, P) => {
        const j = blockOf(S, a[0]);
        return u < geneUnitsOf(P.X, j) ? geneUnitEnd(P.X, j, u) - geneUnitFirst(P.X, j, u) : 0;
      },
      writes: (S, a, u, P, into) => {
        const j = blockOf(S, a[0]);
        if (u < geneUnitsOf(P.X, j)) writeSums(into, S, geneUnitFirst(P.X, j, u), geneUnitEnd(P.X, j, u));
      },
      run(c, u, a) {
        const { S, v } = c;
        const j = blockOf(S, a[0]);
        if (u >= geneUnitsOf(c.streams.X, j)) return;
        const { head, ptr, minor, val } = v;
        const high = geneUnitEnd(c.streams.X, j, u);
        for (let gene = geneUnitFirst(c.streams.X, j, u); gene < high; gene++) {
          for (let e = ptr[gene - head[0]]; e < ptr[gene - head[0] + 1]; e++) addEntry(v, S.K, gene, minor[e], val[e]);
        }
      },
    },
    // Each cell's noise, of its signals. Answers the cells with one, and the share of the signals' variance it holds.
    noise: {
      units: () => 1,
      scratch: ['work'],
      partial: 2,
      sends: (S, b) => b.noise + b.center + b.weight,
      writes: (S, a, u, P, into) => {
        into.write('noise', 0, S.n);
        into.write('center', 0, S.K);
        into.write('weight', 0, S.K + 1);
      },
      run(c) {
        const { S, v, part } = c;
        const { signals, center, weight, noise, scopeRow, work } = v;
        const { K } = S;
        let cells = 0;
        for (let k = 0; k < K; k++) center[k] = 0;
        for (let base = 0; base < S.n * K; base += K) {
          if (signals[base] !== signals[base]) continue;
          cells++;
          for (let k = 0; k < K; k++) center[k] += signals[base + k];
        }
        for (let k = 0; k < K; k++) center[k] /= cells;
        let held = 1;
        if (K === 1) weight[0] = 1;
        else held = componentOf(signals, S.n, K, center, work, weight);
        let squares = 0;
        for (let row = 0; row < S.n; row++) {
          let above = signals[row * K] === signals[row * K] ? 0 : NaN;
          for (let k = 0; k < K; k++) if (weight[k] !== 0) above += weight[k] * (signals[row * K + k] - center[k]);
          noise[scopeRowOf(S, scopeRow, row)] = K === 1 ? signals[row] : above;
          if (above === above) squares += above * above;
        }
        weight[K] = squares;
        part[0] = cells;
        part[1] = held;
      },
    },
    // Each protein's slope on the noise, of its sums.
    slopes: {
      units: S => S.geneUnits,
      scratch: [],
      sends: (S, b) => b.slope,
      writes: (S, a, u, P, into) => into.write('slope', geneRunFirst(S, u), geneRunEnd(S, u)),
      run(c, u) {
        const { S, v } = c;
        const { first, cross, center, weight, zero, slope } = v;
        for (let gene = geneRunFirst(S, u); gene < geneRunEnd(S, u); gene++) {
          let sum = 0;
          for (let k = 0; k < S.K; k++) if (weight[k] !== 0) sum += weight[k] * (cross[gene * S.K + k] - first[gene] * center[k]);
          slope[gene] = zero[gene] !== zero[gene] ? NaN : weight[S.K] > 0 ? sum / weight[S.K] : 0;
        }
      },
    },
  },

  *plan(S) {
    const [known, misplaced] = yield ['setup'];
    if (known < 2) refuse('dsb-background', `a cell's background is told from 2 proteins or more with one of their own (sd a number above 0), not ${known}.`);
    if (misplaced > 0) refuse('dsb-isotypes', 'isotypes are positions among the stream\'s proteins of those with a background, ascending.');
    const kinds = ENTRY_COUNTERS.map(() => 0);
    const fits = new Array(FIT_COUNTERS).fill(0);
    const count = part => {
      for (let i = 0; i < part.length; i++) {
        if (i < kinds.length) kinds[i] += part[i];
        else fits[i - kinds.length] += part[i];
      }
    };
    const summaryOf = (cells, share) => {
      const [, nonFinite, negative, nonInteger] = kinds;
      return {
        summary: {
          cells, empty: fits[EMPTY], oneSpread: fits[ONE_SPREAD], unfitted: fits[UNFITTED], unsettled: fits[UNSETTLED], share,
          nonFinite, negative, nonInteger, notCounts: unreadable(),
        },
      };
    };
    const unreadable = () => notCounts(kinds, S.estimated === 1);
    // What the cells' mixtures counted is of values that are no counts, and of as many as a cut had read by then: nothing.
    const ended = () => {
      fits.fill(0);
      return summaryOf(0, 0);
    };
    if (S.orientation === BY_CELLS) {
      for (let j = 0; j < S.blocks; j++) {
        count(yield ['rows', j]);
        yield ['sumRows', j];
      }
      if (unreadable() > 0) return ended();
    } else {
      for (let part = 0; part < S.parts; part++) {
        for (let j = 0; j < S.blocks; j++) count(yield ['place', part * S.blocks + j, part]);
        if (part === S.parts - 1 && unreadable() > 0) return ended();
        count(yield ['held', part]);
      }
      for (let j = 0; j < S.blocks; j++) yield ['sumGenes', S.parts * S.blocks + j];
    }
    const [cells, share] = yield ['noise'];
    yield ['slopes'];
    return summaryOf(cells, share);
  },

  work: S => {
    const fit = { count: S.n * S.G, calls: S.orientation === BY_CELLS ? S.blocks : S.parts };
    return [
      { phase: 'setup', count: S.G, calls: 1 },
      ...(S.orientation === BY_CELLS
        ? [{ phase: 'rows', ...fit }, { phase: 'sumRows', count: S.entries, calls: S.blocks }]
        : [{ phase: 'place', count: S.entries, calls: S.parts * S.blocks }, { phase: 'held', ...fit }, { phase: 'sumGenes', count: S.entries, calls: S.blocks }]),
      { phase: 'noise', count: S.n * S.K, calls: 1 },
      { phase: 'slopes', count: S.G * S.K, calls: 1 },
    ];
  },
  rates: {
    shared: { setup: 40, rows: 2200, sumRows: 30, place: 5, held: 2200, sumGenes: 20, noise: 20, slopes: 10 },
    handed: { setup: 40, rows: 2500, sumRows: 40, place: 5, held: 2500, sumGenes: 30, noise: 20, slopes: 10 },
  },
  examples: [
    {
      name: 'a panel of 9 with two isotype controls, a shuffled scope of some cells, a cell without a count',
      params: { tolerance: 1e-5, rounds: 200 },
      inputs: rng => {
        const matrix = exampleCounts(rng, { rows: 170, genes: 9, density: 0.7, dropRows: [12] });
        const scope = Int32Array.from({ length: 170 }, (_, row) => (row * 77) % 170).filter(row => row % 6 !== 4);
        return {
          X: streamOfMatrix(matrix, { scope, slotEntries: 200, unitEntries: 30 }), ...panel(rng, 9), isotypes: Int32Array.of(3, 7),
          scopeRow: passOrderOf(scope).scopeRow,
        };
      },
    },
    {
      name: 'three proteins and no isotype control, one of four without a background',
      params: { tolerance: 1e-5, rounds: 1 },
      inputs: rng => {
        const { mean, sd } = panel(rng, 4);
        sd[1] = 0;
        return {
          X: streamOfMatrix(exampleCounts(rng, { rows: 80, genes: 4, density: 0.8 }), { slotEntries: 90, unitEntries: 16 }), mean, sd, isotypes: new Int32Array(0),
          scopeRow: new Uint32Array(0),
        };
      },
    },
    {
      name: 'values that are not counts end it',
      params: { tolerance: 1e-5, rounds: 200 },
      inputs: rng => ({
        X: streamOfMatrix(exampleCounts(rng, { rows: 40, genes: 4, density: 0.8, values: { 5: 0.5, 9: -2 } }), { slotEntries: 60, unitEntries: 10 }), ...panel(rng, 4),
        isotypes: new Int32Array(0), scopeRow: new Uint32Array(0),
      }),
    },
  ],
});

/**
 * The first principal component of the signals, each standardized over the
 * cells with a count, into `weight`: what one unit of each signal above its
 * mean adds. A signal that is the same in every cell takes no part. Answers
 * the share of the signals' variance the component holds.
 */
function componentOf(signals, n, K, center, work, weight) {
  let cells = 0;
  for (let i = 0; i < K * K; i++) work[i] = 0;
  for (let base = 0; base < n * K; base += K) {
    if (signals[base] !== signals[base]) continue;
    cells++;
    for (let i = 0; i < K; i++) {
      const from = signals[base + i] - center[i];
      for (let k = i; k < K; k++) work[i * K + k] += from * (signals[base + k] - center[k]);
    }
  }
  let held = 0;
  for (let k = 0; k < K; k++) {
    const sd = Math.sqrt(work[k * K + k] / (cells - 1));
    weight[k] = sd > 0 ? 1 / sd : 0;
    if (sd > 0) held++;
  }
  if (held === 0) return 0;
  for (let i = 0; i < K; i++) for (let k = i; k < K; k++) work[i * K + k] *= (weight[i] * weight[k]) / (cells - 1);
  symmetricEigen(work, K, work);
  // An eigenvector is known up to its sign: the noise grows with the background, the last of the signals.
  const sign = work[K - 1] < 0 ? -1 : 1;
  const share = work[symmetricEigenValuesAt(K)] / held;
  for (let k = 0; k < K; k++) weight[k] *= sign * work[k];
  return share;
}

/** The background of an example's proteins. */
function panel(rng, proteins) {
  return {
    mean: Float64Array.from({ length: proteins }, () => log(10) + rng.unit() * 0.4),
    sd: Float64Array.from({ length: proteins }, () => 0.05 + rng.unit() * 0.3),
  };
}
