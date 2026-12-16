/**
 * `numerics/hierarchy.js` on its own: scipy's linkage, leaf order and
 * drawing on the condensed matrices of the dendrogram reference (ties
 * everywhere; `scripts/generate-dendrogram-reference.py`), from one array
 * and from blocks of rows however they are cut; the plots' correlation
 * distance as one minus the dendrogram's Pearson; the distance blocks, the
 * working set, the Genes panel's engine and the heatmap's drawing of a tree.
 * The method's run on real data against scanpy is
 * `compute-validation-dendrogram`.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  DENDROGRAM_COLORS, clusteringWorkingSetBytes, condensedRowRanges, correlationWorkLength, correlationsInto, dendrogramDoublesLength,
  dendrogramInto, dendrogramLeafOrder, dendrogramWorkLength, linkage, linkageDoublesLength, linkageInto, linkageWorkLength, pairwiseDistanceRows,
} from '../assets/js/numerics/hierarchy.js';
import { ClusteringEngine } from '../assets/js/app/analysis/genes-panel/clustering-engine.js';

const REFERENCE = JSON.parse(readFileSync(new URL('./fixtures/compute/dendrogram-reference.json', import.meta.url), 'utf8'));
const LINKAGES = ['complete', 'average', 'single'];

function lcg(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/** The condensed rows `[from, to)` of a whole condensed matrix of n items, as a block of its own. */
function blockOf(condensed, n, [from, to]) {
  const before = row => row * n - (row * (row + 1)) / 2;
  return Float64Array.from(condensed.slice(before(from), before(to)));
}

/** Whether two arrays hold the same doubles. */
const sameDoubles = (a, b) => a.length === b.length && Array.prototype.every.call(a, (value, i) => Object.is(value, b[i]));

test('the linkage is scipy\'s on tied and distinct distances, from one array and from blocks of rows however cut, with its leaves and drawing', () => {
  for (const { n, distances, linkages } of REFERENCE.condensed) {
    for (const method of LINKAGES) {
      const want = linkages[method];
      const label = `${n} items, ${method}`;
      const Z = new Float64Array(4 * (n - 1));
      // The reference is scipy's arm64 build: average's update fused.
      linkageInto(null, null, Float64Array.from(distances), n, method, true, Z, new Int32Array(linkageWorkLength(n)), new Float64Array(linkageDoublesLength(n)));
      assert.ok(sameDoubles(Z, want.linkage), `${label}: the linkage matrix`);
      for (const parts of [1, 3, 8]) {
        const ranges = condensedRowRanges(n, parts);
        const merges = linkage(ranges.map(range => blockOf(distances, n, range)), ranges, n, method, true);
        for (let s = 0; s < n - 1; s++) {
          assert.deepEqual([merges.left[s], merges.right[s], merges.height[s], merges.size[s]], want.linkage.slice(4 * s, 4 * s + 4), `${label} in ${parts} blocks: merge ${s}`);
        }
        assert.deepEqual(Array.from(dendrogramLeafOrder(merges.left, merges.right, n)), want.dendrogram_info.leaves, `${label} in ${parts} blocks: the leaves`);
      }
      const drawn = { icoord: new Float64Array(4 * (n - 1)), dcoord: new Float64Array(4 * (n - 1)), leaves: new Int32Array(n), colors: new Int32Array(n - 1), leafColors: new Int32Array(n) };
      dendrogramInto(Z, n, drawn.icoord, drawn.dcoord, drawn.leaves, drawn.colors, drawn.leafColors, new Int32Array(dendrogramWorkLength(n)), new Float64Array(dendrogramDoublesLength(n)));
      assert.ok(sameDoubles(drawn.icoord, want.dendrogram_info.icoord), `${label}: icoord`);
      assert.ok(sameDoubles(drawn.dcoord, want.dendrogram_info.dcoord), `${label}: dcoord`);
      assert.deepEqual(Array.from(drawn.leaves), want.dendrogram_info.leaves, `${label}: the drawing's leaves`);
      assert.deepEqual(Array.from(drawn.colors, color => DENDROGRAM_COLORS[color]), want.dendrogram_info.color_list, `${label}: the links' colours`);
      assert.deepEqual(Array.from(drawn.leafColors, color => DENDROGRAM_COLORS[color]), want.dendrogram_info.leaves_color_list, `${label}: the leaves' colours`);
    }
  }
});

test('the plots\' correlation distance is one minus pandas\' Pearson rounded twice, the dendrogram\'s loop; a constant item at distance 1 from every other', () => {
  const random = lcg(11);
  const n = 41;
  const m = 7;
  const values = Float64Array.from({ length: n * m }, () => Math.fround(random() * 4 - 1));
  // Ties and edges: duplicated items, two constant items, an all-zero item.
  values.copyWithin(5 * m, 0, m);
  values.copyWithin(9 * m, 0, m);
  values.fill(2, 20 * m, 21 * m);
  values.fill(2, 33 * m, 34 * m);
  values.fill(0, 40 * m, 41 * m);
  const correlations = new Float64Array(n * n);
  correlationsInto(values, n, m, 'pearson', correlations, new Float64Array(correlationWorkLength(n, m)), new Int32Array(m), false);
  const distances = pairwiseDistanceRows(values, n, m, 'correlation', 0, n - 1);
  let p = 0;
  for (let i = 0; i < n; i++) {
    assert.equal(correlations[i * n + i], 1);
    for (let j = i + 1; j < n; j++) {
      assert.ok(Object.is(distances[p++], 1 - correlations[i * n + j]), `items ${i} and ${j}`);
      if ([20, 33, 40].includes(i) || [20, 33, 40].includes(j)) assert.equal(correlations[i * n + j], 0, `the constant item of ${i} and ${j}`);
    }
  }
  assert.equal(correlations[5], correlations[9 * n]);
  // pandas' nancorr transcribed as its source reads, each update rounded twice (its x86-64 build), the larger item x.
  for (let x = 1; x < n; x++) {
    for (let y = 0; y < x; y++) {
      let mx = 0;
      let my = 0;
      let sx = 0;
      let sy = 0;
      let cxy = 0;
      for (let i = 0; i < m; i++) {
        const vx = values[x * m + i];
        const vy = values[y * m + i];
        const dx = vx - mx;
        const dy = vy - my;
        mx += 1 / (i + 1) * dx;
        my += 1 / (i + 1) * dy;
        sx += (vx - mx) * dx;
        sy += (vy - my) * dy;
        cxy += (vx - mx) * dy;
      }
      const divisor = Math.sqrt(sx * sy);
      const r = divisor !== 0 ? Math.max(-1, Math.min(1, cxy / divisor)) : 0;
      assert.ok(Object.is(correlations[x * n + y], r), `pandas' Pearson of items ${x} and ${y}`);
    }
  }
});

test('distance blocks are the same numbers however the rows are split', () => {
  const random = lcg(5);
  const n = 50;
  const m = 13;
  const values = Float32Array.from({ length: n * m }, () => Math.fround(random()));
  for (const metric of ['correlation', 'euclidean', 'cosine']) {
    const whole = pairwiseDistanceRows(values, n, m, metric, 0, n - 1);
    for (const parts of [2, 7, 49]) {
      const ranges = condensedRowRanges(n, parts);
      assert.equal(ranges[0][0], 0);
      assert.equal(ranges.at(-1)[1], n - 1);
      const joined = ranges.flatMap(([from, to]) => Array.from(pairwiseDistanceRows(values, n, m, metric, from, to)));
      assert.deepEqual(joined, Array.from(whole), `${metric} in ${parts} parts`);
    }
  }
});

test('leaf order is a permutation, each node\'s smaller child first', () => {
  // ((0, 2), (1, 3)) merged at heights 1, 2, 3.
  const left = Int32Array.of(0, 1, 4);
  const right = Int32Array.of(2, 3, 5);
  assert.deepEqual(Array.from(dendrogramLeafOrder(left, right, 4)), [0, 2, 1, 3]);
  assert.deepEqual(Array.from(dendrogramLeafOrder(new Int32Array(0), new Int32Array(0), 1)), [0]);
});

test('the working set is the condensed matrix, one double per pair', () => {
  assert.equal(clusteringWorkingSetBytes(2), 8);
  assert.equal(clusteringWorkingSetBytes(3000), 8 * 3000 * 2999 / 2);
});

test('the Genes panel\'s engine answers the module\'s linkage as dendrogram nodes and its leaf order', async () => {
  const random = lcg(23);
  const nRows = 40;
  const nCols = 6;
  const values = Float32Array.from({ length: nRows * nCols }, () => Math.fround(random() * 3));
  const result = await new ClusteringEngine().clusterMatrix({
    matrix: { values, nRows, nCols },
    clusterRows: true,
    clusterCols: true,
    distance: 'correlation',
    linkage: 'average',
    memoryBudgetBytes: 2 ** 20
  });
  const expected = linkage([pairwiseDistanceRows(values, nRows, nCols, 'correlation', 0, nRows - 1)], [[0, nRows - 1]], nRows, 'average', false);
  const merges = [];
  const stack = [result.rowDendrogram];
  while (stack.length > 0) {
    const node = stack.pop();
    if (node.isLeaf) continue;
    merges[node.id - nRows] = [node.left.id, node.right.id, node.height];
    stack.push(node.left, node.right);
  }
  assert.deepEqual(merges, Array.from(expected.left, (left, s) => [left, expected.right[s], expected.height[s]]));
  assert.deepEqual(result.rowOrder, Array.from(dendrogramLeafOrder(expected.left, expected.right, nRows)));
  // The columns, read by column in the workers: the order of the transposed matrix's rows.
  const columnsAsRows = Float64Array.from({ length: nRows * nCols }, (_, at) => values[(at % nRows) * nCols + Math.floor(at / nRows)]);
  const byColumn = linkage([pairwiseDistanceRows(columnsAsRows, nCols, nRows, 'correlation', 0, nCols - 1)], [[0, nCols - 1]], nCols, 'average', false);
  assert.deepEqual(result.colOrder, Array.from(dendrogramLeafOrder(byColumn.left, byColumn.right, nCols)));

  // Sums with their counts are clustered by their means, 0 where a count is 0 (the dot plot's groups).
  const counts = Uint32Array.from({ length: nRows * nCols }, (_, at) => (at === 7 ? 0 : 1 + (at % 5)));
  const sums = Float64Array.from(values, (value, at) => (at === 7 ? Number.NaN : value * counts[at]));
  const means = Float64Array.from({ length: nRows * nCols }, (_, at) => {
    const given = (at % nRows) * nCols + Math.floor(at / nRows);
    return counts[given] === 0 ? 0 : sums[given] / counts[given];
  });
  const ofMeans = linkage([pairwiseDistanceRows(means, nCols, nRows, 'correlation', 0, nCols - 1)], [[0, nCols - 1]], nCols, 'average', false);
  const clusteredMeans = await new ClusteringEngine().clusterMatrix({
    matrix: { values: sums, counts, nRows, nCols }, clusterRows: false, clusterCols: true, distance: 'correlation', linkage: 'average', memoryBudgetBytes: 2 ** 20
  });
  assert.deepEqual(clusteredMeans.colOrder, Array.from(dendrogramLeafOrder(ofMeans.left, ofMeans.right, nCols)));

  // A value that is not finite is refused, named by its row and column, by either axis.
  const holed = Float32Array.from(values);
  holed[2 * nCols + 3] = Number.POSITIVE_INFINITY;
  for (const [clusterRows, clusterCols] of [[true, false], [false, true]]) {
    await assert.rejects(new ClusteringEngine().clusterMatrix({
      matrix: { values: holed, nRows, nCols }, clusterRows, clusterCols, distance: 'correlation', linkage: 'average', memoryBudgetBytes: 2 ** 20
    }), { name: 'TypeError', message: /value 15 \(row 2, column 3\) must be finite/ });
  }
});

test('the heatmap draws a dendrogram of any depth, its first child first', async () => {
  const { default: geneHeatmap } = await import('../assets/js/app/analysis/plots/types/gene-heatmap.js');
  const options = {
    colorscale: 'Viridis',
    showValues: false,
    reverseColorscale: false,
    rangeMode: 'auto',
    showRowDendrogram: true,
    showColDendrogram: false
  };
  const draw = (n, root, order) => geneHeatmap.buildTraces({
    matrix: {
      values: new Float32Array(n),
      genes: Array.from({ length: n }, (_, i) => `g${i}`),
      groupNames: ['a'],
      nRows: n,
      nCols: 1,
      transform: 'none'
    },
    clustering: { rowDendrogram: root, rowOrder: order, colDendrogram: null, colOrder: [0] }
  }, options).find(trace => trace.xaxis === 'x2');
  const build = (n, left, right) => {
    const nodes = Array.from({ length: n }, (_, id) => ({ id, isLeaf: true, height: 0 }));
    for (let s = 0; s < n - 1; s++) {
      nodes.push({ id: n + s, isLeaf: false, height: s + 1, left: nodes[left[s]], right: nodes[right[s]] });
    }
    return nodes[2 * n - 2];
  };
  // Recursive reference of the drawing order.
  const reference = (root, order) => {
    const at = new Map(order.map((id, i) => [id, i]));
    const xs = [];
    const ys = [];
    const walk = node => {
      if (node.isLeaf) return { x: at.get(node.id), y: 0 };
      const l = walk(node.left);
      const r = walk(node.right);
      xs.push(l.x, l.x, null, r.x, r.x, null, l.x, r.x, null);
      ys.push(l.y, node.height, null, r.y, node.height, null, node.height, node.height, null);
      return { x: (l.x + r.x) / 2, y: node.height };
    };
    walk(root);
    return { xs, ys };
  };
  const left = Int32Array.of(0, 1, 4, 3, 6);
  const right = Int32Array.of(2, 5, 7, 8, 9);
  const root = build(6, left, right);
  const order = Array.from(dendrogramLeafOrder(left, right, 6));
  const trace = draw(6, root, order);
  const expected = reference(root, order);
  assert.deepEqual(trace.x, expected.xs);
  assert.deepEqual(trace.y, expected.ys);

  // A single-linkage chain as deep as its 30,000 leaves.
  const n = 30_000;
  const chainLeft = Int32Array.from({ length: n - 1 }, (_, s) => (s === 0 ? 0 : n + s - 1));
  const chainRight = Int32Array.from({ length: n - 1 }, (_, s) => s + 1);
  const chain = draw(n, build(n, chainLeft, chainRight), Array.from(dendrogramLeafOrder(chainLeft, chainRight, n)));
  assert.equal(chain.x.length, 9 * (n - 1));
});
