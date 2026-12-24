/**
 * Which of two names counts where a library file has two for one gene of the
 * data (one as it is called now, one as it was before: `gene-match.js`): the
 * one rule of every method that takes a number a gene from a file, a
 * network's weights (`network-genes.js`) and a cell type model's
 * (`app/compute/kernels/celltypist.js`). A leaf with no imports, since a
 * method's kernel is made of it.
 *
 * It is the name the data has: the one a reader that knows exact names alone
 * takes, as decoupler and CellTypist do. Where neither is, the one listed
 * first counts.
 */

/**
 * @param {string} name - A gene as the file calls it
 * @param {string} held - What the file calls the gene that counts so far, listed before
 * @param {string} gene - What the data calls the gene both are
 * @returns {boolean} Whether `name` counts in its place
 */
export function countsInstead(name, held, gene) {
  return name === gene && held !== gene;
}
