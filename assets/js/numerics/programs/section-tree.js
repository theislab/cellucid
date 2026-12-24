/**
 * @fileoverview The tree of a tissue's sections (`../section-tree.js`) as
 * the calls of a program: the space tree of the laid positions
 * (`./space-tree.js`), and, in its order, each cell's own coordinates and
 * section, with each section's cells and box.
 *
 * A program that searches a tissue spreads them into its own
 * (`sectionTreePhases`, `sectionTreeBuffers`, `sectionTreeShapeOf`,
 * `buildSectionTree`, `sectionTreeWork`, `SECTION_TREE_RATES`). Its inputs
 * are the four of `sectionTreeInputs`: `places` (f32, the cells' own
 * coordinates), `laid` (f32, the sections side by side: `section-grid.js`'
 * output), and `codes` and `within` (i32), which name the sections as that
 * program reads them. A tissue of one section hands over neither `laid` nor
 * `codes`: its tree is of the cells' own coordinates.
 *
 * A cell with a coordinate that is not finite, or of no section, is in no
 * place of the tree: `treePlace` is −1, and it is no other cell's neighbor.
 *
 * @module numerics/programs/section-tree
 */

import { formatCountOf } from '../../utils/format-units.js';
import { KernelRefusal } from '../refusal.js';
import { SECTION_BOX, slackOf } from '../section-tree.js';
import { TREE_LEAF_POINTS, TREE_LEVELS } from '../space-tree.js';
import { exampleSections, sectionOf } from './section-grid.js';
import {
  TREE_BOX_RATES, TREE_RATES, boxTree, buildTree, treeBoxBuffers, treeBoxPhases, treeBoxWork, treeBuffers, treePhases, treeShapeOf, treeWork, walkFirst,
  walkUnitsOf,
} from './space-tree.js';

/** The positions a tree is made of: the cells' own where there is one section, else the sections laid side by side. */
const POSITIONS = Object.freeze(['places', 'laid']);

/**
 * The integers a run that searches a tissue takes into its shape.
 *
 * @param {string} id - The program's, for its refusals
 * @param {{dim: number, codes: number, withins: number}} params - `codes`, `withins`: the categories of each (1 for none)
 * @param {Record<string, number>} lengths
 * @returns {Record<string, number>}
 */
export function sectionTreeShapeOf(id, { dim, codes, withins }, lengths) {
  const refuse = (code, words) => {
    throw Object.assign(new RangeError(`Program '${id}': ${words}`), { code });
  };
  const S = treeShapeOf(id, { rows: lengths.places / dim, dim, levels: TREE_LEVELS[dim], leafPoints: TREE_LEAF_POINTS, weighed: false });
  if (!Number.isSafeInteger(S.treeRows)) refuse('section-tree-places-length', `places holds ${formatCountOf(lengths.places ?? 0, 'value')}, not ${dim} a cell.`);
  for (const [name, value] of Object.entries({ codes, withins })) {
    if (!Number.isSafeInteger(value) || value < 1) refuse('section-tree-categories', `${name} is how many categories there are, 1 or more, not ${String(value)}.`);
  }
  const sectioned = lengths.codes > 0 || S.treeRows === 0 ? 1 : 0;
  if (lengths.codes !== sectioned * S.treeRows || lengths.laid !== sectioned * lengths.places || (sectioned === 0 && codes * withins !== 1)) {
    refuse('section-tree-codes-length', `codes holds ${formatCountOf(lengths.codes ?? 0, 'code')} and laid ${formatCountOf(lengths.laid ?? 0, 'value')}: one code and one place a cell, or none of either and one category.`);
  }
  if (lengths.within !== 0 && lengths.within !== lengths.codes) refuse('section-tree-within-length', `within holds ${formatCountOf(lengths.within ?? 0, 'code')}: one a cell, or none.`);
  return { ...S, codes, withins, counted: lengths.within > 0 ? 1 : 0, sectioned, sections: codes * withins };
}

/** The inputs of a program that searches a tissue. @param {Record<string, number>} S */
export const sectionTreeInputs = S => ({
  places: { type: 'f32', length: S.treeRows * S.treeDim, role: 'input', row: S.treeDim },
  laid: { type: 'f32', length: S.sectioned * S.treeRows * S.treeDim, role: 'input', row: S.treeDim },
  codes: { type: 'i32', length: S.sectioned * S.treeRows, role: 'input' },
  within: { type: 'i32', length: S.counted * S.treeRows, role: 'input' },
});

/** The tree's buffers, and each position's own coordinates and section, and each section's cells and box. @param {Record<string, number>} S */
export const sectionTreeBuffers = S => ({
  ...treeBuffers(S),
  ...treeBoxBuffers(S),
  ownPlace: { type: 'f32', length: S.treeRows * S.treeDim, role: 'state' },
  // Laid once the tree's nodes are written, which are the last to read the codes in order.
  sectionAt: { type: 'i32', length: S.treeRows, role: 'state', over: 'treeSorted' },
  sectionCells: { type: 'i32', length: S.sections, role: 'state' },
  sectionBox: { type: 'f64', length: S.sections * SECTION_BOX, role: 'state' },
});

/**
 * The calls that make them (`buildSectionTree`).
 *
 * @param {ReadonlyArray<string>} [positions] - The buffers the tree may be made of. A program that leaves cells out of
 *   its tree names one of its own, in which they have no place (NaN)
 */
export const sectionTreePhases = (positions = POSITIONS) => ({
  ...treePhases({ positions, masses: null }),
  ...treeBoxPhases(),

  // A range of the order: each cell's own coordinates and its section. a is the cells in the tree.
  sectionGather: {
    units: S => walkUnitsOf(S.treeRows),
    scratch: [],
    sends: (S, b) => b.ownPlace + b.sectionAt,
    writes(S, a, u, P, into) {
      into.write('ownPlace', walkFirst(a[0], u) * S.treeDim, walkFirst(a[0], u + 1) * S.treeDim);
      into.write('sectionAt', walkFirst(a[0], u), walkFirst(a[0], u + 1));
    },
    run(c, u, a) {
      const { S, v } = c;
      const { places, codes, within, treeOrder, ownPlace, sectionAt } = v;
      const dim = S.treeDim;
      for (let p = walkFirst(a[0], u), end = walkFirst(a[0], u + 1); p < end; p++) {
        const row = treeOrder[p];
        for (let axis = 0; axis < dim; axis++) ownPlace[p * dim + axis] = places[row * dim + axis];
        sectionAt[p] = S.sectioned === 0 ? 0 : sectionOf(S, codes, within, row);
      }
    },
  },

  // Each section's cells, and the box of their positions in the tree. Answers the sections that hold a cell.
  sectionBounds: {
    units: () => 1,
    scratch: [],
    sends: (S, b) => b.sectionCells + b.sectionBox,
    writes(S, a, u, P, into) {
      into.write('sectionCells', 0, S.sections);
      into.write('sectionBox', 0, S.sections * SECTION_BOX);
    },
    partial: 1,
    run(c, u, a) {
      const { S, v } = c;
      const { treePoints, sectionAt, sectionCells, sectionBox } = v;
      const dim = S.treeDim;
      for (let s = 0; s < S.sections; s++) {
        sectionCells[s] = 0;
        sectionBox[s * SECTION_BOX] = Infinity;
        sectionBox[s * SECTION_BOX + 1] = Infinity;
        sectionBox[s * SECTION_BOX + 2] = -Infinity;
        sectionBox[s * SECTION_BOX + 3] = -Infinity;
      }
      for (let p = 0; p < a[0]; p++) {
        const s = sectionAt[p];
        const at = s * SECTION_BOX;
        const x = treePoints[p * dim];
        const y = treePoints[p * dim + 1];
        sectionCells[s]++;
        if (x < sectionBox[at]) sectionBox[at] = x;
        if (y < sectionBox[at + 1]) sectionBox[at + 1] = y;
        if (x > sectionBox[at + 2]) sectionBox[at + 2] = x;
        if (y > sectionBox[at + 3]) sectionBox[at + 3] = y;
      }
      let held = 0;
      for (let s = 0; s < S.sections; s++) if (sectionCells[s] > 0) held++;
      c.part[0] = held;
    },
  },
});

/**
 * The calls that make the tree of a tissue, for a program's plan to
 * delegate to.
 *
 * @param {Record<string, number>} S
 * @param {number} [which] - The place, among the positions its phases name, of those the tree is made of
 * @returns {Generator<Array<string|number>, {placed: number, root: number, sections: number, slack: number}, Float64Array>}
 *   The cells in the tree, its root, the sections that hold one, and what a search takes off a gap (`../section-tree.js` `slackOf`)
 */
export function* buildSectionTree(S, which = S.sectioned) {
  const tree = yield* buildTree(S, which);
  if (tree.placed === 0) throw new KernelRefusal('no-cell-placed', { cells: S.treeRows });
  yield* boxTree(S, tree);
  yield ['sectionGather', tree.placed];
  const [sections] = yield ['sectionBounds', tree.placed];
  return { placed: tree.placed, root: tree.root, sections, slack: slackOf(tree.side, S.sectioned === 1) };
}

/** What the tree of a tissue costs. @param {Record<string, number>} S */
export const sectionTreeWork = S => [
  ...treeWork(S, 1),
  ...treeBoxWork(S, 1),
  { phase: 'sectionGather', count: S.treeRows, calls: 1 },
  { phase: 'sectionBounds', count: S.treeRows + S.sections, calls: 1 },
];

/** One worker's nanoseconds for one count of each of its calls, for a price before this machine has run them. */
export const SECTION_TREE_RATES = Object.freeze({
  shared: Object.freeze({ ...TREE_RATES.shared, ...TREE_BOX_RATES.shared, sectionGather: 12, sectionBounds: 6 }),
  handed: Object.freeze({ ...TREE_RATES.handed, ...TREE_BOX_RATES.handed, sectionGather: 24, sectionBounds: 8 }),
});

/**
 * An example's tissue: `exampleSections`, its coordinates on a coarse grid
 * where `step` is above 0 (so that distances are equal), and the sections
 * laid side by side as `section-grid.js` lays them, each a field apart.
 *
 * @param {{below: (n: number) => number, unit: () => number}} rng
 * @param {{n: number, dims: number, codes: number, withins: number, step?: number}} of - `codes` 0: one section, with no field
 * @returns {{places: Float32Array, laid: Float32Array, codes: Int32Array, within: Int32Array}}
 */
export function exampleTissue(rng, { n, dims, codes, withins, step = 0 }) {
  const { places, codes: code, within } = exampleSections(rng, { n, dims, codes: Math.max(1, codes), withins });
  if (step > 0) for (let at = 0; at < places.length; at++) places[at] = Math.round(places[at] / step) * step;
  if (codes === 0) return { places, laid: new Float32Array(0), codes: new Int32Array(0), within: new Int32Array(0) };
  const S = { codes, withins, counted: withins > 1 ? 1 : 0 };
  const laid = Float32Array.from(places);
  for (let cell = 0; cell < n; cell++) {
    const section = sectionOf(S, code, within, cell);
    let placed = section >= 0;
    for (let axis = 0; axis < dims; axis++) placed &&= Number.isFinite(places[cell * dims + axis]);
    if (placed) laid[cell * dims] = places[cell * dims] + section * 20000;
    else laid.fill(NaN, cell * dims, (cell + 1) * dims);
  }
  return { places, laid, codes: code, within };
}
