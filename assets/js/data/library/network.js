/**
 * The library's kind `network`: which target genes a pathway or a regulator
 * acts on, and how strongly (`source`, `target`, `weight`, and in some
 * networks `padj`), a tab-separated table. A person's own is read into that
 * form by `own-network.js`.
 */

import { columnsOfTable, textOfContent } from './table-text.js';

/** The columns of a network, in their order, and those of one with p-values. */
export const NETWORK_COLUMNS = Object.freeze(['source', 'target', 'weight']);
export const NETWORK_COLUMNS_WITH_P = Object.freeze([...NETWORK_COLUMNS, 'padj']);

/**
 * @typedef {Object} Network
 * @property {string[]} source - Each pair's pathway or regulator, in the file's order
 * @property {string[]} target - Its target gene
 * @property {Float64Array} weight - Its weight; its sign is the direction
 * @property {Float64Array|null} padj - Its adjusted p-value, where the network has them
 * @property {{sources: number, genes: number, edges: number}} counts
 */

/**
 * The network of a file in the library's form; null of a file that is none.
 *
 * @param {Uint8Array} content
 * @returns {Network|null}
 */
export function parseNetwork(content) {
  const table = columnsOfTable(textOfContent(content), [NETWORK_COLUMNS, NETWORK_COLUMNS_WITH_P]);
  if (table === null) return null;
  const [source, target, weight, padj = null] = table.columns;
  return {
    source,
    target,
    weight: Float64Array.from(weight, Number),
    padj: padj === null ? null : Float64Array.from(padj, Number),
    counts: { sources: new Set(source).size, genes: new Set(target).size, edges: source.length },
  };
}
