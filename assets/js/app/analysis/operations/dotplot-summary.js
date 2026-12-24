/**
 * @fileoverview The numbers a dot plot keeps: the per-group sums of its rows,
 * its genes and its numeric fields (`group-expression-summary.js`), as the
 * workers' batches bring them, put together row by row, and which cells the
 * groups of a plot, whole or split by a second field, are; and above which
 * value of a gene or a protein a cell is counted.
 *
 * Pure (importable in Node). The code fingerprint of Dot plot covers this
 * module (`scripts/kept-code-fingerprints.mjs`).
 *
 * @module analysis/operations/dotplot-summary
 */

import { countsAntibodies } from '../../../data/modality-roles.js';
import { countCategories, groupOfEachCell, pairedCodes } from '../shared/run-cells.js';

/**
 * Bins of each gene's distribution per group, for the stacked violin: as
 * fine as a violin a row high can show.
 */
export const VIOLIN_BINS = 40;

/** The value of dsb above which its authors call a cell positive for a protein: 3.5 standard deviations above ambient noise (Mulè, Martins & Tsang 2022, Fig. 3d). */
export const DSB_POSITIVE = 3.5;

/**
 * The value of a modality's genes or proteins above which a cell is counted
 * in the size of their dots. Of genes, the one asked (0: a cell that has any
 * count). Of proteins, whose counts are never 0 for the antibody that binds
 * nothing, the one asked, or by the values read: of a centered log ratio
 * within each cell ln 2, where a count is the mean it is divided by; of dsb
 * its authors' threshold; and 0 of values a file holds in a unit it does not
 * say.
 *
 * @param {string|null} modality
 * @param {{target?: {rule?: string}|null}|null} values - The transform read, or a result's record of it
 * @param {{cutoff: number, proteinCutoff: number|null}} asked
 * @returns {number}
 */
export function cutoffOf(modality, values, { cutoff, proteinCutoff }) {
  if (!countsAntibodies(modality)) return cutoff;
  return proteinCutoff ?? { clr: Math.LN2, dsb: DSB_POSITIVE }[/** @type {string} */ (values?.target?.rule)] ?? 0;
}

/**
 * How the colors of the `at`-th color scale of a plot are scaled
 * (`scaleByGene`): as chosen, or, automatic, each row to 0–1 once what the
 * scale colors has more than one unit. A block of genes has one, the columns
 * of one matrix one (an activity result's, `fieldMatrix`), any other field its
 * own (a count and a percentage share no color scale). The fields share the
 * first scale.
 *
 * @param {{blocks: ReadonlyArray<Object>, fields: string[], fieldMatrix: string|null}} summary
 * @param {{scale: 'auto'|'none'|'var'|'z'}} display
 * @param {number} at
 * @returns {'none'|'var'|'z'}
 */
export function scaleDrawnOf({ blocks, fields, fieldMatrix }, { scale }, at) {
  if (scale !== 'auto') return scale;
  const units = (blocks.length > 0 ? 1 : 0) + (at > 0 ? 0 : fieldMatrix === null ? fields.length : 1);
  return units > 1 ? 'var' : 'none';
}

/**
 * The rows of a plot over the groups: each category of a field, or, split by
 * a second one, each category's cells of each of the second's, group by
 * group. A row without a cell in scope is left out, and so is a cell without
 * a category in either.
 *
 * @param {{codes: ArrayLike<number>, kept: Uint8Array}} groups - `kept`: one flag per category (`codesChosen`)
 * @param {{codes: ArrayLike<number>, categoryCount: number}|null} split
 * @param {Uint8Array|null} scope
 * @returns {{cellRow: Int16Array|Int32Array, sizes: number[], groupCodes: number[], splitCodes: number[], rows: Array<[number, number]>}}
 *   `cellRow`: each cell's row, −1 for none; `groupCodes`, `splitCodes`: the categories with a row, in the fields' order; `rows`: each
 *   row's places in them
 */
export function plottedRows({ codes: groupCodesOfCells, kept }, split, scope) {
  const parts = split === null ? 1 : split.categoryCount;
  // A cell's code: its group's category, and with a second field its category there within it.
  const codes = split === null ? groupCodesOfCells : pairedCodes(groupCodesOfCells, split.codes, parts);
  const counts = countCategories(codes, kept.length * parts, scope);
  const codeOfRow = Array.from(counts.keys()).filter(code => counts[code] > 0 && kept[Math.floor(code / parts)] === 1);
  const rowOfCode = new Int32Array(Math.max(1, counts.length)).fill(-1);
  codeOfRow.forEach((code, row) => { rowOfCode[code] = row; });
  const groupCodes = [...new Set(codeOfRow.map(code => Math.floor(code / parts)))];
  const splitCodes = split === null ? [] : [...new Set(codeOfRow.map(code => code % parts))].sort((a, b) => a - b);
  return {
    cellRow: groupOfEachCell(codes, rowOfCode, codeOfRow.length, scope),
    sizes: codeOfRow.map(code => counts[code]),
    groupCodes,
    splitCodes,
    rows: codeOfRow.map(code => [groupCodes.indexOf(Math.floor(code / parts)), splitCodes.indexOf(code % parts)]),
  };
}

/**
 * Gene `k`'s part of a batch's summary (`GROUP_SUMMARY_COMPUTE_GENES`,
 * gene-major), as views.
 */
export function geneSummaryOf(summary, k) {
  const { groupCount, bins } = summary;
  return {
    sum: summary.sum.subarray(k * groupCount, (k + 1) * groupCount),
    expressing: summary.expressing.subarray(k * groupCount, (k + 1) * groupCount),
    sumExpressing: summary.sumExpressing.subarray(k * groupCount, (k + 1) * groupCount),
    measured: summary.measured.subarray(k * groupCount, (k + 1) * groupCount),
    range: summary.range.subarray(2 * k, 2 * k + 2),
    histogram: summary.histogram.subarray(k * groupCount * bins, (k + 1) * groupCount * bins)
  };
}

/**
 * What is plotted over the groups, row-major: its genes (a gene in two sets
 * twice), then its fields.
 *
 * @param {ReadonlyArray<ReturnType<typeof geneSummaryOf>>} parts - Each row's, in the plot's order
 * @param {number} groupCount
 * @param {number} bins
 */
export function summaryOfRows(parts, groupCount, bins) {
  const cells = parts.length * groupCount;
  const sum = new Float64Array(cells);
  const expressing = new Uint32Array(cells);
  const sumExpressing = new Float64Array(cells);
  // Each row's cells with a value per group: a cell a modality did not
  // measure (NaN) is out of the row's mean, share and violin.
  const measured = new Uint32Array(cells);
  const histogram = new Uint32Array(cells * bins);
  const range = new Float64Array(parts.length * 2);
  parts.forEach((part, row) => {
    range.set(part.range, row * 2);
    const at = row * groupCount;
    sum.set(part.sum, at);
    expressing.set(part.expressing, at);
    sumExpressing.set(part.sumExpressing, at);
    measured.set(part.measured, at);
    histogram.set(part.histogram, at * bins);
  });
  return { range, histogram, sum, expressing, sumExpressing, measured };
}
