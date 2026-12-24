/**
 * @fileoverview The moments of each gene in each stratum of the cells, in
 * one traversal of the matrix: what ComBat's lines are made of
 * (`combat-lines.js`), which never reads a cell again.
 *
 * A **stratum** is the cells of one batch and one combination of the fields
 * kept (`stratumOf`: a cell's, by its code). The values are made as the
 * components' are (`pca-krylov.js`: `log1p` of the counts scaled to
 * `targetSum`, float32, or `stored`), and a cell whose total is not known is
 * left out, as there. Of each gene and stratum:
 *
 * - `mean`: its values' mean over the stratum's cells, those of no entry
 *   included as 0;
 * - `square`: the sum of their squared deviations from it (0 or more).
 *
 * Each is of one sum of the values and one of their squares in ascending
 * pass row, so a matrix read by cells and the same one read by genes give
 * the same bits. **Where every cell of a stratum holds the same value the
 * two are exact**, the value and 0: a rounded sum would leave a gene that
 * never varies a spread of its rounding, and ComBat divides by the spread.
 *
 * Inputs: `totals` (f64 at scope rows; `log1p` only), `stratumOf` (i32 at
 * scope rows, each below `strata`), `scopeRow` (u32, one a pass row, or
 * none), the stream `X` over the selected genes. Outputs: `mean`, `square`
 * (f64, a gene's strata together), `cells` (f64, each stratum's cells with a
 * total). Values that are not counts, or stored ones that are not finite,
 * end the run after the traversal, with every number of `cells` NaN: the
 * step after it has nothing to make lines of, and ends too.
 *
 * @module numerics/programs/combat-moments
 */

import { formatCountOf } from '../../utils/format-units.js';
import { cellFactor, transformValue } from '../expression-values.js';
import { exampleCounts, firstAtOrAfter, passOrderOf, streamOfMatrix } from '../pass/blocks.js';
import { BY_CELLS, BY_GENES } from '../pass/cuts.js';
import { geneRunEnd, geneRunFirst, grainEnd, grainFirst, grainsOf } from '../pass/grain.js';
import { addEntryKinds, ENTRY_COUNTERS, notCounts } from '../pass/kinds.js';
import {
  blockOf, geneRunReads, geneUnitEnd, geneUnitFirst, geneUnitReads, geneUnitsOf, scopeRowOf, streamBuffers, streamShape,
} from '../pass/stream.js';
import { defineProgram } from '../program.js';
import { ContractError } from '../../utils/errors.js';

/** The values the moments are of, by the name a method resolves. */
const MOMENT_VALUES = Object.freeze(['log1p', 'stored']);
const LOG1P = 0;

/** Tell `into` that a unit writes the sums of the genes `[from, to)`, every stratum's. */
function writeGenes(S, from, to, into) {
  into.write('sum', from * S.C, to * S.C);
  into.write('squares', from * S.C, to * S.C);
  into.write('entries', from * S.C, to * S.C);
  into.write('first', from * S.C, to * S.C);
  into.write('varies', from * S.C, to * S.C);
}

/** Bytes of a gene's sums in one stratum: two float64, a count, a float32 and a flag. */
const SUM_BYTES = 2 * 8 + 4 + 4 + 1;

/** Add one cell's value `x` to its gene's sums at `at`; a zero is a cell of no entry. */
function addValue(v, at, x) {
  if (x === 0) return;
  if (v.entries[at] === 0) v.first[at] = x;
  else if (x !== v.first[at]) v.varies[at] = 1;
  v.entries[at]++;
  v.sum[at] += x;
  v.squares[at] += x * x;
}

export const COMBAT_MOMENTS = defineProgram({
  id: 'combat-moments',
  wasm: false,
  streams: { X: { traversals: () => 1 } },
  shape: (params, lengths, { X }) => {
    const refuse = (code, message) => {
      throw new ContractError(code, `Program 'combat-moments': ${message}`);
    };
    const values = MOMENT_VALUES.indexOf(params.values);
    if (values < 0) refuse('combat-moments-values', `values is one of ${MOMENT_VALUES.join(', ')}, not ${String(params.values)}.`);
    const { strata: C } = params;
    if (!Number.isSafeInteger(C) || C < 1) refuse('combat-moments-strata', `strata is how many strata the cells are of, 1 or more, not ${String(C)}.`);
    if (values === LOG1P && !(params.targetSum > 0)) refuse('combat-moments-target-sum', `values 'log1p' scale each cell to a target sum above 0, not ${String(params.targetSum)}.`);
    const n = X.rows;
    const totals = values === LOG1P ? n : 0;
    if (lengths.totals !== totals) refuse('combat-moments-totals-length', `totals holds ${formatCountOf(lengths.totals, 'value')}: ${totals === 0 ? 'none for stored values' : `one a cell (${n})`}.`);
    if (lengths.stratumOf !== n) refuse('combat-moments-stratum-of-length', `stratumOf holds ${formatCountOf(lengths.stratumOf, 'value')}: one a cell (${n}).`);
    return { ...streamShape(X, lengths, refuse), C, values, estimated: params.estimated === true ? 1 : 0, grains: grainsOf(n) };
  },
  buffers: S => {
    const slots = S.G * S.C;
    return {
      ...streamBuffers(S, 'X'),
      totals: { type: 'f64', length: S.values === LOG1P ? S.n : 0, role: 'input' },
      stratumOf: { type: 'i32', length: S.n, role: 'input' },
      // By pass row: the cell's factor (1 for stored values), NaN for a cell left out; its stratum.
      cell: { type: 'f64', length: S.n, role: 'state' },
      rowStratum: { type: 'i32', length: S.n, role: 'state' },
      known: { type: 'f64', length: S.C, role: 'state' },
      // By gene, its strata together: the sum of its values and of their squares, how many are not 0, the first of them
      // and whether another differs from it.
      sum: { type: 'f64', length: slots, role: 'state' },
      squares: { type: 'f64', length: slots, role: 'state' },
      entries: { type: 'u32', length: slots, role: 'state' },
      first: { type: 'f32', length: slots, role: 'state' },
      varies: { type: 'u8', length: slots, role: 'state' },
      mean: { type: 'f64', length: slots, role: 'output', over: 'sum' },
      square: { type: 'f64', length: slots, role: 'output', over: 'squares' },
      cells: { type: 'f64', length: S.C, role: 'output', over: 'known' },
    };
  },
  phases: {
    // Each pass row's factor and stratum.
    factors: {
      units: S => S.grains,
      scratch: [],
      sends: (S, b) => b.cell + b.rowStratum,
      writes: (S, a, u, P, into) => {
        into.write('cell', grainFirst(S, u), grainEnd(S, u));
        into.write('rowStratum', grainFirst(S, u), grainEnd(S, u));
      },
      run(c, u) {
        const { S, params, v } = c;
        const to = grainEnd(S, u);
        for (let row = grainFirst(S, u); row < to; row++) {
          const at = scopeRowOf(S, v.scopeRow, row);
          v.cell[row] = S.values === LOG1P ? cellFactor(v.totals[at], params.targetSum) : 1;
          v.rowStratum[row] = v.stratumOf[at];
        }
      },
    },
    // By cells: unit u owns a run of genes and adds their values in every row of the block.
    momentRows: {
      stream: 'X',
      reads: (S, a, u, P, into) => geneRunReads(S, u, into),
      units: S => (S.orientation === BY_CELLS ? S.geneUnits : 0),
      scratch: [],
      sends: S => SUM_BYTES * S.G * S.C,
      partial: ENTRY_COUNTERS.length,
      writes: (S, a, u, P, into) => writeGenes(S, geneRunFirst(S, u), geneRunEnd(S, u), into),
      run(c, u) {
        const { S, v } = c;
        const { head, ptr, minor, val, cell, rowStratum } = v;
        const low = geneRunFirst(S, u);
        const high = geneRunEnd(S, u);
        const log1p = S.values === LOG1P;
        for (let row = 0; row < head[1] - head[0]; row++) {
          const end = ptr[row + 1];
          const from = firstAtOrAfter(minor, ptr[row], end, low);
          let to = from;
          while (to < end && minor[to] < high) to++;
          addEntryKinds(c.part, 0, val, from, to, S.fractional);
          const factor = cell[head[0] + row];
          if (factor !== factor) continue;
          const stratum = rowStratum[head[0] + row];
          for (let e = from; e < to; e++) addValue(v, minor[e] * S.C + stratum, log1p ? transformValue(val[e], factor, true) : val[e]);
        }
      },
    },
    // By genes: unit u walks the genes of its gene unit, each one's entries in ascending pass row.
    momentGenes: {
      stream: 'X',
      reads: (S, a, u, P, into) => geneUnitReads(S, a, u, P.X, into),
      units: S => (S.orientation === BY_GENES ? S.blockUnits : 0),
      scratch: [],
      sends: S => SUM_BYTES * S.C * Math.min(S.G, S.blockMajors),
      partial: ENTRY_COUNTERS.length,
      weight: (S, a, u, P) => {
        const j = blockOf(S, a[0]);
        return u < geneUnitsOf(P.X, j) ? geneUnitEnd(P.X, j, u) - geneUnitFirst(P.X, j, u) : 0;
      },
      writes: (S, a, u, P, into) => {
        const j = blockOf(S, a[0]);
        if (u < geneUnitsOf(P.X, j)) writeGenes(S, geneUnitFirst(P.X, j, u), geneUnitEnd(P.X, j, u), into);
      },
      run(c, u, a) {
        const { S, v } = c;
        const j = blockOf(S, a[0]);
        if (u >= geneUnitsOf(c.streams.X, j)) return;
        const { head, ptr, minor, val, cell, rowStratum } = v;
        const log1p = S.values === LOG1P;
        const high = geneUnitEnd(c.streams.X, j, u);
        for (let gene = geneUnitFirst(c.streams.X, j, u); gene < high; gene++) {
          const from = ptr[gene - head[0]];
          const to = ptr[gene - head[0] + 1];
          addEntryKinds(c.part, 0, val, from, to, S.fractional);
          for (let e = from; e < to; e++) {
            const factor = cell[minor[e]];
            if (factor === factor) addValue(v, gene * S.C + rowStratum[minor[e]], log1p ? transformValue(val[e], factor, true) : val[e]);
          }
        }
      },
    },
    // Each stratum's cells with a total, or no number of them where the values cannot be computed from (`a[0]`).
    census: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.known,
      partial: 1,
      writes: (S, a, u, P, into) => into.write('known', 0, S.C),
      run(c, u, a) {
        const { S, v } = c;
        v.known.fill(a[0] === 1 ? NaN : 0);
        for (let row = 0; row < S.n; row++) {
          if (v.cell[row] !== v.cell[row]) continue;
          v.known[v.rowStratum[row]]++;
          c.part[0]++;
        }
      },
    },
    // Each gene's mean and squared deviations in each stratum, of its sums; exact where every cell holds one value.
    finish: {
      units: S => S.geneUnits,
      scratch: [],
      sends: (S, b) => b.sum + b.squares,
      writes: (S, a, u, P, into) => {
        into.write('sum', geneRunFirst(S, u) * S.C, geneRunEnd(S, u) * S.C);
        into.write('squares', geneRunFirst(S, u) * S.C, geneRunEnd(S, u) * S.C);
      },
      run(c, u) {
        const { S, v } = c;
        const { sum, squares, entries, first, varies, known } = v;
        for (let gene = geneRunFirst(S, u); gene < geneRunEnd(S, u); gene++) {
          for (let stratum = 0; stratum < S.C; stratum++) {
            const at = gene * S.C + stratum;
            const n = known[stratum];
            if (entries[at] === 0 || (varies[at] === 0 && entries[at] === n)) {
              sum[at] = entries[at] === 0 ? 0 : first[at];
              squares[at] = 0;
              continue;
            }
            const mean = sum[at] / n;
            sum[at] = mean;
            squares[at] = Math.max(0, squares[at] - n * mean * mean);
          }
        }
      },
    },
  },
  *plan(S) {
    yield ['factors'];
    const counted = ENTRY_COUNTERS.map(() => 0);
    for (let j = 0; j < S.blocks; j++) {
      const kinds = yield [S.orientation === BY_CELLS ? 'momentRows' : 'momentGenes', j];
      for (let i = 0; i < counted.length; i++) counted[i] += kinds[i];
    }
    const [, nonFinite, negative, nonInteger] = counted;
    const unreadable = S.values === LOG1P ? notCounts(counted, S.estimated === 1) : nonFinite;
    const [known] = yield ['census', unreadable > 0 ? 1 : 0];
    yield ['finish'];
    return { summary: { cells: S.n, noTotal: S.n - known, genes: S.G, strata: S.C, nonFinite, negative, nonInteger, notCounts: unreadable } };
  },
  work: S => [
    { phase: 'factors', count: S.n, calls: 1 },
    { phase: S.orientation === BY_CELLS ? 'momentRows' : 'momentGenes', count: S.entries, calls: S.blocks },
    { phase: 'census', count: S.n, calls: 1 },
    { phase: 'finish', count: S.G * S.C, calls: 1 },
  ],
  rates: {
    shared: { factors: 40, momentRows: 60, momentGenes: 60, census: 7, finish: 12 },
    handed: { factors: 100, momentRows: 60, momentGenes: 62, census: 10, finish: 25 },
  },
  examples: [
    {
      name: 'log1p of counts in four strata, a shuffled scope of some cells and some genes, cells of no total, a gene of one value',
      params: { values: 'log1p', targetSum: 1e4, strata: 4 },
      inputs: rng => {
        const matrix = exampleCounts(rng, { rows: 150, genes: 20, density: 0.35, dropRows: [9], dropGenes: [6] });
        const scope = Int32Array.from({ length: 150 }, (_, row) => (row * 77) % 150).filter(row => row % 7 !== 3);
        const totals = totalsOf(matrix, scope);
        totals[17] = NaN;
        totals[90] = NaN;
        return {
          X: streamOfMatrix(matrix, { scope, genes: Int32Array.from({ length: 20 }, (_, gene) => gene).filter(gene => gene % 5 !== 1), slotEntries: 120, unitEntries: 20 }),
          totals, stratumOf: Int32Array.from(scope, row => (row % 5 === 0 ? 3 : row % 3)), scopeRow: passOrderOf(scope).scopeRow,
        };
      },
    },
    {
      name: 'stored values in two strata, one of a single cell',
      params: { values: 'stored', strata: 2 },
      inputs: rng => ({
        X: streamOfMatrix(exampleCounts(rng, { rows: 90, genes: 12, density: 0.5, real: true }), { slotEntries: 90, unitEntries: 16 }),
        totals: new Float64Array(0), stratumOf: Int32Array.from({ length: 90 }, (_, row) => (row === 40 ? 1 : 0)), scopeRow: new Uint32Array(0),
      }),
    },
    {
      name: 'log1p of values that are not counts: no stratum has a number of cells',
      params: { values: 'log1p', targetSum: 1e4, strata: 2 },
      inputs: rng => {
        const matrix = exampleCounts(rng, { rows: 60, genes: 8, density: 0.5, values: { 3: 0.5, 9: -2 } });
        return {
          X: streamOfMatrix(matrix, { slotEntries: 60, unitEntries: 10 }),
          totals: totalsOf(matrix), stratumOf: Int32Array.from({ length: 60 }, (_, row) => row % 2), scopeRow: new Uint32Array(0),
        };
      },
    },
  ],
});

/** Each cell's total over every gene of `matrix`, at the rows `scope` names (every row by default). */
function totalsOf(matrix, scope = Int32Array.from({ length: matrix.rows }, (_, row) => row)) {
  const { indptr, values } = matrix.byRows;
  return Float64Array.from(scope, row => values.subarray(indptr[row], indptr[row + 1]).reduce((total, value) => total + value, 0));
}
