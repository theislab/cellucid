/**
 * @fileoverview Each cell's cell-cycle phase from its S and G2/M scores, by
 * scanpy's rule (`tl.score_genes_cell_cycle`): S, unless its G2/M score is
 * the larger (G2M), and G1 where both are below 0. A cell missing either
 * score has no phase.
 *
 * Handed the two scores by several draws of their controls (`draws`), it
 * says how sure each phase is: the share of the draws that give the cell
 * the phase it has, its own among them.
 *
 * Inputs: `s`, `g2m` (f32, n: the two scores at the scope's rows), `sDraws`,
 * `g2mDraws` (f32, `draws` − 1 a cell, cell after cell: the scores by the
 * draws after the first). Outputs: `phase` (i32, n: the code of the cell's
 * phase among `PHASES`, the categories anndata gives scanpy's column of
 * text, sorted; −1 for none), `agreement` (f32, n, or none of one draw: NaN
 * where the cell has no phase). Summary: `g1`, `g2m`, `s` (the cells of each
 * phase), `none`; of several draws the least and the most cells any of them
 * places in S and in G2M (`s_least`, `s_most`, `g2m_least`, `g2m_most`) and
 * the cells some draw gives another phase (`unsure`).
 *
 * Every comparison is of two float32 values, so a phase is the same in
 * every engine and on any number of workers.
 *
 * @module numerics/programs/cell-phase
 */

import { formatCountOf } from '../../utils/format-units.js';
import { grainEnd, grainFirst, grainsOf } from '../pass/grain.js';
import { defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';
import { ContractError } from '../../utils/errors.js';

/** The phases, in the order of their codes: scanpy's column of text, written as anndata sorts its categories. */
export const PHASES = Object.freeze(['G1', 'G2M', 'S']);
const G1 = 0;
const G2M = 1;
const S_PHASE = 2;
const NO_PHASE = -1;

/** The phase a cell's two scores give it. */
function phaseOf(s, g2m) {
  if (s !== s || g2m !== g2m) return NO_PHASE;
  if (s < 0 && g2m < 0) return G1;
  return g2m > s ? G2M : S_PHASE;
}

export const CELL_PHASE = defineProgram({
  id: 'cell-phase',
  wasm: false,

  shape(params, lengths) {
    if (lengths.g2m !== lengths.s) throw new ContractError('cell-phase-g2m-length', `Program 'cell-phase': g2m holds ${formatCountOf(lengths.g2m, 'score')}, and s ${lengths.s}: one of each a cell.`);
    const { draws } = params;
    if (!Number.isSafeInteger(draws) || draws < 1) throw new ContractError('cell-phase-draws', `Program 'cell-phase': draws is a whole number of 1 or more, not ${String(draws)}.`);
    const more = lengths.s * (draws - 1);
    if (lengths.sDraws !== more || lengths.g2mDraws !== more) throw new ContractError('cell-phase-draws-length', `Program 'cell-phase': of ${formatCountOf(draws, 'draw')} sDraws and g2mDraws hold ${formatCountOf(more, 'score')} each, not ${lengths.sDraws} and ${lengths.g2mDraws}.`);
    return { n: lengths.s, draws, grains: grainsOf(lengths.s) };
  },

  buffers: S => ({
    s: { type: 'f32', length: S.n, role: 'input' },
    g2m: { type: 'f32', length: S.n, role: 'input' },
    sDraws: { type: 'f32', length: S.n * (S.draws - 1), role: 'input', row: Math.max(1, S.draws - 1) },
    g2mDraws: { type: 'f32', length: S.n * (S.draws - 1), role: 'input', row: Math.max(1, S.draws - 1) },
    phase: { type: 'i32', length: S.n, role: 'output' },
    agreement: { type: 'f32', length: S.draws > 1 ? S.n : 0, role: 'output' },
  }),

  phases: {
    // Unit u places the cells of grain u; it answers how many it placed in each phase and how many in none, and how many
    // of those placed have a score that is not 0.
    place: {
      units: S => S.grains,
      scratch: [],
      sends: (S, b) => b.phase,
      writes: (S, a, u, P, into) => into.write('phase', grainFirst(S, u), grainEnd(S, u)),
      partial: 5,
      run(c, u) {
        const { s, g2m, phase } = c.v;
        const end = grainEnd(c.S, u);
        for (let row = grainFirst(c.S, u); row < end; row++) {
          const code = phaseOf(s[row], g2m[row]);
          phase[row] = code;
          c.part[code < 0 ? 3 : code]++;
          if (code >= 0 && (s[row] !== 0 || g2m[row] !== 0)) c.part[4]++;
        }
      },
    },
    // Unit u counts, of the cells of grain u, the draws after the first that give each the phase it has; it answers how
    // many cells the draw a[0] of them places in S and in G2M.
    draw: {
      units: S => S.grains,
      scratch: [],
      sends: (S, b) => b.agreement,
      writes: (S, a, u, P, into) => into.write('agreement', grainFirst(S, u), grainEnd(S, u)),
      partial: 2,
      run(c, u, a) {
        const { sDraws, g2mDraws, phase, agreement } = c.v;
        const more = c.S.draws - 1;
        const d = a[0];
        const end = grainEnd(c.S, u);
        for (let row = grainFirst(c.S, u); row < end; row++) {
          const code = phaseOf(sDraws[row * more + d], g2mDraws[row * more + d]);
          if (code === S_PHASE) c.part[0]++;
          else if (code === G2M) c.part[1]++;
          if (code === phase[row]) agreement[row]++;
        }
      },
    },
    // Unit u makes the counts of grain u shares of the draws, the first with them; it answers how many cells some draw gives another phase.
    share: {
      units: S => S.grains,
      scratch: [],
      sends: (S, b) => b.agreement,
      writes: (S, a, u, P, into) => into.write('agreement', grainFirst(S, u), grainEnd(S, u)),
      partial: 1,
      run(c, u) {
        const { phase, agreement } = c.v;
        const { draws } = c.S;
        const end = grainEnd(c.S, u);
        for (let row = grainFirst(c.S, u); row < end; row++) {
          const agreed = agreement[row] + 1;
          if (phase[row] !== NO_PHASE && agreed < draws) c.part[0]++;
          agreement[row] = phase[row] === NO_PHASE ? NaN : agreed / draws;
        }
      },
    },
  },

  *plan(S) {
    const [g1, g2m, s, none, told] = yield ['place'];
    // At 0 in both scores the rule says S: where no cell has another score, no gene of either list told one from its
    // controls, and every cell would be in S phase.
    if (told === 0) throw new KernelRefusal('phase-no-score', { cells: S.n, scored: S.n - none });
    if (S.draws === 1) return { summary: { g1, g2m, s, none } };
    const least = [s, g2m];
    const most = [s, g2m];
    for (let d = 0; d < S.draws - 1; d++) {
      const placed = yield ['draw', d];
      for (let k = 0; k < 2; k++) {
        least[k] = Math.min(least[k], placed[k]);
        most[k] = Math.max(most[k], placed[k]);
      }
    }
    const [unsure] = yield ['share'];
    return { summary: { g1, g2m, s, none, s_least: least[0], s_most: most[0], g2m_least: least[1], g2m_most: most[1], unsure } };
  },

  work: S => {
    const several = S.draws > 1;
    return [
      { phase: 'place', count: S.n, calls: 1 },
      { phase: 'draw', count: S.n * (S.draws - 1), calls: S.draws - 1 },
      { phase: 'share', count: several ? S.n : 0, calls: several ? 1 : 0 },
    ];
  },

  // One worker's nanoseconds a cell, for a price before this machine has run it: two reads, two comparisons and a
  // write, about what codes-subset takes a cell (developer doc 40, sub-clustering).
  rates: {
    shared: { place: 3, draw: 4, share: 2 },
    handed: { place: 3, draw: 4, share: 2 },
  },

  examples: [
    {
      name: 'scores of every sign by four draws, ties between the two, and cells missing a score',
      params: { draws: 4 },
      inputs: rng => {
        const n = 300;
        const s = Float32Array.from({ length: n }, () => rng.unit() - 0.5);
        const g2m = Float32Array.from({ length: n }, (_, row) => (row % 17 === 0 ? s[row] : rng.unit() - 0.5));
        s[7] = NaN;
        g2m[40] = NaN;
        // The draws after the first move a cell's scores a little; a cell with no score has none by any draw.
        const drawn = scores => Float32Array.from({ length: 3 * n }, (_, k) => scores[Math.floor(k / 3)] + (rng.unit() - 0.5) / 4);
        return { s, g2m, sDraws: drawn(s), g2mDraws: drawn(g2m) };
      },
    },
    {
      name: 'every cell below 0 in both: G1',
      params: { draws: 1 },
      inputs: () => ({ s: new Float32Array(130).fill(-0.25), g2m: new Float32Array(130).fill(-1), sDraws: new Float32Array(0), g2mDraws: new Float32Array(0) }),
    },
  ],
});
