/**
 * @fileoverview The cells in the order of a curve through an embedding: a
 * locality order for a program that reads, for each cell, the rows of its
 * neighbors and of theirs.
 *
 * Cells near in an embedding made from a graph are mostly the graph's
 * neighbors, so a run of cells of this order needs the rows of few others,
 * a third of what the breadth-first order `graph-order.js` makes needs
 * (developer doc 40, the trajectory's numerics). A product that reads one
 * row of neighbors keeps that order; the neighbors of neighbors are what
 * this one is for.
 *
 * A cell's place is by its Morton code (`../space-tree.js` `mortonCode`),
 * equal codes by the smaller row; a cell with no position comes after every
 * cell that has one, by its row.
 *
 * Input: `embedding` (f32, `dims` values a cell at scope rows). Outputs:
 * `perm` (the cell at each place), `inv` (each cell's place). Summary:
 * `placed` (the cells with a position).
 *
 * @module numerics/programs/embedding-order
 */

import { formatCountOf } from '../../utils/format-units.js';
import { ContractError } from '../../utils/errors.js';
import { sortRangeCarried } from '../../utils/radix-order.js';
import { defineProgram } from '../program.js';
import { mortonCode, rowPlaced, treeBox } from '../space-tree.js';

/** Halvings of the box by dimension: a code fills 32 bits at most. */
const LEVELS = Object.freeze({ 1: 16, 2: 16, 3: 10 });

/** Cells a unit reads the positions of: a cut of the data, not of the workers. */
const CELLS_A_UNIT = 2 ** 15;

const cellFirst = (S, u) => Math.min(S.n, u * CELLS_A_UNIT);

export const EMBEDDING_ORDER = defineProgram({
  id: 'embedding-order',
  wasm: false,

  shape({ dims }, lengths) {
    if (!Object.hasOwn(LEVELS, dims)) throw new ContractError('embedding-order-dims', `Program 'embedding-order': dims is the values of a position, 1 to 3, not ${String(dims)}.`);
    const n = lengths.embedding / dims;
    if (!Number.isSafeInteger(n)) throw new ContractError('embedding-order-length', `Program 'embedding-order': embedding holds ${formatCountOf(lengths.embedding, 'value')}, not ${dims} a cell.`);
    return { n, dims, levels: LEVELS[dims], units: Math.ceil(n / CELLS_A_UNIT) };
  },

  buffers: S => ({
    embedding: { type: 'f32', length: S.n * S.dims, role: 'input', row: S.dims },
    code: { type: 'u32', length: S.n, role: 'state' },
    order: { type: 'i32', length: S.n, role: 'state' },
    spareCode: { type: 'u32', length: S.n, role: 'scratch' },
    spareOrder: { type: 'i32', length: S.n, role: 'scratch' },
    perm: { type: 'i32', length: S.n, role: 'output', over: 'order' },
    inv: { type: 'i32', length: S.n, role: 'output' },
  }),

  phases: {
    // The least and the greatest value of each axis over the unit's cells that have a position, and how many have.
    extent: {
      units: S => S.units,
      scratch: [],
      sends: () => 0,
      writes: () => {},
      partial: 7,
      merged: 7,
      merge(parts, units, out) {
        for (let axis = 0; axis < 3; axis++) {
          out[2 * axis] = Infinity;
          out[2 * axis + 1] = -Infinity;
        }
        for (let u = 0; u < units; u++) {
          out[6] += parts[7 * u + 6];
          for (let axis = 0; axis < 3; axis++) {
            out[2 * axis] = Math.min(out[2 * axis], parts[7 * u + 2 * axis]);
            out[2 * axis + 1] = Math.max(out[2 * axis + 1], parts[7 * u + 2 * axis + 1]);
          }
        }
      },
      run(c, u) {
        const { part } = c;
        const { dims } = c.S;
        const { embedding } = c.v;
        for (let axis = 0; axis < 3; axis++) {
          part[2 * axis] = Infinity;
          part[2 * axis + 1] = -Infinity;
        }
        for (let i = cellFirst(c.S, u), to = cellFirst(c.S, u + 1); i < to; i++) {
          if (!rowPlaced(embedding, i, dims)) continue;
          part[6]++;
          for (let axis = 0; axis < dims; axis++) {
            const x = embedding[i * dims + axis];
            if (x < part[2 * axis]) part[2 * axis] = x;
            if (x > part[2 * axis + 1]) part[2 * axis + 1] = x;
          }
        }
      },
    },
    // Each cell's code in the box `a`.
    codes: {
      units: S => S.units,
      scratch: [],
      sends: (S, b) => b.code,
      writes: (S, a, u, P, into) => into.write('code', cellFirst(S, u), cellFirst(S, u + 1)),
      run(c, u, a) {
        const { dims, levels } = c.S;
        const { embedding, code } = c.v;
        for (let i = cellFirst(c.S, u), to = cellFirst(c.S, u + 1); i < to; i++) code[i] = rowPlaced(embedding, i, dims) ? mortonCode(embedding, i, dims, levels, a, 0) : 0;
      },
    },
    // The placed cells by code, then the others; a[0] cells are placed.
    sort: {
      units: () => 1,
      scratch: ['spareCode', 'spareOrder'],
      sends: (S, b) => b.order + b.code,
      writes(S, a, u, P, into) {
        into.write('order', 0, S.n);
        into.write('code', 0, S.n);
      },
      run(c, u, a) {
        const { n, dims } = c.S;
        const { embedding, code, order, spareCode, spareOrder } = c.v;
        let at = 0;
        let last = a[0] | 0;
        for (let i = 0; i < n; i++) {
          if (rowPlaced(embedding, i, dims)) {
            order[at] = i;
            code[at++] = code[i];
          } else order[last++] = i;
        }
        sortRangeCarried(code, order, 0, at, spareCode, 0, spareOrder, 0);
      },
    },
    places: {
      units: () => 1,
      scratch: [],
      sends: () => 0,
      writes: 'scattered',
      run(c) {
        const { order, inv } = c.v;
        for (let p = 0; p < c.S.n; p++) inv[order[p]] = p;
      },
    },
  },

  *plan(S) {
    const extremes = yield ['extent'];
    const placed = extremes[6];
    const box = treeBox(extremes, 0, S.dims, S.levels);
    yield ['codes', ...box];
    yield ['sort', placed];
    yield ['places'];
    return { summary: { placed } };
  },

  work: S => [
    { phase: 'extent', count: S.n, calls: 1 },
    { phase: 'codes', count: S.n, calls: 1 },
    { phase: 'sort', count: S.n, calls: 1 },
    { phase: 'places', count: S.n, calls: 1 },
  ],

  rates: {
    shared: { extent: 4, codes: 60, sort: 60, places: 6 },
    handed: { extent: 4, codes: 60, sort: 60, places: 6 },
  },

  examples: [
    { name: 'two dimensions, some cells with no position, two at one place', params: { dims: 2 }, inputs: rng => ({ embedding: exampleLayout(rng, 500, 2, [3, 77]) }) },
    { name: 'three dimensions', params: { dims: 3 }, inputs: rng => ({ embedding: exampleLayout(rng, 90, 3) }) },
    { name: 'one dimension', params: { dims: 1 }, inputs: rng => ({ embedding: exampleLayout(rng, 90, 1) }) },
    { name: 'every cell at one place', params: { dims: 2 }, inputs: () => ({ embedding: new Float32Array(20).fill(1.5) }) },
    { name: 'no cell with a position', params: { dims: 2 }, inputs: () => ({ embedding: new Float32Array(8).fill(NaN) }) },
  ],
});

/** Positions of `n` cells drawn in a square or cube, the cells `none` with no position, the last at the first's. */
export function exampleLayout(rng, n, dims, none = []) {
  const embedding = Float32Array.from({ length: n * dims }, () => rng.unit() * 20 - 10);
  for (const cell of none) embedding[cell * dims] = NaN;
  embedding.copyWithin((n - 1) * dims, 0, dims);
  return embedding;
}
