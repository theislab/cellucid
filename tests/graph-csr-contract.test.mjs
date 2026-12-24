/**
 * A neighbor graph handed to a computation in rows (`fillGraph`,
 * `data/anndata/reader/compute-reads.js`, asked for through the reader
 * worker's method table; `connectivity-edges.js` `symmetricCsrFromLines`):
 *
 * - the rows are the matrix scipy reads from the same file, restricted to
 *   the scope's cells in ascending original position, bit for bit: for a
 *   stored graph, a share of its cells, a priority-ordered file (whose rows
 *   are in another order), a file opened as a subsample, and a MuData
 *   modality's graph placed on the store's cells, over a port;
 * - the drawn edges and the rows are one graph: every edge the edge layer
 *   draws is an entry and its mirror of the rows, and nothing else is;
 * - one check refuses a graph for both: whatever the edge layer refuses,
 *   the rows refuse with the same words;
 * - a cell's own entry and a stored zero are no edge (the own weights are
 *   handed apart when asked for);
 * - the rows are written in ascending order a piece at a time, whatever
 *   order the lines arrive in;
 * - a directed graph (a neighbors result's distances, `directedCsrFromLines`)
 *   is handed over as stored, by rows or by columns, in any order of its
 *   lines, a stored zero kept and a cell's own entry left out, each entry
 *   checked as the symmetric check checks one, and not for symmetry.
 *
 * Without it a computation would cluster or lay out another graph than the
 * one the file holds and the page draws.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  connectivityEdgesFromLines,
  directedCsrFromLines,
  extractConnectivityEdges,
  symmetricCsrFromLines,
} from '../assets/js/data/connectivity-edges.js';
import { fillGraph, graphReadAhead, graphShape } from '../assets/js/data/anndata/reader/compute-reads.js';
import { GRAPH_PIECE_ELEMENTS } from '../assets/js/data/anndata/reader/fill-held.js';
import { memoryReport } from '../assets/js/data/memory-budget.js';
import { bitsOf, graphTargets, openFixture, readerOf, scopeOf, target, unpacked } from './helpers/compute-reads.mjs';

/** Fill a graph of a fixture and compare it with what scipy read. */
async function assertReference(fixture, entry, what) {
  const { call } = fixture;
  const scope = await scopeOf(fixture, entry.scope);
  // Read as far ahead as a plan judges the link once (a file of this machine: none past the next slab).
  const readAhead = await call('graphReadAhead');
  const shape = await call('graphShape', entry.key, { scope, readAhead });
  assert.equal(shape.n, entry.n, `${what}: the scope's cells`);
  assert.ok(shape.nnzBound >= entry.nnz, `${what}: ${shape.nnzBound} bounds the ${entry.nnz} entries`);
  assert.equal(shape.exact, entry.scope === 'every', `${what}: the bound counts only entries between two cells of the scope when every cell is in it`);
  if (shape.exact) assert.equal(shape.nnzBound, entry.stored ?? entry.nnz, `${what}: the stored entries`);
  const given = graphTargets(shape.n, shape.nnzBound, { diagonal: true });
  const filled = await call('fillGraph', entry.key, { scope, targets: given.targets, readAhead });
  const graph = await given.taken();
  assert.equal(filled.nnz, entry.nnz, `${what}: entries written`);
  assert.equal(filled.diagonal, entry.own, `${what}: cells with an entry of their own`);
  assert.deepEqual(bitsOf(graph.indptr), bitsOf(unpacked(entry.indptr)), `${what}: row pointers`);
  assert.deepEqual(bitsOf(graph.indices), bitsOf(unpacked(entry.indices)), `${what}: columns`);
  assert.deepEqual(bitsOf(graph.data), bitsOf(unpacked(entry.data)), `${what}: weights`);
  assert.deepEqual(bitsOf(graph.diagonal), bitsOf(unpacked(entry.diagonal)), `${what}: own weights`);
  assert.equal(filled.maxWeight, graph.data.reduce((most, weight) => Math.max(most, weight), 0), `${what}: the largest weight`);
  // The pattern alone (a step that reads which cells are joined): the same rows and columns, no weights handed over.
  const pattern = { indptr: target('i32', shape.n + 1), indices: target('i32', shape.nnzBound), diagonal: target('f32', shape.n) };
  const patterned = await call('fillGraph', entry.key, { scope, targets: Object.fromEntries(Object.entries(pattern).map(([name, made]) => [name, made.handoff])), readAhead });
  assert.equal(patterned.nnz, entry.nnz, `${what}: the pattern's entries`);
  const [indptr, indices, diagonal] = await Promise.all([pattern.indptr.taken(), pattern.indices.taken(), pattern.diagonal.taken()]);
  assert.deepEqual([bitsOf(indptr), bitsOf(indices.subarray(0, entry.nnz)), bitsOf(diagonal)], [bitsOf(graph.indptr), bitsOf(graph.indices), bitsOf(graph.diagonal)], `${what}: the pattern`);
}

for (const file of ['own-order.h5ad', 'priority.zarr.zip', 'mudata.h5mu']) {
  test(`the rows of every graph of ${file} are what scipy reads`, async t => {
    const fixture = await openFixture(t, file);
    if (file === 'priority.zarr.zip') assert.equal(fixture.opened.cellSubset.prioritySeed, 7, 'the file is read in its priority order');
    for (const entry of fixture.expected.graphs) {
      await assertReference(fixture, entry, `${entry.key} on ${entry.scope}`);
    }
  });
}

test('a file opened as a subsample gives its open cells\' graph, and any other scope\'s, as the file opened whole does', async t => {
  const fixture = await openFixture(t, 'priority.zarr.zip', { mode: 'subsample', k: 40 });
  assert.equal(fixture.opened.nObs, 40);
  assert.deepEqual(Array.from(fixture.opened.cellSubset.kept), fixture.expected.scopes.prefix, 'the open cells are the scope named prefix');
  for (const entry of fixture.expected.graphs) {
    await assertReference(fixture, entry, `${entry.key} on ${entry.scope}`);
  }
  const other = await openFixture(t, 'own-order.h5ad', { mode: 'subsample', k: 50 });
  for (const entry of other.expected.graphs.filter(one => one.scope !== 'prefix')) {
    await assertReference(other, entry, `${entry.key} on ${entry.scope}`);
  }
});

test('what a fill holds is counted while it runs, never more than its shape said a fill holds at its peak, and let go when it ends: also where the link is judged slower between the two', async t => {
  for (const file of ['priority.zarr.zip', 'own-order.h5ad']) {
    const reader = await readerOf(t, file);
    // The plan judges the link once and sizes the graph by it.
    const readAhead = graphReadAhead(reader);
    const shape = await graphShape(reader, 'connectivities', { readAhead });
    assert.ok(shape.checkBytes > 0, `${file}: what a fill holds is said before it runs`);
    // Then the link is judged slower than a disk (a web host measured near the line): a fill that judged again would
    // keep every entry of the graph asked for ahead.
    const judge = reader._graphReadAhead;
    reader._graphReadAhead = () => shape.nnzBound;
    const given = graphTargets(shape.n, shape.nnzBound);
    const seen = [];
    const yieldToForeground = reader.yieldToForeground;
    reader.yieldToForeground = function yieldAndLook() {
      seen.push(Object.entries(memoryReport().workingSet).filter(([part]) => part.startsWith('compute read')));
      return yieldToForeground.call(this);
    };
    await fillGraph(reader, 'connectivities', { targets: given.targets, signal: new AbortController().signal, readAhead });
    reader.yieldToForeground = yieldToForeground;
    reader._graphReadAhead = judge;
    const own = parts => parts.filter(([part]) => !part.startsWith('compute read scope rows'));
    assert.ok(seen.length > 0 && seen.every(parts => own(parts).length === 2 && parts.every(([, bytes]) => bytes > 0)), `${file}: its read of the lines and its check are each counted`);
    // The scope's rows, where the file stores its cells in another order, are counted apart, once.
    const ordered = file === 'priority.zarr.zip';
    assert.ok(seen.every(parts => parts.length - own(parts).length === (ordered ? 1 : 0)), `${file}: the scope's rows ${ordered ? 'counted apart' : 'are the file\'s, nothing looked up'}`);
    const most = Math.max(...seen.map(parts => parts.reduce((sum, [, bytes]) => sum + bytes, 0)));
    assert.ok(most <= shape.checkBytes, `${file}: the fill held ${most} bytes, its shape said ${shape.checkBytes}`);
    assert.deepEqual(Object.keys(memoryReport().workingSet).filter(part => part.startsWith('compute read')), [], `${file}: nothing is counted once it ended`);
  }
});

test('a fill holds of its pieces and of the reads under way no more than the graph\'s rows have: a small graph\'s size is its own, not a whole piece\'s or the link\'s', async t => {
  for (const file of ['priority.zarr.zip', 'own-order.h5ad']) {
    const reader = await readerOf(t, file);
    const asking = entries => graphShape(reader, 'connectivities', { readAhead: entries });
    const fromDisk = await asking(0);
    const ownEntries = await asking(fromDisk.nnzBound);
    // A web host's many connections, each filled: far more entries than this graph has.
    const overLink = await asking(1e9);
    // Its rows are written in pieces of at most a piece's entries, and none larger than the rows.
    assert.ok(fromDisk.checkBytes < 12 * GRAPH_PIECE_ELEMENTS, `${file}: ${fromDisk.nnzBound} entries said to hold ${fromDisk.checkBytes} bytes`);
    assert.ok(ownEntries.checkBytes > fromDisk.checkBytes, `${file}: what reads under way asked for is counted`);
    assert.equal(overLink.checkBytes, ownEntries.checkBytes, `${file}: a link keeping more asked for reads no more than the graph's lines`);
    // A share of the cells keeps as many entries asked for as every cell does while its entries are more: a price of a
    // share made from every cell's size keeps that part whole (`resolve.js` `graphSize`).
    const fixture = await openFixture(t, file);
    const [every, share] = await Promise.all(['every', 'share'].map(async name => fixture.call('graphShape', 'connectivities', { scope: await scopeOf(fixture, name), readAhead: 4 })));
    assert.ok(share.askedBytes > 0 && share.askedBytes === every.askedBytes, `${file}: a share asks ${share.askedBytes} bytes ahead, every cell ${every.askedBytes}`);
  }
});

test('a graph is refused by name, and an array that cannot hold it by size', async t => {
  const { call } = await openFixture(t, 'own-order.h5ad');
  const readAhead = 0;
  const shape = await call('graphShape', 'connectivities', { readAhead });
  await assert.rejects(call('graphShape', 'absent', { readAhead }), { code: 'obsp-missing' });
  await assert.rejects(call('fillGraph', 'distances', { targets: graphTargets(shape.n, 5 * shape.n).targets, readAhead }), { code: 'connectivity-not-symmetric' }, 'a matrix that is not symmetric does not pass the check');
  await assert.rejects(call('fillGraph', 'connectivities', { targets: graphTargets(shape.n, shape.nnzBound - 2).targets, readAhead }), { code: 'graph-entries-room' });
  const wrong = graphTargets(shape.n + 1, shape.nnzBound);
  await assert.rejects(call('fillGraph', 'connectivities', { targets: wrong.targets, readAhead }), { code: 'handoff-length' });
  await assert.rejects(call('fillGraph', 'connectivities', { scope: 'feedfacefeedface', targets: wrong.targets, readAhead }), { code: 'scope-cells-unknown' });
  // A read is handed how far ahead its plan reads: none judged, none read.
  await assert.rejects(call('fillGraph', 'connectivities', { targets: graphTargets(shape.n, shape.nnzBound).targets }), { code: 'graph-read-ahead' });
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
  await assert.rejects(rowsOf(linesOf(csrOf(n, [[0, 1, 1e300], [1, 2, 0.5]])), n), { code: 'graph-weight-float32' });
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
  await assert.rejects(rowsOf(short, 4), { code: 'connectivity-sparse-shape' });
});

// ---------------------------------------------------------------------------
// A directed graph: a neighbors result's distances.
// ---------------------------------------------------------------------------

/** A directed graph of `n` cells from `[source, target, weight]` triples as CSR, or as CSC (its lines the targets). */
function directedOf(n, triples, { byColumns = false, unsorted = false } = {}) {
  const lines = Array.from({ length: n }, () => []);
  for (const [source, target, weight] of triples) {
    if (byColumns) lines[target].push([source, weight]);
    else lines[source].push([target, weight]);
  }
  const indptr = new Int32Array(n + 1);
  const indices = [];
  const data = [];
  lines.forEach((line, at) => {
    line.sort((left, right) => (unsorted ? right[0] - left[0] : left[0] - right[0]));
    for (const [minor, weight] of line) {
      indices.push(minor);
      data.push(weight);
    }
    indptr[at + 1] = indices.length;
  });
  return { format: byColumns ? 'csc' : 'csr', shape: [n, n], indptr, indices: Int32Array.from(indices), data: Float32Array.from(data) };
}

/** The lines of a directed graph whose cells are stored in the order `stored`: every index its cell's line. */
function directedReordered(graph, stored) {
  const n = graph.shape[0];
  const lineOf = new Int32Array(n);
  stored.forEach((cell, line) => { lineOf[cell] = line; });
  const triples = [];
  for (let line = 0; line < n; line++) {
    for (let e = graph.indptr[line]; e < graph.indptr[line + 1]; e++) {
      const [source, target] = graph.format === 'csc' ? [graph.indices[e], line] : [line, graph.indices[e]];
      triples.push([lineOf[source], lineOf[target], graph.data[e]]);
    }
  }
  return { graph: directedOf(n, triples, { byColumns: graph.format === 'csc' }), positions: Uint32Array.from(stored) };
}

/** The rows `directedCsrFromLines` writes, assembled from its pieces. */
async function directedRowsOf(lines, n, { pieceElements = 16, entriesMost = lines.nnz } = {}) {
  const made = { indptr: new Int32Array(n + 1).fill(-1), indices: new Int32Array(entriesMost).fill(-1), data: new Float32Array(entriesMost).fill(NaN) };
  const write = Object.fromEntries(Object.keys(made).map(name => [name, (offset, values) => { made[name].set(values, offset); }]));
  const filled = await directedCsrFromLines({ ...lines, format: lines.format }, n, write, { entriesMost, pieceElements, pause: async () => {} });
  return { ...filled, indptr: made.indptr, indices: made.indices.subarray(0, filled.nnz), data: made.data.subarray(0, filled.nnz) };
}

test('a directed graph is handed over as stored, by rows or by columns, lines in any order, a stored zero kept and a cell\'s own entry left out', async () => {
  const n = 23;
  // Each cell to the two after it, one way only; a stored zero (a neighbor at no distance); a cell's own entry.
  const triples = [...Array.from({ length: n }, (_, i) => [i, (i + 1) % n, 1 + (i % 4)]), ...Array.from({ length: n }, (_, i) => [i, (i + 5) % n, 0.5 + i / 64]), [3, 9, 0], [7, 7, 2]];
  const expected = directedOf(n, triples.filter(([a, b]) => a !== b));
  const stored = Array.from({ length: n }, (_, i) => (i * 7 + 3) % n);
  for (const byColumns of [false, true]) {
    const graph = directedOf(n, triples, { byColumns });
    const moved = directedReordered(graph, stored);
    for (const [what, lines] of [
      ['held whole', () => ({ ...linesOf(graph), format: graph.format })],
      ['in slabs of lines that do not ascend', () => ({ ...linesOf(directedOf(n, triples, { byColumns, unsorted: true }), { slabLines: 4 }), format: graph.format })],
      ['lines in another order', () => ({ ...linesOf(moved.graph, { slabLines: 5, positions: moved.positions }), format: graph.format })],
    ]) {
      const label = `${byColumns ? 'by columns' : 'by rows'}, ${what}`;
      const rows = await directedRowsOf(lines(), n);
      assert.deepEqual(rows.indptr, expected.indptr, `${label}: row pointers`);
      assert.deepEqual(rows.indices, expected.indices, `${label}: columns`);
      assert.deepEqual(bitsOf(rows.data), bitsOf(expected.data), `${label}: weights, the zero kept`);
      assert.equal(rows.maxWeight, 4);
    }
  }
  // Each entry is checked as a symmetric graph's is; symmetry is not asked.
  await assert.rejects(directedRowsOf({ ...linesOf(directedOf(3, [[0, 1, -1]])), format: 'csr' }, 3), { code: 'connectivity-weights-negative' });
  await assert.rejects(directedRowsOf({ ...linesOf(directedOf(3, [[0, 1, NaN]])), format: 'csr' }, 3), { code: 'connectivity-weights-finite' });
  await assert.rejects(directedRowsOf({ ...linesOf(directedOf(3, [[0, 1, 1], [0, 1, 2]])), format: 'csr' }, 3), { code: 'connectivity-duplicate' });
  await assert.rejects(directedRowsOf({ ...linesOf(directedOf(3, [[0, 1, 1]])), format: 'csr' }, 3, { entriesMost: 0 }), { code: 'graph-entries-room' });
});
