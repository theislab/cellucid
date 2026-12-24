/**
 * The library's kind `gene-positions`: where each gene of a genome lies (its
 * chromosome, its first and last base, and the chromosome arm it begins on),
 * a tab-separated table in the genome's order, what a method that reads
 * expression along the genome orders the genes by. A person's own is read
 * into that form by `own-gene-positions.js`.
 *
 * Here the genes of the data are looked up in the file, where a set's or a
 * network's are looked for in the data (`gene-tables.js` `wordsOfGenes`): each by
 * its Ensembl id, else by its name.
 */

import { NO_IDENTITIES } from '../gene-names.js';
import { columnsOfTable, textOfContent } from './table-text.js';

/** The columns of a table of positions, in their order. */
export const POSITION_COLUMNS = Object.freeze(['id', 'symbol', 'chromosome', 'start', 'end', 'arm']);

/**
 * @typedef {Object} GenePositions
 * @property {string[]} ids - Each gene's Ensembl id, in the file's order; empty where the file has none
 * @property {string[]} symbols - Its name; empty where it has none
 * @property {string[]} chromosomes
 * @property {Float64Array} starts - Its first base, counted from 1
 * @property {Float64Array} ends - Its last base
 * @property {string[]} arms - `1p`, or the chromosome itself where it has one arm
 * @property {{genes: number, chromosomes: number, arms: number}} counts
 */

/**
 * The positions of a file in the library's form; null of a file that holds none.
 *
 * @param {Uint8Array} content
 * @returns {GenePositions|null}
 */
export function parseGenePositions(content) {
  const table = columnsOfTable(textOfContent(content), [POSITION_COLUMNS]);
  if (table === null) return null;
  const [ids, symbols, chromosomes, starts, ends, arms] = table.columns;
  return {
    ids,
    symbols,
    chromosomes,
    starts: Float64Array.from(starts, Number),
    ends: Float64Array.from(ends, Number),
    arms,
    counts: { genes: ids.length, chromosomes: new Set(chromosomes).size, arms: new Set(arms).size },
  };
}

/** What stands before a row's number in what `genesOfPositions` calls it: no gene is called so, where one may be called by a number. */
const ROW = '#';

/** The row of the file a gene of `genesOfPositions` is. @param {string} name */
export const rowOfPosition = name => Number(name.slice(ROW.length));

/**
 * The file's genes as `gene-match.js` looks among them, each called by its
 * row (`rowOfPosition`): found by its id, and by its name where that is one
 * place. A name of several genes stands for the first of them where all lie
 * on one arm, and finds none where they do not (`Y_RNA`).
 *
 * @param {GenePositions} positions
 * @returns {import('./gene-match.js').DatasetGenes}
 */
export function genesOfPositions({ ids, symbols, arms }) {
  const names = ids.map((_, row) => `${ROW}${row}`);
  /** @type {Map<string, string>} */
  const byWord = new Map();
  /** @type {Map<string, string[]>} */
  const shared = new Map();
  ids.forEach((id, row) => {
    if (id !== '') byWord.set(id, names[row]);
  });
  symbols.forEach((symbol, row) => {
    if (symbol === '') return;
    const first = byWord.get(symbol);
    if (first === undefined) byWord.set(symbol, names[row]);
    else if (shared.has(symbol)) /** @type {string[]} */ (shared.get(symbol)).push(names[row]);
    else if (arms[rowOfPosition(first)] !== arms[row]) shared.set(symbol, [first, names[row]]);
  });
  const rowOf = name => (name.startsWith(ROW) ? rowOfPosition(name) : -1);
  return {
    names,
    identities: {
      ...NO_IDENTITIES, ids: byWord, shared,
      idOf: name => ids[rowOf(name)] || name,
      givenOf: name => (byWord.get(symbols[rowOf(name)]) === name ? symbols[rowOf(name)] : name),
    },
  };
}
