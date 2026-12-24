/**
 * @fileoverview The comparisons of a differential expression run, whichever
 * shape its result has (`across-samples.js`): one, or several, each a part
 * of its own: a category of a field tested by itself, a group compared with
 * the reference, or both. What counts, lists, exports or ranks the genes of a
 * run asks this for its parts, and for the comparison of one.
 *
 * Pure (importable in Node). The code fingerprint of Differential expression
 * covers this module (`scripts/kept-code-fingerprints.mjs`).
 *
 * @module analysis/stats/differential-parts
 */

import { rowsOfTable } from './differential-rows.js';

/**
 * A comparison of a run: the category it was tested within and the group
 * compared with the reference, null where the run has no such; no group is
 * the category's own test, `ANY_DIFFERENCE` with a reference.
 *
 * @typedef {{category: string|null, group: string|null}} PartKey
 * @typedef {PartKey & Pick<import('./across-samples.js').PartResult, 'refusal'|'summary'|'table'|'untested'>} RunPart
 */

/** The single test over every group, where each is compared with a reference too: no group's name, which is never empty. */
export const ANY_DIFFERENCE = '';

/** Whether the genes of a run go up or down: any difference among several groups has no direction, each over a reference has. */
export const isDirected = ({ summary, reference }) => summary.question !== 'any' || reference !== undefined;

/** The tests of a run a category each, or the one of every cell. */
const testsOf = full => (full.byCategory === undefined ? [{ name: null, refusal: null, summary: full.summary, table: full.table, untested: full.untested, against: full.against }] : full.categories);

/**
 * The parts of a run of several comparisons: each category, each group
 * against the reference, or each group in each category. The single test
 * over every group is no part beside them: `testsOfAny` has it.
 *
 * @param {Object} full
 * @returns {RunPart[]} In the run's order, a category's groups together; none of a run of one comparison
 */
export function partsOf(full) {
  if (full.results !== undefined) return [];
  if (full.reference === undefined) return testsOfAny(full).map(part => ({ ...part, group: null }));
  return testsOf(full).flatMap(({ name: category, against }) => against.map(({ name: group, ...part }) => ({ category, group, ...part })));
}

/** The test of each category as a whole: with a reference, that of any difference among every group. @returns {RunPart[]} */
export function testsOfAny(full) {
  return testsOf(full).map(({ name: category, refusal, summary, table, untested }) => ({ category, group: ANY_DIFFERENCE, refusal, summary, table, untested }));
}

/**
 * What the comparisons of a run share, as a plot, a table or a file of them
 * all reads it: the summary of one that was tested.
 * @param {Object} full - A run of several
 * @returns {Object}
 */
export const commonOfParts = full => partsOf(full).find(({ table }) => table !== null)?.summary ?? full.summary;

/**
 * Parts, or what is of one each, in the order the legends list their
 * categories and their groups now.
 *
 * @template T
 * @param {ReadonlyArray<T>} items
 * @param {(item: T) => PartKey|null} partOfItem - Null: of a run of one comparison
 * @param {{within: string|null, compared: string|null}} fields - Those whose categories the parts' categories and groups are
 * @param {(field: string, names: string[]) => ReadonlyArray<number>} placesOf - The places of some names of a field, as listed
 * @returns {T[]}
 */
export function partsListed(items, partOfItem, { within, compared }, placesOf) {
  const rankOf = (field, key) => {
    const names = [...new Set(items.flatMap(item => partOfItem(item)?.[key] ?? []))];
    const ranks = new Map(field === null || names.length === 0 ? [] : placesOf(field, names).map((place, rank) => [names[place], rank]));
    return item => ranks.get(partOfItem(item)?.[key] ?? '') ?? 0;
  };
  const [category, group] = [rankOf(within, 'category'), rankOf(compared, 'group')];
  return [...items].sort((a, b) => category(a) - category(b) || group(a) - group(b));
}

/** The part of a run a key names, or null. @returns {RunPart|null} */
export function partOf(full, { category, group }) {
  const among = full.reference !== undefined && group === ANY_DIFFERENCE ? testsOfAny(full) : partsOf(full);
  return among.find(part => part.category === category && part.group === group) ?? null;
}

/**
 * One part's comparison, as a run of it alone is (its tested genes): what a
 * volcano, a table and a gene list read. A group's genes hold the single
 * test's numbers beside their own (`pValueOfAny`, `adjustedPValueOfAny`; NaN
 * where it has none).
 *
 * @param {{genes: string[], metadata: Object}} full
 * @param {PartKey} key
 * @returns {{results: Object[], summary: Object, metadata: Object}|null} Null for one not tested
 */
export function comparisonOf(full, key) {
  const part = partOf(full, key);
  if (part === null || part.table === null) return null;
  const results = rowsOfTable(part.table, full.genes);
  if (full.reference !== undefined && key.group !== ANY_DIFFERENCE) {
    const any = /** @type {RunPart} */ (partOf(full, { category: key.category, group: ANY_DIFFERENCE })).table;
    const placeOf = new Map(Array.from(any?.gene ?? [], (gene, at) => [gene, at]));
    part.table.gene.forEach((gene, at) => {
      const place = placeOf.get(gene);
      results[at].pValueOfAny = place === undefined ? NaN : any.pValue[place];
      results[at].adjustedPValueOfAny = place === undefined ? NaN : any.adjustedPValue[place];
    });
  }
  return { results, summary: part.summary, metadata: full.metadata };
}
