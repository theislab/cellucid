/**
 * @fileoverview A layer's selected genes kept in memory as the rows of the
 * cells, each cell scaled to one total: what a program reads that walks the
 * cells in an order of its own (RNA velocity's, whose moments are means over
 * a cell's neighbors), where a stream comes in the matrix's order alone.
 *
 * Every cell's values are divided by its total and multiplied by the median
 * of the cells' totals (numpy's, over every cell; scVelo's
 * `normalize_per_cell`), as float32; a cell of total 0 holds nothing. The
 * entries lie in the matrix's own order of cells, ascending gene, and a
 * cell's place in the order the reader walks (`inv`, `graph-order.js`) says
 * where its own begin and how many they are: only the first entry of a row
 * is looked for in memory, so nothing is gained by moving them.
 *
 * Read by cells, one traversal: a block's rows are counted and laid after
 * the block before. Read by genes, two: the cells' entries are counted
 * first, then each gene's are laid after its cell's genes before it.
 * Entries are laid on one worker, which holds the outputs.
 *
 * Inputs: the stream `X` at the selected genes, `total` (f64, one a cell at
 * scope rows, over every gene of the layer), `inv` (i32: each cell's place).
 * Outputs: by place, `from` (f64: its first entry) and `count` (i32); by
 * entry, `gene` (the stream's, in the narrower type that holds them all:
 * `geneTypeOf`) and `value` (f32). Summary: `entries`,
 * the kinds of the values read (`counts`, `nonFinite`, `negative`,
 * `nonInteger`), and `target` (the median total).
 *
 * @module numerics/programs/layer-rows
 */

import { formatCountOf } from '../../utils/format-units.js';
import { ContractError } from '../../utils/errors.js';
import { medianInPlace } from '../order-stats.js';
import { exampleCounts, firstAtOrAfter, passOrderOf, streamOfMatrix } from '../pass/blocks.js';
import { BY_CELLS } from '../pass/cuts.js';
import { grainEnd, grainFirst, rowUnitEnd, rowUnitFirst } from '../pass/grain.js';
import { ENTRY_COUNTERS, addEntryKinds } from '../pass/kinds.js';
import { blockEndRow, blockFirstRow, blockOf, grainOf, grainReads, rowUnitReads, scopeRowOf, streamBuffers, streamShape } from '../pass/stream.js';
import { defineProgram } from '../program.js';
import { exampleOrder } from './graph-input.js';

/** @returns {never} */
function refuse(code, words) {
  throw new ContractError(code, `Program 'layer-rows': ${words}`);
}

/** The type a kept entry's gene is in, of the `genes` a layer is kept at: two bytes where they say every one, which is a quarter of all that is kept. */
export const geneTypeOf = genes => (genes <= 2 ** 16 ? 'u16' : 'i32');

export const LAYER_ROWS = defineProgram({
  id: 'layer-rows',
  wasm: false,
  streams: { X: { traversals: S => (S.orientation === BY_CELLS ? 1 : 2) } },

  shape(params, lengths, { X }) {
    const pass = streamShape(X, lengths, refuse);
    if (lengths.total !== X.rows) refuse('layer-rows-total-length', `total holds ${formatCountOf(lengths.total ?? 0, 'value')}: one a cell (${X.rows}).`);
    if (lengths.inv !== X.rows) refuse('layer-rows-inv-length', `inv holds ${formatCountOf(lengths.inv ?? 0, 'place')}: one a cell (${X.rows}).`);
    return pass;
  },

  buffers: S => ({
    ...streamBuffers(S, 'X'),
    total: { type: 'f64', length: S.n, role: 'input' },
    inv: { type: 'i32', length: S.n, role: 'input' },
    // By pass row: its entries, where they begin, and (by genes) how many the blocks before this one laid.
    held: { type: 'i32', length: S.n, role: 'state' },
    first: { type: 'f64', length: S.n, role: 'state' },
    laid: { type: 'i32', length: S.orientation === BY_CELLS ? 0 : S.n, role: 'state' },
    picked: { type: 'f64', length: S.n, role: 'scratch' },
    next: { type: 'f64', length: S.orientation === BY_CELLS ? 0 : S.n, role: 'scratch' },
    from: { type: 'f64', length: S.n, role: 'output' },
    count: { type: 'i32', length: S.n, role: 'output' },
    gene: { type: geneTypeOf(S.G), length: S.entriesMost, role: 'output', expected: S.entries },
    value: { type: 'f32', length: S.entriesMost, role: 'output', expected: S.entries },
  }),

  phases: {
    // The median of the cells' totals.
    middle: {
      units: () => 1,
      scratch: ['picked'],
      sends: () => 0,
      writes: () => {},
      partial: 1,
      run(c) {
        const { total, picked } = c.v;
        picked.set(total);
        c.part[0] = c.S.n === 0 ? 0 : medianInPlace(picked, c.S.n);
      },
    },
    // By cells: the entries of each row of the block's u-th grain, and their kinds.
    rows: {
      stream: 'X',
      reads: (S, a, u, P, into) => grainReads(S, a, u, P.X, into),
      units: S => S.blockUnits,
      scratch: [],
      sends: S => Int32Array.BYTES_PER_ELEMENT * Math.min(S.n, S.blockMajors),
      partial: ENTRY_COUNTERS.length,
      writes: (S, a, u, P, into) => {
        const grain = grainOf(P.X, blockOf(S, a[0]), u);
        if (grain >= 0) into.write('held', grainFirst(S, grain), grainEnd(S, grain));
      },
      run(c, u, a) {
        const grain = grainOf(c.streams.X, blockOf(c.S, a[0]), u);
        if (grain < 0) return;
        const { head, ptr, val, held } = c.v;
        const high = grainEnd(c.S, grain);
        const low = grainFirst(c.S, grain);
        for (let row = low; row < high; row++) held[row] = ptr[row - head[0] + 1] - ptr[row - head[0]];
        addEntryKinds(c.part, 0, val, ptr[low - head[0]], ptr[high - head[0]], c.S.fractional);
      },
    },
    // By genes: the entries the block holds of each row of the unit, added to `held` (a[1] 0, with their kinds) or, once
    // the block is laid, to `laid` (a[1] 1).
    cells: {
      stream: 'X',
      reads: (S, a, u, P, into) => rowUnitReads(S, u, into),
      units: S => S.rowUnits,
      scratch: [],
      sends: (S, b) => b.held,
      partial: ENTRY_COUNTERS.length,
      writes: (S, a, u, P, into) => into.write(a[1] === 0 ? 'held' : 'laid', rowUnitFirst(S, u), rowUnitEnd(S, u)),
      run(c, u, a) {
        const { head, ptr, minor, val } = c.v;
        const into = a[1] === 0 ? c.v.held : c.v.laid;
        const from = rowUnitFirst(c.S, u);
        const to = rowUnitEnd(c.S, u);
        for (let gene = 0; gene < head[1] - head[0]; gene++) {
          const low = firstAtOrAfter(minor, ptr[gene], ptr[gene + 1], from);
          const high = firstAtOrAfter(minor, low, ptr[gene + 1], to);
          for (let e = low; e < high; e++) into[minor[e]]++;
          if (a[1] === 0) addEntryKinds(c.part, 0, val, low, high, c.S.fractional);
        }
      },
    },
    // Where each pass row's entries begin: after every row's before it.
    starts: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.first,
      writes: (S, a, u, P, into) => into.write('first', 0, S.n),
      run(c) {
        const { held, first } = c.v;
        let at = 0;
        for (let row = 0; row < c.S.n; row++) {
          first[row] = at;
          at += held[row];
        }
      },
    },
    // By cells: the block's entries laid from entry a[1] on, each scaled to the total a[2].
    layRows: {
      stream: 'X',
      reads: (S, a, u, P, into) => {
        if (S.orientation === BY_CELLS) into.majors(blockFirstRow(P.X, blockOf(S, a[0])), blockEndRow(S, P.X, blockOf(S, a[0])));
      },
      units: () => 1,
      scratch: [],
      sends: () => 0,
      writes: 'scattered',
      run(c, u, a) {
        const { head, ptr, minor, val, scopeRow, total, gene, value } = c.v;
        for (let row = head[0]; row < head[1]; row++) {
          const of = total[scopeRowOf(c.S, scopeRow, row)];
          const factor = of > 0 ? a[2] / of : 1;
          for (let e = ptr[row - head[0]]; e < ptr[row - head[0] + 1]; e++) {
            gene[a[1] + e] = minor[e];
            value[a[1] + e] = val[e] * factor;
          }
        }
      },
    },
    // By genes: each gene's entries laid after its cell's genes before it.
    layGenes: {
      stream: 'X',
      reads: (S, a, u, P, into) => {
        if (S.orientation !== BY_CELLS) into.majors(P.X.cuts[blockOf(S, a[0])], P.X.cuts[blockOf(S, a[0]) + 1]);
      },
      units: () => 1,
      scratch: ['next'],
      sends: () => 0,
      writes: 'scattered',
      run(c, u, a) {
        const { head, ptr, minor, val, scopeRow, total, gene, value, first, laid, next } = c.v;
        for (let row = 0; row < c.S.n; row++) next[row] = first[row] + laid[row];
        for (let k = head[0]; k < head[1]; k++) {
          for (let e = ptr[k - head[0]]; e < ptr[k - head[0] + 1]; e++) {
            const row = minor[e];
            const of = total[scopeRowOf(c.S, scopeRow, row)];
            const at = next[row]++;
            gene[at] = k;
            value[at] = val[e] * (of > 0 ? a[1] / of : 1);
          }
        }
      },
    },
    // Each cell's entries, at its place.
    places: {
      units: () => 1,
      scratch: [],
      sends: () => 0,
      writes: 'scattered',
      run(c) {
        const { scopeRow, inv, held, first, from, count } = c.v;
        for (let row = 0; row < c.S.n; row++) {
          const place = inv[scopeRowOf(c.S, scopeRow, row)];
          from[place] = first[row];
          count[place] = held[row];
        }
      },
    },
  },

  *plan(S) {
    const [target] = yield ['middle'];
    const counted = ENTRY_COUNTERS.map(() => 0);
    let entries = 0;
    if (S.orientation === BY_CELLS) {
      for (let j = 0; j < S.blocks; j++) {
        const kinds = yield ['rows', j];
        for (let i = 0; i < counted.length; i++) counted[i] += kinds[i];
        yield ['layRows', j, entries, target];
        entries = counted.reduce((sum, some) => sum + some, 0);
      }
      yield ['starts'];
    } else {
      for (let j = 0; j < S.blocks; j++) {
        const kinds = yield ['cells', j, 0];
        for (let i = 0; i < counted.length; i++) counted[i] += kinds[i];
      }
      entries = counted.reduce((sum, some) => sum + some, 0);
      yield ['starts'];
      for (let j = 0; j < S.blocks; j++) {
        yield ['layGenes', S.blocks + j, target];
        yield ['cells', S.blocks + j, 1];
      }
    }
    yield ['places'];
    const [counts, nonFinite, negative, nonInteger] = counted;
    return { summary: { entries, counts, nonFinite, negative, nonInteger, target }, lengths: { gene: entries, value: entries } };
  },

  work: S => [
    { phase: 'middle', count: S.n, calls: 1 },
    ...(S.orientation === BY_CELLS
      ? [{ phase: 'rows', count: S.entries, calls: S.blocks }, { phase: 'layRows', count: S.entries, calls: S.blocks }]
      : [{ phase: 'cells', count: 2 * S.entries, calls: 2 * S.blocks }, { phase: 'layGenes', count: S.entries + S.n * S.blocks, calls: S.blocks }]),
    { phase: 'starts', count: S.n, calls: 1 },
    { phase: 'places', count: S.n, calls: 1 },
  ],

  rates: {
    shared: { middle: 35, rows: 9, layRows: 17, cells: 4, layGenes: 12, starts: 6, places: 9 },
    handed: { middle: 35, rows: 9, layRows: 17, cells: 4, layGenes: 12, starts: 6, places: 9 },
  },

  examples: [
    {
      name: 'counts, a cell of no count and a gene of none, the cells walked in another order',
      params: {},
      inputs: rng => exampleLayer(rng, { rows: 300, genes: 40, density: 0.3, dropRows: [7], dropGenes: [3] }),
    },
    {
      name: 'a share of the cells in an order of its own',
      params: {},
      inputs: rng => exampleLayer(rng, { rows: 200, genes: 30, density: 0.4 }, Array.from({ length: 90 }, (_, k) => (k * 37) % 200)),
    },
    {
      name: 'fewer cells than a grain, values that are no counts',
      params: {},
      inputs: rng => exampleLayer(rng, { rows: 9, genes: 5, density: 0.6, real: true }),
    },
  ],
});

/** An example's layer: counts read as a stream, each cell's total over every gene, and an order of the cells. */
function exampleLayer(rng, matrixOf, scope) {
  const matrix = exampleCounts(rng, matrixOf);
  const cells = scope ?? Array.from({ length: matrixOf.rows }, (_, row) => row);
  const { indptr, values } = matrix.byRows;
  const total = Float64Array.from(cells, row => values.subarray(indptr[row], indptr[row + 1]).reduce((sum, value) => sum + value, 0));
  return { X: streamOfMatrix(matrix, { scope: cells }), scopeRow: scope === undefined ? new Uint32Array(0) : passOrderOf(cells).scopeRow, total, inv: exampleOrder(rng, cells.length).inv };
}
