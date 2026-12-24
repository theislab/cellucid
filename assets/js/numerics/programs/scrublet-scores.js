/**
 * @fileoverview Scrublet's doublet scores of each sample's cells (Wolock,
 * Lopez & Klein 2019, as scanpy's `pp.scrublet` runs it), from the
 * sample's principal components: doublets simulated in PCA space, every
 * point's nearest neighbours found exactly, each point scored by the share
 * of simulated doublets among them, and each sample's threshold found
 * between the two modes of its simulated doublets' scores.
 *
 * For each sample (a group code of `groupOf`; a cell of −1 is scored by
 * none), on its own, in this order:
 *
 * 1. **The pairs.** `m = ⌊cells · ratio⌋` ordered pairs of the sample's
 *    cells (positions in its cells, ascending original order), no pair
 *    twice and a cell with itself allowed, as scanpy's `sample_comb` draws
 *    them from the `cells²` grid: Floyd's algorithm, its draws `rng.js`
 *    `draw(key3(seed, sample, t), …)` (the draws are Cellucid's, not
 *    numpy's: the same distribution, other pairs), then sorted by
 *    `first · cells + second`, so the pairs are one list whatever the
 *    order they were drawn in.
 * 2. **The points.** The sample's cells' rows of `scores` (its own
 *    `components` columns), then each simulated doublet's, the mean of its
 *    parents' rows weighted by their totals over the sample's selected
 *    genes: `(T_a · p_a + T_b · p_b) / (T_a + T_b)` in float64 from the
 *    float32 rows, rounded once (`simulatedPoint`); two parents of total 0
 *    give their mean. Scrublet simulates in the counts and projects; every
 *    map between the counts normalised to a total and the components
 *    (centring, scaling, the projection) is affine, and an affine map keeps
 *    a mean whose weights sum to 1, so this is the same point in real
 *    arithmetic (`tests/numerics-doublets.test.mjs` holds it to a
 *    simulation in the counts to float rounding). A point with a value that
 *    is not finite is no point: no one's neighbour, and scored NaN.
 * 3. **The neighbours.** Each point's `kAdj − 1` nearest other points over
 *    all of the sample's, exactly (`neighbors.c` `exact_rows`, ties to the
 *    smaller point), with `k = round(0.5 · √cells)` unless `nNeighbors`
 *    gives it and `kAdj = round(k · (1 + m / cells))` (rounding half to
 *    even, as Python's `round`), at most the sample's points: scanpy's list
 *    of the point itself and its `kAdj − 1` nearest. A unit holds its block
 *    of query points' lists in scratch and drops them once their simulated
 *    neighbours are counted: no list of the sample is ever held whole.
 * 4. **The scores.** With `nd` the simulated points among a point's list
 *    (itself included), `n = kAdj`, `ρ` the expected rate and `r = m /
 *    cells`: `q = (nd + 1)/(n + 2)`, `score = q·ρ/r / (1 − ρ − q(1 − ρ −
 *    ρ/r))` (`doubletScore`, scanpy's arithmetic in its order).
 * 5. **The threshold**, after every sample: `threshold` where given, else
 *    `threshold-minimum.js` over the sample's simulated scores (NaN where it
 *    finds none); a cell is called where its score is above it.
 *
 * Inputs (at scope rows): `scores` (f32, `d` a row: a grouped PCA's, each
 * sample's columns past its own components NaN), `totals` (f64, each cell's
 * total over its sample's selected genes), `groupOf` (i32, the sample, −1
 * none). Params: `d`; `groups` (each sample's `{cells, components}`: the
 * cells `groupOf` gives it and the columns of `scores` it holds; a run
 * checks the cells against `groupOf`); `ratio` (scanpy's
 * `sim_doublet_ratio`), `nNeighbors` (null, or one `k` for every sample),
 * `expectedRate`, `seed`, `threshold` (null, or one for every sample).
 * Outputs: `doubletScore` (f64 at scope rows, NaN for a cell of no sample
 * or no point), `predicted` and `predictedMask` (u8 at scope rows: called,
 * and 1 where there is no call: no score or no threshold), `simulatedScores`
 * (f64, each sample's simulated doublets' scores in its pairs' order, the
 * samples one after the other), `threshold` (f64 a sample), `facts` (f64,
 * `SCRUBLET_FACTS` a sample). Summary: `cells`, `scored`, `samples`,
 * `simulated`, `called`, `noThreshold`, `nonFinite`.
 *
 * @module numerics/programs/scrublet-scores
 */

import { formatCountOf } from '../../utils/format-units.js';
import { draw, fmix32, key3 } from '../rng.js';
import { sortInPlace } from '../order-stats.js';
import { grainEnd, grainFirst, grainsOf } from '../pass/grain.js';
import { AGAIN, defineProgram } from '../program.js';
import { roundHalfEven } from '../scores/controls.js';
import { THRESHOLD_WORK_LENGTH, thresholdMinimum } from '../threshold-minimum.js';
import { EXACT_BLOCK, EXACT_CALL_DISTANCES, exampleLatent, nonePointer } from './neighbor-exact.js';

/** Query points a unit of the search lists at once: a block of `exact_rows`, so a unit's lists stay a few hundred kB. */
const QUERY_ROWS = EXACT_BLOCK;
/** Points a unit of the simulation writes. */
const POINT_ROWS = 2048;
/** What each sample's `facts` hold, in order. */
export const SCRUBLET_FACTS = Object.freeze(['cells', 'simulated', 'k', 'kAdj', 'components', 'called', 'calledSimulated']);
const FACTS = SCRUBLET_FACTS.length;

const TWO_32 = 2 ** 32;
const TWO_53 = 2 ** 53;
/** The low 21 bits of a draw: with a whole draw below them, an integer of 53 bits, which a float64 holds exactly. */
const HIGH_BITS = 0x1fffff;

/** @returns {never} */
function refuse(code, words) {
  throw Object.assign(new RangeError(`Program 'scrublet-scores': ${words}`), { code });
}

/** The doublets a sample of `cells` simulates: scanpy's `int(n_obs * sim_doublet_ratio)`. */
export const simulatedOf = (cells, ratio) => Math.floor(cells * ratio);

/** A sample's `k`: `nNeighbors`, or scanpy's `round(0.5 * sqrt(n_obs))`. */
export const neighborsOf = (cells, nNeighbors) => (nNeighbors === null ? roundHalfEven(0.5 * Math.sqrt(cells)) : nNeighbors);

/** A sample's list, the point itself included: scanpy's `round(k * (1 + n_sim / n_obs))`, at most its points. */
export const adjustedOf = (cells, ratio, nNeighbors) => {
  const simulated = simulatedOf(cells, ratio);
  return Math.min(cells + simulated, roundHalfEven(neighborsOf(cells, nNeighbors) * (1 + simulated / cells)));
};

/**
 * Scrublet's score of a point of `nd` simulated points among the `n` of its
 * list, at the expected rate `rho` and `r` simulated doublets a cell:
 * scanpy's `_nearest_neighbor_classifier`, operation for operation.
 *
 * @param {number} nd
 * @param {number} n
 * @param {number} rho
 * @param {number} r
 * @returns {number}
 */
export function doubletScore(nd, n, rho, r) {
  const q = (nd + 1) / (n + 2);
  return (q * rho) / r / (1 - rho - q * (1 - rho - rho / r));
}

/**
 * A simulated doublet's coordinate from its parents' (`pa`, `pb`, float32
 * values) and totals: their mean weighted by the totals, in float64, the
 * mean of the two where both totals are 0. Rounded to float32 by the caller.
 *
 * @param {number} pa
 * @param {number} ta
 * @param {number} pb
 * @param {number} tb
 * @returns {number}
 */
export function simulatedPoint(pa, ta, pb, tb) {
  const total = ta + tb;
  return total === 0 ? (pa + pb) / 2 : (ta * pa + tb * pb) / total;
}

/**
 * An integer of `[0, m)`, `m` up to 2^53, uniform: draws under `key` until
 * one falls below the largest multiple of `m` the draws reach (32 bits a
 * draw below 2^32, else 53 bits of two draws), then its remainder.
 *
 * @param {number} key
 * @param {number} m
 * @returns {number}
 */
function drawBelow(key, m) {
  if (m <= TWO_32) {
    const limit = TWO_32 - (TWO_32 % m);
    for (let i = 0; ; i++) {
      const value = draw(key, i);
      if (value < limit) return value % m;
    }
  }
  const limit = TWO_53 - (TWO_53 % m);
  for (let i = 0; ; i += 2) {
    const value = (draw(key, i) & HIGH_BITS) * TWO_32 + draw(key, i + 1);
    if (value < limit) return value % m;
  }
}

/** Where a pair's key (an integer below 2^53) is first looked for in a set of `slots` (a power of two). */
const slotOf = (value, slots) => (fmix32((value % TWO_32) ^ fmix32(Math.floor(value / TWO_32))) & (slots - 1));

/** Puts `value` in the set `seen` (−1 an empty slot) unless it is there; answers whether it was put. */
function putOnce(seen, slots, value) {
  for (let at = slotOf(value, slots); ; at = (at + 1) & (slots - 1)) {
    if (seen[at] === value) return false;
    if (seen[at] < 0) {
      seen[at] = value;
      return true;
    }
  }
}

/**
 * A sample's pairs, as keys `first · cells + second` of the `cells²` grid,
 * into `keys[0, pairs)`, ascending: Floyd's algorithm (each step `t` draws
 * an integer of `[0, top]`, `top = cells² − pairs + t`, and takes it, or
 * `top` where it was taken before), so no pair is drawn twice and every
 * set of `pairs` pairs is as likely; its draws are keyed by the seed, the
 * sample and the step. `seen` is a set of `slots` (a power of two, at least
 * twice `pairs`) it empties first.
 *
 * @param {Float64Array} keys
 * @param {Float64Array} seen
 * @param {number} slots
 * @param {number} seed
 * @param {number} sample
 * @param {number} cells
 * @param {number} pairs
 */
export function drawPairsInto(keys, seen, slots, seed, sample, cells, pairs) {
  seen.fill(-1, 0, slots);
  const grid = cells * cells;
  for (let t = 0; t < pairs; t++) {
    const top = grid - pairs + t;
    const drawn = drawBelow(key3(seed, sample, t), top + 1);
    if (putOnce(seen, slots, drawn)) {
      keys[t] = drawn;
    } else {
      putOnce(seen, slots, top);
      keys[t] = top;
    }
  }
  sortInPlace(keys, 0, pairs);
}

/**
 * Each sample's sizes, as a run resolves them: what a recipe records and a
 * price counts (the points it searches and the list a point holds).
 *
 * @param {{groups: ReadonlyArray<{cells: number, components: number}>, ratio: number, nNeighbors: number|null}} params
 * @returns {Array<{cells: number, components: number, simulated: number, k: number, kAdj: number, points: number}>}
 */
export function scrubletSampleSizes({ groups, ratio, nNeighbors }) {
  return groups.map(({ cells, components }) => {
    const simulated = cells === 0 ? 0 : simulatedOf(cells, ratio);
    return {
      cells, components, simulated, points: cells + simulated,
      k: cells === 0 ? 0 : neighborsOf(cells, nNeighbors), kAdj: cells === 0 ? 0 : adjustedOf(cells, ratio, nNeighbors),
    };
  });
}

/** Each sample's calls: its sample's sizes and where its cells and pairs start (the plan's arguments), in sample order. */
function* sampleCalls(params) {
  let cellFirst = 0;
  let pairFirst = 0;
  for (const [g, size] of scrubletSampleSizes(params).entries()) {
    if (size.cells > 0) yield { g, cellFirst, pairFirst, ...size };
    cellFirst += size.cells;
    pairFirst += size.simulated;
  }
}

export const SCRUBLET_SCORES = defineProgram({
  id: 'scrublet-scores',
  wasm: true,

  shape(params, lengths) {
    const { d, groups, ratio, nNeighbors, expectedRate, seed, threshold } = params;
    if (!Number.isSafeInteger(d) || d < 1) refuse('scrublet-scores-d', `d is ${String(d)}, not a whole number of 1 or more.`);
    if (!Array.isArray(groups) || groups.length === 0) refuse('scrublet-scores-groups', 'groups gives each sample its cells and components, one sample or more.');
    if (!(ratio > 0 && ratio < Infinity)) refuse('scrublet-scores-ratio', `ratio is a number above 0, not ${String(ratio)}.`);
    if (nNeighbors !== null && !(Number.isSafeInteger(nNeighbors) && nNeighbors >= 1)) refuse('scrublet-scores-n-neighbors', `nNeighbors is null or a whole number of 1 or more, not ${String(nNeighbors)}.`);
    if (!(expectedRate > 0 && expectedRate < 1)) refuse('scrublet-scores-expected-rate', `expectedRate is a number between 0 and 1, not ${String(expectedRate)}.`);
    if (!Number.isSafeInteger(seed)) refuse('scrublet-scores-seed', `seed is ${String(seed)}, not an integer.`);
    if (threshold !== null && !Number.isFinite(threshold)) refuse('scrublet-scores-threshold', `threshold is null or a number, not ${String(threshold)}.`);
    const n = lengths.totals;
    if (lengths.scores !== n * d || lengths.groupOf !== n) refuse('scrublet-scores-lengths', `scores, totals and groupOf hold ${d}, 1 and 1 numbers a cell: ${formatCountOf(lengths.scores, 'value')}, ${lengths.totals} and ${lengths.groupOf}.`);
    let scored = 0;
    let pairSum = 0;
    let pairMost = 0;
    let pointRowsMost = 0;
    let pointsMost = 0;
    let listMost = 0;
    for (const [g, group] of groups.entries()) {
      const { cells, components } = group ?? {};
      if (!Number.isSafeInteger(cells) || cells < 0) refuse('scrublet-scores-sample-cells', `sample ${g}'s cells are a whole number, not ${String(cells)}.`);
      if (!Number.isSafeInteger(components) || components < 1 || components > d) refuse('scrublet-scores-sample-components', `sample ${g}'s components are a whole number from 1 to ${d}, not ${String(components)}.`);
      if (cells === 0) continue;
      const simulated = simulatedOf(cells, ratio);
      // Pairs are keys of the cells² grid, integers a float64 holds exactly: a real limit, past 94 million cells a sample.
      if (cells * cells > TWO_53) refuse('scrublet-scores-sample-pairs', `sample ${g}'s ${formatCountOf(cells, 'cell')} make more pairs than a float64 counts exactly.`);
      if (simulated < 1 || simulated > cells * cells) refuse('scrublet-scores-sample-simulated', `sample ${g} simulates ${formatCountOf(simulated, 'doublet')} from ${formatCountOf(cells * cells, 'pair')} of its cells: from 1 to every pair.`);
      const kAdj = adjustedOf(cells, ratio, nNeighbors);
      if (kAdj < 1) refuse('scrublet-scores-sample-no-point', `sample ${g}'s lists hold no point (k ${neighborsOf(cells, nNeighbors)}).`);
      scored += cells;
      pairSum += simulated;
      pairMost = Math.max(pairMost, simulated);
      pointRowsMost = Math.max(pointRowsMost, cells + simulated);
      pointsMost = Math.max(pointsMost, (cells + simulated) * components);
      listMost = Math.max(listMost, kAdj - 1);
    }
    let slots = 1;
    while (slots < 2 * pairMost) slots *= 2;
    return {
      n, d, groups: groups.length, scored, pairSum, pairMost, slots, pointRowsMost, pointsMost, listMost,
      pointUnits: Math.ceil(pointRowsMost / POINT_ROWS), searchUnits: Math.ceil(pointRowsMost / QUERY_ROWS), grains: grainsOf(n),
    };
  },

  buffers: S => ({
    scores: { type: 'f32', length: S.n * S.d, role: 'input', row: S.d },
    totals: { type: 'f64', length: S.n, role: 'input' },
    groupOf: { type: 'i32', length: S.n, role: 'input' },
    // Each sample's cells (scope rows, ascending) from its start, its pairs from its pair start, and each scope row's
    // place among the samples' cells (−1 for none).
    start: { type: 'i32', length: S.groups + 1, role: 'state' },
    pairStart: { type: 'f64', length: S.groups + 1, role: 'state' },
    member: { type: 'i32', length: S.scored, role: 'state' },
    placeOf: { type: 'i32', length: S.n, role: 'state' },
    pairA: { type: 'i32', length: S.pairSum, role: 'state' },
    pairB: { type: 'i32', length: S.pairSum, role: 'state' },
    // One sample's points at a time (its cells, then its doublets; its components a row) and which are finite.
    points: { type: 'f32', length: S.pointsMost, role: 'state' },
    finite: { type: 'u8', length: S.pointRowsMost, role: 'state' },
    // Each sample's cells' scores in its cells' order, and its doublets' (the output lies over them).
    cellScore: { type: 'f64', length: S.scored, role: 'state' },
    simScore: { type: 'f64', length: S.pairSum, role: 'state' },
    thresholdOf: { type: 'f64', length: S.groups, role: 'state' },
    doubletScore: { type: 'f64', length: S.n, role: 'output' },
    predicted: { type: 'u8', length: S.n, role: 'output' },
    predictedMask: { type: 'u8', length: S.n, role: 'output' },
    simulatedScores: { type: 'f64', length: S.pairSum, role: 'output', over: 'simScore' },
    threshold: { type: 'f64', length: S.groups, role: 'output', over: 'thresholdOf' },
    facts: { type: 'f64', length: S.groups * FACTS, role: 'output' },
    // A sample's pairs as they are drawn: the set of those drawn, and the keys in the order drawn, then sorted.
    seen: { type: 'f64', length: S.slots, role: 'scratch' },
    keys: { type: 'f64', length: S.pairMost, role: 'scratch' },
    // A unit's query points' lists as they fill (`exact_rows`), their counts, and its head distances.
    rowsI: { type: 'i32', length: QUERY_ROWS * S.listMost, role: 'scratch' },
    rowsD: { type: 'f32', length: QUERY_ROWS * S.listMost, role: 'scratch' },
    count: { type: 'i32', length: QUERY_ROWS, role: 'scratch' },
    head: { type: 'f32', length: EXACT_BLOCK, role: 'scratch' },
    work: { type: 'f64', length: THRESHOLD_WORK_LENGTH, role: 'scratch' },
  }),

  phases: {
    // Each sample's cells laid in ascending order from its start; each row's place. Answers the samples whose cells
    // differ from what the params say, and the rows of a code past the samples.
    census: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.start + b.pairStart + b.member + b.placeOf,
      partial: 2,
      writes: (S, a, u, P, into) => {
        into.write('start', 0, S.groups + 1);
        into.write('pairStart', 0, S.groups + 1);
        into.write('member', 0, S.scored);
        into.write('placeOf', 0, S.n);
      },
      run(c) {
        const { S, v, params } = c;
        const { groupOf, start, pairStart, member, placeOf } = v;
        start.fill(0);
        let outside = 0;
        for (let row = 0; row < S.n; row++) {
          const g = groupOf[row];
          if (g >= 0 && g < S.groups) start[g + 1]++;
          else if (g !== -1) outside++;
        }
        let differ = 0;
        pairStart[0] = 0;
        for (let g = 0; g < S.groups; g++) {
          const cells = params.groups[g].cells;
          if (start[g + 1] !== cells) differ++;
          start[g + 1] = start[g] + cells;
          pairStart[g + 1] = pairStart[g] + (cells === 0 ? 0 : simulatedOf(cells, params.ratio));
        }
        c.part[0] = differ;
        c.part[1] = outside;
        if (differ > 0) return;
        // Each start is its sample's cursor while its cells are laid, then stands at the next one's: moved back.
        for (let row = 0; row < S.n; row++) {
          const g = groupOf[row];
          if (g >= 0 && g < S.groups) {
            placeOf[row] = start[g];
            member[start[g]++] = row;
          } else {
            placeOf[row] = -1;
          }
        }
        for (let g = S.groups; g > 0; g--) start[g] = start[g - 1];
        start[0] = 0;
      },
    },

    // A sample's pairs (`a`: the sample, its first pair, its pairs, its cells): Floyd's draws over the cells² grid,
    // sorted. One unit: the draws are a sequence.
    pairs: {
      units: () => 1,
      scratch: ['keys', 'seen'],
      sends: S => 8 * S.pairMost,
      writes: (S, a, u, P, into) => {
        into.write('pairA', a[1], a[1] + a[2]);
        into.write('pairB', a[1], a[1] + a[2]);
      },
      run(c, u, a) {
        const { seen, keys, pairA, pairB } = c.v;
        const g = a[0] | 0;
        const first = a[1] | 0;
        const pairs = a[2] | 0;
        const cells = a[3] | 0;
        drawPairsInto(keys, seen, c.S.slots, c.params.seed, g, cells, pairs);
        for (let t = 0; t < pairs; t++) {
          const a0 = Math.floor(keys[t] / cells);
          pairA[first + t] = a0;
          pairB[first + t] = keys[t] - a0 * cells;
        }
      },
    },

    // A sample's points (`a`: the sample, its first cell, its cells, its first pair, its doublets, its components):
    // its cells' rows, then each doublet's, `POINT_ROWS` points a unit; and whether each is finite. A unit weighs the
    // points it makes: past a smaller sample's points it makes none, so handed over its sample's are split evenly.
    points: {
      units: S => S.pointUnits,
      weight: (S, a, u) => Math.max(0, Math.min(POINT_ROWS, a[2] + a[4] - u * POINT_ROWS)),
      scratch: [],
      sends: S => 4 * S.pointsMost + S.pointRowsMost,
      partial: 1,
      writes: (S, a, u, P, into) => {
        const points = a[2] + a[4];
        const from = Math.min(points, u * POINT_ROWS);
        const to = Math.min(points, from + POINT_ROWS);
        if (from === to) return;
        into.write('points', from * a[5], to * a[5]);
        into.write('finite', from, to);
      },
      run(c, u, a) {
        const { scores, totals, member, pairA, pairB, points, finite } = c.v;
        const d = c.S.d;
        const cellFirst = a[1] | 0;
        const cells = a[2] | 0;
        const pairFirst = a[3] | 0;
        const components = a[5] | 0;
        const all = cells + (a[4] | 0);
        const to = Math.min(all, (u + 1) * POINT_ROWS);
        for (let p = u * POINT_ROWS; p < to; p++) {
          let ok = 1;
          if (p < cells) {
            const row = member[cellFirst + p] * d;
            for (let t = 0; t < components; t++) {
              const value = scores[row + t];
              points[p * components + t] = value;
              if (!(value - value === 0)) ok = 0;
            }
          } else {
            const ra = member[cellFirst + pairA[pairFirst + p - cells]];
            const rb = member[cellFirst + pairB[pairFirst + p - cells]];
            const ta = totals[ra];
            const tb = totals[rb];
            for (let t = 0; t < components; t++) {
              const value = Math.fround(simulatedPoint(scores[ra * d + t], ta, scores[rb * d + t], tb));
              points[p * components + t] = value;
              if (!(value - value === 0)) ok = 0;
            }
          }
          finite[p] = ok;
          c.part[0] += 1 - ok;
        }
      },
    },

    // A sample's lists and scores (`a`: the sample, its points, its cells, the others a list holds, its components,
    // its first cell, its first pair, its list): `QUERY_ROWS` query points a unit, every point searched a stretch a
    // step, then each query's simulated neighbours counted and scored. A unit weighs its queries, each searching every
    // point of its sample: the units are the largest sample's, so past a smaller one's points they weigh nothing, and
    // handed over (units assigned by weight, `engine/share.js`) the members share each sample's queries evenly.
    search: {
      units: S => S.searchUnits,
      weight: (S, a, u) => Math.max(0, Math.min(QUERY_ROWS, a[1] - u * QUERY_ROWS)),
      scratch: ['count', 'head', 'rowsD', 'rowsI'],
      sends: S => 8 * S.pointRowsMost,
      writes: (S, a, u, P, into) => {
        const points = a[1];
        const cells = a[2];
        const from = Math.min(points, u * QUERY_ROWS);
        const to = Math.min(points, from + QUERY_ROWS);
        if (from < cells) into.write('cellScore', a[5] + from, a[5] + Math.min(to, cells));
        if (to > cells) into.write('simScore', a[6] + Math.max(from, cells) - cells, a[6] + to - cells);
      },
      run(c, u, a) {
        const { finite, count, rowsI, cellScore, simScore } = c.v;
        const points = a[1] | 0;
        const cells = a[2] | 0;
        const others = a[3] | 0;
        const from = u * QUERY_ROWS;
        if (from >= points) return undefined;
        const queries = Math.min(QUERY_ROWS, points - from);
        if (others > 0) {
          if (c.step === 0) count.fill(0, 0, queries);
          const stretch = Math.max(EXACT_BLOCK, Math.ceil(EXACT_CALL_DISTANCES / queries / EXACT_BLOCK) * EXACT_BLOCK);
          const j0 = c.step * stretch;
          const none = nonePointer(c.at.points);
          c.x.exact_rows(
            c.at.points, a[4] | 0, others, none, c.at.finite, none, from, queries, j0, Math.min(points, j0 + stretch),
            none, c.at.rowsI, c.at.rowsD, 0, c.at.count, c.at.head
          );
          if (j0 + stretch < points) return AGAIN;
        }
        const listed = others + 1;
        const r = (points - cells) / cells;
        const rho = c.params.expectedRate;
        for (let t = 0; t < queries; t++) {
          const p = from + t;
          let score = NaN;
          if (finite[p] === 1) {
            let nd = p >= cells ? 1 : 0;
            const held = others > 0 ? count[t] : 0;
            for (let e = 0; e < held; e++) if (rowsI[t * others + e] >= cells) nd++;
            score = doubletScore(nd, listed, rho, r);
          }
          if (p < cells) cellScore[(a[5] | 0) + p] = score;
          else simScore[(a[6] | 0) + p - cells] = score;
        }
        return undefined;
      },
    },

    // Unit g: sample g's threshold (given, or found over its doublets' scores) and its facts. Answers the samples with
    // cells and no threshold, and the cells called.
    threshold: {
      units: S => S.groups,
      scratch: ['work'],
      sends: (S, b) => b.thresholdOf + b.facts,
      partial: 2,
      writes: (S, a, u, P, into) => {
        into.write('thresholdOf', u, u + 1);
        into.write('facts', u * FACTS, (u + 1) * FACTS);
      },
      run(c, u) {
        const { start, pairStart, cellScore, simScore, thresholdOf, facts, work } = c.v;
        const { params } = c;
        const cells = start[u + 1] - start[u];
        const simulated = pairStart[u + 1] - pairStart[u];
        let threshold = NaN;
        if (cells > 0) threshold = params.threshold === null ? thresholdMinimum(simScore, pairStart[u], pairStart[u + 1], work) : params.threshold;
        thresholdOf[u] = threshold;
        let called = 0;
        let calledSimulated = 0;
        for (let at = start[u]; at < start[u + 1]; at++) if (cellScore[at] > threshold) called++;
        for (let at = pairStart[u]; at < pairStart[u + 1]; at++) if (simScore[at] > threshold) calledSimulated++;
        const at = u * FACTS;
        facts[at] = cells;
        facts[at + 1] = simulated;
        facts[at + 2] = cells === 0 ? 0 : neighborsOf(cells, params.nNeighbors);
        facts[at + 3] = cells === 0 ? 0 : adjustedOf(cells, params.ratio, params.nNeighbors);
        facts[at + 4] = params.groups[u].components;
        facts[at + 5] = called;
        facts[at + 6] = calledSimulated;
        c.part[0] = cells > 0 && !(threshold === threshold) ? 1 : 0;
        c.part[1] = called;
      },
    },

    // Each scope row's score and call, from its sample's.
    place: {
      units: S => S.grains,
      scratch: [],
      sends: (S, b) => b.doubletScore + b.predicted + b.predictedMask,
      writes: (S, a, u, P, into) => {
        into.write('doubletScore', grainFirst(S, u), grainEnd(S, u));
        into.write('predicted', grainFirst(S, u), grainEnd(S, u));
        into.write('predictedMask', grainFirst(S, u), grainEnd(S, u));
      },
      run(c, u) {
        const { S, v } = c;
        const { groupOf, placeOf, cellScore, thresholdOf, doubletScore, predicted, predictedMask } = v;
        const to = grainEnd(S, u);
        for (let row = grainFirst(S, u); row < to; row++) {
          const place = placeOf[row];
          const score = place < 0 ? NaN : cellScore[place];
          const threshold = place < 0 ? NaN : thresholdOf[groupOf[row]];
          doubletScore[row] = score;
          const known = score === score && threshold === threshold;
          predicted[row] = known && score > threshold ? 1 : 0;
          predictedMask[row] = known ? 0 : 1;
        }
      },
    },
  },

  *plan(S, params) {
    const [differ, outside] = yield ['census'];
    if (differ > 0 || outside > 0) {
      refuse('scrublet-scores-groups-differ', `groupOf and groups differ on the cells of ${formatCountOf(differ, 'sample')}, and ${formatCountOf(outside, 'cell')} of groupOf hold a code past the ${formatCountOf(S.groups, 'sample')}.`);
    }
    let nonFinite = 0;
    for (const call of sampleCalls(params)) yield ['pairs', call.g, call.pairFirst, call.simulated, call.cells];
    for (const call of sampleCalls(params)) {
      nonFinite += (yield ['points', call.g, call.cellFirst, call.cells, call.pairFirst, call.simulated, call.components])[0];
      yield ['search', call.g, call.points, call.cells, call.kAdj - 1, call.components, call.cellFirst, call.pairFirst, call.kAdj];
    }
    const [noThreshold, called] = yield ['threshold'];
    yield ['place'];
    let samples = 0;
    for (const group of params.groups) if (group.cells > 0) samples++;
    return { summary: { cells: S.n, scored: S.scored, samples, simulated: S.pairSum, called, noThreshold, nonFinite } };
  },

  // The search's distances, as the exact search counts its own (points² · components); every other phase by what
  // it reads once.
  work: (S, params) => {
    let points = 0;
    let distances = 0;
    for (const size of scrubletSampleSizes(params)) {
      points += size.points * size.components;
      distances += size.points * size.points * size.components;
    }
    return [
      { phase: 'census', count: S.n + S.groups, calls: 1 },
      { phase: 'pairs', count: S.pairSum, calls: S.groups },
      { phase: 'points', count: points, calls: S.groups },
      { phase: 'search', count: distances, calls: S.groups },
      { phase: 'threshold', count: S.scored + S.pairSum, calls: 1 },
      { phase: 'place', count: S.n, calls: 1 },
    ];
  },

  // One worker's nanoseconds for one count of each phase, as one of a gang of every worker the pool runs takes it:
  // measured in Chromium at Suo's 25 samples by sample_ID, alone, on each transport (developer doc 40, doublets). The first run's
  // own rates take their place.
  rates: {
    shared: { census: 7, pairs: 130, points: 10, search: 0.26, threshold: 90, place: 57 },
    handed: { census: 15, pairs: 130, points: 26, search: 0.41, threshold: 145, place: 64 },
  },

  examples: [
    {
      name: 'three samples of several sizes, cells of none, a sample of fewer components',
      params: { d: 6, groups: [{ cells: 90, components: 6 }, { cells: 41, components: 6 }, { cells: 7, components: 4 }], ratio: 2, nNeighbors: null, expectedRate: 0.05, seed: 0, threshold: null },
      inputs: rng => exampleInputs(rng, [90, 41, 7], 6, [6, 6, 4], 9),
    },
    {
      name: 'one sample, n_neighbors given, a threshold given, a doublet ratio not a whole number',
      params: { d: 9, groups: [{ cells: 300, components: 9 }], ratio: 1.5, nNeighbors: 12, expectedRate: 0.1, seed: 7, threshold: 0.3 },
      inputs: rng => exampleInputs(rng, [300], 9, [9], 0),
    },
    {
      name: 'a sample of no cell, cells of total 0, a row that is not finite',
      params: { d: 3, groups: [{ cells: 0, components: 3 }, { cells: 60, components: 3 }], ratio: 2, nNeighbors: null, expectedRate: 0.05, seed: 3, threshold: null },
      inputs: rng => {
        const made = exampleInputs(rng, [0, 60], 3, [3, 3], 4);
        made.totals[made.groupOf.indexOf(1)] = 0;
        made.totals[made.groupOf.lastIndexOf(1)] = 0;
        made.scores[made.groupOf.indexOf(1, 10) * 3 + 1] = NaN;
        return made;
      },
    },
    {
      name: 'the least sample: two cells',
      params: { d: 2, groups: [{ cells: 2, components: 2 }], ratio: 2, nNeighbors: null, expectedRate: 0.05, seed: 0, threshold: null },
      inputs: rng => exampleInputs(rng, [2], 2, [2], 0),
    },
  ],
});

/**
 * An example's inputs: each sample's cells scattered among the rows (and
 * `unscored` rows of no sample), their rows of `d` around a few centres
 * with columns past their sample's components NaN, and whole totals.
 */
function exampleInputs(rng, cellsOf, d, componentsOf, unscored) {
  const n = cellsOf.reduce((sum, cells) => sum + cells, unscored);
  const groupOf = new Int32Array(n).fill(-1);
  const order = Int32Array.from({ length: n }, (_, row) => row);
  for (let i = n - 1; i > 0; i--) {
    const j = rng.below(i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  let at = 0;
  cellsOf.forEach((cells, g) => {
    for (let c = 0; c < cells; c++) groupOf[order[at++]] = g;
  });
  const latent = exampleLatent(rng, n, d);
  const scores = Float32Array.from(latent, (value, i) => {
    const g = groupOf[Math.floor(i / d)];
    return g >= 0 && i % d >= componentsOf[g] ? NaN : value;
  });
  const totals = Float64Array.from({ length: n }, () => 200 + rng.below(5000));
  return { scores, totals, groupOf };
}
