/**
 * @fileoverview The cells nearest the middle of each of some categories: the
 * cells that stand for an end state of a walk (CellRank's terminal states
 * are sets of cells; `absorption.js`).
 *
 * A category's middle is the mean of its cells in a space (a latent space's
 * rows). Its `count` nearest cells by Euclidean distance are taken, of equal
 * distances the first by row; a category of fewer gives every one. A cell
 * with a value that is not finite has no place and is neither.
 *
 * Inputs: `space` (f32, `width` a cell) and `codes` (i32, a cell's category,
 * negative for none). Params: `width`, `count`, `named` (the codes of the
 * categories, in the order asked). Output: `endCells` (i32, `count` a
 * category: its cells' rows, ascending, −1 past them). Summary: `cells` (all
 * of them), `fewest` (of a category), `least` (that category's place in
 * `named`).
 *
 * @module numerics/programs/middle-cells
 */

import { ContractError } from '../../utils/errors.js';
import { formatCountOf } from '../../utils/format-units.js';
import { selectInPlace } from '../order-stats.js';
import { defineProgram } from '../program.js';

/** @returns {never} */
function refuse(code, words) {
  throw new ContractError(code, `Program 'middle-cells': ${words}`);
}

export const MIDDLE_CELLS = defineProgram({
  id: 'middle-cells',
  wasm: false,

  shape({ width, count, named }, lengths) {
    if (!Number.isSafeInteger(width) || width < 1) refuse('middle-cells-width', `width is the values of a cell's row of the space, 1 or more, not ${String(width)}.`);
    if (!Number.isSafeInteger(count) || count < 1) refuse('middle-cells-count', `count is the cells a category gives, 1 or more, not ${String(count)}.`);
    if (!Array.isArray(named) || named.length === 0 || !named.every(code => Number.isSafeInteger(code) && code >= 0)) refuse('middle-cells-named', `named is the codes of the categories, at least one, each 0 or more, not ${JSON.stringify(named)}.`);
    if (lengths.space !== lengths.codes * width) refuse('middle-cells-space', `the space holds ${formatCountOf(width, 'value')} a cell (${formatCountOf(lengths.codes, 'cell')}), not ${lengths.space}.`);
    return { n: lengths.codes, width, count, sets: named.length };
  },

  buffers: S => ({
    space: { type: 'f32', length: S.n * S.width, role: 'input', row: S.width },
    codes: { type: 'i32', length: S.n, role: 'input' },
    middle: { type: 'f64', length: S.width, role: 'scratch' },
    // The category's cells and how far each is, then those in the order the distances are chosen in.
    cells: { type: 'i32', length: S.n, role: 'scratch' },
    far: { type: 'f64', length: S.n, role: 'scratch' },
    picked: { type: 'f64', length: S.n, role: 'scratch' },
    endCells: { type: 'i32', length: S.sets * S.count, role: 'output', row: S.count },
  }),

  phases: {
    nearest: {
      units: S => S.sets,
      scratch: ['middle', 'cells', 'far', 'picked'],
      sends: (S, b) => b.endCells,
      writes: (S, a, u, P, into) => into.write('endCells', u * S.count, (u + 1) * S.count),
      partial: 1,
      merged: 3,
      // All the cells, and the category of the fewest with how many.
      merge(parts, units, out) {
        out[1] = parts[0];
        for (let u = 0; u < units; u++) {
          out[0] += parts[u];
          if (parts[u] < out[1]) {
            out[1] = parts[u];
            out[2] = u;
          }
        }
      },
      run(c, u) {
        const { n, width, count } = c.S;
        const { space, codes, middle, cells, far, picked, endCells } = c.v;
        const code = c.params.named[u];
        middle.fill(0);
        let members = 0;
        for (let cell = 0; cell < n; cell++) {
          if (codes[cell] !== code) continue;
          let isPlaced = true;
          for (let d = 0; d < width; d++) if (!Number.isFinite(space[cell * width + d])) isPlaced = false;
          if (!isPlaced) continue;
          cells[members++] = cell;
          for (let d = 0; d < width; d++) middle[d] += space[cell * width + d];
        }
        for (let d = 0; d < width; d++) middle[d] /= members;
        for (let k = 0; k < members; k++) {
          let sum = 0;
          for (let d = 0; d < width; d++) sum += (space[cells[k] * width + d] - middle[d]) * (space[cells[k] * width + d] - middle[d]);
          far[k] = sum;
          picked[k] = sum;
        }
        const taken = Math.min(count, members);
        if (taken > 0) {
          const last = selectInPlace(picked, members, 0, taken - 1);
          let nearer = 0;
          for (let k = 0; k < members; k++) if (far[k] < last) nearer++;
          let level = taken - nearer;
          for (let k = 0, at = u * count; k < members; k++) {
            if (far[k] < last || (far[k] === last && level-- > 0)) endCells[at++] = cells[k];
          }
        }
        for (let at = u * count + taken; at < (u + 1) * count; at++) endCells[at] = -1;
        c.part[0] = taken;
      },
    },
  },

  *plan() {
    const [cells, fewest, least] = yield ['nearest'];
    return { summary: { cells, fewest, least } };
  },

  work: S => [{ phase: 'nearest', count: S.n * S.sets, calls: 1 }],
  rates: { shared: { nearest: 12 }, handed: { nearest: 12 } },

  examples: [
    {
      name: 'a category of fewer cells than asked, one of cells at one place, a cell of no place',
      params: { width: 3, count: 4, named: [2, 0, 1] },
      inputs: rng => {
        const n = 60;
        const codes = Int32Array.from({ length: n }, (_, cell) => (cell < 3 ? 2 : cell % 4 === 3 ? -1 : cell % 2));
        const space = Float32Array.from({ length: n * 3 }, (_, at) => (codes[Math.floor(at / 3)] === 1 ? 1 : rng.unit() * 4));
        space[0] = NaN;
        return { space, codes };
      },
    },
  ],
});
