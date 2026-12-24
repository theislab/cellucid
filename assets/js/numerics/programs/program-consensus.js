/**
 * @fileoverview The programs most random starts of a factorization agree
 * on: the consensus of cNMF (Kotliar et al. 2019; MIT), from the programs
 * every start found (`nmf.js`), at each number of programs on its own.
 *
 * At one number `k`, of `R` starts:
 *
 * 1. Every program found (`R·k` of them) is put to length 1 over the genes,
 *    and the distance of each two is taken.
 * 2. A program is an **outlier** where the mean distance to its nearest
 *    `⌊NEAREST · R⌋` others is `outlier` or more: a start that ended
 *    elsewhere. Fewer than `k` left end the run (`programs-too-few-agree`).
 * 3. The rest are put in `k` clusters by k-means (`KMEANS_STARTS` starts of
 *    k-means++ with a few candidates a step, the least sum of squares; equal
 *    ones: the first start), by their distances to the clusters' means.
 *    k-means is run on the table of the rows' products alone, where a
 *    cluster's mean is the mean of its rows' columns: the same arithmetic as
 *    over the genes in a fraction of the steps.
 * 4. A cluster's program is its rows' median gene by gene, put to sum 1.
 *
 * The **stability** at `k` is the mean silhouette of every program found,
 * outliers too, in the k-means clusters of all of them: 1 where the starts
 * find the same `k` programs, near 0 where they do not. A program **came
 * back** in the share of the starts that have a row in its cluster.
 *
 * Input: `programs` (f32, `nmf`'s: by number, start, then program, a row of
 * the genes; any scale). Params: `components`, `restarts` (as `nmf` ran
 * with), `outlier`, `seed`. Outputs: `consensus` (f64: by number, a row of
 * the genes a program), `cameBack` (f64: by number, then program),
 * `stability` (f64, one a number; NaN where the starts found one point),
 * `kept` (i32, one a number: the programs found that are no outlier).
 * Summary: `programs` (those of every number), `found`, `outliers`.
 *
 * @module numerics/programs/program-consensus
 */

import { ContractError } from '../../utils/errors.js';
import { formatCountOf } from '../../utils/format-units.js';
import { log } from '../det-math.js';
import { medianInPlace, sortInPlace } from '../order-stats.js';
import { defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';
import { below, draw, key3, unit } from '../rng.js';

/** The nearest others a program is judged by, as a share of the starts: cNMF's. */
const NEAREST = 0.3;

/** The starts of a k-means, and the most steps of one: scikit-learn's as cNMF calls it. */
const KMEANS_STARTS = 10;
const KMEANS_STEPS = 300;

/** The runs of rows whose products are taken a unit each, at most. */
const PRODUCT_RUNS = 64;

/** The runs of genes whose medians are taken a unit each, at most. */
const MEDIAN_RUNS = 32;

/** The rows a k-means places: every program found, or those that are no outlier. */
const EVERY = 0;
const KEPT = 1;

/** The candidates a k-means++ step tries: scikit-learn's. */
const candidatesOf = k => 2 + Math.floor(log(k));

/** The nearest others a program found by one of `restarts` starts is judged by. */
const nearestOf = restarts => Math.max(1, Math.floor(NEAREST * restarts));

/** The squared distance of rows `i` and `j` by the table of products. */
const apart = (S, products, i, j) => Math.max(0, products[i * S.rowsMost + i] + products[j * S.rowsMost + j] - 2 * products[i * S.rowsMost + j]);

/** The first of `count` things run `u` of `runs` takes. */
const runFrom = (count, runs, u) => Math.min(count, u * Math.ceil(count / runs));

/**
 * The squared distance of row `i` to the mean of each cluster, from the sums
 * of its products with the cluster's rows: `|x|² − 2·x·m + |m|²`.
 */
const toMean = (own, sum, size, norm) => own - (2 * sum) / size + norm;

/**
 * Choose the `k` rows a k-means begins from among `rows[0 … m)`: the first
 * by a draw, each next the best of a few drawn by their squared distance to
 * the nearest chosen. `nearest` holds that distance a row and ends as it is.
 */
function chooseSeeds(c, m, k, key) {
  const { S, v } = c;
  const { products, rows, nearest, candidate, center } = v;
  const tries = candidatesOf(k);
  center[0] = rows[below(draw(key, 0), m)];
  let total = 0;
  for (let i = 0; i < m; i++) {
    nearest[i] = apart(S, products, rows[i], center[0]);
    total += nearest[i];
  }
  for (let chosen = 1; chosen < k; chosen++) {
    let best = -1;
    let least = Infinity;
    for (let t = 0; t < tries; t++) {
      const aim = unit(draw(key, chosen * tries + t)) * total;
      let sum = 0;
      let at = m - 1;
      for (let i = 0; i < m; i++) {
        sum += nearest[i];
        if (sum > aim) {
          at = i;
          break;
        }
      }
      let left = 0;
      for (let i = 0; i < m; i++) left += Math.min(nearest[i], apart(S, products, rows[i], rows[at]));
      if (left < least) {
        least = left;
        best = rows[at];
      }
    }
    center[chosen] = best;
    total = 0;
    for (let i = 0; i < m; i++) {
      candidate[i] = apart(S, products, rows[i], best);
      nearest[i] = Math.min(nearest[i], candidate[i]);
      total += nearest[i];
    }
  }
}

/** Sum each row's products with each cluster's rows into `sums`, and each cluster's rows and mean's square. */
function sumClusters(c, m, k, at) {
  const { S, v } = c;
  const { products, rows, label, sums, size, norm } = v;
  for (let j = 0; j < k; j++) {
    size[j] = 0;
    norm[j] = 0;
  }
  for (let i = 0; i < m; i++) size[label[at + i]]++;
  for (let i = 0; i < m; i++) {
    const row = i * S.kMost;
    for (let j = 0; j < k; j++) sums[row + j] = 0;
    const from = rows[i] * S.rowsMost;
    for (let other = 0; other < m; other++) sums[row + label[at + other]] += products[from + rows[other]];
    norm[label[at + i]] += sums[row + label[at + i]];
  }
  for (let j = 0; j < k; j++) norm[j] = size[j] === 0 ? 0 : norm[j] / (size[j] * size[j]);
}

/**
 * Give each cluster of no row the row furthest from its own cluster's mean,
 * of one that keeps another: a k-means of `k` clusters has `k`.
 */
function fillEmpty(c, m, k, at) {
  const { S, v } = c;
  const { products, rows, label, sums, size, norm } = v;
  for (let j = 0; j < k; j++) {
    if (size[j] > 0) continue;
    let far = -1;
    let most = -1;
    for (let i = 0; i < m; i++) {
      const own = label[at + i];
      if (size[own] < 2) continue;
      const distance = toMean(products[rows[i] * (S.rowsMost + 1)], sums[i * S.kMost + own], size[own], norm[own]);
      if (distance > most) {
        most = distance;
        far = i;
      }
    }
    label[at + far] = j;
    sumClusters(c, m, k, at);
  }
}

/** One k-means of rows `rows[0 … m)` from its own seeds, its clusters at `label[at …]`. Answers its sum of squares. */
function kMeans(c, m, k, key, at) {
  const { S, v } = c;
  const { products, rows, center, label, sums, size, norm } = v;
  chooseSeeds(c, m, k, key);
  for (let i = 0; i < m; i++) {
    let nearest = 0;
    for (let j = 1; j < k; j++) if (apart(S, products, rows[i], center[j]) < apart(S, products, rows[i], center[nearest])) nearest = j;
    label[at + i] = nearest;
  }
  let squares = 0;
  for (let step = 0; step < KMEANS_STEPS; step++) {
    sumClusters(c, m, k, at);
    fillEmpty(c, m, k, at);
    let moved = 0;
    squares = 0;
    for (let i = 0; i < m; i++) {
      const own = products[rows[i] * (S.rowsMost + 1)];
      const row = i * S.kMost;
      let nearest = 0;
      let least = Infinity;
      for (let j = 0; j < k; j++) {
        const distance = toMean(own, sums[row + j], size[j], norm[j]);
        if (distance < least) {
          least = distance;
          nearest = j;
        }
      }
      // A row as near to its own cluster stays: rounding would pass it to and fro.
      const held = label[at + i];
      if (nearest !== held && toMean(own, sums[row + held], size[held], norm[held]) > least) {
        label[at + i] = nearest;
        moved++;
      }
      squares += Math.max(0, least);
    }
    if (moved === 0) break;
  }
  return squares;
}

export const PROGRAM_CONSENSUS = defineProgram({
  id: 'program-consensus',
  wasm: false,

  shape(params, lengths) {
    const refuse = (code, words) => {
      throw new ContractError(code, `Program 'program-consensus': ${words}`);
    };
    const { components, restarts, outlier, seed } = params;
    if (!Array.isArray(components) || components.length === 0 || !components.every(k => Number.isSafeInteger(k) && k >= 1)) refuse('consensus-components', `components are the numbers of programs found, each 1 or more, not ${JSON.stringify(components)}.`);
    if (!Number.isSafeInteger(restarts) || restarts < 2) refuse('consensus-restarts', `restarts is how many starts were made, 2 or more for any two to agree, not ${String(restarts)}.`);
    if (!(outlier > 0)) refuse('consensus-outlier', `outlier is the mean distance a program found is left out from, above 0, not ${String(outlier)}.`);
    if (!Number.isSafeInteger(seed)) refuse('consensus-seed', `seed is a whole number, not ${String(seed)}.`);
    let programs = 0;
    let kMost = 0;
    for (let number = 0; number < components.length; number++) {
      programs += components[number];
      kMost = Math.max(kMost, components[number]);
    }
    const G = lengths.programs / (programs * restarts);
    if (!Number.isSafeInteger(G) || G < 1) refuse('consensus-programs-length', `programs holds ${formatCountOf(lengths.programs, 'value')}: a row of the genes for each of ${programs} programs of ${restarts} starts.`);
    return { G, restarts, numbers: components.length, programs, kMost, rowsMost: restarts * kMost };
  },

  buffers: S => ({
    programs: { type: 'f32', length: S.programs * S.restarts * S.G, role: 'input' },
    // Of the number in hand: its programs found at length 1, the products of each two, which are no outlier, and which a
    // k-means is of, in order.
    lengthOne: { type: 'f32', length: S.rowsMost * S.G, role: 'state' },
    products: { type: 'f64', length: S.rowsMost * S.rowsMost, role: 'state' },
    within: { type: 'u8', length: S.rowsMost, role: 'state' },
    rows: { type: 'i32', length: S.rowsMost, role: 'state' },
    // Each start of a k-means: its clusters, and its sum of squares; the best start's clusters by row, −1 for one not placed.
    label: { type: 'i32', length: KMEANS_STARTS * S.rowsMost, role: 'state' },
    squares: { type: 'f64', length: KMEANS_STARTS, role: 'state' },
    cluster: { type: 'i32', length: S.rowsMost, role: 'state' },
    // Each program's medians before they are put to sum 1, by gene.
    medians: { type: 'f64', length: S.G * S.kMost, role: 'state' },
    nearest: { type: 'f64', length: S.rowsMost, role: 'scratch' },
    candidate: { type: 'f64', length: S.rowsMost, role: 'scratch' },
    center: { type: 'i32', length: S.kMost, role: 'scratch' },
    sums: { type: 'f64', length: S.rowsMost * S.kMost, role: 'scratch' },
    size: { type: 'f64', length: S.kMost, role: 'scratch' },
    norm: { type: 'f64', length: S.kMost, role: 'scratch' },
    started: { type: 'u8', length: S.restarts, role: 'scratch' },
    consensus: { type: 'f64', length: S.programs * S.G, role: 'output' },
    cameBack: { type: 'f64', length: S.programs, role: 'output' },
    stability: { type: 'f64', length: S.numbers, role: 'output' },
    kept: { type: 'i32', length: S.numbers, role: 'output' },
  }),

  phases: {
    // Unit u: a run of the programs found at length 1 (`a`: their number of programs, and the first of them).
    scale: {
      units: () => PRODUCT_RUNS,
      scratch: [],
      sends: (S, b) => b.lengthOne,
      writes: (S, a, u, P, into) => into.write('lengthOne', runFrom(S.restarts * a[0], PRODUCT_RUNS, u) * S.G, runFrom(S.restarts * a[0], PRODUCT_RUNS, u + 1) * S.G),
      run(c, u, a) {
        const { S, v } = c;
        const to = runFrom(S.restarts * a[0], PRODUCT_RUNS, u + 1);
        for (let row = runFrom(S.restarts * a[0], PRODUCT_RUNS, u); row < to; row++) {
          const from = (a[1] + row) * S.G;
          let squares = 0;
          for (let gene = 0; gene < S.G; gene++) squares += v.programs[from + gene] * v.programs[from + gene];
          const by = squares > 0 ? 1 / Math.sqrt(squares) : 0;
          for (let gene = 0; gene < S.G; gene++) v.lengthOne[row * S.G + gene] = v.programs[from + gene] * by;
        }
      },
    },
    // Unit u: the products of a run of them with every one.
    products: {
      units: () => PRODUCT_RUNS,
      scratch: [],
      sends: (S, b) => b.products,
      writes: (S, a, u, P, into) => into.write('products', runFrom(S.restarts * a[0], PRODUCT_RUNS, u) * S.rowsMost, runFrom(S.restarts * a[0], PRODUCT_RUNS, u + 1) * S.rowsMost),
      run(c, u, a) {
        const { S, v } = c;
        const count = S.restarts * a[0];
        const to = runFrom(count, PRODUCT_RUNS, u + 1);
        for (let row = runFrom(count, PRODUCT_RUNS, u); row < to; row++) {
          for (let other = 0; other < count; other++) {
            let sum = 0;
            for (let gene = 0; gene < S.G; gene++) sum += v.lengthOne[row * S.G + gene] * v.lengthOne[other * S.G + gene];
            v.products[row * S.rowsMost + other] = sum;
          }
        }
      },
    },
    // Which are no outlier. Answers how many.
    outliers: {
      units: () => 1,
      scratch: ['nearest'],
      partial: 1,
      sends: (S, b) => b.within,
      writes: (S, a, u, P, into) => into.write('within', 0, S.restarts * a[0]),
      run(c, u, a) {
        const { S, v, params } = c;
        const count = S.restarts * a[0];
        const others = Math.min(nearestOf(S.restarts), count - 1);
        for (let row = 0; row < count; row++) {
          for (let other = 0; other < count; other++) v.nearest[other] = other === row ? 0 : Math.sqrt(apart(S, v.products, row, other));
          sortInPlace(v.nearest, 0, count);
          let sum = 0;
          // The first is the row itself, at 0.
          for (let i = 1; i <= others; i++) sum += v.nearest[i];
          const within = sum / others < params.outlier ? 1 : 0;
          v.within[row] = within;
          c.part[0] += within;
        }
      },
    },
    // The rows the k-means to come is of (`a[1]`), in order.
    list: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.rows,
      writes: (S, a, u, P, into) => into.write('rows', 0, S.restarts * a[0]),
      run(c, u, a) {
        const { S, v } = c;
        let m = 0;
        for (let row = 0; row < S.restarts * a[0]; row++) if (a[1] === EVERY || v.within[row] === 1) v.rows[m++] = row;
        while (m < S.restarts * a[0]) v.rows[m++] = -1;
      },
    },
    // Unit u: a k-means of `a[1]` rows from its own seeds.
    means: {
      units: () => KMEANS_STARTS,
      scratch: ['nearest', 'candidate', 'center', 'sums', 'size', 'norm'],
      sends: (S, b) => b.label + b.squares,
      writes: (S, a, u, P, into) => {
        into.write('label', u * S.rowsMost, u * S.rowsMost + a[1]);
        into.write('squares', u, u + 1);
      },
      run(c, u, a) {
        c.v.squares[u] = kMeans(c, a[1], a[0], key3(c.params.seed, a[0], u), u * c.S.rowsMost);
      },
    },
    // The clusters of the best start, by row.
    best: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.cluster,
      writes: (S, a, u, P, into) => into.write('cluster', 0, S.restarts * a[0]),
      run(c, u, a) {
        const { S, v } = c;
        let best = 0;
        for (let start = 1; start < KMEANS_STARTS; start++) if (v.squares[start] < v.squares[best]) best = start;
        for (let row = 0; row < S.restarts * a[0]; row++) v.cluster[row] = -1;
        for (let i = 0; i < a[1]; i++) v.cluster[v.rows[i]] = v.label[best * S.rowsMost + i];
      },
    },
    // The mean silhouette of every program found, each in a cluster (`a[1]`: the number's place).
    silhouette: {
      units: () => 1,
      scratch: ['sums', 'size'],
      sends: () => Float64Array.BYTES_PER_ELEMENT,
      writes: (S, a, u, P, into) => into.write('stability', a[1], a[1] + 1),
      run(c, u, a) {
        const { S, v } = c;
        const k = a[0];
        const count = S.restarts * k;
        for (let j = 0; j < k; j++) v.size[j] = 0;
        for (let row = 0; row < count; row++) v.size[v.cluster[row]]++;
        let total = 0;
        for (let row = 0; row < count; row++) {
          for (let j = 0; j < k; j++) v.sums[j] = 0;
          for (let other = 0; other < count; other++) if (other !== row) v.sums[v.cluster[other]] += Math.sqrt(apart(S, v.products, row, other));
          const own = v.cluster[row];
          if (v.size[own] < 2) continue;
          const inside = v.sums[own] / (v.size[own] - 1);
          let outside = Infinity;
          for (let j = 0; j < k; j++) if (j !== own) outside = Math.min(outside, v.sums[j] / v.size[j]);
          const most = Math.max(inside, outside);
          // Rows all at one point are in no cluster more than in another.
          total += most > 0 ? (outside - inside) / most : NaN;
        }
        v.stability[a[1]] = k < 2 || !(total === total) ? NaN : total / count;
      },
    },
    // Unit u: the medians of a run of genes over each cluster's rows.
    medians: {
      units: () => MEDIAN_RUNS,
      scratch: ['nearest'],
      sends: (S, b) => b.medians,
      writes: (S, a, u, P, into) => into.write('medians', runFrom(S.G, MEDIAN_RUNS, u) * S.kMost, runFrom(S.G, MEDIAN_RUNS, u + 1) * S.kMost),
      run(c, u, a) {
        const { S, v } = c;
        const count = S.restarts * a[0];
        const to = runFrom(S.G, MEDIAN_RUNS, u + 1);
        for (let j = 0; j < a[0]; j++) {
          for (let gene = runFrom(S.G, MEDIAN_RUNS, u); gene < to; gene++) {
            let m = 0;
            for (let row = 0; row < count; row++) if (v.cluster[row] === j) v.nearest[m++] = v.lengthOne[row * S.G + gene];
            v.medians[gene * S.kMost + j] = medianInPlace(v.nearest, m);
          }
        }
      },
    },
    // Unit u: program u of the number in hand (`a[1]`: the first of its programs), and the share of the starts with a row of it.
    settle: {
      units: S => S.kMost,
      scratch: ['started'],
      sends: S => Float64Array.BYTES_PER_ELEMENT * S.kMost * (S.G + 1),
      writes: (S, a, u, P, into) => {
        if (u >= a[0]) return;
        into.write('consensus', (a[1] + u) * S.G, (a[1] + u + 1) * S.G);
        into.write('cameBack', a[1] + u, a[1] + u + 1);
      },
      run(c, u, a) {
        const { S, v } = c;
        if (u >= a[0]) return;
        let sum = 0;
        for (let gene = 0; gene < S.G; gene++) sum += v.medians[gene * S.kMost + u];
        for (let gene = 0; gene < S.G; gene++) v.consensus[(a[1] + u) * S.G + gene] = sum > 0 ? v.medians[gene * S.kMost + u] / sum : 0;
        for (let start = 0; start < S.restarts; start++) v.started[start] = 0;
        let started = 0;
        for (let row = 0; row < S.restarts * a[0]; row++) {
          const start = Math.floor(row / a[0]);
          if (v.cluster[row] !== u || v.started[start] === 1) continue;
          v.started[start] = 1;
          started++;
        }
        v.cameBack[a[1] + u] = started / S.restarts;
      },
    },
    // How many programs found are no outlier (`a`: the number's place, then how many).
    count: {
      units: () => 1,
      scratch: [],
      sends: () => Int32Array.BYTES_PER_ELEMENT,
      writes: (S, a, u, P, into) => into.write('kept', a[0], a[0] + 1),
      run(c, u, a) {
        c.v.kept[a[0]] = a[1];
      },
    },
  },

  *plan(S, params) {
    let before = 0;
    let outliers = 0;
    for (let number = 0; number < S.numbers; number++) {
      const k = params.components[number];
      const count = S.restarts * k;
      yield ['scale', k, before * S.restarts];
      yield ['products', k];
      const [kept] = yield ['outliers', k];
      if (kept < k) throw new KernelRefusal('programs-too-few-agree', { programs: k, kept, found: count, restarts: S.restarts });
      outliers += count - kept;
      yield ['count', number, kept];
      yield ['list', k, EVERY];
      yield ['means', k, count];
      yield ['best', k, count];
      yield ['silhouette', k, number];
      yield ['list', k, KEPT];
      yield ['means', k, kept];
      yield ['best', k, kept];
      yield ['medians', k];
      yield ['settle', k, before];
      before += k;
    }
    return { summary: { programs: S.programs, found: S.programs * S.restarts, outliers } };
  },

  // Each phase's steps, over the numbers: the rows found at each are the starts times it. A k-means' steps are the data's.
  work: (S, params) => {
    let rows = 0;
    let pairs = 0;
    for (let number = 0; number < S.numbers; number++) {
      const count = S.restarts * params.components[number];
      rows += count;
      pairs += count * count;
    }
    return [
      { phase: 'scale', count: rows * S.G, calls: S.numbers },
      { phase: 'products', count: pairs * S.G, calls: S.numbers },
      { phase: 'outliers', count: pairs, calls: S.numbers },
      { phase: 'list', count: 2 * rows, calls: 2 * S.numbers },
      { phase: 'means', count: 2 * KMEANS_STARTS * pairs, calls: 2 * S.numbers },
      { phase: 'best', count: 2 * rows, calls: 2 * S.numbers },
      { phase: 'silhouette', count: pairs, calls: S.numbers },
      { phase: 'medians', count: rows * S.G, calls: S.numbers },
      { phase: 'settle', count: S.programs * S.G, calls: S.numbers },
      { phase: 'count', count: S.numbers, calls: S.numbers },
    ];
  },
  // One worker's nanoseconds for one count of each phase's work, until this machine has run the program: measured in
  // the page in Chromium, on both transports (developer doc 40, gene programs). The first run's own rates take
  // their place.
  rates: {
    shared: { scale: 60, products: 1, outliers: 60, list: 5, means: 30, best: 5, silhouette: 5, medians: 80, settle: 100, count: 100 },
    handed: { scale: 60, products: 2, outliers: 60, list: 10, means: 30, best: 100, silhouette: 5, medians: 80, settle: 100, count: 100 },
  },
  // What a phase takes beside its count, once a run: its code coming up to speed on a fresh gang.
  warmup: { scale: 4_000_000, products: 20_000_000, means: 7_500_000, medians: 4_000_000 },

  examples: [
    {
      name: 'five starts of three programs, one of them elsewhere',
      params: { components: [3], restarts: 5, outlier: 0.5, seed: 1 },
      inputs: rng => ({ programs: foundPrograms(rng, { components: [3], restarts: 5, genes: 17, astray: 1 }) }),
    },
    {
      name: 'two numbers of programs of which every start agrees',
      params: { components: [2, 4], restarts: 6, outlier: 0.5, seed: 0 },
      inputs: rng => ({ programs: foundPrograms(rng, { components: [2, 4], restarts: 6, genes: 40, astray: 0 }) }),
    },
    {
      name: 'starts of one and the same point',
      params: { components: [2], restarts: 3, outlier: 1, seed: 4 },
      inputs: () => ({ programs: new Float32Array(3 * 2 * 5).fill(2) }),
    },
  ],
});

/**
 * What starts of a factorization found, for an example or a test: at each
 * number, `k` programs each strong in its own genes, in another order and at
 * another scale a start, with noise; the last `astray` starts found others.
 *
 * @param {{unit: () => number, below: (n: number) => number}} rng
 * @param {{components: number[], restarts: number, genes: number, astray: number}} of
 */
export function foundPrograms(rng, { components, restarts, genes, astray }) {
  const rows = [];
  for (const k of components) {
    const planted = Array.from({ length: k }, (_, p) => Array.from({ length: genes }, (__, gene) => (gene % k === p ? 1 + rng.unit() : 0.1 * rng.unit())));
    for (let start = 0; start < restarts; start++) {
      const turn = rng.below(k);
      for (let p = 0; p < k; p++) {
        const scale = 1 + 5 * rng.unit();
        const from = planted[(p + turn) % k];
        rows.push(...from.map(x => scale * (start >= restarts - astray ? rng.unit() ** 4 : x + 0.03 * rng.unit())));
      }
    }
  }
  return Float32Array.from(rows);
}
