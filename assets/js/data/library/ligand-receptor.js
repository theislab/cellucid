/**
 * The library's kind `ligand-receptor`: which ligand binds which receptor, a
 * tab-separated table of gene names (`ligand`, `receptor`). A partner that is
 * a complex is its parts' genes with `_` between them. A person's own is read
 * into that form by `own-ligand-receptor.js`.
 */

import { columnsOfTable, textOfContent } from './table-text.js';

/** The columns of a table of pairs, in their order. */
export const PAIR_COLUMNS = Object.freeze(['ligand', 'receptor']);

/** The genes of a partner: one, or the parts of a complex. @param {string} partner @returns {string[]} */
export function partsOfPartner(partner) {
  return partner.split('_');
}

/**
 * @typedef {Object} LigandReceptorPairs
 * @property {string[]} ligand - Each pair's ligand, in the file's order: a gene, or a complex's genes with `_` between them
 * @property {string[]} receptor - Its receptor, written the same
 * @property {{pairs: number, genes: number, members: number}} counts - The pairs, the distinct genes among their parts, and
 *   the parts of every pair's two partners, each pair's counted
 */

/**
 * The pairs of a file in the library's form; null of a file that holds none.
 *
 * @param {Uint8Array} content
 * @returns {LigandReceptorPairs|null}
 */
export function parseLigandReceptor(content) {
  const table = columnsOfTable(textOfContent(content), [PAIR_COLUMNS]);
  if (table === null) return null;
  const [ligand, receptor] = table.columns;
  const members = [...ligand, ...receptor].flatMap(partsOfPartner);
  return { ligand, receptor, counts: { pairs: ligand.length, genes: new Set(members).size, members: members.length } };
}
