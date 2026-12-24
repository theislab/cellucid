/**
 * @fileoverview Milo's neighbourhood results spread to their cells: what a
 * condition-enrichment result colours the cells by.
 *
 * Cell `j`'s neighbourhoods are the one it is the index of and those whose
 * index its row of the graph names (the graph is symmetric:
 * `neighborhoods.js`). Of them, those with a log fold change count (a
 * neighbourhood the test left out has none):
 * - its **log fold change** is their mean, summed in neighbourhood order;
 * - with `flag`, it is **significant** where more than half of them have a
 *   spatial FDR under `alpha`.
 * A cell in no neighbourhood that counts has no value: NaN, and with `flag`
 * it is masked.
 *
 * Inputs: the graph's pattern (`indptr`, `indices`), `nhoodOf` (i32, a cell
 * each: its neighbourhood if it is an index, −1 otherwise), `nhoods` (i32,
 * one: how many neighbourhoods), `logFC` and `spatialFdr` (f64, one a
 * neighbourhood, as long as an earlier step declared them). Params: `alpha`
 * (of (0, 1]) and `flag`. Outputs: `logfc` (f32, a cell each);
 * with `flag` `significant` and `significantMask` (u8, a cell each: 1 where
 * significant, 1 where it has no value), else empty. Summary: `cells`,
 * `counted` (the cells with a value), and with `flag` `significant`,
 * `significantUp` and `significantDown` (the significant cells whose log
 * fold change is above or below 0), `nhoodsTested`, `nhoodsUp` and
 * `nhoodsDown` (the neighbourhoods with a spatial FDR under `alpha`, by the
 * sign of their log fold change). The counts are whole numbers and every
 * value a cell's own, so the bytes are the same on any gang.
 *
 * @module numerics/programs/nhood-spread
 */

import { formatCountOf } from '../../utils/format-units.js';
import { grainEnd, grainFirst, grainsOf } from '../pass/grain.js';
import { defineProgram } from '../program.js';
import { exampleGraph, patternBuffers, patternShapeOf } from './graph-input.js';
import { exampleIndex } from './nhood-counts.js';

/** @returns {never} */
function refuse(code, words) {
  throw Object.assign(new RangeError(`Program 'nhood-spread': ${words}`), { code });
}

export const NHOOD_SPREAD = defineProgram({
  id: 'nhood-spread',
  wasm: false,

  shape(params, lengths) {
    const { alpha, flag } = params;
    if (!(alpha > 0 && alpha <= 1)) refuse('nhood-spread-alpha', `alpha is ${String(alpha)}, not a false discovery rate over 0 and at most 1.`);
    if (typeof flag !== 'boolean') refuse('nhood-spread-flag', `flag is ${String(flag)}, not true or false.`);
    const { n, entriesMost } = patternShapeOf('nhood-spread', lengths);
    if (lengths.nhoodOf !== n) refuse('nhood-spread-nhood-of-length', `nhoodOf holds ${formatCountOf(lengths.nhoodOf ?? 0, 'neighbourhood')}, not one for each of the graph's ${formatCountOf(n, 'cell')}.`);
    if (lengths.nhoods !== 1) refuse('nhood-spread-nhoods-length', `nhoods holds ${formatCountOf(lengths.nhoods ?? 0, 'number')}, not the one count of the neighbourhoods.`);
    const m = lengths.logFC;
    if (lengths.spatialFdr !== m) refuse('nhood-spread-spatial-fdr-length', `spatialFdr holds ${formatCountOf(lengths.spatialFdr ?? 0, 'value')}, not one for each of the ${formatCountOf(m, 'neighbourhood')} of logFC.`);
    return { n, entriesMost, m, flag: flag ? 1 : 0, grains: grainsOf(n) };
  },

  buffers: S => ({
    ...patternBuffers(S),
    nhoodOf: { type: 'i32', length: S.n, role: 'input' },
    nhoods: { type: 'i32', length: 1, role: 'input' },
    logFC: { type: 'f64', length: S.m, role: 'input' },
    spatialFdr: { type: 'f64', length: S.m, role: 'input' },
    logfc: { type: 'f32', length: S.n, role: 'output' },
    significant: { type: 'u8', length: S.flag * S.n, role: 'output' },
    significantMask: { type: 'u8', length: S.flag * S.n, role: 'output' },
  }),

  phases: {
    // A grain of cells: each one's mean log fold change and whether it is significant. Answers the cells with a
    // value, the significant ones and those of them above and below 0.
    cells: {
      units: S => S.grains,
      scratch: [],
      sends: (S, b) => b.logfc + b.significant + b.significantMask,
      partial: 4,
      writes(S, a, u, P, into) {
        into.write('logfc', grainFirst(S, u), grainEnd(S, u));
        if (S.flag === 0) return;
        into.write('significant', grainFirst(S, u), grainEnd(S, u));
        into.write('significantMask', grainFirst(S, u), grainEnd(S, u));
      },
      run(c, u) {
        const { indptr, indices, nhoodOf, logFC, spatialFdr, logfc, significant, significantMask } = c.v;
        const { flag } = c.S;
        const { alpha } = c.params;
        let counted = 0;
        let flagged = 0;
        let up = 0;
        let down = 0;
        for (let cell = grainFirst(c.S, u), end = grainEnd(c.S, u); cell < end; cell++) {
          // The cell's neighbourhoods in ascending order: its row names indices ascending, and its own neighbourhood
          // (if it is an index) goes before the first index past it.
          let own = nhoodOf[cell];
          let e = indptr[cell];
          const last = indptr[cell + 1];
          let sum = 0;
          let count = 0;
          let under = 0;
          for (;;) {
            let h;
            if (own >= 0 && (e === last || indices[e] > cell)) {
              h = own;
              own = -1;
            } else if (e < last) h = nhoodOf[indices[e++]];
            else break;
            if (h < 0 || logFC[h] !== logFC[h]) continue;
            sum += logFC[h];
            count++;
            if (spatialFdr[h] < alpha) under++;
          }
          const mean = count > 0 ? sum / count : NaN;
          logfc[cell] = mean;
          if (count > 0) counted++;
          if (flag === 0) continue;
          const yes = count > 0 && 2 * under > count;
          significant[cell] = yes ? 1 : 0;
          significantMask[cell] = count > 0 ? 0 : 1;
          if (!yes) continue;
          flagged++;
          if (mean > 0) up++;
          else if (mean < 0) down++;
        }
        c.part[0] = counted;
        c.part[1] = flagged;
        c.part[2] = up;
        c.part[3] = down;
      },
    },

    // The neighbourhoods tested and significant, by the sign of their log fold change. One unit: a scan of them.
    nhoods: {
      units: () => 1,
      scratch: [],
      sends: () => 0,
      writes: () => {},
      partial: 3,
      run(c) {
        const { nhoods, logFC, spatialFdr } = c.v;
        const { m } = c.S;
        const { alpha } = c.params;
        let tested = 0;
        let up = 0;
        let down = 0;
        for (let h = 0, count = Math.max(0, Math.min(m, nhoods[0] | 0)); h < count; h++) {
          if (spatialFdr[h] !== spatialFdr[h]) continue;
          tested++;
          if (!(spatialFdr[h] < alpha)) continue;
          if (logFC[h] > 0) up++;
          else if (logFC[h] < 0) down++;
        }
        c.part[0] = tested;
        c.part[1] = up;
        c.part[2] = down;
      },
    },
  },

  *plan(S) {
    const [counted, significant, significantUp, significantDown] = yield ['cells'];
    if (S.flag === 0) return { summary: { cells: S.n, counted } };
    const [nhoodsTested, nhoodsUp, nhoodsDown] = yield ['nhoods'];
    return { summary: { cells: S.n, counted, significant, significantUp, significantDown, nhoodsTested, nhoodsUp, nhoodsDown } };
  },

  // Each cell's row and itself; with the flag, each neighbourhood once.
  work: S => (S.flag === 1
    ? [{ phase: 'cells', count: S.n + S.entriesMost, calls: 1 }, { phase: 'nhoods', count: S.m, calls: 1 }]
    : [{ phase: 'cells', count: S.n + S.entriesMost, calls: 1 }]),

  // One worker's nanoseconds for one count of each phase's work, as one of a gang of every worker the pool runs takes
  // it, for a price before this machine has run the program: measured in Chromium at Suo's 561,947 cells (51,395
  // neighbourhoods by 25 samples) on 8 workers, alone (developer doc 40, condition enrichment). The first run's own rates take their place.
  rates: {
    shared: { cells: 7, nhoods: 9 },
    handed: { cells: 13, nhoods: 8 },
  },

  examples: [
    {
      name: 'neighbourhoods tested and not, cells in none, significance at the half, spare entries past the graph',
      params: { alpha: 0.1, flag: true },
      inputs: rng => spreadExample(rng, { n: 500, nhoods: 60, m: 70, spare: 5 }),
    },
    {
      name: 'the log-ratio only, no flag',
      params: { alpha: 0.1, flag: false },
      inputs: rng => spreadExample(rng, { n: 200, nhoods: 25, m: 25, spare: 0 }),
    },
    {
      name: 'no neighbourhood',
      params: { alpha: 0.05, flag: true },
      inputs: rng => spreadExample(rng, { n: 70, nhoods: 0, m: 3, spare: 0 }),
    },
  ],
});

/**
 * An example: a graph of `n` cells, `nhoods` of them indices (each
 * numbered in ascending cell order), log fold changes with NaN for some
 * (not tested), spatial FDRs about the threshold (some exactly at 0.1),
 * and values past `nhoods` no program may read.
 */
function spreadExample(rng, { n, nhoods, m, spare }) {
  const { indptr, indices } = exampleGraph(rng, { n, groups: 5, degree: 5, alone: 7, spare });
  const { index } = exampleIndex(rng, n, nhoods, 0);
  const nhoodOf = new Int32Array(n).fill(-1);
  index.forEach((cell, h) => {
    nhoodOf[cell] = h;
  });
  const logFC = Float64Array.from({ length: m }, (_, h) => (h >= nhoods ? 1e300 : h % 7 === 3 ? NaN : 4 * rng.unit() - 2));
  const spatialFdr = Float64Array.from(logFC, (value, h) => (value !== value ? NaN : h % 5 === 0 ? 0.1 : 0.3 * rng.unit()));
  return { indptr, indices, nhoodOf, nhoods: Int32Array.of(nhoods), logFC, spatialFdr };
}
