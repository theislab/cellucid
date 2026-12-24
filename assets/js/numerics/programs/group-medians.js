/**
 * @fileoverview Each group's median of a value over its kept cells, and the
 * cells each group keeps: the step of a per-sample chain that finds the
 * total each sample's cells are scaled to (scanpy's `normalize_total` with
 * no target: the median of the totals above 0, `_compute_nnz_median`) and
 * which cells a sample scores (`filter_cells(min_genes=…)`).
 *
 * A cell is **kept** in its group when it has one (a code in
 * `[0, groups)`) and its `count` is at least `least` (the genes it holds a
 * value in); every other cell is kept in none (−1). A group's median is
 * numpy's (`order-stats.js` `medianInPlace`: the middle value, or the mean
 * of the two middle values) of the values of its kept cells that are above
 * 0 and finite; NaN where none is.
 *
 * Inputs (at scope rows): `values` (f64), `count` (u32), `groupOf` (i32, −1
 * for a cell of no group). Params: `groups` (the codes, 1 or more), `least`
 * (0 or more). Outputs: `kept` (i32 at scope rows), `cells` (i32, each
 * group's kept cells), `median` (f64, one a group). Summary: `cells`,
 * `kept`, `groupsEmpty` (groups that keep no cell).
 *
 * @module numerics/programs/group-medians
 */

import { formatCountOf } from '../../utils/format-units.js';
import { medianInPlace } from '../order-stats.js';
import { grainEnd, grainFirst, grainsOf } from '../pass/grain.js';
import { defineProgram } from '../program.js';
import { ContractError } from '../../utils/errors.js';

export const GROUP_MEDIANS = defineProgram({
  id: 'group-medians',
  wasm: false,

  shape(params, lengths) {
    const refuse = (code, message) => {
      throw new ContractError(code, `Program 'group-medians': ${message}`);
    };
    const { groups, least } = params;
    if (!Number.isSafeInteger(groups) || groups < 1) refuse('group-medians-groups', `groups is how many group codes the cells have, 1 or more, not ${String(groups)}.`);
    if (!Number.isSafeInteger(least) || least < 0) refuse('group-medians-least', `least is a whole number, 0 or more, not ${String(least)}.`);
    const n = lengths.values;
    if (lengths.count !== n || lengths.groupOf !== n) refuse('group-medians-lengths', `values, count and groupOf hold one number a cell: ${formatCountOf(n, 'value')}, ${lengths.count} and ${lengths.groupOf}.`);
    return { n, groups, least, grains: grainsOf(n) };
  },

  buffers: S => ({
    values: { type: 'f64', length: S.n, role: 'input' },
    count: { type: 'u32', length: S.n, role: 'input' },
    groupOf: { type: 'i32', length: S.n, role: 'input' },
    // Each cell's group, if it keeps the cell: read by the census, so state (no unit reads an output) and the output itself.
    keptOf: { type: 'i32', length: S.n, role: 'state' },
    // Each group's kept cells, ascending, from its start: a counting sort of the kept codes.
    start: { type: 'i32', length: S.groups + 1, role: 'state' },
    member: { type: 'i32', length: S.n, role: 'state' },
    // A group's values above 0 while its median is selected: at most every cell's.
    above: { type: 'f64', length: S.n, role: 'scratch' },
    kept: { type: 'i32', length: S.n, role: 'output', over: 'keptOf' },
    cells: { type: 'i32', length: S.groups, role: 'output' },
    median: { type: 'f64', length: S.groups, role: 'output' },
  }),

  phases: {
    // Each cell's group, if it keeps the cell.
    keep: {
      units: S => S.grains,
      scratch: [],
      sends: (S, b) => b.keptOf,
      writes: (S, a, u, P, into) => into.write('keptOf', grainFirst(S, u), grainEnd(S, u)),
      run(c, u) {
        const { S, v } = c;
        const { count, groupOf, keptOf } = v;
        const to = grainEnd(S, u);
        for (let cell = grainFirst(S, u); cell < to; cell++) {
          const code = groupOf[cell];
          keptOf[cell] = code >= 0 && code < S.groups && count[cell] >= S.least ? code : -1;
        }
      },
    },
    // Each group's kept cells, counted and laid in ascending order from its start. Answers the cells kept and the
    // groups that keep none.
    census: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.start + b.member + b.cells,
      partial: 2,
      writes: (S, a, u, P, into) => {
        into.write('start', 0, S.groups + 1);
        into.write('member', 0, S.n);
        into.write('cells', 0, S.groups);
      },
      run(c) {
        const { S, v } = c;
        const { keptOf, start, member, cells } = v;
        cells.fill(0);
        for (let cell = 0; cell < S.n; cell++) if (keptOf[cell] >= 0) cells[keptOf[cell]]++;
        start[0] = 0;
        for (let g = 0; g < S.groups; g++) start[g + 1] = start[g] + cells[g];
        // Each group's start is its cursor while its cells are laid, then stands at the next group's start: moved back.
        for (let cell = 0; cell < S.n; cell++) if (keptOf[cell] >= 0) member[start[keptOf[cell]]++] = cell;
        for (let g = S.groups; g > 0; g--) start[g] = start[g - 1];
        start[0] = 0;
        let empty = 0;
        for (let g = 0; g < S.groups; g++) if (cells[g] === 0) empty++;
        c.part[0] = start[S.groups];
        c.part[1] = empty;
      },
    },
    // Unit g: the median of group g's kept values above 0.
    medians: {
      units: S => S.groups,
      scratch: ['above'],
      sends: (S, b) => b.median,
      writes: (S, a, u, P, into) => into.write('median', u, u + 1),
      run(c, u) {
        const { values, start, member, above, median } = c.v;
        let count = 0;
        for (let at = start[u]; at < start[u + 1]; at++) {
          const value = values[member[at]];
          if (value > 0 && value < Infinity) above[count++] = value;
        }
        median[u] = medianInPlace(above, count);
      },
    },
  },

  *plan(S) {
    yield ['keep'];
    const [kept, groupsEmpty] = yield ['census'];
    yield ['medians'];
    return { summary: { cells: S.n, kept, groupsEmpty } };
  },

  work: S => [
    { phase: 'keep', count: S.n, calls: 1 },
    { phase: 'census', count: S.n + S.groups, calls: 1 },
    // A group's kept cells gathered and selected among: each kept cell once over all groups, a group's own call each.
    { phase: 'medians', count: S.n + S.groups, calls: 1 },
  ],

  // One worker's nanoseconds for one count of each phase's work, as one of a gang of every worker the pool runs takes
  // it, for a price before this machine has run the program: measured on two V8 threads at Suo's 561,947 cells in 25
  // groups (developer doc 40, doublets); what a call writes is a few numbers a cell, so the transport changes nothing. The first
  // run's own rates take their place.
  rates: {
    shared: { keep: 9, census: 6, medians: 13 },
    handed: { keep: 9, census: 6, medians: 13 },
  },

  examples: [
    {
      name: 'cells of several groups and of none, some under the least, a group of even and one of odd kept cells, totals of 0',
      params: { groups: 4, least: 3 },
      inputs: rng => {
        const n = 300;
        const groupOf = Int32Array.from({ length: n }, (_, cell) => (cell % 13 === 0 ? -1 : rng.below(3)));
        const count = Uint32Array.from({ length: n }, () => rng.below(8));
        const values = Float64Array.from(count, (genes, cell) => (genes === 0 || cell % 17 === 0 ? 0 : 1 + rng.below(4000)));
        return { values, count, groupOf };
      },
    },
    {
      name: 'one group, every cell kept, ties among the values',
      params: { groups: 1, least: 0 },
      inputs: rng => ({
        values: Float64Array.from({ length: 70 }, () => 10 * (1 + rng.below(5))),
        count: Uint32Array.from({ length: 70 }, () => 5),
        groupOf: new Int32Array(70),
      }),
    },
    {
      name: 'no cell',
      params: { groups: 2, least: 3 },
      inputs: () => ({ values: new Float64Array(0), count: new Uint32Array(0), groupOf: new Int32Array(0) }),
    },
  ],
});
