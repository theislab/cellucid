/**
 * @fileoverview The genes that hold a large share of some cell's counts,
 * and each cell's total over the other genes, as scanpy's
 * `pp.normalize_total(exclude_highly_expressed=True)` finds them: a gene is
 * highly expressed when, in at least one cell, its value is more than
 * `maxFraction` of that cell's total over every gene; each cell's total is
 * then summed again over the genes that are not.
 *
 * The matrix is read twice as a stream, by cells or by genes as it is
 * stored (`../pass/`):
 *
 * - **Traversal 0, the genes.** By cells, a unit owns a run of the stream's
 *   genes and finds them in every row of the block (`geneRunReads`); by
 *   genes, a unit walks the genes of its gene unit (`geneUnitReads`). A
 *   gene is marked where one of its finite values is more than `maxFraction`
 *   times its cell's total (`total`, the input: each cell's total over every
 *   gene, `matrix-totals.js`'s). A value compared with a total that is not
 *   a number marks nothing.
 * - **Traversal 1, the totals.** Each cell's sum over the genes not marked,
 *   by `pass/sums.js`' rule (one float64 sum from +0 in ascending gene, a
 *   value that is not finite left out): by cells a grain's unit sums its
 *   rows, by genes a row unit adds the block's genes in order to the cells
 *   it owns. So a matrix stored by rows and the same one stored by genes
 *   give the same bits, however the stream is cut.
 *
 * The totals are placed at scope rows at the end, with the genes marked.
 *
 * Inputs: `scopeRow` (u32, one a pass row, or none: `pass/stream.js`),
 * `total` (f64 at scope rows). Params: `maxFraction` (0 to 1). Outputs:
 * `kept` (f64 at scope rows: each cell's total over the genes not marked),
 * `excluded` (u8, one a stream gene: 1 where it is marked). Summary:
 * `cells`, `genes` (of the stream), `excluded` (the genes marked).
 *
 * @module numerics/programs/highly-expressed
 */

import { formatCountOf } from '../../utils/format-units.js';
import { BY_CELLS, BY_GENES } from '../pass/cuts.js';
import { exampleCounts, firstAtOrAfter, passOrderOf, streamOfMatrix } from '../pass/blocks.js';
import { geneRunEnd, geneRunFirst, grainEnd, grainFirst, grainsOf, rowUnitEnd, rowUnitFirst } from '../pass/grain.js';
import {
  blockOf, geneRunReads, geneUnitEnd, geneUnitFirst, geneUnitReads, geneUnitsOf, grainOf, grainReads, rowUnitReads, scopeRowOf, streamBuffers, streamShape,
} from '../pass/stream.js';
import { defineProgram } from '../program.js';
import { ContractError } from '../../utils/errors.js';

/** Whether `value` is more than the share `limit` of its cell's total allows: never where either is not a number. */
const overLimit = (value, limit) => value - value === 0 && value > limit;

export const HIGHLY_EXPRESSED = defineProgram({
  id: 'highly-expressed',
  wasm: false,
  streams: { X: { traversals: () => 2 } },
  shape: (params, lengths, { X }) => {
    const refuse = (code, message) => {
      throw new ContractError(code, `Program 'highly-expressed': ${message}`);
    };
    const pass = streamShape(X, lengths, refuse);
    if (lengths.total !== X.rows) refuse('highly-expressed-total-length', `total holds ${formatCountOf(lengths.total ?? 0, 'value')}: one a cell (${X.rows}).`);
    if (!(params.maxFraction >= 0 && params.maxFraction <= 1)) refuse('highly-expressed-max-fraction', `maxFraction is a share of a cell's total, from 0 to 1, not ${String(params.maxFraction)}.`);
    return { ...pass, grains: grainsOf(X.rows) };
  },
  buffers: S => ({
    ...streamBuffers(S, 'X'),
    total: { type: 'f64', length: S.n, role: 'input' },
    // By the stream's gene: 1 where it is marked.
    marked: { type: 'u8', length: S.G, role: 'state' },
    // By pass row. By genes, row unit u owns its part; by cells, a grain's unit writes its rows once, which makes it state.
    cellKept: { type: 'f64', length: S.rowUnits * S.rowUnit, role: 'state', ...(S.orientation === BY_GENES ? { owned: { by: S.rowUnits, row: S.rowUnit } } : {}) },
    kept: { type: 'f64', length: S.n, role: 'output' },
    excluded: { type: 'u8', length: S.G, role: 'output' },
  }),
  phases: {
    // By cells: unit u owns a run of the stream's genes and marks those of them over the share in some row of the block.
    markRuns: {
      stream: 'X',
      reads: (S, a, u, P, into) => geneRunReads(S, u, into),
      units: S => S.geneUnits,
      scratch: [],
      sends: (S, b) => b.marked,
      writes: (S, a, u, P, into) => into.write('marked', geneRunFirst(S, u), geneRunEnd(S, u)),
      run(c, u, a) {
        const { S, v } = c;
        const { head, ptr, minor, val, scopeRow, total, marked } = v;
        const low = geneRunFirst(S, u);
        const high = geneRunEnd(S, u);
        const fraction = c.params.maxFraction;
        for (let r = 0; r < head[1] - head[0]; r++) {
          const limit = fraction * total[scopeRowOf(S, scopeRow, head[0] + r)];
          const end = ptr[r + 1];
          for (let e = firstAtOrAfter(minor, ptr[r], end, low); e < end && minor[e] < high; e++) {
            if (overLimit(val[e], limit)) marked[minor[e]] = 1;
          }
        }
      },
    },
    // By genes: unit u walks the genes of its gene unit, each one's entries in ascending pass row.
    markGenes: {
      stream: 'X',
      reads: (S, a, u, P, into) => geneUnitReads(S, a, u, P.X, into),
      units: S => S.blockUnits,
      scratch: [],
      sends: (S, b) => Math.min(b.marked, S.blockMajors),
      weight: (S, a, u, P) => {
        const j = blockOf(S, a[0]);
        return u < geneUnitsOf(P.X, j) ? geneUnitEnd(P.X, j, u) - geneUnitFirst(P.X, j, u) : 0;
      },
      writes: (S, a, u, P, into) => {
        const j = blockOf(S, a[0]);
        if (u < geneUnitsOf(P.X, j)) into.write('marked', geneUnitFirst(P.X, j, u), geneUnitEnd(P.X, j, u));
      },
      run(c, u, a) {
        const { S, v } = c;
        const { head, ptr, minor, val, scopeRow, total, marked } = v;
        const plan = c.streams.X;
        const j = blockOf(S, a[0]);
        if (u >= geneUnitsOf(plan, j)) return;
        const fraction = c.params.maxFraction;
        const high = geneUnitEnd(plan, j, u);
        for (let gene = geneUnitFirst(plan, j, u); gene < high; gene++) {
          for (let e = ptr[gene - head[0]]; e < ptr[gene - head[0] + 1]; e++) {
            if (overLimit(val[e], fraction * total[scopeRowOf(S, scopeRow, minor[e])])) {
              marked[gene] = 1;
              break;
            }
          }
        }
      },
    },
    // By cells: unit u sums the rows of the block's u-th grain over the genes not marked.
    keptRows: {
      stream: 'X',
      reads: (S, a, u, P, into) => grainReads(S, a, u, P.X, into),
      units: S => S.blockUnits,
      scratch: [],
      sends: S => Float64Array.BYTES_PER_ELEMENT * Math.min(S.n, S.blockMajors),
      writes: (S, a, u, P, into) => {
        const grain = grainOf(P.X, blockOf(S, a[0]), u);
        if (grain >= 0) into.write('cellKept', grainFirst(S, grain), grainEnd(S, grain));
      },
      run(c, u, a) {
        const { S, v } = c;
        const grain = grainOf(c.streams.X, blockOf(S, a[0]), u);
        if (grain < 0) return;
        const { head, ptr, minor, val, marked, cellKept } = v;
        const first = head[0];
        const high = grainEnd(S, grain);
        for (let row = grainFirst(S, grain); row < high; row++) {
          let sum = 0;
          for (let e = ptr[row - first]; e < ptr[row - first + 1]; e++) {
            const value = val[e];
            if (value - value === 0 && marked[minor[e]] === 0) sum += value;
          }
          cellKept[row] = sum;
        }
      },
    },
    // By genes: row unit u walks the block's genes in order and adds each unmarked one's entries in its rows.
    keptCells: {
      stream: 'X',
      reads: (S, a, u, P, into) => rowUnitReads(S, u, into),
      owns: ['cellKept'],
      units: S => S.rowUnits,
      scratch: [],
      sends: () => 0,
      writes: (S, a, u, P, into) => into.write('cellKept', rowUnitFirst(S, u), rowUnitEnd(S, u)),
      run(c, u) {
        const { head, ptr, minor, val, marked, cellKept } = c.v;
        const from = rowUnitFirst(c.S, u);
        const to = rowUnitEnd(c.S, u);
        const held = c.from.cellKept;
        for (let gene = 0; gene < head[1] - head[0]; gene++) {
          if (marked[head[0] + gene] === 1) continue;
          const low = firstAtOrAfter(minor, ptr[gene], ptr[gene + 1], from);
          const high = firstAtOrAfter(minor, low, ptr[gene + 1], to);
          for (let e = low; e < high; e++) {
            const value = val[e];
            if (value - value === 0 && value !== 0) cellKept[minor[e] - held] += value;
          }
        }
      },
    },
    // Pass rows to scope rows, the genes marked handed out; answers how many are.
    place: {
      units: () => 1,
      scratch: [],
      sends: () => 0,
      partial: 1,
      writes: 'scattered',
      run(c) {
        const { S, v } = c;
        const { scopeRow, cellKept, marked, kept, excluded } = v;
        for (let row = 0; row < S.n; row++) kept[scopeRowOf(S, scopeRow, row)] = cellKept[row];
        let count = 0;
        for (let gene = 0; gene < S.G; gene++) {
          excluded[gene] = marked[gene];
          count += marked[gene];
        }
        c.part[0] = count;
      },
    },
  },
  *plan(S) {
    const [mark, sum] = S.orientation === BY_CELLS ? ['markRuns', 'keptRows'] : ['markGenes', 'keptCells'];
    for (let j = 0; j < S.blocks; j++) yield [mark, j];
    for (let j = 0; j < S.blocks; j++) yield [sum, S.blocks + j];
    // By genes the sums are each row unit's own: the first worker, which places them, takes every part.
    if (S.orientation === BY_GENES) yield ['gather', 'cellKept'];
    const [excluded] = yield ['place'];
    return { summary: { cells: S.n, genes: S.G, excluded } };
  },
  work: S => [
    { phase: S.orientation === BY_GENES ? 'markGenes' : 'markRuns', count: S.entries, calls: S.blocks },
    { phase: S.orientation === BY_GENES ? 'keptCells' : 'keptRows', count: S.entries, calls: S.blocks },
    { phase: 'place', count: S.n + S.G, calls: 1 },
    // By cells the sums are state, which no gather moves.
    ...(S.orientation === BY_GENES ? [{ exchange: 'gather', buffer: 'cellKept', count: 1 }] : []),
  ],
  // One worker's nanoseconds for one count of each phase's work, for a price before this machine has run the program:
  // each phase walks an entry as `matrix-totals`' phases of the same walk do (a run of genes over every row, a gene
  // unit, a grain's rows, a row unit's cells), with a comparison or a skip beside its sum, so it is stated at their
  // rates; `place` writes a cell and a gene as theirs does (developer doc 40, the Prepare methods). The first run's own rates take their place.
  rates: {
    shared: { markRuns: 13, markGenes: 4.5, keptRows: 13, keptCells: 20, place: 24 },
    handed: { markRuns: 21, markGenes: 11, keptRows: 30, keptCells: 33, place: 21 },
  },
  examples: [
    {
      name: 'every cell and every gene, a share that marks some genes',
      params: { maxFraction: 0.2 },
      inputs: rng => {
        const matrix = exampleCounts(rng, { rows: 130, genes: 37, density: 0.12 });
        return { X: streamOfMatrix(matrix, { slotEntries: 160, unitEntries: 24 }), scopeRow: new Uint32Array(0), total: totalsAt(matrix, null) };
      },
    },
    {
      name: 'a shuffled scope of some cells, some genes, an empty cell, an empty gene and a gene larger than a slot',
      params: { maxFraction: 0.15 },
      inputs: rng => {
        const matrix = exampleCounts(rng, { rows: 150, genes: 12, density: 0.5, dropRows: [7, 149], dropGenes: [4] });
        const scope = Int32Array.from({ length: 150 }, (_, row) => row).filter(row => row % 5 !== 2);
        for (let i = scope.length - 1; i > 0; i--) {
          const k = rng.below(i + 1);
          [scope[i], scope[k]] = [scope[k], scope[i]];
        }
        const genes = [0, 1, 2, 4, 5, 6, 7, 9, 10, 11];
        return {
          X: streamOfMatrix(matrix, { scope, genes, slotEntries: 40, unitEntries: 10 }),
          scopeRow: passOrderOf(scope).scopeRow,
          total: totalsAt(matrix, scope),
        };
      },
    },
    {
      name: 'values that are not counts, a cell of no total, fewer cells than a grain',
      params: { maxFraction: 0.3 },
      inputs: rng => {
        const matrix = exampleCounts(rng, { rows: 20, genes: 9, density: 0.6, values: { 2: -3, 5: 0.5, 8: NaN, 11: Infinity, 13: 2.25 } });
        const total = totalsAt(matrix, null);
        total[4] = Number.NaN;
        return { X: streamOfMatrix(matrix, { slotEntries: 12 }), scopeRow: new Uint32Array(0), total };
      },
    },
    {
      name: 'a share of 0 marks every gene with a value, a share of 1 none',
      params: { maxFraction: 0 },
      inputs: rng => {
        const matrix = exampleCounts(rng, { rows: 40, genes: 10, density: 0.3, dropGenes: [6] });
        return { X: streamOfMatrix(matrix, { slotEntries: 30 }), scopeRow: new Uint32Array(0), total: totalsAt(matrix, null) };
      },
    },
    {
      name: 'no cell',
      params: { maxFraction: 0.05 },
      inputs: rng => ({
        X: streamOfMatrix(exampleCounts(rng, { rows: 0, genes: 5, density: 0.5 })),
        scopeRow: new Uint32Array(0),
        total: new Float64Array(0),
      }),
    },
  ],
});

/**
 * An example's totals at scope rows: each cell's sum over every gene of the
 * matrix (of every stored gene, as an earlier step summed them), the values
 * that are not finite left out.
 *
 * @param {{byRows: {indptr: ArrayLike<number>, values: ArrayLike<number>}, rows: number}} matrix
 * @param {Int32Array|null} scope - The scope's rows of the matrix, in scope order; null for every row
 */
function totalsAt(matrix, scope) {
  const { indptr, values } = matrix.byRows;
  const rows = scope ?? Int32Array.from({ length: matrix.rows }, (_, row) => row);
  return Float64Array.from(rows, row => {
    let sum = 0;
    for (let e = indptr[row]; e < indptr[row + 1]; e++) if (values[e] - values[e] === 0) sum += values[e];
    return sum;
  });
}
