/**
 * @fileoverview The nearest reference cells of every cell a screen compares:
 * for each one its `k` nearest cells of the reference in its own set (its
 * replicate) by Euclidean distance, by comparing it with every one of them.
 *
 * A reference cell is its own first, as in pertpy's perturbation signature,
 * which asks a search built on the reference cells for those cells
 * themselves. Equal distances go to the reference cell that comes first.
 *
 * **The rows** the later programs of the run work by are laid here
 * (`order`): the reference cells set after set, then the cells of each group
 * compared, a group after another, each stretch in the scope's order. A set
 * is met whole wherever its rows are the ones compared, and a group is one
 * run of rows. A group is a target, or with `apart` a target's cells of one
 * set: group `target · sets + set`, as `changed-genes.js` tells them apart.
 *
 * Inputs: `latent` (f32, rows of `width`, the first `d` columns searched),
 * `role` and `setOf` (`screen-cells.js`; `setOf` none where `sets` is 1).
 * Params: `d`, `width`, `k`, `sets`, `apart` (false unless said),
 * `references` (the reference cells of each set) and `taken` (one a group:
 * how many cells it holds where it is compared, 0 where it is not).
 *
 * Outputs: `order` (i32, by row its cell of the scope) and `nearest` (i32, a
 * row a row, `k` entries: rows of reference cells, −1 past the last where
 * the set holds fewer). Summary: `pairs`, the cells compared.
 *
 * @module numerics/programs/nearest-references
 */

import { ContractError } from '../../utils/errors.js';
import { formatCountOf } from '../../utils/format-units.js';
import { AGAIN, defineProgram } from '../program.js';
import { EXACT_BLOCK, EXACT_CALL_DISTANCES, exampleLatent, nonePointer, rowUnitOf } from './neighbor-exact.js';

/** @returns {never} */
function refuse(code, words) {
  throw new ContractError(code, `Program 'nearest-references': ${words}`);
}

/** What a pair of rows costs beside its coordinates, in coordinates: its place in the kernel's loops, and the rows near enough to be kept. */
const PAIR_COST = 16;

/** What a search unit keeps between its steps: the set it is at, the reference cells of it compared, the first row of that set, and how many of the unit's rows are of it. */
const CURSOR = Object.freeze({ set: 0, compared: 1, first: 2, rows: 3 });

const sumOf = counts => counts.reduce((sum, count) => sum + count, 0);

export const NEAREST_REFERENCES = defineProgram({
  id: 'nearest-references',
  wasm: true,

  shape(params, lengths) {
    const { d, width, k, sets, references, taken } = params;
    for (const [name, value] of /** @type {const} */ ([['d', d], ['width', width], ['k', k], ['sets', sets]])) {
      if (!Number.isSafeInteger(value) || value < 1) refuse('nearest-references-count', `${name} is ${String(value)}, not a whole number of 1 or more.`);
    }
    if (d > width) refuse('nearest-references-columns', `d is ${d}: a row of the latent has ${formatCountOf(width, 'column')}.`);
    for (const [name, counts] of /** @type {const} */ ([['references', references], ['taken', taken]])) {
      if (!Array.isArray(counts) || !counts.every(count => Number.isSafeInteger(count) && count >= 0)) refuse('nearest-references-sizes', `${name} is a list of whole numbers of 0 or more.`);
    }
    if (references.length !== sets) refuse('nearest-references-sets', `references gives ${formatCountOf(references.length, 'set')} their cells, and there are ${sets}.`);
    const n = lengths.role;
    if (lengths.latent !== n * width) refuse('nearest-references-latent-length', `the latent holds ${formatCountOf(lengths.latent, 'value')}, not the ${formatCountOf(n, 'row')} of ${width} its roles are of.`);
    if (lengths.setOf !== (sets > 1 ? n : 0)) refuse('nearest-references-set-length', `setOf holds ${formatCountOf(lengths.setOf, 'value')}: ${sets > 1 ? `one a cell (${n})` : 'none, of one set'}.`);
    const held = sumOf(references);
    const rows = held + sumOf(taken);
    if (rows > n) refuse('nearest-references-rows', `the reference and the groups hold ${formatCountOf(rows, 'cell')}, more than the ${n} there are.`);
    const rowUnit = rowUnitOf(rows);
    return { n, d, width, k, sets, held, rows, groups: taken.length, rowUnit, rowUnits: Math.ceil(rows / rowUnit) };
  },

  buffers: S => ({
    latent: { type: 'f32', length: S.n * S.width, role: 'input', row: S.width },
    role: { type: 'i32', length: S.n, role: 'input' },
    setOf: { type: 'i32', length: S.sets > 1 ? S.n : 0, role: 'input' },
    // By row its cell.
    cellOf: { type: 'i32', length: S.rows, role: 'state' },
    order: { type: 'i32', length: S.rows, role: 'output', over: 'cellOf' },
    nearest: { type: 'i32', length: S.rows * S.k, role: 'output', row: S.k },
    // The searched columns of the rows, in their order.
    place: { type: 'f32', length: S.rows * S.d, role: 'state' },
    // Where each set's reference cells and each group's cells go next, as the cells are met.
    next: { type: 'i32', length: S.sets + S.groups, role: 'scratch' },
    head: { type: 'f32', length: EXACT_BLOCK, role: 'scratch' },
    asked: { type: 'i32', length: S.rowUnit, role: 'scratch' },
    count: { type: 'i32', length: S.rowUnit, role: 'scratch' },
    found: { type: 'i32', length: S.rowUnit * S.k, role: 'scratch' },
    foundDistance: { type: 'f32', length: S.rowUnit * S.k, role: 'scratch' },
    cursor: { type: 'i32', length: Object.keys(CURSOR).length, role: 'scratch' },
  }),

  phases: {
    // Which cell each row is.
    lay: {
      units: () => 1,
      scratch: ['next'],
      sends: (S, b) => b.cellOf,
      writes: (S, a, u, P, into) => into.write('cellOf', 0, S.rows),
      run(c) {
        const { S, params, v } = c;
        const { role, setOf, cellOf, next } = v;
        const { references, taken, apart = false } = params;
        let start = 0;
        for (let set = 0; set < S.sets; set++) {
          next[set] = start;
          start += references[set];
        }
        for (let group = 0; group < S.groups; group++) {
          next[S.sets + group] = start;
          start += taken[group];
        }
        for (let cell = 0; cell < S.n; cell++) {
          if (role[cell] < 0) continue;
          const set = S.sets > 1 ? setOf[cell] : 0;
          if (role[cell] === 0) cellOf[next[set]++] = cell;
          else {
            const group = apart ? (role[cell] - 1) * S.sets + set : role[cell] - 1;
            if (taken[group] > 0) cellOf[next[S.sets + group]++] = cell;
          }
        }
        // Each stretch ends where the next begins, or its size was not what the cells say.
        let end = 0;
        for (let at = 0; at < S.sets + S.groups; at++) {
          end += at < S.sets ? references[at] : taken[at - S.sets];
          if (next[at] !== end) refuse('nearest-references-size', 'the reference or a group holds other cells than its size says.');
        }
      },
    },

    copy: {
      units: S => S.rowUnits,
      scratch: [],
      sends: (S, b) => b.place,
      writes: (S, a, u, P, into) => into.write('place', u * S.rowUnit * S.d, Math.min(S.rows, (u + 1) * S.rowUnit) * S.d),
      run(c, u) {
        const { S, v } = c;
        const { latent, cellOf, place } = v;
        const end = Math.min(S.rows, (u + 1) * S.rowUnit);
        for (let row = u * S.rowUnit; row < end; row++) {
          const from = cellOf[row] * S.width;
          for (let t = 0; t < S.d; t++) place[row * S.d + t] = latent[from + t];
        }
      },
    },

    // The rows of a unit, those of one set together, against the reference cells of that set, a stretch of them a kernel call.
    search: {
      units: S => S.rowUnits,
      scratch: ['asked', 'count', 'cursor', 'found', 'foundDistance', 'head'],
      sends: (S, b) => b.nearest,
      weight: (S, a, u) => Math.min(S.rows, (u + 1) * S.rowUnit) - u * S.rowUnit,
      writes: (S, a, u, P, into) => into.write('nearest', u * S.rowUnit * S.k, Math.min(S.rows, (u + 1) * S.rowUnit) * S.k),
      partial: 1,
      run(c, u) {
        const { S, params, v } = c;
        const { setOf, cellOf, nearest, asked, count, found, cursor } = v;
        const { d, k } = S;
        const from = u * S.rowUnit;
        const end = Math.min(S.rows, from + S.rowUnit);
        if (c.step === 0) {
          cursor[CURSOR.set] = -1;
          cursor[CURSOR.first] = 0;
          cursor[CURSOR.rows] = 0;
          nearest.fill(-1, from * k, end * k);
        }
        // The next set that holds rows of the unit, once those of the one before were compared.
        while (cursor[CURSOR.rows] === 0) {
          if (cursor[CURSOR.set] >= 0) cursor[CURSOR.first] += params.references[cursor[CURSOR.set]];
          if (++cursor[CURSOR.set] === S.sets) return undefined;
          for (let row = from; row < end; row++) {
            if (S.sets > 1 && setOf[cellOf[row]] !== cursor[CURSOR.set]) continue;
            count[cursor[CURSOR.rows]] = 0;
            asked[cursor[CURSOR.rows]++] = row;
          }
          cursor[CURSOR.compared] = 0;
        }
        const rows = cursor[CURSOR.rows];
        const first = cursor[CURSOR.first];
        const last = first + params.references[cursor[CURSOR.set]];
        const j0 = first + cursor[CURSOR.compared];
        const j1 = Math.min(last, j0 + Math.max(1, Math.ceil(EXACT_CALL_DISTANCES / rows / EXACT_BLOCK)) * EXACT_BLOCK);
        const none = nonePointer(c.at.place);
        c.x.exact_rows(
          c.at.place, d, k, none, none, c.at.asked, 0, rows, j0, j1,
          none, c.at.found, c.at.foundDistance, 0, c.at.count, c.at.head
        );
        c.part[0] += (j1 - j0) * rows;
        cursor[CURSOR.compared] = j1 - first;
        if (j1 < last) return AGAIN;
        for (let t = 0; t < rows; t++) {
          const row = asked[t];
          let out = row * k;
          // The kernel passes a row's own place over: a reference cell is its own nearest.
          const own = row < S.held ? 1 : 0;
          if (own === 1) nearest[out++] = row;
          for (let e = 0; e < count[t] && e < k - own; e++) nearest[out++] = found[t * k + e];
        }
        cursor[CURSOR.rows] = 0;
        return AGAIN;
      },
    },
  },

  *plan() {
    yield ['lay'];
    yield ['copy'];
    const [pairs] = yield ['search'];
    return { summary: { pairs } };
  },

  // Coordinates compared, and what a pair costs beside its own (`PAIR_COST`). How many cells of each set there are is known once they are laid out: before, at the most every
  // row is compared with the reference cells of the largest set, and about as many as an even share of them each.
  work(S, params, done) {
    const pairs = most => (done === undefined ? S.rows * most : done.pairs) * (S.d + PAIR_COST);
    const search = S.sets === 1 || done !== undefined
      ? { count: pairs(S.held) }
      : { count: pairs(params.references.reduce((most, held) => Math.max(most, held), 0)), atMost: /** @type {const} */ (true), expected: pairs(Math.ceil(S.held / S.sets)) };
    return [{ phase: 'lay', count: S.n, calls: 1 }, { phase: 'copy', count: S.rows * S.d, calls: 1 }, { phase: 'search', calls: 1, ...search }];
  },

  // One worker's nanoseconds for one count, for a price before this machine has run the program (developer doc 40, the
  // perturbed cells).
  rates: { shared: { lay: 90, copy: 12, search: 0.12 }, handed: { lay: 400, copy: 25, search: 0.12 } },

  examples: [
    {
      name: 'three sets, one of fewer reference cells than asked for, targets split by set, one not compared, copies of a reference cell',
      params: { d: 5, width: 6, k: 4, sets: 3, apart: true, references: [40, 2, 60], taken: [30, 0, 25, 70, 10, 0] },
      inputs: rng => exampleRows(rng, { references: [40, 2, 60], groups: [30, 9, 25, 70, 10, 0], sets: 3, width: 6 }),
    },
    {
      name: 'one set, a target not compared',
      params: { d: 13, width: 13, k: 6, sets: 1, references: [500], taken: [230, 0, 90] },
      inputs: rng => exampleRows(rng, { references: [500], groups: [230, 40, 90], sets: 1, width: 13 }),
    },
    {
      name: 'reference cells alone',
      params: { d: 2, width: 2, k: 3, sets: 1, references: [2], taken: [0] },
      inputs: rng => exampleRows(rng, { references: [2], groups: [5], sets: 1, width: 2 }),
    },
  ],
});

/**
 * An example's cells: so many of the reference in each set and of each group
 * (a target's in each set where there are several), dealt over the scope
 * with some of no role, a fifth of the others' places a copy of a reference
 * cell's.
 */
function exampleRows(rng, { references, groups, sets, width }) {
  const cells = [
    ...references.flatMap((count, set) => Array.from({ length: count }, () => [0, set])),
    ...groups.flatMap((count, group) => Array.from({ length: count }, () => [1 + Math.floor(group / sets), group % sets])),
    ...Array.from({ length: 20 }, () => [-1, -1]),
  ];
  for (let at = cells.length - 1; at > 0; at--) {
    const other = rng.below(at + 1);
    [cells[at], cells[other]] = [cells[other], cells[at]];
  }
  const latent = exampleLatent(rng, cells.length, width);
  const held = cells.flatMap(([role], cell) => (role === 0 ? [cell] : []));
  for (let cell = 0; cell < cells.length; cell += 5) {
    const from = held[rng.below(held.length)] * width;
    latent.copyWithin(cell * width, from, from + width);
  }
  return { latent, role: Int32Array.from(cells, ([role]) => role), setOf: sets > 1 ? Int32Array.from(cells, ([, set]) => set) : new Int32Array(0) };
}
