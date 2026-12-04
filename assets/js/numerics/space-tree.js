/**
 * @fileoverview A space-partition tree over points in 2D (a quadtree) or 3D
 * (an octree), and the Barnes–Hut sum over it (Barnes & Hut 1986, "A
 * hierarchical O(N log N) force-calculation algorithm", Nature 324,
 * doi:10.1038/324446a0), written from the paper: ForceAtlas2's repulsion,
 * on a tree made again from every iteration's positions
 * (`programs/space-tree.js` has the calls).
 *
 * **The order.** A point's cell `levels` halvings below the points' box (a
 * cube at the box's least corner, as wide as its widest side) is its Morton
 * code, and the points are ordered by code, equal codes by the smaller row:
 * one answer however it is sorted. A row with a value that is not finite
 * has no place and is not in the tree.
 *
 * **The nodes.** A node is a run of the order that shares its codes' first
 * levels. It is a **leaf** when it holds `leafPoints` points or fewer, or
 * when its points share every level; else an **inner** node, whose children
 * part at the next level. A node with one child is that child, so every
 * inner node has two children or more: at most one fewer inner nodes than
 * leaves, and at most as many leaves as points, so `2 · points` slots hold
 * any tree. The leaves cut the order, so whoever walks a run of it finds
 * every node that starts there from the codes alone, going from leaf to
 * leaf (`nodesOfRange`).
 *
 * **Where a node lies.** Ranges of the order are units of `width` points.
 * An inner node that ends past the range it starts in lies in the range's
 * own slots at the front: such nodes all hold the two positions either side
 * of the range's end, so they are nested, one a level at most, and `levels`
 * slots a range hold them. Every other node lies behind, range after range,
 * at places the ranges' counts give. A range therefore sums every node of
 * its own but those at the front, from children it made itself, and one
 * pass over the front sums the rest (`sumTopNodes`).
 *
 * **A node.** In `nodes`, `nodeStride(dim)` values: its mass, its cell's
 * side squared, its centre of mass. In `links`, `LINKS` integers: the node
 * after its subtree (`SKIP`), its first child (`DOWN`; `NONE` for a leaf),
 * and its run (`START`, `END`). A walk needs no stack: down, or past. The
 * side is that of the least cell its points share, and 0 for a leaf whose
 * points are all at one place, which used whole is exact.
 *
 * **The sum** at a point is `Σ m_q (x − x_q) / |x − x_q|²` over the other
 * points: the kernel `1 / d` along the direction, ForceAtlas2's, its own
 * mass and factor left to the caller. A node that does not hold the point
 * stands for its points when its side is under `θ` times the distance to its
 * centre. A node that holds it never does: with `θ` past `1 / √dim` the
 * rule alone would let a point push itself. Points at one place do not push
 * each other. With `θ = 0` the sum is the direct one, term by term in the
 * tree's order.
 *
 * Arithmetic is `+ − × ÷`, comparisons and integers, every sum in one
 * order, and nothing here makes an array, so a unit of a program runs it.
 *
 * @module numerics/space-tree
 */

/** Halvings of the box, by dimension: a code fills 32 bits at most (16 · 2, 10 · 3). A layout's recipe records them. */
export const TREE_LEVELS = Object.freeze({ 2: 16, 3: 10 });

/** Points of a leaf at most (measured: developer doc 40). A layout's recipe records it. */
export const TREE_LEAF_POINTS = 16;

/** No node: the end of a walk, a leaf's first child, the root of a tree of no point. */
export const NONE = -1;

/** The integers of a node, and which is which. */
export const LINKS = 4;
const SKIP = 0;
const DOWN = 1;
const START = 2;
const END = 3;

/** Where a node's values lie: its mass, its side squared, then its centre, one value an axis. */
const MASS = 0;
const SIDE2 = 1;
const CENTRE = 2;

/** The values of a node. */
export const nodeStride = dim => CENTRE + dim;

/** The values of a tree's box: its least corner (3), its side, and the cells of the deepest level a unit of length. */
export const TREE_BOX = 5;
const BOX_SIDE = 3;
const BOX_SCALE = 4;

/**
 * The tree's box from each axis's least and greatest placed value. Where
 * no point is placed, or all are at one place, its scale is 0 and every
 * code 0; so too where the side is too small for its inverse.
 *
 * @param {ArrayLike<number>} extremes - `[least, greatest]` of each axis in turn, from `at`
 * @param {number} at
 * @param {number} dim
 * @param {number} levels
 * @returns {number[]} `TREE_BOX` finite numbers
 */
export function treeBox(extremes, at, dim, levels) {
  const box = [0, 0, 0, 0, 0];
  for (let axis = 0; axis < dim; axis++) {
    const least = extremes[at + 2 * axis];
    const greatest = extremes[at + 2 * axis + 1];
    if (!(greatest >= least)) continue;
    box[axis] = least;
    if (greatest - least > box[BOX_SIDE]) box[BOX_SIDE] = greatest - least;
  }
  const scale = box[BOX_SIDE] > 0 ? 2 ** levels / box[BOX_SIDE] : 0;
  if (Number.isFinite(scale)) box[BOX_SCALE] = scale;
  return box;
}

/** Whether row `i` is finite throughout: whether the point has a place. */
export function rowPlaced(positions, i, dim) {
  let finite = 0;
  for (let axis = 0; axis < dim; axis++) finite += positions[i * dim + axis] - positions[i * dim + axis];
  return finite === 0;
}

/** The cell of a value on one axis: the box's far face belongs to the last cell. */
function cellOf(x, least, scale, last) {
  const cell = Math.floor((x - least) * scale);
  return cell > last ? last : cell;
}

/** The low 16 bits of `v`, one to every second bit. */
function spreadBy2(v) {
  let x = (v | (v << 8)) & 0x00ff00ff;
  x = (x | (x << 4)) & 0x0f0f0f0f;
  x = (x | (x << 2)) & 0x33333333;
  return (x | (x << 1)) & 0x55555555;
}

/** The low 10 bits of `v`, one to every third bit. */
function spreadBy3(v) {
  let x = (v | (v << 16)) & 0x030000ff;
  x = (x | (x << 8)) & 0x0300f00f;
  x = (x | (x << 4)) & 0x030c30c3;
  return (x | (x << 2)) & 0x09249249;
}

/**
 * The Morton code of placed row `i`: its cells' bits interleaved, the first
 * axis's highest within a level.
 *
 * @param {ArrayLike<number>} positions
 * @param {number} i
 * @param {number} dim
 * @param {number} levels
 * @param {ArrayLike<number>} box - `treeBox`'s values
 * @param {number} at - Where they begin
 * @returns {number} An integer of `[0, 2^(dim · levels))`
 */
export function mortonCode(positions, i, dim, levels, box, at) {
  const last = 2 ** levels - 1;
  const scale = box[at + BOX_SCALE];
  const row = i * dim;
  const a = cellOf(positions[row], box[at], scale, last);
  const b = cellOf(positions[row + 1], box[at + 1], scale, last);
  if (dim === 2) return ((spreadBy2(a) << 1) | spreadBy2(b)) >>> 0;
  const c = cellOf(positions[row + 2], box[at + 2], scale, last);
  return (spreadBy3(a) << 2) | (spreadBy3(b) << 1) | spreadBy3(c);
}

/** Leading zeros the exclusive-or of two codes has when they share `level` levels. */
const zerosOf = (dim, levels, level) => 32 - dim * (levels - level);

/** The levels two codes share. */
function sharedLevels(a, b, dim, levels) {
  const zeros = Math.clz32(a ^ b);
  return zeros === 32 ? levels : Math.floor((zeros - 32 + dim * levels) / dim);
}

/** The first position past `q`, up to `to`, whose code shares fewer leading bits than `zeros` with `q`'s: by doubling steps, then halves. */
function runEnd(codes, q, to, zeros) {
  const code = codes[q];
  let low = q + 1;
  let high = low;
  let step = 1;
  while (high < to && Math.clz32(code ^ codes[high]) >= zeros) {
    low = high + 1;
    step *= 2;
    high = q + step;
  }
  if (high > to) high = to;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (Math.clz32(code ^ codes[middle]) >= zeros) low = middle + 1;
    else high = middle;
  }
  return low;
}

/**
 * Whether a leaf starts at position `q`: whether the node of `q` and the
 * position before it, where their codes part, holds more than a leaf.
 */
function leafStartsAt(codes, q, placed, dim, levels, leafPoints) {
  if (q === 0) return true;
  const shared = sharedLevels(codes[q - 1], codes[q], dim, levels);
  if (shared === levels) return false;
  const zeros = zerosOf(dim, levels, shared);
  let from = q - 1;
  let to = q + 1;
  while (to - from <= leafPoints && from > 0 && Math.clz32(codes[q] ^ codes[from - 1]) >= zeros) from--;
  while (to - from <= leafPoints && to < placed && Math.clz32(codes[q] ^ codes[to]) >= zeros) to++;
  return to - from > leafPoints;
}

/** The node that starts first at position `q` in a walk, from what `nodesOfRange` counted there and where each range's nodes begin. */
function nodeAt(first, q, placed, width, begins, at) {
  if (q >= placed) return NONE;
  const counted = first[q];
  return counted < 0 ? -1 - counted : (begins[at + Math.floor(q / width)] | 0) + counted;
}

/**
 * The nodes that start in range `unit` of the order (positions
 * `[unit · width, (unit + 1) · width)`), in a walk's order.
 *
 * Counted (`nodes` null): each start's first node is written to `first`, as
 * the nodes of the range before it, or `−1 − slot` where it lies at the
 * front. Written, once every range is counted: each node's links and side,
 * and its mass and centre but for those at the front (`sumTopNodes`).
 * Answers the nodes of the range behind the front.
 *
 * @param {Uint32Array} codes - The placed points', in order
 * @param {number} placedCount - The placed points
 * @param {number} dim
 * @param {number} levels
 * @param {number} leafPoints
 * @param {number} rangeWidth - The positions of a range
 * @param {number} rangeIndex - Which range
 * @param {Int32Array} first
 * @param {Float64Array|null} nodes
 * @param {Int32Array|null} links
 * @param {ArrayLike<number>|null} points - The placed points, in order
 * @param {ArrayLike<number>|null} masses - Theirs, in order
 * @param {ArrayLike<number>|null} facts - The box at `boxAt`, where each range's nodes begin at `beginsAt`
 * @param {number} boxAt
 * @param {number} beginsAt
 * @returns {number}
 */
export function nodesOfRange(codes, placedCount, dim, levels, leafPoints, rangeWidth, rangeIndex, first, nodes, links, points, masses, facts, boxAt, beginsAt) {
  // Counts that reach a unit as a call's arguments are doubles, and a loop indexed by a double runs about half as fast:
  // each is made an integer once (measured: developer doc 40).
  const placed = placedCount | 0;
  const width = rangeWidth | 0;
  const unit = rangeIndex | 0;
  const begin = facts === null ? 0 : facts[beginsAt + unit] | 0;
  const from = unit * width;
  const to = Math.min(placed, from + width);
  let front = unit * levels;
  let count = 0;
  let q = from;
  while (q < to && !leafStartsAt(codes, q, placed, dim, levels, leafPoints)) q++;
  while (q < to) {
    // The nodes that start at q, from the widest to the leaf: each the first child of the one before.
    let end = q === 0 ? placed : runEnd(codes, q, placed, zerosOf(dim, levels, sharedLevels(codes[q - 1], codes[q], dim, levels) + 1));
    let opened = NONE;
    let widest = true;
    for (;;) {
      const shared = sharedLevels(codes[q], codes[end - 1], dim, levels);
      const leaf = end - q <= leafPoints || shared === levels;
      const atFront = !leaf && end > to;
      if (nodes === null) {
        if (widest) first[q] = atFront ? -1 - front : count;
      } else {
        const id = atFront ? front : begin + count;
        if (opened !== NONE) links[opened * LINKS + DOWN] = id;
        const link = id * LINKS;
        links[link + SKIP] = nodeAt(first, end, placed, width, facts, beginsAt);
        links[link + DOWN] = NONE;
        links[link + START] = q;
        links[link + END] = end;
        const side = facts[boxAt + BOX_SIDE] / 2 ** shared;
        nodes[id * nodeStride(dim) + SIDE2] = side * side;
        if (leaf) sumLeaf(nodes, id, dim, points, masses, q, end, facts, boxAt);
        opened = id;
      }
      widest = false;
      if (atFront) front++;
      else count++;
      if (leaf) break;
      end = runEnd(codes, q, end, zerosOf(dim, levels, shared + 1));
    }
    q = end;
  }
  if (nodes !== null) {
    // The range's own slots it leaves empty say so, so no node of an earlier tree is read there.
    for (; front < (unit + 1) * levels; front++) links[front * LINKS + END] = 0;
    // Children lie after their parent, so from the last node back each finds its children summed.
    for (let id = begin + count - 1; id >= begin; id--) {
      if (links[id * LINKS + DOWN] !== NONE) sumChildren(nodes, links, id, dim, facts, boxAt);
    }
  }
  return count;
}

/**
 * The masses and centres of the nodes at the front (`ranges · levels`
 * slots), from the last back, each from its children.
 *
 * @param {Float64Array} nodes
 * @param {Int32Array} links
 * @param {number} slots
 * @param {number} dim
 * @param {ArrayLike<number>} box - At `at`
 * @param {number} at
 */
export function sumTopNodes(nodes, links, slots, dim, box, at) {
  for (let id = slots - 1; id >= 0; id--) if (links[id * LINKS + END] > 0) sumChildren(nodes, links, id, dim, box, at);
}

/** A node's mass, and its centre from the sums of mass times offset from the box's corner, where a layout far from the origin loses no digit. */
function placeNode(nodes, id, dim, mass, w0, w1, w2, box, at) {
  const node = id * nodeStride(dim);
  // Points of no mass push nothing: their node's mass is 0, wherever its centre.
  const per = mass > 0 ? 1 / mass : 0;
  nodes[node + MASS] = mass;
  nodes[node + CENTRE] = box[at] + w0 * per;
  nodes[node + CENTRE + 1] = box[at + 1] + w1 * per;
  if (dim === 3) nodes[node + CENTRE + 2] = box[at + 2] + w2 * per;
}

/** A leaf's sums over its points in order; its side is 0, and its centre the place itself, where they are all at one. */
function sumLeaf(nodes, id, dim, points, masses, start, end, box, at) {
  let mass = 0;
  let w0 = 0;
  let w1 = 0;
  let w2 = 0;
  let together = true;
  for (let p = start; p < end; p++) {
    const m = masses[p];
    mass += m;
    w0 += m * (points[p * dim] - box[at]);
    w1 += m * (points[p * dim + 1] - box[at + 1]);
    if (dim === 3) w2 += m * (points[p * dim + 2] - box[at + 2]);
    for (let axis = 0; axis < dim; axis++) if (points[p * dim + axis] !== points[start * dim + axis]) together = false;
  }
  placeNode(nodes, id, dim, mass, w0, w1, w2, box, at);
  if (!together) return;
  const node = id * nodeStride(dim);
  nodes[node + SIDE2] = 0;
  for (let axis = 0; axis < dim; axis++) nodes[node + CENTRE + axis] = points[start * dim + axis];
}

/** An inner node's sums over its children in order. */
function sumChildren(nodes, links, id, dim, box, at) {
  let mass = 0;
  let w0 = 0;
  let w1 = 0;
  let w2 = 0;
  const past = links[id * LINKS + SKIP];
  for (let child = links[id * LINKS + DOWN]; child !== past; child = links[child * LINKS + SKIP]) {
    const node = child * nodeStride(dim);
    const m = nodes[node + MASS];
    mass += m;
    w0 += m * (nodes[node + CENTRE] - box[at]);
    w1 += m * (nodes[node + CENTRE + 1] - box[at + 1]);
    if (dim === 3) w2 += m * (nodes[node + CENTRE + 2] - box[at + 2]);
  }
  placeNode(nodes, id, dim, mass, w0, w1, w2, box, at);
}

/**
 * The Barnes–Hut sum (the module overview) at each placed point of
 * positions `[from, to)` of the order, into `[from · dim, to · dim)` of
 * `sums`. Answers the nodes it looked at and the points it summed one by
 * one: the walk's work, the same on any gang.
 *
 * @param {Float64Array} nodes
 * @param {Int32Array} links
 * @param {number} rootNode
 * @param {ArrayLike<number>} points - In order
 * @param {ArrayLike<number>} masses - In order
 * @param {number} dim
 * @param {number} theta
 * @param {number} firstPosition
 * @param {number} endPosition
 * @param {Float64Array} sums
 * @returns {number}
 */
export function barnesHutSums(nodes, links, rootNode, points, masses, dim, theta, firstPosition, endPosition, sums) {
  // Integers, as `nodesOfRange` makes its counts.
  const root = rootNode | 0;
  const from = firstPosition | 0;
  const to = endPosition | 0;
  const three = dim === 3;
  const stride = nodeStride(dim);
  // A node's places written as numbers: the loop runs a fifth faster than with the names, which it reads through the
  // module's scope (measured: developer doc 40). Values: 0 mass, 1 side squared, 2… centre; links: 0 skip, 1 down,
  // 2 start, 3 end; −1 no node.
  const theta2 = theta * theta;
  let work = 0;
  for (let p = from; p < to; p++) {
    const x = points[p * dim];
    const y = points[p * dim + 1];
    const z = three ? points[p * dim + 2] : 0;
    let sx = 0;
    let sy = 0;
    let sz = 0;
    let id = root;
    while (id !== -1) {
      work++;
      const node = id * stride;
      const link = id * 4;
      const dx = x - nodes[node + 2];
      const dy = y - nodes[node + 3];
      const dz = three ? z - nodes[node + 4] : 0;
      const d2 = dx * dx + dy * dy + dz * dz;
      // The size first, so the run is read only where the node would stand for its points.
      if (nodes[node + 1] < theta2 * d2 && (p < links[link + 2] || p >= links[link + 3])) {
        const push = nodes[node] / d2;
        sx += push * dx;
        sy += push * dy;
        if (three) sz += push * dz;
        id = links[link];
        continue;
      }
      const down = links[link + 1];
      if (down !== -1) {
        id = down;
        continue;
      }
      id = links[link];
      const start = links[link + 2];
      const end = links[link + 3];
      // A leaf at one place that holds the point holds nothing that pushes it.
      if (nodes[node + 1] === 0 && p >= start && p < end) continue;
      work += end - start;
      for (let q = start; q < end; q++) {
        const ex = x - points[q * dim];
        const ey = y - points[q * dim + 1];
        const ez = three ? z - points[q * dim + 2] : 0;
        const e2 = ex * ex + ey * ey + ez * ez;
        if (!(e2 > 0)) continue;
        const push = masses[q] / e2;
        sx += push * ex;
        sy += push * ey;
        if (three) sz += push * ez;
      }
    }
    sums[p * dim] = sx;
    sums[p * dim + 1] = sy;
    if (three) sums[p * dim + 2] = sz;
  }
  return work;
}
