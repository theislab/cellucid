/**
 * Which types lie beside which (`assets/js/numerics/programs/edge-types.js`),
 * held to a count of every edge one by one and to every shuffle there is.
 *
 * - The edges from each type to each, counted once an entry of the graph;
 *   an edge between sections, or to a cell of no type or no section, is not
 *   counted.
 * - The mean and the variance are those of dealing the types of each section
 *   out in every way there is: all of them made, on graphs small enough.
 * - Two types on a checkerboard are never beside their own.
 * - What changes nothing: the order of the cells and of the sections, and a
 *   tissue there twice, whose shares by chance are the same and whose z
 *   grows by the root of 2.
 *
 * The same bits on gangs, transports and engines: the program's examples
 * (`numerics-programs.test.mjs` and the determinism specs).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { runInline } from '../assets/js/numerics/engine/inline.js';
import { EDGE_TYPES, exampleEdges } from '../assets/js/numerics/programs/edge-types.js';
import { makeStream } from '../assets/js/numerics/rng.js';

const NONE = new Int32Array(0);

const run = ({ labels, codes = NONE, within = NONE, indptr, indices, types, sections = 0, withins = 1 }) => runInline(EDGE_TYPES, { params: { types, codes: sections, withins }, inputs: { labels, codes, within, indptr, indices }, guard: true });

/** The section of each cell that counts, or null. */
const worldOf = ({ labels, codes = NONE, within = NONE }) => Array.from(labels, (label, cell) => (label < 0 || (codes.length > 0 && codes[cell] < 0) || (within.length > 0 && within[cell] < 0) ? null : `${codes[cell] ?? 0}|${within[cell] ?? 0}`));

/** The edges by the types they join, walked one by one. */
function walked({ indptr, indices }, labels, world, types) {
  const count = new Int32Array(types * types);
  for (let i = 0; i < labels.length; i++) {
    for (let e = indptr[i]; e < indptr[i + 1]; e++) {
      const j = indices[e];
      if (world[i] !== null && world[i] === world[j]) count[labels[i] * types + labels[j]]++;
    }
  }
  return count;
}

/** Every order of `items`. */
function* orders(items) {
  if (items.length < 2) yield items;
  for (let at = 0; at < items.length; at++) for (const rest of orders(items.toSpliced(at, 1))) yield [items[at], ...rest];
}

/** A small graph in rows from lists of neighbors. */
function graphOf(rows) {
  const indptr = Int32Array.from({ length: rows.length + 1 }, (_, i) => rows.slice(0, i).reduce((sum, row) => sum + row.length, 0));
  return { indptr, indices: Int32Array.from(rows.flatMap(row => row.toSorted((a, b) => a - b))) };
}

/** `wanted` and `got` equal but for rounding, NaN where NaN. */
function near(got, wanted, words, within = 1e-12) {
  assert.equal(got.length, wanted.length, words);
  for (let at = 0; at < got.length; at++) {
    const same = Object.is(got[at], wanted[at]) || Math.abs(got[at] - wanted[at]) <= within * Math.max(1, Math.abs(wanted[at]));
    assert.ok(same, `${words}, entry ${at}: ${got[at]}, not ${wanted[at]}`);
  }
}

test('the edges between every two types are those of the graph walked one by one, within the sections and of the cells that have a type and one', () => {
  for (const [name, of, types, sections, withins] of /** @type {const} */ ([
    ['sections of three donors', { n: 700, types: 5, codes: 4, withins: 3, degree: 6, spare: 9 }, 5, 4, 3],
    ['one section', { n: 300, types: 4, codes: 0, withins: 1, degree: 5 }, 4, 0, 1],
    ['more types than cells', { n: 50, types: 70, codes: 2, withins: 1, degree: 4 }, 70, 2, 1],
  ])) {
    const made = exampleEdges(makeStream(11, 0), of);
    const { outputs, summary } = run({ ...made, types, sections, withins });
    const world = worldOf(made);
    const count = walked(made, made.labels, world, types);
    assert.deepEqual(outputs.count, count, name);
    const cells = new Int32Array(types);
    world.forEach((at, cell) => { if (at !== null) cells[made.labels[cell]]++; });
    assert.deepEqual(outputs.cells, cells, name);
    let across = 0;
    for (let i = 0; i < of.n; i++) for (let e = made.indptr[i]; e < made.indptr[i + 1]; e++) if (world[i] !== null && world[made.indices[e]] !== null && world[made.indices[e]] !== world[i]) across++;
    assert.deepEqual(summary, {
      labeled: world.filter(at => at !== null).length, edges: count.reduce((sum, edges) => sum + edges, 0), across,
      sections: new Set(world.filter(at => at !== null)).size, present: cells.filter(held => held > 0).length,
    }, name);
  }
});

test('the mean and the spread are those of every way there is to deal the types of a section out again', () => {
  const rng = makeStream(5, 0);
  const row = (i, n, first = 0) => [...new Set(Array.from({ length: 3 }, () => first + rng.below(n)))].filter(j => j !== first + i);
  const planted = {
    'eight cells, three types': { rows: Array.from({ length: 8 }, (_, i) => row(i, 8)), labels: [0, 0, 0, 1, 1, 2, 2, 2], codes: null },
    'two sections, a type in one of them alone': {
      rows: [...Array.from({ length: 6 }, (_, i) => row(i, 6)), ...Array.from({ length: 5 }, (_, i) => row(i, 5, 6))],
      labels: [0, 0, 1, 1, 1, 0, 1, 1, 2, 2, 0], codes: [0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1],
    },
    'sections of three, two and one cells': { rows: [[1], [0, 2], [1], [4], [3], []], labels: [0, 1, 1, 0, 1, 0], codes: [0, 0, 0, 1, 1, 2] },
  };
  for (const [name, { rows, labels: typed, codes: of }] of Object.entries(planted)) {
    const types = 3;
    const graph = graphOf(rows);
    const labels = Int32Array.from(typed);
    const codes = of === null ? NONE : Int32Array.from(of);
    const { outputs } = run({ labels, codes, ...graph, types, sections: of === null ? 0 : 3 });
    const world = worldOf({ labels, codes });
    // The sections are dealt apart: each one's means and variances over all its orders, added.
    const mean = new Float64Array(9);
    const variance = new Float64Array(9);
    for (const section of new Set(world)) {
      const cells = world.flatMap((at, cell) => (at === section ? [cell] : []));
      const inIt = world.map(at => (at === section ? at : null));
      const [sum, squares] = [new Float64Array(9), new Float64Array(9)];
      let ways = 0;
      for (const order of orders(cells.map(cell => typed[cell]))) {
        const dealt = Int32Array.from(typed);
        cells.forEach((cell, at) => { dealt[cell] = order[at]; });
        walked(graph, dealt, inIt, types).forEach((edges, pair) => {
          sum[pair] += edges;
          squares[pair] += edges * edges;
        });
        ways++;
      }
      for (let pair = 0; pair < 9; pair++) {
        mean[pair] += sum[pair] / ways;
        variance[pair] += squares[pair] / ways - (sum[pair] / ways) ** 2;
      }
    }
    const sd = variance.map(value => Math.sqrt(value < 1e-12 ? 0 : value));
    near(outputs.mean, mean, `${name}: mean`);
    near(outputs.sd, sd, `${name}: sd`);
    near(outputs.zscore, sd.map((spread, pair) => (spread > 0 ? (outputs.count[pair] - mean[pair]) / spread : NaN)), `${name}: z`);
    near(outputs.log2, mean.map((expected, pair) => (expected === 0 ? NaN : Math.log2(outputs.count[pair] / expected))), `${name}: log2`);
  }
});

/** A square of `side` by `side` cells, each beside the up to four around it. */
function square(side) {
  const rows = Array.from({ length: side * side }, (_, i) => {
    const [x, y] = [i % side, Math.floor(i / side)];
    return [[x, y - 1], [x - 1, y], [x + 1, y], [x, y + 1]].filter(([a, b]) => a >= 0 && b >= 0 && a < side && b < side).map(([a, b]) => b * side + a);
  });
  return graphOf(rows);
}

test('on a checkerboard no cell is beside its own type, and every edge joins the two', () => {
  const side = 12;
  const labels = Int32Array.from({ length: side * side }, (_, i) => (i % side + Math.floor(i / side)) % 2);
  const { outputs } = run({ labels, ...square(side), types: 2 });
  assert.deepEqual([...outputs.count], [0, 2 * side * (side - 1), 2 * side * (side - 1), 0]);
  assert.deepEqual([outputs.log2[0], outputs.log2[3]], [-Infinity, -Infinity]);
  assert.ok(outputs.log2[1] > 0.98 && outputs.log2[1] < 1.01, `twice what chance makes: ${outputs.log2[1]}`);
  assert.ok(outputs.zscore[0] < -10 && outputs.zscore[1] > 10);
});

test('the order of the cells and of the sections changes nothing, and a tissue there twice has the same shares by chance', () => {
  const of = { n: 400, types: 4, codes: 3, withins: 1, degree: 6 };
  const made = exampleEdges(makeStream(3, 0), of);
  const first = run({ ...made, types: 4, sections: 3 });

  const place = Int32Array.from({ length: of.n }, (_, i) => (i * 7) % of.n);
  const cellAt = new Int32Array(of.n);
  place.forEach((to, from) => { cellAt[to] = from; });
  const rows = Array.from(cellAt, cell => Array.from(made.indices.subarray(made.indptr[cell], made.indptr[cell + 1]), j => place[j]));
  const moved = run({ labels: Int32Array.from(cellAt, cell => made.labels[cell]), codes: Int32Array.from(cellAt, cell => (made.codes[cell] < 0 ? -1 : 2 - made.codes[cell])), ...graphOf(rows), types: 4, sections: 3 });
  assert.deepEqual(moved.summary, first.summary);
  assert.deepEqual(moved.outputs.count, first.outputs.count);
  for (const name of ['mean', 'sd', 'zscore', 'log2']) near(moved.outputs[name], first.outputs[name], name);

  const twice = run({
    labels: Int32Array.of(...made.labels, ...made.labels), codes: Int32Array.of(...made.codes, ...made.codes.map(code => (code < 0 ? -1 : code + 3))),
    indptr: Int32Array.of(...made.indptr, ...made.indptr.slice(1).map(end => end + made.indices.length)), indices: Int32Array.of(...made.indices, ...made.indices.map(j => j + of.n)),
    types: 4, sections: 6,
  });
  near(twice.outputs.log2, first.outputs.log2, 'log2');
  near(twice.outputs.zscore, first.outputs.zscore.map(z => z * Math.SQRT2), 'z');
});

test('cells of one type alone, and a graph with no edge between cells that count, are refused with what was counted', () => {
  const { indptr, indices } = square(4);
  assert.throws(() => run({ labels: new Int32Array(16).fill(1), indptr, indices, types: 3 }), error => error.code === 'one-type' && error.facts.cells === 16 && error.facts.types === 1);
  const codes = Int32Array.from({ length: 16 }, (_, cell) => cell);
  assert.throws(() => run({ labels: Int32Array.from({ length: 16 }, (_, cell) => cell % 2), codes, indptr, indices, types: 2, sections: 16 }), error => error.code === 'no-typed-edge' && error.facts.across === indices.length);
});
