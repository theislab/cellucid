/**
 * @fileoverview Each cell's cell-cycle phase from its S and G2/M scores, by
 * scanpy's rule (`tl.score_genes_cell_cycle`): S, unless its G2/M score is
 * the larger (G2M), and G1 where both are below 0. A cell missing either
 * score has no phase.
 *
 * Inputs: `s`, `g2m` (f32, n: the two scores at the scope's rows). Output:
 * `phase` (i32, n: the code of the cell's phase among `PHASES`, the
 * categories anndata gives scanpy's column of text, sorted; −1 for none).
 * Summary: `g1`, `g2m`, `s` (the cells of each phase), `none`.
 *
 * Every comparison is of two float32 values, so a phase is the same in
 * every engine and on any number of workers.
 *
 * @module numerics/programs/cell-phase
 */

import { formatCountOf } from '../../utils/format-units.js';
import { grainEnd, grainFirst, grainsOf } from '../pass/grain.js';
import { defineProgram } from '../program.js';

/** The phases, in the order of their codes: scanpy's column of text, written as anndata sorts its categories. */
export const PHASES = Object.freeze(['G1', 'G2M', 'S']);
const G1 = 0;
const G2M = 1;
const S_PHASE = 2;

export const CELL_PHASE = defineProgram({
  id: 'cell-phase',
  wasm: false,

  shape(params, lengths) {
    if (lengths.g2m !== lengths.s) throw new TypeError(`Program 'cell-phase': g2m holds ${formatCountOf(lengths.g2m, 'score')}, and s ${lengths.s}: one of each a cell.`);
    return { n: lengths.s, grains: grainsOf(lengths.s) };
  },

  buffers: S => ({
    s: { type: 'f32', length: S.n, role: 'input' },
    g2m: { type: 'f32', length: S.n, role: 'input' },
    phase: { type: 'i32', length: S.n, role: 'output' },
  }),

  phases: {
    // Unit u places the cells of grain u; it answers how many it placed in each phase and how many in none.
    place: {
      units: S => S.grains,
      scratch: [],
      sends: (S, b) => b.phase,
      writes: (S, a, u, P, into) => into.write('phase', grainFirst(S, u), grainEnd(S, u)),
      partial: 4,
      run(c, u) {
        const { s, g2m, phase } = c.v;
        const end = grainEnd(c.S, u);
        for (let row = grainFirst(c.S, u); row < end; row++) {
          const sScore = s[row];
          const g2mScore = g2m[row];
          let code;
          if (sScore !== sScore || g2mScore !== g2mScore) code = -1;
          else if (sScore < 0 && g2mScore < 0) code = G1;
          else code = g2mScore > sScore ? G2M : S_PHASE;
          phase[row] = code;
          c.part[code < 0 ? 3 : code]++;
        }
      },
    },
  },

  *plan(S) {
    if (S.n === 0) return { summary: { g1: 0, g2m: 0, s: 0, none: 0 } };
    const [g1, g2m, s, none] = yield ['place'];
    return { summary: { g1, g2m, s, none } };
  },

  work: S => [{ phase: 'place', count: S.n, calls: S.n === 0 ? 0 : 1 }],

  // One worker's nanoseconds a cell, for a price before this machine has run it: two reads, two comparisons and a
  // write, about what codes-subset takes a cell (developer doc 40, sub-clustering).
  rates: {
    shared: { place: 3 },
    handed: { place: 3 },
  },

  examples: [
    {
      name: 'scores of every sign, ties between the two, and cells missing a score',
      params: {},
      inputs: rng => {
        const n = 300;
        const s = Float32Array.from({ length: n }, () => rng.unit() - 0.5);
        const g2m = Float32Array.from({ length: n }, (_, row) => (row % 17 === 0 ? s[row] : rng.unit() - 0.5));
        s[7] = NaN;
        g2m[40] = NaN;
        return { s, g2m };
      },
    },
    {
      name: 'every cell below 0 in both: G1',
      params: {},
      inputs: () => ({ s: new Float32Array(130).fill(-0.25), g2m: new Float32Array(130).fill(-1) }),
    },
    {
      name: 'no cell',
      params: {},
      inputs: () => ({ s: new Float32Array(0), g2m: new Float32Array(0) }),
    },
  ],
});
