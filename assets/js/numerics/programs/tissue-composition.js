/**
 * @fileoverview What the surroundings of each cell of a tissue are made of:
 * the shares of the cell types among its `k` nearest cells, itself counted,
 * in its own section (the cellular neighborhoods of Schürch et al. 2020,
 * doi 10.1016/j.cell.2020.07.005).
 *
 * The nearest are `tissue-neighbors.js`' of rule `nearest`: by the cells' own
 * coordinates, an equal distance to the smaller row, all the cells of a
 * section that has fewer than `k`. A cell of no type is in nobody's
 * surroundings and has none, like a cell of no section or with a coordinate
 * that is not finite: the tree is of the others alone (`./typed-tree.js`,
 * which refuses for it).
 *
 * Inputs: those of the tree (`typedTreeBuffers`). Params: `dim`, `codes`,
 * `withins`, `types` and `k`. Outputs: `shares` (f32, `types` a cell: whole counts over
 * the cells counted, rounded once; NaN for a cell left out) and `typeCells`
 * (f64, the cells of each type that are counted). Summary: `placed` (the
 * cells counted), `typed` (those with a type), `sections`, `present` (the
 * types with a cell), `fewer` (the cells whose section has fewer than `k`)
 * and `reach` (how far the last of a cell's nearest lies: the median cell's).
 *
 * @module numerics/programs/tissue-composition
 */

import { defineProgram } from '../program.js';
import { nearestInSection } from '../section-tree.js';
import { walkFirst, walkParts, walkUnitsOf } from './space-tree.js';
import { TYPED_TREE_RATES, buildTypedTree, exampleTypedTissue, typedRowFirst, typedTreeBuffers, typedTreePhases, typedTreeShapeOf, typedTreeWork } from './typed-tree.js';
import { MEDIAN_RATES, medianPhases, medianWork, walkMedian } from './walk-median.js';

/** The most cells a byte counts. */
const BYTE_MOST = 255;

export const TISSUE_COMPOSITION = defineProgram({
  id: 'tissue-composition',
  wasm: false,

  shape(params, lengths) {
    const { k } = params;
    if (!Number.isSafeInteger(k) || k < 1) throw Object.assign(new RangeError(`Program 'tissue-composition': k is ${String(k)}, not a whole number of 1 or more.`), { code: 'tissue-composition-k' });
    return { ...typedTreeShapeOf('tissue-composition', params, lengths), k };
  },

  buffers: S => ({
    ...typedTreeBuffers(S),
    // Of each position: the cells of each type among its nearest, and how far the last of those lies. Each worker holds
    // its own positions', and the first gathers the counts.
    around: { type: S.k <= BYTE_MOST ? 'u8' : 'i32', role: 'state', ...walkParts(S.treeRows, S.types) },
    farthest: { type: 'f64', role: 'state', ...walkParts(S.treeRows, 1) },
    near: { type: 'i32', length: S.k, role: 'scratch' },
    span: { type: 'f64', length: S.k, role: 'scratch' },
    shares: { type: 'f32', length: S.treeRows * S.types, role: 'output', row: S.types },
  }),

  phases: {
    ...typedTreePhases(),
    ...medianPhases({ values: 'farthest' }),

    // A range of the order: the types of each cell's nearest. a is the cells in the tree, its root and its slack.
    // Answers the cells whose section has fewer than k.
    count: {
      units: S => walkUnitsOf(S.treeRows),
      scratch: ['near', 'span'],
      owns: ['around', 'farthest'],
      sends: () => 0,
      writes(S, a, u, P, into) {
        into.write('around', walkFirst(a[0], u) * S.types, walkFirst(a[0], u + 1) * S.types);
        into.write('farthest', walkFirst(a[0], u), walkFirst(a[0], u + 1));
      },
      partial: 1,
      run(c, u, a) {
        const { S, v, part } = c;
        const { sectionAt, sectionCells, treeOrder, labels, around, farthest, near, span } = v;
        const { k, types, treeDim: dim } = S;
        const { around: aroundFrom, farthest: farthestFrom } = c.from;
        for (let p = walkFirst(a[0], u), end = walkFirst(a[0], u + 1); p < end; p++) {
          const others = Math.min(k, sectionCells[sectionAt[p]]) - 1;
          if (others + 1 < k) part[0]++;
          nearestInSection(v, dim, a[1], a[0], a[2], p, others, near, span);
          const at = p * types - aroundFrom;
          for (let type = 0; type < types; type++) around[at + type] = 0;
          around[at + labels[treeOrder[p]]] = 1;
          for (let s = 0; s < others; s++) around[at + labels[near[s]]]++;
          farthest[p - farthestFrom] = others === 0 ? 0 : Math.sqrt(span[others - 1]);
        }
      },
    },

    // A range of rows: each cell's counts over their sum.
    share: {
      units: S => S.rowUnits,
      first: true,
      scratch: [],
      sends: () => 0,
      writes: (S, a, u, P, into) => into.write('shares', typedRowFirst(S, u) * S.types, typedRowFirst(S, u + 1) * S.types),
      run(c, u) {
        const { S, v } = c;
        const { treePlace, sectionAt, sectionCells, around, shares } = v;
        const { k, types } = S;
        for (let i = typedRowFirst(S, u), end = typedRowFirst(S, u + 1); i < end; i++) {
          const p = treePlace[i];
          let into = i * types;
          const last = into + types;
          if (p < 0) {
            for (; into < last; into++) shares[into] = NaN;
            continue;
          }
          const counted = Math.min(k, sectionCells[sectionAt[p]]);
          for (let of = p * types; into < last; of++, into++) shares[into] = around[of] / counted;
        }
      },
    },
  },

  *plan(S) {
    const tree = yield* buildTypedTree(S);
    const [fewer] = yield ['count', tree.placed, tree.root, tree.slack];
    const { lower, upper } = yield* walkMedian(tree.placed);
    yield ['gather', 'around'];
    yield ['share'];
    return { summary: { placed: tree.placed, typed: tree.typed, sections: tree.sections, present: tree.present, fewer, reach: (lower + upper) / 2 } };
  },

  work: S => [
    ...typedTreeWork(S),
    { phase: 'count', count: S.treeRows * S.k, calls: 1 },
    ...medianWork(S.treeRows),
    { exchange: 'gather', buffer: 'around', count: 1 },
    { phase: 'share', count: S.treeRows * S.types, calls: 1 },
  ],

  rates: {
    shared: { ...TYPED_TREE_RATES.shared, ...MEDIAN_RATES.shared, count: 117, share: 3 },
    handed: { ...TYPED_TREE_RATES.handed, ...MEDIAN_RATES.handed, count: 128, share: 2 },
  },

  examples: [
    {
      name: 'the 12 nearest in sections that lie on top of each other, cells of no type, of no section, at equal distances',
      params: { dim: 2, codes: 5, withins: 1, types: 6, k: 12 },
      inputs: rng => exampleTypedTissue(rng, { n: 3000, dims: 2, codes: 5, withins: 1, step: 8, types: 6 }),
    },
    {
      name: 'more than a section holds, and more than a byte counts; three coordinates, slices of three donors',
      params: { dim: 3, codes: 2, withins: 3, types: 3, k: 300 },
      inputs: rng => exampleTypedTissue(rng, { n: 1700, dims: 3, codes: 2, withins: 3, types: 3 }),
    },
    {
      name: 'one section, the cell alone',
      params: { dim: 2, codes: 1, withins: 1, types: 2, k: 1 },
      inputs: rng => exampleTypedTissue(rng, { n: 90, dims: 2, codes: 0, withins: 1, types: 2 }),
    },
  ],
});
