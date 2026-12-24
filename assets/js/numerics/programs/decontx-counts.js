/**
 * @fileoverview What the estimate of ambient RNA (`decontx.js`) is laid out
 * by, from the counts read once as a stream: each cell's total, in how many
 * cells of each pair of a sample and a cluster each gene has a count, and how
 * the genes are cut into the units that keep their counts. So the estimate
 * holds the counts in memory by gene and pair, and its size is known before
 * it starts.
 *
 * A cell's total is one float64 sum in ascending gene from +0 and the rest
 * are whole numbers, so the matrix read by cells and read by genes gives the
 * same bits, however it is cut.
 *
 * **The units of genes** (`cuts`) are contiguous, near alike in work: a gene
 * weighs its share of the counts, four parts in five, and its share of the
 * genes. So of `U` units none holds more than 5/4 of a `U`th of the counts,
 * nor five `U`ths of the genes, each but for a gene.
 *
 * Inputs: `scopeRow` (`../pass/stream.js`), `pairOf` (i32 at scope rows: the
 * cell's pair, −1 for a cell of none), `pairFirst` (i32, `samples + 1`: each
 * sample's first pair, a sample's together). Outputs: `totals` (f64 at scope
 * rows, over every gene), `kept` (i32 at scope rows: `pairOf`, −1 too for a
 * cell with no count), `cells` (i32, one a pair: its cells kept), `entries`
 * (i32, a gene's pairs together: `entries[gene × pairs + pair]`), `cuts` (i32,
 * each unit's first gene and the end) and `held` (f64, `having[unit × samples +
 * sample]`: the counts of a sample's pairs a unit's genes have). Summary:
 * `cells`, `entries`, and the entries that are no counts by kind
 * (`../pass/kinds.js`).
 *
 * @module numerics/programs/decontx-counts
 */

import { ContractError } from '../../utils/errors.js';
import { formatCountOf } from '../../utils/format-units.js';
import { exampleCounts, firstAtOrAfter, passOrderOf, streamOfMatrix } from '../pass/blocks.js';
import { BY_CELLS, BY_GENES } from '../pass/cuts.js';
import { geneRunEnd, geneRunFirst, grainEnd, grainFirst, grainsOf, rowUnitEnd, rowUnitFirst } from '../pass/grain.js';
import { addEntryKinds, ENTRY_COUNTERS } from '../pass/kinds.js';
import {
  blockOf, geneRunReads, geneUnitEnd, geneUnitFirst, geneUnitReads, geneUnitsOf, grainOf, grainReads, rowUnitReads, scopeRowOf, streamBuffers, streamShape,
} from '../pass/stream.js';
import { addGeneToCells, sumOfRow } from '../pass/sums.js';
import { defineProgram } from '../program.js';

/** @returns {never} */
function refuse(code, words) {
  throw new ContractError(code, `Program 'decontx-counts': ${words}`);
}

/** The most units of genes: enough to keep every worker busy. */
const UNITS_MOST = 64;

/** What a gene's share of the counts weighs, to one of its share of the genes. */
const COUNTS_WEIGH = 4;

/** The units `genes` genes are cut into. */
export const soupUnitsOf = genes => Math.max(1, Math.min(UNITS_MOST, genes));

/**
 * The most counts and genes a unit holds, of `genes` genes with `entries`
 * counts in all and no gene in more than `cells` cells (module overview).
 *
 * @param {{genes: number, entries: number, cells: number}} of
 */
export function soupUnitMost({ genes, entries, cells }) {
  const units = soupUnitsOf(genes);
  return {
    entries: Math.min(entries, Math.ceil(((COUNTS_WEIGH + 1) * entries) / (COUNTS_WEIGH * units)) + cells),
    genes: Math.min(genes, Math.ceil(((COUNTS_WEIGH + 1) * genes) / units) + 1),
  };
}

/** By genes a cell's total is owned by its row unit; by cells the block's grains write it, which makes it state. */
const ownedTotals = S => (S.orientation === BY_GENES ? { owned: { by: S.rowUnits, row: S.rowUnit } } : {});

export const DECONTX_COUNTS = defineProgram({
  id: 'decontx-counts',
  wasm: false,
  streams: { X: { traversals: () => 1 } },

  shape({ pairs }, lengths, { X }) {
    if (!Number.isSafeInteger(pairs) || pairs < 1) refuse('decontx-counts-pairs', `pairs is how many pairs of a sample and a cluster the cells are of, 1 or more, not ${String(pairs)}.`);
    if (lengths.pairOf !== X.rows) refuse('decontx-counts-pair-of-length', `pairOf holds ${formatCountOf(lengths.pairOf ?? 0, 'value')}: one a cell (${X.rows}).`);
    if (!(lengths.pairFirst >= 2)) refuse('decontx-counts-pair-first-length', 'pairFirst holds the first pair of each sample, one or more, and the end.');
    return { ...streamShape(X, lengths, refuse), pairs, samples: lengths.pairFirst - 1, units: soupUnitsOf(X.genes), grains: grainsOf(X.rows) };
  },

  buffers: S => ({
    ...streamBuffers(S, 'X'),
    pairOf: { type: 'i32', length: S.n, role: 'input' },
    pairFirst: { type: 'i32', length: S.samples + 1, role: 'input' },
    // By pass row: the cell's pair, and its total.
    rowPair: { type: 'i32', length: S.n, role: 'state' },
    cellTotal: { type: 'f64', length: S.rowUnits * S.rowUnit, role: 'state', ...ownedTotals(S) },
    having: { type: 'i32', length: S.G * S.pairs, role: 'state' },
    totals: { type: 'f64', length: S.n, role: 'output' },
    kept: { type: 'i32', length: S.n, role: 'output' },
    cells: { type: 'i32', length: S.pairs, role: 'output' },
    entries: { type: 'i32', length: S.G * S.pairs, role: 'output', over: 'having' },
    cuts: { type: 'i32', length: S.units + 1, role: 'output' },
    held: { type: 'f64', length: S.units * S.samples, role: 'output' },
  }),

  phases: {
    // Each pass row's pair.
    rowPairs: {
      units: S => S.grains,
      scratch: [],
      sends: (S, b) => b.rowPair,
      writes: (S, a, u, P, into) => into.write('rowPair', grainFirst(S, u), grainEnd(S, u)),
      run(c, u) {
        const { S, v } = c;
        const to = grainEnd(S, u);
        for (let row = grainFirst(S, u); row < to; row++) {
          const pair = v.pairOf[scopeRowOf(S, v.scopeRow, row)];
          v.rowPair[row] = pair >= 0 && pair < S.pairs ? pair : -1;
        }
      },
    },
    // By cells: unit u sums the rows of the block's u-th grain.
    rows: {
      stream: 'X',
      reads: (S, a, u, P, into) => grainReads(S, a, u, P.X, into),
      units: S => S.blockUnits,
      scratch: [],
      sends: S => Float64Array.BYTES_PER_ELEMENT * Math.min(S.n, S.blockMajors),
      partial: ENTRY_COUNTERS.length,
      writes: (S, a, u, P, into) => {
        const grain = grainOf(P.X, blockOf(S, a[0]), u);
        if (grain >= 0) into.write('cellTotal', grainFirst(S, grain), grainEnd(S, grain));
      },
      run(c, u, a) {
        const { S, v } = c;
        const grain = grainOf(c.streams.X, blockOf(S, a[0]), u);
        if (grain < 0) return;
        const { head, ptr, val, cellTotal } = v;
        const high = grainEnd(S, grain);
        for (let row = grainFirst(S, grain); row < high; row++) {
          const from = ptr[row - head[0]];
          const to = ptr[row - head[0] + 1];
          cellTotal[row] = sumOfRow(val, from, to);
          addEntryKinds(c.part, 0, val, from, to, S.fractional);
        }
      },
    },
    // By cells: unit u owns a run of genes and counts them in every row of the block.
    rowGenes: {
      stream: 'X',
      reads: (S, a, u, P, into) => geneRunReads(S, u, into),
      units: S => S.geneUnits,
      scratch: [],
      sends: (S, b) => b.having,
      writes: (S, a, u, P, into) => into.write('having', geneRunFirst(S, u) * S.pairs, geneRunEnd(S, u) * S.pairs),
      run(c, u) {
        const { S, v } = c;
        const { head, ptr, minor, rowPair, having } = v;
        const low = geneRunFirst(S, u);
        const high = geneRunEnd(S, u);
        for (let row = 0; row < head[1] - head[0]; row++) {
          const pair = rowPair[head[0] + row];
          if (pair < 0) continue;
          const end = ptr[row + 1];
          for (let e = firstAtOrAfter(minor, ptr[row], end, low); e < end && minor[e] < high; e++) having[minor[e] * S.pairs + pair]++;
        }
      },
    },
    // By genes: row unit u walks the block's genes in order and adds each one's entries in its rows.
    cells: {
      stream: 'X',
      reads: (S, a, u, P, into) => rowUnitReads(S, u, into),
      owns: ['cellTotal'],
      units: S => S.rowUnits,
      scratch: [],
      sends: () => 0,
      partial: ENTRY_COUNTERS.length,
      writes: (S, a, u, P, into) => into.write('cellTotal', rowUnitFirst(S, u), rowUnitEnd(S, u)),
      run(c, u) {
        const { head, ptr, minor, val, cellTotal } = c.v;
        const from = rowUnitFirst(c.S, u);
        const to = rowUnitEnd(c.S, u);
        const first = c.from.cellTotal;
        for (let gene = 0; gene < head[1] - head[0]; gene++) {
          const low = firstAtOrAfter(minor, ptr[gene], ptr[gene + 1], from);
          const high = firstAtOrAfter(minor, low, ptr[gene + 1], to);
          addGeneToCells(cellTotal, null, minor, val, low, high, first);
          addEntryKinds(c.part, 0, val, low, high, c.S.fractional);
        }
      },
    },
    // By genes: unit u counts the entries of the genes of its gene unit.
    genes: {
      stream: 'X',
      reads: (S, a, u, P, into) => geneUnitReads(S, a, u, P.X, into),
      units: S => S.blockUnits,
      scratch: [],
      sends: S => Int32Array.BYTES_PER_ELEMENT * S.pairs * Math.min(S.G, S.blockMajors),
      weight: (S, a, u, P) => {
        const j = blockOf(S, a[0]);
        return u < geneUnitsOf(P.X, j) ? geneUnitEnd(P.X, j, u) - geneUnitFirst(P.X, j, u) : 0;
      },
      writes: (S, a, u, P, into) => {
        const j = blockOf(S, a[0]);
        if (u < geneUnitsOf(P.X, j)) into.write('having', geneUnitFirst(P.X, j, u) * S.pairs, geneUnitEnd(P.X, j, u) * S.pairs);
      },
      run(c, u, a) {
        const { S, v } = c;
        const { head, ptr, minor, rowPair, having } = v;
        const j = blockOf(S, a[0]);
        if (u >= geneUnitsOf(c.streams.X, j)) return;
        const high = geneUnitEnd(c.streams.X, j, u);
        for (let gene = geneUnitFirst(c.streams.X, j, u); gene < high; gene++) {
          const at = gene * S.pairs;
          const end = ptr[gene - head[0] + 1];
          for (let e = ptr[gene - head[0]]; e < end; e++) {
            const pair = rowPair[minor[e]];
            if (pair >= 0) having[at + pair]++;
          }
        }
      },
    },
    // Pass rows to scope rows, a cell with no count out of its pair.
    place: {
      units: () => 1,
      scratch: [],
      sends: () => 0,
      writes: 'scattered',
      run(c) {
        const { S, v } = c;
        const { scopeRow, rowPair, cellTotal, totals, kept, cells } = v;
        cells.fill(0);
        for (let row = 0; row < S.n; row++) {
          const at = scopeRowOf(S, scopeRow, row);
          const pair = cellTotal[row] > 0 ? rowPair[row] : -1;
          totals[at] = cellTotal[row];
          kept[at] = pair;
          if (pair >= 0) cells[pair]++;
        }
      },
    },
    // The units of genes, and what each holds of each sample.
    cut: {
      units: () => 1,
      scratch: [],
      sends: () => 0,
      writes: 'scattered',
      run(c) {
        const { S, v } = c;
        const { pairFirst, having, cuts, held } = v;
        let entries = 0;
        for (let at = 0; at < S.G * S.pairs; at++) entries += having[at];
        // Of every gene together; whole numbers, so no order of adding them rounds.
        const whole = (COUNTS_WEIGH + 1) * entries * S.G;
        held.fill(0);
        cuts.fill(S.G);
        let unit = 0;
        let weight = 0;
        for (let gene = 0; gene < S.G; gene++) {
          // A unit ends where its share of the weight does, and leaves a gene for each unit after it.
          if (unit < S.units - 1 && gene > (unit === 0 ? 0 : cuts[unit]) && (weight * S.units >= (unit + 1) * whole || S.G - gene === S.units - 1 - unit)) cuts[++unit] = gene;
          for (let sample = 0; sample < S.samples; sample++) {
            let count = 0;
            for (let pair = pairFirst[sample]; pair < pairFirst[sample + 1]; pair++) count += having[gene * S.pairs + pair];
            held[unit * S.samples + sample] += count;
            weight += COUNTS_WEIGH * S.G * count;
          }
          weight += entries;
        }
        cuts[0] = 0;
      },
    },
  },

  *plan(S) {
    yield ['rowPairs'];
    const [read, perGene] = S.orientation === BY_CELLS ? ['rows', 'rowGenes'] : ['cells', 'genes'];
    const counted = ENTRY_COUNTERS.map(() => 0);
    for (let j = 0; j < S.blocks; j++) {
      const kinds = yield [read, j];
      for (let i = 0; i < counted.length; i++) counted[i] += kinds[i];
      yield [perGene, j];
    }
    if (S.orientation === BY_GENES) yield ['gather', 'cellTotal'];
    yield ['place'];
    yield ['cut'];
    const [counts, nonFinite, negative, nonInteger] = counted;
    return { summary: { cells: S.n, entries: counts + nonFinite + negative + nonInteger, nonFinite, negative, nonInteger } };
  },

  work: S => [
    { phase: 'rowPairs', count: S.n, calls: 1 },
    { phase: S.orientation === BY_CELLS ? 'rows' : 'cells', count: S.entries, calls: S.blocks },
    { phase: S.orientation === BY_CELLS ? 'rowGenes' : 'genes', count: S.entries, calls: S.blocks },
    { phase: 'place', count: S.n, calls: 1 },
    { phase: 'cut', count: S.G * S.pairs, calls: 1 },
    ...(S.orientation === BY_GENES ? [{ exchange: 'gather', buffer: 'cellTotal', count: 1 }] : []),
  ],
  // Those by cells are the matrix's totals' (`matrix-totals.js`: `rows`, `gsum`); the others measured in the page at Suo by
  // sample in its cell types, on 14 workers.
  rates: {
    shared: { rowPairs: 160, rows: 13, rowGenes: 13, cells: 32, genes: 7.7, place: 8, cut: 2.8 },
    handed: { rowPairs: 510, rows: 30, rowGenes: 21, cells: 50, genes: 11, place: 7, cut: 2.4 },
  },

  examples: [
    {
      name: 'three samples of two clusters, a shuffled scope of some cells and some genes, cells of none, an empty cell and an empty gene',
      params: { pairs: 6 },
      inputs: rng => {
        const matrix = exampleCounts(rng, { rows: 170, genes: 24, density: 0.3, dropRows: [9], dropGenes: [6] });
        const scope = Int32Array.from({ length: 170 }, (_, row) => (row * 77) % 170).filter(row => row % 7 !== 3);
        return {
          X: streamOfMatrix(matrix, { scope, genes: Int32Array.from({ length: 24 }, (_, gene) => gene).filter(gene => gene % 5 !== 1), slotEntries: 120, unitEntries: 20 }),
          pairOf: Int32Array.from(scope, row => (row % 11 === 0 ? -1 : row % 6)), pairFirst: Int32Array.of(0, 2, 4, 6), scopeRow: passOrderOf(scope).scopeRow,
        };
      },
    },
    {
      name: 'one pair, values that are no counts',
      params: { pairs: 1 },
      inputs: rng => ({
        X: streamOfMatrix(exampleCounts(rng, { rows: 70, genes: 9, density: 0.5, values: { 3: 0.5, 9: -2, 12: NaN } }), { slotEntries: 60, unitEntries: 10 }),
        pairOf: new Int32Array(70), pairFirst: Int32Array.of(0, 1), scopeRow: new Uint32Array(0),
      }),
    },
  ],
});
