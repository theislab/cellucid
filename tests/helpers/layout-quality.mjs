/**
 * How well a layout keeps the neighbours of the space it was made from,
 * computed here from every pair of cells so a test needs no other library:
 * - trustworthiness (Venna & Kaski 2001), as scikit-learn's
 *   `sklearn.manifold.trustworthiness` defines it: a layout loses for every
 *   cell among another's `k` nearest in the layout that is not among its `k`
 *   nearest in the space, by how far down the space's order it is;
 * - the kept share: of each cell's `k` nearest in the space, the share
 *   among its `k` nearest in the layout;
 * - t-SNE's objective, the KL divergence of a layout under the affinities P.
 * The kept share and the KL are the embedding references' measures
 * (`scripts/generate-embedding-reference.py` `kept_share`, `tsne_kl`), with
 * the same neighbours: squared distances summed column by column in
 * float64, equal distances to the smaller cell.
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

/**
 * Each cell's `k` nearest other cells, nearest first (equal distances to the
 * smaller index), by squared distance over `d` values a row: `n` rows of
 * `k`.
 *
 * @param {ArrayLike<number>} values
 * @param {number} n
 * @param {number} d
 * @param {number} k
 * @returns {Int32Array}
 */
export function nearestNeighbours(values, n, d, k) {
  return nearestWithDistances(values, n, d, k).indices;
}

/**
 * `nearestNeighbours` with each neighbour's squared distance beside it
 * (`squared`, the same `n` rows of `k`), as a neighbors result's distances
 * are made from them.
 *
 * @param {ArrayLike<number>} values
 * @param {number} n
 * @param {number} d
 * @param {number} k
 * @returns {{ indices: Int32Array, squared: Float64Array }}
 */
export function nearestWithDistances(values, n, d, k) {
  if (!(k >= 1 && k < n)) throw new RangeError(`${k} neighbours of ${n} cells`);
  const out = new Int32Array(n * k);
  const squared = new Float64Array(n * k);
  const best = new Float64Array(k);
  const who = new Int32Array(k);
  for (let i = 0; i < n; i++) {
    let held = 0;
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      let sum = 0;
      for (let t = 0; t < d; t++) {
        const difference = values[i * d + t] - values[j * d + t];
        sum += difference * difference;
      }
      // j only grows, so an equal distance never displaces a held cell.
      if (held === k && !(sum < best[k - 1])) continue;
      let at = held < k ? held++ : k - 1;
      while (at > 0 && best[at - 1] > sum) {
        best[at] = best[at - 1];
        who[at] = who[at - 1];
        at--;
      }
      best[at] = sum;
      who[at] = j;
    }
    out.set(who, i * k);
    squared.set(best, i * k);
  }
  return { indices: out, squared };
}

/**
 * The kept share: of each cell's neighbours in the space (`neighbours`, `k`
 * a cell), how many are among its `k` nearest in the layout, over every
 * cell's `k`.
 *
 * @param {ArrayLike<number>} neighbours - `n` rows of `k`
 * @param {number} k
 * @param {ArrayLike<number>} positions - `n` rows of `dim`
 * @param {number} dim
 * @returns {number}
 */
export function keptShare(neighbours, k, positions, dim) {
  const n = neighbours.length / k;
  if (positions.length !== n * dim) throw new RangeError(`a layout of ${positions.length / dim} cells for neighbours of ${n}`);
  const inLayout = nearestNeighbours(positions, n, dim, k);
  const mark = new Int32Array(n).fill(-1);
  let kept = 0;
  for (let i = 0; i < n; i++) {
    for (let at = 0; at < k; at++) mark[neighbours[i * k + at]] = i;
    for (let at = 0; at < k; at++) if (mark[inLayout[i * k + at]] === i) kept++;
  }
  return kept / (n * k);
}

/**
 * The KL divergence of a layout (`dim` values a cell) under t-SNE's joint
 * affinities `P` (a sparse graph whose entries sum to about 1): the sum of
 * `p log(p / q)` with `q = w / Z`, `w = 1 / (1 + d²)` and `Z` the sum of `w`
 * over every pair of distinct cells. An affinity of 0 adds 0, the limit of
 * `p log p`.
 *
 * @param {{indptr: ArrayLike<number>, indices: ArrayLike<number>, data: ArrayLike<number>}} P
 * @param {ArrayLike<number>} positions
 * @param {number} dim
 * @returns {number}
 */
export function tsneKL(P, positions, dim) {
  const n = P.indptr.length - 1;
  const squared = (i, j) => {
    let sum = 0;
    for (let t = 0; t < dim; t++) {
      const difference = positions[i * dim + t] - positions[j * dim + t];
      sum += difference * difference;
    }
    return sum;
  };
  let z = 0;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (j !== i) z += 1 / (1 + squared(i, j));
  let entropy = 0;
  let attraction = 0;
  let mass = 0;
  for (let i = 0; i < n; i++) {
    for (let e = P.indptr[i]; e < P.indptr[i + 1]; e++) {
      const p = P.data[e];
      if (p === 0) continue;
      entropy += p * Math.log(p);
      attraction += p * Math.log1p(squared(i, P.indices[e]));
      mass += p;
    }
  }
  return entropy + attraction + Math.log(z) * mass;
}
