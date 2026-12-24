/**
 * @fileoverview The quality numbers of a matrix, read once as a stream, as
 * scanpy's `pp.calculate_qc_metrics` defines them: each cell's total, its
 * genes with a value, the share of its largest values and of each gene
 * family, and each gene's cells with a value, its mean and its total.
 *
 * The matrix arrives in blocks (`numerics/pass/blocks.js`, declared and
 * walked through `pass/stream.js`), by cells or by genes as it is stored:
 *
 * - **By cells**, a unit of `rows` is a grain of the block: each row is in
 *   hand, so its total, its genes, its families' totals and the sums of its
 *   largest values are made at once. A gene's numbers are made by the
 *   units of `gsum`, each owning a run of genes.
 * - **By genes**, a unit of `cells` is a row unit owning its cells' state:
 *   it walks the block's genes in order and adds each one's entries to its
 *   cells, keeping each cell's largest values in a bounded heap. A gene's
 *   numbers are made by the unit of `genes` that holds the gene.
 *
 * Either way a cell's total is one float64 sum in ascending gene
 * (`pass/sums.js`, the sums the expression transform's summed totals are
 * made by, so a computed total is that total bit for bit), a family's total
 * the same over the family's genes, and a gene's sum one float64 sum in
 * ascending pass row. A cell's largest values are a multiset whatever order
 * they arrive in; both forms keep them in the same bounded heap
 * (`pushLargest`) and sum them the same way (`sumsOfLargest`), largest
 * first, so a matrix stored by rows and by genes give the same bits. A value
 * that is not finite is left out of every sum and counted.
 *
 * The cells' and genes' numbers are placed at scope rows at the end, by the
 * first worker (`place`), with the median of the cells' totals and of their
 * genes (an order statistic: one number however it is found).
 *
 * Params: `tops` (the N of each share of the N largest values, ascending and
 * distinct, each at least 1), `families` (how many gene families the
 * `families` input marks, as bits). Inputs: `scopeRow` (u32, one a pass
 * row; empty when pass rows are the scope's order), `families` (u8, one a
 * gene of the stream: bit `f` set for a gene of family `f`; empty with no
 * family). Outputs at scope rows: `totalCounts`, `logTotalCounts` (f32),
 * `genesByCounts` (i32), `logGenesByCounts` (f64), `pctTop<i>` (f64, one
 * a share asked), `familyTotal<f>`, `logFamilyTotal<f>`, `pctFamily<f>`
 * (f32, one a family); one a gene: `cellsByCounts` (i32), `meanCounts`,
 * `logMeanCounts`, `pctDropout` (f64), `geneTotal`, `logGeneTotal` (f32).
 *
 * @module numerics/programs/qc-pass
 */

import { formatCountOf } from '../../utils/format-units.js';
import { log1p, log1pFloat32 } from '../det-math.js';
import { medianInPlace } from '../order-stats.js';
import { BY_CELLS, BY_GENES } from '../pass/cuts.js';
import { exampleCounts, firstAtOrAfter, passOrderOf, streamOfMatrix } from '../pass/blocks.js';
import { addEntryKinds, ENTRY_COUNTERS } from '../pass/kinds.js';
import { geneRunEnd, geneRunFirst, grainEnd, grainFirst, rowUnitEnd, rowUnitFirst } from '../pass/grain.js';
import {
  blockOf, geneRunReads, geneUnitEnd, geneUnitFirst, geneUnitReads, geneUnitsOf, grainOf, grainReads, rowUnitReads, scopeRowOf, streamBuffers, streamShape,
} from '../pass/stream.js';
import { addGeneToCells, nonzeroOfRow, sumOfRow } from '../pass/sums.js';
import { defineProgram } from '../program.js';
import { ContractError } from '../../utils/errors.js';

/** The most gene families the input's byte a gene marks. */
const FAMILY_BITS = 8;

/** The output buffers of each family, by its number: its total, the total's log1p and its share. */
const FAMILY_TOTAL = Object.freeze(Array.from({ length: FAMILY_BITS }, (_, f) => `familyTotal${f}`));
const LOG_FAMILY_TOTAL = Object.freeze(Array.from({ length: FAMILY_BITS }, (_, f) => `logFamilyTotal${f}`));
const PCT_FAMILY = Object.freeze(Array.from({ length: FAMILY_BITS }, (_, f) => `pctFamily${f}`));

/** The names `pctTopOf` has made, by number. @type {string[]} */
const PCT_TOP = [];

/**
 * The output buffer of the share of the `t`-th number of largest values
 * asked (`buffers` names them so, `place` writes them by it). Each name is
 * made once a thread and kept: a cache of names, which no number of a run
 * depends on, so `place` makes none as it runs.
 *
 * @param {number} t
 * @returns {string}
 */
const pctTopOf = t => (PCT_TOP[t] ??= `pctTop${t}`);

/**
 * By genes, the pass rows whose shares `place` makes (each row's at once)
 * before it writes them to their outputs, one output at a time (a scheduling
 * choice: no number depends on it).
 */
const PLACE_ROWS = 1024;

/** By genes, the owned state every worker sums its part of, gathered to the first worker once the traversal ends. */
const QC_GATHERED = Object.freeze(['cellTotal', 'cellNonzero', 'cellMissing', 'familyTotal', 'topSum', 'heap', 'heapCount']);

/**
 * By cells, the bytes of one pass row's numbers a call over a grain writes: its total, its genes with a count and
 * without a known value, its families' totals, its top sums.
 */
const ROW_BYTES = S => 8 + 4 + 4 + 8 * Math.max(1, S.F) + 8 * Math.max(1, S.P);

/** The bytes of one gene's numbers a call over genes writes: its cells with a count, its sum, its cells without a value. */
const GENE_BYTES = 4 + 8 + 4;

/** Tell `into` that a unit writes the numbers of the genes `[low, high)`: their cells with a count, their sums, their cells without a value. */
function writeGenes(into, low, high) {
  into.write('geneNonzero', low, high);
  into.write('geneSum', low, high);
  into.write('geneMissing', low, high);
}

/**
 * Keep `value` among the `most` largest values a cell has met, in the
 * min-heap `heap[at … at + count)` (its smallest at `at`): pushed while the
 * heap is not full, else in place of the smallest when larger. Answers the
 * heap's new count. Which values it holds is a multiset of the values met,
 * whatever order they came in.
 *
 * @param {Float32Array} heap
 * @param {number} at
 * @param {number} count
 * @param {number} most
 * @param {number} value
 * @returns {number}
 */
export function pushLargest(heap, at, count, most, value) {
  let i;
  if (count < most) {
    i = count;
    count++;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (heap[at + parent] <= value) break;
      heap[at + i] = heap[at + parent];
      i = parent;
    }
    heap[at + i] = value;
    return count;
  }
  if (!(value > heap[at])) return count;
  i = 0;
  for (;;) {
    const left = 2 * i + 1;
    if (left >= count) break;
    const right = left + 1;
    const child = right < count && heap[at + right] < heap[at + left] ? right : left;
    if (heap[at + child] >= value) break;
    heap[at + i] = heap[at + child];
    i = child;
  }
  heap[at + i] = value;
  return count;
}

/**
 * The sums of a cell's largest values: for each N of `tops`, the N largest
 * of the row, its implicit zeros among them where they rank, summed in
 * float64 largest first (a zero adds nothing, but takes a place before a
 * negative value). `heap[at … at + count)` holds the row's largest values
 * that are not zero; `sorted` is scratch of at least `count`.
 *
 * @param {Float32Array} heap
 * @param {number} at
 * @param {number} count
 * @param {number} zeros - The row's values that are zero (its genes less those it holds a number or a missing value of)
 * @param {ReadonlyArray<number>} tops - Ascending
 * @param {Float64Array} sorted
 * @param {Float64Array} out
 * @param {number} outAt - Where the first sum goes; one a top after it
 */
export function sumsOfLargest(heap, at, count, zeros, tops, sorted, out, outAt) {
  // Largest first (an insertion sort: a heap holds few values, and equal values change no sum).
  for (let i = 0; i < count; i++) {
    const value = heap[at + i];
    let j = i;
    while (j > 0 && sorted[j - 1] < value) {
      sorted[j] = sorted[j - 1];
      j--;
    }
    sorted[j] = value;
  }
  let positive = 0;
  while (positive < count && sorted[positive] > 0) positive++;
  let sum = 0;
  let taken = 0;
  let next = 0;
  let zerosTaken = 0;
  for (let t = 0; t < tops.length; t++) {
    const n = tops[t];
    while (taken < n && next < positive) {
      sum += sorted[next++];
      taken++;
    }
    // The zeros come next: each takes a place and adds nothing.
    const skipped = Math.min(n - taken, zeros - zerosTaken);
    if (skipped > 0) {
      taken += skipped;
      zerosTaken += skipped;
    }
    while (taken < n && next < count) {
      sum += sorted[next++];
      taken++;
    }
    out[outAt + t] = sum;
  }
}

export const QC_PASS = defineProgram({
  id: 'qc-pass',
  wasm: false,
  streams: { X: { traversals: () => 1 } },
  shape: (params, lengths, { X }) => {
    const refuse = (code, message) => {
      throw new ContractError(code, `Program 'qc-pass': ${message}`);
    };
    const { tops, families } = params;
    if (!Array.isArray(tops) || tops.some((n, i) => !Number.isSafeInteger(n) || n < 1 || (i > 0 && n <= tops[i - 1]))) {
      refuse('qc-pass-tops', `tops are the numbers of largest values whose share is asked, whole numbers of 1 or more, ascending and distinct, not ${JSON.stringify(tops)}.`);
    }
    if (!Number.isSafeInteger(families) || families < 0 || families > FAMILY_BITS) refuse('qc-pass-families', `families is how many gene families a gene's byte marks, 0 to ${FAMILY_BITS}, not ${String(families)}.`);
    const pass = streamShape(X, lengths, refuse);
    if (lengths.families !== (families > 0 ? X.genes : 0)) refuse('qc-pass-families-length', `the families input holds ${formatCountOf(lengths.families, 'gene')}: one a gene of the stream (${X.genes}) with a family, none without.`);
    return { ...pass, P: tops.length, most: tops.length === 0 ? 0 : tops[tops.length - 1], F: families };
  },
  buffers: S => {
    const byCells = S.orientation === BY_CELLS;
    // Per-cell state: `row` elements a pass row, cut by the row units (by cells, a grain is a row unit). By genes the
    // row units own it (`cells`); by cells a grain's unit writes its rows (`rows`), which makes it state.
    const cutBy = row => (byCells ? {} : { owned: { by: S.rowUnits, row } });
    const owned = (type, row) => ({ type, length: S.rowUnits * S.rowUnit * row, role: 'state', ...cutBy(S.rowUnit * row) });
    // A part held in one form only is one element a unit in the other.
    const ownedIn = (here, type, row) => (here ? owned(type, row) : { type, length: S.rowUnits, role: 'state', ...cutBy(1) });
    const buffers = {
      ...streamBuffers(S, 'X'),
      families: { type: 'u8', length: S.F > 0 ? S.G : 0, role: 'input' },
      // By pass row.
      cellTotal: owned('f64', 1),
      cellNonzero: owned('u32', 1),
      cellMissing: owned('u32', 1),
      familyTotal: owned('f64', Math.max(1, S.F)),
      // By cells, the sums of a row's largest values, made with the row; by genes, its largest values so far.
      topSum: ownedIn(byCells, 'f64', Math.max(1, S.P)),
      heap: ownedIn(!byCells, 'f32', Math.max(1, S.most)),
      heapCount: ownedIn(!byCells, 'u32', 1),
      // By the stream's gene: the cells with a value, the sum, the cells whose value is not finite.
      geneNonzero: { type: 'u32', length: S.G, role: 'state' },
      geneSum: { type: 'f64', length: S.G, role: 'state' },
      geneMissing: { type: 'u32', length: S.G, role: 'state' },
      rowHeap: { type: 'f32', length: Math.max(1, S.most), role: 'scratch' },
      sorted: { type: 'f64', length: Math.max(1, S.most), role: 'scratch' },
      // By genes, a row's sums of its largest values, made where its shares are placed.
      rowTopSum: { type: 'f64', length: Math.max(1, S.P), role: 'scratch' },
      ordered: { type: 'f64', length: S.n, role: 'scratch' },
      // By genes, a run of rows' shares, before they are written to their outputs (`PLACE_ROWS`).
      placed: { type: 'f64', length: S.orientation === BY_GENES ? PLACE_ROWS * S.P : 0, role: 'scratch' },
      totalCounts: { type: 'f32', length: S.n, role: 'output' },
      logTotalCounts: { type: 'f32', length: S.n, role: 'output' },
      genesByCounts: { type: 'i32', length: S.n, role: 'output' },
      logGenesByCounts: { type: 'f64', length: S.n, role: 'output' },
      cellsByCounts: { type: 'i32', length: S.G, role: 'output' },
      meanCounts: { type: 'f64', length: S.G, role: 'output' },
      logMeanCounts: { type: 'f64', length: S.G, role: 'output' },
      pctDropout: { type: 'f64', length: S.G, role: 'output' },
      geneTotal: { type: 'f32', length: S.G, role: 'output' },
      logGeneTotal: { type: 'f32', length: S.G, role: 'output' },
    };
    for (let t = 0; t < S.P; t++) buffers[pctTopOf(t)] = { type: 'f64', length: S.n, role: 'output' };
    for (let f = 0; f < S.F; f++) {
      buffers[FAMILY_TOTAL[f]] = { type: 'f32', length: S.n, role: 'output' };
      buffers[LOG_FAMILY_TOTAL[f]] = { type: 'f32', length: S.n, role: 'output' };
      buffers[PCT_FAMILY[f]] = { type: 'f32', length: S.n, role: 'output' };
    }
    return buffers;
  },
  phases: {
    // How many genes of the stream each family marks.
    census: {
      units: () => 1,
      scratch: [],
      sends: () => 0,
      partial: FAMILY_BITS,
      writes: () => {},
      run(c) {
        const { families } = c.v;
        for (let g = 0; g < families.length; g++) {
          for (let f = 0; f < c.S.F; f++) if ((families[g] >> f) & 1) c.part[f]++;
        }
      },
    },
    // By cells: unit u makes every number of the rows of the block's u-th grain.
    rows: {
      stream: 'X',
      reads: (S, a, u, P, into) => grainReads(S, a, u, P.X, into),
      units: S => S.blockUnits,
      scratch: ['rowHeap', 'sorted'],
      sends: S => Math.min(S.n, S.blockMajors) * ROW_BYTES(S),
      partial: ENTRY_COUNTERS.length,
      writes: (S, a, u, P, into) => {
        const grain = grainOf(P.X, blockOf(S, a[0]), u);
        if (grain < 0) return;
        const from = grainFirst(S, grain);
        const to = grainEnd(S, grain);
        into.write('cellTotal', from, to);
        into.write('cellNonzero', from, to);
        into.write('cellMissing', from, to);
        into.write('familyTotal', from * Math.max(1, S.F), to * Math.max(1, S.F));
        into.write('topSum', from * Math.max(1, S.P), to * Math.max(1, S.P));
      },
      run(c, u, a) {
        const { S, v, params } = c;
        const grain = grainOf(c.streams.X, blockOf(S, a[0]), u);
        if (grain < 0) return;
        const { head, ptr, minor, val, families, cellTotal, cellNonzero, cellMissing, familyTotal, topSum, rowHeap, sorted } = v;
        const F = S.F;
        const widthF = Math.max(1, F);
        const widthP = Math.max(1, S.P);
        const first = head[0];
        const low = grainFirst(S, grain);
        const high = grainEnd(S, grain);
        for (let row = low; row < high; row++) {
          const from = ptr[row - first];
          const to = ptr[row - first + 1];
          cellTotal[row] = sumOfRow(val, from, to);
          const nonzero = nonzeroOfRow(val, from, to);
          cellNonzero[row] = nonzero;
          addEntryKinds(c.part, 0, val, from, to, S.fractional);
          if (F > 0) {
            for (let f = 0; f < F; f++) familyTotal[row * widthF + f] = 0;
            for (let e = from; e < to; e++) {
              const value = val[e];
              const marks = families[minor[e]];
              if (marks === 0 || value - value !== 0 || value === 0) continue;
              for (let f = 0; f < F; f++) if ((marks >> f) & 1) familyTotal[row * widthF + f] += value;
            }
          }
          let missing = 0;
          let count = 0;
          for (let e = from; e < to; e++) {
            const value = val[e];
            if (value - value !== 0) missing++;
            else if (value !== 0 && S.P > 0) count = pushLargest(rowHeap, 0, count, S.most, value);
          }
          cellMissing[row] = missing;
          if (S.P > 0) sumsOfLargest(rowHeap, 0, count, S.G - nonzero - missing, params.tops, sorted, topSum, row * widthP);
        }
      },
    },
    // By cells: unit u owns a run of the stream's genes and adds their entries in every row of the block, in order.
    gsum: {
      stream: 'X',
      reads: (S, a, u, P, into) => geneRunReads(S, u, into),
      units: S => S.geneUnits,
      scratch: [],
      sends: (S, b) => b.geneNonzero + b.geneSum + b.geneMissing,
      writes: (S, a, u, P, into) => writeGenes(into, geneRunFirst(S, u), geneRunEnd(S, u)),
      run(c, u) {
        const { head, ptr, minor, val, geneNonzero, geneSum, geneMissing } = c.v;
        const low = geneRunFirst(c.S, u);
        const high = geneRunEnd(c.S, u);
        for (let row = 0; row < head[1] - head[0]; row++) {
          const end = ptr[row + 1];
          for (let e = firstAtOrAfter(minor, ptr[row], end, low); e < end && minor[e] < high; e++) {
            const value = val[e];
            if (value - value !== 0) geneMissing[minor[e]]++;
            else if (value !== 0) {
              geneSum[minor[e]] += value;
              geneNonzero[minor[e]]++;
            }
          }
        }
      },
    },
    // By genes: row unit u walks the block's genes in order and adds each one's entries to its cells.
    cells: {
      stream: 'X',
      reads: (S, a, u, P, into) => rowUnitReads(S, u, into),
      owns: ['cellTotal', 'cellNonzero', 'cellMissing', 'familyTotal', 'topSum', 'heap', 'heapCount'],
      units: S => S.rowUnits,
      scratch: [],
      sends: () => 0,
      partial: ENTRY_COUNTERS.length,
      writes: (S, a, u, P, into) => {
        const from = rowUnitFirst(S, u);
        const to = rowUnitEnd(S, u);
        const widthF = Math.max(1, S.F);
        const widthHeap = Math.max(1, S.most);
        into.write('cellTotal', from, to);
        into.write('cellNonzero', from, to);
        into.write('cellMissing', from, to);
        into.write('familyTotal', from * widthF, to * widthF);
        into.write('heap', from * widthHeap, to * widthHeap);
        into.write('heapCount', from, to);
      },
      run(c, u) {
        const { S, v } = c;
        const { head, ptr, minor, val, families, cellTotal, cellNonzero, cellMissing, familyTotal, heap, heapCount } = v;
        const from = rowUnitFirst(S, u);
        const to = rowUnitEnd(S, u);
        const F = S.F;
        const widthF = Math.max(1, F);
        const most = S.most;
        // Every owned buffer is cut alike by the row units: element 0 of each is the same pass row's.
        const held = c.from.cellTotal;
        for (let gene = 0; gene < head[1] - head[0]; gene++) {
          const low = firstAtOrAfter(minor, ptr[gene], ptr[gene + 1], from);
          const high = firstAtOrAfter(minor, low, ptr[gene + 1], to);
          addGeneToCells(cellTotal, cellNonzero, minor, val, low, high, held);
          addEntryKinds(c.part, 0, val, low, high, S.fractional);
          const marks = F > 0 ? families[head[0] + gene] : 0;
          for (let e = low; e < high; e++) {
            const value = val[e];
            if (value - value !== 0) {
              cellMissing[minor[e] - held]++;
              continue;
            }
            if (value === 0 || (marks === 0 && most === 0)) continue;
            const row = minor[e] - held;
            if (marks !== 0) for (let f = 0; f < F; f++) if ((marks >> f) & 1) familyTotal[row * widthF + f] += value;
            if (most > 0) heapCount[row] = pushLargest(heap, row * most, heapCount[row], most, value);
          }
        }
      },
    },
    // By genes: unit u walks the genes of its gene unit, each one's entries in ascending pass row.
    genes: {
      stream: 'X',
      reads: (S, a, u, P, into) => geneUnitReads(S, a, u, P.X, into),
      units: S => S.blockUnits,
      scratch: [],
      sends: (S, b) => Math.min(b.geneNonzero + b.geneSum + b.geneMissing, GENE_BYTES * S.blockMajors),
      weight: (S, a, u, P) => {
        const j = blockOf(S, a[0]);
        return u < geneUnitsOf(P.X, j) ? geneUnitEnd(P.X, j, u) - geneUnitFirst(P.X, j, u) : 0;
      },
      writes: (S, a, u, P, into) => {
        const j = blockOf(S, a[0]);
        if (u < geneUnitsOf(P.X, j)) writeGenes(into, geneUnitFirst(P.X, j, u), geneUnitEnd(P.X, j, u));
      },
      run(c, u, a) {
        const { head, ptr, val, geneNonzero, geneSum, geneMissing } = c.v;
        const plan = c.streams.X;
        const j = blockOf(c.S, a[0]);
        if (u >= geneUnitsOf(plan, j)) return;
        const high = geneUnitEnd(plan, j, u);
        for (let gene = geneUnitFirst(plan, j, u); gene < high; gene++) {
          let sum = 0;
          let nonzero = 0;
          let missing = 0;
          for (let e = ptr[gene - head[0]]; e < ptr[gene - head[0] + 1]; e++) {
            const value = val[e];
            if (value - value !== 0) missing++;
            else if (value !== 0) {
              sum += value;
              nonzero++;
            }
          }
          geneSum[gene] = sum;
          geneNonzero[gene] = nonzero;
          geneMissing[gene] = missing;
        }
      },
    },
    // Pass rows to scope rows, every number finished, and the medians of the cells' totals and genes.
    place: {
      units: () => 1,
      scratch: ['ordered', 'rowTopSum', 'sorted', 'placed'],
      sends: () => 0,
      partial: 3,
      writes: 'scattered',
      run(c) {
        const { S, v, params } = c;
        const { scopeRow, cellTotal, cellNonzero, cellMissing, familyTotal, topSum, heap, heapCount, geneNonzero, geneSum, geneMissing, sorted, ordered, rowTopSum: sums, placed } = v;
        const { totalCounts, logTotalCounts, genesByCounts, logGenesByCounts, cellsByCounts, meanCounts, logMeanCounts, pctDropout, geneTotal, logGeneTotal } = v;
        const widthF = Math.max(1, S.F);
        const widthP = Math.max(1, S.P);
        const byGenes = S.orientation === BY_GENES;
        let zeroCells = 0;
        for (let first = 0; first < S.n; first += PLACE_ROWS) {
          const end = Math.min(S.n, first + PLACE_ROWS);
          for (let row = first; row < end; row++) {
            const at = scopeRowOf(S, scopeRow, row);
            const total = cellTotal[row];
            const total32 = Math.fround(total);
            totalCounts[at] = total32;
            logTotalCounts[at] = log1pFloat32(total32);
            genesByCounts[at] = cellNonzero[row];
            logGenesByCounts[at] = log1p(cellNonzero[row]);
            if (total === 0) zeroCells++;
            if (byGenes && S.P > 0) {
              sumsOfLargest(heap, row * S.most, heapCount[row], S.G - cellNonzero[row] - cellMissing[row], params.tops, sorted, sums, 0);
              // scanpy's share: the sum over the total, then a hundredth (0/0, a cell with no count, is NaN, made the
              // quiet NaN as the output leaves the engine: `../engine/handoff.js`).
              for (let t = 0; t < S.P; t++) placed[(row - first) * S.P + t] = (sums[t] / total) * 100;
            }
            ordered[row] = total32;
          }
          // By genes, the run's shares, made a row at a time, to their outputs an output at a time.
          if (byGenes) {
            for (let t = 0; t < S.P; t++) {
              const out = v[pctTopOf(t)];
              for (let row = first; row < end; row++) out[scopeRowOf(S, scopeRow, row)] = placed[(row - first) * S.P + t];
            }
          }
        }
        // By cells, each share from the sums the rows' units made, an output at a time.
        if (!byGenes) {
          for (let t = 0; t < S.P; t++) {
            const out = v[pctTopOf(t)];
            for (let row = 0; row < S.n; row++) out[scopeRowOf(S, scopeRow, row)] = (topSum[row * widthP + t] / cellTotal[row]) * 100;
          }
        }
        // Each family's total, its log1p and its share, a family at a time.
        for (let f = 0; f < S.F; f++) {
          const out = v[FAMILY_TOTAL[f]];
          const logOut = v[LOG_FAMILY_TOTAL[f]];
          const pctOut = v[PCT_FAMILY[f]];
          for (let row = 0; row < S.n; row++) {
            const at = scopeRowOf(S, scopeRow, row);
            const familyTotal32 = Math.fround(familyTotal[row * widthF + f]);
            out[at] = familyTotal32;
            logOut[at] = log1pFloat32(familyTotal32);
            // scanpy divides the float32 columns: a float32 quotient, then a float32 product.
            pctOut[at] = Math.fround(Math.fround(familyTotal32 / Math.fround(cellTotal[row])) * 100);
          }
        }
        c.part[0] = medianInPlace(ordered, S.n);
        for (let row = 0; row < S.n; row++) ordered[row] = cellNonzero[row];
        c.part[1] = medianInPlace(ordered, S.n);
        c.part[2] = zeroCells;
        for (let g = 0; g < S.G; g++) {
          const cells = S.n - geneMissing[g];
          const mean = geneSum[g] / cells;
          cellsByCounts[g] = geneNonzero[g];
          meanCounts[g] = mean;
          logMeanCounts[g] = log1p(mean);
          pctDropout[g] = (1 - geneNonzero[g] / cells) * 100;
          const total32 = Math.fround(geneSum[g]);
          geneTotal[g] = total32;
          logGeneTotal[g] = log1pFloat32(total32);
        }
      },
    },
  },
  *plan(S) {
    const [read, perGene] = S.orientation === BY_CELLS ? ['rows', 'gsum'] : ['cells', 'genes'];
    // A call's answer is the plan's until its next call: what the summary keeps of the census is copied.
    const marked = S.F > 0 ? Array.from(yield ['census']) : [];
    // A plan keeps its numbers in plain numbers: a buffer it made would wait for its worker's collector.
    const counted = ENTRY_COUNTERS.map(() => 0);
    for (let j = 0; j < S.blocks; j++) {
      const kinds = yield [read, j];
      for (let i = 0; i < counted.length; i++) counted[i] += kinds[i];
      yield [perGene, j];
    }
    if (S.orientation === BY_GENES) for (const owned of QC_GATHERED) yield ['gather', owned];
    const [medianTotal, medianGenes, zeroCells] = yield ['place'];
    const [counts, nonFinite, negative, nonInteger] = counted;
    const summary = {
      cells: S.n, genes: S.G, entries: counts + nonFinite + negative + nonInteger, nonFinite, negative, nonInteger,
      medianTotal, medianGenes, zeroCells,
    };
    for (let f = 0; f < S.F; f++) summary[`familyGenes${f}`] = marked[f];
    return { summary };
  },
  work: S => [
    // Each gene's families marked, counted by family.
    { phase: 'census', count: S.F > 0 ? S.G * S.F : 0, calls: S.F > 0 ? 1 : 0 },
    { phase: S.orientation === BY_GENES ? 'cells' : 'rows', count: S.entries, calls: S.blocks },
    { phase: S.orientation === BY_GENES ? 'genes' : 'gsum', count: S.entries, calls: S.blocks },
    { phase: 'place', count: S.n * (1 + S.P + S.F) + S.G, calls: 1 },

    // By cells the per-cell numbers are state, which no gather moves.
    ...(S.orientation === BY_GENES ? QC_GATHERED.map(buffer => ({ exchange: 'gather', buffer, count: 1 })) : []),
  ],
  // One worker's nanoseconds for one count of each phase's work, as one of a gang of every worker the pool runs takes
  // it (the gang's time a count, times its workers), for a price before this machine has run the program: the
  // geometric mean of what Suo and the PBMC, the datasets of workflow 1 at either end of its sizes, measured in
  // Chromium, so the first price of either is off by the same factor at most; a phase only one of them reaches, its
  // own (developer doc 40, the engine and the worker gang). The first run's own rates take their place.
  rates: {
    shared: { census: 21, rows: 29, gsum: 13, cells: 45, genes: 4.5, place: 89 },
    handed: { census: 67, rows: 43, gsum: 21, cells: 62, genes: 11, place: 94 },
  },
  examples: [
    {
      name: 'every cell and gene, the default shares and three families',
      params: { tops: [20], families: 3 },
      inputs: rng => ({
        X: streamOfMatrix(exampleCounts(rng, { rows: 130, genes: 37, density: 0.4 }), { slotEntries: 400, unitEntries: 60 }),
        scopeRow: new Uint32Array(0),
        families: Uint8Array.from({ length: 37 }, (_, gene) => (gene < 4 ? 1 : gene < 9 ? 2 : gene === 30 ? 5 : 0)),
      }),
    },
    {
      name: 'a shuffled scope, an empty cell, an empty gene, ties among the largest, and shares past the genes',
      params: { tops: [1, 2, 5, 50], families: 1 },
      inputs: rng => {
        const matrix = exampleCounts(rng, { rows: 150, genes: 12, density: 0.5, dropRows: [7, 149], dropGenes: [4] });
        const scope = Int32Array.from({ length: 150 }, (_, row) => row).filter(row => row % 5 !== 2);
        for (let i = scope.length - 1; i > 0; i--) {
          const k = rng.below(i + 1);
          [scope[i], scope[k]] = [scope[k], scope[i]];
        }
        return {
          X: streamOfMatrix(matrix, { scope, slotEntries: 40, unitEntries: 10 }),
          scopeRow: passOrderOf(scope).scopeRow,
          families: Uint8Array.from({ length: 12 }, (_, gene) => (gene % 3 === 0 ? 1 : 0)),
        };
      },
    },
    {
      name: 'values that are not counts: negative, fractional, missing and infinite, fewer cells than a grain',
      params: { tops: [2, 3], families: 2 },
      inputs: rng => ({
        X: streamOfMatrix(exampleCounts(rng, { rows: 20, genes: 9, density: 0.6, values: { 2: -3, 5: 0.5, 8: NaN, 11: Infinity, 13: 2.25, 17: -0.5, 21: -7 } }), { slotEntries: 12 }),
        scopeRow: new Uint32Array(0),
        families: Uint8Array.from({ length: 9 }, (_, gene) => (gene === 1 ? 3 : gene === 5 ? 2 : 0)),
      }),
    },
    {
      name: 'real values read as stored, no share and no family',
      params: { tops: [], families: 0 },
      inputs: rng => ({
        X: streamOfMatrix(exampleCounts(rng, { rows: 100, genes: 16, density: 0.3, real: true }), { slotEntries: 100, unitEntries: 30 }),
        scopeRow: new Uint32Array(0),
        families: new Uint8Array(0),
      }),
    },
    {
      name: 'no cell',
      params: { tops: [20], families: 1 },
      inputs: rng => ({
        X: streamOfMatrix(exampleCounts(rng, { rows: 0, genes: 5, density: 0.5 })),
        scopeRow: new Uint32Array(0),
        families: Uint8Array.of(1, 0, 0, 0, 1),
      }),
    },
  ],
});
