/**
 * @fileoverview Diffusion pseudotime from one root (Haghverdi et al. 2016,
 * "Diffusion pseudotime robustly reconstructs lineage branching", Nat.
 * Methods 13, 845), as scanpy's `tl.dpt` computes it with no branchings
 * (`_get_dpt_row` and `_set_pseudotime`, BSD, read).
 *
 * The root is a cell named outright or the earliest cell of a category,
 * found on the same diffusion map by the root's calls
 * (`root-of-category.js`, spread in here so the map is read once). Then:
 *
 * 1. `distance` (row units): each cell's diffusion distance from the root
 *    over the first `dcs` components of the map,
 *
 *        d(r, i)² = Σ_{j: λ_j < 0.9994} (λ_j / (1 − λ_j) · (ψ_j(r) − ψ_j(i)))²
 *                 + Σ_{j: λ_j ≥ 0.9994} (ψ_j(r) − ψ_j(i))²
 *
 *    each sum taken in column order from 0 and the second added to the
 *    first, in float64, then `√`, as scanpy sums them
 *    (`trajectory-rules.js` `UNSCALED_FROM`). A component whose
 *    eigenvalue is not a number holds none and adds nothing. The root is
 *    0. A cell in another connected part of the graph than the root
 *    (`label`; a cell with no edge is a part of its own), or with a
 *    coordinate that is not a number, is unreached: NaN, where scanpy
 *    writes infinity.
 * 2. `scale` (row units): each distance over the largest finite one
 *    (scanpy's `_set_pseudotime`), float32; a root that reaches no other
 *    cell leaves 0 for itself. A root's part of several cells whose
 *    distances are all 0 (none of the `dcs` components read varies there:
 *    they are other parts' own) is refused (`root-part-at-one-point`), where
 *    scanpy divides by 0 and writes NaN for every cell of it.
 *
 * Inputs, one row a scope row: `codes` (the root's labeling), `label`,
 * `diffmap` (`width` components a row), `evals`. Params: `category`,
 * `cell` (the root's: `root-of-category.js`), `width` and `dcs` (the
 * components read, the first of the map's). Output: `pseudotime` (f32).
 * Summary: the root (a scope row), how it was found, the component it was
 * found on, the category's cells, and the cells reached and not.
 *
 * @module numerics/programs/diffusion-pseudotime
 */

import { defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';
import { UNSCALED_FROM } from '../trajectory-rules.js';
import { ROOT_PHASES, ROOT_RATES, ROOT_UNIT, chooseRoot, exampleDiffusion, rootBuffers, rootShapeOf, rootWork } from './root-of-category.js';

/** The first scope row of unit `u` of a row call. @param {number} u */
const rowFirst = u => u * ROOT_UNIT;

/** Past the last scope row of unit `u` of a row call. @param {{n: number}} S @param {number} u */
const rowEnd = (S, u) => Math.min(S.n, (u + 1) * ROOT_UNIT);

/**
 * The diffusion distance between rows `r` and `i` of the map over its first
 * `dcs` components (module overview), squared sums as scanpy adds them.
 *
 * @param {Float32Array} diffmap
 * @param {Float64Array} evals
 * @param {number} width
 * @param {number} dcs
 * @param {number} r
 * @param {number} i
 * @returns {number}
 */
function diffusionDistance(diffmap, evals, width, dcs, r, i) {
  let scaled = 0;
  let unscaled = 0;
  for (let j = 0; j < dcs; j++) {
    const value = evals[j];
    if (!(value - value === 0)) continue;
    const step = diffmap[r * width + j] - diffmap[i * width + j];
    if (value < UNSCALED_FROM) {
      const term = (value / (1 - value)) * step;
      scaled += term * term;
    } else {
      unscaled += step * step;
    }
  }
  return Math.sqrt(scaled + unscaled);
}

export const DIFFUSION_PSEUDOTIME = defineProgram({
  id: 'diffusion-pseudotime',
  wasm: false,
  shape: (params, lengths) => {
    const S = rootShapeOf('diffusion-pseudotime', params, lengths);
    const { dcs } = params;
    if (!Number.isSafeInteger(dcs) || dcs < 1 || dcs > S.width) {
      throw new RangeError(`Program 'diffusion-pseudotime': dcs is the components read, 1 to the map's ${S.width}, not ${String(dcs)}.`);
    }
    return { ...S, dcs };
  },
  buffers: S => ({
    ...rootBuffers(S),
    distance: { type: 'f64', length: S.n, role: 'state' },
    pseudotime: { type: 'f32', length: S.n, role: 'output' },
  }),
  phases: {
    ...ROOT_PHASES,
    distance: {
      units: S => S.rowUnits,
      scratch: [],
      sends: (S, b) => b.distance,
      writes: (S, a, u, P, into) => into.write('distance', rowFirst(u), rowEnd(S, u)),
      // The largest finite distance and the cells reached.
      partial: 2,
      merged: 2,
      // a: the root.
      run(c, u, a) {
        const { width, dcs } = c.S;
        const { label, diffmap, evals, distance } = c.v;
        const root = a[0];
        const part = label[root];
        let farthest = 0;
        let reached = 0;
        for (let i = rowFirst(u), end = rowEnd(c.S, u); i < end; i++) {
          let d = NaN;
          if (i === root) d = 0;
          else if (part >= 0 && label[i] === part) d = diffusionDistance(diffmap, evals, width, dcs, root, i);
          distance[i] = d;
          if (d - d === 0) {
            reached++;
            if (d > farthest) farthest = d;
          }
        }
        c.part[0] = farthest;
        c.part[1] = reached;
      },
      merge(parts, units, out) {
        for (let u = 0; u < units; u++) {
          if (parts[u * 2] > out[0]) out[0] = parts[u * 2];
          out[1] += parts[u * 2 + 1];
        }
      },
    },
    scale: {
      units: S => S.rowUnits,
      scratch: [],
      sends: (S, b) => b.pseudotime,
      writes: (S, a, u, P, into) => into.write('pseudotime', rowFirst(u), rowEnd(S, u)),
      // a: the largest finite distance.
      run(c, u, a) {
        const { distance, pseudotime } = c.v;
        const farthest = a[0];
        for (let i = rowFirst(u), end = rowEnd(c.S, u); i < end; i++) {
          pseudotime[i] = Math.fround(farthest > 0 ? distance[i] / farthest : distance[i]);
        }
      },
    },
  },
  *plan(S) {
    const { root, rule, column, candidates } = yield* chooseRoot(S);
    const measured = yield ['distance', root];
    const farthest = measured[0];
    const reached = measured[1];
    // A part of several cells none of the components read varies on would be at pseudotime 0 throughout: refused by a
    // code its method words (`../refusal.js`), as Palantir's cells refuse a part at one point of its space.
    if (reached > 1 && farthest === 0) throw new KernelRefusal('root-part-at-one-point', { cells: reached, components: S.dcs });
    yield ['scale', farthest];
    return { summary: { cells: S.n, root, rule, column, candidates, reached, unreached: S.n - reached } };
  },
  work: S => [
    ...rootWork(S),
    { phase: 'distance', count: S.n * S.dcs, calls: 1 },
    { phase: 'scale', count: S.n, calls: 1 },

  ],
  // One worker's nanoseconds for one count, as one of a gang of every worker the pool runs takes it, for a price
  // before this machine has run the program: measured in one thread on Pancreas and Suo (developer doc 40, the
  // trajectory's numerics). Its calls read the same arrays on either transport.
  rates: {
    shared: { ...ROOT_RATES, distance: 5, scale: 5 },
    handed: { ...ROOT_RATES, distance: 5, scale: 5 },
  },
  examples: [
    {
      name: 'from the earliest cell of the line\'s start, ten components of twelve, a second part and cells with no edge unreached',
      params: { category: 0, cell: -1, width: 12, dcs: 10 },
      inputs: rng => exampleDiffusion(rng, { n: 9000, width: 12, groups: 4, apart: 40, alone: 3 }),
    },
    {
      name: 'from a cell named outright in the second part, a component that is not a number',
      params: { category: 1, cell: 3, width: 6, dcs: 6 },
      inputs: rng => {
        const planted = exampleDiffusion(rng, { n: 200, width: 6, groups: 2, apart: 30 });
        planted.label[3] = 1;
        planted.evals[5] = NaN;
        return planted;
      },
    },
    {
      name: 'from a cell with no edge: it reaches no other cell',
      params: { category: 0, cell: 0, width: 3, dcs: 2 },
      inputs: rng => {
        const planted = exampleDiffusion(rng, { n: 40, width: 3, groups: 2 });
        planted.label[0] = -1;
        planted.diffmap.fill(NaN, 0, 3);
        return planted;
      },
    },
    {
      name: 'a category whose cells all lie apart, and one with no edge: the larger part, its cells ordered by the last component, the one that varies there',
      params: { category: 2, cell: -1, width: 3, dcs: 3 },
      inputs: rng => {
        const planted = exampleDiffusion(rng, { n: 80, width: 3, groups: 2, apart: 12, alone: 2 });
        // Category 2 is two cells of the second part and the cells with no edge; the second part varies in its last
        // component alone (a part that varies in none is refused).
        let placed = 0;
        for (let i = 0; i < planted.codes.length; i++) {
          if (planted.label[i] === -1 || (planted.label[i] === 1 && placed++ < 2)) planted.codes[i] = 2;
          if (planted.label[i] === 1) planted.diffmap[i * 3 + 2] = rng.unit() - 0.5;
        }
        return planted;
      },
    },
    {
      name: 'every component at or above scanpy\'s unscaled bound, every cell of the part in the category',
      params: { category: 0, cell: -1, width: 3, dcs: 3 },
      inputs: rng => {
        const planted = exampleDiffusion(rng, { n: 120, width: 3, groups: 1, uncategorised: false });
        planted.evals.set([1, 0.9999, 0.9994]);
        return planted;
      },
    },
  ],
});
