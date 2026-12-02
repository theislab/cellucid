/**
 * The oracles of the shortest paths (`assets/js/numerics/programs/shortest-paths.js`),
 * for tests only:
 *
 * - `heapDistances`: Dijkstra's search with a binary heap of lazy entries
 *   (a vertex pushed again when its distance falls, a stale entry skipped
 *   when popped), each path summed in float64 from the source outwards,
 *   the float32 lengths added in turn. That is the program's arithmetic, so
 *   its distances are the program's bits, whatever order either takes the
 *   vertices in.
 * - `floydWarshallDistances`: every pair by Floyd and Warshall's
 *   recurrence. It sums a path in another association, so it gives the
 *   program's bits only where every sum is exact (lengths that are small
 *   multiples of a power of two).
 *
 * The graph is a sparse matrix in rows: `indptr`, `indices`, `data`, its
 * entries before `indptr[n]`.
 */

/**
 * Every vertex's distance from `source`, `Infinity` where no path reaches.
 *
 * @param {{indptr: Int32Array, indices: Int32Array, data: Float32Array}} graph
 * @param {number} source
 * @returns {Float64Array}
 */
export function heapDistances({ indptr, indices, data }, source) {
  const n = indptr.length - 1;
  const dist = new Float64Array(n).fill(Infinity);
  const done = new Uint8Array(n);
  /** @type {number[]} */
  const keys = [];
  /** @type {number[]} */
  const vertices = [];
  const push = (key, vertex) => {
    let i = keys.length;
    keys.push(key);
    vertices.push(vertex);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (keys[parent] <= key) break;
      keys[i] = keys[parent];
      vertices[i] = vertices[parent];
      i = parent;
    }
    keys[i] = key;
    vertices[i] = vertex;
  };
  const pop = () => {
    const key = keys[0];
    const vertex = vertices[0];
    const lastKey = /** @type {number} */ (keys.pop());
    const lastVertex = /** @type {number} */ (vertices.pop());
    if (keys.length > 0) {
      let i = 0;
      for (;;) {
        let child = 2 * i + 1;
        if (child >= keys.length) break;
        if (child + 1 < keys.length && keys[child + 1] < keys[child]) child++;
        if (keys[child] >= lastKey) break;
        keys[i] = keys[child];
        vertices[i] = vertices[child];
        i = child;
      }
      keys[i] = lastKey;
      vertices[i] = lastVertex;
    }
    return [key, vertex];
  };
  dist[source] = 0;
  push(0, source);
  while (keys.length > 0) {
    const [d, v] = pop();
    if (done[v]) continue;
    done[v] = 1;
    for (let e = indptr[v]; e < indptr[v + 1]; e++) {
      const reached = d + data[e];
      if (reached < dist[indices[e]]) {
        dist[indices[e]] = reached;
        push(reached, indices[e]);
      }
    }
  }
  return dist;
}

/**
 * Every pair's distance, row `i` the distances from vertex `i`.
 *
 * @param {{indptr: Int32Array, indices: Int32Array, data: Float32Array}} graph
 * @returns {Float64Array} n × n
 */
export function floydWarshallDistances({ indptr, indices, data }) {
  const n = indptr.length - 1;
  const dist = new Float64Array(n * n).fill(Infinity);
  for (let i = 0; i < n; i++) {
    dist[i * n + i] = 0;
    for (let e = indptr[i]; e < indptr[i + 1]; e++) dist[i * n + indices[e]] = Math.min(dist[i * n + indices[e]], data[e]);
  }
  for (let k = 0; k < n; k++) {
    for (let i = 0; i < n; i++) {
      const toK = dist[i * n + k];
      if (toK === Infinity) continue;
      for (let j = 0; j < n; j++) {
        const through = toK + dist[k * n + j];
        if (through < dist[i * n + j]) dist[i * n + j] = through;
      }
    }
  }
  return dist;
}
