/**
 * @fileoverview The rows of a differential expression result: a gene's
 * numbers from a worker's batch or a pseudobulk fit, whether it counts as
 * tested, the correction over the genes that do, the order they are ranked
 * in, and the columns a category's rows are held as.
 *
 * Pure (importable in Node). The code fingerprint of Differential expression
 * covers this module (`scripts/kept-code-fingerprints.mjs`): why a gene was
 * not tested is a code here (`UntestedReason`), said by
 * `differential-run.js`.
 *
 * @module analysis/stats/differential-rows
 */

import { benjaminiHochbergAdjusted, bonferroniAdjusted } from './corrected-p-values.js';
import { GENE_STANDING } from './pseudobulk.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { ContractError } from '../../../utils/errors.js';

/** @typedef {'few-cells'|'few-samples'|'filtered-out'|'not-expressed'|'not-in-every-sample'} UntestedReason */

/** Every reason, by its number in a category's `untested` (`across-samples.js` `CategoryResult`), where 0 is a gene tested. */
export const UNTESTED_REASONS = Object.freeze(['', 'few-cells', 'few-samples', 'filtered-out', 'not-expressed', 'not-in-every-sample']);

/** Why a gene of a test across samples was not fit, by its standing. */
const NOT_FIT = Object.freeze({
  [GENE_STANDING.filteredOut]: 'filtered-out',
  [GENE_STANDING.notExpressed]: 'not-expressed',
  [GENE_STANDING.notInEverySample]: 'not-in-every-sample',
});

/** The numbers of a gene's row that say what was compared, by the question asked (`sample-design.js` `Question`): `n…` are units, whole. */
const SIDES = Object.freeze({
  groups: Object.freeze(['meanA', 'meanB', 'pctA', 'pctB', 'expressing', 'nA', 'nB']),
  any: Object.freeze(['mean', 'pct', 'expressing', 'n', 'highest', 'lowest']),
  number: Object.freeze(['mean', 'pct', 'expressing', 'n']),
  // The change in the first category and in the second, whose difference is tested.
  responses: Object.freeze(['changeFirst', 'changeSecond', 'mean', 'pct', 'expressing', 'n']),
});
/** Those that are whole numbers. */
const WHOLE = new Set(['nA', 'nB', 'n', 'expressing', 'highest', 'lowest']);

/** What a batch of differential expression results holds: one entry a gene each. */
const BATCH_FIELDS = Object.freeze([
  'meanA', 'meanB', 'pctA', 'pctB', 'log2FoldChange', 'pValue', 'statistic', 'score', 'auroc', 'nA', 'nB'
]);

/** Throw unless a worker's batch holds one entry of each number a gene. */
export function requireDifferentialBatch(batch, genes) {
  for (const field of BATCH_FIELDS) {
    const values = batch?.[field];
    if (!(ArrayBuffer.isView(values) || Array.isArray(values)) || values.length !== genes.length) {
      throw new ContractError('de-backend-field-length',
        `Differential expression backend returned invalid ${field} for ` +
        (genes.length === 1 ? `"${genes[0]}"` : formatCountOf(genes.length, 'gene'))
      );
    }
  }
}

/** Gene `k`'s numbers of a worker's batch. */
export function rowOfBatch(batch, k) {
  return {
    meanA: batch.meanA[k], meanB: batch.meanB[k], pctA: batch.pctA[k], pctB: batch.pctB[k],
    log2FoldChange: batch.log2FoldChange[k], pValue: batch.pValue[k], statistic: batch.statistic[k],
    score: batch.score[k], auroc: batch.auroc[k], nA: batch.nA[k], nB: batch.nB[k]
  };
}

/**
 * A gene's row of a test between cells: its numbers, with no test's when it
 * was not tested (fewer than 2 cells measured on a side), and why not.
 *
 * @param {string} gene
 * @param {Object} row - `rowOfBatch`
 * @param {{method: string, sizeA: number, sizeB: number}} how - The groups' cells
 * @returns {Object} With `untested`: null, or an `UntestedReason`
 */
export function rowOfCells(gene, row, { method, sizeA, sizeB }) {
  if (
    !row ||
    !Number.isSafeInteger(row.nA) || !Number.isSafeInteger(row.nB) ||
    row.nA < 0 || row.nB < 0 ||
    row.nA > sizeA || row.nB > sizeB
  ) {
    throw new ContractError('de-backend-sample-counts', `Differential expression backend returned invalid sample counts for "${gene}"`);
  }
  const tested = row.nA >= 2 && row.nB >= 2 && Number.isFinite(row.pValue);
  requireProbability(gene, tested, row.pValue);
  return {
    gene,
    meanA: row.meanA,
    meanB: row.meanB,
    pctA: row.pctA,
    pctB: row.pctB,
    log2FoldChange: tested ? row.log2FoldChange : NaN,
    pValue: tested ? row.pValue : NaN,
    statistic: tested ? row.statistic : NaN,
    score: tested ? row.score : NaN,
    auroc: tested ? row.auroc : NaN,
    nA: row.nA,
    nB: row.nB,
    method,
    untested: tested ? null : 'few-cells'
  };
}

function requireProbability(gene, tested, pValue) {
  if (tested && (pValue < 0 || pValue > 1)) {
    throw new ContractError('de-backend-statistics', `Differential expression backend returned invalid statistics for "${gene}"`);
  }
}

/**
 * A gene's row of a test across samples (`pseudobulk.js`,
 * `quasi-likelihood.js`), its units the samples: of two groups each side's
 * numbers; of any difference, a number or two responses, those of every
 * sample, with the groups highest and lowest in the fit, or the change in
 * each category. The means, the percents, the cells expressing and the
 * number of samples are of the samples of what is compared that the gene was
 * fit on. A gene whose fit leaves limma nothing to judge by, for samples
 * missing in it, has no test.
 *
 * @param {string} gene
 * @param {import('./pseudobulk.js').PseudobulkGenes} genes
 * @param {number} at - The gene's place in them
 * @param {import('./sample-design.js').Question} question
 * @param {import('./pseudobulk.js').ComparisonGenes|null} [compared] - One group against the reference, the first: its sides and its test
 * @returns {Object} With `untested`: null, or an `UntestedReason`
 */
export function rowOfSamples(gene, genes, at, question, compared = null) {
  const { log2FoldChange, statistic, pValue } = compared ?? genes;
  const [a, b] = compared === null ? [0, 1] : [compared.group, 0];
  const groupCount = genes.meanByGroup.length / genes.mean.length;
  const ofGroups = values => Array.from({ length: groupCount }, (_, group) => values[at * groupCount + group]);
  const [means, percents, expressing, units] = [genes.meanByGroup, genes.pctByGroup, genes.expressingByGroup, genes.unitsByGroup].map(ofGroups);
  const tested = Number.isFinite(pValue[at]);
  requireProbability(gene, tested, pValue[at]);
  /** @type {UntestedReason|null} */
  const untested = tested ? null : NOT_FIT[genes.standing[at]] ?? 'few-samples';
  const sides = question === 'groups'
    ? { meanA: means[a], meanB: means[b], pctA: percents[a], pctB: percents[b], expressing: expressing[a] + expressing[b], nA: units[a], nB: units[b] }
    : {
        mean: genes.mean[at],
        // Of several groups the largest: a gene of one group alone is not a rare one.
        pct: percents.reduce((most, percent) => (percent > most || Number.isNaN(most) ? percent : most), NaN),
        expressing: expressing.reduce((sum, count) => sum + count, 0),
        n: units.reduce((sum, count) => sum + count, 0),
        ...(question === 'any' ? { highest: genes.highest[at], lowest: genes.lowest[at] } : {}),
        ...(question === 'responses' ? { changeFirst: genes.changeByCategory[2 * at], changeSecond: genes.changeByCategory[2 * at + 1] } : {}),
      };
  return {
    gene,
    ...sides,
    log2FoldChange: log2FoldChange[at],
    pValue: pValue[at],
    statistic: statistic[at],
    score: statistic[at],
    auroc: NaN,
    method: 'pseudobulk',
    untested
  };
}

/**
 * The share of cells that express a gene, as the filter Min % takes it: the
 * larger of the two groups', or of every group's.
 *
 * @param {{pct?: number, pctA?: number, pctB?: number}} row
 * @returns {number}
 */
export const percentExpressing = row => (row.pct === undefined ? Math.max(row.pctA || 0, row.pctB || 0) : row.pct || 0);

/** @typedef {{question: import('./sample-design.js').Question, number: string|null}} Asked - What a comparison asked, of its summary; `number`: the one followed */

/**
 * Whether a result shows a gene, and on which side: its adjusted p, the size
 * of its change and the share of cells that express it are within the
 * cutoffs. A change with a number is as small as the number's unit, so no
 * cutoff of a size is asked of it; a gene that differs among several groups
 * has no side, and is `up`.
 *
 * @param {{adjustedP: number, change: number, percent: number}} gene
 * @param {Asked} asked
 * @param {{maxAdjP: number, minLog2FC: number, minPct: number}} cutoffs
 * @returns {'up'|'down'|null}
 */
export function sideShown({ adjustedP, change, percent }, { question, number }, { maxAdjP, minLog2FC, minPct }) {
  if (!Number.isFinite(adjustedP) || Number.isNaN(change ?? NaN) || adjustedP > maxAdjP || percent < minPct) return null;
  if (number === null && Math.abs(change) < minLog2FC) return null;
  return question === 'any' || change > 0 ? 'up' : 'down';
}

/** The genes of a comparison a result shows, by their side. @param {Object[]} results @param {Asked} asked */
export function countShown(results, asked, cutoffs) {
  let up = 0;
  let down = 0;
  for (const row of results) {
    const side = sideShown({ adjustedP: row.adjustedPValue, change: row.log2FoldChange, percent: percentExpressing(row) }, asked, cutoffs);
    if (side === 'up') up += 1;
    else if (side === 'down') down += 1;
  }
  return { up, down };
}

/** |x| for ordering, NaN as 0 (no effect). */
const magnitude = value => (Number.isFinite(value) ? Math.abs(value) : (Number.isNaN(value) ? 0 : Infinity));

/**
 * The order of differential-expression results every consumer reads (the
 * table, the CSV, the session): by p-value; genes with equal p-values — at
 * 10M cells hundreds whose normal tail underflows to exactly 0 — by the size
 * of their score (|z| or |t|), then of their log2 fold change, larger first;
 * then in gene order (the sort is stable). Untested genes (no p-value) last.
 *
 * @param {{pValue: number, score: number, log2FoldChange: number}} a
 * @param {{pValue: number, score: number, log2FoldChange: number}} b
 * @returns {number}
 */
export function compareDifferentialResults(a, b) {
  const finiteA = Number.isFinite(a.pValue);
  const finiteB = Number.isFinite(b.pValue);
  if (finiteA !== finiteB) return finiteA ? -1 : 1;
  if (finiteA && a.pValue !== b.pValue) return a.pValue - b.pValue;
  return (magnitude(b.score) - magnitude(a.score)) || (magnitude(b.log2FoldChange) - magnitude(a.log2FoldChange)) || 0;
}

/**
 * The rows corrected for multiple testing over the genes tested, and ranked
 * (`compareDifferentialResults`): the rows given, in place.
 * An untested gene's adjusted p-value is NaN, as its other numbers are.
 *
 * @param {Object[]} rows - In gene order
 * @param {'bh'|'bonferroni'} correction
 * @returns {{results: Object[], testedCount: number, untestableCount: number}}
 */
export function correctedAndRanked(rows, correction) {
  const adjust = correction === 'bh' ? benjaminiHochbergAdjusted : bonferroniAdjusted;
  const { adjustedPValues, testedCount, untestableCount } = adjust(rows.map(row => row.pValue));
  rows.forEach((row, i) => { row.adjustedPValue = adjustedPValues[i]; });
  return { results: rows.sort(compareDifferentialResults), testedCount, untestableCount };
}

/**
 * The tested genes of one comparison of a run of several: a column a
 * number, in the order ranked. A run of many holds one of these each; rows
 * are made of the one a person opens.
 *
 * @typedef {Record<string, Float64Array|Int32Array|Uint32Array>} DifferentialTable - `gene` the gene's place among those
 *   reported, the question's own numbers (`SIDES`), `log2FoldChange`, `statistic`, `pValue`, `adjustedPValue` and, of a
 *   run by category, `adjustedPValueOfAll`, corrected over the genes of every category (`correctOverTables`)
 */

/**
 * @param {Object[]} ranked - Rows corrected and ranked (`correctedAndRanked`)
 * @param {ReadonlyMap<string, number>} placeOf - Each gene's place among those reported
 * @param {import('./sample-design.js').Question} question
 * @returns {DifferentialTable}
 */
export function tableOfRows(ranked, placeOf, question) {
  const tested = ranked.filter(row => Number.isFinite(row.pValue));
  const table = { gene: Uint32Array.from(tested, row => placeOf.get(row.gene)) };
  for (const key of [...SIDES[question], 'log2FoldChange', 'statistic', 'pValue', 'adjustedPValue']) {
    table[key] = WHOLE.has(key) ? Int32Array.from(tested, row => row[key]) : Float64Array.from(tested, row => row[key]);
  }
  return table;
}

/**
 * The rows of a table, as a run of that comparison alone gives its tested genes.
 *
 * @param {DifferentialTable} table
 * @param {ReadonlyArray<string>} genes - Those reported
 * @returns {Object[]}
 */
export function rowsOfTable(table, genes) {
  return Array.from(table.gene, (_place, at) => rowOfTable(table, genes, at));
}

/** One of a table's rows. */
export function rowOfTable({ gene: places, ...columns }, genes, at) {
  const row = { gene: genes[places[at]] };
  for (const key of Object.keys(columns)) row[key] = columns[key][at];
  row.score = row.statistic;
  row.auroc = NaN;
  row.method = 'pseudobulk';
  return row;
}

/**
 * What came of one comparison: its tested genes, those a result shows by side,
 * and the strongest of them.
 *
 * @param {DifferentialTable} table
 * @param {Asked} asked
 * @param {{maxAdjP: number, minLog2FC: number, minPct: number}} cutoffs
 * @returns {{tested: number, up: number, down: number, strongest: number|null}} `strongest`: a gene's place among those reported
 */
export function countOfTable(table, asked, cutoffs) {
  const counts = { tested: table.gene.length, up: 0, down: 0, strongest: null };
  for (let at = 0; at < counts.tested; at++) {
    const percent = table.pct === undefined ? Math.max(table.pctA[at] || 0, table.pctB[at] || 0) : table.pct[at] || 0;
    const side = sideShown({ adjustedP: table.adjustedPValue[at], change: table.log2FoldChange[at], percent }, asked, cutoffs);
    if (side === null) continue;
    counts[side] += 1;
    // Ranked: the first shown is the strongest.
    counts.strongest ??= table.gene[at];
  }
  return counts;
}

/**
 * Corrects every tested gene of every category as one family of tests, into
 * the tables' `adjustedPValueOfAll`.
 *
 * @param {ReadonlyArray<DifferentialTable>} tables
 * @param {'bh'|'bonferroni'} correction
 */
export function correctOverTables(tables, correction) {
  const all = tables.flatMap(table => Array.from(table.pValue));
  const { adjustedPValues } = correction === 'bh' ? benjaminiHochbergAdjusted(all) : bonferroniAdjusted(all);
  let from = 0;
  for (const table of tables) {
    table.adjustedPValueOfAll = Float64Array.from(adjustedPValues.slice(from, from + table.pValue.length));
    from += table.pValue.length;
  }
}
