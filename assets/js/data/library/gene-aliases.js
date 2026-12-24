/**
 * The library's tables of common names: `gene-aliases`, every name a gene of
 * an organism goes by beside its symbol (`PD-1`, `CD20`, `HER2`), with its
 * full name. Several genes may have one of these names, so they find the gene
 * a person writes (`common-names.js`), who is told of all of them, and never
 * the genes of a library file (`gene-match.js`).
 */

import { columnsOfTable, textOfContent } from './table-text.js';

/** Between two names of one gene. */
const NAME_SEPARATOR = '|';

/**
 * @typedef {Object} GeneAliases
 * @property {string[]} symbols - Each gene's symbol, once, in the file's order
 * @property {string[]} names - Its full name: "programmed cell death 1"
 * @property {string[][]} aliases - Every other name of it
 * @property {{genes: number, aliases: number}} counts - `aliases`: how many names there are beside the symbols, each once
 */

/**
 * The common names of a file in the library's form; null of a file that holds none.
 *
 * @param {Uint8Array} content
 * @returns {GeneAliases|null}
 */
export function parseGeneAliases(content) {
  const table = columnsOfTable(textOfContent(content), [['symbol', 'name', 'aliases']]);
  if (table === null) return null;
  const [symbols, names, others] = table.columns;
  const aliases = others.map(each => (each === '' ? [] : each.split(NAME_SEPARATOR)));
  return { symbols, names, aliases, counts: { genes: symbols.length, aliases: new Set(aliases.flat()).size } };
}
