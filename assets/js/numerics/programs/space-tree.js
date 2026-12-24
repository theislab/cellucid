/**
 * @fileoverview The space tree (`../space-tree.js`) as the calls of a
 * program, made again from every snapshot of the positions: ForceAtlas2's,
 * every iteration.
 *
 * The calls are this module's, said once: a program that needs a tree
 * spreads them into its own (`treePhases`, `treeBuffers`, `treeShapeOf`,
 * `buildTree`, `treeWork`, `TREE_RATES`, `walkUnitsOf`, `walkFirst`:
 * ForceAtlas2's, `forceatlas2.js`), as a program that convolves spreads the
 * convolution's. Its part of the run's shape is integers named
 * `tree…`, its buffers `tree…`:
 *
 * - `treePhases({ positions, masses })` reads the positions from the
 *   buffer a call names by its place in `positions` (a layout's two
 *   snapshots, in turn), and of a tree that is summed over (`weighed` of its
 *   shape) the masses from `masses`, both by row;
 * - the plan delegates `const tree = yield* buildTree(S, which)` and passes
 *   `tree.root` and `tree.placed` to a call of its own;
 * - that call's units run `barnesHutSums` over ranges of the order's
 *   positions (`walkUnitsOf`, `walkFirst`), writing sums in the order; a
 *   row's are at `treePlace[row]`, −1 where the row has no place.
 *
 * A program that searches the tree for each point's nearest
 * (`layout-neighbors.js`) weighs nothing (`masses` null, `weighed` false:
 * its nodes have no sums, and its positions are 32-bit floats). It spreads
 * the boxes' calls too (`treeBoxPhases`, `treeBoxBuffers`, `treeBoxWork`,
 * `TREE_BOX_RATES`) and delegates `yield* boxTree(S, tree)` after the build:
 * each node's box, which `../space-tree.js` `nearestInTree` bounds it by.
 *
 * Every buffer is made once, for the rows, and every build overwrites it.
 * What an iteration makes is its calls' arguments.
 *
 * **The room for the nodes.** Points spread as cells are have a node for
 * every four or five of them, and any tree fits two nodes a point; a gang on
 * handed-over buffers holds the nodes once a worker. So the room is a node
 * for every two points (`treeShapeOf`), and a tree that needs more, points
 * piled ever closer about their places, is counted again with leaves twice
 * as large until it fits: `treeNodesMost` says how many counts that is at
 * most (`treeRecountsOf`), and a layout's next tree starts from the leaves
 * the last one took (`buildTree`'s `leafPoints`). What a search answers does
 * not follow the leaves; a sum over larger leaves is nearer the exact one.
 *
 * **The cut.** The rows are in `ROW_UNITS` ranges and the order in
 * `TREE_RANGES`. The order is made by counting (`treeCodes`: each range of
 * rows' codes by their first bits), moving (`treeScatter`: each range writes
 * its rows of each sorting unit's codes, after the earlier ranges') and
 * sorting (`treeSort`: each unit its codes, by the one radix sort of 32-bit
 * keys, the other half of each pass in the bytes of the unit's own points,
 * which it writes after). Nothing follows the gang: what
 * a call needs of an earlier one's counts reaches it as arguments, so a unit
 * says which range it writes before it runs.
 *
 * `SPACE_TREE` is the tree and its sums alone, over several snapshots: its
 * examples hold every call to one result on gangs, transports and engines.
 *
 * @module numerics/programs/space-tree
 */

import { formatCountOf } from '../../utils/format-units.js';
import { sortRangeCarried } from '../../utils/radix-order.js';
import { defineProgram } from '../program.js';
import {
  BOX_SIDE, LINKS, NONE, TREE_BOX, TREE_LEAF_POINTS, TREE_LEVELS, barnesHutSums, boxNodes, boxStride, boxTopNodes, mortonCode, nodeStride, nodesOfRange, rowPlaced,
  sumTopNodes, treeBox, treeNodesMost,
} from '../space-tree.js';

/** Ranges of rows, of the codes sorted apart, and of the order: units enough that a gang's workers end together. */
const ROW_UNITS = 16;
const SORT_UNITS = 32;
const TREE_RANGES = 64;

/** The codes' first bits a range of rows counts by: the sorting units are cut between these cells. */
const CELL_BITS = 10;
const CELLS = 1 << CELL_BITS;

/** The first row of range `u` of the rows. */
const rowFirst = (S, u) => Math.min(S.treeRows, u * S.treeRowUnit);

/** The positions of one of the order's ranges, where `placed` rows have a place. */
const rangeWidth = placed => Math.max(1, Math.ceil(placed / TREE_RANGES));

/** The first position of range `u` of an order of `placed` positions; range `u + 1`'s is past its last. */
const treeRangeFirst = (placed, u) => Math.min(placed, u * rangeWidth(placed));

/**
 * Positions of a unit of a walk over the tree (`barnesHutSums`): a point's walk costs from a few nodes to hundreds, by
 * where it lies, so a walk is cut finer than the build, and the gang's last unit is short (measured: developer doc 40, the numeric library).
 */
const WALK_POINTS = 2048;

/** A walk's units, for `rows` rows. */
export const walkUnitsOf = rows => Math.max(1, Math.ceil(rows / WALK_POINTS));

/** The first position of unit `u` of a walk over an order of `placed` positions; unit `u + 1`'s is past its last. */
export const walkFirst = (placed, u) => Math.min(placed, u * WALK_POINTS);

/**
 * The length and the parts of owned state (`../program.js` `BufferSpec.owned`) of `width` values a position: each unit
 * of a walk over `rows` rows owns its own positions'.
 */
export const walkParts = (rows, width) => ({ length: walkUnitsOf(rows) * WALK_POINTS * width, owned: { by: walkUnitsOf(rows), row: WALK_POINTS * width } });

/** Slots at the front of the nodes: `levels` a range (`../space-tree.js`). */
const frontSlots = S => TREE_RANGES * S.treeLevels;

/** The room for the nodes behind the front beside a node for every two points, so a few hundred points fit whatever tree they make. */
const SPARE_NODES = 512;

/** The nodes behind the front a run of `rows` points has room for (the module overview). */
const nodesRoom = rows => Math.min(2 * rows, Math.ceil(rows / 2) + SPARE_NODES);

/** How often a tree's nodes are counted again at most, over every tree of a run (the module overview). @param {Record<string, number>} S */
function treeRecountsOf(S) {
  let recounts = 0;
  for (let leaf = S.treeLeafPoints; treeNodesMost(S.treeRows, S.treeDim, S.treeLevels, leaf) > nodesRoom(S.treeRows); leaf *= 2) recounts++;
  return recounts;
}

/**
 * The integers a run with a tree takes into its shape.
 *
 * @param {string} id - The program's, for its refusals
 * @param {{rows: number, dim: number, levels: number, leafPoints: number, weighed: boolean}} tree - `weighed`: whether
 *   its nodes hold their points' masses and centres, for a sum over it
 * @returns {Record<string, number>}
 */
export function treeShapeOf(id, { rows, dim, levels, leafPoints, weighed }) {
  const refuse = (code, words) => {
    throw Object.assign(new RangeError(`Program '${id}': ${words}`), { code });
  };
  if (dim !== 2 && dim !== 3) refuse('space-tree-dimensions', `a tree has 2 or 3 dimensions, not ${String(dim)}.`);
  if (!Number.isSafeInteger(levels) || levels < 1 || levels * dim > 32) refuse('space-tree-levels', `levels is ${String(levels)}, not a whole number from 1 to ${Math.floor(32 / dim)} in ${dim}D.`);
  if (!Number.isSafeInteger(leafPoints) || leafPoints < 1) refuse('space-tree-leaf-points', `leafPoints is ${String(leafPoints)}, not a whole number of 1 or more.`);
  return {
    treeRows: rows,
    treeDim: dim,
    treeLevels: levels,
    treeLeafPoints: leafPoints,
    treeWeighed: weighed ? 1 : 0,
    treeRowUnit: Math.max(1, Math.ceil(rows / ROW_UNITS)),
    treeSlots: nodesRoom(rows) + TREE_RANGES * levels,
  };
}

/**
 * The buffers of a run with a tree: each row's code and place; the order,
 * its codes and points; the first node at each leaf's start; the nodes'
 * links; and of a tree that is summed over its points' masses and its
 * nodes' sums. The points are the positions' own type: 64-bit floats where
 * the tree is summed over, else 32-bit.
 *
 * @param {Record<string, number>} S
 */
export function treeBuffers(S) {
  const { treeRows: rows, treeDim: dim, treeSlots: slots, treeWeighed: weighed } = S;
  const words = rows * dim * (weighed === 1 ? 2 : 1);
  return {
    treeCode: { type: 'u32', length: rows, role: 'state' },
    treePlace: { type: 'i32', length: rows, role: 'state' },
    treeOrder: { type: 'i32', length: rows, role: 'state' },
    treeSorted: { type: 'u32', length: rows, role: 'state' },
    treePoints: { type: weighed === 1 ? 'f64' : 'f32', length: rows * dim, role: 'state' },
    // The other half of each pass of a sorting unit's sort, in the bytes of that unit's points (`treeSort`).
    treeSpareKeys: { type: 'u32', length: words, role: 'state', over: 'treePoints' },
    treeSpareOrder: { type: 'i32', length: words, role: 'state', over: 'treePoints' },
    // Counted once the rows are in order: their codes by row are read no more.
    treeFirst: { type: 'i32', length: rows, role: 'state', over: 'treeCode' },
    ...(weighed === 1 ? {
      treeMasses: { type: 'f64', length: rows, role: 'state' },
      treeNodes: { type: 'f64', length: slots * nodeStride(dim), role: 'state' },
    } : {}),
    treeLinks: { type: 'i32', length: slots * LINKS, role: 'state' },
    treeCells: { type: 'i32', length: CELLS + SORT_UNITS, role: 'scratch' },
  };
}

/** Where `treeScatter`'s arguments begin: the first cell of each sorting unit, then where each unit's rows of each range go. */
const SCATTER_CELLS = 1;
const SCATTER_BEGINS = SCATTER_CELLS + SORT_UNITS + 1;
/** Where `treeNodes`' arguments begin, after the points in the tree and a leaf's at most: the box, then where each range's nodes do. */
const NODES_BOX = 2;
const NODES_BEGINS = NODES_BOX + TREE_BOX;

/** The cell of a code: its first `CELL_BITS` bits. */
const cellShift = S => Math.max(0, S.treeDim * S.treeLevels - CELL_BITS);

/**
 * The rows of each range in each sorting unit (`ROW_UNITS × SORT_UNITS`),
 * then each unit's first cell, from each range's rows of each cell: the
 * cells in order, a unit's share of the rows each.
 */
function cutCells(parts, units, out) {
  let total = 0;
  for (let i = 0; i < units * CELLS; i++) total += parts[i];
  let before = 0;
  let open = 0;
  for (let cell = 0; cell < CELLS; cell++) {
    const unit = total === 0 ? 0 : Math.min(SORT_UNITS - 1, Math.floor((before * SORT_UNITS) / total));
    while (open < unit) out[ROW_UNITS * SORT_UNITS + ++open] = cell;
    for (let range = 0; range < units; range++) {
      const count = parts[range * CELLS + cell];
      out[range * SORT_UNITS + unit] += count;
      before += count;
    }
  }
  while (open < SORT_UNITS) out[ROW_UNITS * SORT_UNITS + ++open] = CELLS;
}

/**
 * The tree's calls (the module overview), reading a snapshot by its place in
 * `positions` and the masses, both by row; `masses` is null of a tree that
 * is not weighed.
 *
 * @param {{positions: readonly string[], masses: string|null}} from
 */
export function treePhases({ positions, masses }) {
  const weighed = masses !== null;
  return {
    // A range of rows: how many have a place, and each axis's least and greatest value over them.
    treeExtent: {
      units: () => ROW_UNITS,
      scratch: [],
      sends: () => 0,
      writes: () => {},
      partial: 7,
      merged: 7,
      merge(parts, units, out) {
        for (let axis = 0; axis < 3; axis++) {
          out[1 + 2 * axis] = Infinity;
          out[2 + 2 * axis] = -Infinity;
        }
        for (let u = 0; u < units; u++) {
          if (parts[u * 7] === 0) continue;
          out[0] += parts[u * 7];
          for (let axis = 0; axis < 3; axis++) {
            out[1 + 2 * axis] = Math.min(out[1 + 2 * axis], parts[u * 7 + 1 + 2 * axis]);
            out[2 + 2 * axis] = Math.max(out[2 + 2 * axis], parts[u * 7 + 2 + 2 * axis]);
          }
        }
      },
      run(c, u, a) {
        const { treeDim: dim } = c.S;
        const at = c.v[positions[a[0]]];
        const { part } = c;
        for (let axis = 0; axis < 3; axis++) {
          part[1 + 2 * axis] = Infinity;
          part[2 + 2 * axis] = -Infinity;
        }
        for (let i = rowFirst(c.S, u), to = rowFirst(c.S, u + 1); i < to; i++) {
          if (!rowPlaced(at, i, dim)) continue;
          part[0]++;
          for (let axis = 0; axis < dim; axis++) {
            const value = at[i * dim + axis];
            if (value < part[1 + 2 * axis]) part[1 + 2 * axis] = value;
            if (value > part[2 + 2 * axis]) part[2 + 2 * axis] = value;
          }
        }
      },
    },

    // A range of rows' codes, and its placed rows of each cell.
    treeCodes: {
      units: () => ROW_UNITS,
      scratch: [],
      sends: (S, bytes) => bytes.treeCode,
      writes: (S, a, u, P, into) => into.write('treeCode', rowFirst(S, u), rowFirst(S, u + 1)),
      partial: CELLS,
      merged: ROW_UNITS * SORT_UNITS + SORT_UNITS + 1,
      merge: cutCells,
      run(c, u, a) {
        const { S, part } = c;
        const { treeDim: dim, treeLevels: levels } = S;
        const { treeCode } = c.v;
        const at = c.v[positions[a[0]]];
        const shift = cellShift(S);
        for (let i = rowFirst(S, u), to = rowFirst(S, u + 1); i < to; i++) {
          if (!rowPlaced(at, i, dim)) continue;
          const code = mortonCode(at, i, dim, levels, a, 1);
          treeCode[i] = code;
          part[code >>> shift]++;
        }
      },
    },

    // A range of rows' placed rows, each to its sorting unit, in ascending row.
    treeScatter: {
      units: () => ROW_UNITS,
      scratch: ['treeCells'],
      sends: (S, bytes) => bytes.treeOrder,
      writes(S, a, u, P, into) {
        for (let unit = 0; unit < SORT_UNITS; unit++) {
          const at = SCATTER_BEGINS + unit * ROW_UNITS + u;
          if (a[at] < a[at + 1]) into.write('treeOrder', a[at], a[at + 1]);
        }
      },
      run(c, u, a) {
        const { S } = c;
        const { treeDim: dim } = S;
        const { treeCode, treeOrder, treeCells } = c.v;
        const at = c.v[positions[a[0]]];
        const shift = cellShift(S);
        for (let unit = 0; unit < SORT_UNITS; unit++) {
          for (let cell = a[SCATTER_CELLS + unit]; cell < a[SCATTER_CELLS + unit + 1]; cell++) treeCells[cell] = unit;
          treeCells[CELLS + unit] = a[SCATTER_BEGINS + unit * ROW_UNITS + u];
        }
        for (let i = rowFirst(S, u), to = rowFirst(S, u + 1); i < to; i++) {
          if (rowPlaced(at, i, dim)) treeOrder[treeCells[CELLS + treeCells[treeCode[i] >>> shift]]++] = i;
        }
      },
    },

    // A sorting unit's rows by code, equal codes by the smaller row, with their codes, points and masses beside them.
    treeSort: {
      units: () => SORT_UNITS,
      scratch: [],
      weight: (S, a, u) => a[u + 2] - a[u + 1],
      sends: (S, bytes) => bytes.treeOrder + bytes.treeSorted + bytes.treePoints + (weighed ? bytes.treeMasses : 0),
      writes(S, a, u, P, into) {
        if (a[u + 1] === a[u + 2]) return;
        into.write('treeOrder', a[u + 1], a[u + 2]);
        into.write('treeSorted', a[u + 1], a[u + 2]);
        into.write('treePoints', a[u + 1] * S.treeDim, a[u + 2] * S.treeDim);
        if (weighed) into.write('treeMasses', a[u + 1], a[u + 2]);
      },
      run(c, u, a) {
        const { treeDim: dim } = c.S;
        const { treeCode, treeOrder, treeSorted, treePoints, treeMasses, treeSpareKeys, treeSpareOrder } = c.v;
        const at = c.v[positions[a[0]]];
        const mass = weighed ? c.v[masses] : null;
        // A position's 32-bit words among the points': the spare halves of the sort take two of them.
        const words = weighed ? 2 * dim : dim;
        // Integers, as `../space-tree.js` `nodesOfRange` makes its counts.
        const from = a[u + 1] | 0;
        const to = a[u + 2] | 0;
        for (let p = from; p < to; p++) treeSorted[p] = treeCode[treeOrder[p]];
        // The rows ascend within a unit (`treeScatter`), and the sort keeps equal codes in order: ties to the smaller
        // row. Its spare halves are the unit's points' bytes, written below.
        const spare = words * from;
        sortRangeCarried(treeSorted, treeOrder, from, to, treeSpareKeys, spare, treeSpareOrder, spare + to - from);
        for (let p = from; p < to; p++) {
          const i = treeOrder[p];
          if (mass !== null) treeMasses[p] = mass[i];
          for (let axis = 0; axis < dim; axis++) treePoints[p * dim + axis] = at[i * dim + axis];
        }
      },
    },

    // Each row's place in the order: a range of rows reads the whole order and keeps its own.
    treePlaces: {
      units: () => ROW_UNITS,
      scratch: [],
      sends: (S, bytes) => bytes.treePlace,
      writes: (S, a, u, P, into) => into.write('treePlace', rowFirst(S, u), rowFirst(S, u + 1)),
      run(c, u, a) {
        const { treeOrder, treePlace } = c.v;
        const from = rowFirst(c.S, u);
        const to = rowFirst(c.S, u + 1);
        const placed = a[0] | 0;
        for (let i = from; i < to; i++) treePlace[i] = -1;
        for (let p = 0; p < placed; p++) {
          const i = treeOrder[p];
          if (i >= from && i < to) treePlace[i] = p;
        }
      },
    },

    // The nodes that start in a range of the order, counted: a is the points in the tree and a leaf's at most.
    treeCount: {
      units: () => TREE_RANGES,
      scratch: [],
      sends: (S, bytes) => bytes.treeFirst,
      writes: (S, a, u, P, into) => into.write('treeFirst', treeRangeFirst(a[0], u), treeRangeFirst(a[0], u + 1)),
      // A range's nodes behind the front, and of the first range where the root is (`treeFirst`'s first).
      partial: 2,
      merged: TREE_RANGES + 1,
      merge(parts, units, out) {
        for (let u = 0; u < units; u++) out[u] = parts[2 * u];
        out[units] = parts[1];
      },
      run(c, u, a) {
        const { treeDim: dim, treeLevels: levels } = c.S;
        const { treeSorted, treeFirst } = c.v;
        c.part[0] = nodesOfRange(treeSorted, a[0], dim, levels, a[1], rangeWidth(a[0]), u, treeFirst, null, null, null, null, null, 0, 0);
        if (u === 0 && a[0] > 0) c.part[1] = treeFirst[0];
      },
    },

    // The same nodes, written: behind the front whole, at the front but for their sums. a is the points in the tree, a
    // leaf's at most, the box, and where each range's nodes begin.
    treeNodes: {
      units: () => TREE_RANGES,
      scratch: [],
      sends: (S, bytes) => (weighed ? bytes.treeNodes : 0) + bytes.treeLinks,
      writes(S, a, u, P, into) {
        const front = u * S.treeLevels;
        const stride = nodeStride(S.treeDim);
        into.write('treeLinks', front * LINKS, (front + S.treeLevels) * LINKS);
        if (weighed) into.write('treeNodes', front * stride, (front + S.treeLevels) * stride);
        const from = a[NODES_BEGINS + u];
        const to = a[NODES_BEGINS + u + 1];
        if (from === to) return;
        into.write('treeLinks', from * LINKS, to * LINKS);
        if (weighed) into.write('treeNodes', from * stride, to * stride);
      },
      run(c, u, a) {
        const { treeDim: dim, treeLevels: levels } = c.S;
        const { treeSorted, treeFirst, treeNodes, treeLinks, treePoints, treeMasses } = c.v;
        nodesOfRange(treeSorted, a[0], dim, levels, a[1], rangeWidth(a[0]), u, treeFirst, weighed ? treeNodes : null, treeLinks, treePoints, weighed ? treeMasses : null, a, NODES_BOX, NODES_BEGINS);
      },
    },

    // The sums of the nodes at the front, of a tree that is summed over.
    ...(weighed ? {
      treeTop: {
        units: () => 1,
        scratch: [],
        sends: S => frontSlots(S) * nodeStride(S.treeDim) * 8,
        writes: (S, a, u, P, into) => into.write('treeNodes', 0, frontSlots(S) * nodeStride(S.treeDim)),
        run(c, u, a) {
          sumTopNodes(c.v.treeNodes, c.v.treeLinks, frontSlots(c.S), c.S.treeDim, a, 0);
        },
      },
    } : {}),
  };
}

/**
 * The calls that make the tree of one snapshot, for a program's plan to
 * delegate to.
 *
 * @param {Record<string, number>} S
 * @param {number} which - The snapshot's place in `treePhases`' `positions`
 * @param {number} [leafPoints] - The points of a leaf at most: those the run's last tree took
 * @returns {Generator<Array<string|number>, {placed: number, side: number, root: number, nodes: number, begins: number[], leafPoints: number}, Float64Array>}
 *   The points in the tree, the side of its box (0 where they are all at one place), its root (`barnesHutSums`'; `NONE` for a tree of none), its nodes behind the front,
 *   where each range's nodes behind the front begin (`TREE_RANGES + 1` numbers, the last past them all), and the points of a leaf at most
 */
export function* buildTree(S, which, leafPoints = S.treeLeafPoints) {
  const extent = yield ['treeExtent', which];
  const placed = extent[0];
  const box = treeBox(extent, 1, S.treeDim, S.treeLevels);
  const counted = yield ['treeCodes', which, ...box];
  const scatter = ['treeScatter', which];
  const sort = ['treeSort', which, 0];
  for (let unit = 0; unit <= SORT_UNITS; unit++) scatter.push(counted[ROW_UNITS * SORT_UNITS + unit]);
  let begins = 0;
  scatter.push(begins);
  for (let unit = 0; unit < SORT_UNITS; unit++) {
    for (let range = 0; range < ROW_UNITS; range++) {
      begins += counted[range * SORT_UNITS + unit];
      scatter.push(begins);
    }
    sort.push(begins);
  }
  yield scatter;
  yield sort;
  yield ['treePlaces', placed];
  const front = frontSlots(S);
  let leaf = leafPoints;
  let first;
  let nodesBegin;
  for (;;) {
    const counts = yield ['treeCount', placed, leaf];
    first = counts[TREE_RANGES];
    nodesBegin = [front];
    for (let range = 0; range < TREE_RANGES; range++) nodesBegin.push(nodesBegin[range] + counts[range]);
    if (nodesBegin[TREE_RANGES] <= S.treeSlots) break;
    leaf *= 2;
  }
  yield ['treeNodes', placed, leaf, ...box, ...nodesBegin];
  if (S.treeWeighed === 1) yield ['treeTop', ...box];
  return { placed, side: box[BOX_SIDE], root: placed === 0 ? NONE : first < 0 ? -1 - first : front + first, nodes: nodesBegin[TREE_RANGES] - front, begins: nodesBegin, leafPoints: leaf };
}

/**
 * The buffer of each node's box (`../space-tree.js` `boxStride`), for a
 * program that searches its tree: values of its points, so of their type.
 *
 * @param {Record<string, number>} S
 */
export const treeBoxBuffers = S => ({
  treeBoxes: { type: 'f32', length: S.treeSlots * boxStride(S.treeDim), role: 'state' },
});

/** The calls that make each node's box once its tree is built (`boxTree`). */
export function treeBoxPhases() {
  return {
    // The boxes of a range's nodes behind the front: a is where each range's nodes begin.
    treeBoxes: {
      units: () => TREE_RANGES,
      scratch: [],
      sends: (S, bytes) => bytes.treeBoxes,
      writes(S, a, u, P, into) {
        if (a[u] < a[u + 1]) into.write('treeBoxes', a[u] * boxStride(S.treeDim), a[u + 1] * boxStride(S.treeDim));
      },
      run(c, u, a) {
        boxNodes(c.v.treeLinks, c.v.treePoints, c.S.treeDim, c.v.treeBoxes, a[u], a[u + 1]);
      },
    },

    // The boxes of the nodes at the front.
    treeTopBoxes: {
      units: () => 1,
      scratch: [],
      sends: S => frontSlots(S) * boxStride(S.treeDim) * 4,
      writes: (S, a, u, P, into) => into.write('treeBoxes', 0, frontSlots(S) * boxStride(S.treeDim)),
      run(c) {
        boxTopNodes(c.v.treeLinks, c.v.treeBoxes, frontSlots(c.S), c.S.treeDim);
      },
    },
  };
}

/**
 * The calls that make each node's box of a tree `buildTree` made, for a
 * program's plan to delegate to.
 *
 * @param {Record<string, number>} S
 * @param {{begins: number[]}} tree
 * @returns {Generator<Array<string|number>, void, Float64Array>}
 */
export function* boxTree(S, tree) {
  yield ['treeBoxes', ...tree.begins];
  yield ['treeTopBoxes'];
}

/**
 * What making the boxes of `builds` trees costs: the rows (there are fewer
 * nodes than points), and the front.
 *
 * @param {Record<string, number>} S
 * @param {number} builds
 * @returns {Array<{phase: string, count: number, calls: number}>}
 */
export const treeBoxWork = (S, builds) => [
  { phase: 'treeBoxes', count: builds * S.treeRows, calls: builds },
  { phase: 'treeTopBoxes', count: builds * frontSlots(S), calls: builds },
];

/**
 * One worker's nanoseconds for one count of each of the boxes' calls
 * (`treeBoxWork`), for a price before this machine has run them: the mean of
 * Suo's 2D and 3D layouts in one thread, and on handed-over buffers half as
 * much again, as a gang's search took there (developer doc 40, layout quality: the space
 * tree's nearest).
 */
export const TREE_BOX_RATES = Object.freeze({
  shared: Object.freeze({ treeBoxes: 18, treeTopBoxes: 94 }),
  handed: Object.freeze({ treeBoxes: 27, treeTopBoxes: 94 }),
});

/**
 * What `builds` trees cost, in the counts their rates are of: the rows, but
 * for the places, which each range of rows finds in the whole order, and the
 * front, which is one unit's work.
 *
 * @param {Record<string, number>} S
 * @param {number} builds
 * @returns {Array<{phase: string, count: number, calls: number}>}
 */
export function treeWork(S, builds) {
  const rows = builds * S.treeRows;
  return [
    { phase: 'treeExtent', count: rows, calls: builds },
    { phase: 'treeCodes', count: rows, calls: builds },
    { phase: 'treeScatter', count: rows, calls: builds },
    { phase: 'treeSort', count: rows, calls: builds },
    { phase: 'treePlaces', count: rows * ROW_UNITS, calls: builds },
    { phase: 'treeCount', count: rows, calls: builds + treeRecountsOf(S) },
    { phase: 'treeNodes', count: rows, calls: builds },
    ...(S.treeWeighed === 1 ? [{ phase: 'treeTop', count: builds * frontSlots(S), calls: builds }] : []),
  ];
}

/**
 * One worker's nanoseconds for one count of each of the tree's calls
 * (`treeWork`), on each transport, as one of a gang of every worker the pool
 * runs takes it (the gang's time a count, times the workers the call ran
 * on: the front is one unit's work, so its rate is that unit's time), for a
 * price before this machine has run them, from ForceAtlas2's runs in the
 * page, the engine's parts a run and a call taken out: sharing memory, the
 * mean of 2D and 3D at Suo on gangs of 8; handed over, between Lung (He) and
 * Suo in 2D on gangs of 14 (developer doc 40, the numeric library: the space
 * tree). The front's sums are a weighed tree's alone (`TREE_SUM_RATES`).
 */
export const TREE_RATES = Object.freeze({
  shared: Object.freeze({ treeExtent: 8.9, treeCodes: 34, treeScatter: 8.4, treeSort: 38, treePlaces: 2.9, treeCount: 9.4, treeNodes: 41 }),
  handed: Object.freeze({ treeExtent: 10, treeCodes: 78, treeScatter: 28, treeSort: 180, treePlaces: 6.3, treeCount: 20, treeNodes: 100 }),
});

/** The same of the sums at the front, for a program that sums over its tree. */
export const TREE_SUM_RATES = Object.freeze({ shared: Object.freeze({ treeTop: 13 }), handed: Object.freeze({ treeTop: 450 }) });

/** The program's two snapshots, read in turn, as a layout's are. */
const SNAPSHOTS = Object.freeze(['snapshot0', 'snapshot1']);

export const SPACE_TREE = defineProgram({
  id: 'space-tree',
  wasm: false,

  shape(params, lengths) {
    const { dim, theta, levels, leafPoints } = params;
    const rows = lengths.masses;
    const S = treeShapeOf('space-tree', { rows, dim, levels, leafPoints, weighed: true });
    if (!(theta >= 0) || !Number.isFinite(theta)) throw Object.assign(new RangeError(`Program 'space-tree': theta is ${String(theta)}, not a number of 0 or more.`), { code: 'space-tree-theta' });
    const { snapshots } = params;
    if (!Number.isSafeInteger(snapshots) || snapshots < 1) throw Object.assign(new RangeError(`Program 'space-tree': snapshots is ${String(snapshots)}, not a whole number of 1 or more.`), { code: 'space-tree-snapshots' });
    if (lengths.positions !== snapshots * rows * dim) {
      throw Object.assign(new RangeError(`Program 'space-tree': positions holds ${formatCountOf(lengths.positions, 'value')}, not ${snapshots} snapshots of ${formatCountOf(rows, 'row')} of ${dim}.`), { code: 'space-tree-positions-length' });
    }
    return { ...S, snapshots };
  },

  buffers: S => ({
    positions: { type: 'f64', length: S.snapshots * S.treeRows * S.treeDim, role: 'input' },
    masses: { type: 'f64', length: S.treeRows, role: 'input' },
    snapshot0: { type: 'f64', length: S.treeRows * S.treeDim, role: 'state' },
    snapshot1: { type: 'f64', length: S.treeRows * S.treeDim, role: 'state' },
    ...treeBuffers(S),
    inOrder: { type: 'f64', length: S.treeRows * S.treeDim, role: 'state' },
    sums: { type: 'f64', length: S.snapshots * S.treeRows * S.treeDim, role: 'output' },
  }),

  phases: {
    ...treePhases({ positions: SNAPSHOTS, masses: 'masses' }),

    // Snapshot a[0] of the input to the state buffer of its turn.
    load: {
      units: () => ROW_UNITS,
      scratch: [],
      sends: (S, bytes) => bytes.snapshot0,
      writes: (S, a, u, P, into) => into.write(SNAPSHOTS[a[0] & 1], rowFirst(S, u) * S.treeDim, rowFirst(S, u + 1) * S.treeDim),
      run(c, u, a) {
        const { treeRows: rows, treeDim: dim } = c.S;
        const into = c.v[SNAPSHOTS[a[0] & 1]];
        const base = a[0] * rows * dim;
        for (let t = rowFirst(c.S, u) * dim, to = rowFirst(c.S, u + 1) * dim; t < to; t++) into[t] = c.v.positions[base + t];
      },
    },

    // The sums at a range of the order's positions: a is the tree's root and its points. Answers the walk's work.
    walk: {
      units: S => walkUnitsOf(S.treeRows),
      scratch: [],
      sends: (S, bytes) => bytes.inOrder,
      writes: (S, a, u, P, into) => into.write('inOrder', walkFirst(a[1], u) * S.treeDim, walkFirst(a[1], u + 1) * S.treeDim),
      partial: 1,
      run(c, u, a) {
        const { treeNodes, treeLinks, treePoints, treeMasses, inOrder } = c.v;
        c.part[0] = barnesHutSums(treeNodes, treeLinks, a[0], treePoints, treeMasses, c.S.treeDim, c.params.theta, walkFirst(a[1], u), walkFirst(a[1], u + 1), inOrder);
      },
    },

    // Snapshot a[0]'s sums by row, NaN where a row has no place.
    answer: {
      units: () => ROW_UNITS,
      scratch: [],
      sends: (S, bytes) => Math.ceil(bytes.sums / S.snapshots),
      writes(S, a, u, P, into) {
        const base = a[0] * S.treeRows;
        into.write('sums', (base + rowFirst(S, u)) * S.treeDim, (base + rowFirst(S, u + 1)) * S.treeDim);
      },
      run(c, u, a) {
        const { treeRows: rows, treeDim: dim } = c.S;
        const { treePlace, inOrder, sums } = c.v;
        for (let i = rowFirst(c.S, u), to = rowFirst(c.S, u + 1); i < to; i++) {
          const place = treePlace[i];
          for (let axis = 0; axis < dim; axis++) sums[(a[0] * rows + i) * dim + axis] = place < 0 ? NaN : inOrder[place * dim + axis];
        }
      },
    },
  },

  *plan(S) {
    let work = 0;
    let nodes = 0;
    let placed = 0;
    let leafPoints = S.treeLeafPoints;
    for (let snapshot = 0; snapshot < S.snapshots; snapshot++) {
      yield ['load', snapshot];
      const tree = yield* buildTree(S, snapshot & 1, leafPoints);
      ({ leafPoints } = tree);
      work += (yield ['walk', tree.root, tree.placed])[0];
      yield ['answer', snapshot];
      nodes += tree.nodes;
      placed += tree.placed;
    }
    return { summary: { snapshots: S.snapshots, placed, nodes, work } };
  },

  work: S => [
    ...treeWork(S, S.snapshots),
    { phase: 'load', count: S.snapshots * S.treeRows, calls: S.snapshots },
    { phase: 'walk', count: S.snapshots * S.treeRows, calls: S.snapshots },
    { phase: 'answer', count: S.snapshots * S.treeRows, calls: S.snapshots },

  ],

  rates: {
    shared: { ...TREE_RATES.shared, ...TREE_SUM_RATES.shared, load: 13, walk: 850, answer: 77 },
    handed: { ...TREE_RATES.handed, ...TREE_SUM_RATES.handed, load: 73, walk: 1500, answer: 228 },
  },

  examples: [
    {
      name: 'groups in 2D over three snapshots, rows with no place, points at one place',
      params: { dim: 2, theta: 1.2, levels: TREE_LEVELS[2], leafPoints: TREE_LEAF_POINTS, snapshots: 3 },
      inputs: rng => exampleSnapshots(rng, { rows: 700, dim: 2, snapshots: 3, unplaced: [17, 699], together: 40 }),
    },
    {
      name: 'groups in 3D over two snapshots, fewer points in a leaf',
      params: { dim: 3, theta: 0.8, levels: TREE_LEVELS[3], leafPoints: 2, snapshots: 2 },
      inputs: rng => exampleSnapshots(rng, { rows: 500, dim: 3, snapshots: 2, unplaced: [0], together: 12 }),
    },
    {
      name: 'the direct sum, few levels, so the deepest cells hold more than a leaf',
      params: { dim: 2, theta: 0, levels: 3, leafPoints: 4, snapshots: 1 },
      inputs: rng => exampleSnapshots(rng, { rows: 260, dim: 2, snapshots: 1, unplaced: [], together: 0 }),
    },
    {
      name: 'points ever closer about their places, so the leaves double until the nodes fit, over two snapshots',
      params: { dim: 2, theta: 1.2, levels: TREE_LEVELS[2], leafPoints: TREE_LEAF_POINTS, snapshots: 2 },
      inputs: rng => {
        const positions = Float64Array.from(exampleHalvings(110));
        const rows = positions.length / 2;
        const snapshots = new Float64Array(2 * positions.length);
        snapshots.set(positions);
        snapshots.set(positions, positions.length);
        return { positions: snapshots, masses: Float64Array.from({ length: rows }, () => 1 + rng.below(30)) };
      },
    },
    {
      name: 'every point at one place, then apart',
      params: { dim: 2, theta: 1, levels: TREE_LEVELS[2], leafPoints: TREE_LEAF_POINTS, snapshots: 2 },
      inputs: rng => {
        const { positions, masses } = exampleSnapshots(rng, { rows: 90, dim: 2, snapshots: 2, unplaced: [], together: 0 });
        return { positions: positions.fill(2.5, 0, 180), masses };
      },
    },
    {
      name: 'no row with a place, then one',
      params: { dim: 3, theta: 1, levels: TREE_LEVELS[3], leafPoints: TREE_LEAF_POINTS, snapshots: 2 },
      inputs: () => ({ positions: Float64Array.of(NaN, 0, 0, 1, Infinity, 2, NaN, 0, 0, 1, 2, 3), masses: Float64Array.of(1, 2) }),
    },
    {
      name: 'no row',
      params: { dim: 2, theta: 1, levels: TREE_LEVELS[2], leafPoints: TREE_LEAF_POINTS, snapshots: 1 },
      inputs: () => ({ positions: new Float64Array(0), masses: new Float64Array(0) }),
    },
  ],
});

/**
 * An example's points in 2D that make a node each, nearly: about each of
 * `places` places, a leaf's points at the place and one more at each
 * halving of the distance to it, down to the tree's deepest level; and one
 * point at the far corner, so its levels halve where the points do.
 *
 * @param {number} places
 * @returns {number[]} Whole numbers, by row
 */
export function exampleHalvings(places) {
  const [across, halvings] = [16, TREE_LEVELS[2] - 4];
  const values = [];
  for (let place = 0; place < places; place++) {
    const [x, y] = [place % across, Math.floor(place / across)].map(cell => cell * 2 ** halvings);
    for (let point = 0; point < TREE_LEAF_POINTS + halvings; point++) {
      const away = point < TREE_LEAF_POINTS ? 0 : 2 ** (point - TREE_LEAF_POINTS);
      values.push(x + away, y + away);
    }
  }
  values.push(across * 2 ** halvings, across * 2 ** halvings);
  return values;
}

/**
 * An example's inputs: rows around a few centres that move from one snapshot
 * to the next, some of no finite place, the first `together` at one place,
 * and whole masses as ForceAtlas2's are.
 *
 * @param {{unit: () => number, below: (n: number) => number}} rng
 * @param {{rows: number, dim: number, snapshots: number, unplaced: number[], together: number}} size
 * @returns {{positions: Float64Array, masses: Float64Array}}
 */
function exampleSnapshots(rng, { rows, dim, snapshots, unplaced, together }) {
  const positions = new Float64Array(snapshots * rows * dim);
  const centres = Float64Array.from({ length: 5 * dim }, () => rng.unit() * 100 - 50);
  for (let i = 0; i < rows; i++) {
    const centre = rng.below(5) * dim;
    for (let axis = 0; axis < dim; axis++) positions[i * dim + axis] = i < together ? 3 : centres[centre + axis] + rng.unit() * 4;
  }
  for (const i of unplaced) positions[i * dim + dim - 1] = i & 1 ? NaN : Infinity;
  for (let t = rows * dim; t < positions.length; t++) positions[t] = positions[t - rows * dim] + (t % (rows * dim) < together * dim ? 0 : rng.unit() - 0.5);
  return { positions, masses: Float64Array.from({ length: rows }, () => 1 + rng.below(30)) };
}
