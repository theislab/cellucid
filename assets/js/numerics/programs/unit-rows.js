/**
 * @fileoverview The rows of two latent spaces of the same cells, each row
 * brought to length 1: what the weighted neighbors compare the cells by in
 * each of two modalities (`modality-weights.js`). The distance between two
 * such rows follows the angle between them alone, so a modality of larger
 * components is not the nearer one.
 *
 * A cell with a value that is not finite in either space, or a row of zeros
 * in either (no direction), has no place in the two: its row is NaN in both,
 * so that no search lists it.
 *
 * Inputs: `first` (f32, `n` rows of `firstWidth`) and `second` (f32, `n`
 * rows of `secondWidth`). Outputs: `firstRows` and `secondRows` (f64, the
 * first `firstColumns` and `secondColumns` of each row, at length 1), and
 * the same rounded to f32, `firstUnit` and `secondUnit`, for the searches,
 * which permute what they search in place. Summary: `cells` and `left_out`
 * (the cells with no place).
 *
 * @module numerics/programs/unit-rows
 */

import { defineProgram } from '../program.js';
import { ContractError } from '../../utils/errors.js';
import { formatCountOf } from '../../utils/format-units.js';

/** Rows one unit makes: a cut of the data, not of the workers. */
const ROWS_A_UNIT = 4096;

const unitFirst = u => u * ROWS_A_UNIT;
const unitEnd = (S, u) => Math.min(S.n, (u + 1) * ROWS_A_UNIT);

/** The length of the first `columns` of the row that starts at `at` of `values`; NaN where one is not finite. */
function lengthOf(values, at, columns) {
  let sum = 0;
  for (let k = 0; k < columns; k++) sum += values[at + k] * values[at + k];
  const length = Math.sqrt(sum);
  // The square of a finite f32 is finite in f64, and so is the sum of any row's.
  return length - length === 0 ? length : NaN;
}

export const UNIT_ROWS = defineProgram({
  id: 'unit-rows',
  wasm: false,

  shape(params, lengths) {
    const refuse = (code, message) => {
      throw new ContractError(code, `Program 'unit-rows': ${message}`);
    };
    const { firstWidth, firstColumns, secondWidth, secondColumns } = params;
    for (const [name, width, columns] of /** @type {const} */ ([['first', firstWidth, firstColumns], ['second', secondWidth, secondColumns]])) {
      if (!Number.isSafeInteger(width) || width < 1) refuse('unit-rows-width', `${name}Width is the columns of a row of ${name}, a whole number of 1 or more, not ${String(width)}.`);
      if (!Number.isSafeInteger(columns) || columns < 1 || columns > width) refuse('unit-rows-columns', `${name}Columns is how many of a row's ${formatCountOf(width, 'column')} are read, not ${String(columns)}.`);
      if (lengths[name] % width !== 0) refuse('unit-rows-length', `${name} holds ${formatCountOf(lengths[name], 'value')}, not whole rows of ${width}.`);
    }
    const n = lengths.first / firstWidth;
    if (lengths.second / secondWidth !== n) refuse('unit-rows-cells', `first has ${formatCountOf(n, 'row')} and second ${lengths.second / secondWidth}: they are not of the same cells.`);
    return { n, w1: firstWidth, d1: firstColumns, w2: secondWidth, d2: secondColumns, units: Math.ceil(n / ROWS_A_UNIT) };
  },

  buffers: S => ({
    first: { type: 'f32', length: S.n * S.w1, role: 'input', row: S.w1 },
    second: { type: 'f32', length: S.n * S.w2, role: 'input', row: S.w2 },
    firstRows: { type: 'f64', length: S.n * S.d1, role: 'output', row: S.d1 },
    secondRows: { type: 'f64', length: S.n * S.d2, role: 'output', row: S.d2 },
    firstUnit: { type: 'f32', length: S.n * S.d1, role: 'output', row: S.d1 },
    secondUnit: { type: 'f32', length: S.n * S.d2, role: 'output', row: S.d2 },
  }),

  phases: {
    scale: {
      units: S => S.units,
      scratch: [],
      sends: (S, b) => b.firstRows + b.secondRows + b.firstUnit + b.secondUnit,
      writes(S, a, u, P, into) {
        const from = unitFirst(u);
        const to = unitEnd(S, u);
        into.write('firstRows', from * S.d1, to * S.d1);
        into.write('secondRows', from * S.d2, to * S.d2);
        into.write('firstUnit', from * S.d1, to * S.d1);
        into.write('secondUnit', from * S.d2, to * S.d2);
      },
      partial: 1,
      run(c, u) {
        const { first, second, firstRows, secondRows, firstUnit, secondUnit } = c.v;
        const { w1, d1, w2, d2 } = c.S;
        let leftOut = 0;
        for (let row = unitFirst(u), end = unitEnd(c.S, u); row < end; row++) {
          let a = lengthOf(first, row * w1, d1);
          let b = lengthOf(second, row * w2, d2);
          if (!(a > 0 && b > 0)) {
            leftOut++;
            a = NaN;
            b = NaN;
          }
          for (let k = 0; k < d1; k++) {
            const value = first[row * w1 + k] / a;
            firstRows[row * d1 + k] = value;
            firstUnit[row * d1 + k] = Math.fround(value);
          }
          for (let k = 0; k < d2; k++) {
            const value = second[row * w2 + k] / b;
            secondRows[row * d2 + k] = value;
            secondUnit[row * d2 + k] = Math.fround(value);
          }
        }
        c.part[0] = leftOut;
      },
    },
  },

  *plan(S) {
    const [leftOut] = S.units > 0 ? yield ['scale'] : [0];
    return { summary: { cells: S.n, left_out: leftOut } };
  },

  work: S => [{ phase: 'scale', count: S.n * (S.d1 + S.d2), calls: S.units > 0 ? 1 : 0 }],

  // One worker's nanoseconds a value, for a price before this machine has run it (developer doc 40, surface proteins).
  rates: { shared: { scale: 7 }, handed: { scale: 7 } },

  examples: [
    {
      name: 'the first columns of two spaces, cells with a value that is not finite in one, and a row of zeros',
      params: { firstWidth: 7, firstColumns: 5, secondWidth: 3, secondColumns: 3 },
      inputs: rng => {
        const first = Float32Array.from({ length: 900 * 7 }, () => rng.unit() * 40 - 20);
        const second = Float32Array.from({ length: 900 * 3 }, () => rng.unit() - 0.5);
        first[7 * 11 + 2] = NaN;
        // In a column not read: the cell keeps its place.
        first[7 * 12 + 6] = NaN;
        second[3 * 40] = Infinity;
        second.fill(0, 3 * 77, 3 * 78);
        return { first, second };
      },
    },
    {
      name: 'more cells than a unit, every column',
      params: { firstWidth: 4, firstColumns: 4, secondWidth: 2, secondColumns: 2 },
      inputs: rng => ({
        first: Float32Array.from({ length: (ROWS_A_UNIT + 50) * 4 }, () => rng.unit()),
        second: Float32Array.from({ length: (ROWS_A_UNIT + 50) * 2 }, () => rng.unit()),
      }),
    },
  ],
});
