/**
 * @fileoverview A weighted graph as a kernel program reads one: what the
 * layout and the clustering share of their input.
 *
 * The graph is a symmetric sparse matrix in rows (`indptr`, `indices`,
 * `data`), as `fuzzy-graph.js` writes it and as a file stores
 * `obsp['connectivities']`: columns ascend in a row, an entry and its mirror
 * hold the same weight, no row holds itself, no weight is 0. Whoever hands a
 * stored graph over has checked that (the reader's one check of a graph);
 * a program here does not check again.
 *
 * `indices` and `data` may be longer than the graph: in a chain they are an
 * earlier step's buffers, as long as that step could have filled them. The
 * entries are those before `indptr[n]`, and nothing past it is read.
 *
 * @module numerics/programs/graph-input
 */

import { formatCountOf } from '../../utils/format-units.js';

/**
 * What a run's shape takes from a graph's lengths: its vertices and the
 * most entries it can hold. Throws, naming the program, when the lengths
 * are no graph's.
 *
 * @param {string} id - The program's id
 * @param {Record<string, number>} lengths - Of `indptr`, `indices` and `data`
 * @returns {{n: number, entriesMost: number}}
 */
export function graphShapeOf(id, lengths) {
  if (!(lengths.indptr >= 1)) throw new RangeError(`Program '${id}': the graph has ${formatCountOf(lengths.indptr ?? 0, 'row pointer')}; a graph of n vertices has n + 1.`);
  if (lengths.indices !== lengths.data) {
    throw new RangeError(`Program '${id}': the graph holds ${formatCountOf(lengths.indices, 'column')} and ${formatCountOf(lengths.data, 'weight')}, not one of each an entry.`);
  }
  return { n: lengths.indptr - 1, entriesMost: lengths.indices };
}

/**
 * The three input buffers of a graph.
 *
 * @param {{n: number, entriesMost: number}} S
 */
export const graphBuffers = S => ({
  indptr: { type: 'i32', length: S.n + 1, role: 'input' },
  indices: { type: 'i32', length: S.entriesMost, role: 'input' },
  data: { type: 'f32', length: S.entriesMost, role: 'input' },
});

/**
 * A graph for an example: `groups` groups of vertices, each vertex joined
 * to about `degree` others, most of them of its own group, with float32
 * weights of (0, 1] (`weightMost` scales them). `alone` vertices have no
 * edge. `spare` more elements follow the entries in `indices` and `data`,
 * holding values no graph has: a program that read them would show it.
 *
 * @param {{unit: () => number, below: (n: number) => number}} rng
 * @param {{n: number, groups?: number, degree?: number, alone?: number, spare?: number, weightMost?: number}} of
 * @returns {{indptr: Int32Array, indices: Int32Array, data: Float32Array}}
 */
export function exampleGraph(rng, { n, groups = 4, degree = 6, alone = 0, spare = 0, weightMost = 1 }) {
  /** @type {Array<Map<number, number>>} */
  const rows = Array.from({ length: n }, () => new Map());
  const connected = n - Math.min(alone, n);
  for (let i = 0; i < connected; i++) {
    for (let edge = 0; edge < degree && connected > 1; edge++) {
      // Mostly a vertex of the same group (the vertices of a group are i, i + groups, …).
      const inside = rng.below(8) > 0;
      let j = inside ? (i % groups) + groups * rng.below(Math.ceil(connected / groups)) : rng.below(connected);
      if (j >= connected) j = i % groups;
      if (j === i || j >= connected) continue;
      // A few weights of exactly the largest, a few too small to matter, the rest in between.
      const kind = rng.below(10);
      const weight = Math.fround(weightMost * (kind === 0 ? 1 : kind === 1 ? 1e-4 * (1 + rng.unit()) : 0.05 + 0.95 * rng.unit()));
      rows[i].set(j, weight);
      rows[j].set(i, weight);
    }
  }
  const indptr = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) indptr[i + 1] = indptr[i] + rows[i].size;
  const indices = new Int32Array(indptr[n] + spare).fill(-7);
  const data = new Float32Array(indptr[n] + spare).fill(NaN);
  for (let i = 0; i < n; i++) {
    const columns = [...rows[i].keys()].sort((left, right) => left - right);
    columns.forEach((j, at) => {
      indices[indptr[i] + at] = j;
      data[indptr[i] + at] = /** @type {number} */ (rows[i].get(j));
    });
  }
  return { indptr, indices, data };
}
