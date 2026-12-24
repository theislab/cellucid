/**
 * @fileoverview Milo's neighbourhoods by refined sampling (Dann, Henderson,
 * Teichmann, Morgan & Marioni 2022, Nat Biotechnol 40:245), as miloR's
 * `makeNhoods(refined = TRUE, refinement_scheme = "reduced_dim")` makes
 * them: the cells of a neighbour graph a condition-enrichment test counts by
 * sample, each neighbourhood an **index** cell and the cells its row of the
 * symmetric graph names.
 *
 * 1. **Sampling.** Of the cells whose latent row is finite (**placed**),
 *    `⌊prop · placed⌋` are drawn (the count miloR draws): those with the
 *    smallest draw `draw(key3(seed, cell, 0), 0)` (`../rng.js`), a tie to
 *    the smaller cell. A draw belongs to its cell, so the sample is the same
 *    on any gang.
 * 2. **Refinement.** For each drawn cell, the median of each latent column
 *    over its `k` nearest others (the placed cells of its row of the graph
 *    of distances, not the cell itself) is numpy's (`../order-stats.js`
 *    `medianInPlace`, in float64), and the cell nearest that median (the
 *    squared Euclidean distance summed in float64 over the columns in
 *    order, a tie to the smaller cell) becomes an index. The cell is sought
 *    among the drawn cell, its nearest and their nearest (two steps of the
 *    lists); miloR seeks it among every cell, a search of every cell for
 *    each draw, and two steps find miloR's cell on all but a rare draw
 *    (developer doc 40, condition enrichment). A drawn cell with no placed neighbour is its own
 *    index.
 * 3. **The index cells**, each once, ascending: neighbourhood `h` is the
 *    `h`-th of them. A neighbourhood is its index and its row of the
 *    symmetric graph (`graph-input.js`), which the later steps read
 *    (`nhood-counts`, `nhood-spread`): cell `j` is in neighbourhood `h`
 *    exactly where `j` is its index or its row names the index, and no
 *    membership matrix is made.
 * 4. **The kth distance** of a neighbourhood is the largest distance of its
 *    index's row of the graph of distances (miloR's and pertpy's distance to
 *    the farthest of the index's `k` nearest; 0 for a row with none): the
 *    spatial FDR weighs a neighbourhood by its inverse.
 *
 * Inputs: `latent` (f32, `n` rows of `d`) and a graph of distances
 * (`distancesIndptr`, `distancesIndices`, `distancesData`: a neighbors
 * result's distances, a row a cell of its nearest others with their
 * distances, not squared). Params: `d`, `prop` (of (0, 1]), `seed` (a whole
 * number of `[0, 2^32)`). Outputs: `nhoodOf` (i32, `n`: each index cell's
 * neighbourhood, −1 for every other cell), `index` (i32: the index cells,
 * ascending), `nhoods` (i32, one: how many) and `kth` (f32, one a
 * neighbourhood). `index` and `kth` are declared at the most cells the
 * sampling can draw; a later step of a chain reads how many are made from
 * `nhoods`. Summary: `cells`, `placed`, `sampled`, `nhoods`.
 *
 * @module numerics/programs/neighborhoods
 */

import { formatCountOf } from '../../utils/format-units.js';
import { medianInPlace } from '../order-stats.js';
import { grainEnd, grainFirst, grainsOf } from '../pass/grain.js';
import { defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';
import { draw, key3 } from '../rng.js';
import { exampleGraph } from './graph-input.js';
import { exampleLatent } from './neighbor-exact.js';

/** Drawn cells one unit refines, and neighbourhoods one unit measures: a cut of the data, not of the workers. */
const CELLS_A_UNIT = 256;

/** The draws' histogram: one bin a value of 16 bits, so two histograms find the threshold of 32-bit draws. */
const HALF_BINS = 65536;

/** @returns {never} */
function refuse(code, words) {
  throw Object.assign(new RangeError(`Program 'neighborhoods': ${words}`), { code });
}

/** The cells a run draws, `⌊prop · placed⌋`: as many as miloR's sample of `prop` of the cells holds. */
const drawnOf = (prop, placed) => Math.floor(prop * placed);

/** The draw of `cell` under `seed`: the order the sampling takes cells in. */
const drawOf = (seed, cell) => draw(key3(seed, cell, 0), 0);

/** The first drawn cell (or neighbourhood) of unit `u`, and past its last of `count`. */
const unitFirst = u => u * CELLS_A_UNIT;
const unitEnd = (u, count) => Math.min(count, (u + 1) * CELLS_A_UNIT);
/**
 * A unit of a call over `a[0]` drawn cells or neighbourhoods weighs those it takes: the units are the most drawn, so
 * past the call's they weigh nothing, and handed over (units assigned by weight, `engine/share.js`) the members share
 * the call's.
 */
const unitWeight = (S, a, u) => Math.max(0, unitEnd(u, a[0] | 0) - unitFirst(u));

/**
 * The squared Euclidean distance of `cell`'s latent row from the medians,
 * summed in float64 over the columns in order.
 */
function fromMedian(latent, d, cell, median) {
  let sum = 0;
  for (let t = 0; t < d; t++) {
    const x = latent[cell * d + t] - median[t];
    sum += x * x;
  }
  return sum;
}

/**
 * The index a drawn cell refines to: the cell nearest the median of its
 * nearest others (`v`'s views; `column` and `median` the unit's scratch),
 * sought among the cell, its nearest and theirs; the cell itself where none
 * of its nearest is placed.
 */
function refinedOf(v, d, cell, column, median) {
  const { latent, distancesIndptr, distancesIndices, placed } = v;
  const first = distancesIndptr[cell];
  const last = distancesIndptr[cell + 1];
  for (let t = 0; t < d; t++) {
    let count = 0;
    for (let e = first; e < last; e++) {
      const j = distancesIndices[e];
      if (j !== cell && placed[j] === 1) column[count++] = latent[j * d + t];
    }
    if (count === 0) return cell;
    median[t] = medianInPlace(column, count);
  }
  let best = cell;
  let bestDistance = fromMedian(latent, d, cell, median);
  for (let e = first; e < last; e++) {
    const j = distancesIndices[e];
    if (j === cell || placed[j] === 0) continue;
    let distance = fromMedian(latent, d, j, median);
    if (distance < bestDistance || (distance === bestDistance && j < best)) {
      best = j;
      bestDistance = distance;
    }
    // Its own nearest: a cell met twice measures the same, so meeting it again changes nothing.
    for (let f = distancesIndptr[j]; f < distancesIndptr[j + 1]; f++) {
      const i = distancesIndices[f];
      if (placed[i] === 0) continue;
      distance = fromMedian(latent, d, i, median);
      if (distance < bestDistance || (distance === bestDistance && i < best)) {
        best = i;
        bestDistance = distance;
      }
    }
  }
  return best;
}

/** The cells a drawn cell's refinement reads, of a row of `row`: its row for the median, then itself, it and their rows. */
const refineCellsOf = row => row + 1 + row + row * row;

/**
 * A graph of distances for an example: the pattern `exampleGraph` makes
 * (`alone` cells of no edge), each entry the float32 Euclidean distance of
 * its two cells' latent rows (NaN where either is not finite), `spare`
 * elements past the entries.
 */
function exampleDistances(rng, latent, n, d, { spare = 0, alone = 0 } = {}) {
  const { indptr, indices } = exampleGraph(rng, { n, groups: 5, degree: 5, spare, alone });
  const data = new Float32Array(indices.length).fill(NaN);
  for (let i = 0; i < n; i++) {
    for (let e = indptr[i]; e < indptr[i + 1]; e++) {
      let sum = 0;
      for (let t = 0; t < d; t++) sum += (latent[i * d + t] - latent[indices[e] * d + t]) ** 2;
      data[e] = Math.sqrt(sum);
    }
  }
  return { distancesIndptr: indptr, distancesIndices: indices, distancesData: data };
}

export const NEIGHBORHOODS = defineProgram({
  id: 'neighborhoods',
  wasm: false,

  shape(params, lengths) {
    const { d, prop, seed } = params;
    if (!Number.isSafeInteger(d) || d < 1) refuse('neighborhoods-d', `d is ${String(d)}, not a whole number of 1 or more.`);
    if (!(prop > 0 && prop <= 1)) refuse('neighborhoods-prop', `prop is ${String(prop)}, not a share of the cells over 0 and at most 1.`);
    if (!Number.isSafeInteger(seed) || seed < 0 || seed >= 2 ** 32) refuse('neighborhoods-seed', `seed is ${String(seed)}, not a whole number of 0 to 2^32 − 1.`);
    if (!(lengths.distancesIndptr >= 1)) refuse('neighborhoods-graph-indptr', `the graph of distances has ${formatCountOf(lengths.distancesIndptr ?? 0, 'row pointer')}; a graph of n cells has n + 1.`);
    const n = lengths.distancesIndptr - 1;
    if (lengths.latent !== n * d) refuse('neighborhoods-latent-length', `the latent holds ${formatCountOf(lengths.latent ?? 0, 'value')}, not ${d} for each of the graph's ${formatCountOf(n, 'cell')}.`);
    if (lengths.distancesIndices !== lengths.distancesData) {
      refuse('neighborhoods-graph-entries', `the graph of distances holds ${formatCountOf(lengths.distancesIndices ?? 0, 'column')} and ${formatCountOf(lengths.distancesData ?? 0, 'distance')}, not one of each an entry.`);
    }
    const sampledMost = drawnOf(prop, n);
    return {
      n, d, distancesMost: lengths.distancesIndices, seed, sampledMost,
      grains: grainsOf(n), units: Math.ceil(sampledMost / CELLS_A_UNIT),
      // A median is over a cell's row of the graph of distances: at most every cell, and at most the graph's entries.
      rowMost: Math.max(1, Math.min(n, lengths.distancesIndices)),
    };
  },

  buffers: S => ({
    latent: { type: 'f32', length: S.n * S.d, role: 'input', row: S.d },
    distancesIndptr: { type: 'i32', length: S.n + 1, role: 'input' },
    distancesIndices: { type: 'i32', length: S.distancesMost, role: 'input' },
    distancesData: { type: 'f32', length: S.distancesMost, role: 'input' },
    // Whether each cell's latent row is finite.
    placed: { type: 'u8', length: S.n, role: 'state' },
    // The drawn cells, ascending, and the index each refines to.
    sampled: { type: 'i32', length: S.sampledMost, role: 'state' },
    refined: { type: 'i32', length: S.sampledMost, role: 'state' },
    // Each cell's neighbourhood if it is an index (−1 otherwise), and the index cells ascending: read by the phases
    // after the one that writes them, so state, which the outputs lie over.
    nhoodState: { type: 'i32', length: S.n, role: 'state' },
    indexState: { type: 'i32', length: S.sampledMost, role: 'state' },
    nhoodOf: { type: 'i32', length: S.n, role: 'output', over: 'nhoodState' },
    index: { type: 'i32', length: S.sampledMost, role: 'output', over: 'indexState' },
    nhoods: { type: 'i32', length: 1, role: 'output' },
    kth: { type: 'f32', length: S.sampledMost, role: 'output' },
    // The draws counted by their high, then their low 16 bits.
    bins: { type: 'i32', length: HALF_BINS, role: 'scratch' },
    // One latent column of a drawn cell's nearest while its median is selected, and the medians of every column.
    column: { type: 'f64', length: S.rowMost, role: 'scratch' },
    median: { type: 'f64', length: S.d, role: 'scratch' },
  }),

  phases: {
    // A grain of cells: whether each is placed. Answers how many are.
    place: {
      units: S => S.grains,
      scratch: [],
      sends: (S, b) => b.placed,
      partial: 1,
      writes: (S, a, u, P, into) => into.write('placed', grainFirst(S, u), grainEnd(S, u)),
      run(c, u) {
        const { latent, placed } = c.v;
        const { d } = c.S;
        let count = 0;
        for (let cell = grainFirst(c.S, u), end = grainEnd(c.S, u); cell < end; cell++) {
          let finite = 1;
          for (let t = 0; t < d; t++) if (!Number.isFinite(latent[cell * d + t])) finite = 0;
          placed[cell] = finite;
          count += finite;
        }
        c.part[0] = count;
      },
    },

    // The `a[0]` placed cells of the smallest draws, ascending: the threshold of their draws found by two histograms
    // of 16 bits, then the cells under it and, of those at it, the smaller ones. One unit: three scans of the cells.
    sample: {
      units: () => 1,
      scratch: ['bins'],
      sends: (S, b) => b.sampled,
      writes: (S, a, u, P, into) => into.write('sampled', 0, S.sampledMost),
      run(c, u, a) {
        const { placed, sampled, bins } = c.v;
        const { n, seed } = c.S;
        const wanted = a[0] | 0;
        if (wanted === 0) return;
        bins.fill(0);
        for (let cell = 0; cell < n; cell++) if (placed[cell] === 1) bins[drawOf(seed, cell) >>> 16]++;
        let high = 0;
        let below = 0;
        while (below + bins[high] < wanted) below += bins[high++];
        bins.fill(0);
        for (let cell = 0; cell < n; cell++) {
          const value = drawOf(seed, cell);
          if (placed[cell] === 1 && value >>> 16 === high) bins[value & 0xffff]++;
        }
        let low = 0;
        while (below + bins[low] < wanted) below += bins[low++];
        const threshold = high * HALF_BINS + low;
        // Every cell under the threshold, and of those at it as many as are still wanted, in ascending order.
        let atThreshold = wanted - below;
        let taken = 0;
        for (let cell = 0; cell < n && taken < wanted; cell++) {
          if (placed[cell] === 0) continue;
          const value = drawOf(seed, cell);
          if (value < threshold) sampled[taken++] = cell;
          else if (value === threshold && atThreshold > 0) {
            sampled[taken++] = cell;
            atThreshold--;
          }
        }
      },
    },

    // A range of the `a[0]` drawn cells: the index each refines to.
    refine: {
      units: S => S.units,
      weight: unitWeight,
      scratch: ['column', 'median'],
      sends: (S, b) => b.refined,
      writes: (S, a, u, P, into) => into.write('refined', unitFirst(u), Math.max(unitFirst(u), unitEnd(u, S.sampledMost))),
      run(c, u, a) {
        const { sampled, refined, column, median } = c.v;
        const { d } = c.S;
        for (let v = unitFirst(u), end = unitEnd(u, a[0] | 0); v < end; v++) refined[v] = refinedOf(c.v, d, sampled[v], column, median);
      },
    },

    // The index cells, each once and ascending, and each cell's neighbourhood. One unit: a scan of the cells. Answers
    // how many neighbourhoods there are.
    mark: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.nhoodState + b.indexState + b.nhoods,
      partial: 1,
      writes: (S, a, u, P, into) => {
        into.write('nhoodState', 0, S.n);
        into.write('indexState', 0, S.sampledMost);
        into.write('nhoods', 0, 1);
      },
      run(c, u, a) {
        const { refined, nhoodState, indexState, nhoods } = c.v;
        const { n } = c.S;
        // An index is marked −2 first, then numbered in ascending cell order.
        nhoodState.fill(-1);
        for (let v = 0, drawn = a[0] | 0; v < drawn; v++) nhoodState[refined[v]] = -2;
        let count = 0;
        for (let cell = 0; cell < n; cell++) {
          if (nhoodState[cell] !== -2) continue;
          indexState[count] = cell;
          nhoodState[cell] = count++;
        }
        nhoods[0] = count;
        c.part[0] = count;
      },
    },

    // A range of the `a[0]` neighbourhoods: the largest distance of each index's row of the graph of distances. Answers
    // how many are over 0: the neighbourhoods that hold a cell beside their index.
    kth: {
      units: S => S.units,
      weight: unitWeight,
      scratch: [],
      partial: 1,
      sends: (S, b) => b.kth,
      writes: (S, a, u, P, into) => into.write('kth', unitFirst(u), Math.max(unitFirst(u), unitEnd(u, S.sampledMost))),
      run(c, u, a) {
        const { distancesIndptr, distancesIndices, distancesData, indexState, kth } = c.v;
        for (let h = unitFirst(u), end = unitEnd(u, a[0] | 0); h < end; h++) {
          const cell = indexState[h];
          let farthest = 0;
          for (let e = distancesIndptr[cell]; e < distancesIndptr[cell + 1]; e++) {
            const distance = distancesData[e];
            if (distancesIndices[e] !== cell && distance > farthest) farthest = distance;
          }
          kth[h] = farthest;
          if (farthest > 0) c.part[0]++;
        }
      },
    },
  },

  *plan(S, params) {
    const [placed] = yield ['place'];
    const sampled = drawnOf(params.prop, placed);
    yield ['sample', sampled];
    yield ['refine', sampled];
    const [nhoods] = yield ['mark', sampled];
    const [spread] = yield ['kth', nhoods];
    if (spread === 0) throw new KernelRefusal('no-neighborhood', { cells: S.n, placed, sampled });
    return { summary: { cells: S.n, placed, sampled, nhoods }, lengths: { index: nhoods, kth: nhoods } };
  },

  work: S => [
    { phase: 'place', count: S.n * S.d, calls: 1 },
    // Three scans, a draw a placed cell each.
    { phase: 'sample', count: 3 * S.n, calls: 1 },
    // Each drawn cell's row read once a column for its median, then the cell, its row and each of those rows measured
    // from the median: the mean row of the graph of distances, `d` values a cell.
    { phase: 'refine', count: S.sampledMost * S.d * refineCellsOf(Math.ceil(S.distancesMost / Math.max(1, S.n))), calls: 1 },
    { phase: 'mark', count: S.n + S.sampledMost, calls: 1 },
    { phase: 'kth', count: S.sampledMost * (1 + Math.ceil(S.distancesMost / Math.max(1, S.n))), calls: 1 },
  ],

  // One worker's nanoseconds for one count of each phase's work, as one of a gang of every worker the pool runs takes
  // it, for a price before this machine has run the program: measured in Chromium at Suo's 561,947 cells (44,336
  // neighbourhoods by 25 samples) on 8 workers, alone (developer doc 40, condition enrichment). The first run's own rates take their place.
  rates: {
    shared: { place: 5, sample: 10, refine: 4, mark: 4, kth: 14 },
    handed: { place: 14, sample: 12, refine: 5, mark: 7, kth: 94 },
  },

  examples: [
    {
      name: 'cells around a few centres, the graph mostly within them, a tenth drawn, spare entries past the graph',
      params: { d: 4, prop: 0.1, seed: 7 },
      inputs: rng => {
        const n = 600;
        const latent = exampleLatent(rng, n, 4);
        return { latent, ...exampleDistances(rng, latent, n, 4, { spare: 9 }) };
      },
    },
    {
      name: 'rows not finite, cells with no edge, cells at one place (ties to the median), every cell drawn',
      params: { d: 3, prop: 1, seed: 0 },
      inputs: rng => {
        const n = 130;
        const latent = exampleLatent(rng, n, 3);
        for (let cell = 0; cell < n; cell += 11) latent[cell * 3 + 1] = cell % 2 === 0 ? NaN : Infinity;
        for (let cell = 40; cell < 70; cell++) for (let t = 0; t < 3; t++) latent[cell * 3 + t] = latent[40 * 3 + t];
        return { latent, ...exampleDistances(rng, latent, n, 3, { alone: 9 }) };
      },
    },
  ],
});
