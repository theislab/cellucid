/**
 * @fileoverview Disjoint sets over the vertices `0 … n − 1`, in arrays the
 * caller holds: what a spanning tree (Kruskal's) and a count of connected
 * parts join vertices with.
 *
 * A set is named by its root. `parent[v]` is `v`'s parent (a root is its
 * own), `size[r]` the vertices under root `r`. A find halves the path it
 * walks (each vertex on it points to its grandparent), and a join hangs the
 * smaller set under the larger, equal sizes under the smaller root, so which
 * vertex roots a set is a function of the joins made and their order alone:
 * the same in every engine and on any number of cores. Nothing is
 * allocated: a program holds the arrays as its own buffers, and a find or a
 * join in a hot loop makes nothing.
 *
 * Pure: importable in Node, a worker and the page.
 *
 * @module numerics/union-find
 */

/**
 * Every vertex of `0 … n − 1` a set of its own.
 *
 * @param {Int32Array} parent - At least `n` long
 * @param {Int32Array} size - At least `n` long
 * @param {number} n
 */
export function unionFindReset(parent, size, n) {
  for (let v = 0; v < n; v++) {
    parent[v] = v;
    size[v] = 1;
  }
}

/**
 * The root of the set `v` is in, halving the path walked.
 *
 * @param {Int32Array} parent
 * @param {number} v
 * @returns {number}
 */
export function unionFindRoot(parent, v) {
  let at = v;
  while (parent[at] !== at) {
    const grandparent = parent[parent[at]];
    parent[at] = grandparent;
    at = grandparent;
  }
  return at;
}

/**
 * Join the sets of `a` and `b`: the smaller under the larger, equal sizes
 * under the smaller root. False when they are one set already.
 *
 * @param {Int32Array} parent
 * @param {Int32Array} size
 * @param {number} a
 * @param {number} b
 * @returns {boolean} Whether two sets were joined
 */
export function unionFindJoin(parent, size, a, b) {
  const ra = unionFindRoot(parent, a);
  const rb = unionFindRoot(parent, b);
  if (ra === rb) return false;
  const first = size[ra] > size[rb] || (size[ra] === size[rb] && ra < rb);
  const kept = first ? ra : rb;
  const under = first ? rb : ra;
  parent[under] = kept;
  size[kept] += size[under];
  return true;
}
