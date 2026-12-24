/**
 * @fileoverview What the kernel `../tsne.js` and the method's form and
 * words both read of a recipe. It imports no program, so the page's start
 * holds it without the engine; it is this method's alone, so a change of it
 * makes no other method's kept results again.
 *
 * @module app/compute/kernels/facts/tsne
 */

/** The neighbors a cell's kept share counts, in the latent and in the layout. */
export const KEPT_NEIGHBORS = 15;

/**
 * The neighbors (`n_neighbors`, the cell counted) read at `perplexity` on
 * `cells` cells: ⌊3 · perplexity⌋ + 1, at most the cells (openTSNE's `k`,
 * and the cell); from the perplexity asked.
 *
 * @param {number} perplexity
 * @param {number} cells
 */
export const perplexityNeighbors = (perplexity, cells) => Math.min(cells, Math.floor(3 * perplexity) + 1);

/** The iterations at which the divergence is estimated: every `kl_every`, and the last. */
export function divergenceIterations(params) {
  const iterations = params.early_exaggeration_iter + params.n_iter;
  const at = [];
  for (let iteration = params.kl_every; iteration < iterations; iteration += params.kl_every) at.push(iteration);
  at.push(iterations);
  return at;
}
