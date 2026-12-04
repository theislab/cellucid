/**
 * @fileoverview The totals of a matrix, read once as a stream: each cell's
 * sum over the genes the stream holds and how many of them hold a value,
 * and, when asked, each of some genes' sum over the cells. The reference
 * program of a matrix pass: the smallest program that reads the matrix,
 * both ways.
 *
 * The matrix arrives in blocks (`numerics/pass/blocks.js`, the one block
 * form, declared and walked through `pass/stream.js`), by cells or by genes
 * as it is stored:
 *
 * - **By cells**, a call's unit is a grain of the block: it sums each of its
 *   rows (`pass/sums.js` `sumOfRow`). A gene's sum is made by the units of
 *   `gsum`, each owning a run of genes and finding them in every row of the
 *   block.
 * - **By genes**, a call's unit is a row unit owning its cells' totals: it
 *   walks the block's genes in order and adds each gene's entries in its
 *   rows (`addGeneToCells`). A gene's sum is made by the unit of `genes`
 *   that holds the gene.
 *
 * Either way a cell's total is one float64 sum in ascending gene and a
 * gene's one sum in ascending pass row, so a matrix stored by rows and the
 * same one stored by genes give the same bits, however the stream is cut.
 * A value that is not finite adds nothing; the calls that first walk the
 * entries count their kinds (`pass/kinds.js`), which the summary says.
 * The totals are placed at scope rows at the end; the summary's `total` is
 * their sum, a grain at a time, folded in grain order.
 *
 * Inputs: `scopeRow` (u32, one a pass row: where it is in the scope; an
 * empty array when pass rows are the scope's order), `genes` (i32: the
 * positions in the stream's genes whose sums are wanted, ascending and
 * distinct; an empty array for none). Outputs: `total` (f64) and `nonzero`
 * (u32) at scope rows, `geneTotal` (f64, one a gene of `genes`).
 *
 * @module numerics/programs/matrix-totals
 */

import { formatCountOf } from '../../utils/format-units.js';
import { BY_CELLS, BY_GENES } from '../pass/cuts.js';
import { exampleCounts, firstAtOrAfter, passOrderOf, streamOfMatrix } from '../pass/blocks.js';
import { addEntryKinds, ENTRY_COUNTERS } from '../pass/kinds.js';
import { geneRunEnd, geneRunFirst, grainEnd, grainFirst, grainsOf, rowUnitEnd, rowUnitFirst } from '../pass/grain.js';
import {
  blockOf, geneRunReads, geneUnitEnd, geneUnitFirst, geneUnitReads, geneUnitsOf, grainOf, grainReads, rowUnitReads, scopeRowOf, streamBuffers, streamShape,
} from '../pass/stream.js';
import { addGeneToCells, nonzeroOfRow, sumOfRow } from '../pass/sums.js';
import { defineProgram } from '../program.js';

/** Tell `into` that a unit writes the totals and the counts of genes with a value of the pass rows `[from, to)`. */
function writeCells(into, from, to) {
  into.write('cellTotal', from, to);
  into.write('cellNonzero', from, to);
}

export const MATRIX_TOTALS = defineProgram({
  id: 'matrix-totals',
  wasm: false,
  streams: { X: { traversals: () => 1 } },
  shape: (params, lengths, { X }) => {
    const refuse = message => {
      throw new TypeError(`Program 'matrix-totals': ${message}`);
    };
    const pass = streamShape(X, lengths, refuse);
    if (lengths.genes > X.genes) refuse(`genes asks for the sums of ${formatCountOf(lengths.genes, 'gene')}, of a stream of ${X.genes}.`);
    return { ...pass, K: lengths.genes };
  },
  buffers: S => ({
    ...streamBuffers(S, 'X'),
    genes: { type: 'i32', length: S.K, role: 'input' },
    // By pass row. By genes, row unit u owns its part; by cells, a grain's unit writes its rows once.
    cellTotal: { type: 'f64', length: S.rowUnits * S.rowUnit, role: 'state', owned: { by: S.rowUnits, row: S.rowUnit } },
    cellNonzero: { type: 'u32', length: S.rowUnits * S.rowUnit, role: 'state', owned: { by: S.rowUnits, row: S.rowUnit } },
    // By the stream's gene: 1 where its sum is wanted, and the sum.
    wanted: { type: 'u8', length: S.K > 0 ? S.G : 0, role: 'state' },
    geneSum: { type: 'f64', length: S.K > 0 ? S.G : 0, role: 'state' },
    total: { type: 'f64', length: S.n, role: 'output' },
    nonzero: { type: 'u32', length: S.n, role: 'output' },
    geneTotal: { type: 'f64', length: S.K, role: 'output' },
  }),
  phases: {
    want: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.wanted,
      writes: (S, a, u, P, into) => into.write('wanted', 0, S.G),
      run(c) {
        const { genes, wanted } = c.v;
        for (let k = 0; k < genes.length; k++) wanted[genes[k]] = 1;
      },
    },
    // By cells: unit u sums the rows of the block's u-th grain.
    rows: {
      stream: 'X',
      reads: (S, a, u, P, into) => grainReads(S, a, u, P.X, into),
      units: S => S.blockUnits,
      scratch: [],
      sends: S => (Float64Array.BYTES_PER_ELEMENT + Uint32Array.BYTES_PER_ELEMENT) * Math.min(S.n, S.blockMajors),
      partial: ENTRY_COUNTERS.length,
      writes: (S, a, u, P, into) => {
        const grain = grainOf(P.X, blockOf(S, a[0]), u);
        if (grain >= 0) writeCells(into, grainFirst(S, grain), grainEnd(S, grain));
      },
      run(c, u, a) {
        const { S, v } = c;
        const grain = grainOf(c.streams.X, blockOf(S, a[0]), u);
        if (grain < 0) return;
        const { head, ptr, val, cellTotal, cellNonzero } = v;
        const first = head[0];
        const high = grainEnd(S, grain);
        for (let row = grainFirst(S, grain); row < high; row++) {
          const from = ptr[row - first];
          const to = ptr[row - first + 1];
          cellTotal[row] = sumOfRow(val, from, to);
          cellNonzero[row] = nonzeroOfRow(val, from, to);
          addEntryKinds(c.part, 0, val, from, to);
        }
      },
    },
    // By cells: unit u owns a run of the stream's genes and adds their entries in every row of the block, in order.
    gsum: {
      stream: 'X',
      reads: (S, a, u, P, into) => geneRunReads(S, u, into),
      units: S => S.geneUnits,
      scratch: [],
      sends: (S, b) => b.geneSum,
      writes: (S, a, u, P, into) => into.write('geneSum', geneRunFirst(S, u), geneRunEnd(S, u)),
      run(c, u) {
        const { head, ptr, minor, val, wanted, geneSum } = c.v;
        const low = geneRunFirst(c.S, u);
        const high = geneRunEnd(c.S, u);
        for (let row = 0; row < head[1] - head[0]; row++) {
          const end = ptr[row + 1];
          for (let e = firstAtOrAfter(minor, ptr[row], end, low); e < end && minor[e] < high; e++) {
            const value = val[e];
            if (wanted[minor[e]] === 1 && value - value === 0) geneSum[minor[e]] += value;
          }
        }
      },
    },
    // By genes: row unit u walks the block's genes in order and adds each one's entries in its rows.
    cells: {
      stream: 'X',
      reads: (S, a, u, P, into) => rowUnitReads(S, u, into),
      owns: ['cellTotal', 'cellNonzero'],
      units: S => S.rowUnits,
      scratch: [],
      sends: () => 0,
      partial: ENTRY_COUNTERS.length,
      writes: (S, a, u, P, into) => writeCells(into, rowUnitFirst(S, u), rowUnitEnd(S, u)),
      run(c, u) {
        const { head, ptr, minor, val, cellTotal, cellNonzero } = c.v;
        const from = rowUnitFirst(c.S, u);
        const to = rowUnitEnd(c.S, u);
        for (let gene = 0; gene < head[1] - head[0]; gene++) {
          const low = firstAtOrAfter(minor, ptr[gene], ptr[gene + 1], from);
          const high = firstAtOrAfter(minor, low, ptr[gene + 1], to);
          addGeneToCells(cellTotal, cellNonzero, minor, val, low, high);
          addEntryKinds(c.part, 0, val, low, high);
        }
      },
    },
    // By genes: unit u walks the genes of its gene unit, each one's entries in ascending pass row.
    genes: {
      stream: 'X',
      reads: (S, a, u, P, into) => geneUnitReads(S, a, u, P.X, into),
      units: S => S.blockUnits,
      scratch: [],
      sends: (S, b) => Math.min(b.geneSum, Float64Array.BYTES_PER_ELEMENT * S.blockMajors),
      weight: (S, a, u, P) => {
        const j = blockOf(S, a[0]);
        return u < geneUnitsOf(P.X, j) ? geneUnitEnd(P.X, j, u) - geneUnitFirst(P.X, j, u) : 0;
      },
      writes: (S, a, u, P, into) => {
        const j = blockOf(S, a[0]);
        if (u < geneUnitsOf(P.X, j)) into.write('geneSum', geneUnitFirst(P.X, j, u), geneUnitEnd(P.X, j, u));
      },
      run(c, u, a) {
        const { head, ptr, val, wanted, geneSum } = c.v;
        const plan = c.streams.X;
        const j = blockOf(c.S, a[0]);
        if (u >= geneUnitsOf(plan, j)) return;
        const high = geneUnitEnd(plan, j, u);
        for (let gene = geneUnitFirst(plan, j, u); gene < high; gene++) {
          if (wanted[gene] !== 1) continue;
          let sum = 0;
          for (let e = ptr[gene - head[0]]; e < ptr[gene - head[0] + 1]; e++) {
            const value = val[e];
            if (value - value === 0) sum += value;
          }
          geneSum[gene] = sum;
        }
      },
    },
    // Pass rows to scope rows; the totals' sum a grain at a time, the grains folded in order.
    place: {
      units: () => 1,
      scratch: [],
      sends: () => 0,
      partial: 1,
      writes: 'scattered',
      run(c) {
        const { S, v } = c;
        const { scopeRow, cellTotal, cellNonzero, genes, geneSum, total, nonzero, geneTotal } = v;
        let sum = 0;
        for (let g = 0; g < grainsOf(S.n); g++) {
          let grain = 0;
          const to = grainEnd(S, g);
          for (let row = grainFirst(S, g); row < to; row++) {
            const at = scopeRowOf(S, scopeRow, row);
            total[at] = cellTotal[row];
            nonzero[at] = cellNonzero[row];
            grain += cellTotal[row];
          }
          sum += grain;
        }
        for (let k = 0; k < genes.length; k++) geneTotal[k] = geneSum[genes[k]];
        c.part[0] = sum;
      },
    },
  },
  *plan(S) {
    const [read, perGene] = S.orientation === BY_CELLS ? ['rows', 'gsum'] : ['cells', 'genes'];
    if (S.K > 0) yield ['want'];
    // A plan keeps its numbers in plain numbers: a buffer it made would wait for its worker's collector.
    const counted = ENTRY_COUNTERS.map(() => 0);
    for (let j = 0; j < S.blocks; j++) {
      const kinds = yield [read, j];
      for (let i = 0; i < counted.length; i++) counted[i] += kinds[i];
      if (S.K > 0) yield [perGene, j];
    }
    yield ['gather', 'cellTotal'];
    yield ['gather', 'cellNonzero'];
    const [total] = yield ['place'];
    const [counts, nonFinite, negative, nonInteger] = counted;
    return { summary: { cells: S.n, entries: counts + nonFinite + negative + nonInteger, nonFinite, negative, nonInteger, total } };
  },
  work: S => [
    { phase: S.orientation === BY_GENES ? 'cells' : 'rows', count: S.entries, calls: S.blocks },
    // The genes whose sums are asked for: marked, then summed beside the cells' totals.
    { phase: 'want', count: S.K, calls: S.K > 0 ? 1 : 0 },
    { phase: S.orientation === BY_GENES ? 'genes' : 'gsum', count: S.K > 0 ? S.entries : 0, calls: S.K > 0 ? S.blocks : 0 },
    { phase: 'place', count: S.n + S.K, calls: 1 },

    { exchange: 'gather', buffer: 'cellTotal', count: 1 },
    { exchange: 'gather', buffer: 'cellNonzero', count: 1 },
  ],
  // One worker's nanoseconds for one count of each phase's work, as one of a gang of every worker the pool runs takes
  // it (the gang's time a count, times its workers), for a price before this machine has run the program: the
  // geometric mean of what Suo and the PBMC, the datasets of workflow 1 at either end of its sizes, measured in
  // Chromium, so the first price of either is off by the same factor at most; a phase only one of them reaches, its
  // own (developer doc 40). The first run's own rates take their place.
  // `gsum` and `genes` add an entry into its gene as QC metrics' phases of those names do, at their rates; `want`
  // is one worker's, measured in Chromium on the PBMC's Pearson residuals.
  rates: {
    shared: { rows: 13, cells: 20, want: 86, gsum: 13, genes: 4.5, place: 24 },
    handed: { rows: 30, cells: 33, want: 125, gsum: 21, genes: 11, place: 21 },
  },
  examples: [
    {
      name: 'every cell and every gene, two genes summed',
      params: {},
      inputs: rng => ({
        X: streamOfMatrix(exampleCounts(rng, { rows: 130, genes: 37, density: 0.12 }), { slotEntries: 160, unitEntries: 24 }),
        scopeRow: new Uint32Array(0),
        genes: Int32Array.of(3, 30),
      }),
    },
    {
      name: 'a shuffled scope of some cells, some genes, an empty cell, an empty gene and a gene larger than a slot',
      params: {},
      inputs: rng => {
        const matrix = exampleCounts(rng, { rows: 150, genes: 12, density: 0.5, dropRows: [7, 149], dropGenes: [4] });
        const scope = Int32Array.from({ length: 150 }, (_, row) => row).filter(row => row % 5 !== 2);
        for (let i = scope.length - 1; i > 0; i--) {
          const k = rng.below(i + 1);
          [scope[i], scope[k]] = [scope[k], scope[i]];
        }
        return {
          X: streamOfMatrix(matrix, { scope, genes: [0, 1, 2, 4, 5, 6, 7, 9, 10, 11], slotEntries: 40, unitEntries: 10 }),
          scopeRow: passOrderOf(scope).scopeRow,
          genes: Int32Array.of(0, 3, 4, 9),
        };
      },
    },
    {
      name: 'values that are not counts, fewer cells than a grain, no gene summed',
      params: {},
      inputs: rng => ({
        X: streamOfMatrix(exampleCounts(rng, { rows: 20, genes: 9, density: 0.6, values: { 2: -3, 5: 0.5, 8: NaN, 11: Infinity, 13: 2.25 } }), { slotEntries: 12 }),
        scopeRow: new Uint32Array(0),
        genes: new Int32Array(0),
      }),
    },
    {
      name: 'a matrix of real values read as stored, every gene summed',
      params: {},
      inputs: rng => ({
        X: streamOfMatrix(exampleCounts(rng, { rows: 100, genes: 16, density: 0.3, real: true }), { slotEntries: 100, unitEntries: 30 }),
        scopeRow: new Uint32Array(0),
        genes: Int32Array.from({ length: 16 }, (_, gene) => gene),
      }),
    },
    {
      name: 'no cell',
      params: {},
      inputs: rng => ({
        X: streamOfMatrix(exampleCounts(rng, { rows: 0, genes: 5, density: 0.5 })),
        scopeRow: new Uint32Array(0),
        genes: new Int32Array(0),
      }),
    },
  ],
});
