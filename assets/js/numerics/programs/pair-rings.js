/**
 * @fileoverview How often cells of each two types lie within a distance of
 * each other in a tissue, at `steps` distances up to `radius`, over how
 * often chance gives it (squidpy's `gr.co_occurrence`, in each section).
 *
 * At each distance, `P(a | a cell within it of a cell of type b) / P(a |
 * a cell within it of any)`: with `C` the pairs of a section that near,
 * each counted from both of its cells, and `m` those that start from a type,
 * `C(a, b) M / (m(a) m(b))`, `M` their sum. Over several sections the pairs
 * are counted in each and the ratio is of the sums, `Σ C(a, b)` over
 * `Σ m(a) m(b) / M`: the mean of the sections' own ratios, each weighed by
 * what chance gives it there. So sections of other mixtures of types make
 * none of them near another.
 *
 * Every pair of cells within the greatest distance is visited, found by the
 * section tree (`../section-tree.js` `runsNear`), and its distance is of the
 * cells' own coordinates as float64. The counts are whole numbers and their
 * products are summed in the order of the sections, so any number of workers
 * gives the same bytes.
 *
 * `radius` 0 takes one from the cells: `SPACINGS` times the distance from a
 * cell to its nearest, the median cell's, to two digits. Lengths are in
 * units of `1/scale` of the coordinates' (micrometers, where `scale` is how
 * many one unit is).
 *
 * Inputs: those of the tree (`./typed-tree.js`). Params: `dim`, `codes`,
 * `withins`, `types`, `steps`, `radius`, `scale`, and `expected`, about how
 * many pairs there will be (each counted twice), which a price reads and no
 * number does. Outputs, `types × types × steps`: `ratio` (NaN where chance
 * gives no pair), `count` and `mean` (the pairs seen, and those of chance);
 * and `typeCells`. Summary: `placed` (the cells counted), `typed` (those
 * with a type), `sections`, `present` (the types with a cell), `pairs`
 * (each once) and `possible` (all the pairs of the sections), and `radius`.
 *
 * Refuses, with the facts a sentence needs (`../refusal.js`): what
 * `buildTypedTree` does; where it takes the distance itself, `no-neighbor`
 * (every one of the `cells`, in their `sections`, is alone in its own) and
 * `at-one-point` (most of the `cells` have another at their very place); and
 * `none-within-distance` (no two of the `cells` lie within `radius`).
 *
 * @module numerics/programs/pair-rings
 */

import { defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';
import { nearestInSection, runsNear } from '../section-tree.js';
import { walkFirst, walkParts, walkUnitsOf } from './space-tree.js';
import { TYPED_TREE_RATES, buildTypedTree, exampleTypedTissue, typedTreeBuffers, typedTreePhases, typedTreeShapeOf, typedTreeWork } from './typed-tree.js';
import { MEDIAN_RATES, medianPhases, medianWork, walkMedian } from './walk-median.js';
import { SPACINGS } from '../facts/pair-rings.js';

/** The ranges of cells whose counts are kept apart: the most, the least, and how many counts they hold together a cell. A cut of the data, not of the workers. */
const TALLIES = 256;
const TALLIES_LEAST = 8;
const COUNTS_A_CELL = 8;

/** Cells that lie together are searched for at once: the most of them, and how far apart at most, as a share of the distance asked (each one's own are among what is found for all). */
const BLOCK = 64;
const BLOCK_WIDE = 1 / 4;

/** The most a scratch count holds. */
const COUNT_MOST = 2 ** 31 - 1;

/** What a cell costs beside its pairs, in pairs: its walk of the tree and its rows. */
const PAIRS_A_CELL = 70;

/** The first position of tally `u`, of `placed` in the tree. */
const cellFirst = (S, placed, u) => Math.min(placed, u * S.cellsATally);

/**
 * The position past the last of the cells that are searched for with the one
 * at `first`: those that follow it in the tree's order, of its section, none
 * farther from it than `wide` along an axis.
 */
function togetherUntil(S, v, first, last, wide) {
  const { ownPlace: own, sectionAt } = v;
  const dim = S.treeDim;
  const three = dim === 3;
  const x = own[first * dim];
  const y = own[first * dim + 1];
  const z = three ? own[first * dim + 2] : 0;
  let end = first + 1;
  while (end < last && end - first < BLOCK && sectionAt[end] === sectionAt[first] && Math.abs(own[end * dim] - x) <= wide
    && Math.abs(own[end * dim + 1] - y) <= wide && (!three || Math.abs(own[end * dim + 2] - z) <= wide)) end++;
  return end;
}

/** The greatest distance of step `r` of `steps` up to `reach`, as numpy's `linspace(0, reach, steps + 1)` has it; 0 for `r` 0. */
export const edgeOf = (reach, steps, r) => (r === steps ? reach : r * (reach / steps));

export const PAIR_RINGS = defineProgram({
  id: 'pair-rings',
  wasm: false,

  shape(params, lengths) {
    const refuse = (code, words) => {
      throw Object.assign(new RangeError(`Program 'pair-rings': ${words}`), { code });
    };
    const { steps, radius, scale, expected } = params;
    if (!Number.isSafeInteger(steps) || steps < 1) refuse('pair-rings-steps', `steps is ${String(steps)}, not a whole number of 1 or more.`);
    if (!(Number.isFinite(radius) && radius >= 0)) refuse('pair-rings-radius', `radius is ${String(radius)}, not a length, or 0 for one of the cells' own.`);
    if (!(Number.isFinite(scale) && scale > 0)) refuse('pair-rings-scale', `scale is ${String(scale)}, not a number above 0.`);
    if (!(Number.isFinite(expected) && expected >= 0)) refuse('pair-rings-expected', `expected is ${String(expected)}, not about how many pairs there are.`);
    const S = typedTreeShapeOf('pair-rings', params, lengths);
    const n = S.treeRows;
    const table = S.types * S.types * steps;
    const tallies = Math.max(1, Math.min(TALLIES, Math.ceil(n / BLOCK), Math.max(TALLIES_LEAST, Math.floor((COUNTS_A_CELL * n) / table))));
    return { ...S, steps, expected: Math.round(expected), automatic: radius === 0 ? 1 : 0, table, tallies, cellsATally: Math.max(1, Math.ceil(n / tallies)) };
  },

  buffers: S => ({
    ...typedTreeBuffers(S),
    // By position: the cell's type (laid once the tree is made, which reads the codes by row no more), how far its
    // nearest lies, and the cells about it within each distance: each worker holds its own positions' of the last two.
    typeAt: { type: 'i32', length: S.treeRows, role: 'state', over: 'treeCode' },
    nearest: { type: 'f64', role: 'state', ...(S.automatic === 1 ? walkParts(S.treeRows, 1) : { length: 0 }) },
    about: { type: 'i32', length: S.tallies * S.cellsATally * S.steps, role: 'state', owned: { by: S.tallies, row: S.cellsATally * S.steps } },
    tally: { type: 'f64', length: S.tallies * S.table, role: 'state' },
    // By distance and section: the pairs that start from each type, and their sum.
    starts: { type: 'f64', length: S.steps * S.sections * S.types, role: 'state' },
    sums: { type: 'f64', length: S.steps * S.sections, role: 'state' },
    near: { type: 'i32', length: 1, role: 'scratch' },
    span: { type: 'f64', length: 1, role: 'scratch' },
    seen: { type: 'i32', length: S.table, role: 'scratch' },
    squares: { type: 'f64', length: S.steps, role: 'scratch' },
    runs: { type: 'i32', length: S.treeRows + 1, role: 'scratch' },
    ratio: { type: 'f64', length: S.table, role: 'output' },
    count: { type: 'f64', length: S.table, role: 'output' },
    mean: { type: 'f64', length: S.table, role: 'output' },
  }),

  phases: {
    ...typedTreePhases(),
    ...medianPhases({ values: 'nearest', width: S => S.automatic }),

    // A range of the order: each cell's type. a is the cells in the tree.
    name: {
      units: S => walkUnitsOf(S.treeRows),
      scratch: [],
      sends: (S, b) => b.typeAt,
      writes: (S, a, u, P, into) => into.write('typeAt', walkFirst(a[0], u), walkFirst(a[0], u + 1)),
      run(c, u, a) {
        const { labels, treeOrder, typeAt } = c.v;
        for (let p = walkFirst(a[0], u), end = walkFirst(a[0], u + 1); p < end; p++) typeAt[p] = labels[treeOrder[p]];
      },
    },

    // A range of the order: how far each cell's nearest lies, NaN for one alone in its section. a is the cells in the
    // tree, its root and its slack.
    closest: {
      units: S => walkUnitsOf(S.treeRows),
      scratch: ['near', 'span'],
      owns: ['nearest'],
      sends: () => 0,
      writes: (S, a, u, P, into) => into.write('nearest', walkFirst(a[0], u), walkFirst(a[0], u + 1)),
      run(c, u, a) {
        const { S, v } = c;
        const { sectionAt, sectionCells, nearest, near, span } = v;
        for (let p = walkFirst(a[0], u), end = walkFirst(a[0], u + 1); p < end; p++) {
          const alone = sectionCells[sectionAt[p]] < 2;
          if (!alone) nearestInSection(v, S.treeDim, a[1], a[0], a[2], p, 1, near, span);
          nearest[p - c.from.nearest] = alone ? NaN : Math.sqrt(span[0]);
        }
      },
    },

    // The pairs that start from a range of cells, by the two types and the first distance they are within; and how many
    // cells lie within each distance of each of them. a is the cells in the tree, its root, its slack and the greatest
    // distance in the coordinates' units.
    rings: {
      units: S => S.tallies,
      scratch: ['seen', 'squares', 'runs'],
      owns: ['about'],
      sends: (S, b) => b.tally,
      writes(S, a, u, P, into) {
        into.write('tally', u * S.table, (u + 1) * S.table);
        into.write('about', cellFirst(S, a[0], u) * S.steps, cellFirst(S, a[0], u + 1) * S.steps);
      },
      run(c, u, a) {
        const { S, v } = c;
        const { ownPlace: own, typeAt, tally, about, seen, squares, runs } = v;
        const { steps, types, table, treeDim: dim } = S;
        const three = dim === 3;
        const reach = a[3];
        const aboutFrom = c.from.about;
        for (let r = 0; r < steps; r++) {
          const edge = edgeOf(reach, steps, r + 1);
          squares[r] = edge * edge;
        }
        const most = squares[steps - 1];
        const inverse = steps / reach;
        const from = u * table;
        const last = cellFirst(S, a[0], u + 1);
        tally.fill(0, from, from + table);
        seen.fill(0);
        let held = 0;
        for (let first = cellFirst(S, a[0], u), end = first; first < last; first = end) {
          end = togetherUntil(S, v, first, last, reach * BLOCK_WIDE);
          const count = runsNear(v, dim, a[1], a[2], first, end, reach, runs);
          for (let p = first; p < end; p++) {
            const row = typeAt[p] * types * steps;
            const at = p * steps - aboutFrom;
            const x = own[p * dim];
            const y = own[p * dim + 1];
            const z = three ? own[p * dim + 2] : 0;
            about.fill(0, at, at + steps);
            for (let run = 0; run < count; run++) {
              for (let q = runs[2 * run], stop = runs[2 * run + 1]; q < stop; q++) {
                const dx = own[q * dim] - x;
                const dy = own[q * dim + 1] - y;
                const dz = three ? own[q * dim + 2] - z : 0;
                const d = dx * dx + dy * dy + dz * dz;
                if (d > most) continue;
                // The step by a root, which rounding leaves one off at most: the squares settle it.
                let r = (Math.sqrt(d) * inverse) | 0;
                if (r === steps || (r > 0 && d <= squares[r - 1])) r--;
                else if (d > squares[r]) r++;
                seen[row + typeAt[q] * steps + r]++;
                about[at + r]++;
              }
            }
            // The cell is no pair with itself.
            seen[row + typeAt[p] * steps]--;
            about[at]--;
            for (let r = 1; r < steps; r++) about[at + r] += about[at + r - 1];
            held += about[at + steps - 1] + 1;
            if (held > COUNT_MOST - S.treeRows) {
              for (let each = 0; each < table; each++) tally[from + each] += seen[each];
              seen.fill(0);
              held = 0;
            }
          }
        }
        for (let each = 0; each < table; each++) tally[from + each] += seen[each];
      },
    },

    // The pairs within each distance (a tile) that start from each type, in each section: a sum over the tallies' cells.
    // a is the cells in the tree.
    start: {
      units: S => S.tallies,
      scratch: [],
      folds: 'starts',
      owns: ['about'],
      sends: (S, b) => 2 * b.starts,
      tiles: S => S.steps,
      tile: (S, a, t, P, into) => into.tile(t * S.sections * S.types, (t + 1) * S.sections * S.types),
      run(c, u, a, t) {
        const { S, v } = c;
        const { sectionAt, typeAt, about, starts } = v;
        const { steps, types, sections } = S;
        const from = t * sections * types;
        const at = t - c.from.about;
        if (u === 0) starts.fill(0, from, from + sections * types);
        for (let p = cellFirst(S, a[0], u), last = cellFirst(S, a[0], u + 1); p < last; p++) starts[from + sectionAt[p] * types + typeAt[p]] += about[p * steps + at];
      },
    },

    // Every type's pairs together, by distance and section. Answers those within the greatest distance, and all there
    // are, each once.
    total: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.sums,
      writes: (S, a, u, P, into) => into.write('sums', 0, S.steps * S.sections),
      partial: 2,
      run(c) {
        const { S, v, part } = c;
        const { sectionCells, starts, sums } = v;
        for (let at = 0; at < S.steps * S.sections; at++) {
          sums[at] = 0;
          for (let type = 0; type < S.types; type++) sums[at] += starts[at * S.types + type];
        }
        const from = (S.steps - 1) * S.sections;
        for (let s = 0; s < S.sections; s++) {
          part[0] += sums[from + s] / 2;
          part[1] += (sectionCells[s] * (sectionCells[s] - 1)) / 2;
        }
      },
    },

    // One type with every other, against chance.
    compare: {
      units: S => S.types,
      scratch: [],
      sends: (S, b) => b.ratio + b.count + b.mean,
      writes(S, a, u, P, into) {
        const from = u * S.types * S.steps;
        const to = from + S.types * S.steps;
        into.write('ratio', from, to);
        into.write('count', from, to);
        into.write('mean', from, to);
      },
      run(c, u) {
        const { S, v } = c;
        const { tally, starts, sums, ratio, count, mean } = v;
        const { types, steps, sections, table, tallies } = S;
        for (let b = 0; b < types; b++) {
          const at = (u * types + b) * steps;
          let within = 0;
          for (let r = 0; r < steps; r++) {
            for (let each = 0; each < tallies; each++) within += tally[each * table + at + r];
            let chance = 0;
            for (let s = 0; s < sections; s++) {
              const all = sums[r * sections + s];
              if (all > 0) chance += (starts[(r * sections + s) * types + u] * starts[(r * sections + s) * types + b]) / all;
            }
            count[at + r] = within;
            mean[at + r] = chance;
            ratio[at + r] = chance > 0 ? within / chance : NaN;
          }
        }
      },
    },
  },

  *plan(S, { radius: asked, scale }) {
    const { placed, root, slack, sections, typed, present } = yield* buildTypedTree(S);
    yield ['name', placed];
    let radius = asked;
    if (radius === 0) {
      yield ['closest', placed, root, slack];
      // Of the cells that have another in their section.
      const { count, lower, upper } = yield* walkMedian(placed);
      if (count === 0) throw new KernelRefusal('no-neighbor', { cells: placed, sections });
      const spacing = (lower + upper) / 2;
      if (spacing === 0) throw new KernelRefusal('at-one-point', { cells: placed });
      radius = Number((SPACINGS * spacing * scale).toPrecision(2));
    }
    yield ['rings', placed, root, slack, radius / scale];
    yield ['start', placed];
    const [pairs, possible] = yield ['total'];
    if (pairs === 0) throw new KernelRefusal('none-within-distance', { cells: placed, sections });
    yield ['compare'];
    return { summary: { placed, typed, sections, present, pairs, possible, radius } };
  },

  work: S => [
    ...typedTreeWork(S),
    { phase: 'name', count: S.treeRows, calls: 1 },
    { phase: 'closest', count: S.automatic * S.treeRows, calls: S.automatic },
    ...medianWork(S.automatic * S.treeRows),
    { phase: 'rings', count: S.expected + PAIRS_A_CELL * S.treeRows + S.tallies * S.table, calls: 1 },
    { phase: 'start', count: S.treeRows * S.steps + S.sections * S.types * S.steps, calls: 1 },
    { phase: 'total', count: S.sections * S.types * S.steps, calls: 1 },
    { phase: 'compare', count: S.table * (S.tallies + S.sections), calls: 1 },
  ],

  rates: {
    shared: { ...TYPED_TREE_RATES.shared, ...MEDIAN_RATES.shared, name: 3, closest: 640, rings: 13.5, start: 8, total: 4, compare: 7.5 },
    handed: { ...TYPED_TREE_RATES.handed, ...MEDIAN_RATES.handed, name: 4, closest: 650, rings: 13.5, start: 12, total: 4, compare: 7.5 },
  },

  examples: [
    {
      name: 'sections that lie on top of each other, cells of no type, of no section, at the very distances asked',
      params: { dim: 2, codes: 5, withins: 1, types: 6, steps: 8, radius: 256, scale: 1, expected: 60000 },
      inputs: rng => exampleTypedTissue(rng, { n: 2000, dims: 2, codes: 5, withins: 1, step: 8, types: 6 }),
    },
    {
      name: 'a distance of the cells\' own, in micrometers; three coordinates, slices of three donors',
      params: { dim: 3, codes: 2, withins: 3, types: 3, steps: 5, radius: 0, scale: 0.5, expected: 0 },
      inputs: rng => exampleTypedTissue(rng, { n: 900, dims: 3, codes: 2, withins: 3, types: 3 }),
    },
    {
      name: 'one section, one distance that holds every cell, a type with no cell',
      params: { dim: 2, codes: 1, withins: 1, types: 4, steps: 1, radius: 1e6, scale: 1, expected: 8000 },
      inputs: rng => ({ ...exampleTypedTissue(rng, { n: 90, dims: 2, codes: 0, withins: 1, types: 3 }) }),
    },
  ],
});
