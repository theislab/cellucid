/**
 * @fileoverview The ranking preranked GSEA walks: the genes from the highest
 * score to the lowest, each with an integer weight, as fgsea prepares them,
 * and a gene set as its places in it.
 *
 * Integer weights make every comparison of two enrichment scores one of
 * whole numbers (`multilevel.js`), so which of two sets scores higher never
 * depends on rounding.
 *
 * @module numerics/enrichment/ranking
 */

import { pow } from '../det-math.js';
import { rankDescending } from '../order-stats.js';
import { KernelRefusal } from '../refusal.js';
import { neumaierStep } from '../scores/column-moments.js';
import { roundHalfEven } from '../scores/controls.js';

/** What a ranking's weights are scaled to sum to; rounded one by one, they sum to it within half the genes. */
export const WEIGHTS_SUM = 2 ** 30;

/**
 * The ranking of the genes by `scores`, highest first, equal scores in the
 * order given, and each gene's weight `|score|^power`, scaled by the largest
 * whole number that keeps their sum within `WEIGHTS_SUM` (a sum past it, by
 * their quotient) and rounded, a half to the even number.
 *
 * @param {ArrayLike<number>} scores - One a gene, each finite
 * @param {number} power - 1 weighs a gene by its score, 0 every gene alike
 * @returns {{ order: Int32Array, placeOf: Int32Array, weights: Int32Array, tied: number }}
 *   `order`: the gene at each place; `placeOf`: each gene's place;
 *   `weights`: by place; `tied`: the genes whose score, not 0, a gene before
 *   them has (what fgsea's warning of ties counts)
 * @throws {KernelRefusal} `enrichment-ranking-flat`: every weight is 0
 */
export function rankGenes(scores, power) {
  const genes = scores.length;
  const order = rankDescending(scores, genes, new Int32Array(genes));
  const placeOf = new Int32Array(genes);
  const sizes = new Float64Array(genes);
  let sum = 0;
  let compensation = 0;
  let tied = 0;
  for (let place = 0; place < genes; place++) {
    const score = scores[order[place]];
    placeOf[order[place]] = place;
    if (place > 0 && score !== 0 && score === scores[order[place - 1]]) tied++;
    const size = power === 1 ? Math.abs(score) : pow(Math.abs(score), power);
    sizes[place] = size;
    const next = sum + size;
    compensation += neumaierStep(sum, size, next);
    sum = next;
  }
  const quotient = WEIGHTS_SUM / (sum + compensation);
  if (!(quotient < Infinity)) throw new KernelRefusal('enrichment-ranking-flat', { genes });
  const scale = quotient > 1 ? Math.floor(quotient) : quotient;
  return { order, placeOf, weights: Int32Array.from(sizes, size => roundHalfEven(size * scale)), tied };
}

/**
 * A gene set as the places its genes have in a ranking, ascending, each
 * once.
 *
 * @param {ArrayLike<number>} genes - The set's genes as `rankGenes` was handed them; −1 for one the ranking has not
 * @param {Int32Array} placeOf - `rankGenes`'
 * @returns {Int32Array}
 */
export function placesOfSet(genes, placeOf) {
  const places = Int32Array.from(genes, gene => (gene < 0 ? -1 : placeOf[gene])).sort();
  let kept = 0;
  for (let i = 0; i < places.length; i++) {
    if (places[i] >= 0 && (kept === 0 || places[i] !== places[kept - 1])) places[kept++] = places[i];
  }
  return places.slice(0, kept);
}
