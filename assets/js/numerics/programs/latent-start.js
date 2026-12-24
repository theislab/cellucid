/**
 * @fileoverview Where a layout of a latent space's cells starts: each cell
 * at its first principal components, the latent's `dim` directions of
 * largest spread (`linalg/sym-eigen.js` on its covariance). UMAP's start by
 * default (`umap-layout.js` stretches whatever start it is handed), and the
 * place and size of each connected part of a spectral start
 * (`spectral-start.js`).
 *
 * The covariance is of the rows less their mean: the mean first, then the
 * sums of the centred products, each over fixed ranges of rows, each
 * range's sums a part, added in range order on one unit, so the latent is
 * read in place and never copied and the bits are the same on any gang.
 * Sums of the products of the rows themselves would lose to cancellation
 * what a latent far from its origin spreads (spatial coordinates in
 * thousands): its small variances, and so its rank. A row of the latent
 * with a value that is not finite is left out of the sums and has no
 * start: its row is NaN.
 *
 * **The rank**: the principal components whose variance is above what the
 * float32 rounding of the rows can make (`float32-rounding.js`: 2⁻⁴⁸ of
 * the rows' mean squared length), the directions the cells spread along.
 * A latent of more columns can have fewer (spatial coordinates stored as
 * x, y and 0; a column the sum of two others). A start along a direction
 * the cells do not spread along would put every cell at one value there, a
 * plane no layout's forces leave. So a start of the components alone
 * (`least` = `dim`: the PCA start) is refused where the latent has fewer
 * columns than `dim` (`latent-too-narrow`, with the columns and the
 * start's dimensions, before anything is read), as scikit-learn's PCA
 * refuses more components than features and so umap-learn's, openTSNE's
 * and scanpy's PCA starts, or where its cells spread along fewer
 * directions than `dim` (`latent-rank`, with the rank, once the
 * covariance is solved). Fewer cells than `dim + 1` spread along at most
 * one direction fewer than they are, whatever the start, and are not
 * refused for it. A start that places the axes the latent lacks otherwise
 * (`least` = 0: the spectral start, `spectral-start.js`) takes the
 * components it has, so `dim` may be 1; an axis past the rank is the
 * latent's centre there, 0, and the rank is answered (`rank`).
 *
 * Inputs: `latent` (f32, n rows of `d`). Outputs: `start` (f32, n rows of
 * `dim`), in the latent's own units (not stretched); `rank` (i32, 1: the
 * components the cells spread along, 0 to `d`). Summary: `placed`, the rows
 * with a start; `rank`.
 *
 * @module numerics/programs/latent-start
 */

import { formatCountOf } from '../../utils/format-units.js';
import { FLOAT32_ROUNDING_SQUARED } from '../float32-rounding.js';
import { symmetricEigen, symmetricEigenValuesAt, symmetricEigenWorkLength } from '../linalg/sym-eigen.js';
import { defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';
import { exampleLatent, rowUnitOf, unitRowEnd, unitRowFirst } from './neighbor-exact.js';

/** @returns {never} */
function refuse(code, words) {
  throw Object.assign(new RangeError(`Program 'latent-start': ${words}`), { code });
}

/** Whether row `i` of a latent of `d` columns holds a number in every column. */
function finiteRow(latent, i, d) {
  let finite = 0;
  for (let t = 0; t < d; t++) finite += latent[i * d + t] - latent[i * d + t];
  return finite === 0;
}

export const LATENT_START = defineProgram({
  id: 'latent-start',
  wasm: false,

  shape(params, lengths) {
    const { d, dim, least } = params;
    if (!Number.isSafeInteger(d) || d < 1) refuse('latent-start-d', `d is ${String(d)}, not a whole number of 1 or more.`);
    if (dim !== 1 && dim !== 2 && dim !== 3) refuse('latent-start-dimensions', `a start has 1, 2 or 3 dimensions, not ${String(dim)}.`);
    if (least !== 0 && least !== dim) refuse('latent-start-least', `least is ${String(least)}: a start needs a component for every one of its dimensions (${dim}) or places the axes the latent lacks otherwise (0).`);
    if (!Number.isSafeInteger(lengths.latent) || lengths.latent % d !== 0) refuse('latent-start-latent-length', `the latent holds ${formatCountOf(lengths.latent ?? 0, 'value')}, not whole rows of ${d}.`);
    if (d < dim) throw new KernelRefusal('latent-too-narrow', { columns: d, dimensions: dim });
    const n = lengths.latent / d;
    const rowUnit = rowUnitOf(n);
    return {
      n, d, dim, least,
      rowUnit, rowUnits: Math.ceil(n / rowUnit),
      // A range's sums: its rows and their values; then the upper triangle of their centred products.
      sums: 1 + d,
      products: (d * (d + 1)) / 2,
    };
  },

  buffers: S => ({
    latent: { type: 'f32', length: S.n * S.d, role: 'input', row: S.d },
    sums: { type: 'f64', length: S.rowUnits * S.sums, role: 'state' },
    moments: { type: 'f64', length: S.rowUnits * S.products, role: 'state' },
    // The centre's and the solve's: the ranges' sums added, and the work of the eigen problem (`symmetricEigenWorkLength`).
    total: { type: 'f64', length: Math.max(S.sums, S.products), role: 'scratch' },
    eigen: { type: 'f64', length: symmetricEigenWorkLength(S.d), role: 'scratch' },
    // The latent's mean, then one component a dimension.
    basis: { type: 'f64', length: S.d * (1 + S.dim), role: 'state' },
    start: { type: 'f32', length: S.n * S.dim, role: 'output', row: S.dim },
    rank: { type: 'i32', length: 1, role: 'output' },
  }),

  phases: {
    // A range of rows: how many are finite, and their sums.
    sums: {
      units: S => S.rowUnits,
      scratch: [],
      sends: (S, b) => b.sums,
      writes: (S, a, u, P, into) => into.write('sums', u * S.sums, (u + 1) * S.sums),
      run(c, u) {
        const { d } = c.S;
        const { latent, sums } = c.v;
        const at = u * c.S.sums;
        for (let i = unitRowFirst(c.S, u), to = unitRowEnd(c.S, u); i < to; i++) {
          if (!finiteRow(latent, i, d)) continue;
          sums[at]++;
          for (let t = 0; t < d; t++) sums[at + 1 + t] += latent[i * d + t];
        }
      },
    },

    // One unit: the ranges' sums added in range order, and the mean. Answers the rows with a start.
    centre: {
      units: () => 1,
      scratch: ['total'],
      // The mean: the basis's first of its 1 + dim rows.
      sends: (S, b) => b.basis / (1 + S.dim),
      writes: (S, a, u, P, into) => into.write('basis', 0, S.d),
      partial: 1,
      run(c) {
        const { d, rowUnits, sums: width } = c.S;
        const { sums, basis, total } = c.v;
        total.fill(0, 0, width);
        for (let u = 0; u < rowUnits; u++) for (let at = 0; at < width; at++) total[at] += sums[u * width + at];
        const placed = total[0];
        c.part[0] = placed;
        for (let t = 0; t < d; t++) basis[t] = placed > 0 ? total[1 + t] / placed : 0;
      },
    },

    // A range of rows: the sums of the products of their values less the mean, the upper triangle.
    moments: {
      units: S => S.rowUnits,
      scratch: [],
      sends: (S, b) => b.moments,
      writes: (S, a, u, P, into) => into.write('moments', u * S.products, (u + 1) * S.products),
      run(c, u) {
        const { d } = c.S;
        const { latent, moments, basis } = c.v;
        const at = u * c.S.products;
        for (let i = unitRowFirst(c.S, u), to = unitRowEnd(c.S, u); i < to; i++) {
          if (!finiteRow(latent, i, d)) continue;
          const row = i * d;
          let pair = at;
          for (let t = 0; t < d; t++) {
            const value = latent[row + t] - basis[t];
            for (let other = t; other < d; other++) moments[pair++] += value * (latent[row + other] - basis[other]);
          }
        }
      },
    },

    // One unit (a[0] the rows with a start): the ranges' products added in range order, the covariance, its leading
    // eigenvectors and its rank. Answers the rank.
    solve: {
      units: () => 1,
      scratch: ['eigen', 'total'],
      sends: (S, b) => b.basis + b.rank,
      writes: (S, a, u, P, into) => {
        into.write('basis', S.d, S.d * (1 + S.dim));
        into.write('rank', 0, 1);
      },
      partial: 1,
      run(c, u, a) {
        const { d, dim, rowUnits, products: width } = c.S;
        const { moments, basis, total, eigen, rank } = c.v;
        const placed = a[0];
        total.fill(0, 0, width);
        for (let v = 0; v < rowUnits; v++) for (let at = 0; at < width; at++) total[at] += moments[v * width + at];
        // The covariance is built where the eigen problem reduces it (its upper triangle, which is all it reads: the
        // first d² of its work), and its vectors are answered over it. The rows' mean squared length is their
        // mean's plus the trace of their centred products.
        let meanSquare = 0;
        let pair = 0;
        for (let t = 0; t < d; t++) {
          meanSquare += basis[t] * basis[t];
          for (let other = t; other < d; other++) {
            if (other === t) meanSquare += total[pair] / placed;
            eigen[t * d + other] = placed > 1 ? total[pair] / (placed - 1) : 0;
            pair++;
          }
        }
        symmetricEigen(eigen, d, eigen);
        for (let x = 0; x < dim * d; x++) basis[d + x] = eigen[x];
        // The eigenvalues fall: the rank is the count above the rounding's share, none where every row is one.
        const values = symmetricEigenValuesAt(d);
        let spread = 0;
        while (spread < d && eigen[values + spread] > FLOAT32_ROUNDING_SQUARED * meanSquare) spread++;
        rank[0] = spread;
        c.part[0] = spread;
      },
    },

    // A range of rows onto the components (a[0] the rank), in float32: a component past the rank is the latent's
    // centre, 0; a row that is not finite has none.
    project: {
      units: S => S.rowUnits,
      scratch: [],
      sends: (S, b) => b.start,
      writes: (S, a, u, P, into) => into.write('start', unitRowFirst(S, u) * S.dim, unitRowEnd(S, u) * S.dim),
      run(c, u, a) {
        const { d, dim } = c.S;
        const { latent, basis, start } = c.v;
        const spread = Math.min(a[0], dim);
        for (let i = unitRowFirst(c.S, u), to = unitRowEnd(c.S, u); i < to; i++) {
          if (!finiteRow(latent, i, d)) {
            start.fill(NaN, i * dim, (i + 1) * dim);
            continue;
          }
          const row = i * d;
          for (let axis = 0; axis < spread; axis++) {
            const component = d * (1 + axis);
            let sum = 0;
            for (let t = 0; t < d; t++) sum += (latent[row + t] - basis[t]) * basis[component + t];
            start[i * dim + axis] = sum;
          }
          start.fill(0, i * dim + spread, (i + 1) * dim);
        }
      },
    },
  },

  *plan(S) {
    yield ['sums'];
    const placed = (yield ['centre'])[0];
    let rank = 0;
    if (placed > 0) {
      yield ['moments'];
      rank = (yield ['solve', placed])[0];
    }
    // A start of its components alone needs `dim` of them where the cells can spread along that many.
    if (rank < Math.min(S.least, placed - 1)) throw new KernelRefusal('latent-rank', { columns: S.d, rank, dimensions: S.dim });
    yield ['project', rank];
    return { summary: { placed, rank } };
  },

  // In latent values: each read for the sums, then with its row's others, then once more.
  work: S => [
    { phase: 'sums', count: S.n * S.d, calls: 1 },
    { phase: 'centre', count: S.rowUnits * S.sums, calls: 1 },
    { phase: 'moments', count: (S.n * S.d * (S.d + 1)) / 2, calls: 1 },
    // The spread's eigenvectors, of a d × d matrix.
    { phase: 'solve', count: S.d * S.d * S.d, calls: 1 },
    { phase: 'project', count: S.n * S.d * S.dim, calls: 1 },
  ],

  // One worker's nanoseconds for one count of each phase's work, as one of a gang of every worker the pool runs takes
  // it, for a price before this machine has run the program: what the UMAP's start measured at Suo and on the PBMC in
  // Chromium, as `umap-layout.js` says of its own rates (developer doc 40, the numeric library); the sums, what the UMAP's start measured at
  // Suo (each row's values read twice: whether they are finite, then added), and the centre at the sums' rate, its
  // few counts taking less than the engine's part of a run. The first run's own rates take their place.
  rates: {
    shared: { sums: 5.6, centre: 5.6, moments: 3.2, solve: 98, project: 8.7 },
    handed: { sums: 6, centre: 6, moments: 3.7, solve: 110, project: 11 },
  },

  examples: [
    {
      name: 'groups in a latent of five columns, in two dimensions',
      params: { d: 5, dim: 2, least: 2 },
      inputs: rng => ({ latent: exampleLatent(rng, 420, 5) }),
    },
    {
      name: 'three dimensions, rows that are not finite',
      params: { d: 4, dim: 3, least: 3 },
      inputs: rng => {
        const latent = exampleLatent(rng, 300, 4);
        latent[17 * 4 + 2] = NaN;
        latent[299 * 4] = Infinity;
        return { latent };
      },
    },
    {
      name: 'one component, of a latent of one column',
      params: { d: 1, dim: 1, least: 1 },
      inputs: rng => ({ latent: exampleLatent(rng, 90, 1) }),
    },
    {
      name: 'a latent of four columns spread along two, far from its origin, for a start that places the third axis otherwise',
      params: { d: 4, dim: 3, least: 0 },
      inputs: rng => {
        const latent = exampleLatent(rng, 260, 4);
        for (let i = 0; i < 260; i++) {
          latent[i * 4] += 4000;
          latent[i * 4 + 1] = 0;
          latent[i * 4 + 2] -= 2500;
          latent[i * 4 + 3] = 0;
        }
        return { latent };
      },
    },
    {
      name: 'every cell at one place',
      params: { d: 3, dim: 2, least: 0 },
      inputs: () => ({ latent: new Float32Array(12 * 3).fill(2.5) }),
    },
    {
      name: 'one row',
      params: { d: 3, dim: 2, least: 2 },
      inputs: rng => ({ latent: exampleLatent(rng, 1, 3) }),
    },
    {
      name: 'no row',
      params: { d: 3, dim: 2, least: 2 },
      inputs: () => ({ latent: new Float32Array(0) }),
    },
  ],
});
