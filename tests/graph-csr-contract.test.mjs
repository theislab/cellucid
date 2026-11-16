/**
 * A neighbor graph handed to a computation in rows (`fillGraph`,
 * `data/anndata/reader/compute-reads.js`, asked for through the reader
 * worker's method table; `connectivity-edges.js` `symmetricCsrFromLines`,
 * `rowsCsrInto`):
 *
 * - the rows are the matrix scipy reads from the same file, restricted to
 *   the scope's cells in ascending original position, bit for bit: for a
 *   stored graph, a share of its cells, a priority-ordered file (whose rows
 *   are in another order), a file opened as a subsample, and a MuData
 *   modality's graph placed on the store's cells; in shared memory and over
 *   a port alike;
 * - the drawn edges and the rows are one graph: every edge the edge layer
 *   draws is an entry and its mirror of the rows, and nothing else is;
 * - one check refuses a graph for both: whatever the edge layer refuses,
 *   the rows refuse with the same words;
 * - a cell's own entry and a stored zero are no edge (the own weights are
 *   handed apart when asked for); a matrix handed over in rows without the
 *   symmetry keeps both;
 * - the rows are written in ascending order a piece at a time, whatever
 *   order the lines arrive in.
 *
 * Without it a computation would cluster or lay out another graph than the
 * one the file holds and the page draws.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  connectivityEdgesFromLines,
  extractConnectivityEdges,
  rowsCsrInto,
  symmetricCsrFromLines,
} from '../assets/js/data/connectivity-edges.js';
import { fillGraph, graphShape } from '../assets/js/data/anndata/reader/compute-reads.js';
import { memoryReport } from '../assets/js/data/memory-budget.js';
import { bitsOf, graphTargets, openFixture, readerOf, scopeOf, unpacked } from './helpers/compute-reads.mjs';

/** Fill a graph of a fixture and compare it with what scipy read. */
async function assertReference(fixture, entry, transport, what) {
  const { call } = fixture;
  const scope = await scopeOf(fixture, entry.scope);
  const shape = await call('graphShape', entry.key, { scope });
  assert.equal(shape.n, entry.n, `${what}: the scope's cells`);
  assert.ok(shape.nnzBound >= entry.nnz, `${what}: ${shape.nnzBound} bounds the ${entry.nnz} entries`);
  assert.equal(shape.exact, entry.scope === 'every', `${what}: the bound counts only entries between two cells of the scope when every cell is in it`);
  if (shape.exact) assert.equal(shape.nnzBound, entry.stored ?? entry.nnz, `${what}: the stored entries`);
  const symmetric = entry.check === 'symmetric';
  const given = graphTargets(transport, shape.n, shape.nnzBound, { diagonal: symmetric });
  const filled = await call('fillGraph', entry.key, { scope, check: entry.check, targets: given.targets });
  const graph = await given.taken();
  assert.equal(filled.nnz, entry.nnz, `${what}: entries written`);
  assert.equal(filled.diagonal, entry.own, `${what}: cells with an entry of their own`);
  assert.deepEqual(bitsOf(graph.indptr), bitsOf(unpacked(entry.indptr)), `${what}: row pointers`);
  assert.deepEqual(bitsOf(graph.indices), bitsOf(unpacked(entry.indices)), `${what}: columns`);
  assert.deepEqual(bitsOf(graph.data), bitsOf(unpacked(entry.data)), `${what}: weights`);
  if (symmetric) assert.deepEqual(bitsOf(graph.diagonal), bitsOf(unpacked(entry.diagonal)), `${what}: own weights`);
  assert.equal(filled.maxWeight, graph.data.reduce((most, weight) => Math.max(most, weight), 0), `${what}: the largest weight`);
  assert.ok(given.untouched(), `${what}: nothing is written outside the arrays`);
}

for (const file of ['own-order.h5ad', 'priority.zarr.zip', 'mudata.h5mu']) {
  for (const transport of ['shared', 'port']) {
    test(`the rows of every graph of ${file} are what scipy reads, ${transport === 'shared' ? 'in shared memory' : 'over a port'}`, async t => {
      const fixture = await openFixture(t, file);
      if (file === 'priority.zarr.zip') assert.equal(fixture.opened.cellSubset.prioritySeed, 7, 'the file is read in its priority order');
      for (const entry of fixture.expected.graphs) {
        await assertReference(fixture, entry, transport, `${entry.key} on ${entry.scope}`);
      }
    });
  }
}

test('a file opened as a subsample gives its open cells\' graph, and any other scope\'s, as the file opened whole does', async t => {
  const fixture = await openFixture(t, 'priority.zarr.zip', { mode: 'subsample', k: 40 });
  assert.equal(fixture.opened.nObs, 40);
  assert.deepEqual(Array.from(fixture.opened.cellSubset.kept), fixture.expected.scopes.prefix, 'the open cells are the scope named prefix');
  for (const entry of fixture.expected.graphs) {
    await assertReference(fixture, entry, 'shared', `${entry.key} on ${entry.scope}`);
  }
  const other = await openFixture(t, 'own-order.h5ad', { mode: 'subsample', k: 50 });
  for (const entry of other.expected.graphs.filter(one => one.scope !== 'prefix')) {
    await assertReference(other, entry, 'port', `${entry.key} on ${entry.scope}`);
  }
});

test('what a fill holds is counted while it runs and let go when it ends', async t => {
  const reader = await readerOf(t, 'priority.zarr.zip');
  const shape = await graphShape(reader, 'connectivities');
  assert.ok(shape.checkBytes > 0, 'what the check holds is said before it runs');
  const given = graphTargets('shared', shape.n, shape.nnzBound);
  const seen = [];
  const yieldToForeground = reader.yieldToForeground;
  reader.yieldToForeground = function yieldAndLook() {
    seen.push(Object.entries(memoryReport().workingSet).filter(([part]) => part.startsWith('compute read')).map(([, bytes]) => bytes));
    return yieldToForeground.call(this);
  };
  await fillGraph(reader, 'connectivities', { targets: given.targets });
  assert.ok(seen.length > 0 && seen.every(parts => parts.length === 2 && parts.every(bytes => bytes > 0)), 'the scope\'s rows and the check are each counted');
  assert.deepEqual(Object.keys(memoryReport().workingSet).filter(part => part.startsWith('compute read')), [], 'nothing is counted once it ended');
});

test('a graph is refused by name, and an array that cannot hold it by size', async t => {
  const { call } = await openFixture(t, 'own-order.h5ad');
  const shape = await call('graphShape', 'connectivities');
  await assert.rejects(call('graphShape', 'absent'), /obsp\['absent'\] does not exist/);
  await assert.rejects(call('fillGraph', 'distances', { targets: graphTargets('shared', shape.n, 5 * shape.n).targets }), /exactly symmetric/, 'a matrix that is not symmetric does not pass the check');
  await assert.rejects(call('fillGraph', 'connectivities', { targets: graphTargets('port', shape.n, shape.nnzBound - 2).targets }), /has room for/);
  await assert.rejects(call('fillGraph', 'distances', { check: 'rows', targets: graphTargets('shared', shape.n, 10).targets }), /has room for/);
  const wrong = graphTargets('shared', shape.n + 1, shape.nnzBound);
  await assert.rejects(call('fillGraph', 'connectivities', { targets: wrong.targets }), /row pointers of this graph are/);
  await assert.rejects(call('fillGraph', 'connectivities', { check: 'either', targets: wrong.targets }), /'symmetric' or handed over in 'rows'/);
  await assert.rejects(call('fillGraph', 'distances', { check: 'rows', targets: graphTargets('shared', shape.n, 10, { diagonal: true }).targets }), /only from a symmetric graph/);
  await assert.rejects(call('fillGraph', 'connectivities', { scope: 'feedfacefeedface', targets: wrong.targets }), /scope feedfacefeedface are not known here/);
});

// ---------------------------------------------------------------------------
// The check and its two finishers, on graphs held in memory.
// ---------------------------------------------------------------------------

/** A symmetric graph of `n` cells from undirected `[a, b, weight]` triples (a === b: a cell's own entry), as CSR. */
function csrOf(n, triples, { Weights = Float64Array, unsorted = false } = {}) {
  const rows = Array.from({ length: n }, () => []);
  for (const [a, b, weight] of triples) {
    rows[a].push([b, weight]);
    if (a !== b) rows[b].push([a, weight]);
  }
  const indptr = new Int32Array(n + 1);
  const indices = [];
  const data = [];
  rows.forEach((row, cell) => {
    row.sort((left, right) => (unsorted ? right[0] - left[0] : left[0] - right[0]));
    for (const [column, weight] of row) {
      indices.push(column);
      data.push(weight);
    }
    indptr[cell + 1] = indices.length;
  });
  return { format: 'csr', shape: [n, n], indptr, indices: Int32Array.from(indices), data: Weights.from(data) };
}

/** A held graph as lines in slabs of `slabLines` lines; with `positions`, as lines in another order than the cells'. */
function linesOf(graph, { slabLines = Infinity, positions = null } = {}) {
  const n = graph.shape[0];
  const { indptr, indices, data } = graph;
  async function* slabs() {
    for (let start = 0; start < n; start += slabLines) {
      const end = Math.min(n, start + slabLines);
      const from = indptr[start];
      const pointers = Float64Array.from({ length: end - start + 1 }, (_, i) => indptr[start + i] - from);
      yield { start, end, pointers, indices: indices.subarray(from, indptr[end]), data: data.subarray(from, indptr[end]) };
    }
  }
  return { nnz: indices.length, float32: data instanceof Float32Array, relabel: positions === null ? null : { positions, nCells: n }, slabs: slabs() };
}

/** The lines of `graph` when its cells are stored in the order `stored` (line `l` is cell `stored[l]`): `{graph, positions}`. */
function reordered(graph, stored) {
  const n = graph.shape[0];
  const lineOf = new Int32Array(n);
  stored.forEach((cell, line) => { lineOf[cell] = line; });
  const triples = [];
  for (let cell = 0; cell < n; cell++) {
    for (let e = graph.indptr[cell]; e < graph.indptr[cell + 1]; e++) {
      if (graph.indices[e] >= cell) triples.push([lineOf[cell], lineOf[graph.indices[e]], graph.data[e]]);
    }
  }
  return { graph: csrOf(n, triples, { Weights: graph.data.constructor }), positions: Uint32Array.from(stored) };
}

/** The rows `symmetricCsrFromLines` writes of `lines`, assembled from its pieces, with the offsets each array was written at. */
async function rowsOf(lines, n, { pieceElements = 64, diagonal = false, entriesMost = lines.nnz } = {}) {
  const made = { indptr: new Int32Array(n + 1).fill(-1), indices: new Int32Array(entriesMost).fill(-1), data: new Float32Array(entriesMost).fill(NaN), diagonal: new Float32Array(n).fill(NaN) };
  const offsets = { indptr: [], indices: [], data: [], diagonal: [] };
  const writer = name => (offset, values) => {
    offsets[name].push([offset, values.length]);
    made[name].set(values, offset);
  };
  const write = { indptr: writer('indptr'), indices: writer('indices'), data: writer('data'), ...(diagonal ? { diagonal: writer('diagonal') } : {}) };
  const filled = await symmetricCsrFromLines(lines, n, write, { entriesMost, pieceElements, pause: async () => {} });
  return { ...filled, indptr: made.indptr, indices: made.indices.subarray(0, filled.nnz), data: made.data.subarray(0, filled.nnz), own: made.diagonal, offsets };
}

/** The rows a graph has: both directions of every triple that is an edge, ascending, float32. */
function expectedRows(n, triples) {
  const edges = triples.filter(([a, b, weight]) => a !== b && weight !== 0);
  const graph = csrOf(n, edges, { Weights: Float32Array });
  return { indptr: graph.indptr, indices: graph.indices, data: graph.data };
}

const RING = n => Array.from({ length: n }, (_, i) => [i, (i + 1) % n, 1 / (1 + (i % 5))]).concat(Array.from({ length: n }, (_, i) => [i, (i + 7) % n, 0.125 + i / (8 * n)]));

test('the drawn edges and the rows are one graph, for float32 and float64 weights, lines in any order and slabs of any size', async () => {
  const n = 53;
  const triples = RING(n).filter(([a, b]) => a !== b);
  const stored = Array.from({ length: n }, (_, i) => (i * 17 + 5) % n);
  for (const Weights of [Float32Array, Float64Array]) {
    const graph = csrOf(n, triples, { Weights });
    const expected = expectedRows(n, triples);
    const moved = reordered(graph, stored);
    for (const [what, lines, edgeLines] of [
      ['held whole', () => linesOf(graph), () => linesOf(graph)],
      ['in slabs', () => linesOf(graph, { slabLines: 5 }), () => linesOf(graph, { slabLines: 5 })],
      ['lines that do not ascend', () => linesOf(csrOf(n, triples, { Weights, unsorted: true }), { slabLines: 9 }), () => linesOf(csrOf(n, triples, { Weights, unsorted: true }))],
      ['lines in another order', () => linesOf(moved.graph, { slabLines: 11, positions: moved.positions }), () => linesOf(moved.graph, { positions: moved.positions })],
    ]) {
      const rows = await rowsOf(lines(), n);
      assert.deepEqual(rows.indptr, expected.indptr, `${Weights.name}, ${what}: row pointers`);
      assert.deepEqual(rows.indices, expected.indices, `${Weights.name}, ${what}: columns`);
      assert.deepEqual(bitsOf(rows.data), bitsOf(expected.data), `${Weights.name}, ${what}: weights`);
      // Every drawn edge is an entry above its row of the rows, with the strength of its weight; and there are no others.
      const edges = await connectivityEdgesFromLines(edgeLines(), n);
      assert.equal(2 * edges.nEdges, rows.nnz, `${Weights.name}, ${what}: each edge is two entries`);
      let edge = 0;
      for (let cell = 0; cell < n; cell++) {
        for (let e = rows.indptr[cell]; e < rows.indptr[cell + 1]; e++) {
          if (rows.indices[e] < cell) continue;
          assert.equal(edges.partners[edge], rows.indices[e], `${Weights.name}, ${what}: edge ${edge}'s partner`);
          assert.ok(edge >= edges.forwardOffsets[cell] && edge < edges.forwardOffsets[cell + 1], `${Weights.name}, ${what}: edge ${edge} is cell ${cell}'s`);
          edge++;
        }
      }
      assert.equal(edge, edges.nEdges);
      assert.equal(Math.fround(edges.maxWeight), rows.maxWeight, `${Weights.name}, ${what}: the strongest weight`);
    }
  }
});

test('the rows are written in ascending order a piece at a time, a row never cut, a row longer than a piece whole', async () => {
  const n = 40;
  // The first cell and the last are joined to every other cell: their rows are longer than a piece, the
  // first made of later cells alone and the last of earlier ones alone.
  const inner = RING(n).filter(([a, b]) => a !== b && ![a, b].includes(0) && ![a, b].includes(n - 1));
  const triples = [...inner, ...Array.from({ length: n - 1 }, (_, i) => [0, i + 1, 0.5]), ...Array.from({ length: n - 2 }, (_, i) => [i + 1, n - 1, 0.25 + i / 256])];
  const graph = csrOf(n, triples);
  const rows = await rowsOf(linesOf(graph, { slabLines: 6 }), n, { pieceElements: 16 });
  assert.deepEqual(rows.indices, expectedRows(n, triples).indices);
  assert.deepEqual(bitsOf(rows.data), bitsOf(expectedRows(n, triples).data));
  for (const name of ['indices', 'data', 'indptr']) {
    let next = 0;
    for (const [offset, length] of rows.offsets[name]) {
      assert.equal(offset, next, `${name}: each piece follows the one before it`);
      next += length;
    }
    assert.equal(next, name === 'indptr' ? n + 1 : rows.nnz, `${name} is written whole`);
  }
  assert.ok(rows.offsets.indices.length > 3, 'in several pieces');
  const ends = new Set(rows.indptr);
  let at = 0;
  for (const [, length] of rows.offsets.indices) {
    at += length;
    assert.ok(ends.has(at), 'a piece ends where a row does');
  }
});

test('a cell\'s own entry and a stored zero are no edge; the own weights are handed apart when asked for', async () => {
  const n = 12;
  const triples = [[0, 1, 0.5], [1, 2, 0], [2, 3, 0.25], [3, 3, 2], [5, 5, 0.75], [4, 9, 1], [9, 9, 0]];
  const expected = expectedRows(n, triples);
  for (const Weights of [Float32Array, Float64Array]) {
    const graph = csrOf(n, triples, { Weights });
    const rows = await rowsOf(linesOf(graph), n, { diagonal: true });
    assert.deepEqual(rows.indices, expected.indices);
    assert.deepEqual(bitsOf(rows.data), bitsOf(expected.data));
    assert.equal(rows.diagonal, 2, 'two cells store a weight to themselves');
    assert.deepEqual(Array.from(rows.own), [0, 0, 0, 2, 0, 0.75, 0, 0, 0, 0, 0, 0]);
    // In another order, each own weight is its cell's.
    const stored = Array.from({ length: n }, (_, i) => (i * 5 + 2) % n);
    const moved = reordered(graph, stored);
    const placed = await rowsOf(linesOf(moved.graph, { positions: moved.positions }), n, { diagonal: true });
    assert.deepEqual(Array.from(placed.own), Array.from(rows.own));
    assert.deepEqual(placed.indices, expected.indices);
    assert.equal(extractConnectivityEdges(graph, n).nEdges, 3, 'the edge layer draws the same three edges');
  }
});

test('a weight too small for a float32 stays an edge, and one too large is refused', async () => {
  const n = 4;
  const tiny = await rowsOf(linesOf(csrOf(n, [[0, 1, 1e-60], [1, 2, 0.5]])), n);
  assert.deepEqual(Array.from(tiny.indices), [1, 0, 2, 1]);
  assert.deepEqual(Array.from(tiny.data), [2 ** -149, 2 ** -149, 0.5, 0.5], 'the smallest float32 above zero, never 0');
  await assert.rejects(rowsOf(linesOf(csrOf(n, [[0, 1, 1e300], [1, 2, 0.5]])), n), /more than a float32 holds/);
});

/** Graphs the check refuses, each with the words of its refusal. */
const REFUSED = [
  ['an entry without its mirror', { ...csrOf(3, [[0, 1, 1]]), indptr: Int32Array.of(0, 1, 1, 1), indices: Int32Array.of(1), data: Float64Array.of(1) }, /exactly symmetric/],
  ['a mirror of another weight', (() => { const graph = csrOf(3, [[0, 1, 1], [1, 2, 1]]); graph.data[0] = 0.5; return graph; })(), /exactly symmetric/],
  ['a coordinate stored twice', { format: 'csr', shape: [2, 2], indptr: Int32Array.of(0, 2, 4), indices: Int32Array.of(1, 1, 0, 0), data: Float64Array.of(1, 1, 1, 1) }, /duplicate coordinate/],
  ['an index outside the cells', { format: 'csr', shape: [2, 2], indptr: Int32Array.of(0, 1, 2), indices: Int32Array.of(2, 0), data: Float64Array.of(1, 1) }, /outside cell bounds/],
  ['a negative weight', csrOf(3, [[0, 1, -1]]), /non-negative/],
  ['a weight that is not a number', csrOf(3, [[0, 1, NaN]]), /finite/],
  ['an infinite weight', csrOf(3, [[0, 1, Infinity]]), /finite/],
];

test('whatever the edge layer refuses of a graph, the rows refuse with the same words', async () => {
  for (const [what, graph, words] of REFUSED) {
    const n = graph.shape[0];
    const drawn = await connectivityEdgesFromLines(linesOf(graph), n).then(() => null, error => error);
    const inRows = await rowsOf(linesOf(graph), n).then(() => null, error => error);
    assert.match(drawn?.message ?? 'not refused', words, `${what}: the drawn edges`);
    assert.equal(inRows?.message, drawn.message, `${what}: the rows`);
  }
  // Lines that never arrive, or arrive twice, are refused alike.
  const short = { ...linesOf(csrOf(4, [[0, 1, 1]])), slabs: (async function* none() {})() };
  await assert.rejects(rowsOf(short, 4), /square and cell-aligned/);
});

/** The rows `rowsCsrInto` assembles of `graph` (lines from `lines()` each time it is asked). */
async function assembled(lines, n, room) {
  const into = { indptr: new Int32Array(n + 1).fill(-1), indices: new Int32Array(room).fill(-1), data: new Float32Array(room).fill(NaN) };
  const filled = await rowsCsrInto(lines, n, into, { pause: async () => {} });
  return { ...filled, indptr: into.indptr, indices: into.indices.subarray(0, filled.nnz), data: into.data.subarray(0, filled.nnz), past: into.indices.subarray(filled.nnz) };
}

test('a matrix handed over in rows keeps every stored entry, in any order of its lines, and passes the same refusals of an entry', async () => {
  const n = 9;
  // Not symmetric: each cell's row names two later cells, one with a stored zero, one cell its own.
  const indptr = Int32Array.from({ length: n + 1 }, (_, i) => 2 * i);
  const indices = Int32Array.from({ length: 2 * n }, (_, e) => (e % 2 === 0 ? (e / 2 + 1) % n : ((e - 1) / 2 + 4) % n));
  const data = Float64Array.from({ length: 2 * n }, (_, e) => (e === 3 ? 0 : 0.5 + e));
  indices[10] = 5;
  const graph = { format: 'csr', shape: [n, n], indptr, indices, data };
  const sortedRows = () => {
    const out = { indices: [], data: [] };
    for (let cell = 0; cell < n; cell++) {
      const row = [[indices[2 * cell], data[2 * cell]], [indices[2 * cell + 1], data[2 * cell + 1]]].sort((a, b) => a[0] - b[0]);
      for (const [column, value] of row) {
        out.indices.push(column);
        out.data.push(Math.fround(value));
      }
    }
    return out;
  };
  const lineSlabs = (positions = null) => () => {
    async function* slabs() {
      for (let start = 0; start < n; start += 4) {
        const end = Math.min(n, start + 4);
        yield {
          start, end,
          pointers: Float64Array.from({ length: end - start + 1 }, (_, i) => 2 * i),
          indices: lineIndices.subarray(2 * start, 2 * end),
          data: lineData.subarray(2 * start, 2 * end),
        };
      }
    }
    return { nnz: 2 * n, float32: false, relabel: positions === null ? null : { positions, nCells: n }, slabs: slabs() };
  };
  let lineIndices = indices;
  let lineData = data;
  const inOrder = await assembled(lineSlabs(), n, 2 * n + 3);
  assert.deepEqual(Array.from(inOrder.indptr), Array.from(indptr));
  assert.deepEqual(Array.from(inOrder.indices), sortedRows().indices, 'each row ascending');
  assert.deepEqual(Array.from(inOrder.data), sortedRows().data, 'a stored zero is kept');
  assert.equal(inOrder.diagonal, 1, 'a cell\'s own entry is kept and counted');
  assert.ok(inOrder.past.every(value => value === -1), 'nothing is written past the entries');
  // The same matrix with its lines stored in another order: line l is cell stored[l], each column a line.
  const stored = Uint32Array.from({ length: n }, (_, i) => (i * 4 + 3) % n);
  const lineOf = new Int32Array(n);
  stored.forEach((cell, line) => { lineOf[cell] = line; });
  lineIndices = new Int32Array(2 * n);
  lineData = new Float64Array(2 * n);
  stored.forEach((cell, line) => {
    for (const k of [0, 1]) {
      lineIndices[2 * line + k] = lineOf[indices[2 * cell + k]];
      lineData[2 * line + k] = data[2 * cell + k];
    }
  });
  let asked = 0;
  const placedLines = lineSlabs(stored);
  const placed = await assembled(() => { asked++; return placedLines(); }, n, 2 * n);
  assert.equal(asked, 2, 'two passes over the lines: one counts each row, one puts each line at its row');
  assert.deepEqual(Array.from(placed.indptr), Array.from(indptr));
  assert.deepEqual(Array.from(placed.indices), sortedRows().indices);
  assert.deepEqual(Array.from(placed.data), sortedRows().data);
  // Lines that say each line's entries themselves are read once.
  asked = 0;
  const counted = await assembled(() => { asked++; return { ...placedLines(), pointers: Float64Array.from({ length: n + 1 }, (_, i) => 2 * i) }; }, n, 2 * n);
  assert.equal(asked, 1, 'one pass over the lines');
  assert.deepEqual(Array.from(counted.indices), sortedRows().indices);
  assert.deepEqual(Array.from(counted.data), sortedRows().data);
  await assert.rejects(
    assembled(() => ({ ...placedLines(), pointers: Float64Array.from({ length: n + 1 }, (_, i) => (i === 0 ? 0 : 2 * i + 1)) }), n, 2 * n + 1),
    /once each, in order/,
    'lines that are not the ones counted are refused',
  );
  // The refusals of an entry are the one check's; a matrix that is not symmetric is not one of them.
  for (const [what, refused, words] of REFUSED.filter(([, , words]) => !/symmetric/.test(words.source))) {
    await assert.rejects(assembled(() => linesOf(refused), refused.shape[0], 8), words, what);
  }
  await assert.rejects(assembled(lineSlabs(), n, 2 * n - 1), /has room for/);
});
