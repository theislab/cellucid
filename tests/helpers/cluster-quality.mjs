/**
 * What a test says of a clustering without asking the code that made it:
 * the modularity of labels on a graph, straight from its definition; the
 * adjusted Rand index of two labelings (Hubert & Arabie 1985, as
 * scikit-learn's `adjusted_rand_score`); and the subgraph a set of vertices
 * induces.
 */

/**
 * `Q = 1/2m · Σ_ij (A_ij − γ·k_i·k_j / 2m) · δ(c_i, c_j)` over the vertices
 * whose label is 0 or more, summed pair by pair as written (the strengths
 * and 2m are of those vertices' subgraph; `selfWeight` is the diagonal).
 *
 * @param {{indptr: Int32Array, indices: Int32Array, data: Float32Array}} graph
 * @param {ArrayLike<number>} labels - One a vertex; under 0: not clustered
 * @param {number} resolution
 * @param {ArrayLike<number>|null} [selfWeight]
 * @returns {number}
 */
export function modularityOf({ indptr, indices, data }, labels, resolution, selfWeight = null) {
  const n = indptr.length - 1;
  const strength = new Float64Array(n);
  let twoM = 0;
  for (let i = 0; i < n; i++) {
    if (labels[i] < 0) continue;
    for (let e = indptr[i]; e < indptr[i + 1]; e++) {
      if (labels[indices[e]] >= 0) strength[i] += data[e];
    }
    if (selfWeight !== null) strength[i] += selfWeight[i];
    twoM += strength[i];
  }
  if (twoM === 0) return 0;
  const byLabel = new Map();
  let inside = 0;
  for (let i = 0; i < n; i++) {
    if (labels[i] < 0) continue;
    byLabel.set(labels[i], (byLabel.get(labels[i]) ?? 0) + strength[i]);
    if (selfWeight !== null) inside += selfWeight[i];
    for (let e = indptr[i]; e < indptr[i + 1]; e++) {
      if (labels[indices[e]] === labels[i]) inside += data[e];
    }
  }
  let byChance = 0;
  for (const weight of byLabel.values()) byChance += weight * weight;
  return inside / twoM - (resolution * byChance) / (twoM * twoM);
}

const pairs = count => (count * (count - 1)) / 2;

/**
 * The adjusted Rand index of two labelings of the same cells: 1 for the
 * same partition, about 0 for partitions unrelated to each other.
 *
 * @param {ArrayLike<number>} left
 * @param {ArrayLike<number>} right
 * @returns {number}
 */
export function adjustedRand(left, right) {
  const both = new Map();
  const ofLeft = new Map();
  const ofRight = new Map();
  for (let i = 0; i < left.length; i++) {
    const key = `${left[i]} ${right[i]}`;
    both.set(key, (both.get(key) ?? 0) + 1);
    ofLeft.set(left[i], (ofLeft.get(left[i]) ?? 0) + 1);
    ofRight.set(right[i], (ofRight.get(right[i]) ?? 0) + 1);
  }
  const sum = counts => [...counts.values()].reduce((total, count) => total + pairs(count), 0);
  const together = sum(both);
  const expected = (sum(ofLeft) * sum(ofRight)) / pairs(left.length);
  const most = (sum(ofLeft) + sum(ofRight)) / 2;
  return most === expected ? 1 : (together - expected) / (most - expected);
}

/**
 * The subgraph `subset` (ascending vertices) induces, its vertices numbered
 * by their place in the subset.
 *
 * @param {{indptr: Int32Array, indices: Int32Array, data: Float32Array}} graph
 * @param {Int32Array} subset
 */
export function inducedGraph({ indptr, indices, data }, subset) {
  const place = new Int32Array(indptr.length - 1).fill(-1);
  subset.forEach((vertex, at) => { place[vertex] = at; });
  const rows = [0];
  const columns = [];
  const weights = [];
  for (const vertex of subset) {
    for (let e = indptr[vertex]; e < indptr[vertex + 1]; e++) {
      if (place[indices[e]] < 0) continue;
      columns.push(place[indices[e]]);
      weights.push(data[e]);
    }
    rows.push(columns.length);
  }
  return { indptr: Int32Array.from(rows), indices: Int32Array.from(columns), data: Float32Array.from(weights) };
}

/**
 * A graph from its undirected edges `[i, j, weight]`, as the kernels read
 * one: both directions stored, columns ascending.
 *
 * @param {number} n
 * @param {Array<[number, number, number]>} edges
 */
export function graphOfEdges(n, edges) {
  const rows = Array.from({ length: n }, () => new Map());
  for (const [i, j, weight] of edges) {
    rows[i].set(j, weight);
    rows[j].set(i, weight);
  }
  const indptr = new Int32Array(n + 1);
  rows.forEach((row, i) => { indptr[i + 1] = indptr[i] + row.size; });
  const indices = new Int32Array(indptr[n]);
  const data = new Float32Array(indptr[n]);
  rows.forEach((row, i) => {
    [...row.keys()].sort((left, right) => left - right).forEach((j, at) => {
      indices[indptr[i] + at] = j;
      data[indptr[i] + at] = row.get(j);
    });
  });
  return { indptr, indices, data };
}
