/**
 * @fileoverview The numbers of the method `qc-flags`: outlier flags from
 * the cells' QC metrics by median absolute deviations, as single-cell Best
 * Practices flags them (`numerics/programs/qc-flags.js`), per sample when
 * the cells are grouped.
 *
 * Everything that decides a value a result of this method keeps is here or
 * in the program it imports: this module and what it imports are the
 * method's code fingerprint (kind `compute:qc-flags`). Its words are
 * `../methods/qc-flags.js`.
 *
 * - `resolve(params, shape)`: the deviations of the three metrics and of
 *   the mitochondrial fraction, its cut-off when it flags, and whether the
 *   thresholds are per group: as the run takes them, so one asked per
 *   sample on cells no sample field groups is every cell together, as one
 *   asked so is.
 * - `chain(resolved, shape)`: one step of `qc-flags`, handed the metrics
 *   columns it reads (where a step of the run made them, read there) and
 *   the group codes.
 * - `elements`: `outlier` and `mt_outlier`, each with no flag for a cell
 *   the metrics were not made on, and the record of the thresholds: for
 *   each metric and group the median, the deviation, the bounds and the
 *   cells, the last entry of each list the cells no group names (every cell
 *   when there are no groups).
 * - `summary`: the cells and those flagged, by each metric, the groups and
 *   the metrics whose deviation was 0 in a group.
 *
 * @module app/compute/kernels/qc-flags
 */

import { QC_FLAGS, QC_FLAG_METRICS, QC_FLAG_METRIC_BUFFERS, QC_THRESHOLD_PARTS, exampleMetrics } from '../../../numerics/programs/qc-flags.js';

/** The roles of a QC metrics result the three metrics are read from, as the program's inputs take them. */
const METRIC_INPUTS = Object.freeze({
  total_counts: 'total',
  log1p_total_counts: 'logTotal',
  log1p_n_genes_by_counts: 'logGenes',
  'pct_counts_in_top.20': 'top20',
});

/**
 * The role of a QC metrics result each metric of the thresholds record is
 * the values of, by the metric's name: the metrics read as stored. The logit
 * of the mitochondrial share is computed by the program and is of no role.
 */
export const THRESHOLD_ROLES = Object.freeze(Object.fromEntries(QC_FLAG_METRICS.flatMap(metric => {
  const role = Object.keys(METRIC_INPUTS).find(each => METRIC_INPUTS[each] === QC_FLAG_METRIC_BUFFERS[metric]);
  return role === undefined ? [] : [[metric, role]];
})));

/** The roles the mitochondrial flag reads besides. */
const MT_INPUTS = Object.freeze({ 'total_counts_qc.mt': 'totalMt', 'pct_counts_qc.mt': 'pctMt' });

/** The groups a run's thresholds are taken in (`shape.labelings.groups`), or null: every cell together. */
const groupsRead = shape => shape.labelings.groups;

/** Whether a recipe flags the mitochondrial fraction. */
export const flagsMitochondria = params => params.mt_nmads !== null && params.mt_nmads !== undefined;

/**
 * A flags column as a file of scanpy's holds one: plain booleans when every
 * cell has its metrics, its nullable kind only when a cell has none (a cell
 * with no total is masked in both flag columns, flagged by nothing; the
 * program counts them, `masked`, so the masks, which the engine may hand
 * over unread, are never read here). A cell outside the cells computed on is
 * masked where the column is written (`structures.js` `OUTSIDE_RULES.masked`),
 * never here.
 *
 * @param {Record<string, any>} flags - The program's flag column and its mask (`values`, `mask`)
 * @param {number} masked - The cells with no total
 */
function flagColumn({ values, mask }, masked) {
  return masked > 0 ? { kind: 'nullable-boolean', values, mask } : { kind: 'booleans', values };
}

/**
 * The roles of a QC metrics result a run reads: the three metrics and the
 * total, and the mitochondrial counts and share when it flags them.
 *
 * @param {{mt_nmads: number|null}} params
 * @returns {{required: string[], optional: string[]}}
 */
export function metricsRead(params) {
  return { required: [...Object.keys(METRIC_INPUTS), ...(flagsMitochondria(params) ? Object.keys(MT_INPUTS) : [])], optional: [] };
}

export const QC_FLAGS_KERNEL = Object.freeze({
  programs: Object.freeze([QC_FLAGS]),

  /**
   * @param {{nmads: number, mt_nmads: number|null, mt_percent: number, per_sample: boolean}} params - The method's options
   * @param {{cells: number, labelings: {groups: {categories: number}|null}}} shape - `labelings.groups`: the groups read (null: every cell
   *   together, where per sample is off or no sample field is found)
   * @returns {{params: Object, seed: null, columns: {}}}
   */
  resolve(params, shape) {
    const said = { nmads: params.nmads, mt_nmads: params.mt_nmads, per_sample: groupsRead(shape) !== null };
    if (flagsMitochondria(params)) said.mt_percent = params.mt_percent;
    return { params: said, seed: null, columns: {} };
  },

  /**
   * @param {{params: Object}} resolved
   * @param {{cells: number, labelings: {groups: {categories: number}|null}}} shape - `labelings.groups`: the groups read (null:
   *   every cell together), their categories counted before a run is sized (`resolve.js` `labelingCategories`)
   */
  chain(resolved, shape) {
    const n = shape.cells;
    const mt = flagsMitochondria(resolved.params);
    const labeling = groupsRead(shape);
    const groups = labeling === null ? 0 : labeling.categories;
    const inputLengths = { groupOf: labeling === null ? 0 : n };
    for (const input of Object.values(METRIC_INPUTS)) inputLengths[input] = n;
    for (const input of Object.values(MT_INPUTS)) inputLengths[input] = mt ? n : 0;
    return {
      steps: [{
        program: QC_FLAGS,
        params: { nmads: resolved.params.nmads, mtNmads: mt ? resolved.params.mt_nmads : null, mtPercent: mt ? resolved.params.mt_percent : 0, groups },
        inputLengths,
        links: {},
      }],
      takes: {
        metrics: { step: 0, parts: { ...METRIC_INPUTS, ...(mt ? MT_INPUTS : {}) }, optional: {} },
        groups: { step: 0, parts: { codes: 'groupOf' }, optional: {} },
      },
      gives: {
        outlier: { step: 0, parts: { values: 'outlier', mask: 'outlierMask' } },
        ...(mt ? { mt_outlier: { step: 0, parts: { values: 'mtOutlier', mask: 'mtMask' } } } : {}),
      },
      reads: { thresholds: { step: 0, output: 'thresholds' } },
    };
  },

  /**
   * @param {{resolved: {params: Object}, inputs: Record<string, {key: string|null}>, arrays: Record<string, Record<string, any>>,
   *   read: {thresholds: Float64Array}, filled: Record<string, Record<string, any>>, summaries: Array<Record<string, number>>}} made
   */
  elements({ resolved, inputs, arrays, read, filled, summaries }) {
    const { params } = resolved;
    const mt = flagsMitochondria(params);
    const groups = inputs.groups?.key === null || inputs.groups === undefined ? [] : [...(filled.groups?.codes?.categories ?? [])];
    const metrics = QC_FLAG_METRICS.slice(0, mt ? 4 : 3);
    const slots = read.thresholds.length / (metrics.length * QC_THRESHOLD_PARTS.length);
    const thresholds = {};
    metrics.forEach((metric, m) => {
      thresholds[metric] = Object.fromEntries(QC_THRESHOLD_PARTS.map((part, p) => [
        part, Float64Array.from({ length: slots }, (_, g) => read.thresholds[((m * slots) + g) * QC_THRESHOLD_PARTS.length + p]),
      ]));
    });
    const recorded = { nmads: params.nmads, mt_nmads: params.mt_nmads, groupby: inputs.groups?.key ?? null };
    if (mt) recorded.mt_percent = params.mt_percent;
    const out = {
      outlier: { column: flagColumn(arrays.outlier, summaries[0].masked) },
      thresholds: { value: { params: recorded, groups, thresholds } },
    };
    if (mt) out.mt_outlier = { column: flagColumn(arrays.mt_outlier, summaries[0].masked) };
    return out;
  },

  /**
   * @param {{summaries: Array<Record<string, number>>, read: {thresholds: Float64Array}}} made
   */
  summary({ summaries, read }) {
    const [flags] = summaries;
    // The groups thresholds were taken over: those holding a cell with a total.
    let groups = 0;
    const slots = flags.groups;
    for (let g = 0; g < slots; g++) if (read.thresholds[g * QC_THRESHOLD_PARTS.length + QC_THRESHOLD_PARTS.indexOf('cells')] > 0) groups++;
    return {
      cells: flags.cells,
      outliers: flags.outliers,
      mt_outliers: flags.mtOutliers,
      flagged_total: flags.byTotal,
      flagged_genes: flags.byGenes,
      flagged_top: flags.byTop,
      groups,
      no_deviation: flags.madZero,
    };
  },

  examples: Object.freeze([
    {
      name: 'per sample, cells of no sample, the mitochondrial share, a group whose top share never varies',
      params: { per_sample: true },
      run: rng => exampleRun(exampleMetrics(rng, { n: 300, groups: 3, mt: true, missing: 4, flat: 1 }), ['s0', 's1', 's2']),
    },
    {
      name: 'every cell together, no mitochondrial flag, 3 deviations',
      params: { per_sample: false, nmads: 3, mt_nmads: null },
      run: rng => exampleRun(exampleMetrics(rng, { n: 250, groups: 0, mt: false }), null),
    },
  ]),
});

/**
 * An example's shape and inputs from metrics drawn for the program's
 * examples (`exampleMetrics`): the columns of a QC metrics result by role,
 * grouped by `samples` (null: every cell together).
 *
 * @param {ReturnType<typeof exampleMetrics>} metrics
 * @param {string[]|null} samples
 */
function exampleRun({ total, logTotal, logGenes, top20, totalMt, pctMt, groupOf }, samples) {
  const parts = { total_counts: total, log1p_total_counts: logTotal, log1p_n_genes_by_counts: logGenes, 'pct_counts_in_top.20': top20 };
  if (totalMt.length > 0) Object.assign(parts, { 'total_counts_qc.mt': totalMt, 'pct_counts_qc.mt': pctMt });
  return {
    shape: { cells: total.length, labelings: { groups: samples === null ? null : { categories: samples.length } }, result: { roles: Object.keys(parts) } },
    inputs: {
      metrics: { key: 'total_counts', parts },
      groups: samples === null
        ? { key: null, parts: { codes: new Int32Array(0) } }
        : { key: 'sample', parts: { codes: groupOf }, answers: { codes: { categories: [...samples] } } },
    },
  };
}
