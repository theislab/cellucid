/**
 * @fileoverview The result of Compare results: the comparisons of the results
 * chosen, over one list of the genes, or sets, any of them says something of.
 *
 * It keeps of each result it read the numbers of its comparisons, what it
 * was computed on, and what it says of itself without its genes
 * (`comparison.js` `withoutGenes`): the words of a comparison are made of that
 * when they are read (`comparedResults`), never kept. What names a comparison,
 * the group its step's result has, stands with its numbers: a rename changes
 * the words and not the name.
 *
 * A gene is matched by its identifier in the file, so one renamed between two
 * runs, or read from another matrix, is one gene; it is called what the first
 * result that has it called it. A set is its name in the library. The numbers
 * stay the arrays of the results they are read from, so keeping a comparison
 * costs its list and little more (`app/history/value-pool.js` keeps an array
 * once).
 *
 * Pure (importable in Node).
 *
 * @module analysis/compare/compared-results
 */

import { ContractError } from '../../../utils/errors.js';

/** @typedef {import('./comparison-numbers.js').ComparisonNumbers} ComparisonNumbers */

/**
 * @typedef {Object} ReadResult - A result to compare
 * @property {string} step - The step that made it
 * @property {string} analysis
 * @property {string} label - The step's
 * @property {any} provenance - What it was computed on
 * @property {any} result - What it says of itself, without its genes
 * @property {Array<ComparisonNumbers & {group: string|null}>} comparisons - In the order it says them, `group` what its step's result calls it
 */

/** @typedef {Omit<ComparisonNumbers, 'names'> & {group: string|null}} JoinedNumbers - `at` and `codes` count in the list of all */

/**
 * @typedef {Object} JoinedResults - What is kept
 * @property {'genes'|'sets'} of
 * @property {string[]} names - Every gene, or set, of any of them
 * @property {string[]|null} ids - Its identifier; null: its name is that
 * @property {Array<Omit<ReadResult, 'comparisons'> & {comparisons: JoinedNumbers[]}>} sources
 */

/** The code of a gene that is none of a run's own. */
const NOT_OF_THE_RUN = 255;

/**
 * @param {'genes'|'sets'} of
 * @param {ReadResult[]} read - One at least
 * @param {(read: ReadResult) => (name: string) => string} idsOf - What identifies a gene of a result, by the name its run has
 * @returns {JoinedResults}
 */
export function joinedResults(of, read, idsOf) {
  const names = [];
  const ids = [];
  const placeOf = new Map();
  const placesIn = (own, idOf) => Uint32Array.from(own, name => {
    const id = idOf(name);
    let place = placeOf.get(id);
    if (place === undefined) {
      place = names.push(name) - 1;
      ids.push(id);
      placeOf.set(id, place);
    }
    return place;
  });
  const places = read.map(result => {
    const idOf = idsOf(result);
    // One list for the comparisons that share it: every group's, every category's.
    const known = new Map();
    return result.comparisons.map(({ names: own }) => {
      if (!known.has(own)) known.set(own, placesIn(own, idOf));
      return known.get(own);
    });
  });
  /** Whether a run's names are the list's own from its start, which leaves the places it gave as they are. */
  const isStart = own => own.every((place, at) => place === at);
  const sources = read.map((result, r) => ({
    ...result,
    comparisons: result.comparisons.map(({ names: _own, ...numbers }, at) => {
      const own = places[r][at];
      if (isStart(own)) return numbers;
      return { ...numbers, at: Uint32Array.from(numbers.at, place => own[place]), codes: numbers.codes === null ? null : codesOver(names.length, numbers.codes, own) };
    }),
  }));
  return { of, names, ids: ids.every((id, at) => id === names[at]) ? null : ids, sources };
}

/** A run's codes, one each of its own names, over the list of all. */
function codesOver(count, codes, places) {
  const out = new Uint8Array(count).fill(NOT_OF_THE_RUN);
  places.forEach((place, at) => { out[place] = codes[at]; });
  return out;
}

/** The place in a comparison's numbers of each gene of the list; −1 where its run was of other genes, −2 where it has the gene and no number for it. @returns {Int32Array} */
export function rowsOf({ names }, { at, change }) {
  const rows = new Int32Array(names.length).fill(-1);
  at.forEach((place, row) => { rows[place] = Number.isFinite(change[row]) ? row : -2; });
  return rows;
}

/** @typedef {import('./comparison.js').ComparisonWords & JoinedNumbers & {called: string|null, step: string, analysis: string, label: string}} JoinedComparison - `called`: its group by the names of now */
/** @typedef {{of: 'genes'|'sets', names: string[], ids: string[]|null, comparisons: JoinedComparison[]}} ComparedResults - What is read of `JoinedResults` */

/**
 * The comparisons kept, each with its words. A result kept without the
 * numbers of each of its comparisons is refused (a session file made
 * elsewhere).
 *
 * @param {JoinedResults} joined
 * @param {typeof import('./comparison.js').comparisonsOf} wordsOf
 * @returns {ComparedResults}
 */
export function comparedResults({ of, names, ids, sources }, wordsOf) {
  return {
    of, names, ids,
    comparisons: sources.flatMap(({ step, analysis, label, provenance, result, comparisons }) => {
      const said = wordsOf(analysis, result, provenance);
      if (said.length !== comparisons.length) throw new ContractError('compare-comparisons-held', 'A result compared must hold the numbers of each of its comparisons');
      return said.map((words, at) => ({ ...words, called: words.group, ...comparisons[at], step, analysis, label }));
    }),
  };
}

/**
 * Why a gene, or set, of the list has no number in a comparison, or null
 * where it has one.
 *
 * @param {JoinedComparison} comparison
 * @param {number} place - In the list
 * @param {Int32Array} rows - `rowsOf` the comparison
 * @returns {string|null}
 */
export function whyUntested({ codes, untested: { reasons, otherwise } }, place, rows) {
  if (rows[place] >= 0) return null;
  if (codes === null) return rows[place] === -2 ? reasons[0] : otherwise;
  return reasons[codes[place] - 1] ?? otherwise;
}

/** Refused where genes would be compared with sets. @param {Array<{of: 'genes'|'sets'}>} read @returns {'genes'|'sets'} */
export function kindOf(read) {
  const [{ of }] = read;
  if (read.some(each => each.of !== of)) throw new ContractError('compare-genes-with-sets', 'Genes are compared with genes and sets with sets');
  return of;
}
