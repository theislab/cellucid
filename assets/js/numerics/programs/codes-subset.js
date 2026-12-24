/**
 * @fileoverview The cells of some categories of a labeling: the scope rows
 * whose code is one of the chosen ones, ascending, which a later step of the
 * chain clusters as the subgraph they induce (Leiden's `restrict_to`:
 * `app/compute/kernels/leiden.js`), with the labeling's codes beside them
 * for the column the result writes over the whole scope.
 *
 * Inputs: `codes` (i32, n: a labeling's codes at the scope's rows, −1 for a
 * cell of no category; none where no category is chosen). Parameters:
 * `chosen` (the codes of the categories, ascending, each once; none for
 * every cell, clustered whole) and `cells` (how many cells of the scope they
 * hold, which the plan counted before the run: a later step's subset is
 * sized by it exactly). Outputs: `subset` (i32, `cells`: the scope rows
 * whose code is chosen, ascending) and `codes` read again as `parent` (i32,
 * n), which the page reads to write the result's column. Summary: `cells`.
 *
 * A count other than the one planned is refused: the codes are not the ones
 * the plan was made from.
 *
 * @module numerics/programs/codes-subset
 */

import { formatCountOf } from '../../utils/format-units.js';
import { defineProgram } from '../program.js';

/** @returns {never} */
function refuse(code, words) {
  throw Object.assign(new RangeError(`Program 'codes-subset': ${words}`), { code });
}

export const CODES_SUBSET = defineProgram({
  id: 'codes-subset',
  wasm: false,

  shape(params, lengths) {
    const { chosen, cells } = params;
    if (!Array.isArray(chosen) || !chosen.every((code, at) => Number.isSafeInteger(code) && code >= 0 && (at === 0 || code > chosen[at - 1]))) {
      refuse('codes-subset-chosen', 'chosen is the codes of the categories, each once, ascending.');
    }
    const n = lengths.codes;
    if (!Number.isSafeInteger(cells) || cells < 0 || cells > n) refuse('codes-subset-cells', `cells is ${String(cells)}, not a whole number of the ${formatCountOf(n, 'cell')} of the codes or fewer.`);
    if (chosen.length === 0 && (cells !== 0 || n !== 0)) refuse('codes-subset-none-chosen', `no category is chosen, and the run holds ${formatCountOf(n, 'code')} for ${formatCountOf(cells, 'cell')}: none is read.`);
    return { n, cells, codes: chosen.length === 0 ? 0 : chosen.at(-1) + 1 };
  },

  buffers: S => ({
    codes: { type: 'i32', length: S.n, role: 'input' },
    subset: { type: 'i32', length: S.cells, role: 'output' },
    parent: { type: 'i32', length: S.n, role: 'output' },
    // Whether each code up to the largest chosen is chosen.
    isChosen: { type: 'u8', length: S.codes, role: 'scratch' },
  }),

  phases: {
    // The chosen cells in ascending order, and the codes as they were read. One unit: a scan of the codes.
    pick: {
      units: () => 1,
      scratch: ['isChosen'],
      sends: (S, b) => b.subset + b.parent,
      writes: (S, a, u, P, into) => {
        into.write('subset', 0, S.cells);
        into.write('parent', 0, S.n);
      },
      run(c) {
        const { n, cells, codes: top } = c.S;
        const { codes, subset, parent, isChosen } = c.v;
        const { chosen } = c.params;
        isChosen.fill(0, 0, top);
        for (let at = 0; at < chosen.length; at++) isChosen[chosen[at]] = 1;
        let found = 0;
        for (let row = 0; row < n; row++) {
          const code = codes[row];
          parent[row] = code;
          if (code < 0 || code >= top || isChosen[code] === 0) continue;
          if (found === cells) refuse('codes-subset-more-cells', `the codes hold more cells of the chosen categories than the ${formatCountOf(cells, 'cell')} the run was planned for.`);
          subset[found++] = row;
        }
        if (found !== cells) refuse('codes-subset-cell-count', `the codes hold ${formatCountOf(found, 'cell')} of the chosen categories, and the run was planned for ${formatCountOf(cells, 'cell')}.`);
      },
    },
  },

  *plan(S) {
    // No category chosen: every cell is clustered whole, and nothing is read.
    if (S.codes === 0) return { summary: { cells: 0 } };
    yield ['pick'];
    return { summary: { cells: S.cells } };
  },

  work: S => [{ phase: 'pick', count: S.n, calls: S.codes === 0 ? 0 : 1 }],

  // One worker's nanoseconds a cell, for a price before this machine has run it: a read, a look-up and two writes
  // (developer doc 40, sub-clustering).
  rates: {
    shared: { pick: 3 },
    handed: { pick: 3 },
  },

  examples: [
    {
      name: 'one category among several, cells of no category beside them',
      params: { chosen: [2], cells: 78 },
      inputs: () => ({ codes: Int32Array.from({ length: 600 }, (_, row) => (row % 11 === 0 ? -1 : row % 7)) }),
    },
    {
      name: 'several categories, the largest code among them',
      params: { chosen: [0, 3, 6], cells: 234 },
      inputs: () => ({ codes: Int32Array.from({ length: 600 }, (_, row) => (row % 11 === 0 ? -1 : row % 7)) }),
    },
    {
      name: 'every category: every cell but those of none',
      params: { chosen: [0, 1, 2], cells: 450 },
      inputs: () => ({ codes: Int32Array.from({ length: 500 }, (_, row) => (row % 10 === 4 ? -1 : row % 3)) }),
    },
    {
      name: 'a category no cell holds',
      params: { chosen: [5], cells: 0 },
      inputs: () => ({ codes: Int32Array.of(0, 1, -1, 2, 1) }),
    },
    {
      name: 'no category: every cell, nothing read',
      params: { chosen: [], cells: 0 },
      inputs: () => ({ codes: new Int32Array(0) }),
    },
  ],
});
