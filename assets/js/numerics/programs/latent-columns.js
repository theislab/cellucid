/**
 * @fileoverview The first columns of a latent space's rows, copied: what a
 * step reads of a latent an earlier step of the same run made, where it
 * cannot read that step's output as it lies.
 *
 * A neighbor search permutes the rows of its latent in place (it declares
 * the latent `consumed`), so a later step of the run that reads the same
 * latent (a UMAP's start) could no longer be linked to it; and a step that
 * reads fewer columns than were made (`n_pcs` below PCA's width) needs rows
 * of its own width. The copy gives that step a latent of its own, `d`
 * columns a row, row for row; no float changes.
 *
 * Inputs: `from` (f32, `n` rows of `width`). Output: `latent` (f32, `n`
 * rows of `columns`, the first `columns` of each row of `from`).
 *
 * @module numerics/programs/latent-columns
 */

import { formatCountOf } from '../../utils/format-units.js';
import { defineProgram } from '../program.js';

/** Rows one unit copies: a cut of the data, not of the workers. */
const ROWS_A_UNIT = 4096;

/** The first row of unit `u`. @param {number} u */
const unitFirst = u => u * ROWS_A_UNIT;

/** Past the last row of unit `u` (`unitFirst`). @param {{n: number}} S @param {number} u */
const unitEnd = (S, u) => Math.min(S.n, (u + 1) * ROWS_A_UNIT);

export const LATENT_COLUMNS = defineProgram({
  id: 'latent-columns',
  wasm: false,
  shape: (params, lengths) => {
    const refuse = message => {
      throw new TypeError(`Program 'latent-columns': ${message}`);
    };
    const { width, columns } = params;
    if (!Number.isSafeInteger(width) || width < 1) refuse(`width is the columns of a row of from, a whole number of 1 or more, not ${String(width)}.`);
    if (!Number.isSafeInteger(columns) || columns < 1 || columns > width) refuse(`columns is how many of a row's ${formatCountOf(width, 'column')} are copied, from 1 to ${width}, not ${String(columns)}.`);
    if (lengths.from % width !== 0) refuse(`from holds ${formatCountOf(lengths.from, 'value')}, not whole rows of ${width}.`);
    const n = lengths.from / width;
    return { n, w: width, d: columns, units: Math.ceil(n / ROWS_A_UNIT) };
  },
  buffers: S => ({
    from: { type: 'f32', length: S.n * S.w, role: 'input', row: S.w },
    latent: { type: 'f32', length: S.n * S.d, role: 'output', row: S.d },
  }),
  phases: {
    copy: {
      units: S => S.units,
      scratch: [],
      sends: (S, b) => b.latent,
      writes: (S, a, u, P, into) => into.write('latent', unitFirst(u) * S.d, unitEnd(S, u) * S.d),
      run(c, u) {
        const { S, v } = c;
        const { from, latent } = v;
        const { w, d } = S;
        const end = unitEnd(S, u);
        // Value by value: a view of each row would be made a row.
        for (let row = unitFirst(u); row < end; row++) for (let k = 0; k < d; k++) latent[row * d + k] = from[row * w + k];
      },
    },
  },
  *plan(S) {
    if (S.units > 0) yield ['copy'];
    return { summary: { cells: S.n, columns: S.d } };
  },
  work: S => [{ phase: 'copy', count: S.n * S.d, calls: S.units > 0 ? 1 : 0 }],

  // One worker's nanoseconds for one value copied, for a price before this machine has run the program
  // (measured: developer doc 40). The first run's own rates take their place.
  rates: {
    shared: { copy: 1.5 },
    handed: { copy: 2 },
  },
  examples: [
    {
      name: 'the first columns of rows over several units, with values that are not finite',
      params: { width: 7, columns: 3 },
      inputs: rng => {
        const from = Float32Array.from({ length: 9000 * 7 }, () => rng.unit() * 4 - 2);
        from[11] = NaN;
        from[7 * 4100 + 1] = Infinity;
        return { from };
      },
    },
    {
      name: 'every column of each row',
      params: { width: 4, columns: 4 },
      inputs: rng => ({ from: Float32Array.from({ length: 50 * 4 }, () => rng.unit()) }),
    },
    {
      name: 'no row',
      params: { width: 5, columns: 2 },
      inputs: () => ({ from: new Float32Array(0) }),
    },
  ],
});
