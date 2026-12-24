/**
 * @fileoverview What each cell uses of each gene program, and how much each
 * gene belongs to each: the last part of cNMF (Kotliar et al. 2019; MIT),
 * from the consensus programs (`program-consensus.js`) and the matrix read
 * as a stream of every gene, at each number of programs on its own.
 *
 * 1. **A first usage.** Each cell's counts of the selected genes, over the
 *    genes' standard deviations, are the least squares of the programs with
 *    no usage below 0 (`linalg/nnls.js`).
 * 2. **The programs over every gene.** With the values normalised to one
 *    total a cell: each gene's amount in each program is the least squares
 *    of its values on the usages put to sum 1 a cell, none below 0; its
 *    **score** is the least squares of its z-scores on the first usages, of
 *    either sign: how much a gene is above its mean where a program is used.
 * 3. **The usage** given is made again from those amounts over the selected
 *    genes, each gene over its standard deviation, so it is in shares of
 *    what a cell expresses, whatever its depth; put to sum 1 a cell. A cell
 *    of no value in the selected genes has none (NaN).
 *
 * The programs of a number are put in the order of the usage they carry,
 * the largest first, over the cells that have one.
 *
 * - **By cells** the matrix is read three times, a cell finished in its
 *   block. **By genes** each cell keeps one sum a program while the genes go
 *   by, for a part of the cells at a time (`../pass/parts.js`), twice, with
 *   one traversal between for the genes. Every sum of a cell adds its
 *   entries in ascending gene and every sum of a gene in ascending pass row,
 *   so the bytes are the same.
 *
 * What is summed over the usages is summed in the scope's order: of a file
 * that stores its cells in another, only each gene's sums are made in the
 * order they are read, which moves them by a rounding.
 *
 * A gene of one value in every cell has no score (NaN).
 *
 * Inputs: `selected` (i32, the stream's genes the programs were found in,
 * ascending), `consensus` (f64: by number, a row of the
 * selected genes a program), `deviation` (f64, what each selected gene was
 * divided by, 0 for one that never varies: `cell-rows`'), `sampleOf` (i32 at
 * scope rows: `0 … samples − 1`, else none; empty without samples),
 * `scopeRow` and `totals` (`../pass/`). Params: `components`, `samples`,
 * `values` (`stored` or `normalized`) and what they need.
 *
 * Outputs, each by number and in the order above: `usages` (f32, a row of
 * the programs a cell, at scope rows), `scores` (f32, a row of the programs
 * a gene), `share` (f64, a program's mean usage), `order` (i32: which of the
 * consensus programs of its number each is), `depth` (f64: the correlation
 * of a program's usage with the cells' totals; NaN with no totals),
 * `inSample` (f64, a row of the samples a program: how its usage lies over
 * them), `sampleCells` (f64, the cells of each sample that have a usage), and `error` (f64, one a number: the share of the squares of what
 * the programs were found in that they leave). Summary: `cells`, `genes`,
 * `selected`, `unused` (cells of no usage), `unscored` (genes of no score), and
 * `programs0`, `programs1`, … (each number of programs).
 *
 * @module numerics/programs/program-usages
 */

import { ContractError } from '../../utils/errors.js';
import { formatCountOf } from '../../utils/format-units.js';
import { nnlsInto, nnlsWorkLength } from '../linalg/nnls.js';
import { symmetricEigen, symmetricEigenValuesAt, symmetricEigenWorkLength } from '../linalg/sym-eigen.js';
import { exampleCounts, firstAtOrAfter, passOrderOf, streamOfMatrix } from '../pass/blocks.js';
import { BY_CELLS } from '../pass/cuts.js';
import { geneRunEnd, geneRunFirst, grainEnd, grainFirst } from '../pass/grain.js';
import { partEnd, partFirst, partPlace, partsOf } from '../pass/parts.js';
import {
  blockOf, geneRunReads, geneUnitEnd, geneUnitFirst, geneUnitReads, geneUnitsOf, grainOf, grainReads, PASS_ROWS_PHASE, passRowOf, passRowsBuffer,
  passRowsWork, rowUnitReads, streamBuffers, streamShape,
} from '../pass/stream.js';
import { FACTORS_PHASE, factorsWork, valuesBuffers, valuesShape } from '../pass/values.js';
import { defineProgram } from '../program.js';

/** The runs of cells whose usages' products are summed a unit each. */
const PAIR_RUNS = 64;

/** A direction the usages do not span: its share of the largest eigenvalue. */
const RANK_LEAST = 1e-12;

/** What solving a cell costs, and a gene, in entries read, for each program. */
const SOLVE = 40;

/** What is summed of a gene beside its products with the usages: its values, their squares, and its stored values' squares. */
const GENE_SUMS = 3;

/** The bytes of a stored entry's value in the stream. */
const STREAM_VALUE_BYTES = Float32Array.BYTES_PER_ELEMENT;

/** The first scope row of run `u` of the products' runs. */
const pairFirst = (S, u) => Math.min(S.n, u * Math.ceil(S.n / PAIR_RUNS));

/** What the programs' products a run takes: the first usages' and the shares', a square a number, and the usages' sums. */
const pairWidth = S => 2 * S.numbers * S.kMost * S.kMost + S.programs;

/**
 * The usages of pass row `row` from its products with the programs' weights
 * (`products[at …]`), each number's by its own programs, and one over their
 * sum, 0 where a cell uses none.
 */
function solveCell(c, products, at, row) {
  const { S, v, params } = c;
  const { grams, solved, work, usage, inverse } = v;
  const square = S.kMost * S.kMost;
  let before = 0;
  for (let number = 0; number < S.numbers; number++) {
    const k = params.components[number];
    nnlsInto(grams, number * square, k, products, at + before, solved, 0, work);
    let sum = 0;
    for (let p = 0; p < k; p++) {
      const value = Math.fround(solved[p]);
      usage[row * S.programs + before + p] = value;
      sum += value;
    }
    inverse[row * S.numbers + number] = sum > 0 ? 1 / sum : 0;
    before += k;
  }
}

/** Tell `into` the usages of pass rows `[from, to)`. */
function writesUsage(into, S, from, to) {
  into.write('usage', from * S.programs, to * S.programs);
  into.write('inverse', from * S.numbers, to * S.numbers);
}

/** The bytes of the usages of `rows` cells. */
const usageBytes = (S, rows) => rows * (S.programs * Float32Array.BYTES_PER_ELEMENT + S.numbers * Float64Array.BYTES_PER_ELEMENT);

/** Add entry `value` of pass row `row` to its gene's sums at `sums[at …]`: with the first usages, with the shares, alone. */
function addToGene(c, sums, at, value, row) {
  const { S, v, params } = c;
  const { usage, inverse, rowFactor } = v;
  const x = S.normalize === 1 ? value * rowFactor[row] : value;
  const from = row * S.programs;
  let before = 0;
  for (let number = 0; number < S.numbers; number++) {
    const end = before + params.components[number];
    const share = x * inverse[row * S.numbers + number];
    for (let p = before; p < end; p++) {
      const used = usage[from + p];
      sums[at + p] += x * used;
      sums[at + S.programs + p] += share * used;
    }
    before = end;
  }
  const own = at + 2 * S.programs;
  sums[own] += x;
  sums[own + 1] += x * x;
  sums[own + 2] += value * value;
}

export const PROGRAM_USAGES = defineProgram({
  id: 'program-usages',
  wasm: false,
  streams: { X: { traversals: S => (S.orientation === BY_CELLS ? 3 : 2 * S.parts + 1) } },

  shape(params, lengths, { X }) {
    const refuse = (code, words) => {
      throw new ContractError(code, `Program 'program-usages': ${words}`);
    };
    const pass = streamShape(X, lengths, refuse);
    const { components, samples } = params;
    if (!Array.isArray(components) || components.length === 0 || !components.every(k => Number.isSafeInteger(k) && k >= 1)) refuse('usages-components', `components are the numbers of programs, each 1 or more, not ${JSON.stringify(components)}.`);
    if (!Number.isSafeInteger(samples) || samples < 0) refuse('usages-samples', `samples is how many samples the cells are of, 0 or more, not ${String(samples)}.`);
    const { normalize, log1p, rescale } = valuesShape(params, X, lengths, refuse);
    if (log1p === 1 || rescale === 1) refuse('usages-values', `values are read as stored or normalised, not ${params.values}: programs add up in amounts, not in their logarithms.`);
    let programs = 0;
    let kMost = 0;
    for (let number = 0; number < components.length; number++) {
      programs += components[number];
      kMost = Math.max(kMost, components[number]);
    }
    const { selected } = lengths;
    if (lengths.deviation !== selected) refuse('usages-deviation-length', `deviation holds ${formatCountOf(lengths.deviation, 'gene')}: one a selected gene (${selected}).`);
    if (lengths.consensus !== programs * selected) refuse('usages-consensus-length', `consensus holds ${formatCountOf(lengths.consensus, 'value')}: a row of the ${selected} selected genes for each of ${programs} programs.`);
    const sampled = samples > 0 ? 1 : 0;
    if (lengths.sampleOf !== sampled * X.rows) refuse('usages-sample-of-length', `sampleOf holds ${formatCountOf(lengths.sampleOf, 'cell')}, not ${sampled * X.rows}.`);
    // By genes, every cell of a part keeps a sum a program: no more of them at a time than the matrix holds of the same cells.
    const { parts, partRows } = X.orientation === BY_CELLS
      ? { parts: 1, partRows: 0 }
      : partsOf(X, programs * Float64Array.BYTES_PER_ELEMENT, X.entriesMost * STREAM_VALUE_BYTES);
    return { ...pass, normalize, numbers: components.length, programs, kMost, selected, samples, parts, partRows };
  },

  buffers: S => {
    const byCells = S.orientation === BY_CELLS ? 1 : 0;
    const byGenes = 1 - byCells;
    const width = 2 * S.programs + GENE_SUMS;
    const square = S.kMost * S.kMost;
    return {
      ...streamBuffers(S, 'X'),
      ...valuesBuffers(S),
      selected: { type: 'i32', length: S.selected, role: 'input' },
      consensus: { type: 'f64', length: S.programs * S.selected, role: 'input' },
      deviation: { type: 'f64', length: S.selected, role: 'input' },
      sampleOf: { type: 'i32', length: S.samples > 0 ? S.n : 0, role: 'input' },
      // By gene of the stream: where its weights are, −1 for one the programs were not found in; the weights an entry is
      // multiplied by, a row of the programs a selected gene; and the programs' own products, a square a number.
      weightAt: { type: 'i32', length: S.G, role: 'state' },
      weights: { type: 'f64', length: S.selected * S.programs, role: 'state' },
      grams: { type: 'f64', length: S.numbers * square, role: 'state' },
      ...passRowsBuffer(S),
      // By pass row: each program's usage, and one over each number's sum of them.
      usage: { type: 'f32', length: S.n * S.programs, role: 'state' },
      inverse: { type: 'f64', length: S.n * S.numbers, role: 'state' },
      // By genes: the products of a part's cells, `partRows` of them a row unit.
      sums: { type: 'f64', length: byGenes * S.rowUnits * S.partRows * S.programs, role: 'state', ...(byGenes === 1 ? { owned: { by: S.rowUnits, row: S.partRows * S.programs } } : {}) },
      // The usages' products, a run of cells each, then of all: the first usages', the shares', a square a number, and the sums.
      pairParts: { type: 'f64', length: PAIR_RUNS * pairWidth(S), role: 'state' },
      pairs: { type: 'f64', length: pairWidth(S), role: 'state' },
      // The inverse of the first usages' products, over the directions they span.
      spread: { type: 'f64', length: S.numbers * square, role: 'state' },
      // By gene: its products with the first usages and the shares, and its own sums. By cells a run of genes sums its own.
      geneRuns: { type: 'f64', length: byCells * S.geneUnits * S.genesAUnit * width, role: 'state', ...(byCells === 1 ? { owned: { by: S.geneUnits, row: S.genesAUnit * width } } : {}) },
      geneSums: { type: 'f64', length: byGenes * S.G * width, role: 'state' },
      // By gene: its amount in each program, and its scores before the programs are put in order.
      amounts: { type: 'f64', length: S.G * S.programs, role: 'state' },
      foundScores: { type: 'f32', length: S.G * S.programs, role: 'state' },
      geneSpread: { type: 'f64', length: S.G * 2, role: 'state' },
      own: { type: 'f64', length: byCells * S.programs, role: 'scratch' },
      solved: { type: 'f64', length: S.kMost, role: 'scratch' },
      work: { type: 'f64', length: nnlsWorkLength(S.kMost), role: 'scratch' },
      eigen: { type: 'f64', length: symmetricEigenWorkLength(S.kMost), role: 'scratch' },
      block: { type: 'f64', length: square, role: 'scratch' },
      moments: { type: 'f64', length: 3 * S.programs + 2, role: 'scratch' },
      usages: { type: 'f32', length: S.n * S.programs, role: 'output' },
      scores: { type: 'f32', length: S.G * S.programs, role: 'output' },
      share: { type: 'f64', length: S.programs, role: 'output' },
      order: { type: 'i32', length: S.programs, role: 'output' },
      depth: { type: 'f64', length: S.programs, role: 'output' },
      inSample: { type: 'f64', length: S.programs * S.samples, role: 'output' },
      sampleCells: { type: 'f64', length: S.samples, role: 'output' },
      error: { type: 'f64', length: S.numbers, role: 'output' },
    };
  },

  phases: {
    factors: FACTORS_PHASE,
    passRows: PASS_ROWS_PHASE,
    // The weights of the first usage: the consensus over each gene's standard deviation, and the programs' own products.
    weigh: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.weightAt + b.weights + b.grams,
      writes: (S, a, u, P, into) => {
        into.write('weightAt', 0, S.G);
        into.write('weights', 0, S.selected * S.programs);
        into.write('grams', 0, S.numbers * S.kMost * S.kMost);
      },
      run(c) {
        const { S, v } = c;
        for (let gene = 0; gene < S.G; gene++) v.weightAt[gene] = -1;
        for (let g = 0; g < S.selected; g++) v.weightAt[v.selected[g]] = g;
        for (let g = 0; g < S.selected; g++) {
          const by = v.deviation[g] > 0 ? 1 / v.deviation[g] : 0;
          for (let p = 0; p < S.programs; p++) v.weights[g * S.programs + p] = v.consensus[p * S.selected + g] * by;
        }
        gramsOf(c, v.consensus, 1, S.selected);
      },
    },
    // By cells: unit u finishes the usages of the rows of the block's u-th grain.
    rows: {
      stream: 'X',
      reads: (S, a, u, P, into) => grainReads(S, a, u, P.X, into),
      units: S => S.blockUnits,
      scratch: ['own', 'solved', 'work'],
      sends: S => usageBytes(S, Math.min(S.n, S.blockMajors)),
      writes: (S, a, u, P, into) => {
        const grain = grainOf(P.X, blockOf(S, a[0]), u);
        if (grain >= 0) writesUsage(into, S, grainFirst(S, grain), grainEnd(S, grain));
      },
      run(c, u, a) {
        const { S, v } = c;
        const { head, ptr, minor, val, weightAt, weights, own } = v;
        const grain = grainOf(c.streams.X, blockOf(S, a[0]), u);
        if (grain < 0) return;
        const to = grainEnd(S, grain);
        for (let row = grainFirst(S, grain); row < to; row++) {
          for (let p = 0; p < S.programs; p++) own[p] = 0;
          const end = ptr[row - head[0] + 1];
          for (let e = ptr[row - head[0]]; e < end; e++) {
            const at = weightAt[minor[e]];
            if (at < 0) continue;
            const value = val[e];
            const from = at * S.programs;
            for (let p = 0; p < S.programs; p++) own[p] += value * weights[from + p];
          }
          solveCell(c, own, 0, row);
        }
      },
    },
    // By genes: row unit u adds the block's entries of its rows of part a[1] to their products. A unit reads the whole
    // of its rows in every part: what a call reads follows its block alone.
    cells: {
      stream: 'X',
      reads: (S, a, u, P, into) => rowUnitReads(S, u, into),
      owns: ['sums'],
      units: S => S.rowUnits,
      scratch: [],
      sends: () => 0,
      writes: (S, a, u, P, into) => into.write('sums', u * S.partRows * S.programs, (u + 1) * S.partRows * S.programs),
      run(c, u, a) {
        const { S, v } = c;
        const { head, ptr, minor, val, weightAt, weights, sums } = v;
        const first = partFirst(S, u, a[1]);
        const end = partEnd(S, u, a[1]);
        const base = partPlace(S, u, a[1], first) * S.programs - c.from.sums;
        if (blockOf(S, a[0]) === 0) sums.fill(0, base, base + (end - first) * S.programs);
        for (let gene = head[0]; gene < head[1]; gene++) {
          const weight = weightAt[gene] * S.programs;
          if (weight < 0) continue;
          const past = ptr[gene - head[0] + 1];
          for (let e = firstAtOrAfter(minor, ptr[gene - head[0]], past, first); e < past && minor[e] < end; e++) {
            const at = base + (minor[e] - first) * S.programs;
            const value = val[e];
            for (let p = 0; p < S.programs; p++) sums[at + p] += value * weights[weight + p];
          }
        }
      },
    },
    // By genes: row unit u finishes the usages of its cells of part a[0].
    finish: {
      owns: ['sums'],
      units: S => S.rowUnits,
      scratch: ['solved', 'work'],
      sends: S => usageBytes(S, Math.min(S.n, S.rowUnits * S.partRows)),
      writes: (S, a, u, P, into) => writesUsage(into, S, partFirst(S, u, a[0]), partEnd(S, u, a[0])),
      run(c, u, a) {
        const { S } = c;
        const end = partEnd(S, u, a[0]);
        for (let row = partFirst(S, u, a[0]); row < end; row++) solveCell(c, c.v.sums, partPlace(S, u, a[0], row) * S.programs - c.from.sums, row);
      },
    },
    // Unit u: the products of the usages of a run of cells of the scope, as first made and as shares, and their sums.
    pairParts: {
      units: () => PAIR_RUNS,
      scratch: [],
      sends: (S, b) => b.pairParts,
      writes: (S, a, u, P, into) => into.write('pairParts', u * pairWidth(S), (u + 1) * pairWidth(S)),
      run(c, u) {
        const { S, v, params } = c;
        const { usage, inverse, passRow, pairParts } = v;
        const base = u * pairWidth(S);
        const square = S.kMost * S.kMost;
        pairParts.fill(0, base, base + pairWidth(S));
        const to = pairFirst(S, u + 1);
        for (let cell = pairFirst(S, u); cell < to; cell++) {
          const row = passRowOf(S, passRow, cell);
          let before = row * S.programs;
          for (let number = 0; number < S.numbers; number++) {
            const k = params.components[number];
            const by = inverse[row * S.numbers + number];
            const first = base + number * square;
            const second = first + S.numbers * square;
            for (let p = 0; p < k; p++) {
              const used = usage[before + p];
              if (used === 0) continue;
              for (let q = 0; q <= p; q++) {
                const product = used * usage[before + q];
                pairParts[first + p * k + q] += product;
                pairParts[second + p * k + q] += product * by * by;
              }
            }
            before += k;
          }
          const sums = base + 2 * S.numbers * square;
          for (let p = 0; p < S.programs; p++) pairParts[sums + p] += usage[row * S.programs + p];
        }
      },
    },
    // Those of all the cells, run after run, and the inverse of the first usages' own.
    pairs: {
      units: () => 1,
      scratch: ['eigen', 'block'],
      sends: (S, b) => b.pairs + b.spread,
      writes: (S, a, u, P, into) => {
        into.write('pairs', 0, pairWidth(S));
        into.write('spread', 0, S.numbers * S.kMost * S.kMost);
      },
      run(c) {
        const { S, v, params } = c;
        const { pairs, pairParts, spread } = v;
        const width = pairWidth(S);
        const square = S.kMost * S.kMost;
        for (let i = 0; i < width; i++) {
          let sum = 0;
          for (let u = 0; u < PAIR_RUNS; u++) sum += pairParts[u * width + i];
          pairs[i] = sum;
        }
        for (let number = 0; number < S.numbers; number++) {
          const k = params.components[number];
          for (let turn = 0; turn < 2; turn++) {
            const at = (turn * S.numbers + number) * square;
            for (let p = 0; p < k; p++) for (let q = 0; q < p; q++) pairs[at + q * k + p] = pairs[at + p * k + q];
          }
          invertInto(v, number * square, k, spread);
        }
      },
    },
    // By cells: unit u owns a run of genes and adds their entries in every row of the block to their sums.
    geneRows: {
      stream: 'X',
      reads: (S, a, u, P, into) => geneRunReads(S, u, into),
      owns: ['geneRuns'],
      units: S => S.geneUnits,
      scratch: [],
      sends: () => 0,
      writes: (S, a, u, P, into) => {
        const row = S.genesAUnit * (2 * S.programs + GENE_SUMS);
        into.write('geneRuns', u * row, (u + 1) * row);
      },
      run(c, u) {
        const { S, v } = c;
        const { head, ptr, minor, val, geneRuns } = v;
        const width = 2 * S.programs + GENE_SUMS;
        const low = geneRunFirst(S, u);
        const high = geneRunEnd(S, u);
        const base = u * S.genesAUnit * width - c.from.geneRuns;
        for (let row = head[0]; row < head[1]; row++) {
          const end = ptr[row - head[0] + 1];
          for (let e = firstAtOrAfter(minor, ptr[row - head[0]], end, low); e < end && minor[e] < high; e++) {
            addToGene(c, geneRuns, base + (minor[e] - low) * width, val[e], row);
          }
        }
      },
    },
    // By genes: unit u sums each gene of its gene unit.
    geneGenes: {
      stream: 'X',
      reads: (S, a, u, P, into) => geneUnitReads(S, a, u, P.X, into),
      units: S => S.blockUnits,
      scratch: [],
      sends: (S, b) => Math.min(b.geneSums, Float64Array.BYTES_PER_ELEMENT * S.blockMajors * (2 * S.programs + GENE_SUMS)),
      writes: (S, a, u, P, into) => {
        const width = 2 * S.programs + GENE_SUMS;
        const j = blockOf(S, a[0]);
        if (u < geneUnitsOf(P.X, j)) into.write('geneSums', geneUnitFirst(P.X, j, u) * width, geneUnitEnd(P.X, j, u) * width);
      },
      run(c, u, a) {
        const { S, v } = c;
        const { head, ptr, minor, val, geneSums } = v;
        const width = 2 * S.programs + GENE_SUMS;
        const plan = c.streams.X;
        const j = blockOf(S, a[0]);
        if (u >= geneUnitsOf(plan, j)) return;
        const high = geneUnitEnd(plan, j, u);
        for (let gene = geneUnitFirst(plan, j, u); gene < high; gene++) {
          const to = ptr[gene - head[0] + 1];
          for (let e = ptr[gene - head[0]]; e < to; e++) addToGene(c, geneSums, gene * width, val[e], minor[e]);
        }
      },
    },
    // Unit u: of each gene of a run, its amount in each program, its scores, and its spread (over the cells, and as a
    // sample's).
    genes: {
      owns: ['geneRuns'],
      units: S => S.geneUnits,
      scratch: ['solved', 'work'],
      sends: (S, b) => b.amounts + b.foundScores + b.geneSpread,
      writes: (S, a, u, P, into) => {
        into.write('amounts', geneRunFirst(S, u) * S.programs, geneRunEnd(S, u) * S.programs);
        into.write('foundScores', geneRunFirst(S, u) * S.programs, geneRunEnd(S, u) * S.programs);
        into.write('geneSpread', geneRunFirst(S, u) * 2, geneRunEnd(S, u) * 2);
      },
      run(c, u) {
        const { S, v } = c;
        const byCells = S.orientation === BY_CELLS;
        const width = 2 * S.programs + GENE_SUMS;
        const first = geneRunFirst(S, u);
        const end = geneRunEnd(S, u);
        const base = byCells ? u * S.genesAUnit * width - c.from.geneRuns : first * width;
        for (let gene = first; gene < end; gene++) finishGene(c, gene, byCells ? v.geneRuns : v.geneSums, base + (gene - first) * width);
      },
    },
    // The weights of the second usage, of the amounts; the squares of the selected genes' values, as the programs were
    // found in them, and what each number of programs leaves of them.
    reweigh: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.weights + b.grams + b.error,
      writes: (S, a, u, P, into) => {
        into.write('weights', 0, S.selected * S.programs);
        into.write('grams', 0, S.numbers * S.kMost * S.kMost);
        into.write('error', 0, S.numbers);
      },
      run(c, u, a) {
        const { S, v, params } = c;
        const square = S.kMost * S.kMost;
        // At its least squares a cell's error is its own square less that of what the programs make of it.
        for (let number = 0; number < S.numbers; number++) {
          const k = params.components[number];
          let made = 0;
          for (let i = 0; i < k * k; i++) made += v.grams[number * square + i] * v.pairs[number * square + i];
          v.error[number] = a[0] > 0 ? Math.max(0, a[0] - made) / a[0] : NaN;
        }
        for (let g = 0; g < S.selected; g++) {
          const gene = v.selected[g];
          const over = v.geneSpread[2 * gene];
          const sample = v.geneSpread[2 * gene + 1];
          for (let p = 0; p < S.programs; p++) v.weights[g * S.programs + p] = over > 0 ? v.amounts[gene * S.programs + p] / over / sample : 0;
        }
        gramsOf(c, v.amounts, 0, S.G);
      },
    },
    // The squares of the selected genes' values over their standard deviations: what an error is a share of.
    squares: {
      owns: ['geneRuns'],
      units: S => S.geneUnits,
      scratch: [],
      partial: 1,
      sends: () => 0,
      writes: () => {},
      run(c, u) {
        const { S, v } = c;
        const byCells = S.orientation === BY_CELLS;
        const width = 2 * S.programs + GENE_SUMS;
        const first = geneRunFirst(S, u);
        const end = geneRunEnd(S, u);
        const base = byCells ? u * S.genesAUnit * width - c.from.geneRuns : first * width;
        for (let gene = first; gene < end; gene++) {
          const at = v.weightAt[gene];
          if (at < 0 || !(v.deviation[at] > 0)) continue;
          c.part[0] += (byCells ? v.geneRuns : v.geneSums)[base + (gene - first) * width + width - 1] / v.deviation[at] / v.deviation[at];
        }
      },
    },
    // Every program in its place, and each cell's row at its scope row. Answers the cells of no usage, and the genes of no
    // score.
    place: {
      units: () => 1,
      scratch: ['moments'],
      partial: 2,
      sends: () => 0,
      writes: 'scattered',
      run(c) {
        placeAll(c);
      },
    },
  },

  *plan(S, params) {
    if (S.normalize === 1) yield ['factors'];
    if (S.permuted === 1) yield ['passRows'];
    yield ['weigh'];
    const byCells = S.orientation === BY_CELLS;
    let block = 0;
    for (let turn = 0; turn < 2; turn++) {
      for (let part = 0; part < S.parts; part++) {
        for (let j = 0; j < S.blocks; j++, block++) yield byCells ? ['rows', block] : ['cells', block, part];
        if (!byCells) yield ['finish', part];
      }
      if (turn === 1) break;
      yield ['pairParts'];
      yield ['pairs'];
      for (let j = 0; j < S.blocks; j++, block++) yield [byCells ? 'geneRows' : 'geneGenes', block];
      const [squares] = yield ['squares'];
      yield ['genes'];
      yield ['reweigh', squares];
    }
    const [unused, unscored] = yield ['place'];
    const summary = { cells: S.n, genes: S.G, selected: S.selected, unused, unscored };
    for (let number = 0; number < S.numbers; number++) summary[`programs${number}`] = params.components[number];
    return { summary };
  },

  work: S => {
    const byCells = S.orientation === BY_CELLS ? 1 : 0;
    const byGenes = 1 - byCells;
    return [
      factorsWork(S),
      passRowsWork(S),
      { phase: 'weigh', count: S.selected * S.programs * S.kMost, calls: 1 },
      { phase: byCells === 1 ? 'rows' : 'cells', count: 2 * (S.entries + byCells * S.n * S.programs * SOLVE), calls: 2 * S.parts * S.blocks },
      { phase: 'finish', count: 2 * byGenes * S.n * S.programs, calls: 2 * byGenes * S.parts },
      { phase: 'pairParts', count: S.n * S.programs * S.kMost, calls: 1 },
      { phase: 'pairs', count: PAIR_RUNS * pairWidth(S), calls: 1 },
      { phase: byCells === 1 ? 'geneRows' : 'geneGenes', count: S.entries * S.programs, calls: S.blocks },
      { phase: 'squares', count: S.G, calls: 1 },
      { phase: 'genes', count: S.G * S.programs, calls: 1 },
      { phase: 'reweigh', count: S.selected * S.programs * S.kMost, calls: 1 },
      { phase: 'place', count: (S.n + S.G) * S.programs, calls: 1 },
    ];
  },
  // One worker's nanoseconds for one count of each phase's work, until this machine has run the program: measured in
  // the page in Chromium, on both transports (developer doc 40, gene programs); of a matrix kept by cells, in the
  // proportion the two take outside it. The first run's own rates take their place.
  rates: {
    shared: { factors: 300, passRows: 10, weigh: 15, rows: 22, cells: 22, finish: 280, pairParts: 3.5, pairs: 20, geneRows: 6.5, geneGenes: 6.5, squares: 230, genes: 400, reweigh: 15, place: 35 },
    handed: { factors: 3500, passRows: 10, weigh: 25, rows: 48, cells: 48, finish: 300, pairParts: 3.5, pairs: 20, geneRows: 8.5, geneGenes: 8.5, squares: 230, genes: 430, reweigh: 25, place: 43 },
  },
  // What a phase takes beside its count, once a run: its code coming up to speed on a fresh gang.
  warmup: { finish: 30_000_000, pairParts: 5_500_000, place: 20_000_000 },

  examples: [
    {
      name: 'normalised values, two numbers of programs over some of the genes, samples, a cell of no value',
      params: { components: [2, 3], samples: 3, values: 'normalized', targetSum: 1e4 },
      inputs: rng => {
        const scope = Int32Array.from({ length: 150 }, (_, row) => (row * 37) % 150);
        return {
          ...exampleInputs(rng, { rows: 150, genes: 30, programs: 5, selected: [1, 2, 5, 8, 9, 14, 15, 20, 21, 22, 27, 29], slotEntries: 600, scope }),
          scopeRow: passOrderOf(scope).scopeRow,
          totals: Float64Array.from({ length: 150 }, (_, row) => (row === 40 ? 0 : 40 + (row % 7))),
          sampleOf: Int32Array.from({ length: 150 }, (_, row) => (row % 13 === 4 ? -1 : row % 3)),
        };
      },
    },
    {
      name: 'stored values, one number of programs over every gene, a gene that never varies',
      params: { components: [4], samples: 0, values: 'stored' },
      inputs: rng => exampleInputs(rng, { rows: 140, genes: 20, programs: 4, selected: Array.from({ length: 20 }, (_, gene) => gene), slotEntries: 300 }),
    },
    {
      name: 'far more programs than a cell has genes: the cells in parts',
      params: { components: [12, 14], samples: 0, values: 'stored' },
      inputs: rng => exampleInputs(rng, { rows: 130, genes: 14, programs: 26, selected: Array.from({ length: 14 }, (_, gene) => gene), slotEntries: 200 }),
    },
  ],
});

/**
 * Each number's products of its programs with each other over the selected
 * genes: of the consensus (`row` 1: a row a program), or of the amounts, a
 * row a gene, each over its spread.
 */
function gramsOf(c, values, row, stride) {
  const { S, v, params } = c;
  const square = S.kMost * S.kMost;
  let before = 0;
  for (let number = 0; number < S.numbers; number++) {
    const k = params.components[number];
    const at = number * square;
    for (let p = 0; p < k; p++) {
      for (let q = 0; q <= p; q++) {
        let sum = 0;
        for (let g = 0; g < S.selected; g++) {
          if (row === 1) {
            if (v.deviation[g] > 0) sum += values[(before + p) * stride + g] * values[(before + q) * stride + g];
            continue;
          }
          const gene = v.selected[g];
          const over = v.geneSpread[2 * gene];
          if (over > 0) sum += (values[gene * S.programs + before + p] / over) * (values[gene * S.programs + before + q] / over);
        }
        v.grams[at + p * k + q] = sum;
        v.grams[at + q * k + p] = sum;
      }
    }
    before += k;
  }
}

/** The inverse of a number's products of the first usages at `pairs[at]`, over the directions they span, at `spread[at]`. */
function invertInto(v, at, k, spread) {
  const { pairs, eigen, block } = v;
  for (let i = 0; i < k * k; i++) block[i] = pairs[at + i];
  symmetricEigen(block, k, eigen);
  const values = symmetricEigenValuesAt(k);
  let most = 0;
  for (let j = 0; j < k; j++) most = Math.max(most, eigen[values + j]);
  for (let p = 0; p < k; p++) {
    for (let q = 0; q < k; q++) {
      let sum = 0;
      for (let j = 0; j < k; j++) {
        const value = eigen[values + j];
        // Eigenvector `j` lies at `j · k`.
        if (value > most * RANK_LEAST) sum += (eigen[j * k + p] * eigen[j * k + q]) / value;
      }
      spread[at + p * k + q] = sum;
    }
  }
}

/** Of `gene`, whose sums are at `sums[at …]`: its spread, its amount in each program and its scores. */
function finishGene(c, gene, sums, at) {
  const { S, v, params } = c;
  const { pairs, spread, amounts, foundScores, geneSpread, solved, work } = v;
  const square = S.kMost * S.kMost;
  const own = at + 2 * S.programs;
  const mean = sums[own] / S.n;
  const variance = Math.max(0, sums[own + 1] / S.n - mean * mean);
  // A gene of one value everywhere is left with rounding's variance: none.
  const over = variance > mean * mean * 1e-14 ? Math.sqrt(variance) : 0;
  geneSpread[2 * gene] = over;
  geneSpread[2 * gene + 1] = S.n > 1 ? Math.sqrt((variance * S.n) / (S.n - 1)) : 0;
  let before = 0;
  for (let number = 0; number < S.numbers; number++) {
    const k = params.components[number];
    nnlsInto(pairs, (S.numbers + number) * square, k, sums, at + S.programs + before, amounts, gene * S.programs + before, work);
    // A z-score's products with the usages: its values' less its mean's.
    for (let p = 0; p < k; p++) solved[p] = over > 0 ? (sums[at + before + p] - mean * pairs[2 * S.numbers * square + before + p]) / over : 0;
    for (let p = 0; p < k; p++) {
      let score = 0;
      for (let q = 0; q < k; q++) score += spread[number * square + p * k + q] * solved[q];
      foundScores[gene * S.programs + before + p] = over > 0 ? score : NaN;
    }
    before += k;
  }
}

/** The last call's work: each program's share, its place, what follows it, and the tables by scope row and by gene. */
function placeAll(c) {
  const { S, v, params } = c;
  const { usage, inverse, passRow, totals, sampleOf, moments, usages, scores, foundScores, share, order, depth, inSample, sampleCells } = v;
  // Of each program: its usage's sum, its square's, and its product with the total; then the total's own two.
  const squares = S.programs;
  const products = 2 * S.programs;
  const own = 3 * S.programs;
  moments.fill(0);
  let used = 0;
  let mean = 0;
  if (S.normalize === 1) {
    for (let cell = 0; cell < S.n; cell++) mean += totals[cell];
    mean = S.n > 0 ? mean / S.n : 0;
  }
  for (let cell = 0; cell < S.n; cell++) {
    const row = passRowOf(S, passRow, cell);
    if (inverse[row * S.numbers] === 0) {
      c.part[0]++;
      continue;
    }
    used++;
    const sample = S.samples > 0 ? sampleOf[cell] : -1;
    if (sample >= 0 && sample < S.samples) sampleCells[sample]++;
    const total = S.normalize === 1 ? totals[cell] / mean : 0;
    moments[own] += total;
    moments[own + 1] += total * total;
    let before = 0;
    for (let number = 0; number < S.numbers; number++) {
      const end = before + params.components[number];
      const by = inverse[row * S.numbers + number];
      for (let p = before; p < end; p++) {
        const part = usage[row * S.programs + p] * by;
        moments[p] += part;
        moments[squares + p] += part * part;
        moments[products + p] += part * total;
      }
      before = end;
    }
  }
  for (let gene = 0; gene < S.G; gene++) if (!(v.geneSpread[2 * gene] > 0)) c.part[1]++;
  let before = 0;
  for (let number = 0; number < S.numbers; number++) {
    const k = params.components[number];
    // The largest first; equal ones as the consensus has them.
    for (let p = 0; p < k; p++) {
      let at = p;
      for (; at > 0 && moments[before + order[before + at - 1]] < moments[before + p]; at--) order[before + at] = order[before + at - 1];
      order[before + at] = p;
    }
    for (let p = 0; p < k; p++) {
      const from = before + order[before + p];
      share[before + p] = used > 0 ? moments[from] / used : NaN;
      const spreadOfUsage = used * moments[squares + from] - moments[from] * moments[from];
      const spreadOfTotal = used * moments[own + 1] - moments[own] * moments[own];
      depth[before + p] = spreadOfUsage > 0 && spreadOfTotal > 0
        ? (used * moments[products + from] - moments[from] * moments[own]) / Math.sqrt(spreadOfUsage * spreadOfTotal) : NaN;
      for (let gene = 0; gene < S.G; gene++) scores[S.G * before + gene * k + p] = foundScores[gene * S.programs + from];
    }
    for (let cell = 0; cell < S.n; cell++) {
      const row = passRowOf(S, passRow, cell);
      const by = inverse[row * S.numbers + number];
      const sample = S.samples > 0 ? sampleOf[cell] : -1;
      for (let p = 0; p < k; p++) {
        const part = usage[row * S.programs + before + order[before + p]] * by;
        usages[S.n * before + cell * k + p] = by > 0 ? part : NaN;
        if (sample >= 0 && sample < S.samples) inSample[(before + p) * S.samples + sample] += part;
      }
    }
    for (let p = before; p < before + k; p++) {
      const all = moments[before + order[p]];
      for (let sample = 0; sample < S.samples; sample++) inSample[p * S.samples + sample] = all > 0 ? inSample[p * S.samples + sample] / all : NaN;
    }
    before += k;
  }
}

/** Example inputs: a matrix of small counts, and programs of random amounts of the genes selected. */
function exampleInputs(rng, { rows, genes, programs, selected, slotEntries, scope = null }) {
  const matrix = exampleCounts(rng, { rows, genes, density: 0.35, dropRows: [40], dropGenes: [selected[3]] });
  const count = selected.length;
  return {
    X: streamOfMatrix(matrix, { ...(scope === null ? {} : { scope }), slotEntries, unitEntries: Math.ceil(slotEntries / 6) }),
    scopeRow: new Uint32Array(0),
    totals: new Float64Array(0),
    selected: Int32Array.from(selected),
    consensus: Float64Array.from({ length: programs * count }, () => rng.unit() ** 3 / count),
    deviation: Float64Array.from({ length: count }, (_, g) => (g === 3 ? 0 : 0.5 + rng.unit())),
    sampleOf: new Int32Array(0),
  };
}
