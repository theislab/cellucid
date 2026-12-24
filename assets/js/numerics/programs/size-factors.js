/**
 * @fileoverview Each cell's size factor, as scanpy's `pp.normalize_total`
 * keeps it under `key_added`: the cell's total over the genes it is
 * normalized by, over the total every cell is normalized to
 * (`targetSum`), as float32. Dividing a cell's counts by it gives values
 * that sum to the target over those genes.
 *
 * A cell's factor is its total divided by the target in float64, rounded
 * once to float32; a total that is not a number gives none (NaN), and a
 * total of 0 a factor of 0 (scanpy's division leaves such a cell at 0). Where
 * no cell has a total over 0 there is nothing to normalize: refused from the
 * plan (`no-totals`).
 * One unit a grain of cells, so the summary's counts are the same however
 * many workers run it.
 *
 * Inputs: `total` (f64 at scope rows: each cell's total, `matrix-totals.js`
 * or `highly-expressed.js` `kept`). Params: `targetSum` (positive and
 * finite). Output: `factor` (f32 at scope rows). Summary: `cells`, `zero`
 * (cells whose total is 0), `unknown` (cells whose total is not a number).
 *
 * @module numerics/programs/size-factors
 */

import { grainEnd, grainFirst, grainsOf } from '../pass/grain.js';
import { defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';
import { ContractError } from '../../utils/errors.js';

export const SIZE_FACTORS = defineProgram({
  id: 'size-factors',
  wasm: false,

  shape(params, lengths) {
    if (!(params.targetSum > 0 && Number.isFinite(params.targetSum))) {
      throw new ContractError('size-factors-target-sum', `Program 'size-factors': targetSum is the total every cell is normalized to, a positive number, not ${String(params.targetSum)}.`);
    }
    return { n: lengths.total, grains: grainsOf(lengths.total) };
  },

  buffers: S => ({
    total: { type: 'f64', length: S.n, role: 'input' },
    factor: { type: 'f32', length: S.n, role: 'output' },
  }),

  phases: {
    // Unit u divides the totals of the u-th grain of cells. Answers the cells of a total of 0, and of none.
    divide: {
      units: S => S.grains,
      scratch: [],
      sends: (S, b) => b.factor,
      writes: (S, a, u, P, into) => into.write('factor', grainFirst(S, u), grainEnd(S, u)),
      partial: 2,
      run(c, u) {
        const { total, factor } = c.v;
        const target = c.params.targetSum;
        const to = grainEnd(c.S, u);
        for (let cell = grainFirst(c.S, u); cell < to; cell++) {
          const sum = total[cell];
          factor[cell] = sum / target;
          if (sum === 0) c.part[0]++;
          else if (sum - sum !== 0) c.part[1]++;
        }
      },
    },
  },

  *plan(S) {
    const [zero, unknown] = yield ['divide'];
    if (zero + unknown === S.n) throw new KernelRefusal('no-totals', { cells: S.n });
    return { summary: { cells: S.n, zero, unknown } };
  },

  work: S => [{ phase: 'divide', count: S.n, calls: 1 }],

  // One worker's nanoseconds a cell, for a price before this machine has run it: a read, a division and a write,
  // as `codes-at`'s pick (developer doc 40, the Prepare methods). The first run's own rates take their place.
  rates: {
    shared: { divide: 5 },
    handed: { divide: 5 },
  },

  examples: [
    {
      name: 'totals of counts, a cell of none, one of no number, more cells than a grain',
      params: { targetSum: 1e4 },
      inputs: rng => ({
        total: Float64Array.from({ length: 150 }, (_, cell) => (cell === 9 ? 0 : cell === 77 ? Number.NaN : 1 + rng.below(40_000))),
      }),
    },
    {
      name: 'a median target, totals that are not whole',
      params: { targetSum: 2471.5 },
      inputs: rng => ({ total: Float64Array.from({ length: 23 }, () => rng.unit() * 5000) }),
    },
  ],
});
