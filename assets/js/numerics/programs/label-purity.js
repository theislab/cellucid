/**
 * @fileoverview How much of each cell's neighbourhood in a graph shares its
 * category: the weight of its neighbours of its own category over the
 * weight of its neighbours of any category. Where it is low the cell sits
 * on a boundary between categories, or among cells another category holds.
 *
 * - **A cell's purity** is `Σ w_ij` over the entries `j` of its row whose
 *   code is its own, over `Σ w_ij` over those whose code is a category
 *   (`0 … classes − 1`): a neighbour of no category counts in neither sum,
 *   since unknown is not different. Each sum is in float64, the row's
 *   entries in their stored (ascending) order, and the quotient is rounded
 *   once to float32: scipy's sparse product of the graph with each row's
 *   0/1 indicators, the same bits. A cell of no category, or with no
 *   neighbour of a category, has none (NaN).
 * - **By category** (one unit, cells in order): the cells with a purity,
 *   the sum of their purities (float64 of the float32 values written) and
 *   the cells under `boundary`.
 *
 * Inputs: the graph (`graph-input.js`: no row holds itself; a stored
 * diagonal is handed over apart and not read here) and `codes` (i32, a cell
 * each, −1 for none). Params: `classes` (the labeling's categories) and
 * `boundary` (the purity under which a cell is counted on a boundary).
 * Outputs: `purity` (f32, a cell each) and `byCategory` (f64, `classes × 3`:
 * for each category its cells with a purity, their sum and its cells under
 * `boundary`). Summary: `cells` (with a purity), `labelled` (with a
 * category), `alone` (with a category but no neighbour of one), `sum` (of
 * the purities, in cell order), `boundary` (cells under it).
 *
 * @module numerics/programs/label-purity
 */

import { formatCountOf } from '../../utils/format-units.js';
import { defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';
import { exampleGraph, graphBuffers, graphShapeOf } from './graph-input.js';

/** Rows one unit of the purity reads: a cut of the data, not of the workers. */
const ROWS_A_UNIT = 4096;

/** What `byCategory` holds of each category, in its order. */
export const PURITY_TALLY = Object.freeze(['cells', 'sum', 'boundary']);

/** @returns {never} */
function refuse(code, words) {
  throw Object.assign(new RangeError(`Program 'label-purity': ${words}`), { code });
}

const unitFirst = u => u * ROWS_A_UNIT;
const unitEnd = (S, u) => Math.min(S.n, (u + 1) * ROWS_A_UNIT);

export const LABEL_PURITY = defineProgram({
  id: 'label-purity',
  wasm: false,

  shape(params, lengths) {
    const { classes, boundary } = params;
    if (!Number.isSafeInteger(classes) || classes < 0) refuse('label-purity-classes', `classes is how many categories the labeling has, a whole number of 0 or more, not ${String(classes)}.`);
    if (typeof boundary !== 'number' || !(boundary >= 0 && boundary <= 1)) refuse('label-purity-boundary', `boundary is a purity from 0 to 1, not ${String(boundary)}.`);
    const { n, entriesMost } = graphShapeOf('label-purity', lengths);
    if (lengths.codes !== n) refuse('label-purity-codes-length', `the labeling holds ${formatCountOf(lengths.codes ?? 0, 'code')}, not one for each of the graph's ${formatCountOf(n, 'cell')}.`);
    return { n, entriesMost, classes, units: Math.ceil(n / ROWS_A_UNIT) };
  },

  buffers: S => ({
    ...graphBuffers(S),
    codes: { type: 'i32', length: S.n, role: 'input' },
    held: { type: 'f32', length: S.n, role: 'state' },
    purity: { type: 'f32', length: S.n, role: 'output', over: 'held' },
    byCategory: { type: 'f64', length: S.classes * PURITY_TALLY.length, role: 'output' },
  }),

  phases: {
    // A range of rows: each cell's purity. Answers the cells of a category with no neighbour of one, and a code that
    // names no category.
    purity: {
      units: S => S.units,
      scratch: [],
      partial: 2,
      sends: (S, b) => b.held,
      writes: (S, a, u, P, into) => into.write('held', unitFirst(u), unitEnd(S, u)),
      run(c, u) {
        const { indptr, indices, data, codes, held } = c.v;
        const { classes } = c.S;
        let alone = 0;
        let outside = 0;
        for (let i = unitFirst(u), end = unitEnd(c.S, u); i < end; i++) {
          const own = codes[i];
          held[i] = NaN;
          if (own >= classes) outside++;
          if (own < 0 || own >= classes) continue;
          let same = 0;
          let known = 0;
          for (let e = indptr[i], to = indptr[i + 1]; e < to; e++) {
            const j = indices[e];
            if (j === i) continue;
            const code = codes[j];
            if (code < 0 || code >= classes) continue;
            known += data[e];
            if (code === own) same += data[e];
          }
          if (known > 0) held[i] = Math.fround(same / known);
          else alone++;
        }
        c.part[0] = alone;
        c.part[1] = outside;
      },
    },

    // The cells in order: each category's cells with a purity, their sum and those under the boundary, and the same
    // over every category.
    tally: {
      units: () => 1,
      scratch: [],
      partial: 5,
      sends: (S, b) => b.byCategory,
      writes: (S, a, u, P, into) => into.write('byCategory', 0, S.classes * PURITY_TALLY.length),
      run(c) {
        const { codes, held, byCategory } = c.v;
        const { n } = c.S;
        const { boundary } = c.params;
        const width = PURITY_TALLY.length;
        let cells = 0;
        let sum = 0;
        let under = 0;
        let labelled = 0;
        for (let i = 0; i < n; i++) {
          const code = codes[i];
          if (code < 0 || code >= c.S.classes) continue;
          labelled++;
          const value = held[i];
          if (value !== value) continue;
          const at = code * width;
          byCategory[at]++;
          byCategory[at + 1] += value;
          cells++;
          sum += value;
          if (value < boundary) {
            byCategory[at + 2]++;
            under++;
          }
        }
        c.part[0] = cells;
        c.part[1] = sum;
        c.part[2] = under;
        c.part[3] = labelled;
        for (let category = 0; category < c.S.classes; category++) if (byCategory[category * width] > 0) c.part[4]++;
      },
    },
  },

  *plan(S) {
    const [alone, outside] = yield ['purity'];
    if (outside > 0) refuse('label-purity-code-outside', `${formatCountOf(outside, 'cell')} hold a code past the labeling's ${formatCountOf(S.classes, 'category', 'categories')}.`);
    const [cells, sum, boundary, labelled, present] = yield ['tally'];
    if (labelled === 0) throw new KernelRefusal('no-labeled-cell', { cells: S.n });
    if (cells === 0) throw new KernelRefusal('no-labeled-neighbor', { cells: labelled });
    if (present === 1) throw new KernelRefusal('one-group', { cells });
    return { summary: { cells, labelled, alone, sum, boundary } };
  },

  work: S => [
    { phase: 'purity', count: S.n + S.entriesMost, calls: 1 },
    { phase: 'tally', count: S.n, calls: 1 },
  ],

  // One worker's nanoseconds for one cell or entry of the purity and one cell of the tally, for a price before this
  // machine has run the program: measured at Suo's 69 cell types in Node, on 10 workers sharing memory and 4 handed
  // over (developer doc 40, label tools: label purity). The first run's own rates take their place.
  rates: {
    shared: { purity: 5.3, tally: 6.9 },
    handed: { purity: 6.7, tally: 10 },
  },

  examples: [
    {
      name: 'groups of cells mostly joined within, cells of no category, a category no cell holds',
      params: { classes: 7, boundary: 0.5 },
      inputs: rng => exampleInputs(rng, { n: 9000, classes: 7, alone: 4 }),
    },
    {
      name: 'cells whose neighbours are all of no category, a row past the entries, two categories',
      params: { classes: 3, boundary: 0.9 },
      inputs: rng => {
        const made = exampleInputs(rng, { n: 300, classes: 3, alone: 2, spare: 9 });
        for (let i = 0; i < 300; i += 3) made.codes[i] = -1;
        return made;
      },
    },
  ],
});

/**
 * An example's inputs: the example graph of `n` cells and a labeling whose
 * categories follow its groups mostly (every 17th cell of none, every 11th
 * of another category), the last category held by no cell where there are
 * several.
 */
function exampleInputs(rng, { n, classes, alone = 0, spare = 0 }) {
  const graph = exampleGraph(rng, { n, groups: Math.max(1, classes - 1), degree: 8, alone, spare });
  const used = Math.max(1, classes - 1);
  const codes = Int32Array.from({ length: n }, (_, i) => (i % 17 === 0 ? -1 : i % 11 === 0 ? rng.below(used) : i % used));
  return { ...graph, codes };
}
