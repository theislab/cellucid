/**
 * The PAGA graph's plan (`rendering/overlays/paga/paga-plan.js`), the one
 * geometry the screen and a figure draw, on planted graphs of groups:
 *
 * - the edges drawn are exactly the record's edges of the kind chosen at or
 *   above the threshold (the connectivities, the tree, the transitions as
 *   arrows from source to target), sized and shaded by their weight;
 * - a node's area grows with its group's cells (the record's sizes, else
 *   the centroid's count), equal groups equal nodes;
 * - a category with no centroid in the view's embedding has no node, and it
 *   and its edges are counted; a group the view hides is hollow, its edges
 *   at half their opacity;
 * - the ink is the background's rule, the same as the highlight ring's
 *   light and dark;
 * - a record not aligned with its groups field, a centroid of no category,
 *   a style out of range or a kind the record lacks is refused;
 * - in 3-D the nodes are ordered back to front under a camera, equal depths
 *   in the plan's order; a flat view keeps the plan's order.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  PAGA_DEFAULT_STYLE,
  PAGA_INK,
  PAGA_NODE_OUTLINE_PX,
  createPagaNodeOrder,
  isPagaPlan,
  orderPagaNodes,
  pagaInk,
  pagaNodeDisc,
  planPagaGraph,
} from '../assets/js/rendering/overlays/paga/paga-plan.js';
import { NO_COLOR } from '../assets/js/rendering/overlays/shared/disc-program.js';
import { highlightRingColorFor } from '../assets/js/rendering/shaders/high-perf-shaders.js';

const CATEGORIES = ['Ductal', 'Ngn3 low', 'Ngn3 high', 'Pre-endocrine', 'Beta'];
const COLORS = [[200, 30, 30], [30, 200, 30], [30, 30, 200], [200, 200, 30], [30, 200, 200]];

/** A graph of the five groups: a path, two chords, a tree, and transitions along the path. */
function record() {
  return {
    n: 5,
    connectivities: {
      a: Uint32Array.from([0, 0, 1, 1, 2, 3]),
      b: Uint32Array.from([1, 2, 2, 3, 3, 4]),
      w: Float32Array.from([0.9, 0.005, 0.4, 0.01, 0.6, 1]),
    },
    tree: { a: Uint32Array.from([0, 1, 2, 3]), b: Uint32Array.from([1, 2, 3, 4]), w: Float32Array.from([0.9, 0.4, 0.6, 1]) },
    transitions: { from: Uint32Array.from([0, 1, 2, 3]), to: Uint32Array.from([1, 2, 3, 4]), w: Float32Array.from([0.5, 0.009, 0.3, 0.8]) },
  };
}

/** Centroids of a 2-D embedding: group g at (g / 4, -g / 4), holding (g + 1) × 10 cells. */
function centroids(groups = [0, 1, 2, 3, 4], dimension = 2) {
  return groups.map(group => ({
    category: CATEGORIES[group],
    position: [group / 4, -group / 4, group / 8].slice(0, dimension),
    n_points: (group + 1) * 10,
  }));
}

function plan(overrides = {}) {
  return planPagaGraph({
    record: record(),
    categories: CATEGORIES,
    centroids: centroids(),
    sizes: null,
    colors: COLORS,
    visibleCounts: null,
    style: PAGA_DEFAULT_STYLE,
    layoutKey: 'X_umap',
    dimension: 2,
    ...overrides,
  });
}

/** The groups an edge joins, as `a-b`. */
const edgeGroups = made => made.edges.map(edge => `${made.nodes[edge.a].group}-${made.nodes[edge.b].group}`);

test('the edges drawn are exactly the record\'s edges of the kind chosen at or above the threshold, sized and shaded by weight', () => {
  const graph = record();
  for (const threshold of [0, 0.005, 0.01, 0.5, 1, 1.5]) {
    for (const kind of ['connectivities', 'tree']) {
      const made = plan({ style: { ...PAGA_DEFAULT_STYLE, edges: kind, threshold } });
      const expected = [];
      for (let index = 0; index < graph[kind].w.length; index++) {
        if (graph[kind].w[index] >= Math.fround(threshold)) expected.push(`${graph[kind].a[index]}-${graph[kind].b[index]}`);
      }
      assert.deepEqual(edgeGroups(made), expected, `${kind} at ${threshold}`);
      assert.ok(made.edges.every(edge => !edge.arrow && edge.headLengthPx === 0 && edge.headHalfWidthPx === 0));
    }
  }
  // At the default threshold (sc.pl.paga's 0.01) the edge of weight 0.005 goes and the one of 0.01 stays:
  // float32 weights meet the threshold in float32, as numpy compares them in scanpy.
  assert.deepEqual(edgeGroups(plan()), ['0-1', '1-2', '1-3', '2-3', '3-4']);

  const arrows = plan({ style: { ...PAGA_DEFAULT_STYLE, edges: 'transitions' } });
  assert.deepEqual(edgeGroups(arrows), ['0-1', '2-3', '3-4'], 'each transition from its source to its target');
  for (const edge of arrows.edges) {
    assert.equal(edge.arrow, true);
    assert.ok(edge.headLengthPx > edge.widthPx && edge.headHalfWidthPx > 0 && edge.headHalfWidthPx < edge.headLengthPx);
  }

  const styled = plan({ style: { ...PAGA_DEFAULT_STYLE, edgeWidth: 2, opacity: 0.5, threshold: 0 } });
  const byGroups = new Map(styled.edges.map(edge => [`${styled.nodes[edge.a].group}-${styled.nodes[edge.b].group}`, edge]));
  // w = 1: 6 px at width 1, the full opacity; w = 0.005: the least width, 35% of the opacity.
  assert.equal(byGroups.get('3-4').widthPx, 2 * 6);
  assert.equal(byGroups.get('3-4').alpha, 0.5);
  assert.equal(byGroups.get('0-2').widthPx, 2 * 0.75);
  assert.equal(byGroups.get('0-2').alpha, 0.5 * (0.35 + 0.65 * Math.fround(0.005)));
  assert.equal(byGroups.get('3-4').weight, 1);
  // Widths and opacities grow with the weight.
  const sorted = [...styled.edges].sort((x, y) => x.weight - y.weight);
  for (let index = 1; index < sorted.length; index++) {
    assert.ok(sorted[index].widthPx >= sorted[index - 1].widthPx && sorted[index].alpha > sorted[index - 1].alpha);
  }
  // A stored weight above 1 is drawn as 1.
  const heavy = record();
  heavy.connectivities.w[5] = 4;
  const capped = plan({ record: heavy });
  assert.equal(capped.edges.at(-1).widthPx, 6);
  assert.equal(capped.edges.at(-1).alpha, PAGA_DEFAULT_STYLE.opacity);
  assert.equal(capped.edges.at(-1).weight, 4);
});

test('a node\'s area grows with its group\'s cells, from the record\'s sizes or the centroids\' counts; equal groups have equal nodes', () => {
  const counted = plan();
  const radii = counted.nodes.map(node => node.radiusPx);
  // 50 cells is the most: 4 + 14 px; area grows with the cells.
  assert.equal(radii[4], 18);
  for (let group = 0; group < 5; group++) {
    assert.equal(radii[group], 4 + 14 * Math.sqrt((group + 1) / 5));
  }
  const stored = plan({ sizes: [7, 7, 0, 28, 28], style: { ...PAGA_DEFAULT_STYLE, nodeSize: 2 } });
  const storedRadii = stored.nodes.map(node => node.radiusPx);
  assert.equal(storedRadii[0], storedRadii[1]);
  assert.equal(storedRadii[3], storedRadii[4]);
  assert.equal(storedRadii[3], 2 * 18);
  assert.equal(storedRadii[0], 2 * (4 + 14 * 0.5));
  assert.equal(storedRadii[2], 2 * 4, 'a group of no cells is the smallest node');
  // Positions are the centroids', padded to three numbers; colors the legend's, opaque.
  assert.deepEqual(counted.nodes[2].position, [0.5, -0.5, 0]);
  assert.deepEqual(counted.nodes[2].rgba, [30, 30, 200, 255]);
  const solid = pagaNodeDisc(counted.nodes[2], PAGA_INK.light);
  assert.deepEqual(solid, {
    radius: radii[2], stroke: PAGA_NODE_OUTLINE_PX, halo: 0, fill: [30, 30, 200, 255], strokeColor: [...PAGA_INK.light, 255], haloColor: NO_COLOR,
  });
});

test('a category with no centroid has no node and is counted with its edges; a group the view hides is hollow, its edges at half opacity', () => {
  const made = plan({ centroids: centroids([0, 1, 3, 4]), style: { ...PAGA_DEFAULT_STYLE, threshold: 0 } });
  assert.deepEqual(made.nodes.map(node => node.group), [0, 1, 3, 4]);
  assert.deepEqual(made.dropped, { groups: 1, edges: 3 }, 'Ngn3 high and its three edges');
  assert.deepEqual(edgeGroups(made), ['0-1', '1-3', '3-4']);
  // Below the threshold an edge is not drawn and not counted as dropped.
  assert.deepEqual(plan({ centroids: centroids([0, 1, 3, 4]) }).dropped, { groups: 1, edges: 2 });

  const hidden = plan({ visibleCounts: [10, 20, 0, 40, 50], style: { ...PAGA_DEFAULT_STYLE, opacity: 1 } });
  assert.deepEqual(hidden.nodes.map(node => node.hollow), [false, false, true, false, false]);
  for (const edge of hidden.edges) {
    const meetsHidden = hidden.nodes[edge.a].group === 2 || hidden.nodes[edge.b].group === 2;
    const full = 0.35 + 0.65 * Math.min(1, edge.weight);
    assert.equal(edge.alpha, meetsHidden ? full / 2 : full);
  }
  const ring = pagaNodeDisc(hidden.nodes[2], PAGA_INK.dark);
  assert.deepEqual(ring.fill, NO_COLOR, 'nothing inside');
  assert.deepEqual(ring.strokeColor, [30, 30, 200, 255], 'a ring of its color');
  assert.deepEqual(ring.haloColor, [...PAGA_INK.dark, 255], 'with ink on both sides');
  assert.ok(ring.stroke > 0 && ring.stroke <= ring.radius && ring.halo === PAGA_NODE_OUTLINE_PX);
  // The smallest node a slider allows still has a ring no wider than itself.
  const tiny = plan({ visibleCounts: [0, 0, 0, 0, 0], sizes: [0, 1, 1, 1, 1], style: { ...PAGA_DEFAULT_STYLE, nodeSize: 0.25 } });
  const tinyRing = pagaNodeDisc(tiny.nodes[0], PAGA_INK.dark);
  assert.equal(tinyRing.radius, 1);
  assert.equal(tinyRing.stroke, 1);
});

test('the ink is the background\'s: dark on a light surface, light on a dark one, by the highlight ring\'s rule', () => {
  assert.deepEqual(pagaInk([1, 1, 1]), PAGA_INK.light);
  assert.deepEqual(pagaInk([0, 0, 0]), PAGA_INK.dark);
  for (let level = 0; level <= 255; level++) {
    const gray = [level / 255, level / 255, level / 255];
    const black = highlightRingColorFor(gray)[0] === 0;
    assert.equal(pagaInk(gray), black ? PAGA_INK.light : PAGA_INK.dark, `gray ${level}`);
  }
  assert.throws(() => pagaInk([1, 1]), TypeError);
  assert.throws(() => pagaInk([2, 0, 0]), RangeError);
});

test('a record not aligned with its field, a centroid of no category, a style out of range and a kind the record lacks are refused', () => {
  assert.throws(() => plan({ categories: CATEGORIES.slice(0, 4) }), { code: 'paga-categories-count' });
  assert.throws(() => plan({ centroids: [{ category: 'Alpha', position: [0, 0], n_points: 3 }] }), { code: 'paga-centroid-category' });
  assert.throws(() => plan({ centroids: [...centroids(), centroids()[0]] }), { code: 'paga-centroid-twice' });
  assert.throws(() => plan({ centroids: centroids([0], 3) }), { code: 'paga-centroid-dimensions' });
  assert.throws(() => plan({ centroids: [{ category: 'Beta', position: [Number.NaN, 0], n_points: 3 }] }), { code: 'paga-centroid-position' });
  assert.throws(() => plan({ sizes: [1, 2, 3] }), RangeError);
  assert.throws(() => plan({ visibleCounts: [1, 2, 3, 4, -1] }), RangeError);
  assert.throws(() => plan({ colors: COLORS.slice(1) }), RangeError);
  assert.throws(() => plan({ colors: [[0, 0, 256], ...COLORS.slice(1)] }), RangeError);
  for (const style of [
    { edges: 'velocity' }, { threshold: -0.1 }, { threshold: Number.NaN }, { nodeSize: 0 }, { edgeWidth: Infinity }, { opacity: 0 }, { opacity: 1.2 },
  ]) {
    assert.throws(() => plan({ style: { ...PAGA_DEFAULT_STYLE, ...style } }), RangeError, JSON.stringify(style));
  }
  const bare = { ...record(), tree: null, transitions: null };
  assert.throws(() => plan({ record: bare, style: { ...PAGA_DEFAULT_STYLE, edges: 'tree' } }), { code: 'paga-no-tree' });
  assert.throws(() => plan({ record: bare, style: { ...PAGA_DEFAULT_STYLE, edges: 'transitions' } }), { code: 'paga-no-transitions' });
  assert.throws(() => plan({ dimension: 4 }), RangeError);
  assert.throws(() => plan({ layoutKey: '' }), TypeError);
  // Only a plan the function made is a plan.
  const made = plan();
  assert.equal(isPagaPlan(made), true);
  assert.equal(isPagaPlan({ ...made }), false);
  assert.ok(Object.isFrozen(made) && Object.isFrozen(made.nodes[0]) && Object.isFrozen(made.edges[0]));
});

test('in 3-D the nodes are ordered back to front under the camera, equal depths in the plan\'s order; a flat view keeps the plan\'s order', () => {
  // A camera on the z axis looking down it: a perspective projection of the eye at z = 3.
  const near = 0.1;
  const far = 10;
  const perspective = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -(far + near) / (far - near), -1, 0, 0, -(2 * far * near) / (far - near) - 3 * (-(far + near) / (far - near)), 3];
  const depths = [0.5, -0.2, 0.5, 0.9, -1, 0.1, 0.5, -0.2];
  const spread = depths.map((z, group) => ({ category: `g${group}`, position: [group / 10, 0, z], n_points: 1 }));
  const categories = spread.map(centroid => centroid.category);
  const n = categories.length;
  const graph = { n, connectivities: { a: new Uint32Array(0), b: new Uint32Array(0), w: new Float32Array(0) }, tree: null, transitions: null };
  const made = planPagaGraph({
    record: graph, categories, centroids: spread, sizes: null, colors: categories.map(() => [1, 2, 3]),
    visibleCounts: null, style: PAGA_DEFAULT_STYLE, layoutKey: 'X_3d', dimension: 3,
  });
  const room = createPagaNodeOrder(16);
  const order = Array.from(orderPagaNodes(made, perspective, room).subarray(0, n));
  // Farthest from the eye (the lowest z) first; equal z in the plan's order.
  const expected = [...depths.keys()].sort((x, y) => depths[x] - depths[y] || x - y);
  assert.deepEqual(order, expected);
  // The same answer from a room used before.
  assert.deepEqual(Array.from(orderPagaNodes(made, perspective, room).subarray(0, n)), expected);
  // A centre behind the eye comes first of all.
  const behind = planPagaGraph({
    record: graph, categories, centroids: spread.map((centroid, group) => (group === 5 ? { ...centroid, position: [0, 0, 5] } : centroid)),
    sizes: null, colors: categories.map(() => [1, 2, 3]), visibleCounts: null, style: PAGA_DEFAULT_STYLE, layoutKey: 'X_3d', dimension: 3,
  });
  assert.equal(orderPagaNodes(behind, perspective, room)[0], 5);
  // A random field of depths, many ties: the stable descending order.
  let seed = 7;
  const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const many = Array.from({ length: 300 }, (_, group) => ({ category: `m${group}`, position: [0, 0, Math.round(random() * 20) / 20 - 0.5], n_points: 1 }));
  const manyPlan = planPagaGraph({
    record: { ...graph, n: 300 }, categories: many.map(centroid => centroid.category), centroids: many, sizes: null,
    colors: many.map(() => [0, 0, 0]), visibleCounts: null, style: PAGA_DEFAULT_STYLE, layoutKey: 'X_3d', dimension: 3,
  });
  const manyOrder = Array.from(orderPagaNodes(manyPlan, perspective, createPagaNodeOrder(300)).subarray(0, 300));
  assert.deepEqual(manyOrder, [...many.keys()].sort((x, y) => many[x].position[2] - many[y].position[2] || x - y));

  const flat = plan();
  assert.deepEqual(Array.from(orderPagaNodes(flat, perspective, room).subarray(0, 5)), [0, 1, 2, 3, 4]);
  assert.throws(() => orderPagaNodes(manyPlan, perspective, room), RangeError);
});
