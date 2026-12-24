/**
 * @fileoverview Each gene's sums in each type of cell, from the matrix read
 * once: what a table of ligands and receptors is made of before any label is
 * shuffled (`../interaction-scores.js`).
 *
 * For each gene asked for (`genes`) and each type: the sum of its values,
 * the cells with a value that is not zero, and the sum of `expm1` of its
 * values (the mean of what the logarithm was taken of is a fold change's:
 * scanpy's rule); and over all typed cells the sum of its squares. Over the
 * whole matrix: the sum of every value of the typed cells, and how many
 * genes hold a value. A cell may be given and be of no type counted (a type
 * of too few cells): it says which genes hold a value, and adds to no sum.
 *
 * Every sum is one float64 sum in ascending pass row from +0, a gene's own,
 * and the matrix's is the genes' sums added in their order, so a matrix
 * stored by cells and the same one stored by genes give the same bits,
 * however it is cut. By cells a unit owns a run of genes and finds them in
 * every row; by genes a unit reads each of its genes whole. A value that is
 * not finite adds nothing and is counted, as is a negative one (`expm1` and
 * a share of a sum mean nothing of a z-score), for the caller to refuse.
 *
 * Inputs: `scopeRow` (u32, one a pass row, or none), `totals` (f64, one a
 * cell, normalised values only: `../pass/values.js`), `codes` (i32 at scope
 * rows: a cell's label; −1 for a cell that is not given, whose entries are
 * not read), `typeOfCode` (i32, one a label: the type `0 … types − 1` its
 * cells count as; any other number for a label of no type counted), `genes`
 * (i32: positions in the stream's genes, ascending and distinct). Params:
 * `types`, `values` and what they need. Outputs, a row of `types` a gene
 * asked for: `sum` (f64), `cells` (i32), `raised` (f64); one a gene asked
 * for, `squares` (f64) and `given` (i32: the cells given, of a type or not,
 * with a value); one a type, `size` (i32: its cells); and `facts` (f64, by
 * `TYPE_FACTS`), which the summary says by name: `typed` (the cells of a
 * type), `total` (the matrix's sum over them), `genes` (the genes a cell
 * given has a value of), `nonFinite`, `negative` (entries).
 *
 * @module numerics/programs/type-sums
 */

import { ContractError } from '../../utils/errors.js';
import { formatCountOf } from '../../utils/format-units.js';
import { expm1 } from '../det-math.js';
import { typeOfLabel } from '../interaction-scores.js';
import { exampleCounts, firstAtOrAfter, passOrderOf, streamOfMatrix } from '../pass/blocks.js';
import { BY_CELLS } from '../pass/cuts.js';
import { geneRunEnd, geneRunFirst, grainEnd, grainFirst, grainsOf } from '../pass/grain.js';
import {
  blockOf, geneRunReads, geneUnitEnd, geneUnitFirst, geneUnitReads, geneUnitsOf, scopeRowOf, streamBuffers, streamShape,
} from '../pass/stream.js';
import { FACTORS_PHASE, TRANSFORMED_ENTRY, factorsWork, passValueOf, valuesBuffers, valuesShape } from '../pass/values.js';
import { defineProgram } from '../program.js';

/** @returns {never} */
function refuse(code, words) {
  throw new ContractError(code, `Program 'type-sums': ${words}`);
}

/** What the output `facts` holds, in its order. */
export const TYPE_FACTS = Object.freeze(['typed', 'total', 'genes', 'nonFinite', 'negative']);

/** The counters the units that read the entries hand back: those that are not finite, and those below zero. */
const NON_FINITE = 0;
const NEGATIVE = 1;

/** The type of a pass row that is given and of no type counted (`typeOfLabel`), and of one that is not given. */
const OF_NO_TYPE = -1;
const NOT_GIVEN = -2;

/**
 * Entry `e` of the block, a value of pass row `row`, added to its gene's
 * sums: row `at` of the five arrays. `asked`: 1 where the gene is one whose
 * other sums are wanted too.
 */
function addEntry(c, e, row, asked, at, sum, cells, raised, squares, given) {
  const { S, v } = c;
  const type = v.typeOf[row];
  if (type === NOT_GIVEN) return;
  const value = passValueOf(c, e, row);
  if (value - value !== 0) {
    c.part[NON_FINITE]++;
    return;
  }
  if (value === 0) return;
  if (value < 0) c.part[NEGATIVE]++;
  given[at]++;
  if (type === OF_NO_TYPE) return;
  const cell = at * S.types + type;
  sum[cell] += value;
  cells[cell]++;
  if (asked === 0) return;
  raised[cell] += expm1(value);
  squares[at] += value * value;
}

/** Tell `into` that a unit writes the sums of the stream's genes `[from, to)`. */
function writeGenes(into, S, from, to) {
  into.write('typeSum', from * S.types, to * S.types);
  into.write('typeCells', from * S.types, to * S.types);
  into.write('typeRaised', from * S.types, to * S.types);
  into.write('squareSum', from, to);
  into.write('anyCells', from, to);
}

/** By cells a gene's sums are its run's own; by genes each is made whole by the call that reads the gene. */
const geneState = (S, type, width) => {
  if (S.orientation !== BY_CELLS) return { type, length: S.G * width, role: 'state' };
  const row = S.genesAUnit * width;
  return { type, length: S.geneUnits * row, role: 'state', owned: { by: S.geneUnits, row } };
};

/** The state a gene's sums are in. */
const SUMS = Object.freeze(['typeSum', 'typeCells', 'typeRaised', 'squareSum', 'anyCells']);

/**
 * By genes, the sums of the gene a unit is at: a worker's own memory, so workers at neighbouring genes do not write to
 * one cache line at every entry.
 */
const GENE_SUMS = Object.freeze(['ownSum', 'ownCells', 'ownRaised', 'ownSquares', 'ownGiven']);

const geneScratch = (S, type, width) => ({ type, length: S.orientation === BY_CELLS ? 0 : width, role: 'scratch' });

export const TYPE_SUMS = defineProgram({
  id: 'type-sums',
  wasm: false,
  streams: { X: { traversals: () => 1 } },

  shape(params, lengths, { X }) {
    const pass = streamShape(X, lengths, refuse);
    const read = valuesShape(params, X, lengths, refuse);
    const { types } = params;
    if (!Number.isSafeInteger(types) || types < 1) refuse('type-sums-types', `types is how many types of cells there are, 1 or more, not ${String(types)}.`);
    if (lengths.codes !== X.rows) refuse('type-sums-codes-length', `codes holds ${formatCountOf(lengths.codes, 'value')}: one a cell (${X.rows}).`);
    if (lengths.genes > X.genes) refuse('type-sums-genes-outside', `genes asks for the sums of ${formatCountOf(lengths.genes, 'gene')}, of a stream of ${X.genes}.`);
    return { ...pass, ...read, types, labels: lengths.typeOfCode, K: lengths.genes, grains: grainsOf(X.rows) };
  },

  buffers: S => ({
    // What later steps read comes first: it lies low, and what this step works in leaves no hole under it when given back.
    sum: { type: 'f64', length: S.K * S.types, role: 'output' },
    cells: { type: 'i32', length: S.K * S.types, role: 'output' },
    raised: { type: 'f64', length: S.K * S.types, role: 'output' },
    squares: { type: 'f64', length: S.K, role: 'output' },
    given: { type: 'i32', length: S.K, role: 'output' },
    size: { type: 'i32', length: S.types, role: 'output' },
    facts: { type: 'f64', length: TYPE_FACTS.length, role: 'output' },
    ...streamBuffers(S, 'X'),
    ...valuesBuffers(S),
    codes: { type: 'i32', length: S.n, role: 'input' },
    typeOfCode: { type: 'i32', length: S.labels, role: 'input' },
    genes: { type: 'i32', length: S.K, role: 'input' },
    // By pass row: the cell's type, `OF_NO_TYPE` or `NOT_GIVEN`.
    typeOf: { type: 'i32', length: S.n, role: 'state' },
    // By the stream's gene: 1 where it is asked for.
    wanted: { type: 'u8', length: S.G, role: 'state' },
    // By the stream's gene, a type an element.
    typeSum: geneState(S, 'f64', S.types),
    typeCells: geneState(S, 'i32', S.types),
    typeRaised: geneState(S, 'f64', S.types),
    // By the stream's gene.
    squareSum: geneState(S, 'f64', 1),
    anyCells: geneState(S, 'i32', 1),
    ownSum: geneScratch(S, 'f64', S.types),
    ownCells: geneScratch(S, 'i32', S.types),
    ownRaised: geneScratch(S, 'f64', S.types),
    ownSquares: geneScratch(S, 'f64', 1),
    ownGiven: geneScratch(S, 'i32', 1),
  }),

  phases: {
    factors: FACTORS_PHASE,
    // Each pass row's type.
    types: {
      units: S => S.grains,
      scratch: [],
      sends: (S, b) => b.typeOf,
      writes: (S, a, u, P, into) => into.write('typeOf', grainFirst(S, u), grainEnd(S, u)),
      run(c, u) {
        const { S, v } = c;
        const { codes, typeOfCode, scopeRow, typeOf } = v;
        const to = grainEnd(S, u);
        for (let row = grainFirst(S, u); row < to; row++) {
          const code = codes[scopeRowOf(S, scopeRow, row)];
          typeOf[row] = code < 0 ? NOT_GIVEN : typeOfLabel(code, typeOfCode, S.types);
        }
      },
    },
    // The genes asked for, marked. Answers those outside the stream or not after the one before them.
    want: {
      units: () => 1,
      scratch: [],
      partial: 1,
      sends: (S, b) => b.wanted,
      writes: (S, a, u, P, into) => into.write('wanted', 0, S.G),
      run(c) {
        const { genes, wanted } = c.v;
        for (let k = 0; k < genes.length; k++) {
          if (genes[k] >= 0 && genes[k] < c.S.G && (k === 0 || genes[k] > genes[k - 1])) wanted[genes[k]] = 1;
          else c.part[0]++;
        }
      },
    },
    // By cells: unit u owns a run of genes and adds their entries in every row of the block, in order.
    runs: {
      stream: 'X',
      reads: (S, a, u, P, into) => geneRunReads(S, u, into),
      owns: SUMS,
      units: S => S.geneUnits,
      scratch: [],
      partial: 2,
      sends: () => 0,
      writes: (S, a, u, P, into) => writeGenes(into, S, geneRunFirst(S, u), geneRunEnd(S, u)),
      run(c, u) {
        const { head, ptr, minor, wanted, typeSum, typeCells, typeRaised, squareSum, anyCells } = c.v;
        const low = geneRunFirst(c.S, u);
        const high = geneRunEnd(c.S, u);
        // Every sum is cut alike: the same first gene.
        const held = c.from.anyCells;
        for (let row = 0; row < head[1] - head[0]; row++) {
          const end = ptr[row + 1];
          for (let e = firstAtOrAfter(minor, ptr[row], end, low); e < end && minor[e] < high; e++) {
            addEntry(c, e, head[0] + row, wanted[minor[e]], minor[e] - held, typeSum, typeCells, typeRaised, squareSum, anyCells);
          }
        }
      },
    },
    // By genes: unit u walks the genes of its gene unit, each one's entries in ascending pass row.
    genes: {
      stream: 'X',
      reads: (S, a, u, P, into) => geneUnitReads(S, a, u, P.X, into),
      units: S => S.blockUnits,
      scratch: GENE_SUMS,
      partial: 2,
      sends: (S, b) => Math.min(b.typeSum + b.typeCells + b.typeRaised + b.squareSum + b.anyCells, S.blockMajors * (20 * S.types + 12)),
      weight: (S, a, u, P) => {
        const j = blockOf(S, a[0]);
        return u < geneUnitsOf(P.X, j) ? geneUnitEnd(P.X, j, u) - geneUnitFirst(P.X, j, u) : 0;
      },
      writes: (S, a, u, P, into) => {
        const j = blockOf(S, a[0]);
        if (u < geneUnitsOf(P.X, j)) writeGenes(into, S, geneUnitFirst(P.X, j, u), geneUnitEnd(P.X, j, u));
      },
      run(c, u, a) {
        const { S, v } = c;
        const { head, ptr, minor, wanted, ownSum, ownCells, ownRaised, ownSquares, ownGiven } = v;
        const { types } = S;
        const plan = c.streams.X;
        const j = blockOf(S, a[0]);
        if (u >= geneUnitsOf(plan, j)) return;
        const high = geneUnitEnd(plan, j, u);
        for (let gene = geneUnitFirst(plan, j, u); gene < high; gene++) {
          for (let type = 0; type < types; type++) {
            ownSum[type] = 0;
            ownCells[type] = 0;
            ownRaised[type] = 0;
          }
          ownSquares[0] = 0;
          ownGiven[0] = 0;
          const to = ptr[gene - head[0] + 1];
          for (let e = ptr[gene - head[0]]; e < to; e++) addEntry(c, e, minor[e], wanted[gene], 0, ownSum, ownCells, ownRaised, ownSquares, ownGiven);
          for (let type = 0; type < types; type++) {
            v.typeSum[gene * types + type] = ownSum[type];
            v.typeCells[gene * types + type] = ownCells[type];
            v.typeRaised[gene * types + type] = ownRaised[type];
          }
          v.squareSum[gene] = ownSquares[0];
          v.anyCells[gene] = ownGiven[0];
        }
      },
    },
    // The genes asked for into their rows, each type's cells, and the facts of the matrix: a[0] and a[1] are the entries
    // that are not finite and those below zero. Answers the facts.
    place: {
      units: () => 1,
      scratch: [],
      sends: () => 0,
      partial: TYPE_FACTS.length,
      writes: 'scattered',
      run(c, u, a) {
        const { S, v } = c;
        const { types } = S;
        let total = 0;
        let genes = 0;
        for (let gene = 0; gene < S.G; gene++) {
          let sum = 0;
          for (let type = 0; type < types; type++) sum += v.typeSum[gene * types + type];
          total += sum;
          if (v.anyCells[gene] > 0) genes++;
        }
        for (let k = 0; k < S.K; k++) {
          const gene = v.genes[k];
          for (let type = 0; type < types; type++) {
            v.sum[k * types + type] = v.typeSum[gene * types + type];
            v.cells[k * types + type] = v.typeCells[gene * types + type];
            v.raised[k * types + type] = v.typeRaised[gene * types + type];
          }
          v.squares[k] = v.squareSum[gene];
          v.given[k] = v.anyCells[gene];
        }
        let typed = 0;
        for (let row = 0; row < S.n; row++) {
          if (v.typeOf[row] < 0) continue;
          v.size[v.typeOf[row]]++;
          typed++;
        }
        c.part[0] = typed;
        c.part[1] = total;
        c.part[2] = genes;
        c.part[3] = a[0];
        c.part[4] = a[1];
        for (let at = 0; at < TYPE_FACTS.length; at++) v.facts[at] = c.part[at];
      },
    },
  },

  *plan(S) {
    if (S.normalize === 1) yield ['factors'];
    yield ['types'];
    const [misplaced] = yield ['want'];
    if (misplaced > 0) refuse('type-sums-genes-order', `genes names positions of the stream's genes, ascending and distinct; ${misplaced} of ${S.K} are not.`);
    const read = S.orientation === BY_CELLS ? 'runs' : 'genes';
    let nonFinite = 0;
    let negative = 0;
    for (let j = 0; j < S.blocks; j++) {
      const counted = yield [read, j];
      nonFinite += counted[NON_FINITE];
      negative += counted[NEGATIVE];
    }
    if (S.orientation === BY_CELLS) for (const name of SUMS) yield ['gather', name];
    const facts = yield ['place', nonFinite, negative];
    return { summary: Object.fromEntries(TYPE_FACTS.map((name, at) => [name, facts[at]])) };
  },

  work: S => [
    factorsWork(S),
    { phase: 'types', count: S.n, calls: 1 },
    { phase: 'want', count: S.K, calls: 1 },
    { phase: S.orientation === BY_CELLS ? 'runs' : 'genes', count: S.entries * (S.transform === 1 ? TRANSFORMED_ENTRY : 1), calls: S.blocks },
    { phase: 'place', count: S.G * S.types + S.n, calls: 1 },
    ...(S.orientation === BY_CELLS ? SUMS.map(buffer => ({ exchange: 'gather', buffer, count: 1 })) : []),
  ],
  rates: {
    shared: { factors: 75, types: 40, want: 50, runs: 55, genes: 32, place: 12 },
    handed: { factors: 150, types: 130, want: 50, runs: 70, genes: 40, place: 32 },
  },

  examples: [
    {
      name: 'cells of three types, of a type left out and not given, some genes asked for, an empty gene',
      params: { types: 3, values: 'stored' },
      inputs: rng => ({
        X: streamOfMatrix(exampleCounts(rng, { rows: 170, genes: 31, density: 0.2, dropGenes: [9] }), { slotEntries: 200, unitEntries: 40 }),
        scopeRow: new Uint32Array(0),
        totals: new Float64Array(0),
        // The labels are not in the types' order, and the second is of too few cells to count.
        codes: Int32Array.from({ length: 170 }, (_, cell) => (cell % 7 === 3 ? -1 : cell % 11 === 5 ? 1 : [3, 0, 2][cell % 3])),
        typeOfCode: Int32Array.of(1, -1, 2, 0),
        genes: Int32Array.of(0, 4, 9, 10, 30),
      }),
    },
    {
      name: 'normalised logged values of a shuffled scope, every gene asked for',
      params: { types: 4, values: 'normalized_log1p', targetSum: 1e4 },
      inputs: rng => {
        const matrix = exampleCounts(rng, { rows: 150, genes: 12, density: 0.5, dropRows: [7] });
        const scope = Int32Array.from({ length: 150 }, (_, row) => row).filter(row => row % 5 !== 2);
        for (let i = scope.length - 1; i > 0; i--) {
          const k = rng.below(i + 1);
          [scope[i], scope[k]] = [scope[k], scope[i]];
        }
        return {
          X: streamOfMatrix(matrix, { scope, slotEntries: 60, unitEntries: 10 }),
          scopeRow: passOrderOf(scope).scopeRow,
          totals: Float64Array.from(scope, (row, at) => (at === 11 ? 0 : 20 + (row % 9))),
          codes: Int32Array.from(scope, row => row % 4),
          typeOfCode: Int32Array.of(0, 1, 2, 3),
          genes: Int32Array.from({ length: 12 }, (_, gene) => gene),
        };
      },
    },
    {
      name: 'values below zero and not finite, one type, no gene asked for',
      params: { types: 1, values: 'stored' },
      inputs: rng => ({
        X: streamOfMatrix(exampleCounts(rng, { rows: 40, genes: 9, density: 0.6, values: { 2: -3, 5: NaN, 8: Infinity, 11: -0.5 } }), { slotEntries: 30 }),
        scopeRow: new Uint32Array(0),
        totals: new Float64Array(0),
        codes: new Int32Array(40),
        typeOfCode: new Int32Array(1),
        genes: new Int32Array(0),
      }),
    },
    {
      name: 'logged values rescaled to another total',
      params: { types: 2, values: 'rescaled_log1p', scale: 2.5 },
      inputs: rng => ({
        X: streamOfMatrix(exampleCounts(rng, { rows: 70, genes: 8, density: 0.4, real: true }), { slotEntries: 90, unitEntries: 20 }),
        scopeRow: new Uint32Array(0),
        totals: new Float64Array(0),
        codes: Int32Array.from({ length: 70 }, (_, cell) => cell % 2),
        typeOfCode: Int32Array.of(0, 1),
        genes: Int32Array.of(1, 2, 7),
      }),
    },
  ],
});
