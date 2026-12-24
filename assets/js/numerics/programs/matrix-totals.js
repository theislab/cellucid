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
 * The calls that first walk the entries count their kinds
 * (`pass/kinds.js`), which the summary says. A value that is not finite ends
 * the program after that read (`matrix-not-finite`): the other genes of its
 * cell do not add up to the cell's library, which every chain that takes
 * these totals divides by.
 * The totals are placed at scope rows at the end; the summary's `total` is
 * their sum, a grain at a time, folded in grain order.
 *
 * **Groups** (`params.groups`, with `groupOf` and `member`): each cell's
 * total and genes with a value are over the genes its own group reads, of
 * the stream's (the union of every group's selection: a sample's own
 * genes, for doublets): an entry adds where its gene is of its cell's
 * group, in the same order as every other entry, and a cell of no group
 * has no total (NaN) and no gene.
 *
 * **Centered log ratio** (`params.clr`, of a matrix of proteins): a cell's
 * total is what its proteins are divided by, the exponential of the mean of
 * their `log1p` over every gene of the stream (`../expression-values.js`
 * `clrSize`), so a program that reads normalised log1p values to a common
 * total of 1 reads the ratio. Never with groups: a cell's ratio is over all
 * the proteins of the matrix.
 *
 * Inputs: `scopeRow` (u32, one a pass row: where it is in the scope; an
 * empty array when pass rows are the scope's order), `genes` (i32: the
 * positions in the stream's genes whose sums are wanted, ascending and
 * distinct; an empty array for none); with groups, `groupOf` (i32 at scope
 * rows, −1 for a cell of none) and `member` (i32, one a stream gene and a
 * group, gene-major: its place among the group's genes, −1 where the group
 * does not read it). Outputs: `total` (f64) and `nonzero` (u32) at scope
 * rows, `geneTotal` (f64, one a gene of `genes`, over every cell).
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
import { addGeneToCells, addLogsToCells, nonzeroOfRow, sumOfRow, sumOfRowLogs } from '../pass/sums.js';
import { TRANSFORMED_ENTRY } from '../pass/values.js';
import { clrSize } from '../expression-values.js';
import { defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';
import { ContractError } from '../../utils/errors.js';

/** Tell `into` that a unit writes the totals and the counts of genes with a value of the pass rows `[from, to)`. */
function writeCells(into, from, to) {
  into.write('cellTotal', from, to);
  into.write('cellNonzero', from, to);
}

/**
 * With groups, by cells: pass row `row`'s total and genes with a value over its entries `[from, to)` whose gene its
 * group reads, `pass/sums.js`'s rule (one float64 sum from +0, ascending gene, a value that is not finite left out).
 */
function groupRow(S, v, row, from, to) {
  const { minor, val, member, rowGroup, cellTotal, cellNonzero } = v;
  const group = rowGroup[row];
  let sum = 0;
  let count = 0;
  if (group >= 0) {
    for (let e = from; e < to; e++) {
      const value = val[e];
      if (value - value !== 0 || member[minor[e] * S.groups + group] < 0) continue;
      sum += value;
      if (value !== 0) count++;
    }
  }
  cellTotal[row] = sum;
  cellNonzero[row] = count;
}

/**
 * With groups, by genes: stream gene `gene`'s entries `[from, to)` added to the cells whose group reads it,
 * `pass/sums.js` `addGeneToCells`'s rule; `first` is the pass row the totals' element 0 is.
 */
function addGroupGene(S, v, gene, from, to, first) {
  const { minor, val, member, rowGroup, cellTotal, cellNonzero } = v;
  const at = gene * S.groups;
  for (let e = from; e < to; e++) {
    const value = val[e];
    if (value - value !== 0 || value === 0) continue;
    const group = rowGroup[minor[e]];
    if (group < 0 || member[at + group] < 0) continue;
    cellTotal[minor[e] - first] += value;
    cellNonzero[minor[e] - first]++;
  }
}

/**
 * By genes a cell's totals are owned by its row unit (`cells`), so handed over each worker holds its own rows' alone;
 * by cells a block's grains write them (`rows`), which makes them state, whole on every worker.
 */
const ownedRows = S => (S.orientation === BY_GENES ? { owned: { by: S.rowUnits, row: S.rowUnit } } : {});

export const MATRIX_TOTALS = defineProgram({
  id: 'matrix-totals',
  wasm: false,
  streams: { X: { traversals: () => 1 } },
  shape: (params, lengths, { X }) => {
    const refuse = (code, message) => {
      throw new ContractError(code, `Program 'matrix-totals': ${message}`);
    };
    const pass = streamShape(X, lengths, refuse);
    if (lengths.genes > X.genes) refuse('matrix-totals-genes-outside', `genes asks for the sums of ${formatCountOf(lengths.genes, 'gene')}, of a stream of ${X.genes}.`);
    const grouped = params.groups === undefined ? 0 : 1;
    const groups = grouped === 1 ? params.groups : 1;
    const clr = params.clr === true ? 1 : 0;
    if (clr === 1 && grouped === 1) refuse('matrix-totals-clr-groups', 'a cell\'s centered log ratio is over every gene of the matrix, never over a group\'s.');
    if (grouped === 1) {
      if (!Number.isSafeInteger(groups) || groups < 1) refuse('matrix-totals-groups', `groups is how many group codes the cells have, 1 or more, not ${String(groups)}.`);
      if (lengths.groupOf !== X.rows) refuse('matrix-totals-group-of-length', `groupOf holds ${formatCountOf(lengths.groupOf ?? 0, 'value')}: one a cell (${X.rows}).`);
      if (lengths.member !== X.genes * groups) refuse('matrix-totals-member-length', `member holds ${formatCountOf(lengths.member ?? 0, 'value')}: one a stream gene and a group (${X.genes} × ${groups}).`);
    }
    return { ...pass, K: lengths.genes, grouped, groups, clr, grains: grainsOf(X.rows) };
  },
  buffers: S => ({
    ...streamBuffers(S, 'X'),
    genes: { type: 'i32', length: S.K, role: 'input' },
    ...(S.grouped === 1
      ? {
        groupOf: { type: 'i32', length: S.n, role: 'input' },
        member: { type: 'i32', length: S.G * S.groups, role: 'input' },
      }
      : {}),
    // With groups, each pass row's group (−1 none).
    rowGroup: { type: 'i32', length: S.grouped * S.n, role: 'state' },
    // By pass row. By genes, row unit u owns its part; by cells, a grain's unit writes its rows once.
    cellTotal: { type: 'f64', length: S.rowUnits * S.rowUnit, role: 'state', ...ownedRows(S) },
    cellNonzero: { type: 'u32', length: S.rowUnits * S.rowUnit, role: 'state', ...ownedRows(S) },
    // By the stream's gene: 1 where its sum is wanted, and the sum.
    wanted: { type: 'u8', length: S.K > 0 ? S.G : 0, role: 'state' },
    geneSum: { type: 'f64', length: S.K > 0 ? S.G : 0, role: 'state' },
    total: { type: 'f64', length: S.n, role: 'output' },
    nonzero: { type: 'u32', length: S.n, role: 'output' },
    geneTotal: { type: 'f64', length: S.K, role: 'output' },
  }),
  phases: {
    // With groups: each pass row's group.
    rowGroups: {
      units: S => S.grouped * S.grains,
      scratch: [],
      sends: (S, b) => b.rowGroup,
      writes: (S, a, u, P, into) => into.write('rowGroup', grainFirst(S, u), grainEnd(S, u)),
      run(c, u) {
        const { S, v } = c;
        const { scopeRow, groupOf, rowGroup } = v;
        const to = grainEnd(S, u);
        for (let row = grainFirst(S, u); row < to; row++) {
          const code = groupOf[scopeRowOf(S, scopeRow, row)];
          rowGroup[row] = code >= 0 && code < S.groups ? code : -1;
        }
      },
    },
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
          if (S.grouped === 1) groupRow(S, v, row, from, to);
          else {
            cellTotal[row] = S.clr === 1 ? sumOfRowLogs(val, from, to) : sumOfRow(val, from, to);
            cellNonzero[row] = nonzeroOfRow(val, from, to);
          }
          addEntryKinds(c.part, 0, val, from, to, S.fractional);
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
        // Both totals are cut alike: the same first row.
        const first = c.from.cellTotal;
        for (let gene = 0; gene < head[1] - head[0]; gene++) {
          const low = firstAtOrAfter(minor, ptr[gene], ptr[gene + 1], from);
          const high = firstAtOrAfter(minor, low, ptr[gene + 1], to);
          if (c.S.grouped === 1) addGroupGene(c.S, c.v, head[0] + gene, low, high, first);
          else (c.S.clr === 1 ? addLogsToCells : addGeneToCells)(cellTotal, cellNonzero, minor, val, low, high, first);
          addEntryKinds(c.part, 0, val, low, high, c.S.fractional);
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
            // A cell of no group has no total; a sum of none is no number, and adds none to the summary's.
            const none = S.grouped === 1 && v.rowGroup[row] < 0;
            total[at] = none ? NaN : S.clr === 1 ? clrSize(cellTotal[row], S.G) : cellTotal[row];
            nonzero[at] = cellNonzero[row];
            if (!none) grain += total[at];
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
    if (S.grouped === 1) yield ['rowGroups'];
    if (S.K > 0) yield ['want'];
    // A plan keeps its numbers in plain numbers: a buffer it made would wait for its worker's collector.
    const counted = ENTRY_COUNTERS.map(() => 0);
    for (let j = 0; j < S.blocks; j++) {
      const kinds = yield [read, j];
      for (let i = 0; i < counted.length; i++) counted[i] += kinds[i];
      if (S.K > 0) yield [perGene, j];
    }
    const [counts, nonFinite, negative, nonInteger] = counted;
    if (nonFinite > 0) throw new KernelRefusal('matrix-not-finite', { count: nonFinite });
    // By genes the totals are each row unit's own: the first worker, which places them, takes every part.
    if (S.orientation === BY_GENES) {
      yield ['gather', 'cellTotal'];
      yield ['gather', 'cellNonzero'];
    }
    const [total] = yield ['place'];
    return { summary: { cells: S.n, entries: counts + nonFinite + negative + nonInteger, nonFinite, negative, nonInteger, total } };
  },
  work: S => [
    { phase: S.orientation === BY_GENES ? 'cells' : 'rows', count: S.entries * (S.clr === 1 ? TRANSFORMED_ENTRY : 1), calls: S.blocks },
    // The genes whose sums are asked for: marked, then summed beside the cells' totals.
    { phase: 'want', count: S.K, calls: S.K > 0 ? 1 : 0 },
    { phase: S.orientation === BY_GENES ? 'genes' : 'gsum', count: S.K > 0 ? S.entries : 0, calls: S.K > 0 ? S.blocks : 0 },
    { phase: 'place', count: S.n + S.K, calls: 1 },
    { phase: 'rowGroups', count: S.grouped * S.n, calls: S.grouped },

    // By cells the totals are state, which no gather moves.
    ...(S.orientation === BY_GENES ? [{ exchange: 'gather', buffer: 'cellTotal', count: 1 }, { exchange: 'gather', buffer: 'cellNonzero', count: 1 }] : []),
  ],
  // One worker's nanoseconds for one count of each phase's work, as one of a gang of every worker the pool runs takes
  // it (the gang's time a count, times its workers), for a price before this machine has run the program: the
  // geometric mean of what Suo and the PBMC, the datasets of workflow 1 at either end of its sizes, measured in
  // Chromium, so the first price of either is off by the same factor at most; a phase only one of them reaches, its
  // own (developer doc 40, the engine and the worker gang). The first run's own rates take their place.
  // `gsum` and `genes` add an entry into its gene as QC metrics' phases of those names do, at their rates; `want`
  // is one worker's, measured in Chromium on the PBMC's Pearson residuals; `rowGroups`, of groups, on two V8 threads.
  rates: {
    shared: { rows: 13, cells: 20, want: 86, gsum: 13, genes: 4.5, place: 24, rowGroups: 10 },
    handed: { rows: 30, cells: 33, want: 125, gsum: 21, genes: 11, place: 21, rowGroups: 10 },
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
        X: streamOfMatrix(exampleCounts(rng, { rows: 20, genes: 9, density: 0.6, values: { 2: -3, 5: 0.5, 13: 2.25 } }), { slotEntries: 12 }),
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
      name: 'the centered log ratios of proteins, a cell of no count, a protein of none',
      params: { clr: true },
      inputs: rng => ({
        X: streamOfMatrix(exampleCounts(rng, { rows: 90, genes: 14, density: 0.7, dropRows: [11], dropGenes: [5] }), { slotEntries: 120, unitEntries: 30 }),
        scopeRow: new Uint32Array(0),
        genes: Int32Array.of(2),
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
    {
      name: 'three groups, each over its own genes, a shuffled scope, cells of no group, two genes summed over every cell',
      params: { groups: 3 },
      inputs: rng => {
        const matrix = exampleCounts(rng, { rows: 140, genes: 15, density: 0.4, dropRows: [12], values: { 9: NaN } });
        const scope = Int32Array.from({ length: 140 }, (_, row) => row).filter(row => row % 6 !== 1);
        for (let i = scope.length - 1; i > 0; i--) {
          const k = rng.below(i + 1);
          [scope[i], scope[k]] = [scope[k], scope[i]];
        }
        const genes = [0, 1, 2, 3, 5, 6, 8, 9, 10, 12, 13, 14];
        const member = new Int32Array(genes.length * 3).fill(-1);
        const counts = [0, 0, 0];
        genes.forEach((_, at) => {
          for (let group = 0; group < 3; group++) if ((at + group) % 3 !== 0 || group === 2) member[at * 3 + group] = counts[group]++;
        });
        return {
          X: streamOfMatrix(matrix, { scope, genes, slotEntries: 50, unitEntries: 12 }),
          scopeRow: passOrderOf(scope).scopeRow,
          genes: Int32Array.of(2, 7),
          groupOf: Int32Array.from(scope, (row, at) => (at % 5) - 1),
          member,
        };
      },
    },
  ],
});
