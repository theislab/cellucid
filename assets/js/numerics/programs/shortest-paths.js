/**
 * @fileoverview Shortest paths from many sources over a graph of
 * non-negative lengths: one row of distances a source, every vertex's
 * distance from it (Dijkstra 1959), as Palantir's waypoints need them.
 *
 * **What a distance is.** The least, over the paths from the source, of the
 * path's length summed in float64 from the source outwards, each edge's
 * float32 length added in turn. Rounded addition of non-negative numbers is
 * monotone, so that least sum is what every exact label-setting or
 * label-correcting search ends with, whatever order it takes vertices in:
 * the distances are fixed by the arithmetic, not by the order, and any
 * worker may take any source. A distance is written as float32 into its
 * source's row; a vertex no path reaches is at `Infinity`.
 *
 * **The queue: Dial's buckets** (Dial 1969). Buckets of a width Δ hold the
 * vertices whose distance falls in `[kΔ, (k + 1)Δ)`, on a circle of B
 * buckets (Dial's circular list), so a search takes the buckets in turn and
 * never sorts. A vertex is in at most one bucket, its two links in `next`
 * and `prev`, so a vertex whose distance falls moves to its new bucket.
 * The current bucket is taken as a batch: its list is detached and each of
 * its vertices taken once; a vertex the batch puts back into the same bucket
 * (an edge of length 0, or one shorter than Δ) is taken in the next batch of
 * that bucket, and a batch vertex whose distance falls is taken with the
 * smaller distance. So the search is exact for any width (each round of a
 * bucket is a Bellman–Ford round, polynomial however the bucket was
 * filled), and the width only decides how much work it takes:
 *
 * - **The width** is the least positive length, where no length is taken
 *   again: an edge leaves a vertex of bucket k for bucket k + 1 or later.
 *   Where the longest length is more than `RATIO` times the least, the
 *   width is the longest over `RATIO` instead, which bounds the circle and
 *   the buckets a search passes; the few lengths shorter than that width
 *   are taken again in their bucket's next batch. Developer doc 40, the trajectory's numerics, has the
 *   measurements on planted lengths.
 * - **The circle** holds `⌈longest/Δ⌉ + 2` buckets. A vertex taken from
 *   bucket k puts a neighbour at most `⌈longest/Δ⌉` buckets on, and one
 *   more where the arithmetic of a bucket's index rounds up; it can round
 *   no further while a distance is under 10¹⁵ widths, and a path of fewer
 *   than 2³¹ edges, each at most `RATIO + 1` widths long, is far shorter.
 *   So every queued vertex lies within one turn of the circle from the
 *   current bucket, a bucket never holds vertices of two turns, and a
 *   distance's place on the circle is found from how far its bucket lies
 *   past the current one, with no remainder of a division.
 * - **Empty buckets are skipped** through a bitmap of the buckets that hold
 *   a vertex, 32 buckets a word.
 *
 * **The locality order.** The search runs on the graph laid out in the
 * order `graph-order` makes (`perm`, `inv`: components as contiguous
 * ranges, each in breadth-first order), so the distances of a vertex's
 * neighbours lie near its own in memory. The graph comes laid out in that
 * order, by a step of its own (`ordered-graph.js`): the rows of distances
 * are the most a chain holds at once, and the graph as it was made is let
 * go before they are. A source's row of distances is written at scope rows.
 *
 * **The kernel.** A source's search is `scripts/wasm-numerics/shortest-paths.c`
 * (`paths_start`, `paths_step`), in WebAssembly on every engine and both
 * transports: it is faster than the same search in JavaScript end to end
 * in every engine (developer doc 40, the trajectory's numerics, has the times). The tests' twin
 * (`tests/helpers/shortest-paths-twin.mjs`) is that search in JavaScript,
 * the oracle the binaries are compared with bit for bit. The lengths'
 * scan and the summary are JavaScript here.
 *
 * **Steps.** A source's search runs in steps of `STEP_WORK` (vertices
 * taken, entries relaxed, buckets passed, distances written), so a stop or
 * a lending of its worker reaches it within a step; what a step leaves the
 * next is in its scratch (`cursor`, the queue, the distances), which lies in
 * the arena where the kernel points into it.
 *
 * **`D` is an output stream** (`engine/README.md`, "An output stream"): a
 * block of its rows a call, a source a unit, the blocks in turn; the chain
 * holds it in the arena or spills it to the computed store, and a later
 * step reads it as a stream. How many rows a block holds is the cut the
 * run is handed, never the program's: no byte of a result depends on it.
 * A source's count, sum and sum of squares of its finite distances go into
 * state by its row (a call that writes a block hands back integers only),
 * and a last call folds them in row order.
 *
 * Inputs: the graph in its order (`rowStart`, `column`, `weight`:
 * `ordered-graph`'s; lengths non-negative, a length of 0 an edge), `inv`
 * (`graph-order`'s), `sources` (scope rows; a source may repeat). Output
 * stream: `D` (f32, a row of `n` a source). Summary: `finite`, `sum` and
 * `sumSquares` of the finite values of `D` (the standard deviation of the
 * distances Palantir's weights are scaled by).
 *
 * @module numerics/programs/shortest-paths
 */

import { formatCountOf } from '../../utils/format-units.js';
import { AGAIN, defineProgram, outputRows } from '../program.js';
import { exampleGraph, exampleOrder } from './graph-input.js';
import { laidOut, orderedGraphBuffers, orderedGraphShapeOf } from './ordered-graph.js';

/**
 * The most the longest length is of the width: past it the width is the longest over it. Fewer buckets a turn cost
 * lengths taken again, more cost buckets passed; this one is the fastest on planted lengths (developer doc 40, the trajectory's numerics, has the
 * times).
 */
const RATIO = 2 ** 12;

/** The most buckets a circle holds: `⌈longest/Δ⌉ + 2`, where `longest/Δ` is at most `RATIO` rounded up once. */
const CIRCLE_MOST = RATIO + 3;

/** Words of the bitmap of filled buckets, 32 buckets a word. */
const FILLED_WORDS = Math.ceil(CIRCLE_MOST / 32);

/** Work a step of a unit does, about (vertices taken, entries relaxed, buckets passed, values written). */
const STEP_WORK = 2 ** 16;

/** Vertices a unit of `weights` reads the rows of: a cut of the data, not of the workers. */
const VERTICES_A_UNIT = 2 ** 14;

/** Float64 numbers of a search's place between its steps (the kernel's `cursor`). */
const CURSOR = 6;

/** @returns {never} */
function refuse(code, words) {
  throw Object.assign(new RangeError(`Program 'shortest-paths': ${words}`), { code });
}

export const SHORTEST_PATHS = defineProgram({
  id: 'shortest-paths',
  wasm: true,
  streams: { D: { output: { rows: (params, lengths) => lengths.sources, row: (params, lengths) => Math.max(1, lengths.rowStart - 1), type: 'f32' } } },

  shape(params, lengths, { D }) {
    const { n, entriesMost } = orderedGraphShapeOf('shortest-paths', lengths);
    if (lengths.inv !== n) refuse('shortest-paths-inv-length', `inv holds ${formatCountOf(lengths.inv ?? 0, 'vertex', 'vertices')}: the graph's order (graph-order), one a vertex (${n}).`);
    const sources = lengths.sources;
    return {
      n,
      entriesMost,
      sources,
      blocks: D.blocks,
      blockRows: D.blockRows,
      vertexUnits: Math.max(1, Math.ceil(n / VERTICES_A_UNIT)),
    };
  },

  buffers: S => ({
    // The graph in the locality order (`ordered-graph.js`): row p is vertex perm[p]'s, its columns its neighbours' places.
    ...orderedGraphBuffers(S, 'input'),
    inv: { type: 'i32', length: S.n, role: 'input' },
    sources: { type: 'i32', length: S.sources, role: 'input' },
    // A block of D's rows (the output stream), and by source its finite distances' count, sum and sum of squares.
    DHead: { type: 'i32', length: 4, role: 'stream', stream: 'D' },
    DRows: { type: 'f32', length: S.blockRows * Math.max(1, S.n), role: 'stream', stream: 'D' },
    rowStats: { type: 'f64', length: 3 * S.sources, role: 'state' },
    // A search's: each vertex's distance (in the order), its links in its bucket's list, the buckets' heads.
    dist: { type: 'f64', length: S.n, role: 'scratch' },
    next: { type: 'i32', length: S.n, role: 'scratch' },
    prev: { type: 'i32', length: S.n, role: 'scratch' },
    heads: { type: 'i32', length: CIRCLE_MOST, role: 'scratch' },
    filled: { type: 'i32', length: FILLED_WORDS, role: 'scratch' },
    cursor: { type: 'f64', length: CURSOR, role: 'scratch' },
  }),

  phases: {
    // The least positive length, the longest, and how many are no length (negative, infinite or NaN).
    weights: {
      units: S => S.vertexUnits,
      scratch: [],
      sends: () => 0,
      writes: () => {},
      partial: 3,
      merged: 3,
      merge(parts, units, out) {
        out[0] = Infinity;
        for (let u = 0; u < units; u++) {
          if (parts[u * 3] > 0 && parts[u * 3] < out[0]) out[0] = parts[u * 3];
          if (parts[u * 3 + 1] > out[1]) out[1] = parts[u * 3 + 1];
          out[2] += parts[u * 3 + 2];
        }
      },
      run(c, u) {
        const { n } = c.S;
        const { rowStart, weight } = c.v;
        let least = Infinity;
        let most = 0;
        let invalid = 0;
        for (let e = rowStart[Math.min(n, u * VERTICES_A_UNIT)], end = rowStart[Math.min(n, (u + 1) * VERTICES_A_UNIT)]; e < end; e++) {
          const length = weight[e];
          if (!(length >= 0 && length < Infinity)) invalid++;
          else {
            if (length > 0 && length < least) least = length;
            if (length > most) most = length;
          }
        }
        c.part[0] = least === Infinity ? 0 : least;
        c.part[1] = most;
        c.part[2] = invalid;
      },
    },

    // Block a[0] of D, a source a unit (its row of the block); a[1] 1/Δ, a[2] the circle's buckets. A unit past the last
    // source (the last block's) weighs nothing, so handed over the members share that block's sources.
    paths: {
      stream: 'D',
      units: S => S.blockRows,
      weight: (S, a, u) => (a[0] * S.blockRows + u < S.sources ? 1 : 0),
      scratch: ['dist', 'next', 'prev', 'heads', 'filled', 'cursor'],
      sends: (S, b) => b.DRows + S.blockRows * 3 * Float64Array.BYTES_PER_ELEMENT,
      writes: (S, a, u, P, into) => {
        const row = a[0] * S.blockRows + u;
        if (row >= S.sources) return;
        into.write('DRows', u * S.n, (u + 1) * S.n);
        into.write('rowStats', 3 * row, 3 * row + 3);
      },
      run(c, u, a) {
        const { n, sources: count, blockRows } = c.S;
        const row = a[0] * blockRows + u;
        if (row >= count) return undefined;
        const circle = a[2];
        const { x, at } = c;
        if (c.step === 0) {
          const source = c.v.sources[row];
          if (!(source >= 0 && source < n)) refuse('shortest-paths-source-outside', `source ${row} is vertex ${source}, and the graph has ${formatCountOf(n, 'vertex', 'vertices')}.`);
          x.paths_start(n, c.v.inv[source], circle, at.dist, at.next, at.prev, at.heads, at.filled, at.cursor);
        }
        const through = x.paths_step(
          n, u, row, a[1], circle, STEP_WORK, at.rowStart, at.column, at.weight, at.inv, at.DRows, at.rowStats,
          at.dist, at.next, at.prev, at.heads, at.filled, at.cursor,
        );
        return through === 1 ? undefined : AGAIN;
      },
    },

    // The sources' counts, sums and sums of squares, folded in row order.
    summary: {
      units: () => 1,
      scratch: [],
      sends: () => 0,
      writes: () => {},
      partial: 3,
      run(c) {
        const { rowStats } = c.v;
        for (let row = 0; row < c.S.sources; row++) {
          c.part[0] += rowStats[3 * row];
          c.part[1] += rowStats[3 * row + 1];
          c.part[2] += rowStats[3 * row + 2];
        }
      },
    },
  },

  *plan(S) {
    const weights = yield ['weights'];
    // A call's answer is the plan's until its next call: what the plan keeps of it is read now.
    const least = weights[0];
    const longest = weights[1];
    if (weights[2] > 0) refuse('shortest-paths-edge-length', `${formatCountOf(weights[2], 'edge')} of the graph ${weights[2] === 1 ? 'has' : 'have'} no length (negative, infinite or not a number); a shortest path needs lengths of 0 or more.`);
    if (S.sources === 0) return { summary: { finite: 0, sum: 0, sumSquares: 0 } };
    // The width (module overview): the least positive length, or the longest over RATIO; any width where none is.
    const width = longest === 0 ? 1 : longest > RATIO * least ? longest / RATIO : least;
    const perWidth = 1 / width;
    const circle = Math.ceil(longest * perWidth) + 2;
    for (let block = 0; block < S.blocks; block++) yield ['paths', block, perWidth, circle];
    const folded = yield ['summary'];
    return { summary: { finite: folded[0], sum: folded[1], sumSquares: folded[2] } };
  },

  // In entries and vertices visited: the lengths read once, and each source's search over its component and its row
  // written.
  work: S => [
    { phase: 'weights', count: S.entriesMost, calls: 1 },
    { phase: 'paths', count: S.sources * (S.n + S.entriesMost), calls: S.blocks },
    { phase: 'summary', count: S.sources, calls: 1 },

  ],

  // One worker's nanoseconds for one count of each phase's work, as one of a gang of every worker the pool runs, for
  // a price before this machine has run the program: what Palantir's graph of Suo's multiscale space measured in
  // Chromium, its entries counted as those it is expected to hold, as a price counts them (developer doc 40, the trajectory's numerics). Handed over, a
  // call's rows travel to the first worker. The first run's own rates take their place.
  rates: {
    shared: { weights: 3, paths: 3.1, summary: 1000 },
    handed: { weights: 3, paths: 3.4, summary: 1000 },
  },

  examples: [
    {
      name: 'planted groups with vertices alone, entries past the graph, repeated sources and blocks of three',
      params: {},
      inputs: rng => {
        const n = 900;
        const graph = exampleGraph(rng, { n, groups: 5, degree: 5, alone: 12, spare: 9, weightMost: 4 });
        const sources = Int32Array.from([0, 17, n - 1, 17, 450, n - 3, 3, 899]);
        return withRows({ ...shuffledGraph(rng, graph), sources }, 3);
      },
    },
    {
      name: 'lengths of 0, a least length far below the longest (a width over it) and several components',
      params: {},
      inputs: rng => {
        const n = 400;
        const graph = exampleGraph(rng, { n, groups: 9, degree: 3, alone: 4, weightMost: 2 });
        // A share of the lengths 0, a few far shorter than the rest.
        for (let e = 0; e < graph.indptr[n]; e++) {
          const i = rowOfEntry(graph.indptr, e);
          const j = graph.indices[e];
          if (i > j) continue;
          const kind = (i * 31 + j) % 11;
          const length = kind === 0 ? 0 : kind === 1 ? Math.fround(1e-9 * (1 + (i % 5))) : graph.data[e];
          setLength(graph, i, j, length);
          setLength(graph, j, i, length);
        }
        return withRows({ ...shuffledGraph(rng, graph), sources: Int32Array.from([5, 399, 120, 5, 0]) }, 4);
      },
    },
    {
      name: 'a long path: searches of several steps',
      params: {},
      inputs: rng => {
        const n = 30_000;
        const indptr = new Int32Array(n + 1);
        for (let i = 0; i < n; i++) indptr[i + 1] = indptr[i] + (i > 0 ? 1 : 0) + (i < n - 1 ? 1 : 0);
        const indices = new Int32Array(indptr[n]);
        const data = new Float32Array(indptr[n]);
        for (let i = 0, at = 0; i < n; i++) {
          if (i > 0) {
            indices[at] = i - 1;
            data[at++] = Math.fround(0.5 + ((i * 7) % 13) / 13);
          }
          if (i < n - 1) {
            indices[at] = i + 1;
            data[at++] = Math.fround(0.5 + (((i + 1) * 7) % 13) / 13);
          }
        }
        return withRows({ ...shuffledGraph(rng, { indptr, indices, data }), sources: Int32Array.from([0, 15_000, n - 1]) }, 2);
      },
    },
  ],
});

/**
 * An example's inputs with `D` given as the output stream it writes, cut
 * `blockRows` rows a block, and any other cut the comparison asks for.
 *
 * @param {Record<string, any>} inputs
 * @param {number} blockRows
 */
const withRows = (inputs, blockRows) => ({
  ...inputs,
  D: outputRows(SHORTEST_PATHS, 'D', {}, { rowStart: inputs.rowStart.length, sources: inputs.sources.length }, blockRows),
});

/**
 * An example's graph in a shuffled order, laid out, and where its vertices
 * lie in it.
 *
 * @param {{below: (n: number) => number}} rng
 * @param {{indptr: Int32Array, indices: Int32Array, data: Float32Array}} graph
 */
function shuffledGraph(rng, graph) {
  const order = exampleOrder(rng, graph.indptr.length - 1);
  const { rowStart, column, weight } = laidOut(graph, order);
  return { rowStart, column, weight, inv: order.inv };
}

/** The row an entry of a graph is in. @param {Int32Array} indptr @param {number} e */
function rowOfEntry(indptr, e) {
  let low = 0;
  let high = indptr.length - 2;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (indptr[middle] <= e) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** Set the length of entry (i, j) of an example's graph. */
function setLength({ indptr, indices, data }, i, j, length) {
  for (let e = indptr[i]; e < indptr[i + 1]; e++) {
    if (indices[e] === j) data[e] = length;
  }
}
