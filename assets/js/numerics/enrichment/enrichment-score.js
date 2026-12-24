/**
 * @fileoverview The enrichment score of a set in a ranking (Subramanian et
 * al. 2005, as fgsea's `calcGseaStat` takes it), its leading edge and the
 * running sum a plot draws.
 *
 * The running sum goes up at each gene of the set by its share of the set's
 * weight and down at every other gene by one over their number. The score is
 * the farther of its highest and lowest points from 0, with its sign, and 0
 * where the two are as far. A set is its places in the ranking
 * (`ranking.js` `placesOfSet`: ascending, 0 the first gene) and holds fewer
 * genes than the ranking. The sum turns only at the set's genes, so it is
 * walked over them alone: after a gene lies a high point, before it a low
 * one. A set whose genes all weigh 0 goes up by one over its size at each.
 *
 * @module numerics/enrichment/enrichment-score
 */

/**
 * The score of the first `size` places of `places`.
 *
 * @param {ArrayLike<number>} places - Ascending
 * @param {number} size
 * @param {ArrayLike<number>} weights - The ranking's, by place (`ranking.js`)
 * @returns {number} In [−1, 1]
 */
export function enrichmentScore(places, size, weights) {
  let sum = 0;
  for (let i = 0; i < size; i++) sum += weights[places[i]];
  const others = weights.length - size;
  const even = sum === 0;
  if (even) sum = size;
  let held = 0;
  let highest = -Infinity;
  let lowest = Infinity;
  for (let i = 0; i < size; i++) {
    const weight = even ? 1 : weights[places[i]];
    held += weight;
    const after = held / sum - (places[i] - i) / others;
    const before = after - weight / sum;
    if (after > highest) highest = after;
    if (before < lowest) lowest = before;
  }
  return highest === -lowest ? 0 : highest > -lowest ? highest : lowest;
}

/**
 * A set's running sum at its turning points, as fgsea's
 * `plotEnrichmentData`: from (0, 0), the points before and after each of its
 * genes, to (genes + 1, 0). A gene of place p lies at p + 1.
 *
 * @param {ArrayLike<number>} places - Ascending
 * @param {ArrayLike<number>} weights - The ranking's, by place
 * @returns {{ at: Float64Array, sum: Float64Array }}
 */
export function runningSum(places, weights) {
  const size = places.length;
  const others = weights.length - size;
  let whole = 0;
  for (let i = 0; i < size; i++) whole += weights[places[i]];
  const even = whole === 0;
  if (even) whole = size;
  const at = new Float64Array(2 * size + 2);
  const sum = new Float64Array(2 * size + 2);
  let held = 0;
  for (let i = 0; i < size; i++) {
    const weight = even ? 1 : weights[places[i]];
    held += weight;
    const after = held / whole - (places[i] - i) / others;
    at[2 * i + 1] = places[i];
    sum[2 * i + 1] = after - weight / whole;
    at[2 * i + 2] = places[i] + 1;
    sum[2 * i + 2] = after;
  }
  at[2 * size + 1] = weights.length + 1;
  return { at, sum };
}

/**
 * The genes of a set that make its score, the farthest from the middle of
 * the ranking first: those up to the highest point of the running sum for a
 * score above 0, those from its lowest point on for one below 0, none for 0.
 *
 * @param {ArrayLike<number>} places - Ascending
 * @param {ArrayLike<number>} weights - The ranking's, by place
 * @returns {Int32Array} Places
 */
export function leadingEdge(places, weights) {
  const { sum } = runningSum(places, weights);
  const size = places.length;
  const score = enrichmentScore(places, size, weights);
  if (score === 0) return new Int32Array(0);
  // The first gene at the point: its high one lies after it, its low one before.
  let turn = 0;
  while (sum[2 * turn + (score > 0 ? 2 : 1)] !== score) turn++;
  if (score > 0) return Int32Array.from({ length: turn + 1 }, (_, i) => places[i]);
  return Int32Array.from({ length: size - turn }, (_, i) => places[size - 1 - i]);
}
