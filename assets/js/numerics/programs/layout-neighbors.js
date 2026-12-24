/**
 * @fileoverview Each cell's `k` nearest other cells in a layout of 2 or 3
 * dimensions, exactly: by squared distance, an equal distance to the
 * smaller cell. What a layout's kept share counts (`kept-share.js`: t-SNE's,
 * and layout quality's per cell).
 *
 * The layout's rows make one space tree (`space-tree.js` `buildTree`, every
 * point weighing 1, then `boxTree`: each node's box), and each placed row's
 * nearest are found by walking it (`../space-tree.js` `nearestInTree`),
 * units runs of the tree's order, so a unit's points lie near each other
 * and so do the nodes their walks read. The answer is the same whatever the
 * tree's leaves, levels or cut: no recipe records them.
 *
 * Input: `positions` (f32, `n` rows of `dim`). A row with a value that is
 * not finite has no place (the tree's rule): its list is −1 throughout, and
 * it is in no other list. Output: `near` (i32, `n` rows of `k`): each row's
 * nearest first, −1 past the other placed rows there are. Summary: `placed`
 * (the rows with a place), `nodes` (the tree's, behind the front) and
 * `work` (the nodes and points the walks looked at).
 *
 * @module numerics/programs/layout-neighbors
 */

import { formatCountOf } from '../../utils/format-units.js';
import { defineProgram } from '../program.js';
import { NONE, TREE_LEAF_POINTS, TREE_LEVELS, nearestInTree } from '../space-tree.js';
import {
  TREE_BOX_RATES, TREE_RATES, boxTree, buildTree, exampleHalvings, treeBoxBuffers, treeBoxPhases, treeBoxWork, treeBuffers, treePhases, treeShapeOf, treeWork,
  walkFirst, walkUnitsOf,
} from './space-tree.js';

/** @returns {never} */
function refuse(code, words) {
  throw Object.assign(new RangeError(`Program 'layout-neighbors': ${words}`), { code });
}

/** Rows one unit of the answer writes: a cut of the data, not of the workers. */
const ROWS_A_UNIT = 4096;

/** The first row of unit `u` of the answer, and past its last. */
const unitFirst = (S, u) => Math.min(S.treeRows, u * ROWS_A_UNIT);

/** The tree's one snapshot: the layout, read where it is handed over. */
const POSITIONS = Object.freeze(['positions']);

export const LAYOUT_NEIGHBORS = defineProgram({
  id: 'layout-neighbors',
  wasm: false,

  shape(params, lengths) {
    const { k, dim } = params;
    if (!Number.isSafeInteger(k) || k < 1) refuse('layout-neighbors-k', `k is ${String(k)}, not a whole number of 1 or more.`);
    if (dim !== 2 && dim !== 3) refuse('layout-neighbors-dimensions', `a layout has 2 or 3 dimensions, not ${String(dim)}.`);
    const rows = lengths.positions / dim;
    if (!Number.isSafeInteger(rows)) refuse('layout-neighbors-layout-length', `the layout holds ${formatCountOf(lengths.positions ?? 0, 'value')}, not ${dim} a row.`);
    return { ...treeShapeOf('layout-neighbors', { rows, dim, levels: TREE_LEVELS[dim], leafPoints: TREE_LEAF_POINTS, weighed: false }), k };
  },

  buffers: S => ({
    positions: { type: 'f32', length: S.treeRows * S.treeDim, role: 'input', row: S.treeDim },
    ...treeBuffers(S),
    ...treeBoxBuffers(S),
    // Each position of the order's nearest, by row, before they are put by row.
    nearInOrder: { type: 'i32', length: S.treeRows * S.k, role: 'state' },
    // A walk's nearest so far: their squared distances.
    nearDistance: { type: 'f64', length: S.k, role: 'scratch' },
    near: { type: 'i32', length: S.treeRows * S.k, role: 'output', row: S.k },
  }),

  phases: {
    ...treePhases({ positions: POSITIONS, masses: null }),
    ...treeBoxPhases(),

    // The nearest of a range of the order's positions: a is the tree's root and its points. Answers the walks' work.
    nearWalk: {
      units: S => walkUnitsOf(S.treeRows),
      scratch: ['nearDistance'],
      sends: (S, bytes) => bytes.nearInOrder,
      writes: (S, a, u, P, into) => into.write('nearInOrder', walkFirst(a[1], u) * S.k, walkFirst(a[1], u + 1) * S.k),
      partial: 1,
      run(c, u, a) {
        const { treeLinks, treeBoxes, treePoints, treeOrder, nearInOrder, nearDistance } = c.v;
        const { treeDim: dim, k } = c.S;
        const root = a[0] | 0;
        const placed = a[1] | 0;
        let work = 0;
        for (let p = walkFirst(placed, u), end = walkFirst(placed, u + 1); p < end; p++) {
          work += nearestInTree(treeLinks, treeBoxes, root, treePoints, treeOrder, dim, k, p, placed, nearInOrder, p * k, nearDistance);
        }
        c.part[0] = work;
      },
    },

    // A range of rows' lists, from their places in the order: −1 throughout where a row has none.
    nearAnswer: {
      units: S => Math.max(1, Math.ceil(S.treeRows / ROWS_A_UNIT)),
      scratch: [],
      sends: (S, bytes) => bytes.near,
      writes: (S, a, u, P, into) => into.write('near', unitFirst(S, u) * S.k, unitFirst(S, u + 1) * S.k),
      run(c, u) {
        const { treePlace, nearInOrder, near } = c.v;
        const { k } = c.S;
        for (let i = unitFirst(c.S, u), end = unitFirst(c.S, u + 1); i < end; i++) {
          const place = treePlace[i];
          for (let s = 0; s < k; s++) near[i * k + s] = place < 0 ? NONE : nearInOrder[place * k + s];
        }
      },
    },
  },

  *plan(S) {
    const tree = yield* buildTree(S, 0);
    yield* boxTree(S, tree);
    const [work] = yield ['nearWalk', tree.root, tree.placed];
    yield ['nearAnswer'];
    return { summary: { placed: tree.placed, nodes: tree.nodes, work } };
  },

  // The walk's count is a row's neighbours: a walk reads a few nodes a level and about two leaves' points a neighbour.
  work: S => [
    ...treeWork(S, 1),
    ...treeBoxWork(S, 1),
    { phase: 'nearWalk', count: S.treeRows * S.k, calls: 1 },
    { phase: 'nearAnswer', count: S.treeRows * S.k, calls: 1 },
  ],

  // One worker's nanoseconds for one count of each call, for a price before this machine has run the program: the
  // tree's as ForceAtlas2 measured them; the walk and the answer the mean of Suo's 2D and 3D layouts at 15 and 42
  // neighbours in one thread, and on handed-over buffers half as much again, as a gang's search took there (developer
  // doc 40, layout quality: the space tree's nearest). The first run's own rates take their place.
  rates: {
    shared: { ...TREE_RATES.shared, ...TREE_BOX_RATES.shared, nearWalk: 183, nearAnswer: 6.5 },
    handed: { ...TREE_RATES.handed, ...TREE_BOX_RATES.handed, nearWalk: 275, nearAnswer: 10 },
  },

  examples: [
    {
      name: 'groups in 2D with copies of one place, rows with no place, more neighbours than a leaf holds, nodes below the front',
      params: { k: 20, dim: 2 },
      inputs: rng => ({ positions: examplePositions(rng, { rows: 1300, dim: 2, unplaced: [5, 1299], together: 60 }) }),
    },
    {
      name: 'the same over more rows than one unit of the walk reads',
      params: { k: 20, dim: 2 },
      inputs: rng => ({ positions: examplePositions(rng, { rows: 3000, dim: 2, unplaced: [5, 2999], together: 60 }) }),
    },
    {
      name: 'groups in 3D, a few neighbours',
      params: { k: 3, dim: 3 },
      inputs: rng => ({ positions: examplePositions(rng, { rows: 1200, dim: 3, unplaced: [0], together: 4 }) }),
    },
    {
      name: 'rows ever closer about their places, so the leaves double until the nodes fit',
      params: { k: 5, dim: 2 },
      inputs: () => ({ positions: Float32Array.from(exampleHalvings(110)) }),
    },
    {
      name: 'more neighbours than other placed rows',
      params: { k: 6, dim: 2 },
      inputs: rng => ({ positions: examplePositions(rng, { rows: 5, dim: 2, unplaced: [1], together: 0 }) }),
    },
    {
      name: 'no row',
      params: { k: 4, dim: 3 },
      inputs: () => ({ positions: new Float32Array(0) }),
    },
  ],
});

/**
 * An example's layout: rows about a few centres, values on a coarse grid so
 * that some distances are equal, the first `together` at one place, and
 * rows of no finite place.
 *
 * @param {{unit: () => number, below: (n: number) => number}} rng
 * @param {{rows: number, dim: number, unplaced: number[], together: number}} size
 * @returns {Float32Array}
 */
export function examplePositions(rng, { rows, dim, unplaced, together }) {
  const positions = new Float32Array(rows * dim);
  const centres = Float64Array.from({ length: 4 * dim }, () => rng.below(200) - 100);
  for (let i = 0; i < rows; i++) {
    const centre = rng.below(4) * dim;
    for (let axis = 0; axis < dim; axis++) positions[i * dim + axis] = i < together ? 7.5 : centres[centre + axis] + rng.below(64) / 4;
  }
  for (const i of unplaced) positions[i * dim + dim - 1] = i & 1 ? NaN : -Infinity;
  return positions;
}
