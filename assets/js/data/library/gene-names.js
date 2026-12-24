/**
 * The library's tables of genes: `gene-names`, the name in use of each
 * Ensembl gene of an organism and the names it had before, which find the
 * genes a library file and a dataset name differently (`gene-match.js`); and
 * `orthologs`, which human gene is which mouse gene.
 */

import { columnsOfTable, textOfContent } from './table-text.js';

/** Between two former names of one gene. */
const FORMER_SEPARATOR = '|';

/**
 * @typedef {Object} GeneNames
 * @property {string[]} ids - Each gene's Ensembl id, in the file's order
 * @property {string[]} symbols - The name in use; a gene of several ids has a row for each
 * @property {string[][]} former - The names it had before
 * @property {{genes: number, former: number}} counts
 */

/**
 * The gene names of a file in the library's form; null of a file that holds none.
 *
 * @param {Uint8Array} content
 * @returns {GeneNames|null}
 */
export function parseGeneNames(content) {
  const table = columnsOfTable(textOfContent(content), [['id', 'symbol', 'former']]);
  if (table === null) return null;
  const [ids, symbols, names] = table.columns;
  const former = names.map(before => (before === '' ? [] : before.split(FORMER_SEPARATOR)));
  return { ids, symbols, former, counts: { genes: ids.length, former: new Set(former.flat()).size } };
}

/**
 * @typedef {Object} Orthologs
 * @property {string[]} human - Each pair's human symbol, in the file's order
 * @property {string[]} humanId - Its Ensembl id, or empty
 * @property {string[]} mouse - Its mouse symbol
 * @property {string[]} mouseId - Its Ensembl id, or empty
 * @property {Uint16Array} sources - How many of the table's sources give the pair
 * @property {{pairs: number, human: number, mouse: number}} counts
 */

/**
 * The orthologs of a file in the library's form; null of a file that holds none.
 *
 * @param {Uint8Array} content
 * @returns {Orthologs|null}
 */
export function parseOrthologs(content) {
  const table = columnsOfTable(textOfContent(content), [['human', 'human_id', 'mouse', 'mouse_id', 'sources']]);
  if (table === null) return null;
  const [human, humanId, mouse, mouseId, sources] = table.columns;
  return {
    human,
    humanId,
    mouse,
    mouseId,
    sources: Uint16Array.from(sources, Number),
    counts: { pairs: human.length, human: new Set(human).size, mouse: new Set(mouse).size },
  };
}
