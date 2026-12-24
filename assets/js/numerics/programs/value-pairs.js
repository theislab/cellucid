/**
 * @fileoverview Two values of each cell side by side, as the coordinates of
 * a plot of one against the other (`app/compute/kernels/value-axes.js`): a
 * row `(x, y)` a cell, as the values are or each axis from its smallest to
 * its largest as 0 to 1 (`unit`). A cell without both values, or with one
 * that is not finite, has no place: its row is NaN on both axes, the mark of
 * an unplaced cell (`data/embedding-payload.js`).
 *
 * Inputs: `x`, `y` (f64, n). Output: `pairs` (f32, `n` rows of 2). Summary:
 * `cells` (the cells placed), and of those the least and the largest value on
 * each axis (`x_min`, `x_max`, `y_min`, `y_max`). On an axis whose values are
 * all one, `unit` places every cell at 0. Values no cell has both of are
 * refused (`no-cell-placed`).
 *
 * @module numerics/programs/value-pairs
 */

import { defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';
import { formatCountOf } from '../../utils/format-units.js';

/** Rows one unit pairs: a cut of the data, not of the workers. */
const ROWS_A_UNIT = 65536;

const unitFirst = u => u * ROWS_A_UNIT;
const unitEnd = (S, u) => Math.min(S.n, (u + 1) * ROWS_A_UNIT);

/** Whether both values of a cell are finite: a difference with itself is 0 only then. */
const both = (a, b) => a - a === 0 && b - b === 0;

/** What the range of the cells placed is told by, before one is: the cells, then each axis's least and largest. */
const NO_RANGE = Object.freeze([0, Infinity, -Infinity, Infinity, -Infinity]);

export const VALUE_PAIRS = defineProgram({
  id: 'value-pairs',
  wasm: false,

  shape(params, lengths) {
    if (typeof params.unit !== 'boolean') throw Object.assign(new RangeError(`Program 'value-pairs': unit is ${String(params.unit)}, not true or false.`), { code: 'value-pairs-unit' });
    if (lengths.x !== lengths.y) throw Object.assign(new RangeError(`Program 'value-pairs': ${formatCountOf(lengths.x, 'value')} of one axis and ${lengths.y} of the other are not of the same cells.`), { code: 'value-pairs-length' });
    return { n: lengths.x, unit: params.unit ? 1 : 0, units: Math.ceil(lengths.x / ROWS_A_UNIT) };
  },

  buffers: S => ({
    x: { type: 'f64', length: S.n, role: 'input' },
    y: { type: 'f64', length: S.n, role: 'input' },
    pairs: { type: 'f32', length: 2 * S.n, role: 'output', row: 2 },
  }),

  phases: {
    // A range of rows: the cells with both values, and the least and the largest of each axis among them.
    range: {
      units: S => S.units,
      scratch: [],
      sends: () => 0,
      writes: () => {},
      partial: NO_RANGE.length,
      merge(parts, units, out) {
        out.set(NO_RANGE);
        for (let u = 0; u < units; u++) {
          const at = u * NO_RANGE.length;
          if (parts[at] === 0) continue;
          out[0] += parts[at];
          for (let axis = 1; axis < NO_RANGE.length; axis += 2) {
            out[axis] = Math.min(out[axis], parts[at + axis]);
            out[axis + 1] = Math.max(out[axis + 1], parts[at + axis + 1]);
          }
        }
      },
      run(c, u) {
        const { x, y } = c.v;
        let cells = 0;
        let xMin = NO_RANGE[1];
        let xMax = NO_RANGE[2];
        let yMin = NO_RANGE[3];
        let yMax = NO_RANGE[4];
        for (let i = unitFirst(u), end = unitEnd(c.S, u); i < end; i++) {
          const a = x[i];
          const b = y[i];
          if (!both(a, b)) continue;
          cells++;
          if (a < xMin) xMin = a;
          if (a > xMax) xMax = a;
          if (b < yMin) yMin = b;
          if (b > yMax) yMax = b;
        }
        c.part[0] = cells;
        c.part[1] = xMin;
        c.part[2] = xMax;
        c.part[3] = yMin;
        c.part[4] = yMax;
      },
    },

    // A range of rows: each cell's place.
    pair: {
      units: S => S.units,
      scratch: [],
      sends: (S, b) => b.pairs,
      writes: (S, a, u, P, into) => into.write('pairs', 2 * unitFirst(u), 2 * unitEnd(S, u)),
      run(c, u, places) {
        const { x, y, pairs } = c.v;
        const xFrom = places[0];
        const xBy = places[1];
        const yFrom = places[2];
        const yBy = places[3];
        for (let i = unitFirst(u), end = unitEnd(c.S, u); i < end; i++) {
          const a = x[i];
          const b = y[i];
          const placed = both(a, b);
          pairs[2 * i] = placed ? Math.fround((a - xFrom) * xBy) : NaN;
          pairs[2 * i + 1] = placed ? Math.fround((b - yFrom) * yBy) : NaN;
        }
      },
    },
  },

  *plan(S) {
    const [cells, xMin, xMax, yMin, yMax] = yield ['range'];
    if (cells === 0) throw new KernelRefusal('no-cell-placed', { cells: S.n });
    // As the values are: from 0, by 1. To 0 to 1: an axis of one value has no width to divide by.
    const by = (low, high) => (high > low ? 1 / (high - low) : 0);
    const unit = S.unit === 1;
    yield ['pair', ...(unit ? [xMin, by(xMin, xMax), yMin, by(yMin, yMax)] : [0, 1, 0, 1])];
    return { summary: { cells, x_min: xMin, x_max: xMax, y_min: yMin, y_max: yMax } };
  },

  work: S => [{ phase: 'range', count: S.n, calls: 1 }, { phase: 'pair', count: S.n, calls: 1 }],

  // One worker's nanoseconds a cell, for a price before this machine has run it: a stated rate for a few reads and
  // compares a cell, not a measured one. The first run's own rate takes its place.
  rates: {
    shared: { range: 4, pair: 4 },
    handed: { range: 4, pair: 4 },
  },

  examples: [
    {
      name: 'two values as they are, some cells without one or the other',
      params: { unit: false },
      inputs: rng => ({
        x: Float64Array.from({ length: 700 }, (_, i) => (i % 13 === 0 ? NaN : 4 * rng.unit())),
        y: Float64Array.from({ length: 700 }, (_, i) => (i % 17 === 0 ? Infinity : 3 * rng.unit() - 1)),
      }),
    },
    {
      name: 'each axis from 0 to 1, more cells than a unit, one axis of one value',
      params: { unit: true },
      inputs: rng => ({
        x: Float64Array.from({ length: ROWS_A_UNIT + 90 }, () => 5000 * rng.unit()),
        y: new Float64Array(ROWS_A_UNIT + 90).fill(2.5),
      }),
    },
  ],
});
