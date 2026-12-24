/**
 * @fileoverview A labeling's codes at a few cells: what a result names some
 * of its cells by (Palantir's terminal states, by the category each is of:
 * `app/compute/kernels/palantir.js`), where those cells are known only once
 * an earlier step of the run found them and the labeling's codes are the
 * run's to read, never the page's.
 *
 * Inputs: `codes` (i32, n: a labeling's codes, −1 for a cell of no
 * category), `cells` (i32: scope rows, −1 for none). Output: `at` (i32, one a
 * cell: its code; −1 for a cell of no category, or none). Summary: `cells`,
 * `none` (cells with no code).
 *
 * @module numerics/programs/codes-at
 */

import { formatCountOf } from '../../utils/format-units.js';
import { defineProgram } from '../program.js';

export const CODES_AT = defineProgram({
  id: 'codes-at',
  wasm: false,

  shape(params, lengths) {
    return { n: lengths.codes, cells: lengths.cells };
  },

  buffers: S => ({
    codes: { type: 'i32', length: S.n, role: 'input' },
    cells: { type: 'i32', length: S.cells, role: 'input' },
    at: { type: 'i32', length: S.cells, role: 'output' },
  }),

  phases: {
    // Each cell's code. Answers the cells with none.
    pick: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.at,
      writes: (S, a, u, P, into) => into.write('at', 0, S.cells),
      partial: 1,
      run(c) {
        const { n } = c.S;
        const { codes, cells, at } = c.v;
        let none = 0;
        for (let k = 0; k < cells.length; k++) {
          const cell = cells[k];
          if (cell >= n) throw Object.assign(new RangeError(`Program 'codes-at': cell ${cell} is past the ${formatCountOf(n, 'code')} of the labeling.`), { code: 'codes-at-cell-range' });
          at[k] = cell < 0 ? -1 : codes[cell];
          if (at[k] < 0) none++;
        }
        c.part[0] = none;
      },
    },
  },

  *plan(S) {
    if (S.cells === 0) return { summary: { cells: 0, none: 0 } };
    const none = (yield ['pick'])[0];
    return { summary: { cells: S.cells, none } };
  },

  work: S => [{ phase: 'pick', count: S.cells, calls: S.cells === 0 ? 0 : 1 }],


  // One worker's nanoseconds a cell, for a price before this machine has run it: a stated rate for a few reads a cell,
  // not a measured one. The first run's own rate takes its place.
  rates: {
    shared: { pick: 5 },
    handed: { pick: 5 },
  },

  examples: [
    {
      name: 'cells of a category, of none, and none',
      params: {},
      inputs: rng => ({
        codes: Int32Array.from({ length: 500 }, (_, i) => (i % 9 === 0 ? -1 : rng.below(6))),
        cells: Int32Array.of(3, 0, 499, -1, 27, 3),
      }),
    },
    {
      name: 'no cell',
      params: {},
      inputs: () => ({ codes: Int32Array.of(1, 0, 2), cells: new Int32Array(0) }),
    },
  ],
});
