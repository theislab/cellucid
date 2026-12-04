/**
 * @fileoverview Where a layout of a latent space's cells starts: each cell
 * at its first principal components, the latent's `dim` directions of
 * largest spread (`linalg/sym-eigen.js` on its covariance). UMAP's start by
 * default (`umap-layout.js` stretches whatever start it is handed), and the
 * place and size of each connected part of a spectral start
 * (`spectral-start.js`).
 *
 * The covariance is summed over fixed ranges of rows, each range's sums a
 * part, added in range order on one unit, so the latent is read in place
 * and never copied and the bits are the same on any gang. A row of the
 * latent with a value that is not finite is left out of the sums and has no
 * start: its row is NaN.
 *
 * A latent of fewer columns than `dim` has no `dim` principal components,
 * and a start along an axis it has none for would be one value for every
 * cell, a plane no layout's forces leave: it is refused
 * (`latent-too-narrow`, with the latent's columns and the start's
 * dimensions), as scikit-learn's PCA refuses more components than
 * features, and so umap-learn's, openTSNE's and scanpy's PCA starts. A
 * spectral start takes the components the latent has (`spectral-start.js`
 * places a part along the others), so `dim` may be 1.
 *
 * Inputs: `latent` (f32, n rows of `d`). Output: `start` (f32, n rows of
 * `dim`), in the latent's own units (not stretched). Summary: `placed`, the
 * rows with a start.
 *
 * @module numerics/programs/latent-start
 */

import { formatCountOf } from '../../utils/format-units.js';
import { symmetricEigen, symmetricEigenWorkLength } from '../linalg/sym-eigen.js';
import { defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';
import { exampleLatent, rowUnitOf, unitRowEnd, unitRowFirst } from './neighbor-exact.js';

/** @returns {never} */
function refuse(words) {
  throw new RangeError(`Program 'latent-start': ${words}`);
}

export const LATENT_START = defineProgram({
  id: 'latent-start',
  wasm: false,

  shape(params, lengths) {
    const { d, dim } = params;
    if (!Number.isSafeInteger(d) || d < 1) refuse(`d is ${String(d)}, not a whole number of 1 or more.`);
    if (dim !== 1 && dim !== 2 && dim !== 3) refuse(`a start has 1, 2 or 3 dimensions, not ${String(dim)}.`);
    if (!Number.isSafeInteger(lengths.latent) || lengths.latent % d !== 0) refuse(`the latent holds ${formatCountOf(lengths.latent ?? 0, 'value')}, not whole rows of ${d}.`);
    if (d < dim) throw new KernelRefusal('latent-too-narrow', { columns: d, dimensions: dim });
    const n = lengths.latent / d;
    const rowUnit = rowUnitOf(n);
    return {
      n, d, dim,
      rowUnit, rowUnits: Math.ceil(n / rowUnit),
      // A range's sums: its rows, their values, and the upper triangle of their products.
      moments: 1 + d + (d * (d + 1)) / 2,
    };
  },

  buffers: S => ({
    latent: { type: 'f32', length: S.n * S.d, role: 'input', row: S.d },
    moments: { type: 'f64', length: S.rowUnits * S.moments, role: 'state' },
    // The solve: the ranges' sums added, and the work of its eigen problem (`symmetricEigenWorkLength`).
    sums: { type: 'f64', length: S.moments, role: 'scratch' },
    eigen: { type: 'f64', length: symmetricEigenWorkLength(S.d), role: 'scratch' },
    // The latent's mean, then one component a dimension.
    basis: { type: 'f64', length: S.d * (1 + S.dim), role: 'state' },
    start: { type: 'f32', length: S.n * S.dim, role: 'output', row: S.dim },
  }),

  phases: {
    // A range of rows: how many are finite, their sums and the sums of their products.
    moments: {
      units: S => S.rowUnits,
      scratch: [],
      sends: (S, b) => b.moments,
      writes: (S, a, u, P, into) => into.write('moments', u * S.moments, (u + 1) * S.moments),
      run(c, u) {
        const { d } = c.S;
        const { latent, moments } = c.v;
        const from = unitRowFirst(c.S, u);
        const to = unitRowEnd(c.S, u);
        const count = u * c.S.moments;
        const sums = count + 1;
        const products = sums + d;
        for (let i = from; i < to; i++) {
          const row = i * d;
          let finite = 0;
          for (let t = 0; t < d; t++) finite += latent[row + t] - latent[row + t];
          if (finite !== 0) continue;
          moments[count]++;
          let pair = products;
          for (let t = 0; t < d; t++) {
            const value = latent[row + t];
            moments[sums + t] += value;
            for (let other = t; other < d; other++) moments[pair++] += value * latent[row + other];
          }
        }
      },
    },

    // One unit: the ranges' sums added in range order, the covariance, its leading eigenvectors.
    solve: {
      units: () => 1,
      scratch: ['eigen', 'sums'],
      sends: (S, b) => b.basis,
      writes: (S, a, u, P, into) => into.write('basis', 0, S.d * (1 + S.dim)),
      partial: 1,
      run(c) {
        const { d, dim, rowUnits } = c.S;
        const { moments, basis, sums: total, eigen } = c.v;
        total.fill(0);
        for (let u = 0; u < rowUnits; u++) {
          for (let at = 0; at < total.length; at++) total[at] += moments[u * total.length + at];
        }
        const placed = total[0];
        c.part[0] = placed;
        if (placed === 0) return;
        for (let t = 0; t < d; t++) basis[t] = total[1 + t] / placed;
        // The covariance is built where the eigen problem reduces it (its upper triangle, which is all it reads: the
        // first d² of its work), and its vectors are answered over it.
        let pair = 1 + d;
        for (let t = 0; t < d; t++) {
          for (let other = t; other < d; other++) {
            eigen[t * d + other] = placed > 1 ? (total[pair] - placed * basis[t] * basis[other]) / (placed - 1) : 0;
            pair++;
          }
        }
        symmetricEigen(eigen, d, eigen);
        for (let x = 0; x < dim * d; x++) basis[d + x] = eigen[x];
      },
    },

    // A range of rows onto the components, in float32; a row that is not finite has none.
    project: {
      units: S => S.rowUnits,
      scratch: [],
      sends: (S, b) => b.start,
      writes: (S, a, u, P, into) => into.write('start', unitRowFirst(S, u) * S.dim, unitRowEnd(S, u) * S.dim),
      run(c, u) {
        const { d, dim } = c.S;
        const { latent, basis, start } = c.v;
        for (let i = unitRowFirst(c.S, u), to = unitRowEnd(c.S, u); i < to; i++) {
          const row = i * d;
          let finite = 0;
          for (let t = 0; t < d; t++) finite += latent[row + t] - latent[row + t];
          if (finite !== 0) {
            start.fill(NaN, i * dim, (i + 1) * dim);
            continue;
          }
          for (let axis = 0; axis < dim; axis++) {
            const component = d * (1 + axis);
            let sum = 0;
            for (let t = 0; t < d; t++) sum += (latent[row + t] - basis[t]) * basis[component + t];
            start[i * dim + axis] = sum;
          }
        }
      },
    },
  },

  *plan() {
    yield ['moments'];
    const placed = (yield ['solve'])[0];
    yield ['project'];
    return { summary: { placed } };
  },

  // In latent values: each read with its row's others, then once more.
  work: S => [
    { phase: 'moments', count: (S.n * S.d * (S.d + 1)) / 2, calls: 1 },
    // The spread's eigenvectors, of a d × d matrix.
    { phase: 'solve', count: S.d * S.d * S.d, calls: 1 },
    { phase: 'project', count: S.n * S.d * S.dim, calls: 1 },

  ],

  // One worker's nanoseconds for one count of each phase's work, as one of a gang of every worker the pool runs takes
  // it, for a price before this machine has run the program: what the UMAP's start measured at Suo and on the PBMC in
  // Chromium, as `umap-layout.js` says of its own rates (developer doc 40). The first run's own rates take their place.
  rates: {
    shared: { moments: 3.2, solve: 98, project: 8.7 },
    handed: { moments: 3.7, solve: 110, project: 11 },
  },

  examples: [
    {
      name: 'groups in a latent of five columns, in two dimensions',
      params: { d: 5, dim: 2 },
      inputs: rng => ({ latent: exampleLatent(rng, 420, 5) }),
    },
    {
      name: 'three dimensions, rows that are not finite',
      params: { d: 4, dim: 3 },
      inputs: rng => {
        const latent = exampleLatent(rng, 300, 4);
        latent[17 * 4 + 2] = NaN;
        latent[299 * 4] = Infinity;
        return { latent };
      },
    },
    {
      name: 'one component, of a latent of one column',
      params: { d: 1, dim: 1 },
      inputs: rng => ({ latent: exampleLatent(rng, 90, 1) }),
    },
    {
      name: 'every cell at one place',
      params: { d: 3, dim: 2 },
      inputs: () => ({ latent: new Float32Array(12 * 3).fill(2.5) }),
    },
    {
      name: 'one row',
      params: { d: 3, dim: 2 },
      inputs: rng => ({ latent: exampleLatent(rng, 1, 3) }),
    },
    {
      name: 'no row',
      params: { d: 3, dim: 2 },
      inputs: () => ({ latent: new Float32Array(0) }),
    },
  ],
});
