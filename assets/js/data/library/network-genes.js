/**
 * A network's pairs over the genes of a dataset: the one rule of every
 * method that scores by a network (Enrichment on a result's genes, Compute's
 * activity on a matrix's), a leaf but for that rule's own part, since a
 * method's kernel is made of it.
 *
 * Two genes of the network can be one gene of the data. The pair then counts
 * once, with the weight of the one that counts (`same-gene.js`); decoupler
 * refuses a pair listed twice.
 */

import { countsInstead } from './same-gene.js';

/**
 * @typedef {Object} NetworkOnGenes
 * @property {string[]} names - The pathways or regulators, in the file's order
 * @property {Int32Array} source - A pair a place: its source, as numbered in `names`
 * @property {Int32Array} gene - Its target, a place among the data's genes
 * @property {Float64Array} weight
 * @property {Int32Array} listed - How many targets were read of each source, found or not
 */

/**
 * @param {{source: ReadonlyArray<string>, target: ReadonlyArray<string>, weight: ArrayLike<number>}} network - `network.js` `Network`
 * @param {ReadonlyMap<string, number>} placeOf - The network's genes found, to their places in `genes` (`gene-match.js` `placesOf`)
 * @param {ReadonlyArray<string>} genes - The data's, by the names shown
 * @param {{top?: number|null}} [read] - `top`: the first pairs of each source alone are read, found or not (null: every one)
 * @returns {NetworkOnGenes}
 */
export function networkOnGenes({ source, target, weight }, placeOf, genes, { top = null } = {}) {
  const names = [...new Set(source)];
  const numberOf = new Map(names.map((name, s) => [name, s]));
  const listed = new Int32Array(names.length);
  /** The row of the file each pair is read from, by its source and gene. @type {Map<number, number>} */
  const rows = new Map();
  target.forEach((name, row) => {
    const s = /** @type {number} */ (numberOf.get(source[row]));
    if (listed[s] === top) return;
    listed[s]++;
    const gene = placeOf.get(name);
    if (gene === undefined) return;
    const pair = s * genes.length + gene;
    const held = rows.get(pair);
    if (held === undefined || countsInstead(name, target[held], genes[gene])) rows.set(pair, row);
  });
  const pairs = [...rows];
  return {
    names, listed,
    source: Int32Array.from(pairs, ([pair]) => Math.floor(pair / genes.length)),
    gene: Int32Array.from(pairs, ([pair]) => pair % genes.length),
    weight: Float64Array.from(pairs, ([, row]) => weight[row]),
  };
}
