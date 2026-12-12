/**
 * @fileoverview Milo's test of each neighbourhood's cells across samples
 * (Dann et al. 2022): edgeR's negative-binomial quasi-likelihood F-test as
 * miloR's `testNhoods` calls it, then Milo's spatial FDR; or, with no
 * sample field, each neighbourhood's smoothed log-ratio of the two
 * conditions.
 *
 * **The test** (`mode: 'test'`), on the counts of `nhood-counts.js`
 * (neighbourhoods × samples) and a design of the samples (`design`,
 * samples × `columns`, the coefficient tested `coefficient`):
 * 1. Each sample's library size is its column's sum over every
 *    neighbourhood (miloR's and pertpy's); a sample whose library is 0, or
 *    whose design row holds NaN (a sample the design leaves out: pertpy's
 *    design of the samples of the conditions compared), is left out, then a
 *    neighbourhood with no cell in the samples kept.
 * 2. edgeR's TMM factors of the kept counts (`linear-models/edger.js`),
 *    then its quasi-likelihood test of the coefficient
 *    (`linear-models/edger-ql.js`: `estimateDisp`, `glmQLFit(robust = TRUE)`
 *    in its edgeR 3 form, `glmQLFTest`): each neighbourhood's log2 fold change,
 *    average log-CPM, F and p.
 * 3. **Spatial FDR** (Milo's weighted Benjamini–Hochberg, pertpy's
 *    `_weighted_bh`): over the neighbourhoods with a p, each weighs
 *    `w = 1 / kth` (0 where that is infinite: a kth distance of 0); in
 *    ascending p (ties in neighbourhood order),
 *    `adj_(i) = min(1, min_{j ≥ i} W · p_(j) / Σ_{l ≤ j} w_(l))`, `W` the
 *    weights summed in neighbourhood order. A prefix of weight 0 adjusts to
 *    1.
 * A side of the test is the samples whose design holds a value other than
 * 0 in the coefficient's column (the test condition) and those holding 0
 * (the reference).
 *
 * The test runs in six phases: the `census` of what is kept; `collect`, the
 * kept counts, TMM and the quasi-likelihood's preparation (one unit);
 * `profiles`, the dispersion trend's rows' profile likelihoods (a block of
 * rows a unit); `trend` (one unit); `fits`, each kept neighbourhood's fits
 * (a block a unit); `test`, the moderation, the F tests and the spatial FDR
 * (one unit).
 *
 * **The log-ratio** (`mode: 'ratio'`), on the counts by condition (column
 * 0 the reference, 1 the test) and the scope's cells of each (`totals`):
 * `log2((a + ½)/(A + 1)) − log2((b + ½)/(B + 1))`, `a`, `b` a
 * neighbourhood's test and reference cells and `A`, `B` the scope's. No p,
 * no FDR.
 *
 * Refused from the plan (`KernelRefusal`): fewer than 3 neighbourhoods
 * (`neighbourhoods-too-few`, `{neighbourhoods, least}`); in the test, a side
 * with fewer than 2 samples kept (`samples-too-few`, `{side, samples,
 * least}`, `side` `test` or `reference`). The fit refuses with
 * `TMM_REFUSALS` (`{sample}`: a kept sample's place among the kept),
 * `DISPERSION_REFUSALS` (`{least}`: no neighbourhood holds that many cells)
 * and `LIMMA_REFUSALS.noPriorVariance` (no neighbourhood has a residual
 * degree of freedom). The method words each.
 *
 * Inputs: `counts` (u32, neighbourhoods × `groups`, as long as an earlier
 * step declared it), `nhoods` (i32, one: how many rows of `counts` are
 * neighbourhoods), `kth` (f32, one a neighbourhood), `totals` (u32,
 * `groups`), `design` (f64, `groups × columns`; none in the ratio). Params:
 * `mode`, `groups` (samples, or 2 in the ratio), `columns` and
 * `coefficient` (in the test). Outputs, one a neighbourhood, NaN where not
 * tested: `logFC`, `logCPM`, `F`, `pValue`, `spatialFdr` (f64). Summary:
 * `nhoods`, `kept`, `tested`, `samples` (kept), `testSamples`,
 * `referenceSamples`, `tmmReference` (the kept sample TMM took as
 * reference, −1 none), `commonDispersion`, `trendRows` (the neighbourhoods
 * the dispersion trend is estimated from), `dfPrior` (the quasi-dispersions'
 * common prior degrees of freedom; Infinity: they spread no more than
 * chance).
 *
 * @module numerics/programs/abundance-test
 */

import { formatCountOf } from '../../utils/format-units.js';
import { log2 } from '../det-math.js';
import {
  QL_FITS_ROWS, QL_ROW, QL_VALUE, qlFits, qlMomentLength, qlPrepare, qlPreparedAt, qlProfiles, qlProfilesAt, qlRangeScratchLength, qlRowAt,
  qlStateLength, qlTest, qlTrend, qlValueAt, qlWholeScratchLength
} from '../linear-models/edger-ql.js';
import { tmmNormFactors, tmmWorkLength } from '../linear-models/edger.js';
import { DISPERSION_GRID } from '../linear-models/nb-dispersion.js';
import { ascendingOrderInto, ascendingOrderScratch } from '../numeric-order.js';
import { defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';

/** The modes: Milo's test across samples, or the smoothed log-ratio of two conditions. */
const MODES = Object.freeze({ test: 1, ratio: 2 });

/** The fewest neighbourhoods a test or ratio is made of, and the fewest samples kept on a side of a test. */
const NHOODS_LEAST = 3;
const SIDE_SAMPLES_LEAST = 2;

/** The neighbourhoods a unit of `profiles` or `fits` takes. */
const ROWS_A_UNIT = 512;
const unitFirst = u => u * ROWS_A_UNIT;
const unitEnd = (u, count) => Math.min(count, (u + 1) * ROWS_A_UNIT);

/** @returns {never} */
function refuse(words) {
  throw new RangeError(`Program 'abundance-test': ${words}`);
}

/** The neighbourhoods `nhoods[0]` says, within the `m` the counts hold. */
const nhoodsOf = (nhoods, m) => Math.max(0, Math.min(m, nhoods[0] | 0));

/** Whether the design holds sample `s`: its row holds no NaN (a row of NaN leaves the sample out). */
function inDesign(design, s, columns) {
  for (let k = 0; k < columns; k++) if (design[s * columns + k] !== design[s * columns + k]) return false;
  return true;
}

/** A weight of the spatial FDR: the inverse of a kth distance, 0 where that is infinite. */
const weightOf = kth => (kth > 0 ? 1 / kth : 0);

/**
 * The spatial FDR of the `rows` p of `work` at `pAt` (row `r` neighbourhood
 * `rowNhood[r]`), into `spatialFdr` by neighbourhood: the p's ascending
 * order in `order`, the raw adjustments in `raw` at `rawAt`.
 *
 * @returns {number} The neighbourhoods with a p
 */
function spatialFdrInto(work, pAt, rows, rowNhood, kth, order, keys, raw, rawAt, spatialFdr) {
  ascendingOrderInto(work, pAt, rows, order, keys);
  let tested = 0;
  let total = 0;
  for (let r = 0; r < rows; r++) {
    if (work[pAt + r] === work[pAt + r]) {
      tested++;
      total += weightOf(kth[rowNhood[r]]);
    }
  }
  // The order puts NaN last: its first `tested` places are the p's.
  let cumulative = 0;
  for (let i = 0; i < tested; i++) {
    const r = order[i];
    cumulative += weightOf(kth[rowNhood[r]]);
    raw[rawAt + i] = cumulative > 0 ? (total * work[pAt + r]) / cumulative : Infinity;
  }
  let least = Infinity;
  for (let i = tested - 1; i >= 0; i--) {
    if (raw[rawAt + i] < least) least = raw[rawAt + i];
    spatialFdr[rowNhood[order[i]]] = least < 1 ? least : 1;
  }
  return tested;
}

/** The rows of the quasi-likelihood's state the test writes. */
const TEST_ROWS = Object.freeze([QL_ROW.F, QL_ROW.pValue, QL_ROW.s2Prior, QL_ROW.s2Post, QL_ROW.dfPrior, QL_ROW.dfTotal]);

/** The kept neighbourhoods' and samples' counts from a call's arguments, as integers. */
const keptRows = a => a[0] | 0;
const keptSamples = a => a[1] | 0;

export const ABUNDANCE_TEST = defineProgram({
  id: 'abundance-test',
  wasm: false,

  shape(params, lengths) {
    const mode = MODES[params.mode];
    if (mode === undefined) refuse(`mode is ${String(params.mode)}, not 'test' or 'ratio'.`);
    const { groups } = params;
    if (!Number.isSafeInteger(groups) || groups < 1) refuse(`groups is ${String(groups)}, not a whole number of 1 or more.`);
    if (mode === MODES.ratio && groups !== 2) refuse(`the log-ratio reads two conditions, the reference and the test, not ${formatCountOf(groups, 'group')}.`);
    const columns = mode === MODES.test ? params.columns : 0;
    const coefficient = mode === MODES.test ? params.coefficient : 0;
    if (mode === MODES.test) {
      if (!Number.isSafeInteger(columns) || columns < 2) refuse(`columns is ${String(columns)}, not a whole number of 2 or more.`);
      if (!Number.isSafeInteger(coefficient) || coefficient < 0 || coefficient >= columns) refuse(`coefficient is ${String(coefficient)}, not a column of the design's ${columns}.`);
    }
    if (lengths.counts % groups !== 0) refuse(`the counts hold ${formatCountOf(lengths.counts ?? 0, 'number')}, no whole number of rows of ${groups}.`);
    const m = lengths.counts / groups;
    if (lengths.nhoods !== 1) refuse(`nhoods holds ${formatCountOf(lengths.nhoods ?? 0, 'number')}, not the one count of the neighbourhoods.`);
    if (lengths.kth !== m) refuse(`kth holds ${formatCountOf(lengths.kth ?? 0, 'distance')}, not one for each of the counts' ${formatCountOf(m, 'row')}.`);
    if (lengths.totals !== groups) refuse(`totals holds ${formatCountOf(lengths.totals ?? 0, 'count')}, not one for each of the ${formatCountOf(groups, 'group')}.`);
    if (lengths.design !== groups * columns) refuse(`the design holds ${formatCountOf(lengths.design ?? 0, 'value')}, not ${columns} for each of the ${formatCountOf(groups, 'sample')}.`);
    const test = mode === MODES.test ? 1 : 0;
    const order = ascendingOrderScratch(m);
    return {
      mode, groups, columns, coefficient, m, test,
      units: test * Math.max(1, Math.ceil(m / ROWS_A_UNIT)),
      // The test's state and scratch; none in the ratio.
      values: test * m * groups, ql: test * qlStateLength(m, groups, columns), samples: test * groups, rows: test * m,
      range: test * qlRangeScratchLength(groups, columns),
      whole: test * Math.max(qlWholeScratchLength(m, groups, columns), tmmWorkLength(m, groups), m),
      moment: test * qlMomentLength(m), order: test * order.order, keys: test * order.keys,
    };
  },

  buffers: S => ({
    counts: { type: 'u32', length: S.m * S.groups, role: 'input', row: S.groups },
    nhoods: { type: 'i32', length: 1, role: 'input' },
    kth: { type: 'f32', length: S.m, role: 'input' },
    totals: { type: 'u32', length: S.groups, role: 'input' },
    design: { type: 'f64', length: S.groups * S.columns, role: 'input' },
    logFC: { type: 'f64', length: S.m, role: 'output' },
    logCPM: { type: 'f64', length: S.m, role: 'output' },
    F: { type: 'f64', length: S.m, role: 'output' },
    pValue: { type: 'f64', length: S.m, role: 'output' },
    spatialFdr: { type: 'f64', length: S.m, role: 'output' },
    // The kept neighbourhoods' counts on the kept samples (kept samples a row), which neighbourhood each kept row
    // is, the kept samples' library sizes, TMM factors and rows of the design, and the quasi-likelihood's state.
    values: { type: 'f64', length: S.values, role: 'state' },
    rowNhood: { type: 'i32', length: S.rows, role: 'state' },
    libraries: { type: 'f64', length: S.samples, role: 'state' },
    factors: { type: 'f64', length: S.samples, role: 'state' },
    keptDesign: { type: 'f64', length: S.samples * S.columns, role: 'state' },
    ql: { type: 'f64', length: S.ql, role: 'state' },
    // A range phase's scratch; a whole phase's (TMM's work, then the quasi-likelihood's, then the FDR's raw
    // adjustments), the moment estimate's, and an order's.
    range: { type: 'f64', length: S.range, role: 'scratch' },
    whole: { type: 'f64', length: S.whole, role: 'scratch' },
    moment: { type: 'f64', length: S.moment, role: 'scratch' },
    order: { type: 'u32', length: S.order, role: 'scratch' },
    keys: { type: 'u32', length: S.keys, role: 'scratch' },
  }),

  phases: {
    // What the fit would be made of: the neighbourhoods, the samples kept (each side's) and the neighbourhoods kept.
    // One unit: a scan of the counts.
    census: {
      units: () => 1,
      scratch: ['whole'],
      sends: () => 0,
      writes: () => {},
      partial: 5,
      run(c) {
        const { counts, nhoods, design, whole } = c.v;
        const { groups, columns, coefficient, m, mode } = c.S;
        const rows = nhoodsOf(nhoods, m);
        c.part[0] = rows;
        if (mode !== MODES.test) return;
        // Each sample's library in `whole`.
        for (let s = 0; s < groups; s++) whole[s] = 0;
        for (let h = 0; h < rows; h++) for (let s = 0; s < groups; s++) whole[s] += counts[h * groups + s];
        // A sample the design leaves out weighs as one with no cell.
        for (let s = 0; s < groups; s++) if (!inDesign(design, s, columns)) whole[s] = 0;
        let tested = 0;
        let reference = 0;
        for (let s = 0; s < groups; s++) {
          if (whole[s] === 0) continue;
          if (design[s * columns + coefficient] !== 0) tested++;
          else reference++;
        }
        let kept = 0;
        for (let h = 0; h < rows; h++) {
          let cells = 0;
          for (let s = 0; s < groups; s++) if (whole[s] > 0) cells += counts[h * groups + s];
          if (cells > 0) kept++;
        }
        c.part[1] = tested + reference;
        c.part[2] = tested;
        c.part[3] = reference;
        c.part[4] = kept;
      },
    },

    // The kept samples and neighbourhoods, their counts, the samples' libraries, TMM factors and rows of the design,
    // and the quasi-likelihood's preparation. One unit. Answers TMM's reference and the dispersion trend's rows.
    collect: {
      units: () => 1,
      scratch: ['whole', 'order', 'keys'],
      sends: (S, b) => b.values + b.rowNhood + b.libraries + b.factors + b.keptDesign + 8 * S.test * (qlProfilesAt(S.m, S.groups, S.columns, 0) - qlPreparedAt(S.m)),
      partial: 2,
      writes(S, a, u, P, into) {
        const rows = keptRows(a);
        const samples = keptSamples(a);
        into.write('values', 0, rows * samples);
        into.write('rowNhood', 0, rows);
        into.write('libraries', 0, samples);
        into.write('factors', 0, samples);
        into.write('keptDesign', 0, samples * S.columns);
        into.write('ql', qlPreparedAt(rows), qlProfilesAt(rows, samples, S.columns, 0));
      },
      run(c, u, a) {
        const { counts, nhoods, design, values, rowNhood, libraries, factors, keptDesign, ql, whole, order, keys } = c.v;
        const { groups, columns, coefficient, m } = c.S;
        const rows = nhoodsOf(nhoods, m);
        // The samples kept (in sample order), their libraries and design rows; `whole` holds which sample each is.
        let samples = 0;
        for (let s = 0; s < groups; s++) {
          let library = 0;
          for (let h = 0; h < rows; h++) library += counts[h * groups + s];
          if (library === 0 || !inDesign(design, s, columns)) continue;
          whole[samples] = s;
          libraries[samples] = library;
          for (let k = 0; k < columns; k++) keptDesign[samples * columns + k] = design[s * columns + k];
          samples++;
        }
        // The neighbourhoods kept, their counts on the kept samples.
        let kept = 0;
        for (let h = 0; h < rows; h++) {
          let cells = 0;
          for (let k = 0; k < samples; k++) cells += counts[h * groups + whole[k]];
          if (cells === 0) continue;
          for (let k = 0; k < samples; k++) values[kept * samples + k] = counts[h * groups + whole[k]];
          rowNhood[kept++] = h;
        }
        c.part[0] = tmmNormFactors(values, kept, samples, libraries, factors, whole, order, keys);
        c.part[1] = qlPrepare(values, kept, samples, libraries, factors, keptDesign, columns, coefficient, ql, whole);
      },
    },

    // The profile likelihoods of a block of the dispersion trend's rows.
    profiles: {
      units: S => S.units,
      scratch: ['range'],
      sends: S => 8 * S.test * DISPERSION_GRID * S.m,
      partial: 0,
      writes(S, a, u, P, into) {
        const rows = keptRows(a);
        const samples = keptSamples(a);
        const trendRows = a[2] | 0;
        const from = Math.min(unitFirst(u), trendRows);
        into.write('ql', qlProfilesAt(rows, samples, S.columns, from), qlProfilesAt(rows, samples, S.columns, unitEnd(u, trendRows)));
      },
      run(c, u, a) {
        const rows = keptRows(a);
        const samples = keptSamples(a);
        const trendRows = a[2] | 0;
        const from = unitFirst(u);
        if (from >= trendRows) return;
        qlProfiles(c.v.values, rows, samples, c.S.columns, from, unitEnd(u, trendRows), c.v.ql, c.v.range);
      },
    },

    // The common dispersion, each kept neighbourhood's average log-CPM and trended dispersion. One unit. Answers the
    // common dispersion.
    trend: {
      units: () => 1,
      scratch: ['whole', 'order', 'keys'],
      sends: S => 8 * S.test * (2 * S.m + 1),
      partial: 1,
      writes(S, a, u, P, into) {
        const rows = keptRows(a);
        into.write('ql', qlRowAt(QL_ROW.logCPM, rows), qlRowAt(QL_ROW.logCPM, rows) + rows);
        into.write('ql', qlRowAt(QL_ROW.dispersion, rows), qlRowAt(QL_ROW.dispersion, rows) + rows);
        into.write('ql', qlValueAt(QL_VALUE.commonDispersion, rows), qlValueAt(QL_VALUE.commonDispersion, rows) + 1);
      },
      run(c, u, a) {
        const rows = keptRows(a);
        qlTrend(c.v.values, rows, keptSamples(a), c.S.columns, c.v.ql, c.v.whole, c.v.order, c.v.keys);
        c.part[0] = c.v.ql[qlValueAt(QL_VALUE.commonDispersion, rows)];
      },
    },

    // A block of kept neighbourhoods' fits at their trended dispersion.
    fits: {
      units: S => S.units,
      scratch: ['range'],
      sends: S => 8 * S.test * QL_FITS_ROWS.length * S.m,
      partial: 0,
      writes(S, a, u, P, into) {
        const rows = keptRows(a);
        const from = Math.min(unitFirst(u), rows);
        const to = unitEnd(u, rows);
        for (let i = 0; i < QL_FITS_ROWS.length; i++) into.write('ql', qlRowAt(QL_FITS_ROWS[i], rows) + from, qlRowAt(QL_FITS_ROWS[i], rows) + to);
      },
      run(c, u, a) {
        const rows = keptRows(a);
        const from = unitFirst(u);
        if (from >= rows) return;
        qlFits(c.v.values, rows, keptSamples(a), c.S.columns, from, unitEnd(u, rows), c.v.ql, c.v.range);
      },
    },

    // The moderation, each kept neighbourhood's F test and the spatial FDR, into the outputs. One unit. Answers
    // the neighbourhoods tested and the common prior degrees of freedom.
    test: {
      units: () => 1,
      scratch: ['whole', 'moment', 'order', 'keys'],
      sends: (S, b) => 8 * S.test * (TEST_ROWS.length * S.m + 1) + b.logFC + b.logCPM + b.F + b.pValue + b.spatialFdr,
      partial: 2,
      writes(S, a, u, P, into) {
        const rows = keptRows(a);
        for (let i = 0; i < TEST_ROWS.length; i++) into.write('ql', qlRowAt(TEST_ROWS[i], rows), qlRowAt(TEST_ROWS[i], rows) + rows);
        into.write('ql', qlValueAt(QL_VALUE.dfPrior, rows), qlValueAt(QL_VALUE.dfPrior, rows) + 1);
        into.write('logFC', 0, S.m);
        into.write('logCPM', 0, S.m);
        into.write('F', 0, S.m);
        into.write('pValue', 0, S.m);
        into.write('spatialFdr', 0, S.m);
      },
      run(c, u, a) {
        const { values, kth, rowNhood, ql, whole, moment, order, keys, logFC, logCPM, F, pValue, spatialFdr } = c.v;
        const rows = keptRows(a);
        logFC.fill(NaN);
        logCPM.fill(NaN);
        F.fill(NaN);
        pValue.fill(NaN);
        spatialFdr.fill(NaN);
        qlTest(values, rows, keptSamples(a), c.S.columns, ql, whole, moment, order, keys);
        const fcAt = qlRowAt(QL_ROW.logFC, rows);
        const cpmAt = qlRowAt(QL_ROW.logCPM, rows);
        const fAt = qlRowAt(QL_ROW.F, rows);
        const pAt = qlRowAt(QL_ROW.pValue, rows);
        for (let r = 0; r < rows; r++) {
          const h = rowNhood[r];
          logFC[h] = ql[fcAt + r];
          logCPM[h] = ql[cpmAt + r];
          F[h] = ql[fAt + r];
          pValue[h] = ql[pAt + r];
        }
        c.part[0] = spatialFdrInto(ql, pAt, rows, rowNhood, kth, order, keys, whole, 0, spatialFdr);
        c.part[1] = ql[qlValueAt(QL_VALUE.dfPrior, rows)];
      },
    },

    // The smoothed log-ratio of the two conditions. One unit.
    ratio: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.logFC + b.logCPM + b.F + b.pValue + b.spatialFdr,
      partial: 0,
      writes(S, a, u, P, into) {
        into.write('logFC', 0, S.m);
        into.write('logCPM', 0, S.m);
        into.write('F', 0, S.m);
        into.write('pValue', 0, S.m);
        into.write('spatialFdr', 0, S.m);
      },
      run(c) {
        const { counts, nhoods, totals, logFC, logCPM, F, pValue, spatialFdr } = c.v;
        logFC.fill(NaN);
        logCPM.fill(NaN);
        F.fill(NaN);
        pValue.fill(NaN);
        spatialFdr.fill(NaN);
        const rows = nhoodsOf(nhoods, c.S.m);
        const test = totals[1] + 1;
        const reference = totals[0] + 1;
        for (let h = 0; h < rows; h++) logFC[h] = log2((counts[h * 2 + 1] + 0.5) / test) - log2((counts[h * 2] + 0.5) / reference);
      },
    },
  },

  *plan(S) {
    const [nhoods, samples, testSamples, referenceSamples, kept] = yield ['census'];
    if (nhoods < NHOODS_LEAST) throw new KernelRefusal('neighbourhoods-too-few', { neighbourhoods: nhoods, least: NHOODS_LEAST });
    const lengths = { logFC: nhoods, logCPM: nhoods, F: nhoods, pValue: nhoods, spatialFdr: nhoods };
    if (S.mode === MODES.ratio) {
      yield ['ratio'];
      const summary = { nhoods, kept: nhoods, tested: 0, samples: 0, testSamples: 0, referenceSamples: 0, tmmReference: -1, commonDispersion: 0, trendRows: 0, dfPrior: 0 };
      return { summary, lengths };
    }
    if (testSamples < SIDE_SAMPLES_LEAST) throw new KernelRefusal('samples-too-few', { side: 'test', samples: testSamples, least: SIDE_SAMPLES_LEAST });
    if (referenceSamples < SIDE_SAMPLES_LEAST) throw new KernelRefusal('samples-too-few', { side: 'reference', samples: referenceSamples, least: SIDE_SAMPLES_LEAST });
    const [tmmReference, trendRows] = yield ['collect', kept, samples];
    yield ['profiles', kept, samples, trendRows];
    const [commonDispersion] = yield ['trend', kept, samples];
    yield ['fits', kept, samples];
    const [tested, dfPrior] = yield ['test', kept, samples];
    const summary = { nhoods, kept, tested, samples, testSamples, referenceSamples, tmmReference, commonDispersion, trendRows, dfPrior };
    return { summary, lengths };
  },

  work: S => (S.mode === MODES.test
    ? [
      { phase: 'census', count: 2 * S.m * S.groups, calls: 1 },
      // TMM's sort of each sample's column and the preparation.
      { phase: 'collect', count: S.m * S.groups, calls: 1 },
      // 21 fits and profile likelihoods of each trend row, a fit a sample's term.
      { phase: 'profiles', count: DISPERSION_GRID * S.m * S.groups, calls: 1 },
      // The average log-CPM of each row, locfit's fit points' sums of the 21 columns and each row's spline.
      { phase: 'trend', count: S.m * (S.groups + DISPERSION_GRID), calls: 1 },
      // Three fits a row.
      { phase: 'fits', count: 3 * S.m * S.groups, calls: 1 },
      // The moderation's sorts and lowess, each row's F tail, the FDR's sort.
      { phase: 'test', count: S.m, calls: 1 },
    ]
    : [
      { phase: 'census', count: 1, calls: 1 },
      { phase: 'ratio', count: S.m, calls: 1 },
    ]),

  // One worker's nanoseconds for one count of each phase's work, as one of a gang of every worker the pool runs takes
  // it, for a price before this machine has run the program: measured in Chromium at Suo's 561,947 cells (51,395
  // neighbourhoods by 25 samples) on 8 workers, alone (developer doc 40, condition enrichment). The first run's own rates take their place.
  rates: {
    shared: { census: 2.7, collect: 127, profiles: 157, trend: 47, fits: 147, test: 4700, ratio: 40 },
    handed: { census: 3.1, collect: 114, profiles: 165, trend: 44, fits: 160, test: 4400, ratio: 40 },
  },

  examples: [
    {
      name: 'eight samples, a planted shift, a covariate, a sample with no cell, empty neighbourhoods, kth of 0, rows past the count',
      params: { mode: 'test', groups: 9, columns: 3, coefficient: 2 },
      inputs: rng => abundanceExample(rng, { m: 160, nhoods: 140, groups: 9, columns: 3 }),
    },
    {
      name: 'two samples a side and one with no cell, few neighbourhoods',
      params: { mode: 'test', groups: 5, columns: 2, coefficient: 1 },
      inputs: rng => abundanceExample(rng, { m: 12, nhoods: 12, groups: 5, columns: 2 }),
    },
    {
      name: 'more neighbourhoods than a unit takes, on a one-way design',
      params: { mode: 'test', groups: 6, columns: 2, coefficient: 1 },
      inputs: rng => abundanceExample(rng, { m: 1300, nhoods: 1290, groups: 6, columns: 2 }),
    },
    {
      name: 'the log-ratio of two conditions',
      params: { mode: 'ratio', groups: 2 },
      inputs: rng => {
        const m = 40;
        const counts = Uint32Array.from({ length: m * 2 }, () => rng.below(30));
        return { counts, nhoods: Int32Array.of(33), kth: new Float32Array(m), totals: Uint32Array.of(900, 400), design: new Float64Array(0) };
      },
    },
  ],
});

/**
 * Counts by neighbourhood and sample for an example of the test: samples
 * alternately of the test and the reference (the design's last column),
 * the first `columns − 2` others a covariate of two values, the last
 * sample with no cell, some neighbourhoods with none, the test's samples
 * holding three times the cells of a third of the neighbourhoods; `kth`
 * holding zeros; rows past `nhoods` holding counts no program may read.
 */
function abundanceExample(rng, { m, nhoods, groups, columns }) {
  const counts = new Uint32Array(m * groups);
  const kth = new Float32Array(m);
  const design = new Float64Array(groups * columns);
  for (let s = 0; s < groups; s++) {
    design[s * columns] = 1;
    for (let k = 1; k < columns - 1; k++) design[s * columns + k] = (s >> 1) % 2;
    design[s * columns + columns - 1] = s % 2;
  }
  for (let h = 0; h < m; h++) {
    kth[h] = h % 17 === 0 ? 0 : Math.fround(0.5 + 2 * rng.unit());
    if (h % 23 === 5) continue;
    const base = 4 + rng.below(40);
    for (let s = 0; s < groups - 1; s++) {
      const planted = h % 3 === 0 && s % 2 === 1 ? 3 : 1;
      counts[h * groups + s] = rng.below(1 + base * planted);
    }
  }
  return { counts, nhoods: Int32Array.of(nhoods), kth, totals: new Uint32Array(groups), design };
}
