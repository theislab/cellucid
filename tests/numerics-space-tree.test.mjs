/**
 * The space tree, its Barnes-Hut sums and its nearest points
 * (`assets/js/numerics/space-tree.js`, `programs/space-tree.js`,
 * `programs/layout-neighbors.js`): what ForceAtlas2's repulsion is summed
 * on, and what a layout's kept share counts.
 *
 * - The codes: the cells' bits interleaved, the box's far face in its last
 *   cells, every code 0 where the points are at one place.
 * - The tree of planted points (uniform, in groups, at one place, halving
 *   towards a corner, a point in every cell of the first levels), in 2D and
 *   3D, with leaves of 1 point to the recipe's, however the order is cut into ranges:
 *   its leaves cut the order, each inner node is more than a leaf and the
 *   run of its two children or more, sides and masses are theirs, and no
 *   node lies past the slots its bounds count.
 * - The sums: at θ = 0 the direct sum in the order, bit for bit; at any θ
 *   those of a tree written out from the definition; a point never pushed by
 *   a node that holds it; the same bits however the order is cut; the error
 *   falling with θ.
 * - The program: rows with no place, a tree smaller than the one before it
 *   in the same buffers, one of more nodes than there is room for, what is
 *   refused, nothing made by a call.
 * - The nearest: each node's box its points' least and greatest values;
 *   every point's `k` nearest those of a search of every pair, an equal
 *   distance to the smaller row, whatever the tree's leaves, levels and cut
 *   and on sets made to tie and to round at the cells' faces; points at one
 *   place measured a few at a time, not a pair each; the program's lists by
 *   row, −1 past the points there are and for a row with no place, which no
 *   list names; what it refuses.
 *
 * The same bits on gangs, transports and engines: the program's examples
 * (`numerics-programs.test.mjs` and the determinism specs).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { runInline } from '../assets/js/numerics/engine/inline.js';
import { LAYOUT_NEIGHBORS, examplePositions } from '../assets/js/numerics/programs/layout-neighbors.js';
import { SPACE_TREE, exampleHalvings } from '../assets/js/numerics/programs/space-tree.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import {
  LINKS, NONE, TREE_LEAF_POINTS, TREE_LEVELS, barnesHutSums, boxNodes, boxStride, boxTopNodes, mortonCode, nearestInTree, nodeStride, nodesOfRange, rowPlaced,
  sumTopNodes, treeBox,
} from '../assets/js/numerics/space-tree.js';
import { arraysMade } from './helpers/arrays-made.mjs';

/** A node's links, and where its values lie (`space-tree.js`, "A node"). */
const [SKIP, DOWN, START, END] = [0, 1, 2, 3];
const [MASS, SIDE2, CENTRE] = [0, 1, 2];

/** Planted positions, by name: `dim` values a point. */
const PLANTED = {
  'uniform': (rng, n, dim) => Float64Array.from({ length: n * dim }, () => rng.unit() * 1000 - 500),
  'in groups, far from the origin': (rng, n, dim) => {
    const centres = Float64Array.from({ length: 6 * dim }, () => rng.unit() * 50 + 1e6);
    return Float64Array.from({ length: n * dim }, (_, t) => centres[(Math.floor(t / dim) % 6) * dim + (t % dim)] + rng.unit());
  },
  'many at one place': (rng, n, dim) => Float64Array.from({ length: n * dim }, (_, t) => (Math.floor(t / dim) % 3 === 0 ? 7 : rng.unit() * 10)),
  'halving towards a corner': (rng, n, dim) => Float64Array.from({ length: n * dim }, (_, t) => 2 ** -((Math.floor(t / dim) % 40) / 2) * (1 + (t % dim))),
  'a point in every cell of the first levels': (rng, n, dim) => {
    const cells = dim === 2 ? 16 : 6;
    return Float64Array.from({ length: n * dim }, (_, t) => {
      const i = Math.floor(t / dim) % cells ** dim;
      return Math.floor(i / cells ** (t % dim)) % cells + 0.5 * rng.unit();
    });
  },
  'all at one place': (rng, n, dim) => new Float64Array(n * dim).fill(-4),
};

/** The tree of `positions` (every row placed), its order cut into ranges of `width` positions, in buffers of exactly the slots its bounds count. */
function treeOf(positions, masses, { dim, levels = TREE_LEVELS[dim], leafPoints, width }) {
  const n = masses.length;
  const extremes = [];
  for (let axis = 0; axis < dim; axis++) {
    const values = Array.from({ length: n }, (_, i) => positions[i * dim + axis]);
    extremes.push(Math.min(...values), Math.max(...values));
  }
  const box = treeBox(extremes, 0, dim, levels);
  const code = Uint32Array.from({ length: n }, (_, i) => mortonCode(positions, i, dim, levels, box, 0));
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => code[a] - code[b] || a - b);
  const codes = Uint32Array.from(order, i => code[i]);
  const points = Float64Array.from({ length: n * dim }, (_, t) => positions[order[Math.floor(t / dim)] * dim + (t % dim)]);
  const inOrder = Float64Array.from(order, i => masses[i]);
  const ranges = Math.ceil(n / width);
  const first = new Int32Array(n);
  const facts = [...box, ranges * levels];
  for (let u = 0; u < ranges; u++) facts.push(facts[facts.length - 1] + nodesOfRange(codes, n, dim, levels, leafPoints, width, u, first, null, null, null, null, null, 0, 0));
  const used = facts[facts.length - 1];
  assert.ok(used - ranges * levels < 2 * n, 'fewer nodes than two a point');
  const nodes = new Float64Array(used * nodeStride(dim)).fill(NaN);
  const links = new Int32Array(used * LINKS).fill(-7);
  for (let u = 0; u < ranges; u++) nodesOfRange(codes, n, dim, levels, leafPoints, width, u, first, nodes, links, points, inOrder, facts, 0, box.length);
  sumTopNodes(nodes, links, ranges * levels, dim, box, 0);
  const root = first[0] < 0 ? -1 - first[0] : ranges * levels + first[0];
  // Each node's box, range by range from where its nodes begin, then the front.
  const boxes = new Float64Array(used * boxStride(dim)).fill(NaN);
  for (let u = 0; u < ranges; u++) boxNodes(links, points, dim, boxes, facts[box.length + u], facts[box.length + u + 1]);
  boxTopNodes(links, boxes, ranges * levels, dim);
  return { nodes, links, root, points, masses: inOrder, codes, box, n, used, front: ranges * levels, boxes, rows: Int32Array.from(order) };
}

/** The direct sums over the points in order. */
function directSums(points, masses, dim) {
  const sums = new Float64Array(points.length);
  for (let p = 0; p < masses.length; p++) {
    for (let q = 0; q < masses.length; q++) {
      const d = [0, 1, 2].map(axis => (axis < dim ? points[p * dim + axis] - points[q * dim + axis] : 0));
      const d2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
      if (!(d2 > 0)) continue;
      const push = masses[q] / d2;
      for (let axis = 0; axis < dim; axis++) sums[p * dim + axis] += push * d[axis];
    }
  }
  return sums;
}

/** The sums of a tree written out from the definition: cells split while they hold more than a leaf, a node with one child that child. */
function definedSums({ points, masses, codes, box, n }, { dim, levels, leafPoints, theta }) {
  const build = (level, members) => {
    if (members.length > leafPoints && level < levels) {
      const parts = new Map();
      for (const p of members) {
        const cell = Math.floor(codes[p] / 2 ** (dim * (levels - level - 1)));
        if (!parts.has(cell)) parts.set(cell, []);
        parts.get(cell).push(p);
      }
      if (parts.size === 1) return build(level + 1, members);
      const children = [...parts.entries()].sort((a, b) => a[0] - b[0]).map(([, part]) => build(level + 1, part));
      return finish(members, box[3] / 2 ** level, children);
    }
    let shared = level;
    while (shared < levels && new Set(members.map(p => Math.floor(codes[p] / 2 ** (dim * (levels - shared - 1))))).size === 1) shared++;
    const together = members.every(p => points.subarray(p * dim, p * dim + dim).every((x, axis) => x === points[members[0] * dim + axis]));
    return finish(members, together ? 0 : box[3] / 2 ** shared, null);
  };
  const finish = (members, side, children) => {
    const mass = members.reduce((sum, p) => sum + masses[p], 0);
    const centre = Array.from({ length: dim }, (_, axis) => members.reduce((sum, p) => sum + masses[p] * (points[p * dim + axis] - box[axis]), 0) / mass + box[axis]);
    return { members: new Set(members), side, children, mass, centre };
  };
  const root = build(0, Array.from({ length: n }, (_, p) => p));
  const sums = new Float64Array(points.length);
  const add = (p, at, mass) => {
    let d2 = 0;
    for (let axis = 0; axis < dim; axis++) d2 += (points[p * dim + axis] - at[axis]) ** 2;
    if (d2 > 0) for (let axis = 0; axis < dim; axis++) sums[p * dim + axis] += (mass * (points[p * dim + axis] - at[axis])) / d2;
  };
  const visit = (p, node) => {
    const d = Math.hypot(...node.centre.map((c, axis) => points[p * dim + axis] - c));
    if (!node.members.has(p) && node.side < theta * d) add(p, node.centre, node.mass);
    else if (node.children !== null) for (const child of node.children) visit(p, child);
    else for (const q of node.members) add(p, points.subarray(q * dim, q * dim + dim), masses[q]);
  };
  for (let p = 0; p < n; p++) visit(p, root);
  return sums;
}

const sumsOf = (tree, dim, theta) => {
  const sums = new Float64Array(tree.points.length);
  barnesHutSums(tree.nodes, tree.links, tree.root, tree.points, tree.masses, dim, theta, 0, tree.n, sums);
  return sums;
};
const massesOf = (rng, n) => Float64Array.from({ length: n }, () => 1 + rng.below(40));

test('a code is its cells\' bits interleaved, the far face in the last cells, 0 where the points are at one place', () => {
  const rng = makeStream(3);
  for (const dim of [2, 3]) {
    const levels = TREE_LEVELS[dim];
    const box = treeBox([-2, 6, 1, 5, 0, 3], 0, dim, levels);
    assert.equal(box[3], 8);
    const last = 2 ** levels - 1;
    for (let round = 0; round < 500; round++) {
      const cells = Array.from({ length: dim }, () => rng.below(last + 1));
      const position = Float64Array.from(cells, (cell, axis) => [-2, 1, 0][axis] + ((cell + 0.5) * 8) / 2 ** levels);
      let code = 0;
      for (let level = levels - 1; level >= 0; level--) for (const cell of cells) code = code * 2 + (Math.floor(cell / 2 ** level) % 2);
      assert.equal(mortonCode(position, 0, dim, levels, box, 0), code);
    }
    const corner = Float64Array.of(6, 9, 8);
    assert.equal(mortonCode(corner, 0, dim, levels, box, 0), 2 ** (dim * levels) - 1);
    const flat = treeBox([4, 4, 4, 4, 4, 4], 0, dim, levels);
    assert.equal(mortonCode(Float64Array.of(4, 4, 4), 0, dim, levels, flat, 0), 0);
    assert.ok(treeBox([Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity], 0, dim, levels).every(Number.isFinite), 'no point: a box of finite numbers');
  }
  assert.deepEqual([[1, 2], [NaN, 0], [1, Infinity], [-Infinity, NaN]].map(row => rowPlaced(Float64Array.from(row), 0, 2)), [true, false, false, false]);
});

for (const dim of [2, 3]) {
  test(`${dim}D: every node is the run of its children, sided and weighed as they are, in the slots its bounds count`, () => {
    const rng = makeStream(dim);
    for (const [name, plant] of Object.entries(PLANTED)) {
      for (const [n, leafPoints, levels] of [[1, TREE_LEAF_POINTS], [9, 8], [400, TREE_LEAF_POINTS], [400, 8], [400, 1], [301, 4], [300, 2, 2]]) {
        const positions = plant(rng, n, dim);
        const masses = massesOf(rng, n);
        for (const width of [1, 7, 64, n]) {
          const what = `${name}, ${n} points, leaves of ${leafPoints}, ranges of ${width}`;
          const deepest = levels ?? TREE_LEVELS[dim];
          const tree = treeOf(positions, masses, { dim, leafPoints, levels: deepest, width });
          const { nodes, links } = tree;
          const at = (id, link) => links[id * LINKS + link];
          const value = (id, which) => nodes[id * nodeStride(dim) + which];
          let covered = 0;
          let visited = 0;
          // A walk down every node, in order, by the links alone.
          for (let id = tree.root; id !== NONE;) {
            assert.ok(id >= 0 && id < tree.used && ++visited <= tree.used, what);
            const [start, end] = [at(id, START), at(id, END)];
            assert.equal(start, at(id, DOWN) === NONE ? covered : start, what);
            let mass = 0;
            for (let p = start; p < end; p++) mass += tree.masses[p];
            assert.equal(value(id, MASS), mass, what);
            let low = 0;
            while (low < deepest && Math.floor(tree.codes[start] / 2 ** (dim * (deepest - low - 1))) === Math.floor(tree.codes[end - 1] / 2 ** (dim * (deepest - low - 1)))) low++;
            for (let axis = 0; axis < dim; axis++) {
              let sum = 0;
              for (let p = start; p < end; p++) sum += tree.masses[p] * (tree.points[p * dim + axis] - tree.box[axis]);
              assert.ok(Math.abs(value(id, CENTRE + axis) - (tree.box[axis] + sum / mass)) <= 1e-12 * (tree.box[3] + Math.abs(tree.box[axis])), what);
            }
            if (at(id, DOWN) === NONE) {
              assert.ok(end - start <= leafPoints || tree.codes[start] === tree.codes[end - 1], what);
              const together = Array.from({ length: (end - start) * dim }, (_, t) => tree.points[start * dim + t] === tree.points[start * dim + (t % dim)]).every(Boolean);
              assert.equal(value(id, SIDE2), together ? 0 : (tree.box[3] / 2 ** low) ** 2, what);
              covered = end;
              id = at(id, SKIP);
              continue;
            }
            assert.ok(end - start > leafPoints, what);
            assert.equal(value(id, SIDE2), (tree.box[3] / 2 ** low) ** 2, what);
            let run = start;
            let children = 0;
            for (let child = at(id, DOWN); child !== at(id, SKIP); child = at(child, SKIP)) {
              assert.equal(at(child, START), run, what);
              run = at(child, END);
              children++;
            }
            assert.equal(run, end, what);
            assert.ok(children >= 2 && children <= 2 ** dim, what);
            id = at(id, DOWN);
          }
          assert.equal(covered, n, what);
        }
      }
    }
  });

  test(`${dim}D: θ = 0 is the direct sum bit for bit, and any θ the sums of the tree the definition gives`, () => {
    const rng = makeStream(10 + dim);
    for (const [name, plant] of Object.entries(PLANTED)) {
      const n = 220;
      const positions = plant(rng, n, dim);
      const masses = massesOf(rng, n);
      for (const leafPoints of [1, 8, TREE_LEAF_POINTS]) {
        const tree = treeOf(positions, masses, { dim, leafPoints, width: 13 });
        const direct = directSums(tree.points, tree.masses, dim);
        assert.deepEqual(sumsOf(tree, dim, 0), direct, name);
        // Past 1/√dim the size rule alone would let a node that holds the point stand for it.
        for (const theta of [0.5, 1.2, 4]) {
          const sums = sumsOf(tree, dim, theta);
          const defined = definedSums(tree, { dim, levels: TREE_LEVELS[dim], leafPoints, theta });
          const size = Math.max(...defined.map(Math.abs), Number.MIN_VALUE);
          for (let t = 0; t < sums.length; t++) assert.ok(Math.abs(sums[t] - defined[t]) <= 1e-9 * size, `${name}, θ ${theta}, leaves of ${leafPoints}: ${sums[t]} against ${defined[t]}`);
        }
      }
    }
  });

  test(`${dim}D: the sums are the same bits however the order is cut into ranges`, () => {
    const rng = makeStream(20 + dim);
    for (const [name, plant] of Object.entries(PLANTED)) {
      const positions = plant(rng, 500, dim);
      const masses = massesOf(rng, 500);
      const [whole, ...cut] = [500, 1, 9, 100].map(width => sumsOf(treeOf(positions, masses, { dim, leafPoints: 8, width }), dim, 0.9));
      for (const sums of cut) assert.deepEqual(sums, whole, name);
    }
  });
}

test('the error falls with θ', () => {
  const rng = makeStream(31);
  const positions = PLANTED['in groups, far from the origin'](rng, 1500, 2);
  const tree = treeOf(positions, massesOf(rng, 1500), { dim: 2, leafPoints: 8, width: 24 });
  const direct = directSums(tree.points, tree.masses, 2);
  const errors = [1.2, 0.8, 0.4, 0.1].map(theta => {
    const sums = sumsOf(tree, 2, theta);
    let off = 0;
    let size = 0;
    for (let t = 0; t < sums.length; t++) {
      off += (sums[t] - direct[t]) ** 2;
      size += direct[t] ** 2;
    }
    return Math.sqrt(off / size);
  });
  for (let t = 1; t < errors.length; t++) assert.ok(errors[t] < errors[t - 1], `${errors}`);
  assert.ok(errors[0] < 0.05 && errors[3] < 1e-3, `${errors}`);
});

test('the program: a row with no place is NaN and pushes none, and a tree reads nothing of the one before it', () => {
  const rng = makeStream(41);
  const [rows, dim] = [600, 2];
  const params = { dim, theta: 1.2, levels: 16, leafPoints: 8 };
  const masses = massesOf(rng, rows);
  const many = PLANTED.uniform(rng, rows, dim);
  // Most rows lose their place, so the second tree is far smaller than the buffers the first left.
  const few = Float64Array.from(many, (x, t) => (Math.floor(t / dim) % 20 === 0 ? x : NaN));
  const positions = Float64Array.from([...many, ...few, ...many]);
  const { outputs } = runInline(SPACE_TREE, { params: { ...params, snapshots: 3 }, inputs: { positions, masses }, guard: true });
  const alone = [many, few, many].flatMap(snapshot => [...runInline(SPACE_TREE, { params: { ...params, snapshots: 1 }, inputs: { positions: snapshot, masses } }).outputs.sums]);
  assert.deepEqual([...outputs.sums], alone);
  for (let i = 0; i < rows; i++) {
    const row = outputs.sums.subarray((rows + i) * dim, (rows + i + 1) * dim);
    assert.equal(row.every(Number.isNaN), i % 20 !== 0);
  }
  const kept = Array.from({ length: rows / 20 }, (_, k) => k * 20);
  const only = runInline(SPACE_TREE, { params: { ...params, snapshots: 1 }, inputs: { positions: Float64Array.from(kept.flatMap(i => [...many.subarray(i * dim, (i + 1) * dim)])), masses: Float64Array.from(kept, i => masses[i]) } }).outputs.sums;
  assert.deepEqual(kept.flatMap(i => [...outputs.sums.subarray((rows + i) * dim, (rows + i + 1) * dim)]), [...only]);
});

test('the program: a tree of more nodes than there is room for has leaves twice as large, until it fits', () => {
  const positions = Float64Array.from(exampleHalvings(110));
  const masses = massesOf(makeStream(44), positions.length / 2);
  const run = leafPoints => runInline(SPACE_TREE, { params: { dim: 2, theta: 1.2, levels: TREE_LEVELS[2], leafPoints, snapshots: 1 }, inputs: { positions, masses }, guard: true });
  const asked = run(TREE_LEAF_POINTS);
  const larger = [2, 4, 8].map(times => run(times * TREE_LEAF_POINTS)).find(({ summary }) => summary.nodes === asked.summary.nodes);
  assert.ok(larger !== undefined, 'the tree of leaves two, four or eight times as large');
  assert.deepEqual(asked.outputs.sums, larger.outputs.sums);
  // The slots the definition counts for it at the leaves asked for: more than the program has room for.
  const { used, front } = treeOf(positions, masses, { dim: 2, leafPoints: TREE_LEAF_POINTS, width: 100 });
  assert.ok(used - front > 2 * asked.summary.nodes, `${used - front} nodes with the leaves asked for, ${asked.summary.nodes} made`);
});

test('points of no mass push nothing, and points at one place cost a visit each, not a pair each', () => {
  const rng = makeStream(45);
  for (const dim of [2, 3]) {
    const n = 400;
    const positions = PLANTED.uniform(rng, n, dim);
    const masses = massesOf(rng, n);
    // A group of no mass, far off: every node of it weighs 0, so its centre is a number and it adds 0.
    const away = Float64Array.from({ length: 60 * dim }, () => 5e4 + rng.unit());
    const tree = treeOf(Float64Array.from([...positions, ...away]), Float64Array.from([...masses, ...new Float64Array(60)]), { dim, leafPoints: 8, width: 50 });
    const alone = treeOf(positions, masses, { dim, leafPoints: 8, width: 50 });
    // Exactly: the direct sums over the others. Whole nodes of no mass, at θ 1.2: each a number that adds 0.
    const exact = sumsOf(tree, dim, 0);
    const placeOf = new Map(Array.from({ length: n }, (_, p) => [alone.masses[p] + ':' + [...alone.points.subarray(p * dim, (p + 1) * dim)].join(), p]));
    const own = sumsOf(alone, dim, 0);
    let checked = 0;
    for (let p = 0; p < tree.n; p++) {
      const at = placeOf.get(tree.masses[p] + ':' + [...tree.points.subarray(p * dim, (p + 1) * dim)].join());
      if (tree.masses[p] === 0 || at === undefined) continue;
      for (let axis = 0; axis < dim; axis++) assert.ok(Math.abs(exact[p * dim + axis] - own[at * dim + axis]) <= 1e-12 * Math.max(1, Math.abs(own[at * dim + axis])), `${dim}D`);
      checked++;
    }
    assert.equal(checked, n);
    assert.ok(sumsOf(tree, dim, 1.2).every(Number.isFinite), `${dim}D: every sum a number`);
    // A centre that were not a number would keep every node above the group from ever standing for its points.
    for (let id = 0; id < tree.used; id++) {
      if (tree.links[id * LINKS + END] === 0) continue;
      for (let axis = 0; axis < dim; axis++) assert.ok(Number.isFinite(tree.nodes[id * nodeStride(dim) + CENTRE + axis]), `${dim}D: node ${id}'s centre`);
    }
    // Every point at one place: one leaf, one visit a point.
    const together = treeOf(new Float64Array(5000 * dim).fill(3), new Float64Array(5000).fill(2), { dim, leafPoints: 8, width: 100 });
    const flat = new Float64Array(5000 * dim);
    assert.equal(barnesHutSums(together.nodes, together.links, together.root, together.points, together.masses, dim, 0, 0, 5000, flat), 5000);
    assert.ok(flat.every(value => value === 0));
  }
});

test('the program refuses what is no tree, each by its rule', () => {
  const inputs = { positions: new Float64Array(8), masses: new Float64Array(4) };
  const run = change => () => runInline(SPACE_TREE, { params: { dim: 2, theta: 1, levels: 16, leafPoints: 8, snapshots: 1, ...change }, inputs });
  for (const [change, code] of [
    [{ dim: 4 }, 'space-tree-dimensions'],
    [{ levels: 17 }, 'space-tree-levels'],
    [{ levels: 0 }, 'space-tree-levels'],
    [{ leafPoints: 0 }, 'space-tree-leaf-points'],
    [{ theta: -1 }, 'space-tree-theta'],
    [{ theta: NaN }, 'space-tree-theta'],
    [{ snapshots: 0 }, 'space-tree-snapshots'],
    [{ snapshots: 2 }, 'space-tree-positions-length'],
  ]) {
    assert.throws(run(change), { code }, JSON.stringify(change));
  }
});

test('a range\'s nodes, the front\'s sums and the walk make no array', () => {
  const rng = makeStream(51);
  const tree = treeOf(PLANTED.uniform(rng, 900, 2), massesOf(rng, 900), { dim: 2, leafPoints: 8, width: 100 });
  const first = new Int32Array(tree.n);
  const sums = new Float64Array(tree.points.length);
  assert.deepEqual(arraysMade(() => 'the tree', () => {
    nodesOfRange(tree.codes, tree.n, 2, 16, 8, 100, 3, first, null, null, null, null, null, 0, 0);
    sumTopNodes(tree.nodes, tree.links, tree.front, 2, tree.box, 0);
    barnesHutSums(tree.nodes, tree.links, tree.root, tree.points, tree.masses, 2, 1.2, 0, tree.n, sums);
  }), {});
});

/** Planted positions a search of the nearest must not be misled by, by name: `dim` values a point. */
const NEAREST_PLANTED = {
  ...PLANTED,
  // Values a quarter apart: many distances are equal, so the smaller row must win them.
  'on a coarse grid': (rng, n, dim) => Float64Array.from({ length: n * dim }, () => rng.below(24) / 4),
  // Values a few units in the last place apart, far from the origin: their cells' faces are where rounding put them.
  'a few ulps apart, far from the origin': (rng, n, dim) => Float64Array.from({ length: n * dim }, () => 4096 + rng.below(9) * 2 ** -40),
};

/** Each point's `k` nearest other points by squared distance summed by axis, an equal distance to the smaller row: rows of `k`, −1 past the others. */
function bruteNearest(positions, n, dim, k) {
  const near = new Int32Array(n * k).fill(NONE);
  for (let i = 0; i < n; i++) {
    const others = [];
    for (let j = 0; j < n; j++) {
      if (j === i || !rowPlaced(positions, j, dim) || !rowPlaced(positions, i, dim)) continue;
      let d = 0;
      for (let axis = 0; axis < dim; axis++) d += (positions[j * dim + axis] - positions[i * dim + axis]) ** 2;
      others.push([d, j]);
    }
    others.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    others.slice(0, k).forEach(([, j], s) => { near[i * k + s] = j; });
  }
  return near;
}

/** Every point's `k` nearest by `nearestInTree`, by row, and the walks' work. */
function treeNearest(tree, dim, k) {
  const near = new Int32Array(tree.n * k);
  const distance = new Float64Array(k);
  let work = 0;
  for (let p = 0; p < tree.n; p++) work += nearestInTree(tree.links, tree.boxes, tree.root, tree.points, tree.rows, dim, k, p, tree.n, near, tree.rows[p] * k, distance);
  return { near, work };
}

for (const dim of [2, 3]) {
  test(`${dim}D: each node's box is its points' least and greatest value on each axis`, () => {
    const rng = makeStream(60 + dim);
    for (const [name, plant] of Object.entries(NEAREST_PLANTED)) {
      for (const [leafPoints, width] of [[1, 9], [8, 64], [TREE_LEAF_POINTS, 400]]) {
        const tree = treeOf(plant(rng, 400, dim), massesOf(rng, 400), { dim, leafPoints, width });
        for (let id = 0; id < tree.used; id++) {
          const [start, end] = [tree.links[id * LINKS + START], tree.links[id * LINKS + END]];
          if (end === 0) continue;
          for (let axis = 0; axis < dim; axis++) {
            const values = Array.from({ length: end - start }, (_, t) => tree.points[(start + t) * dim + axis]);
            assert.equal(tree.boxes[id * boxStride(dim) + axis], Math.min(...values), `${name}, node ${id}`);
            assert.equal(tree.boxes[id * boxStride(dim) + dim + axis], Math.max(...values), `${name}, node ${id}`);
          }
        }
      }
    }
  });

  test(`${dim}D: every point's k nearest are a search of every pair's, an equal distance to the smaller row, whatever the tree's leaves, levels and cut`, () => {
    const rng = makeStream(70 + dim);
    const n = 260;
    for (const [name, plant] of Object.entries(NEAREST_PLANTED)) {
      const positions = plant(rng, n, dim);
      const masses = massesOf(rng, n);
      for (const k of [1, 6, 17, n - 1, n + 4]) {
        const expected = bruteNearest(positions, n, dim, k);
        for (const [leafPoints, levels, width] of [[TREE_LEAF_POINTS, TREE_LEVELS[dim], 64], [1, TREE_LEVELS[dim], 7], [2, 2, n], [8, 3, 13]]) {
          const tree = treeOf(positions, masses, { dim, leafPoints, levels, width });
          assert.deepEqual(treeNearest(tree, dim, k).near, expected, `${name}, k ${k}, leaves of ${leafPoints}, ${levels} levels, ranges of ${width}`);
        }
      }
    }
  });
}

test('points at one place are measured a few at a time, not a pair each', () => {
  for (const dim of [2, 3]) {
    const rng = makeStream(81);
    const n = 6000;
    // Every point but a few at one place: their nearest are each other, by row.
    const positions = Float64Array.from({ length: n * dim }, (_, t) => (Math.floor(t / dim) < 40 ? rng.unit() * 10 : 3));
    const tree = treeOf(positions, massesOf(rng, n), { dim, leafPoints: 8, width: 100 });
    const k = 5;
    const { near, work } = treeNearest(tree, dim, k);
    assert.deepEqual(near.subarray(100 * k, 101 * k), Int32Array.of(40, 41, 42, 43, 44), `${dim}D: a point at the place`);
    assert.deepEqual(near.subarray(40 * k, 41 * k), Int32Array.of(41, 42, 43, 44, 45), `${dim}D: the first point at the place`);
    assert.ok(work < (n * n) / 50, `${dim}D: the walks measured ${work} points and nodes, against ${n * n} pairs`);
  }
});

test('the program: each row\'s k nearest by row, −1 past the others there are; a row with no place has none and is in no list', () => {
  const rng = makeStream(91);
  const planted = [[2, 700, 9], [3, 400, 4], [2, 3, 5], [3, 1, 2]].map(([dim, rows, k]) => [dim, rows, k, examplePositions(rng, { rows, dim, unplaced: rows > 3 ? [0, 7, rows - 1] : [1], together: Math.min(rows, 30) })]);
  // Points whose tree has more nodes than there is room for: its leaves grow, its answers do not change.
  const halving = Float32Array.from(exampleHalvings(110));
  for (const [dim, rows, k, positions] of [...planted, [2, halving.length / 2, 6, halving]]) {
    const { outputs, summary } = runInline(LAYOUT_NEIGHBORS, { params: { k, dim }, inputs: { positions }, guard: true });
    assert.deepEqual(outputs.near, bruteNearest(positions, rows, dim, k), `${dim}D, ${rows} rows, k ${k}`);
    const unplaced = Array.from({ length: rows }, (_, i) => i).filter(i => !rowPlaced(positions, i, dim));
    assert.equal(summary.placed, rows - unplaced.length);
    for (const i of unplaced) {
      assert.ok(outputs.near.subarray(i * k, (i + 1) * k).every(j => j === NONE), `row ${i} has no list`);
      assert.ok(!outputs.near.includes(i), `row ${i} is in no list`);
    }
  }
});

test('the program refuses what is no layout, each by its rule', () => {
  const run = params => () => runInline(LAYOUT_NEIGHBORS, { params, inputs: { positions: new Float32Array(8) } });
  for (const [params, code] of [
    [{ k: 0, dim: 2 }, 'layout-neighbors-k'],
    [{ k: 1.5, dim: 2 }, 'layout-neighbors-k'],
    [{ k: 3, dim: 4 }, 'layout-neighbors-dimensions'],
    [{ k: 3, dim: 1 }, 'layout-neighbors-dimensions'],
    [{ k: 3, dim: 3 }, 'layout-neighbors-layout-length'],
  ]) {
    assert.throws(run(params), { code }, JSON.stringify(params));
  }
});

test('the boxes and the search make no array', () => {
  const rng = makeStream(95);
  const tree = treeOf(PLANTED.uniform(rng, 900, 3), massesOf(rng, 900), { dim: 3, leafPoints: 8, width: 100 });
  const near = new Int32Array(900 * 7);
  const distance = new Float64Array(7);
  assert.deepEqual(arraysMade(() => 'the boxes and the search', () => {
    boxNodes(tree.links, tree.points, 3, tree.boxes, tree.front, tree.used);
    boxTopNodes(tree.links, tree.boxes, tree.front, 3);
    for (let p = 0; p < 900; p++) nearestInTree(tree.links, tree.boxes, tree.root, tree.points, tree.rows, 3, 7, p, 900, near, tree.rows[p] * 7, distance);
  }), {});
});
