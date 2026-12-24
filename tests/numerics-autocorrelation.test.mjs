/**
 * Which genes follow the tissue
 * (`assets/js/numerics/programs/autocorrelation.js`), held to Moran's I
 * written out over every pair of cells.
 *
 * - A gene's score, its p-value and what chance makes of it are those of the
 *   whole matrices: the values centred in each section, the graph with each
 *   row made to sum to 1, the mean and the variance of the quadratic form.
 * - Read by cells, however few genes are laid out at once, the same bytes as
 *   read by genes.
 * - A gene that only differs between sections follows no tissue; one that
 *   rises across each section does.
 * - What changes nothing: the order of the cells and of the sections, and a
 *   number added to a gene in one section.
 * - A gene of too few cells, of one value, or that holds a value that is no
 *   number has no score and is no member of the adjustment.
 *
 * The same bits on gangs, transports and engines: the program's examples
 * (`numerics-programs.test.mjs` and the determinism specs).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { runInline } from '../assets/js/numerics/engine/inline.js';
import { BY_CELLS, BY_GENES } from '../assets/js/numerics/pass/cuts.js';
import { inMemoryMatrix, streamOfMatrix } from '../assets/js/numerics/pass/blocks.js';
import { AUTOCORRELATION } from '../assets/js/numerics/programs/autocorrelation.js';
import { exampleEdges } from '../assets/js/numerics/programs/edge-types.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { normalSurvival } from '../assets/js/numerics/special.js';

const NONE = new Int32Array(0);

/** A matrix in rows from `value(cell, gene)`, its zeros not stored. */
function matrixOf(cells, genes, value) {
  const indptr = [0];
  const indices = [];
  const data = [];
  for (let cell = 0; cell < cells; cell++) {
    for (let gene = 0; gene < genes; gene++) {
      const x = Math.fround(value(cell, gene));
      if (x !== 0) {
        indices.push(gene);
        data.push(x);
      }
    }
    indptr.push(indices.length);
  }
  return inMemoryMatrix({ format: 'csr', shape: [cells, genes], indptr: Int32Array.from(indptr), indices: Int32Array.from(indices), data: Float32Array.from(data) });
}

/** The program over `matrix` read as stored: its outputs and its summary. */
function run({ matrix, graph, codes = NONE, sections = 0, minCells = 0, room = 2 ** 30, orientation = BY_GENES, range = undefined }) {
  return runInline(AUTOCORRELATION, {
    params: { codes: sections, withins: 1, minCells, axis: matrix.genes, room, values: 'stored', ...(range === undefined ? {} : { range }) },
    inputs: {
      ...graph, codes, within: NONE, genes: Int32Array.from({ length: matrix.genes }, (_, gene) => gene), scopeRow: new Uint32Array(0), totals: new Float64Array(0),
      X: streamOfMatrix(matrix, { slotEntries: 500, unitEntries: 80 }).cut({ orientation }),
    },
    guard: true,
  });
}

/** Moran's I of every gene and its p, over whole matrices. */
function whole({ matrix, graph: { indptr, indices, data }, codes }, genes) {
  const n = matrix.rows;
  const section = i => codes[i] ?? 0;
  const counted = Array.from({ length: n }, (_, i) => i).filter(i => section(i) >= 0);
  const weights = Array.from({ length: n }, () => new Float64Array(n));
  for (const i of counted) {
    for (let e = indptr[i]; e < indptr[i + 1]; e++) if (section(indices[e]) === section(i) && indices[e] !== i) weights[i][indices[e]] = data[e];
    const sum = weights[i].reduce((a, b) => a + b, 0);
    if (sum > 0) for (let j = 0; j < n; j++) weights[i][j] /= sum;
  }
  const mates = i => counted.filter(j => section(j) === section(i));
  const centred = row => counted.map(i => row[i] - mates(i).reduce((sum, j) => sum + row[j], 0) / mates(i).length);
  let total = 0;
  for (const i of counted) for (const j of counted) total += weights[i][j];
  // The form z'Wz of values centred in each section, its symmetric part centred on both sides.
  const half = counted.map(i => centred(Float64Array.from({ length: n }, (_, j) => (weights[i][j] + weights[j][i]) / 2)));
  const form = counted.map((_, at) => {
    const column = new Float64Array(n);
    counted.forEach((j, k) => { column[j] = half[k][at]; });
    return centred(column);
  });
  const free = counted.length - new Set(counted.map(section)).size;
  const trace = form.reduce((sum, row, at) => sum + row[at], 0);
  const square = form.flat().reduce((sum, x) => sum + x * x, 0);
  const each = counted.length / total;
  const mean = (each * trace) / free;
  const variance = (each * each * (trace * trace + 2 * square)) / (free * (free + 2)) - mean * mean;
  return genes.map(gene => {
    const z = centred(Float64Array.from({ length: n }, (_, i) => gene[i]));
    let cross = 0;
    counted.forEach((i, a) => counted.forEach((j, b) => { cross += weights[i][j] * z[a] * z[b]; }));
    const score = (each * cross) / z.reduce((sum, x) => sum + x * x, 0);
    return { score, p: normalSurvival(Math.abs(score - mean) / Math.sqrt(variance)) };
  });
}

/** The values of each gene of a matrix, a value a cell. */
const columnsOf = (cells, genes, value) => Array.from({ length: genes }, (_, gene) => Float64Array.from({ length: cells }, (__, cell) => Math.fround(value(cell, gene))));

const near = (got, wanted, words, within = 1e-9) => assert.ok(Math.abs(got - wanted) <= within * Math.max(1, Math.abs(wanted)), `${words}: ${got}, not ${wanted}`);

/** A drawn case: a graph over `n` cells of `codes` sections, its weights mixed, and sparse values. */
function drawn({ n, genes, codes, seed = 5 }) {
  const rng = makeStream(seed, 0);
  const made = exampleEdges(rng, { n, types: 2, codes, withins: 1, degree: 5, spare: 3 });
  const graph = { indptr: made.indptr, indices: made.indices, data: Float32Array.from({ length: made.indices.length }, (_, e) => (e % 5 === 0 ? 0.25 : 1)) };
  const values = Float64Array.from({ length: n * genes }, () => (rng.unit() < 0.4 ? rng.unit() * 6 : 0));
  const value = (cell, gene) => values[cell * genes + gene];
  return { matrix: matrixOf(n, genes, value), graph, codes: made.codes, sections: codes, value };
}

test('a gene\'s score and its p-value are those of the whole matrices, in one section and in several', () => {
  for (const [name, codes] of /** @type {const} */ ([['one section', 0], ['four sections, cells of none', 4], ['sections of a cell or two', 50]])) {
    const made = drawn({ n: 90, genes: 6, codes });
    const { outputs, summary } = run(made);
    const wanted = whole(made, columnsOf(90, 6, made.value));
    wanted.forEach(({ score, p }, gene) => {
      near(outputs.score[gene], score, `${name}, gene ${gene}`);
      near(outputs.pValue[gene], p, `${name}, the p of gene ${gene}`);
    });
    assert.deepEqual([summary.genes, summary.patterned], [6, wanted.filter((_, gene) => outputs.score[gene] > 0 && outputs.adjusted[gene] < 0.05).length], name);
    // The adjustment over the genes scored, step by step from the largest.
    const order = wanted.map((_, gene) => gene).sort((a, b) => outputs.pValue[b] - outputs.pValue[a]);
    let least = 1;
    order.forEach((gene, at) => {
      least = Math.min(least, (outputs.pValue[gene] * 6) / (6 - at));
      near(outputs.adjusted[gene], least, `${name}, the adjusted p of gene ${gene}`, 1e-12);
    });
  }
});

test('read by cells, with every gene laid out at once or one of a run at a time, the bytes are those read by genes, a gene a worker or its cells shared out', () => {
  const made = drawn({ n: 300, genes: 140, codes: 3 });
  // Ranges of 64 cells: the blocks hold so few genes that they are shared out by their cells.
  for (const range of [undefined, 64]) {
    const byGenes = run({ ...made, range });
    for (const room of [2 ** 30, 1]) {
      const byCells = run({ ...made, orientation: BY_CELLS, room, range });
      for (const name of ['score', 'pValue', 'adjusted']) assert.deepEqual(byCells.outputs[name], byGenes.outputs[name], `${name}, ${room} bytes, ranges of ${range}`);
      assert.deepEqual(byCells.summary, byGenes.summary);
    }
  }
});

/** Three sections of a square of cells, each joined to those beside it. */
function squares(side) {
  const cells = 3 * side * side;
  const indptr = [0];
  const indices = [];
  for (let cell = 0; cell < cells; cell++) {
    const [x, y] = [cell % side, Math.floor(cell / side) % side];
    for (const [dx, dy, step] of [[0, -1, -side], [-1, 0, -1], [1, 0, 1], [0, 1, side]]) {
      if (x + dx >= 0 && x + dx < side && y + dy >= 0 && y + dy < side) indices.push(cell + step);
    }
    indptr.push(indices.length);
  }
  return {
    cells, codes: Int32Array.from({ length: cells }, (_, cell) => Math.floor(cell / (side * side))),
    graph: { indptr: Int32Array.from(indptr), indices: Int32Array.from(indices), data: new Float32Array(indices.length).fill(1) },
  };
}

test('a gene that only differs between sections follows no tissue, one that rises across each section does, and a checkerboard is the opposite', () => {
  const side = 20;
  const { cells, codes, graph } = squares(side);
  const rng = makeStream(3, 0);
  const noise = Float64Array.from({ length: cells }, () => rng.unit());
  const matrix = matrixOf(cells, 3, (cell, gene) => [1 + 4 * codes[cell] + noise[cell], 1 + (cell % side) + noise[cell], 1 + ((cell % side) + (Math.floor(cell / side) % side)) % 2][gene]);
  const within = run({ matrix, graph, codes, sections: 3 }).outputs;
  assert.ok(Math.abs(within.score[0]) < 0.05 && within.pValue[0] > 0.05, `between sections alone: ${within.score[0]}`);
  assert.ok(within.score[1] > 0.9 && within.adjusted[1] < 1e-100, `across each section: ${within.score[1]}`);
  near(within.score[2], -1, 'a checkerboard');
  // Centred over the sections together, the first would lead.
  assert.ok(run({ matrix, graph }).outputs.score[0] > 0.9);
});

test('the order of the cells and of the sections, and a number added to a section, change no score', () => {
  const made = drawn({ n: 160, genes: 5, codes: 3 });
  const base = run(made).outputs.score;
  const rng = makeStream(8, 0);
  const order = Int32Array.from({ length: 160 }, (_, cell) => cell);
  for (let at = 159; at > 0; at--) {
    const k = rng.below(at + 1);
    [order[at], order[k]] = [order[k], order[at]];
  }
  const place = new Int32Array(160);
  order.forEach((cell, at) => { place[cell] = at; });
  const indptr = [0];
  const [indices, data] = [[], []];
  for (const cell of order) {
    const row = [];
    for (let e = made.graph.indptr[cell]; e < made.graph.indptr[cell + 1]; e++) row.push([place[made.graph.indices[e]], made.graph.data[e]]);
    for (const [j, weight] of row.sort((a, b) => a[0] - b[0])) {
      indices.push(j);
      data.push(weight);
    }
    indptr.push(indices.length);
  }
  const moved = run({
    matrix: matrixOf(160, 5, (at, gene) => made.value(order[at], gene)), sections: 3,
    graph: { indptr: Int32Array.from(indptr), indices: Int32Array.from(indices), data: Float32Array.from(data) },
    codes: Int32Array.from(order, cell => (made.codes[cell] < 0 ? -1 : 2 - made.codes[cell])),
  }).outputs.score;
  const raised = run({ ...made, matrix: matrixOf(160, 5, (cell, gene) => made.value(cell, gene) + (made.codes[cell] === 1 ? 2 : 0)) }).outputs.score;
  base.forEach((score, gene) => {
    near(moved[gene], score, `in another order, gene ${gene}`, 1e-12);
    // The values are float32: a number added to one rounds it.
    near(raised[gene], score, `raised in a section, gene ${gene}`, 1e-6);
  });
});

test('a gene of too few cells, of one value in each section, or with a value that is no number has no score, and one with no score adjusts none', () => {
  const made = drawn({ n: 120, genes: 7, codes: 3 });
  const value = (cell, gene) => (gene === 1 ? Number(cell === 4 || cell === 9) : gene === 3 ? 1 + Math.max(0, made.codes[cell]) : gene === 5 && cell === 11 ? NaN : made.value(cell, gene));
  const { outputs, summary } = run({ ...made, matrix: matrixOf(120, 7, value), minCells: 3 });
  assert.deepEqual([1, 3, 5].map(gene => [outputs.score[gene], outputs.pValue[gene], outputs.adjusted[gene]]), [[NaN, NaN, NaN], [NaN, NaN, NaN], [NaN, NaN, NaN]]);
  assert.deepEqual([summary.genes, summary.few, summary.constant, summary.nonFinite], [4, 1, 1, 1]);
  const alone = run({ ...made, matrix: matrixOf(120, 4, (cell, gene) => made.value(cell, [0, 2, 4, 6][gene])) }).outputs;
  assert.deepEqual([0, 2, 4, 6].map(gene => outputs.adjusted[gene]), Array.from(alone.adjusted));
});

test('a graph with no edge within a section, and genes with no score, are refused with what to say of them', () => {
  const made = drawn({ n: 60, genes: 3, codes: 60 });
  const alone = Int32Array.from({ length: 60 }, (_, cell) => cell);
  assert.throws(() => run({ ...made, codes: alone }), error => error.code === 'no-section-edge' && error.facts.cells === 60 && error.facts.sections === 60 && error.facts.across > 0);
  const even = matrixOf(60, 3, () => 2);
  assert.throws(() => run({ ...drawn({ n: 60, genes: 3, codes: 2 }), matrix: even }), error => error.code === 'no-gene-scored' && error.facts.genes === 3 && error.facts.constant === 3);
});
