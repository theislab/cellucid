/**
 * @fileoverview A graph as a kernel program reads one: what the programs
 * over a neighbour graph share of their input.
 *
 * The graph is a symmetric sparse matrix in rows (`indptr`, `indices`,
 * `data`), as `neighbor-weights.js` writes it and as a file stores
 * `obsp['connectivities']`: columns ascend in a row, an entry and its mirror
 * hold the same weight, no row holds itself. A graph of weights has no
 * weight of 0; a graph of distances (`neighbor-weights`' `distance` kernel)
 * keeps a distance of 0 as an entry, an edge of length 0. Whoever hands a
 * stored graph over has checked that (the reader's one check of a graph);
 * a program here does not check again. A program that needs only which
 * vertices are joined (the locality order, `graph-order.js`) reads the
 * pattern, `indptr` and `indices`, and no weight.
 *
 * `indices` and `data` may be longer than the graph: in a chain they are an
 * earlier step's buffers, as long as that step could have filled them. The
 * entries are those before `indptr[n]`, and nothing past it is read.
 *
 * @module numerics/programs/graph-input
 */

import { formatCountOf } from '../../utils/format-units.js';

/**
 * What a run's shape takes from a graph's pattern: its vertices and the
 * most entries it can hold. Throws, naming the program, when the lengths
 * are no graph's.
 *
 * @param {string} id - The program's id
 * @param {Record<string, number>} lengths - Of `indptr` and `indices`
 * @returns {{n: number, entriesMost: number}}
 */
export function patternShapeOf(id, lengths) {
  if (!(lengths.indptr >= 1)) throw Object.assign(new RangeError(`Program '${id}': the graph has ${formatCountOf(lengths.indptr ?? 0, 'row pointer')}; a graph of n vertices has n + 1.`), { code: 'program-graph-pointers' });
  return { n: lengths.indptr - 1, entriesMost: lengths.indices };
}

/**
 * What a run's shape takes from a graph's lengths, its weights included:
 * `patternShapeOf`, and one weight an entry.
 *
 * @param {string} id - The program's id
 * @param {Record<string, number>} lengths - Of `indptr`, `indices` and `data`
 * @returns {{n: number, entriesMost: number}}
 */
export function graphShapeOf(id, lengths) {
  const shape = patternShapeOf(id, lengths);
  if (lengths.indices !== lengths.data) {
    throw Object.assign(new RangeError(`Program '${id}': the graph holds ${formatCountOf(lengths.indices, 'column')} and ${formatCountOf(lengths.data, 'weight')}, not one of each an entry.`), { code: 'program-graph-entries' });
  }
  return shape;
}

/**
 * Where row `row` of a graph holds the column `column`, its columns
 * ascending: the entry, or −1 where it does not.
 *
 * @param {ArrayLike<number>} indptr
 * @param {ArrayLike<number>} indices
 * @param {number} row
 * @param {number} column
 * @returns {number}
 */
export function entryAt(indptr, indices, row, column) {
  let low = indptr[row];
  let high = indptr[row + 1];
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (indices[middle] < column) low = middle + 1;
    else high = middle;
  }
  return low < indptr[row + 1] && indices[low] === column ? low : -1;
}

/**
 * The two input buffers of a graph's pattern.
 *
 * @param {{n: number, entriesMost: number}} S
 */
export const patternBuffers = S => ({
  indptr: { type: 'i32', length: S.n + 1, role: 'input' },
  indices: { type: 'i32', length: S.entriesMost, role: 'input' },
});

/**
 * The three input buffers of a graph: its pattern and its weights.
 *
 * @param {{n: number, entriesMost: number}} S
 */
export const graphBuffers = S => ({
  ...patternBuffers(S),
  data: { type: 'f32', length: S.entriesMost, role: 'input' },
});

/**
 * The three input buffers of a graph a program reads by rows: its entries
 * held by rows (`../program.js` `heldOf`), so on handed-over buffers each
 * worker holds only its own rows' entries, and a unit indexes them at
 * `e − c.from.indices` and `e − c.from.data`.
 *
 * @param {{n: number, entriesMost: number}} S
 */
export const graphByRows = S => {
  const { indptr, indices, data } = graphBuffers(S);
  return { indptr, indices: { ...indices, held: { entries: 'indptr' } }, data: { ...data, held: { entries: 'indptr' } } };
};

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

/**
 * An order for an example: a shuffle of the vertices (any order serves; the
 * app's is `graph-order`'s).
 *
 * @param {{below: (n: number) => number}} rng
 * @param {number} n
 */
export function exampleOrder(rng, n) {
  const perm = Int32Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = rng.below(i + 1);
    const kept = perm[i];
    perm[i] = perm[j];
    perm[j] = kept;
  }
  const inv = new Int32Array(n);
  for (let p = 0; p < n; p++) inv[perm[p]] = p;
  return { perm, inv };
}
