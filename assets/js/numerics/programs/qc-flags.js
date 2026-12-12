/**
 * @fileoverview Outlier flags from the quality numbers of the cells, as
 * single-cell Best Practices' quality-control chapter flags them: a cell
 * whose log1p total counts, log1p genes or share of its 20 largest values
 * lies more than `nmads` median absolute deviations from the median, either
 * side, is an outlier; one whose logit mitochondrial fraction lies more
 * than `mtNmads` of them above the median and whose mitochondrial share is
 * above `mtPercent` is a mitochondrial outlier.
 *
 * - `group` (one unit): the cells sorted by group, a counting sort, each
 *   group's cells in ascending scope row. A code of -1 (no category) is the
 *   last group; with no groups every cell is in it.
 * - `logit` (cell ranges): `λ = log(φ) − log1p(−φ)`, `φ = (mt + 1)/(total + 2)`.
 * - `select` (one unit a group and a metric): the median of the group's
 *   finite values and their median absolute deviation (unscaled), each an
 *   order statistic (`numerics/order-stats.js`): one number however the
 *   values arrive. The bounds are `median ∓ k·mad`.
 * - `flags` (cell ranges): a cell beyond a bound, strictly, of a metric
 *   whose deviation is above 0 is flagged; a metric whose deviation is 0
 *   flags nothing, and a value that is not finite is flagged by nothing. A
 *   cell whose total is missing (outside the cells the numbers were made
 *   on) holds no flag: it is masked.
 *
 * Params: `nmads`, `mtNmads` (null: no mitochondrial flag), `mtPercent`,
 * `groups` (how many categories the codes name). Inputs, one a cell of the
 * scope: `total`, `logTotal` (f32), `logGenes`, `top20` (f64), `totalMt`,
 * `pctMt` (f32; empty without the mitochondrial flag), `groupOf` (i32;
 * empty: every cell together). Outputs: `outlier`, `outlierMask`,
 * `mtOutlier`, `mtMask` (u8 a cell), `thresholds` (f64: for each metric and
 * group the median, the deviation, the lower and upper bound and the cells,
 * `((metric × groups') + group) × 5 + part`, `groups'` the groups and the
 * last one).
 *
 * @module numerics/programs/qc-flags
 */

import { formatCountOf } from '../../utils/format-units.js';
import { log, log1p } from '../det-math.js';
import { madOf, medianInPlace } from '../order-stats.js';
import { makeStream } from '../rng.js';
import { defineProgram } from '../program.js';

/**
 * The buffer each metric's values are in, by the metric's name, in the order
 * the thresholds hold them: the three of `outlier` (inputs), then the
 * mitochondrial one (`logit`, made here).
 */
export const QC_FLAG_METRIC_BUFFERS = Object.freeze({
  log1p_total_counts: 'logTotal',
  log1p_n_genes_by_counts: 'logGenes',
  pct_counts_in_top_20_genes: 'top20',
  logit_mt_fraction: 'logit',
});

/** The metrics in the order the thresholds hold them. */
export const QC_FLAG_METRICS = Object.freeze(Object.keys(QC_FLAG_METRIC_BUFFERS));

/** What the thresholds hold of each metric and group, in their order. */
export const QC_THRESHOLD_PARTS = Object.freeze(['median', 'mad', 'lower', 'upper', 'cells']);

/** The cells a unit of `logit` and `flags` holds. */
const CELL_UNIT = 4096;

const WIDTH = QC_THRESHOLD_PARTS.length;

/** The first cell of unit `u` of a cell call. @param {number} u */
const cellUnitFirst = u => u * CELL_UNIT;

/** Past the last cell of unit `u` of a cell call (`cellUnitFirst`). @param {{n: number}} S @param {number} u */
const cellUnitEnd = (S, u) => Math.min(S.n, (u + 1) * CELL_UNIT);

/**
 * The slot of `cell`: its group, the slot after the groups for a cell of no
 * group (-1), or 0 where every cell is one group.
 *
 * @param {{groups: number}} S
 * @param {Int32Array} groupOf
 * @param {number} cell
 * @returns {number}
 */
function slotOfCell(S, groupOf, cell) {
  if (S.groups === 0) return 0;
  const code = groupOf[cell];
  if (code === -1) return S.groups;
  if (!Number.isSafeInteger(code) || code < -1 || code >= S.groups) throw new RangeError(`Program 'qc-flags': cell ${cell} is in group ${code}, and the codes name ${S.groups} groups.`);
  return code;
}

/** The values of metric `m`, one a cell, as the bounds are of them. */
const metricValues = (v, m) => v[QC_FLAG_METRIC_BUFFERS[QC_FLAG_METRICS[m]]];

/** Whether `x` lies beyond the bounds at `at` (strictly; both sides, or the upper one), where the deviation is above 0. */
function beyond(bounds, at, x, upperOnly) {
  if (!(bounds[at + 1] > 0)) return false;
  return bounds[at + 3] < x || (!upperOnly && x < bounds[at + 2]);
}

export const QC_FLAGS = defineProgram({
  id: 'qc-flags',
  wasm: false,
  shape: (params, lengths) => {
    const refuse = message => {
      throw new TypeError(`Program 'qc-flags': ${message}`);
    };
    const n = lengths.total;
    const mt = params.mtNmads === null ? 0 : 1;
    for (const name of ['logTotal', 'logGenes', 'top20']) if (lengths[name] !== n) refuse(`${name} holds ${formatCountOf(lengths[name], 'value')}, one a cell (${n}).`);
    for (const name of ['totalMt', 'pctMt']) if (lengths[name] !== mt * n) refuse(`${name} holds ${formatCountOf(lengths[name], 'value')}: one a cell with the mitochondrial flag, none without.`);
    if (lengths.groupOf !== 0 && lengths.groupOf !== n) refuse(`groupOf holds ${formatCountOf(lengths.groupOf, 'code')}: one a cell, or none for every cell together.`);
    for (const name of ['nmads', 'mtPercent', ...(mt === 1 ? ['mtNmads'] : [])]) {
      if (typeof params[name] !== 'number' || !Number.isFinite(params[name])) refuse(`${name} is a finite number, not ${String(params[name])}.`);
    }
    if (!Number.isSafeInteger(params.groups) || params.groups < 0) refuse(`groups is how many categories the codes name, not ${String(params.groups)}.`);
    const groups = lengths.groupOf === 0 ? 0 : params.groups;
    const metrics = 3 + mt;
    return { n, mt, groups, slots: groups + 1, metrics, cellUnits: Math.max(1, Math.ceil(n / CELL_UNIT)) };
  },
  buffers: S => ({
    total: { type: 'f32', length: S.n, role: 'input' },
    logTotal: { type: 'f32', length: S.n, role: 'input' },
    logGenes: { type: 'f64', length: S.n, role: 'input' },
    top20: { type: 'f64', length: S.n, role: 'input' },
    totalMt: { type: 'f32', length: S.mt * S.n, role: 'input' },
    pctMt: { type: 'f32', length: S.mt * S.n, role: 'input' },
    groupOf: { type: 'i32', length: S.groups === 0 ? 0 : S.n, role: 'input' },
    // The cells of group g are members[starts[g] … starts[g + 1]).
    starts: { type: 'i32', length: S.slots + 1, role: 'state' },
    members: { type: 'i32', length: S.n, role: 'state' },
    logit: { type: 'f64', length: S.mt * S.n, role: 'state' },
    bounds: { type: 'f64', length: S.metrics * S.slots * WIDTH, role: 'state' },
    // The next free place of each group in `members`, while they are sorted.
    next: { type: 'i32', length: S.slots, role: 'scratch' },
    values: { type: 'f64', length: S.n, role: 'scratch' },
    outlier: { type: 'u8', length: S.n, role: 'output' },
    outlierMask: { type: 'u8', length: S.n, role: 'output' },
    mtOutlier: { type: 'u8', length: S.mt * S.n, role: 'output' },
    mtMask: { type: 'u8', length: S.mt * S.n, role: 'output' },
    thresholds: { type: 'f64', length: S.metrics * S.slots * WIDTH, role: 'output' },
  }),
  phases: {
    group: {
      units: () => 1,
      scratch: ['next'],
      sends: (S, b) => b.starts + b.members,
      writes: (S, a, u, P, into) => {
        into.write('starts', 0, S.slots + 1);
        into.write('members', 0, S.n);
      },
      run(c) {
        const { S, v } = c;
        const { groupOf, starts, members, next } = v;
        for (let cell = 0; cell < S.n; cell++) starts[slotOfCell(S, groupOf, cell) + 1]++;
        for (let g = 0; g < S.slots; g++) starts[g + 1] += starts[g];
        // Each group's cells in ascending scope row: a stable counting sort.
        for (let g = 0; g < S.slots; g++) next[g] = starts[g];
        for (let cell = 0; cell < S.n; cell++) members[next[slotOfCell(S, groupOf, cell)]++] = cell;
      },
    },
    logit: {
      units: S => S.cellUnits,
      scratch: [],
      sends: (S, b) => b.logit,
      writes: (S, a, u, P, into) => into.write('logit', cellUnitFirst(u), cellUnitEnd(S, u)),
      run(c, u) {
        const { total, totalMt, logit } = c.v;
        const to = cellUnitEnd(c.S, u);
        for (let cell = cellUnitFirst(u); cell < to; cell++) {
          const fraction = (totalMt[cell] + 1) / (total[cell] + 2);
          logit[cell] = log(fraction) - log1p(-fraction);
        }
      },
    },
    select: {
      units: S => S.metrics * S.slots,
      scratch: ['values'],
      sends: (S, b) => b.bounds,
      partial: 1,
      writes: (S, a, u, P, into) => into.write('bounds', u * WIDTH, (u + 1) * WIDTH),
      run(c, u) {
        const { S, v, params } = c;
        const { starts, members, bounds, values } = v;
        const m = Math.floor(u / S.slots);
        const g = u % S.slots;
        const metric = metricValues(v, m);
        let count = 0;
        for (let i = starts[g]; i < starts[g + 1]; i++) {
          const x = metric[members[i]];
          if (x - x === 0) values[count++] = x;
        }
        const at = u * WIDTH;
        const k = m === 3 ? params.mtNmads : params.nmads;
        const median = medianInPlace(values, count);
        const mad = madOf(values, count, median, values);
        bounds[at] = median;
        bounds[at + 1] = mad;
        bounds[at + 2] = median - k * mad;
        bounds[at + 3] = median + k * mad;
        bounds[at + 4] = count;
        if (count > 0 && mad === 0) c.part[0] = 1;
      },
    },
    flags: {
      units: S => S.cellUnits,
      scratch: [],
      sends: (S, b) => b.outlier + b.outlierMask + b.mtOutlier + b.mtMask,
      // outliers, mitochondrial outliers, by total, by genes, by top share, masked
      partial: 6,
      writes: (S, a, u, P, into) => {
        const from = cellUnitFirst(u);
        const to = cellUnitEnd(S, u);
        into.write('outlier', from, to);
        into.write('outlierMask', from, to);
        if (S.mt === 1) {
          into.write('mtOutlier', from, to);
          into.write('mtMask', from, to);
        }
      },
      run(c, u) {
        const { S, v, params } = c;
        const { total, groupOf, pctMt, bounds, outlier, outlierMask, mtOutlier, mtMask } = v;
        const from = cellUnitFirst(u);
        const to = cellUnitEnd(S, u);
        const logTotal = metricValues(v, 0);
        const logGenes = metricValues(v, 1);
        const top20 = metricValues(v, 2);
        const logit = metricValues(v, 3);
        for (let cell = from; cell < to; cell++) {
          if (Number.isNaN(total[cell])) {
            outlierMask[cell] = 1;
            if (S.mt === 1) mtMask[cell] = 1;
            c.part[5]++;
            continue;
          }
          const g = S.groups === 0 ? 0 : groupOf[cell] === -1 ? S.groups : groupOf[cell];
          const byTotal = beyond(bounds, g * WIDTH, logTotal[cell], false) ? 1 : 0;
          const byGenes = beyond(bounds, (S.slots + g) * WIDTH, logGenes[cell], false) ? 1 : 0;
          const byTop = beyond(bounds, (2 * S.slots + g) * WIDTH, top20[cell], false) ? 1 : 0;
          c.part[2] += byTotal;
          c.part[3] += byGenes;
          c.part[4] += byTop;
          const flagged = byTotal | byGenes | byTop;
          outlier[cell] = flagged;
          c.part[0] += flagged;
          if (S.mt === 1) {
            const mt = beyond(bounds, (3 * S.slots + g) * WIDTH, logit[cell], true) && pctMt[cell] > params.mtPercent ? 1 : 0;
            mtOutlier[cell] = mt;
            c.part[1] += mt;
          }
        }
      },
    },
    record: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.thresholds,
      writes: (S, a, u, P, into) => into.write('thresholds', 0, S.metrics * S.slots * WIDTH),
      run(c) {
        c.v.thresholds.set(c.v.bounds);
      },
    },
  },
  *plan(S) {
    yield ['group'];
    if (S.mt === 1) yield ['logit'];
    const [madZero] = yield ['select'];
    const [outliers, mtOutliers, byTotal, byGenes, byTop, masked] = yield ['flags'];
    yield ['record'];
    return { summary: { cells: S.n - masked, masked, outliers, mtOutliers, byTotal, byGenes, byTop, groups: S.slots, madZero } };
  },
  work: S => [
    { phase: 'group', count: S.n, calls: 1 },
    { phase: 'logit', count: S.mt === 1 ? S.n : 0, calls: S.mt === 1 ? 1 : 0 },
    { phase: 'select', count: S.n * S.metrics, calls: 1 },
    { phase: 'flags', count: S.n, calls: 1 },
    { phase: 'record', count: S.slots * S.metrics, calls: 1 },

  ],
  // One worker's nanoseconds for one count of each phase's work, as one of a gang of every worker the pool runs takes
  // it (the gang's time a count, times its workers), for a price before this machine has run the program: the
  // geometric mean of what Suo and the PBMC, the datasets of workflow 1 at either end of its sizes, measured in
  // Chromium, so the first price of either is off by the same factor at most; a phase only one of them reaches, its
  // own (developer doc 40, the engine and the worker gang). The first run's own rates take their place.
  rates: {
    shared: { group: 24, logit: 220, select: 130, flags: 160, record: 1700 },
    handed: { group: 62, logit: 260, select: 140, flags: 300, record: 9800 },
  },
  examples: [
    {
      name: 'every cell together, the mitochondrial flag on',
      params: { nmads: 2, mtNmads: 1.5, mtPercent: 8, groups: 0 },
      inputs: rng => exampleMetrics(rng, { n: 500, groups: 0, mt: true }),
    },
    {
      name: 'three groups and cells of none, cells outside the numbers, values that are not finite, a group with a deviation of 0',
      params: { nmads: 1.5, mtNmads: 1, mtPercent: 5, groups: 3 },
      inputs: rng => exampleMetrics(rng, { n: 9000, groups: 3, mt: true, missing: 30, flat: 1 }),
    },
    {
      name: 'no mitochondrial flag, fewer cells than a unit',
      params: { nmads: 3, mtNmads: null, mtPercent: 8, groups: 2 },
      inputs: rng => exampleMetrics(rng, { n: 40, groups: 2, mt: false }),
    },
    {
      name: 'no cell',
      params: { nmads: 5, mtNmads: 3, mtPercent: 8, groups: 0 },
      inputs: rng => exampleMetrics(rng, { n: 0, groups: 0, mt: true }),
    },
  ],
});

/**
 * Quality numbers of `n` cells drawn from `rng` for the examples: totals of
 * counts, their log1p, the genes' log1p, the top share and the
 * mitochondrial counts and share; `groups` codes (-1 for every seventh
 * cell), `missing` cells outside the numbers (NaN), and group `flat` with
 * a top share of one value (a deviation of 0).
 */
export function exampleMetrics(rng = makeStream(7), { n, groups, mt, missing = 0, flat = -1 }) {
  const total = new Float32Array(n);
  const logTotal = new Float32Array(n);
  const logGenes = new Float64Array(n);
  const top20 = new Float64Array(n);
  const totalMt = new Float32Array(mt ? n : 0);
  const pctMt = new Float32Array(mt ? n : 0);
  const groupOf = new Int32Array(groups === 0 ? 0 : n);
  for (let cell = 0; cell < n; cell++) {
    const code = groups === 0 ? 0 : cell % 7 === 6 ? -1 : rng.below(groups);
    if (groups > 0) groupOf[cell] = code;
    const counts = Math.floor(200 + rng.unit() * 4000 * (1 + code));
    total[cell] = counts;
    logTotal[cell] = Math.fround(log1p(counts));
    logGenes[cell] = log1p(Math.floor(counts / (2 + rng.unit())));
    top20[cell] = code === flat ? 40 : 20 + rng.unit() * 40;
    if (mt) {
      totalMt[cell] = Math.floor(counts * rng.unit() * 0.3);
      pctMt[cell] = Math.fround(Math.fround(totalMt[cell] / total[cell]) * 100);
    }
    if (cell < missing) {
      for (const array of [total, logTotal, logGenes, top20]) array[cell] = NaN;
      if (mt) totalMt[cell] = pctMt[cell] = NaN;
    }
  }
  // A cell with no count: its shares are not numbers.
  if (n > 40) {
    total[40] = 0;
    logTotal[40] = 0;
    top20[40] = NaN;
    if (mt) {
      totalMt[40] = 0;
      pctMt[40] = NaN;
    }
  }
  return { total, logTotal, logGenes, top20, totalMt, pctMt, groupOf };
}
