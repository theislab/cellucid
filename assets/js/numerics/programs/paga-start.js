/**
 * @fileoverview A start of a layout from a graph of groups (PAGA): each
 * cell near its group's place, as scanpy's `get_init_pos_from_paga` places
 * it (BSD, read), so a UMAP keeps the groups where the abstraction puts
 * them (Wolf et al. 2019).
 *
 * - **The groups' places** are the record's own (`pos`) where it has them
 *   in the layout's dimensions. Otherwise (a record `sc.pl.paga` never laid
 *   out, or a layout in 3 dimensions of a record laid out in 2) they are
 *   laid out here as `paga.js` lays a record out: `force-layout.js` over the
 *   pairs whose connectivity reaches `threshold`, each pulled by it, from
 *   the seed, in the layout's dimensions. The record itself is never
 *   changed.
 * - **A group's nearest group** is the one it is joined to most strongly;
 *   of equal connectivities, the smaller group.
 * - **A cell** of group `i` whose nearest group is `j` lies at
 *   `pos_i − ½·Δ + U·Δ` along each axis, `Δ = pos_i − pos_j` and `U` a draw
 *   of `[0, 1)` keyed by the seed, the cell (its row of the scope) and the
 *   axis: a box half the way to its nearest group on either side. A cell of
 *   a group joined to none lies at the group's place; a cell of no group
 *   at the mean of the places (scanpy gives such a cell no group's place).
 *
 * The layout is one unit on the first worker, in steps between spans of
 * its iterations so a stop reaches it; the cells are placed by row units,
 * each from its own row, the group's numbers and its draws. The same bits
 * on any gang and either transport.
 *
 * Inputs: `codes` (i32, n: each cell's group, −1 for none), the record's
 * connectivities as `paga-record.js` answers them (`edgeA`, `edgeB` u32,
 * `edgeW` f32: the upper triangle, `a < b`, `w > 0`), `pos` (f64, `groups`
 * rows of `dim`, or none: laid out here). Output: `placed` (f32, n rows of
 * `dim`). Summary: `groups`, `grouped`, `ungrouped` (cells), `laidOut`
 * (1 where the places were laid out here).
 *
 * @module numerics/programs/paga-start
 */

import { formatCountOf } from '../../utils/format-units.js';
import { forceLayoutIterate, forceLayoutStart } from '../force-layout.js';
import { AGAIN, defineProgram } from '../program.js';
import { draw, key3, unit } from '../rng.js';
import { rowUnitOf, unitRowEnd, unitRowFirst } from './neighbor-exact.js';

/** Node pairs a step of the layout walks at most between two checkpoints (as `paga.js`'s). */
const LAYOUT_STEP_PAIRS = 1 << 20;

/** @returns {never} */
function refuse(words) {
  throw new RangeError(`Program 'paga-start': ${words}`);
}

const PLACE_WRITES = ['place', 'nearest', 'centre', 'layoutA', 'layoutB', 'layoutW'];

export const PAGA_START = defineProgram({
  id: 'paga-start',
  wasm: false,

  shape(params, lengths) {
    const { dim, groups, iterations, threshold, seed } = params;
    if (dim !== 2 && dim !== 3) refuse(`a start has 2 or 3 dimensions, not ${String(dim)}.`);
    if (!Number.isSafeInteger(groups) || groups < 0) refuse(`groups is how many groups the record has, a whole number of 0 or more, not ${String(groups)}.`);
    if (!Number.isSafeInteger(iterations) || iterations < 1) refuse(`iterations is a whole number of 1 or more, not ${String(iterations)}.`);
    if (typeof threshold !== 'number' || !(threshold > 0 && threshold <= 1)) refuse(`threshold is a connectivity above 0 and at most 1, not ${String(threshold)}.`);
    if (!Number.isSafeInteger(seed) || seed < 0) refuse(`seed is a whole number of 0 or more, not ${String(seed)}.`);
    const n = lengths.codes;
    if (!Number.isSafeInteger(n) || n < 0) refuse(`codes holds ${formatCountOf(n ?? 0, 'value')}: one a cell.`);
    const edges = lengths.edgeA;
    if (!Number.isSafeInteger(edges) || lengths.edgeB !== edges || lengths.edgeW !== edges) {
      refuse(`the edges are three lists of one length, not ${String(lengths.edgeA)}, ${String(lengths.edgeB)} and ${String(lengths.edgeW)}.`);
    }
    if (edges > (groups * (groups - 1)) / 2) refuse(`${formatCountOf(edges, 'edge')} are more than the pairs of ${formatCountOf(groups, 'group')}.`);
    if (lengths.pos !== 0 && lengths.pos !== groups * dim) refuse(`pos holds ${formatCountOf(lengths.pos, 'value')}: ${dim} for each of ${formatCountOf(groups, 'group')}, or none.`);
    const rowUnit = rowUnitOf(n);
    return {
      n, dim, groups, edges, iterations, given: lengths.pos === 0 ? 0 : 1,
      rowUnit, rowUnits: Math.ceil(n / rowUnit),
      // Iterations a step of the layout runs: about LAYOUT_STEP_PAIRS pairs of groups, one at least.
      span: Math.max(1, Math.floor(LAYOUT_STEP_PAIRS / Math.max(1, groups * groups))),
    };
  },

  buffers: S => ({
    codes: { type: 'i32', length: S.n, role: 'input' },
    edgeA: { type: 'u32', length: S.edges, role: 'input' },
    edgeB: { type: 'u32', length: S.edges, role: 'input' },
    edgeW: { type: 'f32', length: S.edges, role: 'input' },
    pos: { type: 'f64', length: S.given * S.groups * S.dim, role: 'input', row: S.dim },
    // The groups' places, each one's nearest group (−1: none), the places' mean.
    place: { type: 'f64', length: S.groups * S.dim, role: 'state', row: S.dim },
    nearest: { type: 'i32', length: S.groups, role: 'state' },
    centre: { type: 'f64', length: S.dim, role: 'state' },
    // The layout's edges, kept between its steps: the pairs at or above the threshold.
    layoutA: { type: 'i32', length: (1 - S.given) * S.edges, role: 'state' },
    layoutB: { type: 'i32', length: (1 - S.given) * S.edges, role: 'state' },
    layoutW: { type: 'f64', length: (1 - S.given) * S.edges, role: 'state' },
    strongest: { type: 'f64', length: S.groups, role: 'scratch' },
    displacement: { type: 'f64', length: (1 - S.given) * S.groups * S.dim, role: 'scratch' },
    placed: { type: 'f32', length: S.n * S.dim, role: 'output', row: S.dim },
  }),

  phases: {
    // One unit: each group's nearest group, the groups' places (the record's, or laid out a span of iterations a
    // step), and their mean.
    groups: {
      units: () => 1,
      scratch: ['strongest', 'displacement'],
      sends: (S, b) => PLACE_WRITES.reduce((sum, name) => sum + b[name], 0),
      writes: (S, a, u, P, into) => {
        into.write('place', 0, S.groups * S.dim);
        into.write('nearest', 0, S.groups);
        into.write('centre', 0, S.dim);
        if (S.given === 0) {
          into.write('layoutA', 0, S.edges);
          into.write('layoutB', 0, S.edges);
          into.write('layoutW', 0, S.edges);
        }
      },
      partial: 1,
      run(c) {
        const { groups: K, dim, edges, iterations, span, given } = c.S;
        const { edgeA, edgeB, edgeW, pos, place, nearest, centre, layoutA, layoutB, layoutW, strongest, displacement } = c.v;
        if (c.step === 0) {
          nearest.fill(-1);
          strongest.fill(0);
          for (let e = 0; e < edges; e++) {
            const a = edgeA[e];
            const b = edgeB[e];
            const w = edgeW[e];
            if (w > strongest[a] || (w === strongest[a] && b < nearest[a])) {
              strongest[a] = w;
              nearest[a] = b;
            }
            if (w > strongest[b] || (w === strongest[b] && a < nearest[b])) {
              strongest[b] = w;
              nearest[b] = a;
            }
          }
          if (given === 1) {
            for (let at = 0; at < K * dim; at++) place[at] = pos[at];
          } else {
            // The pairs `paga.js` lays a record out over, in the record's order.
            let count = 0;
            for (let e = 0; e < edges; e++) {
              if (edgeW[e] < c.params.threshold) continue;
              layoutA[count] = edgeA[e];
              layoutB[count] = edgeB[e];
              layoutW[count++] = edgeW[e];
            }
            // Kept through the unit's steps (`c.part` is the unit's until it ends).
            c.part[0] = count;
            forceLayoutStart(place, K, dim, c.params.seed);
          }
        }
        if (given === 0) {
          const from = c.step * span;
          const to = Math.min(iterations, from + span);
          forceLayoutIterate(place, displacement, K, dim, layoutA, layoutB, layoutW, c.part[0], from, to, iterations);
          if (to < iterations) return AGAIN;
        }
        for (let axis = 0; axis < dim; axis++) {
          let sum = 0;
          for (let group = 0; group < K; group++) sum += place[group * dim + axis];
          centre[axis] = K === 0 ? 0 : sum / K;
        }
        c.part[0] = 1 - given;
        return undefined;
      },
    },

    // A range of cells placed by their groups; answers the cells of a group.
    place: {
      units: S => S.rowUnits,
      scratch: [],
      sends: (S, b) => b.placed,
      writes: (S, a, u, P, into) => into.write('placed', unitRowFirst(S, u) * S.dim, unitRowEnd(S, u) * S.dim),
      partial: 1,
      run(c, u) {
        const { dim, groups: K } = c.S;
        const { codes, place, nearest, centre, placed } = c.v;
        const { seed } = c.params;
        let grouped = 0;
        for (let cell = unitRowFirst(c.S, u), to = unitRowEnd(c.S, u); cell < to; cell++) {
          const group = codes[cell];
          const at = cell * dim;
          if (group < 0 || group >= K) {
            for (let axis = 0; axis < dim; axis++) placed[at + axis] = centre[axis];
            continue;
          }
          grouped++;
          const own = group * dim;
          const other = nearest[group];
          for (let axis = 0; axis < dim; axis++) {
            if (other < 0) {
              placed[at + axis] = place[own + axis];
              continue;
            }
            const delta = place[own + axis] - place[other * dim + axis];
            placed[at + axis] = place[own + axis] - 0.5 * delta + unit(draw(key3(seed, cell, axis), 0)) * delta;
          }
        }
        c.part[0] = grouped;
      },
    },
  },

  *plan(S) {
    const laidOut = (yield ['groups'])[0];
    const grouped = (yield ['place'])[0];
    return { summary: { groups: S.groups, grouped, ungrouped: S.n - grouped, laidOut } };
  },

  // In the edges read and the node pairs of the layout's iterations, and the values placed.
  work: S => [
    { phase: 'groups', count: S.edges + S.groups * S.dim + (1 - S.given) * S.iterations * ((S.groups * (S.groups - 1)) / 2 + S.edges) },
    { phase: 'place', count: S.n * S.dim },
  ],

  // One worker's nanoseconds for one count of each phase's work, for a price before this machine has run the program:
  // the layout's as `paga.js` measured its own, and the placing as Suo's start measured it in Chromium (developer doc
  // 40). The first run's own rates take their place.
  rates: {
    shared: { groups: 5, place: 20 },
    handed: { groups: 5, place: 24 },
  },

  examples: [
    {
      name: 'six groups in two dimensions from the record\'s places, cells of no group, a group joined to none',
      params: { dim: 2, groups: 6, iterations: 40, threshold: 0.01, seed: 0 },
      inputs: rng => examplePaga(rng, { n: 500, groups: 6, dim: 2, given: true, alone: 5 }),
    },
    {
      name: 'the places laid out here in three dimensions, connectivities under the threshold, another seed',
      params: { dim: 3, groups: 9, iterations: 60, threshold: 0.2, seed: 4 },
      inputs: rng => examplePaga(rng, { n: 400, groups: 9, dim: 3, given: false, alone: 0 }),
    },
    {
      name: 'a record never laid out, in two dimensions, equal connectivities',
      params: { dim: 2, groups: 4, iterations: 30, threshold: 0.01, seed: 1 },
      inputs: rng => {
        const inputs = examplePaga(rng, { n: 120, groups: 4, dim: 2, given: false, alone: 2 });
        inputs.edgeW.fill(0.5);
        return inputs;
      },
    },
    {
      name: 'many groups, a layout of several steps',
      params: { dim: 2, groups: 1100, iterations: 3, threshold: 0.01, seed: 0 },
      inputs: rng => examplePaga(rng, { n: 2400, groups: 1100, dim: 2, given: false, alone: 0 }),
    },
    {
      name: 'no group',
      params: { dim: 2, groups: 0, iterations: 5, threshold: 0.01, seed: 0 },
      inputs: () => ({ codes: Int32Array.of(-1, -1), edgeA: new Uint32Array(0), edgeB: new Uint32Array(0), edgeW: new Float32Array(0), pos: new Float64Array(0) }),
    },
    {
      name: 'no cell',
      params: { dim: 3, groups: 2, iterations: 5, threshold: 0.01, seed: 0 },
      inputs: () => ({ codes: new Int32Array(0), edgeA: Uint32Array.of(0), edgeB: Uint32Array.of(1), edgeW: Float32Array.of(0.3), pos: new Float64Array(0) }),
    },
  ],
});

/**
 * The inputs of an example: `n` cells in `groups` groups (`alone` of them in
 * none), the upper triangle of a connectivity matrix in which most groups
 * are joined to a few others and the last group to none, and the places
 * drawn where they are `given`.
 */
function examplePaga(rng, { n, groups, dim, given, alone }) {
  const codes = Int32Array.from({ length: n }, (_, cell) => (cell < alone ? -1 : rng.below(groups)));
  const pairs = new Map();
  for (let a = 0; a + 1 < groups - 1; a++) {
    const joined = 1 + rng.below(3);
    for (let t = 0; t < joined; t++) {
      const b = a + 1 + rng.below(Math.max(1, groups - 2 - a));
      if (b < groups - 1) pairs.set(a * groups + b, Math.fround(0.005 + rng.unit()));
    }
  }
  const keys = [...pairs.keys()].sort((x, y) => x - y);
  return {
    codes,
    edgeA: Uint32Array.from(keys, key => Math.floor(key / groups)),
    edgeB: Uint32Array.from(keys, key => key % groups),
    edgeW: Float32Array.from(keys, key => pairs.get(key)),
    pos: given ? Float64Array.from({ length: groups * dim }, () => rng.unit() * 4 - 2) : new Float64Array(0),
  };
}
