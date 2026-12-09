/**
 * @fileoverview The weights of new cells on a reference: each query cell's
 * UMAP membership strength to each of its reference neighbours, as
 * umap-learn's `UMAP.transform` computes them (scanpy's `tl.ingest` calls
 * it; umap-learn's `smooth_knn_dist` and `compute_membership_strengths`
 * with `local_connectivity − 1 = 0` and `bipartite`; BSD-3-Clause; no code
 * of it is used), and the graph a transform of the UMAP layout reads.
 *
 * A query cell's row of the lists holds its `k` nearest reference cells,
 * nearest first (the neighbour search's query phase, or the exact search of
 * queries: `knnIndices` reference positions, `knnDistances` squared, `−1`
 * past the end of a row that holds fewer; `engine/README.md`, "Between the
 * neighbour search and the neighbour weights"). Its weights, in umap-learn's
 * arithmetic (`../umap-strength.js` computes both kernels' strengths):
 *
 * - `ρ = 0`: no neighbour is taken as at the cell's own place, so only a
 *   neighbour at distance 0 has strength 1;
 * - `σ` by the bisection to `log2(k)`, the sum over the row's neighbours
 *   from its second: umap-learn's loop starts at the second column, which
 *   in a cell's own graph skips the cell itself and in a transform skips
 *   the nearest reference cell, and so does this;
 * - the floor of `σ` a thousandth of the mean of every distance of the run
 *   (umap-learn's floor where `ρ` is 0): float64 sums of each range of rows,
 *   added in the ranges' order;
 * - an entry's strength `exp(−d / σ)` for every neighbour, the first
 *   included (it is 1 only at distance 0), in float32.
 *
 * A row whose every neighbour is at distance 0 has each strength 1 and needs
 * no `σ`. A row that holds fewer than `k` (a reference of fewer cells, or a
 * query row that is not finite and holds none) is weighed by the neighbours
 * it has, against the same target: its search may run out (the summary
 * counts the cells whose search ran its steps out).
 *
 * Outputs: `weights` (f32, a row of `k` a query cell, aligned with the
 * lists, 0 past a row's end), what the label vote of the queries weighs by
 * (`label-vote.js`); and the transform's graph (`indptr`, `indices`,
 * `data`): `references + n` rows, the reference's empty and each query
 * cell's its entries of a strength over 0 in the lists' order, nearest
 * first (umap-learn leaves out a strength of 0 before its transform starts),
 * as the UMAP layout's transform reads it (`umap-layout.js`, `mode:
 * 'transform'`, `fixed: references`).
 *
 * The distances are consumed: the graph's columns are written where they
 * lay, so a chain hands them to no later step.
 *
 * Params: `k` (the reference cells a query's row holds: umap-learn's
 * `n_neighbors` of a transform) and `references` (the reference cells, past
 * which no index of the lists lies). Summary: `cells` (query rows),
 * `listed` (entries), `entries` (the graph's), `meanDistance`,
 * `sigmaSteps` and `cellsAtStepLimit`.
 *
 * @module numerics/programs/query-weights
 */

import { formatCountOf } from '../../utils/format-units.js';
import { defineProgram } from '../program.js';
import { UMAP_SIGMA_FOUND, UMAP_SIGMA_FOUND_LENGTH, UMAP_SIGMA_MEAN_SHARE, UMAP_SIGMA_STEPS, umapMembership, umapSigma, umapTarget } from '../umap-strength.js';
import { exampleLatent } from './neighbor-exact.js';
import { ROW_RANGES, boundsOf, countsThenSums, rangeFirst } from './neighbor-weights.js';

/** The largest row pointer: a graph's pointers are 32-bit integers. */
const POINTER_MOST = 2 ** 31 - 1;

/** @returns {never} */
function refuse(words) {
  throw new RangeError(`Program 'query-weights': ${words}`);
}

/** The entries a row of `k` lists holds: up to its first `−1`. */
function listedOf(knnIndices, row, k) {
  let count = 0;
  while (count < k && knnIndices[row + count] >= 0) count++;
  return count;
}

export const QUERY_WEIGHTS = defineProgram({
  id: 'query-weights',
  wasm: false,

  shape(params, lengths) {
    const { k, references } = params;
    if (!Number.isSafeInteger(k) || k < 1) refuse(`k is ${String(k)}, not a whole number of 1 or more (the reference cells a query cell's row holds).`);
    if (!Number.isSafeInteger(references) || references < 0) refuse(`references is ${String(references)}, not a whole number of 0 or more (the reference cells the lists name).`);
    if (lengths.knnIndices % k !== 0 || lengths.knnDistances !== lengths.knnIndices) {
      refuse(`the lists hold ${formatCountOf(lengths.knnIndices ?? 0, 'index', 'indices')} and ${formatCountOf(lengths.knnDistances ?? 0, 'distance')}, which are not rows of ${k} of each.`);
    }
    const n = lengths.knnIndices / k;
    if (n * k > POINTER_MOST || references + n + 1 > POINTER_MOST) {
      refuse(`${formatCountOf(n, 'query cell')} with ${formatCountOf(k, 'neighbour')} each beside ${formatCountOf(references, 'reference cell')} make a graph a 32-bit row pointer does not count.`);
    }
    return { n, k, references };
  },

  buffers: S => ({
    knnIndices: { type: 'i32', length: S.n * S.k, role: 'input', row: S.k },
    // Read by the mean and the strengths only: the graph's columns are written over it once both are done.
    knnDistances: { type: 'f32', length: S.n * S.k, role: 'input', row: S.k, consumed: true },
    // Each list entry's strength, which the graph is written from: the weights are its bytes.
    strength: { type: 'f32', length: S.n * S.k, role: 'state' },
    weights: { type: 'f32', length: S.n * S.k, role: 'output', row: S.k, over: 'strength' },
    indptr: { type: 'i32', length: S.references + S.n + 1, role: 'output' },
    indices: { type: 'i32', length: S.n * S.k, role: 'output', over: 'knnDistances' },
    data: { type: 'f32', length: S.n * S.k, role: 'output' },
    distance: { type: 'f32', length: S.k, role: 'scratch' },
    // What the search of a row's sigma found beside it (`../umap-strength.js`).
    found: { type: 'f64', length: UMAP_SIGMA_FOUND_LENGTH, role: 'scratch' },
  }),

  phases: {
    // A range of rows: the sum of its distances (float64, in the row's order), how many there are, and how many name
    // no reference cell.
    mean: {
      units: () => ROW_RANGES,
      scratch: [],
      sends: () => 0,
      writes: () => {},
      partial: 3,
      run(c, u) {
        const { n, k, references } = c.S;
        const { knnIndices, knnDistances } = c.v;
        let sum = 0;
        let listed = 0;
        let outside = 0;
        for (let i = rangeFirst(n, ROW_RANGES, u), to = rangeFirst(n, ROW_RANGES, u + 1); i < to; i++) {
          const row = i * k;
          const count = listedOf(knnIndices, row, k);
          for (let e = row; e < row + count; e++) {
            sum += Math.fround(Math.sqrt(knnDistances[e]));
            if (knnIndices[e] >= references) outside++;
          }
          listed += count;
        }
        c.part[0] = sum;
        c.part[1] = listed;
        c.part[2] = outside;
      },
    },

    // A range of rows: each row's sigma and its strengths, the floor of sigma the call's argument; answers each range's
    // entries of a strength over 0, then the evaluations of the searches and the rows whose search ran out.
    strengths: {
      units: () => ROW_RANGES,
      scratch: ['distance', 'found'],
      sends: (S, b) => b.strength,
      writes: (S, a, u, P, into) => into.write('strength', rangeFirst(S.n, ROW_RANGES, u) * S.k, rangeFirst(S.n, ROW_RANGES, u + 1) * S.k),
      partial: 3,
      merged: ROW_RANGES + 2,
      merge: countsThenSums(3),
      run(c, u, a) {
        const { n, k } = c.S;
        const { knnIndices, knnDistances, strength, distance, found } = c.v;
        const floor = a[0];
        const target = umapTarget(k);
        let kept = 0;
        let steps = 0;
        let atLimit = 0;
        for (let i = rangeFirst(n, ROW_RANGES, u), to = rangeFirst(n, ROW_RANGES, u + 1); i < to; i++) {
          const row = i * k;
          const count = listedOf(knnIndices, row, k);
          strength.fill(0, row + count, row + k);
          let farthest = 0;
          for (let column = 0; column < count; column++) {
            const d = Math.fround(Math.sqrt(knnDistances[row + column]));
            distance[column] = d;
            if (d > farthest) farthest = d;
          }
          if (farthest === 0) {
            // Every neighbour is at distance 0: each strength is 1, whatever sigma would be.
            strength.fill(1, row, row + count);
            kept += count;
            continue;
          }
          const sigma = umapSigma(distance, 1, count, target, 0, floor, found);
          const step = found[UMAP_SIGMA_FOUND.steps];
          steps += step;
          if (step === UMAP_SIGMA_STEPS) atLimit++;
          for (let column = 0; column < count; column++) {
            const w = umapMembership(distance[column], 0, sigma);
            strength[row + column] = w;
            if (w > 0) kept++;
          }
        }
        c.part[0] = kept;
        c.part[1] = steps;
        c.part[2] = atLimit;
      },
    },

    // The transform's graph: the reference's rows empty (the first range), then each query row's entries of a strength
    // over 0, each range from the call's argument of its unit; the last range closes the pointers.
    graph: {
      units: () => ROW_RANGES,
      scratch: [],
      sends: (S, b) => b.indptr + b.indices + b.data,
      writes: (S, a, u, P, into) => {
        const from = u === 0 ? 0 : S.references + rangeFirst(S.n, ROW_RANGES, u);
        into.write('indptr', from, S.references + rangeFirst(S.n, ROW_RANGES, u + 1) + (u === ROW_RANGES - 1 ? 1 : 0));
        into.write('indices', a[u], a[u + 1]);
        into.write('data', a[u], a[u + 1]);
      },
      run(c, u, a) {
        const { n, k, references } = c.S;
        const { knnIndices, strength, indptr, indices, data } = c.v;
        if (u === 0) indptr.fill(0, 0, references);
        let out = a[u];
        for (let i = rangeFirst(n, ROW_RANGES, u), to = rangeFirst(n, ROW_RANGES, u + 1); i < to; i++) {
          const row = i * k;
          indptr[references + i] = out;
          for (let e = row, end = row + listedOf(knnIndices, row, k); e < end; e++) {
            if (!(strength[e] > 0)) continue;
            indices[out] = knnIndices[e];
            data[out++] = strength[e];
          }
        }
        if (u === ROW_RANGES - 1) indptr[references + n] = out;
      },
    },
  },

  *plan(S) {
    const [sum, listed, outside] = yield ['mean'];
    if (outside > 0) refuse(`${formatCountOf(outside, 'entry', 'entries')} of the lists name a cell past the reference's ${formatCountOf(S.references, 'cell')}.`);
    const meanDistance = listed > 0 ? sum / listed : 0;
    const strengths = yield ['strengths', UMAP_SIGMA_MEAN_SHARE * meanDistance];
    // A call's answer is the plan's until its next call: what the summary keeps of it is read now.
    const [sigmaSteps, cellsAtStepLimit] = [strengths[ROW_RANGES], strengths[ROW_RANGES + 1]];
    const kept = boundsOf(strengths, ROW_RANGES);
    yield ['graph', ...kept];
    const entries = kept[ROW_RANGES];
    return {
      summary: { cells: S.n, listed, entries, meanDistance, sigmaSteps, cellsAtStepLimit },
      lengths: { indices: entries, data: entries },
    };
  },

  // Each in list entries: the mean's read of every distance, the searches' sums (each a row's entries a step), the
  // graph's copy of the entries, and its empty rows of the reference.
  work: S => [
    { phase: 'mean', count: S.n * S.k, calls: 1 },
    { phase: 'strengths', count: S.n * S.k, calls: 1 },
    { phase: 'graph', count: S.n * S.k + S.references, calls: 1 },
  ],

  // One worker's nanoseconds for one count of each phase's work, as one of a gang of every worker the pool runs takes
  // it (the gang's time a count, times its workers), for a price before this machine has run the program: its own run
  // at Suo's size (developer doc 40, reference mapping). The first run's own rates take their place.
  rates: {
    shared: { mean: 20, strengths: 610, graph: 22 },
    handed: { mean: 32, strengths: 575, graph: 27 },
  },

  examples: [
    {
      name: 'queries among groups of reference cells, copies of reference cells, rows cut short and rows with none',
      params: { k: 10, references: 400 },
      inputs: rng => exampleQueryLists(rng, { references: 400, queries: 300, d: 6, k: 10, copies: 9, fewer: 7, empty: 3 }),
    },
    {
      name: 'fewer query cells than row ranges, a reference of fewer cells than k',
      params: { k: 8, references: 5 },
      inputs: rng => exampleQueryLists(rng, { references: 5, queries: 37, d: 3, k: 8 }),
    },
    {
      name: 'one neighbour a query cell',
      params: { k: 1, references: 60 },
      inputs: rng => exampleQueryLists(rng, { references: 60, queries: 90, d: 2, k: 1, copies: 2 }),
    },
    {
      name: 'no query cell',
      params: { k: 15, references: 12 },
      inputs: () => ({ knnIndices: new Int32Array(0), knnDistances: new Float32Array(0) }),
    },
  ],
});

/**
 * A query's lists for an example: `queries` cells beside `references`
 * reference cells of `d` dimensions (`exampleLatent`, one latent of both),
 * each query row the `k` nearest reference cells by comparing every pair,
 * nearest first, equal distances by the smaller cell, squared float32
 * distances as the searches write them. The first `copies` query cells lie
 * at a reference cell (a neighbour at distance 0), the last query cell at a
 * reference cell copied `k` times where the reference holds that many (every
 * neighbour at distance 0); `fewer` rows are cut short, `empty` rows hold
 * none.
 *
 * @param {{unit: () => number, below: (n: number) => number}} rng
 * @param {{references: number, queries: number, d: number, k: number, copies?: number, fewer?: number, empty?: number}} of
 * @returns {{knnIndices: Int32Array, knnDistances: Float32Array}}
 */
export function exampleQueryLists(rng, { references, queries, d, k, copies = 0, fewer = 0, empty = 0 }) {
  const latent = exampleLatent(rng, references + queries, d);
  if (queries > 0 && references >= k) {
    for (let copy = 1; copy < k; copy++) latent.copyWithin(copy * d, 0, d);
    latent.copyWithin((references + queries - 1) * d, 0, d);
  }
  for (let q = 0; q < copies && q < queries && references > 0; q++) {
    const at = rng.below(references) * d;
    latent.copyWithin((references + q) * d, at, at + d);
  }
  const knnIndices = new Int32Array(queries * k).fill(-1);
  const knnDistances = new Float32Array(queries * k).fill(Infinity);
  for (let q = 0; q < queries; q++) {
    const row = q * k;
    const i = references + q;
    let held = 0;
    for (let j = 0; j < references; j++) {
      let sum = 0;
      for (let t = 0; t < d; t++) {
        const difference = Math.fround(latent[i * d + t] - latent[j * d + t]);
        sum = Math.fround(sum + Math.fround(difference * difference));
      }
      if (held === k && !(sum < knnDistances[row + k - 1])) continue;
      let at = held < k ? held++ : k - 1;
      for (; at > 0 && sum < knnDistances[row + at - 1]; at--) {
        knnIndices[row + at] = knnIndices[row + at - 1];
        knnDistances[row + at] = knnDistances[row + at - 1];
      }
      knnIndices[row + at] = j;
      knnDistances[row + at] = sum;
    }
  }
  for (let cut = 0; cut < fewer && queries > 0; cut++) {
    const q = rng.below(queries);
    const kept = 1 + rng.below(k);
    knnIndices.fill(-1, q * k + kept, (q + 1) * k);
    knnDistances.fill(Infinity, q * k + kept, (q + 1) * k);
  }
  for (let gone = 0; gone < empty && queries > 0; gone++) {
    const q = rng.below(queries);
    knnIndices.fill(-1, q * k, (q + 1) * k);
    knnDistances.fill(Infinity, q * k, (q + 1) * k);
  }
  return { knnIndices, knnDistances };
}
