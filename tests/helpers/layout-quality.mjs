/**
 * How well a layout keeps the neighbours of the space it was made from:
 * trustworthiness (Venna & Kaski 2001), as scikit-learn's
 * `sklearn.manifold.trustworthiness` defines it, computed here from every
 * pair of cells so a test needs no other library. A layout loses for every
 * cell among another's `k` nearest in the layout that is not among its `k`
 * nearest in the space, by how far down the space's order it is.
 */

/** Each cell's other cells, nearest first (equal distances by the smaller index), by squared distance over `d` values a row. */
function nearestOrder(values, n, d) {
  const order = new Array(n);
  const distance = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      let sum = 0;
      for (let t = 0; t < d; t++) {
        const difference = values[i * d + t] - values[j * d + t];
        sum += difference * difference;
      }
      distance[j] = sum;
    }
    const others = [];
    for (let j = 0; j < n; j++) if (j !== i) others.push(j);
    const key = Float64Array.from(distance);
    order[i] = Int32Array.from(others.sort((left, right) => key[left] - key[right] || left - right));
  }
  return order;
}

/**
 * Trustworthiness at `k` neighbours of the layout `positions` (`dim` values
 * a cell) for the space `latent` (`d` values a cell): 1 is best.
 *
 * @param {Float32Array} latent
 * @param {number} d
 * @param {Float32Array} positions
 * @param {number} dim
 * @param {number} k
 * @returns {number}
 */
export function trustworthiness(latent, d, positions, dim, k) {
  const n = latent.length / d;
  const inSpace = nearestOrder(latent, n, d);
  const inLayout = nearestOrder(positions, n, dim);
  const rank = new Int32Array(n);
  let penalty = 0;
  for (let i = 0; i < n; i++) {
    inSpace[i].forEach((j, at) => { rank[j] = at + 1; });
    for (let at = 0; at < k; at++) penalty += Math.max(0, rank[inLayout[i][at]] - k);
  }
  return 1 - penalty * (2 / (n * k * (2 * n - 3 * k - 1)));
}
