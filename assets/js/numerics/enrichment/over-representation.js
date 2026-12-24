/**
 * @fileoverview The p-value of over-representation: the probability that a
 * list drawn at random from the background holds at least as many genes of
 * a set as the list does, the hypergeometric distribution's upper tail (the
 * one-sided Fisher's exact test, as fgsea's `fora`).
 *
 * The tail is a sum of positive terms from the largest it holds, each made
 * from the one before by the exact ratio of neighbours, so a p-value keeps
 * its digits as far down as a double reaches.
 *
 * @module numerics/enrichment/over-representation
 */

import { exp } from '../det-math.js';
import { hypergeometricLogProbability } from '../special.js';

/**
 * @param {number} overlap - The genes of the list in the set
 * @param {number} set - The genes of the set in the background
 * @param {number} list - The genes of the list, all in the background
 * @param {number} background - The genes a list could hold
 * @returns {number} P(at least `overlap`), in [0, 1]
 */
export function overRepresentationP(overlap, set, list, background) {
  const most = Math.min(set, list);
  if (overlap <= Math.max(0, set + list - background)) return 1;
  if (overlap > most) return 0;
  const neither = background - set - list;
  // The largest term of the tail: the distribution's mode, or the overlap past it.
  const mode = Math.floor(((set + 1) * (list + 1)) / (background + 2));
  const from = Math.max(overlap, mode);
  let sum = 1;
  let term = 1;
  for (let x = from; x < most; x++) {
    term *= ((set - x) * (list - x)) / ((x + 1) * (neither + x + 1));
    const next = sum + term;
    if (next === sum) break;
    sum = next;
  }
  term = 1;
  for (let x = from; x > overlap; x--) {
    term *= (x * (neither + x)) / ((set - x + 1) * (list - x + 1));
    const next = sum + term;
    if (next === sum) break;
    sum = next;
  }
  return Math.min(1, exp(hypergeometricLogProbability(from, list, set, background)) * sum);
}
