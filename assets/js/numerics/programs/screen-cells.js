/**
 * @fileoverview Which cells of a perturbation screen a run compares, and as
 * what: the control's, or a perturbation's, each of one set (a replicate).
 * What the later programs of the run read of a cell is what this one says.
 *
 * A cell is of neither where its category is of neither, where it is of no
 * set, where a coordinate it is searched by is not finite, or where its set
 * holds fewer than `least` cells of the control, which leaves nothing to
 * compare it with.
 *
 * Inputs: `latent` (f32, rows of `width`, of which the first `d` columns are
 * read), `codes` (i32, each cell's category, below 0 none) and `splits` (i32,
 * each cell's category of the field the sets are of, below 0 none; no
 * element where `setOf` is null: every cell is of the one set). Params: `d`,
 * `width`, `groupOf` (one a category: 0 the control, which several may be,
 * `1 + target` a perturbation, below 0 neither), `sets`, `setOf` (one a
 * category of the sets' field: its set, below 0 one that is not compared) and
 * `least`.
 *
 * Outputs: `role` (i32, one a cell: 0 the control, `1 + target`, −1 neither),
 * `set` (i32, its set, −1 where it has no role; no element where `sets` is
 * 1) and `facts` (f64): of each set how many cells with a place are of the
 * control and of the perturbations (`SCREEN_FACTS`), compared or not, then
 * how many cells there are. Summary, each a count of cells with a category
 * that are left out: `nonFinite` for a coordinate, `withoutSet` of no set,
 * `alone` of a set with too few of the control's.
 *
 * @module numerics/programs/screen-cells
 */

import { ContractError } from '../../utils/errors.js';
import { formatCountOf } from '../../utils/format-units.js';
import { defineProgram } from '../program.js';
import { exampleLatent, rowUnitOf, unitRowEnd, unitRowFirst } from './neighbor-exact.js';

/** @returns {never} */
function refuse(code, words) {
  throw new ContractError(code, `Program 'screen-cells': ${words}`);
}

/** What a row of `facts` holds of a set, in its order. */
export const SCREEN_FACTS = Object.freeze(['control', 'perturbed']);

/** What the units of `place` hand back, in its order. */
const NON_FINITE = 0;
const WITHOUT_SET = 1;
const ALONE = 2;

export const SCREEN_CELLS = defineProgram({
  id: 'screen-cells',
  wasm: false,

  shape(params, lengths) {
    const { d, width, groupOf, sets, setOf, least } = params;
    for (const [name, value] of /** @type {const} */ ([['d', d], ['width', width], ['sets', sets], ['least', least]])) {
      if (!Number.isSafeInteger(value) || value < 1) refuse('screen-cells-count', `${name} is ${String(value)}, not a whole number of 1 or more.`);
    }
    if (d > width) refuse('screen-cells-columns', `d is ${d}: a row of the latent has ${formatCountOf(width, 'column')}.`);
    if (!Array.isArray(groupOf) || !groupOf.every(group => Number.isSafeInteger(group))) refuse('screen-cells-group-of', 'groupOf gives each category 0 (the control), a perturbation from 1, or none below 0.');
    if (setOf === null ? sets !== 1 : !Array.isArray(setOf) || !setOf.every(set => Number.isSafeInteger(set) && set < sets)) refuse('screen-cells-set-of', `setOf gives each category of the sets' field one of ${formatCountOf(sets, 'set')}, or none below 0; null says that there is one set.`);
    const n = lengths.codes;
    if (lengths.latent !== n * width) refuse('screen-cells-latent-length', `the latent holds ${formatCountOf(lengths.latent, 'value')}, not the ${formatCountOf(n, 'row')} of ${width} its codes are of.`);
    if (lengths.splits !== (setOf === null ? 0 : n)) refuse('screen-cells-splits-length', `splits holds ${formatCountOf(lengths.splits, 'value')}: ${setOf === null ? 'none, of one set' : `one a cell (${n})`}.`);
    const rowUnit = rowUnitOf(n);
    return { n, d, width, sets, split: setOf === null ? 0 : 1, least, rowUnit, rowUnits: Math.ceil(n / rowUnit) };
  },

  buffers: S => ({
    latent: { type: 'f32', length: S.n * S.width, role: 'input', row: S.width },
    codes: { type: 'i32', length: S.n, role: 'input' },
    splits: { type: 'i32', length: S.split * S.n, role: 'input' },
    roles: { type: 'i32', length: S.n, role: 'state' },
    sets: { type: 'i32', length: S.sets > 1 ? S.n : 0, role: 'state' },
    role: { type: 'i32', length: S.n, role: 'output', over: 'roles' },
    set: { type: 'i32', length: S.sets > 1 ? S.n : 0, role: 'output', over: 'sets' },
    counts: { type: 'f64', length: S.sets * SCREEN_FACTS.length + 1, role: 'state' },
    facts: { type: 'f64', length: S.sets * SCREEN_FACTS.length + 1, role: 'output', over: 'counts' },
  }),

  phases: {
    // Each cell's role and set, as its categories and its place say.
    place: {
      units: S => S.rowUnits,
      scratch: [],
      partial: 3,
      sends: (S, b) => b.roles + b.sets,
      writes: (S, a, u, P, into) => {
        into.write('roles', unitRowFirst(S, u), unitRowEnd(S, u));
        if (S.sets > 1) into.write('sets', unitRowFirst(S, u), unitRowEnd(S, u));
      },
      run(c, u) {
        const { S, params, v } = c;
        const { latent, codes, splits, roles, sets } = v;
        const end = unitRowEnd(S, u);
        for (let cell = unitRowFirst(S, u); cell < end; cell++) {
          let own = codes[cell] < 0 ? -1 : params.groupOf[codes[cell]];
          const set = S.split === 0 ? 0 : splits[cell] < 0 ? -1 : params.setOf[splits[cell]];
          if (own >= 0 && set < 0) {
            c.part[splits[cell] < 0 ? WITHOUT_SET : ALONE]++;
            own = -1;
          }
          if (own >= 0) {
            let finite = 0;
            for (let at = cell * S.width; at < cell * S.width + S.d; at++) finite += latent[at] - latent[at];
            if (finite !== 0) {
              c.part[NON_FINITE]++;
              own = -1;
            }
          }
          roles[cell] = own < 0 ? -1 : own;
          if (S.sets > 1) sets[cell] = own < 0 ? -1 : set;
        }
      },
    },

    // The cells of each set, and no role for those of a set with too few of the control's.
    count: {
      units: () => 1,
      scratch: [],
      partial: 1,
      sends: (S, b) => b.roles + b.sets + b.counts,
      writes: (S, a, u, P, into) => {
        into.write('roles', 0, S.n);
        if (S.sets > 1) into.write('sets', 0, S.n);
        into.write('counts', 0, S.sets * SCREEN_FACTS.length + 1);
      },
      run(c) {
        const { S, v } = c;
        const { roles, sets, counts } = v;
        counts[S.sets * SCREEN_FACTS.length] = S.n;
        for (let cell = 0; cell < S.n; cell++) {
          if (roles[cell] >= 0) counts[(S.sets > 1 ? sets[cell] : 0) * SCREEN_FACTS.length + Math.min(1, roles[cell])]++;
        }
        for (let cell = 0; cell < S.n; cell++) {
          if (roles[cell] < 0 || counts[(S.sets > 1 ? sets[cell] : 0) * SCREEN_FACTS.length] >= S.least) continue;
          roles[cell] = -1;
          if (S.sets > 1) sets[cell] = -1;
          c.part[0]++;
        }
      },
    },
  },

  *plan() {
    const [nonFinite, withoutSet, apart] = yield ['place'];
    const [few] = yield ['count'];
    return { summary: { nonFinite, withoutSet, alone: apart + few } };
  },

  work: S => [{ phase: 'place', count: S.n * S.d, calls: 1 }, { phase: 'count', count: 2 * S.n, calls: 1 }],

  // One worker's nanoseconds for one count, for a price before this machine has run the program (developer doc 40, the
  // perturbed cells).
  rates: { shared: { place: 3, count: 100 }, handed: { place: 20, count: 100 } },

  examples: [
    {
      name: 'two categories one control, one of neither, cells of none, four categories of sets: one compared with none, one with no control cell; places that are not finite',
      params: { d: 3, width: 4, groupOf: [0, 1, 2, 0, -1], sets: 3, setOf: [0, 2, 1, -1], least: 2 },
      inputs: rng => {
        const latent = exampleLatent(rng, 700, 4);
        latent[9 * 4 + 2] = NaN;
        latent[10 * 4 + 3] = NaN;
        const codes = Int32Array.from({ length: 700 }, () => rng.below(6) - 1);
        // The second set, of the third category, holds no cell of the control.
        const splits = Int32Array.from(codes, code => (code === 0 || code === 3 ? rng.below(2) : rng.below(5) - 1));
        return { latent, codes, splits };
      },
    },
    {
      name: 'one set',
      params: { d: 2, width: 2, groupOf: [1, 0], sets: 1, setOf: null, least: 1 },
      inputs: rng => ({ latent: exampleLatent(rng, 300, 2), codes: Int32Array.from({ length: 300 }, () => rng.below(2)), splits: new Int32Array(0) }),
    },
    {
      name: 'no cell',
      params: { d: 2, width: 2, groupOf: [0, 1], sets: 1, setOf: null, least: 1 },
      inputs: () => ({ latent: new Float32Array(0), codes: new Int32Array(0), splits: new Int32Array(0) }),
    },
  ],
});
