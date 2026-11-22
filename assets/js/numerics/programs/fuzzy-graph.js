/**
 * @fileoverview The neighbour graph's weights: UMAP's fuzzy simplicial set
 * (McInnes, Healy & Melville 2018, "UMAP: Uniform Manifold Approximation
 * and Projection for Dimension Reduction") from the neighbour lists, and the
 * lists themselves as a sparse matrix of distances.
 *
 * The arithmetic follows umap-learn (`smooth_knn_dist`,
 * `compute_membership_strengths`, `fuzzy_simplicial_set`; BSD-3-Clause; no
 * code of it is used), which is what scanpy's `pp.neighbors` calls:
 *
 * 1. **A cell's own scale.** `rho` is the distance to its nearest neighbour
 *    that is not at distance 0. `sigma` is found by bisection so that
 *    `Σ exp(−max(0, d − rho) / sigma)` over its neighbours is
 *    `log2(n_neighbors)`; it is never under a thousandth of the cell's mean
 *    distance.
 * 2. **A directed strength** for each list entry: 1 at `rho` or nearer,
 *    else `exp(−(d − rho) / sigma)`, in float32 as umap-learn computes it.
 * 3. **The union.** The weight of the pair {i, j} is `w + w′ − w·w′` of the
 *    two directed strengths (0 for a direction no list holds). The sum and
 *    the product do not depend on the order of their operands, so the two
 *    rows that hold a pair compute the same bits: the matrix is exactly
 *    symmetric. Columns ascend in a row; there is no diagonal and no stored
 *    zero.
 *
 * `n_neighbors` counts the cell itself, as in scanpy and umap-learn: the
 * lists hold `n_neighbors − 1` others (`engine/README.md`, "Between the
 * neighbour search and the fuzzy graph"). A cell's row may hold fewer (its
 * end is the first `−1`): the cell is then weighed by the neighbours it has.
 *
 * The distances matrix is what scanpy writes as `obsp['distances']`: a row
 * holds the cell's neighbours in the order of the list, nearest first, with
 * their distances (not squared), a neighbour at distance 0 as a stored zero.
 *
 * Where it leaves umap-learn (developer doc 40 has each with its reason): a
 * cell all of whose neighbours are at distance 0 needs no `sigma` (each of
 * its strengths is 1), so the floor umap-learn takes from the mean of every
 * distance is not computed; a row with fewer neighbours than the lists are
 * wide is weighed as it stands, where umap-learn's mean over the row's
 * missing entries makes every one of its strengths 1.
 *
 * @module numerics/programs/fuzzy-graph
 */

import { formatCountOf } from '../../utils/format-units.js';
import { exp, log } from '../det-math.js';
import { AGAIN, defineProgram } from '../program.js';
import { exampleLatent } from './neighbor-exact.js';

/**
 * Ranges of rows a phase over the rows is cut into: its units. A fixed
 * number, so a call can answer one count a range and the next call can be
 * told where each range's entries begin.
 */
const ROW_RANGES = 256;
/** Ranges of rows the incoming entries are gathered by: each scans every list for the rows of its range. */
const TARGET_RANGES = 16;
/** List entries a unit scans between two checkpoints. */
const SCAN_ENTRIES = 2 ** 22;
/** Steps of the bisection for `sigma` at most (umap-learn's `n_iter`). */
const SIGMA_STEPS = 64;
/** The bisection ends when the strengths sum to the target within this (umap-learn's `SMOOTH_K_TOLERANCE`). */
const SIGMA_TOLERANCE = 1e-5;
/** `sigma` is at least this share of a cell's mean distance (umap-learn's `MIN_K_DIST_SCALE`). */
const SIGMA_MEAN_SHARE = 1e-3;
/** The largest float32: the bisection's upper end until one is found. */
const LARGEST_FLOAT32 = 3.4028234663852886e38;
const LN2 = log(2);

/** @returns {never} */
function refuse(words) {
  throw new RangeError(`Program 'fuzzy-graph': ${words}`);
}

/** The first row of range `u` of `parts` over `n` rows; range `u + 1`'s is past its last. */
const rangeFirst = (n, parts, u) => Math.floor((u * n) / parts);

/**
 * Where each unit's entries begin, from each unit's count: `units + 1`
 * running sums, the arguments of the call that writes them.
 *
 * @param {ArrayLike<number>} counts
 * @param {number} units
 * @returns {number[]}
 */
function boundsOf(counts, units) {
  const bounds = [0];
  for (let u = 0; u < units; u++) bounds.push(bounds[u] + counts[u]);
  return bounds;
}

/** A call's answer that keeps each unit's first number apart, then sums the others in unit order. */
function countsThenSums(width) {
  return (parts, units, out) => {
    for (let u = 0; u < units; u++) {
      out[u] = parts[u * width];
      for (let column = 1; column < width; column++) out[units + column - 1] += parts[u * width + column];
    }
  };
}

/**
 * The union row of cell `i`: its own neighbours and the cells that list it,
 * merged by ascending column. Answers where the row ends when it begins at
 * `out`; with `write`, the entries are stored from there.
 *
 * A cell's own neighbours are sorted by column into `ownIndex`, `ownValue`
 * (the lists are in distance order); the entries that list the cell already
 * ascend by their source.
 */
function unionRow(i, k, v, write, out) {
  const { knnIndices, strength, inStart, inEntry, ownIndex, ownValue, indices, data } = v;
  const row = i * k;
  let own = 0;
  for (let column = 0; column < k; column++) {
    const j = knnIndices[row + column];
    if (j < 0) break;
    const value = strength[row + column];
    let at = own++;
    for (; at > 0 && ownIndex[at - 1] > j; at--) {
      ownIndex[at] = ownIndex[at - 1];
      ownValue[at] = ownValue[at - 1];
    }
    ownIndex[at] = j;
    ownValue[at] = value;
  }
  let next = 0;
  for (let p = inStart[i], end = inStart[i + 1]; p < end; p++) {
    const entry = inEntry[p];
    const source = (entry / k) | 0;
    for (; next < own && ownIndex[next] < source; next++) {
      if (ownValue[next] === 0) continue;
      if (write) {
        indices[out] = ownIndex[next];
        data[out] = ownValue[next];
      }
      out++;
    }
    let value = strength[entry];
    if (next < own && ownIndex[next] === source) {
      const mine = ownValue[next++];
      value = Math.fround(Math.fround(mine + value) - Math.fround(mine * value));
    }
    if (value === 0) continue;
    if (write) {
      indices[out] = source;
      data[out] = value;
    }
    out++;
  }
  for (; next < own; next++) {
    if (ownValue[next] === 0) continue;
    if (write) {
      indices[out] = ownIndex[next];
      data[out] = ownValue[next];
    }
    out++;
  }
  return out;
}

/**
 * What a phase over row ranges that writes row pointers and entries
 * declares: the range's pointers (the last range also the closing one) and
 * its entries of `indices` and `data`, from the call's argument of its unit.
 */
function rowWrites(pointers, indices, data) {
  return (S, a, u, P, into) => {
    into.write(pointers, rangeFirst(S.n, ROW_RANGES, u), u === ROW_RANGES - 1 ? S.n + 1 : rangeFirst(S.n, ROW_RANGES, u + 1));
    into.write(indices, a[u], a[u + 1]);
    into.write(data, a[u], a[u + 1]);
  };
}

/**
 * Neighbour lists for an example: the `k` nearest other cells of each of
 * `n` cells of `d` dimensions, by comparing every pair, in the form the
 * neighbour programs write (`knnIndices`, `knnDistances`). `fewer` cells
 * get a list cut short, `empty` cells none.
 *
 * @param {{unit: () => number, below: (n: number) => number}} rng
 * @param {{n: number, d: number, k: number, duplicates?: number, fewer?: number, empty?: number}} of
 * @returns {{knnIndices: Int32Array, knnDistances: Float32Array}}
 */
function exampleLists(rng, { n, d, k, duplicates = 0, fewer = 0, empty = 0 }) {
  const latent = exampleLatent(rng, n, d);
  // Copies of the first cell: neighbours at distance 0.
  for (let copy = 1; copy <= duplicates && copy < n; copy++) latent.copyWithin(copy * d, 0, d);
  const knnIndices = new Int32Array(n * k).fill(-1);
  const knnDistances = new Float32Array(n * k).fill(Infinity);
  const distance = new Float32Array(n);
  const order = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      let sum = 0;
      for (let t = 0; t < d; t++) {
        const difference = Math.fround(latent[i * d + t] - latent[j * d + t]);
        sum = Math.fround(sum + Math.fround(difference * difference));
      }
      distance[j] = sum;
      order[j] = j;
    }
    const nearest = Array.from(order).filter(j => j !== i).sort((left, right) => distance[left] - distance[right] || left - right);
    for (let column = 0; column < k && column < nearest.length; column++) {
      knnIndices[i * k + column] = nearest[column];
      knnDistances[i * k + column] = distance[nearest[column]];
    }
  }
  // Rows cut short, and rows with no neighbour that no row lists (what a row that is not finite is to the search).
  for (let cut = 0; cut < fewer && n > 0; cut++) {
    const i = rng.below(n);
    const kept = rng.below(k);
    knnIndices.fill(-1, i * k + kept, (i + 1) * k);
    knnDistances.fill(Infinity, i * k + kept, (i + 1) * k);
  }
  for (let gone = 0; gone < empty && n > 0; gone++) {
    const i = rng.below(n);
    knnIndices.fill(-1, i * k, (i + 1) * k);
    knnDistances.fill(Infinity, i * k, (i + 1) * k);
    for (let row = 0; row < n; row++) {
      let kept = 0;
      for (let column = 0; column < k; column++) {
        const j = knnIndices[row * k + column];
        if (j < 0 || j === i) continue;
        knnIndices[row * k + kept] = j;
        knnDistances[row * k + kept++] = knnDistances[row * k + column];
      }
      knnIndices.fill(-1, row * k + kept, (row + 1) * k);
      knnDistances.fill(Infinity, row * k + kept, (row + 1) * k);
    }
  }
  return { knnIndices, knnDistances };
}

export const FUZZY_GRAPH = defineProgram({
  id: 'fuzzy-graph',
  wasm: false,

  shape(params, lengths) {
    const { nNeighbors } = params;
    if (!Number.isSafeInteger(nNeighbors) || nNeighbors < 2) refuse(`nNeighbors is ${String(nNeighbors)}, not a whole number of 2 or more (it counts the cell itself).`);
    const k = nNeighbors - 1;
    if (lengths.knnIndices % k !== 0 || lengths.knnDistances !== lengths.knnIndices) {
      refuse(`the lists hold ${formatCountOf(lengths.knnIndices, 'index', 'indices')} and ${formatCountOf(lengths.knnDistances, 'distance')}, which are not rows of ${k} of each.`);
    }
    const n = lengths.knnIndices / k;
    // A row pointer is a 32-bit integer: it counts every entry before its row.
    if (2 * n * k > 2 ** 31 - 1) refuse(`${formatCountOf(n, 'cell')} with ${formatCountOf(k, 'neighbour')} each can make more entries than a 32-bit row pointer counts.`);
    return { n, k, targets: Math.ceil(n / TARGET_RANGES) };
  },

  buffers: S => ({
    knnIndices: { type: 'i32', length: S.n * S.k, role: 'input', row: S.k },
    knnDistances: { type: 'f32', length: S.n * S.k, role: 'input', row: S.k },
    // Each list entry's directed strength.
    strength: { type: 'f32', length: S.n * S.k, role: 'state' },
    // The entries that list each cell: cell j's are inEntry[inStart[j] … inStart[j + 1]), ascending.
    inStart: { type: 'i32', length: S.n + 1, role: 'state' },
    inEntry: { type: 'i32', length: S.n * S.k, role: 'state' },
    indptr: { type: 'i32', length: S.n + 1, role: 'output' },
    indices: { type: 'i32', length: 2 * S.n * S.k, role: 'output' },
    data: { type: 'f32', length: 2 * S.n * S.k, role: 'output' },
    distancesIndptr: { type: 'i32', length: S.n + 1, role: 'output' },
    // Written last, where the strengths and the incoming entries were: both are dead by then.
    distancesIndices: { type: 'i32', length: S.n * S.k, role: 'output', over: 'inEntry' },
    distancesData: { type: 'f32', length: S.n * S.k, role: 'output', over: 'strength' },
    distance: { type: 'f32', length: S.k, role: 'scratch' },
    cursor: { type: 'i32', length: S.targets, role: 'scratch' },
    ownIndex: { type: 'i32', length: S.k, role: 'scratch' },
    ownValue: { type: 'f32', length: S.k, role: 'scratch' },
  }),

  phases: {
    // Each row's rho and sigma, and from them the strength of each of its entries.
    sigma: {
      units: () => ROW_RANGES,
      scratch: ['distance'],
      sends: (S, b) => b.strength,
      writes: (S, a, u, P, into) => into.write('strength', rangeFirst(S.n, ROW_RANGES, u) * S.k, rangeFirst(S.n, ROW_RANGES, u + 1) * S.k),
      partial: 3,
      merged: ROW_RANGES + 2,
      merge: countsThenSums(3),
      run(c, u) {
        const { n, k } = c.S;
        const { knnIndices, knnDistances, strength, distance } = c.v;
        const from = rangeFirst(n, ROW_RANGES, u);
        const to = rangeFirst(n, ROW_RANGES, u + 1);
        const target = log(k + 1) / LN2;
        let entries = 0;
        let steps = 0;
        let atLimit = 0;
        for (let i = from; i < to; i++) {
          const row = i * k;
          let count = 0;
          let sum = 0;
          let rho = 0;
          for (; count < k && knnIndices[row + count] >= 0; count++) {
            const d = Math.fround(Math.sqrt(knnDistances[row + count]));
            distance[count] = d;
            sum += d;
            if (rho === 0 && d > 0) rho = d;
          }
          entries += count;
          if (rho === 0) {
            // Every neighbour is at distance 0: each strength is 1, whatever sigma would be.
            strength.fill(1, row, row + count);
            continue;
          }
          let low = 0;
          let high = LARGEST_FLOAT32;
          let middle = 1;
          let step = 0;
          for (; step < SIGMA_STEPS; step++) {
            let total = 0;
            for (let column = 0; column < count; column++) {
              const beyond = Math.fround(distance[column] - rho);
              total += beyond > 0 ? exp(-(beyond / middle)) : 1;
            }
            if (Math.abs(total - target) < SIGMA_TOLERANCE) break;
            if (total > target) {
              high = middle;
              middle = (low + high) / 2;
            } else {
              low = middle;
              if (high >= LARGEST_FLOAT32) middle *= 2;
              else middle = (low + high) / 2;
            }
          }
          steps += step;
          if (step === SIGMA_STEPS) atLimit++;
          let sigma = Math.fround(middle);
          // The mean counts the cell itself, at distance 0, as the lists of umap-learn do.
          const floor = SIGMA_MEAN_SHARE * Math.fround(sum / (count + 1));
          if (sigma < floor) sigma = Math.fround(floor);
          for (let column = 0; column < count; column++) {
            const beyond = Math.fround(distance[column] - rho);
            strength[row + column] = beyond > 0 ? Math.fround(exp(-Math.fround(beyond / sigma))) : 1;
          }
        }
        c.part[0] = entries;
        c.part[1] = steps;
        c.part[2] = atLimit;
      },
    },

    // How many entries list each cell of a range of cells, left at inStart[cell + 1].
    inCount: {
      units: () => TARGET_RANGES,
      scratch: ['cursor'],
      sends: (S, b) => b.inStart,
      writes: (S, a, u, P, into) => into.write('inStart', rangeFirst(S.n, TARGET_RANGES, u) + 1, rangeFirst(S.n, TARGET_RANGES, u + 1) + 1),
      partial: 1,
      merged: TARGET_RANGES,
      merge: countsThenSums(1),
      // `SCAN_ENTRIES` of the lists a step, and the range's counts after the last.
      run(c, u) {
        const { n, k } = c.S;
        const { knnIndices, inStart, cursor } = c.v;
        const from = rangeFirst(n, TARGET_RANGES, u);
        const to = rangeFirst(n, TARGET_RANGES, u + 1);
        if (c.step === 0) cursor.fill(0, 0, to - from);
        const entries = n * k;
        const start = c.step * SCAN_ENTRIES;
        const end = Math.min(entries, start + SCAN_ENTRIES);
        for (let entry = start; entry < end; entry++) {
          const j = knnIndices[entry];
          if (j >= from && j < to) cursor[j - from]++;
        }
        if (end < entries) return AGAIN;
        let total = 0;
        for (let j = from; j < to; j++) {
          inStart[j + 1] = cursor[j - from];
          total += cursor[j - from];
        }
        c.part[0] = total;
        return undefined;
      },
    },

    // The entries themselves, by the cell they list; a range's begin at the call's argument of its unit.
    inFill: {
      units: () => TARGET_RANGES,
      scratch: ['cursor'],
      sends: (S, b) => b.inStart + b.inEntry,
      writes: (S, a, u, P, into) => {
        into.write('inStart', rangeFirst(S.n, TARGET_RANGES, u) + 1, rangeFirst(S.n, TARGET_RANGES, u + 1) + 1);
        into.write('inEntry', a[u], a[u + 1]);
      },
      // The range's starts, then `SCAN_ENTRIES` of the lists a step.
      run(c, u, a) {
        const { n, k } = c.S;
        const { knnIndices, inStart, inEntry, cursor } = c.v;
        const from = rangeFirst(n, TARGET_RANGES, u);
        const to = rangeFirst(n, TARGET_RANGES, u + 1);
        if (c.step === 0) {
          let running = a[u];
          for (let j = from; j < to; j++) {
            cursor[j - from] = running;
            running += inStart[j + 1];
            inStart[j + 1] = running;
          }
        }
        const entries = n * k;
        const start = c.step * SCAN_ENTRIES;
        const end = Math.min(entries, start + SCAN_ENTRIES);
        for (let entry = start; entry < end; entry++) {
          const j = knnIndices[entry];
          if (j >= from && j < to) inEntry[cursor[j - from]++] = entry;
        }
        return end < entries ? AGAIN : undefined;
      },
    },

    // How many entries the union rows of a range of rows hold.
    degree: {
      units: () => ROW_RANGES,
      scratch: ['ownIndex', 'ownValue'],
      sends: () => 0,
      writes: () => {},
      partial: 1,
      merged: ROW_RANGES,
      merge: countsThenSums(1),
      run(c, u) {
        const from = rangeFirst(c.S.n, ROW_RANGES, u);
        const to = rangeFirst(c.S.n, ROW_RANGES, u + 1);
        let entries = 0;
        for (let i = from; i < to; i++) entries = unionRow(i, c.S.k, c.v, false, entries);
        c.part[0] = entries;
      },
    },

    // The union rows, each range from the call's argument of its unit.
    fill: {
      units: () => ROW_RANGES,
      scratch: ['ownIndex', 'ownValue'],
      sends: (S, b) => b.indptr + b.indices + b.data,
      writes: rowWrites('indptr', 'indices', 'data'),
      run(c, u, a) {
        const { n, k } = c.S;
        const { indptr } = c.v;
        const from = rangeFirst(n, ROW_RANGES, u);
        const to = rangeFirst(n, ROW_RANGES, u + 1);
        let out = a[u];
        for (let i = from; i < to; i++) {
          indptr[i] = out;
          out = unionRow(i, k, c.v, true, out);
        }
        if (u === ROW_RANGES - 1) indptr[n] = out;
      },
    },

    // The lists as a matrix of distances, each range from the call's argument of its unit.
    distances: {
      units: () => ROW_RANGES,
      scratch: [],
      sends: (S, b) => b.distancesIndptr + b.distancesIndices + b.distancesData,
      writes: rowWrites('distancesIndptr', 'distancesIndices', 'distancesData'),
      run(c, u, a) {
        const { n, k } = c.S;
        const { knnIndices, knnDistances, distancesIndptr, distancesIndices, distancesData } = c.v;
        const from = rangeFirst(n, ROW_RANGES, u);
        const to = rangeFirst(n, ROW_RANGES, u + 1);
        let out = a[u];
        for (let i = from; i < to; i++) {
          distancesIndptr[i] = out;
          for (let entry = i * k, end = entry + k; entry < end && knnIndices[entry] >= 0; entry++) {
            distancesIndices[out] = knnIndices[entry];
            distancesData[out++] = Math.fround(Math.sqrt(knnDistances[entry]));
          }
        }
        if (u === ROW_RANGES - 1) distancesIndptr[n] = out;
      },
    },
  },

  *plan(S) {
    const sigma = yield ['sigma'];
    const listed = boundsOf(sigma, ROW_RANGES);
    // A call's answer is the plan's until its next call: what the summary keeps of it is read now.
    const [sigmaSteps, cellsAtStepLimit] = [sigma[ROW_RANGES], sigma[ROW_RANGES + 1]];
    yield ['inFill', ...boundsOf(yield ['inCount'], TARGET_RANGES)];
    const union = boundsOf(yield ['degree'], ROW_RANGES);
    yield ['fill', ...union];
    // Last: the distances lie where the strengths and the incoming entries were.
    yield ['distances', ...listed];
    const entries = union[ROW_RANGES];
    const distances = listed[ROW_RANGES];
    return {
      summary: { cells: S.n, entries, distances, sigmaSteps, cellsAtStepLimit },
      lengths: { indices: entries, data: entries, distancesIndices: distances, distancesData: distances },
    };
  },

  // Each in list entries: the bisection's exponentials, the two scans of every list a range, the two walks of the union.
  work: S => {
    const entries = S.n * S.k;
    return [
      { phase: 'sigma', count: entries },
      { phase: 'inCount', count: entries * TARGET_RANGES },
      { phase: 'inFill', count: entries * TARGET_RANGES },
      { phase: 'degree', count: entries },
      { phase: 'fill', count: entries },
      { phase: 'distances', count: entries },
    ];
  },

  // One worker's nanoseconds for one count of each phase's work, as one of a gang of every worker the pool runs takes
  // it (the gang's time a count, times its workers), for a price before this machine has run the program: the
  // geometric mean of what Suo and the PBMC, the datasets of workflow 1 at either end of its sizes, measured in
  // Chromium, so the first price of either is off by the same factor at most; a phase only one of them reaches, its
  // own (developer doc 40). The first run's own rates take their place.
  rates: {
    shared: { sigma: 810, inCount: 6.5, inFill: 4.2, degree: 95, fill: 100, distances: 23 },
    handed: { sigma: 920, inCount: 7.9, inFill: 7.7, degree: 100, fill: 200, distances: 30 },
  },

  examples: [
    {
      name: 'clusters with copies of a cell, short rows and cells no row lists',
      params: { nNeighbors: 9 },
      inputs: rng => exampleLists(rng, { n: 330, d: 6, k: 8, duplicates: 12, fewer: 9, empty: 3 }),
    },
    {
      name: 'fewer cells than row ranges',
      params: { nNeighbors: 5 },
      inputs: rng => exampleLists(rng, { n: 41, d: 3, k: 4, fewer: 2 }),
    },
    {
      name: 'every cell a copy of one',
      params: { nNeighbors: 4 },
      inputs: rng => exampleLists(rng, { n: 9, d: 2, k: 3, duplicates: 8 }),
    },
    {
      name: 'fewer cells than neighbours',
      params: { nNeighbors: 8 },
      inputs: rng => exampleLists(rng, { n: 4, d: 2, k: 7 }),
    },
    {
      name: 'one cell',
      params: { nNeighbors: 3 },
      inputs: rng => exampleLists(rng, { n: 1, d: 2, k: 2 }),
    },
    {
      name: 'no cell',
      params: { nNeighbors: 3 },
      inputs: () => ({ knnIndices: new Int32Array(0), knnDistances: new Float32Array(0) }),
    },
  ],
});
