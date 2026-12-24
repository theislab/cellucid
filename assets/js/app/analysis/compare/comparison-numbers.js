/**
 * @fileoverview The numbers Compare results takes of each result: of every
 * gene, or set, its change and its adjusted p, and which gene each is of.
 * What they are called is `comparison.js`'s; a comparison kept is stamped
 * with this module's code (`scripts/kept-code-fingerprints.mjs`).
 *
 * Pure (importable in Node).
 *
 * @module analysis/compare/comparison-numbers
 */

/**
 * @typedef {Object} ComparisonNumbers
 * @property {string[]} names - The genes, or sets, of the run
 * @property {Uint32Array} at - The place in `names` of each number
 * @property {Float32Array|Float64Array} change - NaN where there is none
 * @property {Float32Array|Float64Array} adjustedP
 * @property {Uint8Array|null} codes - Of each of `names`: 0 tested, else the place of why not among the analysis's reasons, counted from 1; null: every one
 *   without a number has the first
 */

const everyPlace = count => Uint32Array.from({ length: count }, (_, at) => at);

/** Marker genes, one a group of `stats`, in its order: they share their genes and places. @returns {ComparisonNumbers[]} */
export function markerNumbers({ groups, genes, log2FoldChangeByGroup, adjustedPValuesByGroup }) {
  const at = everyPlace(genes.length);
  return groups.map((_, g) => ({ names: genes, at, change: log2FoldChangeByGroup[g], adjustedP: adjustedPValuesByGroup[g], codes: null }));
}

/** Differential expression of one comparison: a row a gene, `codeOf` one why it was not tested. @returns {ComparisonNumbers} */
export function rowNumbers(results, codeOf) {
  const numbers = key => Float64Array.from(results, row => row[key] ?? NaN);
  return { names: results.map(({ gene }) => gene), at: everyPlace(results.length), change: numbers('log2FoldChange'), adjustedP: numbers('adjustedPValue'), codes: Uint8Array.from(results, codeOf) };
}

/** Differential expression of one category tested by itself: its table, over the genes of the run. @returns {ComparisonNumbers} */
export const tableNumbers = (genes, table, codes) => ({ names: genes, at: table.gene, change: table.log2FoldChange, adjustedP: table.adjustedPValue, codes });

/** Enrichment of one group: the sets it tested, by the number of its method. @returns {ComparisonNumbers} */
export const setNumbers = (sets, column, key) => ({ names: sets, at: Uint32Array.from(column.set), change: column[key], adjustedP: column.adjusted, codes: null });
