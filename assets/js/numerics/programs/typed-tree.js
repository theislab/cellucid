/**
 * @fileoverview The tree of the cells of a tissue that have a type
 * (`./section-tree.js`), as the calls of a program: the others are in no
 * place of it, so a search over it finds cells of a type alone.
 *
 * A program that asks what types lie about a cell spreads them into its own
 * (`typedTreePhases`, `typedTreeBuffers`, `typedTreeShapeOf`,
 * `buildTypedTree`, `typedTreeWork`, `TYPED_TREE_RATES`). Its inputs are
 * those of a section tree and `labels` (i32, a cell's type, negative for
 * none); it gives `typeCells` (f64, the cells of each type with a place).
 *
 * @module numerics/programs/typed-tree
 */

import { formatCountOf } from '../../utils/format-units.js';
import { KernelRefusal } from '../refusal.js';
import { rowPlaced } from '../space-tree.js';
import {
  SECTION_TREE_RATES, buildSectionTree, exampleTissue, sectionTreeBuffers, sectionTreeInputs, sectionTreePhases, sectionTreeShapeOf, sectionTreeWork,
} from './section-tree.js';

/** The most units of rows, and the least rows of one: a cut of the data, not of the workers. */
const ROW_UNITS = 256;
const ROWS_LEAST = 1024;

/** The first row of unit `u`; unit `u + 1`'s is past its last. */
export const typedRowFirst = (S, u) => Math.min(S.treeRows, u * S.rowsAUnit);

/**
 * The integers a run over the cells with a type takes into its shape.
 *
 * @param {string} id - The program's, for its refusals
 * @param {{dim: number, codes: number, withins: number, types: number}} params
 * @param {Record<string, number>} lengths
 * @returns {Record<string, number>}
 */
export function typedTreeShapeOf(id, params, lengths) {
  const refuse = (code, words) => {
    throw Object.assign(new RangeError(`Program '${id}': ${words}`), { code });
  };
  const { types } = params;
  if (!Number.isSafeInteger(types) || types < 1) refuse('typed-tree-types', `types is ${String(types)}, not how many cell types there are, 1 or more.`);
  const S = sectionTreeShapeOf(id, params, lengths);
  const n = S.treeRows;
  if (lengths.labels !== n) refuse('typed-tree-labels-length', `labels holds ${formatCountOf(lengths.labels ?? 0, 'code')}, not one for each of ${formatCountOf(n, 'cell')}.`);
  const rowsAUnit = Math.max(ROWS_LEAST, Math.ceil(n / ROW_UNITS));
  return { ...S, types, rowsAUnit, rowUnits: Math.max(1, Math.ceil(n / rowsAUnit)) };
}

/** The inputs, the tree and the cells of each type. @param {Record<string, number>} S */
export const typedTreeBuffers = S => ({
  ...sectionTreeInputs(S),
  labels: { type: 'i32', length: S.treeRows, role: 'input' },
  // The positions of the cells that have a type, read until the tree's points are in its order; the cells' own coordinates
  // in that order are laid after.
  kept: { type: 'f32', length: S.treeRows * S.treeDim, role: 'state' },
  ...sectionTreeBuffers(S),
  ownPlace: { ...sectionTreeBuffers(S).ownPlace, over: 'kept' },
  perType: { type: 'f64', length: S.types, role: 'scratch' },
  typeCells: { type: 'f64', length: S.types, role: 'output' },
});

/** The calls that make them (`buildTypedTree`). */
export const typedTreePhases = () => ({
  ...sectionTreePhases(['kept']),

  // A range of rows: the positions of the cells with a type.
  keep: {
    units: S => S.rowUnits,
    scratch: [],
    sends: (S, b) => b.kept,
    writes: (S, a, u, P, into) => into.write('kept', typedRowFirst(S, u) * S.treeDim, typedRowFirst(S, u + 1) * S.treeDim),
    run(c, u) {
      const { S, v } = c;
      const { places, laid, labels, kept } = v;
      const dim = S.treeDim;
      const from = S.sectioned === 1 ? laid : places;
      for (let i = typedRowFirst(S, u), end = typedRowFirst(S, u + 1); i < end; i++) {
        for (let axis = 0; axis < dim; axis++) kept[i * dim + axis] = labels[i] >= 0 ? from[i * dim + axis] : NaN;
      }
    },
  },

  // The cells of each type. Answers the cells with a type, those of them with a place, and the types these are of.
  types: {
    units: () => 1,
    scratch: ['perType'],
    sends: (S, b) => b.typeCells,
    writes: (S, a, u, P, into) => into.write('typeCells', 0, S.types),
    partial: 3,
    run(c) {
      const { S, v, part } = c;
      const { labels, kept, perType, typeCells } = v;
      perType.fill(0);
      for (let i = 0; i < S.treeRows; i++) {
        if (labels[i] < 0) continue;
        part[0]++;
        if (!rowPlaced(kept, i, S.treeDim)) continue;
        part[1]++;
        perType[labels[i]]++;
      }
      for (let type = 0; type < S.types; type++) {
        typeCells[type] = perType[type];
        if (perType[type] > 0) part[2]++;
      }
    },
  },
});

/**
 * The calls that make the tree of the cells with a type, for a program's
 * plan to delegate to. Refuses (`../refusal.js`) `no-cell-placed` (none of
 * the `cells` has a type and a place; `typed` say how many have a type) and
 * `one-type` (every one of the `cells` with both is of one type).
 *
 * @param {Record<string, number>} S
 * @returns {Generator<Array<string|number>, {placed: number, root: number, sections: number, slack: number, typed: number, present: number}, Float64Array>}
 *   What `buildSectionTree` answers, and the cells with a type and the types with a cell in the tree
 */
export function* buildTypedTree(S) {
  yield ['keep'];
  const [typed, placed, present] = yield ['types'];
  if (placed === 0) throw new KernelRefusal('no-cell-placed', { cells: S.treeRows, typed });
  if (present === 1) throw new KernelRefusal('one-type', { cells: placed, types: 1 });
  return { ...(yield* buildSectionTree(S, 0)), typed, present };
}

/** What that tree costs. @param {Record<string, number>} S */
export const typedTreeWork = S => [
  { phase: 'keep', count: S.treeRows, calls: 1 },
  { phase: 'types', count: S.treeRows, calls: 1 },
  ...sectionTreeWork(S),
];

/** One worker's nanoseconds for one count of each of its calls, for a price before this machine has run them. */
export const TYPED_TREE_RATES = Object.freeze({
  shared: Object.freeze({ ...SECTION_TREE_RATES.shared, keep: 23, types: 16 }),
  handed: Object.freeze({ ...SECTION_TREE_RATES.handed, keep: 27, types: 16 }),
});

/**
 * An example's tissue with a type a cell, the types in patches, every 17th
 * cell of none.
 *
 * @param {{below: (n: number) => number, unit: () => number}} rng
 * @param {{n: number, dims: number, codes: number, withins: number, step?: number, types: number}} of
 */
export function exampleTypedTissue(rng, { types, ...of }) {
  const tissue = exampleTissue(rng, of);
  const labels = Int32Array.from({ length: of.n }, (_, cell) => {
    if (cell % 17 === 4) return -1;
    const x = tissue.places[cell * of.dims];
    return rng.unit() < 0.3 || !Number.isFinite(x) ? rng.below(types) : Math.abs(Math.floor(x / 300)) % types;
  });
  return { ...tissue, labels };
}
